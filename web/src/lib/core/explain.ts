// Differences explained by hand, each checked on the real engines (CPython 3.15.2, V8 14.6,
// Go 1.27.4, JDK 25.0.5.1). The core finds differences but does not name their cause, so a
// regex that is not listed here gets no explanation instead of a guess.
import type { BenchState } from "../state/schema";
import type { Explanation } from "../types";

export function explain(s: BenchState): Explanation[] {
  if (s.regex !== "^\\d+$" || s.flags !== "" || s.operation === "full") return [];
  return s.tests.flatMap((t, test) =>
    /^[0-9]+\n$/.test(t)
      ? [{
          test,
          title: "$ before a final newline",
          why: "Without the multiline flag, $ in Python and Java also matches just before a newline at the very end of the input, so ^\\d+$ finds the digits in this string. In JavaScript and Go, $ matches only at the very end.",
          specHref: "https://github.com/azzs11/refract/blob/main/spec/flavours/python.md",
        }]
      : [],
  );
}
