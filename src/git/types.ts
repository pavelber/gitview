export type RefType = "head" | "local" | "remote" | "tag" | "detached";

export interface Ref {
  type: RefType;
  name: string;
}

export interface Commit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  time: number; // author time, unix seconds
  ctime: number;
  committer: string;
  subject: string;
  refs: Ref[];
}

export interface CommitDetails extends Commit {
  committerEmail: string;
  body: string; // full message
}

export type ChangeKind = "modified" | "added" | "deleted" | "renamed" | "unversioned" | "conflict" | "added-deleted";

export interface StatusFile {
  path: string;
  orig: string | null; // for renames
  xy: string;
  kind: ChangeKind;
  staged: boolean;
  unstaged: boolean;
}

export interface FileChange {
  status: string; // A M D R C T
  path: string;
  orig: string | null;
  kind: ChangeKind;
}

export type RepoOperation = "merge" | "rebase" | "cherry-pick" | "revert" | null;

export interface RepoStatus {
  branch: string | null; // null = detached
  oid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: StatusFile[];
  operation: RepoOperation;
}

export interface Branch {
  name: string; // short name, e.g. "main" or "origin/main"
  fullName: string; // refs/heads/main
  type: "local" | "remote" | "tag";
  hash: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  gone: boolean;
  current: boolean;
  time: number;
  remote?: string; // for remote branches
}

export interface Stash {
  index: number;
  ref: string; // stash@{0}
  hash: string;
  time: number;
  message: string;
  branch: string;
}

export interface BlameLine {
  hash: string;
  origLine: number;
  line: number;
}

export interface BlameCommit {
  hash: string;
  author?: string;
  email?: string;
  time?: number;
  summary?: string;
  previous?: string;
  prevPath?: string;
  filename?: string;
}

export interface BlameResult {
  lines: BlameLine[];
  commits: Record<string, BlameCommit>;
}

export interface LogFilter {
  branches?: string[]; // empty/undefined = all refs (--all)
  author?: string;
  text?: string;
  regex?: boolean;
  matchCase?: boolean;
  since?: string;
  until?: string;
  paths?: string[];
}

export interface FileHistoryEntry extends Commit {
  path: string; // file path in that commit
  orig: string | null;
  status: string;
}

export interface Remote {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface ConsoleEntry {
  id: number;
  time: number;
  ms: number;
  cmd: string;
  code: number;
  output: string;
}
