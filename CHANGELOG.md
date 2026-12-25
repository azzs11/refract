# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow SemVer.

## [Unreleased]

### Added — PCRE2
- PCRE2 (10.44, as PHP's `preg_match` runs it with the modifier `u`) is the sixth flavour of the command line, the
  library and the MCP server: `refract`, `equiv`, `translate` in both directions, `tests` and `redos`. Every
  result is replayed on the pinned engine ([ADR-0022](docs/adr/0022-pcre2-through-php.md)).
- PCRE2 is on every page of the web app. The examples answer from recordings that CI replays, any other regex
  from the model, marked *Not confirmed* ([ADR-0023](docs/adr/0023-pcre2-on-the-bench.md)). "Copy as test
  case" writes a PHPUnit test.
- `refract redos --engines pcre2-nojit` times PCRE2 without its JIT compiler.
- Three defects that PCRE2 10.44 has are modelled or reported ([docs/findings.md](docs/findings.md)).

### Fixed — Python
- `(?a:\W)` and other classes at the start of a scoped `(?a:...)` were predicted as they read. A search of
  CPython 3.15 misreads them; they are now reported as unsupported ([docs/findings.md](docs/findings.md)).

### Fixed — translation
- A Java look-behind that steps back by UTF-16 units, such as `(?<=\p{L})`, was printed for other engines and
  reported as different. It is now named as the construct they lack.

### Fixed — web app
- "Copy as test case" for Rust broke when a regex with the `x` flag ended in a comment.
- The lower rays of the prism started inside the glass.
- The Bench, the Stress page and the tour loaded all recorded answers before they could be used. The answers
  now come after the page.

### Added — Rust in the web app
- Rust is on the Bench, the Lens, the Stress page and the Engines page. The real `regex` crate runs in
  the browser (about 350 KB, fetched when it is needed), and CI replays its recordings
  ([ADR-0021](docs/adr/0021-rust-on-the-bench.md)).
- "Copy as test case" writes a Rust test.

### Added — web app, Stress page
- `/stress`: how the time of a match grows with the text on each engine, the predicted class, the string
  that makes it slow, and a rewrite if one is proved. Six examples have curves recorded on the pinned
  engines; a button times JavaScript and Python in the browser
  ([ADR-0020](docs/adr/0020-stress-and-rewrites.md)).

### Added — ReDoS lab
- `refract redos` offers a rewrite without the ambiguous loop when it is proved to match the same strings
  (`rewrite`, or `no_rewrite` with the reason, in JSON).
- `--max-length` limits the length of the texts that are timed.
- An engine that runs out of stack is reported with the length at which it happened. Before, the time to
  the error was taken for the time of a match.

### Fixed — ReDoS lab
- Python: `^(\d|\w)*$` was predicted exponential. CPython merges alternatives of one character each into
  one class, so it is linear ([docs/findings.md](docs/findings.md)).
- `(?<!\s)\s+$` was predicted quadratic: a look-behind can stop the search from starting again, and so
  can `^`.
- A curve that went from microseconds to a long run in two or three steps was called linear.

## [0.6.0] — 2026-12-25

The web app rebuilt to its design spec: the Bench, the Lens, a tour, the engines table and the
method, on the real engines or their recorded answers. Fixes to Java, JavaScript and translation.

### Added — web app UI6 (polish)
- A command palette (Ctrl or Command plus K) with the commands of the page, the pages and the
  examples, and a shortcut sheet (`?`) with the keys that work on the page
  ([ADR-0019](docs/adr/0019-shell-and-stories.md)).
- A Storybook story for every state of every component, each with an axe check and a screenshot in CI.
- CI holds every page to 95 or more in Lighthouse (performance and accessibility), and to 200 KB of
  JavaScript and 1.5 MB of WebAssembly, compressed, on first load.
- A page that fails says so and offers to try again.

### Fixed — web app
- A regex typed, or an operation chosen, before the page's script had arrived was lost.
- The top bar no longer runs over the edge on screens 320 px wide.
- Text no longer jumps on Linux when the fonts arrive: what stands in for them has their width.

### Added — web app UI5 (Learn, Engines, About)
- A guided tour, *Why $ is not the end*, that sets up the real Bench step by step, points at one part
  of it and suggests a change. Its claims are tested against the engines
  ([ADR-0018](docs/adr/0018-learn-and-engines.md)).
- `/engines`: which constructs each pinned engine has, rejects, or accepts with another meaning, as
  the engines answered to `spec/constructs.json`; CI repeats the run. Below it, the semantics notes.
- `/about`: the method, the five levels of evidence, what is not claimed, privacy, references, and
  every library in the site with its licence.

### Fixed
- Java: a look-behind that ends in an unbounded loop over one character, such as `(?<=xa*)`, was
  predicted never to match. The JDK's length overflows there and wraps back to no limit
  ([docs/findings.md](docs/findings.md)).
- Java: look-behinds step back by UTF-16 units unless the pattern text has a character outside the BMP,
  and a search can start inside a surrogate pair where `.` matches. Both are modelled now.
- Translations into Java with a look-behind, `\b` or `\B` could be called proven although the JDK
  disagrees on characters outside the BMP. They now carry `𐀀{0}`, which makes the JDK step over whole
  characters.
- Java: a loop round that reads nothing ends the loop before its minimum, so `a(?:\B|b){2}` does not
  match `ab`. Such loops are reported as not analysed.
- `refract translate` printed patterns that the target rejects, and said so ("PRINTER BUG"), for a
  group name that the target does not allow (`(?P<year_no>…)` to Java), two groups with one name, and
  a Java reference to a later group to Python. It now names what the target lacks.
- The ReDoS analysis did not look at the time limit while it searched for two paths, and could take
  over 1 GB for a short pattern with many nested quantifiers.
- The note on *Proved, one construction* no longer says that `^` is the reason.

### Added — web app UI4 (the Lens)
- `/lens` shows the regex as a parse tree, a Thompson NFA, a minimal DFA, or the product of two
  engines, laid out by ELK in a worker ([ADR-0017](docs/adr/0017-lens.md)). Edges are labelled in
  the pattern's own words, such as `\d of Python except \d of JavaScript`.
- The path of a string is lit, and a stepper walks it with a caption: the derivative at each step,
  the states of the NFA, or which of the two engines matches.
- Pan and zoom by drag, buttons or keys; SVG and DOT files; the same as a table. Above 60 states
  there is a summary instead of a picture.
- "Open in Lens" on the witness card, the key `l`, and links that carry the state between pages.
- `refract_core::lens`, checked step by step against the reference interpreter.

### Changed
- The Thompson construction supports look-behind, so `^`, `\b` and `(?<=…)` no longer keep it from
  repeating a proof: such lanes now say *Proved for all strings*
  ([ADR-0008](docs/adr/0008-lookaround-construction.md)).

### Removed
- The WebAssembly function `dfa`, replaced by `lens_automaton`, and `Store::show`.

### Added — web app UI3 (real engines)
- CPython runs in the browser (Pyodide, loaded only when it is needed, no third-party requests),
  with the runner the oracles use. Its version is shown, and the page says so if it contradicts
  the model.
- Recorded answers of the pinned Python, Go and Java images for the examples and 83 common
  regexes (`npm run record`); CI replays them ([ADR-0016](docs/adr/0016-recordings-and-pyodide.md)).
- A string that separates two models is run on both engines: *Differs* rests on that run, and a
  prediction the engines do not confirm is withdrawn.
- Spectrum strip: where each engine matched, on one grid, with numbered groups. Engines that match
  the same text with different groups are noted.
- Thirteen examples behind a picker, each checked against the recordings and V8.
- Witness drawer: groups, raw engine output, and copying the witness as a pytest, Jest, Go or
  JUnit test or as issue text.
- Oracle protocol: `match` requests return spans, groups and the engine's own output.

### Added — web app UI2 (the core runs on the Bench)
- Any regex is analysed, in the browser. JavaScript runs on the browser's own engine, in a worker
  that is ended after 2 s. Python, Go and Java are predicted by their models and labelled
  *Not confirmed*: *Differs* is only said when both engines have run.
- Each engine is compared with the baseline over all strings, not only the test strings: *Same*
  needs a proof, and a difference the test strings miss is shown with a shortest string that can
  be added to them. This corrected the example: Python's `\d` matches digits such as `٠`, so
  Python and Java are not the same there, as the fixed results had said.
- If the browser contradicts the model of V8, the page says so and claims nothing further.
- The regex is parsed as you type and errors are marked in place. Enter runs at once; an edit
  cancels the running analysis.
- "Match at start" in the core (`Regex::at_start`), checked against V8's sticky flag on random
  patterns. Flags `i m s` reach every engine and `x` Python and Java; others stay with their own.
- `cross_check_equivalence`: a proof repeated by the second automaton construction
  ([ADR-0015](docs/adr/0015-bench-evidence.md)). wasm: `predict` and `relate`.

### Removed
- The P7 page's unused worker calls (`refract`, `dfa`, `redos`, `translate`) from `web/`; the
  WebAssembly functions stay for the later screens.

### Added — web app UI1 (state and selectors)
- One store (`src/lib/state`): the URL hash is the source of truth (`#s=1.<base64url(deflate)>`,
  fields equal to the default left out, the default state is a clean URL). Bad or newer links are
  explained and fall back to the default example; decoding never throws.
- Pure actions (`reduce`) and selectors (`lanes`, `summary`, `disagreeCount`, `witness`,
  `spectrum`): lane states, the summary sentence (rejections count as disagreements), the witness
  for the bend you select, spans for the Spectrum strip. 22 Vitest tests.
- The Bench is driven by them: editable test strings (escapes `\n \t \u{…}` with glyphs drawn),
  Add / Import / Remove, flags per flavour, engine toggles, the baseline star. Results are fake
  but true: only the example `^\d+$`, whose answers for every operation were checked on the real
  engines; anything else says analysis arrives in UI2.
- CI runs the unit tests.

### Changed — web app UI0 (design spec, static mock)
- `web/` is now SvelteKit (adapter-static, output `dist/`) with `tokens.css`, self-hosted Inter /
  Newsreader / JetBrains Mono, per-engine colour + pattern + shape (`engines.ts`), light theme.
- The Bench layout: top bar, dot-grid canvas, input column, prism with rays landing on measured
  lane centres, beam lanes (Same / Differs with a vermilion bend node), verdict badges, evidence
  chips, summary line, witness drawer with the witness card. Default example `^\d+$`, Search,
  `"123\n"`: values checked on CPython 3.15.2, V8 14.6, Go 1.27.4, JDK 25.0.5.1; fixed until UI2.
- Tests: axe at 1440 / 1024 / 390 px with and without the drawer, no horizontal scroll, grayscale
  (distinct pattern and shape per engine), reduced motion, no third-party requests, no hex colours
  in components.
- The P7 screens (Lens, Stress, Translate) are removed until their UI phases (UI4; v0.8; v0.9).

### Fixed — JavaScript flavour
- `\w`, `\W`, `\p{…}` and classes after a modifier group under `u`/`v`: V8 does not fully restore
  `i` when the group closes, so `/(?i:)\w/u` matches U+212A. Now modelled as the engine does it.
- `iv` classes fold every operand before `&&`, `--` and negation (`[\w--k]` no longer matches `k`;
  `\P{Lu}` excludes lower-case letters), and a single character in `\q{…}` matches only its folded
  form.

## [0.5.0] — 2026-11-25

The v0.5 scope of the plan (§3): JavaScript, Python, Go and Java (+ Rust), regular fragment with
look-around and anchors, flags, Unicode classes, case folding; full match and search; shortest
witnesses; the real-engine oracle; CLI; web app. Plus ReDoS lab, verified translation, test
generation and the integrations.

### Added — P8: census, RefractBench, release
- **Census** (`bench/census`): 2,293 regexes from library code in five ecosystems, compared with
  their ports to the four other engines; every witness and rejection replayed (0 contradictions).
  `bench/results/census.md`.
- **`refract batch`**: one `refract refract --json` report per JSON input line, engines kept
  running; `refract check --format literals` lists every regex found.
- **`docs/method.md`**: the method, what each claim means, threats to validity.
- **RefractBench overview** (`bench/README.md`), `CITATION.cff`.
- **Release**: `.github/workflows/release.yml` (binaries for Linux, macOS, Windows with
  checksums; GitHub release; web app to GitHub Pages; crates.io when `CARGO_REGISTRY_TOKEN` is
  set). The GitHub Action downloads release binaries for tags.

### Fixed
- Oracle: a native `python3`/`node` is used only when it is the pinned version (CPython 3.15,
  V8 14.6); otherwise the pinned Docker image is used or the oracle tests skip. CI's Windows
  runner has an older Node whose V8 lacks `(?i:…)` and duplicate group names.

### Changed
- **A rejection counts as a disagreement.** `refract refract` ends with "N of M engines disagree
  (k differ, j reject the pattern)"; its JSON has `disagrees` and `shortest_disagreement` (the
  witness, or `""` for a rejection, which disagrees on every input). The census headline is
  "disagrees somewhere" (63.8%), split into differs and rejected.
