// Every change to the Bench state is one of these actions, applied by a pure function (tested
// with Vitest); the store only applies them and syncs the URL.
import { SHIPPED, type EngineId } from "../engines";
import type { Flavour, Operation } from "../types";
import { DEFAULT_STATE, LIMITS, normalize, type BenchState, type LensState, type StressState } from "./schema";

export type Action =
  | { type: "regex"; value: string }
  | { type: "flavour"; value: Flavour }
  | { type: "operation"; value: Operation }
  | { type: "flag"; letter: string; on: boolean }
  | { type: "addTest"; value?: string }
  | { type: "editTest"; index: number; value: string }
  | { type: "removeTest"; index: number }
  | { type: "importTests"; text: string }
  | { type: "toggleEngine"; engine: EngineId }
  | { type: "baseline"; engine: EngineId }
  | { type: "example"; value: Partial<BenchState> }
  | { type: "lens"; value: Partial<LensState> }
  | { type: "stress"; value: Partial<StressState> }
  | { type: "replace"; state: BenchState };

export function reduce(s: BenchState, a: Action): BenchState {
  switch (a.type) {
    case "regex":
      return normalize({ ...s, regex: a.value });
    case "flavour":
      // Flags the new flavour lacks are dropped by normalize.
      return normalize({ ...s, flavour: a.value });
    case "operation":
      return { ...s, operation: a.value };
    case "flag": {
      const flags = a.on ? s.flags + a.letter : s.flags.replaceAll(a.letter, "");
      return normalize({ ...s, flags });
    }
    case "addTest":
      if (s.tests.length >= LIMITS.tests) return s;
      return normalize({ ...s, tests: [...s.tests, a.value ?? ""] });
    case "editTest":
      if (a.index < 0 || a.index >= s.tests.length) return s;
      return normalize({ ...s, tests: s.tests.map((t, i) => (i === a.index ? a.value : t)) });
    case "removeTest":
      return { ...s, tests: s.tests.filter((_, i) => i !== a.index) };
    case "importTests": {
      // One test string per line; escapes (\n, \t, \u{…}) are decoded like the editor's.
      const lines = a.text.split(/\r?\n/).filter((l) => l !== "").map(decodeEscapes);
      return normalize({ ...s, tests: [...s.tests, ...lines].slice(0, LIMITS.tests) });
    }
    case "toggleEngine": {
      const on = s.engines.includes(a.engine);
      const engines = SHIPPED.map((e) => e.id).filter((id) => (id === a.engine ? !on : s.engines.includes(id)));
      return normalize({ ...s, engines, baseline: s.baseline === a.engine && on ? null : s.baseline });
    }
    case "baseline":
      return s.engines.includes(a.engine) ? { ...s, baseline: a.engine } : s;
    case "example":
      // The string the Lens followed belonged to the regex before.
      return normalize({ ...s, lens: DEFAULT_STATE.lens, ...a.value });
    case "lens":
      return normalize({ ...s, lens: { ...s.lens, ...a.value } });
    case "stress":
      return normalize({ ...s, stress: { ...s.stress, ...a.value } });
    case "replace":
      return normalize(a.state);
  }
}

/** The engine bends are measured against: the chosen one, else the first selected. */
export function baselineOf(s: BenchState): EngineId | null {
  return s.baseline && s.engines.includes(s.baseline) ? s.baseline : (s.engines[0] ?? null);
}

// Test strings are edited in a one-line field, so invisible characters are written as escapes.
const ESCAPES: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t", "\\": "\\\\" };

export function encodeEscapes(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (ESCAPES[ch]) out += ESCAPES[ch];
    else if (cp < 0x20 || cp === 0x7f || cp === 0x85 || cp === 0xa0 || cp === 0x2028 || cp === 0x2029 || cp === 0xfeff || cp === 0x200b)
      out += `\\u{${cp.toString(16).toUpperCase()}}`;
    else out += ch;
  }
  return out;
}

export function decodeEscapes(s: string): string {
  return s.replace(/\\(u\{([0-9a-fA-F]{1,6})\}|n|r|t|\\)/g, (all, _e: string, hex?: string) => {
    if (hex !== undefined) {
      const cp = parseInt(hex, 16);
      return cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : all;
    }
    return { n: "\n", r: "\r", t: "\t", "\\": "\\" }[_e] ?? all;
  });
}
