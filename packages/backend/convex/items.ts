import { release } from "./aiUsage";
import { utcDay } from "./aiBudget";
import { isNormalItem, itemContribution } from "./itemVisibility";
import { changeLinkedItemStats } from "./linkedItemStats";
import { cleanupItemBoards } from "./boardState";
import { captureItem, insertCapture } from "./libraryWriters";
import { ConvexError, v } from "convex/values";
import type { Infer } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { requireOwned, requireOwner } from "./auth";
import { redditCaptureKey, redditPostUrl } from "../../schema/src/reddit";
import {
  mergeRedditCapture,
  prepareRedditCapture,
  redditExtractedText,
  validateRedditItemSize,
} from "./redditCaptureModel";
import { startDecisionOrFail } from "./decisions";
import { imageUrls, previewImage } from "./itemImages";
import {
  adjustStats,
  isUnsureLink,
  refreshItemState,
  sourceKindOf,
} from "./itemState";
import type { Doc, Id } from "./_generated/dataModel";
import {
  asset,
  captureSource,
  inputType,
  redditPostInput,
  redditCommentInput,
  itemDetail,
  itemDoc,
  itemPage,
  paginationOptsValidator,
  sourceKind,
  sourceMetadata,
  validateCapture,
  validateClipContent,
  validatePagination,
  validateSearchQuery,
} from "./validators";

export const create = mutation({
  args: {
    originalInput: v.string(),
    inputType,
    captureSource,
    captureKey: v.string(),
    sourceMetadata: sourceMetadata,
    extractedText: v.optional(v.string()),
    imageAssets: v.optional(v.array(asset)),
  },
  returns: v.id("items"),
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    return captureItem(ctx, ownerId, args);
  },
});

export const clipReddit = mutation({
  args: { post: redditPostInput, comments: v.array(redditCommentInput) },
  returns: v.object({ itemId: v.id("items"), addedCommentCount: v.number() }),
  handler: async (ctx, args) => {
    const ownerId = await requireOwner(ctx);
    const now = Date.now();
    const prepared = prepareRedditCapture(args.post, args.comments, now);
    const originalInput = redditPostUrl(prepared.capture.postId);
    const captureKey = redditCaptureKey(prepared.capture.postId);
    const existing = await ctx.db
      .query("items")
      .withIndex("by_owner_capture_key", (q) =>
        q.eq("ownerId", ownerId).eq("captureKey", captureKey),
      )
      .unique();
    if (existing) {
      if (
        existing.originalInput !== originalInput ||
        existing.inputType !== "url" ||
        existing.captureSource !== "extension" ||
        (existing.redditCapture &&
          existing.redditCapture.postId !== prepared.capture.postId)
      ) {
        throw new ConvexError({
          code: "CONFLICT",
          message: "Capture key already used",
        });
      }
      const merged = mergeRedditCapture(
        existing.redditCapture,
        existing.extractedText,
        prepared.capture,
      );
      if (!merged.addedCommentCount)
        return { itemId: existing._id, addedCommentCount: 0 };
      const patch = {
        redditCapture: merged.capture,
        extractedText: redditExtractedText(merged.capture),
        updatedAt: now,
      };
      validateRedditItemSize({ ...existing, ...patch });
      await ctx.db.patch(existing._id, patch);
      await refreshItemState(ctx, existing._id);
      return {
        itemId: existing._id,
        addedCommentCount: merged.addedCommentCount,
      };
    }
    const input = {
      originalInput,
      captureKey,
      inputType: "url" as const,
      captureSource: "extension" as const,
      sourceMetadata: prepared.sourceMetadata,
      imageAssets: prepared.imageAssets,
      redditCapture: prepared.capture,
      extractedText: redditExtractedText(prepared.capture),
    };
    validateRedditItemSize({
      ...input,
      ownerId,
      originalUrl: originalInput,
      captureStatus: "captured",
      enrichmentStatus: "not_started",
      updatedAt: now,
    });
    const itemId = await insertCapture(ctx, ownerId, input);
    return { itemId, addedCommentCount: prepared.capture.comments.length };
  },
});

export const get = query({
  args: { id: v.id("items") },
  returns: itemDoc,
  handler: async (ctx, { id }) => {
    const ownerId = await requireOwner(ctx);
    const item = requireOwned(await ctx.db.get(id), ownerId);
    return requireOwned(isNormalItem(item) ? item : null, ownerId);
  },
});

/** Foreign, missing, malformed, and deleted ids all read as null, so ids reveal nothing. */
export const detail = query({
  args: { id: v.string() },
  returns: v.union(itemDetail, v.null()),
  handler: async (ctx, { id }) =>
    itemDetailFor(ctx, await requireOwner(ctx), id),
});

