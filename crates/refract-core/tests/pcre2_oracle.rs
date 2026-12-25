//! PCRE2 flavour versus the real engine in PHP (spec/flavours/pcre2.md).
//!
//! 1. Acceptance: we accept (Ok or Unsupported) exactly the patterns that PCRE2 compiles.
//! 2. Semantics: wherever we can build an automaton, and wherever the interpreter gives an answer,
//!    it agrees with `preg_match` on random haystacks.
//!
//! Needs `REFRACT_ORACLE` and the Docker image `refract-oracle-pcre2`; otherwise the tests print a
//! note and pass vacuously, so `cargo test` works on any machine. CI always has it.

mod common;

use common::cases;
use proptest::prelude::*;
use refract_oracle::{Engine as Oracle, EngineKind, Mode, Op as OOp, Outcome};
use refract_regex::automata::{alphabet_for, dfa};
use refract_regex::equiv::escape;
use refract_regex::interp::is_match;
use refract_regex::testgen::cover;
use refract_regex::translate::{Outcome as Translated, translate};
use refract_regex::{Budget, Engine, Flavor, Op, parse, regular::lower};
use std::sync::Mutex;

static PCRE2: Mutex<Option<Oracle>> = Mutex::new(None);

/// Set once an engine failed to start: later cases skip at once instead of retrying.
static UNAVAILABLE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn with_pcre2<T>(f: impl FnOnce(&mut Oracle) -> T) -> Option<T> {
    let mut guard = PCRE2.lock().unwrap_or_else(|e| e.into_inner());
    if UNAVAILABLE.load(std::sync::atomic::Ordering::Relaxed) {
        return None;
    }
    if guard.is_none() {
        match Oracle::spawn(EngineKind::Pcre2, Mode::from_env()) {
            Ok(e) => *guard = Some(e),
            Err(e) => {
                eprintln!("skipping pcre2 oracle tests: {e}");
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
    "ß",
    "ſ",
    "s",
    "1",
    "2",
    "²",
    "٣",
    ".",
    "^",
    "$",
    "|",
    "(",
    ")",
    "(?:",
    "(?i)",
    "(?i:",
    "(?-i)",
    "(?ir)",
    "(?s)",
    "(?m)",
    "(?x)",
    "(?xx)",
    "(?U)",
    "(?n)",
    "(?J)",
    "(?a)",
    "(?aD)",
    "(?aW)",
    "(?aP)",
    "(?aT)",
    "(?^)",
    "(?^i:",
    "(?<n>",
    "(?'n'",
    "(?P<m>",
    "(?P=n)",
    "\\k<n>",
    "\\k{n}",
    "\\g{n}",
    "\\g{-1}",
    "\\g1",
    "\\g{+1}",
    "(?|",
    "(?>",
    "(*atomic:",
    "(?#c)",
    "(?=",
    "(?!",
    "(?<=",
    "(?<!",
    "(*pla:",
    "(*nlb:",
    "(?*",
    "(?(1)",
    "(?(<n>)",
    "(?(n)",
    "(?(?=a)",
    "(?(DEFINE)",
    "(?(R1)",
    "(?C1)",
    "(*F)",
    "(*ACCEPT)",
    "(*MARK:x)",
    "(?R)",
    "(?1)",
    "*",
    "+",
    "?",
    "{2}",
    "{,2}",
    "{1,3}",
    "{2,}",
    "{3,1}",
    "{ 1 , 2 }",
    "{",
    "}",
    ",",
    "[",
    "]",
    "[^",
    "-",
    "&&",
    "[:alpha:]",
    "[:^alpha:]",
    "[:lower:]",
    "[:^ascii:]",
    "[:digit:]",
    "[[:<:]]",
    "[.a.]",
    "\\",
    "\\d",
    "\\D",
    "\\w",
    "\\W",
    "\\s",
    "\\S",
    "\\h",
    "\\H",
    "\\v",
    "\\V",
    "\\R",
    "\\N",
    "\\X",
    "\\K",
    "\\G",
    "\\b",
    "\\B",
    "\\A",
    "\\Z",
    "\\z",
    "\\1",
    "\\2",
    "\\11",
    "\\x41",
    "\\x{e9}",
    "\\x",
    "\\0",
    "\\08",
    "\\101",
    "\\o{101}",
    "\\n",
    "\\cA",
    "\\.",
    "\\-",
    "\\e",
    "\\y",
    "\\Q",
    "\\E",
    "\\p{L}",
    "\\p{^Lu}",
    "\\P{Ll}",
    "\\pN",
    "\\p{Greek}",
    "\\p{sc:Greek}",
    "\\N{U+e9}",
    " ",
    "#",
    "\n",
    "\t",
];

const INPUT_CHARS: &[char] = &[
    'a', 'b', 'A', 'k', 'K', '\u{212A}', 'é', 'É', 'ß', 's', 'S', 'ſ', '1', '²', '٣', '\n', '\r',
    ' ', '\t', '\u{85}', '\u{2028}', '\u{A0}', '_', '-', '.', 'λ', '\u{200}', '\x01',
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
    let ours = parse(Flavor::Pcre2, p);
    let Some(theirs) = with_pcre2(|e| e.run(p, OOp::Compile, &[])) else {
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
        "pattern {:?}: ours = {:?}, PCRE2 = {:?}",
        p,
        ours.as_ref()
            .map(|r| r.root.to_string())
            .map_err(|e| e.message.clone()),
        theirs
    );
    Ok(())
}

/// Well-formed nesting of everything that sets or reads a group.
fn nested_pattern() -> impl Strategy<Value = String> {
    let leaf = prop::sample::select(vec![
        "a", "b", "[ab]", ".", "", r"\1", r"\2", r"(?i:\1)", "$", "^", r"\b", "c",
    ])
    .prop_map(String::from);
    leaf.prop_recursive(5, 24, 3, |x| {
        let quantifiers = vec![
            "*", "+", "?", "*?", "+?", "??", "*+", "?+", "{2}", "{0,2}", "{1,3}?", "{2,}",
        ];
        prop_oneof![
            4 => (x.clone(), x.clone()).prop_map(|(a, b)| format!("{a}{b}")),
            2 => (x.clone(), x.clone()).prop_map(|(a, b)| format!("(?:{a}|{b})")),
            4 => x.clone().prop_map(|a| format!("({a})")),
            4 => (x.clone(), prop::sample::select(quantifiers))
                .prop_map(|(a, q)| format!("(?:{a}){q}")),
            1 => (x.clone(), x.clone()).prop_map(|(a, b)| format!("(?|({a})|({b}))")),
            1 => x.clone().prop_map(|a| format!("(?>{a})")),
            1 => x.clone().prop_map(|a| format!("(?={a})")),
            1 => x.clone().prop_map(|a| format!("(?!{a})")),
            1 => x.clone().prop_map(|a| format!("(?<={a})")),
            1 => x.clone().prop_map(|a| format!("(?<!{a})")),
            1 => (x.clone(), x.clone()).prop_map(|(a, b)| format!("(?(1){a}|{b})")),
            1 => (x.clone(), x.clone(), x).prop_map(|(a, b, c)| format!("(?(?={a}){b}|{c})")),
        ]
    })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(20_000)))]

    #[test]
    fn acceptance_matches_pcre2(p in pattern()) {
        check_acceptance(&p)?;
    }

    #[test]
    fn prediction_matches_pcre2(p in pattern(), hay in inputs()) {
        let Ok(ir) = parse(Flavor::Pcre2, &p) else { return Ok(()) };
        let budget = Budget::small().start();
        let hay_refs: Vec<&str> = hay.iter().map(String::as_str).collect();
        for (op, oop) in [(Op::FullMatch, OOp::Full), (Op::Search, OOp::Search)] {
            // The interpreter (ADR-0011) must agree with the engine on every pattern, including
            // the non-regular ones the automata refuse.
            interp_check(&ir, op, oop, &hay)?;
            let Ok(re) = lower(&ir, op, &budget) else { continue };
            let alpha = alphabet_for(&[&re]);
            let Ok(m) = dfa(&re, &alpha, Engine::Derivative, &budget) else { continue };
            let Some(out) = with_pcre2(|e| e.run(&p, oop, &hay_refs)) else { return Ok(()) };
            let Outcome::Matched(real) = out.map_err(|e| TestCaseError::fail(e.to_string()))? else {
                return Err(TestCaseError::fail(format!("we parsed {p:?} but PCRE2 rejects it")));
            };
            for (h, want) in hay.iter().zip(real) {
                prop_assert_eq!(
                    m.accepts(h), want,
                    "{} of {:?} on {}: refract vs PCRE2", op.name(), p, escape(h)
                );
            }
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(20_000)))]

    #[test]
    fn groups_match_pcre2(
        p in nested_pattern(),
        hay in prop::collection::vec("[abcA\n]{0,6}", 1..12),
    ) {
        check_acceptance(&p)?;
        if let Ok(ir) = parse(Flavor::Pcre2, &p) {
            interp_check(&ir, Op::FullMatch, OOp::Full, &hay)?;
            interp_check(&ir, Op::Search, OOp::Search, &hay)?;
        }
    }
}

