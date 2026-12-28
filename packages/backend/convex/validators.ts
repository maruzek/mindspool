import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, v } from "convex/values";

export const captureSource = v.union(
  v.literal("web"),
  v.literal("mobile"),
  v.literal("extension"),
);
export const inputType = v.union(v.literal("url"), v.literal("text"));
export const asset = v.union(
  v.object({
    kind: v.literal("external"),
    url: v.string(),
    purpose: v.union(
      v.literal("image"),
      v.literal("screenshot"),
      v.literal("thumbnail"),
    ),
  }),
  v.object({
    kind: v.literal("stored"),
    storageId: v.id("_storage"),
    purpose: v.union(
      v.literal("image"),
      v.literal("screenshot"),
      v.literal("thumbnail"),
    ),
  }),
);
export const sourceKind = v.union(
  v.literal("x"),
  v.literal("instagram"),
  v.literal("tiktok"),
  v.literal("youtube"),
  v.literal("reddit"),
  v.literal("web"),
  v.literal("note"),
);
export const redditPostInput = v.object({
  id: v.string(),
  title: v.string(),
  author: v.optional(v.string()),
  subreddit: v.optional(v.string()),
  text: v.string(),
  outboundUrl: v.optional(v.string()),
  images: v.array(v.string()),
});
export const redditCommentInput = v.object({
  id: v.string(),
  postId: v.string(),
  author: v.optional(v.string()),
  text: v.string(),
});
export const redditCapture = v.object({
  postId: v.string(),
  postText: v.string(),
  outboundUrl: v.optional(v.string()),
  comments: v.array(
    v.object({
      commentId: v.string(),
      postId: v.string(),
      permalink: v.string(),
      author: v.optional(v.string()),
      text: v.string(),
      capturedAt: v.number(),
    }),
  ),
});
export const visualCaptureKind = v.union(
  v.literal("viewport"),
  v.literal("region"),
  v.literal("full-page"),
  v.literal("image"),
);
export const visualContentType = v.union(
  v.literal("image/png"),
  v.literal("image/jpeg"),
  v.literal("image/webp"),
);
export const captureContextFields = {
  captureKey: v.string(),
  kind: visualCaptureKind,
  pageUrl: v.string(),
  capturedAt: v.number(),
  canonicalUrl: v.optional(v.string()),
  previewImageUrl: v.optional(v.string()),
  sourceImageUrl: v.optional(v.string()),
  entryUrl: v.optional(v.string()),
  designSiteUrl: v.optional(v.string()),
  isAnimationStill: v.optional(v.boolean()),
  sourceMetadata: v.optional(
    v.object({
      title: v.optional(v.string()),
      description: v.optional(v.string()),
      author: v.optional(v.string()),
      siteName: v.optional(v.string()),
    }),
  ),
};
export const visualCaptureMetadata = v.object({
  ...captureContextFields,
  width: v.number(),
  height: v.number(),
  contentType: visualContentType,
});
export const visualCapturePreview = v.object({
  kind: visualCaptureKind,
  width: v.number(),
  height: v.number(),
});
export const visualCaptureState = v.union(
  v.literal("pending"),
  v.literal("uploading"),
  v.literal("verified"),
  v.literal("complete"),
  v.literal("cancelled"),
  v.literal("expired"),
);
export const visualCaptureFields = {
  ownerId: v.string(),
  captureKey: v.string(),
  context: v.object(captureContextFields),
  fingerprint: v.string(),
  state: visualCaptureState,
  expiresAt: v.number(),
  attemptId: v.optional(v.id("visualCaptureAttempts")),
  storageId: v.optional(v.id("_storage")),
  digest: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  contentType: v.optional(visualContentType),
  bytes: v.optional(v.number()),
  itemId: v.optional(v.id("items")),
};
export const visualAttemptFields = {
  captureId: v.id("visualCaptures"),
  nonce: v.string(),
  expiresAt: v.number(),
  state: v.union(v.literal("open"), v.literal("closed"), v.literal("attached")),
  storageId: v.optional(v.id("_storage")),
};
export const libraryRole = v.union(
  v.literal("tweet_pending"),
  v.literal("tweet_source"),
);

