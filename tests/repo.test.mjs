import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git, load, newDir, newRepo } from "./helpers.mjs";

const { splitRemoteRef } = await load("git/refs.ts");
const { CancelledError, execGit, gitJobs } = await load("git/exec.ts");

test("splitting remote/branch", () => {
  assert.deepEqual(splitRemoteRef("origin/feature/x", ["origin"]), { remote: "origin", branch: "feature/x" });
  assert.deepEqual(splitRemoteRef("team/up/main", ["team", "team/up"]), { remote: "team/up", branch: "main" });
  assert.deepEqual(splitRemoteRef("gone/main", ["origin"]), { remote: "gone", branch: "main" });
  assert.deepEqual(splitRemoteRef("main", ["origin"]), { remote: "", branch: "main" });
});

test("a remote with a slash in its name: push, fetch, fast-forward, tags, delete", async () => {
  const t = await newRepo();
  const bare = newDir();
  await execGit(bare, ["init", "-q", "--bare"]);
  await t.repo.addRemote("team/up", bare);
  const head = await t.g("rev-parse", "HEAD");
  await t.repo.pushCommit("team/up", head, "feature/x");
  await t.g("fetch", "-q", "team/up");
  const remote = (await t.repo.branches()).find((b) => b.type === "remote");
  assert.equal(remote.remote, "team/up");

  await t.repo.checkoutNewBranch("local", remote.name, { track: true });
  assert.equal((await t.repo.status()).upstream, "team/up/feature/x");
  await t.repo.checkout("main");
  const next = await t.commit("next", { "a.txt": "2\n" });
  await t.repo.pushCommit("team/up", next, "feature/x");
  assert.equal((await t.repo.fastForward("local", "team/up", "feature/x")).code, 0);
  assert.equal(await t.g("rev-parse", "local"), next);

  await t.repo.createTag({ name: "v1", rev: "HEAD", message: "one" });
  await t.repo.pushTag("team/up", "v1");
  const obj = await t.repo.deleteTag("v1");
  await t.repo.restoreTag("v1", obj);
  assert.equal(await t.g("cat-file", "-t", "v1"), "tag");

  await t.repo.deleteRemoteBranch("team/up", "feature/x");
  assert.equal(await t.g("ls-remote", "--heads", "team/up"), "");
  await t.repo.setRemoteUrl("team/up", "https://example.com/x.git");
  assert.equal((await t.repo.remotes())[0].fetchUrl, "https://example.com/x.git");
  await t.repo.removeRemote("team/up");
  assert.deepEqual(await t.repo.remotes(), []);
});

test("names that look like options are refused", async () => {
  const t = await newRepo();
  for (const run of [() => t.repo.checkout("--force"), () => t.repo.createBranch("-D", null), () => t.repo.merge("--abort"), () => t.repo.rebase("--root"), () => t.repo.countBetween("--all", "HEAD")])
    await assert.rejects(async () => run());
  assert.equal(await t.repo.isValidBranchName("-x"), false);
  assert.equal(await t.repo.isValidBranchName("a..b"), false);
  assert.equal(await t.repo.isValidBranchName("feature/x"), true);
  assert.equal(await t.repo.isValidTagName("v 1"), false);
});

test("branches: overwrite, rename, delete unmerged", async () => {
  const t = await newRepo();
  const first = await t.g("rev-parse", "HEAD");
  await t.repo.checkoutNewBranch("work", null);
  await t.commit("w", { "a.txt": "w\n" });
  await t.repo.checkout("main");
  await assert.rejects(t.repo.createBranch("work", "main"));
  assert.notEqual((await t.repo.deleteBranch("work")).code, 0);
  assert.equal((await t.repo.deleteBranch("work", true)).code, 0);
  await t.repo.createBranch("work", first);
  await t.repo.createBranch("work", "HEAD", true);
  await t.repo.renameBranch("work", "done");
  assert.deepEqual((await t.repo.branches()).map((b) => b.name).sort(), ["done", "main"]);
  assert.equal(await t.repo.countBetween("done", "main"), 0);
  assert.equal((await t.repo.refAuthors()).get("refs/heads/done"), "t@example.com");
  assert.ok((await t.repo.headMoves()).includes("checkout: moving from work to main"));
});