/// A verified translation from or into PCRE2 has the source's answer on every coverage string of
/// the source, on the real engine.
fn translation_holds(from: Flavor, to: Flavor, p: &str) -> Result<(), TestCaseError> {
    let text = match from {
        Flavor::JavaScript => format!("/{p}/u"),
        _ => p.to_string(),
    };
    let budget = Budget::small().start();
    let Ok(src) = parse(from, &text) else {
        return Ok(());
    };
    let Ok(out) = translate(&src, to, &budget) else {
        return Ok(());
    };
    if !out.verified() {
        return Ok(());
    }
    let Translated::Printed { text: printed, .. } = out else {
        return Ok(());
    };
    let on_pcre2 = if to == Flavor::Pcre2 { &printed } else { p };
    let other = parse(to, &printed).map_err(|e| TestCaseError::fail(e.message))?;
    for (op, oop) in [(Op::FullMatch, OOp::Full), (Op::Search, OOp::Search)] {
        let Ok(cs) = cover(&src, op, &budget) else {
            continue;
        };
        let inputs: Vec<&str> = cs.iter().map(|c| c.text.as_str()).collect();
        let Some(real) = with_pcre2(|e| e.run(on_pcre2, oop, &inputs)) else {
            return Ok(());
        };
        let Ok(Outcome::Matched(real)) = real else {
            return Err(TestCaseError::fail(format!(
                "PCRE2 rejects {on_pcre2:?} (from {text:?})"
            )));
        };
        for (s, got) in inputs.iter().zip(real) {
            for re in [&src, &other] {
                if let Ok(want) = is_match(re, op, s, 200_000) {
                    prop_assert_eq!(
                        got,
                        want,
                        "{} {:?} → {} {:?}, {} on {}",
                        from,
                        text,
                        to,
                        printed,
                        op.name(),
                        escape(s)
                    );
                }
            }
        }
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(cases(4_000)))]

    #[test]
    fn verified_translations_hold_on_pcre2(
        tokens in prop::collection::vec(prop::sample::select(vec![
            "a", "b", "é", "K", "1", "😀", " ", ".", "^", "$", "|", "(", ")", "(?:", "(?i)", "(?m)",
            "(?s)", "(?=", "(?!", "(?<=", "(?<!", "(?>", "*", "+", "?", "++", "{2}", "{1,3}", "[a-c]",
            "[^a]", "\\d", "\\w", "\\W", "\\s", "\\b", "\\B", "\\n", "\\.", "\\1", "\\z", "\\Z",
        ]), 1..7),
        other in prop::sample::select(vec![
            Flavor::JavaScript, Flavor::Python, Flavor::Go, Flavor::Java, Flavor::Rust,
        ]),
        into in any::<bool>(),
    ) {
        let (from, to) = if into { (other, Flavor::Pcre2) } else { (Flavor::Pcre2, other) };
        translation_holds(from, to, &tokens.concat())?;
    }
}

