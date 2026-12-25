//! "Make it safe": rewrites a regex so that no loop is ambiguous, and proves that it still matches
//! the same strings (ADR-0020).
//!
//! Small rules edit the source text where the ambiguity is and copy the rest. A rule may be wrong
//! for a given regex: every step is checked with the automata before it is built upon, and the
//! result is offered only when both automaton constructions prove it equal under every operation.

use crate::budget::Budget;
use crate::charset::CharSet;
use crate::equiv::{CrossCheck, Verdict, compare, cross_check_equivalence};
use crate::error::{Result, Span};
use crate::flavor::{Flavor, parse};
use crate::ir::{Node, NodeKind, Regex, Repeat};
use crate::print::print_set;
use crate::redos::{Growth, ambiguity, never_backtracks, not_after, rank};
use crate::regular::Op;
use std::collections::HashSet;

/// A regex without ambiguous loops, proved to match the same strings as the original as a full
/// match, a search and a match at the start. Where a match in a longer text begins or ends, and
/// what a group captures, may differ.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rewrite {
    /// In the notation of the original, flags included.
    pub pattern: String,
    /// What was changed, in order.
    pub steps: Vec<&'static str>,
}

/// Why there is no rewrite.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NoRewrite {
    /// The engine never backtracks, or no loop is ambiguous.
    NotNeeded,
    /// Back-references or conditionals: equality cannot be proved.
    NotRegular,
    /// Look-around: the analysis does not model what it costs.
    LookAround,
    /// The rules led to nothing that could be proved.
    NotFound,
}

impl NoRewrite {
    pub fn reason(self) -> &'static str {
        match self {
            NoRewrite::NotNeeded => "no loop is ambiguous",
            NoRewrite::NotRegular => {
                "it has back-references or conditional groups, so no rewrite can be proved equal"
            }
            NoRewrite::LookAround => {
                "it has look-around, whose own cost the analysis does not model"
            }
            NoRewrite::NotFound => "no rewrite was found that is both proved equal and unambiguous",
        }
    }
}

/// Regexes whose neighbours are tried.
const MAX_EXPANDED: usize = 40;
/// Regexes that are checked.
const MAX_CHECKED: usize = 400;
/// A printed character set longer than this is no help to anybody.
const MAX_SET_TEXT: usize = 60;

/// Looks for a rewrite of `re` that is linear under `op`.
pub fn make_safe(
    re: &Regex,
    op: Op,
    budget: &Budget,
) -> Result<std::result::Result<Rewrite, NoRewrite>> {
    if never_backtracks(re.flavor).is_some() {
        return Ok(Err(NoRewrite::NotNeeded));
    }
    let growth = ambiguity(re, op, budget)?;
    if growth == Growth::Linear {
        return Ok(Err(NoRewrite::NotNeeded));
    }
    if let Some(why) = out_of_scope(&re.root) {
        return Ok(Err(why));
    }
    let mut seen = HashSet::from([re.pattern.clone()]);
    let mut open = vec![(rank(growth), re.clone(), Vec::new())];
    let mut checked = 0;
    for _ in 0..MAX_EXPANDED {
        // The least ambiguous first, then the shortest.
        let Some(best) = (0..open.len()).min_by_key(|&i| (open[i].0, open[i].1.pattern.len()))
        else {
            break;
        };
        let (_, from, steps) = open.swap_remove(best);
        for (step, pattern) in neighbours(&from, op) {
            budget.check_time()?;
            if !seen.insert(pattern.clone()) {
                continue;
            }
            checked += 1;
            if checked > MAX_CHECKED {
                return Ok(Err(NoRewrite::NotFound));
            }
            let Ok(to) = parse(re.flavor, &pattern) else {
                continue;
            };
            // Budget errors of one candidate do not end the search; the clock does, above.
            if to.captures != re.captures
                || !same(re, &to, Op::FullMatch, budget)
                || !same(re, &to, Op::Search, budget)
            {
                continue;
            }
            let Ok(growth) = ambiguity(&to, op, budget) else {
                continue;
            };
            let mut steps = steps.clone();
            if steps.last() != Some(&step) {
                steps.push(step);
            }
            if growth == Growth::Linear && proved(re, &to, budget)? {
                return Ok(Ok(Rewrite { pattern, steps }));
            }
            open.push((rank(growth), to, steps));
        }
    }
    Ok(Err(NoRewrite::NotFound))
}

