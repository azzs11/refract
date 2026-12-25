// Runs the pinned engines (oracle/*/Dockerfile) on a fixed set of regexes and writes
// src/lib/recorded/recordings.json and support.json. Needs Docker, `cargo build --release -p
// refract-rust-runner` and, to record, `npm run wasm`.
//
//   node scripts/record.mjs          record
//   node scripts/record.mjs --check  replay the files and fail if an engine answers otherwise (CI)
//
// recordings.json: the examples of src/lib/cases.ts, the steps of src/lib/tours and the regexes
// of bench/web/corpus.json, for every operation, on their test strings and on a shortest string
// that separates each pair of engines. support.json: every construct of spec/constructs.json in
// every engine, V8 included.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const FILE = new URL("../src/lib/recorded/recordings.json", import.meta.url);
const SUPPORT = new URL("../src/lib/recorded/support.json", import.meta.url);
const ENGINES = ["python", "go", "java", "pcre2", "rust"];
const OPERATIONS = ["search", "full", "start"];
/** How engines.ts writes what the runner reports. */
const VERSION = { js: (v) => `V8 ${v.split(".").slice(0, 2).join(".")}`, python: (v) => `CPython ${v}`, go: (v) => v.replace(/^go/, "Go "), java: (v) => `JDK ${v}`, pcre2: (v) => `PCRE2 ${v}`, rust: (v) => `regex ${v}` };

/** The command that runs an engine. Rust's is a crate, so it needs no image. */
const COMMAND = (engine) => engine === "rust" ? [fileURLToPath(new URL("../../target/release/rust-runner", import.meta.url)), []] : ["docker", ["run", "-i", "--rm", `refract-oracle-${engine === "js" ? "node" : engine}`]];

