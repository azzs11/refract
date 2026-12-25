// Times the examples of src/lib/stress/examples.ts on the pinned engines (oracle/*/Dockerfile) with
// `refract redos` and writes src/lib/recorded/curves.json. Needs Docker, `cargo build --release -p
// refract-cli` and, to record, `npm run wasm`.
//
//   node scripts/record-curves.mjs          record
//   node scripts/record-curves.mjs --check  time the recorded curves again and fail if one has another
//                                           class (CI); stress.test.ts checks that none is missing
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { promisify } from "node:util";
import { createServer } from "vite";

const FILE = new URL("../src/lib/recorded/curves.json", import.meta.url);
const REFRACT = new URL("../../target/release/refract", import.meta.url).pathname;
const ENGINES = ["js", "python", "go", "java", "rust"];
const run = promisify(execFile);

/** What `refract redos` says about one pattern on one engine. */
async function time(engine, operation, pattern, attack) {
  const args = ["redos", "-f", engine, "--engines", engine, "--op", operation, "--timeout", "2", "--max-length", "50000", "--json"];
  // An engine without an attack of its own gets that of another; it is expected to stay linear.
  if (attack) args.push("--attack", JSON.stringify(attack));
  const { stdout } = await run(REFRACT, [...args, pattern], { env: { ...process.env, REFRACT_ORACLE: "docker" }, maxBuffer: 1 << 26 }).catch((e) => {
    // 1 and 3 are verdicts, not failures.
    if ((e.code === 1 || e.code === 3) && e.stdout) return e;
    throw e;
  });
  return JSON.parse(stdout).engines[0];
}

/** How engines.ts writes what the runner reports. */
const VERSION = { js: (v) => `V8 ${v.split(".").slice(0, 2).join(".")}`, python: (v) => `CPython ${v}`, go: (v) => v.replace(/^go/, "Go "), java: (v) => `JDK ${v}`, rust: (v) => `regex ${v.split(" ")[0]}` };
/** A busy computer can bend a curve, so one of another class than predicted is timed again. */
const TRIES = 3;

/** `job`: { engine, op, pattern, attack, own }. The curve, which is of the predicted class. */
async function record(job, versions) {
  let r;
  for (let i = 0; i < TRIES; i++) {
    r = await time(job.engine, job.op, job.pattern, job.own ? null : job.attack);
    if (r.points.length === 0) throw new Error(`${job.engine} ${job.pattern}: ${r.status}`);
    if (r.status === "confirmed") break;
  }
  if (r.status !== "confirmed") throw new Error(`${job.engine} ${job.pattern}: predicted ${r.predicted}, measured ${r.measured}`);
  if (job.own && JSON.stringify(r.attack) !== JSON.stringify(job.attack)) throw new Error(`${job.engine} ${job.pattern}: the attack is now ${JSON.stringify(r.attack)}`);
  versions[job.engine] = VERSION[job.engine](r.engine_version.replace(/^\S+ /, ""));
  const points = r.points.map((p) => ({ n: p.n, len: p.length, secs: Number(p.seconds.toPrecision(3)), timedOut: p.timed_out }));
  return { attack: job.attack, own: job.own, additive: job.own && r.predicted === "exponential", points, outOfStackAt: r.out_of_stack_at };
}

/** Every job in its order. An engine is one process, and five at a time do not slow each other down. */
async function recordAll(jobs) {
  const versions = {};
  const curves = new Map();
  await Promise.all(ENGINES.map(async (engine) => {
    for (const j of jobs.filter((x) => x.engine === engine)) curves.set(j, await record(j, versions));
  }));
  return { curves: jobs.map((j) => curves.get(j)), versions };
}

/** The examples on every engine, each with the attack that the page would show. */
async function examples() {
  const vite = await createServer({ server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true }, appType: "custom", logLevel: "error" });
  try {
    const { EXAMPLES, exampleState } = await vite.ssrLoadModule("/src/lib/stress/examples.ts");
    const { patternFor } = await vite.ssrLoadModule("/src/lib/core/patterns.ts");
    const { attackFor } = await vite.ssrLoadModule("/src/lib/stress/predict.ts");
    const core = await import("../src/wasm/refract_wasm.js");
    core.initSync({ module: readFileSync(new URL("../src/wasm/refract_wasm_bg.wasm", import.meta.url)) });
    return EXAMPLES.flatMap((x) => {
      const s = exampleState(x);
      const predictions = Object.fromEntries(ENGINES.map((e) => {
        const r = JSON.parse(core.redos(e, patternFor(s, e).text, s.operation));
        if (!r.ok) throw new Error(`${e} ${x.regex}: ${r.error.message}`);
        return [e, r];
      }));
      return ENGINES.flatMap((engine) => {
        const attack = attackFor(engine, s.flavour, predictions);
        return attack ? [{ engine, op: s.operation, pattern: patternFor(s, engine).text, attack, own: predictions[engine].attack !== null }] : [];
      });
    });
  } finally {
    await vite.close();
  }
}

if (process.argv.includes("--check")) {
  const old = JSON.parse(readFileSync(FILE, "utf8"));
  const jobs = old.entries.map(([engine, op, pattern, { attack, own }]) => ({ engine, op, pattern, attack, own }));
  const { versions } = await recordAll(jobs);
  for (const e of ENGINES) if (old.engines[e] !== versions[e]) throw new Error(`recorded on ${old.engines[e]}, but this is ${versions[e]}`);
  console.log(`${jobs.length} curves timed again, all of the predicted class.`);
} else {
  const jobs = await examples();
  const { curves, versions } = await recordAll(jobs);
  const entries = jobs.map((j, i) => JSON.stringify([j.engine, j.op, j.pattern, curves[i]]));
  const engines = Object.fromEntries(ENGINES.map((e) => [e, versions[e]]));
  writeFileSync(FILE, `{\n"computer": ${JSON.stringify(`${cpus()[0].model}, in Docker`)},\n"engines": ${JSON.stringify(engines)},\n"entries": [\n${entries.join(",\n")}\n]\n}\n`);
  console.log(`${jobs.length} curves: ${Object.values(engines).join(", ")}`);
}
