import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the web app runs on :5173 and forwards API calls to the api on :3000.
const api = process.env.VITE_API_TARGET ?? "http://localhost:3000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: { include: ["@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities"] },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: {
    port: 5173,
    // /api also carries the Google callback (/api/google/link/callback): it is forwarded as is, so the session cookie of :5173 reaches the api and the redirect stays relative.
    proxy: { "/api": api, "/health": api },
    // The browser tests write traces, screenshots and results under e2e/ while a page is open; a change there must not reload the page.
    // Under run.mjs (E2E_WEB_URL set) nothing is watched at all: a source file saved while a spec runs (another agent, an editor) would otherwise reload the page and wipe the unsaved state of the builder (the "flaky" automation-drag/canvas failures, 13K-F).
    watch: process.env.E2E_WEB_URL ? null : { ignored: ["**/e2e/**"] },
  },
});
