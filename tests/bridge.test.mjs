// The dev bridge must behave like the Rust commands: src-tauri/src runs the same cases (cargo test).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { native, newDir } from "./helpers.mjs";

const cases = JSON.parse(fs.readFileSync("tests/native-cases.json", "utf8"));

test("the bridge has every command of the app", () => {
  const rust = /generate_handler!\[([^\]]*)\]/.exec(fs.readFileSync("src-tauri/src/lib.rs", "utf8"))[1];
  const names = rust.split(",").map((s) => s.trim().split("::").pop()).filter(Boolean);
  const windowOnly = ["open_project_window", "focus_project_window", "register_window_repo"];
  assert.deepEqual(names.filter((n) => !windowOnly.includes(n)).sort(), Object.keys(native).sort());
});

test("running git", async () => {
  for (const c of cases.git) {
    const r = await native.git_run({ cwd: os.tmpdir(), args: c.args, input: c.input, program: c.program });
    assert.equal(r.code, c.code, `${c.name}: ${r.stderr}`);
    if (c.stdout !== undefined) assert.equal(r.stdout, c.stdout, c.name);
    if (c.stderrStart) assert.ok(r.stderr.startsWith(c.stderrStart), `${c.name}: ${r.stderr}`);
  }
});

test("reading files", async () => {
  const dir = newDir();
  const file = path.join(dir, "f");
  for (const c of cases.read) {
    fs.writeFileSync(file, Buffer.concat(Array(c.repeat ?? 1).fill(Buffer.from(c.bytes))));
    assert.deepEqual(await native.read_text_file({ path: file }), c.result, c.name);
  }
  assert.deepEqual(await native.read_text_file({ path: path.join(dir, "gone") }), cases.missing);
  await assert.rejects(native.read_text_file({ path: dir }));
});
