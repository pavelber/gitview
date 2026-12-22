import type { Plugin } from "vite";
// @ts-expect-error no @types/node
import process from "node:process";
// @ts-expect-error no @types/node
import { spawn } from "node:child_process";
// @ts-expect-error no @types/node
import fs from "node:fs";
// @ts-expect-error no @types/node
import os from "node:os";
// @ts-expect-error no @types/node
import nodePath from "node:path";

/**
 * Dev-only bridge: implements the same commands as src-tauri/src over HTTP so the
 * UI can be run and tested in a normal browser (`npm run dev`, or `npm run preview` for the production
 * build with its content policy). Never part of a build. tests/native-cases.json holds both sides to
 * the same results.
 * Requests must carry the custom header x-gv-dev, which a cross-origin page cannot send
 * without a CORS preflight that this server does not answer.
 */
export function devBridge(): Plugin {
  const jobs = new Map<string, () => void>();
  const secrets = new Map<string, string>();
  const winQuote = (s: string) => '"' + String(s).replace(/"/g, '""') + '"';
  const procRun = (a: any, extraEnv: Record<string, string> = {}): Promise<any> =>
    new Promise((resolve) => {
      const program: string = a.program;
      const needShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(program);
      let child: any;
      try {
        child = needShell
          ? spawn(winQuote(program), (a.args || []).map(winQuote), {
              cwd: a.cwd,
              env: { ...process.env, ...extraEnv, ...(a.env || {}) },
              windowsHide: true,
              shell: true,
            })
          : spawn(program, a.args || [], {
              cwd: a.cwd,
              env: { ...process.env, ...extraEnv, ...(a.env || {}) },
              windowsHide: true,
            });
      } catch (e: any) {
        resolve({ code: -1, stdout: "", stderr: `Failed to start ${program}: ${e.message}`, timedOut: false, killed: false });
        return;
      }
      const out: any[] = [];
      const err: any[] = [];
      let timedOut = false;
      let killed = false;
      let done = false;
      let timer: any = null;
      const finish = (r: any) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (a.jobId) jobs.delete(a.jobId);
        resolve(r);
      };
      child.stdout.on("data", (d: any) => out.push(d));
      child.stderr.on("data", (d: any) => err.push(d));
      child.on("error", (e: any) =>
        finish({ code: -1, stdout: "", stderr: `Failed to start ${program}: ${e.message}`, timedOut: false, killed: false }),
      );
      child.stdin.on("error", () => {});
      if (a.input != null) child.stdin.end(a.input);
      else child.stdin.end();
      // Kill the whole tree (shell / .cmd shims run the real program as a grandchild).
      const killTree = () => {
        if (process.platform === "win32" && child.pid) spawn("taskkill", ["/T", "/F", "/PID", String(child.pid)], { windowsHide: true });
        else child.kill();
      };
      if (a.jobId)
        jobs.set(a.jobId, () => {
          killed = true;
          killTree();
        });
      if (a.timeoutMs != null)
        timer = setTimeout(() => {
          timedOut = true;
          killTree();
        }, a.timeoutMs);
      const end = (code: number | null) =>
        finish({ code: code ?? -1, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), timedOut, killed });
      child.on("close", end);
      // Unlike the app, this kill can miss what git's shell started; don't wait for its open pipes.
      child.on("exit", (code: number | null) => {
        if (timedOut || killed) setTimeout(() => end(code), 300);
      });
    });
  const commands: Record<string, (a: any) => Promise<any>> = {
    proc_run: (a) => procRun(a),
    proc_kill: async (a) => {
      const k = jobs.get(a.jobId);
      if (!k) return false;
      k();
      return true;
    },
    sys_env: async (a) => {
      const res: Record<string, string | null> = {};
      const keys = Object.keys(process.env);
      for (const n of a.names || []) {
        let v = process.env[n];
        if (v === undefined && process.platform === "win32") {
          const k = keys.find((x: string) => x.toLowerCase() === String(n).toLowerCase());
          if (k) v = process.env[k];
        }
        res[n] = v ?? null;
      }
      return res;
    },
    git_run: (a) =>
      procRun({ ...a, program: a.program || "git" }, { GIT_TERMINAL_PROMPT: "0", LANG: "C.UTF-8" }),
    read_text_file: async (a) => {
      if (!fs.existsSync(a.path)) return { content: "", binary: false, size: 0, exists: false, utf8: true };
      const size: number = fs.statSync(a.path).size;
      if (size > 20 * 1024 * 1024) return { content: "", binary: true, size, exists: true, utf8: true };
      const buf: Buffer = fs.readFileSync(a.path);
      const binary = buf.subarray(0, 8000).includes(0);
      const content = binary ? "" : buf.toString("utf8");
      return { content, binary, size: buf.length, exists: true, utf8: binary || Buffer.from(content, "utf8").equals(buf) };
    },
    write_text_file: async (a) => {
      fs.mkdirSync(nodePath.dirname(a.path), { recursive: true });
      fs.writeFileSync(a.path, a.content);
      return null;
    },
    list_dir: async (a) =>
      fs.readdirSync(a.path, { withFileTypes: true }).map((d: any) => ({ name: d.name, isDir: d.isDirectory() })),
    remove_path: async (a) => {
      fs.rmSync(a.path, { recursive: true, force: true });
      return null;
    },
    write_temp_file: async (a) => {
      const p = nodePath.join(os.tmpdir(), `gitviewer-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
      fs.writeFileSync(p, a.content);
      return p;
    },
    // Never on disk: tokens typed during development are forgotten when the server stops.
    secret_get: async (a) => secrets.get(a.key) ?? null,
    secret_set: async (a) => {
      if (a.value == null) secrets.delete(a.key);
      else secrets.set(a.key, a.value);
      return null;
    },
    startup_path: async () => process.env.GITVIEWER_REPO || null,
  };
  const middleware = (req: any, res: any) => {
    if (req.method !== "POST" || req.headers["x-gv-dev"] !== "1") {
      res.statusCode = 403;
      res.end();
      return;
    }
    const body: any[] = [];
    req.on("data", (c: any) => body.push(c));
    req.on("end", async () => {
      res.setHeader("content-type", "application/json");
      try {
        const { cmd, args } = JSON.parse(Buffer.concat(body).toString("utf8"));
        const fn = commands[cmd];
        if (!fn) throw new Error("Unknown command " + cmd);
        res.end(JSON.stringify({ ok: true, result: await fn(args || {}) }));
      } catch (e: any) {
        res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
      }
    });
  };
  return {
    name: "gitviewer-dev-bridge",
    configureServer: (server) => void server.middlewares.use("/__gv", middleware),
    configurePreviewServer: (server) => void server.middlewares.use("/__gv", middleware),
    api: { commands },
  };
}
