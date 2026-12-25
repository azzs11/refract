//! Java flavour versus the real `java.util.regex` (spec/flavours/java.md), run in its pinned image.
//!
//! 1. Acceptance: we accept (Ok or Unsupported) exactly the patterns `Pattern.compile` accepts.
//! 2. Semantics: our automata agree with `matches()` / `find()` on random haystacks.
//!
//! Needs Docker with `refract-oracle-java` built (`docker build -t refract-oracle-java oracle/java`);
//! otherwise the tests print a note and pass vacuously. CI always has it.

mod common;

use common::cases;
use proptest::prelude::*;
use refract_oracle::{Engine as Oracle, EngineKind, Mode, Op as OOp, Outcome};
use refract_regex::automata::{alphabet_for, dfa};
use refract_regex::equiv::escape;
use refract_regex::{Budget, Engine, Flavor, Op, parse, regular::lower};
use std::sync::Mutex;

static JAVA: Mutex<Option<Oracle>> = Mutex::new(None);

/// Set once an engine failed to start: later cases skip at once instead of retrying.
static UNAVAILABLE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn with_java<T>(f: impl FnOnce(&mut Oracle) -> T) -> Option<T> {
    let mut guard = JAVA.lock().unwrap_or_else(|e| e.into_inner());
    if UNAVAILABLE.load(std::sync::atomic::Ordering::Relaxed) {
        return None;
    }
    if guard.is_none() {
        match Oracle::spawn(EngineKind::Java, Mode::from_env()) {
            Ok(e) => *guard = Some(e),
            Err(e) => {
                eprintln!("skipping java oracle tests: {e}");
                UNAVAILABLE.store(true, std::sync::atomic::Ordering::Relaxed);
                return None;
            }
        }
    }
    guard.as_mut().map(f)
}

const TOKENS: &[&str] = &[
    "a",
    "b",
    "é",
    "k",
    "K",
    "\u{212A}",
    "s",
    "ſ",
    "1",
    "\u{301}",
    ".",
    "^",
    "$",
    "|",
    "(",
    ")",
    "(?:",
    "(?i)",
    "(?iu)",
    "(?m)",
    "(?s)",
    "(?d)",
    "(?x)",
    "(?i:",
    "(?-i:",
    "(?<n>",
    "\\k<n>",
    "(?=",
    "(?!",
    "(?<=",
    "(?<!",
    "(?>",
    "*",
    "+",
    "?",
    "*?",
    "*+",
    "{",
    "}",
    "{2}",
    "{,2}",
    "{1,3}",
    "{2,}",
    "{3,1}",
    ",",
    "[",
    "]",
    "[^",
    "-",
    "&&",
    "\\",
    "\\d",
    "\\D",
    "\\w",
    "\\W",
    "\\s",
    "\\S",
    "\\h",
    "\\v",
    "\\R",
    "\\b",
    "\\B",
    "\\A",
    "\\z",
    "\\Z",
    "\\G",
    "\\1",
    "\\0",
    "\\01",
    "\\x41",
    "\\x{e9}",
    "\\u00e9",
    "\\Q",
    "\\E",
    "\\cA",
    "\\e",
    "\\n",
    "\\.",
    "\\-",
    "\\_",
    "\\q",
    " ",
    "#",
    "\n",
    "\\pL",
    "\\p{Lu}",
    "\\P{L}",
    "\\p{IsLatin}",
    "\\p{InGreek}",
    "\\p{IsAlphabetic}",
    "\\p{javaLowerCase}",
    "\\p{Lower}",
    "\\p{sc=Grek}",
    "\\p{blk=Basic Latin}",
    "\\p{gc=Nd}",
    "\\p{Bogus}",
];

const INPUT_CHARS: &[char] = &[
    'a', 'b', 'A', 'k', 'K', '\u{212A}', 'é', 'É', 's', 'S', 'ſ', '1', '\n', '\r', '\u{85}',
    '\u{2028}', ' ', '\t', '\u{A0}', '\x0B', '_', '-', '\u{301}', 'λ', '\x01', '😀', '𝒜',
];

