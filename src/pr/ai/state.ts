// UI state shared by every explanation view: the detail level (global, remembered) and the note
// currently being discussed in the review guide (highlighted in the diff).
import type { Detail } from "./types";

function store<T>(initial: T, persist?: (v: T) => void) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(v: T) {
      value = v;
      persist?.(v);
      subs.forEach((f) => f());
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
  };
}

const detail = store<Detail>(Math.min(2, Math.max(0, Number(localStorage.getItem("ai.detail") ?? 1))) as Detail, (v) => localStorage.setItem("ai.detail", String(v)));
export const getDetail = detail.get;
export const setDetail = detail.set;
export const subscribeDetail = detail.subscribe;

const active = store<string | null>(null);
export const getActive = active.get;
export const setActive = active.set;
export const subscribeActive = active.subscribe;
