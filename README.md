# Refract

**Same pattern, different meaning: see exactly where.**

Refract is a regex compiler and verifier. It parses a regex in the flavour you wrote it in, builds
a formal model of what it matches, and tells you — with the **shortest concrete string** — where
two patterns (or one pattern in two engines) disagree. Every "different" verdict is replayed on
the real engine before it is called confirmed.

> **Status: v0.6.0.** Six flavours are implemented — **JavaScript (V8),
> Python `re`, Go `regexp`, Java `java.util.regex`, PCRE2** (PHP) and Rust
> `regex` — including
> **look-around and assertions anywhere in the pattern**, a **ReDoS lab** that predicts
> worst-case matching time per engine and measures it, **verified translation** between
> flavours and **test generation**, a **web app** that runs the analysis in WebAssembly, and
> `refract check` for CI (GitHub Action), editors (VS Code) and assistants (MCP). Every verdict
> is replayed on the real engines. Binaries are on the
> [releases page](https://github.com/azzs11/refract/releases); the crates are not on crates.io yet.

One pattern, every engine — the shortest input where each disagrees, confirmed on the engines:

```console
$ refract refract --from python '^\w+@\w+\.com$'
pattern    ^\w+@\w+\.com$
written    python  (python 3.15.2)
operation  full-match

engine   verdict       shortest witness       python / engine        status
js       DIFFERS       "a@ª.com"              match / no match       confirmed
go       DIFFERS       "a@ª.com"              match / no match       confirmed
java     DIFFERS       "a@ª.com"              match / no match       confirmed
pcre2    DIFFERS       "a@Ᲊ.com"              match / no match       confirmed
rust     DIFFERS       "a@².com"              match / no match       confirmed
```

Python's `\w` is `str.isalnum()`-based, so it matches U+00AA (ª) and U+00B2 (²); JS, Go and Java
use ASCII `\w`, Rust's UTS#18 `\w` excludes `²`, and PCRE2 10.44 does not know the letter `Ᲊ` of
Unicode 16 yet. Under `--op search`, `abc$` shows the other
classic: Python, Java and friends let `$` match before a final newline (`"abc\n"`), and Java also
before `"\r"`.

Two patterns, one verdict:

```console
$ refract equiv --a 'rust:\d+' --b 'rust:[0-9]+'
operation  full-match
a          rust   \d+
b          rust   [0-9]+
verdict    DIFFERENT
witness    "٠"  (length 1, shortest possible)
           a matches it, b does not
status     confirmed on the real engines
           a: match on rust regex 1.13 (in-process)
           b: no match on rust regex 1.13 (in-process)
```

`\d` is Unicode-aware in Rust, so it matches ARABIC-INDIC DIGIT ZERO; `[0-9]` does not.

Translate, with a proof — the printed pattern is re-parsed by the target's front-end, proven
equivalent under full match and search, and replayed on both real engines:

```console
$ refract translate --from js --to python,java,go '/(?<=\$)\d+(?:\.\d\d)?\b/u'
python VERIFIED (full match and search)  (?<=\$)[0-9]+(?:\.[0-9][0-9])?(?a:\b)
         full-match proven                                       confirmed on 2 test strings
         search     proven                                       confirmed on 8 test strings
java   VERIFIED (full match and search)  (?<=\$)\d+(?:\.\d\d)?(?:(?<=\w)(?!\w)|(?<!\w)(?=\w))
         ...
go     UNTRANSLATABLE  go has no look-around  (at `(?<=\$)`)
```

JS `\d` and `\b` are ASCII; Python's are Unicode, so they become `[0-9]` and `(?a:\b)`. Java's
`\b` also counts marks after letters as word characters, so it is spelled out with look-around.
A Python `$` has no form in Go or Rust, so `^\w+$` translates there for full match only
(`\A…\z`) — and the report says so.

Tests that cover every state and transition of the minimal DFA, confirmed on the engine:
`refract tests -f python --format pytest '^\d{3}-\d{4}$'` (also `jest`, `junit`, `go`, `json`).

## Install

```console
$ cargo install --git https://github.com/azzs11/refract refract-cli   # or a release binary
$ refract --help
```

## Try it

```console
$ cargo run -p refract-cli -- parse 'a(b|c)*'                    # print the IR
$ cargo run -p refract-cli -- equiv --a 'a*' --b 'a+'             # witness: ""
$ cargo run -p refract-cli -- equiv --op search --a '^abc' --b 'abc'   # witness: "aabc"
$ cargo run -p refract-cli -- dfa '(a|b)*abb' --dot | dot -Tsvg > dfa.svg
$ cargo run -p refract-cli -- refract --from js --op search '(?<=\$)\d+(?!\.)'   # look-around
$ cargo run -p refract-cli -- redos '^(\w+\s?)+$'                  # ReDoS per engine, measured
$ cargo run -p refract-cli -- flavors                             # semantics profiles
```

Real engines: Rust runs in-process; Python and JavaScript use `python3`/`node` when installed;
Go, Java and PCRE2 (and the others, with `REFRACT_ORACLE=docker`) run in pinned images:

```console
$ for e in python node go java pcre2; do docker build -t refract-oracle-$e oracle/$e; done
```

Every verdict names its **operation**: `full` (the whole haystack must match — Python
`re.fullmatch`, Java `matches()`) or `search` (a match anywhere — JS `test()`, Python
`re.search`, Rust `is_match`). Two patterns can be equivalent under one and differ under the
other.

Exit codes: `0` equivalent, `1` different (or pattern rejected), `2` usage/analysis error,
`3` a real engine contradicted the model — a Refract bug, please report it.

## The 2026 census: how portable are real regexes?

2,293 regexes from library code — the CPython 3.15 standard library, npm packages, the Go
1.27 standard library, OpenJDK 25 and Rust crates — each compared with what a person porting it
would write in the four other engines ([bench/results/census.md](bench/results/census.md)):

- **34.8%** mean the same in all four other engines (proved, or bounded for back-references);
- **63.8% disagree** with at least one other engine — they either match different strings
  (55.0%, with the shortest witness) or are rejected by it (15.1%; a rejection disagrees on every
  input, the empty string included). Some patterns do both.

Differences come from line terminators (41% of differing pairs: `$` before a final
newline, `.` and `\r`), non-ASCII characters (42%: Unicode `\w`/`\d`/`\s`, case folding) and
ASCII-only cases (17%: e.g. CPython's `\s` includes `\x1c`–`\x1f`). All
4,623 disagreements found — 3,864 shortest witnesses and 759 rejections — were replayed on the
real engines: **0 contradictions** with the model. The method and its limits are in [docs/method.md](docs/method.md).

## Web app, CI, editor, assistant

- **Web** (`web/`, the "optics bench"; SvelteKit, light theme with per-engine patterns,
  five evidence levels). The Bench
  analyses any regex as you type. JavaScript runs on the browser's own engine, Python on CPython and
  Rust on the real `regex` crate, both compiled to WebAssembly. Go, Java and PCRE2 answer from
  recordings that CI replays, or are predicted by their models and marked *Not confirmed*. Each engine is compared with the baseline
  over all strings (median 17 ms in WebAssembly; Lighthouse 95/100/100/100:
  [bench/results/web.md](bench/results/web.md)). The Lens draws the parse tree, the NFA, the DFA or the product
  of two engines and walks a string through it. The Stress page shows how the time of a match grows with the text
  on each engine, the string that makes it slow, and a rewrite if one is proved. A guided tour runs on the Bench itself, and the Engines page
  shows which constructs each pinned engine has, rejects, or reads differently, as the engines answered. `cd web && npm ci && npm run wasm && npm run dev`;
  `npm run storybook` shows every component in every state. Ctrl or Command plus K has all commands, `?` the keys.

  ![The Bench: Python, Java and PCRE2 match ^\d+$ on "123" and a newline, JavaScript, Go and Rust do not. The witness drawer shows what each engine answered.](docs/images/bench.png)

  ![The Lens: the product automaton of JavaScript and Python, with the path to a string on which they differ.](docs/images/lens.png)

  ![The Stress page: time against the length of the text for ^(\w+\s?)*$. JavaScript, Python and PCRE2 are exponential, Java is polynomial, Go and Rust are linear.](docs/images/stress.png)

- **`refract check src/`** finds regex literals in Python, JS/TS, Go, Java and Rust files and
  reports patterns the engine rejects, predicted ReDoS, and (`--targets js,go`) meaning changes,
  each with the command that confirms it on the real engine. `--format github` annotates pull
  requests; the [GitHub Action](integrations/github-action/README.md) wraps it.
- **VS Code**: [integrations/vscode](integrations/vscode/README.md) shows the same findings as
  diagnostics.
- **MCP**: `refract mcp` serves the tools `refract`, `equiv`, `translate`, `redos` and `tests`
  over stdio, so an assistant can check the regexes it writes
  (`claude mcp add refract -- refract mcp`).

## How verification works

1. **Front-ends that mirror each engine's own parser** (CPython's `_parser.py`, V8's Annex B and
   Unicode grammars, Go's `regexp/syntax`, OpenJDK's `Pattern.java`, `pcre2_compile.c`, `regex-syntax`) resolve every
   flavour-specific meaning — Unicode tables **measured from each engine**, case folding, `.`, `$` —
   into one IR over explicit character sets ([spec/](spec/)).
2. **Exact look-around**: look-ahead by continuation passing (`(?=s)` before `k` is `(s·Σ*) ∩ k`),
   look-behind by a context carried in the automaton state; `\b`, `^`, `$` anywhere are built
   from those with each engine's own sets ([ADR-0008](docs/adr/0008-lookaround-construction.md)).
3. **Two independent automaton engines** — symbolic Brzozowski derivatives and Thompson NFA +
   subset construction — and two minimisers must agree, over a shared minterm alphabet.
4. **Equivalence** by breadth-first search of the product automaton; the witness is the unique
   shortest, most readable distinguishing string ([spec/witness.md](spec/witness.md)).
5. **Real-engine replay**: every witness and every rejection is run on the real engines; verdicts
   are `proven`, `confirmed`, `predicted` (engine unavailable) or `contradicted` (a bug, exit 3).
6. **Beyond regular**: back-references are not regular, so comparisons that involve them are
   **bounded** — every haystack up to length N, checked by a reference interpreter with each
   engine's rules — and reported as "no difference up to length N", never as proven. Atomic groups
   and possessive quantifiers are exact when their body is prefix-free.
7. **ReDoS lab** ([spec/redos.md](spec/redos.md), [ADR-0012](docs/adr/0012-redos-lab.md)):
   ambiguity of the backtracking NFA (exponential / polynomial degree) with an attack string,
   per-engine models (Go and Rust linear; V8's linear fallback and where it stops applying; the
   JDK's loop memo, which makes `(a+)+` quadratic, not exponential), then the attack is timed on
   each engine and the prediction is only called confirmed when the measured curve agrees. Where it
   can, it offers a rewrite that is proved to match the same strings and has no ambiguous loop
   ([ADR-0020](docs/adr/0020-stress-and-rewrites.md)).
8. **Verified translation** ([ADR-0013](docs/adr/0013-verified-translation.md)): the IR is
   printed in the target using only shorthands the *target* resolves to the same characters,
   re-parsed by the target's front-end, and proven equivalent; constructs with no form are named.
9. **Honest limits**: the few constructs still not analysed (Java `\X`, `\b{g}`, `\N{}`, `(?U)`,
   `(?c)`; Python `\N{}`; JS properties of strings; PCRE2 recursion, verbs and `\X`) are refused with their location.

## Evidence (from the test suite)

| Check | Result | Where |
|---|---|---|
| Accepts exactly what each real engine accepts | 100,000 random patterns per engine (Python, JS with 10 flag sets, Go, Java), 0 disagreements, plus ~70–120 hand-probed edge cases each | `tests/{python,js,go,java}_oracle.rs` |
| Predictions vs the real engines, full match and search, look-around included | 100,000 patterns × up to 16 haystacks per engine, 0 disagreements | same files, `tests/rust_oracle.rs` |
| PCRE2 vs the real engine | 200,000 random patterns accepted or rejected alike; 130,000 (about a quarter of them valid) and 60,000 nested ones matched alike; every pair of 46 neighbours its optimiser may confuse. 0 disagreements | `tests/pcre2_oracle.rs` |
| Rust parser vs `regex-syntax` | 1,000,000 random patterns, 0 disagreements | `tests/rust_differential.rs` |
| Look-behind: both engines vs direct semantics and each other | 100,000 random terms | `tests/lookbehind_engine.rs` |
| Java look-behinds vs the JDK | 50,000 random patterns, 0 disagreements | `tests/java_oracle.rs` |
| Lens pictures vs the reference interpreter, every step | 20,000 random pattern pairs | `tests/lens_props.rs` |
| Derivative vs Thompson, Hopcroft vs Brzozowski | 1,000,000 random terms, identical minimal DFAs | `tests/double_construction.rs` |
| Witness valid, shortest (brute force ≤ 6), identical across engines | 100,000 random pairs | `tests/equiv_props.rs` |
| Bugs the oracles caught (all fixed, kept as regressions) | 2 in the Rust parser (plus 1 slow path), 2 in the Python parser, 5 in the oracle runners, 9 in JS/Go/Java parsing, lowering and printing, 1 in the reference interpreter (empty loop iterations keep their captures in CPython and the JDK) | test files, [docs/findings.md](docs/findings.md) |
| ReDoS prediction vs measured engines (65 patterns, search) | precision 100% on Python, V8 and the JDK; recall 97.6% / 97.6% / 97.0%; 111 verdicts confirmed super-linear by timing. recheck 4.5.0: 100% / 100% / 80.5% precision (it models one engine); regexploit 1.0.0: recall 48.8% / 48.8% / 60.6% | [bench/results/redos.md](bench/results/redos.md) |
| ReDoS rewrites: same strings, no ambiguous loop | offered for 27 of 40 / 27 of 40 / 23 of 32 patterns predicted super-linear on Python, V8 and the JDK; all 77 measured linear on the attack that slows the original | [bench/results/rewrites.md](bench/results/rewrites.md), `tests/rewrites.rs` |
| Translations parse in the target and never change meaning | 50,000 random patterns × 6 source × 6 target flavours, 0 printer bugs, 0 differences (except V8's mid-surrogate search positions, which have no form elsewhere) | `tests/translation.rs` |
| Verified translations on the real engines | 20,000 random Python↔JS patterns; every coverage string gets the model's answer on CPython and V8 | `tests/translation_engines.rs` |
| Regex literals found in source files | 20,000 random files per language, no panics; a planted call is always found | `tests/extract_props.rs` |
| Real regexes: predicted differences and rejections vs the engines | 3,864 witnesses + 759 rejections from 2,293 library regexes, 0 contradictions | [bench/results/census.md](bench/results/census.md) |
| Engine behaviour found | V8 `u`-mode search tries positions inside surrogate pairs; the JDK also searches inside pairs for BMP-only patterns; the JDK memoises loops (ReDoS); PCRE2 10.44 gives up matches when it optimises (`.*\R` on `a\r`); a CPython search misreads `(?a:\W)`; V8's linear fallback skips look-around, back-references, `i`/`u` (all modelled or reported) | [docs/findings.md](docs/findings.md) |

Reproduce: `cargo test --workspace`; set `PROPTEST_CASES` for long runs, `REFRACT_ORACLE=docker`
to use the pinned engine images.

## Flavours

| Flavour | Front-end | Oracle | Unicode | Notes |
|---|---|---|---|---|
| JavaScript | ✅ no flags (Annex B, UTF-16 units), `u`, `v`, `i m s y`, `\p{..}` | V8 14.6 (Node 26) | 17.0 | properties of strings not analysed yet |
| Python `re` | ✅ | CPython 3.15.2 | 17.0.0 | `\N{..}` not analysed yet |
| Go `regexp` | ✅ incl. `\p{..}` | Go 1.27.4 | 17.0.0 | |
| Java | ✅ incl. `\p{..}`, look-behind windows, code-unit search | JDK 25.0.5.1 | JDK 25 | `\X`, `\b{g}`, `(?U)`, `(?c)` not analysed yet |
| PCRE2 | ✅ as in PHP with `u`, incl. what its optimiser gets wrong | PCRE2 10.44 (PHP 8.6.1) | 15.0 | recursion, `\X`, `\K`, `\G`, verbs not analysed yet |
| Rust `regex` | ✅ | in-process | regex-syntax | bonus flavour |
| .NET, Ruby | planned | | | |

## Layout

```
crates/refract-core   parsers, IR, char-set algebra, derivative + Thompson engines,
                      minimisation, equivalence (library, no I/O, forbid(unsafe))
crates/refract-cli    the `refract` binary (parse, dfa, equiv, refract, redos, translate, tests, check, mcp, flavors)
crates/refract-oracle real-engine harness (JSON lines, native or pinned Docker)
crates/refract-wasm   WebAssembly bindings for the web app
web/                  the optics bench (SvelteKit, Playwright + axe tests)
integrations/         GitHub Action, VS Code extension
oracle/               one runner + Dockerfile per engine
tools/                table generators that run inside each engine
spec/                 IR, witness definition, per-flavour semantics (spec before code)
docs/adr/             architecture decision records
fuzz/                 cargo-fuzz targets (nightly)
```

## Related work

Refract builds on and is compared against existing tools rather than claiming to beat them:
RegexBuddy (flavour comparison by emulation), regex101/RegExr (one engine at a time),
gruhn/regex-utils, regexbench, php-regex/regex-automata and RegexSolver (single-flavour
equivalence), recheck/regexploit/Regulator (ReDoS detection), RegexScalpel/REMEDY (ReDoS repair),
and the study by Davis et al., *Why Aren't Regular Expressions a Lingua Franca?* (ESEC/FSE 2019).

## License

Dual-licensed under [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option.
