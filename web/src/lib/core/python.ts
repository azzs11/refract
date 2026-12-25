// CPython's own `re` in the browser (Pyodide, self-hosted). It is a download of about 6 MB, so
// it starts with the first request that no recording answers, and then stays.
import type { Operation, Span, TestOutcome } from "../types";
import type { LiveReply } from "./live";
import { LIVE_BUDGET_MS } from "./live";
import type { Timing } from "./stopwatch";

export interface PythonRequest {
  pattern: string;
  operation: Operation;
  tests: string[];
}

/** Times one match. */
export interface PythonTiming {
  pattern: string;
  operation: Operation;
  input: string;
}

export type PythonReply = LiveReply & { version: string };

/** What oracle/python/runner.py answers to a match request. */
export type RunnerReply = { ok: true; matches: { span: Span | null; groups: (Span | null)[]; raw: string }[] } | { ok: false; error: string };

export type ToPage = { ready: string } | { failed: string } | { reply: RunnerReply } | { timing: Timing };

export function fromRunner(r: RunnerReply): LiveReply {
  if (!r.ok) return { status: "rejected", message: r.error };
  const outcome = ({ span, groups, raw }: (typeof r.matches)[number]): TestOutcome => ({ matched: span !== null, ...(span && { span }), ...(groups.length > 0 && { groups }), raw });
  return { status: "done", tests: r.matches.map(outcome) };
}

/** `slow`: ended after so many milliseconds. */
type Answer = { reply: RunnerReply } | { timing: Timing } | { slow: number };

/** One worker, one request at a time. */
export class Python {
  #worker: Promise<{ worker: Worker; version: string }> | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #base: () => string;

  /** `base`: the absolute URL of the folder with Pyodide's files, ending in a slash. */
  constructor(base: () => string) {
    this.#base = base;
  }

  /** Whether the next request has to wait for the download. */
  loaded = false;

  async run(request: PythonRequest, signal: AbortSignal, budgetMs = LIVE_BUDGET_MS): Promise<PythonReply> {
    const { answer, version } = await this.#next(request, signal, budgetMs);
    if ("slow" in answer) return { status: "slow", ms: answer.slow, budgetMs, version };
    if (!("reply" in answer)) throw new Error("the Python worker gave no matches");
    return { ...fromRunner(answer.reply), version };
  }

  /** How long one match takes. */
  async time(request: PythonTiming, signal: AbortSignal, budgetMs = LIVE_BUDGET_MS): Promise<{ timing: Timing; version: string }> {
    const { answer, version } = await this.#next(request, signal, budgetMs);
    if ("slow" in answer) return { timing: { status: "stopped", secs: budgetMs / 1000 }, version };
    if (!("timing" in answer)) throw new Error("the Python worker gave no time");
    return { timing: answer.timing, version };
  }

  #next(request: PythonRequest | PythonTiming, signal: AbortSignal, budgetMs: number): Promise<{ answer: Answer; version: string }> {
    const turn = this.#queue.then(async () => {
      // An edit does not end the worker, only the wait for it: starting CPython again would take
      // longer than the budget of what is running.
      signal.throwIfAborted();
      this.#worker ??= this.#start();
      const { worker, version } = await this.#worker;
      signal.throwIfAborted();
      return { answer: await this.#ask(worker, request, budgetMs), version };
    });
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  dispose() {
    void this.#worker?.then(({ worker }) => worker.terminate(), () => undefined);
    this.#worker = null;
    this.loaded = false;
  }

  #start(): Promise<{ worker: Worker; version: string }> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./python.worker.ts", import.meta.url), { type: "module" });
      const fail = (message: string) => {
        worker.terminate();
        this.#worker = null; // the next request tries again
        reject(new Error(message));
      };
      worker.onerror = (e) => fail(e.message || "the Python worker could not be loaded");
      worker.onmessage = (e: MessageEvent<ToPage>) => {
        if ("ready" in e.data) {
          this.loaded = true;
          resolve({ worker, version: `CPython ${e.data.ready}, in this browser` });
        } else if ("failed" in e.data) fail(e.data.failed);
      };
      worker.postMessage({ base: this.#base() });
    });
  }

  #ask(worker: Worker, request: PythonRequest | PythonTiming, budgetMs: number): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const t0 = performance.now();
      const timer = setTimeout(() => {
        // Python cannot be interrupted either: end it, and start again when it is next needed.
        this.dispose();
        resolve({ slow: Math.round(performance.now() - t0) });
      }, budgetMs);
      worker.onerror = (e) => {
        clearTimeout(timer);
        this.dispose();
        reject(new Error(e.message || "the Python worker stopped"));
      };
      worker.onmessage = (e: MessageEvent<ToPage>) => {
        if (!("reply" in e.data || "timing" in e.data)) return;
        clearTimeout(timer);
        resolve(e.data);
      };
      worker.postMessage(request);
    });
  }
}
