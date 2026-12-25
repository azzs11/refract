// "Copy as test case": a test in the engine's own language that states what the engine did with
// the witness, and "Copy as issue text". Pure text; testcase.test.ts runs what it can.
import { flagsFor, patternFor } from "./core/patterns";
import { engine } from "./engines";
import type { BenchState } from "./state/schema";
import type { EnginePane, Flavour, Witness } from "./types";

const FRAMEWORK: Record<Flavour, string> = { python: "pytest", js: "Jest", go: "Go", java: "JUnit", pcre2: "PHPUnit", rust: "Rust" };
export const framework = (f: Flavour) => FRAMEWORK[f];

const hex = (n: number, width: number) => n.toString(16).padStart(width, "0");

/** A string literal in ASCII, in the language of `f`. */
export function quote(text: string, f: Flavour): string {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    // PHP reads variables in a string.
    if (ch === "\\" || ch === '"' || (ch === "$" && f === "pcre2")) out += `\\${ch}`;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (cp >= 0x20 && cp < 0x7f) out += ch;
    // Java reads \u000a as a line break in the source, not in the string: octal is safe.
    else if (cp < 0x100 && f === "java") out += `\\${cp.toString(8).padStart(3, "0")}`;
    else if (f === "rust" || f === "pcre2") out += `\\u{${hex(cp, 1)}}`;
    else if (cp <= 0xffff) out += `\\u${hex(cp, 4)}`;
    else if (f === "js") out += `\\u{${hex(cp, 1)}}`;
    else if (f === "java") for (let i = 0; i < ch.length; i++) out += `\\u${hex(ch.charCodeAt(i), 4)}`;
    else out += `\\U${hex(cp, 8)}`;
  }
  return `"${out}"`;
}

/** Turns code points into what the language counts in. */
const UNITS: Record<Flavour, (s: string) => number> = {
  python: (s) => [...s].length,
  js: (s) => s.length,
  java: (s) => s.length,
  go: (s) => new TextEncoder().encode(s).length,
  pcre2: (s) => new TextEncoder().encode(s).length,
  rust: (s) => new TextEncoder().encode(s).length,
};

/** Settings such as (*UCP), which PCRE2 takes only at the very start. */
const SETTINGS = /^(?:\(\*[A-Z_]+(?:=\d+)?\))*/;

/** A PHP expression: between delimiters, which must not occur in the pattern. */
function phpRegex(pattern: string, close: string, operation: BenchState["operation"]): string {
  const settings = SETTINGS.exec(pattern)![0];
  const body = pattern.slice(settings.length);
  const source = { search: pattern, start: `${settings}\\A(?:${body}${close}`, full: `${settings}\\A(?:${body}${close}\\z` }[operation];
  const mark = [..."/~#%!@,;"].find((c) => !source.includes(c)) ?? "\u0001";
  return `${mark}${source}${mark}u`;
}

export function testCase(s: Pick<BenchState, "flavour" | "flags" | "regex" | "operation">, f: Flavour, text: string, outcome: EnginePane["outcome"]): string {
  const { text: pattern } = patternFor(s, f);
  // With the x flag the regex may end in a comment, which only a line break ends.
  const close = flagsFor(s, f).includes("x") ? "\n)" : ")";
  const input = quote(text, f);
  const units = (n: number) => UNITS[f]([...text].slice(0, n).join(""));
  const span = outcome.matched && outcome.span ? outcome.span.map(units) : null;
  switch (f) {
    case "python": {
      const call = { full: "fullmatch", search: "search", start: "match" }[s.operation];
      const check = span ? `assert m is not None and m.span() == (${span.join(", ")})` : "assert m is None";
      return `import re\n\n\ndef test_witness():\n    m = re.${call}(${quote(pattern, f)}, ${input})\n    ${check}\n`;
    }
    case "js": {
      const flags = pattern.slice(pattern.lastIndexOf("/") + 1);
      const source = s.operation === "full" ? `(?:${s.regex})(?![\\s\\S])` : s.regex;
      const all = s.operation === "search" ? flags : `${flags.replace("y", "")}y`;
      const check = span ? `expect([m.index, m.index + m[0].length]).toEqual([${span.join(", ")}]);` : "expect(m).toBeNull();";
      return `test("witness", () => {\n  const m = new RegExp(${quote(source, f)}, "${all}").exec(${input});\n  ${check}\n});\n`;
    }
    case "go": {
      const source = { search: pattern, start: `\\A(?:${pattern})`, full: `\\A(?:${pattern})\\z` }[s.operation];
      const check = span ? `m == nil || m[0] != ${span[0]} || m[1] != ${span[1]}` : "m != nil";
      return `package main\n\nimport (\n\t"regexp"\n\t"testing"\n)\n\nfunc TestWitness(t *testing.T) {\n\tm := regexp.MustCompile(${quote(source, f)}).FindStringIndex(${input})\n\tif ${check} {\n\t\tt.Fatalf("got %v", m)\n\t}\n}\n`;
    }
    case "rust": {
      const source = { search: pattern, start: `\\A(?:${pattern}${close}`, full: `\\A(?:${pattern}${close}\\z` }[s.operation];
      const check = span ? `Some(${span[0]}..${span[1]})` : "None";
      return `#[test]\nfn witness() {\n    let re = regex::Regex::new(${quote(source, f)}).unwrap();\n    assert_eq!(re.find(${input}).map(|m| m.range()), ${check});\n}\n`;
    }
    case "pcre2": {
      const regex = quote(phpRegex(pattern, close, s.operation), f);
      const check = span
        ? `        $this->assertSame(1, preg_match(${regex}, ${input}, $m, PREG_OFFSET_CAPTURE));\n        $this->assertSame([${span.join(", ")}], [$m[0][1], $m[0][1] + strlen($m[0][0])]);`
        : `        $this->assertSame(0, preg_match(${regex}, ${input}));`;
      return `<?php\n\nuse PHPUnit\\Framework\\TestCase;\n\nfinal class WitnessTest extends TestCase\n{\n    public function testWitness(): void\n    {\n${check}\n    }\n}\n`;
    }
    case "java": {
      const call = { full: "matches", search: "find", start: "lookingAt" }[s.operation];
      const check = span ? `    assertTrue(m.${call}());\n    assertEquals(${span[0]}, m.start());\n    assertEquals(${span[1]}, m.end());` : `    assertFalse(m.${call}());`;
      return `import static org.junit.jupiter.api.Assertions.*;\n\nimport java.util.regex.*;\nimport org.junit.jupiter.api.Test;\n\nclass WitnessTest {\n  @Test\n  void witness() {\n    Matcher m = Pattern.compile(${quote(pattern, f)}).matcher(${input});\n${check}\n  }\n}\n`;
    }
  }
}

export function issueText(s: BenchState, w: Witness, link: string): string {
  const fence = (body: string) => `\`\`\`\n${body}\n\`\`\``;
  const panes = w.panes.map((p) => {
    const name = engine(p.engine).name;
    if (!p.ran) return `**${name}**: ${p.outcome.matched ? "matches" : "no match"} (predicted by the model of ${engine(p.engine).engine}; the engine has not run)`;
    return `**${name}** (${p.ran.version}): ${p.outcome.matched ? "matches" : "no match"}\n\n${fence(p.outcome.raw ?? "")}`;
  });
  return [`### ${w.title}`, `Regex, written for ${engine(s.flavour).name}${s.flags ? ` with flags \`${s.flags}\`` : ""}:`, fence(s.regex), `Input: \`${quote(w.text, "js")}\``, ...panes, ...(w.why ? [w.why] : []), link].join("\n\n") + "\n";
}
