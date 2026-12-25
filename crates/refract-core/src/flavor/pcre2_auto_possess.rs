//! PCRE2 makes a repetition possessive when the characters it repeats cannot start what follows
//! (`pcre2_auto_possess.c`). That is meant to change nothing but the speed. In 10.44 it does
//! change what matches, because for some neighbours it wrongly finds no common character: `.*\R`
//! does not match "a\r" (docs/findings.md).
//!
//! Only these cases matter here. The walk below follows `compare_opcodes`; where it finds a
//! wrong decision, the repetition becomes possessive in the IR. If the decision is wrong for one
//! neighbour and not certain for another, the pattern is reported as unsupported.

use crate::charset::CharSet;
use crate::error::{Error, Result, Span};
use crate::ir::{Assertion, Node, NodeKind};
use crate::tables::pcre2 as t;
use std::collections::{HashMap, HashSet};

/// How PCRE2 stores an item that stands for one character (or for a line ending).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Item {
    /// `\p{..}` or `\P{..}`, and `\d \s \w` with Unicode properties.
    Property(Property, bool),
    /// An escape of its own, or `.` and `*` for `(?s).`: a column of [`DISJOINT`].
    Type(char),
    /// `(?(?=a)b|c)`, which looks like a plain group in the IR.
    Condition,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Property {
    /// `L&`: letters with case.
    Cased,
    /// A general category such as `l`, or a particular one such as `lu`.
    General(&'static str),
    Particular(&'static str),
    /// The characters of a script, whether by script or by script extensions.
    Script(&'static [(u32, u32)]),
    Alnum,
    Space,
    Word,
    /// Never compared.
    Other,
}

impl Property {
    /// By the name in [`t::PROPERTIES`].
    pub(super) fn new(name: &'static str) -> Property {
        const PARTICULAR: [&str; 30] = [
            "cc", "cf", "cn", "co", "cs", "ll", "lm", "lo", "lt", "lu", "mc", "me", "mn", "nd",
            "nl", "no", "pc", "pd", "pe", "pf", "pi", "po", "ps", "sc", "sk", "sm", "so", "zl",
            "zp", "zs",
        ];
        match name {
            "l&" | "lc" => Property::Cased,
            "c" | "l" | "m" | "n" | "p" | "s" | "z" => Property::General(name),
            "xan" => Property::Alnum,
            "xsp" | "xps" => Property::Space,
            "xwd" => Property::Word,
            _ if PARTICULAR.contains(&name) => Property::Particular(name),
            _ => match t::SCRIPTS.iter().find(|(n, _)| *n == name) {
                Some((_, chars)) => Property::Script(chars),
                None => Property::Other,
            },
        }
    }
}

/// `autoposstab`: is there no common character? By the letters of the escapes; `*` is `(?s).`,
/// `Z z $ M` are the assertions, `M` being `(?m)$`.
const COLUMNS: &str = "DdSsWw.*CPpRHhVvXZz$M";
const DISJOINT: [(char, &str); 13] = [
    ('D', "010000000000000000100"),
    ('d', "100110000001010101111"),
    ('S', "000100000001010101111"),
    ('s', "011001000000000000100"),
    ('W', "010001000000000000100"),
    ('w', "000110000001010101111"),
    ('.', "000000000001000000100"),
    ('*', "000000000000000000100"),
    ('R', "010101100000010000100"),
    ('H', "000000000000010000100"),
    ('h', "011001000001100100100"),
    ('V', "000000000001000100100"),
    ('v', "011001000000011000100"),
];

fn types_disjoint(left: char, right: char) -> bool {
    let row = DISJOINT.iter().find(|(c, _)| *c == left).map(|(_, r)| *r);
    let column = COLUMNS.find(right);
    row.zip(column)
        .is_some_and(|(r, c)| r.as_bytes().get(c) == Some(&b'1'))
}

/// `propposstab` and what the entries stand for.
fn properties_disjoint(left: (Property, bool), right: (Property, bool)) -> bool {
    use Property::*;
    let ((l, l_negated), (r, r_negated)) = (left, right);
    let same = l_negated == r_negated;
    let part_of = |general: &str, particular: &str| particular.starts_with(general);
    // The categories that `\w` and the like are checked against. For `\w` they leave out marks
    // and `Pc`.
    let categories = |special| match special {
        Alnum => Some(["l", "n", "n", "nl"]),
        Space => Some(["z", "z", "c", "cc"]),
        Word => Some(["l", "n", "p", "po"]),
        _ => None,
    };
    let against = |special, special_is: bool, category| {
        let Some([a, b, general, particular]) = categories(special) else {
            return false;
        };
        let outside = match category {
            General(g) => g != a && g != b && (g != general || !special_is),
            Particular(p) => !part_of(a, p) && !part_of(b, p) && (p != particular || !special_is),
            _ => return false,
        };
        special_is == outside
    };
    match (l, r) {
        (General(a), General(b)) | (Particular(a), Particular(b)) => (a == b) != same,
        (Script(a), Script(b)) => (a == b) != same,
        (General(g), Particular(p)) => !r_negated && !part_of(g, p) == same,
        (Particular(p), General(g)) => !l_negated && !part_of(g, p) == same,
        (Cased | Alnum, Cased | Alnum) | (Space, Space) | (Word, Word) => !same,
        (Cased | Alnum | Word, Space) | (Space, Cased | Alnum | Word) => !l_negated && !r_negated,
        (Alnum | Space | Word, General(_) | Particular(_)) => {
            !r_negated && against(l, !l_negated, r)
        }
        (General(_) | Particular(_), Alnum | Space | Word) => {
            !l_negated && against(r, !r_negated, l)
        }
        _ => false,
    }
}

/// PCRE2's view of one item next to another.
#[derive(Clone)]
struct Atom {
    /// Unless it is a plain character or a class.
    item: Option<Item>,
    chars: CharSet,
    /// Written as a class of several characters.
    class: bool,
}

/// What PCRE2 decides about what follows a repetition.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Decision {
    Disjoint,
    /// It might be stricter than it has to be, or the walk does not go that far.
    Unsure,
    /// Something in common, or nothing PCRE2 looks into.
    Keep,
}

/// What comes after the last node of a sequence.
#[derive(Clone, Copy)]
enum End {
    Pattern,
    /// A group, after which the sequence around it goes on.
    Group,
    /// A look-around or an atomic group.
    Closed,
    /// A look-behind whose length varies, or a loop.
    Never,
    Unknown,
}

#[derive(Clone, Copy)]
struct Place<'a> {
    rest: &'a [Node],
    end: End,
    around: Option<&'a Place<'a>>,
}

struct Walk<'a> {
    pattern: &'a str,
    items: &'a HashMap<usize, Item>,
    possessive: HashSet<Span>,
    unsure: Option<Span>,
}