export async function itemDetailFor(
  ctx: QueryCtx,
  ownerId: string,
  id: string,
) {
  const itemId = ctx.db.normalizeId("items", id);
  const item = itemId ? await ctx.db.get(itemId) : null;
  if (!item || item.ownerId !== ownerId || !isNormalItem(item)) return null;
  const images = await imageUrls(ctx, item, DETAIL_IMAGES);
  return {
    _id: item._id,
    _creationTime: item._creationTime,
    inputType: item.inputType,
    originalInput: item.originalInput,
    ...(item.originalUrl ? { originalUrl: item.originalUrl } : {}),
    ...(item.canonicalUrl ? { canonicalUrl: item.canonicalUrl } : {}),
    captureSource: item.captureSource,
    enrichmentStatus: item.enrichmentStatus,
    ...(item.sourceMetadata ? { sourceMetadata: item.sourceMetadata } : {}),
    ...(item.extractedText ? { extractedText: item.extractedText } : {}),
    ...(item.redditCapture ? { redditCapture: item.redditCapture } : {}),
    ...(item.visualCapture ? { visualCapture: item.visualCapture } : {}),
    ...(item.imageAssets.length ? { imageAssets: item.imageAssets } : {}),
    ...(images.length ? { images } : {}),
    ...(await fromPost(ctx, ownerId, item)),
  };
}

const EXCERPT = 200;

/** A short summary of the post a link was found in, if it is still the owner's. */
export async function fromPost(
  ctx: QueryCtx,
  ownerId: string,
  item: Doc<"items">,
) {
  const post = item.fromItemId ? await ctx.db.get(item.fromItemId) : null;
  if (!post || post.ownerId !== ownerId) return {};
  const excerpt = post.extractedText?.trim();
  return {
    fromPost: {
      _id: post._id,
      url: post.originalUrl ?? post.originalInput,
      ...(post.sourceMetadata?.title
        ? { title: post.sourceMetadata.title.slice(0, 300) }
        : {}),
      ...(excerpt
        ? {
            excerpt:
              excerpt.length > EXCERPT
                ? `${excerpt.slice(0, EXCERPT)}…`
                : excerpt,
          }
        : {}),
    },
  };
}

const DELETE_BATCH = 100;

/**
 * Removes the item and its counters at once, so it leaves the library
 * immediately however much history it has. The link and run rows go in
 * bounded batches: the first here, the rest by a scheduled continuation.
 */
export const remove = mutation({
  args: { id: v.id("items") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const ownerId = await requireOwner(ctx);
    const item = requireOwned(await ctx.db.get(id), ownerId);
    for (const asset of item.imageAssets)
      if (asset.kind === "stored") await ctx.storage.delete(asset.storageId);
    if (item.fromItemId)
      await changeLinkedItemStats(ctx, ownerId, item.fromItemId, -1);
    await ctx.db.delete(id);
    const contribution = itemContribution(item);
    await adjustStats(ctx, ownerId, {
      total: -contribution.total,
      inbox: -contribution.inbox,
      needsReview: -contribution.needsReview,
    });
    await cleanupItemBoards(ctx, ownerId, id);
    await purgeHistory(ctx, ownerId, id);
    return null;
  },
});

/** Deletes one bounded batch of a removed item's links and runs; reschedules itself while rows remain. */
async function purgeHistory(
  ctx: MutationCtx,
  ownerId: string,
  itemId: Id<"items">,
) {
  const links = await ctx.db
    .query("itemLabels")
    .withIndex("by_owner_pair", (q) =>
      q.eq("ownerId", ownerId).eq("itemId", itemId),
    )
    .take(DELETE_BATCH);
  const runs = await ctx.db
    .query("processingRuns")
    .withIndex("by_owner_item", (q) =>
      q.eq("ownerId", ownerId).eq("itemId", itemId),
    )
    .take(DELETE_BATCH);
  // Removal may win the race with source cleanup or expiry. Deleting the run
  // consumes its remaining reservation atomically, so later jobs cannot leak it.
  for (const run of runs)
    if (run.kind === "decision" && run.reservedNeurons !== undefined)
      await release(
        ctx,
        ownerId,
        utcDay(run._creationTime),
        run.reservedNeurons,
      );
  for (const row of [...links, ...runs]) await ctx.db.delete(row._id);
  if (links.length === DELETE_BATCH || runs.length === DELETE_BATCH)
    await ctx.scheduler.runAfter(0, internal.items.purgeRemovedItem, {
      ownerId,
      itemId,
    });
}

export const purgeRemovedItem = internalMutation({
  args: { ownerId: v.string(), itemId: v.id("items") },
  returns: v.null(),
  handler: async (ctx, { ownerId, itemId }) => {
    await purgeHistory(ctx, ownerId, itemId);
    return null;
  },
});

