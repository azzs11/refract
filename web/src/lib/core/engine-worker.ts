// A real engine that has to be downloaded first (CPython, Rust's regex crate). It starts with the
// first request that no recording answers, and then stays.
import type { Operation, Span, TestOutcome } from "../types";
import { LIVE_BUDGET_MS, type LiveReply } from "./live";
import type { Timing } from "./stopwatch";

export interface MatchRequest {
  pattern: string;
  operation: Operation;
  tests: string[];
}

/** Times one match. */
export interface TimingRequest {
  pattern: string;
  operation: Operation;
  input: string;
}

export type EngineReply = LiveReply & { version: string };

/** What a runner answers to a match request (oracle/protocol.md). */
export type RunnerReply = { ok: true; matches: { span: Span | null; groups: (Span | null)[]; raw: string }[] } | { ok: false; error: string };

/** What the worker sends: `ready` with the engine's version, or `failed`, then one answer per request. */
export type ToPage = { ready: string } | { failed: string } | { reply: RunnerReply } | { timing: Timing };

export function fromRunner(r: RunnerReply): LiveReply {
  if (!r.ok) return { status: "rejected", message: r.error };
  const outcome = ({ span, groups, raw }: (typeof r.matches)[number]): TestOutcome => ({ matched: span !== null, ...(span && { span }), ...(groups.length > 0 && { groups }), raw });
  return { status: "done", tests: r.matches.map(outcome) };
}

export interface EngineOptions {
  /** Shown while it is downloaded. */
  loading: string;
  /** Creates the worker and sends it what it needs to start. */
  start: () => Worker;
  /** The version as the page shows it, from what the worker said. */
  version: (reported: string) => string;
}

/** `slow`: ended after so many milliseconds. */
type Answer = { reply: RunnerReply } | { timing: Timing } | { slow: number };

/** One worker, one request at a time. */
export class EngineWorker {
  #worker: Promise<{ worker: Worker; version: string }> | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #options: EngineOptions;

  constructor(options: EngineOptions) {
    this.#options = options;
  }

  /** Whether the next request has to wait for the download. */
  loaded = false;

  get loading() {
    return this.#options.loading;
  }

  async run(request: MatchRequest, signal: AbortSignal, budgetMs = LIVE_BUDGET_MS): Promise<EngineReply> {
    const { answer, version } = await this.#next(request, signal, budgetMs);
    if ("slow" in answer) return { status: "slow", ms: answer.slow, budgetMs, version };
    if (!("reply" in answer)) throw new Error("the engine's worker gave no matches");
    return { ...fromRunner(answer.reply), version };
  }

  /** How long one match takes. */
  async time(request: TimingRequest, signal: AbortSignal, budgetMs = LIVE_BUDGET_MS): Promise<{ timing: Timing; version: string }> {
    const { answer, version } = await this.#next(request, signal, budgetMs);
    if ("slow" in answer) return { timing: { status: "stopped", secs: budgetMs / 1000 }, version };
    if (!("timing" in answer)) throw new Error("the engine's worker gave no time");
    return { timing: answer.timing, version };
  }

  #next(request: MatchRequest | TimingRequest, signal: AbortSignal, budgetMs: number): Promise<{ answer: Answer; version: string }> {
    const turn = this.#queue.then(async () => {
      // An edit does not end the worker, only the wait for it: starting an engine again can take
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
      const worker = this.#options.start();
      const fail = (message: string) => {
        worker.terminate();
        this.#worker = null; // the next request tries again
        reject(new Error(message));
      };
      worker.onerror = (e) => fail(e.message || "the engine's worker could not be loaded");
      worker.onmessage = (e: MessageEvent<ToPage>) => {
        if ("ready" in e.data) {
          this.loaded = true;
          resolve({ worker, version: this.#options.version(e.data.ready) });
        } else if ("failed" in e.data) fail(e.data.failed);
      };
    });
  }

  #ask(worker: Worker, request: MatchRequest | TimingRequest, budgetMs: number): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const t0 = performance.now();
      const timer = setTimeout(() => {
        // The engine cannot be interrupted: end it, and start again when it is next needed.
        this.dispose();
        resolve({ slow: Math.round(performance.now() - t0) });
      }, budgetMs);
      worker.onerror = (e) => {
        clearTimeout(timer);
        this.dispose();
        reject(new Error(e.message || "the engine's worker stopped"));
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
