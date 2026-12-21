// Variant B: explanation prose that sits ABOVE a code range inside the diff, like a paragraph in
// a document (literate-programming style), not like a review comment: no avatar, no thread,
// typographic text with an accent rule, chapter label, and the detail switch at hand.
import React, { useSyncExternalStore } from "react";
import { getActive, subscribeActive } from "./state";
import type { Annotation } from "../annotations";
import { DetailSwitch, Prose, Sparkle, useDetail } from "./ui";

export function ExplainBlock({ a }: { a: Annotation }) {
  const d = useDetail();
  const active = useSyncExternalStore(subscribeActive, getActive) === a.id;
  const text = a.levels?.[d];
  if (!text) return null;
  return (
    <div className={"ai-inline" + (active ? " active" : "")}>
      <div className="ai-inline-head">
        <Sparkle size={12} />
        {a.chapter && (
          <span className="ai-inline-chapter">
            {a.chapter.n ? <>{a.chapter.n}. <Prose text={a.chapter.title} /></> : <span style={{ opacity: 0.75 }}>not on the route</span>}
          </span>
        )}
        <span className="grow" />
        <DetailSwitch compact />
      </div>
      <div className="ai-inline-text">
        <Prose text={text} />
      </div>
    </div>
  );
}
