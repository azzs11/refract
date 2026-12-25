//! `refract redos`: predict the worst-case growth per engine, then measure it on the real
//! engine (plan §5.7, ADR-0012). A prediction is only "confirmed" when the measured curve has
//! the same class.

use crate::oracle::Oracles;
use anyhow::{Result, anyhow};
use refract_core::curve::{Measured, Point, STOP, classify, schedule};
use refract_core::equiv::escape;
use refract_core::ir::{Node, NodeKind};
use refract_core::redos::{Attack, Growth, Prediction, analyse, never_backtracks};
use refract_core::rewrite::{NoRewrite, Rewrite, make_safe};
use refract_core::{Budget, Flavor, Op, parse};
use refract_oracle::Timing;
use serde_json::json;
use std::process::ExitCode;
use std::time::Duration;

/// An engine as the ReDoS lab sees it: flavour plus engine options.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Target {
    pub flavor: Flavor,
    pub variant: Variant,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Variant {
    Default,
    /// V8 with its linear fallback (`--enable-experimental-regexp-engine-on-excessive-backtracks`).
    V8Linear,
    /// PCRE2 without its JIT compiler, which saves many of the retries of a search.
    PcreInterpreter,
}

impl std::str::FromStr for Target {
    type Err = String;
    fn from_str(s: &str) -> Result<Target, String> {
        let (flavor, variant) = match s {
            "js-linear" => (Flavor::JavaScript, Variant::V8Linear),
            "pcre2-nojit" => (Flavor::Pcre2, Variant::PcreInterpreter),
            _ => (s.parse()?, Variant::Default),
        };
        Ok(Target { flavor, variant })
    }
}

impl Target {
    fn name(self) -> String {
        match self.variant {
            Variant::Default => self.flavor.name().into(),
            Variant::V8Linear => "js-linear".into(),
            Variant::PcreInterpreter => "pcre2-nojit".into(),
        }
    }

    fn v8_linear(self) -> bool {
        self.variant == Variant::V8Linear
    }
}

fn any(n: &Node, f: &dyn Fn(&NodeKind) -> bool) -> bool {
    if f(&n.kind) {
        return true;
    }
    match &n.kind {
        NodeKind::Concat(xs) | NodeKind::Alt(xs) => xs.iter().any(|x| any(x, f)),
        NodeKind::Repeat(r) => any(&r.sub, f),
        NodeKind::Group(g) => any(&g.sub, f),
        NodeKind::Look(l) => any(&l.sub, f),
        NodeKind::Conditional(c) => any(&c.yes, f) || c.no.as_ref().is_some_and(|x| any(x, f)),
        _ => false,
    }
}

/// When does V8 14.6 switch to its linear engine? Measured (docs/findings.md): not for
/// back-references, look-around, or the `i`, `u`, `v` flags.
fn v8_fallback_applies(pattern: &str, root: &Node) -> bool {
    let flags = pattern
        .strip_prefix('/')
        .and_then(|r| r.rfind('/').map(|e| &r[e + 1..]))
        .unwrap_or("");
    !flags.contains(['i', 'u', 'v'])
        && !any(root, &|k| {
            matches!(k, NodeKind::Backref(..) | NodeKind::Look(_))
        })
}

/// A measured curve.
#[derive(Default)]
struct Curve {
    points: Vec<Point>,
    /// The length at which the engine ran out of stack instead of answering.
    out_of_stack: Option<usize>,
}

#[allow(clippy::too_many_arguments)]
fn measure(
    oracles: &mut Oracles,
    t: Target,
    pattern: &str,
    op: Op,
    attack: &Attack,
    additive: bool,
    timeout: Duration,
    max_len: usize,
) -> Result<Curve, String> {
    let mut out = Curve::default();
    let interpreted = format!("(*NO_JIT){pattern}");
    let pattern = match t.variant {
        Variant::PcreInterpreter => &interpreted,
        _ => pattern,
    };
    for n in schedule(attack, additive, max_len) {
        let input = attack.build(n);
        let len = input.chars().count();
        let mut point = |secs: f64, timed_out: bool| {
            out.points.push(Point {
                n,
                len,
                secs,
                timed_out,
            });
        };
        match oracles.time(t.flavor, t.v8_linear(), pattern, op, &input, timeout, 3)? {
            Timing::Took(d) => {
                point(d.as_secs_f64(), false);
                if d.as_secs_f64() > STOP {
                    break;
                }
            }
            Timing::TimedOut => {
                point(timeout.as_secs_f64(), true);
                break;
            }
            Timing::OutOfStack => {
                out.out_of_stack = Some(len);
                break;
            }
            Timing::Rejected(e) => return Err(format!("rejected the pattern: {e}")),
        }
    }
    Ok(out)
}

struct Row {
    target: Target,
    engine: String,
    expected: Option<Growth>,
    expected_why: String,
    measured: Option<Measured>,
    curve: Curve,
    status: String,
    analysis: Option<Prediction>,
}

