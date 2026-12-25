//! Reference engine: Thompson NFA + subset construction (doc §5.3).
//!
//! Deliberately simple and independent of the derivative engine: it shares only the alphabet
//! and the DFA type. Intersection and complement have no Thompson construction, so for those
//! sub-terms we determinise, combine with a product or complement, and embed the resulting DFA
//! back into the NFA.
//!
//! Look-behind is an ε-edge with a condition on the input read so far. The conditions are
//! decided by small DFAs, one for `Σ* · sub` per look-behind, that read the same input; their
//! joint state is the *context*. The subset construction tracks (subset, context) pairs, and an
//! embedded DFA has one entry per context, because its first character may depend on what came
//! before it. Only fixed points (a look-ahead inside an unbounded repetition) are left out.

use crate::alphabet::{Alphabet, BitSet};
use crate::budget::Budget;
use crate::dfa::Dfa;
use crate::error::Result;
use crate::regular::Re;
use std::collections::HashMap;
use std::sync::Arc;

/// An ε-edge that is only open in some contexts.
#[derive(Clone, Debug)]
struct Guard {
    to: usize,
    contexts: BitSet,
}

#[derive(Clone, Debug, Default)]
struct State {
    eps: Vec<usize>,
    guards: Vec<Guard>,
    /// (minterm mask, target)
    edges: Vec<(BitSet, usize)>,
}

/// The reachable joint states of the look-behind DFAs, as an automaton of its own.
#[derive(Debug)]
struct Contexts {
    /// Each look-behind's body, with the DFA of `Σ* · body`.
    behinds: Vec<(Re, Dfa)>,
    /// Per context, the state of each of those DFAs. Context 0 is the start of the input.
    states: Vec<Vec<usize>>,
    /// Row-major: `next[context * k + class]`.
    next: Vec<usize>,
}

impl Contexts {
    /// No look-behind: one context that never changes.
    fn none(k: usize) -> Contexts {
        Contexts {
            behinds: Vec::new(),
            states: vec![Vec::new()],
            next: vec![0; k],
        }
    }

    fn of(re: &Re, alphabet: &Arc<Alphabet>, budget: &Budget) -> Result<Contexts> {
        let mut subs = Vec::new();
        re.collect_behinds(&mut subs);
        let mut behinds: Vec<(Re, Dfa)> = Vec::new();
        for sub in subs {
            if behinds.iter().any(|(s, _)| *s == sub) {
                continue;
            }
            if sub.has_behind() {
                return Err(crate::error::Error::unsupported(
                    crate::error::Span::default(),
                    "look-behind inside a look-behind is not analysed yet",
                ));
            }
            let lang = Re::Concat(vec![Re::Not(Box::new(Re::Nothing)), sub.clone()]);
            let dfa = crate::minimize::hopcroft(&to_dfa(&lang, alphabet, budget)?);
            behinds.push((sub, dfa));
        }
        let k = alphabet.len();
        let start: Vec<usize> = behinds.iter().map(|(_, d)| d.start).collect();
        let mut id = HashMap::from([(start.clone(), 0)]);
        let mut states = vec![start];
        let mut next = Vec::new();
        let mut i = 0;
        while i < states.len() {
            for c in 0..k {
                let to: Vec<usize> = states[i]
                    .iter()
                    .zip(&behinds)
                    .map(|(&q, (_, d))| d.next(q, c))
                    .collect();
                let fresh = states.len();
                next.push(*id.entry(to.clone()).or_insert_with(|| {
                    states.push(to);
                    fresh
                }));
            }
            i += 1;
            budget.check("look-behind contexts", states.len(), budget.max_dfa_states)?;
        }
        Ok(Contexts {
            behinds,
            states,
            next,
        })
    }

    /// The contexts in which look-behind number `i` holds (or fails, when `negated`).
    fn holding(&self, i: usize, negated: bool) -> BitSet {
        let mut out = BitSet::new(self.states.len());
        for (c, qs) in self.states.iter().enumerate() {
            if self.behinds[i].1.accepting[qs[i]] != negated {
                out.insert(c);
            }
        }
        out
    }
}

/// An NFA with a single start and a single accepting state.
#[derive(Clone, Debug)]
pub struct Nfa {
    states: Vec<State>,
    start: usize,
    accept: usize,
    k: usize,
    contexts: Arc<Contexts>,
}

/// What an edge of an [`Nfa`] asks for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Label {
    Eps,
    /// Nothing is read, but the context must be one of these.
    Guard(BitSet),
    /// One character of these minterms.
    Read(BitSet),
}