- The library crate is published as **`refract-regex`** (`refract-core` is taken on crates.io);
  the workspace still calls it `refract-core`. `cargo test -p refract-regex`.
- `refract refract` (and `check`) port JavaScript literals properly: other engines get the source
  with `i m s` as inline flags; leading `(?ims)` becomes JS literal flags.
- `refract check`: concatenated literals are joined, patterns built at run time are reported as
  unsupported, Python and Java flag arguments are applied, shebang lines are skipped.
- Oracle runner scripts are linked into `crates/refract-oracle/runners/` so the crate packages.

### Added — P7: web app and integrations
- **Web app** (`web/`, `crates/refract-wasm`): Bench, Automaton lens, Stress lab and Translate
  screens; analysis in WebAssembly in a Web Worker; JavaScript verdicts and translations
  replayed live on the browser's engine; permalinks, keyboard (`/`, `1`–`5`, `w`), visible
  invisibles, colour-blind-safe engine colours with shapes. Playwright tests with axe on every
  screen in light and dark; benchmark in `bench/results/web.md` (median 12 ms, p95 16 ms;
  Lighthouse 99/100/100/100). ADR-0014.
- **`refract check`**: regex literals in Python, JS/TS, Go, Java and Rust source
  (`refract_core::extract`, `refract: <flavor>` directives); rejected patterns, predicted ReDoS,
  portability notes with witnesses; text, JSON and GitHub annotation output; `--fail-on`.
