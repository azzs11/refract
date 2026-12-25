// The regex as each engine is asked to run it. The Bench has one regex and one set of flags;
// every engine writes flags its own way, and a flag only reaches the engines where it means
// the same thing.
import { SHIPPED, type EngineId } from "../engines";
import type { BenchState } from "../state/schema";
import type { Flavour } from "../types";
import type { CorePattern } from "./api";

/** Flags with the same meaning in several flavours. Any other flag stays with its own. */
const SHARED: Record<string, readonly Flavour[]> = {
  i: ["js", "python", "go", "java", "pcre2", "rust"],
  m: ["js", "python", "go", "java", "pcre2", "rust"],
  s: ["js", "python", "go", "java", "pcre2", "rust"],
  x: ["python", "java", "pcre2", "rust"],
  U: ["go", "pcre2", "rust"],
};

/** The flavours a flag of `source` applies to. */
export function flagReach(flag: string, source: Flavour): readonly Flavour[] {
  return SHARED[flag] ?? [source];
}

/** The Bench flags that apply to `target`. */
export function flagsFor(s: Pick<BenchState, "flavour" | "flags">, target: Flavour): string {
  return [...s.flags].filter((f) => flagReach(f, s.flavour).includes(target)).join("");
}

export const isFlavour = (id: EngineId): id is Flavour => SHIPPED.some((e) => e.id === id);

export interface EnginePattern extends CorePattern {
  /** Characters added before the user's regex. */
  offset: number;
}

export function patternFor(s: Pick<BenchState, "flavour" | "flags" | "regex">, target: Flavour): EnginePattern {
  const flags = flagsFor(s, target);
  // Always a literal, so that a regex which itself looks like /a/i is not read as one.
  if (target === "js") return { flavour: "js", text: `/${s.regex}/${flags}`, offset: 1 };
  const prefix = flags === "" ? "" : `(?${flags})`;
  return { flavour: target, text: prefix + s.regex, offset: prefix.length };
}

/** The user's part of `text`, which is written like `patternFor` writes it. */
export function regexOf(p: EnginePattern, text: string): string {
  return p.flavour === "js" ? text.slice(p.offset, text.lastIndexOf("/")) : text.slice(p.offset);
}

/** A byte range of `p.text` as a range of string indices in the user's regex. */
export function regexRange(p: EnginePattern, regex: string, span: [number, number]): [number, number] {
  const bytes = new TextEncoder().encode(p.text);
  const at = (byte: number) => {
    const index = new TextDecoder().decode(bytes.subarray(0, byte)).length - p.offset;
    return Math.max(0, Math.min(regex.length, index));
  };
  return [at(span[0]), at(span[1])];
}
