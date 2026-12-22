// Shared pieces of the explanation views: detail switch, prose with `code`, sparkle mark, chapter kinds.
import { isKey, withKeys } from "../../system/keys";
import { clickable } from "../../ui/a11y";
import React, { useSyncExternalStore } from "react";
import { getDetail, setDetail, subscribeDetail } from "./state";
import { DETAIL_NAMES, type Detail } from "./types";

export const useDetail = () => useSyncExternalStore(subscribeDetail, getDetail);

/** Segmented control: Brief / Normal / Detailed (also Alt+[ / Alt+]). */
export function DetailSwitch({ compact }: { compact?: boolean }) {
  const d = useDetail();
  return (
    <span role="radiogroup" className={"ai-detail" + (compact ? " compact" : "")} title={withKeys("Explanation detail (Alt+[ / Alt+])")}>
      {DETAIL_NAMES.map((n, i) => (
        <span key={n} className={"seg" + (i === d ? " on" : "")} title={compact ? n : undefined} {...clickable((e) => (e.stopPropagation(), setDetail(i as Detail)), "radio")} aria-checked={i === d} aria-label={n} onMouseDown={(e) => (e.stopPropagation(), setDetail(i as Detail))}>
          {compact ? ["●", "●●", "●●●"][i] : n}
        </span>
      ))}
    </span>
  );
}

/** Alt+[ / Alt+]: less / more detail, anywhere in the app. */
export function installDetailShortcuts() {
  window.addEventListener(
    "keydown",
    (e) => {
      const more = isKey(e, "Alt+]");
      if (!more && !isKey(e, "Alt+[")) return;
      const d = getDetail() + (more ? 1 : -1);
      if (d >= 0 && d <= 2) setDetail(d as Detail);
      e.preventDefault();
    },
    true,
  );
}

export function Sparkle({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" style={{ flex: "none" }}>
      <path d="M8 1.5l1.4 3.6 3.6 1.4-3.6 1.4L8 11.5 6.6 7.9 3 6.5l3.6-1.4z" fill="var(--ai)" />
      <path d="M12.5 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" fill="#8fb2f7" />
    </svg>
  );
}

/** Minimal inline formatting: `code`. */
export function Prose({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <span className={className}>
      {parts.map((p, i) => (p.startsWith("`") && p.endsWith("`") && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : <React.Fragment key={i}>{p}</React.Fragment>))}
    </span>
  );
}

export const KIND_LABEL: Record<string, [string, string]> = {
  behavior: ["Behaviour", "#6c9fe3"],
  api: ["API / flags", "#b48ae0"],
  ux: ["User-facing text", "#d6ae58"],
  refactor: ["Refactoring", "#7fa7a0"],
  fix: ["Fix", "#e07a7a"],
  perf: ["Performance", "#e0a35e"],
  security: ["Security", "#d9605e"],
  docs: ["Docs", "#8c8c8c"],
  tests: ["Tests", "#5fb865"],
  build: ["Build", "#a0a0a0"],
};