/** Optional narrowing shared by browsing and search. `false` and absent both mean "no filter". */
const filterArgs = {
  source: v.optional(sourceKind),
  needsReview: v.optional(v.boolean()),
  inbox: v.optional(v.boolean()),
};

function pageOptions(opts: Infer<typeof paginationOptsValidator>) {
  return {
    ...opts,
    numItems: Math.min(opts.numItems, PREVIEW_PAGE_SIZE),
    maximumBytesRead: 1024 * 1024,
  };
}

/** Needs review implies inbox, so it wins when both are asked for. */
export const list = query({
  args: { paginationOpts: paginationOptsValidator, ...filterArgs },
  returns: itemPage,
  handler: async (ctx, args) =>
    listItemsPage(ctx, await requireOwner(ctx), args),
});

type ItemFilters = {
  source?: Infer<typeof sourceKind>;
  needsReview?: boolean;
  inbox?: boolean;
};
type ItemPageArgs = ItemFilters & {
  paginationOpts: Infer<typeof paginationOptsValidator>;
};

export async function listRawItemsPage(
  ctx: QueryCtx,
  ownerId: string,
  { paginationOpts, source, needsReview, inbox }: ItemPageArgs,
) {
  validatePagination(paginationOpts);
  const opts = pageOptions(paginationOpts);
  const items = ctx.db.query("items");
  const page = await (
    needsReview
      ? source
        ? items.withIndex("by_owner_role_review_source", (q) =>
            q
              .eq("ownerId", ownerId)
              .eq("libraryRole", undefined)
              .eq("needsReview", true)
              .eq("sourceKind", source),
          )
        : items.withIndex("by_owner_role_review", (q) =>
            q
              .eq("ownerId", ownerId)
              .eq("libraryRole", undefined)
              .eq("needsReview", true),
          )
      : inbox
        ? source
          ? items.withIndex("by_owner_role_inbox_source", (q) =>
              q
                .eq("ownerId", ownerId)
                .eq("libraryRole", undefined)
                .eq("inbox", true)
                .eq("sourceKind", source),
            )
          : items.withIndex("by_owner_role_inbox", (q) =>
              q
                .eq("ownerId", ownerId)
                .eq("libraryRole", undefined)
                .eq("inbox", true),
            )
        : source
          ? items.withIndex("by_owner_role_source", (q) =>
              q
                .eq("ownerId", ownerId)
                .eq("libraryRole", undefined)
                .eq("sourceKind", source),
            )
          : items.withIndex("by_owner_role", (q) =>
              q.eq("ownerId", ownerId).eq("libraryRole", undefined),
            )
  )
    .order("desc")
    .paginate(opts);
  return {
    ...page,
    page: page.page.filter(
      (item) => item.ownerId === ownerId && isNormalItem(item),
    ),
  };
}

export async function listItemsPage(
  ctx: QueryCtx,
  ownerId: string,
  args: ItemPageArgs,
) {
  const page = await listRawItemsPage(ctx, ownerId, args);
  return {
    ...page,
    page: await previewItems(ctx, ownerId, page.page),
  };
}

/** Full-text search over the owner's items, best match first (Convex ranks the results). */
export const search = query({
  args: {
    query: v.string(),
    paginationOpts: paginationOptsValidator,
    ...filterArgs,
  },
  returns: itemPage,
  handler: async (ctx, args) =>
    searchItemsPage(ctx, await requireOwner(ctx), args),
});

export async function searchRawItemsPage(
  ctx: QueryCtx,
  ownerId: string,
  {
    query: raw,
    paginationOpts,
    source,
    needsReview,
    inbox,
  }: ItemPageArgs & { query: string },
) {
  validatePagination(paginationOpts);
  const text = validateSearchQuery(raw);
  const page = await ctx.db
    .query("items")
    .withSearchIndex("search_text", (q) => {
      let found = q
        .search("searchText", text)
        .eq("ownerId", ownerId)
        .eq("libraryRole", undefined);
      if (source) found = found.eq("sourceKind", source);
      if (needsReview) found = found.eq("needsReview", true);
      if (inbox) found = found.eq("inbox", true);
      return found;
    })
    .paginate(pageOptions(paginationOpts));
  return {
    ...page,
    page: page.page.filter(
      (item) => item.ownerId === ownerId && isNormalItem(item),
    ),
  };
}

export async function searchItemsPage(
  ctx: QueryCtx,
  ownerId: string,
  args: ItemPageArgs & { query: string },
) {
  const page = await searchRawItemsPage(ctx, ownerId, args);
  return {
    ...page,
    page: await previewItems(ctx, ownerId, page.page),
  };
}

