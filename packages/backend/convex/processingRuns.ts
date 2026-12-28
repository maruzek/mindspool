import { isNormalItem } from "./itemVisibility";
import { paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Infer } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { utcDay } from "./aiBudget";
import { release } from "./aiUsage";
import { requireOwned, requireOwner } from "./auth";
import { refreshItemState } from "./itemState";
import {
  enrichment,
  labelDoc,
  paginationOptsValidator,
  runDoc,
  runFields,
  suggestion,
  validatePagination,
  validateUrl,
} from "./validators";

function invalid() {
  throw new ConvexError({ code: "INVALID_INPUT", message: "Invalid result" });
}
function bounded(value: string | undefined, limit: number) {
  if (value !== undefined && (!value.trim() || value.length > limit)) invalid();
}
function measurement(value: number | undefined, maximum = Infinity) {
  if (
    value !== undefined &&
    (!Number.isFinite(value) || value < 0 || value > maximum)
  )
    invalid();
}

// Internal workers may run without a user session. Derive ownership from the
// Item; when invoked with a verified identity, require that identity to own it.
async function workerItem(ctx: MutationCtx, itemId: Id<"items">) {
  const identity = await ctx.auth.getUserIdentity();
  const item = await ctx.db.get(itemId);
  if (!item) throw new ConvexError({ code: "NOT_FOUND", message: "Not found" });
  return requireOwned(item, identity?.tokenIdentifier ?? item.ownerId);
}

export const start = internalMutation({
  args: {
    itemId: v.id("items"),
    kind: runFields.kind,
    provider: runFields.provider,
    model: runFields.model,
    modality: runFields.modality,
    questionVersion: v.string(),
    rubricVersion: runFields.rubricVersion,
  },
  returns: v.id("processingRuns"),
  handler: async (ctx, args) => {
    const item = await workerItem(ctx, args.itemId);
    requireOwned(isNormalItem(item) ? item : null, item.ownerId);
    bounded(args.questionVersion, 128);
    bounded(args.rubricVersion, 128);
    bounded(args.model, 128);
    const runId = await ctx.db.insert("processingRuns", {
      ...args,
      ownerId: item.ownerId,
      status: "pending",
      suggestions: [],
    });
    if (args.kind === "enrichment")
      await ctx.db.patch(item._id, {
        pendingEnrichmentRunId: runId,
        enrichmentStatus: "pending",
        updatedAt: Date.now(),
      });
    await refreshItemState(ctx, item._id);
    return runId;
  },
});

const measurements = {
  latencyMs: v.optional(v.number()),
  costUsd: v.optional(v.number()),
};
const finishResult = v.union(
  v.object({
    status: v.literal("succeeded"),
    suggestions: v.array(suggestion),
    category: v.optional(v.string()),
    rankingScore: v.optional(v.number()),
    enrichment: v.optional(enrichment),
    ...measurements,
  }),
  v.object({
    status: v.literal("failed"),
    error: v.string(),
    ...measurements,
  }),
);
export const finish = internalMutation({
  args: {
    runId: v.id("processingRuns"),
    itemId: v.id("items"),
    result: finishResult,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await finishRun(ctx, args);
    return null;
  },
});

/**
 * Enrichment only adds what the item lacks: clip data (title, author, images,
 * text) always wins, and older thumbnails are replaced rather than piled up.
 */
function mergeEnrichment(
  item: Doc<"items">,
  content: Infer<typeof enrichment>,
): Partial<Doc<"items">> {
  const patch: Partial<Doc<"items">> = {};
  if (content.canonicalUrl && !item.canonicalUrl)
    patch.canonicalUrl = content.canonicalUrl;
  if (content.extractedText && !item.extractedText)
    patch.extractedText = content.extractedText;
  if (content.sourceMetadata) {
    const merged = { ...item.sourceMetadata };
    let changed = false;
    for (const [key, value] of Object.entries(content.sourceMetadata)) {
      const field = key as keyof typeof merged;
      if (value !== undefined && !merged[field]?.trim()) {
        merged[field] = value;
        changed = true;
      }
    }
    if (changed) patch.sourceMetadata = merged;
  }
  if (content.imageAssets) {
    const kept = item.imageAssets.filter((a) => a.purpose !== "thumbnail");
    const urls = new Set(
      kept.flatMap((a) => (a.kind === "external" ? [a.url] : [])),
    );
    const added = content.imageAssets.filter(
      (a) => a.kind === "external" && !urls.has(a.url),
    );
    patch.imageAssets = [...kept, ...added];
  }
  return patch;
}

/** Cancels a still-pending scheduled job without touching in-progress or finished jobs. */
export async function cancelPendingJob(
  ctx: MutationCtx,
  jobId: Id<"_scheduled_functions"> | undefined,
) {
  if (!jobId) return;
  const job = await ctx.db.system.get(jobId);
  if (job?.state.kind === "pending") await ctx.scheduler.cancel(jobId);
}

