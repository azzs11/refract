// The browser's own RegExp engine, called the way oracle/node/runner.mjs calls V8. `runLive`
// runs in a worker (live.worker.ts), because a slow regex can only be stopped by ending it.
import type { Operation, Span, TestOutcome } from "../types";

export interface LiveRequest {
  regex: string;
  flags: string;
  operation: Operation;
  tests: string[];
}

export type LiveReply =
  | { status: "done"; tests: TestOutcome[] }
  | { status: "rejected"; message: string }
  | { status: "slow"; ms: number; budgetMs: number };

export const LIVE_BUDGET_MS = 2_000;

export function runLive({ regex, flags, operation, tests }: LiveRequest): LiveReply {
  let rx: RegExp;
  try {
    // The bare regex must compile: wrapping it can hide an error such as a trailing `\`.
    rx = new RegExp(regex, flags);
    const sticky = `${flags.replace("y", "")}y`;
    // Full match: sticky pins the start and a look-ahead checks the end, whatever `m` says.
    if (operation === "full") rx = new RegExp(`(?:${regex})(?![\\s\\S])`, sticky);
    if (operation === "start") rx = new RegExp(regex, sticky);
    // `d` reports where each group matched and changes nothing else.
    rx = new RegExp(rx.source, rx.flags.replace("d", "") + "d");
  } catch (e) {
    // V8 repeats the whole regex before the reason.
    const message = (e as Error).message;
    return { status: "rejected", message: message.startsWith("Invalid regular expression: /") ? message.slice(message.lastIndexOf(": ") + 2) : message };
  }
  return {
    status: "done",
    tests: tests.map((t) => {
      rx.lastIndex = 0;
      const m = rx.exec(t);
      const call = `${rx}.exec(${JSON.stringify(t)})`;
      if (!m) return { matched: false, raw: `${call}\n→ null` };
      // RegExp counts UTF-16 units; the page counts characters.
      const at = (unit: number) => [...t.slice(0, unit)].length;
      const [span, ...groups] = [...m.indices!].map((s): Span | null => (s ? [at(s[0]), at(s[1])] : null));
      return { matched: true, span: span!, ...(groups.length > 0 && { groups }), raw: `${call}\n→ ${JSON.stringify([...m].map((g) => g ?? null))}, index ${m.index}` };
    }),
  };
}

/** Runs the request in its own worker and ends it at the budget or when `signal` aborts. */
export function live(request: LiveRequest, signal: AbortSignal, budgetMs = LIVE_BUDGET_MS): Promise<LiveReply> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./live.worker.ts", import.meta.url), { type: "module" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    signal.addEventListener("abort", () => { stop(); reject(new Error("cancelled")); }, { once: true });
    worker.onerror = (e) => { stop(); reject(new Error(e.message || "the regex worker could not be loaded")); };
    worker.onmessage = (e: MessageEvent<"ready" | LiveReply>) => {
      if (e.data !== "ready") {
        stop();
        resolve(e.data);
        return;
      }
      // Loading the worker is not the regex's fault: the clock starts here.
      const t0 = performance.now();
      timer = setTimeout(() => {
        stop();
        resolve({ status: "slow", ms: Math.round(performance.now() - t0), budgetMs });
      }, budgetMs);
      worker.postMessage(request);
    };
  });
}