/// A complete DFA with one start state per context.
struct Entries {
    starts: Vec<usize>,
    accepting: Vec<bool>,
    delta: Vec<usize>,
}

struct Builder<'a> {
    alphabet: &'a Arc<Alphabet>,
    budget: &'a Budget,
    contexts: Arc<Contexts>,
    states: Vec<State>,
}

impl Builder<'_> {
    fn add(&mut self) -> Result<usize> {
        self.states.push(State::default());
        self.budget
            .check("NFA states", self.states.len(), self.budget.max_nfa_states)?;
        Ok(self.states.len() - 1)
    }

    fn eps(&mut self, from: usize, to: usize) {
        self.states[from].eps.push(to);
    }

    /// Returns a fragment `(start, end)` for `re`.
    fn build(&mut self, re: &Re) -> Result<(usize, usize)> {
        self.budget.check_time()?;
        let s = self.add()?;
        let e = self.add()?;
        match re {
            Re::Nothing => {}
            Re::Eps => self.eps(s, e),
            Re::Set(set) => {
                let mask = self.alphabet.mask(set);
                if !mask.is_empty() {
                    self.states[s].edges.push((mask, e));
                }
            }
            Re::Concat(xs) => {
                let mut cur = s;
                for x in xs {
                    let (xs_, xe) = self.build(x)?;
                    self.eps(cur, xs_);
                    cur = xe;
                }
                self.eps(cur, e);
            }
            Re::Alt(xs) => {
                for x in xs {
                    let (xs_, xe) = self.build(x)?;
                    self.eps(s, xs_);
                    self.eps(xe, e);
                }
            }
            Re::Repeat(r, min, max) => {
                let mut cur = s;
                for _ in 0..*min {
                    let (rs, re_) = self.build(r)?;
                    self.eps(cur, rs);
                    cur = re_;
                }
                match max {
                    None => {
                        // Kleene star on the tail.
                        let (rs, re_) = self.build(r)?;
                        self.eps(cur, rs);
                        self.eps(re_, rs);
                        self.eps(re_, e);
                        self.eps(cur, e);
                    }
                    Some(max) => {
                        // (max - min) optional copies, each may exit early.
                        self.eps(cur, e);
                        for _ in *min..*max {
                            let (rs, re_) = self.build(r)?;
                            self.eps(cur, rs);
                            self.eps(re_, e);
                            cur = re_;
                        }
                    }
                }
            }
            Re::And(xs) => {
                let mut dfas = xs.iter().map(|x| self.sub_dfa(x));
                let first = dfas.next().transpose()?;
                let mut acc = match first {
                    Some(d) => d,
                    None => self.sub_dfa(&Re::Not(Box::new(Re::Nothing)))?,
                };
                for d in dfas {
                    acc = self.intersect(&acc, &d?)?;
                }
                self.embed(&acc, s, e)?;
            }
            Re::Not(x) => {
                let mut d = self.sub_dfa(x)?;
                d.accepting.iter_mut().for_each(|a| *a = !*a);
                self.embed(&d, s, e)?;
            }
            Re::Behind { sub, negated } => {
                let i = self.contexts.behinds.iter().position(|(b, _)| b == &**sub);
                let Some(i) = i else {
                    return Err(crate::error::Error::unsupported(
                        crate::error::Span::default(),
                        "internal: unknown look-behind",
                    ));
                };
                self.guard(s, e, self.contexts.holding(i, *negated));
            }
            Re::Fix { .. } | Re::Var(_) => {
                return Err(crate::error::Error::unsupported(
                    crate::error::Span::default(),
                    "the Thompson reference engine has no recursive terms; use the derivative engine",
                ));
            }
        }
        Ok((s, e))
    }

    /// An ε-edge open in `contexts`.
    fn guard(&mut self, from: usize, to: usize, contexts: BitSet) {
        if contexts.iter().count() == self.contexts.states.len() {
            self.eps(from, to);
        } else {
            self.states[from].guards.push(Guard { to, contexts });
        }
    }

    fn sub_dfa(&self, re: &Re) -> Result<Entries> {
        let nfa = compile_in(re, self.alphabet, &self.contexts, self.budget)?;
        subsets(&nfa, 0..self.contexts.states.len(), self.budget)
    }

    /// The product of two DFAs, from every context.
    fn intersect(&self, x: &Entries, y: &Entries) -> Result<Entries> {
        let k = self.alphabet.len();
        let mut id: HashMap<(usize, usize), usize> = HashMap::new();
        let mut pairs: Vec<(usize, usize)> = Vec::new();
        let mut visit = |p: (usize, usize), pairs: &mut Vec<(usize, usize)>| {
            *id.entry(p).or_insert_with(|| {
                pairs.push(p);
                pairs.len() - 1
            })
        };
        let starts = (x.starts.iter().copied().zip(y.starts.iter().copied()))
            .map(|p| visit(p, &mut pairs))
            .collect();
        let mut delta = Vec::new();
        let mut i = 0;
        while i < pairs.len() {
            let (p, q) = pairs[i];
            for c in 0..k {
                delta.push(visit((x.delta[p * k + c], y.delta[q * k + c]), &mut pairs));
            }
            i += 1;
            self.budget.check(
                "product DFA states",
                pairs.len(),
                self.budget.max_dfa_states,
            )?;
        }
        Ok(Entries {
            starts,
            accepting: (pairs.iter())
                .map(|&(p, q)| x.accepting[p] && y.accepting[q])
                .collect(),
            delta,
        })
    }

    /// Copies a DFA into the NFA between `s` and `e`.
    fn embed(&mut self, dfa: &Entries, s: usize, e: usize) -> Result<()> {
        let base = self.states.len();
        for _ in 0..dfa.accepting.len() {
            self.add()?;
        }
        let k = self.alphabet.len();
        for (q, &accepting) in dfa.accepting.iter().enumerate() {
            for c in 0..k {
                let mut m = BitSet::new(k);
                m.insert(c);
                self.states[base + q]
                    .edges
                    .push((m, base + dfa.delta[q * k + c]));
            }
            if accepting {
                self.eps(base + q, e);
            }
        }
        // Contexts that enter at the same state share one edge.
        let mut entries: Vec<(usize, BitSet)> = Vec::new();
        for (ctx, &q) in dfa.starts.iter().enumerate() {
            let i = match entries.iter().position(|(p, _)| *p == q) {
                Some(i) => i,
                None => {
                    entries.push((q, BitSet::new(dfa.starts.len())));
                    entries.len() - 1
                }
            };
            entries[i].1.insert(ctx);
        }
        for (q, contexts) in entries {
            self.guard(s, base + q, contexts);
        }
        Ok(())
    }
}

