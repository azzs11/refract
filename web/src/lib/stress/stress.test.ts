// The Stress page without a browser: the real core, a scripted clock, and the recorded curves.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../../wasm/refract_wasm.js";
import type { Attack, Growth, Point, Prediction, Reply } from "../core/api";
import { flagsFor, patternFor, regexOf } from "../core/patterns";
import { meanTime, timeRegExp, type Timing } from "../core/stopwatch";
import { SHIPPED, engine } from "../engines";
import { RecordedCurves, type Curves } from "../recorded/curves";
import raw from "../recorded/curves.json";
import type { Flavour } from "../types";
import { draw, nearest, type Series } from "./chart";
import { EXAMPLES, exampleOf, exampleState } from "./examples";
import { isAdditive, judge, measure } from "./measure";
import { attackFor, build, lengthOf } from "./predict";
import type { Row } from "./stress.svelte";
import { command, growthName, headline, longest, measuredWords, repeats, seconds, shownAttack, verdict } from "./view";

const ENGINES = SHIPPED.map((e) => e.id as Flavour);
const curves = raw as unknown as Curves;
beforeAll(() => {
  wasm.initSync({ module: readFileSync(new URL("../../wasm/refract_wasm_bg.wasm", import.meta.url)) });
});

const reply = <T,>(text: string) => ({ value: JSON.parse(text) as Reply<T>, ms: 0 });
const core = {
  curvePlan: async (a: Attack, additive: boolean, max: number) => reply<{ ns: number[]; stop: number }>(wasm.curve_plan(JSON.stringify(a), String(additive), String(max))),
  curveClass: async (p: Point[], additive: boolean, g: Growth) => reply<never>(wasm.curve_class(JSON.stringify(p), String(additive), JSON.stringify(g))),
} as unknown as Parameters<typeof judge>[0];
function predict(e: Flavour, s: Parameters<typeof patternFor>[0] & { operation: string }): Prediction {
  const r = JSON.parse(wasm.redos(e, patternFor(s, e).text, s.operation)) as Reply<Prediction>;
  if (!r.ok) throw new Error(r.error.message);
  return r;
}
const row = (id: Flavour, growth: Growth | null, attack: Attack | null = null): Row => ({
  engine: id,
  prediction: growth && { growth, ambiguity: growth, reason: "r", automaton: null, unambiguous: false, span: null, attack },
  error: growth ? null : { kind: "syntax", message: "no" },
  attack, curve: null, running: null, problem: null,
});
const LINEAR: Growth = { class: "linear" };
const EXPONENTIAL: Growth = { class: "exponential" };
const square: Growth = { class: "polynomial", degree: 2 };

describe("examples", () => {
  it.each(EXAMPLES.map((x) => [x.title, x] as const))("%s: slow where it says, on the model and on the engines", async (_, x) => {
    const s = exampleState(x);
    expect(exampleOf(s)).toBe(x);
    const predictions = Object.fromEntries(ENGINES.map((e) => [e, predict(e, s)])) as Record<Flavour, Prediction>;
    expect(ENGINES.filter((e) => predictions[e].growth.class !== "linear")).toEqual(ENGINES.filter((e) => x.slow.includes(e) || x.optimised?.includes(e)));
    for (const e of ENGINES) {
      const attack = attackFor(e, s.flavour, predictions);
      const known = attack && new RecordedCurves(curves).find(e, s.operation, patternFor(s, e).text, attack);
      expect(known !== null, `${e} has a curve`).toBe(x.slow.length > 0);
      if (!known) continue;
      const { growth } = predictions[e];
      expect(known.additive).toBe(isAdditive(growth));
      const c = await judge(core, growth, known, known.additive, true);
      const optimised = x.optimised?.includes(e) ?? false;
      expect(known.optimised ?? false).toBe(optimised);
      expect([c.confirms, c.slower], `${e}: ${measuredWords(c.measured)}`).toEqual([!optimised, false]);
      if (optimised) expect(verdict(c)).toBe("Not confirmed: linear. This engine is faster here than the model says.");
      expect(c.evidence).toEqual({ level: "recorded", label: `Recorded on ${engine(e).engine}` });
    }
  });
  it("has no curve that no example uses", () => {
    expect(curves.entries).toHaveLength(EXAMPLES.filter((x) => x.slow.length > 0).length * ENGINES.length);
  });
  it("gives a rewrite that goes back into the field", () => {
    const s = exampleState(EXAMPLES.find((x) => x.title === "Words with optional spaces")!);
    for (const flavour of ["js", "python"] as const) {
      const p = patternFor({ ...s, flavour, flags: "i" }, flavour);
      const r = JSON.parse(wasm.make_safe(flavour, p.text, s.operation)) as { rewrite: { pattern: string } };
      const regex = regexOf(p, r.rewrite.pattern);
      expect(patternFor({ flavour, flags: "i", regex }, flavour).text).toBe(r.rewrite.pattern);
      expect(regex).not.toMatch(/^\/|\(\?i\)/);
    }
  });
});

