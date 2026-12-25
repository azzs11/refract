// Typed calls into refract-core, which runs as WebAssembly in a Web Worker (spec: L1). Only
// this module talks to the worker.
import type { Flavour } from "../types";

export type CoreFlavour = Flavour;

export interface CoreError {
  /** "syntax": the engine rejects the pattern. "unsupported" and "budget": the model has no
   *  answer. "request" and "internal": a bug. */
  kind: "syntax" | "unsupported" | "budget" | "request" | "internal";
  message: string;
  /** Bytes in the pattern text. */
  span?: [number, number];
  /** Which of two patterns it is about. */
  side?: "a" | "b";
}

export type Reply<T> = ({ ok: true } & T) | { ok: false; error: CoreError };

export type RelationReply = Reply<
  | { relation: "same"; cross_checked: boolean; note?: string }
  | { relation: "bounded"; max_len: number }
  | { relation: "differs"; witness: string; a_matches: boolean }
>;

export interface GraphState {
  /** The text may end here. In a product: exactly one side matches here. */
  accepting: boolean;
  /** In a product, whether each side matches here. */
  sides: [boolean, boolean] | null;
}

export interface GraphEdge {
  from: number;
  to: number;
  /** "empty" and "conditional" read nothing. */
  kind: "read" | "empty" | "conditional";
  label: string;
}

/** Where the text is after `read` (null: before its first character). */
export interface GraphStep {
  read: string | null;
  states: number[];
  /** Indices of the edges just taken. */
  edges: number[];
  /** The derivative of the regex by the text so far, when it is short enough to show. */
  rest: string | null;
}

export interface Graph {
  start: number;
  /** States that decide nothing were left out. */
  omitted: boolean;
  states: GraphState[];
  edges: GraphEdge[];
  steps: GraphStep[];
}

export interface TreeNode {
  parent: number | null;
  label: string;
  /** Bytes in the pattern text. */
  span: [number, number];
}

/** How the time of one match grows with the length of the text. */
export type Growth = { class: "linear" } | { class: "polynomial"; degree: number } | { class: "exponential" };

/** `prefix`, then every pump n times in a row, then `suffix`. */
export interface Attack {
  prefix: string;
  pumps: string[];
  suffix: string;
}

export interface Prediction {
  growth: Growth;
  /** What a backtracking engine would do. */
  ambiguity: Growth;
  reason: string;
  /** Why this engine is linear whatever the regex; null for engines that backtrack. */
  automaton: string | null;
  /** No loop is ambiguous. A linear prediction alone may mean that no attack was found. */
  unambiguous: boolean;
  /** The loop responsible, in bytes of the pattern text. */
  span: [number, number] | null;
  attack: Attack | null;
}

/** One timed run. */
export interface Point {
  /** How often the pumps were repeated. */
  n: number;
  len: number;
  secs: number;
  /** Stopped after `secs`. */
  timedOut: boolean;
}

export interface Measured {
  class: Growth["class"];
  /** The exponent of a polynomial, or the factor per pump of an exponential; null when too few
   *  runs finished to tell. */
  rate: number | null;
}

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

  tree(p: CorePattern) {
    return this.#call<Reply<{ nodes: TreeNode[] }>>("lens_tree", [p.flavour, p.text]);
  }

  automaton(kind: "nfa" | "dfa", p: CorePattern, op: string, input: string) {
    return this.#call<Reply<{ graph: Graph }>>("lens_automaton", [kind, p.flavour, p.text, op, input]);
  }

  /** Follows `input`, or the witness (a shortest string only one side matches) when null. */
  product(a: CorePattern, b: CorePattern, op: string, input: string | null) {
    return this.#call<Reply<{ graph: Graph; witness: string | null }>>("lens_product", [a.flavour, a.text, b.flavour, b.text, op, JSON.stringify(input)]);
  }

  redos(p: CorePattern, op: string) {
    return this.#call<Reply<Prediction>>("redos", [p.flavour, p.text, op]);
  }

  makeSafe(p: CorePattern, op: string) {
    return this.#call<Reply<{ rewrite: { pattern: string; steps: string[] } | null; why: string | null }>>("make_safe", [p.flavour, p.text, op]);
  }

  /** How often to repeat the pumps, and the time in seconds after which to stop. */
  curvePlan(attack: Attack, additive: boolean, maxLen: number) {
    return this.#call<Reply<{ ns: number[]; stop: number }>>("curve_plan", [JSON.stringify(attack), String(additive), String(maxLen)]);
  }

  curveClass(points: Point[], additive: boolean, predicted: Growth) {
    return this.#call<Reply<{ measured: Measured; confirms: boolean; slower: boolean }>>("curve_class", [JSON.stringify(points), String(additive), JSON.stringify(predicted)]);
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
