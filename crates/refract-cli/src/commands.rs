//! Command implementations. Exit codes: 0 success, 1 a pattern was rejected or a check failed,
//! 2 usage or internal error.

use crate::oracle::Oracles;
use anyhow::{Result, anyhow};
use refract_core::automata::{alphabet_for, minimal_dfa};
use refract_core::equiv::{Side, Verdict, equivalent, escape};
use refract_core::regular::lower;
use refract_core::{Budget, Engine, Flavor, Op, parse as parse_pattern};
use serde_json::json;
use std::process::ExitCode;

/// A pattern with its flavour.
pub struct Spec {
    pub flavor: Flavor,
    pub pattern: String,
}

/// `rust:a+` → (rust, `a+`). A prefix that is not a flavour name is part of the pattern, so
/// `(?:a)` or `a:b` are read whole.
pub fn split_flavor(arg: &str, default: Flavor) -> Spec {
    if let Some((head, rest)) = arg.split_once(':')
        && let Ok(flavor) = head.parse::<Flavor>()
    {
        return Spec {
            flavor,
            pattern: rest.to_string(),
        };
    }
    Spec {
        flavor: default,
        pattern: arg.to_string(),
    }
}

fn budget(max_states: Option<usize>) -> Budget {
    let mut b = Budget::default();
    if let Some(n) = max_states {
        b.max_dfa_states = n;
        b.max_terms = n.saturating_mul(10);
    }
    b.start()
}

/// Outcome of replaying a witness on the real engines.
enum Replay {
    /// Both real engines did what the model predicted.
    Confirmed(Vec<String>),
    /// No oracle yet for at least one side: the verdict is a prediction.
    Predicted(Vec<String>),
    /// A real engine contradicted the model. Never hidden.
    Contradicted(Vec<String>),
}

fn replay(oracles: &mut Oracles, sides: [(&Spec, bool); 2], op: Op, input: &str) -> Replay {
    let mut notes = Vec::new();
    let mut predicted = false;
    let mut contradicted = false;
    for (name, (spec, expect)) in ["a", "b"].iter().zip(sides) {
        let label = oracles.label(spec.flavor);
        let word = |m: bool| if m { "match" } else { "no match" };
        match oracles.run(spec.flavor, &spec.pattern, op, input) {
            Ok(got) if got == expect => notes.push(format!("{name}: {} on {label}", word(got))),
            Ok(got) => {
                contradicted = true;
                notes.push(format!(
                    "{name}: model predicted {} but {label} returned {}",
                    word(expect),
                    word(got)
                ));
            }
            Err(e) => {
                predicted = true;
                notes.push(format!("{name}: not replayed: {e}"));
            }
        }
    }
    if contradicted {
        Replay::Contradicted(notes)
    } else if predicted {
        Replay::Predicted(notes)
    } else {
        Replay::Confirmed(notes)
    }
}

