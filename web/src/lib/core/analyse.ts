// One analysis of the Bench state: JavaScript on the browser's own engine, the other engines as
// their models predict, and how each engine relates to the baseline over every string. Results
// are emitted as they arrive. What it needs is passed in, so the tests run without a browser.
import type { EngineId } from "../engines";
import { baselineOf } from "../state/actions";
import type { BenchState } from "../state/schema";
import type { Analysis, EngineResult, Relation, TestOutcome } from "../types";
import type { Core } from "./api";
import { explain } from "./explain";
import type { LiveReply, LiveRequest } from "./live";
import { flagsFor, isFlavour, patternFor } from "./patterns";

export interface Deps {
  core: Pick<Core, "predict" | "relate">;
  live: (r: LiveRequest, signal: AbortSignal) => Promise<LiveReply>;
}

export function pending(s: BenchState): Analysis {
  return { results: s.engines.map((engine) => ({ engine, status: "pending" })), relations: {}, explanations: explain(s) };
}

const failed = (e: unknown) => `The analysis failed: ${e instanceof Error ? e.message : String(e)}`;

/** Why the live outcomes contradict the model of V8, if they do. */
function contradiction(live: LiveReply, model: EngineResult): string | undefined {
  const note = (what: string) => `This browser and the V8 14.6 model disagree on ${what}, so nothing is claimed about other strings`;
  if (live.status === "slow" || model.status === "unavailable") return undefined;
  if ((live.status === "rejected") !== (model.status === "error")) return note("whether the regex is valid");
  if (live.status !== "done" || model.status !== "unconfirmed") return undefined;
  const i = live.tests.findIndex((t, k) => t.matched !== model.tests[k]?.matched);
  return i < 0 ? undefined : note(`test string ${i + 1}`);
}

export async function analyse(s: BenchState, deps: Deps, emit: (a: Analysis) => void, signal: AbortSignal): Promise<void> {
  let a = pending(s);
  const update = (change: Partial<Analysis>) => {
    if (signal.aborted) return;
    a = { ...a, ...change };
    emit(a);
  };
  const setResult = (r: EngineResult) => update({ results: a.results.map((x) => (x.engine === r.engine ? r : x)) });
  const setRelation = (id: EngineId, r: Relation) => update({ relations: { ...a.relations, [id]: r } });
  let ms = 0;

  const predict = async (engine: EngineId): Promise<EngineResult> => {
    if (!isFlavour(engine)) return { engine, status: "unavailable", note: "Not on the Bench yet" };
    try {
      const r = await deps.core.predict(patternFor(s, engine), s.operation, s.tests);
      ms += r.ms;
      if (r.value.ok) {
        const tests: TestOutcome[] = r.value.matches.map((matched) => ({ matched }));
        return { engine, status: "unconfirmed", tests };
      }
      const { kind, message } = r.value.error;
      if (kind === "syntax") return { engine, status: "error", reason: message, predicted: true };
      return { engine, status: "unavailable", note: `No prediction: ${message}` };
    } catch (e) {
      return { engine, status: "unavailable", note: failed(e) };
    }
  };

  /** Runs JavaScript and checks the model of it on the way. Returns the contradiction, if any. */
  const javascript = async (): Promise<string | undefined> => {
    const model = predict("js");
    let reply: LiveReply;
    try {
      reply = await deps.live({ regex: s.regex, flags: flagsFor(s, "js"), operation: s.operation, tests: s.tests }, signal);
    } catch (e) {
      setResult({ engine: "js", status: "unavailable", note: failed(e) });
      return undefined;
    }
    const note = contradiction(reply, await model);
    switch (reply.status) {
      case "done":
        setResult({ engine: "js", status: "done", tests: reply.tests, evidence: { level: "confirmed", label: "Confirmed live" }, note });
        break;
      case "rejected":
        setResult({ engine: "js", status: "error", reason: reply.message });
        break;
      case "slow":
        setResult({ engine: "js", status: "slow", ms: reply.ms, budgetMs: reply.budgetMs });
        break;
    }
    return note;
  };

  const base = baselineOf(s);
  const js = s.engines.includes("js") ? javascript() : Promise.resolve(undefined);
  for (const id of s.engines) if (id !== "js") setResult(await predict(id));
  const note = await js;

  const rejects = (id: EngineId) => a.results.find((r) => r.engine === id)?.status === "error";
  for (const id of s.engines) {
    if (signal.aborted) return;
    if (base === null || id === base || !isFlavour(id) || !isFlavour(base)) continue;
    if (note !== undefined && (id === "js" || base === "js")) {
      setRelation(id, { kind: "unknown", note });
      continue;
    }
    // Rejecting the regex is the whole answer.
    if (rejects(id) || rejects(base)) continue;
    try {
      const r = await deps.core.relate(patternFor(s, base), patternFor(s, id), s.operation);
      ms += r.ms;
      const v = r.value;
      if (!v.ok) setRelation(id, { kind: "unknown", note: `Not compared on every string: ${v.error.message}` });
      else if (v.relation === "same") setRelation(id, { kind: "same", crossChecked: v.cross_checked });
      else if (v.relation === "bounded") setRelation(id, { kind: "bounded", maxLen: v.max_len });
      else setRelation(id, { kind: "differs", witness: v.witness, baselineMatches: v.a_matches });
    } catch (e) {
      setRelation(id, { kind: "unknown", note: failed(e) });
    }
  }
  update({ ms: Math.round(ms) });
}