fn out_of_scope(root: &Node) -> Option<NoRewrite> {
    let mut why = None;
    root.walk(&mut |n| match &n.kind {
        NodeKind::Backref(..) | NodeKind::Conditional(_) => why = Some(NoRewrite::NotRegular),
        NodeKind::Look(l) if not_after(l).is_none() => {
            why = why.or(Some(NoRewrite::LookAround));
        }
        _ => {}
    });
    why
}

fn same(a: &Regex, b: &Regex, op: Op, budget: &Budget) -> bool {
    compare(a, b, op, budget).is_ok_and(|r| r.verdict == Verdict::Equivalent)
}

/// Equal under every operation, says each of the two automaton constructions.
fn proved(a: &Regex, b: &Regex, budget: &Budget) -> Result<bool> {
    let (a_start, b_start) = (a.clone().at_start(), b.clone().at_start());
    for (a, b, op) in [
        (a, b, Op::FullMatch),
        (a, b, Op::Search),
        (&a_start, &b_start, Op::Search),
    ] {
        if !same(a, b, op, budget)
            || cross_check_equivalence(a, b, op, budget)? != CrossCheck::Agrees
        {
            return Ok(false);
        }
    }
    Ok(true)
}

// ------------------------------------------------------------------ rules

const NESTED: &str = "a loop directly inside a loop became one loop";
const SEPARATED: &str = "a loop whose separator could be left out now needs it between two rounds";
const MIXED: &str = "optional parts repeated in a loop became alternatives of the loop";
const ALTERNATIVES: &str = "alternatives that match the same text were merged";
const ADJACENT: &str = "two loops in a row over the same characters became one";
const OPTIONAL: &str = "the loop after an optional part now runs only when that part is there";
const NARROWED: &str = "a loop no longer reads the character that ends it";
const RETRIES: &str = "a search no longer starts again inside the loop it has just read";

/// The text of the pattern with some ranges replaced.
struct Text<'a> {
    pattern: &'a str,
}

type Edit = (usize, usize, String);

impl Text<'_> {
    fn of(&self, n: &Node) -> &str {
        &self.pattern[n.span.start..n.span.end]
    }

    fn edited(&self, mut edits: Vec<Edit>) -> String {
        edits.sort();
        let mut out = String::new();
        let mut at = 0;
        for (start, end, text) in edits {
            debug_assert!(at <= start && start <= end);
            out.push_str(&self.pattern[at..start]);
            out.push_str(&text);
            at = end;
        }
        out.push_str(&self.pattern[at..]);
        out
    }

    /// A copy of `n` that captures nothing, to stand next to the original.
    fn copy(&self, n: &Node) -> String {
        let mut edits = Vec::new();
        n.walk(&mut |x| {
            if let NodeKind::Group(g) = &x.kind
                && g.capture.is_some()
            {
                let (open, body) = (x.span.start - n.span.start, g.sub.span.start - n.span.start);
                edits.push((open, body, "(?:".to_string()));
            }
        });
        Text {
            pattern: self.of(n),
        }
        .edited(edits)
    }
}

/// Without the groups around it.
fn bare(n: &Node) -> &Node {
    match &n.kind {
        NodeKind::Group(g) if !g.atomic => bare(&g.sub),
        _ => n,
    }
}

fn captures(n: &Node) -> bool {
    let mut any = false;
    n.walk(&mut |x| any |= matches!(&x.kind, NodeKind::Group(g) if g.capture.is_some()));
    any
}

/// The characters of a node that reads exactly one.
fn one_char(n: &Node) -> Option<CharSet> {
    match &n.kind {
        NodeKind::Literal(c) => Some(CharSet::single(*c)),
        NodeKind::Class(set) => Some(set.clone()),
        _ => None,
    }
}

fn repeat(n: &Node) -> Option<&Repeat> {
    match &n.kind {
        NodeKind::Repeat(r) if !r.possessive => Some(r),
        _ => None,
    }
}

