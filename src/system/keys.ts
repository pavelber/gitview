// Keyboard shortcuts per platform. The code names every shortcut by its Windows spec ("Ctrl+K"),
// as in the JetBrains Windows keymap; on macOS it is translated here to the JetBrains macOS keymap,
// both for matching key presses and for the labels in menus and tooltips.
import { IS_MAC } from "./programs";

/** Mac look and keys. In `npm run dev`, `?mac` in the URL turns it on to check it on another OS. */
export const MAC_UI = IS_MAC || (import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("mac"));

/** Shortcuts that are not simply Ctrl → ⌘. The first one is shown, all of them work. */
const MAC_KEYS: Record<string, string[]> = {
  "Ctrl+Alt+S": ["Cmd+,"],
  "Alt+`": ["Ctrl+V"],
  "Ctrl+Shift+`": ["Ctrl+Shift+`"], // ⌘` and ⇧⌘` switch windows in macOS
  "Alt+1": ["Cmd+1"],
  "Alt+0": ["Cmd+0"],
  "Alt+9": ["Cmd+9"],
  F4: ["Cmd+Down", "F4"],
  Delete: ["Backspace", "Cmd+Backspace", "Delete"], // the "delete" key of Mac keyboards is Backspace
  "Ctrl+F5": ["Cmd+R"],
  "Ctrl+F4": ["Cmd+W"],
  "Ctrl+M": ["Ctrl+M"], // ⌘M minimizes the window
  "Ctrl+O": ["Ctrl+O"], // ⌘O is File | Open
  "Ctrl+G": ["Cmd+L"],
  "Alt+Shift+Left": ["Cmd+Shift+["], // ⌥⇧← extends the selection in macOS text views
  "Alt+Shift+Right": ["Cmd+Shift+]"],
};

const platformSpecs = (spec: string) => (MAC_UI ? MAC_KEYS[spec] ?? [spec.replace("Ctrl+", "Cmd+")] : [spec]);

const MODS = ["ctrl", "alt", "shift", "cmd"];
function normalizeSpec(spec: string) {
  const parts = spec.toLowerCase().split("+");
  const key = parts.pop()!;
  return [...MODS.filter((m) => parts.includes(m)), key].join("+");
}

/** Normalized specs that trigger `spec` on this platform. */
export const specsFor = (spec: string) => platformSpecs(spec).map(normalizeSpec);

type KeyEv = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;
const CODES: Record<string, string> = { Backquote: "`", BracketLeft: "[", BracketRight: "]", Comma: ",", Space: "space" };

/** The pressed key, independent of the input language (Cyrillic, …) and of what ⌥ or Shift type. */
function keyOf(e: KeyEv) {
  const k = e.key.toLowerCase();
  if (/^[a-z]$/.test(k) && !e.altKey) return k; // Latin layouts other than QWERTY
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  return CODES[e.code] ?? k.replace(/^arrow/, "");
}

export function eventSpec(e: KeyEv) {
  const mods = [e.ctrlKey ? "ctrl" : "", e.altKey ? "alt" : "", e.shiftKey ? "shift" : "", e.metaKey ? "cmd" : ""].filter(Boolean);
  return [...mods, keyOf(e)].join("+");
}

/** Is this key press the shortcut `spec` (Windows notation)? */
export const isKey = (e: KeyEv, spec: string) => specsFor(spec).includes(eventSpec(e));

type ModEv = { ctrlKey: boolean; metaKey: boolean };
/** Ctrl on Windows, ⌘ on macOS: adds to a selection, confirms from a text area. */
export const isMod = (e: ModEv) => (MAC_UI ? e.metaKey : e.ctrlKey || e.metaKey);
/** Control-click, which is a right click on macOS. */
export const isContextClick = (e: ModEv & { button: number }) => MAC_UI && e.button === 0 && e.ctrlKey;

const GLYPHS: Record<string, string> = {
  ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘",
  up: "↑", down: "↓", left: "←", right: "→", enter: "↩", esc: "⎋", backspace: "⌫", delete: "⌦",
};
/** A shortcut as shown to the user: "Ctrl+Shift+K" on Windows, "⇧⌘K" on macOS. */
export function keyLabel(spec: string) {
  if (!MAC_UI) return spec;
  return normalizeSpec(platformSpecs(spec)[0])
    .split("+")
    .map((p) => GLYPHS[p] ?? p.toUpperCase())
    .join("");
}

/** Text with shortcuts in it, e.g. a tooltip "Commit... (Ctrl+K)", for this platform. */
export const withKeys = (text: string) => (MAC_UI ? text.replace(/(?:(?:Ctrl|Alt|Shift)\+)+(?:[A-Za-z]+\d*|\d|[`[\]])|\bF\d+\b/g, keyLabel) : text);
