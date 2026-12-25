// Where everything in the Stress chart goes: pure geometry, drawn by StressChart.svelte.
import { scaleLinear, scaleLog } from "d3-scale";
import { line } from "d3-shape";
import type { Point } from "../core/api";
import type { EngineId } from "../engines";
import { seconds } from "./view";

export interface Series {
  engine: EngineId;
  points: Point[];
}

export interface Placed extends Point {
  engine: EngineId;
  x: number;
  y: number;
}

export interface Tick {
  at: number;
  label: string;
}

export interface Drawing {
  plot: { left: number; right: number; top: number; bottom: number };
  x: Tick[];
  y: Tick[];
  lines: { engine: EngineId; path: string; points: Placed[] }[];
  /** Names at the ends of the lines, where there is room. */
  names: { engine: EngineId; x: number; y: number }[];
  /** The height of the longest time a run may take, when it is in the picture. */
  budget: number | null;
}

export const MARGIN = { left: 56, right: 92, top: 26, bottom: 44 };
/** Clocks in browsers do not resolve less. */
const SHORTEST = 1e-7;
const NAME_HEIGHT = 16;

const powers = (from: number, to: number) => {
  const out: number[] = [];
  for (let k = Math.floor(Math.log10(from)); k <= Math.ceil(Math.log10(to)); k++) out.push(Number(`1e${k}`));
  return out.filter((v) => v >= from && v <= to);
};

export function draw(series: Series[], size: { width: number; height: number }, axes: { logX: boolean; logY: boolean }, budgetSecs: number): Drawing {
  const plot = { left: MARGIN.left, right: Math.max(MARGIN.left + 40, size.width - MARGIN.right), top: MARGIN.top, bottom: size.height - MARGIN.bottom };
  const all = series.flatMap((s) => s.points);
  const time = (p: Point) => Math.max(p.secs, SHORTEST);
  const lengths = all.length > 0 ? all.map((p) => p.len) : [1, 50_000];
  const times = all.length > 0 ? all.map(time) : [1e-6, budgetSecs];
  const [shortest, long] = [Math.min(...lengths), Math.max(...lengths)];
  // One length only would leave the axis without a width.
  const x = (axes.logX ? scaleLog() : scaleLinear()).domain([axes.logX ? Math.max(1, shortest * 0.8) : 0, Math.max(long, shortest * 1.25, 2)]).range([plot.left, plot.right]);
  const most = Math.max(...times);
  const y = (axes.logY ? scaleLog() : scaleLinear()).domain([axes.logY ? Math.min(...times) * 0.7 : 0, most * (axes.logY ? 1.6 : 1.08)]).range([plot.bottom, plot.top]);

  const ticks = (scale: typeof x, log: boolean) => {
    const [from, to] = scale.domain() as [number, number];
    const whole = log ? powers(from, to) : [];
    // Less than two powers of ten say little about a logarithmic axis.
    return whole.length >= 2 ? whole : scale.ticks(5).filter((_, i, a) => !log || a.length <= 6 || i % Math.ceil(a.length / 5) === 0);
  };
  const path = line<Placed>((p) => p.x, (p) => p.y);
  const lines = series.filter((s) => s.points.length > 0).map((s) => {
    const points = s.points.map((p) => ({ ...p, engine: s.engine, x: x(p.len), y: y(time(p)) }));
    return { engine: s.engine, points, path: path(points) ?? "" };
  });
  const names: Drawing["names"] = [];
  for (const l of lines) {
    const end = l.points.at(-1)!;
    // A name that would run into another line or name is left to the list next to the chart.
    const clear = names.every((n) => Math.abs(n.y - end.y) >= NAME_HEIGHT || Math.abs(n.x - end.x) >= MARGIN.right)
      && lines.every((o) => o === l || o.points.every((p) => Math.abs(p.y - end.y) >= NAME_HEIGHT || p.x < end.x - 4 || p.x > end.x + MARGIN.right));
    if (clear) names.push({ engine: l.engine, x: end.x + 12, y: end.y });
  }
  const top = y(budgetSecs);
  return {
    plot,
    x: ticks(x, axes.logX).map((v) => ({ at: x(v), label: v.toLocaleString("en") })),
    y: ticks(y, axes.logY).map((v) => ({ at: y(v), label: v === 0 ? "0" : seconds(v, 4) })),
    lines,
    names,
    budget: most >= budgetSecs && top >= plot.top ? top : null,
  };
}

/** The point next to a place in the picture, if one is near. */
export function nearest(d: Drawing, x: number, y: number, reach = 32): Placed | null {
  let best: { p: Placed; distance: number } | null = null;
  for (const p of d.lines.flatMap((l) => l.points)) {
    const distance = Math.hypot(p.x - x, p.y - y);
    if (distance <= reach && (best === null || distance < best.distance)) best = { p, distance };
  }
  return best?.p ?? null;
}