describe("measure", () => {
  const attack: Attack = { prefix: "", pumps: ["a"], suffix: "!" };
  const clock = (secs: (n: number) => number, budget = 2) => async (input: string) => {
    const t = secs(input.length - 1);
    return { version: "Test 1", timing: (t > budget ? { status: "stopped", secs: budget } : { status: "done", secs: t }) as Timing };
  };
  it("stops at the budget and recognises the curve", async () => {
    const seen: number[] = [];
    const c = await measure(core, EXPONENTIAL, attack, clock((n) => 1e-7 * 2 ** n), (points) => seen.push(points.length));
    expect(c.measured.class).toBe("exponential");
    expect(c.measured.rate).toBeCloseTo(2, 1);
    expect(c.confirms).toBe(true);
    expect(c.evidence.label).toBe("Confirmed live");
    expect(c.points.length).toBeLessThan(25);
    expect(seen).toEqual(seen.map((_, i) => i));
  });
  it("tries no text of more than 50,000 characters", async () => {
    const c = await measure(core, LINEAR, attack, clock((n) => 1e-8 * n), () => undefined);
    expect(c.confirms).toBe(true);
    expect(Math.max(...c.points.map((p) => p.len))).toBeLessThanOrEqual(50_000);
    expect(Math.max(...c.points.map((p) => p.len))).toBeGreaterThan(40_000);
  });
  it("does not confirm what it did not see", async () => {
    const slower = await measure(core, LINEAR, attack, clock((n) => 1e-8 * n * n), () => undefined);
    expect([slower.confirms, slower.slower, slower.evidence.label]).toEqual([false, true, "Ran live"]);
    expect(verdict(slower)).toMatch(/^Slower than predicted: grows with n to the power of 2\.0\.$/);
    const faster = await measure(core, square, attack, clock((n) => 1e-8 * n), () => undefined);
    expect([faster.confirms, faster.slower]).toEqual([false, false]);
    expect(verdict(faster)).toMatch(/^Not confirmed: linear\./);
  });
  it("ends where the engine runs out of stack, and passes on a refusal", async () => {
    const c = await measure(core, LINEAR, attack, async (input) => ({ version: "T", timing: input.length > 1000 ? { status: "out-of-stack" } : { status: "done", secs: 1e-8 * input.length } }), () => undefined);
    expect(c.outOfStackAt).toBeGreaterThan(1000);
    expect(longest(c)).toMatch(/ran out of stack/);
    await expect(measure(core, LINEAR, attack, async () => ({ version: "T", timing: { status: "rejected", message: "bad" } }), () => undefined)).rejects.toThrow("bad");
  });
});

describe("stopwatch", () => {
  it("repeats short runs and gives the time of one", () => {
    const runs: number[] = [];
    expect(meanTime((n) => { runs.push(n); return n * 1e-3; })).toBeCloseTo(1e-3);
    expect(runs).toEqual([1, 12]);
    expect(meanTime(() => 0)).toBe(0);
  });
  it("times each operation and refuses what does not compile", () => {
    for (const operation of ["full", "search", "start"] as const) {
      expect(timeRegExp({ regex: "a+", flags: "m", operation, input: "aaa" }).status).toBe("done");
    }
    expect(timeRegExp({ regex: "a\\", flags: "", operation: "full", input: "" }).status).toBe("rejected");
  });
});

