# ADR-0023: PCRE2 on the Bench, from recordings

**Status:** accepted (v0.8). Applies [ADR-0016](0016-recordings-and-pyodide.md) to the engine of
[ADR-0022](0022-pcre2-through-php.md).

**Context.** The design spec puts PCRE2 on the Bench in v0.8. Its engine is the PCRE2 inside a pinned PHP,
which a browser does not have.

**Decision.**

1. *PCRE2 answers as Go and Java do.* The examples are recorded on the pinned image and CI replays them.
   For any other regex the model predicts, and the lane says *Not confirmed*. A build of PCRE2 for
   WebAssembly has no JIT compiler, which changes the times and, in places, the matches: it would be a second
   engine under one name.
2. *Flags.* `i`, `m` and `s` mean the same as in the other engines, `x` as in Python, Java and Rust, `U` as
   in Go and Rust. `n`, `J` and `a` stay with PCRE2: Python's `a` also changes how case is ignored.
3. *"Copy as test case" writes a PHPUnit test* with the modifier `u`. PHP counts bytes, and so does the test.
4. *A curve may contradict the model, if the example says so.* `\s+$` is predicted to be quadratic, and with
   the JIT compiler it is linear (ADR-0022, point 6). The curve is recorded and marked `optimised`; the
   Stress page says that the engine is faster than the model. CI fails if such a curve stops being linear,
   as it does if any other curve leaves its predicted class.

**Consequences.** Links that never named their engines now show PCRE2 too. Three of six engines run in the
browser; the other three need the command line to confirm a regex that is not an example.
