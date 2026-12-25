# Web app benchmark (UI6)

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
builds were within 1 ms of each other. So were the UI5 and UI6 cores, between which the Java
look-behind fix lies.

The P7 app's figures (median 12 ms) measured something else: five engines, compared but not run
on a test string.

## Lighthouse (mobile)

| page | performance | accessibility | best practices | SEO | first paint | largest paint | blocking | layout shift | speed index |
|---|---|---|---|---|---|---|---|---|---|
| Bench | 96 | 100 | 100 | 100 | 1.8 s | 2.6 s | 0 ms | 0.002 | 1.8 s |
| Lens | 95 | 100 | 100 | 100 | 1.8 s | 2.7 s | 0 ms | 0.016 | 1.8 s |
| Learn | 99 | 100 | 100 | 100 | 1.5 s | 2.1 s | 0 ms | 0.001 | 1.5 s |
| The tour | 95 | 100 | 100 | 100 | 1.8 s | 2.7 s | 0 ms | 0 | 1.8 s |
| Engines | 96 | 100 | 100 | 100 | 1.9 s | 2.4 s | 0 ms | 0 | 1.9 s |
| About | 98 | 100 | 100 | 100 | 1.7 s | 2.3 s | 0 ms | 0.002 | 1.7 s |

The median of three runs per page (`npm run lighthouse -- --write`), while other work kept most of the
laptop's cores busy. CI fails below 95 for performance or accessibility. In UI5 the Bench had 94 and
the tour 93. Since then the scripts have a low priority, because the prerendered page can be read
without them, and the tour is prerendered in its first step instead of the Bench's example, which it
then had to replace. Learn and the tour are now measured at their own addresses, which end in `/`;
before, a redirect was part of the time.

## First load

`web/tests/budget-ui6.spec.ts` holds every page to 200 KB of JavaScript and 1.5 MB of WebAssembly,
compressed with gzip. ELK, which only the Lens loads, comes after that.
