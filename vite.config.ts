import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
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

const host = process.env.TAURI_DEV_HOST;

/**
 * Dev-only bridge: implements the same commands as src-tauri/src/lib.rs over HTTP so the
 * UI can be run and tested in a normal browser (`npm run dev`). Never part of a build.
 * Requests must carry the custom header x-gv-dev, which a cross-origin page cannot send
 * without a CORS preflight that this server does not answer.
 */
function devBridge(): Plugin {
  const commands: Record<string, (a: any) => Promise<any>> = {
    git_run: (a) =>
      new Promise((resolve) => {
        const child = spawn("git", a.args, {
          cwd: a.cwd,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LANG: "C.UTF-8", ...(a.env || {}) },
          windowsHide: true,
        });
        const out: any[] = [];
        const err: any[] = [];
        child.stdout.on("data", (d: any) => out.push(d));
        child.stderr.on("data", (d: any) => err.push(d));
        child.on("error", (e: any) => resolve({ code: -1, stdout: "", stderr: "Failed to start git: " + e.message }));
        if (a.input != null) child.stdin.end(a.input);
        else child.stdin.end();
        child.on("close", (code: number) =>
          resolve({
            code,
            stdout: Buffer.concat(out).toString("utf8"),
            stderr: Buffer.concat(err).toString("utf8"),
          }),
        );
      }),
    read_text_file: async (a) => {
      if (!fs.existsSync(a.path)) return { content: "", binary: false, size: 0, exists: false };
      const buf: Buffer = fs.readFileSync(a.path);
      const binary = buf.subarray(0, 8000).includes(0);
      return { content: binary ? "" : buf.toString("utf8"), binary, size: buf.length, exists: true };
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
    startup_path: async () => process.env.GITVIEWER_REPO || null,
  };
  return {
    name: "gitviewer-dev-bridge",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__gv", (req: any, res: any) => {
        if (req.method !== "POST" || req.headers["x-gv-dev"] !== "1") {
          res.statusCode = 403;
          res.end();
          return;
        }
        let body = "";
        req.on("data", (c: any) => (body += c));
        req.on("end", async () => {
          try {
            const { cmd, args } = JSON.parse(body);
            const fn = commands[cmd];
            if (!fn) throw new Error("Unknown command " + cmd);
            const result = await fn(args || {});
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: true, result }));
          } catch (e: any) {
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
          }
        });
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), devBridge()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    chunkSizeWarningLimit: 5000,
  },
}));
