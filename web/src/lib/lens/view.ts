// What the Lens shows for a state of the page, and the words under it. Pure functions.
import type { CoreError, Graph } from "../core/api";
import { isFlavour } from "../core/patterns";
import { SHIPPED, engine } from "../engines";
import { baselineOf, encodeEscapes } from "../state/actions";
import type { BenchState, LensMode } from "../state/schema";
import type { Flavour } from "../types";

export const MODES: readonly { id: LensMode; label: string }[] = [
  { id: "tree", label: "Parse tree" },
  { id: "nfa", label: "NFA" },
  { id: "dfa", label: "DFA" },
  { id: "product", label: "Product" },
];

export interface View {
  mode: LensMode;
  engine: Flavour;
  against: Flavour;
  /** The string to follow; null: a shortest string the two engines differ on. */
  input: string | null;
}

/** The chosen view, with every open choice made: the baseline, the next engine of the Bench, and
 *  the first test string or, for a product, the shortest difference. */
export function viewOf(s: BenchState): View {
  const base = baselineOf(s);
  const main = s.lens.engine ?? (base && isFlavour(base) ? base : s.flavour);
  const others = [...s.engines, ...SHIPPED.map((e) => e.id)].filter(isFlavour).filter((f) => f !== main);
  const against = s.lens.against && s.lens.against !== main ? s.lens.against : others[0]!;
  const input = s.lens.input ?? (s.lens.mode === "product" ? null : (s.tests[0] ?? ""));
  return { mode: s.lens.mode, engine: main, against, input };
}

/** The strings on offer: the test strings, and the one in the link if it is another. */
export function inputs(s: BenchState): string[] {
  const all = s.lens.input === null ? s.tests : [...s.tests, s.lens.input];
  return [...new Set(all.length === 0 ? [""] : all)];
}

const name = (f: Flavour) => engine(f).name;
const list = (xs: number[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
/** A character in a sentence. Outside ASCII a code point helps: ٠ and · look alike. */
function shown(c: string): string {
  if (c === " ") return "a space";
  const escaped = encodeEscapes(c);
  const cp = c.codePointAt(0) ?? 0;
  return escaped !== c || cp < 0x80 ? escaped : `${c} (U+${cp.toString(16).toUpperCase().padStart(4, "0")})`;
}

/** One sentence or two on where the text is after step `i`. */
export function caption(v: View, g: Graph, i: number, whole: boolean): string {
  const step = g.steps[i]!;
  const last = whole && i === g.steps.length - 1;
  const here = last ? "The text ends here" : "If the text ended here";
  const read = step.read === null ? "Nothing read yet" : `Read ${shown(step.read)}`;
  if (v.mode === "product") {
    const [a, b] = g.states[step.states[0]!]!.sides!;
    const says = (on: boolean) => (on ? "matches" : "does not match");
    const verdict = a === b ? `both ${a ? "match" : "do not match"}` : `${name(v.engine)} ${says(a)}, ${name(v.against)} ${says(b)}`;
    return `${read}: state ${step.states[0]}. ${here}: ${verdict}.`;
  }
  const accepting = step.states.some((q) => g.states[q]!.accepting);
  const verdict = `${here}: ${accepting ? "match" : "no match"}.`;
  if (v.mode === "nfa") {
    if (step.states.length === 0) return `${read}: no state is left, so nothing can match any more.`;
    return `${read}: in state${step.states.length === 1 ? "" : "s"} ${list(step.states)}. ${verdict}`;
  }
  const before = i === 0 ? null : g.steps[i - 1]!.rest;
  if (step.rest === null) return `${read}: state ${step.states[0]}. ${verdict}`;
  if (step.read === null) return `${read}: the text must match ${step.rest}. ${verdict}`;
  if (before === null) return `${read}: the rest must match ${step.rest}. ${verdict}`;
  return `Derivative of ${before} by ${shown(step.read)}: ${step.rest}. ${verdict}`;
}

/** What the signs in a caption or label stand for. */
export function legend(text: string): string {
  const signs: [string, string][] = [["Σ", "any character"], ["ε", "the empty string"], ["∅", "nothing matches"], ["~", "anything but"], ["&", "and also"]];
  return signs.filter(([s]) => text.includes(s)).map(([s, what]) => `${s} is ${what}`).join(", ");
}

/** Why there is no picture. */
export function problem(v: View, e: CoreError): string {
  const who = name(e.side === "b" ? v.against : v.engine);
  switch (e.kind) {
    case "syntax":
      return `${who} rejects the regex: ${e.message}.`;
    case "unsupported":
      return `No automaton of this kind: ${e.message}.`;
    case "budget":
      return `Too large to build here: ${e.message}.`;
    default:
      return `This went wrong and should not have: ${e.message}`;
  }
}

/** The picture in one sentence. */
export function summary(v: View, g: Graph, witness: string | null): string {
  const size = `${g.states.length} state${g.states.length === 1 ? "" : "s"} and ${g.edges.length} edge${g.edges.length === 1 ? "" : "s"}`;
  if (v.mode === "nfa") return `Thompson NFA of ${name(v.engine)}: ${size}.`;
  if (v.mode === "dfa") return `Minimal DFA of ${name(v.engine)}: ${size}.`;
  const verdict = witness === null
    ? "The two models match the same strings"
    : "The two models part: a double circle is where only one of them matches";
  return `Product of ${name(v.engine)} and ${name(v.against)}: ${size}. ${verdict}.`;
}

export function omission(v: View): string {
  if (v.mode === "nfa") return "States that only pass on without reading, or never lead to a match, are not drawn.";
  if (v.mode === "dfa") return "A character without an arrow leads to a state from which nothing can match.";
  return "A character without an arrow leads to where the two can no longer differ.";
}