fn pattern() -> impl Strategy<Value = String> {
    prop::collection::vec(prop::sample::select(TOKENS), 1..8).prop_map(|v| v.concat())
}

fn inputs() -> impl Strategy<Value = Vec<String>> {
    prop::collection::vec(
        prop::collection::vec(prop::sample::select(INPUT_CHARS), 0..6)
            .prop_map(|v| v.into_iter().collect::<String>()),
        1..16,
    )
}

fn check_acceptance(p: &str) -> Result<(), TestCaseError> {
    let ours = parse(Flavor::Java, p);
    let Some(theirs) = with_java(|py| py.run(p, OOp::Compile, &[])) else {
        return Ok(());
    };
    let theirs = theirs.map_err(|e| TestCaseError::fail(e.to_string()))?;
    let we_accept = match &ours {
        Ok(_) => true,
        Err(e) => e.kind.engine_accepts(),
    };
    let they_accept = matches!(theirs, Outcome::Matched(_));
    prop_assert_eq!(
        we_accept,
        they_accept,
        "pattern {:?}: ours = {:?}, Java = {:?}",
        p,
        ours.as_ref()
            .map(|r| r.root.to_string())
            .map_err(|e| e.message.clone()),
        theirs
    );
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(20_000)))]

    #[test]
    fn acceptance_matches_java(p in pattern()) {
        check_acceptance(&p)?;
    }

    #[test]
    fn prediction_matches_java(p in pattern(), hay in inputs()) {
        let Ok(ir) = parse(Flavor::Java, &p) else { return Ok(()) };
        let budget = Budget::small().start();
        let hay_refs: Vec<&str> = hay.iter().map(String::as_str).collect();
        for (op, oop) in [(Op::FullMatch, OOp::Full), (Op::Search, OOp::Search)] {
            // The interpreter (ADR-0011) must agree with the engine on every pattern, including
            // the non-regular ones the automata refuse.
            interp_check(&ir, op, oop, &hay)?;
            let Ok(re) = lower(&ir, op, &budget) else { continue };
            let alpha = alphabet_for(&[&re]);
            let Ok(m) = dfa(&re, &alpha, Engine::Derivative, &budget) else { continue };
            let Some(out) = with_java(|py| py.run(&p, oop, &hay_refs)) else { return Ok(()) };
            let Outcome::Matched(real) = out.map_err(|e| TestCaseError::fail(e.to_string()))? else {
                return Err(TestCaseError::fail(format!("we parsed {p:?} but Java rejects it")));
            };
            for (h, want) in hay.iter().zip(real) {
                prop_assert_eq!(
                    m.accepts(h), want,
                    "{} of {:?} on {}: refract vs Java", op.name(), p, escape(h)
                );
            }
        }
    }
}

/// A regex around a look-behind, whose reach Java works out from the lengths of its parts.
fn lookbehind() -> impl Strategy<Value = String> {
    let atom = prop::sample::select(
        &[
            "a", "b", ".", "[ab]", "(?:ab)", "(?:a|bb)", "😀", "\\b", "^", "[^a]", "\\p{So}",
            "\\P{So}",
        ][..],
    );
    let count = prop::sample::select(
        &[
            "", "", "", "*", "+", "?", "{2}", "{1,2}", "{2,}", "*?", "*+",
        ][..],
    );
    let part = (atom, count).prop_map(|(a, c)| format!("{a}{c}"));
    let open = prop::sample::select(&["(?<=", "(?<!"][..]);
    let after = prop::sample::select(&["", "a", "b", ".", "😀"][..]);
    (open, prop::collection::vec(part, 1..5), after)
        .prop_map(|(open, parts, after)| format!("{open}{}){after}", parts.concat()))
}

