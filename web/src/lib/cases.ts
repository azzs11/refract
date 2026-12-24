// The curated examples behind the picker. `matches` and `rejects` say what the engines did when
// these were written; cases.test.ts holds every claim against the recordings and against V8.
// The core finds differences but does not name their cause, so a regex that is not listed here
// gets no explanation instead of a guess.
import type { BenchState } from "./state/schema";
import type { Explanation, Flavour, Operation } from "./types";

export interface Case {
  title: string;
  why: string;
  /** Where the construct is specified: a file in spec/flavours. */
  spec: Flavour;
  flavour: Flavour;
  regex: string;
  flags: string;
  operation: Operation;
  /** Each test string with the engines that match it. */
  tests: { text: string; matches: Flavour[] }[];
  rejects: Flavour[];
}

const search = { flags: "", operation: "search", rejects: [] as Flavour[] } as const;

export const CASES: readonly Case[] = [
  {
    ...search,
    title: "$ before a final newline",
    why: "Without the multiline flag, $ in Python and Java also matches just before a newline at the very end of the input, so ^\\d+$ finds the digits in this string. In JavaScript and Go, $ matches only at the very end.",
    spec: "python", flavour: "python", regex: "^\\d+$",
    tests: [{ text: "123\n", matches: ["python", "java"] }],
  },
  {
    ...search,
    title: "\\w and letters outside ASCII",
    why: "\\w covers every Unicode letter and digit in Python. In JavaScript, Go and Java it is only a–z, A–Z, 0–9 and _.",
    spec: "python", flavour: "python", regex: "^\\w+$",
    tests: [{ text: "é", matches: ["python"] }],
  },
  {
    ...search,
    title: "\\s and the non-breaking space",
    why: "\\s includes the non-breaking space (U+00A0) in JavaScript and Python. In Go and Java it covers ASCII white space only.",
    spec: "js", flavour: "js", regex: "^\\s+$",
    tests: [{ text: "\u00a0", matches: ["js", "python"] }],
  },
  {
    ...search,
    title: ". and the carriage return",
    why: "Without the dot-all flag, the dot skips only the newline in Python and Go. JavaScript and Java also exclude the carriage return and the Unicode line separators.",
    spec: "java", flavour: "python", regex: "^.$",
    tests: [{ text: "\r", matches: ["python", "go"] }],
  },
  {
    ...search,
    title: "[[:alpha:]] is a POSIX class only in Go",
    why: "Go reads [[:alpha:]] as the POSIX class of ASCII letters. JavaScript and Python read a set of the characters [ : a l p h followed by a literal ], and Java reads a nested set.",
    spec: "go", flavour: "go", regex: "^[[:alpha:]]+$",
    tests: [{ text: "xyz", matches: ["go"] }, { text: "a]", matches: ["js", "python"] }],
  },
  {
    ...search,
    title: "&& in a class is an intersection only in Java",
    why: "In Java, [a-z&&[^aeiou]] is the letters that are not vowels. The other engines read && as two literal characters and end the class at the first ].",
    spec: "java", flavour: "java", regex: "^[a-z&&[^aeiou]]+$",
    tests: [{ text: "xyz", matches: ["java"] }, { text: "&]", matches: ["js", "python", "go"] }],
  },
  {
    ...search,
    title: "Ignoring case beyond ASCII",
    why: "The Kelvin sign (U+212A) is a case variant of k in Unicode. Python and Go fold it when ignoring case. Java folds ASCII only unless its u flag is set, and JavaScript needs its own u flag too.",
    spec: "go", flavour: "python", regex: "^k$", flags: "i",
    tests: [{ text: "\u212a", matches: ["python", "go"] }],
  },
  {
    ...search,
    title: "\\Z means three things",
    why: "In Python \\Z is the very end of the input. In Java it also matches before a final newline. JavaScript without the u flag reads the letter Z, and Go rejects the escape.",
    spec: "java", flavour: "java", regex: "a\\Z", rejects: ["go"],
    tests: [{ text: "a\n", matches: ["java"] }, { text: "a", matches: ["python", "java"] }, { text: "aZ", matches: ["js"] }],
  },
  {
    ...search,
    title: "{,2} without a lower bound",
    why: "Python reads a{,2} as zero to two times. JavaScript and Go read the braces as literal characters, and Java rejects them.",
    spec: "python", flavour: "python", regex: "^a{,2}$", rejects: ["java"],
    tests: [{ text: "aa", matches: ["python"] }, { text: "a{,2}", matches: ["js", "go"] }],
  },
  {
    ...search,
    title: "Possessive quantifiers",
    why: "a++ takes every a and never gives one back. Python (since 3.11) and Java have it; JavaScript and Go reject the second +.",
    spec: "python", flavour: "java", regex: "^a++$", rejects: ["js", "go"],
    tests: [{ text: "aaa", matches: ["python", "java"] }],
  },
  {
    ...search,
    title: "Look-behind is missing in Go",
    why: "Go's engine runs in linear time and leaves out look-around and back-references, which that guarantee does not allow.",
    spec: "go", flavour: "python", regex: "(?<=\\$)\\d+", rejects: ["go"],
    tests: [{ text: "$42", matches: ["js", "python", "java"] }],
  },
  {
    ...search,
    title: "Named groups: two spellings",
    why: "Python writes (?P<name>…), JavaScript and Java write (?<name>…), and Go accepts both.",
    spec: "python", flavour: "python", regex: "(?P<year>\\d{4})", rejects: ["js", "java"],
    tests: [{ text: "2026", matches: ["python", "go"] }],
  },
  {
    ...search,
    title: "Groups inside a loop",
    why: "All four engines match the same text, but JavaScript clears a group at the start of every round of the loop, so group 1 is empty after ab. The others keep what it last matched.",
    spec: "js", flavour: "js", regex: "(?:(a)|b)*", operation: "full",
    tests: [{ text: "ab", matches: ["js", "python", "go", "java"] }],
  },
];

const SPEC_FILE: Record<Flavour, string> = { js: "javascript", python: "python", go: "go", java: "java" };
export const specHref = (f: Flavour) => `https://github.com/azzs11/refract/blob/main/spec/flavours/${SPEC_FILE[f]}.md`;

/** What a case changes in the Bench state; the engines and the baseline stay as they are. */
export function caseState(c: Case): Pick<BenchState, "flavour" | "regex" | "flags" | "operation" | "tests"> {
  return { flavour: c.flavour, regex: c.regex, flags: c.flags, operation: c.operation, tests: c.tests.map((t) => t.text) };
}

export function caseOf(s: Pick<BenchState, "regex" | "flags" | "operation">): Case | undefined {
  return CASES.find((c) => c.regex === s.regex && c.flags === s.flags && c.operation === s.operation);
}

export function explain(s: BenchState): Explanation[] {
  const c = caseOf(s);
  if (!c) return [];
  return s.tests.flatMap((text, test) => (c.tests.some((t) => t.text === text) ? [{ test, title: c.title, why: c.why, specHref: specHref(c.spec) }] : []));
}
