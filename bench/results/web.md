# Web app benchmark (six engines)

From `bench/results/web.json` and `bench/results/lighthouse.json`; rerun with the commands in
[bench/web/README.md](../web/README.md).

## One analysis in WebAssembly

The 85 patterns of `bench/web/corpus.json` (common validation regexes and the ReDoS corpus),
written for Python, full match, one test string, six engines, on chromium 159.0.8154.113. The time is
what the page reports: every WebAssembly call of one analysis added up (a prediction per engine,
then each engine compared with JavaScript over all strings). It leaves out the 400 ms pause after
typing, loading the module, and JavaScript's own run.

| median | p95 | max | target (plan §10) |
|---|---|---|---|
| 17 ms | 27 ms | 53 ms | median < 50 ms, p95 < 500 ms |

Four runs in a row all had this median; their p95 was 27 or 28 ms. With four engines (UI4 to UI6) the
median was 12 ms.

The P7 app's figures (median 12 ms) measured something else: five engines, compared but not run
on a test string.

## Lighthouse (mobile)

| page | performance | accessibility | best practices | SEO | first paint | largest paint | blocking | layout shift | speed index |
|---|---|---|---|---|---|---|---|---|---|
| Bench | 95 | 100 | 100 | 100 | 1.8 s | 2.7 s | 0 ms | 0 | 1.8 s |
| Lens | 96 | 100 | 100 | 100 | 1.7 s | 2.7 s | 0 ms | 0.016 | 1.7 s |
| Stress | 95 | 100 | 100 | 100 | 1.8 s | 2.7 s | 0 ms | 0.003 | 1.8 s |
| Learn | 98 | 100 | 100 | 100 | 1.6 s | 2.1 s | 0 ms | 0.001 | 1.6 s |
| The tour | 96 | 100 | 100 | 100 | 1.7 s | 2.7 s | 0 ms | 0 | 1.7 s |
| Engines | 96 | 100 | 100 | 100 | 2.0 s | 2.6 s | 0 ms | 0 | 2.0 s |
| About | 98 | 100 | 100 | 100 | 1.5 s | 2.3 s | 0 ms | 0.003 | 1.5 s |

The median of three runs per page (`npm run lighthouse -- --write`). CI fails below 95 for
performance or accessibility. In UI5 the Bench had 94 and
the tour 93. Since then the scripts have a low priority, because the prerendered page can be read
without them, and the tour is prerendered in its first step instead of the Bench's example, which it
then had to replace. Learn and the tour are now measured at their own addresses, which end in `/`;
before, a redirect was part of the time.

The build had merged small scripts into the file with the recorded answers, so the Bench, Stress and the
tour waited for that file. With the answers of six engines Stress and the tour fell to 94. The answers now have a file of
their own, and a test looks for them among the scripts that a page starts with.

## First load

`web/tests/budget-ui6.spec.ts` holds every page to 200 KB of JavaScript and 1.5 MB of WebAssembly,
compressed with gzip. ELK, which only the Lens loads, comes after that.
