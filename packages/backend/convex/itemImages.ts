import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";

const SAFE_URL = /^https?:\/\//i;

function displayAssets(item: Pick<Doc<"items">, "imageAssets">) {
  const images = item.imageAssets.filter((a) => a.purpose !== "thumbnail");
  return images.length
    ? images
    : item.imageAssets.filter((a) => a.purpose === "thumbnail");
}

/**
 * The item's images in display order, as safe `http(s)` URLs. Clip images come
 * first; a page's thumbnail (og:image) is used only when the clip has none.
 */
export async function imageUrls(
  ctx: QueryCtx,
  item: Pick<Doc<"items">, "imageAssets">,
  limit: number,
) {
  const urls: string[] = [];
  for (const asset of displayAssets(item)) {
    if (urls.length >= limit) break;
    const url =
      asset.kind === "stored"
        ? await ctx.storage.getUrl(asset.storageId)
        : asset.url;
    if (url && SAFE_URL.test(url)) urls.push(url);
  }
  return urls;
}

/**
 * Resolves only the first safe display image URL while counting up to `maxCount`
 * displayable images, avoiding `storage.getUrl` calls for the rest.
 */
export async function previewImage(
  ctx: QueryCtx,
  item: Pick<Doc<"items">, "imageAssets">,
  maxCount: number,
): Promise<{ thumbnailUrl: string; imageCount: number } | null> {
  const assets = displayAssets(item);
  let thumbnailUrl: string | undefined;
  let imageCount = 0;
  for (const asset of assets) {
    if (imageCount >= maxCount) break;
    if (asset.kind === "external") {
      if (!SAFE_URL.test(asset.url)) continue;
      thumbnailUrl ??= asset.url;
      imageCount++;
      continue;
    }
    if (thumbnailUrl === undefined) {
      const url = await ctx.storage.getUrl(asset.storageId);
      if (!url || !SAFE_URL.test(url)) continue;
      thumbnailUrl = url;
    }
    imageCount++;
  }
  return thumbnailUrl ? { thumbnailUrl, imageCount } : null;
}
