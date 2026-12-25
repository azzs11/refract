# ADR-0022: PCRE2, through PHP

**Status:** accepted (v0.8). Applies [ADR-0009](0009-engine-measured-tables-and-oracle.md) to a sixth
engine.

**Context.** PCRE2 is a library, not a language: it does nothing until a program sets its options and
calls it. The same pattern reads differently with and without `PCRE2_UTF` and `PCRE2_UCP`, and in
versions that are years apart.

**Decision.**

1. *The engine is PHP's `preg_match`.* It is the most used way to PCRE2, it bundles a known version, and it
   has a pinned official image (PHP 8.6.1 with PCRE2 10.44). An installed PHP may be linked with another
   PCRE2, so the oracle runs in Docker only.
2. *Patterns are read with the modifier `u`*: UTF-8 text, and `\w`, `\d`, `\s`, `\b` by Unicode properties.
   Refract compares languages over Unicode text, and without `u` PHP matches bytes. The other modifiers have
   inline forms.
3. *The parser is a port of `pcre2_compile.c`*, and the tables are measured on the engine.
4. *What the optimiser gets wrong is part of the engine.* PCRE2 makes some repetitions possessive to save time,
   and in 10.44 that changes what some patterns match. The front-end follows the same decisions, so the IR
   says what the engine does. Where the decision cannot be followed, or where the JIT compiler and the
   interpreter give two answers, the pattern is reported as unsupported ([findings](../findings.md)).
5. *Limits are not semantics.* PHP returns `false` after `pcre.backtrack_limit` steps. The runner lifts the
   limit, and asks the interpreter when compiled code runs out of stack.
6. *ReDoS: the model is the interpreter.* The JIT compiler saves many of the retries of a search, so a
   quadratic prediction may be measured as linear. `pcre2-nojit` in `refract redos --engines` times PCRE2
   without it, as it runs where the JIT compiler is switched off.

**Consequences.** Programs that call PCRE2 without `PCRE2_UCP` (PHP without `u`, for one)
read `\w` and the like as ASCII. Write `(?a)` at the start to have that here. Recursion, `\K`, `\G` and the
backtracking verbs are read but not analysed.