fn compile_in(
    re: &Re,
    alphabet: &Arc<Alphabet>,
    contexts: &Arc<Contexts>,
    budget: &Budget,
) -> Result<Nfa> {
    let mut b = Builder {
        alphabet,
        budget,
        contexts: contexts.clone(),
        states: Vec::new(),
    };
    let (start, accept) = b.build(re)?;
    Ok(Nfa {
        states: b.states,
        start,
        accept,
        k: alphabet.len(),
        contexts: contexts.clone(),
    })
}

/// Thompson construction for `re` over `alphabet`.
pub fn compile(re: &Re, alphabet: &Arc<Alphabet>, budget: &Budget) -> Result<Nfa> {
    let contexts = if re.has_behind() {
        Contexts::of(re, alphabet, budget)?
    } else {
        Contexts::none(alphabet.len())
    };
    compile_in(re, alphabet, &Arc::new(contexts), budget)
}

impl Nfa {
    pub fn len(&self) -> usize {
        self.states.len()
    }

    pub fn is_empty(&self) -> bool {
        self.states.is_empty()
    }

    pub(crate) fn start(&self) -> usize {
        self.start
    }

    pub(crate) fn accept(&self) -> usize {
        self.accept
    }

    /// Every edge as `(from, label, to)`.
    pub(crate) fn edges(&self) -> Vec<(usize, Label, usize)> {
        let mut out = Vec::new();
        for (q, s) in self.states.iter().enumerate() {
            out.extend(s.eps.iter().map(|&t| (q, Label::Eps, t)));
            let guard = |g: &Guard| (q, Label::Guard(g.contexts.clone()), g.to);
            out.extend(s.guards.iter().map(guard));
            let read = |(m, t): &(BitSet, usize)| (q, Label::Read(m.clone()), *t);
            out.extend(s.edges.iter().map(read));
        }
        out
    }

    /// Contexts as conditions on the input read so far. One alternative must apply, and all of
    /// it: `(body, true)` says that input ends with `body`, `(body, false)` that it does not.
    pub(crate) fn conditions(&self, contexts: &BitSet) -> Vec<Vec<(Re, bool)>> {
        let cx = &self.contexts;
        for (i, (sub, _)) in cx.behinds.iter().enumerate() {
            for holds in [true, false] {
                if cx.holding(i, !holds) == *contexts {
                    return vec![vec![(sub.clone(), holds)]];
                }
            }
        }
        let mut out = Vec::new();
        for c in contexts.iter() {
            let holds =
                |(i, (sub, d)): (usize, &(Re, Dfa))| (sub.clone(), d.accepting[cx.states[c][i]]);
            let all: Vec<(Re, bool)> = cx.behinds.iter().enumerate().map(holds).collect();
            if !out.contains(&all) {
                out.push(all);
            }
        }
        out
    }

