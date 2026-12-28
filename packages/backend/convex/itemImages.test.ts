import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { previewImage } from "./itemImages";
import schema from "./schema";
import { modules } from "./test.setup";

const opts = { numItems: 20, cursor: null };
const image = (url: string) => ({
  kind: "external" as const,
  url,
  purpose: "image" as const,
});
const thumb = (url: string) => ({
  kind: "external" as const,
  url,
  purpose: "thumbnail" as const,
});

async function setup(imageAssets: Doc<"items">["imageAssets"]) {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: "alice" });
  const id = await alice.mutation(api.items.create, {
    originalInput: "a note",
    inputType: "text",
    captureSource: "web",
    captureKey: "k",
    imageAssets,
  });
  const preview = async () =>
    (await alice.query(api.items.list, { paginationOpts: opts })).page.find(
      (i) => i._id === id,
    );
  const detail = () => alice.query(api.items.detail, { id });
  return { t, alice, id, preview, detail };
}

describe("item images", () => {
  it("shows the first clip image and the gallery size", async () => {
    const { preview, detail } = await setup([
      image("https://a.test/1.jpg"),
      image("https://a.test/2.jpg"),
    ]);
    expect(await preview()).toMatchObject({
      thumbnailUrl: "https://a.test/1.jpg",
      imageCount: 2,
    });
    expect((await detail())?.images).toEqual([
      "https://a.test/1.jpg",
      "https://a.test/2.jpg",
    ]);
  });

  it("falls back to the page thumbnail only when the clip has no images", async () => {
    const only = await setup([thumb("https://a.test/og.png")]);
    expect(await only.preview()).toMatchObject({
      thumbnailUrl: "https://a.test/og.png",
      imageCount: 1,
    });
    const both = await setup([
      thumb("https://a.test/og.png"),
      image("https://a.test/clip.jpg"),
    ]);
    expect(await both.preview()).toMatchObject({
      thumbnailUrl: "https://a.test/clip.jpg",
      imageCount: 1,
    });
    expect((await both.detail())?.images).toEqual(["https://a.test/clip.jpg"]);
  });

  it("sets no image fields for items without images", async () => {
    const { preview, detail } = await setup([]);
    const row = await preview();
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty("thumbnailUrl");
    expect(row).not.toHaveProperty("imageCount");
    expect(await detail()).not.toHaveProperty("images");
  });

  it("resolves stored assets and never returns unsafe URLs", async () => {
    const { t, id, preview, detail } = await setup([]);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["img"])),
    );
    await t.run((ctx) =>
      ctx.db.patch(id as Id<"items">, {
        imageAssets: [
          image("javascript:alert(1)"),
          image("data:image/png;base64,AAAA"),
          { kind: "stored", storageId, purpose: "image" },
        ],
      }),
    );
    const urls = (await detail())?.images ?? [];
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^https?:\/\//);
    expect((await preview())?.imageCount).toBe(1);
  });

  it("caps the gallery at ten", async () => {
    const { t, id, detail, preview } = await setup([]);
    await t.run((ctx) =>
      ctx.db.patch(id as Id<"items">, {
        imageAssets: Array.from({ length: 14 }, (_, i) =>
          image(`https://a.test/${i}.jpg`),
        ),
      }),
    );
    expect((await detail())?.images).toHaveLength(10);
    expect((await preview())?.imageCount).toBe(10);
  });

  it("signs only the first stored image URL while counting up to ten", async () => {
    const { t, id } = await setup([]);
    const storageIds = await t.run((ctx) =>
      Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          ctx.storage.store(new Blob([`img-${i}`])),
        ),
      ),
    );
    await t.run((ctx) =>
      ctx.db.patch(id as Id<"items">, {
        imageAssets: storageIds.map((storageId) => ({
          kind: "stored" as const,
          storageId,
          purpose: "image" as const,
        })),
      }),
    );
    const getUrl = vi.fn();
    const result = await t.run(async (ctx) => {
      const item = (await ctx.db.get(id as Id<"items">))!;
      const storage = new Proxy(ctx.storage, {
        get(target, key) {
          if (key === "getUrl")
            return async (storageId: Id<"_storage">) => {
              getUrl(storageId);
              return target.getUrl(storageId);
            };
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return previewImage({ ...ctx, storage }, item, 10);
    });
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(getUrl).toHaveBeenCalledWith(storageIds[0]);
    expect(result).toMatchObject({
      thumbnailUrl: expect.stringMatching(/^https?:\/\//),
      imageCount: 10,
    });
  });

  it("skips missing stored blobs before the first valid image and drops them from imageCount", async () => {
    const { t, id, preview } = await setup([]);
    const [missingId, validId] = await t.run(async (ctx) => {
      const first = await ctx.storage.store(new Blob(["gone"]));
      const second = await ctx.storage.store(new Blob(["kept"]));
      await ctx.storage.delete(first);
      return [first, second] as const;
    });
    await t.run((ctx) =>
      ctx.db.patch(id as Id<"items">, {
        imageAssets: [
          { kind: "stored", storageId: missingId, purpose: "image" },
          { kind: "stored", storageId: validId, purpose: "image" },
        ],
      }),
    );
    expect(await preview()).toMatchObject({
      thumbnailUrl: expect.stringMatching(/^https?:\/\//),
      imageCount: 1,
    });

    await t.run((ctx) =>
      ctx.db.patch(id as Id<"items">, {
        imageAssets: [
          { kind: "stored", storageId: missingId, purpose: "image" },
        ],
      }),
    );
    const row = await preview();
    expect(row).not.toHaveProperty("thumbnailUrl");
    expect(row).not.toHaveProperty("imageCount");
  });

  it("avoids storage.getUrl entirely when an external image comes first", async () => {
    const { t, id } = await setup([]);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["stored"])),
    );
    await t.run((ctx) =>
      ctx.db.patch(id as Id<"items">, {
        imageAssets: [
          image("https://a.test/first.jpg"),
          { kind: "stored", storageId, purpose: "image" },
        ],
      }),
    );
    const getUrl = vi.fn();
    const result = await t.run(async (ctx) => {
      const item = (await ctx.db.get(id as Id<"items">))!;
      const storage = new Proxy(ctx.storage, {
        get(target, key) {
          if (key === "getUrl")
            return async (sid: Id<"_storage">) => {
              getUrl(sid);
              return target.getUrl(sid);
            };
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return previewImage({ ...ctx, storage }, item, 10);
    });
    expect(getUrl).not.toHaveBeenCalled();
    expect(result).toEqual({
      thumbnailUrl: "https://a.test/first.jpg",
      imageCount: 2,
    });
  });
});
