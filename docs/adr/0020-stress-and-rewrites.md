# ADR-0020: The Stress page, and rewrites with a proof

**Status:** accepted (v0.8).

**Context.** The ReDoS lab (ADR-0012) predicts and times on the command line. The design spec asks
for a page: a time curve per engine from real runs, the predicted class, the attack string, and a
rewrite "only with a Proved seal". Repair tools exist (RegexScalpel, REMEDY); most check their
result with tests or with a detector.

**Decision.**

1. *Rewrites are found by small rules and accepted by proof* (`refract_core::rewrite`). A rule edits
   the source text where the ambiguity is and copies the rest, so the regex stays the author's. A
   rewrite is offered only when all of this holds:
   - it matches exactly the same strings as a full match, a search and a match at the start, proved
     by the derivative automata **and** by the Thompson construction (a bounded check is no proof);
   - the analysis finds no ambiguous loop left for the operation asked about, in that flavour. "No
     failing attack was found" is not enough;
   - it has the same capture groups, with the same names, in the same order.
2. *What the proof does not cover is said next to it.* The same strings match; where a match starts
   or ends in a search, and what a rewritten group captures, may change.
3. *No rewrite is an answer.* Back-references are never offered one (no proof), nor are patterns
   with look-around of their own (the analysis does not model its cost).
4. *A look-behind can stop the retries of a search.* `\s+$` is quadratic because the search starts
   again inside the same spaces; `(?<!\s)\s+$` is linear in CPython, V8 and the JDK (measured). So
   the analysis follows a negated look-behind of one character: it blocks a path when the character
   just read is always in its set. When that is not certain, the path stays open. `^` without
   multi-line is the same thing: it blocks every path that has read a character.
5. *The curve is judged once.* The lengths to try and the class of a curve move from the command
   line to `refract_core::curve`; the page and the command line cannot disagree.
6. *The page measures when asked.* It opens with the predictions, and for the examples with curves
   recorded on the pinned engines. A button runs JavaScript and Python in the browser: these runs
   are slow by design, so they do not start by themselves. Each run is stopped after 2 s by ending
   its worker, and inputs stop at 50,000 characters.
7. *A curve is evidence about one engine and one attack.* "Confirmed" needs the predicted class;
   a faster engine is "Not confirmed", and a slower one is shown as slower than predicted.
8. *Recorded times are not compared by CI, their class is.* Times depend on the computer.

**Rejected.** Turning the minimal DFA back into a regex always gives an unambiguous one, but nobody
could review it. Atomic groups and possessive quantifiers would be short, but JavaScript has none and
they change what matches.

**Consequences.** The four engine inks are close to each other as line colours, so each line also has
its own dash and marker, as the design spec asks.
