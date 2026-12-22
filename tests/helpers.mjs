// Runs the TypeScript modules of the app under Node, with real git in temporary repositories.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { createServer } from "vite";

globalThis.window ??= {};
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

const server = await createServer({ configFile: false, logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
const dirs = [];
after(async () => {
  await server.close();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

export const load = (file) => server.ssrLoadModule("/src/" + file);

const ENV = {
  ...process.env,
  LANG: "C.UTF-8",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "T",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "T",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function run(cwd, args, input, env) {
  return new Promise((resolve) => {
    const p = spawn("git", args, { cwd, env: { ...ENV, ...env }, windowsHide: true });
    const out = [];
    const err = [];
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", (e) => resolve({ code: -1, stdout: "", stderr: String(e) }));
    p.on("close", (code) => resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }));
    p.stdin.end(input ?? "");
  });
}

const { backend } = await load("backend.ts");
Object.assign(backend, {
  gitRun: run,
  readTextFile: async (p) => (fs.existsSync(p) ? { content: fs.readFileSync(p, "utf8"), binary: false, size: 0, exists: true, utf8: true } : { content: "", binary: false, size: 0, exists: false, utf8: true }),
  writeTextFile: async (p, content) => fs.writeFileSync(p, content),
  removePath: async (p) => fs.rmSync(p, { recursive: true, force: true }),
  writeTempFile: async (content) => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gv-test-")), "f");
    dirs.push(path.dirname(p));
    fs.writeFileSync(p, content);
    return p;
  },
});
export const git = await load("git/repo.ts");

/** A new repository with the given files committed. */
export async function newRepo(files = { "a.txt": "a\n", "b.txt": "b\n" }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gv-test-"));
  dirs.push(dir);
  const g = async (...args) => {
    const r = await run(dir, args);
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
