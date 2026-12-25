// Serves the built app for as long as `work(url)` runs.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

export async function withPreview(port, work) {
  const web = fileURLToPath(new URL("..", import.meta.url));
  const url = `http://localhost:${port}/`;
  // A group of its own, because npx starts the server as a child.
  const server = spawn("npx", ["vite", "preview", "--port", String(port), "--strictPort"], { cwd: web, stdio: "ignore", detached: true });
  const stopped = once(server, "exit").then(() => {
    // Without this, whatever else listens on the port would be measured.
    throw new Error(`the preview server stopped: is port ${port} taken, and is the app built?`);
  });
  const ready = async () => {
    for (let i = 0; i < 50; i++) {
      // Long enough for a server that finds the port taken to give up first.
      await new Promise((r) => setTimeout(r, 200));
      if (i >= 10 && (await fetch(url).catch(() => null))?.ok) return;
    }
    throw new Error(`nothing answers on ${url}`);
  };
  try {
    await Promise.race([ready(), stopped]);
    return await Promise.race([work(url), stopped]);
  } finally {
    stopped.catch(() => {});
    if (server.exitCode === null && server.signalCode === null) process.kill(-server.pid);
  }
}