/** Shared by `finish` and `decisions.complete`, so both validate identically. */
export async function finishRun(
  ctx: MutationCtx,
  {
    runId,
    itemId,
    result,
  }: {
    runId: Id<"processingRuns">;
    itemId: Id<"items">;
    result: Infer<typeof finishResult>;
  },
) {
  const item = await workerItem(ctx, itemId);
  const run = requireOwned(await ctx.db.get(runId), item.ownerId);
  if (run.itemId !== itemId)
    throw new ConvexError({ code: "NOT_FOUND", message: "Not found" });
  if (!isNormalItem(item) && run.status !== "pending") return { item, run };
  if (!isNormalItem(item) && run.kind === "decision")
    result = { status: "failed", error: "Source context is not classified" };
  if (run.status !== "pending")
    throw new ConvexError({
      code: "CONFLICT",
      message: "Run already finished",
    });
  measurement(result.latencyMs);
  measurement(result.costUsd);
  if (result.status === "failed") {
    bounded(result.error, 2000);
    await ctx.db.patch(runId, {
      ...result,
      reservedNeurons: undefined,
      expireJobId: undefined,
      finishedAt: Date.now(),
    });
    await cancelPendingJob(ctx, run.expireJobId);
    // A failed call never reports usage: give the held neurons back.
    if (run.kind === "decision" && run.reservedNeurons !== undefined)
      await release(
        ctx,
        item.ownerId,
        utcDay(run._creationTime),
        run.reservedNeurons,
      );
  } else {
    if (
      result.suggestions.length > 100 ||
      new Set(result.suggestions.map((s) => s.labelId)).size !==
        result.suggestions.length
    )
      invalid();
    for (const suggestion of result.suggestions) {
      measurement(suggestion.confidence, 1);
      requireOwned(await ctx.db.get(suggestion.labelId), item.ownerId);
    }
    bounded(result.category, 128);
    if (
      result.rankingScore !== undefined &&
      !Number.isFinite(result.rankingScore)
    )
      invalid();
    const { enrichment: content, ...record } = result;
    if (content) {
      if (run.kind !== "enrichment") invalid();
      if (content.canonicalUrl) validateUrl(content.canonicalUrl);
      bounded(content.extractedText, 200000);
      for (const value of Object.values(content.sourceMetadata ?? {}))
        bounded(value, 20000);
      if ((content.imageAssets?.length ?? 0) > 20) invalid();
      for (const asset of content.imageAssets ?? []) {
        if (asset.kind === "external") validateUrl(asset.url);
        // Do not expose a storage id from another Item as owned media.
        if (asset.kind === "stored") invalid();
      }
    }
    await ctx.db.patch(runId, {
      ...record,
      expireJobId: undefined,
      finishedAt: Date.now(),
    });
    await cancelPendingJob(ctx, run.expireJobId);
    if (content && item.pendingEnrichmentRunId === runId)
      await ctx.db.patch(itemId, mergeEnrichment(item, content));
  }
  if (run.kind === "enrichment" && item.pendingEnrichmentRunId === runId) {
    await ctx.db.patch(itemId, {
      enrichmentStatus: result.status,
      pendingEnrichmentRunId: undefined,
      updatedAt: Date.now(),
    });
  }
  await refreshItemState(ctx, itemId);
  return { item, run };
}

export const listForItem = query({
  args: { itemId: v.id("items"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({ ...runDoc.fields, suggestedLabels: v.array(labelDoc) }),
  ),
  handler: async (ctx, { itemId, paginationOpts }) => {
    const ownerId = await requireOwner(ctx);
    validatePagination(paginationOpts);
    // A deleted or foreign item reads as empty so a live subscription
    // outliving the item does not throw.
    const item = await ctx.db.get(itemId);
    if (!item || item.ownerId !== ownerId || !isNormalItem(item))
      return { page: [], isDone: true, continueCursor: "" };
    const page = await ctx.db
      .query("processingRuns")
      .withIndex("by_owner_item", (q) =>
        q.eq("ownerId", ownerId).eq("itemId", itemId),
      )
      .order("desc")
      .paginate({
        ...paginationOpts,
        numItems: Math.min(paginationOpts.numItems, 10),
        maximumRowsRead: 10,
      });
    return {
      ...page,
      page: await Promise.all(
        page.page.map(async (run) => ({
          ...run,
          suggestedLabels: await Promise.all(
            run.suggestions.map(async (suggestion) =>
              requireOwned(await ctx.db.get(suggestion.labelId), ownerId),
            ),
          ),
        })),
      ),
    };
  },
});
