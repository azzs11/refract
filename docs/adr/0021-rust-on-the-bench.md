# ADR-0021: Rust on the Bench, with its real engine

**Status:** accepted (v0.8). Refines [ADR-0005](0005-in-process-rust-oracle.md) and
[ADR-0016](0016-recordings-and-pyodide.md).

**Context.** The design spec puts Rust on the Bench in v0.8. Rust has had a front-end since the start,
checked against the `regex` crate; the web app never showed it.

**Decision.**

1. *The real engine runs in the browser.* `crates/refract-rust-runner` wraps the `regex` crate and answers
   the requests of `oracle/protocol.md`. As WebAssembly it is about 350 KB compressed, a file of its own.
2. *It is fetched when it is needed.* The examples are recorded, like Python's, so the page opens without
   the download. Any other regex, and timing on the Stress page, loads it.
3. *One version answers everywhere.* The same crate, built as a command, makes the recordings, so for Rust
   "recorded" and "live" cannot be two versions. The version is pinned exactly and a test compares it with
   `Cargo.lock`.
4. *A full match is `\A(?:p)\z`, a match at the start `\A(?:p)`.* If the regex ends in a comment (`x` flag)
   the wrapper would be part of the comment; then, and only then, a line break is put before the bracket.
5. *Flags.* `i`, `m` and `s` mean the same as in the other engines, `x` as in Python and Java, `U` as in Go.
   `R` (line ends may be `\r\n`) stays with Rust.

**Consequences.** Links that never named their engines now show Rust too. Go and Java remain the engines
that can only answer from recordings or models.
