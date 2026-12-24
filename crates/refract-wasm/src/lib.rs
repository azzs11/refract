//! WebAssembly façade over refract-core (spec/web.md). Every function takes plain strings and
//! returns a JSON string, so the JavaScript side needs no generated types. Analyses run with a
//! browser budget; the page runs them in a Web Worker.

#![forbid(unsafe_code)]

use refract_core::equiv::{CrossCheck, Side, Verdict, compare, cross_check_equivalence, escape};
use refract_core::{Budget, Error, Flavor, Op, Regex, parse as parse_pattern};
use serde_json::{Value, json};
use std::time::Duration;
use wasm_bindgen::prelude::*;

/// The flavours with a front-end, in display order.
pub const FLAVORS: [Flavor; 5] = [
    Flavor::JavaScript,
    Flavor::Python,
    Flavor::Go,
    Flavor::Java,
    Flavor::Rust,
];

fn budget() -> Budget {
    let mut b = Budget::small();
    b.max_dfa_states = 5_000;
    b.max_terms = 50_000;
    b.time_limit = Some(Duration::from_secs(3));
    b.start()
}

fn flavor(name: &str) -> Result<Flavor, String> {
    name.parse::<Flavor>()
}

fn op(name: &str) -> Result<Op, String> {
    name.parse::<Op>()
}

fn error_json(e: &Error, pattern: &str) -> Value {
    json!({
        "kind": format!("{:?}", e.kind).to_lowercase(),
        "message": e.message,
        "span": [e.span.start, e.span.end],
        "rendered": e.render(pattern),
    })
}

fn out(v: Value) -> String {
    v.to_string()
}

/// The analysable flavours, as `["js", "python", ...]`.
#[wasm_bindgen]
pub fn flavors() -> String {
    out(json!(FLAVORS.iter().map(|f| f.name()).collect::<Vec<_>>()))
}

/// Parse: `{ok, ir}` or `{ok: false, error}`.
#[wasm_bindgen]
pub fn parse(flavor_name: &str, pattern: &str) -> String {
    let f = match flavor(flavor_name) {
        Ok(f) => f,
        Err(e) => return out(json!({"ok": false, "error": {"message": e}})),
    };
    out(match parse_pattern(f, pattern) {
        Ok(re) => json!({"ok": true, "ir": re.root.to_string()}),
        Err(e) => json!({"ok": false, "error": error_json(&e, pattern)}),
    })
}

/// One pattern, every target: per target a verdict (`same`, `same-bounded`, `differs`,
/// `rejects`, `not-analysed`) with the witness and which side matches it.
#[wasm_bindgen]
pub fn refract(from: &str, pattern: &str, targets: &str, op_name: &str) -> String {
    let (f, o) = match (flavor(from), op(op_name)) {
        (Ok(f), Ok(o)) => (f, o),
        (Err(e), _) | (_, Err(e)) => return out(json!({"ok": false, "error": {"message": e}})),
    };
    let src = match parse_pattern(f, pattern) {
        Ok(r) => r,
        Err(e) => return out(json!({"ok": false, "error": error_json(&e, pattern)})),
    };
    let budget = budget();
    let mut rows = Vec::new();
    for t in targets.split(',').filter(|s| !s.is_empty()) {
        let Ok(tf) = flavor(t) else { continue };
        let row = match parse_pattern(tf, pattern) {
            Err(e) if e.kind == refract_core::ErrorKind::Syntax => {
                json!({"flavor": tf.name(), "verdict": "rejects", "error": error_json(&e, pattern)})
            }
            Err(e) => json!({"flavor": tf.name(), "verdict": "not-analysed", "note": e.message}),
            Ok(ir) if tf == f => {
                let _ = ir;
                json!({"flavor": tf.name(), "verdict": "source"})
            }
            Ok(ir) => match compare(&src, &ir, o, &budget) {
                Err(e) => {
                    json!({"flavor": tf.name(), "verdict": "not-analysed", "note": e.message})
                }
                Ok(rep) => match rep.verdict {
                    Verdict::Equivalent => json!({
                        "flavor": tf.name(), "verdict": "same",
                        "note": format!("proven over {} product states", rep.product_states),
                    }),
                    Verdict::NoDifferenceUpTo { max_len, alphabet } => json!({
                        "flavor": tf.name(), "verdict": "same-bounded", "max_len": max_len,
                        "note": format!("no difference on any haystack of length <= {max_len} over {alphabet} characters (not regular, so not proven)"),
                    }),
                    Verdict::Different(w) => json!({
                        "flavor": tf.name(), "verdict": "differs",
                        "witness": {"text": w.text, "escaped": escape(&w.text)},
                        "source_matches": w.accepted_by == Side::Left,
                    }),
                },
            },
        };
        rows.push(row);
    }
    out(
        json!({"ok": true, "pattern": pattern, "source": f.name(), "operation": o.name(), "engines": rows}),
    )
}