/// Makes the repetitions possessive for which PCRE2's decision changes what matches.
pub(super) fn apply(root: &mut Node, pattern: &str, items: &HashMap<usize, Item>) -> Result<()> {
    let mut walk = Walk {
        pattern,
        items,
        possessive: HashSet::new(),
        unsure: None,
    };
    walk.branches(root, End::Pattern, None);
    if let Some(span) = walk.unsure {
        return Err(Error::unsupported(
            span,
            "an optimisation of PCRE2 can go wrong here (it finds no common character in two \
             neighbours that have one)",
        ));
    }
    let possessive = walk.possessive;
    if !possessive.is_empty() {
        mark(root, &possessive);
    }
    Ok(())
}

fn mark(n: &mut Node, possessive: &HashSet<Span>) {
    match &mut n.kind {
        NodeKind::Repeat(r) => {
            if possessive.contains(&n.span) {
                (r.possessive, r.greedy) = (true, true);
            }
            mark(&mut r.sub, possessive);
        }
        NodeKind::Concat(xs) | NodeKind::Alt(xs) => {
            xs.iter_mut().for_each(|x| mark(x, possessive));
        }
        NodeKind::Group(g) => mark(&mut g.sub, possessive),
        NodeKind::Look(l) => mark(&mut l.sub, possessive),
        NodeKind::Conditional(c) => {
            mark(&mut c.yes, possessive);
            if let Some(no) = &mut c.no {
                mark(no, possessive);
            }
        }
        _ => {}
    }
}

fn branches(n: &Node) -> &[Node] {
    match &n.kind {
        NodeKind::Alt(xs) => xs,
        _ => std::slice::from_ref(n),
    }
}

fn sequence(n: &Node) -> &[Node] {
    match &n.kind {
        NodeKind::Concat(xs) => xs,
        NodeKind::Empty => &[],
        _ => std::slice::from_ref(n),
    }
}

