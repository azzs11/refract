//! The pictures of the lens accept what the regex accepts, and follow an input the way the
//! automata do: every drawn step is checked against the direct semantics.

mod common;

use common::{arb_input, cases};
use proptest::prelude::*;
use refract_regex::lens::{EdgeKind, Graph, dfa, nfa, product};
use refract_regex::{Budget, ErrorKind, Flavor, Op, Regex, interp, parse};

/// Small patterns with every construct the NFA draws differently.
fn arb_pattern() -> impl Strategy<Value = String> {
    let leaf = prop::sample::select(vec![
        "a", "b", "[ab]", ".", "[^a]", "^", "$", r"\b", r"\B", "(?=a)", "(?!b)", "(?<=a)",
        "(?<!b)", "", "😀",
    ])
    .prop_map(String::from);
    leaf.prop_recursive(3, 12, 3, |inner| {
        prop_oneof![
            3 => prop::collection::vec(inner.clone(), 1..4).prop_map(|xs| xs.concat()),
            2 => (inner.clone(), inner.clone()).prop_map(|(a, b)| format!("(?:{a}|{b})")),
            2 => (inner, prop::sample::select(vec!["*", "+", "?", "{2}"]))
                .prop_map(|(x, q)| format!("(?:{x}){q}")),
        ]
    })
}

fn arb_text() -> impl Strategy<Value = String> {
    prop_oneof![
        3 => arb_input(),
        1 => "[ab\n😀]{0,5}",
    ]
}

fn regex(js: bool, p: &str) -> Option<Regex> {
    if js {
        parse(Flavor::JavaScript, &format!("/{p}/")).ok()
    } else {
        parse(Flavor::Python, p).ok()
    }
}

/// Is one of the states after step `i` accepting?
fn matched(g: &Graph, i: usize) -> bool {
    g.steps[i].states.iter().any(|&q| g.states[q].accepting)
}

/// Edges join states the input was and is in, and every state it is in was reached by one.
fn connected(g: &Graph) -> bool {
    g.steps.iter().enumerate().skip(1).all(|(i, step)| {
        let before = &g.steps[i - 1].states;
        let all_known = (step.edges.iter()).all(|&e| e < g.edges.len());
        let read = |e: &&usize| g.edges[**e].kind == EdgeKind::Read;
        let from_before =
            (step.edges.iter().filter(read)).any(|&e| before.contains(&g.edges[e].from));
        let reached = (step.states.iter()).all(|q| step.edges.iter().any(|&e| g.edges[e].to == *q));
        all_known && reached && (from_before || step.states.is_empty())
    })
}

/// An answer, unless the regex is outside the exact analysis or over budget.
fn drawn<T>(r: refract_regex::Result<T>) -> Result<Option<T>, TestCaseError> {
    match r {
        Ok(x) => Ok(Some(x)),
        Err(e) if matches!(e.kind, ErrorKind::Budget | ErrorKind::Unsupported) => Ok(None),
        Err(e) => Err(TestCaseError::fail(e.message)),
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(3_000)))]

    #[test]
    fn pictures_accept_what_the_regex_does(
        p in arb_pattern(),
        q in arb_pattern(),
        js in any::<bool>(),
        search in any::<bool>(),
        input in arb_text(),
    ) {
        let (Some(re), Some(other)) = (regex(js, &p), regex(!js, &q)) else { return Ok(()) };
        let op = if search { Op::Search } else { Op::FullMatch };
        let budget = Budget::small().start();
        let ends = (0..=input.chars().count()).map(|n| input.chars().take(n).collect::<String>());
        let prefixes: Vec<String> = ends.collect();
        let truth = |re: &Regex, s: &str| interp::is_match(re, op, s, 200_000);

        if let Some(g) = drawn(dfa(&re, op, &input, &budget))? {
            for (i, s) in prefixes.iter().enumerate() {
                let Ok(want) = truth(&re, s) else { continue };
                prop_assert_eq!(matched(&g, i), want, "dfa of {} on {:?}", p, s);
            }
            prop_assert!(connected(&g), "{:?}", g);
        }
        if let Some(g) = drawn(nfa(&re, op, &input, &budget))? {
            for (i, s) in prefixes.iter().enumerate() {
                let Ok(want) = truth(&re, s) else { continue };
                prop_assert_eq!(matched(&g, i), want, "nfa of {} on {:?}: {:?}", p, s, g);
            }
            // An astral character is two steps for JavaScript, so its edges need not meet.
            prop_assert!(connected(&g) || js && input.contains('😀'), "{:?}", g);
        }
        if let Some((g, witness)) = drawn(product(&re, &other, op, Some(&input), &budget))? {
            for (i, s) in prefixes.iter().enumerate() {
                let (Ok(x), Ok(y)) = (truth(&re, s), truth(&other, s)) else { continue };
                let state = &g.states[g.steps[i].states[0]];
                prop_assert_eq!(state.sides, Some((x, y)), "{} and {} on {:?}", p, q, s);
                prop_assert_eq!(state.accepting, x != y);
            }
            prop_assert!(connected(&g), "{:?}", g);
            if let Some(w) = witness
                && let (Ok(x), Ok(y)) = (truth(&re, &w), truth(&other, &w))
            {
                prop_assert!(x != y, "{:?} for {} and {}", w, p, q);
            }
        }
    }
}
