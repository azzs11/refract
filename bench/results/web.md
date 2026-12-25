# Web app benchmark (UI5)

From `bench/results/web.json` and `bench/results/lighthouse.json`; rerun with the commands in
[bench/web/README.md](../web/README.md).

## One analysis in WebAssembly

The 85 patterns of `bench/web/corpus.json` (common validation regexes and the ReDoS corpus),
written for Python, full match, one test string, four engines, on chromium 159.0.8154.113. The time is
what the page reports: every WebAssembly call of one analysis added up (a prediction per engine,
then each engine compared with JavaScript over all strings). It leaves out the 400 ms pause after
typing, loading the module, and JavaScript's own run. Two other cores of the laptop were busy, which
costs about half the speed: the UI2 build took 5 ms on the idle machine. The UI3 build, measured in
turn with this one, took 11 ms; the difference is the second automaton construction, which since
UI4 repeats the proofs of patterns with `^` too.

| median | p95 | max | target (plan §10) |
|---|---|---|---|
| 12 ms | 17 ms | 47 ms | median < 50 ms, p95 < 500 ms |

These are the figures of the UI4 build. UI5 does not change the analysis; measured in turn, the two
builds were within 1 ms of each other.

The P7 app's figures (median 12 ms) measured something else: five engines, compared but not run
on a test string.

## Lighthouse (mobile)

| page | performance | accessibility | best practices | SEO | first paint | largest paint | blocking | layout shift | speed index |
|---|---|---|---|---|---|---|---|---|---|
| Bench | 94 | 100 | 100 | 100 | 2.5 s | 2.6 s | 0 ms | 0 | 2.5 s |
| Lens | 94 | 100 | 100 | 100 | 2.5 s | 2.6 s | 0 ms | 0.016 | 2.5 s |
| Learn | 95 | 100 | 100 | 100 | 2.3 s | 2.4 s | 0 ms | 0 | 2.3 s |
| The tour | 93 | 100 | 100 | 100 | 2.5 s | 2.6 s | 0 ms | 0.045 | 2.5 s |
| Engines | 96 | 100 | 100 | 100 | 2.3 s | 2.3 s | 0 ms | 0.014 | 2.3 s |
| About | 95 | 100 | 100 | 100 | 2.2 s | 2.4 s | 0 ms | 0.001 | 2.2 s |

On the same busy machine. Performance was 99 in the P7 app. Since UI5 the styles are part of each
page and small scripts are merged, so that the first paint waits for fewer requests; the rest is
left for the polish phase. The Lens loads the layout engine (ELK) after that, in a worker.
