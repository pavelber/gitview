// Menu / action registry. Feature modules register context-menu providers by id;
// UI components ask for a menu by id with a context object. This mirrors JetBrains
// action groups (e.g. "Vcs.Log.ContextMenu") so menus stay defined in one place.
import type { MenuItem } from "../ui/overlays";

type Provider = (ctx: any) => MenuItem[];
const providers = new Map<string, Provider[]>();

export function registerMenu(id: string, fn: Provider) {
  if (!providers.has(id)) providers.set(id, []);
  providers.get(id)!.push(fn);
}

export function buildMenu(id: string, ctx: unknown): MenuItem[] {
  const list = providers.get(id) || [];
  const out: MenuItem[] = [];
  for (const p of list) {
    if (out.length) out.push("-");
    out.push(...p(ctx));
  }
  return out;
}

// Keyboard shortcuts: global key -> handler. Components can also handle keys locally first.
type KeyHandler = (e: KeyboardEvent) => boolean | void; // return false to let the event continue
const keymap = new Map<string, KeyHandler>();

/** Key spec like "Ctrl+K", "Ctrl+Alt+Shift+K", "Alt+9", "F7", "Shift+F7". */
export function registerShortcut(spec: string, fn: KeyHandler) {
  keymap.set(normalizeSpec(spec), fn);
}

function normalizeSpec(spec: string) {
  const parts = spec.split("+").map((p) => p.trim().toLowerCase());
  const key = parts.pop()!;
  const mods = ["ctrl", "alt", "shift"].filter((m) => parts.includes(m));
  return [...mods, key].join("+");
}

export function eventSpec(e: KeyboardEvent) {
  let key = e.key.toLowerCase();
  if (e.code.startsWith("Digit")) key = e.code.slice(5);
  else if (e.code.startsWith("Key")) key = e.code.slice(3).toLowerCase();
  else if (key === " ") key = "space";
  const mods = [e.ctrlKey || e.metaKey ? "ctrl" : "", e.altKey ? "alt" : "", e.shiftKey ? "shift" : ""].filter(Boolean);
  return [...mods, key].join("+");
}

export function dispatchShortcut(e: KeyboardEvent): boolean {
  const h = keymap.get(eventSpec(e));
  if (!h) return false;
  const r = h(e);
  if (r === false) return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}