/// Edge cases, many of them from reading `pcre2_compile.c` (see spec/flavours/pcre2.md).
#[test]
fn known_cases() {
    let nested = |n: usize| "(".repeat(n) + &")".repeat(n);
    let cases = [
        "",
        "a{",
        "a{}",
        "a{,3}",
        "a{,}",
        "a{ 2}",
        "a**",
        "x*{2}",
        "^*",
        r"\b*",
        "[]",
        "[]a]",
        "[^]a]",
        "[a-]",
        r"[\d-z]",
        "[z-a]",
        "[]-a]",
        "a(?#x)*",
        "(?#x)*",
        "a(?i)",
        "(?i)(?m)a",
        "(?x) (?i)a",
        r"(a)\1",
        r"\1(a)",
        r"(a\1)",
        r"\8",
        r"\08",
        r"\400",
        r"[\400]",
        r"[\A]",
        "(?u)a",
        r"(?a:\w)",
        r"(?-a:\w)",
        "(?i-i:a)",
        "(?-:a)",
        "(?<=a+)b",
        "(?<=a|bc)d",
        "(?<=ab|cd)e",
        "(?(1)a|b)",
        "(?(1)a|b)(c)",
        "(a)(?(1)a|b|c)",
        "(?>a)",
        "a*+",
        "a{2}+",
        "(?=a)*",
        "(?P<é>x)",
        "(?P<1a>x)",
        "(?P<a>x)(?P<a>y)",
        "(?P=a)",
        r"\ud800",
        "\\",
        "a|*",
        "()",
        "a*?+",
        r"\Q",
        r"\e",
        "(?L)a",
        "(?au)a",
        "(?a)(?u)a",
        "(?P>x)",
        "(?<x>a)",
        "a{4294967295}",
        "a{4294967294}",
        "(?t)a",
        "(?x)[ a]",
        "(?x)a{ 2}",
        "a?+",
        "a*(?#c)+",
        "(?x)a* +b",
        "a{65535}",
        "a{65536}",
        "(?xxx)[a b]",
        "(?x)(?xx-x)a b",
        "(?i-)a",
        "(?^-i)a",
        "(?)a",
        "[a\\",
        r"\Qa\\",
        "[\\Q]\\E]",
        "[\\E]a]",
        "[ \\E^a]",
        "[a-\\E]",
        "[a-\\d]",
        r"[\d-]",
        r"[\d-a]",
        "[[:alpha:]-a]",
        "[a-[:alpha:]]",
        "[[:foo:]]",
        "[[:^alpha:]]",
        "[:alpha:]",
        "[:alpha]",
        "[[.a.]]",
        "[[=a=]]",
        "[[:<:]]*a",
        "[a[:<:]]",
        r"\k<n>(?<n>a)",
        r"\k<n>",
        r"\k",
        r"\kn",
        r"\g",
        r"\g0",
        r"\g{0}",
        r"\g-1",
        r"(a)\g-1",
        r"\g+1(a)",
        r"\g<1>(a)",
        r"\g<+1>(a)",
        r"\g'n'(?<n>a)",
        "(?-1)",
        "(a)(?-1)",
        "(?+1)",
        "(?+1)(a)",
        "(?+a)",
        "(?0)",
        "(?2)(a)",
        "(?&n)",
        "(?P>n)(?<n>a)",
        "(?|(a)|(b)(c))(d)\\4",
        "(?|(a)|(b)(c))(d)\\3",
        "(?|(?<a>x)|(?<b>y))",
        "(?|(?<a>x)|(?<a>y))\\k<a>",
        "(?J)(?<a>x)(?<a>y)",
        "(?<a>x)(?J)(?<a>y)",
        "(?<é1>x)",
        "(?< a>x)",
        r"\k{ a }(?<a>x)",
        "(?(1)a)",
        "(?(-1)a)",
        "(b)(?(-1)a)",
        "(?(+1)a)(b)",
        "(?(0)a)",
        "(?(DEFINE)a|b)",
        "(?(DEFINE)(?<n>a))\\k<n>",
        "(?(<DEFINE>)a|b)",
        "(?(VERSION>=10.4)a)",
        "(?(VERSION)a)",
        "(?(VERSION=10.444)a)",
        "(?(R)a)",
        "(?(R1)a)",
        "(?(R1)a)(?<R1>b)",
        "(?(R&n)a)(?<n>b)",
        "(?(?=a)b|c|d)",
        "(?(?=a)*b)",
        "(?(?>a)b)",
        "(?(?C1)(?=a)b)",
        "(?(*pla:a)b|c)",
        "(?(*napla:a)b|c)",
        "(?(a)",
        "(*pla:a)*",
        "(*foo:a)",
        "(*FOO)",
        "(*F:x)a",
        "(*F)*",
        "(*ACCEPT)*",
        "(*MARK)",
        "(*MARK:)",
        "(*:x)a",
        "(*)",
        "(*UTF)(*UCP)a",
        "(*CRLF)a",
        "(*LIMIT_MATCH=9)a",
        "(*LIMIT_MATCH=)a",
        "(*UTF8)a",
        "(?C255)a",
        "(?C256)a",
        "(?C{a}}b})a",
        "(?Cx)a",
        "a(?C)*",
        r"\N{2}",
        r"\N{U+41}",
        r"\N{ U+41 }",
        r"\N{x}",
        r"[\N]",
        r"[\N{U+41}]",
        r"\x{110000}",
        r"\x{ 41 }",
        r"\x{}",
        r"\x{4 1}",
        r"\x{d800}",
        r"\o{777}",
        r"\o{8}",
        r"\o7",
        r"\c",
        "\\cé",
        r"\C",
        r"\i",
        r"\é",
        r"[\k]",
        r"[\g]",
        r"[\K]",
        r"[\8]",
        r"\81",
        r"\99999999999",
        r"\11111111111",
        r"\p{ ^L }",
        r"\p{^L}",
        r"\p{Foo}",
        r"\p",
        r"\p{L",
        r"\p{l&}",
        r"\p{sc=Greek}",
        r"\p{sc:L}",
        r"\p{scx:Greek}",
        r"\p{bc:control}",
        r"\p{bidiclass:AL}",
        r"\p{gc:L}",
        r"\p{g_re-ek}",
        r"\p{Any}",
        "(?<=a{1,255})",
        "(?<=a{1,256})",
        "(?<=a{65535})",
        "(?<=a{65535}b)",
        "(?<=a|b{300})",
        "(?<=a*)",
        "(?<=(?=a*)b)",
        "(?<=(?<=a)*b)",
        "(?<=(?<=a){0,5}b)",
        "(a+)(?<=\\1)",
        "(ab?)(?<=\\1)",
        "(?|(a))(?<=\\1)",
        "(a(?<=\\1))",
        "(a(?<=\\2))(\\1)",
        "(a(?=(?<=\\2)))(\\1)",
        "(a(?<=\\2))(b)",
        "(?<=\\X)",
        "(?<=\\R)",
        "(?<=a(*F)b+)",
        "(*F)(?<=b+)",
        "(?=\\K)",
        "(?<=a\\Kb)",
        "(?<*a)b",
        "(?*(a))b",
        &nested(250),
        &nested(251),
        &format!("(?<{}>a)", "n".repeat(128)),
        &format!("(?<{}>a)", "n".repeat(129)),
        &format!("(*MARK:{})", "n".repeat(255)),
        &format!("(*MARK:{})", "n".repeat(256)),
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

/// Where PCRE2's auto-possessification finds no common character and there is one
/// (docs/findings.md), and where it is right.
#[test]
fn auto_possessification() {
    let items = [
        r"\w",
        r"\W",
        r"\d",
        r"\D",
        r"\s",
        r"\S",
        ".",
        r"\N",
        r"\R",
        r"\h",
        r"\H",
        r"\v",
        r"\V",
        r"\p{L}",
        r"\P{L}",
        r"\p{M}",
        r"\P{Lu}",
        r"\p{Lu}",
        r"\P{Nd}",
        r"\p{Pc}",
        r"\P{P}",
        r"\p{L&}",
        r"\P{L&}",
        r"\p{Xan}",
        r"\P{Xan}",
        r"\p{Greek}",
        r"\P{Greek}",
        r"\P{Latin}",
        r"\p{Any}",
        r"\P{Any}",
        r"\p{Alphabetic}",
        r"\x{301}",
        "_",
        "a",
        "(?i:k)",
        r"\x{203F}",
        r"\r",
        r"[\w-]",
        "[a_]",
        "[^a]",
        r"[^\n]",
        r"(?s:.)",
        "$",
        r"\Z",
        r"\z",
        "(?m:$)",
    ];
    let hay: Vec<String> = [
        "", "a", "A", "1", "_", "\n", "\r", "\u{85}", "\u{A0}", "\u{301}", "\u{203F}", "α", " ",
        "k", "\u{342}", "a\r", "a\r\n", "a\u{301}", "a_", "\r\r", "1\n", "\u{301}a", "aA", "ka",
    ]
    .map(String::from)
    .to_vec();
    let mut pairs: Vec<(&str, &str)> = Vec::new();
    for a in items {
        pairs.extend(items.map(|b| (a, b)));
    }
    let around = [
        ("", "*", ""),
        ("", "+?", ""),
        ("(?a)", "*", ""),
        ("(?aS)", "{1,2}", ""),
        ("", "*(?:x|", ")"),
        ("(?:", "*)", "?"),
        ("(?:", "*)+", ""),
        ("", "*(?:", ")?a"),
        ("(?=(", "*)", ")\\1"),
        ("", "*(?>", ")+"),
        ("(?:", "*", "){2}"),
    ];
    let mut failures = Vec::new();
    let mut compared = 0;
    for (a, b) in pairs {
        for (before, between, after) in around {
            let p = format!("{before}{a}{between}{b}{after}");
            if let Err(e) = check_acceptance(&p) {
                failures.push(e.to_string());
            }
            let Ok(ir) = parse(Flavor::Pcre2, &p) else {
                continue;
            };
            compared += 1;
            for (op, oop) in [(Op::FullMatch, OOp::Full), (Op::Search, OOp::Search)] {
                if let Err(e) = interp_check(&ir, op, oop, &hay) {
                    failures.push(e.to_string());
                }
            }
        }
    }
    println!("{compared} patterns compared");
    assert!(
        failures.is_empty(),
        "{} mismatches:\n{}",
        failures.len(),
        failures[..failures.len().min(40)].join("\n")
    );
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
        match is_match(ir, op, h, 200_000) {
            Ok(b) => mine.push(Some(b)),
            Err(_) => mine.push(None), // step limit: no prediction
        }
    }
    let refs: Vec<&str> = hay.iter().map(String::as_str).collect();
    let Some(out) = with_pcre2(|e| e.run(&ir.pattern, oop, &refs)) else {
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
