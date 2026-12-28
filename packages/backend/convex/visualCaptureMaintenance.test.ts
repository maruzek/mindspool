import { convexTest } from "convex-test";
import { expect, it, vi } from "vitest";
import type { GenericDatabaseWriter, SystemDataModel } from "convex/server";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { runVisualCaptureMaintenance } from "./visualCaptureMaintenance";

it("wraps bounded storage scans, reclaims crash and late writes, and retains unrelated and completed files", async () => {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: "alice" });
  async function capture() {
    const { captureId } = await alice.mutation(api.visualCaptures.begin, {
      context: {
        captureKey: `visual:${crypto.randomUUID()}`,
        kind: "viewport",
        pageUrl: "https://example.com",
        capturedAt: 1000,
      },
    });
    const attempt = await alice.mutation(
      internal.visualCaptureState.claimUpload,
      { captureId, digest: "a".repeat(64) },
    );
    return { captureId, ...attempt };
  }
  async function file(nonce?: string) {
    const type = nonce ? `image/png; mindspool-attempt=${nonce}` : "image/png";
    const id = await t.run((ctx) =>
      ctx.storage.store(new Blob(["fixture"], { type })),
    );
    await t.run((ctx) =>
      (ctx.db as unknown as GenericDatabaseWriter<SystemDataModel>).patch(id, {
        contentType: type,
      }),
    );
    return id;
  }
  const abandoned = await capture();
  const orphan = await file(abandoned.nonce); // crash before registration
  const completed = await capture();
  const attached = await file(completed.nonce);
  await t.run(async (ctx) => {
    await ctx.db.patch(abandoned.captureId, { expiresAt: Date.now() - 1 });
    await ctx.db.patch(completed.captureId, {
      state: "complete",
      storageId: attached,
    });
    await ctx.db.patch(completed.attemptId, {
      state: "attached",
      storageId: attached,
    });
  });
  const legacy = await file();
  const foreign = await file(crypto.randomUUID());
  for (let n = 0; n < 52; n++) await file();
  const first = await t.mutation(internal.visualCaptureMaintenance.run, {});
  expect(first.scanned).toBe(50);
  expect(
    (
      await alice.query(api.visualCaptures.status, {
        captureId: abandoned.captureId,
      })
    ).state,
  ).toBe("expired");
  const late = await file(abandoned.nonce); // write after expiry and cursor advancement
  for (let n = 0; n < 4; n++)
    await t.mutation(internal.visualCaptureMaintenance.run, {});
  for (const id of [orphan, late])
    expect(await t.run((ctx) => ctx.db.system.get(id))).toBeNull();
  for (const id of [attached, legacy, foreign])
    expect(await t.run((ctx) => ctx.db.system.get(id))).not.toBeNull();
});

it("skips no-op cursor writes on repeated empty runs while still cleaning expired captures and abandoned files", async () => {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: "alice" });

  // Repeated runs on an empty _storage neither insert nor patch a cursor doc.
  for (let i = 0; i < 2; i++) {
    const result = await t.run(async (ctx) => {
      const insertSpy = vi.spyOn(ctx.db, "insert");
      const patchSpy = vi.spyOn(ctx.db, "patch");
      const res = await runVisualCaptureMaintenance(ctx);
      expect(insertSpy).not.toHaveBeenCalled();
      expect(patchSpy).not.toHaveBeenCalled();
      return res;
    });
    expect(result).toEqual({ scanned: 0, deleted: 0, expired: 0 });
  }
  expect(
    await t.run((ctx) => ctx.db.query("visualCaptureMaintenance").collect()),
  ).toEqual([]);

  // Pre-existing cursor: null doc is not patched on idle repeated runs.
  const scanId = await t.run((ctx) =>
    ctx.db.insert("visualCaptureMaintenance", { key: "storage", cursor: null }),
  );
  for (let i = 0; i < 2; i++) {
    await t.run(async (ctx) => {
      const patchSpy = vi.spyOn(ctx.db, "patch");
      const res = await runVisualCaptureMaintenance(ctx);
      expect(res).toEqual({ scanned: 0, deleted: 0, expired: 0 });
      expect(patchSpy).not.toHaveBeenCalled();
    });
  }

  // Expired captures and abandoned files are still cleaned up without patching cursor: null.
  const { captureId } = await alice.mutation(api.visualCaptures.begin, {
    context: {
      captureKey: `visual:${crypto.randomUUID()}`,
      kind: "viewport",
      pageUrl: "https://example.com",
      capturedAt: 1000,
    },
  });
  const attempt = await alice.mutation(
    internal.visualCaptureState.claimUpload,
    { captureId, digest: "b".repeat(64) },
  );
  const type = `image/png; mindspool-attempt=${attempt.nonce}`;
  const orphanId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["orphan"], { type })),
  );
  await t.run(async (ctx) => {
    await (ctx.db as unknown as GenericDatabaseWriter<SystemDataModel>).patch(
      orphanId,
      { contentType: type },
    );
    await ctx.db.patch(captureId, { expiresAt: Date.now() - 1 });
  });

  const cleanup = await t.run(async (ctx) => {
    const patchSpy = vi.spyOn(ctx.db, "patch");
    const res = await runVisualCaptureMaintenance(ctx);
    expect(patchSpy).not.toHaveBeenCalledWith(scanId, expect.anything());
    return res;
  });
  expect(cleanup).toEqual({ scanned: 1, deleted: 1, expired: 1 });
  expect(await t.run((ctx) => ctx.db.system.get(orphanId))).toBeNull();
  expect(
    (await alice.query(api.visualCaptures.status, { captureId })).state,
  ).toBe("expired");
});
