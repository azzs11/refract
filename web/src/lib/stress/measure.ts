// Times an attack at growing lengths on one engine, and has the core judge the curve.
import type { Attack, Core, Growth, Measured, Point } from "../core/api";
import type { Timing } from "../core/stopwatch";
import type { Evidence } from "../types";
import { build, lengthOf } from "./predict";

/** The longest input (spec: Stress). */
export const MAX_LENGTH = 50_000;

export interface Curve {
  points: Point[];
  /** The length at which the engine ran out of stack and answered with an error. */
  outOfStackAt: number | null;
  measured: Measured;
  /** The curve has the predicted class. */
  confirms: boolean;
  /** It grows faster than predicted. */
  slower: boolean;
  version: string;
  evidence: Evidence;
}

type Judge = Pick<Core, "curvePlan" | "curveClass">;

const must = <T extends object>(r: { value: ({ ok: true } & T) | { ok: false; error: { message: string } } }): T => {
  if (!r.value.ok) throw new Error(r.value.error.message);
  return r.value;
};

export const isAdditive = (g: Growth) => g.class === "exponential";

/** Judges a finished curve. */
export async function judge(core: Judge, growth: Growth, raw: Pick<Curve, "points" | "outOfStackAt" | "version">, additive: boolean, recorded: boolean): Promise<Curve> {
  const { measured, confirms, slower } = must(await core.curveClass(raw.points, additive, growth));
  const evidence: Evidence = recorded
    ? { level: "recorded", label: `Recorded on ${raw.version}` }
    : { level: "confirmed", label: confirms ? "Confirmed live" : "Ran live" };
  return { ...raw, measured, confirms, slower, evidence };
}

export type Time = (input: string) => Promise<{ timing: Timing; version: string }>;

/** `onpoint`: called before every run with its length, and with the points so far. */
export async function measure(core: Judge, growth: Growth, attack: Attack, time: Time, onpoint: (points: Point[], next: number) => void): Promise<Curve> {
  const additive = isAdditive(growth);
  const { ns, stop } = must(await core.curvePlan(attack, additive, MAX_LENGTH));
  const points: Point[] = [];
  let outOfStackAt: number | null = null;
  let version = "";
  for (const n of ns) {
    const input = build(attack, n);
    const len = lengthOf(input);
    onpoint([...points], len);
    const r = await time(input);
    version = r.version;
    const { timing } = r;
    if (timing.status === "rejected") throw new Error(`the engine rejects the regex: ${timing.message}`);
    if (timing.status === "out-of-stack") {
      outOfStackAt = len;
      break;
    }
    points.push({ n, len, secs: timing.secs, timedOut: timing.status === "stopped" });
    if (timing.status === "stopped" || timing.secs > stop) break;
  }
  return judge(core, growth, { points, outOfStackAt, version }, additive, false);
}
