// Shared types/helpers of the Log tab.
import { useCallback, useState } from "react";
import type { Commit, LogFilter } from "../git/types";

export const ROW_H = 26;
export const LANE_W = 14;
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export interface LogSettings {
  showBranches: boolean;
  showDetails: boolean;
  colAuthor: boolean;
  colDate: boolean;
  colHash: boolean;
  compactRefs: boolean;
  showTagNames: boolean;
  refsLeft: boolean;
  commitTimestamp: boolean;
  hlMy: boolean;
  hlMerge: boolean;
  hlCurrent: boolean;
  // branches pane
  showTags: boolean;
  groupByDir: boolean;
  clickAction: "filter" | "navigate";
  // changes pane
  changesGroupByDir: boolean;
  onlyAffected: boolean;
}

export const DEFAULT_SETTINGS: LogSettings = {
  showBranches: true,
  showDetails: true,
  colAuthor: true,
  colDate: true,
  colHash: false,
  compactRefs: false,
  showTagNames: true,
  refsLeft: false,
  commitTimestamp: false,
  hlMy: true,
  hlMerge: false,
  hlCurrent: false,
  showTags: true,
  groupByDir: true,
  clickAction: "filter",
  changesGroupByDir: true,
  onlyAffected: false,
};

function load(): LogSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem("log.settings") || "{}") };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useLogSettings(): [LogSettings, (patch: Partial<LogSettings>) => void] {
  const [s, setS] = useState<LogSettings>(load);
  const update = useCallback((patch: Partial<LogSettings>) => {
    setS((cur) => {
      const n = { ...cur, ...patch };
      try {
        localStorage.setItem("log.settings", JSON.stringify(n));
      } catch {
        /* ignore */
      }
      return n;
    });
  }, []);
  return [s, update];
}

/** Filters as shown in the toolbar (superset of LogFilter with display labels). */
export interface UiFilter {
  branches: string[];
  author: string; // regex passed to git
  authorLabel: string;
  text: string;
  regex: boolean;
  matchCase: boolean;
  since: string;
  until: string;
  dateLabel: string;
  paths: string[];
}

export const EMPTY_FILTER: UiFilter = {
  branches: [],
  author: "",
  authorLabel: "",
  text: "",
  regex: false,
  matchCase: false,
  since: "",
  until: "",
  dateLabel: "",
  paths: [],
};

export function toLogFilter(f: UiFilter): LogFilter {
  return {
    branches: f.branches.length ? f.branches : undefined,
    author: f.author || undefined,
    text: f.text || undefined,
    regex: f.regex,
    matchCase: f.matchCase,
    since: f.since || undefined,
    until: f.until || undefined,
    paths: f.paths.length ? f.paths : undefined,
  };
}

/** JetBrains shows a flat list (no graph) when text/user/date/path filters are active. */
export const isFlatFilter = (f: UiFilter) => !!(f.text || f.author || f.since || f.until || f.paths.length);

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const isMerge = (c: Commit) => c.parents.length > 1;

export const copyText = (t: string) => {
  try {
    void navigator.clipboard.writeText(t);
  } catch {
    /* ignore */
  }
};

export function loadFavorites(): string[] | null {
  try {
    const v = localStorage.getItem("favoriteBranches");
    return v ? (JSON.parse(v) as string[]) : null;
  } catch {
    return null;
  }
}
export function saveFavorites(f: string[]) {
  try {
    localStorage.setItem("favoriteBranches", JSON.stringify(f));
  } catch {
    /* ignore */
  }
}
