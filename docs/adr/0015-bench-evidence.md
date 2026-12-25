# ADR-0015: What the Bench may claim

**Status:** accepted (UI2).

**Context.** The Bench shows four engines, but a browser can only run one of them, JavaScript.
The others have a model. The design spec has five evidence levels and defines *Proved* as "both
automaton constructions agree and the property holds for all strings".

**Decision.**

1. *Differs* needs both engines to have run. If either answer is a prediction, the lane says
   *Not confirmed* and "Predicted: ...".
2. *Same* for a predicted engine needs a proof that its model and the baseline's accept the same
   strings. Agreement on the test strings is not enough; the page then shows a shortest string on
   which they part, or up to which length none was found.
3. The Thompson construction repeats each proof (`cross_check_equivalence`). A proof it cannot
   repeat (a look-ahead inside an unbounded repetition, or its budget) is labelled "Proved, one
   construction", not "Proved for all strings". If the constructions ever
   disagree, nothing is claimed.
4. A witness is shown only after the reference interpreter, which shares no code with the
   automata, agrees on both sides.
5. The model of V8 is pinned to 14.6 and the visitor's browser is not. JavaScript is therefore
   run and predicted; if they disagree, the page says so and drops every proof about JavaScript.
6. The core does not name the construct behind a difference. Only hand-checked regexes carry an
   explanation; others have none rather than a guess.

**Consequences.** Until recorded and Pyodide results arrive (UI3), Python and Java never bend a
beam, and the default example shows two predictions. Until
UI4 the second construction had no look-behind, which `^` is lowered to, and most everyday proofs
carried the weaker label.
