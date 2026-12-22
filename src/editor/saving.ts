// Writing edited text to working files: one write at a time per file, and never over a file that
// something else (another editor, an agent, git) changed on disk without asking.
import { backend } from "../backend";
import { repo } from "../store";
import { messageDialog } from "../ui/overlays";

export const BOM = "\uFEFF";
/** Monaco drops the byte order mark, so it is kept aside and put back on save. */
export const splitBom = (s: string): [bom: string, text: string] => (s.startsWith(BOM) ? [BOM, s.slice(1)] : ["", s]);

const queues = new Map<string, Promise<unknown>>();
const flushers = new Set<() => unknown>();

/** Register an editor that delays its writes; `fn` starts the pending one. */
export function onFlush(fn: () => unknown): () => void {
  flushers.add(fn);
  return () => void flushers.delete(fn);
}

/** Start all delayed writes and wait until everything is on disk. */
export async function flushWrites() {
  for (const f of flushers) f();
  await Promise.allSettled([...queues.values()]);
}

export type SaveResult = "saved" | "nothing" | "cancelled" | { disk: string };

/**
 * Save a working file. `known.diskText` is what the caller believes is on disk; it is updated.
 * `getText` is read when it is this write's turn (null = nothing to save any more).
 * Returns `{ disk }` when the user chose to take the version on disk.
 */
export function saveText(path: string, getText: () => string | null, known: { diskText: string }): Promise<SaveResult> {
  const abs = repo().abs(path);
  const work = async (): Promise<SaveResult> => {
    if (getText() === null) return "nothing";
    const f = await backend.readTextFile(abs);
    const text = getText();
    if (text === null) return "nothing";
    if (f.exists && f.content !== known.diskText && f.content !== text) {
      const choice = await messageDialog(
        "File Cache Conflict",
        `${path} was changed on disk while you were editing it.\nWhich version do you want to keep?`,
        [
          { key: "disk", text: "Load File System Changes" },
          { key: "mine", text: "Keep My Changes", primary: true },
        ],
        { icon: "warning", width: 520 },
      );
      if (!choice) return "cancelled";
      if (choice === "disk") {
        known.diskText = f.content;
        return { disk: f.content };
      }
    }
    if (f.exists && !f.utf8) throw new Error("The file is not in UTF-8; saving would damage it.");
    await backend.writeTextFile(abs, text);
    known.diskText = text;
    return "saved";
  };
  const p = (queues.get(abs) ?? Promise.resolve()).catch(() => {}).then(work);
  queues.set(abs, p);
  const done = () => {
    if (queues.get(abs) === p) queues.delete(abs);
  };
  p.then(done, done);
  return p;
}