- **GitHub Action** (`integrations/github-action`), **VS Code extension**
  (`integrations/vscode`), **MCP server** (`refract mcp`: refract, equiv, translate, redos,
  tests).
- `refract-core` uses `web-time` so budgets work on `wasm32-unknown-unknown`.
- CI: web job (WASM build, svelte-check, Playwright + axe), the Action run on this repository,
  VS Code helper tests.

### Added — P6: verified translation and test generation
- **`refract translate`**: prints the pattern in each target flavour, re-parses it with the
  target's front-end and proves it equivalent under full match and search; each check is
  replayed on both real engines. Falls back to a full-match-only translation (tail `$` → text
  end) when no form preserves search, and says so. Constructs with no form are named with their
  location (ADR-0013).
- **Printer** (`refract_core::print`): target shorthands (`\w`, `\d`, `\s`, `\p{L}`, …) only where
  the target resolves them to a subset of the set; word boundaries over another engine's word
  set via look-around; look-behind width rules (Python fixed, Java bounded); back-references
  across JavaScript only when their group has surely matched.
- **`refract tests`**: cases covering every state and transition of the minimal DFA (sampled
  for back-references), labelled by the model, confirmed on the engine, emitted as pytest, Jest,
  JUnit 5, Go `testing` or JSON.
