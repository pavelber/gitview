// High-level Git operations on one repository. Everything goes through the git CLI,
// like the JetBrains Git integration does.
import { backend, type ProcResult } from "../backend";
import type {
  BlameResult,
  Branch,
  ChangeKind,
  Commit,
  CommitDetails,
  ConsoleEntry,
  FileChange,
  FileHistoryEntry,
  LogFilter,
  Ref,
  Remote,
  RepoOperation,
  RepoStatus,
  Stash,
  StatusFile,
} from "./types";

export class GitError extends Error {
  constructor(
    message: string,
    public result?: ProcResult,
    public args?: string[],
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------ console log

const consoleEntries: ConsoleEntry[] = [];
let consoleSeq = 0;
const consoleListeners = new Set<() => void>();
export const gitConsole = {
  entries: consoleEntries,
  subscribe(fn: () => void) {
    consoleListeners.add(fn);
    return () => consoleListeners.delete(fn);
  },
  clear() {
    consoleEntries.length = 0;
    consoleListeners.forEach((f) => f());
  },
};

function quoteArg(a: string) {
  return /[\s"']/.test(a) ? JSON.stringify(a) : a;
}

// ------------------------------------------------------------------ parsers

const SEP = "\x1f";
const REC = "\x1e";
export const LOG_FORMAT = "%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%ct%x1f%cn%x1f%s%x1f%D%x1e";

export function parseRefs(d: string): Ref[] {
  if (!d) return [];
  const refs: Ref[] = [];
  for (let r of d.split(", ")) {
    r = r.trim();
    if (!r) continue;
    if (r.startsWith("HEAD -> ")) {
      refs.push({ type: "head", name: r.slice(8).replace(/^refs\/heads\//, "") });
    } else if (r === "HEAD") {
      refs.push({ type: "detached", name: "HEAD" });
    } else if (r.startsWith("tag: ")) {
      refs.push({ type: "tag", name: r.slice(5).replace(/^refs\/tags\//, "") });
    } else if (r.startsWith("refs/heads/")) {
      refs.push({ type: "local", name: r.slice(11) });
    } else if (r.startsWith("refs/remotes/")) {
      const n = r.slice(13);
      if (!n.endsWith("/HEAD")) refs.push({ type: "remote", name: n });
    } else if (r.startsWith("refs/stash")) {
      // ignore
    } else {
      refs.push({ type: "local", name: r });
    }
  }
  return refs;
}

export function parseLog(stdout: string): Commit[] {
  const commits: Commit[] = [];
  for (const rec of stdout.split(REC)) {
    const s = rec.replace(/^\s+/, "");
    if (!s) continue;
    const f = s.split(SEP);
    if (f.length < 9) continue;
    commits.push({
      hash: f[0],
      parents: f[1] ? f[1].split(" ") : [],
      author: f[2],
      email: f[3],
      time: +f[4],
      ctime: +f[5],
      committer: f[6],
      subject: f[7],
      refs: parseRefs(f[8].trim()),
    });
  }
  return commits;
}

function statusEntry(p: string, orig: string | null, xy: string): StatusFile {
  const x = xy[0],
    y = xy[1];
  let kind: ChangeKind = "modified";
  if (x === "A") kind = "added";
  if (x === "R" || x === "C") kind = "renamed";
  if (x === "D" || y === "D") kind = "deleted";
  if (x === "A" && y === "D") kind = "added-deleted";
  return { path: p, orig, xy, kind, staged: x !== ".", unstaged: y !== "." };
}

export function parseStatus(stdout: string): Omit<RepoStatus, "operation"> {
  const res: Omit<RepoStatus, "operation"> = { branch: null, oid: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const parts = stdout.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    const t = line[0];
    if (t === "#") {
      const sp = line.split(" ");
      const key = sp[1];
      const val = sp.slice(2).join(" ");
      if (key === "branch.oid") res.oid = val === "(initial)" ? null : val;
      else if (key === "branch.head") res.branch = val === "(detached)" ? null : val;
      else if (key === "branch.upstream") res.upstream = val;
      else if (key === "branch.ab") {
        const m = /\+(\d+) -(\d+)/.exec(val);
        if (m) {
          res.ahead = +m[1];
          res.behind = +m[2];
        }
      }
    } else if (t === "1") {
      const f = line.split(" ");
      res.files.push(statusEntry(f.slice(8).join(" "), null, f[1]));
    } else if (t === "2") {
      const f = line.split(" ");
      const p = f.slice(9).join(" ");
      const orig = parts[++i];
      res.files.push(statusEntry(p, orig, f[1]));
    } else if (t === "u") {
      const f = line.split(" ");
      res.files.push({ path: f.slice(10).join(" "), orig: null, xy: f[1], kind: "conflict", staged: false, unstaged: true });
    } else if (t === "?") {
      res.files.push({ path: line.slice(2), orig: null, xy: "??", kind: "unversioned", staged: false, unstaged: true });
    }
  }
  return res;
}

export function parseNameStatus(stdout: string): FileChange[] {
  const parts = stdout.split("\0").filter((x) => x !== "");
  const files: FileChange[] = [];
  for (let i = 0; i < parts.length; i++) {
    const st = parts[i];
    const code = st[0];
    if (code === "R" || code === "C") {
      const orig = parts[++i];
      const p = parts[++i];
      files.push({ status: code, path: p, orig, kind: code === "R" ? "renamed" : "added" });
    } else {
      const p = parts[++i];
      if (p === undefined) break;
      const kind: ChangeKind = code === "A" ? "added" : code === "D" ? "deleted" : "modified";
      files.push({ status: code, path: p, orig: null, kind });
    }
  }
  return files;
}

export function parseBlame(stdout: string): BlameResult {
  const lines = stdout.split("\n");
  const commits: BlameResult["commits"] = {};
  const result: BlameResult["lines"] = [];
  let cur: { hash: string; orig: number; final: number } | null = null;
  for (const l of lines) {
    if (!l) continue;
    if (l[0] === "\t") {
      if (cur) result.push({ hash: cur.hash, origLine: cur.orig, line: cur.final });
      continue;
    }
    const m = /^([0-9a-f]{40}) (\d+) (\d+)/.exec(l);
    if (m) {
      cur = { hash: m[1], orig: +m[2], final: +m[3] };
      if (!commits[m[1]]) commits[m[1]] = { hash: m[1] };
      continue;
    }
    if (!cur) continue;
    const sp = l.indexOf(" ");
    const key = sp < 0 ? l : l.slice(0, sp);
    const val = sp < 0 ? "" : l.slice(sp + 1);
    const c = commits[cur.hash];
    if (key === "author") c.author = val;
    else if (key === "author-mail") c.email = val.replace(/[<>]/g, "");
    else if (key === "author-time") c.time = +val;
    else if (key === "summary") c.summary = val;
    else if (key === "previous") {
      const sp2 = val.indexOf(" ");
      c.previous = val.slice(0, sp2);
      c.prevPath = val.slice(sp2 + 1);
    } else if (key === "filename") c.filename = val;
  }
  return { lines: result, commits };
}

function assertRef(r: string, what = "revision") {
  if (!r || r.startsWith("-") || /[\0\n\r]/.test(r)) throw new GitError(`Invalid ${what}: ${r}`);
  return r;
}

/** Special revisions understood by Repo.fileAt */
export const WORKING = "<working>";
export const INDEX = "<index>";
export const EMPTY = "<empty>";

export interface RunOptions {
  input?: string;
  env?: Record<string, string>;
  allowFail?: boolean;
  quiet?: boolean; // don't record in console (read-only polling commands)
}

export class Repo {
  constructor(
    public root: string, // absolute path with forward slashes, no trailing slash
    public gitDir: string,
  ) {}

  static async open(path: string): Promise<Repo> {
    const r = await backend.gitRun(path, ["rev-parse", "--show-toplevel", "--absolute-git-dir"]);
    if (r.code !== 0) throw new GitError(r.stderr.trim() || "Not a git repository: " + path);
    const [top, gitDir] = r.stdout.trim().split(/\r?\n/);
    return new Repo(top.replace(/\\/g, "/").replace(/\/$/, ""), gitDir.replace(/\\/g, "/"));
  }

  abs(rel: string) {
    return this.root + "/" + rel;
  }

  get name() {
    return this.root.split("/").pop() || this.root;
  }

  async run(args: string[], opts: RunOptions = {}): Promise<ProcResult> {
    const started = Date.now();
    const full = ["-c", "core.quotepath=false", "-c", "color.ui=false", ...args];
    const env = { GIT_OPTIONAL_LOCKS: opts.quiet ? "0" : "1", ...(opts.env || {}) };
    let r: ProcResult;
    try {
      r = await backend.gitRun(this.root, full, opts.input, env);
    } catch (e: any) {
      throw new GitError(String(e?.message || e), undefined, args);
    }
    if (!opts.quiet) {
      consoleEntries.push({
        id: ++consoleSeq,
        time: started,
        ms: Date.now() - started,
        cmd: "git " + args.map(quoteArg).join(" "),
        code: r.code,
        output: (r.stdout.length < 4000 ? r.stdout : "") + r.stderr,
      });
      if (consoleEntries.length > 1000) consoleEntries.splice(0, consoleEntries.length - 1000);
      consoleListeners.forEach((f) => f());
    }
    if (r.code !== 0 && !opts.allowFail) {
      throw new GitError((r.stderr || r.stdout || `git exited with code ${r.code}`).trim(), r, args);
    }
    return r;
  }

  /** Read-only command (not shown in console). */
  q(args: string[], opts: RunOptions = {}) {
    return this.run(args, { quiet: true, ...opts });
  }

  // ---------------------------------------------------------------- status

  async operation(): Promise<RepoOperation> {
    const exists = async (p: string) => (await backend.readTextFile(this.gitDir + "/" + p)).exists;
    if ((await exists("rebase-merge/head-name")) || (await exists("rebase-apply/head-name"))) return "rebase";
    if (await exists("MERGE_HEAD")) return "merge";
    if (await exists("CHERRY_PICK_HEAD")) return "cherry-pick";
    if (await exists("REVERT_HEAD")) return "revert";
    return null;
  }

  async status(): Promise<RepoStatus> {
    const r = await this.q(["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"]);
    const s = parseStatus(r.stdout);
    return { ...s, operation: await this.operation() };
  }

  /** During a rebase, the branch being rebased (status reports detached HEAD). */
  async rebasingBranch(): Promise<string | null> {
    for (const d of ["rebase-merge", "rebase-apply"]) {
      const f = await backend.readTextFile(`${this.gitDir}/${d}/head-name`);
      if (f.exists) return f.content.trim().replace(/^refs\/heads\//, "");
    }
    return null;
  }

  // ---------------------------------------------------------------- log

  async log(filter: LogFilter, skip: number, limit: number): Promise<Commit[]> {
    const args = ["log", "--date-order", "--decorate=full", `--format=${LOG_FORMAT}`, `--skip=${skip}`, `--max-count=${limit}`];
    if (filter.author) args.push(`--author=${filter.author}`);
    if (filter.text) {
      args.push(`--grep=${filter.text}`);
      if (!filter.regex) args.push("--fixed-strings");
      if (!filter.matchCase) args.push("--regexp-ignore-case");
    }
    if (filter.since) args.push(`--since=${filter.since}`);
    if (filter.until) args.push(`--until=${filter.until}`);
    if (filter.paths?.length) args.push("--parents");
    if (filter.branches?.length) args.push(...filter.branches.map((b) => assertRef(b, "branch")));
    else args.push("--branches", "--remotes", "--tags", "HEAD");
    if (filter.paths?.length) args.push("--", ...filter.paths);
    const r = await this.q(args, { allowFail: true });
    if (r.code !== 0) {
      if (/does not have any commits|bad default revision|unknown revision/.test(r.stderr)) return [];
      throw new GitError(r.stderr.trim(), r, args);
    }
    let commits = parseLog(r.stdout);
    // If the text looks like a hash, also find the commit by hash (JetBrains matches hashes too).
    if (filter.text && skip === 0 && /^[0-9a-f]{4,40}$/i.test(filter.text)) {
      const h = await this.q(["log", "-1", "--decorate=full", `--format=${LOG_FORMAT}`, filter.text], { allowFail: true });
      if (h.code === 0) {
        const extra = parseLog(h.stdout).filter((c) => !commits.some((x) => x.hash === c.hash));
        commits = [...extra, ...commits];
      }
    }
    return commits;
  }

  /** Hashes reachable from HEAD (for "current branch" highlighting). Capped for huge repos. */
  async headSet(max = 50000): Promise<Set<string>> {
    const r = await this.q(["rev-list", `--max-count=${max}`, "HEAD"], { allowFail: true });
    return new Set(r.code === 0 ? r.stdout.split("\n").filter(Boolean) : []);
  }

  async commitDetails(hash: string): Promise<CommitDetails> {
    const r = await this.q(["show", "-s", "--decorate=full", `--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%ct%x1f%cn%x1f%ce%x1f%D%x1f%B`, assertRef(hash)]);
    const f = r.stdout.split(SEP);
    return {
      hash: f[0],
      parents: f[1] ? f[1].split(" ") : [],
      author: f[2],
      email: f[3],
      time: +f[4],
      ctime: +f[5],
      committer: f[6],
      committerEmail: f[7],
      refs: parseRefs(f[8]),
      body: f.slice(9).join(SEP).replace(/\s+$/, ""),
      subject: f.slice(9).join(SEP).split("\n")[0],
    };
  }

  /** Files changed by a commit (vs first parent; vs empty tree for root commits). */
  async commitChanges(hash: string, parent?: string): Promise<FileChange[]> {
    const d = await this.commitDetails(hash);
    const p = parent ?? d.parents[0];
    const args = p
      ? ["diff", "--name-status", "-z", "-M", p, hash]
      : ["diff-tree", "--root", "-r", "-z", "--name-status", "-M", "--no-commit-id", hash];
    const r = await this.q(args);
    return parseNameStatus(r.stdout);
  }

  /** Files changed between two revisions (a..b, two-dot). b may be WORKING. */
  async diffFiles(a: string, b: string): Promise<FileChange[]> {
    const args = ["diff", "--name-status", "-z", "-M", assertRef(a)];
    if (b !== WORKING) args.push(assertRef(b));
    const r = await this.q(args);
    return parseNameStatus(r.stdout);
  }

  async branchesContaining(hash: string): Promise<string[]> {
    const r = await this.q(["branch", "-a", "--contains", assertRef(hash), "--format=%(refname:short)"], { allowFail: true });
    return r.stdout.split("\n").map((s) => s.trim()).filter((s) => s && !s.endsWith("/HEAD"));
  }

  /** Commits reachable from `include` but not from `exclude` (git log exclude..include). */
  async commitsBetween(exclude: string, include: string, limit = 2000): Promise<Commit[]> {
    const r = await this.q(["log", "--date-order", "--decorate=full", `--format=${LOG_FORMAT}`, `--max-count=${limit}`, `${assertRef(exclude)}..${assertRef(include)}`]);
    return parseLog(r.stdout);
  }

  async fileHistory(path: string, limit = 5000): Promise<FileHistoryEntry[]> {
    const r = await this.q(["log", "--follow", "-M", "--decorate=full", `--max-count=${limit}`, `--format=${REC}${LOG_FORMAT.replace("%x1e", "")}`, "--name-status", "--", path]);
    const out: FileHistoryEntry[] = [];
    for (const rec of r.stdout.split(REC)) {
      if (!rec.trim()) continue;
      const nl = rec.indexOf("\n");
      const head = nl < 0 ? rec : rec.slice(0, nl);
      const [c] = parseLog(head + REC);
      if (!c) continue;
      const lines = (nl < 0 ? "" : rec.slice(nl + 1)).split("\n").filter((l) => l.trim());
      let status = "M",
        p = path,
        orig: string | null = null;
      if (lines.length) {
        const parts = lines[lines.length - 1].split("\t");
        status = parts[0][0];
        if ((status === "R" || status === "C") && parts.length >= 3) {
          orig = parts[1];
          p = parts[2];
        } else p = parts[1] ?? path;
      }
      out.push({ ...c, path: p, orig, status });
    }
    return out;
  }

  async blame(path: string, rev?: string, opts: { ignoreWhitespace?: boolean; detectMoves?: boolean } = {}): Promise<BlameResult> {
    const args = ["blame", "--porcelain"];
    if (opts.ignoreWhitespace) args.push("-w");
    if (opts.detectMoves) args.push("-M");
    if (rev) args.push(assertRef(rev));
    args.push("--", path);
    const r = await this.q(args);
    return parseBlame(r.stdout);
  }

  /** Content of a file at a revision. Supports WORKING, INDEX, EMPTY. */
  async fileAt(rev: string, path: string): Promise<{ content: string; binary: boolean; exists: boolean }> {
    if (rev === EMPTY) return { content: "", binary: false, exists: false };
    if (rev === WORKING) {
      const f = await backend.readTextFile(this.abs(path));
      return { content: f.content, binary: f.binary, exists: f.exists };
    }
    const spec = rev === INDEX ? `:${path}` : `${assertRef(rev)}:${path}`;
    const r = await this.q(["show", spec], { allowFail: true });
    if (r.code !== 0) return { content: "", binary: false, exists: false };
    const binary = r.stdout.slice(0, 8000).includes("\0");
    return { content: binary ? "" : r.stdout, binary, exists: true };
  }

  async lsTree(rev: string): Promise<string[]> {
    const r = await this.q(["ls-tree", "-r", "--name-only", "-z", assertRef(rev)]);
    return r.stdout.split("\0").filter(Boolean);
  }

  async revParse(rev: string): Promise<string | null> {
    const r = await this.q(["rev-parse", "--verify", "--quiet", assertRef(rev) + "^{commit}"], { allowFail: true });
    return r.code === 0 ? r.stdout.trim() : null;
  }

  async currentUser(): Promise<{ name: string; email: string }> {
    const n = await this.q(["config", "user.name"], { allowFail: true });
    const e = await this.q(["config", "user.email"], { allowFail: true });
    return { name: n.stdout.trim(), email: e.stdout.trim() };
  }

  async authors(): Promise<string[]> {
    const r = await this.q(["shortlog", "-sne", "--all", "--max-count=20000"], { allowFail: true });
    return r.stdout
      .split("\n")
      .map((l) => l.replace(/^\s*\d+\t/, "").trim())
      .filter(Boolean);
  }

  // ---------------------------------------------------------------- branches / remotes / tags

  async branches(): Promise<Branch[]> {
    const fmt = "%(refname)%1f%(objectname)%1f%(upstream:short)%1f%(upstream:track)%1f%(committerdate:unix)%1f%(HEAD)";
    const r = await this.q(["for-each-ref", `--format=${fmt}`, "refs/heads", "refs/remotes", "refs/tags"]);
    const out: Branch[] = [];
    for (const line of r.stdout.split("\n")) {
      if (!line) continue;
      const [ref, hash, upstream, track, time, head] = line.split("\x1f");
      if (ref.endsWith("/HEAD") && ref.startsWith("refs/remotes/")) continue;
      let type: Branch["type"], name: string, remote: string | undefined;
      if (ref.startsWith("refs/heads/")) {
        type = "local";
        name = ref.slice(11);
      } else if (ref.startsWith("refs/remotes/")) {
        type = "remote";
        name = ref.slice(13);
        remote = name.split("/")[0];
      } else {
        type = "tag";
        name = ref.slice(10);
      }
      const ahead = +(/ahead (\d+)/.exec(track)?.[1] ?? 0);
      const behind = +(/behind (\d+)/.exec(track)?.[1] ?? 0);
      out.push({
        name,
        fullName: ref,
        type,
        hash,
        upstream: upstream || null,
        ahead,
        behind,
        gone: track.includes("gone"),
        current: head === "*",
        time: +time,
        remote,
      });
    }
    return out;
  }

  async remotes(): Promise<Remote[]> {
    const r = await this.q(["remote", "-v"], { allowFail: true });
    const map = new Map<string, Remote>();
    for (const line of r.stdout.split("\n")) {
      const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)/.exec(line);
      if (!m) continue;
      const rem = map.get(m[1]) || { name: m[1], fetchUrl: "", pushUrl: "" };
      if (m[3] === "fetch") rem.fetchUrl = m[2];
      else rem.pushUrl = m[2];
      map.set(m[1], rem);
    }
    return [...map.values()];
  }

  checkout(ref: string, opts: { force?: boolean } = {}) {
    return this.run(["checkout", ...(opts.force ? ["--force"] : []), assertRef(ref), "--"]);
  }

  /** Checkout a remote branch: creates a tracking local branch (or checks out an existing one). */
  async checkoutRemote(remoteBranch: string, localName?: string) {
    const local = localName || remoteBranch.split("/").slice(1).join("/");
    const exists = await this.revParse("refs/heads/" + local);
    if (exists) return this.checkout(local);
    return this.run(["checkout", "-b", assertRef(local, "branch name"), "--track", assertRef(remoteBranch)]);
  }

  checkoutDetached(rev: string) {
    return this.run(["checkout", "--detach", assertRef(rev)]);
  }

  createBranch(name: string, from: string | null, checkout: boolean, overwrite = false) {
    assertRef(name, "branch name");
    if (checkout) return this.run(["checkout", overwrite ? "-B" : "-b", name, ...(from ? [assertRef(from)] : [])]);
    return this.run(["branch", ...(overwrite ? ["-f"] : []), name, ...(from ? [assertRef(from)] : [])]);
  }

  renameBranch(oldName: string, newName: string) {
    return this.run(["branch", "-m", assertRef(oldName), assertRef(newName, "branch name")]);
  }

  deleteBranch(name: string, force = false) {
    return this.run(["branch", force ? "-D" : "-d", assertRef(name)]);
  }

  deleteRemoteBranch(remoteBranch: string) {
    const [remote, ...rest] = remoteBranch.split("/");
    return this.run(["push", assertRef(remote), "--delete", assertRef(rest.join("/"))]);
  }

  createTag(name: string, rev: string, message?: string) {
    const args = ["tag"];
    if (message) args.push("-a", "-m", message);
    args.push(assertRef(name, "tag name"), assertRef(rev));
    return this.run(args);
  }

  deleteTag(name: string) {
    return this.run(["tag", "-d", assertRef(name)]);
  }

  // ---------------------------------------------------------------- merge / rebase / cherry-pick

  merge(ref: string, opts: { noFf?: boolean; ffOnly?: boolean; squash?: boolean; noCommit?: boolean; message?: string } = {}) {
    const args = ["merge"];
    if (opts.noFf) args.push("--no-ff");
    if (opts.ffOnly) args.push("--ff-only");
    if (opts.squash) args.push("--squash");
    if (opts.noCommit) args.push("--no-commit");
    if (opts.message) args.push("-m", opts.message);
    else args.push("--no-edit");
    args.push(assertRef(ref));
    return this.run(args, { allowFail: true });
  }

  rebase(onto: string, branch?: string) {
    const args = ["rebase", assertRef(onto)];
    if (branch) args.push(assertRef(branch));
    return this.run(args, { allowFail: true, env: { GIT_EDITOR: "true" } });
  }

  /**
   * Interactive rebase with a prepared todo list. `base` is the commit *below* the first
   * commit to edit, or null for --root.
   */
  async rebaseInteractive(base: string | null, entries: { hash: string; action: "pick" | "reword" | "squash" | "fixup" | "drop" | "edit"; message?: string }[]) {
    const lines: string[] = [];
    for (const e of entries) {
      if (e.action === "reword") {
        lines.push(`pick ${e.hash}`);
        const msgFile = (await backend.writeTempFile(e.message ?? "")).replace(/\\/g, "/");
        lines.push(`exec git commit --amend --allow-empty --only -F "${msgFile}"`);
      } else if (e.action === "squash" && e.message !== undefined) {
        lines.push(`squash ${e.hash}`);
        const msgFile = (await backend.writeTempFile(e.message)).replace(/\\/g, "/");
        lines.push(`exec git commit --amend --allow-empty --only -F "${msgFile}"`);
      } else {
        lines.push(`${e.action} ${e.hash}`);
      }
    }
    const todo = (await backend.writeTempFile(lines.join("\n") + "\n")).replace(/\\/g, "/");
    const args = ["rebase", "-i", "--autostash", base ? assertRef(base) : "--root"];
    return this.run(args, {
      allowFail: true,
      env: { GIT_SEQUENCE_EDITOR: `cp "${todo}"`, GIT_EDITOR: "true" },
    });
  }

  cherryPick(hashes: string[]) {
    return this.run(["cherry-pick", ...hashes.map((h) => assertRef(h))], { allowFail: true });
  }

  revert(hashes: string[]) {
    return this.run(["revert", "--no-edit", ...hashes.map((h) => assertRef(h))], { allowFail: true });
  }

  reset(rev: string, mode: "soft" | "mixed" | "hard" | "keep") {
    return this.run(["reset", `--${mode}`, assertRef(rev)]);
  }

  /** Continue / abort the operation in progress. */
  operationCmd(op: Exclude<RepoOperation, null>, what: "continue" | "abort" | "skip") {
    return this.run([op, `--${what}`], { allowFail: true, env: { GIT_EDITOR: "true" } });
  }

  // ---------------------------------------------------------------- remote ops

  fetch(remote?: string) {
    return this.run(["fetch", "--prune", ...(remote ? [assertRef(remote)] : ["--all"])], { allowFail: true });
  }

  pull(opts: { rebase?: boolean; ffOnly?: boolean; remote?: string; branch?: string } = {}) {
    const args = ["pull", "--no-edit"];
    if (opts.rebase) args.push("--rebase");
    else args.push("--no-rebase");
    if (opts.ffOnly) args.push("--ff-only");
    if (opts.remote) args.push(assertRef(opts.remote));
    if (opts.branch) args.push(assertRef(opts.branch));
    return this.run(args, { allowFail: true, env: { GIT_EDITOR: "true" } });
  }

  push(opts: { remote: string; source: string; target: string; setUpstream?: boolean; force?: boolean; tags?: boolean }) {
    const args = ["push", "--porcelain"];
    if (opts.setUpstream) args.push("--set-upstream");
    if (opts.force) args.push("--force-with-lease");
    if (opts.tags) args.push("--follow-tags");
    args.push(assertRef(opts.remote), `${assertRef(opts.source)}:refs/heads/${assertRef(opts.target)}`);
    return this.run(args, { allowFail: true });
  }

  /** Commits that would be pushed from `source` to remote/target. */
  async outgoing(source: string, remote: string, target: string): Promise<Commit[]> {
    const remoteRef = `refs/remotes/${remote}/${target}`;
    const exists = await this.revParse(remoteRef);
    const args = ["log", "--decorate=full", `--format=${LOG_FORMAT}`, "--max-count=1000", assertRef(source)];
    if (exists) args.push("^" + remoteRef);
    else args.push("--not", "--remotes=" + remote);
    const r = await this.q(args, { allowFail: true });
    return parseLog(r.stdout);
  }

  // ---------------------------------------------------------------- working tree

  /** Commit the given paths (JetBrains-style: commits exactly the selected files). */
  async commit(message: string, paths: string[] | null, opts: { amend?: boolean; author?: string; signOff?: boolean } = {}) {
    const args = ["commit", "-F", "-"];
    if (opts.amend) args.push("--amend");
    if (opts.author) args.push(`--author=${opts.author}`);
    if (opts.signOff) args.push("--signoff");
    if (paths) {
      if (paths.length) await this.run(["add", "-A", "--", ...paths]);
      args.push("--only", "--", ...paths);
    }
    return this.run(args, { input: message });
  }

  add(paths: string[]) {
    return this.run(["add", "-A", "--", ...paths]);
  }

  unstage(paths: string[]) {
    return this.run(["restore", "--staged", "--", ...paths], { allowFail: true });
  }

  /** Rollback local changes (JetBrains "Rollback"). Added files become unversioned unless deleteAdded. */
  async rollback(files: StatusFile[], deleteAdded = false) {
    const tracked = files.filter((f) => f.kind !== "unversioned" && f.kind !== "added" && f.kind !== "added-deleted");
    const added = files.filter((f) => f.kind === "added" || f.kind === "added-deleted");
    if (tracked.length) {
      const paths = tracked.flatMap((f) => (f.orig ? [f.path, f.orig] : [f.path]));
      // Renamed: remove new path from index, restore old one.
      const renamedNew = tracked.filter((f) => f.orig).map((f) => f.path);
      if (renamedNew.length) await this.run(["rm", "--cached", "--quiet", "--", ...renamedNew], { allowFail: true });
      await this.run(["restore", "--source=HEAD", "--staged", "--worktree", "--", ...paths.filter((p) => !renamedNew.includes(p))]);
    }
    if (added.length) {
      await this.run(["rm", "--cached", "--quiet", "-r", "--", ...added.map((f) => f.path)], { allowFail: true });
      if (deleteAdded) for (const f of added) await backend.removePath(this.abs(f.path));
    }
  }

  async deleteUnversioned(paths: string[]) {
    for (const p of paths) await backend.removePath(this.abs(p));
  }

  /** Revert a file to a given revision ("Get from revision"). */
  checkoutFileFromRevision(rev: string, paths: string[]) {
    return this.run(["checkout", assertRef(rev), "--", ...paths]);
  }

  // ---------------------------------------------------------------- conflicts

  async conflictVersions(path: string) {
    const [base, ours, theirs] = await Promise.all([this.fileAt(":1", path).catch(() => null), this.fileAt(":2", path), this.fileAt(":3", path)]);
    return { base, ours, theirs };
  }

  async acceptSide(paths: string[], side: "ours" | "theirs") {
    for (const p of paths) {
      const v = await this.fileAt(side === "ours" ? ":2" : ":3", p);
      if (!v.exists) await this.run(["rm", "--quiet", "--", p], { allowFail: true });
      else {
        await this.run(["checkout", `--${side}`, "--", p]);
        await this.run(["add", "--", p]);
      }
    }
  }

  async markResolved(path: string, content: string) {
    await backend.writeTextFile(this.abs(path), content);
    await this.run(["add", "--", path]);
  }

  /** 3-way merge text with conflict markers (git merge-file -p --diff3). */
  async mergeFileText(ours: string, base: string, theirs: string): Promise<{ text: string; conflicts: number }> {
    const [o, b, t] = await Promise.all([backend.writeTempFile(ours), backend.writeTempFile(base), backend.writeTempFile(theirs)]);
    const r = await this.q(["merge-file", "-p", "--diff3", "-L", "ours", "-L", "base", "-L", "theirs", o, b, t], { allowFail: true });
    await Promise.all([o, b, t].map((p) => backend.removePath(p)));
    return { text: r.stdout, conflicts: r.code > 0 ? r.code : 0 };
  }

  // ---------------------------------------------------------------- stash

  async stashes(): Promise<Stash[]> {
    const r = await this.q(["stash", "list", "--format=%gd%x1f%H%x1f%at%x1f%gs"], { allowFail: true });
    return r.stdout
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const [ref, hash, time, gs] = l.split(SEP);
        const m = /^(?:WIP on|On) ([^:]+): (.*)$/.exec(gs);
        return {
          index: +(/\{(\d+)\}/.exec(ref)?.[1] ?? 0),
          ref,
          hash,
          time: +time,
          message: m ? m[2] : gs,
          branch: m ? m[1] : "",
        };
      });
  }

  stashPush(message: string, opts: { keepIndex?: boolean; includeUntracked?: boolean } = {}) {
    const args = ["stash", "push"];
    if (opts.keepIndex) args.push("--keep-index");
    if (opts.includeUntracked) args.push("--include-untracked");
    if (message) args.push("-m", message);
    return this.run(args);
  }

  stashApply(ref: string, pop: boolean, reinstateIndex = false) {
    return this.run(["stash", pop ? "pop" : "apply", ...(reinstateIndex ? ["--index"] : []), assertRef(ref)], { allowFail: true });
  }

  stashBranch(ref: string, branch: string) {
    return this.run(["stash", "branch", assertRef(branch, "branch name"), assertRef(ref)]);
  }

  stashDrop(ref: string) {
    return this.run(["stash", "drop", assertRef(ref)]);
  }

  stashClear() {
    return this.run(["stash", "clear"]);
  }

  async stashChanges(ref: string): Promise<FileChange[]> {
    const r = await this.q(["stash", "show", "--include-untracked", "--name-status", "-z", "-M", assertRef(ref)], { allowFail: true });
    return parseNameStatus(r.stdout);
  }

  // ---------------------------------------------------------------- misc

  async formatPatch(hashes: string[]): Promise<string> {
    const out: string[] = [];
    for (const h of hashes) out.push((await this.q(["format-patch", "-1", "--stdout", assertRef(h)])).stdout);
    return out.join("");
  }

  async diffPatch(paths: string[]): Promise<string> {
    return (await this.q(["diff", "HEAD", "--", ...paths])).stdout;
  }

  isAncestor(a: string, b: string) {
    return this.q(["merge-base", "--is-ancestor", assertRef(a), assertRef(b)], { allowFail: true }).then((r) => r.code === 0);
  }

  async isPushed(hash: string): Promise<boolean> {
    const r = await this.q(["branch", "-r", "--contains", assertRef(hash)], { allowFail: true });
    return r.stdout.trim().length > 0;
  }
}