/// The pattern under one of the page's operations. The core analyses `full` and `search`;
/// `start` (match at start) is a search with a regex that can only match at the start.
fn prepared(flavor_name: &str, pattern: &str, op_name: &str) -> Result<(Regex, Op), Value> {
    let named = |e: String| json!({"kind": "request", "message": e});
    let f = flavor(flavor_name).map_err(named)?;
    let re = parse_pattern(f, pattern).map_err(|e| error_json(&e, pattern))?;
    if op_name == "start" {
        return Ok((re.at_start(), Op::Search));
    }
    Ok((re, op(op_name).map_err(named)?))
}

/// Steps the reference interpreter may take per test string.
const STEP_LIMIT: u64 = 200_000;

/// What the model of `flavor_name` predicts for each test string (a JSON array of strings):
/// `{ok, matches: [bool]}`, or `{ok: false, error}` when the engine rejects the pattern
/// (`kind` "syntax") or the model gives up (`kind` "budget").
#[wasm_bindgen]
pub fn predict(flavor_name: &str, pattern: &str, op_name: &str, tests: &str) -> String {
    let tests: Vec<String> = match serde_json::from_str(tests) {
        Ok(t) => t,
        Err(e) => {
            return out(
                json!({"ok": false, "error": {"kind": "request", "message": e.to_string()}}),
            );
        }
    };
    let (re, op) = match prepared(flavor_name, pattern, op_name) {
        Ok(x) => x,
        Err(error) => return out(json!({"ok": false, "error": error})),
    };
    let matches: Result<Vec<bool>, Error> = tests
        .iter()
        .map(|t| refract_core::interp::is_match(&re, op, t, STEP_LIMIT))
        .collect();
    out(match matches {
        Ok(matches) => json!({"ok": true, "matches": matches}),
        Err(e) => json!({"ok": false, "error": error_json(&e, pattern)}),
    })
}

