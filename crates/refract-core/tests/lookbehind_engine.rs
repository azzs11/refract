//! The context-aware derivative engine (ADR-0008) against the direct set-based semantics, on
//! random terms with look-behind atoms. The Thompson engine, whose look-behinds are guarded
//! ε-edges, must agree with both.

mod common;

use common::{arb_input, arb_re_with_behind, cases};
use proptest::prelude::*;
use refract_regex::automata::{alphabet_for, dfa};
use refract_regex::equiv::{Side, Verdict, equivalent};
use refract_regex::minimize::hopcroft;
use refract_regex::{Budget, Engine, ErrorKind};

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(5_000)))]

    #[test]
    fn behind_dfa_matches_direct_semantics(re in arb_re_with_behind(), inputs in prop::collection::vec(arb_input(), 1..10)) {
        let budget = Budget::small().start();
        let alpha = alphabet_for(&[&re]);
        let m = match dfa(&re, &alpha, Engine::Derivative, &budget) {
            Ok(m) => m,
            Err(e) => {
                prop_assert_eq!(e.kind, ErrorKind::Budget, "{}", e.message);
                return Ok(());
            }
        };
        let min = hopcroft(&m);
        for s in &inputs {
            let want = re.matches_naive(s);
            prop_assert_eq!(m.accepts(s), want, "{:?} for {}", s, re);
            prop_assert_eq!(min.accepts(s), want, "minimised, {:?} for {}", s, re);
        }
    }

    /// The second construction, on its own and against the first.
    #[test]
    fn thompson_agrees_on_behinds(re in arb_re_with_behind(), inputs in prop::collection::vec(arb_input(), 1..10)) {
        let budget = Budget::small().start();
        let alpha = alphabet_for(&[&re]);
        let (t, d) = match (dfa(&re, &alpha, Engine::Thompson, &budget), dfa(&re, &alpha, Engine::Derivative, &budget)) {
            (Ok(t), Ok(d)) => (t, d),
            (Err(e), _) | (_, Err(e)) => {
                prop_assert_eq!(e.kind, ErrorKind::Budget, "{}", e.message);
                return Ok(());
            }
        };
        for s in &inputs {
            prop_assert_eq!(t.accepts(s), re.matches_naive(s), "{:?} for {}", s, re);
        }
        prop_assert_eq!(hopcroft(&t).canonical(), hopcroft(&d).canonical(), "{}", re);
    }

    #[test]
    fn behind_witnesses_are_valid(a in arb_re_with_behind(), b in arb_re_with_behind()) {
        let budget = Budget::small().start();
        let Ok(rep) = equivalent(&a, &b, Engine::Derivative, &budget) else { return Ok(()) };
        if let Verdict::Different(w) = rep.verdict {
            let (x, y) = (a.matches_naive(&w.text), b.matches_naive(&w.text));
            prop_assert!(x != y, "witness {:?} does not distinguish {} and {}", w.text, a, b);
            prop_assert_eq!(w.accepted_by == Side::Left, x);
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(5_000)))]

    /// Fixed points `X = k | r·X` (look-ahead inside unbounded repetition, ADR-0008), with
    /// look-ahead-style intersections and look-behinds inside, against unfolding semantics.
    #[test]
    fn fixed_points_match_direct_semantics(
        r in arb_re_with_behind(),
        k in arb_re_with_behind(),
        guard in arb_re_with_behind(),
        inputs in prop::collection::vec(arb_input(), 1..10),
    ) {
        use refract_regex::Re;
        // r constrained by a look-ahead on the rest of the input: (rΣ* ∩ guardΣ*) style.
        let step = Re::And(vec![
            Re::Concat(vec![r.clone(), Re::Var(0)]),
            Re::Concat(vec![guard, Re::any_star()]),
        ]);
        let fix = Re::Fix { var: 0, body: Box::new(Re::Alt(vec![k, step])) };
        let budget = Budget::small().start();
        let alpha = alphabet_for(&[&fix]);
        let m = match dfa(&fix, &alpha, Engine::Derivative, &budget) {
            Ok(m) => m,
            Err(e) => {
                prop_assert_eq!(e.kind, ErrorKind::Budget, "{}", e.message);
                return Ok(());
            }
        };
        for s in &inputs {
            prop_assert_eq!(m.accepts(s), fix.matches_naive(s), "{:?} for {}", s, fix);
        }
    }
}
