// The guided tours (spec: Other screens → Learn). A step puts the Bench into a state and points at
// one part of it. `matches` says which engines match the test string; tours.test.ts holds that
// against the recordings and against V8, so a tour cannot claim what the engines do not do.
import { DEFAULT_STATE, type BenchState } from "./state/schema";
import type { Flavour } from "./types";

/** The parts of the Bench a step can point at (`data-part` in the components). */
export type Part = "regex" | "operation" | "flags" | "tests" | "lanes" | "spectrum";

interface Scene {
  state: BenchState;
  matches: readonly Flavour[];
}

export interface Step extends Scene {
  /** One to three sentences, with code in backticks. */
  text: string;
  part: Part;
  /** A change to try before going on. */
  tryIt: Scene & { label: string };
}

export interface Tour {
  id: string;
  title: string;
  about: string;
  steps: readonly Step[];
}

const digits = (over: Partial<BenchState>): BenchState => ({ ...DEFAULT_STATE, regex: "^[0-9]+$", ...over });
const ALL: readonly Flavour[] = ["js", "python", "go", "java"];

export const TOURS: readonly Tour[] = [
  {
    id: "dollar",
    title: "Why $ is not the end",
    about: "A check for digits that lets a newline through in two of four languages, and how to write it so that it does not.",
    steps: [
      {
        text: "The regex `^[0-9]+$` looks like a check for digits and nothing else. The test string is `123` with a newline after it, drawn as ↵: what you get when a line is read from a file.",
        part: "tests",
        state: digits({}),
        matches: ["python", "java"],
        tryIt: { label: "Remove the newline", state: digits({ tests: ["123"] }), matches: ALL },
      },
      {
        text: "Python and Java let the string through, JavaScript and Go do not. In Python and Java `$` also matches just before a newline that ends the text; in JavaScript and Go it matches only at the very end.",
        part: "lanes",
        state: digits({}),
        matches: ["python", "java"],
        tryIt: { label: "Put a letter after the newline", state: digits({ tests: ["123\nx"] }), matches: [] },
      },
      {
        text: "Here is what was matched: the three digits, but not the newline. The check passes, and the string you go on with still has the newline in it.",
        part: "spectrum",
        state: digits({}),
        matches: ["python", "java"],
        tryIt: { label: "Capture the digits", state: digits({ regex: "^([0-9]+)$" }), matches: ["python", "java"] },
      },
      {
        text: "`$` forgives one line ending, not two, so here no engine matches. What counts as a line ending differs as well: for Python only the newline, for Java also a carriage return and a few others.",
        part: "tests",
        state: digits({ tests: ["123\n\n"] }),
        matches: [],
        tryIt: { label: "End with a carriage return", state: digits({ tests: ["123\r"] }), matches: ["java"] },
      },
      {
        text: "With the multiline flag `m`, `$` matches at the end of every line. Now all four engines find a match, whatever the other lines hold.",
        part: "flags",
        state: digits({ flags: "m", tests: ["123\nabc"] }),
        matches: ALL,
        tryIt: { label: "Switch the flag off", state: digits({ tests: ["123\nabc"] }), matches: [] },
      },
      {
        text: "To check a whole string, ask for a full match and leave the anchors out: `re.fullmatch` in Python, `matches()` in Java, `\\A(?:…)\\z` in Go, `^(?:…)$` in JavaScript. The lanes now say Proved: the engines agree on every string, not only on this one.",
        part: "operation",
        state: digits({ regex: "[0-9]+", operation: "full" }),
        matches: [],
        tryIt: { label: "Write \\d instead of [0-9]", state: digits({ regex: "\\d+", operation: "full" }), matches: [] },
      },
    ],
  },
];
