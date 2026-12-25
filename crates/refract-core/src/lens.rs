//! Regexes as pictures: the parse tree, the Thompson NFA, the minimal DFA and the product of two
//! DFAs, with readable labels and the path one input takes through them (ADR-0017).
//!
//! Two things are left out of a picture, and [`Graph::omitted`] says so: states that only pass
//! control on without reading (NFA), and states from which the outcome can no longer change,
//! unless the input goes there.

use crate::alphabet::{Alphabet, BitSet};
use crate::budget::Budget;
use crate::charset::{CharSet, PSEUDO_BASE, fmt_code_point};
use crate::deriv::Store;
use crate::dfa::Dfa;
use crate::equiv::{Verdict, dfa_product};
use crate::error::{Result, Span};
use crate::flavor::{Flavor, parse};
use crate::ir::{Assertion, Domain, Node, NodeKind, Regex};
use crate::minimize::hopcroft;
use crate::regular::{Op, Re, lower};
use crate::thompson::{self, Label};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::Arc;

/// Characters of the input that are followed.
pub const MAX_STEPS: usize = 200;
/// Nodes in a derivative before it is too long to show.
const MAX_TERM_NODES: usize = 120;
/// Ranges in a set before it is named or cut short instead of listed.
const MAX_RANGES: usize = 4;

