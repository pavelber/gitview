// Rules about the source code itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";

const files = fs
  .readdirSync("src", { recursive: true })
  .map((f) => "src/" + f.replaceAll("\\", "/"))
  .filter((f) => /\.tsx?$/.test(f));
const text = new Map(files.map((f) => [f, fs.readFileSync(f, "utf8")]));

test("no import cycles", () => {
  const deps = new Map();
  for (const [f, s] of text) {
    const out = [];
    for (const m of s.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;"']*?\bfrom\s+)?["'](\.[^"']*)["']/gm)) {
      const p = path.posix.join(path.posix.dirname(f), m[1]);
      const hit = [p, p + ".ts", p + ".tsx"].find((x) => text.has(x));
      if (hit) out.push(hit);
    }
    deps.set(f, out);
  }
  const state = new Map();
  const cycles = [];
  const visit = (f, trail) => {
    if (state.get(f) === "done") return;
    if (state.get(f) === "open") return void cycles.push([...trail.slice(trail.indexOf(f)), f].join(" -> "));
    state.set(f, "open");
    for (const d of deps.get(f)) visit(d, [...trail, f]);
    state.set(f, "done");
  };
  files.forEach((f) => visit(f, []));
  assert.deepEqual(cycles, []);
});

test("React hooks are called unconditionally, at the top of components and hooks", () => {
  const bad = [];
  const nameOf = (fn) => {
    let p = fn.parent;
    if (p && ts.isCallExpression(p)) p = p.parent; // const X = memo(() => …)
    return fn.name?.text ?? (p && ts.isVariableDeclaration(p) ? p.name.text : "");
  };
  for (const [f, s] of text) {
    const sf = ts.createSourceFile(f, s, ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visitFunction = (fn) => {
      const component = /^(use[A-Z]|[A-Z])/.test(nameOf(fn));
      let returned = false;
      const walk = (n, conditional) => {
        if (ts.isFunctionLike(n) && n.body) return visitFunction(n);
        if (ts.isCallExpression(n)) {
          const name = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : "";
          if (/^use[A-Z]/.test(name) && (!component || returned || conditional))
            bad.push(`${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${name}`);
        }
        const inside = conditional || ts.isIfStatement(n) || ts.isConditionalExpression(n) || ts.isIterationStatement(n, false);
        ts.forEachChild(n, (c) => walk(c, inside));
        if (ts.isReturnStatement(n) && conditional) returned = true;
      };
      ts.forEachChild(fn, (c) => walk(c, false));
    };
    const top = (n) => (ts.isFunctionLike(n) && n.body ? visitFunction(n) : ts.forEachChild(n, top));
    top(sf);
  }
  assert.deepEqual(bad, []);
});

test("git runs only through the git layer", () => {
  const allowed = ["src/backend.ts", "src/git/exec.ts", "src/git/repo.ts"];
  assert.deepEqual(files.filter((f) => !allowed.includes(f) && /\bgitRun\b\s*\(|\bexecGit\b/.test(text.get(f))), []);
});

test("every size, dialog footer and icon comes from the shared styles", () => {
  const css = fs.readFileSync("src/styles/app.css", "utf8");
  assert.deepEqual(css.match(/font-size:\s*[\d.]+px/g), null);
  assert.deepEqual(files.filter((f) => f !== "src/ui/DialogFooter.tsx" && /className="dfooter"/.test(text.get(f))), []);
  assert.deepEqual(files.filter((f) => /[⚠⛔❓ℹ]/u.test(text.get(f))), []);
});

test("stored settings are read through stored(), which survives damaged values", () => {
  assert.deepEqual(files.filter((f) => f !== "src/util/stored.ts" && /JSON\.parse\(\s*localStorage/.test(text.get(f))), []);
});