- Property tests: `tests/translation.rs` (50k), `tests/translation_engines.rs` (CPython + V8).

### Fixed
- Reference interpreter: an empty loop iteration keeps its captures in CPython and the JDK
  (`()?\1` matches `""`); found by the Java oracle property test.

### Deferred
- LexLint (plan P6) is deferred; it is outside the v0.5 scope (plan §3).

### Added — P5: ReDoS lab
- **`refract redos`**: per engine the predicted worst-case growth (linear, `O(n^k)`,
  exponential) with an attack string, the measured time curve, and confirmed / not confirmed /
  contradicted (ADR-0012, spec/redos.md). `--attack` replays any attack; `--no-measure` is static.
- **Static analysis** (`refract_core::redos`): backtracking NFA with ε-path multiplicities, EDA
  and IDA (chain degree), search retry loop, atomic/possessive never pivot; attacks whose
  every early start fails, checked on `Σ{0,k}·L·Σ*` automata.
- **Engine models**: Go/Rust linear; V8 with and without its linear fallback; the JDK loop memo
  (n × body cost), derived from Pattern.java and measured.
- **Oracle timing**: a `time` operation in all four runners; timeouts kill and restart a runner
  (named Docker containers).
- **Benchmark** (`bench/redos`): 65 patterns, Refract vs recheck 4.5.0 vs regexploit 1.0.0,
  ground truth measured on CPython 3.15.2, V8 14.6 and JDK 25 (`bench/results/redos.md`).
