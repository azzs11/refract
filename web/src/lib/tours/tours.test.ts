// What a tour says the engines do, held against the recordings and V8 (Node's RegExp).
import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import TourText from "../components/TourText.svelte";
import { runLive } from "../core/live";
import { patternFor } from "../core/patterns";
import { SHIPPED } from "../engines";
import { isRecordedEngine, recordedRuns } from "../recorded";
import { normalize, sameState, type BenchState } from "../state/schema";
import { TOURS } from ".";
import type { Flavour } from "../types";

const recorded = await recordedRuns();

/** The engines that match the first test string. */
function matching(s: BenchState): Flavour[] {
  const js = runLive({ regex: s.regex, flags: s.flags, operation: s.operation, tests: s.tests });
  if (js.status !== "done") throw new Error(`V8: ${js.status}`);
  const others = SHIPPED.map((e) => e.id).filter(isRecordedEngine).filter((id) => {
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
  const words = (at: number) => render(TourText, { props: { tour, at } }).body.replace(/<code>.*?<\/code>/gs, "code").replace(/<!--.*?-->|<[^>]*>/gs, "").trim();
  it.each(tour.steps.map((_, i) => [i + 1]))("step %i is one to three sentences", (n) => {
    expect(words(n - 1)).toMatch(/\.$/);
    expect(words(n - 1).match(/[.:?](?= [A-Z]|$)/g)!.length).toBeLessThanOrEqual(3);
  });
  it("has a text for each step, and no more", () => {
    expect(new Set(tour.steps.map((_, i) => words(i))).size).toBe(tour.steps.length);
    expect(words(tour.steps.length)).toBe("");
  });
});