/// An unbounded loop.
fn looping(n: &Node) -> Option<&Repeat> {
    repeat(n).filter(|r| r.max.is_none())
}

/// `x?` or `x*`.
fn may_be_empty(n: &Node) -> Option<&Repeat> {
    repeat(n).filter(|r| r.min == 0 && r.max.is_none_or(|m| m == 1))
}

fn quantifier(min: u32) -> String {
    match min {
        0 => "*".into(),
        1 => "+".into(),
        n => format!("{{{n},}}"),
    }
}

/// Every regex one rule away from `re`, with the rule.
fn neighbours(re: &Regex, op: Op) -> Vec<(&'static str, String)> {
    let text = Text {
        pattern: &re.pattern,
    };
    let mut out = Vec::new();
    let mut add = |step, edits| out.push((step, text.edited(edits)));
    re.root.walk(&mut |n| match &n.kind {
        NodeKind::Repeat(r) if !r.possessive => in_loop(&text, n, r, &mut add),
        NodeKind::Alt(xs) => alternatives(xs, re.flavor, &mut add),
        NodeKind::Concat(xs) => sequence(&text, xs, re.flavor, &mut add),
        _ => {}
    });
    if op == Op::Search && !matches!(re.flavor, Flavor::Go | Flavor::Rust) {
        retries(&text, &re.root, &mut add);
    }
    out
}

