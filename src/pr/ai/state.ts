// UI state shared by every explanation view: the detail level (global, remembered) and the note
// currently being discussed in the review guide (highlighted in the diff).
import { observable } from "../../util/observable";
import type { Detail } from "./types";

const detail = observable<Detail>(Math.min(2, Math.max(0, Number(localStorage.getItem("ai.detail") ?? 1))) as Detail, (v) => localStorage.setItem("ai.detail", String(v)));
export const getDetail = detail.get;
export const setDetail = detail.set;
export const subscribeDetail = detail.subscribe;

const active = observable<string | null>(null);
export const getActive = active.get;
export const setActive = active.set;
export const subscribeActive = active.subscribe;