/** Asks one engine everything in one go. */
function ask(engine, requests) {
  const lines = [{ op: "version" }, ...requests].map((r, id) => JSON.stringify({ id, ...r }));
  const run = spawnSync(...COMMAND(engine), { input: `${lines.join("\n")}\n`, encoding: "utf8", maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error(`${engine}: ${run.stderr || run.error}`);
  const [version, ...replies] = run.stdout.trim().split("\n").map((l) => JSON.parse(l));
  if (replies.length !== requests.length) throw new Error(`${engine}: ${replies.length} replies to ${requests.length} requests`);
  const broken = replies.find((r, i) => r.id !== i + 1);
  if (broken) throw new Error(`${engine}: ${broken.error}`);
  return { version: VERSION[engine](version.version), replies };
}

/** Runs [engine, op, pattern, tests] jobs and returns them as recordings. */
function record(jobs) {
  const engines = {};
  const entries = [];
  for (const engine of ENGINES) {
    const mine = jobs.filter((j) => j[0] === engine);
    const { version, replies } = ask(engine, mine.map(([, mode, pattern, inputs]) => ({ op: "match", mode, pattern, inputs })));
    engines[engine] = version;
    mine.forEach(([, op, pattern, tests], i) => {
      const r = replies[i];
      const outcome = ({ span, groups, raw }) => ({ matched: span !== null, ...(span && { span }), ...(groups?.length && { groups }), raw });
      entries.push([engine, op, pattern, r.ok ? { tests: Object.fromEntries(tests.map((t, k) => [t, outcome(r.matches[k])])) } : { error: r.error }]);
    });
  }
  return { engines, entries };
}

/** Asks every engine about every construct: [engine, flags, regex, answer per string or null if rejected]. */
function recordSupport() {
  const constructs = JSON.parse(readFileSync(new URL("../../spec/constructs.json", import.meta.url), "utf8"));
  const engines = {};
  const entries = [];
  for (const engine of ["js", ...ENGINES]) {
    const mine = constructs.flatMap(({ regex, matches, rejects, flag }) => ["", ...(flag?.[engine] ? [flag[engine]] : [])].map((flags) => ({ pattern: regex, flags, inputs: [...matches, ...rejects] })));
    const { version, replies } = ask(engine, mine.map((m) => ({ op: "search", ...m })));
    engines[engine] = version;
    mine.forEach((m, i) => entries.push([engine, m.flags, m.pattern, replies[i].ok ? replies[i].results : null]));
  }
  return { engines, entries };
}

/** One entry per line, so that a change to one reads as a change to one. */
const format = (r) => `{\n"engines": ${JSON.stringify(r.engines)},\n"entries": [\n${r.entries.map((e) => JSON.stringify(e)).join(",\n")}\n]\n}\n`;

async function plan() {
  const vite = await createServer({ server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true }, appType: "custom", logLevel: "error" });
  try {
    const { CASES, caseState } = await vite.ssrLoadModule("/src/lib/cases.ts");
    const { TOURS } = await vite.ssrLoadModule("/src/lib/tours/index.ts");
    const { patternFor } = await vite.ssrLoadModule("/src/lib/core/patterns.ts");
    const core = await import("../src/wasm/refract_wasm.js");
    core.initSync({ module: readFileSync(new URL("../src/wasm/refract_wasm_bg.wasm", import.meta.url)) });
    const corpus = JSON.parse(readFileSync(new URL("../../bench/web/corpus.json", import.meta.url), "utf8")).patterns;
    const sources = [...CASES.map(caseState), ...TOURS.flatMap((t) => t.steps.flatMap((x) => [x.state, x.tryIt.state])), ...corpus.map((regex) => ({ flavour: "python", regex, flags: "", tests: [] }))];
    const jobs = new Map();
    for (const s of sources) {
      const patterns = ["js", ...ENGINES].map((f) => patternFor(s, f));
      for (const op of OPERATIONS) {
        const tests = new Set(s.tests);
        for (const a of patterns) for (const b of patterns) {
          if (a === b) continue;
          const r = JSON.parse(core.relate(a.flavour, a.text, b.flavour, b.text, op));
          if (r.relation === "differs") tests.add(r.witness);
        }
        for (const p of patterns.slice(1)) {
          const key = JSON.stringify([p.flavour, op, p.text]);
          const old = jobs.get(key)?.[3] ?? [];
          jobs.set(key, [p.flavour, op, p.text, [...new Set([...old, ...tests])]]);
        }
      }
    }
    // The models must agree with what the engines did.
    const agree = (recordings) => recordings.entries.flatMap(([engine, op, pattern, r]) => {
      const tests = "error" in r ? [] : Object.keys(r.tests);
      const model = JSON.parse(core.predict(engine, pattern, op, JSON.stringify(tests)));
      // The model may have no answer ("unsupported", "budget"); rejecting is an answer.
      const rejects = !model.ok && model.error.kind === "syntax";
      if (rejects !== "error" in r) return [`${engine} ${pattern}: ${rejects ? "only the model" : "only the engine"} rejects it`];
      if (!model.ok) return [];
      return tests.flatMap((t, i) => (r.tests[t].matched === model.matches[i] ? [] : [`${engine} ${op} ${pattern} on ${JSON.stringify(t)}`]));
    });
    return { jobs: [...jobs.values()], agree };
  } finally {
    await vite.close();
  }
}

/** Fails if a file is not what the engines answer now. */
function same(file, now) {
  const old = readFileSync(file, "utf8");
  if (now === old) return;
  const before = new Set(old.split("\n"));
  console.error(`The engines no longer answer as recorded:\n${now.split("\n").filter((l) => !before.has(l)).slice(0, 10).join("\n")}`);
  process.exit(1);
}

if (process.argv.includes("--check")) {
  const jobs = JSON.parse(readFileSync(FILE, "utf8")).entries.map(([engine, op, pattern, r]) => [engine, op, pattern, Object.keys(r.tests ?? {})]);
  same(FILE, format(record(jobs)));
  const support = recordSupport();
  same(SUPPORT, format(support));
  console.log(`${jobs.length + support.entries.length} recordings replayed, all the same.`);
} else {
  const { jobs, agree } = await plan();
  const recordings = record(jobs);
  const wrong = agree(recordings);
  if (wrong.length > 0) {
    console.error(`The models contradict the engines:\n${wrong.join("\n")}`);
    process.exit(1);
  }
  const text = format(recordings);
  writeFileSync(FILE, text);
  writeFileSync(SUPPORT, format(recordSupport()));
  console.log(`${jobs.length} recordings, ${Math.round(text.length / 1024)} KB: ${Object.values(recordings.engines).join(", ")}`);
}