/// How `b` relates to `a` over every string, not only the test strings:
/// `{ok, relation: "same", cross_checked, note?}` (proven; `cross_checked` when the second
/// automaton construction agrees), `"bounded"` with `max_len`, or `"differs"` with the shortest
/// `witness` and whether `a` matches it. The reference interpreter, which shares no code with
/// the automata, must confirm a witness before it is reported.
#[wasm_bindgen]
pub fn relate(
    a_flavor: &str,
    a_pattern: &str,
    b_flavor: &str,
    b_pattern: &str,
    op_name: &str,
) -> String {
    let run = || -> Result<Value, Value> {
        let (a, op) = prepared(a_flavor, a_pattern, op_name)?;
        let (b, _) = prepared(b_flavor, b_pattern, op_name)?;
        let err = |e: Error| error_json(&e, a_pattern);
        let budget = budget();
        Ok(match compare(&a, &b, op, &budget).map_err(err)?.verdict {
            Verdict::Equivalent => {
                match cross_check_equivalence(&a, &b, op, &budget).map_err(err)? {
                    CrossCheck::Agrees => {
                        json!({"ok": true, "relation": "same", "cross_checked": true})
                    }
                    CrossCheck::NotRun(why) => json!({
                        "ok": true, "relation": "same", "cross_checked": false, "note": why,
                    }),
                }
            }
            Verdict::NoDifferenceUpTo { max_len, .. } => {
                json!({"ok": true, "relation": "bounded", "max_len": max_len})
            }
            Verdict::Different(w) => {
                let says = |re| refract_core::interp::is_match(re, op, &w.text, STEP_LIMIT);
                let (x, y) = (says(&a).map_err(err)?, says(&b).map_err(err)?);
                if x == y || x != (w.accepted_by == Side::Left) {
                    return Err(json!({
                        "kind": "internal",
                        "message": format!(
                            "the automata and the interpreter disagree on {} (please report this pattern)",
                            escape(&w.text)
                        ),
                    }));
                }
                json!({"ok": true, "relation": "differs", "witness": w.text, "a_matches": x})
            }
        })
    };
    out(run().unwrap_or_else(|error| json!({"ok": false, "error": error})))
}

/// Minimal DFA: states, accepting, start, edges labelled by character classes, and the state
/// path of `input` (the witness, lit in the automaton lens).
#[wasm_bindgen]
pub fn dfa(flavor_name: &str, pattern: &str, op_name: &str, input: &str) -> String {
    let (f, o) = match (flavor(flavor_name), op(op_name)) {
        (Ok(f), Ok(o)) => (f, o),
        (Err(e), _) | (_, Err(e)) => return out(json!({"ok": false, "error": {"message": e}})),
    };
    let budget = budget();
    let built = parse_pattern(f, pattern).and_then(|re| {
        refract_core::automata::regex_dfa(&re, o, &budget)
            .map(|d| refract_core::minimize::hopcroft(&d).trim())
    });
    let d = match built {
        Ok(d) => d,
        Err(e) => return out(json!({"ok": false, "error": error_json(&e, pattern)})),
    };
    // Merge parallel edges: one label per (from, to).
    let mut edges: std::collections::BTreeMap<(usize, usize), Vec<String>> = Default::default();
    for q in 0..d.len() {
        for c in 0..d.k() {
            let to = d.next(q, c);
            edges
                .entry((q, to))
                .or_default()
                .push(d.alphabet.class(c).to_string());
        }
    }
    let dead: Vec<bool> = (0..d.len())
        .map(|q| !d.accepting[q] && (0..d.k()).all(|c| d.next(q, c) == q))
        .collect();
    let mut path = vec![d.start];
    for c in input.chars() {
        let q = *path.last().unwrap_or(&d.start);
        path.push(d.next(q, d.alphabet.class_of(c)));
    }
    out(json!({
        "ok": true,
        "path": path,
        "start": d.start,
        "accepting": d.accepting,
        "dead": dead,
        "edges": edges.into_iter().map(|((a, b), l)| json!({"from": a, "to": b, "label": l.join(" ∪ ")})).collect::<Vec<_>>(),
    }))
}

/// Static ReDoS prediction (timing needs the engines; the page times JavaScript itself).
#[wasm_bindgen]
pub fn redos(flavor_name: &str, pattern: &str, op_name: &str) -> String {
    let (f, o) = match (flavor(flavor_name), op(op_name)) {
        (Ok(f), Ok(o)) => (f, o),
        (Err(e), _) | (_, Err(e)) => return out(json!({"ok": false, "error": {"message": e}})),
    };
    let budget = budget();
    let p = parse_pattern(f, pattern).and_then(|re| refract_core::redos::analyse(&re, o, &budget));
    out(match p {
        Err(e) => json!({"ok": false, "error": error_json(&e, pattern)}),
        Ok(p) => json!({
            "ok": true,
            "growth": p.growth.name(),
            "reason": p.reason,
            "span": p.span.map(|s| [s.start, s.end]),
            "attack": p.attack.map(|a| json!({"prefix": a.prefix, "pumps": a.pumps, "suffix": a.suffix})),
        }),
    })
}

