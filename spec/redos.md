# ReDoS lab (`refract redos`)

Per engine: predicted worst-case growth of one match (linear, polynomial `O(n^k)`, exponential),
an attack string, the measured time curve, and whether the measurement confirms the prediction.
It also looks for an equal regex without the problem. Decision records: docs/adr/0012-redos-lab.md,
docs/adr/0020-stress-and-rewrites.md.

## Command

```
refract redos [-f FLAVOR] [--engines python,js,js-linear,java,pcre2,pcre2-nojit,go,rust] [--op full|search]
              [--timeout SECONDS] [--max-length CHARS] [--no-measure] [--attack JSON] [--json] PATTERN
```

- `js-linear` is V8 started with `--enable-experimental-regexp-engine-on-excessive-backtracks`.
- `pcre2-nojit` is PCRE2 with `(*NO_JIT)`: its interpreter.
- `--attack '{"prefix":"","pumps":["a"],"suffix":"!"}'` times that attack instead (used to replay
  other tools' attacks): pump count grows by 2, then the length doubles.
- `--max-length` (default 131072): no text is longer than this.
- Exit codes: 0 nothing confirmed super-linear; 1 some engine confirmed super-linear;
  2 usage/analysis error; 3 an engine was slower than the model predicts (please report).

## Model

| Engine | Model |
|---|---|
| Python `re` | backtracking: growth = ambiguity of the backtracking NFA, after merging alternatives that are one character or class each (docs/findings.md) |
| JavaScript (V8, default) | backtracking: same |
| `js-linear` | linear, unless back-references, look-around, or the `i`/`u`/`v` flag (then as V8) |
| Java | backtracking with the JDK loop memo (n × body cost for the outermost greedy group loop) |
| PCRE2 | backtracking: as its interpreter does. An attack contains the last character that every match needs, since PCRE2 gives up at once without it |
| Go, Rust | linear: automaton engines |

The analysis treats look-arounds, back-references and anchors as ε (over-approximation), with one
exception: a negated look-behind of one character, and `^` without multi-line, block a path when the
character just read is always in their set. So `(?<!\s)\s+$` is linear and `\s+$` is not. It never
pivots inside atomic groups or possessive loops, and adds the engine's retry loop for
unanchored search. Every attack's suffix is checked to make the whole haystack fail.

## Measurement

The lengths to try and the class of a curve come from `refract_core::curve`, for the command line and
the web app alike. Times are measured inside each runner around the single match call, min of three runs. A point
over the timeout kills that runner (a fresh one is started). Points below 200 µs are ignored for
fitting, unless the time went from nothing to a long run within a few points. Classes: exponential when the per-pump ratio is at least 1.25 and the log-log slope is at
least 3 (additive schedule), or the slope exceeds 6; polynomial when the slope is at least 1.5;
else linear. A predicted polynomial of degree at least 5 is confirmed by exponential-looking
growth too.

An engine that runs out of stack (the JDK throws `StackOverflowError`) gave no answer, so that run has
no time: the curve ends there and the length is reported (`out_of_stack_at` in JSON).

In the browser JavaScript runs in a worker and Python in Pyodide, one after the other and only when
asked. Browsers round their clocks, so short matches are repeated for at least 10 ms and averaged. A run
is ended after 2 s with its worker, and no text is longer than 50,000 characters.

## Rewrite

When a loop is ambiguous, small rules edit the pattern where the ambiguity is. A rewrite is offered only
if it matches the same strings as a full match, a search and a match at the start, proved by both
automaton constructions; the analysis finds no ambiguous loop in it; and it has the same capture groups.
What groups capture, and where a match in a longer text ends, may differ, and the output says so.
Otherwise there is none, with the reason. Patterns with back-references, conditionals or look-around of
their own never get one. How the rewrites do on the real engines:
[bench/results/rewrites.md](../bench/results/rewrites.md).

## Known limits

- Attacks are built to make the match fail. Work spent before a late *successful* match is not
  predicted (`^[\s\S]*?\s*$` on tabs then NUL: the lazy loop tries every split before succeeding).
- Look-arounds and back-references are ε in the NFA (but see Model), so their own cost is not modelled.
- The length at which the JDK runs out of stack is measured, not predicted.
- The JIT compiler of PCRE2 remembers where simple loops at the start of a pattern failed, so `\s+$` is linear with it
  and quadratic without. It is not modelled; such a prediction is reported as "not confirmed".
- The attack search stops after 1.5 s; a pattern without a failing attack found in time is
  reported "ambiguous … not proven safe", never as safe.