export const itemFields = {
  libraryRole: v.optional(libraryRole),
  tweetLinksVersion: v.optional(v.number()),
  ownerId: v.string(),
  captureKey: v.string(),
  captureSource,
  inputType,
  originalInput: v.string(),
  originalUrl: v.optional(v.string()),
  canonicalUrl: v.optional(v.string()),
  captureStatus: v.literal("captured"),
  enrichmentStatus: v.union(
    v.literal("not_started"),
    v.literal("pending"),
    v.literal("succeeded"),
    v.literal("failed"),
  ),
  sourceMetadata: v.optional(
    v.object({
      title: v.optional(v.string()),
      description: v.optional(v.string()),
      author: v.optional(v.string()),
      siteName: v.optional(v.string()),
    }),
  ),
  extractedText: v.optional(v.string()),
  redditCapture: v.optional(redditCapture),
  visualCapture: v.optional(visualCaptureMetadata),
  imageAssets: v.array(asset),
  updatedAt: v.number(),
  pendingEnrichmentRunId: v.optional(v.id("processingRuns")),
  /** Dedupe identity of a link (`urlKey` in schema/links.ts); absent on notes and on links saved before it existed. */
  urlKey: v.optional(v.string()),
  /** Set on a tweet once its links were turned into Items, so they are never made again. */
  linksExtracted: v.optional(v.boolean()),
  /** The tweet this link was first found in (tweetLinks.ts); may since have been deleted. */
  fromItemId: v.optional(v.id("items")),
  /** Exact child count plus a revision protecting the bounded legacy backfill. */
  linkedItemStats: v.optional(
    v.object({ count: v.optional(v.number()), revision: v.number() }),
  ),
  // Denormalized for search and filters; written only by itemState.ts.
  // Absent on items saved before these existed (flags absent = false).
  searchText: v.optional(v.string()),
  sourceKind: v.optional(sourceKind),
  needsReview: v.optional(v.boolean()),
  inbox: v.optional(v.boolean()),
};
export const itemDoc = v.object({
  _id: v.id("items"),
  _creationTime: v.number(),
  ...itemFields,
});
export const decisionProvider = v.union(
  v.literal("jev"),
  v.literal("clef"),
  v.literal("clef-flash"),
  v.literal("openai-decisions"),
);
export const itemPreview = v.object({
  visualCapture: v.optional(visualCapturePreview),
  _id: v.id("items"),
  _creationTime: v.number(),
  inputType,
  originalInput: v.string(),
  sourceMetadata: v.optional(v.object({ title: v.optional(v.string()) })),
  enrichmentStatus: itemFields.enrichmentStatus,
  captureSource,
  originalUrl: v.optional(v.string()),
  labels: v.array(
    v.object({
      _id: v.id("labels"),
      name: v.string(),
      /** A model label the owner has not confirmed, below the confident threshold. */
      unsure: v.optional(v.boolean()),
      /** The model's attribution, kept for unsure labels so a decision can be undone. */
      confidence: v.optional(v.number()),
      provider: v.optional(decisionProvider),
      model: v.optional(v.string()),
    }),
  ),
  labelCount: v.number(),
  /** First image to show for the item (clip image, else the page's og:image). */
  thumbnailUrl: v.optional(v.string()),
  /** Images in the item's gallery; set with `thumbnailUrl`. */
  imageCount: v.optional(v.number()),
  /** Unsure labels among the (at most four) links read for this preview. */
  unsureCount: v.optional(v.number()),
  /** A decision run is pending. */
  labeling: v.optional(v.boolean()),
});
export const itemDetail = v.object({
  visualCapture: v.optional(visualCaptureMetadata),
  _id: v.id("items"),
  _creationTime: v.number(),
  inputType,
  originalInput: v.string(),
  originalUrl: v.optional(v.string()),
  canonicalUrl: v.optional(v.string()),
  captureSource,
  enrichmentStatus: itemFields.enrichmentStatus,
  sourceMetadata: itemFields.sourceMetadata,
  extractedText: itemFields.extractedText,
  redditCapture: itemFields.redditCapture,
  /** Omitted when empty. */
  imageAssets: v.optional(v.array(asset)),
  /** Safe image URLs in display order (at most 10); omitted when empty. */
  images: v.optional(v.array(v.string())),
  /** The post this link was found in, while it still exists. */
  fromPost: v.optional(
    v.object({
      _id: v.id("items"),
      url: v.string(),
      title: v.optional(v.string()),
      excerpt: v.optional(v.string()),
    }),
  ),
});
export const itemPage = paginationResultValidator(itemPreview);
export const LABEL_DESCRIPTION_MAX = 500;
export const labelFields = {
  ownerId: v.string(),
  name: v.string(),
  normalizedName: v.string(),
  description: v.optional(v.string()),
};
export const labelDoc = v.object({
  _id: v.id("labels"),
  _creationTime: v.number(),
  ...labelFields,
});
export const sourceMetadata = itemFields.sourceMetadata;
export const enrichment = v.object({
  canonicalUrl: v.optional(v.string()),
  sourceMetadata,
  extractedText: v.optional(v.string()),
  imageAssets: v.optional(v.array(asset)),
});
export const suggestion = v.object({
  labelId: v.id("labels"),
  confidence: v.optional(v.number()),
});
export const itemLabelFields = {
  libraryRole: v.optional(libraryRole),
  boardGeneration: v.optional(v.number()),
  ownerId: v.string(),
  itemId: v.id("items"),
  labelId: v.id("labels"),
  manualDecision: v.union(v.literal("include"), v.literal("exclude")),
  updatedAt: v.number(),
  // Model attribution; absent origin means manual.
  origin: v.optional(v.union(v.literal("manual"), v.literal("model"))),
  provider: v.optional(decisionProvider),
  model: v.optional(v.string()),
  confidence: v.optional(v.number()),
  runId: v.optional(v.id("processingRuns")),
  confirmedAt: v.optional(v.number()),
  // Denormalized from the item (and the link's own state) so label-scoped
  // search and filters stay bounded; written only by itemState.ts.
  sourceKind: v.optional(sourceKind),
  unsure: v.optional(v.boolean()),
  searchText: v.optional(v.string()),
};
export const ownerStatsFields = {
  ownerId: v.string(),
  total: v.number(),
  inbox: v.number(),
  needsReview: v.number(),
  /** Bumped by every counter change, so a long recount can tell the counters moved under it. */
  generation: v.optional(v.number()),
};
export const runFields = {
  ownerId: v.string(),
  itemId: v.id("items"),
  kind: v.union(v.literal("enrichment"), v.literal("decision")),
  status: v.union(
    v.literal("pending"),
    v.literal("succeeded"),
    v.literal("failed"),
  ),
  provider: v.optional(decisionProvider),
  model: v.optional(v.string()),
  modality: v.union(
    v.literal("text"),
    v.literal("image"),
    v.literal("text_image"),
  ),
  questionVersion: v.string(),
  rubricVersion: v.optional(v.string()),
  suggestions: v.array(suggestion),
  labelsAsked: v.optional(v.number()),
  labelsTotal: v.optional(v.number()),
  category: v.optional(v.string()),
  rankingScore: v.optional(v.number()),
  error: v.optional(v.string()),
  latencyMs: v.optional(v.number()),
  costUsd: v.optional(v.number()),
  /** Neurons held against today's budget until the run settles or fails. */
  reservedNeurons: v.optional(v.number()),
  /** Actual usage recorded once, including a provider result arriving after cancellation. */
  actualInputTokens: v.optional(v.number()),
  /** Scheduled expiry timer to cancel once the run finishes or is removed. */
  expireJobId: v.optional(v.id("_scheduled_functions")),
  finishedAt: v.optional(v.number()),
};
export const runDoc = v.object({
  _id: v.id("processingRuns"),
  _creationTime: v.number(),
  ...runFields,
});
export { paginationOptsValidator };