fn fmt_secs(s: f64) -> String {
    if s >= 1.0 {
        format!("{s:.2}s")
    } else if s >= 1e-3 {
        format!("{:.1}ms", s * 1e3)
    } else {
        format!("{:.0}µs", s * 1e6)
    }
}

/// Parses `--attack '{"prefix": "", "pumps": ["a"], "suffix": "!", "leads": [""]}'`.
pub fn parse_attack(s: &str) -> Result<Attack, String> {
    let v: serde_json::Value = serde_json::from_str(s).map_err(|e| e.to_string())?;
    let text = |k: &str| v[k].as_str().unwrap_or("").to_string();
    let pumps: Vec<String> = v["pumps"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    if pumps.is_empty() || pumps.iter().any(String::is_empty) {
        return Err("an attack needs at least one non-empty pump".into());
    }
    let leads: Vec<String> = v["leads"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    Ok(Attack {
        prefix: text("prefix"),
        pumps,
        suffix: text("suffix"),
        leads,
    })
}

#[allow(clippy::too_many_arguments)]
pub fn redos(
    from: Flavor,
    pattern: &str,
    targets: &[Target],
    op: Op,
    timeout: Duration,
    max_len: usize,
    no_measure: bool,
    given: Option<Attack>,
    as_json: bool,
) -> Result<ExitCode> {
    // The pattern must be valid where it was written.
    let source =
        parse(from, pattern).map_err(|e| anyhow!("{from} pattern:\n{}", e.render(pattern)))?;
    let rewrite: Result<Rewrite, String> = match make_safe(&source, op, &Budget::default().start())
    {
        Ok(found) => found.map_err(|why: NoRewrite| why.reason().to_string()),
        Err(e) => Err(e.message),
    };
    let mut oracles = Oracles::default();
    let mut rows = Vec::new();
    for &t in targets {
        // Labels need a running engine: only when measuring.
        let engine = if no_measure {
            "(not measured)".to_string()
        } else {
            oracles.label_with(t.flavor, t.v8_linear())
        };
        let mut row = Row {
            target: t,
            engine,
            expected: None,
            expected_why: String::new(),
            measured: None,
            curve: Curve::default(),
            status: String::new(),
            analysis: None,
        };
        let ir = match parse(t.flavor, pattern) {
            Ok(ir) => ir,
            Err(e) => {
                row.status = format!("not analysed: {}", e.message);
                rows.push(row);
                continue;
            }
        };
        let budget = Budget::default().start();
        let pred = match analyse(&ir, op, &budget) {
            Ok(p) => p,
            Err(e) => {
                row.status = format!("not analysed: {}", e.message);
                rows.push(row);
                continue;
            }
        };
        let (expected, why) = if let Some(why) = never_backtracks(t.flavor) {
            (Growth::Linear, why.to_string())
        } else if t.v8_linear()
            && pred.growth != Growth::Linear
            && v8_fallback_applies(pattern, &ir.root)
        {
            (
                Growth::Linear,
                "V8 switches to its linear engine after excessive backtracking".into(),
            )
        } else {
            (
                pred.growth,
                "backtracking engine: follows the NFA's ambiguity".into(),
            )
        };
        row.expected = Some(expected);
        row.expected_why = why;
        row.analysis = Some(pred);
        rows.push(row);
    }
    // An engine predicted linear is still measured, with the attack found for the others: that
    // is the evidence it stays linear.
    let shared: Option<Attack> = rows
        .iter()
        .find_map(|r| r.analysis.as_ref().and_then(|a| a.attack.clone()));
    for row in rows.iter_mut() {
        let (Some(pred), Some(expected)) = (row.analysis.as_ref(), row.expected) else {
            continue;
        };
        let t = row.target;
        let attack = given
            .clone()
            .or_else(|| pred.attack.clone())
            .or_else(|| shared.clone());
        match (&attack, no_measure) {
            (None, _) => row.status = "predicted (no attack string makes it backtrack)".into(),
            (Some(_), true) => row.status = "predicted (not measured)".into(),
            (Some(attack), false) => {
                let mut additive = expected == Growth::Exponential || given.is_some();
                let mut run = measure(
                    &mut oracles,
                    t,
                    pattern,
                    op,
                    attack,
                    additive,
                    timeout,
                    max_len,
                );
                // A given attack of unknown growth: small steps first, then doubling.
                if given.is_some()
                    && let Ok(curve) = &run
                    && !matches!(classify(&curve.points, true), Measured::Exponential(_))
                {
                    additive = false;
                    run = measure(
                        &mut oracles,
                        t,
                        pattern,
                        op,
                        attack,
                        false,
                        timeout,
                        max_len,
                    );
                }
                match run {
                    Err(e) => row.status = format!("predicted ({e})"),
                    Ok(curve) => {
                        let m = classify(&curve.points, additive);
                        row.status = if m.same_class(expected) {
                            "confirmed".into()
                        } else if m.super_linear() {
                            "CONTRADICTED: slower than predicted".into()
                        } else {
                            "not confirmed: the engine stays linear (it optimises this case)".into()
                        };
                        row.measured = Some(m);
                        row.curve = curve;
                    }
                }
            }
        }
    }

    let vulnerable = rows
        .iter()
        .any(|r| r.status == "confirmed" && r.measured.is_some_and(|m| m.super_linear()));
    let contradicted = rows.iter().any(|r| r.status.starts_with("CONTRADICTED"));

    if as_json {
        let engines: Vec<_> = rows
            .iter()
            .map(|r| {
                let a = r.analysis.as_ref();
                json!({
                    "engine": r.target.name(),
                    "engine_version": r.engine,
                    "ambiguity": a.map(|p| p.growth.name()),
                    "reason": a.map(|p| p.reason.clone()),
                    "span": a.and_then(|p| p.span).map(|s| [s.start, s.end]),
                    "attack": a.and_then(|p| p.attack.as_ref()).map(|at| json!({
                        "prefix": at.prefix, "pumps": at.pumps, "suffix": at.suffix,
                    })),
                    "predicted": r.expected.map(|g| g.name()),
                    "predicted_why": r.expected_why,
                    "measured": r.measured.map(|m| m.name()),
                    "out_of_stack_at": r.curve.out_of_stack,
                    "points": r.curve.points.iter().map(|p| json!({
                        "n": p.n, "length": p.len, "seconds": p.secs, "timed_out": p.timed_out,
                    })).collect::<Vec<_>>(),
                    "status": r.status,
                })
            })
            .collect();
        let out = json!({
            "pattern": pattern,
            "written": from.name(),
            "operation": op.name(),
            "timeout_seconds": timeout.as_secs_f64(),
            "attack_given": given.as_ref().map(|a| json!({"prefix": a.prefix, "pumps": a.pumps, "suffix": a.suffix})),
            "rewrite": rewrite.as_ref().ok().map(|r| json!({"pattern": r.pattern, "steps": r.steps})),
            "no_rewrite": rewrite.as_ref().err(),
            "engines": engines,
        });
        println!("{}", serde_json::to_string_pretty(&out)?);
    } else {
        println!("pattern    {pattern}");
        println!("written    {}", from.name());
        println!("operation  {}", op.name());
        let own = rows
            .iter()
            .find(|r| r.target.flavor == from && r.target.variant == Variant::Default)
            .or(rows.first())
            .and_then(|r| r.analysis.as_ref());
        if let Some(a) = own {
            let at = a
                .span
                .map(|s| format!(" (at {}..{})", s.start, s.end))
                .unwrap_or_default();
            println!("ambiguity  {}{at}: {}", a.growth.name(), a.reason);
            if let Some(at) = &a.attack {
                let mut pumps: Vec<String> = at
                    .pumps
                    .iter()
                    .take(3)
                    .map(|p| format!("{}×n", quote(p)))
                    .collect();
                if at.pumps.len() > 3 {
                    pumps.push(format!("… ({} pumps)", at.pumps.len()));
                }
                println!(
                    "attack     {} + {} + {}",
                    quote(&at.prefix),
                    pumps.join(" + "),
                    quote(&at.suffix)
                );
            }
            match &rewrite {
                Ok(r) => {
                    println!("rewrite    {}", r.pattern);
                    println!(
                        "           proved to match the same strings (full match, search, match at start); no ambiguous loop"
                    );
                    println!(
                        "           what groups capture, and where a match in a longer text ends, may differ"
                    );
                }
                Err(why) if a.growth != Growth::Linear => println!("rewrite    none: {why}"),
                Err(_) => {}
            }
        }
        println!();
        println!(
            "{:<11} {:<22} {:<26} status",
            "engine", "predicted", "measured"
        );
        for r in &rows {
            println!(
                "{:<11} {:<22} {:<26} {}",
                r.target.name(),
                r.expected.map(|g| g.name()).unwrap_or_else(|| "-".into()),
                r.measured.map(|m| m.name()).unwrap_or_else(|| "-".into()),
                r.status
            );
            if !no_measure {
                println!("{:<11} {}", "", r.engine);
            }
            if !r.curve.points.is_empty() {
                let pts: Vec<String> = r
                    .curve
                    .points
                    .iter()
                    .map(|p| {
                        format!(
                            "n={} {}{}",
                            p.n,
                            if p.timed_out { ">" } else { "" },
                            fmt_secs(p.secs)
                        )
                    })
                    .collect();
                println!("{:<11} {}", "", pts.join("  "));
            }
            if let Some(len) = r.curve.out_of_stack {
                println!(
                    "{:<11} out of stack at {len} characters: no answer, an error instead",
                    ""
                );
            }
        }
        println!();
        if no_measure {
            println!("Static prediction only; run without --no-measure to time it on the engines.");
        } else {
            println!(
                "\"confirmed\" = the measured curve has the predicted class; times are wall clock inside each engine's runner (timeout {}).",
                fmt_secs(timeout.as_secs_f64())
            );
        }
    }
    Ok(ExitCode::from(if contradicted {
        3
    } else if vulnerable {
        1
    } else {
        0
    }))
}

fn quote(s: &str) -> String {
    escape(s)
}
