import { convexTest } from "convex-test";
import { expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

it("releases an unsettled decision hold when a source is deleted before cleanup runs", async () => {
  vi.useFakeTimers();
  try {
    const t = convexTest(schema, modules);
    const a = t.withIdentity({ subject: "alice" });
    const itemId = await a.mutation(api.items.create, {
      inputType: "text",
      originalInput: "A saved legacy post awaiting a classification result",
      captureSource: "web",
      captureKey: "legacy",
    });
    await a.mutation(api.labels.create, { name: "Reading" });
    await a.mutation(api.decisions.classify, { itemId, model: "clef-flash" });
    expect(
      (await t.run((ctx) => ctx.db.query("aiUsage").first()))!.reserved,
    ).toBeGreaterThan(0);
    await t.mutation(internal.tweetSourceState.convert, { itemId });
    await a.mutation(api.items.remove, { id: itemId });
    expect(
      (await t.run((ctx) => ctx.db.query("aiUsage").first()))!.reserved,
    ).toBe(0);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(
      (await t.run((ctx) => ctx.db.query("aiUsage").first()))!.reserved,
    ).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("purges tweetLinkReceipts in bounded batches when a tweet source is deleted", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  try {
    const t = convexTest(schema, modules);
    const a = t.withIdentity({ subject: "alice" });
    const tweetId = await a.mutation(api.items.create, {
      inputType: "url",
      originalInput: "https://x.com/someone/status/10",
      extractedText: "Links: https://example.org/a https://example.org/b",
      captureSource: "extension",
      captureKey: "x:10",
    });
    const otherTweetId = await a.mutation(api.items.create, {
      inputType: "url",
      originalInput: "https://x.com/someone/status/11",
      extractedText: "Keep: https://example.org/c",
      captureSource: "extension",
      captureKey: "x:11",
    });
    const ownerId = (await a.query(api.identity.current, {})).ownerId;
    // Seed extra receipts so deletion exercises more than one DELETE_BATCH (100).
    await t.run(async (ctx) => {
      for (let i = 0; i < 105; i++)
        await ctx.db.insert("tweetLinkReceipts", {
          ownerId,
          tweetId,
          urlKey: `example.org/extra-${i}`,
        });
    });
    await a.mutation(api.items.remove, { id: tweetId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const remaining = await t.run((ctx) =>
      ctx.db.query("tweetLinkReceipts").collect(),
    );
    expect(remaining.filter((r) => r.tweetId === tweetId)).toEqual([]);
    expect(remaining.filter((r) => r.tweetId === otherTweetId)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