/// Loops around loops. The group stays; what changes is its inside and the outer quantifier.
fn in_loop(text: &Text, n: &Node, r: &Repeat, add: &mut impl FnMut(&'static str, Vec<Edit>)) {
    if r.min > 1 || r.max == Some(0) {
        return;
    }
    let inner = bare(&r.sub);
    // The outer quantifier, replaced.
    let outer = |q: &str| (r.sub.span.end, n.span.end, q.to_string());
    let optional = if r.min == 0 { "?" } else { "" };
    if let Some(x) = looping(inner) {
        // (x+)* is (x+)?, and (x*)* is (x*).
        add(NESTED, vec![outer(if x.min == 0 { "" } else { optional })]);
    }
    if r.max.is_some() {
        return;
    }
    let inside = |s: String| (inner.span.start, inner.span.end, s);
    match &inner.kind {
        // (x?)* is (x)*.
        NodeKind::Repeat(x) if may_be_empty(inner).is_some() => {
            add(NESTED, vec![inside(text.of(&x.sub).into()), outer("*")]);
        }
        NodeKind::Concat(xs) => {
            // (x*y?)* is (x|y)*.
            if let Some(parts) = xs.iter().map(may_be_empty).collect::<Option<Vec<_>>>() {
                let alternatives: Vec<&str> = parts.iter().map(|r| text.of(&r.sub)).collect();
                add(MIXED, vec![inside(alternatives.join("|")), outer("*")]);
            }
            // (x+s?)* is (x+(?:sx+)*s?)?, and (s?x+)* is (s?x+(?:sx+)*)?.
            let [a, b] = xs.as_slice() else { return };
            let is_loop = |x: &Node| looping(bare(x)).is_some_and(|r| r.min > 0);
            // What can be quantified is one character or a group, so a copy of it can be too.
            let needed = |r: &Repeat| {
                format!(
                    "{}{}",
                    text.copy(&r.sub),
                    if r.max.is_none() { "+" } else { "" }
                )
            };
            if is_loop(a)
                && let Some(s) = may_be_empty(b)
            {
                let rounds = format!("(?:{}{})*", needed(s), text.copy(a));
                let body = format!("{}{rounds}{}", text.of(a), text.of(b));
                add(SEPARATED, vec![inside(body), outer(optional)]);
            }
            if is_loop(b)
                && let Some(s) = may_be_empty(a)
            {
                let rounds = format!("(?:{}{})*", needed(s), text.copy(b));
                let body = format!("{}{}{rounds}", text.of(a), text.of(b));
                add(SEPARATED, vec![inside(body), outer(optional)]);
            }
        }
        // (x+|y)* is (x|y)*, and (x*|y)+ is (x|y)*.
        NodeKind::Alt(xs) => {
            for x in xs {
                if let Some(b) = repeat(x).filter(|b| b.min <= 1 && b.max != Some(0)) {
                    let mut edits = vec![(x.span.start, x.span.end, text.of(&b.sub).to_string())];
                    if b.min == 0 {
                        edits.push(outer("*"));
                    }
                    add(NESTED, edits);
                }
            }
        }
        _ => {}
    }
}

/// Alternatives that overlap: leave one out, or merge two characters into a class.
fn alternatives(xs: &[Node], flavor: Flavor, add: &mut impl FnMut(&'static str, Vec<Edit>)) {
    let without = |k: usize| -> Edit {
        // With the bar before it, or for the first the bar after it.
        if k == 0 {
            (xs[0].span.start, xs[1].span.start, String::new())
        } else {
            (xs[k - 1].span.end, xs[k].span.end, String::new())
        }
    };
    if xs.len() < 2 {
        return;
    }
    for k in (0..xs.len()).rev() {
        if !captures(&xs[k]) {
            add(ALTERNATIVES, vec![without(k)]);
        }
    }
    for j in 1..xs.len() {
        for i in 0..j {
            let (Some(a), Some(b)) = (one_char(&xs[i]), one_char(&xs[j])) else {
                continue;
            };
            let merged = print_set(&a.union(&b), flavor);
            if a.intersects(&b) && merged.len() <= MAX_SET_TEXT {
                let edit = (xs[i].span.start, xs[i].span.end, merged);
                add(ALTERNATIVES, vec![edit, without(j)]);
            }
        }
    }
}

/// Loops that follow each other.
fn sequence(
    text: &Text,
    xs: &[Node],
    flavor: Flavor,
    add: &mut impl FnMut(&'static str, Vec<Edit>),
) {
    // Do the loops read the same? (first ⊆ second, second ⊆ first)
    let within = |a: &Repeat, b: &Repeat| match (one_char(&a.sub), one_char(&b.sub)) {
        (Some(x), Some(y)) => (x.is_subset(&y), y.is_subset(&x)),
        _ => (
            text.of(&a.sub) == text.of(&b.sub),
            text.of(&a.sub) == text.of(&b.sub),
        ),
    };
    for w in xs.windows(2) {
        let whole = |s: String| vec![(w[0].span.start, w[1].span.end, s)];
        if let (Some(a), Some(b)) = (looping(&w[0]), looping(&w[1]))
            && !captures(&w[0])
            && !captures(&w[1])
        {
            let times = |n: u32| match n {
                1 => String::new(),
                n => format!("{{{n}}}"),
            };
            let some = |r: &Repeat| match r.min {
                0 => String::new(),
                n => format!("{}{}", text.of(&r.sub), times(n)),
            };
            match within(a, b) {
                (true, true) => {
                    let q = quantifier(a.min.saturating_add(b.min));
                    add(ADJACENT, whole(format!("{}{q}", text.of(&a.sub))));
                }
                // What the smaller loop may read more than it must, the larger one reads too.
                (true, false) => add(ADJACENT, whole(format!("{}{}", some(a), text.of(&w[1])))),
                (false, true) => add(ADJACENT, whole(format!("{}{}", text.of(&w[0]), some(b)))),
                (false, false) => {}
            }
        }
        // `.*,` reads up to the last comma; `[^,]*,` up to the first, where that is the same.
        if let Some(l) = looping(bare(&w[0]))
            && let (Some(set), Some(end)) = (one_char(&l.sub), first_char(&w[1]))
            && set.intersects(&end)
            && !set.is_subset(&end)
        {
            let narrower = print_set(&set.difference(&end), flavor);
            if narrower.len() <= MAX_SET_TEXT {
                add(NARROWED, vec![(l.sub.span.start, l.sub.span.end, narrower)]);
            }
        }
    }
    for w in xs.windows(3) {
        let (Some(a), Some(y), Some(b)) = (looping(&w[0]), may_be_empty(&w[1]), looping(&w[2]))
        else {
            continue;
        };
        if within(a, b) != (true, true) {
            continue;
        }
        let y = format!(
            "{}{}",
            text.of(&y.sub),
            if y.max.is_none() { "+" } else { "" }
        );
        if b.min == 0 {
            // x*y?x* is x*(?:yx*)?.
            let tail = format!("(?:{y}{})?", text.of(&w[2]));
            add(OPTIONAL, vec![(w[1].span.start, w[2].span.end, tail)]);
        } else if a.min == 0 {
            // x*y?x+ is (?:x*y)?x+.
            let head = format!("(?:{}{y})?", text.of(&w[0]));
            add(OPTIONAL, vec![(w[0].span.start, w[1].span.end, head)]);
        }
    }
}

/// The characters `n` must start with, when that is easy to see.
fn first_char(n: &Node) -> Option<CharSet> {
    let n = bare(n);
    match &n.kind {
        NodeKind::Concat(xs) => xs.first().and_then(first_char),
        NodeKind::Repeat(r) if r.min > 0 => first_char(&r.sub),
        _ => one_char(n),
    }
}

/// A search that fails starts again one character later, inside the loop it has just read. A
/// look-behind before the loop ends those attempts at once.
fn retries(text: &Text, root: &Node, add: &mut impl FnMut(&'static str, Vec<Edit>)) {
    /// The node that runs first and what it reads.
    fn leading(n: &Node) -> Option<(Span, &Node)> {
        let first = match &n.kind {
            NodeKind::Concat(xs) => xs.first()?,
            _ => n,
        };
        let mut x = bare(first);
        while let Some(r) = repeat(x) {
            x = bare(&r.sub);
        }
        one_char(x).map(|_| (first.span, x))
    }
    let branches = match &root.kind {
        NodeKind::Alt(xs) => xs.as_slice(),
        _ => std::slice::from_ref(root),
    };
    for b in branches {
        if let Some((at, read)) = leading(b) {
            let guard = format!("(?<!{})", text.of(read));
            add(RETRIES, vec![(at.start, at.start, guard)]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn safe(f: Flavor, p: &str, op: Op) -> std::result::Result<String, NoRewrite> {
        let re = parse(f, p).unwrap();
        make_safe(&re, op, &Budget::default().start())
            .unwrap()
            .map(|r| r.pattern)
    }

    #[test]
    fn known_rewrites() {
        for (op, p, want) in [
            (Op::FullMatch, r"^(a+)+$", r"^(a+)$"),
            (Op::FullMatch, r"^(a+)*$", r"^(a+)?$"),
            (Op::FullMatch, r"^(a|a)*$", r"^(a)*$"),
            (Op::FullMatch, r"(x+x+)+y", r"(x{2,})y"),
            (Op::FullMatch, r"^(\w+\s?)*$", r"^(\w+(?:\s\w+)*\s?)?$"),
            (Op::FullMatch, r"\s*,?\s*", r"\s*(?:,\s*)?"),
            (Op::Search, r"\s+$", r"(?<!\s)\s+$"),
            (Op::Search, r"^\s+|\s+$", r"^\s+|(?<!\s)\s+$"),
        ] {
            assert_eq!(safe(Flavor::Python, p, op).as_deref(), Ok(want), "{p}");
        }
        assert_eq!(
            safe(Flavor::JavaScript, r"/^(\d+)*$/i", Op::Search).as_deref(),
            Ok(r"/^(\d+)?$/i")
        );
    }

    #[test]
    fn groups_stay() {
        let p = r"^(?P<all>(a+)-?)*(?P<end>b)$";
        let r = safe(Flavor::Python, p, Op::FullMatch).unwrap();
        let (a, b) = (parse(Flavor::Python, p), parse(Flavor::Python, &r));
        assert_eq!(a.unwrap().captures, b.unwrap().captures, "{r}");
    }

    #[test]
    fn none_without_a_proof() {
        for (p, why) in [
            (r"^a+$", NoRewrite::NotNeeded),
            (r"^(a+)+\1$", NoRewrite::NotRegular),
            (r"^(?=b)(a+)+$", NoRewrite::LookAround),
            (r"^((a|b)*c(a|b)*)*$", NoRewrite::NotFound),
        ] {
            assert_eq!(safe(Flavor::Python, p, Op::FullMatch), Err(why), "{p}");
        }
        assert_eq!(
            safe(Flavor::Go, r"^(a+)+$", Op::FullMatch),
            Err(NoRewrite::NotNeeded)
        );
    }
}