test("fixup and message of the last commit", async () => {
  const t = await newRepo();
  const target = await t.commit("target", { "a.txt": "2\n" });
  await t.commit("later", { "b.txt": "2\n" });
  t.write("a.txt", "3\n");
  await t.g("add", "a.txt");
  await t.repo.commitFor("fixup", target);
  assert.equal((await t.repo.autosquash(target + "~1")).code, 0);
  assert.equal(await t.g("log", "--format=%s", "--reverse"), "init\ntarget\nlater");
  assert.equal(await t.g("show", "HEAD~1:a.txt"), "3");
  t.write("b.txt", "staged\n");
  await t.g("add", "b.txt");
  await t.repo.amendMessage("new text\n");
  assert.equal(await t.g("log", "-1", "--format=%s"), "new text");
  assert.equal(await t.g("diff", "--cached", "--name-only"), "b.txt");
});

test("patches between revisions, literal names", async () => {
  const t = await newRepo({ "[a].txt": "1\n", "a.txt": "1\n" });
  const from = await t.g("rev-parse", "HEAD");
  const to = await t.commit("both", { "[a].txt": "2\n", "a.txt": "2\n" });
  const patch = await t.repo.patchBetween(from, to, ["[a].txt"]);
  assert.equal((await t.repo.applyPatch(patch, { reverse: true })).code, 0);
  assert.equal(await t.g("status", "--porcelain"), "M [a].txt");
  assert.match(await t.repo.patchBetween(null, from), /new file mode/);
});

test("clone, ignored files", async () => {
  const t = await newRepo({ ".gitignore": "out/\n*.log\n" });
  const parent = newDir();
  assert.equal((await git.Repo.clone(parent, t.dir, "copy")).code, 0);
  const copy = await git.Repo.open(path.join(parent, "copy"));
  fs.mkdirSync(path.join(copy.root, "out"));
  fs.writeFileSync(path.join(copy.root, "out/x"), "");
  fs.writeFileSync(path.join(copy.root, "y.log"), "");
  assert.deepEqual((await copy.ignoredPaths()).sort(), ["out/", "y.log"]);
});

test("uncommitted changes come back after a merge with conflicts", async () => {
  const t = await newRepo();
  await t.repo.checkoutNewBranch("other", null);
  await t.commit("theirs", { "a.txt": "theirs\n" });
  await t.repo.checkout("main");
  await t.commit("ours", { "a.txt": "ours\n" });
  for (const end of ["abort", "continue"]) {
    t.write("b.txt", "local\n");
    assert.notEqual((await t.repo.merge("other")).code, 0);
    assert.equal(await t.repo.hasAutostash(), true);
    t.write("a.txt", "both\n");
    if (end === "continue") await t.repo.add(["a.txt"]);
    assert.equal((await t.repo.operationCmd("merge", end)).code, 0);
    assert.equal(fs.readFileSync(path.join(t.dir, "b.txt"), "utf8").trim(), "local");
    assert.equal(await t.repo.hasAutostash(), false);
  }
});

test("cancelling a commit that waits for a hook", async () => {
  const t = await newRepo();
  fs.writeFileSync(path.join(t.dir, ".git/hooks/pre-commit"), "#!/bin/sh\ntouch started\nsleep 4\n", { mode: 0o755 });
  t.write("a.txt", "2\n");
  const done = assert.rejects(t.repo.commit("m", ["a.txt"]), CancelledError);
  for (let i = 0; i < 100 && !fs.existsSync(path.join(t.dir, "started")); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(gitJobs.running().length, 1);
  await gitJobs.cancelAll();
  await done;
  assert.equal(gitJobs.running().length, 0);
  assert.equal(await t.g("log", "--format=%s"), "init");
  await t.g("add", "a.txt"); // no index.lock left behind
});

test("a query that hangs ends with an error", async () => {
  const t = await newRepo();
  await assert.rejects(execGit(t.dir, ["-c", "alias.nap=!sleep 3", "nap"], { quiet: true, timeoutMs: 300 }), /did not finish/);
});
