import { useEffect, useState } from "react";
import { useConvex, useQuery } from "convex/react";
import { api } from "@mindspool/backend/api";
import type { Doc, Id } from "@mindspool/backend/data-model";
export interface BoardLayout {
  revision: number;
  elements: Doc<"boardElements">[];
  connections: Doc<"boardConnections">[];
}
/** Every page must share the subscribed revision; a torn read retries on the next revision. */
export function useBoardLayout(boardId: Id<"boards">) {
  const board = useQuery(api.boards.get, { boardId });
  const client = useConvex();
  const [layout, setLayout] = useState<BoardLayout>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!board) return;
    const expectedRevision = board.revision;
    let cancelled = false;
    let failed = false;
    setError(false);
    async function loadAll<T>(
      fetchPage: (cursor: string | null) => Promise<{
        page: T[];
        revision: number;
        isDone: boolean;
        continueCursor: string;
      }>,
    ) {
      const rows: T[] = [];
      let cursor: string | null = null;
      for (;;) {
        if (cancelled || failed) return rows;
        const page = await fetchPage(cursor);
        if (page.revision !== expectedRevision) {
          failed = true;
          throw new Error("Layout changed while loading");
        }
        rows.push(...page.page);
        if (page.isDone) return rows;
        if (page.continueCursor === cursor) {
          failed = true;
          throw new Error("Layout cursor did not advance");
        }
        cursor = page.continueCursor;
      }
    }
    async function load() {
      const [elements, connections] = await Promise.all([
        loadAll((cursor) =>
          client.query(api.boards.elements, {
            boardId,
            paginationOpts: { numItems: 50, cursor },
          }),
        ),
        loadAll((cursor) =>
          client.query(api.boards.connections, {
            boardId,
            paginationOpts: { numItems: 50, cursor },
          }),
        ),
      ]);
      if (!cancelled)
        setLayout({ revision: expectedRevision, elements, connections });
    }
    void load().catch(() => {
      if (!cancelled) setError(true);
    });
    return () => {
      cancelled = true;
    };
  }, [boardId, board?.revision, client, attempt]);
  return { board, layout, error, retry: () => setAttempt((v) => v + 1) };
}
