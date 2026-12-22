import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error no @types/node
import process from "node:process";
import { devBridge } from "./dev/bridge";
import tauri from "./src-tauri/tauri.conf.json";

const host = process.env.TAURI_DEV_HOST;
const csp = Object.entries(tauri.app.security.csp).map(([k, v]) => `${k} ${v}`).join("; ");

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
  preview: { port: 1421, strictPort: true, headers: { "Content-Security-Policy": csp } },
  build: {
    chunkSizeWarningLimit: 5000,
  },
}));
