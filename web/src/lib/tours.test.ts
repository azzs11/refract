// What a tour says the engines do, held against the recordings and V8 (Node's RegExp).
import { describe, expect, it } from "vitest";
import { runLive } from "./core/live";
import { patternFor } from "./core/patterns";
import { runs } from "./prose";
import { recordedRuns } from "./recorded";
import { normalize, sameState, type BenchState } from "./state/schema";
import { TOURS } from "./tours";
import type { Flavour } from "./types";

const recorded = await recordedRuns();

/** The engines that match the first test string. */
function matching(s: BenchState): Flavour[] {
  const js = runLive({ regex: s.regex, flags: s.flags, operation: s.operation, tests: s.tests });
  if (js.status !== "done") throw new Error(`V8: ${js.status}`);
  const others = (["python", "go", "java"] as const).filter((id) => {
    const r = recorded.find(id, s.operation, patternFor(s, id).text, s.tests);
    if (!r || !("tests" in r)) throw new Error(`${id} has no recording for ${s.regex}: run npm run record`);
    return r.tests[0]!.matched;
  });
  return [...(js.tests[0]!.matched ? (["js"] as const) : []), ...others];
}

describe.each(TOURS)("$title", (tour) => {
  it.each(tour.steps.map((s, i) => [i + 1, s] as const))("step %i says what the engines do", (_, step) => {
    for (const scene of [step, step.tryIt]) {
      expect(normalize(scene.state)).toEqual(scene.state);
      expect(scene.state.tests).toHaveLength(1);
      expect(matching(scene.state)).toEqual(scene.matches);
    }
    expect(sameState(step.state, step.tryIt.state), "the change to try is a change").toBe(false);
  });
  it.each(tour.steps.map((s, i) => [i + 1, s] as const))("step %i is one to three sentences", (_, { text }) => {
    const words = runs(text).map((r) => (r.kind === "code" ? "code" : r.text)).join("");
    expect(words).toMatch(/\.$/);
    expect(words.match(/[.:?](?= [A-Z]|$)/g)!.length).toBeLessThanOrEqual(3);
  });
});