describe("chart", () => {
  const p = (n: number, secs: number, timedOut = false): Point => ({ n, len: n, secs, timedOut });
  const size = { width: 700, height: 360 };
  const series: Series[] = [
    { engine: "js", points: [p(4, 1e-6), p(8, 1e-3), p(12, 2, true)] },
    { engine: "go", points: [p(4, 0), p(4000, 1e-4)] },
  ];
  it.each([[true, true], [true, false], [false, true], [false, false]])("keeps every point inside (log x %s, log y %s)", (logX, logY) => {
    const d = draw(series, size, { logX, logY }, 2);
    for (const q of d.lines.flatMap((l) => l.points)) {
      expect(q.x).toBeGreaterThanOrEqual(d.plot.left);
      expect(q.x).toBeLessThanOrEqual(d.plot.right);
      expect(q.y).toBeGreaterThanOrEqual(d.plot.top);
      expect(q.y).toBeLessThanOrEqual(d.plot.bottom);
    }
    for (const ticks of [d.x, d.y]) {
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      expect(new Set(ticks.map((t) => t.label)).size).toBe(ticks.length);
    }
    expect(d.budget).not.toBeNull();
  });
  it("has axes without a curve, with one point and on a phone", () => {
    for (const one of [[], [{ engine: "js" as const, points: [p(1, 0)] }]]) {
      const d = draw(one, { width: 280, height: 360 }, { logX: true, logY: true }, 2);
      expect(d.x.length).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(d)).not.toMatch(/null,"x"|NaN|Infinity/);
    }
  });
  it("shows the budget only when a run came near it", () => {
    expect(draw(series.slice(1), size, { logX: true, logY: true }, 2).budget).toBeNull();
  });
  it("leaves out a name that would cover another", () => {
    const same = [p(4, 1e-6), p(4000, 1e-3)];
    expect(draw([{ engine: "js", points: same }, { engine: "go", points: same }], size, { logX: true, logY: true }, 2).names).toHaveLength(0);
    expect(draw(series, size, { logX: true, logY: true }, 2).names.map((n) => n.engine)).toContain("go");
  });
  it("finds the point next to the pointer", () => {
    const d = draw(series, size, { logX: true, logY: true }, 2);
    const q = d.lines[0]!.points[1]!;
    expect(nearest(d, q.x + 3, q.y - 3)).toBe(q);
    expect(nearest(d, -500, -500)).toBeNull();
  });
});

describe("words", () => {
  it("sums the engines up, worst first", () => {
    expect(headline([row("js", EXPONENTIAL), row("python", EXPONENTIAL), row("go", LINEAR), row("java", square)])).toBe(
      "JavaScript and Python re: every few characters more can double the time. Java: the time can grow with n². Go (RE2): no slow text found.");
    expect(headline([row("js", LINEAR), row("go", LINEAR)])).toBe("No text was found that makes this regex slow in JavaScript and Go (RE2).");
    expect(headline([row("js", null), row("go", null)])).toBe("No engine accepts this regex.");
    expect(headline([row("js", square), row("go", null)])).toMatch(/Go \(RE2\) rejects the regex\.$/);
    expect(growthName({ class: "polynomial", degree: 12 })).toBe("Polynomial, n¹²");
  });
  it("writes times and lengths", () => {
    expect([1.234, 0.0123, 4e-6].map((s) => seconds(s))).toEqual(["1.2 s", "12 ms", "4 µs"]);
  });
  it("shows the attack of the flavour the regex is written for", () => {
    const [a, b] = [{ prefix: "", pumps: ["a"], suffix: "!" }, { prefix: "", pumps: ["b"], suffix: "!" }];
    const rows = [row("js", EXPONENTIAL, a), row("python", square, b), row("go", LINEAR)];
    expect(shownAttack(rows, "python")).toEqual({ attack: b, engine: "python" });
    expect(shownAttack(rows, "go")).toEqual({ attack: a, engine: "js" });
    expect(repeats(rows[0], a)).toBe(30);
    expect(repeats(rows[1], b)).toBe(10_000);
    expect(build({ prefix: "x", pumps: ["ab", "c"], suffix: "!" }, 2)).toBe("xababcc!");
    expect(lengthOf("😀!")).toBe(2);
  });
  it("quotes the command for a shell", () => {
    expect(command({ flavour: "python", operation: "search" }, "a'b$")).toBe("refract redos -f python --op search -- 'a'\\''b$'");
    expect(command({ flavour: "js", operation: "start" }, "/a/")).toBeNull();
  });
  it("only gives JavaScript the flags it has", () => {
    expect(flagsFor({ flavour: "python", flags: "ix" }, "js")).toBe("i");
  });
});
