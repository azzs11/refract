// Fake analysis for UI1 (spec: build order: "driven by fake results"). Only answers that were
// checked on the real engines (CPython 3.15.2, V8 14.6, Go 1.27.4, JDK 25.0.5.1) for the regex
// ^\d+$ without flags. Anything else is "unavailable" until UI2 runs the core.
//   full:   all four match "123" only.
//   search: all four match "123"; Python and Java also match "123\n" ($ before a final newline).
//   start:  same as search (the pattern begins with ^, so match-at-start equals search).
import type { EngineId } from "../engines";
import type { BenchState } from "../state/schema";
import type { Analysis, EngineResult, Evidence, Operation, TestOutcome } from "../types";

const REGEX = "^\\d+$";
const KNOWN = ["123\n", "123", "12a", ""];

const EVIDENCE: Record<EngineId, Evidence> = {
  js: { level: "confirmed", label: "Confirmed live" },
  python: { level: "confirmed", label: "Confirmed live" },
  go: { level: "recorded", label: "Recorded on Go 1.27.4" },
  java: { level: "recorded", label: "Recorded on JDK 25.0.5.1" },
  pcre2: { level: "tested", label: "Not available" },
  rust: { level: "tested", label: "Not available" },
  ruby: { level: "tested", label: "Not available" },
  dotnet: { level: "tested", label: "Not available" },
};

function matches(e: EngineId, op: Operation, t: string): boolean {
  if (t === "123") return true;
  if (t !== "123\n" || op === "full") return false;
  return e === "python" || e === "java";
}

const pyRepr = (t: string) => `'${t.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/'/g, "\\'")}'`;

function raw(e: EngineId, op: Operation, t: string, m: boolean): string {
  const s = pyRepr(t);
  switch (e) {
    case "python": {
      const f = { full: "fullmatch", search: "search", start: "match" }[op];
      return `re.${f}(r'^\\d+$', ${s})\n→ ${m ? "<re.Match object; span=(0, 3), match='123'>" : "None"}`;
    }
    case "js":
      return op === "full"
        ? `/(?:^\\d+$)(?![\\s\\S])/y.exec(${s})\n→ ${m ? "['123'], index 0" : "null"}`
        : `/^\\d+$/${op === "start" ? "y" : ""}.exec(${s})\n→ ${m ? "['123'], index 0" : "null"}`;
    case "go":
      return `regexp.MustCompile(\`${op === "full" ? "\\A(?:^\\d+$)\\z" : "^\\d+$"}\`).FindStringIndex(${s.replace(/'/g, '"')})\n→ ${m ? "[0 3]" : "[]"}`;
    case "java": {
      const f = { full: "matches", search: "find", start: "lookingAt" }[op];
      return `Pattern.compile("^\\\\d+$").matcher(${s.replace(/'/g, '"')}).${f}()\n→ ${m}`;
    }
    default:
      return "";
  }
}

export function fakeAnalysis(s: BenchState): Analysis {
  const known = s.regex === REGEX && s.flags === "" && s.tests.every((t) => KNOWN.includes(t));
  const results: EngineResult[] = s.engines.map((e) => {
    if (!known) return { engine: e, status: "unavailable", note: "Analysis arrives in UI2" };
    const tests: TestOutcome[] = s.tests.map((t) => {
      const m = matches(e, s.operation, t);
      return { matched: m, span: m ? [0, 3] : undefined, raw: raw(e, s.operation, t, m) };
    });
    return { engine: e, status: "done", tests, evidence: EVIDENCE[e] };
  });
  const explanations = known
    ? s.tests.flatMap((t, test) =>
        t === "123\n" && s.operation !== "full"
          ? [{
              test,
              title: "$ before a final newline",
              why: "Without the multiline flag, $ in Python and Java also matches just before a newline at the very end of the input, so ^\\d+$ finds 123 in this string. In JavaScript and Go, $ matches only at the very end.",
              specHref: "https://github.com/azzs11/refract/blob/main/spec/flavours/python.md",
            }]
          : [],
      )
    : [];
  return { results, explanations };
}
