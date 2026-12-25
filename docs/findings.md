# Engine findings

Disagreements found while checking Refract against real engines that turned out to be engine
behaviour rather than Refract bugs (plan §9, Gauntlet triage). Each entry has a reproduction.

## V8: `u`-mode search tries a position inside a surrogate pair

- Engine: V8 14.6.202.34 (Node 26.13.1).
- Repro: `/(?<![\s\S])(?![\s\S])/u.exec("😀").index` → `1`.
- Expected by ECMA-262 (RegExpBuiltinExec advances with `AdvanceStringIndex(S, i, fullUnicode)`,
  which steps over a whole surrogate pair): no match, since every code-point boundary of "😀" has
  a character on one side.
- Characterised on V8 (probes in the P3 session): at a mid-pair position `^`, `$` and `\b` are
  false, `\B` is true, and look-arounds see no character on either side (`(?<=\uD83D)` and
  `(?=\uDE00)` fail), so only empty matches can occur there. More repros:
  `/\B/u.exec("a😀").index` → `2`; `/(?![\s\S])/u.exec("😀x").index` → `1`; `/^$/u.test("😀")` → false.
- How Refract handles it: modelled, not hidden. For `u`-mode *search*, if the pattern can match
  empty at such an isolated position, every haystack containing an astral character is
  accepted (`Quirks::v8_mid_surrogate_search`, `regular::matches_empty_mid_pair`). Full match is
  unaffected (the match must start at 0). Verified by `js_oracle.rs` against V8.
- Found by: `crates/refract-core/tests/js_oracle.rs`, 2026-11-24.

## JDK: `find()` tries positions inside surrogate pairs when the pattern is "BMP-only"

- Engine: JDK 25.0.5.1.
- Repro: `Pattern.compile("\\B").matcher("a😀a").find()` → `true` (at the index between the two
  halves of 😀, where both sides read as lone surrogates, i.e. non-word).
- Cause (Pattern.java, jdk-25-ga): `compile()` uses `Start` (advances one UTF-16 unit) unless
  `hasSupplementary` is set — by astral pattern text, `\P{..}`, or any character predicate that is
  not a `BmpCharPredicate` (negated classes and escapes, `(?iu)` literals and ranges, most
  `\p{..}`). A root starting with `^`/`\A` has no search loop.
- `.` does not set it, although it matches the second half of a pair: `\B.` finds a match inside 😀 in
  `a😀a`, and `\B[^b]` does not.
- How Refract handles it: the Java parser ports `hasSupplementary`; search also starts the pattern
  after the first half of each pair (`Quirks::mid_pair_search`, `regular::after_half`).
  Found by `tests/java_oracle.rs` with astral haystacks.

## JDK: `\b` ignores combining marks after an astral base character

- Repro: `Pattern.compile("\\z\\b").matcher("𝒜\u0301").find()` → `false`, while with `A\u0301` →
  `true`.
- Cause: `hasBaseCharacter` walks back one UTF-16 unit at a time; it meets an astral base as its
  low surrogate, which is neither a letter/digit nor a mark, and stops.
- How Refract handles it: the base-character scan in Java's `\b` only passes BMP characters
  (`regular::java_word_boundary`, `interp::java_base_before`).

## JDK: the reach of a look-behind overflows

- Engine: JDK 25.0.5.1. `(?<=xa*)c` finds `c` in `xaac`; `(?<=xa*b*)c` does not in `xaabbc`, nor in
  `xc`; and `(?<=xa*)c|😀` no longer finds it in `xaac`. `(?<=x?y?a*)c` finds `c` in `ac`, not in `c`.
- Cause (Pattern.java, jdk-25-ga): an unbounded greedy loop over one character adds `MAX_REPS`
  (2³¹−1) to the maximum length of the look-behind and leaves it valid, so the sum wraps to a negative
  number. `Behind.match` starts at `i - rmax`, which wraps back to no limit in the first case and lies
  behind `i` in the second. `BehindS`, used when the pattern text has a supplementary character
  after the look-behind opens, counts `-rmax` characters and gets zero.
