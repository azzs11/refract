// Times the browser's own RegExp on one string (the Stress page), the way oracle/node/runner.mjs
// times V8. A regex cannot be interrupted, so it runs in a worker that is ended at the budget.
import type { Operation } from "../types";
import { LIVE_BUDGET_MS } from "./live";

export interface TimeRequest {
  regex: string;
  flags: string;
  operation: Operation;
  input: string;
}

export type Timing =
  | { status: "done"; secs: number }
  /** Ended after `secs`. */
  | { status: "stopped"; secs: number }
  /** The engine gave up with an error, such as too much recursion. */
  | { status: "out-of-stack" }
  | { status: "rejected"; message: string };

/** Browsers round their clock, some to 1 ms: short matches are repeated until this has passed. */
const ENOUGH_SECS = 0.01;
const MOST_RUNS = 1_000;

/** Seconds per run. `total` times so many runs together. */
export function meanTime(total: (runs: number) => number): number {
  let runs = 1;
  for (;;) {
    const secs = total(runs);
    if (secs >= ENOUGH_SECS || runs >= MOST_RUNS) return secs / runs;
    // A little more than it seems to need, since the first runs are slow.
    runs = Math.min(MOST_RUNS, Math.max(runs * 2, Math.ceil((runs * ENOUGH_SECS * 1.2) / Math.max(secs, 1e-6))));
  }
}

export function timeRegExp({ regex, flags, operation, input }: TimeRequest): Timing {
  let rx: RegExp;
  try {
    // The bare regex must compile: wrapping it can hide an error such as a trailing `\`.
    rx = new RegExp(regex, flags);
    const plain = flags.replace("y", "");
    // A look-ahead would keep V8 from its linear fallback, so it only stands in where `$` is no end.
    if (operation === "full") rx = plain.includes("m") ? new RegExp(`(?:${regex})(?![\\s\\S])`, `${plain}y`) : new RegExp(`^(?:${regex})$`, plain);
    if (operation === "start") rx = new RegExp(regex, `${plain}y`);
  } catch (e) {
    return { status: "rejected", message: (e as Error).message };
  }
  try {
    const secs = meanTime((runs) => {
      const t0 = performance.now();
      for (let i = 0; i < runs; i++) {
        rx.lastIndex = 0;
        rx.test(input);
      }
      return (performance.now() - t0) / 1000;
    });
    return { status: "done", secs };
  } catch {
    // `test` itself throws nothing: the engine ran out of room.
    return { status: "out-of-stack" };
  }
}

/** One worker for many runs. After a run that had to be ended, the next one starts another. */
export class Stopwatch {
  #worker: Promise<Worker> | null = null;

  async time(request: TimeRequest, signal: AbortSignal, budgetMs = LIVE_BUDGET_MS): Promise<Timing> {
    this.#worker ??= this.#start();
    const worker = await this.#worker;
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const settle = (then: () => void) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        then();
      };
      const abort = () => settle(() => { this.dispose(); reject(new Error("cancelled")); });
      const timer = setTimeout(() => settle(() => { this.dispose(); resolve({ status: "stopped", secs: budgetMs / 1000 }); }), budgetMs);
      signal.addEventListener("abort", abort, { once: true });
      worker.onerror = (e) => settle(() => { this.dispose(); reject(new Error(e.message || "the regex worker stopped")); });
      worker.onmessage = (e: MessageEvent<Timing>) => settle(() => resolve(e.data));
      worker.postMessage(request);
    });
  }

  dispose() {
    void this.#worker?.then((w) => w.terminate(), () => undefined);
    this.#worker = null;
  }

  #start(): Promise<Worker> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./stopwatch.worker.ts", import.meta.url), { type: "module" });
      worker.onerror = (e) => {
        this.#worker = null; // the next run tries again
        reject(new Error(e.message || "the regex worker could not be loaded"));
      };
      // Loading the worker is not the regex's fault: the budget starts after this.
      worker.onmessage = () => resolve(worker);
    });
  }
}
