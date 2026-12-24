# Web app benchmark (UI2)

From `bench/results/web.json` and `bench/results/lighthouse.json`; rerun with the commands in
[bench/web/README.md](../web/README.md).

## One analysis in WebAssembly

The 85 patterns of `bench/web/corpus.json` (common validation regexes and the ReDoS corpus),
written for Python, full match, one test string, four engines, on chromium 159.0.8154.113. The time is
what the page reports: every WebAssembly call of one analysis added up (a prediction per engine,
then each engine compared with JavaScript over all strings). It leaves out the 400 ms pause after
typing, loading the module, and JavaScript's own run. Measured on the UI2 build; UI3 left the
WebAssembly module and these calls as they were.

| median | p95 | max | target (plan §10) |
|---|---|---|---|
| 5 ms | 8 ms | 27 ms | median < 50 ms, p95 < 500 ms |

The P7 app's figures (median 12 ms) measured something else: five engines, compared but not run
on a test string.

## Lighthouse (mobile)

| performance | accessibility | best practices | SEO |
|---|---|---|---|
| 95 | 100 | 100 | 100 |

first-contentful-paint 2.4 s, largest-contentful-paint 2.4 s, total-blocking-time 0 ms, cumulative-layout-shift 0, speed-index 2.4 s. Performance was 99 in the P7 app: the stylesheets now
block the first paint, which is left for the polish phase.
