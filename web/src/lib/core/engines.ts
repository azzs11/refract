// The engines a page downloads to run them itself. JavaScript is not one: the browser has it.
import type { Flavour } from "../types";
import { EngineWorker } from "./engine-worker";

export type Downloaded = Extract<Flavour, "python" | "rust">;
export const isDownloaded = (id: string): id is Downloaded => id === "python" || id === "rust";

/** CPython's own `re` (Pyodide, self-hosted). `base`: the absolute URL of the folder with its
 *  files, ending in a slash; asked for when it is needed. */
const python = (base: () => string) => new EngineWorker({
  loading: "Loading CPython (about 6 MB, once)",
  start: () => {
    const worker = new Worker(new URL("./python.worker.ts", import.meta.url), { type: "module" });
    worker.postMessage({ base: base() });
    return worker;
  },
  version: (v) => `CPython ${v}, in this browser`,
});

/** The `regex` crate (crates/refract-rust-runner). */
const rust = () => new EngineWorker({
  loading: "Loading Rust's regex (about 350 KB, once)",
  start: () => new Worker(new URL("./rust.worker.ts", import.meta.url), { type: "module" }),
  version: (v) => `regex ${v}, in this browser`,
});

export const downloaded = (pyodide: () => string): Record<Downloaded, EngineWorker> => ({ python: python(pyodide), rust: rust() });
