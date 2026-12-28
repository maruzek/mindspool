import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { useQueryMock, ImageStub } = vi.hoisted(() => ({
  useQueryMock: vi.fn(),
  ImageStub: function Image() {
    return null;
  },
}));

vi.mock("convex/react", () => ({
  useQuery: useQueryMock,
}));

vi.mock("react-native", () => {
  const stub = () => null;
  return {
    ActivityIndicator: stub,
    Image: ImageStub,
    Linking: { openURL: vi.fn() },
    Pressable: stub,
    ScrollView: stub,
    Text: stub,
    View: stub,
  };
});

vi.mock("lucide-react-native", () => {
  const icon = () => null;
  return {
    ArrowLeft: icon,
    ExternalLink: icon,
    Globe: icon,
    StickyNote: icon,
    Bookmark: icon,
    LoaderCircle: icon,
    TriangleAlert: icon,
  };
});

vi.mock("react-native-svg", () => ({
  default: () => null,
  Path: () => null,
}));

import { ItemDetailScreen } from "./ItemDetailScreen";

function collectImageUris(node: ReactNode, uris: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) collectImageUris(child, uris);
    return uris;
  }
  if (!isValidElement(node)) return uris;
  const props = node.props as {
    source?: { uri?: string };
    children?: ReactNode;
  };
  if (node.type === ImageStub && props.source?.uri) {
    uris.push(props.source.uri);
  }
  if (props.children !== undefined) {
    collectImageUris(props.children, uris);
  }
  return uris;
}

const baseItem = {
  _id: "item-1",
  _creationTime: Date.now(),
  inputType: "url" as const,
  originalInput: "https://example.com/page",
  originalUrl: "https://example.com/page",
  captureSource: "extension" as const,
  enrichmentStatus: "succeeded" as const,
};

describe("ItemDetailScreen", () => {
  beforeEach(() => {
    useQueryMock.mockReset();
  });

  it("renders stored visual capture image URLs resolved in item.images", () => {
    const storedUrl = "https://storage.convex.cloud/api/storage/visual-1.webp";
    useQueryMock.mockReturnValue({
      ...baseItem,
      imageAssets: [
        { kind: "stored", storageId: "storage-1", purpose: "image" },
      ],
      images: [storedUrl],
    });

    const tree = ItemDetailScreen({ id: "item-1", onBack: vi.fn() });
    expect(collectImageUris(tree)).toEqual([storedUrl]);
  });

  it("renders both stored and external image URLs from item.images in order", () => {
    const urls = [
      "https://storage.convex.cloud/api/storage/visual-1.webp",
      "https://cdn.example.com/photo.jpg",
    ];
    useQueryMock.mockReturnValue({
      ...baseItem,
      imageAssets: [
        { kind: "stored", storageId: "storage-1", purpose: "image" },
        {
          kind: "external",
          url: "https://cdn.example.com/photo.jpg",
          purpose: "image",
        },
      ],
      images: urls,
    });

    const tree = ItemDetailScreen({ id: "item-1", onBack: vi.fn() });
    expect(collectImageUris(tree)).toEqual(urls);
  });

  it("renders no images when item.images is absent", () => {
    useQueryMock.mockReturnValue({
      ...baseItem,
      imageAssets: [
        { kind: "external", url: "javascript:alert(1)", purpose: "image" },
      ],
    });

    const tree = ItemDetailScreen({ id: "item-1", onBack: vi.fn() });
    expect(collectImageUris(tree)).toEqual([]);
  });
});