/** Counters for the sidebar badge and library heading; one document, never a scan. */
export const stats = query({
  args: {},
  returns: v.object({
    total: v.number(),
    inbox: v.number(),
    needsReview: v.number(),
  }),
  handler: async (ctx) => {
    const ownerId = await requireOwner(ctx);
    const row = await ctx.db
      .query("ownerStats")
      .withIndex("by_owner", (q) => q.eq("ownerId", ownerId))
      .unique();
    return {
      total: row?.total ?? 0,
      inbox: row?.inbox ?? 0,
      needsReview: row?.needsReview ?? 0,
    };
  },
});

export const PREVIEW_PAGE_SIZE = 10;
/** Most images a detail or preview reads. */
const DETAIL_IMAGES = 10;
const PREVIEW_LABELS = 3;
const PREVIEW_RUNS = 3;

function previewItem(item: Doc<"items">) {
  return {
    ...(item.visualCapture
      ? {
          visualCapture: {
            kind: item.visualCapture.kind,
            width: item.visualCapture.width,
            height: item.visualCapture.height,
          },
        }
      : {}),
    _id: item._id,
    _creationTime: item._creationTime,
    inputType: item.inputType,
    originalInput: item.originalInput.slice(0, 160),
    ...(item.sourceMetadata?.title
      ? { sourceMetadata: { title: item.sourceMetadata.title.slice(0, 512) } }
      : {}),
    enrichmentStatus: item.enrichmentStatus,
    captureSource: item.captureSource,
    ...(item.originalUrl
      ? { originalUrl: item.originalUrl.slice(0, 512) }
      : {}),
  };
}

// A page is normally at most PREVIEW_PAGE_SIZE Items, but a reactive range can
// hold more; all are returned, because the cursor has already moved past them.
// Each reads at most 4 included
// links (the fourth only proves overflow), 3 Label documents and 3 runs.
export async function previewItems(
  ctx: QueryCtx,
  ownerId: string,
  items: Doc<"items">[],
) {
  const labelCache = new Map<Id<"labels">, Promise<Doc<"labels"> | null>>();
  const getLabel = (labelId: Id<"labels">) => {
    let pending = labelCache.get(labelId);
    if (!pending) {
      pending = ctx.db.get(labelId);
      labelCache.set(labelId, pending);
    }
    return pending;
  };
  return Promise.all(
    items
      .filter((item) => item.ownerId === ownerId && isNormalItem(item))
      .map(async (item) => {
        const included = await ctx.db
          .query("itemLabels")
          .withIndex("by_owner_item_decision", (q) =>
            q
              .eq("ownerId", ownerId)
              .eq("itemId", item._id)
              .eq("manualDecision", "include"),
          )
          .take(PREVIEW_LABELS + 1);
        // Unsure labels come first so a row never hides the ones that need a decision.
        const unsureLinks = item.needsReview
          ? await ctx.db
              .query("itemLabels")
              .withIndex("by_owner_item_unsure", (q) =>
                q
                  .eq("ownerId", ownerId)
                  .eq("itemId", item._id)
                  .eq("manualDecision", "include")
                  .eq("unsure", true),
              )
              .take(PREVIEW_LABELS + 1)
          : [];
        const links = unsureLinks.length
          ? (() => {
              const unsureIds = new Set(unsureLinks.map((link) => link._id));
              return [
                ...unsureLinks,
                ...included.filter((link) => !unsureIds.has(link._id)),
              ];
            })()
          : included;
        const found = await Promise.all(
          links.slice(0, PREVIEW_LABELS).map(async (link) => ({
            link,
            label: await getLabel(link.labelId),
          })),
        );
        const labels = found.flatMap(({ link, label }) =>
          label && label.ownerId === ownerId
            ? [
                {
                  _id: label._id,
                  name: label.name,
                  ...(isUnsureLink(link) && {
                    unsure: true,
                    ...(link.confidence !== undefined && {
                      confidence: link.confidence,
                    }),
                    ...(link.provider && { provider: link.provider }),
                    ...(link.model !== undefined && { model: link.model }),
                  }),
                },
              ]
            : [],
        );
        const unsureCount = unsureLinks.filter(isUnsureLink).length;
        const image = await previewImage(ctx, item, DETAIL_IMAGES);
        // A few recent runs are enough to tell whether labeling is in flight.
        const runs = await ctx.db
          .query("processingRuns")
          .withIndex("by_owner_item", (q) =>
            q.eq("ownerId", ownerId).eq("itemId", item._id),
          )
          .order("desc")
          .take(PREVIEW_RUNS);
        const labeling = runs.some(
          (run) => run.kind === "decision" && run.status === "pending",
        );
        return {
          ...previewItem(item),
          labels,
          labelCount: links.length,
          ...(image ?? {}),
          ...(unsureCount > 0 && { unsureCount }),
          ...(labeling && { labeling }),
        };
      }),
  );
}
