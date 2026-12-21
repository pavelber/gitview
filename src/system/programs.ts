// Finding programs installed on this machine (git, coding agents), on PATH or in the folders their
// installers use when they don't touch PATH. Pure TS on top of two thin native calls (sys_env,
// list_dir), so the native side stays generic.
import { backend } from "../backend";

export interface Env {
  PATH: string;
  PATHEXT: string;
  USERPROFILE: string;
  APPDATA: string;
  LOCALAPPDATA: string;
  ProgramFiles: string;
  "ProgramFiles(x86)": string;
  TEMP: string;
}

let envCache: Promise<Env> | null = null;
export function sysEnv(): Promise<Env> {
  if (!envCache) {
    const names = ["PATH", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)", "TEMP"];
    envCache = backend.sysEnv(names).then((v) => Object.fromEntries(names.map((n) => [n, v[n] ?? ""])) as unknown as Env);
  }
  return envCache;
}

export const join = (...parts: string[]) => parts.filter(Boolean).join("\\").replace(/[\\/]+/g, "\\");
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, "");
const baseOf = (p: string) => p.replace(/^.*[\\/]/, "");

const dirCache = new Map<string, Promise<{ name: string; isDir: boolean }[]>>();
/** Directory listing, [] when it does not exist. Cached for the session (cleared by refresh()). */
function ls(dir: string) {
  const k = dir.toLowerCase();
  if (!dirCache.has(k)) dirCache.set(k, backend.listDir(dir).catch(() => []));
  return dirCache.get(k)!;
}
export const clearProgramCache = () => dirCache.clear();

export async function fileExists(path: string): Promise<boolean> {
  const name = baseOf(path).toLowerCase();
  return (await ls(dirOf(path))).some((e) => !e.isDir && e.name.toLowerCase() === name);
}

/** `pattern` may contain `*` in folder names; returns matching folders, newest name last. */
async function expand(pattern: string): Promise<string[]> {
  const parts = pattern.split(/[\\/]/);
  let bases = [parts[0]];
  for (const part of parts.slice(1)) {
    if (!part.includes("*")) {
      bases = bases.map((b) => b + "\\" + part);
      continue;
    }
    const re = new RegExp("^" + part.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
    const next: string[] = [];
    for (const b of bases) for (const e of await ls(b)) if (e.isDir && re.test(e.name)) next.push(b + "\\" + e.name);
    bases = next.sort(compareVersions);
  }
  return bases;
}

function compareVersions(a: string, b: string) {
  const na = baseOf(a).split(/[.\-]/).map((x) => (isNaN(+x) ? x : +x));
  const nb = baseOf(b).split(/[.\-]/).map((x) => (isNaN(+x) ? x : +x));
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const x = na[i] ?? -1, y = nb[i] ?? -1;
    if (x !== y) return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
  }
  return 0;
}

export interface Found {
  path: string;
  /** where it was found, for the UI: "PATH" or a description of the install location */
  where: string;
}

/**
 * Look for `names` (without extension) on PATH, then in `extra` folders (patterns may use `*`;
 * later matches of a pattern are newer). Returns every distinct hit, PATH first.
 */
export async function findProgram(names: string[], extra: { dir: string; where: string }[] = []): Promise<Found[]> {
  const env = await sysEnv();
  // Only real programs: PATHEXT may also list scripts (.js, .vbs, …) that we must not "run".
  const exts = [".exe", ".cmd", ".bat", ".com"];
  const out: Found[] = [];
  const seen = new Set<string>();
  const probe = async (dir: string, where: string) => {
    for (const n of names)
      for (const ext of exts) {
        const p = join(dir, n + ext);
        if (!seen.has(p.toLowerCase()) && (await fileExists(p))) {
          seen.add(p.toLowerCase());
          out.push({ path: p, where });
        }
      }
  };
  for (const d of env.PATH.split(";").filter(Boolean)) await probe(d.replace(/^"|"$/g, ""), "PATH");
  for (const x of extra) {
    const dirs = x.dir.includes("*") ? (await expand(x.dir)).reverse() : [x.dir];
    for (const d of dirs) await probe(d, x.where);
  }
  return out;
}
