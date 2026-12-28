import { v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { ownedBoard } from "./boards";
import { validItemElement } from "./boardState";
import { invalid } from "./boardValidators";
import { imageUrls } from "./itemImages";
import { sourceKindOf } from "./itemState";
import { visualCapturePreview } from "./validators";
export const preview = v.object({
  visualCapture: v.optional(visualCapturePreview),
  itemId: v.id("items"),
  title: v.string(),
  body: v.string(),
  source: v.string(),
  originalUrl: v.union(v.string(), v.null()),
  hasText: v.boolean(),
  imageUrl: v.union(v.string(), v.null()),
  labels: v.array(
    v.object({ id: v.id("labels"), name: v.string(), unsure: v.boolean() }),
  ),
});
export async function previewItem(ctx: QueryCtx, item: Doc<"items">) {
  const imageUrl = (await imageUrls(ctx, item, 1))[0] ?? null;
  const links = await ctx.db
    .query("itemLabels")
    .withIndex("by_owner_item_decision", (q) =>
      q
        .eq("ownerId", item.ownerId)
        .eq("itemId", item._id)
        .eq("manualDecision", "include"),
    )
    .take(4);
  const resolvedLabels = await Promise.all(
    links.map(async (link) => {
      const label = await ctx.db.get(link.labelId);
      return label?.ownerId === item.ownerId
        ? {
            id: label._id,
            name: label.name,
            unsure: Boolean(link.unsure),
          }
        : null;
    }),
  );
  const labels = resolvedLabels.filter((label) => label !== null);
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
    itemId: item._id,
    title: (
      item.sourceMetadata?.title ||
      (item.inputType === "text"
        ? item.originalInput.split("\n")[0]
        : item.originalUrl) ||
      "Saved item"
    ).slice(0, 200),
    body: (
      item.extractedText ||
      item.sourceMetadata?.description ||
      item.originalInput
    ).slice(0, 1000),
    source: sourceKindOf(item),
    originalUrl:
      item.originalUrl && /^https?:\/\//i.test(item.originalUrl)
        ? item.originalUrl
        : null,
    hasText: Boolean(
      (
        item.extractedText ||
        item.sourceMetadata?.description ||
        (item.inputType === "text" ? item.originalInput : "")
      ).trim() || item.sourceMetadata?.title?.trim(),
    ),
    imageUrl,
    labels,
  };
}
export const placed = query({
  args: { boardId: v.id("boards"), keys: v.array(v.string()) },
  returns: v.array(preview),
  handler: async (ctx, { boardId, keys }) => {
    const board = await ownedBoard(ctx, boardId);
    if (keys.length > 20) invalid("Preview batch exceeds 20");
    const previews = await Promise.all(
      Array.from(new Set(keys), async (key) => {
        const element = await ctx.db
          .query("boardElements")
          .withIndex("by_owner_board_key", (q) =>
            q
              .eq("ownerId", board.ownerId)
              .eq("boardId", boardId)
              .eq("key", key),
          )
          .unique();
        if (!element) return null;
        const item = await validItemElement(ctx, board, element);
        return item ? previewItem(ctx, item) : null;
      }),
    );
    return previews.filter((item) => item !== null);
  },
});