- How Refract handles it: modelled (`flavor::java::window`), except where the reach depends on the
  position, which is reported as unsupported. Until UI5 the first case was wrongly predicted never to
  match. Found by the probes of `spec/constructs.json`; checked by `lookbehinds_match_java`.

## JDK: look-behinds step back by UTF-16 units

- Engine: JDK 25.0.5.1. `(?<!\p{L})x` finds `x` in `𐀀x`, although 𐀀 is a letter; `(?<=..)x` does not
  find it in `😀x`, but does in `😀ax`.
- Cause (Pattern.java, jdk-25-ga): `Behind` tries every start between two distances in UTF-16 units, also
  the one inside a surrogate pair, where `Character.codePointAt` reads a lone surrogate. `BehindS` steps
  over whole characters; it is used only if the pattern *text* has a supplementary character after the
  look-behind opens. `\x{10000}` does not count.
- How Refract handles it: modelled in the automata and in the interpreter (`Look::units`). Until then,
  translations into Java with such look-behinds, among them every Python `\b` and `\B`, were called
  proven although the JDK disagrees on characters outside the BMP. They now carry `𐀀{0}`, which selects
  `BehindS`. Checked by `lookbehinds_match_java` and `starts_inside_a_pair_match_java`.

## JDK: an empty round ends a loop before its minimum

- Engine: JDK 25.0.5.1. `a(?:\B|b){2}` does not match `ab`; Python and V8 match it.
- Cause: `Loop.match` goes on to what follows the loop when the last round read nothing, without looking
  at the minimum. That is harmless if the round could be empty anywhere, since it can come last.
- How Refract handles it: the interpreter follows the rule; the automata report such loops as
  unsupported (`regular::check_rounds`). Found by `starts_inside_a_pair_match_java`.

## JDK: failed start positions of the outermost greedy group loop are remembered

- Engine: JDK 25.0.5.1. Source: `Pattern.compile()` (jdk-25-ga) sets `Loop.posIndex` for the
  greedy, unbounded quantified groups in `topClosureNodes` (closures inside another quantified
  group or a look-behind are removed from that list) unless the pattern has a back-reference.
- Effect, measured with doubling haystacks `a…a!` (full match, slope of log time vs log n):
  `^(a|a)*$` 1.16, `^(a|aa)+$` 1.13, `^(a+)+$` 1.99, `^(\w+\s?)+$` 1.94, `^(a+b?)+$` 2.00,
  `^(?:a*a*)+b` 2.79, `^(?:a+){2,}$` 1.98; `^((a+)+)+$`, `^(a+)+?$` (lazy) and `^(a+)+\1?$`
  stay exponential.
- So the classic `(a+)+` is quadratic, not exponential, on the JDK: a loop costs n × (its body's
  work from one start). Refract models exactly this (ADR-0012).

## JDK: a loop over alternatives runs out of stack on long input

- Engine: JDK 25.0.5.1. `Pattern` matches such loops by recursion, one level or more per round, and
  throws `StackOverflowError` when the thread's stack is used up. Time is not the problem: it is
  linear up to there.
- Found by searching `a…a!` for the shortest text that fails. With the default stack: `^(a|b)*c` from
  3,886 `a`, `^(\d|\w)*$` from 3,885, `^(?:[^,]|,,)*$` from 4,096. With `-Xss16m`, as the oracle runs:
  32,768, 74,454 and 37,226. The exact length varies with what the JIT has compiled. Loops over one
  character, `^a*$` and `^(a)*$`, do not fail on a million.
- How Refract handles it: the runner reports it instead of a time (until v0.6 it reported the time to
  the error), and curves say at which length it happened.

## CPython: alternatives of one character each are compiled into one class

- Engine: CPython 3.15.2. Source: `_parse_sub` in `Lib/re/_parser.py`: if every alternative is one
  literal or one class that is not negated, the branch becomes a set. Before that, what all alternatives
  begin with is moved in front of them.
- Effect: `^(\d|\w)*$` is linear in Python, though `^(\d|\d)*$` is exponential (the common prefix leaves
  two empty alternatives), and so is `^((1)|\d)*$` (a group is not one character).
- V8 does no such thing: `^(\d|\w)*$` is exponential there.
- How Refract handles it: the ReDoS analysis merges the same alternatives. Found by recording the
  curves of the web app, which refuses a curve of another class than predicted.

