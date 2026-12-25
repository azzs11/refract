// The words of the Stress page: pure functions of what is known.
import type { Attack, Growth, Measured, Prediction } from "../core/api";
import { engine } from "../engines";
import type { Flavour } from "../types";
import type { Curve } from "./measure";
import type { Row } from "./stress.svelte";

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const power = (n: number) => `n${[...String(n)].map((d) => SUPERSCRIPT[Number(d)]).join("")}`;

export function growthName(g: Growth): string {
  if (g.class === "polynomial") return `Polynomial, ${power(g.degree)}`;
  return g.class === "linear" ? "Linear" : "Exponential";
}

const LIST = new Intl.ListFormat("en", { type: "conjunction" });
export const names = (ids: Flavour[]) => LIST.format(ids.map((id) => engine(id).name));

const severity = (g: Growth) => (g.class === "linear" ? 0 : g.class === "polynomial" ? g.degree : Infinity);

/** The page in one or two sentences. */
export function headline(rows: Row[]): string {
  const known = rows.flatMap((r) => (r.prediction ? [{ engine: r.engine, growth: r.prediction.growth }] : []));
  const rejected = rows.filter((r) => r.error?.kind === "syntax").map((r) => r.engine);
  const parts: string[] = [];
  if (known.length === 0) return rejected.length === rows.length ? "No engine accepts this regex." : "There is no prediction for this regex.";
  const slow = known.filter((x) => x.growth.class !== "linear").sort((a, b) => severity(b.growth) - severity(a.growth));
  if (slow.length === 0) parts.push(`No text was found that makes this regex slow in ${names(known.map((x) => x.engine))}.`);
  const classes = [...new Set(slow.map((x) => growthName(x.growth)))];
  for (const c of classes) {
    const ids = slow.filter((x) => growthName(x.growth) === c).map((x) => x.engine);
    const how = c === "Exponential" ? "every few characters more can double the time" : `the time can grow with ${c.replace("Polynomial, ", "")}`;
    parts.push(`${names(ids)}: ${how}.`);
  }
  const fast = known.filter((x) => x.growth.class === "linear").map((x) => x.engine);
  if (slow.length > 0 && fast.length > 0) parts.push(`${names(fast)}: no slow text found.`);
  if (rejected.length > 0) parts.push(`${names(rejected)} ${rejected.length === 1 ? "rejects" : "reject"} the regex.`);
  return parts.join(" ");
}

/** Why an engine is predicted to be as fast or slow as it is. */
export function because(p: Prediction): string {
  if (p.automaton !== null) return "It never tries anything twice: the time is linear for every regex.";
  const { reason } = p;
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
}

export function measuredWords(m: Measured): string {
  if (m.class === "linear") return "linear";
  if (m.rate === null) return `${m.class}: it was stopped before the rate could be told`;
  return m.class === "polynomial" ? `grows with n to the power of ${m.rate.toFixed(1)}` : `${m.rate.toFixed(1)} times as long with every repeat`;
}

export function verdict(c: Curve): string {
  const what = measuredWords(c.measured);
  if (c.confirms) return `Measured as predicted: ${what}.`;
  return c.slower ? `Slower than predicted: ${what}.` : `Not confirmed: ${what}. This engine is faster here than the model says.`;
}

export function seconds(s: number, digits = 2): string {
  const [value, unit] = s >= 1 ? [s, "s"] : s >= 1e-3 ? [s * 1e3, "ms"] : [s * 1e6, "µs"];
  return `${Number(value.toPrecision(digits)).toLocaleString("en")} ${unit}`;
}
export const characters = (n: number) => `${n.toLocaleString("en")} character${n === 1 ? "" : "s"}`;

/** The longest run of a curve, e.g. "30 characters took 1.2 s". */
export function longest(c: Pick<Curve, "points" | "outOfStackAt">): string {
  const last = c.points.at(-1);
  const took = last ? (last.timedOut ? `Stopped after ${seconds(last.secs)} at ${characters(last.len)}.` : `${characters(last.len)} took ${seconds(last.secs)}.`) : "";
  const stack = c.outOfStackAt === null ? "" : `At ${characters(c.outOfStackAt)} the engine ran out of stack and threw an error instead of answering.`;
  return [took, stack].filter(Boolean).join(" ");
}

/** The attack that is shown: the source flavour's, or the first there is. */
export function shownAttack(rows: Row[], source: Flavour): { attack: Attack; engine: Flavour } | null {
  const own = rows.filter((r) => r.prediction?.attack);
  const r = own.find((x) => x.engine === source) ?? own[0];
  return r?.prediction?.attack ? { attack: r.prediction.attack, engine: r.engine } : null;
}

/** How often to repeat the pumps in the string that is copied: enough to notice, not to hang. */
export function repeats(row: Row | undefined, attack: Attack): number {
  const last = row?.curve?.points.at(-1);
  if (last) return last.n;
  const step = attack.pumps.reduce((a, p) => a + [...p].length, 0) || 1;
  return Math.max(1, Math.floor((row?.prediction?.growth.class === "exponential" ? 30 : 10_000) / step));
}

/** What to run for the engines that do not run in a browser. */
export function command(s: { flavour: Flavour; operation: string }, pattern: string): string | null {
  if (s.operation === "start") return null;
  // In single quotes only the quote itself is special to a shell.
  return `refract redos -f ${s.flavour} --op ${s.operation} -- '${pattern.replaceAll("'", "'\\''")}'`;
}
