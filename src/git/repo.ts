// High-level Git operations on one repository. Everything goes through the git CLI,
// like the JetBrains Git integration does.
import { backend, type RunResult } from "../backend";
import { CancelledError, execGit, GitError, POLL_TIMEOUT, QUERY_TIMEOUT, type RunOptions } from "./exec";
import { splitRemoteRef } from "./refs";
import type {
  BlameResult,
  Branch,
  ChangeKind,
  Commit,
  CommitDetails,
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

/** Paths are file names, not patterns: "[id].tsx" must not match "i.tsx". */
const LITERAL = { GIT_LITERAL_PATHSPECS: "1" };

/** The tree object of an empty directory: "before the first commit". */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export interface CheckoutOptions {
  force?: boolean;
}

export class Repo {
  constructor(
    public root: string, // absolute path with forward slashes, no trailing slash
    public gitDir: string,
  ) {}

  static async open(path: string): Promise<Repo> {
    const r = await backend.gitRun(path, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], { timeoutMs: POLL_TIMEOUT });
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

  // Private on purpose: every git command of the app is a method of this class, where arguments
  // are checked (assertRef) and options are the same for all callers.
  private async run(args: string[], opts: RunOptions = {}): Promise<RunResult> {
    try {
      return await execGit(this.root, args, opts);
    } catch (e) {
      // A stopped commit (a hook was running) leaves its own lock behind.
      if (e instanceof CancelledError && args[0] === "commit") await backend.removePath(this.gitDir + "/index.lock").catch(() => {});
      throw e;
    }
  }

  /** Read-only command (not shown in console). */
  private q(args: string[], opts: RunOptions = {}) {
    return this.run(args, { quiet: true, timeoutMs: QUERY_TIMEOUT, ...opts });
  }

  static clone(parent: string, url: string, name: string) {
    return execGit(parent, ["clone", "--", url, name], { allowFail: true });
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

  /** Did git put uncommitted changes aside until the merge or rebase in progress ends? */
  async hasAutostash(): Promise<boolean> {
    const found = await Promise.all(["MERGE_AUTOSTASH", "rebase-merge/autostash", "rebase-apply/autostash"].map((p) => backend.readTextFile(this.gitDir + "/" + p)));
    return found.some((f) => f.exists);
  }

  async status(): Promise<RepoStatus> {
    const r = await this.q(["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"], { timeoutMs: POLL_TIMEOUT });
    const s = parseStatus(r.stdout);
    return { ...s, operation: await this.operation() };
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
    args.push("--", ...(filter.paths ?? [])); // "--": a branch may be named like a file
    const r = await this.q(args, { allowFail: true });
    if (r.code !== 0) {
      if (/does not have any commits|bad default revision|unknown revision/.test(r.stderr)) return [];
      throw new GitError(r.stderr.trim(), r, args);
    }
    let commits = parseLog(r.stdout);
    // If the text looks like a hash, also find the commit by hash (JetBrains matches hashes too).
    if (filter.text && skip === 0 && /^[0-9a-f]{4,40}$/i.test(filter.text)) {
      const h = await this.q(["log", "-1", "--decorate=full", `--format=${LOG_FORMAT}`, filter.text, "--"], { allowFail: true });
      if (h.code === 0) {
        const extra = parseLog(h.stdout).filter((c) => !commits.some((x) => x.hash === c.hash));
        commits = [...extra, ...commits];
      }
    }
    return commits;
  }

  /** Commits of HEAD, newest first; children always before their parents. */
  async headOrder(): Promise<string[]> {
    return (await this.q(["rev-list", "--topo-order", "--max-count=50000", "HEAD"], { allowFail: true })).stdout.split("\n").filter(Boolean);
  }

  async countBetween(exclude: string, include: string): Promise<number> {
    return Number((await this.q(["rev-list", "--count", `${assertRef(exclude)}..${assertRef(include)}`, "--"])).stdout.trim()) || 0;
  }

  /** Subjects of the last HEAD movements ("checkout: moving from a to b"). */
  async headMoves(max = 400): Promise<string[]> {
    return (await this.q(["reflog", "-n", String(max), "--format=%gs"], { allowFail: true })).stdout.split("\n").filter(Boolean);
  }

  /** A readable name for a commit ("main~2"), if some ref leads to it. */
  async nameRev(hash: string): Promise<string | null> {
    const r = await this.q(["name-rev", "--name-only", "--no-undefined", assertRef(hash)], { allowFail: true });
    return r.code === 0 ? r.stdout.trim() : null;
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
    args.push("--");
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
  async fileAt(rev: string, path: string): Promise<{ content: string; binary: boolean; exists: boolean; utf8?: boolean }> {
    if (rev === EMPTY) return { content: "", binary: false, exists: false };
    if (rev === WORKING) {
      const f = await backend.readTextFile(this.abs(path));
      return { content: f.content, binary: f.binary, exists: f.exists, utf8: f.utf8 };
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

  async isValidBranchName(name: string): Promise<boolean> {
    return !name.startsWith("-") && (await this.q(["check-ref-format", "--branch", name], { allowFail: true })).code === 0;
  }

  async isValidTagName(name: string): Promise<boolean> {
    return !name.startsWith("-") && (await this.q(["check-ref-format", "refs/tags/" + name], { allowFail: true })).code === 0;
  }

  /** Full ref name -> e-mail of the last commit's author, lower case. */
  async refAuthors(): Promise<Map<string, string>> {
    const r = await this.q(["for-each-ref", "--format=%(refname)%1f%(authoremail)", "refs/heads", "refs/remotes"], { allowFail: true });
    return new Map(r.stdout.split("\n").filter(Boolean).map((l) => l.split(SEP)).map(([ref, mail]) => [ref, (mail ?? "").replace(/[<>]/g, "").toLowerCase()]));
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

  async branches(remotes?: Remote[]): Promise<Branch[]> {
    const remoteNames = (remotes ?? (await this.remotes())).map((r) => r.name);
    const fmt = "%(refname)%1f%(objectname)%1f%(upstream:short)%1f%(upstream:track)%1f%(committerdate:unix)%1f%(HEAD)";
    const r = await this.q(["for-each-ref", `--format=${fmt}`, "refs/heads", "refs/remotes", "refs/tags"], { timeoutMs: POLL_TIMEOUT });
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
        remote = splitRemoteRef(name, remoteNames).remote;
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
    const r = await this.q(["remote", "-v"], { allowFail: true, timeoutMs: POLL_TIMEOUT });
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

  addRemote(name: string, url: string) {
    return this.run(["remote", "add", "--", name, url]);
  }

  removeRemote(name: string) {
    return this.run(["remote", "remove", "--", name]);
  }

  setRemoteUrl(name: string, url: string) {
    return this.run(["remote", "set-url", "--", name, url]);
  }

  checkout(ref: string, o: CheckoutOptions = {}) {
    return this.run(["checkout", ...(o.force ? ["--force"] : []), assertRef(ref), "--"]);
  }

  checkoutDetached(rev: string, o: CheckoutOptions = {}) {
    return this.run(["checkout", ...(o.force ? ["--force"] : []), "--detach", assertRef(rev), "--"]);
  }

  /** Create a branch and check it out; `track`: `from` becomes its upstream. */
  checkoutNewBranch(name: string, from: string | null, o: CheckoutOptions & { overwrite?: boolean; track?: boolean } = {}) {
    return this.run([
      "checkout",
      ...(o.force ? ["--force"] : []),
      o.overwrite ? "-B" : "-b",
      assertRef(name, "branch name"),
      ...(o.track ? ["--track"] : []),
      ...(from ? [assertRef(from)] : []),
      "--",
    ]);
  }

  createBranch(name: string, from: string | null, overwrite = false) {
    return this.run(["branch", ...(overwrite ? ["-f"] : []), assertRef(name, "branch name"), ...(from ? [assertRef(from)] : [])]);
  }

  renameBranch(oldName: string, newName: string) {
    return this.run(["branch", "-m", assertRef(oldName), assertRef(newName, "branch name")]);
  }

  deleteBranch(name: string, force = false) {
    return this.run(["branch", force ? "-D" : "-d", assertRef(name)], { allowFail: true });
  }

  deleteRemoteBranch(remote: string, branch: string) {
    return this.run(["push", assertRef(remote), "--delete", assertRef(branch)]);
  }

  /** Update a branch that is not checked out from its remote; fails unless it is a fast-forward. */
  fastForward(local: string, remote: string, branch: string) {
    return this.run(["fetch", assertRef(remote), `${assertRef(branch)}:${assertRef(local)}`], { allowFail: true });
  }

  createTag(o: { name: string; rev: string; message?: string; force?: boolean }) {
    return this.run(["tag", ...(o.force ? ["-f"] : []), ...(o.message ? ["-a", "-m", o.message] : []), assertRef(o.name, "tag name"), assertRef(o.rev)]);
  }

  /** Deletes a tag; the result restores it (`restoreTag`). */
  async deleteTag(name: string): Promise<string> {
    const obj = (await this.q(["rev-parse", "--verify", "refs/tags/" + name])).stdout.trim();
    await this.run(["tag", "-d", assertRef(name)]);
    return obj;
  }

  restoreTag(name: string, obj: string) {
    return this.run(["update-ref", "refs/tags/" + name, assertRef(obj)]);
  }

  // ---------------------------------------------------------------- merge / rebase / cherry-pick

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

  rebase(onto: string) {
    return this.run(["rebase", "--autostash", assertRef(onto)], { allowFail: true, env: { GIT_EDITOR: "true" } });
  }

  merge(ref: string, o: { noFf?: boolean; ffOnly?: boolean; squash?: boolean; noCommit?: boolean; message?: string } = {}) {
    const args = ["merge", "--autostash"];
    if (o.noFf) args.push("--no-ff");
    if (o.ffOnly) args.push("--ff-only");
    if (o.squash) args.push("--squash");
    if (o.noCommit) args.push("--no-commit");
    if (o.message) args.push("-m", o.message);
    else args.push("--no-edit");
    return this.run([...args, assertRef(ref)], { allowFail: true, env: { GIT_EDITOR: "true" } });
  }

  /** Commit what is staged as "fixup!"/"squash!" of `hash`, to be folded in by `autosquash`. */
  commitFor(kind: "fixup" | "squash", hash: string) {
    return this.run(["commit", "--no-edit", `--${kind}=${assertRef(hash)}`], { env: { GIT_EDITOR: "true" } });
  }

  autosquash(base: string | null) {
    return this.run(["rebase", "-i", "--autosquash", "--autostash", base ? assertRef(base) : "--root"], { allowFail: true, env: { GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true" } });
  }

  cherryPick(hashes: string[]) {
    return this.run(["cherry-pick", ...hashes.map((h) => assertRef(h))], { allowFail: true });
  }

  revert(hashes: string[]) {
    return this.run(["revert", "--no-edit", ...hashes.map((h) => assertRef(h))], { allowFail: true });
  }

  reset(rev: string, mode: "soft" | "mixed" | "hard" | "keep") {
    return this.run(["reset", `--${mode}`, assertRef(rev), "--"]);
  }

  /** Undo the very first commit: the branch has no commits again, its files stay staged. */
  undoRootCommit() {
    return this.run(["update-ref", "-d", "HEAD"]);
  }

  /** Continue / abort the operation in progress. */
  operationCmd(op: Exclude<RepoOperation, null>, what: "continue" | "abort" | "skip") {
    return this.run([op, `--${what}`], { allowFail: true, env: { GIT_EDITOR: "true" } });
  }

  // ---------------------------------------------------------------- remote ops

  fetch(remote?: string) {
    return this.run(["fetch", "--prune", ...(remote ? [assertRef(remote)] : ["--all"])], { allowFail: true });
  }

  pull(o: { remote?: string; branch?: string; rebase?: boolean; ffOnly?: boolean; noFf?: boolean; squash?: boolean; noCommit?: boolean; autostash?: boolean } = {}) {
    const args = ["pull", "--no-edit", o.rebase ? "--rebase" : "--no-rebase"];
    if (o.autostash) args.push("--autostash");
    if (o.ffOnly) args.push("--ff-only");
    if (o.noFf) args.push("--no-ff");
    if (o.squash) args.push("--squash");
    if (o.noCommit) args.push("--no-commit");
    if (o.remote) args.push(assertRef(o.remote));
    if (o.branch) args.push(assertRef(o.branch));
    return this.run(args, { allowFail: true, env: { GIT_EDITOR: "true" } });
  }

  pushTag(remote: string, name: string) {
    return this.run(["push", assertRef(remote), "refs/tags/" + name]);
  }

  /** Push one commit (and its history) to a remote branch, without force. */
  pushCommit(remote: string, hash: string, branch: string) {
    return this.run(["push", assertRef(remote), `${assertRef(hash)}:refs/heads/${assertRef(branch)}`]);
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
    const r = await this.q([...args, "--"]);
    return parseLog(r.stdout);
  }

  // ---------------------------------------------------------------- working tree

  /** Commit the given paths (JetBrains-style: commits exactly the selected files). */
  async commit(message: string, paths: string[] | null, opts: { amend?: boolean; author?: string; signOff?: boolean } = {}) {
    const args = ["commit", "-F", "-"];
    if (opts.amend) args.push("--amend");
    if (opts.author) args.push(`--author=${opts.author}`);
    if (opts.signOff) args.push("--signoff");
    if (!paths?.length) return this.run(opts.amend ? [...args, "--only"] : args, { input: message }); // --only: just the message
    // `git add` refuses paths that exist neither on disk nor in the index: files removed by
    // `git rm`, old names of `git mv`. These are staged already.
    const known = await this.q(["ls-files", "-z", "--cached", "--others", "--", ...paths], { env: LITERAL });
    const there = new Set(known.stdout.split("\0"));
    const toAdd = paths.filter((p) => there.has(p));
    if (toAdd.length) await this.run(["add", "-A", "--", ...toAdd], { env: LITERAL });
    const r = await this.run([...args, "--only", "--", ...paths], { input: message, env: LITERAL, allowFail: true });
    if (r.code === 0) return r;
    // git commits a merge or cherry-pick only as a whole (see `wholeCommitExtras`)
    if (/cannot do a partial commit during/.test(r.stderr)) return this.run(args, { input: message });
    throw new GitError((r.stderr || r.stdout).trim(), r, args);
  }

  /** Change only the message of the last commit. */
  amendMessage(message: string) {
    return this.run(["commit", "--amend", "--only", "--allow-empty", "-F", "-"], { input: message });
  }

  /** Staged files that a commit of `paths` will contain too, because git cannot commit part of a merge. */
  wholeCommitExtras(status: RepoStatus | null, paths: string[]): string[] {
    if (status?.operation !== "merge" && status?.operation !== "cherry-pick") return [];
    return status.files.filter((f) => f.staged && !paths.includes(f.path)).map((f) => f.path);
  }

  /** Are there merge commits after `base` (null = in the whole history)? A rebase would flatten them. */
  async hasMergesSince(base: string | null): Promise<boolean> {
    const r = await this.q(["rev-list", "--merges", "--max-count=1", base ? `${assertRef(base)}..HEAD` : "HEAD", "--"]);
    return !!r.stdout.trim();
  }

  add(paths: string[]) {
    return this.run(["add", "-A", "--", ...paths], { env: LITERAL });
  }

  /** Rollback local changes (JetBrains "Rollback"). Added files become unversioned unless deleteAdded. */
  async rollback(files: StatusFile[], deleteAdded = false) {
    const tracked = files.filter((f) => f.kind !== "unversioned" && f.kind !== "added" && f.kind !== "added-deleted");
    const added = files.filter((f) => f.kind === "added" || f.kind === "added-deleted");
    if (tracked.length) {
      const paths = tracked.flatMap((f) => (f.orig ? [f.path, f.orig] : [f.path]));
      // Renamed: remove new path from index, restore old one.
      const renamedNew = tracked.filter((f) => f.orig).map((f) => f.path);
      if (renamedNew.length) await this.run(["rm", "--cached", "--quiet", "--", ...renamedNew], { allowFail: true, env: LITERAL });
      await this.run(["restore", "--source=HEAD", "--staged", "--worktree", "--", ...paths.filter((p) => !renamedNew.includes(p))], { env: LITERAL });
    }
    if (added.length) {
      await this.run(["rm", "--cached", "--quiet", "-r", "--", ...added.map((f) => f.path)], { allowFail: true, env: LITERAL });
      if (deleteAdded) for (const f of added) await backend.removePath(this.abs(f.path));
    }
  }

  async deleteUnversioned(paths: string[]) {
    for (const p of paths) await backend.removePath(this.abs(p));
  }

  /** Revert a file to a given revision ("Get from revision"). */
  checkoutFileFromRevision(rev: string, paths: string[]) {
    return this.run(["checkout", assertRef(rev), "--", ...paths], { env: LITERAL });
  }

  // ---------------------------------------------------------------- conflicts

  async conflictVersions(path: string) {
    const [base, ours, theirs] = await Promise.all([this.fileAt(":1", path).catch(() => null), this.fileAt(":2", path), this.fileAt(":3", path)]);
    return { base, ours, theirs };
  }

  async acceptSide(paths: string[], side: "ours" | "theirs") {
    for (const p of paths) {
      const v = await this.fileAt(side === "ours" ? ":2" : ":3", p);
      if (!v.exists) await this.run(["rm", "--quiet", "--", p], { allowFail: true, env: LITERAL });
      else {
        await this.run(["checkout", `--${side}`, "--", p], { env: LITERAL });
        await this.run(["add", "--", p], { env: LITERAL });
      }
    }
  }

  async markResolved(path: string, content: string) {
    await backend.writeTextFile(this.abs(path), content);
    await this.run(["add", "--", path], { env: LITERAL });
  }

  // ---------------------------------------------------------------- stash

  async stashes(): Promise<Stash[]> {
    const r = await this.q(["stash", "list", "--format=%gd%x1f%H%x1f%at%x1f%gs"], { allowFail: true, timeoutMs: POLL_TIMEOUT });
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
    return (await this.q(["diff", "HEAD", "--", ...paths], { env: LITERAL })).stdout;
  }

  /** Changes of `paths` (all files when omitted) between two revisions as a patch git can apply. */
  async patchBetween(a: string | null, b: string, paths: string[] = []): Promise<string> {
    return (await this.q(["diff", "--binary", "-M", a ? assertRef(a) : EMPTY_TREE, assertRef(b), "--", ...paths], { env: LITERAL })).stdout;
  }

  /** Apply a patch to the working tree; `threeWay` may leave conflict markers. */
  applyPatch(patch: string, o: { reverse?: boolean; threeWay?: boolean } = {}) {
    return this.run(["apply", "--whitespace=nowarn", ...(o.reverse ? ["-R"] : []), ...(o.threeWay ? ["--3way"] : []), "-"], { input: patch, allowFail: true });
  }

  /** Ignored files; whole ignored directories end with "/". */
  async ignoredPaths(): Promise<string[]> {
    const r = await this.q(["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], { allowFail: true });
    return r.stdout.split("\0").filter(Boolean);
  }

  async isPushed(hash: string): Promise<boolean> {
    const r = await this.q(["branch", "-r", "--contains", assertRef(hash)], { allowFail: true });
    return r.stdout.trim().length > 0;
  }
}