/// Verified translation (ADR-0013) into every target: per target `verified` (with the scope),
/// `not-verified` (with each check), `untranslatable` (the construct and its span) or
/// `printer-bug`. Coverage cases of the source come along so the page can replay the
/// JavaScript side live.
#[wasm_bindgen]
pub fn translate(from: &str, pattern: &str, targets: &str) -> String {
    use refract_core::translate::{Outcome, Scope, translate_for};
    let f = match flavor(from) {
        Ok(f) => f,
        Err(e) => return out(json!({"ok": false, "error": {"message": e}})),
    };
    let src = match parse_pattern(f, pattern) {
        Ok(r) => r,
        Err(e) => return out(json!({"ok": false, "error": error_json(&e, pattern)})),
    };
    let budget = budget();
    let cases = |op: Op| -> Vec<Value> {
        refract_core::testgen::cover(&src, op, &budget)
            .or_else(|_| refract_core::testgen::sample(&src, op, 15, &budget))
            .unwrap_or_default()
            .into_iter()
            .take(60)
            .map(|c| json!({"text": c.text, "matches": c.matches}))
            .collect()
    };
    let mut rows = Vec::new();
    for t in targets.split(',').filter(|s| !s.is_empty()) {
        let Ok(to) = flavor(t) else { continue };
        if to == f {
            continue;
        }
        let mut scope = Scope::Both;
        let mut res = translate_for(&src, to, scope, &budget);
        if matches!(res, Ok(Outcome::Unsupported { .. })) {
            let full = translate_for(&src, to, Scope::Only(Op::FullMatch), &budget);
            if full.as_ref().is_ok_and(Outcome::verified) {
                scope = Scope::Only(Op::FullMatch);
                res = full;
            }
        }
        let row = match res {
            Err(e) => json!({"flavor": to.name(), "status": "not-analysed", "note": e.message}),
            Ok(Outcome::Unsupported { construct, span }) => json!({
                "flavor": to.name(), "status": "untranslatable", "construct": construct,
                "span": [span.start, span.end],
            }),
            Ok(Outcome::PrinterBug { text, error }) => {
                json!({"flavor": to.name(), "status": "printer-bug", "text": text, "note": error})
            }
            Ok(o) => {
                let verified = o.verified();
                let Outcome::Printed { text, checks } = o else {
                    unreachable!()
                };
                json!({
                    "flavor": to.name(),
                    "status": if verified { "verified" } else { "not-verified" },
                    "scope": match scope { Scope::Both => "full match and search".to_string(), Scope::Only(op) => format!("{} only", op.name()) },
                    "text": text,
                    "checks": checks.iter().map(|c| {
                        let (verdict, witness) = match &c.verdict {
                            Verdict::Equivalent => ("proven".to_string(), None),
                            Verdict::NoDifferenceUpTo { max_len, .. } => (format!("no difference up to length {max_len}"), None),
                            Verdict::Different(w) => ("differs".to_string(), Some(json!({"text": w.text, "escaped": escape(&w.text)}))),
                        };
                        json!({"op": c.op.name(), "verdict": verdict, "witness": witness, "cases": cases(c.op)})
                    }).collect::<Vec<_>>(),
                })
            }
        };
        rows.push(row);
    }
    out(json!({"ok": true, "pattern": pattern, "source": f.name(), "targets": rows}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn j(s: String) -> Value {
        serde_json::from_str(&s).unwrap()
    }

    #[test]
    fn demo_refracts() {
        let v = j(refract(
            "python",
            r"^\w+@\w+\.com$",
            "js,python,go,java,rust",
            "full",
        ));
        let rows = v["engines"].as_array().unwrap();
        let js = rows.iter().find(|r| r["flavor"] == "js").unwrap();
        assert_eq!(js["verdict"], "differs", "{v}");
        assert!(rows.iter().any(|r| r["verdict"] == "source"));
    }

    #[test]
    fn predictions_per_operation() {
        let run = |f: &str, p: &str, op: &str| {
            j(predict(f, p, op, r#"["123\n","x123","123"]"#))["matches"].clone()
        };
        // `$` before a final newline: Python and Java yes, JavaScript and Go no.
        assert_eq!(
            run("python", r"^\d+$", "search"),
            json!([true, false, true])
        );
        assert_eq!(run("java", r"^\d+$", "search"), json!([true, false, true]));
        assert_eq!(run("js", r"/^\d+$/", "search"), json!([false, false, true]));
        assert_eq!(run("go", r"^\d+$", "search"), json!([false, false, true]));
        assert_eq!(run("python", r"\d+", "search"), json!([true, true, true]));
        assert_eq!(run("python", r"\d+", "start"), json!([true, false, true]));
        assert_eq!(run("python", r"\d+", "full"), json!([false, false, true]));
    }

    #[test]
    fn predictions_say_why_there_are_none() {
        let v = j(predict("go", "(?=a)", "search", "[]"));
        assert_eq!(v["error"]["kind"], "syntax", "{v}");
        let hard = format!("[{:?}]", "a".repeat(40) + "!");
        let v = j(predict("python", "^(a+)+$", "search", &hard));
        assert_eq!(v["error"]["kind"], "budget", "{v}");
        let v = j(predict("python", "a", "sideways", "[]"));
        assert_eq!(v["error"]["kind"], "request", "{v}");
    }

    #[test]
    fn relations_are_proofs_or_shortest_witnesses() {
        let v = j(relate("js", r"/\d+$/", "go", r"\d+$", "search"));
        assert_eq!(v["relation"], "same", "{v}");
        assert_eq!(v["cross_checked"], true, "{v}");
        let v = j(relate("js", r"/^\d+$/", "go", r"^\d+$", "search"));
        assert_eq!(v["cross_checked"], true, "{v}");
        // A look-ahead in a loop is left to the first construction.
        let p = "(?:a(?=b)|b)*c";
        let v = j(relate("python", p, "java", p, "search"));
        assert_eq!(v["relation"], "same", "{v}");
        assert_eq!(v["cross_checked"], false, "{v}");
        let v = j(relate("js", r"/^\d+$/", "python", r"^\d+$", "search"));
        assert_eq!(v["relation"], "differs", "{v}");
        assert_eq!(v["witness"].as_str().unwrap().chars().count(), 1, "{v}");
        assert_eq!(v["a_matches"], false, "{v}");
        let v = j(relate("js", r"/(a+)\1/", "python", r"(a+)\1", "full"));
        assert_eq!(v["relation"], "bounded", "{v}");
        let v = j(relate("go", "(?=a)", "python", "(?=a)", "search"));
        assert_eq!(v["error"]["kind"], "syntax", "{v}");
    }

    #[test]
    fn errors_carry_spans() {
        let v = j(parse("python", "a(b"));
        assert_eq!(v["ok"], false);
        assert!(v["error"]["span"].is_array());
    }

    #[test]
    fn translate_demo() {
        let v = j(translate("python", r"^\w+@\w+\.com$", "js,go"));
        let t = v["targets"].as_array().unwrap();
        assert_eq!(t[0]["status"], "verified", "{v}");
        assert_eq!(t[1]["scope"], "full-match only", "{v}");
        assert!(!t[0]["checks"][0]["cases"].as_array().unwrap().is_empty());
    }

    #[test]
    fn dfa_and_redos() {
        let d = j(dfa("rust", "a(b|c)*", "full", "ab"));
        assert_eq!(d["path"].as_array().unwrap().len(), 3);
        assert_eq!(d["ok"], true);
        assert!(!d["edges"].as_array().unwrap().is_empty());
        let r = j(redos("python", "^(a+)+$", "full"));
        assert_eq!(r["growth"], "exponential");
    }
}