pub fn equiv(
    a: &Spec,
    b: &Spec,
    op: Op,
    engine: Engine,
    max_states: Option<usize>,
    as_json: bool,
) -> Result<ExitCode> {
    let budget = budget(max_states);
    let parsed = |s: &Spec| -> Result<refract_core::Regex> {
        parse_pattern(s.flavor, &s.pattern)
            .map_err(|e| anyhow!("{} pattern:\n{}", s.flavor, e.render(&s.pattern)))
    };
    let (ra, rb) = (parsed(a)?, parsed(b)?);
    let report = match engine {
        // Exact or, outside the regular fragment, bounded (ADR-0011).
        Engine::Derivative => refract_core::equiv::compare(&ra, &rb, op, &budget),
        // The reference engine: exact only.
        Engine::Thompson => (|| {
            if ra.domain != refract_core::ir::Domain::Scalars
                || rb.domain != refract_core::ir::Domain::Scalars
            {
                return Err(refract_core::Error::unsupported(
                    refract_core::Span::default(),
                    "the Thompson reference engine works on scalar values; JS without /u needs the derivative engine",
                ));
            }
            let x = lower(&ra, op, &budget)?;
            let y = lower(&rb, op, &budget)?;
            equivalent(&x, &y, engine, &budget)
        })(),
    }
    .map_err(|e| {
        let which = if e.message.contains("a ") {
            &a.pattern
        } else {
            &b.pattern
        };
        anyhow!("{}", e.render(which))
    })?;

    let (code, replayed) = match &report.verdict {
        Verdict::Equivalent | Verdict::NoDifferenceUpTo { .. } => (ExitCode::SUCCESS, None),
        Verdict::Different(w) => {
            let left = w.accepted_by == Side::Left;
            let mut oracles = Oracles::default();
            let r = replay(&mut oracles, [(a, left), (b, !left)], op, &w.text);
            let code = match r {
                Replay::Contradicted(_) => ExitCode::from(3),
                _ => ExitCode::from(1),
            };
            (code, Some(r))
        }
    };

    if as_json {
        let (status, notes) = match &replayed {
            None if matches!(report.verdict, Verdict::NoDifferenceUpTo { .. }) => {
                ("bounded", vec![])
            }
            None => ("proven", vec![]),
            Some(Replay::Confirmed(n)) => ("confirmed", n.clone()),
            Some(Replay::Predicted(n)) => ("predicted", n.clone()),
            Some(Replay::Contradicted(n)) => ("contradicted", n.clone()),
        };
        let witness = match &report.verdict {
            Verdict::Different(w) => json!({
                "text": w.text,
                "escaped": escape(&w.text),
                "length": w.text.chars().count(),
                "accepted_by": if w.accepted_by == Side::Left { "a" } else { "b" },
            }),
            Verdict::Equivalent | Verdict::NoDifferenceUpTo { .. } => serde_json::Value::Null,
        };
        let bound = match report.verdict {
            Verdict::NoDifferenceUpTo { max_len, alphabet } => {
                json!({"max_len": max_len, "alphabet": alphabet})
            }
            _ => serde_json::Value::Null,
        };
        let out = json!({
            "bounded": bound,
            "operation": op.name(),
            "a": { "flavor": a.flavor.name(), "pattern": a.pattern },
            "b": { "flavor": b.flavor.name(), "pattern": b.pattern },
            "equivalent": matches!(report.verdict, Verdict::Equivalent),
            "status": status,
            "witness": witness,
            "replay": notes,
            "product_states": report.product_states,
            "minterms": report.minterms,
            "engine": format!("{:?}", report.engine),
        });
        println!("{}", serde_json::to_string_pretty(&out)?);
        return Ok(code);
    }

    println!("operation  {}", op.name());
    println!("a          {:<6} {}", a.flavor.name(), a.pattern);
    println!("b          {:<6} {}", b.flavor.name(), b.pattern);
    match &report.verdict {
        Verdict::Equivalent => {
            println!(
                "verdict    EQUIVALENT (proven: no distinguishing string; explored {} product \
                 states over {} minterms)",
                report.product_states, report.minterms
            );
        }
        Verdict::NoDifferenceUpTo { max_len, alphabet } => {
            println!(
                "verdict    NO DIFFERENCE UP TO LENGTH {max_len} (bounded, not proven: the patterns \
                 are not regular)"
            );
            println!(
                "           checked all {} haystacks of length <= {max_len} over {alphabet} \
                 representative characters",
                report.product_states
            );
        }
        Verdict::Different(w) => {
            let (yes, no) = if w.accepted_by == Side::Left {
                ("a", "b")
            } else {
                ("b", "a")
            };
            println!("verdict    DIFFERENT");
            println!(
                "witness    {}  (length {}, shortest possible)",
                escape(&w.text),
                w.text.chars().count()
            );
            println!("           {yes} matches it, {no} does not");
            match replayed {
                Some(Replay::Confirmed(notes)) => {
                    println!("status     confirmed on the real engines");
                    notes.iter().for_each(|n| println!("           {n}"));
                }
                Some(Replay::Predicted(notes)) => {
                    println!("status     predicted (not replayed on every real engine)");
                    notes.iter().for_each(|n| println!("           {n}"));
                }
                Some(Replay::Contradicted(notes)) => {
                    println!("status     CONTRADICTED by a real engine: this is a Refract bug");
                    notes.iter().for_each(|n| println!("           {n}"));
                }
                None => {}
            }
        }
    }
    Ok(code)
}

