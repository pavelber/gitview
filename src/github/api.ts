// GitHub REST API client. Talks to api.github.com (or GitHub Enterprise /api/v3) directly over
// HTTPS: no `gh` CLI and no git needed, so pull requests can be browsed on any machine.
//
// Authentication (see ./auth): the token git already uses for the host, or one entered by hand;
// public repositories also work anonymously (60 requests/hour).
import { getState } from "../store";
import { ensureAuth, currentAuth, rejectGitToken } from "./auth";

export interface GhRepo {
  host: string; // github.com or an Enterprise host
  owner: string;
  name: string;
  apiBase: string;
  webBase: string;
}

export class GhAuthError extends Error {}
export class GhError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** owner/name from a GitHub remote URL (https, ssh scp-like, ssh://). */
export function parseGithubRemote(url: string): { host: string; owner: string; name: string } | null {
  const m =
    /^(?:https?:\/\/)(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url) ||
    /^(?:ssh:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/^ssh\./, "");
  if (!/github/.test(host)) return null;
  return { host, owner: m[2], name: m[3] };
}

export function makeGhRepo(host: string, owner: string, name: string): GhRepo {
  const dotCom = host === "github.com";
  return { host, owner, name, apiBase: dotCom ? "https://api.github.com" : `https://${host}/api/v3`, webBase: `https://${host}` };
}

/** "owner/repo", "github.com/owner/repo" or a full GitHub URL (also a PR URL). */
export function parseRepoInput(text: string): GhRepo | null {
  const t = text.trim().replace(/\/(pulls?|issues)(\/\d+)?\/?$/, "");
  const url = /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(t);
  if (url) return makeGhRepo(url[1].toLowerCase(), url[2], url[3]);
  const short = /^(?:([\w.-]+\.[\w.-]+)\/)?([\w.-]+)\/([\w.-]+)$/.exec(t);
  if (short) return makeGhRepo((short[1] || "github.com").toLowerCase(), short[2], short[3]);
  return null;
}

/** GitHub repository of the open project, if it has one (`upstream` wins, then `origin`). */
export function detectGithubRepo(): GhRepo | null {
  const remotes = [...getState().remotes].sort((a, b) => rank(a.name) - rank(b.name));
  for (const r of remotes) {
    const p = parseGithubRemote(r.fetchUrl || r.pushUrl);
    if (p) return makeGhRepo(p.host, p.owner, p.name);
  }
  return null;
}
const rank = (n: string) => (n === "upstream" ? 0 : n === "origin" ? 1 : 2);

// Authentication lives in ./auth (token from git's credential helper, or one entered by hand).
export { onAuthChange, authVersion, logout, currentAuth, authKnown, ensureAuth, loginWithToken, loginWithGit } from "./auth";

// ------------------------------------------------------------------ requests

const headers = (token: string | null, accept = "application/vnd.github+json"): Record<string, string> => ({
  Accept: accept,
  "X-GitHub-Api-Version": "2022-11-28",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

/** Body + rendered HTML in one response (GitHub renders the Markdown for us). */
export const FULL = "application/vnd.github.full+json";

export async function ghGet<T>(r: GhRepo, path: string, accept?: string): Promise<T> {
  const res = await ghFetch(r, path, accept);
  const auth = currentAuth(r.host);
  const token = auth?.token;
  if (res.status === 401) {
    if (auth?.source === "git") {
      await rejectGitToken(r.host);
      throw new GhAuthError("GitHub rejected the token from Git's credential manager (expired or revoked). Log in again.");
    }
    throw new GhAuthError("GitHub rejected the saved token");
  }
  if (!res.ok) {
    let msg = `GitHub answered ${res.status}`;
    try {
      msg = (await res.json()).message || msg;
    } catch {}
    if (!token && (res.status === 404 || res.status === 403)) throw new GhAuthError(msg);
    throw new GhError(msg, res.status);
  }
  return res.json();
}

async function ghFetch(r: GhRepo, path: string, accept?: string) {
  const token = (await ensureAuth(r.host))?.token ?? null;
  const res = await fetch(r.apiBase + path, { headers: headers(token, accept) });
  if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
    throw token ? new GhError("GitHub API rate limit exceeded", 403) : new GhAuthError("GitHub API rate limit for anonymous access exceeded");
  }
  return res;
}

/** All pages of a list endpoint (per_page=100, at most `maxPages`). */
async function ghList<T>(r: GhRepo, path: string, accept?: string, maxPages = 10): Promise<T[]> {
  const out: T[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= maxPages; page++) {
    const items = await ghGet<T[]>(r, `${path}${sep}per_page=100&page=${page}`, accept);
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

// ------------------------------------------------------------------ types

export interface GhUser {
  login: string;
  avatar_url: string;
  html_url: string;
}
export interface GhLabel {
  name: string;
  color: string;
}
export type PrState = "open" | "draft" | "merged" | "closed";

export interface PrSummary {
  number: number;
  title: string;
  state: PrState;
  user: GhUser;
  created_at: string;
  updated_at: string;
  comments: number;
  labels: GhLabel[];
  html_url: string;
}

export interface PullRequest extends PrSummary {
  body: string | null;
  body_html?: string;
  head: { ref: string; sha: string; label: string; repo: { full_name: string } | null };
  base: { ref: string; sha: string; label: string };
  merged_at: string | null;
  merged_by: GhUser | null;
  closed_at: string | null;
  requested_reviewers: GhUser[];
  assignees: GhUser[];
  commits: number;
  additions: number;
  deletions: number;
  changed_files: number;
  mergeable_state?: string;
}

export interface GhReview {
  id: number;
  user: GhUser;
  state: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";
  body: string;
  body_html?: string;
  submitted_at?: string; // missing while the review is PENDING
  html_url: string;
  commit_id: string;
}

export interface GhReviewComment {
  id: number;
  pull_request_review_id: number | null;
  in_reply_to_id?: number;
  user: GhUser;
  body: string;
  body_html?: string;
  path: string;
  diff_hunk: string;
  line: number | null; // null when the comment no longer applies to the current diff (outdated)
  original_line: number | null;
  start_line: number | null;
  side: "LEFT" | "RIGHT";
  commit_id: string;
  original_commit_id: string;
  created_at: string;
  html_url: string;
}

export interface GhIssueComment {
  id: number;
  user: GhUser;
  body: string;
  body_html?: string;
  created_at: string;
  html_url: string;
}

export interface GhCheckSummary {
  total: number;
  success: number;
  failure: number;
  pending: number;
  runs: { name: string; status: string; conclusion: string | null; html_url: string }[];
}

// ------------------------------------------------------------------ endpoints

export interface PrQuery {
  state: "open" | "closed" | "merged" | "all";
  who?: "author" | "assignee" | "review-requested" | "reviewed-by";
  text?: string;
}

/** Search API: supports the GitHub filter syntax and "@me". */
export async function searchPulls(r: GhRepo, q: PrQuery): Promise<PrSummary[]> {
  const parts = [`repo:${r.owner}/${r.name}`, "is:pr"];
  if (q.state === "open") parts.push("is:open");
  if (q.state === "closed") parts.push("is:closed", "is:unmerged");
  if (q.state === "merged") parts.push("is:merged");
  if (q.who) parts.push(`${q.who}:@me`);
  if (q.text?.trim()) parts.push(q.text.trim());
  const res = await ghGet<{ items: any[] }>(r, `/search/issues?q=${encodeURIComponent(parts.join(" "))}&sort=updated&order=desc&per_page=100`);
  return res.items.map((i) => ({
    number: i.number,
    title: i.title,
    state: i.pull_request?.merged_at ? "merged" : i.state === "closed" ? "closed" : i.draft ? "draft" : "open",
    user: i.user ?? GHOST,
    created_at: i.created_at,
    updated_at: i.updated_at,
    comments: i.comments,
    labels: i.labels,
    html_url: i.html_url,
  }));
}

export async function getPull(r: GhRepo, n: number): Promise<PullRequest> {
  const p = await ghGet<any>(r, `/repos/${r.owner}/${r.name}/pulls/${n}`, FULL);
  return { ...p, user: p.user ?? GHOST, state: p.merged_at ? "merged" : p.state === "closed" ? "closed" : p.draft ? "draft" : "open" };
}

/** GitHub sends `user: null` for deleted accounts and shows them as "ghost". */
const GHOST: GhUser = { login: "ghost", avatar_url: "", html_url: "" };
const withUser = <T extends { user: GhUser | null }>(list: T[]) => list.map((x) => ({ ...x, user: x.user ?? GHOST }));

export const listReviews = async (r: GhRepo, n: number) => withUser(await ghList<GhReview>(r, `/repos/${r.owner}/${r.name}/pulls/${n}/reviews`, FULL));
export const listReviewComments = async (r: GhRepo, n: number) => withUser(await ghList<GhReviewComment>(r, `/repos/${r.owner}/${r.name}/pulls/${n}/comments`, FULL));
export const listIssueComments = async (r: GhRepo, n: number) => withUser(await ghList<GhIssueComment>(r, `/repos/${r.owner}/${r.name}/issues/${n}/comments`, FULL));

export async function getChecks(r: GhRepo, sha: string): Promise<GhCheckSummary> {
  const res = await ghGet<{ check_runs: any[] }>(r, `/repos/${r.owner}/${r.name}/commits/${sha}/check-runs?per_page=100`).catch(() => ({ check_runs: [] }));
  const runs = res.check_runs.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion, html_url: c.html_url }));
  const ok = (c: (typeof runs)[0]) => c.status === "completed" && ["success", "neutral", "skipped"].includes(c.conclusion ?? "");
  const bad = (c: (typeof runs)[0]) => c.status === "completed" && !ok(c);
  return {
    total: runs.length,
    success: runs.filter(ok).length,
    failure: runs.filter(bad).length,
    pending: runs.filter((c) => c.status !== "completed").length,
    runs,
  };
}

export interface GhCommit {
  sha: string;
  parents: { sha: string }[];
  commit: { message: string; author: { name: string; date: string } };
  author: GhUser | null;
  html_url: string;
}

export interface GhFile {
  filename: string;
  previous_filename?: string;
  status: "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";
  additions: number;
  deletions: number;
  sha: string | null; // blob of the new version
  /** unified diff of the file; missing for binary or very large files */
  patch?: string;
}

export const listPrCommits = (r: GhRepo, n: number) => ghList<GhCommit>(r, `/repos/${r.owner}/${r.name}/pulls/${n}/commits`, undefined, 3);
export const listPrFiles = (r: GhRepo, n: number) => ghList<GhFile>(r, `/repos/${r.owner}/${r.name}/pulls/${n}/files`, undefined, 30);
export const getCommitFiles = async (r: GhRepo, sha: string) => (await ghGet<{ files: GhFile[] }>(r, `/repos/${r.owner}/${r.name}/commits/${sha}`)).files ?? [];

/** Merge base of the PR (GitHub's "three-dot" diff compares the head with it). */
export async function mergeBase(r: GhRepo, base: string, head: string): Promise<string> {
  const c = await ghGet<{ merge_base_commit: { sha: string } }>(r, `/repos/${r.owner}/${r.name}/compare/${base}...${head}?per_page=1`);
  return c.merge_base_commit.sha;
}

export interface FileContent {
  content: string;
  binary: boolean;
  exists: boolean;
}
const contentCache = new Map<string, Promise<FileContent>>();

/** File content at a commit (raw media type: no 1 MB limit of the JSON contents API). Cached. */
export function fileAtCommit(r: GhRepo, sha: string, path: string): Promise<FileContent> {
  const k = `${r.host}/${r.owner}/${r.name}@${sha}:${path}`;
  if (!contentCache.has(k)) {
    const p = (async (): Promise<FileContent> => {
      const res = await ghFetch(r, `/repos/${r.owner}/${r.name}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`, "application/vnd.github.raw+json");
      if (res.status === 404) return { content: "", binary: false, exists: false };
      if (!res.ok) throw new GhError(`GitHub answered ${res.status} for ${path}`, res.status);
      const buf = new Uint8Array(await res.arrayBuffer());
      const binary = buf.subarray(0, 8000).includes(0);
      return { content: binary ? "" : new TextDecoder().decode(buf), binary, exists: true };
    })();
    p.catch(() => contentCache.delete(k));
    contentCache.set(k, p);
  }
  return contentCache.get(k)!;
}