    /// The states the NFA can be in, and the context, before the input and after each of its
    /// minterms.
    pub(crate) fn trace(&self, input: &[usize]) -> Vec<(Vec<usize>, usize)> {
        let mut now = vec![self.start];
        self.closure(&mut now, 0);
        let mut out = vec![(now, 0)];
        for &c in input {
            let (from, ctx) = &out[out.len() - 1];
            let ctx = self.contexts.next[ctx * self.k + c];
            out.push((self.step(from, c, ctx), ctx));
        }
        out
    }

    /// The states after reading minterm `c` in any of `from`, where `ctx` is the context after
    /// that character.
    fn step(&self, from: &[usize], c: usize, ctx: usize) -> Vec<usize> {
        let mut to: Vec<usize> = (from.iter().flat_map(|&q| &self.states[q].edges))
            .filter(|(mask, _)| mask.contains(c))
            .map(|&(_, t)| t)
            .collect();
        self.closure(&mut to, ctx);
        to
    }

    fn closure(&self, set: &mut Vec<usize>, ctx: usize) {
        let mut seen = BitSet::new(self.states.len());
        let mut stack: Vec<usize> = set.clone();
        for &q in set.iter() {
            seen.insert(q);
        }
        while let Some(q) = stack.pop() {
            let open = self.states[q].guards.iter();
            let open = open.filter(|g| g.contexts.contains(ctx)).map(|g| &g.to);
            for &t in self.states[q].eps.iter().chain(open) {
                if !seen.contains(t) {
                    seen.insert(t);
                    set.push(t);
                    stack.push(t);
                }
            }
        }
        set.sort_unstable();
        set.dedup();
    }
}

/// Subset construction. The empty subset becomes the dead state.
pub fn determinize(nfa: &Nfa, alphabet: &Arc<Alphabet>, budget: &Budget) -> Result<Dfa> {
    let d = subsets(nfa, 0..1, budget)?;
    Ok(Dfa {
        alphabet: alphabet.clone(),
        start: d.starts[0],
        accepting: d.accepting,
        delta: d.delta,
    })
}

/// The (subset, context) pairs reachable when the NFA starts in each of `starts`.
fn subsets(nfa: &Nfa, starts: std::ops::Range<usize>, budget: &Budget) -> Result<Entries> {
    let guarded = nfa.states.iter().any(|s| !s.guards.is_empty());
    // The context is part of the state only where it can still matter.
    let key = |set: Vec<usize>, ctx: usize| {
        let ctx = if guarded && !set.is_empty() { ctx } else { 0 };
        (set, ctx)
    };
    type Key = (Vec<usize>, usize);
    let mut id: HashMap<Key, usize> = HashMap::new();
    let mut found: Vec<Key> = Vec::new();
    let mut visit = |s: Key, found: &mut Vec<Key>| {
        *id.entry(s).or_insert_with_key(|s| {
            found.push(s.clone());
            found.len() - 1
        })
    };
    let starts = starts
        .map(|ctx| {
            let mut set = vec![nfa.start];
            nfa.closure(&mut set, ctx);
            visit(key(set, ctx), &mut found)
        })
        .collect();
    let mut delta: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < found.len() {
        budget.check_time()?;
        let (set, ctx) = found[i].clone();
        for c in 0..nfa.k {
            let next = if guarded {
                nfa.contexts.next[ctx * nfa.k + c]
            } else {
                0
            };
            delta.push(visit(key(nfa.step(&set, c, next), next), &mut found));
        }
        i += 1;
        budget.check(
            "DFA states (subset construction)",
            found.len(),
            budget.max_dfa_states,
        )?;
    }
    let accepting = |(s, _): &Key| s.binary_search(&nfa.accept).is_ok();
    Ok(Entries {
        starts,
        accepting: found.iter().map(accepting).collect(),
        delta,
    })
}

/// Thompson + subset construction in one call.
pub fn to_dfa(re: &Re, alphabet: &Arc<Alphabet>, budget: &Budget) -> Result<Dfa> {
    let nfa = compile(re, alphabet, budget)?;
    determinize(&nfa, alphabet, budget)
}
