# Flavour: PCRE2 (10.44 in PHP 8.6, `preg_match` with the modifier `u`)

Status: front-end implemented (v0.8). Oracle: `oracle/pcre2/runner.php` (pinned Docker image
`php:8.6.1-cli-alpine`; ADR-0022). Tables: `crates/refract-core/src/tables/pcre2.rs`, measured from the
engine by `tools/gen_pcre2_tables.php`.

Sources: `pcre2_compile.c` as bundled in PHP 8.6.1 (`parse_regex`, `check_escape`, `get_ucp`,
`read_repeat_counts`, `get_branchlength`), `pcre2pattern(3)`
<https://www.pcre.org/current/doc/html/pcre2pattern.html>. Every rule below was probed on the real engine.

## Semantics profile

A pattern is the text between PHP's delimiters. `u` sets `PCRE2_UTF` and `PCRE2_UCP`. The other modifiers
have inline forms, `(?imsxnJU)`, except `A` (write `\A`) and `D` (write `\z`).

| Aspect | PCRE2 |
|---|---|
| Matching | backtracking, leftmost-first; exponential worst case (no memoisation) |
| `.` | any char except `\n`; with `s`: any |
| `$` | **end of haystack or just before a final `\n`** |
| `\Z` | as `$` without `m` |
| `\z` | end of haystack only |
| `^` with `m` | line start; line terminator `\n` only, and **not after a `\n` that ends the haystack** |
| `$` with `m` | line end; line terminator `\n` only |
| `\d` | general category Nd; ASCII with `aD` or `a` |
| `\w` | L, N, Mn and Pc; ASCII with `aW` or `a` |
| `\s` | category Z, `\h` and `\v`; ASCII with `aS` or `a` |
| `\b` | boundary between `\w` and non-`\w` |
| `(?i)` | Unicode simple case folding (`(?i)k` matches U+212A); with `r`, ASCII and other characters stay apart. Properties and POSIX classes ignore it |
| `\p{..}` | short and long names, any case, spaces `-` `_` ignored; `\p{Greek}` is Script_Extensions; `\p{sc:..}`, `\p{scx:..}`, `\p{bc:..}` |
| Limits | PHP gives up after `pcre.backtrack_limit` steps (1,000,000) or when compiled code runs out of stack, and returns `false`. Verdicts are about the match, not about these limits |

## Syntax (differences from Python that matter)

- `{` that does not form a quantifier is a **literal**. `{n}`, `{n,}`, `{n,m}`, `{,m}`, with spaces and tabs
  allowed inside; `{,}` is literal. Counts up to 65535.
- Quantifier on nothing, on another quantifier, or on `^ $ \A \Z \z \b \B \G \K` → error. A quantifier on a
  look-around is accepted and counts as at most one round.
- Lazy `*?`, possessive `*+`, `(?U)` swaps greedy and lazy. White space (with `x`), comments and `\E` may stand
  between a quantifier and its `?` or `+`.
- `\Q...\E` is literal text; the end of the pattern closes it, and a lone `\E` is ignored.
- Escapes: `\a \e \f \n \r \t`, `\cx`, `\xhh` (0 to 2 digits), `\x{h..}`, `\N{U+h..}`, `\0oo`, `\o{o..}`,
  `\N` (not `\n`), `\h \H \v \V`, `\R` (a line ending, atomic), `\K`. `\C` is an error with `u`. Any other ASCII letter
  is an error; any other character is itself.
- Backreferences: `\1`–`\9` always, `\10` and above if there are that many groups so far (else octal), `\g1`,
  `\g{-1}`, `\g{+1}`, `\k<n>`, `\k'n'`, `\k{n}`, `\g{n}`, `(?P=n)`. Forward references are allowed; a reference to a
  group that did not take part fails.
- In a class: `]` first is literal; `[:name:]` with `[:^name:]`; a hyphen next to a class such as `\d` is an
  error unless it is last; `\b` is backspace; `\B \R \X \N` are errors. `xx` ignores spaces and tabs in it. There are
  no set operations: `&&` is literal.
- Groups: `(?:)`, `(?<n>)`, `(?'n')`, `(?P<n>)`, atomic `(?>)`, branch reset `(?|..|..)`, comments `(?#..)`,
  look-around also by name (`(*pla:..)`, `(*positive_lookahead:..)`), conditionals `(?(1)..)`, `(?(<n>)..)`, `(?(n)..)`,
  `(?(?=..)..)`, `(?(DEFINE)..)`. Names are letters, digits and `_` (128 bytes at most); a name may be used
  twice with `J`.
- Flags `(?flags)` hold to the end of the enclosing group, **across `|`**: in `a(?i)b|c` the `c` ignores case. `(?^)`
  switches off `imnrsx`.
- Look-behind: every branch needs a maximum length; up to 255 if a branch has a variable length. `\X`, unlimited
  repeats and recursion are errors in it.
- Groups nest at most 250 deep.

## What the optimiser changes

PCRE2 makes `x*` possessive when nothing that `x` matches can start what follows
(`pcre2_auto_possess.c`). Version 10.44 is wrong about some neighbours, and then the pattern matches less than
it says: `.*\R` does not match `a\r`, nor `\w+\p{Mn}` the letter `a` with an accent
([findings](../../docs/findings.md)). The front-end follows the decisions of `compare_opcodes` where they are
wrong and makes the repetition possessive. `(*NO_AUTO_POSSESS)` at the start switches this off, in PCRE2 and
here.

## Not analysed

These are accepted by the engine and reported as unsupported: recursion and subroutine calls (`(?R)`, `(?1)`,
`(?&n)`, `\g<n>`), `\X`, script runs, the verbs other than `(*FAIL)` (`(*SKIP)`, `(*ACCEPT)`, …), settings at the start
that change what is matched (`(*CRLF)`, `(*NOTEMPTY)`, …), `\K` and `\G` (they change where a match starts), references to a name that two groups share, conditions on
recursion or on the version, and non-atomic look-around with a group in it.

So are these, because PCRE2 has two answers or one that is not modelled:

- a look-behind of variable length that also looks ahead (an assertion, an atomic group or a possessive repeat in
  it): the JIT compiler and the interpreter disagree;
- a pattern that starts with a conditional whose test and "yes" part start with `^` or `.*`, and whose "no" part does
  not: PCRE2 tries it at the start of a line only;
- a conditional with an assertion and no "no" part, in a look-around;
- a repetition where the decision about what follows is wrong for one way to go on and not certain for another;
- `[[:<:]]` and `[[:>:]]` with `aW`.

PCRE2 rejects a pattern whose compiled form is over 64 KB. The size is estimated, and a pattern that may come
near the limit is reported as unsupported.

## Analysis domain

Haystacks are strings of Unicode scalar values. PCRE2 rejects a surrogate in a pattern.
