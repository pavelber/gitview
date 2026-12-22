import assert from "node:assert/strict";
import { test } from "node:test";
import { git, newRepo } from "./helpers.mjs";

test("branches and tags named like files or folders", async () => {
  const t = await newRepo({ "docs/d.txt": "d\n", "a.txt": "a\n" });
  const first = await t.g("rev-parse", "HEAD");
  await t.g("branch", "docs");
  await t.g("tag", "a.txt");
  const head = await t.commit("two", { "docs/d.txt": "d2\n" });
  assert.deepEqual((await t.repo.log({ branches: ["docs"] }, 0, 10)).map((c) => c.subject), ["init"]);
  assert.deepEqual((await t.repo.log({ branches: ["main"], paths: ["docs"] }, 0, 10)).map((c) => c.subject), ["two", "init"]);
  assert.deepEqual((await t.repo.diffFiles("docs", git.WORKING)).map((f) => f.path), ["docs/d.txt"]);
  assert.deepEqual((await t.repo.diffFiles("docs", "main")).map((f) => f.path), ["docs/d.txt"]);
  assert.deepEqual((await t.repo.outgoing("docs", "origin", "docs")).map((c) => c.hash), [first]);
  await t.repo.reset("docs", "soft");
  assert.equal(await t.g("rev-parse", "HEAD"), first);
  await t.repo.reset(head, "hard");
  await t.repo.checkout("docs");
  assert.equal((await t.repo.status()).branch, "docs");
  await t.repo.run(["checkout", "--detach", "a.txt", "--"]);
  assert.equal((await t.repo.status()).branch, null);
});

test("outgoing commits, and an error instead of an empty list", async () => {
  const t = await newRepo();
  await t.g("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.equal((await t.repo.outgoing("main", "origin", "main")).length, 0);
  await t.commit("local", { "a.txt": "2\n" });
  assert.deepEqual((await t.repo.outgoing("main", "origin", "main")).map((c) => c.subject), ["local"]);
  await assert.rejects(t.repo.outgoing("no-such-branch", "origin", "main"));
});

test("status: renames, deletions, new files, odd names", async () => {
  const t = await newRepo({ "a.txt": "some content\n", "b.txt": "b\n", "имя с пробелом.txt": "x\n" });
  await t.g("mv", "a.txt", "a2.txt");
  await t.g("rm", "-q", "b.txt");
  t.write("имя с пробелом.txt", "y\n");
  t.write("new.txt", "n\n");
  const by = Object.fromEntries((await t.repo.status()).files.map((f) => [f.path, f]));
  assert.equal(by["a2.txt"].kind, "renamed");
  assert.equal(by["a2.txt"].orig, "a.txt");
  assert.equal(by["b.txt"].kind, "deleted");
  assert.equal(by["имя с пробелом.txt"].kind, "modified");
  assert.equal(by["new.txt"].kind, "unversioned");
});

test("log pages, search by text and by hash; file history follows renames", async () => {
  const t = await newRepo();
  await t.g("mv", "a.txt", "z.txt");
  const h = await t.commit("rename [x]", {});
  assert.equal((await t.repo.log({}, 1, 1))[0].subject, "init");
  assert.deepEqual((await t.repo.log({ text: "[X]" }, 0, 10)).map((c) => c.hash), [h]);
  assert.deepEqual((await t.repo.log({ text: h.slice(0, 8) }, 0, 10)).map((c) => c.hash), [h]);
  assert.deepEqual((await t.repo.fileHistory("z.txt")).map((e) => e.path), ["z.txt", "a.txt"]);
});

test("interactive rebase: reword, squash with a message, drop", async () => {
  const t = await newRepo();
  const base = await t.g("rev-parse", "HEAD");
  const [one, two, three, four] = [await t.commit("one", { 1: "1" }), await t.commit("two", { 2: "2" }), await t.commit("three", { 3: "3" }), await t.commit("four", { 4: "4" })];
  const r = await t.repo.rebaseInteractive(base, [
    { hash: one, action: "reword", message: "ONE" },
    { hash: two, action: "pick" },
    { hash: three, action: "squash", message: "TWO AND THREE" },
    { hash: four, action: "drop" },
  ]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(await t.g("log", "--format=%s", `${base}..HEAD`), "TWO AND THREE\nONE");
});