pub fn dfa(
    flavor: Flavor,
    pattern: &str,
    op: Op,
    engine: Engine,
    dot: bool,
    max_states: Option<usize>,
) -> Result<ExitCode> {
    let budget = budget(max_states);
    let re = parse_pattern(flavor, pattern).map_err(|e| anyhow!("{}", e.render(pattern)))?;
    let m = match (engine, re.domain) {
        // Any domain (JS without /u is lifted from code units, ADR-0007).
        (Engine::Derivative, _) | (_, refract_core::ir::Domain::Utf16) => {
            refract_core::automata::regex_dfa(&re, op, &budget)
                .map(|d| refract_core::minimize::hopcroft(&d))
                .map_err(|e| anyhow!("{}", e.render(pattern)))?
        }
        (Engine::Thompson, _) => {
            let term = lower(&re, op, &budget).map_err(|e| anyhow!("{}", e.render(pattern)))?;
            let alphabet = alphabet_for(&[&term]);
            minimal_dfa(&term, &alphabet, engine, &budget).map_err(|e| anyhow!("{}", e.message))?
        }
    };
    let alphabet = m.alphabet.clone();
    if dot {
        print!("{}", m.to_dot());
        return Ok(ExitCode::SUCCESS);
    }
    println!("operation  {}", op.name());
    println!("states     {} (minimal, complete)", m.len());
    println!("minterms   {}", alphabet.len());
    for i in 0..alphabet.len() {
        println!("  c{i:<3} {}", alphabet.class(i));
    }
    println!("transitions (state: class -> target; * = accepting, > = start)");
    for q in 0..m.len() {
        let mark = format!(
            "{}{}",
            if q == m.start { ">" } else { " " },
            if m.accepting[q] { "*" } else { " " }
        );
        let row: Vec<String> = (0..m.k())
            .map(|c| format!("c{c}->{}", m.next(q, c)))
            .collect();
        println!("  {mark}{q:<3} {}", row.join("  "));
    }
    Ok(ExitCode::SUCCESS)
}

pub fn parse(flavor: Flavor, pattern: &str, compact: bool, as_json: bool) -> Result<ExitCode> {
    match parse_pattern(flavor, pattern) {
        Ok(re) => {
            if as_json {
                let out = json!({
                    "flavor": flavor.name(),
                    "pattern": pattern,
                    "ir": re.root.to_string(),
                    "captures": re.captures,
                });
                println!("{}", serde_json::to_string_pretty(&out)?);
            } else if compact {
                println!("{}", re.root);
            } else {
                print!("{}", re.root.pretty());
            }
            Ok(ExitCode::SUCCESS)
        }
        Err(e) => {
            if as_json {
                let out = json!({
                    "flavor": flavor.name(),
                    "pattern": pattern,
                    "error": {
                        "kind": format!("{:?}", e.kind),
                        "message": e.message,
                        "span": [e.span.start, e.span.end],
                    }
                });
                println!("{}", serde_json::to_string_pretty(&out)?);
            } else {
                eprintln!("{}", e.render(pattern));
            }
            Ok(ExitCode::from(1))
        }
    }
}

