// Finding programs installed on this machine (git, coding agents), on PATH or in the folders their
// installers use when they don't touch PATH. Pure TS on top of two thin native calls (sys_env,
// list_dir), so the native side stays generic.
import { backend } from "../backend";

/** The OS the app runs on (the webview's own platform string; same answer in the dev bridge's browser). */
const plat = typeof navigator !== "undefined" ? `${(navigator as any).userAgentData?.platform ?? ""} ${navigator.platform} ${navigator.userAgent}` : "";
export const IS_MAC = /mac/i.test(plat);
export const IS_WIN = !IS_MAC && /win/i.test(plat);
export const SEP = IS_WIN ? "\\" : "/";

export interface Env {
  PATH: string;
  USERPROFILE: string;
  APPDATA: string;
  LOCALAPPDATA: string;
  ProgramFiles: string;
  "ProgramFiles(x86)": string;
  TEMP: string;
  HOME: string;
  TMPDIR: string;
  XDG_DATA_HOME: string;
}

let envCache: Promise<Env> | null = null;
export function sysEnv(): Promise<Env> {
  if (!envCache) {
    const names = ["PATH", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)", "TEMP", "HOME", "TMPDIR", "XDG_DATA_HOME"];
    envCache = backend.sysEnv(names).then((v) => Object.fromEntries(names.map((n) => [n, v[n] ?? ""])) as unknown as Env);
  }
  return envCache;
}

/** The user's home folder. */
export const homeDir = (e: Env) => (IS_WIN ? e.USERPROFILE : e.HOME) || "";
/** A folder for short-lived files and as a neutral working directory. */
export const tempDir = (e: Env) => (IS_WIN ? e.TEMP : e.TMPDIR || "/tmp").replace(/[\\/]+$/, "") || ".";
/** Where GitViewer keeps its own data (AI cache, run folders). */
export function dataDir(e: Env) {
  if (IS_WIN) return join(e.LOCALAPPDATA || e.TEMP, "GitViewer");
  if (IS_MAC) return join(e.HOME, "Library", "Application Support", "GitViewer");
  return join(e.XDG_DATA_HOME || join(e.HOME, ".local", "share"), "gitviewer");
}

export const join = (...parts: string[]) => {
  const p = parts.filter(Boolean).join(SEP);
  return IS_WIN ? p.replace(/[\\/]+/g, "\\") : p.replace(/\/+/g, "/");
};
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, "") || SEP;
const baseOf = (p: string) => p.replace(/^.*[\\/]/, "");
const key = (p: string) => (IS_WIN || IS_MAC ? p.toLowerCase() : p); // case-insensitive file systems

const dirCache = new Map<string, Promise<{ name: string; isDir: boolean }[]>>();
/** Directory listing, [] when it does not exist. Cached for the session (cleared by refresh()). */
function ls(dir: string) {
  const k = key(dir);
  if (!dirCache.has(k)) dirCache.set(k, backend.listDir(dir).catch(() => []));
  return dirCache.get(k)!;
}
export const clearProgramCache = () => dirCache.clear();

export async function fileExists(path: string): Promise<boolean> {
  const name = key(baseOf(path));
  return (await ls(dirOf(path))).some((e) => !e.isDir && key(e.name) === name);
}

/** `pattern` may contain `*` in folder names; returns matching folders, newest name last. */
async function expand(pattern: string): Promise<string[]> {
  const parts = pattern.split(/[\\/]/);
  let bases = [parts[0] || SEP]; // "" for an absolute Unix path
  for (const part of parts.slice(1)) {
    if (!part.includes("*")) {
      bases = bases.map((b) => join(b, part));
      continue;
    }
    const re = new RegExp("^" + part.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
    const next: string[] = [];
    for (const b of bases) for (const e of await ls(b)) if (e.isDir && re.test(e.name)) next.push(join(b, e.name));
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

/** Folders in `extra` that only apply to some platforms carry `os`. */
export type ExtraDir = { dir: string; where: string; os?: "win" | "mac" | "unix" };
export const forThisOs = (dirs: ExtraDir[]) => dirs.filter((d) => !d.os || (d.os === "win" ? IS_WIN : d.os === "mac" ? IS_MAC : !IS_WIN));

/**
 * Look for `names` (without extension) on PATH, then in `extra` folders (patterns may use `*`;
 * later matches of a pattern are newer). Returns every distinct hit, PATH first.
 */
export async function findProgram(names: string[], extra: ExtraDir[] = []): Promise<Found[]> {
  const env = await sysEnv();
  // Windows: only real programs (PATHEXT may also list scripts such as .js or .vbs). Elsewhere: no extension.
  const exts = IS_WIN ? [".exe", ".cmd", ".bat", ".com"] : [""];
  const out: Found[] = [];
  const seen = new Set<string>();
  const probe = async (dir: string, where: string) => {
    for (const n of names)
      for (const ext of exts) {
        const p = join(dir, n + ext);
        if (!seen.has(key(p)) && (await fileExists(p))) {
          seen.add(key(p));
          out.push({ path: p, where });
        }
      }
  };
  for (const d of env.PATH.split(IS_WIN ? ";" : ":").filter(Boolean)) await probe(d.replace(/^"|"$/g, ""), "PATH");
  for (const x of forThisOs(extra)) {
    if (!x.dir) continue;
    const dirs = x.dir.includes("*") ? (await expand(x.dir)).reverse() : [x.dir];
    for (const d of dirs) await probe(d, x.where);
  }
  return out;
}
