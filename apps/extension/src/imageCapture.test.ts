import { expect, it, vi } from "vitest";
import {
  downloadImage,
  rasterDimensions,
  selectedImageContext,
} from "./imageCapture";

function png(width = 100, height = 80) {
  const bytes = new Uint8Array(32);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
it("bounds source dimensions before browser decoding", () => {
  expect(rasterDimensions(png())).toMatchObject({
    width: 100,
    height: 80,
    contentType: "image/png",
  });
  expect(() => rasterDimensions(png(6000, 6000))).toThrow("too_large");
  expect(() =>
    rasterDimensions(new TextEncoder().encode('<svg width="999999"/>')),
  ).toThrow("image_unavailable");
});
it("fetches without credentials and refuses ungranted redirect origins", async () => {
  const requested: string[] = [];
  await expect(
    downloadImage(
      "https://images.example/image.png",
      async (origin) => origin === "https://images.example",
      async (url, options) => {
        requested.push(String(url));
        expect(options?.credentials).toBe("omit");
        expect(options?.redirect).toBe("manual");
        return new Response(null, {
          status: 302,
          headers: { Location: "https://other.example/image.png" },
        });
      },
    ),
  ).rejects.toThrow("image_unavailable");
  expect(requested).toEqual(["https://images.example/image.png"]);
});
it("refuses oversized streamed sources even when the header lies", async () => {
  await expect(
    downloadImage(
      "https://images.example/image.png",
      async () => true,
      async () =>
        new Response(new Uint8Array(16 * 1024 * 1024 + 1), {
          headers: { "Content-Length": "1" },
        }),
    ),
  ).rejects.toThrow("too_large");
});
it("omits ambiguous local provenance for repeated image URLs", () => {
  document.body.innerHTML =
    '<article><a href="https://design.example"><img src="https://images.example/p.png"></a></article><article><a href="https://other.example"><img src="https://images.example/p.png"></a></article>';
  expect(selectedImageContext("https://images.example/p.png")).toEqual({});
});
it("preserves an unambiguous X post despite profile and attachment links", () => {
  vi.stubGlobal("location", new URL("https://x.com/home"));
  try {
    document.body.innerHTML =
      '<article><a href="https://x.com/designer">Designer</a><a href="https://x.com/designer/status/123">Post</a><a href="https://x.com/designer/status/123/photo/1"><img src="https://images.example/p.png"></a></article>';
    expect(selectedImageContext("https://images.example/p.png").entryUrl).toBe(
      "https://x.com/designer/status/123",
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

function withCanvasImage(src: string, width = 120, height = 90) {
  document.body.innerHTML = `<img src="${src}">`;
  const img = document.querySelector("img")!;
  Object.defineProperty(img, "naturalWidth", { value: width, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: height, configurable: true });
  const getContext = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  const toDataURL = vi
    .spyOn(HTMLCanvasElement.prototype, "toDataURL")
    .mockReturnValue("data:image/png;base64,still");
  return () => {
    getContext.mockRestore();
    toDataURL.mockRestore();
  };
}

it.each([
  "https://example.com/photo.png",
  "https://example.com/photo.jpg",
  "https://example.com/photo.jpeg",
  "https://example.com/photo.webp",
  "data:image/png;base64,iVBORw0KGgo=",
])("does not flag static same-origin image %s as an animation still", (src) => {
  const restore = withCanvasImage(src);
  try {
    expect(selectedImageContext(src)).toMatchObject({
      dataUrl: "data:image/png;base64,still",
      width: 120,
      height: 90,
      isAnimationStill: false,
    });
  } finally {
    restore();
  }
});

it("flags animated GIF, APNG, and animated WebP data URLs as animation stills", () => {
  const animatedWebpBytes = new Uint8Array(30);
  animatedWebpBytes.set(new TextEncoder().encode("RIFF"), 0);
  animatedWebpBytes.set(new TextEncoder().encode("WEBPVP8X"), 8);
  animatedWebpBytes[20] = 2; // animation flag
  const animatedWebpDataUrl = `data:image/webp;base64,${btoa(String.fromCharCode(...animatedWebpBytes))}`;
  const staticWebpBytes = new Uint8Array(30);
  staticWebpBytes.set(new TextEncoder().encode("RIFF"), 0);
  staticWebpBytes.set(new TextEncoder().encode("WEBPVP8X"), 8);
  staticWebpBytes[20] = 0;
  const staticWebpDataUrl = `data:image/webp;base64,${btoa(String.fromCharCode(...staticWebpBytes))}`;

  for (const src of [
    "https://example.com/loop.gif",
    "https://example.com/loop.gif?v=2",
    "https://example.com/loop.apng",
    "https://cdn.example.com/media?format=gif",
    "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
    animatedWebpDataUrl,
  ]) {
    const restore = withCanvasImage(src);
    try {
      expect(selectedImageContext(src).isAnimationStill).toBe(true);
    } finally {
      restore();
    }
  }

  const restoreStatic = withCanvasImage(staticWebpDataUrl);
  try {
    expect(selectedImageContext(staticWebpDataUrl).isAnimationStill).toBe(false);
  } finally {
    restoreStatic();
  }
});