export function validatePagination(opts: { numItems: number }) {
  if (
    !Number.isInteger(opts.numItems) ||
    opts.numItems < 1 ||
    opts.numItems > 100
  ) {
    throw new ConvexError({
      code: "INVALID_INPUT",
      message: "Page size must be between 1 and 100",
    });
  }
}

export function validateCapture(input: {
  inputType: "url" | "text";
  originalInput: string;
  captureKey: string;
}) {
  const limit = input.inputType === "url" ? 8192 : 100000;
  if (
    !input.originalInput.trim() ||
    input.originalInput.length > limit ||
    !input.captureKey.trim() ||
    input.captureKey.length > 128
  ) {
    throw new ConvexError({ code: "INVALID_INPUT", message: "Invalid input" });
  }
  if (input.inputType === "url") validateUrl(input.originalInput);
}

const invalidInput = (message = "Invalid input") =>
  new ConvexError({ code: "INVALID_INPUT", message });

/** Bounds for content a client scraped itself (the extension); see `items.create`. */
export function validateClipContent(input: {
  sourceMetadata?: {
    title?: string;
    description?: string;
    author?: string;
    siteName?: string;
  };
  extractedText?: string;
  imageAssets?: { kind: "external" | "stored"; url?: string }[];
}) {
  const meta = input.sourceMetadata;
  if (
    (meta?.title?.length ?? 0) > 300 ||
    (meta?.author?.length ?? 0) > 300 ||
    (meta?.siteName?.length ?? 0) > 300 ||
    (meta?.description?.length ?? 0) > 1000 ||
    (input.extractedText?.length ?? 0) > 100000
  )
    throw invalidInput();
  const images = input.imageAssets ?? [];
  if (images.length > 10) throw invalidInput("Too many images");
  for (const image of images) {
    // Clients may only reference external images; stored assets are ours to create.
    if (image.kind !== "external" || !image.url || image.url.length > 2048)
      throw invalidInput("Invalid image");
    let url: URL;
    try {
      url = new URL(image.url);
    } catch {
      throw invalidInput("Invalid image");
    }
    if (url.protocol !== "https:") throw invalidInput("Invalid image");
  }
}

export function validateUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConvexError({ code: "INVALID_INPUT", message: "Invalid URL" });
  }
  if (
    value.length > 8192 ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new ConvexError({ code: "INVALID_INPUT", message: "Invalid URL" });
  }
}

const MAX_QUERY_CHARS = 200;
// Convex rejects search expressions with more than 16 terms.
const MAX_QUERY_TERMS = 16;

/** Throws INVALID_INPUT for a query Convex search would reject or that is blank. */
export function validateSearchQuery(raw: string) {
  const query = raw.trim();
  if (
    !query ||
    query.length > MAX_QUERY_CHARS ||
    query.split(/\s+/).length > MAX_QUERY_TERMS
  )
    throw new ConvexError({
      code: "INVALID_INPUT",
      message: `Search must be 1 to ${MAX_QUERY_CHARS} characters and at most ${MAX_QUERY_TERMS} words`,
    });
  return query;
}
