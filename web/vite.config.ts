import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [sveltekit()],
  // The Python worker runs oracle/python/runner.py.
  server: { fs: { allow: [".."] } },
  worker: { format: "es" },
  // Pages share many small modules: without this each would be a request of its own.
  build: { target: "es2022", rollupOptions: { output: { experimentalMinChunkSize: 20_000 } } },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
