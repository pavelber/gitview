// Paged loading of the commit list (pages of 1000) with staleness protection.
import { useCallback, useEffect, useRef, useState } from "react";
import { repo } from "../store";
import type { Commit, LogFilter } from "../git/types";

const PAGE = 1000;

export interface CommitLog {
  commits: Commit[];
  loading: boolean;
  hasMore: boolean;
  error: string | null;
  /** JSON key of the filter the current `commits` were loaded for */
  loadedKey: string;
  loadMore: () => Promise<boolean>;
  /** load pages until the commit is in the list; resolves whether it was found */
  loadUntil: (hash: string) => Promise<boolean>;
}

export function useCommitLog(filter: LogFilter, version: number, enabled: boolean): CommitLog {
  const [commits, setCommits] = useState<Commit[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const st = useRef({ gen: 0, commits: [] as Commit[], hasMore: false, busy: null as Promise<void> | null });
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const key = JSON.stringify(filter);

  useEffect(() => {
    if (!enabled) return;
    const s = st.current;
    const gen = ++s.gen;
    setLoading(true);
    const p = (async () => {
      try {
        const list = await repo().log(filterRef.current, 0, PAGE);
        if (gen !== s.gen) return;
        s.commits = list;
        s.hasMore = list.length >= PAGE;
        setCommits(list);
        setHasMore(s.hasMore);
        setError(null);
        setLoadedKey(key);
      } catch (e: any) {
        if (gen !== s.gen) return;
        s.commits = [];
        s.hasMore = false;
        setCommits([]);
        setHasMore(false);
        setError(String(e?.message || e));
        setLoadedKey(key);
      } finally {
        if (gen === s.gen) {
          setLoading(false);
          s.busy = null;
        }
      }
    })();
    s.busy = p;
  }, [key, version, enabled]);

  const loadMore = useCallback(async (): Promise<boolean> => {
    const s = st.current;
    if (s.busy) {
      await s.busy;
      return s.hasMore;
    }
    if (!s.hasMore) return false;
    const gen = s.gen;
    setLoading(true);
    const p: Promise<void> = (async () => {
      try {
        const list = await repo().log(filterRef.current, s.commits.length, PAGE);
        if (gen !== s.gen) return;
        const seen = new Set(s.commits.map((c) => c.hash));
        s.commits = s.commits.concat(list.filter((c) => !seen.has(c.hash)));
        s.hasMore = list.length >= PAGE;
        setCommits(s.commits);
        setHasMore(s.hasMore);
      } catch (e: any) {
        if (gen === s.gen) {
          s.hasMore = false;
          setHasMore(false);
          setError(String(e?.message || e));
        }
      } finally {
        if (gen === s.gen) {
          setLoading(false);
          s.busy = null;
        }
      }
    })();
    s.busy = p;
    await p;
    return s.hasMore;
  }, []);

  const loadUntil = useCallback(
    async (hash: string) => {
      const s = st.current;
      if (s.busy) await s.busy;
      for (;;) {
        if (s.commits.some((c) => c.hash === hash)) return true;
        if (!(await loadMore())) return s.commits.some((c) => c.hash === hash);
      }
    },
    [loadMore],
  );

  return { commits, loading, hasMore, error, loadedKey, loadMore, loadUntil };
}
