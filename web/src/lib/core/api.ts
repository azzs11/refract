// Typed calls into refract-core, which runs as WebAssembly in a Web Worker (spec: L1). Only
// this module talks to the worker.
export type CoreFlavour = "js" | "python" | "go" | "java" | "rust";

export interface CoreError {
  /** "syntax": the engine rejects the pattern. "unsupported" and "budget": the model has no
   *  answer. "request" and "internal": a bug. */
  kind: "syntax" | "unsupported" | "budget" | "request" | "internal";
  message: string;
  /** Bytes in the pattern text. */
  span?: [number, number];
}

export type Reply<T> = ({ ok: true } & T) | { ok: false; error: CoreError };

export type RelationReply = Reply<
  | { relation: "same"; cross_checked: boolean; note?: string }
  | { relation: "bounded"; max_len: number }
  | { relation: "differs"; witness: string; a_matches: boolean }
>;

/** A pattern as one engine writes it, flags included (see patterns.ts). */
export interface CorePattern {
  flavour: CoreFlavour;
  text: string;
}

/** The answer and how long the WebAssembly call took. */
export interface Timed<T> {
  value: T;
  ms: number;
}

type Waiting = { resolve: (v: Timed<unknown>) => void; reject: (e: Error) => void };

/** One worker. A call cannot be interrupted, so `cancel` ends the worker and the next call
 *  starts a new one. */
export class Core {
  #worker: Worker | null = null;
  #next = 1;
  #waiting = new Map<number, Waiting>();

  parse(p: CorePattern) {
    return this.#call<Reply<{ ir: string }>>("parse", [p.flavour, p.text]);
  }

  predict(p: CorePattern, op: string, tests: string[]) {
    return this.#call<Reply<{ matches: boolean[] }>>("predict", [p.flavour, p.text, op, JSON.stringify(tests)]);
  }

  relate(a: CorePattern, b: CorePattern, op: string) {
    return this.#call<RelationReply>("relate", [a.flavour, a.text, b.flavour, b.text, op]);
  }

  /** Stops whatever is running; its promises reject. */
  cancel() {
    if (this.#waiting.size > 0) this.#stop(new Error("cancelled"));
  }

  #stop(reason: Error) {
    this.#worker?.terminate();
    this.#worker = null;
    const waiting = [...this.#waiting.values()];
    this.#waiting.clear();
    for (const w of waiting) w.reject(reason);
  }

  #start(): Worker {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; value?: unknown; ms?: number; error?: string }>) => {
      const { id, value, ms, error } = e.data;
      if (error !== undefined) {
        // A panic leaves the WebAssembly instance unusable: start afresh.
        this.#stop(new Error(error));
        return;
      }
      this.#waiting.get(id)?.resolve({ value, ms: ms ?? 0 });
      this.#waiting.delete(id);
    };
    worker.onerror = (e) => this.#stop(new Error(e.message || "the analysis could not be loaded"));
    return worker;
  }

  #call<T>(fn: string, args: string[]): Promise<Timed<T>> {
    this.#worker ??= this.#start();
    const id = this.#next++;
    const worker = this.#worker;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve: resolve as Waiting["resolve"], reject });
      worker.postMessage({ id, fn, args });
    });
  }
}