pub fn flavors() -> Result<ExitCode> {
    for f in Flavor::ALL {
        match f.profile() {
            Some(p) => {
                println!("{:<7} implemented  {}", f.name(), p.engine);
                println!("        .  excludes {}", p.dot_excludes);
                println!("        $  {}", p.dollar);
                println!(
                    "        \\w \\d \\s Unicode by default: {}",
                    p.unicode_classes
                );
                println!("        (?i) {}", p.case_folding);
                println!("        spec: {}", p.spec);
            }
            None => println!("{:<7} planned", f.name()),
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// One row of a cross-engine report.
pub struct Row {
    flavor: Flavor,
    verdict: String,
    witness: Option<String>,
    /// (source matches, target matches) on the witness, as predicted.
    predicted: Option<(bool, bool)>,
    status: String,
    note: String,
}

/// The pattern as someone porting it would write it in `to`: JS literals lose their slashes
/// (`i m s` flags become inline flags; `u`/`v` have no inline form, so no port), and other
/// patterns become a JS literal without flags.
pub fn port(pattern: &str, from: Flavor, to: Flavor) -> Option<String> {
    if from == Flavor::JavaScript {
        let rest = pattern.strip_prefix('/')?;
        let end = rest.rfind('/')?;
        let (body, flags) = (&rest[..end], &rest[end + 1..]);
        if flags.contains(['u', 'v']) {
            return None;
        }
        let inline: String = flags.chars().filter(|c| "ims".contains(*c)).collect();
        let body = body.replace("\\/", "/");
        return Some(if inline.is_empty() {
            body
        } else {
            format!("(?{inline}){body}")
        });
    }
    if to == Flavor::JavaScript {
        // Leading global flags that JS has as literal flags move there: `(?is)a` → `/a/is`.
        let (pattern, flags) = match pattern.strip_prefix("(?").and_then(|r| r.split_once(')')) {
            Some((f, rest)) if !f.is_empty() && f.chars().all(|c| "ims".contains(c)) => (rest, f),
            _ => (pattern, ""),
        };
        let mut out = String::from("/");
        let mut escaped = false;
        for c in pattern.chars() {
            if c == '/' && !escaped {
                out.push('\\');
            }
            escaped = c == '\\' && !escaped;
            out.push(c);
        }
        out.push('/');
        out.push_str(flags);
        return Some(out);
    }
    Some(pattern.to_string())
}

/// Per target engine: the verdict for `pattern` (written for `from`), replayed on the engines.
/// Returns the rows and the worst outcome (0 same, 1 different/rejected, 3 contradicted).
pub fn refract_rows(
    oracles: &mut Oracles,
    budget: &Budget,
    src_ir: &refract_core::Regex,
    from: Flavor,
    pattern: &str,
    targets: &[Flavor],
    op: Op,
) -> (Vec<Row>, u8) {
    let budget = budget.clone();
    let word = |m: bool| if m { "match" } else { "no match" };
    let mut rows = Vec::new();
    let mut worst = 0u8; // 0 same, 1 different/rejected, 3 contradicted
    for &t in targets {
        if t == from {
            continue;
        }
        // What a person porting the pattern would write in `t` (JS literals ⇄ bare source).
        let Some(text) = port(pattern, from, t) else {
            rows.push(Row {
                flavor: t,
                verdict: "NOT ANALYSED".into(),
                witness: None,
                predicted: None,
                status: "-".into(),
                note: format!("JavaScript's u/v flags have no inline form in {t}"),
            });
            continue;
        };
        let text = text.as_str();
        let row = match parse_pattern(t, text) {
            Err(e) if e.kind == refract_core::ErrorKind::Syntax => {
                // Confirm the rejection on the real engine.
                let status = match oracles.run(t, text, op, "") {
                    Err(m) if m.starts_with("rejected") => "confirmed".to_string(),
                    Err(m) => format!("predicted ({m})"),
                    Ok(_) => {
                        worst = 3;
                        "CONTRADICTED: the real engine accepts it".to_string()
                    }
                };
                worst = worst.max(1);
                Row {
                    flavor: t,
                    verdict: "REJECTS".into(),
                    witness: None,
                    predicted: None,
                    status,
                    note: e.message,
                }
            }
            Err(e) => Row {
                flavor: t,
                verdict: "NOT ANALYSED".into(),
                witness: None,
                predicted: None,
                status: "-".into(),
                note: e.message,
            },
            Ok(ir) => match refract_core::equiv::compare(src_ir, &ir, op, &budget) {
                Err(e) => Row {
                    flavor: t,
                    verdict: "NOT ANALYSED".into(),
                    witness: None,
                    predicted: None,
                    status: "-".into(),
                    note: e.message,
                },
                Ok(rep) => match rep.verdict {
                    Verdict::NoDifferenceUpTo { max_len, alphabet } => Row {
                        flavor: t,
                        verdict: format!("SAME ≤{max_len}"),
                        witness: None,
                        predicted: None,
                        status: "bounded".into(),
                        note: format!(
                            "no difference on any haystack of length <= {max_len} over {alphabet} characters (not regular, so not proven)"
                        ),
                    },
                    Verdict::Equivalent => {
                        let note = format!("proven over {} product states", rep.product_states);
                        Row {
                            flavor: t,
                            verdict: "SAME".into(),
                            witness: None,
                            predicted: None,
                            status: "proven".into(),
                            note,
                        }
                    }
                    Verdict::Different(w) => {
                        worst = worst.max(1);
                        let src_m = w.accepted_by == Side::Left;
                        let (a, b) = (
                            oracles.run(from, pattern, op, &w.text),
                            oracles.run(t, text, op, &w.text),
                        );
                        let status = match (a, b) {
                            (Ok(x), Ok(y)) if x == src_m && y == !src_m => "confirmed".to_string(),
                            (Ok(x), Ok(y)) => {
                                worst = 3;
                                format!(
                                    "CONTRADICTED: engines gave {from} {}, {t} {}",
                                    word(x),
                                    word(y)
                                )
                            }
                            (Err(e), _) | (_, Err(e)) => format!("predicted ({e})"),
                        };
                        Row {
                            flavor: t,
                            verdict: "DIFFERS".into(),
                            witness: Some(w.text),
                            predicted: Some((src_m, !src_m)),
                            status,
                            note: String::new(),
                        }
                    }
                },
            },
        };
        rows.push(row);
    }
    (rows, worst)
}

/// The JSON report of `refract refract --json` (also one line of `refract batch`).
pub fn refract_json(
    oracles: &mut Oracles,
    from: Flavor,
    pattern: &str,
    op: Op,
    rows: &[Row],
) -> serde_json::Value {
    let engines: Vec<_> = rows
        .iter()
        .map(|r| {
            json!({
                "flavor": r.flavor.name(),
                "engine": oracles.label(r.flavor),
                "verdict": r.verdict,
                // A disagreement is DIFFERS (shortest witness) or REJECTS (the engine refuses the
                // pattern, so the engines disagree on every input; the shortest is "").
                "disagrees": matches!(r.verdict.as_str(), "DIFFERS" | "REJECTS"),
                "witness": r.witness.as_ref().map(|w| json!({"text": w, "escaped": escape(w)})),
                "shortest_disagreement": match r.verdict.as_str() {
                    "DIFFERS" => r.witness.as_ref().map(|w| json!({"text": w, "escaped": escape(w)})),
                    "REJECTS" => Some(json!({"text": "", "escaped": "\"\"", "why": "the engine rejects the pattern, so every input disagrees"})),
                    _ => None,
                },
                "source_matches": r.predicted.map(|p| p.0),
                "target_matches": r.predicted.map(|p| p.1),
                "status": r.status,
                "note": r.note,
            })
        })
        .collect();
    json!({
        "pattern": pattern,
        "source": from.name(),
        "source_engine": oracles.label(from),
        "operation": op.name(),
        "engines": engines,
    })
}

/// `refract refract`: one pattern, every engine, the shortest disagreement each, replayed.
pub fn refract(
    from: Flavor,
    pattern: &str,
    targets: &[Flavor],
    op: Op,
    as_json: bool,
) -> Result<ExitCode> {
    let budget = budget(None);
    let src_ir = parse_pattern(from, pattern)
        .map_err(|e| anyhow!("{from} pattern:\n{}", e.render(pattern)))?;
    let mut oracles = Oracles::default();
    let (rows, worst) = refract_rows(&mut oracles, &budget, &src_ir, from, pattern, targets, op);
    let word = |m: bool| if m { "match" } else { "no match" };
    if as_json {
        let out = refract_json(&mut oracles, from, pattern, op, &rows);
        println!("{}", serde_json::to_string_pretty(&out)?);
    } else {
        println!("pattern    {pattern}");
        println!("written    {}  ({})", from.name(), oracles.label(from));
        println!("operation  {}", op.name());
        println!();
        println!(
            "{:<8} {:<13} {:<22} {:<22} status",
            "engine",
            "verdict",
            "shortest witness",
            format!("{} / engine", from.name())
        );
        for r in &rows {
            let w = r.witness.as_deref().map(escape).unwrap_or_default();
            let p = r
                .predicted
                .map(|(a, b)| format!("{} / {}", word(a), word(b)))
                .unwrap_or_default();
            println!(
                "{:<8} {:<13} {:<22} {:<22} {}",
                r.flavor.name(),
                r.verdict,
                w,
                p,
                r.status
            );
            if !r.note.is_empty() {
                println!("{:<8} {}", "", r.note);
            }
        }
        let differ = rows.iter().filter(|r| r.verdict == "DIFFERS").count();
        let reject = rows.iter().filter(|r| r.verdict == "REJECTS").count();
        println!();
        println!(
            "{} of {} engines disagree with {} ({differ} differ, {reject} reject the pattern)",
            differ + reject,
            rows.len(),
            from.name()
        );
    }
    Ok(ExitCode::from(worst))
}

/// `refract batch`: one `refract refract` report per JSON line (`{"from", "pattern", "op"?,
/// "to"?, "id"?}`), with the engines kept running between patterns. For corpora (bench/census).
pub fn batch(input: Option<&std::path::Path>, time_limit: f64) -> Result<ExitCode> {
    use std::io::{BufRead, Write};
    let reader: Box<dyn BufRead> = match input {
        Some(p) => Box::new(std::io::BufReader::new(std::fs::File::open(p)?)),
        None => Box::new(std::io::BufReader::new(std::io::stdin())),
    };
    let mut oracles = Oracles::default();
    let mut out = std::io::stdout().lock();
    let all = [
        Flavor::JavaScript,
        Flavor::Python,
        Flavor::Go,
        Flavor::Java,
        Flavor::Pcre2,
        Flavor::Rust,
    ];
    for (n, line) in reader.lines().enumerate() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let req: serde_json::Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                writeln!(
                    out,
                    "{}",
                    json!({"line": n + 1, "error": format!("bad JSON: {e}")})
                )?;
                continue;
            }
        };
        let id = req.get("id").cloned().unwrap_or(json!(n + 1));
        let get = |k: &str| req.get(k).and_then(|v| v.as_str()).unwrap_or("");
        let parsed = (
            get("from").parse::<Flavor>(),
            get("op").parse::<Op>().or_else(|_| {
                if get("op").is_empty() {
                    Ok(Op::FullMatch)
                } else {
                    Err("bad op".to_string())
                }
            }),
        );
        let (from, op) = match parsed {
            (Ok(f), Ok(o)) => (f, o),
            (Err(e), _) | (_, Err(e)) => {
                writeln!(out, "{}", json!({"id": id, "error": e}))?;
                continue;
            }
        };
        let targets: Vec<Flavor> = match req.get("to").and_then(|v| v.as_array()) {
            Some(v) => v.iter().filter_map(|x| x.as_str()?.parse().ok()).collect(),
            None => all.to_vec(),
        };
        let pattern = get("pattern");
        let mut b = Budget::default();
        b.time_limit = Some(std::time::Duration::from_secs_f64(time_limit));
        let b = b.start();
        let v = match parse_pattern(from, pattern) {
            Err(e) => {
                // A rejection of the source pattern is replayed on its own engine too: if the
                // engine accepts it, our front-end is wrong.
                let replay = if e.kind == refract_core::ErrorKind::Syntax {
                    match oracles.run(from, pattern, op, "") {
                        Err(m) if m.starts_with("rejected") => "confirmed".to_string(),
                        Err(m) => format!("predicted ({m})"),
                        Ok(_) => "CONTRADICTED: the real engine accepts it".to_string(),
                    }
                } else {
                    "-".to_string()
                };
                json!({"id": id, "pattern": pattern, "source": from.name(), "operation": op.name(),
                       "error": {"kind": format!("{:?}", e.kind).to_lowercase(), "message": e.message, "replay": replay}})
            }
            Ok(ir) => {
                let (rows, _) = refract_rows(&mut oracles, &b, &ir, from, pattern, &targets, op);
                let mut v = refract_json(&mut oracles, from, pattern, op, &rows);
                v["id"] = id;
                v
            }
        };
        writeln!(out, "{v}")?;
        out.flush()?;
        if (n + 1) % 100 == 0 {
            eprintln!("refract batch: {} patterns", n + 1);
        }
    }
    Ok(ExitCode::SUCCESS)
}