impl Walk<'_> {
    fn atom(&self, n: &Node) -> Option<Atom> {
        let item = self.items.get(&n.span.start).copied();
        if item == Some(Item::Condition) {
            return None;
        }
        let in_brackets = self.pattern[n.span.start..].starts_with('[');
        match &n.kind {
            NodeKind::Literal(c) => Some(Atom {
                item: None,
                chars: CharSet::single(*c),
                class: false,
            }),
            NodeKind::Class(set) => Some(Atom {
                item: item.filter(|_| !in_brackets),
                chars: set.clone(),
                class: in_brackets && set.len() > 1,
            }),
            NodeKind::Group(_) if item == Some(Item::Type('R')) => Some(Atom {
                item,
                chars: CharSet::from_ranges(t::VERTICAL.iter().copied()),
                class: false,
            }),
            _ => None,
        }
    }

    /// Visits all repetitions of one character in the alternatives of `n`.
    fn branches(&mut self, n: &Node, end: End, around: Option<&Place>) {
        for branch in branches(n) {
            let nodes = sequence(branch);
            for (i, n) in nodes.iter().enumerate() {
                let place = Place {
                    rest: &nodes[i + 1..],
                    end,
                    around,
                };
                self.visit(n, &place);
            }
        }
    }

    fn visit(&mut self, n: &Node, after: &Place) {
        match &n.kind {
            NodeKind::Repeat(r) => {
                if let Some(base) = self.atom(&r.sub) {
                    let varies = r.max != Some(r.min);
                    if varies && !r.possessive && !base.class {
                        self.decide(n.span, &base, r.greedy, after);
                    }
                    return;
                }
                let end = match (r.min, r.max) {
                    _ if r.possessive => End::Unknown,
                    (0 | 1, Some(1)) => End::Group,
                    (0 | 1, None) => End::Never,
                    _ => End::Unknown,
                };
                match &r.sub.kind {
                    NodeKind::Group(g) if !g.atomic => self.branches(&g.sub, end, Some(after)),
                    _ => self.visit(&r.sub, after),
                }
            }
            NodeKind::Group(g) => {
                let end = if g.atomic { End::Closed } else { End::Group };
                self.branches(&g.sub, end, Some(after));
            }
            NodeKind::Look(l) => {
                let varies = branches(&l.sub).iter().any(|b| {
                    let (min, max) = b.width();
                    max != Some(min)
                });
                let non_atomic = ["(?*", "(?<*", "(*na", "(*non_"]
                    .iter()
                    .any(|s| self.pattern[n.span.start..].starts_with(s));
                let end = if non_atomic || (l.behind && varies) {
                    End::Never
                } else {
                    End::Closed
                };
                self.branches(&l.sub, end, None);
            }
            NodeKind::Conditional(c) => {
                self.branches(&c.yes, End::Group, Some(after));
                if let Some(no) = &c.no {
                    self.branches(no, End::Group, Some(after));
                }
            }
            _ => {}
        }
    }

    fn decide(&mut self, span: Span, base: &Atom, greedy: bool, after: &Place) {
        let mut wrong = false;
        let decision = self.follow(base, greedy, after, false, &mut wrong);
        match decision {
            Decision::Disjoint if wrong => {
                self.possessive.insert(span);
            }
            Decision::Unsure if wrong => {
                self.unsure.get_or_insert(span);
            }
            _ => {}
        }
    }

    /// `compare_opcodes`: do all ways to go on start with something else than `base`? `wrong` is
    /// set if PCRE2 says so of an item that has a character in common.
    fn follow(
        &self,
        base: &Atom,
        greedy: bool,
        place: &Place,
        entered: bool,
        wrong: &mut bool,
    ) -> Decision {
        let Some((n, rest)) = place.rest.split_first() else {
            return match (place.end, place.around) {
                (End::Pattern, _) if greedy => Decision::Disjoint,
                // For a full match `\z` follows here, for a search nothing does.
                (End::Pattern | End::Unknown, _) => Decision::Unsure,
                (End::Never, _) => Decision::Keep,
                (End::Closed, _) if greedy && !entered => Decision::Disjoint,
                (End::Group, Some(around)) if greedy => {
                    self.follow(base, greedy, around, entered, wrong)
                }
                _ => Decision::Keep,
            };
        };
        let after = Place { rest, ..*place };
        if let NodeKind::Assert(a) = &n.kind {
            return end_disjoint(base, *a);
        }
        if let Some(next) = self.atom(n) {
            return self.compare(base, &next, wrong);
        }
        match &n.kind {
            NodeKind::Repeat(r) => {
                if r.max == Some(0) {
                    return self.follow(base, greedy, &after, entered, wrong);
                }
                if let Some(next) = self.atom(&r.sub) {
                    let decision = self.compare(base, &next, wrong);
                    if decision == Decision::Keep || r.min > 0 {
                        return decision;
                    }
                    return decision.max(self.follow(base, greedy, &after, entered, wrong));
                }
                let NodeKind::Group(g) = &r.sub.kind else {
                    return Decision::Keep;
                };
                let end = match (r.min, r.max) {
                    _ if r.possessive || g.atomic => End::Unknown,
                    (0 | 1, Some(1)) => End::Group,
                    (0 | 1, None) => End::Never,
                    _ => End::Unknown,
                };
                let mut decision = self.enter(base, greedy, &g.sub, end, &after, wrong);
                if r.min == 0 {
                    decision = decision.max(self.follow(base, greedy, &after, entered, wrong));
                }
                decision
            }
            NodeKind::Group(g) if self.items.get(&n.span.start) != Some(&Item::Condition) => {
                let end = if g.atomic { End::Closed } else { End::Group };
                self.enter(base, greedy, &g.sub, end, &after, wrong)
            }
            _ => Decision::Keep,
        }
    }

    fn enter(
        &self,
        base: &Atom,
        greedy: bool,
        group: &Node,
        end: End,
        after: &Place,
        wrong: &mut bool,
    ) -> Decision {
        let mut all = Decision::Disjoint;
        for b in branches(group) {
            let place = Place {
                rest: sequence(b),
                end,
                around: Some(after),
            };
            all = all.max(self.follow(base, greedy, &place, true, wrong));
        }
        all
    }

    /// Does PCRE2 find nothing in common between `base` and the item after it?
    fn compare(&self, base: &Atom, next: &Atom, wrong: &mut bool) -> Decision {
        let overlap = base.chars.intersects(&next.chars);
        let says_disjoint = match (base.item, next.item) {
            (Some(Item::Property(l, ln)), Some(Item::Property(r, rn))) => {
                properties_disjoint((l, ln), (r, rn))
            }
            (Some(Item::Type(l)), Some(Item::Type(r))) => types_disjoint(l, r),
            // Characters are looked up in the property: for `\w` in letters, numbers and `_`.
            (Some(Item::Property(p, false)), None) if !next.class => {
                !overlap || (p == Property::Word && self.not_seen_as_word(&next.chars))
            }
            (None, Some(Item::Property(p, false))) => {
                !overlap || (p == Property::Word && self.not_seen_as_word(&base.chars))
            }
            (Some(Item::Property(p, true)), None) if !next.class && p == Property::Word => {
                !overlap && !self.not_seen_as_word(&next.chars)
            }
            (None, Some(Item::Property(Property::Word, true))) => {
                !overlap && !self.not_seen_as_word(&base.chars)
            }
            (Some(Item::Property(..) | Item::Type('*')), None) if next.class => false,
            _ if overlap => false,
            (None, _) | (_, None) if !next.class => true,
            _ => return Decision::Unsure,
        };
        *wrong |= says_disjoint && overlap;
        if says_disjoint {
            Decision::Disjoint
        } else {
            Decision::Keep
        }
    }

    /// Characters of `\w` that `check_char_prop` does not know as such.
    fn not_seen_as_word(&self, chars: &CharSet) -> bool {
        let known = |name| {
            t::PROPERTIES
                .iter()
                .find(|(n, _)| *n == name)
                .map(|(_, set)| *set)
        };
        let alnum = CharSet::from_ranges(known("xan").unwrap_or_default().iter().copied());
        !chars.intersects(&alnum.union(&CharSet::single('_')))
    }
}

