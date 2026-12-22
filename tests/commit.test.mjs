import assert from "node:assert/strict";
import { test } from "node:test";
import { newRepo } from "./helpers.mjs";

test("commits only the chosen files", async () => {
  const t = await newRepo();
  t.write("a.txt", "a2\n");
  t.write("b.txt", "b2\n");
  t.write("new.txt", "n\n");
  await t.g("add", "b.txt");
  await t.repo.commit("m", ["a.txt", "new.txt"]);
  assert.deepEqual(await t.lastCommit(), ["M a.txt", "A new.txt"]);
  assert.deepEqual((await t.repo.status()).files.map((f) => f.path), ["b.txt"]);
});

test("commits files removed with git rm, by hand, and renamed with git mv", async () => {
  const t = await newRepo({ "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
  await t.g("rm", "-q", "b.txt");
  await t.repo.commit("rm", ["b.txt"]);
  assert.deepEqual(await t.lastCommit(), ["D b.txt"]);
  await t.g("mv", "a.txt", "a2.txt");
  await t.repo.commit("mv", ["a2.txt", "a.txt"]);
  assert.deepEqual(await t.lastCommit(), ["D a.txt", "A a2.txt"]);
  await t.repo.deleteUnversioned(["c.txt"]);
  await t.repo.commit("deleted", ["c.txt"]);
  assert.deepEqual(await t.lastCommit(), ["D c.txt"]);
  assert.deepEqual((await t.repo.status()).files, []);
});

test("file names are not patterns", async () => {
  const t = await newRepo({ "[id].tsx": "1\n", "i.tsx": "1\n" });
  t.write("[id].tsx", "2\n");
  t.write("i.tsx", "2\n");
  await t.repo.commit("m", ["[id].tsx"]);
  assert.deepEqual(await t.lastCommit(), ["M [id].tsx"]);
  await t.repo.rollback((await t.repo.status()).files);
  assert.deepEqual((await t.repo.status()).files, []);
});

test("amend without files changes only the message", async () => {
  const t = await newRepo();
  await t.commit("second", { "a.txt": "a2\n" });
  t.write("secret.txt", "s\n");
  await t.g("add", "secret.txt");
  await t.repo.commit("new message", null, { amend: true });
  assert.equal(await t.g("log", "-1", "--format=%s"), "new message");
  assert.deepEqual(await t.lastCommit(), ["M a.txt"]);
  assert.deepEqual((await t.repo.status()).files.map((f) => f.path), ["secret.txt"]);
});

test("finishes a merge from the commit panel", async () => {
  const t = await newRepo();
  await t.g("checkout", "-qb", "x");
  await t.commit("x", { "a.txt": "x\n", "other.txt": "o\n" });
  await t.g("checkout", "-q", "main");
  await t.commit("y", { "a.txt": "y\n" });
  await assert.rejects(t.g("merge", "x"));
  await assert.rejects(t.repo.commit("too early", ["b.txt"]));
  await t.repo.markResolved("a.txt", "xy\n");
  const status = await t.repo.status();
  assert.equal(status.operation, "merge");
  assert.deepEqual(t.repo.wholeCommitExtras(status, ["a.txt"]), ["other.txt"]);
  await t.repo.commit("merged", ["a.txt"]);
  assert.equal((await t.g("log", "-1", "--format=%P")).split(" ").length, 2);
  assert.deepEqual((await t.repo.status()).files, []);
  assert.equal(await t.repo.hasMergesSince(null), true);
  assert.equal(await t.repo.hasMergesSince(await t.g("rev-parse", "HEAD")), false);
});

test("a failed commit is reported", async () => {
  const t = await newRepo();
  await assert.rejects(t.repo.commit("nothing", ["a.txt"]), /nothing to commit|no changes added/);
});
