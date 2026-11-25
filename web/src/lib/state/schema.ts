// The Bench state (spec: Layers → L3). The URL hash is the source of truth: state = f(URL).
// `normalize` turns anything (an old link, a hand-edited hash) into a valid state and never
// throws.
import { SHIPPED, type EngineId } from "../engines";
import type { Flavour, Operation } from "../types";

export const SCHEMA_VERSION = 1;
export const LIMITS = { regex: 10_000, tests: 50, testLength: 10_000 } as const;

export interface BenchState {
  flavour: Flavour;
  regex: string;
  operation: Operation;
  /** Flag letters for the source flavour, e.g. "im". */
  flags: string;
  tests: string[];
  /** Selected engines, in display order. */
  engines: EngineId[];
  /** The engine bends are measured against; null = the first selected. */
  baseline: EngineId | null;
}

export const DEFAULT_STATE: BenchState = {
  flavour: "python",
  regex: "^\\d+$",
  operation: "search",
  flags: "",
  tests: ["123\n"],
  engines: ["js", "python", "go", "java"],
  baseline: null,
};

const FLAVOURS: readonly Flavour[] = ["js", "python", "go", "java"];
const OPERATIONS: readonly Operation[] = ["full", "search", "start"];
/** Inline flags each source flavour accepts (the core validates the combination in UI2). */
export const FLAGS: Record<Flavour, readonly string[]> = {
  js: ["i", "m", "s", "u", "v", "y"],
  python: ["i", "m", "s", "x", "a"],
  go: ["i", "m", "s", "U"],
  java: ["i", "m", "s", "x", "u", "d"],
};

const isString = (x: unknown): x is string => typeof x === "string";

export function normalize(input: unknown): BenchState {
  const o = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const flavour = FLAVOURS.includes(o.flavour as Flavour) ? (o.flavour as Flavour) : DEFAULT_STATE.flavour;
  const regex = isString(o.regex) ? o.regex.slice(0, LIMITS.regex) : DEFAULT_STATE.regex;
  const operation = OPERATIONS.includes(o.operation as Operation) ? (o.operation as Operation) : DEFAULT_STATE.operation;
  const allowed = FLAGS[flavour];
  const flags = isString(o.flags) ? [...new Set([...o.flags].filter((c) => allowed.includes(c)))].join("") : "";
  const tests = Array.isArray(o.tests)
    ? o.tests.filter(isString).slice(0, LIMITS.tests).map((t) => t.slice(0, LIMITS.testLength))
    : [...DEFAULT_STATE.tests];
  const shipped = SHIPPED.map((e) => e.id);
  const engines = Array.isArray(o.engines)
    ? shipped.filter((id) => (o.engines as unknown[]).includes(id))
    : [...DEFAULT_STATE.engines];
  const baseline = engines.includes(o.baseline as EngineId) ? (o.baseline as EngineId) : null;
  return { flavour, regex, operation, flags, tests, engines, baseline };
}

export function sameState(a: BenchState, b: BenchState): boolean {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}
