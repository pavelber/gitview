import assert from "node:assert/strict";
import { test } from "node:test";
import { load } from "./helpers.mjs";

test("shortcuts: Windows names are unchanged, input language does not matter", async () => {
  const k = await load("system/keys.ts");
  const ev = (key, code, m = "") => ({ key, code, ctrlKey: m.includes("c"), altKey: m.includes("a"), shiftKey: m.includes("s"), metaKey: false });
  assert.equal(k.isKey(ev("л", "KeyK", "c"), "Ctrl+K"), !k.MAC_UI);
  assert.equal(k.isKey(ev("F7", "F7"), "F7"), true);
  assert.equal(k.isKey(ev("k", "KeyK"), "Ctrl+K"), false);
});