/// The same for the assertions about the end.
fn end_disjoint(base: &Atom, a: Assertion) -> Decision {
    let column = match a {
        Assertion::TextEnd => 'z',
        Assertion::TextEndOrFinalNewline => '$',
        Assertion::LineEnd { .. } => 'M',
        _ => return Decision::Keep,
    };
    let disjoint = match base.item {
        Some(Item::Type(c)) => types_disjoint(c, column),
        Some(_) => column == 'z',
        None => {
            let line_ends = CharSet::from_ranges(t::VERTICAL.iter().copied());
            column == 'z' || (column == '$' && !base.chars.intersects(&line_ends))
        }
    };
    if disjoint {
        Decision::Disjoint
    } else {
        Decision::Keep
    }
}

#[cfg(test)]
mod tests {
    use crate::Op;
    use crate::flavor::{Flavor, parse};
    use crate::interp::is_match;

    fn full(p: &str, s: &str) -> bool {
        is_match(&parse(Flavor::Pcre2, p).unwrap(), Op::FullMatch, s, 10_000).unwrap()
    }

    /// PCRE2 10.44 (tests/pcre2_oracle.rs asks the engine).
    #[test]
    fn wrong_decisions_are_followed() {
        for (p, s) in [
            (r".*\R", "a\r"),
            (r"\w+\p{Mn}", "a\u{301}"),
            (r"\P{Lu}*\D", "\n"),
            (r"(\N+)\R", "a\u{2028}"),
            (r"(?aS)\S*\h", "\u{A0}"),
        ] {
            assert!(!full(p, s), "{p}");
            assert!(full(&format!("(*NO_AUTO_POSSESS){p}"), s), "{p}");
        }
    }

    #[test]
    fn right_decisions_change_nothing() {
        for (p, s) in [
            (r".*\R", "a\r\n"),
            (r"\w+_", "a_"),
            (r"\w*\D", "ab"),
            (r"(?s).*\R", "a\r"),
            (r"\d+x", "1x"),
        ] {
            assert!(full(p, s), "{p}");
        }
    }
}