- Findings: JDK loop memo, V8 fallback coverage (docs/findings.md).

### Known limits (P5)
- Work before a late *successful* match (e.g. lazy `^[\s\S]*?\s*$`) is not predicted: attacks
  are built to fail. The benchmark lists it as Refract's one miss.


### Added — P4: the remaining limits
- **Look-ahead inside unbounded repetition** (e.g. `^(?:(?!ab).)*$`): least-fixed-point terms
  (`Re::Fix`/`Var`) in the derivative engine.
- **Atomic groups and possessive quantifiers**, exact for prefix-free bodies (ADR-0010).
- **Back-references and other non-regular constructs**: a backtracking reference interpreter with
  each engine's rules and a bounded comparison labelled "no difference up to length N"
  (ADR-0011); the interpreter is checked against all four engines.
- **JavaScript**: `\p{..}` from V8-measured tables, the `v` flag (set operations, `\q{}`), the `y`
  flag, and exact UTF-16 code-unit semantics without `u` (ADR-0007, revised).
- **Java**: `\p{..}` from JDK-generated tables (all block/script spellings); `hasSupplementary`
  and the code-unit search it implies; unit-wise base scan in `\b`.
- Findings: two JDK behaviours (docs/findings.md).


### Added — P3: four real engines, look-around, cross-engine command
- **Front-ends for Python `re`, JavaScript (V8, Annex B and `u`), Go `regexp` and Java
  `java.util.regex`**, each a port of the engine's own parser logic, with specs in
  `spec/flavours/`. Unicode tables generated by running each engine (`tools/`).
- **Exact look-around and assertions anywhere** (ADR-0008): continuation-passing lowering for
  look-ahead and anchors, a look-behind context in the derivative engine, per-engine word sets,
  Java's `$`/`(?m)^`/Mn-aware `\b` and its 32-bit look-behind windows.
- **`refract-oracle`**: JSON-lines harness and runners for CPython, Node/V8, Go and the JDK,
  native or in pinned Docker images (`oracle/`).
- **`refract refract`**: one pattern, every engine; per engine SAME (proven), DIFFERS (shortest
  witness, replayed on both real engines) or REJECTS (confirmed). `refract equiv` replays on all
  engines too.
- Analysis domains (ADR-0007): JS without `u` is analysed over BMP haystacks; comparisons use the
  common domain.
- Real-engine agreement suites per engine (`tests/*_oracle.rs`), look-behind engine properties,
  engine findings (`docs/findings.md`, a V8 mid-surrogate search behaviour). ADRs 0007–0009.

### Changed
- Rust: backreferences and look-around are syntax errors (the engine rejects them);
  "unsupported" now always means "valid but not analysed yet".
- ADR-0004 superseded by ADR-0008.

### Added — P0–P2
- **P0 — foundation.** Cargo workspace (`refract-core`, `refract-cli`), canonical Unicode
  character-set algebra, span-carrying errors, analysis budgets, Unicode data provider,
  flavour-independent IR, semantics profiles, and a hand-written Rust-flavour (`regex` 1.x)
  parser, differentially tested against `regex-syntax`. `refract parse`, `refract flavors`.
  cargo-fuzz target for the parser. Specs: `spec/ir.md`, `spec/flavours/rust.md`.
- **P1 — two automaton engines.** Lowering from IR to regular terms per operation (full match,
  search) with static anchor resolution; minterm alphabets; Thompson NFA + subset construction;
  symbolic Brzozowski derivatives with intersection and complement; Hopcroft and Brzozowski
  minimisation; canonical DFA forms. Double-construction and algebraic-law property tests.
  `refract dfa` (table or Graphviz).
- **P2 — equivalence and witnesses.** Product-automaton equivalence with the canonical shortest
  readable witness (lazy on derivatives, eager on Thompson DFAs); in-process real-engine replay for
  the Rust flavour with `confirmed` / `predicted` / `contradicted` labels; `refract equiv` with
  text and JSON output; golden CLI snapshots. Spec: `spec/witness.md`. ADRs 0001–0006.

### Fixed
- `[^]--]`: after a leading literal `]`, `--` is the difference operator, not two literal dashes
  (found by the real-engine language test).
