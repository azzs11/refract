//! Rewrites (ADR-0020) against the reference interpreter, which shares no code with the automata
//! that prove them, and against the corpus of known vulnerable patterns.

mod common;

use common::cases;
use proptest::prelude::*;
use refract_regex::interp::is_match;
use refract_regex::redos::{Growth, analyse};
use refract_regex::rewrite::make_safe;
use refract_regex::{Budget, Flavor, Op, parse};

const FLAVORS: [Flavor; 4] = [
    Flavor::Python,
    Flavor::JavaScript,
    Flavor::Java,
    Flavor::Pcre2,
];

/// Mostly loops: that is where the rules are.
const TOKENS: &[&str] = &[
    "a", "b", "-", " ", "[ab]", "[^b]", "\\w", "\\s", ".", "a+", "a*", "\\w+", "\\s*", "-?",
    "(a|b)", "(a|ab)", "(\\w+-?)", "(", "(?:", ")", ")+", ")*", ")?", "){2,}", "|", "+", "*", "+?",
    "?", "^", "$",
];

fn text(f: Flavor, p: &str) -> String {
    match f {
        Flavor::JavaScript => format!("/{p}/"),
        _ => p.to_string(),
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(4_000)))]

    #[test]
    fn rewrites_match_the_same_strings(
        p in prop::collection::vec(prop::sample::select(TOKENS), 1..7).prop_map(|v| v.concat()),
        f in prop::sample::select(FLAVORS.to_vec()),
        search in any::<bool>(),
        inputs in prop::collection::vec("[ab\\- \n!]{0,9}", 12),
    ) {
        let op = if search { Op::Search } else { Op::FullMatch };
        let Ok(before) = parse(f, &text(f, &p)) else { return Ok(()) };
        let mut budget = Budget::small();
        budget.max_dfa_states = 300;
        let Ok(Ok(r)) = make_safe(&before, op, &budget.start()) else { return Ok(()) };
        let after = parse(f, &r.pattern).unwrap();
        prop_assert_eq!(&before.captures, &after.captures);
        prop_assert!(!r.steps.is_empty());
        let growth = analyse(&after, op, &Budget::small().start()).unwrap();
        prop_assert!(growth.growth == Growth::Linear && growth.unambiguous, "{} → {}", p, r.pattern);
        let (before_start, after_start) = (before.clone().at_start(), after.clone().at_start());
        for s in &inputs {
            for (a, b, op) in [
                (&before, &after, Op::FullMatch),
                (&before, &after, Op::Search),
                (&before_start, &after_start, Op::Search),
            ] {
                if let (Ok(x), Ok(y)) = (is_match(a, op, s, 200_000), is_match(b, op, s, 200_000)) {
                    prop_assert_eq!(x, y, "{} → {} on {:?} ({})", p, r.pattern, s, op.name());
                }
            }
        }
    }
}

/// How many of the vulnerable patterns get a rewrite (bench/results/rewrites.md).
#[test]
fn the_corpus_keeps_its_rewrites() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../bench/redos/corpus.json");
    let corpus = std::fs::read_to_string(path).unwrap();
    let corpus: serde_json::Value = serde_json::from_str(&corpus).unwrap();
    for (f, want) in FLAVORS.into_iter().zip([27, 27, 23]) {
        let mut found = 0;
        for p in corpus["patterns"].as_array().unwrap() {
            let re = parse(f, &text(f, p["pattern"].as_str().unwrap())).unwrap();
            let budget = Budget::default().start();
            if analyse(&re, Op::Search, &budget).unwrap().growth != Growth::Linear {
                found += usize::from(make_safe(&re, Op::Search, &budget).unwrap().is_ok());
            }
        }
        assert_eq!(found, want, "{f}");
    }
}
