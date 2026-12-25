import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [sveltekit()],
  // The Python worker runs oracle/python/runner.py.
  server: { fs: { allow: [".."] } },
  worker: { format: "es" },
  // Pages share many small modules: without this each would be a request of its own.
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        experimentalMinChunkSize: 20_000,
        // The recorded answers come after the page. Without a name of their own, a script that the
        // page needs at once could be merged into them.
        manualChunks: (id) => /\/recorded\/(\w+)\.json$/.exec(id)?.[1],
      },
    },
  },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
