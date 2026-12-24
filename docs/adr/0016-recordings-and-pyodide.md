# ADR-0016: Real engines for the web app: recordings, and CPython in the browser

**Status:** accepted (UI3). Refines [ADR-0015](0015-bench-evidence.md).

**Context.** *Differs* needs both engines to have run (ADR-0015), and a browser runs JavaScript
only. The design spec names two more sources: Pyodide for Python, and results recorded by CI for
Go and Java.

**Decision.**

1. **Recordings.** `web/scripts/record.mjs` runs the pinned images of `oracle/` on the examples
   and on the regexes of `bench/web/corpus.json`, for every operation, on their test strings and
   on a shortest string that separates each pair of engines. It refuses to write the file if a
   model contradicts an engine. CI replays the file and fails if an engine answers otherwise.
2. A recording answers only for its exact pattern text, operation and test strings. Nothing is
   inferred from it, and one unrecorded test string makes the lane a prediction again.
3. **Python** is recorded too, so that the page opens on real results without a download. Any
   other regex loads CPython (Pyodide, about 6 MB, served by the site itself) and runs the same
   `oracle/python/runner.py`. A regex that exceeds 2 s ends that worker; the next one starts it
   again.
4. Pyodide's stable release has CPython 3.14, the model is built from 3.15. The lane names the
   version that ran. If it contradicts the model, the page says so and drops every claim about
   other strings, as it does for JavaScript.
5. **Replay.** When the test strings agree but the models differ, the string that separates them
   is run on both engines. *Differs* then stands on that run; if the engines agree on it, the
   prediction is withdrawn.
6. Two engines that match the same text with different groups are *Same* with a note. The proofs
   are about which strings match, not about groups.

**Consequences.** Go and Java stay predictions for regexes that are not recorded; `refract` with
its oracles is the way to confirm those. A new pinned image needs `npm run record`.