/// A regex that can tell a start inside a surrogate pair from one before it.
fn inside_a_pair() -> impl Strategy<Value = String> {
    let part = prop::sample::select(
        &[
            "\\B",
            "\\B",
            "\\b",
            ".",
            ".",
            ".",
            ".*",
            ".+",
            ".?",
            ".{2}",
            ".*?",
            ".++",
            "a",
            "b",
            "^",
            "$",
            "(?!a)",
            "(?!.b)",
            "(?=.b)",
            "(?=.$)",
            "(?<!a)",
            "(?<=^|a)",
            "(?<!.)",
            "(?:.|b)",
            "(?:.b)+",
            "(?:\\B.)*",
            "(?:(?!a).){2,}",
            "(?>.)",
            "(?:\\B|b){2}",
            "(?:^|b){2,}",
            "(?:(?<=a)|.){2,3}",
            "(?:|b){2}",
            "|",
        ][..],
    );
    prop::collection::vec(part, 1..6).prop_map(|v| v.concat())
}

/// The interpreter against the engine, and the automaton against the interpreter.
fn check_pairs(p: &str, hay: &[String]) -> Result<(), TestCaseError> {
    check_acceptance(p)?;
    let Ok(ir) = parse(Flavor::Java, p) else {
        return Ok(());
    };
    let budget = Budget::small().start();
    for (op, oop) in [(Op::FullMatch, OOp::Full), (Op::Search, OOp::Search)] {
        interp_check(&ir, op, oop, hay)?;
        let Ok(re) = lower(&ir, op, &budget) else {
            continue;
        };
        let Ok(m) = dfa(&re, &alphabet_for(&[&re]), Engine::Derivative, &budget) else {
            continue;
        };
        for h in hay {
            if let Ok(want) = refract_regex::interp::is_match(&ir, op, h, 200_000) {
                prop_assert_eq!(
                    m.accepts(h),
                    want,
                    "automaton {} of {:?} on {}",
                    op.name(),
                    p,
                    escape(h)
                );
            }
        }
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(20_000)))]

    #[test]
    fn lookbehinds_match_java(
        p in lookbehind(),
        hay in prop::collection::vec("[ab©😀]{0,6}", 1..12),
    ) {
        check_pairs(&p, &hay)?;
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(5_000)))]

    #[test]
    fn starts_inside_a_pair_match_java(
        p in inside_a_pair(),
        hay in prop::collection::vec("[ab😀]{0,5}", 1..12),
    ) {
        check_pairs(&p, &hay)?;
    }
}

