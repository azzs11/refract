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
    why: "Without the multiline flag, $ in Python, Java and PCRE2 also matches just before a newline at the very end of the input, so ^\\d+$ finds the digits in this string. In JavaScript, Go and Rust, $ matches only at the very end.",
    spec: "python", flavour: "python", regex: "^\\d+$",
    tests: [{ text: "123\n", matches: ["python", "java", "pcre2"] }],
  },
  {
    ...search,
    title: "\\w and letters outside ASCII",
    why: "\\w covers every Unicode letter and digit in Python, PCRE2 and Rust. In JavaScript, Go and Java it is only a–z, A–Z, 0–9 and _.",
    spec: "python", flavour: "python", regex: "^\\w+$",
    tests: [{ text: "é", matches: ["python", "pcre2", "rust"] }],
  },
  {
    ...search,
    title: "\\s and the non-breaking space",
    why: "\\s includes the non-breaking space (U+00A0) in JavaScript, Python, PCRE2 and Rust. In Go and Java it covers ASCII white space only.",
    spec: "js", flavour: "js", regex: "^\\s+$",
    tests: [{ text: "\u00a0", matches: ["js", "python", "pcre2", "rust"] }],
  },
  {
    ...search,
    title: ". and the carriage return",
    why: "Without the dot-all flag, the dot skips only the newline in Python, Go, PCRE2 and Rust. JavaScript and Java also exclude the carriage return and the Unicode line separators.",
    spec: "java", flavour: "python", regex: "^.$",
    tests: [{ text: "\r", matches: ["python", "go", "pcre2", "rust"] }],
  },
  {
    ...search,
    title: "[[:alpha:]] is not a POSIX class everywhere",
    why: "Go and Rust read [[:alpha:]] as the POSIX class of ASCII letters, and PCRE2 as every letter. JavaScript and Python read a set of the characters [ : a l p h followed by a literal ], and Java reads a nested set.",
    spec: "go", flavour: "go", regex: "^[[:alpha:]]+$",
    tests: [{ text: "xyz", matches: ["go", "pcre2", "rust"] }, { text: "é", matches: ["pcre2"] }, { text: "a]", matches: ["js", "python"] }],
  },
  {
    ...search,
    title: "&& in a class can be an intersection",
    why: "In Java and Rust, [a-z&&[^aeiou]] is the letters that are not vowels. The other engines read && as two literal characters and end the class at the first ].",
    spec: "java", flavour: "java", regex: "^[a-z&&[^aeiou]]+$",
    tests: [{ text: "xyz", matches: ["java", "rust"] }, { text: "&]", matches: ["js", "python", "go", "pcre2"] }],
  },
  {
    ...search,
    title: "Ignoring case beyond ASCII",
    why: "The Kelvin sign (U+212A) is a case variant of k in Unicode. Python, Go, PCRE2 and Rust fold it when ignoring case. Java folds ASCII only unless its u flag is set, and JavaScript needs its own u flag too.",
    spec: "go", flavour: "python", regex: "^k$", flags: "i",
    tests: [{ text: "\u212a", matches: ["python", "go", "pcre2", "rust"] }],
  },
  {
    ...search,
    title: "\\Z means three things",
    why: "In Python \\Z is the very end of the input. In Java and PCRE2 it also matches before a final newline. JavaScript without the u flag reads the letter Z, and Go and Rust reject the escape.",
    spec: "java", flavour: "java", regex: "a\\Z", rejects: ["go", "rust"],
    tests: [{ text: "a\n", matches: ["java", "pcre2"] }, { text: "a", matches: ["python", "java", "pcre2"] }, { text: "aZ", matches: ["js"] }],
  },
  {
    ...search,
    title: "{,2} without a lower bound",
    why: "Python and PCRE2 read a{,2} as zero to two times. JavaScript and Go read the braces as literal characters, and Java and Rust reject them.",
    spec: "python", flavour: "python", regex: "^a{,2}$", rejects: ["java", "rust"],
    tests: [{ text: "aa", matches: ["python", "pcre2"] }, { text: "a{,2}", matches: ["js", "go"] }],
  },
  {
    ...search,
    title: "Possessive quantifiers",
    why: "a++ takes every a and never gives one back. Python (since 3.11), Java and PCRE2 have it; JavaScript and Go reject the second +. Rust accepts it with another meaning: a+, repeated.",
    spec: "python", flavour: "java", regex: "^a++$", rejects: ["js", "go"],
    tests: [{ text: "aaa", matches: ["python", "java", "pcre2", "rust"] }],
  },
  {
    ...search,
    title: "Look-behind is missing in Go and Rust",
    why: "The engines of Go and Rust run in linear time and leave out look-around and back-references, which that guarantee does not allow.",
    spec: "go", flavour: "python", regex: "(?<=\\$)\\d+", rejects: ["go", "rust"],
    tests: [{ text: "$42", matches: ["js", "python", "java", "pcre2"] }],
  },
  {
    ...search,
    title: "Named groups: two spellings",
    why: "Python writes (?P<name>…), JavaScript and Java write (?<name>…), and Go, PCRE2 and Rust accept both.",
    spec: "python", flavour: "python", regex: "(?P<year>\\d{4})", rejects: ["js", "java"],
    tests: [{ text: "2026", matches: ["python", "go", "pcre2", "rust"] }],
  },
  {
    ...search,
    title: "Groups inside a loop",
    why: "All engines match the same text, but JavaScript clears a group at the start of every round of the loop, so group 1 is empty after ab. The others keep what it last matched.",
    spec: "js", flavour: "js", regex: "(?:(a)|b)*", operation: "full",
    tests: [{ text: "ab", matches: ["js", "python", "go", "java", "pcre2", "rust"] }],
  },
];

const SPEC_FILE: Record<Flavour, string> = { js: "javascript", python: "python", go: "go", java: "java", pcre2: "pcre2", rust: "rust" };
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
