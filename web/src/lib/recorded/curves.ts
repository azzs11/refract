// Time curves of the Stress examples on the pinned engines, recorded by scripts/record-curves.mjs.
// CI repeats the runs and compares the class of each curve: the times depend on the computer.
import type { Attack, Point } from "../core/api";
import type { Flavour, Operation } from "../types";

export interface RecordedCurve {
  attack: Attack;
  /** The attack was built for this engine; otherwise it is another engine's. */
  own: boolean;
  /** The engine stays linear here, where its model predicts growth. */
  optimised?: true;
  additive: boolean;
  points: Point[];
  /** The length at which the engine threw an error, for want of stack, instead of answering. */
  outOfStackAt: number | null;
}

export interface Curves {
  /** The computer they were timed on. */
  computer: string;
  /** The engine and its version, as engines.ts names them. */
  engines: Record<Flavour, string>;
  entries: [engine: Flavour, operation: Operation, pattern: string, curve: RecordedCurve][];
}

export class RecordedCurves {
  constructor(readonly curves: Curves) {}

  /** The curve of this very pattern and attack, or null. */
  find(engine: Flavour, op: Operation, pattern: string, attack: Attack): (RecordedCurve & { version: string }) | null {
    const same = (a: Attack) => JSON.stringify([a.prefix, a.pumps, a.suffix]) === JSON.stringify([attack.prefix, attack.pumps, attack.suffix]);
    const found = this.curves.entries.find(([e, o, p, c]) => e === engine && o === op && p === pattern && same(c.attack));
    return found ? { ...found[3], version: this.curves.engines[engine] } : null;
  }
}

let loaded: Promise<RecordedCurves> | undefined;
/** Fetched once, in a separate file. */
export function recordedCurves(): Promise<RecordedCurves> {
  loaded ??= import("./curves.json").then((m) => new RecordedCurves(m.default as unknown as Curves));
  return loaded;
}
