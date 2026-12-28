import type { Element, Layout, Operation, BoardPreview } from "./types";
import { attachCard, detachCard, stackColumn } from "./columnLayout";
import { effectiveCard } from "./cardContent";
import { cardHeight } from "./cardGeometry";

type PreviewLookup =
  readonly BoardPreview[] | ReadonlyMap<string, BoardPreview>;

function toPreviewMap(
  previews: PreviewLookup,
): ReadonlyMap<string, BoardPreview> {
  return Array.isArray(previews)
    ? new Map(previews.map((p) => [p.itemId, p]))
    : (previews as ReadonlyMap<string, BoardPreview>);
}

export function columnAt(
  layout: Layout,
  point: { x: number; y: number },
  previews: PreviewLookup,
  excludeKey?: string,
) {
  const previewById = toPreviewMap(previews);
  const childrenByColumn = new Map<
    string,
    (Element & { data: Extract<Element["data"], { type: "item" }> })[]
  >();
  for (const element of layout.elements) {
    if (element.data.type !== "item" || !element.data.columnKey) continue;
    let list = childrenByColumn.get(element.data.columnKey);
    if (!list) {
      list = [];
      childrenByColumn.set(element.data.columnKey, list);
    }
    list.push(
      element as Element & { data: Extract<Element["data"], { type: "item" }> },
    );
  }
  for (let i = layout.elements.length - 1; i >= 0; i--) {
    const column = layout.elements[i]!;
    if (column.data.type !== "column") continue;
    const children = childrenByColumn.get(column.key) ?? [];
    const height =
      80 +
      children.reduce((n, e) => {
        const preview = previewById.get(e.data.itemId);
        return (
          n +
          cardHeight(
            effectiveCard(e.data, preview),
            Boolean(preview?.imageUrl),
          ) +
          16
        );
      }, 0);
    if (
      point.x >= column.data.x &&
      point.x <= column.data.x + column.data.width &&
      point.y >= column.data.y &&
      point.y <= column.data.y + height
    ) {
      const order = children
        .filter((e) => e.key !== excludeKey)
        .filter((e) => {
          const preview = previewById.get(e.data.itemId);
          return (
            point.y >
            e.data.y +
              cardHeight(
                effectiveCard(e.data, preview),
                Boolean(preview?.imageUrl),
              ) /
                2
          );
        }).length;
      return { column, order };
    }
  }
  return undefined;
}
export function moveCard(
  layout: Layout,
  card: Element,
  point: { x: number; y: number },
  previews: PreviewLookup,
): Operation[] {
  if (card.data.type !== "item") return [];
  const previewById = toPreviewMap(previews);
  const item = { ...card, data: card.data };
  const target = columnAt(layout, point, previewById, card.key);
  const moved =
    target && target.column.data.type === "column"
      ? attachCard(
          item,
          { ...target.column, data: target.column.data },
          target.order,
        )
      : card.data.columnKey
        ? detachCard(item, point)
        : { ...item, data: { ...item.data, ...point } };
  const result = new Map<string, Element>([[card.key, moved]]);
  const columnKeys = new Set([card.data.columnKey, target?.column.key]);
  for (const columnKey of columnKeys) {
    const column = layout.elements.find((e) => e.key === columnKey);
    if (column?.data.type !== "column") continue;
    const siblings = layout.elements
      .filter(
        (e) =>
          e.key !== card.key &&
          e.data.type === "item" &&
          e.data.columnKey === columnKey,
      )
      .sort(
        (a, b) =>
          (a.data.type === "item" ? (a.data.order ?? 0) : 0) -
          (b.data.type === "item" ? (b.data.order ?? 0) : 0),
      );
    if (moved.data.columnKey === columnKey)
      siblings.splice(Math.min(target?.order ?? 0, siblings.length), 0, moved);
    const cards = siblings.flatMap((e, order) =>
      e.data.type === "item" ? [{ ...e, data: { ...e.data, order } }] : [],
    );
    for (const child of stackColumn(
      { ...column, data: column.data },
      cards.map((card) => ({
        ...card,
        data: effectiveCard(card.data, previewById.get(card.data.itemId)),
      })),
      (id) => Boolean(previewById.get(id)?.imageUrl),
    ))
      result.set(child.key, child);
  }
  return [...result.values()].map((e) => ({
    type: "set",
    key: e.key,
    data: e.data,
  }));
}
export function reorderForInsertion(
  layout: Layout,
  columnKey: string,
  order: number,
): Operation[] {
  return layout.elements
    .filter((e) => e.data.type === "item" && e.data.columnKey === columnKey)
    .sort(
      (a, b) =>
        (a.data.type === "item" ? (a.data.order ?? 0) : 0) -
        (b.data.type === "item" ? (b.data.order ?? 0) : 0),
    )
    .map((e, i) => ({
      type: "set",
      key: e.key,
      data:
        e.data.type === "item"
          ? { ...e.data, order: i >= order ? i + 1 : i }
          : e.data,
    }));
}
