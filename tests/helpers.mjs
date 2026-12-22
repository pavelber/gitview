// Runs the TypeScript modules of the app under Node, with real git in temporary repositories.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { createServer } from "vite";

globalThis.window ??= {};
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const server = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
const dirs = [];
after(async () => {
  await server.close();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 20 });
});

export const load = (file) => server.ssrLoadModule("/src/" + file);

// No user or system git configuration, a fixed identity.
Object.assign(process.env, {
  LANG: "C.UTF-8",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "T",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "T",
  GIT_COMMITTER_EMAIL: "t@example.com",
});

/** The commands of the dev bridge, by the names of the Rust ones. */
export const native = (await server.ssrLoadModule("/dev/bridge.ts")).devBridge().api.commands;

const { backend } = await load("backend.ts");
Object.assign(backend, {
  gitRun: (cwd, args, o = {}) => native.git_run({ cwd, args, ...o }),
  procKill: (jobId) => native.proc_kill({ jobId }),
  readTextFile: (path) => native.read_text_file({ path }),
  writeTextFile: (path, content) => native.write_text_file({ path, content }),
  removePath: (path) => native.remove_path({ path }),
  listDir: (path) => native.list_dir({ path }),
  writeTempFile: async (content) => {
    const p = await native.write_temp_file({ content });
    dirs.push(p);
    return p;
  },
});
export const git = await load("git/repo.ts");

/** An empty folder that is deleted after the tests. */
export function newDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gv-test-"));
  dirs.push(dir);
  return dir;
}

/** A new repository with the given files committed. */
export async function newRepo(files = { "a.txt": "a\n", "b.txt": "b\n" }) {
  const dir = newDir();
  const g = async (...args) => {
    const r = await native.git_run({ cwd: dir, args });
    if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr || r.stdout}`);
    return r.stdout.trim();
  };
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  };
  const commit = async (msg, changes) => {
    for (const [n, t] of Object.entries(changes)) write(n, t);
    await g("add", "-A");
    await g("commit", "-qm", msg);
    return g("rev-parse", "HEAD");
  };
  await g("init", "-q", "-b", "main");
  await commit("init", files);
  const repo = await git.Repo.open(dir);
  /** Files of the last commit, e.g. ["D b.txt"]. */
  const lastCommit = async () => (await g("show", "--format=", "--name-status", "--no-renames", "HEAD")).split("\n").filter(Boolean).map((l) => l.replace("\t", " "));
  return { dir, repo, g, write, commit, lastCommit };
}