/// One node of the parse tree. The root is the first; parents come before their children.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TreeNode {
    pub parent: Option<usize>,
    pub label: String,
    /// Bytes of the pattern.
    pub span: Span,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct State {
    /// The input may end here. In a product: exactly one side matches here.
    pub accepting: bool,
    /// In a product, which sides match here.
    pub sides: Option<(bool, bool)>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EdgeKind {
    /// Reads one character.
    Read,
    /// Reads nothing.
    Empty,
    /// Reads nothing, and is open only after some inputs.
    Conditional,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Edge {
    pub from: usize,
    pub to: usize,
    pub kind: EdgeKind,
    pub label: String,
}

/// Where the input is after `read` (nothing, for the first step).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Step {
    pub read: Option<char>,
    /// An NFA can be in several states, or none.
    pub states: Vec<usize>,
    /// The edges just taken (indices into [`Graph::edges`]).
    pub edges: Vec<usize>,
    /// What the rest of the input must match: the derivative of the regex by the input so far.
    /// Only for a DFA, and only while it is short enough to read.
    pub rest: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Graph {
    pub states: Vec<State>,
    pub start: usize,
    pub edges: Vec<Edge>,
    /// One more than the characters followed (at most [`MAX_STEPS`]).
    pub steps: Vec<Step>,
    /// States were left out; see the module documentation.
    pub omitted: bool,
}

/// The parse tree.
pub fn tree(re: &Regex) -> Vec<TreeNode> {
    fn add(out: &mut Vec<TreeNode>, names: &Names, n: &Node, parent: Option<usize>, role: &str) {
        let at = out.len();
        out.push(TreeNode {
            parent,
            label: format!("{role}{}", describe(names, &n.kind)),
            span: n.span,
        });
        let mut child = |n: &Node, role: &str| add(out, names, n, Some(at), role);
        match &n.kind {
            NodeKind::Concat(xs) | NodeKind::Alt(xs) => xs.iter().for_each(|x| child(x, "")),
            NodeKind::Repeat(r) => child(&r.sub, ""),
            NodeKind::Group(g) => child(&g.sub, ""),
            NodeKind::Look(l) => child(&l.sub, ""),
            NodeKind::Conditional(c) => {
                child(&c.yes, "then: ");
                if let Some(no) = &c.no {
                    child(no, "else: ");
                }
            }
            NodeKind::Empty
            | NodeKind::Literal(_)
            | NodeKind::Class(_)
            | NodeKind::Assert(_)
            | NodeKind::Backref(..) => {}
        }
    }
    let mut out = Vec::new();
    add(&mut out, &Names::of(&[re]), &re.root, None, "");
    out
}

/// The Thompson NFA of `re` under `op`, following `input`. For JavaScript without `u` it reads
/// UTF-16 code units.
pub fn nfa(re: &Regex, op: Op, input: &str, budget: &Budget) -> Result<Graph> {
    let names = Names::of(&[re]);
    let lang = lower(re, op, budget)?;
    let alphabet = own_alphabet(&lang, re.domain);
    let nfa = thompson::compile(&lang, &alphabet, budget)?;

    // Only states on some way from the start to the end.
    let edges = nfa.edges();
    let ahead = reachable(nfa.len(), [nfa.start()], edges.iter().map(|e| (e.0, e.2)));
    let behind = reachable(nfa.len(), [nfa.accept()], edges.iter().map(|e| (e.2, e.0)));
    let mut live: Vec<bool> = ahead.iter().zip(&behind).map(|(a, b)| *a && *b).collect();
    let nothing = !live[nfa.start()];
    live[nfa.start()] = true;
    let edges: Vec<_> = edges
        .into_iter()
        .filter(|e| live[e.0] && live[e.2])
        .collect();

    let fold = fold(nfa.len(), nfa.start(), nfa.accept(), &edges);
    // Number the states that are left from the start, breadth first.
    let folded: Vec<_> = (edges.into_iter())
        .map(|(p, l, q)| (fold[p], l, fold[q]))
        .filter(|(p, l, q)| p != q || matches!(l, Label::Read(_)))
        .collect();
    let mut next = vec![Vec::new(); nfa.len()];
    for (p, _, q) in &folded {
        next[*p].push(*q);
    }
    let mut order = vec![fold[nfa.start()]];
    let mut number = HashMap::from([(order[0], 0)]);
    let mut i = 0;
    while i < order.len() {
        for &q in &next[order[i]] {
            let fresh = order.len();
            number.entry(q).or_insert_with(|| {
                order.push(q);
                fresh
            });
        }
        i += 1;
    }
    // One edge per pair of states and kind.
    let mut all: Vec<(usize, Label, usize)> = (folded.into_iter())
        .map(|(p, l, q)| (number[&p], l, number[&q]))
        .collect();
    let kind = |l: &Label| match l {
        Label::Eps => 0,
        Label::Guard(_) => 1,
        Label::Read(_) => 2,
    };
    all.sort_by_key(|(p, l, q)| (*p, *q, kind(l)));
    let mut merged: Vec<(usize, Label, usize)> = Vec::new();
    for (p, l, q) in all {
        match (merged.last_mut(), l) {
            (Some((a, Label::Read(m), b)), Label::Read(l)) if (*a, *b) == (p, q) => {
                m.union_with(&l)
            }
            (Some((a, Label::Guard(m), b)), Label::Guard(l)) if (*a, *b) == (p, q) => {
                m.union_with(&l)
            }
            (Some((a, Label::Eps, b)), Label::Eps) if (*a, *b) == (p, q) => {}
            (_, l) => merged.push((p, l, q)),
        }
    }

    let mut units = Vec::new();
    let mut ends = vec![0];
    let chars: Vec<char> = input.chars().take(MAX_STEPS).collect();
    for &c in &chars {
        units.extend(symbols(c, re.domain).map(|u| alphabet.class_of_u32(u)));
        ends.push(units.len());
    }
    let trace = nfa.trace(&units);
    let shown: Vec<Vec<usize>> = trace
        .iter()
        .map(|(set, _)| {
            let live = set.iter().filter(|&&q| live[q]);
            let mut at: Vec<usize> = live
                .filter_map(|q| number.get(&fold[*q]).copied())
                .collect();
            at.sort_unstable();
            at.dedup();
            at
        })
        .collect();
    let taken = |i: usize| -> Vec<usize> {
        let ctx = trace[i].1;
        let now = &shown[i];
        let on = |(_, (p, l, q)): &(usize, &(usize, Label, usize))| match l {
            Label::Read(m) => {
                i > 0 && m.contains(units[i - 1]) && shown[i - 1].contains(p) && now.contains(q)
            }
            Label::Guard(c) => c.contains(ctx) && now.contains(p) && now.contains(q),
            Label::Eps => now.contains(p) && now.contains(q),
        };
        let on = merged.iter().enumerate().filter(on);
        on.map(|(e, _)| e).collect()
    };
    let steps = ends.iter().enumerate().map(|(n, &end)| {
        let from = if n == 0 { 0 } else { ends[n - 1] + 1 };
        let mut edges: Vec<usize> = (from..=end).flat_map(&taken).collect();
        edges.sort_unstable();
        edges.dedup();
        Step {
            read: n.checked_sub(1).map(|i| chars[i]),
            states: shown[end].clone(),
            edges,
            rest: None,
        }
    });
    let steps = steps.collect();
    let accept = (!nothing).then(|| fold[nfa.accept()]);
    let edge = |(from, l, to): (usize, Label, usize)| {
        let (kind, label) = match l {
            Label::Eps => (EdgeKind::Empty, "ε".to_string()),
            Label::Read(m) => (EdgeKind::Read, names.set(&alphabet.set(&m))),
            Label::Guard(c) => {
                let any: Vec<String> = (nfa.conditions(&c).iter())
                    .map(|all| {
                        let all: Vec<String> = (all.iter())
                            .map(|(sub, holds)| names.condition(sub, *holds))
                            .collect();
                        all.join(" and ")
                    })
                    .collect();
                (EdgeKind::Conditional, any.join(", or "))
            }
        };
        Edge {
            from,
            to,
            kind,
            label,
        }
    };
    Ok(Graph {
        omitted: order.len() < nfa.len(),
        states: (order.iter())
            .map(|q| State {
                accepting: Some(*q) == accept,
                sides: None,
            })
            .collect(),
        start: 0,
        edges: merged.into_iter().map(edge).collect(),
        steps,
    })
}

/// The minimal DFA of `re` under `op`, following `input`.
pub fn dfa(re: &Regex, op: Op, input: &str, budget: &Budget) -> Result<Graph> {
    let d = hopcroft(&crate::automata::regex_dfa(re, op, budget)?).trim();
    let decided = |q: usize| !d.accepting[q] && (0..d.k()).all(|c| d.next(q, c) == q);
    let decided: Vec<bool> = (0..d.len()).map(decided).collect();
    let mut g = picture(&d, &decided, &Names::of(&[re]), input);
    let rests = derivatives(re, op, input, budget)?;
    for (step, rest) in g.steps.iter_mut().zip(rests) {
        step.rest = rest;
    }
    Ok(g)
}

/// The product of the minimal DFAs of two regexes, and a shortest string that only one of them
/// matches, if there is one. Follows `input`, or that string when there is no `input`.
pub fn product(
    a: &Regex,
    b: &Regex,
    op: Op,
    input: Option<&str>,
    budget: &Budget,
) -> Result<(Graph, Option<String>)> {
    let (x, y) = (lower(a, op, budget)?, lower(b, op, budget)?);
    let (_, dfas) = crate::automata::shared_dfas(&[(&x, a.domain), (&y, b.domain)], budget)?;
    let (x, y) = (hopcroft(&dfas[0]), hopcroft(&dfas[1]));
    let witness = match dfa_product(&x, &y, budget)?.verdict {
        Verdict::Different(w) => Some(w.text),
        Verdict::Equivalent | Verdict::NoDifferenceUpTo { .. } => None,
    };
    // Both products number their states in the same order.
    let d = x.product(&y, |p, q| p != q, budget)?;
    let left = x.product(&y, |p, _| p, budget)?.accepting;
    let decided: Vec<bool> = if witness.is_some() {
        let differ = (0..d.len()).filter(|&q| d.accepting[q]);
        let back = (0..d.len()).flat_map(|q| (0..d.k()).map(move |c| (q, c)));
        let undecided = reachable(d.len(), differ, back.map(|(q, c)| (d.next(q, c), q)));
        undecided.iter().map(|u| !u).collect()
    } else {
        let neither = |q: usize| !left[q] && (0..d.k()).all(|c| d.next(q, c) == q);
        (0..d.len()).map(neither).collect()
    };
    let input = input.or(witness.as_deref()).unwrap_or("");
    let mut kept = kept(&d, &decided, input).into_iter();
    let mut g = picture(&d, &decided, &Names::of(&[a, b]), input);
    for s in &mut g.states {
        if let Some(q) = kept.next() {
            s.sides = Some((left[q], left[q] != d.accepting[q]));
        }
    }
    Ok((g, witness))
}

/// The states of `d` that are drawn: the start, those `input` visits and the undecided ones.
fn kept(d: &Dfa, decided: &[bool], input: &str) -> Vec<usize> {
    let visited = path(d, input);
    let kept = (0..d.len()).filter(|q| !decided[*q] || visited.contains(q));
    kept.collect()
}

/// The state before `input` and after each of its first [`MAX_STEPS`] characters.
fn path(d: &Dfa, input: &str) -> Vec<usize> {
    let mut out = vec![d.start];
    for c in input.chars().take(MAX_STEPS) {
        out.push(d.next(out[out.len() - 1], d.alphabet.class_of(c)));
    }
    out
}

fn picture(d: &Dfa, decided: &[bool], names: &Names, input: &str) -> Graph {
    let kept = kept(d, decided, input);
    let number: HashMap<usize, usize> = kept.iter().enumerate().map(|(i, &q)| (q, i)).collect();
    let mut edges = Vec::new();
    let mut edge_of = HashMap::new();
    for (from, &q) in kept.iter().enumerate() {
        let mut targets: Vec<(usize, BitSet)> = Vec::new();
        for c in 0..d.k() {
            let Some(&to) = number.get(&d.next(q, c)) else {
                continue;
            };
            let at = targets.iter().position(|(t, _)| *t == to);
            let at = at.unwrap_or_else(|| {
                targets.push((to, BitSet::new(d.k())));
                targets.len() - 1
            });
            targets[at].1.insert(c);
        }
        for (to, classes) in targets {
            edge_of.insert((from, to), edges.len());
            edges.push(Edge {
                from,
                to,
                kind: EdgeKind::Read,
                label: names.set(&d.alphabet.set(&classes)),
            });
        }
    }
    let path: Vec<usize> = path(d, input).iter().map(|q| number[q]).collect();
    let mut steps = vec![Step {
        read: None,
        states: vec![path[0]],
        edges: vec![],
        rest: None,
    }];
    for (c, w) in input.chars().zip(path.windows(2)) {
        steps.push(Step {
            read: Some(c),
            states: vec![w[1]],
            edges: edge_of.get(&(w[0], w[1])).copied().into_iter().collect(),
            rest: None,
        });
    }
    Graph {
        states: (kept.iter())
            .map(|&q| State {
                accepting: d.accepting[q],
                sides: None,
            })
            .collect(),
        start: number[&d.start],
        edges,
        steps,
        omitted: kept.len() < d.len(),
    }
}

/// The derivative of the regex by each prefix of `input`, written out where it is short.
fn derivatives(re: &Regex, op: Op, input: &str, budget: &Budget) -> Result<Vec<Option<String>>> {
    let names = Names::of(&[re]);
    let lang = lower(re, op, budget)?;
    let alphabet = own_alphabet(&lang, re.domain);
    let mut store = Store::new(alphabet.clone(), budget);
    let mut term = store.from_re(&lang, budget)?;
    let mut ctx = store.initial_ctx();
    let show = |store: &Store, t| Some(names.term(&store.term(t, MAX_TERM_NODES)?));
    let mut out = vec![show(&store, term)];
    for c in input.chars().take(MAX_STEPS) {
        for u in symbols(c, re.domain) {
            let class = alphabet.class_of_u32(u) as u32;
            term = store.derive(term, ctx, class, budget)?;
            ctx = store.step_ctx(ctx, class);
        }
        out.push(show(&store, term));
    }
    Ok(out)
}

/// The alphabet of what the regex itself reads: characters, or code units.
fn own_alphabet(lang: &Re, domain: Domain) -> Arc<Alphabet> {
    let mut sets = Vec::new();
    if domain == Domain::Utf16 {
        sets.push(CharSet::units());
    }
    lang.collect_sets(&mut sets);
    Arc::new(Alphabet::new(&sets))
}

/// `c` as the regex reads it.
fn symbols(c: char, domain: Domain) -> impl Iterator<Item = u32> {
    let mut buf = [0; 2];
    let units: Vec<u32> = match domain {
        Domain::Utf16 if c.len_utf16() == 2 => (c.encode_utf16(&mut buf).iter())
            .map(|&u| u32::from(u) - 0xD800 + PSEUDO_BASE)
            .collect(),
        _ => vec![c as u32],
    };
    units.into_iter()
}

fn reachable(
    n: usize,
    from: impl IntoIterator<Item = usize>,
    edges: impl Iterator<Item = (usize, usize)>,
) -> Vec<bool> {
    let mut next = vec![Vec::new(); n];
    for (p, q) in edges {
        next[p].push(q);
    }
    let mut seen = vec![false; n];
    let mut stack: Vec<usize> = from.into_iter().collect();
    while let Some(q) = stack.pop() {
        if !std::mem::replace(&mut seen[q], true) {
            stack.extend(&next[q]);
        }
    }
    seen
}

/// Which state stands for each state once states that only pass control on are folded away:
/// one whose only way out is an ε-edge joins its target, and one whose only way in is an ε-edge
/// joins its source. Neither changes what is accepted. Every state in `edges` must be on some
/// way from `start` to `accept`; so no cycle consists of such states alone.
fn fold(n: usize, start: usize, accept: usize, edges: &[(usize, Label, usize)]) -> Vec<usize> {
    let mut of: Vec<usize> = (0..n).collect();
    let mut edges: Vec<(usize, bool, usize)> = (edges.iter())
        .map(|(p, l, q)| (*p, matches!(l, Label::Eps), *q))
        .collect();
    let (mut start, mut accept) = (start, accept);
    loop {
        edges.retain(|(p, eps, q)| !(*eps && p == q));
        edges.sort_unstable();
        // Only ε-edges are duplicates: others may read different characters.
        edges.dedup_by(|a, b| a == b && a.1);
        let (mut ins, mut outs) = (vec![0; n], vec![0; n]);
        for (p, _, q) in &edges {
            outs[*p] += 1;
            ins[*q] += 1;
        }
        let mut joins: Vec<usize> = (0..n).collect();
        for &(p, eps, q) in &edges {
            if eps && outs[p] == 1 && p != accept {
                joins[p] = q;
            }
        }
        if joins.iter().enumerate().all(|(p, q)| p == *q) {
            for &(p, eps, q) in &edges {
                if eps && ins[q] == 1 && q != start {
                    joins[q] = p;
                }
            }
            if joins.iter().enumerate().all(|(p, q)| p == *q) {
                return of;
            }
        }
        let stands_for = |q: &mut usize| {
            while joins[*q] != *q {
                *q = joins[*q];
            }
        };
        of.iter_mut().for_each(stands_for);
        edges.iter_mut().for_each(|(p, _, q)| {
            stands_for(p);
            stands_for(q);
        });
        stands_for(&mut start);
        stands_for(&mut accept);
    }
}

/// Words for character sets. A set the pattern's flavour has an escape for is called by it.
struct Names {
    known: Vec<(String, CharSet)>,
}

impl Names {
    fn of(regexes: &[&Regex]) -> Names {
        let mut known: Vec<(String, CharSet)> = Vec::new();
        for re in regexes {
            let mut found = Vec::new();
            let mut texts: Vec<&str> = vec![r"\d", r"\w", r"\s"];
            re.root.walk(&mut |n| {
                let text = re.pattern.get(n.span.start..n.span.end);
                if let (NodeKind::Class(_), Some(text)) = (&n.kind, text)
                    && text.starts_with('\\')
                    && !texts.contains(&text)
                {
                    texts.push(text);
                }
            });
            // On its own, so that a flag in the pattern cannot give a name another meaning.
            for text in texts {
                let alone = match re.flavor {
                    Flavor::JavaScript => parse(re.flavor, &format!("/{text}/u")),
                    _ => parse(re.flavor, text),
                };
                if let Ok(Regex {
                    root:
                        Node {
                            kind: NodeKind::Class(set),
                            ..
                        },
                    ..
                }) = alone
                {
                    found.push((text.to_string(), set));
                }
            }
            for (text, set) in found {
                match known.iter().find(|(t, _)| *t == text) {
                    Some((_, s)) if *s == set => {}
                    Some(_) => known.push((format!("{text} of {}", language(re.flavor)), set)),
                    None => known.push((text, set)),
                }
            }
        }
        // The first of two that disagree needs its language too.
        if let Some(re) = regexes.first() {
            let clash = |t: &str| {
                let other = format!("{t} of ");
                known.iter().any(|(o, _)| o.starts_with(&other))
            };
            let clashing: Vec<bool> = known.iter().map(|(t, _)| clash(t)).collect();
            for ((text, _), clashes) in known.iter_mut().zip(clashing) {
                if clashes {
                    let _ = write!(text, " of {}", language(re.flavor));
                }
            }
        }
        Names { known }
    }

    fn set(&self, set: &CharSet) -> String {
        if is_any(set) {
            return "any".into();
        }
        if let [(lo, hi)] = set.ranges()
            && lo == hi
        {
            return point(*lo);
        }
        let units = set.ranges().last().is_some_and(|r| r.1 >= PSEUDO_BASE);
        let all = if units {
            CharSet::units()
        } else {
            CharSet::full()
        };
        let rest = all.difference(set);
        if rest.ranges().len() <= MAX_RANGES && rest.len() < set.len() {
            return format!("[^{}]", ranges(rest.ranges()));
        }
        if set.ranges().len() <= MAX_RANGES {
            return format!("[{}]", ranges(set.ranges()));
        }
        // What one language's set has and the other's does not.
        for (a, x) in &self.known {
            for (b, y) in &self.known {
                if a != b && x != set && x.difference(y) == *set {
                    return format!("{a} except {b}");
                }
            }
        }
        let mut best: Option<(usize, String)> = None;
        for (name, known) in &self.known {
            for (negated, known) in [(false, known.clone()), (true, all.difference(known))] {
                let (less, more) = (known.difference(set), set.difference(&known));
                let odd = less.ranges().len() + more.ranges().len();
                if odd >= MAX_RANGES || best.as_ref().is_some_and(|(o, _)| *o <= odd) {
                    continue;
                }
                let mut text = match (negated, less.is_empty()) {
                    (false, true) => name.clone(),
                    (true, true) => format!("not {name}"),
                    (false, false) => format!("{name} except {}", self.set(&less)),
                    (true, false) => format!("neither {name} nor {}", self.set(&less)),
                };
                if !more.is_empty() {
                    let _ = write!(text, " or {}", self.set(&more));
                }
                best = Some((odd, text));
            }
        }
        match best {
            Some((_, text)) => text,
            None => {
                let (shown, more) = set.ranges().split_at(MAX_RANGES - 1);
                format!("[{}] and {} more ranges", ranges(shown), more.len())
            }
        }
    }

    /// "The input so far ends with `sub`", or does not.
    fn condition(&self, sub: &Re, holds: bool) -> String {
        match sub {
            Re::Set(s) if is_any(s) && holds => "not at the start".into(),
            Re::Set(s) if is_any(s) => "at the start".into(),
            Re::Set(s) if holds => format!("after {}", self.set(s)),
            Re::Set(s) => format!("not after {}", self.set(s)),
            sub if holds => format!("after {}", self.term(sub)),
            sub => format!("not after {}", self.term(sub)),
        }
    }

    /// A term as a regex, with Σ for any character, ε for the empty string and ∅ for nothing.
    fn term(&self, re: &Re) -> String {
        let mut out = String::new();
        self.term_into(re, 0, &mut out);
        out
    }

    /// `level`: 0 anything, 1 inside `&`, 2 inside a sequence, 3 under a quantifier.
    fn term_into(&self, re: &Re, level: u8, out: &mut String) {
        let list = |xs: &[&Re], own: u8, sep: &str, out: &mut String| {
            let wrap = level > own;
            out.push_str(if wrap { "(" } else { "" });
            for (i, x) in xs.iter().enumerate() {
                out.push_str(if i > 0 { sep } else { "" });
                self.term_into(x, own + 1, out);
            }
            out.push_str(if wrap { ")" } else { "" });
        };
        match re {
            Re::Nothing => out.push('∅'),
            Re::Eps => out.push('ε'),
            re if is_all(re) => out.push_str("Σ*"),
            Re::Set(s) if is_any(s) => out.push('Σ'),
            Re::Set(s) => match self.set(s) {
                t if t.chars().count() == 1 => {
                    if "\\.+*?()|[]{}^$&~".contains(&t) {
                        out.push('\\');
                    }
                    out.push_str(&t);
                }
                t if t.contains(' ') || t == "space" => {
                    let _ = write!(out, "⟨{t}⟩");
                }
                t => out.push_str(&t),
            },
            Re::Concat(xs) => match xs.iter().filter(|x| !is_empty(x)).collect::<Vec<_>>()[..] {
                [] => out.push('ε'),
                [x] => self.term_into(x, level, out),
                ref xs => list(xs, 2, "", out),
            },
            Re::Alt(xs) => list(&xs.iter().collect::<Vec<_>>(), 0, "|", out),
            Re::And(xs) => {
                let xs: Vec<&Re> = xs.iter().filter(|x| !is_all(x)).collect();
                match xs[..] {
                    [] => out.push_str("Σ*"),
                    [x] => self.term_into(x, level, out),
                    _ => list(&xs, 1, "&", out),
                }
            }
            Re::Not(x) => {
                out.push_str("~(");
                self.term_into(x, 0, out);
                out.push(')');
            }
            Re::Repeat(r, min, max) => {
                self.term_into(r, 3, out);
                let _ = match (min, max) {
                    (0, None) => write!(out, "*"),
                    (1, None) => write!(out, "+"),
                    (0, Some(1)) => write!(out, "?"),
                    (n, None) => write!(out, "{{{n},}}"),
                    (n, Some(m)) if n == m => write!(out, "{{{n}}}"),
                    (n, Some(m)) => write!(out, "{{{n},{m}}}"),
                };
            }
            Re::Behind { sub, negated } => match &**sub {
                Re::Set(s) if is_any(s) && *negated => out.push('^'),
                sub => {
                    out.push_str(if *negated { "(?<!" } else { "(?<=" });
                    self.term_into(sub, 0, out);
                    out.push(')');
                }
            },
            Re::Fix { var, body } => {
                let _ = write!(out, "μX{var}.(");
                self.term_into(body, 0, out);
                out.push(')');
            }
            Re::Var(v) => {
                let _ = write!(out, "X{v}");
            }
        }
    }
}

fn is_any(s: &CharSet) -> bool {
    s.is_full() || *s == CharSet::units()
}

/// Every string.
fn is_all(re: &Re) -> bool {
    match re {
        Re::Repeat(r, 0, None) => matches!(&**r, Re::Set(s) if is_any(s)),
        Re::Not(r) => **r == Re::Nothing,
        _ => false,
    }
}

/// Only the empty string, as far as its form shows: `$` leaves `ε&Σ*`.
fn is_empty(re: &Re) -> bool {
    match re {
        Re::Eps => true,
        Re::And(xs) => xs.contains(&Re::Eps) && xs.iter().all(|x| is_empty(x) || is_all(x)),
        Re::Concat(xs) => xs.iter().all(is_empty),
        _ => false,
    }
}

fn language(f: Flavor) -> &'static str {
    match f {
        Flavor::JavaScript => "JavaScript",
        Flavor::Python => "Python",
        Flavor::Go => "Go",
        Flavor::Java => "Java",
        Flavor::Rust => "Rust",
        Flavor::Pcre2 => "PCRE2",
        Flavor::DotNet => ".NET",
        Flavor::Ruby => "Ruby",
    }
}

fn point(c: u32) -> String {
    if c >= PSEUDO_BASE {
        return format!("\\u{:04X}", c - PSEUDO_BASE + 0xD800);
    }
    match char::from_u32(c) {
        Some(' ') => "space".into(),
        Some(ch) if ch.is_ascii_graphic() || (!ch.is_ascii() && ch.is_alphanumeric()) => ch.into(),
        _ => fmt_code_point(c),
    }
}

/// Ranges as they stand inside brackets.
fn ranges(rs: &[(u32, u32)]) -> String {
    let inside = |c: u32| match char::from_u32(c) {
        Some(' ') => " ".to_string(),
        Some(ch) if matches!(ch, '\\' | '-' | '[' | ']' | '^') => format!("\\{ch}"),
        _ => point(c),
    };
    let mut out = String::new();
    for &(lo, hi) in rs {
        out.push_str(&inside(lo));
        if hi > lo + 1 {
            out.push('-');
        }
        if hi > lo {
            out.push_str(&inside(hi));
        }
    }
    out
}

fn describe(names: &Names, kind: &NodeKind) -> String {
    match kind {
        NodeKind::Empty => "empty".into(),
        NodeKind::Literal(c) => point(*c as u32),
        NodeKind::Class(s) if s.is_empty() => "no character".into(),
        NodeKind::Class(s) => names.set(s),
        NodeKind::Concat(_) => "sequence".into(),
        NodeKind::Alt(_) => "either".into(),
        NodeKind::Repeat(r) => {
            let times = match (r.min, r.max) {
                (0, None) => "0 or more".to_string(),
                (n, None) => format!("{n} or more"),
                (0, Some(1)) => "optional".to_string(),
                (n, Some(m)) if n == m => format!("{n} times"),
                (n, Some(m)) => format!("{n} to {m} times"),
            };
            let how = match (r.possessive, r.greedy) {
                (true, _) => ", possessive",
                (false, false) => ", lazy",
                (false, true) => "",
            };
            times + how
        }
        NodeKind::Group(g) => match &g.capture {
            Some(c) => match &c.name {
                Some(name) => format!("group {} {name}", c.index),
                None => format!("group {}", c.index),
            },
            None if g.atomic => "atomic group".into(),
            None => "group, not captured".into(),
        },
        NodeKind::Look(l) => match (l.behind, l.negated) {
            (false, false) => "followed by",
            (false, true) => "not followed by",
            (true, false) => "preceded by",
            (true, true) => "not preceded by",
        }
        .into(),
        NodeKind::Backref(i, _) => format!("same text as group {i}"),
        NodeKind::Conditional(c) => format!("if group {} took part", c.group),
        NodeKind::Assert(a) => match a {
            Assertion::TextStart => "start of text",
            Assertion::TextEnd => "end of text",
            Assertion::TextEndOrFinalNewline => "end of text, or before a final \\n",
            Assertion::JavaDollar { .. } => "end of text, or before a final line end",
            Assertion::LineStart { .. }
            | Assertion::JavaLineStart { .. }
            | Assertion::PcreLineStart => "start of a line",
            Assertion::LineEnd { .. } | Assertion::JavaLineEnd { .. } => "end of a line",
            Assertion::WordBoundary { .. } => "word boundary",
            Assertion::NotWordBoundary { .. } => "not a word boundary",
            Assertion::WordStart { .. } => "start of a word",
            Assertion::WordEnd { .. } => "end of a word",
            Assertion::WordStartHalf { .. } => "no word character before",
            Assertion::WordEndHalf { .. } => "no word character after",
        }
        .into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn re(f: Flavor, p: &str) -> Regex {
        parse(f, p).unwrap()
    }

    fn budget() -> Budget {
        Budget::small().start()
    }

    /// `from -label-> to`, with `>` at the start and `*` at accepting states.
    fn text(g: &Graph) -> Vec<String> {
        let state = |q: usize| {
            let start = if q == g.start { ">" } else { "" };
            format!("{start}{q}{}", if g.states[q].accepting { "*" } else { "" })
        };
        let edge = |e: &Edge| format!("{} -{}-> {}", state(e.from), e.label, state(e.to));
        g.edges.iter().map(edge).collect()
    }

    #[test]
    fn a_tree_reads_like_the_regex() {
        let t = tree(&re(Flavor::Python, r"^(a|\d{2,})+?(?!x)$"));
        let depth = |mut i: usize| {
            let mut d = 0;
            while let Some(p) = t[i].parent {
                (i, d) = (p, d + 1);
            }
            d
        };
        let shown: Vec<String> = (t.iter().enumerate())
            .map(|(i, n)| format!("{}{}", "  ".repeat(depth(i)), n.label))
            .collect();
        assert_eq!(
            shown,
            [
                "sequence",
                "  start of text",
                "  1 or more, lazy",
                "    group 1",
                "      either",
                "        a",
                "        2 or more",
                r"          \d",
                "  not followed by",
                "    x",
                r"  end of text, or before a final \n",
            ]
        );
        assert_eq!(
            &r"^(a|\d{2,})+?(?!x)$"[t[6].span.start..t[6].span.end],
            r"\d{2,}"
        );
    }

    #[test]
    fn a_dfa_with_its_derivatives() {
        let g = dfa(
            &re(Flavor::Python, "(a|b)*c"),
            Op::FullMatch,
            "abcc",
            &budget(),
        )
        .unwrap();
        // The state from which nothing matches is drawn because the input goes there.
        assert_eq!(
            text(&g),
            [
                ">0 -[^a-c]-> 1",
                ">0 -[ab]-> >0",
                ">0 -c-> 2*",
                "1 -any-> 1",
                "2* -any-> 1",
            ]
        );
        let rests: Vec<_> = g.steps.iter().map(|s| s.rest.as_deref().unwrap()).collect();
        assert_eq!(rests, ["[ab]*c", "[ab]*c", "[ab]*c", "ε", "∅"]);
        assert_eq!(g.steps[4].edges, [4]);
        assert!(!g.omitted);
        let g = dfa(
            &re(Flavor::Python, "(a|b)*c"),
            Op::FullMatch,
            "ab",
            &budget(),
        )
        .unwrap();
        assert_eq!(g.states.len(), 2);
        assert!(g.omitted);
    }

    #[test]
    fn an_nfa_without_the_states_that_only_pass_on() {
        let g = nfa(&re(Flavor::Go, "ab|c"), Op::FullMatch, "ab", &budget()).unwrap();
        assert_eq!(text(&g), [">0 -a-> 1", ">0 -c-> 2*", "1 -b-> 2*"]);
        assert_eq!(g.steps[2].states, [2]);
        assert_eq!(g.steps[2].edges, [2]);
        let g = nfa(&re(Flavor::Go, "^a"), Op::Search, "ba", &budget()).unwrap();
        assert!(text(&g).iter().any(|e| e.contains("at the start")), "{g:?}");
        assert!(!g.steps[2].states.iter().any(|&q| g.states[q].accepting));
        // Nothing matches: one state and no way on.
        let g = nfa(&re(Flavor::Python, "(?!)"), Op::FullMatch, "a", &budget()).unwrap();
        assert_eq!((g.states.len(), g.edges.len()), (1, 0));
        assert!(!g.states[0].accepting);
    }

    #[test]
    fn a_product_shows_where_two_regexes_part() {
        let (js, py) = (
            re(Flavor::JavaScript, r"/^\d+$/"),
            re(Flavor::Python, r"^\d+$"),
        );
        let (g, w) = product(&js, &py, Op::Search, Some("1\n"), &budget()).unwrap();
        assert_eq!(w.as_deref().map(|w| w.chars().count()), Some(1));
        let last = &g.states[g.steps[2].states[0]];
        assert_eq!(last.sides, Some((false, true)));
        assert!(last.accepting);
        assert!(
            text(&g)
                .iter()
                .any(|e| e.contains(r"\d of Python except \d of JavaScript")),
            "{:#?}",
            text(&g)
        );
        // Without an input it follows the witness.
        let (g, w) = product(&js, &py, Op::Search, None, &budget()).unwrap();
        assert_eq!(g.steps[1].read, w.unwrap().chars().next());
        // Equal languages: the product is drawn, and nothing in it is a difference.
        let (g, w) = product(&js, &js, Op::Search, None, &budget()).unwrap();
        assert_eq!(w, None);
        assert!(g.states.len() > 1 && g.states.iter().all(|s| !s.accepting));
    }

    #[test]
    fn sets_are_named_by_the_pattern() {
        let py = re(Flavor::Python, r"\d\w");
        let names = Names::of(&[&py]);
        let NodeKind::Concat(xs) = &py.root.kind else {
            unreachable!()
        };
        let [NodeKind::Class(d), NodeKind::Class(w)] = [&xs[0].kind, &xs[1].kind] else {
            unreachable!()
        };
        assert_eq!(names.set(d), r"\d");
        assert_eq!(names.set(&d.complement()), r"not \d");
        assert_eq!(
            names.set(&w.difference(&CharSet::range('b', 'd'))),
            r"\w except [b-d]"
        );
        assert_eq!(names.set(&w.union(&CharSet::single(' '))), r"\w or space");
        let neither = w.union(&CharSet::single('.')).complement();
        assert_eq!(names.set(&neither), r"neither \w nor .");
        assert_eq!(names.set(&CharSet::from_iter("aéb".chars())), "[abé]");
        assert_eq!(
            names.set(&CharSet::from_iter("acegikmo".chars())),
            "[ace] and 5 more ranges"
        );
        assert_eq!(names.set(&CharSet::full()), "any");
        // The same escape means different sets in two languages.
        let java = re(Flavor::Java, r"\d");
        let names = Names::of(&[&py, &java]);
        assert_eq!(names.set(d), r"\d of Python");
        let python_only = d.difference(&CharSet::range('0', '9'));
        assert_eq!(names.set(&python_only), r"\d of Python except \d of Java");
        // A flag in the pattern does not change what a name means.
        let py = re(Flavor::Python, r"(?a)\w");
        assert_eq!(Names::of(&[&py]).known[1].0, r"\w");
        assert_eq!(&Names::of(&[&py]).known[1].1, w);
    }

    #[test]
    fn terms_are_written_as_regexes() {
        let names = Names { known: vec![] };
        let a = || Re::lit('a');
        let alt = Re::Alt(vec![a(), Re::string("b.")]);
        let start = Re::Behind {
            sub: Box::new(Re::Set(CharSet::full())),
            negated: true,
        };
        for (re, want) in [
            (Re::Repeat(Box::new(alt.clone()), 1, None), r"(a|b\.)+"),
            (
                Re::Concat(vec![start, alt.clone(), Re::any_star()]),
                r"^(a|b\.)Σ*",
            ),
            (Re::And(vec![Re::any_star(), alt.clone()]), r"a|b\."),
            (
                Re::And(vec![alt.clone(), Re::Not(Box::new(a()))]),
                r"(a|b\.)&~(a)",
            ),
            (Re::Repeat(Box::new(a()), 2, Some(2)), "a{2}"),
            (
                Re::Concat(vec![alt.clone(), Re::And(vec![Re::Eps, Re::any_star()])]),
                r"a|b\.",
            ),
            (Re::Concat(vec![Re::Eps, Re::Eps]), "ε"),
        ] {
            assert_eq!(names.term(&re), want);
        }
    }
}