## CPython: a search misreads a class at the start of a scoped group

- Engine: CPython 3.15.2. `re.search(r"(?a:\W)", "λ")` → `None`, though `re.match` with the same arguments
  matches. The same for `(?a:\D)` on `٣`, `(?a:[^\w])` on `λ`, and `(?a)(?u:\w)` on `λ`. `(?a)\W` is right.
- Cause (`Lib/re/_compiler.py`, 3.15): if a pattern starts with a class, a search first skips to a character of
  it. `_get_charset_prefix` finds that class inside groups, but `_compile_info` compiles it with the flags of the
  whole pattern.
- How Refract handles it: such patterns are reported as unsupported. Found by `prediction_matches_cpython`.

## PCRE2: auto-possessification changes what matches

- Engine: PCRE2 10.44 (PHP 8.6.1), with `u`; with and without the JIT compiler.
- Repro: `preg_match('/^.*\R$/Du', "abc\r")` → `0`, with `(*NO_AUTO_POSSESS)` in front → `1`. The same for
  `^\w+\p{Mn}$` on `a` with U+0301, `^\P{Lu}*\D$` on a newline, and `^\p{Xan}*\P{L&}$` on `1`.
- Cause (`pcre2_auto_possess.c`): a repetition becomes possessive if a table says that it has no character in
  common with what follows. The tables are wrong for `.` before `\R` (a lone `\r` is not a newline for `.`),
  and `\R` before `.`; for `\w` with marks and connectors, which it matches since 10.43 (the check still knows letters,
  numbers and `_`); for two negated properties of one kind (`\P{Lu}` and `\P{Nd}` share most characters); and for
  `L&` with alphanumerics, of which it is only a part. PCRE2 10.50 fixes the case of two negated properties (its
  ChangeLog, #1112). With `(?aS)`, also for `\S` with `\R`, `\h` and `\v`.
- How Refract handles it: modelled (`flavor::pcre2_auto_possess`), see
  [spec/flavours/pcre2.md](../spec/flavours/pcre2.md). Found by `prediction_matches_pcre2`, on `\p{^Lu}*\D`; checked for
  2,116 pairs of neighbours in 11 surroundings by `auto_possessification`.

## PCRE2: the JIT compiler ends the text at a look-behind

- Engine: PCRE2 10.44 (PHP 8.6.1). `(?<=(?:$|a))b` finds `b` in `cb` with the JIT compiler and not with `(*NO_JIT)`;
  `(?<=x(?>a{1,3}))` ends at 2 and 3 in `xaa` with it, at 3 only without.
- It happens in look-behinds of variable length. Compiled code seems to take the current position for the end
  of the text, so `$` holds there, a look-ahead sees nothing, and an atomic group stops in time.
- How Refract handles it: such look-behinds are reported as unsupported. Found by `groups_match_pcre2`. The ChangeLog
  of PCRE2 10.48 lists a fix for the JIT compiler and such look-behinds (#912); whether it covers this was not checked.

## PCRE2: a conditional can hide where a match starts

- Engine: PCRE2 10.44 (PHP 8.6.1). `(?(?=^)^a|b)` does not find `b` in `Ab`; with `(*NO_START_OPT)` it does.
- Cause (`is_startline` in `pcre2_compile.c`): for a conditional with an assertion it looks at the assertion and
  the "yes" part, not at the "no" part. If both start with `^`, the search only tries starts of lines.
- How Refract handles it: reported as unsupported. Found by `groups_match_pcre2`.

## V8: the linear fallback does not cover every pattern

- Engine: V8 14.6 (Node 26.13.1) with `--enable-experimental-regexp-engine-on-excessive-backtracks`.
- `^(a+)+$` on `a×28 + "!"`: about 1 ms with the flag. Still exponential (about 9 s) with a
  look-ahead (`^(?=a)(a+)+$`), a back-reference (`^(a+)+\1$`) or the `i` or `u` flag.
- A look-ahead wrapper used for full-match semantics also switches the fallback off, so the
  timing runner uses `^(?:p)$` for full matches without `m` (oracle/protocol.md).
