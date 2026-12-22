// Menu / action registry. Feature modules register context-menu providers by id;
// UI components ask for a menu by id with a context object. This mirrors JetBrains
// action groups (e.g. "Vcs.Log.ContextMenu") so menus stay defined in one place.
import type { MenuItem } from "../ui/overlays";
import { eventSpec, specsFor } from "../system/keys";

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
type KeyHandler = () => boolean | void; // return false to let the event continue
const keymap = new Map<string, { spec: string; fn: KeyHandler }>();
const byName = new Map<string, KeyHandler>();

/** `spec` in Windows notation ("Ctrl+K", "Ctrl+Alt+Shift+K", "Alt+9", "F7"); see system/keys.ts for macOS. */
export function registerShortcut(spec: string, fn: KeyHandler) {
  byName.set(spec, fn);
  for (const k of specsFor(spec)) keymap.set(k, { spec, fn });
}
/** A command of the native menu bar without a shortcut of its own here. */
export const registerCommand = (id: string, fn: KeyHandler) => void byName.set(id, fn);

// macOS may deliver one key press both to the page and to the menu bar: run it once.
let last = { name: "", from: "", at: 0 };
const alreadyRun = (name: string, from: "key" | "menu") => last.name === name && last.from !== from && Date.now() - last.at < 150;

/** Run a menu bar item: a shortcut spec or a command id. */
export function runCommand(name: string) {
  if (alreadyRun(name, "menu")) return;
  last = { name, from: "menu", at: Date.now() };
  byName.get(name)?.();
}

export function dispatchShortcut(e: KeyboardEvent): boolean {
  const h = keymap.get(eventSpec(e));
  if (!h) return false;
  if (!alreadyRun(h.spec, "key")) {
    if (h.fn() === false) return false;
    last = { name: h.spec, from: "key", at: Date.now() };
  }
  e.preventDefault();
  e.stopPropagation();
  return true;
}
