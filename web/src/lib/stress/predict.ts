// Which attack string an engine is timed on.
import type { Attack, Prediction } from "../core/api";
import type { Flavour } from "../types";

/** Its own; an engine without one gets that of the regex's own flavour, or else any. Then its curve
 *  shows that it stays fast where another engine does not. */
export function attackFor(engine: Flavour, source: Flavour, predictions: Partial<Record<Flavour, Pick<Prediction, "attack"> | null>>): Attack | null {
  const all = [engine, source, ...(Object.keys(predictions) as Flavour[])];
  for (const id of all) {
    const attack = predictions[id]?.attack;
    if (attack) return attack;
  }
  return null;
}

export function build(a: Attack, n: number): string {
  return a.prefix + a.pumps.map((p) => p.repeat(n)).join("") + a.suffix;
}

/** Characters, as the engines' models count them. */
export const lengthOf = (text: string) => [...text].length;
