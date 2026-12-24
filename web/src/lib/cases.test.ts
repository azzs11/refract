// The examples and the recordings, held against each other and against V8 (Node's RegExp).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CASES, caseState, explain, specHref } from "./cases";
import { runLive } from "./core/live";
import { patternFor } from "./core/patterns";
import { engine } from "./engines";
import { recordedRuns } from "./recorded";
import { DEFAULT_STATE, normalize } from "./state/schema";
import type { Flavour } from "./types";

const { find, recordings } = await recordedRuns().then((r) => ({ find: r.find.bind(r), recordings: r.recordings }));

describe.each(CASES)("$title", (c) => {
  const s = normalize({ ...DEFAULT_STATE, ...caseState(c) });
  const tests = c.tests.map((t) => t.text);

  it("says what the engines did", () => {
    const js = runLive({ regex: s.regex, flags: s.flags, operation: s.operation, tests });
    const did: Record<string, "rejects" | boolean[]> = { js: js.status === "done" ? js.tests.map((t) => t.matched) : "rejects" };
    for (const id of ["python", "go", "java"] as const) {
      const r = find(id, s.operation, patternFor(s, id).text, tests)!;
      did[id] = "tests" in r ? r.tests.map((t) => t.matched) : "rejects";
    }
    const said = Object.fromEntries((["js", "python", "go", "java"] as Flavour[]).map((f) => [f, c.rejects.includes(f) ? "rejects" : c.tests.map((t) => t.matches.includes(f))]));
    expect(did).toEqual(said);
  });
  it("is a state the Bench keeps as it is, and links to a spec that exists", () => {
    expect(s).toMatchObject(caseState(c));
    expect(explain(s)).toHaveLength(tests.length);
    expect(readFileSync(new URL(`../../../spec/flavours/${specHref(c.spec).split("/").pop()}`, import.meta.url), "utf8")).not.toBe("");
  });
});

it("the recordings are of the engines the models are built from", () => {
  for (const id of ["python", "go", "java"] as const) expect(recordings.engines[id]).toBe(engine(id).engine);
});
