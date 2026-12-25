// The examples of the Stress page. `slow` says in which engines the time was measured to grow
// faster than the text, `optimised` in which it was not, against the prediction; stress.test.ts
// holds both against the recorded curves.
import type { BenchState } from "../state/schema";
import type { Flavour, Operation } from "../types";

export interface StressExample {
  title: string;
  why: string;
  flavour: Flavour;
  regex: string;
  flags: string;
  operation: Operation;
  slow: Flavour[];
  /** Engines that stay linear where their model predicts growth. */
  optimised?: Flavour[];
}

const search = { flavour: "python", flags: "", operation: "search", slow: ["js", "python", "java", "pcre2"] } as const satisfies Partial<StressExample>;

export const EXAMPLES: readonly StressExample[] = [
  {
    ...search,
    slow: [...search.slow],
    title: "Words with optional spaces",
    why: "The space may be missing, so a run of letters can be cut into words in every possible way. The engine tries all of them before it gives up.",
    regex: "^(\\w+\\s?)*$",
  },
  {
    ...search,
    slow: ["js", "pcre2"],
    title: "Alternatives that overlap",
    why: "Every digit is also a word character, so each one can be read in two ways, and the ways multiply. Python turns the two into one class first, and Java remembers where the loop has failed.",
    regex: "^(\\d|\\w)*$",
  },
  {
    ...search,
    slow: ["js", "python", "java"],
    optimised: ["pcre2"],
    title: "Trimming spaces",
    why: "No loop sits inside another here. The search itself is the second loop: it starts again at each space and reads the rest of them every time. PCRE2 compiles the regex to machine code that remembers where the loop has failed.",
    regex: "\\s+$",
  },
  {
    ...search,
    slow: [...search.slow],
    title: "Three fields between commas",
    why: "The dot also matches a comma, so the engine tries every way to share out the commas.",
    regex: "^(.*),(.*),(.*)$",
  },
  {
    ...search,
    slow: [...search.slow],
    title: "An e-mail address",
    why: "One plus sign too many: a loop directly inside a loop.",
    regex: "^([\\w.-]+)+@\\w+\\.com$",
  },
  {
    ...search,
    slow: [],
    title: "An e-mail address, without the second loop",
    why: "Each character can be read in only one way, so there is nothing to try again.",
    regex: "^([\\w.-]+)@\\w+\\.com$",
  },
];

/** What an example changes in the state. */
export function exampleState(x: StressExample): Pick<BenchState, "flavour" | "regex" | "flags" | "operation"> {
  return { flavour: x.flavour, regex: x.regex, flags: x.flags, operation: x.operation };
}

export function exampleOf(s: Pick<BenchState, "regex" | "flags" | "operation">): StressExample | undefined {
  return EXAMPLES.find((x) => x.regex === s.regex && x.flags === s.flags && x.operation === s.operation);
}