/// Edge cases probed on JDK 25 (see spec/flavours/java.md).
#[test]
fn known_cases() {
    let cases = [
        "a{",
        "a{,2}",
        "{2}",
        "x{a}",
        "a{2}{3}",
        "a{2}*",
        "a*?",
        "a*??",
        "a*+",
        "a*++",
        "a**",
        "^*",
        r"\b*",
        "(?i)",
        "(?i)*",
        "a(?i)*",
        "]",
        "}",
        "[]a]",
        "[]",
        "[^]a]",
        "[a-]",
        "[-a]",
        "[a&&b]",
        "[a-z&&[^aeiou]]",
        "[a[bc]]",
        r"[\d-z]",
        r"[a-\d]",
        "[z-a]",
        r"\1",
        r"(a)\1",
        r"(a)\2",
        r"\1(a)",
        r"(a\1)",
        r"\0",
        r"\01",
        r"\0400",
        r"\08",
        r"\8",
        r"\x41",
        r"\x4",
        r"\x{1F600}",
        r"\cA",
        r"\c",
        r"\e",
        r"\a",
        r"\Q*+\E",
        r"\Qab",
        r"\E",
        r"\h",
        r"\H",
        r"\v",
        r"\R",
        r"\Z",
        r"\z",
        r"\G",
        r"\A",
        r"\-",
        r"\_",
        r"\ ",
        r"\é",
        "(?<n>a)",
        "(?<n>a)(?<n>b)",
        "(?<1a>a)",
        "(?<a_b>a)",
        r"\k<n>(?<n>a)",
        r"(?<n>a)\k<n>",
        r"\k<x>",
        "(?P<n>a)",
        "(?=a)",
        "(?<=a)",
        "(?<=a+)b",
        "(?<=a{1,3})b",
        "(?>a)",
        "(?x)a b",
        "(?x)[a b]",
        "(?x)a#c",
        "(?d)a",
        "(?u)a",
        "(?s-i:a)",
        "(?-)",
        "(?)",
        "(?i-)",
        "(?:",
        ")",
        "x|*",
        "()",
        "(?#c)",
        "(?<!a)b",
        "a{2,1}",
        "a{99999999999}",
        "a{2147483647}",
        r"[\w&&\d]",
        "[&&a]",
        "[a&&]",
        "[[a]]",
        r"[\Q]\E]",
        r"[\b]",
        r"\Bk",
        r"[a-\\]",
        r"[\\-a]",
        "[a&&&b]",
        "[^a&&b]",
        "[a-z&&]",
        "(?x)a{ 2}",
        "(?x)a {2}",
        r"\N{LATIN SMALL LETTER A}",
        r"[\1]",
        r"[\v-z]",
        "a{2}+{3}",
    ];
    let mut failures = Vec::new();
    for p in cases {
        if let Err(e) = check_acceptance(p) {
            failures.push(e.to_string());
        }
    }
    assert!(
        failures.is_empty(),
        "{} mismatches:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// UTF-16 stepping and the loop rule of docs/findings.md, as JDK 25 answered.
#[test]
fn known_searches() {
    let cases = [
        (r"(?<=\p{So})x", "😀x", false),
        (r"(?<!\p{L})x", "𐀀x", true),
        (r"(?<!\p{L}𐀀{0})x", "𐀀x", false),
        ("(?<=.)x", "😀x", true),
        ("(?<=..)x", "😀x", false),
        ("(?<=..)x", "😀ax", true),
        ("(?<=..𐀀{0})x", "a😀x", true),
        (r"\B.a", "b😀a", true),
        (r"\B[^b]", "a😀a", false),
        (r"^a(?:\B|b){2}$", "ab", false),
        (r"^a(?:|b){2}$", "ab", true),
    ];
    for (p, h, want) in cases {
        let ir = parse(Flavor::Java, p).expect(p);
        let got = refract_regex::interp::is_match(&ir, Op::Search, h, 200_000);
        assert_eq!(got, Ok(want), "{p} on {h}");
        check_pairs(p, &[h.to_string()]).expect(p);
    }
}

/// The interpreter's verdicts versus the real engine on the same haystacks.
fn interp_check(
    ir: &refract_regex::Regex,
    op: Op,
    oop: OOp,
    hay: &[String],
) -> Result<(), TestCaseError> {
    let mut mine = Vec::new();
    for h in hay {
        match refract_regex::interp::is_match(ir, op, h, 200_000) {
            Ok(b) => mine.push(Some(b)),
            Err(_) => mine.push(None), // step limit: no prediction
        }
    }
    let refs: Vec<&str> = hay.iter().map(String::as_str).collect();
    let Some(out) = with_java(|jv| jv.run(&ir.pattern, oop, &refs)) else {
        return Ok(());
    };
    let Outcome::Matched(real) = out.map_err(|e| TestCaseError::fail(e.to_string()))? else {
        return Err(TestCaseError::fail(format!(
            "we parsed {:?} but the engine rejects it",
            ir.pattern
        )));
    };
    for ((h, want), got) in hay.iter().zip(real).zip(mine) {
        if let Some(got) = got {
            prop_assert_eq!(
                got,
                want,
                "interpreter {} of {:?} on {} vs engine",
                op.name(),
                ir.pattern,
                escape(h)
            );
        }
    }
    Ok(())
}
