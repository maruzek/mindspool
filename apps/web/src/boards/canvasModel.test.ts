import { expect, it } from "vitest";
import { columnAt, moveCard } from "./canvasModel";
import type { BoardPreview, Layout } from "./types";
it("excludes the moving card from its own column insertion index", () => {
  const layout: Layout = {
    connections: [],
    elements: [
      {
        key: "column",
        data: { type: "column", title: "Stack", x: 0, y: 0, width: 400 },
      },
      ...["a", "b", "c"].map((key, order) => ({
        key,
        data: {
          type: "item" as const,
          itemId: key as never,
          membership: "current",
          columnKey: "column",
          order,
          x: 16,
          y: 48 + order * 136,
          width: 368,
          imageHeight: 200,
          textHeight: 120,
          mode: "text" as const,
        },
      })),
    ],
  };
  const operations = moveCard(
    layout,
    layout.elements[1]!,
    { x: 16, y: 150 },
    [],
  );
  expect(
    operations
      .filter((op) => op.type === "set" && op.data.type === "item")
      .map((op) =>
        op.type === "set"
          ? [op.key, op.data.type === "item" ? op.data.order : -1]
          : [],
      ),
  ).toEqual([
    ["a", 0],
    ["b", 1],
    ["c", 2],
  ]);
});

it("computes column bounds and stacking identically from preview arrays and maps", () => {
  const layout: Layout = {
    connections: [],
    elements: [
      {
        key: "column",
        data: { type: "column", title: "Media", x: 0, y: 0, width: 400 },
      },
      {
        key: "a",
        data: {
          type: "item",
          itemId: "item-a" as never,
          membership: "current",
          columnKey: "column",
          order: 0,
          x: 16,
          y: 48,
          width: 368,
          imageHeight: 200,
          textHeight: 120,
          mode: "combined",
        },
      },
      {
        key: "b",
        data: {
          type: "item",
          itemId: "item-b" as never,
          membership: "current",
          x: 600,
          y: 0,
          width: 300,
          imageHeight: 200,
          textHeight: 120,
          mode: "combined",
        },
      },
    ],
  };
  const previews: BoardPreview[] = [
    {
      itemId: "item-a" as never,
      title: "With image",
      body: "Body",
      source: "web",
      originalUrl: null,
      hasText: true,
      imageUrl: "https://example.com/a.png",
      labels: [],
    },
    {
      itemId: "item-b" as never,
      title: "No image",
      body: "Body",
      source: "note",
      originalUrl: null,
      hasText: true,
      imageUrl: null,
      labels: [],
    },
  ];
  const previewMap = new Map(previews.map((p) => [p.itemId, p]));
  // Card "a" has combined height 320 (200 + 120), so column height is 80 + 320 + 16 = 416.
  expect(columnAt(layout, { x: 100, y: 390 }, previews)).toEqual({
    column: layout.elements[0],
    order: 1,
  });
  expect(columnAt(layout, { x: 100, y: 390 }, previewMap)).toEqual({
    column: layout.elements[0],
    order: 1,
  });
  expect(
    moveCard(layout, layout.elements[2]!, { x: 100, y: 390 }, previewMap),
  ).toEqual(
    moveCard(layout, layout.elements[2]!, { x: 100, y: 390 }, previews),
  );
});
