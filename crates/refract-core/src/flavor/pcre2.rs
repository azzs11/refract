//! Front-end for PCRE2 (10.44, as PHP runs it with the modifier `u`). Spec:
//! `spec/flavours/pcre2.md`.
//!
//! The control flow follows `parse_regex` and `check_escape` of `pcre2_compile.c`, so that
//! acceptance matches the engine rule for rule; the length check of look-behinds
//! (`get_branchlength`) runs at the end, when every group is known. The character sets are
//! measured from the engine (`tables::pcre2`).

use crate::charset::CharSet;
use crate::error::{Error, Result, Span};
use crate::flavor::pcre2_auto_possess::{self as auto_possess, Item, Property};
use crate::flavor::{Flavor, MatchPolicy, Profile};
use crate::ir::{
    Assertion, BackrefCase, Capture, Conditional, Domain, Group, LineTerms, Look, Node, NodeKind,
    Quirks, Regex, Repeat, WordSet,
};
use crate::tables::{self, Table, pcre2 as t};
use crate::unicode;
use std::collections::{HashMap, HashSet};

pub static PROFILE: Profile = Profile {
    flavor: Flavor::Pcre2,
    engine: "PCRE2 (PHP preg_*, modifier u)",
    unicode: "measured from PCRE2 10.44 in PHP 8.6.1",
    dot_excludes: "\\n",
    dollar: "end of haystack or before a final \\n",
    unicode_classes: true,
    case_folding: "PCRE2 (?i) relation, measured",
    match_policy: MatchPolicy::LeftmostFirst,
    lookaround: true,
    backreferences: true,
    linear_time: false,
    spec: "spec/flavours/pcre2.md",
};

static WORD: Table = Table::new(t::WORD);
static DIGIT: Table = Table::new(t::DIGIT);
static SPACE: Table = Table::new(t::SPACE);
static HORIZONTAL: Table = Table::new(t::HORIZONTAL);
static VERTICAL: Table = Table::new(t::VERTICAL);

const MAX_REPEAT: u32 = 65_535;
const MAX_GROUP: u32 = 65_535;
/// `PARENS_NEST_LIMIT`.
const NEST_LIMIT: u32 = 250;
/// `MAX_NAME_SIZE`, in bytes.
const MAX_NAME: usize = 128;
/// `MAX_MARK`, in bytes.
const MAX_MARK: usize = 255;
/// `LOOKBEHIND_MAX`.
const MAX_LOOKBEHIND: u64 = 65_535;
/// `MAX_VARLOOKBEHIND`: the limit when a branch has no fixed length.
const MAX_VARIABLE_LOOKBEHIND: u64 = 255;
/// PCRE2 gives up on look-behinds that take more than this many branch visits.
const MAX_BRANCH_VISITS: u32 = 2000;
/// PCRE2's compiled form is limited to 64 KB. Its exact size is not modelled: beyond this
/// estimate, which leaves a wide margin, the pattern is reported as unsupported.
const MAX_ESTIMATED_SIZE: u64 = 16_384;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Flags {
    i: bool,
    m: bool,
    s: bool,
    x: bool,
    /// `xx`: spaces and tabs are ignored in classes too.
    xx: bool,
    /// `n`: plain parentheses do not capture.
    no_capture: bool,
    /// `J`: several groups may have one name.
    dup_names: bool,
    /// `U`: quantifiers are lazy unless a `?` follows.
    ungreedy: bool,
    /// `r`: case folding keeps ASCII and other characters apart.
    restrict: bool,
    ascii_d: bool,
    ascii_s: bool,
    ascii_w: bool,
    /// `aT`: `[:digit:]` and `[:xdigit:]`.
    ascii_digit: bool,
    ascii_posix: bool,
}

/// What an escape stands for.
enum Escape {
    Literal(u32),
    /// Absolute number of a group, which need not exist (yet).
    Backref(u32),
    /// `\g{name}`; the position is at the brace.
    NamedBackref,
    /// Any other letter: a class, an assertion, `\Q`...
    Letter(char),
}

/// A group that the pattern names or numbers before all groups are known.
#[derive(Clone, Debug)]
enum GroupRef {
    Number(u32),
    Name(String),
    /// `R` and digits as a condition: about recursion, unless a group has this name.
    Recursion(String),
}

struct Name {
    name: String,
    group: u32,
    /// Used for several groups.
    dup: bool,
}

/// The kinds of parentheses that hold alternatives and need no more than a wrapper.
enum Wrap {
    Capture(u32, Option<String>),
    Plain,
    Atomic,
    Look { behind: bool, negated: bool },
}

struct Parser<'a> {
    pat: &'a str,
    pos: usize,
    flags: Flags,
    /// The number of the last group so far; `(?|` can set it back.
    group: u32,
    /// Names by group number. Longer than `group` after a branch reset.
    captures: Vec<Option<String>>,
    names: Vec<Name>,
    /// References to resolve at the end. A node refers to one by [`UNRESOLVED`] plus its index.
    refs: Vec<(GroupRef, Span)>,
    depth: u32,
    look_depth: u32,
    /// Where subroutine calls start. Like `\X` they have a stand-in: a reference to the group.
    calls: HashSet<usize>,
    /// By position, the items that PCRE2 does not store as characters or a class.
    items: HashMap<usize, Item>,
    /// Off with `(*NO_AUTO_POSSESS)`.
    auto_possess: bool,
    /// Inside the assertion that is a condition: such an assertion stands in the IR twice.
    in_condition: bool,
    /// `(?|` occurs: PCRE2 then does not measure back-references in look-behinds.
    branch_reset: bool,
    /// Parts that can never match but still have to be valid: after `(*FAIL)`, in `(?(DEFINE)`.
    unreachable: Vec<Node>,
    /// The first construct we cannot analyse. Parsing continues so that a later syntax error
    /// still wins (the engine would reject the pattern); reported at the end otherwise.
    deferred: Option<Error>,
}

const UNRESOLVED: u32 = 1 << 31;
/// PCRE2 measures a look-behind as if the condition always held.
const ONE_BRANCH: &str = "a condition with one branch in a look-around";
const ON_RECURSION: &str = "conditions on recursion";

pub fn parse(pattern: &str) -> Result<Regex> {
    let mut p = Parser {
        pat: pattern,
        pos: 0,
        flags: Flags::default(),
        group: 0,
        captures: Vec::new(),
        names: Vec::new(),
        refs: Vec::new(),
        depth: 0,
        look_depth: 0,
        calls: HashSet::new(),
        items: HashMap::new(),
        auto_possess: true,
        in_condition: false,
        branch_reset: false,
        unreachable: Vec::new(),
        deferred: None,
    };
    let backslashes = pattern.bytes().rev().take_while(|&b| b == b'\\').count();
    if backslashes % 2 == 1 {
        // To PHP, the backslash escapes the closing delimiter, wherever it stands.
        let end = Span::new(pattern.len() - 1, pattern.len());
        return Err(Error::syntax(end, "\\ at the end of the pattern"));
    }
    p.start_settings()?;
    let mut root = p.alternatives(false)?;
    if p.peek() == Some(')') {
        return Err(Error::syntax(
            p.span_here(),
            "unmatched closing parenthesis",
        ));
    }
    let targets = p.resolve_references()?;
    set_references(&mut root, &targets);
    for n in &mut p.unreachable {
        set_references(n, &targets);
    }
    let mut lengths = Lengths::new(&root, &p.unreachable, &p.calls);
    lengths.branch_reset = p.branch_reset;
    lengths.check(&mut p.deferred)?;
    if let Some(e) = p.deferred {
        return Err(e);
    }
    if p.auto_possess {
        auto_possess::apply(&mut root, pattern, &p.items)?;
    }
    if line_start(&root, &p.items) == Some(LineStart::Misjudged) {
        return Err(Error::unsupported(
            root.span,
            "PCRE2 looks for this pattern at the start of a line only, though the \"no\" part of \
             its conditional could match elsewhere",
        ));
    }
    let size = estimated_size(&root) + p.unreachable.iter().map(estimated_size).sum::<u64>();
    if size > MAX_ESTIMATED_SIZE {
        return Err(Error::unsupported(
            root.span,
            "repeats this large may exceed PCRE2's limit on compiled patterns (64 KB), which is \
             not modelled",
        ));
    }
    Ok(Regex {
        flavor: Flavor::Pcre2,
        pattern: pattern.to_string(),
        root,
        captures: p.captures,
        domain: Domain::Scalars,
        quirks: Quirks::default(),
    })
}

/// A rough size of the compiled form, in which repeated groups are copied.
fn estimated_size(n: &Node) -> u64 {
    match &n.kind {
        NodeKind::Empty => 0,
        NodeKind::Literal(_) | NodeKind::Assert(_) | NodeKind::Backref(..) => 3,
        NodeKind::Class(_) => 40,
        NodeKind::Concat(xs) | NodeKind::Alt(xs) => {
            xs.iter().map(|x| 3 + estimated_size(x)).sum::<u64>()
        }
        NodeKind::Group(g) => 8 + estimated_size(&g.sub),
        NodeKind::Look(l) => 8 + estimated_size(&l.sub),
        NodeKind::Conditional(c) => {
            8 + estimated_size(&c.yes) + c.no.as_ref().map_or(0, |n| estimated_size(n))
        }
        NodeKind::Repeat(r) => {
            let single = matches!(
                r.sub.kind,
                NodeKind::Literal(_) | NodeKind::Class(_) | NodeKind::Backref(..)
            );
            let copies = if single { 1 } else { r.max.unwrap_or(r.min) };
            estimated_size(&r.sub).saturating_mul(u64::from(copies.max(1)))
        }
    }
}

/// Puts the numbers of the groups in the place of [`UNRESOLVED`] references.
fn set_references(n: &mut Node, targets: &[u32]) {
    let set = |g: &mut u32| {
        if let Some(i) = g.checked_sub(UNRESOLVED) {
            *g = targets.get(i as usize).copied().unwrap_or(0);
        }
    };
    match &mut n.kind {
        NodeKind::Backref(g, _) => set(g),
        NodeKind::Conditional(c) => {
            set(&mut c.group);
            set_references(&mut c.yes, targets);
            if let Some(no) = &mut c.no {
                set_references(no, targets);
            }
        }
        NodeKind::Concat(xs) | NodeKind::Alt(xs) => {
            xs.iter_mut().for_each(|x| set_references(x, targets));
        }
        NodeKind::Repeat(r) => set_references(&mut r.sub, targets),
        NodeKind::Group(g) => set_references(&mut g.sub, targets),
        NodeKind::Look(l) => set_references(&mut l.sub, targets),
        NodeKind::Empty | NodeKind::Literal(_) | NodeKind::Class(_) | NodeKind::Assert(_) => {}
    }
}

impl<'a> Parser<'a> {
    // ------------------------------------------------------------------ reading

    fn rest(&self) -> &'a str {
        &self.pat[self.pos..]
    }

    fn peek(&self) -> Option<char> {
        self.rest().chars().next()
    }

    /// The byte `n` after the position. Only compare it with ASCII.
    fn byte(&self, n: usize) -> Option<u8> {
        self.pat.as_bytes().get(self.pos + n).copied()
    }

    fn bump(&mut self) -> Option<char> {
        let c = self.peek()?;
        self.pos += c.len_utf8();
        Some(c)
    }

    fn eat(&mut self, text: &str) -> bool {
        let found = self.rest().starts_with(text);
        if found {
            self.pos += text.len();
        }
        found
    }

    fn eat_while(&mut self, pred: impl Fn(char) -> bool) -> &'a str {
        let rest = self.rest();
        let len = rest.find(|c| !pred(c)).unwrap_or(rest.len());
        self.pos += len;
        &rest[..len]
    }

    /// Spaces and tabs, which most constructs in braces allow at both ends.
    fn skip_blanks(&mut self) {
        self.eat_while(|c| c == ' ' || c == '\t');
    }

    fn span_here(&self) -> Span {
        let len = self.peek().map_or(0, char::len_utf8);
        Span::new(self.pos, self.pos + len)
    }

    fn span_from(&self, start: usize) -> Span {
        Span::new(start, self.pos)
    }

    fn error<T>(&self, start: usize, message: impl Into<String>) -> Result<T> {
        Err(Error::syntax(self.span_from(start), message))
    }

    /// Notes a construct that is valid but not analysed.
    fn unsupported(&mut self, start: usize, what: &str) {
        let error = Error::unsupported(self.span_from(start), what.to_string());
        self.deferred.get_or_insert(error);
    }

    /// Skips what may stand between an item and its quantifier, or between a quantifier and its
    /// `?`: comments, `\E`, an empty `\Q\E` and, with `x`, white space.
    fn skip_ignored(&mut self) -> Result<()> {
        loop {
            let start = self.pos;
            if self.eat("\\E") || self.eat("\\Q\\E") {
                continue;
            }
            if self.flags.x {
                let space = |c| {
                    matches!(c, '\t'..='\r' | ' ' | '\u{85}' | '\u{200E}' | '\u{200F}')
                        || matches!(c, '\u{2028}' | '\u{2029}')
                };
                self.eat_while(space);
                if self.eat("#") {
                    self.eat_while(|c| c != '\n');
                    self.eat("\n");
                }
            }
            if self.eat("(?#") {
                self.eat_while(|c| c != ')');
                if !self.eat(")") {
                    return self.error(start, "missing ) after (?# comment");
                }
            }
            if self.pos == start {
                return Ok(());
            }
        }
    }

    /// `read_number` without a sign.
    fn number(&mut self, max: u32) -> Result<Option<u32>> {
        let start = self.pos;
        let digits = self.eat_while(|c| c.is_ascii_digit());
        if digits.is_empty() {
            return Ok(None);
        }
        match digits.parse() {
            Ok(n) if n <= max => Ok(Some(n)),
            _ => self.error(start, "number is too big"),
        }
    }

    /// `read_number`: with a sign, counts from the last group so far. `None` moves nothing.
    fn group_number(&mut self) -> Result<Option<u32>> {
        let start = self.pos;
        let sign = self.peek().filter(|&c| c == '+' || c == '-');
        if sign.is_some() {
            self.pos += 1;
        }
        let max = if sign == Some('+') {
            MAX_GROUP - self.group
        } else {
            MAX_GROUP
        };
        let Some(n) = self.number(max)? else {
            self.pos = start;
            return Ok(None);
        };
        match sign {
            None => Ok(Some(n)),
            Some(_) if n == 0 => self.error(start, "a relative value of zero is not allowed"),
            Some('+') => Ok(Some(self.group + n)),
            Some(_) if n > self.group => {
                self.error(start, "reference to a group that does not exist")
            }
            Some(_) => Ok(Some(self.group + 1 - n)),
        }
    }

    /// `read_name`, up to and with the terminator.
    fn name(&mut self, terminator: char) -> Result<String> {
        static LETTER: Table = Table::new(t::LETTER);
        let braced = terminator == '}';
        if braced {
            self.skip_blanks();
        }
        let start = self.pos;
        if self.peek().is_some_and(|c| DIGIT.get().contains(c)) {
            return self.error(start, "a group name must not start with a digit");
        }
        let name =
            self.eat_while(|c| c == '_' || LETTER.get().contains(c) || DIGIT.get().contains(c));
        if name.len() > MAX_NAME {
            return self.error(start, format!("group name is longer than {MAX_NAME} bytes"));
        }
        if name.is_empty() {
            return self.error(start, "group name expected");
        }
        if braced {
            self.skip_blanks();
        }
        if !self.eat(terminator.encode_utf8(&mut [0; 4])) {
            return self.error(start, format!("missing {terminator} after a group name"));
        }
        Ok(name.to_string())
    }

    /// `read_repeat_counts`, after `{`. `None` moves nothing: the brace is a literal.
    fn repeat_counts(&mut self) -> Result<Option<(u32, Option<u32>)>> {
        let start = self.pos;
        let mut read = || {
            let digits = |p: &mut Self| {
                p.skip_blanks();
                let digits = p.eat_while(|c| c.is_ascii_digit());
                p.skip_blanks();
                digits
            };
            let min = digits(self);
            let max = self.eat(",").then(|| digits(self));
            let some = !min.is_empty() || max.is_some_and(|m| !m.is_empty());
            (some && self.eat("}")).then_some((min, max))
        };
        let Some((min, max)) = read() else {
            self.pos = start;
            return Ok(None);
        };
        let number = |digits: &str| match digits.parse() {
            Ok(n) if n <= MAX_REPEAT => Ok(n),
            _ => self.error(start, "number too big in {} quantifier"),
        };
        let min = if min.is_empty() { 0 } else { number(min)? };
        let max = match max {
            None => Some(min),
            Some("") => None,
            Some(max) => Some(number(max)?),
        };
        if max.is_some_and(|max| max < min) {
            return self.error(start, "numbers out of order in {} quantifier");
        }
        Ok(Some((min, max)))
    }

    /// The settings that may stand at the very start: `(*UTF)(*UCP)...`.
    fn start_settings(&mut self) -> Result<()> {
        const NO_EFFECT: [&str; 8] = [
            "(*UTF)",
            "(*UTF8)",
            "(*UCP)",
            "(*LF)",
            "(*BSR_UNICODE)",
            "(*NO_DOTSTAR_ANCHOR)",
            "(*NO_JIT)",
            "(*NO_START_OPT)",
        ];
        const OTHER: [&str; 8] = [
            "(*NOTEMPTY)",
            "(*NOTEMPTY_ATSTART)",
            "(*CR)",
            "(*CRLF)",
            "(*ANY)",
            "(*NUL)",
            "(*ANYCRLF)",
            "(*BSR_ANYCRLF)",
        ];
        const LIMITS: [&str; 4] = [
            "(*LIMIT_HEAP=",
            "(*LIMIT_MATCH=",
            "(*LIMIT_DEPTH=",
            "(*LIMIT_RECURSION=",
        ];
        loop {
            let start = self.pos;
            if NO_EFFECT.iter().any(|s| self.eat(s)) {
                continue;
            }
            if self.eat("(*NO_AUTO_POSSESS)") {
                self.auto_possess = false;
                continue;
            }
            if LIMITS.iter().any(|s| self.eat(s)) {
                if self.number(u32::MAX)?.is_none() || !self.eat(")") {
                    return self.error(start, "malformed limit");
                }
            } else if !OTHER.iter().any(|s| self.eat(s)) {
                return Ok(());
            }
            self.unsupported(start, "a setting at the start that changes what is matched");
        }
    }

    // ------------------------------------------------------------------ structure

    /// Alternatives up to `)` or the end. With `reset`, each numbers its groups from the same
    /// start.
    fn alternatives(&mut self, reset: bool) -> Result<Node> {
        let start = self.pos;
        let (first_group, mut last_group) = (self.group, self.group);
        let mut items = vec![self.sequence()?];
        while self.eat("|") {
            if reset {
                last_group = last_group.max(self.group);
                self.group = first_group;
            }
            items.push(self.sequence()?);
        }
        self.group = self.group.max(last_group);
        let span = self.span_from(start);
        Ok(match items.pop() {
            Some(only) if items.is_empty() => only,
            last => {
                items.extend(last);
                Node::new(NodeKind::Alt(items), span)
            }
        })
    }

    /// One alternative.
    fn sequence(&mut self) -> Result<Node> {
        let start = self.pos;
        let mut items: Vec<Node> = Vec::new();
        // How many items there are up to and with the first `(*FAIL)`.
        let mut reachable = None;
        // `okquantifier`: the last thing read can be repeated.
        let mut repeatable = false;
        loop {
            self.skip_ignored()?;
            let at = self.pos;
            if self.eat("\\Q") {
                while !self.rest().is_empty() && !self.eat("\\E") {
                    let at = self.pos;
                    if let Some(c) = self.bump() {
                        items.push(self.literal(c, self.span_from(at)));
                        repeatable = true;
                    }
                }
                continue;
            }
            if matches!(self.peek(), None | Some('|' | ')')) {
                break;
            }
            if let Some((min, max)) = self.quantifier()? {
                let Some(item) = items.pop().filter(|_| repeatable) else {
                    return self.error(at, "quantifier does not follow a repeatable item");
                };
                items.push(self.repeat(item, min, max)?);
                repeatable = false;
                continue;
            }
            let (item, can_repeat) = self.item()?;
            repeatable = can_repeat;
            if let Some(item) = item {
                let fails = matches!(&item.kind, NodeKind::Look(l)
                    if l.negated && !l.behind && !can_repeat && l.sub.kind == NodeKind::Empty);
                items.push(item);
                if fails {
                    reachable.get_or_insert(items.len());
                }
            }
        }
        let rest = items.split_off(reachable.unwrap_or(items.len()));
        self.unreachable.extend(rest);
        let span = self.span_from(start);
        Ok(match items.pop() {
            None => Node::new(NodeKind::Empty, span),
            Some(only) if items.is_empty() => only,
            Some(last) => {
                items.push(last);
                Node::new(NodeKind::Concat(items), span)
            }
        })
    }

    /// The counts of a quantifier, without the `?` or `+` that can follow.
    fn quantifier(&mut self) -> Result<Option<(u32, Option<u32>)>> {
        let start = self.pos;
        Ok(match self.peek() {
            Some('*') => {
                self.pos += 1;
                Some((0, None))
            }
            Some('+') => {
                self.pos += 1;
                Some((1, None))
            }
            Some('?') => {
                self.pos += 1;
                Some((0, Some(1)))
            }
            Some('{') => {
                self.pos += 1;
                let counts = self.repeat_counts()?;
                if counts.is_none() {
                    self.pos = start;
                }
                counts
            }
            _ => None,
        })
    }

    /// `item`, repeated; reads the `?` or `+` after the quantifier.
    fn repeat(&mut self, item: Node, min: u32, max: Option<u32>) -> Result<Node> {
        let end = self.pos;
        self.skip_ignored()?;
        let lazy = self.eat("?");
        let possessive = !lazy && self.eat("+");
        if !lazy && !possessive {
            self.pos = end;
        }
        let span = item.span.to(self.span_from(end));
        // `[[:<:]]` is `\b(?=\w)`, and the quantifier belongs to the look-ahead.
        if let NodeKind::Assert(Assertion::WordStart { word } | Assertion::WordEnd { word }) =
            item.kind
        {
            let kept = if min == 0 {
                NodeKind::Assert(Assertion::WordBoundary { word })
            } else {
                item.kind
            };
            return Ok(Node::new(kept, span));
        }
        Ok(Node::new(
            NodeKind::Repeat(Repeat {
                sub: Box::new(item),
                min,
                max,
                greedy: possessive || lazy == self.flags.ungreedy,
                possessive,
            }),
            span,
        ))
    }

    /// Anything but a quantifier; also says if a quantifier may follow.
    fn item(&mut self) -> Result<(Option<Node>, bool)> {
        let start = self.pos;
        let node = |p: &Self, kind| Some(Node::new(kind, p.span_from(start)));
        let Some(c) = self.bump() else {
            return Ok((None, false));
        };
        Ok(match c {
            '\\' => return self.escape_item(start),
            '[' => return self.class(start),
            '(' => return self.parenthesis(start),
            '^' => {
                let kind = if self.flags.m {
                    Assertion::PcreLineStart
                } else {
                    Assertion::TextStart
                };
                (node(self, NodeKind::Assert(kind)), false)
            }
            '$' => {
                let kind = if self.flags.m {
                    Assertion::LineEnd {
                        terms: LineTerms::Lf,
                    }
                } else {
                    Assertion::TextEndOrFinalNewline
                };
                (node(self, NodeKind::Assert(kind)), false)
            }
            '.' => {
                let (item, set) = if self.flags.s {
                    ('*', CharSet::full())
                } else {
                    ('.', not_newline())
                };
                self.items.insert(start, Item::Type(item));
                (node(self, NodeKind::Class(set)), true)
            }
            c => (Some(self.literal(c, self.span_from(start))), true),
        })
    }

    fn literal(&self, c: char, span: Span) -> Node {
        let set = self.fold(CharSet::single(c));
        if set.len() == 1 {
            Node::new(NodeKind::Literal(c), span)
        } else {
            Node::new(NodeKind::Class(set), span)
        }
    }

    /// `set` with the other cases of its characters, if case is ignored.
    fn fold(&self, set: CharSet) -> CharSet {
        if !self.flags.i {
            return set;
        }
        if !self.flags.restrict {
            return tables::fold_with(&set, t::FOLD);
        }
        let ascii = CharSet::range('\0', '\x7F');
        [ascii.clone(), ascii.complement()]
            .iter()
            .map(|side| tables::fold_with(&set.intersect(side), t::FOLD).intersect(side))
            .fold(CharSet::empty(), |a, b| a.union(&b))
    }

    fn word(&self) -> WordSet {
        if self.flags.ascii_w {
            WordSet::Ascii
        } else {
            WordSet::Pcre2
        }
    }

    /// `\d \s \w \h \v` and their complements, and `\N`.
    fn category(&self, c: char) -> Option<CharSet> {
        let f = &self.flags;
        let set = match c.to_ascii_lowercase() {
            _ if c == 'N' => return Some(not_newline()),
            'd' if f.ascii_d => ascii_class("digit"),
            's' if f.ascii_s => ascii_class("space"),
            'w' if f.ascii_w => ascii_class("word"),
            'd' => DIGIT.get().clone(),
            's' => SPACE.get().clone(),
            'w' => WORD.get().clone(),
            'h' => HORIZONTAL.get().clone(),
            'v' => VERTICAL.get().clone(),
            _ => return None,
        };
        Some(if c.is_ascii_uppercase() {
            set.complement()
        } else {
            set
        })
    }

    // ------------------------------------------------------------------ escapes

    /// `check_escape`, after the backslash.
    fn escape(&mut self, start: usize, in_class: bool) -> Result<Escape> {
        let Some(c) = self.bump() else {
            return self.error(start, "\\ at the end of the pattern");
        };
        let literal = match c {
            'a' => 0x07,
            'e' => 0x1B,
            'f' => 0x0C,
            'n' => 0x0A,
            'r' => 0x0D,
            't' => 0x09,
            'N' if self.peek() == Some('{') => {
                let brace = self.pos;
                self.pos += 1;
                self.skip_blanks();
                if self.eat("U+") {
                    self.code_point(start, 16)?
                } else {
                    self.pos = brace + 1;
                    if self.repeat_counts()?.is_none() {
                        return self.error(start, "PCRE2 does not support \\N{name}");
                    }
                    self.pos = brace;
                    return Ok(Escape::Letter('N'));
                }
            }
            'A' | 'B' | 'D' | 'E' | 'G' | 'H' | 'K' | 'N' | 'P' | 'Q' | 'R' | 'S' | 'V' | 'W'
            | 'X' | 'Z' | 'b' | 'd' | 'h' | 'k' | 'p' | 's' | 'v' | 'w' | 'z' => {
                return Ok(Escape::Letter(c));
            }
            'C' => return self.error(start, "\\C is not allowed with the modifier u"),
            'g' if in_class => u32::from(c),
            'g' => return self.escape_g(start),
            '0'..='9' => return self.escape_digit(c, start, in_class),
            'o' => {
                if !self.eat("{") {
                    return self.error(start, "missing opening brace after \\o");
                }
                self.skip_blanks();
                self.code_point(start, 8)?
            }
            'x' if self.eat("{") => {
                self.skip_blanks();
                self.code_point(start, 16)?
            }
            'x' => {
                let mut value = 0;
                for _ in 0..2 {
                    let Some(digit) = self.peek().and_then(|c| c.to_digit(16)) else {
                        break;
                    };
                    self.pos += 1;
                    value = value * 16 + digit;
                }
                value
            }
            'c' => match self.peek() {
                Some(c @ ' '..='~') => {
                    self.pos += 1;
                    u32::from(c.to_ascii_uppercase()) ^ 0x40
                }
                _ => {
                    return self
                        .error(start, "\\c must be followed by a printable ASCII character");
                }
            },
            c if c.is_ascii_alphabetic() => {
                return self.error(start, format!("unrecognized escape \\{c}"));
            }
            c => u32::from(c),
        };
        Ok(Escape::Literal(literal))
    }

    /// The digits of `\x{..}`, `\o{..}` or `\N{U+..}`, and the closing brace.
    fn code_point(&mut self, start: usize, radix: u32) -> Result<u32> {
        let digits = self.eat_while(|c| c.is_digit(radix));
        if digits.is_empty() && matches!(self.peek(), None | Some('}')) {
            return self.error(start, "digits missing in \\x{}, \\o{} or \\N{U+}");
        }
        self.skip_blanks();
        // Nothing but zeros is as good as any other number.
        let digits = digits.trim_start_matches('0');
        let value = if digits.is_empty() {
            0
        } else {
            u32::from_str_radix(digits, radix).unwrap_or(u32::MAX)
        };
        if value > 0x10_FFFF {
            return self.error(start, "character code point is too large");
        }
        if !self.eat("}") {
            return self.error(
                start,
                "invalid character or missing brace in \\x{}, \\o{} or \\N{U+}",
            );
        }
        if char::from_u32(value).is_none() {
            return self.error(start, "surrogate code points are not allowed");
        }
        Ok(value)
    }

    /// `\1`: a reference or an octal character code.
    fn escape_digit(&mut self, c: char, start: usize, in_class: bool) -> Result<Escape> {
        let after = self.pos;
        if c != '0' && !in_class {
            self.pos -= 1;
            let digits = self.eat_while(|c| c.is_ascii_digit());
            // A number that does not fit is no reference.
            if let Some(n) = digits
                .parse::<u32>()
                .ok()
                .filter(|&n| n < i32::MAX as u32 / 10)
                && (n < 10 || c >= '8' || n <= self.group)
            {
                if n > MAX_GROUP {
                    return self.error(start, "group number is too big");
                }
                return Ok(Escape::Backref(n));
            }
            self.pos = after;
        }
        if c >= '8' {
            return Ok(Escape::Literal(u32::from(c)));
        }
        let mut value = c.to_digit(8).unwrap_or(0);
        for _ in 0..2 {
            let Some(digit) = self.peek().and_then(|c| c.to_digit(8)) else {
                break;
            };
            self.pos += 1;
            value = value * 8 + digit;
        }
        Ok(Escape::Literal(value))
    }

    /// `\g`: a reference, or with `<` or `'` a subroutine call.
    fn escape_g(&mut self, start: usize) -> Result<Escape> {
        const MESSAGE: &str = "a numbered or named reference must follow \\g";
        if matches!(self.peek(), Some('<' | '\'')) {
            return Ok(Escape::Letter('g'));
        }
        let brace = self.pos;
        let braced = self.eat("{");
        if braced {
            self.skip_blanks();
        }
        let Some(n) = self.group_number()? else {
            if braced {
                self.pos = brace;
                return Ok(Escape::NamedBackref);
            }
            return self.error(start, MESSAGE);
        };
        if braced {
            self.skip_blanks();
            if !self.eat("}") {
                return self.error(start, MESSAGE);
            }
        }
        if n == 0 {
            return self.error(start, "reference to a group that does not exist");
        }
        Ok(Escape::Backref(n))
    }

    /// An escape outside a class.
    fn escape_item(&mut self, start: usize) -> Result<(Option<Node>, bool)> {
        let letter = match self.escape(start, false)? {
            Escape::Literal(v) => {
                let c = char::from_u32(v).unwrap_or('\u{FFFD}');
                return Ok((Some(self.literal(c, self.span_from(start))), true));
            }
            Escape::Backref(n) => {
                return Ok((Some(self.backref(GroupRef::Number(n), start)), true));
            }
            Escape::NamedBackref => 'k',
            Escape::Letter(c) => c,
        };
        let word = self.word();
        let assertion = match letter {
            'A' => Some(Assertion::TextStart),
            'z' => Some(Assertion::TextEnd),
            'Z' => Some(Assertion::TextEndOrFinalNewline),
            'b' => Some(Assertion::WordBoundary { word }),
            'B' => Some(Assertion::NotWordBoundary { word }),
            _ => None,
        };
        if let Some(a) = assertion {
            return Ok((
                Some(Node::new(NodeKind::Assert(a), self.span_from(start))),
                false,
            ));
        }
        if let Some(set) = self.category(letter) {
            let f = &self.flags;
            let property = match letter.to_ascii_lowercase() {
                'd' if !f.ascii_d => Some(Property::Particular("nd")),
                's' if !f.ascii_s => Some(Property::Space),
                'w' if !f.ascii_w => Some(Property::Word),
                _ => None,
            };
            let item = match (letter, property) {
                ('N', _) => Item::Type('.'),
                (_, Some(p)) => Item::Property(p, letter.is_ascii_uppercase()),
                (_, None) => Item::Type(letter),
            };
            self.items.insert(start, item);
            return Ok((
                Some(Node::new(NodeKind::Class(set), self.span_from(start))),
                true,
            ));
        }
        let placeholder = |p: &Self| Some(Node::new(NodeKind::Empty, p.span_from(start)));
        match letter {
            'p' | 'P' => {
                let (set, item) = self.property(letter == 'P', start)?;
                self.items.insert(start, item);
                Ok((
                    Some(Node::new(NodeKind::Class(set), self.span_from(start))),
                    true,
                ))
            }
            'R' => {
                self.items.insert(start, Item::Type('R'));
                Ok((Some(line_ending(self.span_from(start))), true))
            }
            'X' => {
                self.unsupported(start, "\\X (extended grapheme clusters)");
                let no_length = NodeKind::Backref(0, BackrefCase::Exact);
                Ok((Some(Node::new(no_length, self.span_from(start))), true))
            }
            'G' => {
                self.unsupported(start, "\\G (the start of this match attempt)");
                Ok((placeholder(self), false))
            }
            'K' => {
                if self.look_depth > 0 {
                    return self.error(start, "\\K is not allowed in look-arounds");
                }
                self.unsupported(start, "\\K (moves the start of the match)");
                Ok((placeholder(self), false))
            }
            // `\k` and `\g`, before a name in quotes, angle brackets or braces.
            _ => {
                let terminator = match self.bump() {
                    Some('<') => '>',
                    Some('\'') => '\'',
                    Some('{') => '}',
                    _ => return self.error(start, "a group name must follow \\k"),
                };
                if letter == 'g' {
                    let target = match self.group_number()? {
                        Some(n) if !self.eat(terminator.encode_utf8(&mut [0; 4])) => {
                            return self.error(start, format!("malformed subroutine call to {n}"));
                        }
                        Some(n) => GroupRef::Number(n),
                        None => GroupRef::Name(self.name(terminator)?),
                    };
                    return Ok((self.subroutine_call(target, start), true));
                }
                let name = self.name(terminator)?;
                Ok((Some(self.backref(GroupRef::Name(name), start)), true))
            }
        }
    }

    fn backref(&mut self, target: GroupRef, start: usize) -> Node {
        let case = if self.flags.i {
            BackrefCase::Pcre2
        } else {
            BackrefCase::Exact
        };
        let group = self.reference(target, start);
        Node::new(NodeKind::Backref(group, case), self.span_from(start))
    }

    /// Notes a reference to be resolved at the end, and returns what stands for it until then.
    fn reference(&mut self, target: GroupRef, start: usize) -> u32 {
        self.refs.push((target, self.span_from(start)));
        UNRESOLVED + self.refs.len() as u32 - 1
    }

    fn subroutine_call(&mut self, target: GroupRef, start: usize) -> Option<Node> {
        self.unsupported(start, "recursion and subroutine calls");
        self.calls.insert(start);
        let group = self.reference(target, start);
        let kind = NodeKind::Backref(group, BackrefCase::Exact);
        Some(Node::new(kind, self.span_from(start)))
    }

    /// The number of the group for each entry of `refs`; 0 for the whole pattern.
    fn resolve_references(&mut self) -> Result<Vec<u32>> {
        let mut targets = Vec::with_capacity(self.refs.len());
        for (target, span) in std::mem::take(&mut self.refs) {
            let missing = || Error::syntax(span, "reference to a group that does not exist");
            let exists = |n: &u32| *n as usize <= self.captures.len();
            let (number, name) = match target {
                GroupRef::Number(n) => (Some(n), None),
                GroupRef::Name(name) => (None, Some(name)),
                GroupRef::Recursion(name) if self.names.iter().any(|n| n.name == name) => {
                    (None, Some(name))
                }
                GroupRef::Recursion(name) => {
                    self.deferred
                        .get_or_insert(Error::unsupported(span, ON_RECURSION));
                    let digits = &name[1..];
                    let number = if digits.is_empty() {
                        Some(0)
                    } else {
                        digits.parse().ok()
                    };
                    (number, None)
                }
            };
            if let Some(name) = name {
                let found = self
                    .names
                    .iter()
                    .find(|n| n.name == name)
                    .ok_or_else(missing)?;
                if found.dup {
                    self.deferred.get_or_insert(Error::unsupported(
                        span,
                        "references to a name that several groups share",
                    ));
                }
                // A call goes to the first group; a back-reference has no one group.
                let several = found.dup && !self.calls.contains(&span.start);
                targets.push(if several { 0 } else { found.group });
            } else {
                targets.push(number.filter(exists).ok_or_else(missing)?);
            }
        }
        Ok(targets)
    }

    /// `get_ucp`, after `\p` or `\P`.
    fn property(&mut self, negated: bool, start: usize) -> Result<(CharSet, Item)> {
        const MALFORMED: &str = "malformed \\P or \\p sequence";
        let mut negated = negated;
        let mut name = String::new();
        if self.eat("{") {
            negated ^= self.eat("^");
            loop {
                match self.bump() {
                    Some('}') => break,
                    Some(' ' | '\t'..='\r' | '_' | '-') => {}
                    Some(c) if c.is_ascii() && c != '\0' && name.len() < 48 => {
                        name.push(c.to_ascii_lowercase());
                    }
                    _ => return self.error(start, MALFORMED),
                }
            }
        } else {
            match self.bump() {
                Some(c) if c.is_ascii_alphabetic() => name.push(c.to_ascii_lowercase()),
                _ => return self.error(start, MALFORMED),
            }
        }
        type Entry = (&'static str, &'static [(u32, u32)]);
        let find = |table: &'static [Entry], name: &str| table.iter().find(|(n, _)| *n == name);
        let found = match name.split_once([':', '=']) {
            None => find(t::PROPERTIES, &name),
            Some(("bidiclass" | "bc", v)) => find(t::PROPERTIES, &format!("bidi{v}")),
            Some(("script" | "sc", v)) => find(t::SCRIPTS, v),
            Some(("scriptextensions" | "scx", v)) => {
                find(t::SCRIPTS, v).and_then(|_| find(t::PROPERTIES, v))
            }
            Some(_) => None,
        };
        let Some(&(name, ranges)) = found else {
            return self.error(start, "unknown property after \\P or \\p");
        };
        let set = CharSet::from_ranges(ranges.iter().copied());
        let property = match name {
            "any" if !negated => Item::Type('*'),
            _ => Item::Property(Property::new(name), negated),
        };
        Ok((if negated { set.complement() } else { set }, property))
    }

    // ------------------------------------------------------------------ classes

    /// `check_posix_syntax`, with the position at the `:`, `.` or `=`: the length of the text
    /// before the same character and `]`.
    fn posix_syntax(&self) -> Option<usize> {
        let bytes = self.rest().as_bytes();
        let terminator = *bytes.first()?;
        if !matches!(terminator, b':' | b'.' | b'=') {
            return None;
        }
        let mut i = 1;
        while i + 1 < bytes.len() {
            match (bytes[i], bytes[i + 1]) {
                (b'\\', b']' | b'\\') => i += 1,
                (b'[', next) if next == terminator => return None,
                (b']', _) => return None,
                (c, b']') if c == terminator => return Some(i - 1),
                _ => {}
            }
            i += 1;
        }
        None
    }

    /// After `[`.
    fn class(&mut self, start: usize) -> Result<(Option<Node>, bool)> {
        let word = WordSet::Pcre2;
        for (text, edge) in [
            ("[:<:]]", Assertion::WordStart { word }),
            ("[:>:]]", Assertion::WordEnd { word }),
        ] {
            if self.eat(text) {
                if self.flags.ascii_w {
                    self.unsupported(start, "[[:<:]] and [[:>:]] with ASCII word characters");
                }
                return Ok((
                    Some(Node::new(NodeKind::Assert(edge), self.span_from(start))),
                    true,
                ));
            }
        }
        if self.posix_syntax().is_some() {
            return self.error(
                start,
                "POSIX named classes are supported only within a class",
            );
        }
        let mut negated = false;
        loop {
            let skipped = self.eat("\\E")
                || self.eat("\\Q\\E")
                || (self.flags.xx && (self.eat(" ") || self.eat("\t")));
            if !skipped && (negated || !self.eat("^")) {
                break;
            }
            negated |= !skipped;
        }
        let set = self.class_items(start)?.finish(negated);
        Ok((
            Some(Node::new(NodeKind::Class(set), self.span_from(start))),
            true,
        ))
    }

    /// The items of a class and the `]`.
    fn class_items(&mut self, start: usize) -> Result<ClassSet> {
        const BAD_RANGE: &str = "invalid range in character class";
        enum Range {
            No,
            /// A character that can start a range.
            From(char),
            /// The same, and a hyphen.
            Open(char),
        }
        let mut set = ClassSet::default();
        let mut range = Range::No;
        let mut quoted = false;
        let mut first = true;
        loop {
            let at = self.pos;
            let Some(c) = self.bump() else {
                return self.error(start, "missing terminating ] for character class");
            };
            if c == ']' && !quoted && !first {
                break;
            }
            first = false;
            if quoted && c == '\\' && self.eat("E") {
                quoted = false;
                continue;
            }
            if !quoted && self.flags.xx && (c == ' ' || c == '\t') {
                continue;
            }
            // Either a character, or an item that cannot be part of a range.
            let mut character = c;
            let mut separate = false;
            if quoted {
            } else if c == '['
                && self.rest().len() >= 3
                && let Some(len) = self.posix_syntax()
            {
                if matches!(range, Range::Open(_)) {
                    return self.error(at, BAD_RANGE);
                }
                let text = &self.rest()[1..=len];
                if self.byte(0) != Some(b':') {
                    return self.error(at, "POSIX collating elements are not supported");
                }
                let name = text.strip_prefix('^').unwrap_or(text);
                if !t::POSIX.iter().any(|(n, _)| *n == name) {
                    return self.error(at, "unknown POSIX class name");
                }
                self.pos += len + 3;
                self.add_posix(&mut set, name, name.len() < text.len());
                separate = true;
            } else if c == '-'
                && let Range::From(from) = range
            {
                range = Range::Open(from);
                continue;
            } else if c == '\\' {
                match self.escape(at, true)? {
                    Escape::Literal(v) => character = char::from_u32(v).unwrap_or('\u{FFFD}'),
                    Escape::Letter('b') => character = '\x08',
                    Escape::Letter('Q') => {
                        quoted = true;
                        continue;
                    }
                    Escape::Letter('E') => continue,
                    Escape::Letter(letter) => {
                        let is_set = matches!(
                            letter.to_ascii_lowercase(),
                            'd' | 's' | 'w' | 'h' | 'v' | 'p'
                        );
                        if !is_set {
                            return self.error(at, format!("\\{letter} is not allowed in a class"));
                        }
                        if matches!(range, Range::Open(_)) {
                            return self.error(at, BAD_RANGE);
                        }
                        self.add_escape(&mut set, letter, at)?;
                        separate = true;
                    }
                    Escape::Backref(_) | Escape::NamedBackref => {
                        return self.error(at, "references are not allowed in a class");
                    }
                }
            }
            if separate {
                // A hyphen after such an item is an error, unless it ends the class.
                if self.byte(0) == Some(b'-') && self.byte(1).is_some_and(|b| b != b']') {
                    return self.error(at, BAD_RANGE);
                }
                range = Range::No;
            } else if let Range::Open(from) = range {
                if from > character {
                    return self.error(at, "range out of order in character class");
                }
                set.add(&self.fold(CharSet::range(from, character)));
                range = Range::No;
            } else {
                set.add(&self.fold(CharSet::single(character)));
                range = Range::From(character);
            }
        }
        if matches!(range, Range::Open(_)) {
            set.add(&self.fold(CharSet::single('-')));
        }
        Ok(set)
    }

    fn add_escape(&mut self, set: &mut ClassSet, letter: char, start: usize) -> Result<()> {
        let f = &self.flags;
        if matches!(letter, 'p' | 'P') {
            let (property, _) = self.property(letter == 'P', start)?;
            set.add_extended(&property);
            return Ok(());
        }
        let ascii = match letter {
            'd' | 'D' => f.ascii_d,
            's' | 'S' => f.ascii_s,
            'w' | 'W' => f.ascii_w,
            _ => false,
        };
        let chars = self.category(letter).unwrap_or_default();
        if ascii {
            set.add_ascii(&chars, letter.is_ascii_uppercase());
        } else {
            set.add_extended(&chars);
        }
        Ok(())
    }

    /// `[:name:]` or `[:^name:]`.
    fn add_posix(&self, set: &mut ClassSet, name: &str, negated: bool) {
        let f = &self.flags;
        let ascii = f.ascii_posix || (f.ascii_digit && matches!(name, "digit" | "xdigit"));
        if ascii || name == "ascii" {
            // Without properties to tell them apart, the cases are one class.
            let name = match name {
                "lower" | "upper" if f.i => "alpha",
                name => name,
            };
            let chars = ascii_class(name);
            let chars = if negated { chars.complement() } else { chars };
            set.add_posix_bits(&chars, negated, !ascii);
            return;
        }
        let ranges = t::POSIX
            .iter()
            .find(|(n, _)| *n == name)
            .map_or(&[][..], |(_, r)| *r);
        let chars = CharSet::from_ranges(ranges.iter().copied());
        set.add_extended(&if negated { chars.complement() } else { chars });
    }

    // ------------------------------------------------------------------ groups

    fn enter(&mut self, start: usize) -> Result<()> {
        self.depth += 1;
        if self.depth > NEST_LIMIT {
            return self.error(start, "parentheses are too deeply nested");
        }
        Ok(())
    }

    /// Alternatives and the `)`, in parentheses of the kind `wrap`. The flags end with them.
    fn group(&mut self, start: usize, wrap: Wrap, flags: Flags) -> Result<Node> {
        self.enter(start)?;
        let saved = std::mem::replace(&mut self.flags, flags);
        let is_look = matches!(wrap, Wrap::Look { .. });
        self.look_depth += u32::from(is_look);
        let sub = Box::new(self.alternatives(false)?);
        self.look_depth -= u32::from(is_look);
        self.flags = saved;
        self.depth -= 1;
        self.close(start)?;
        let group = |sub, capture, atomic| {
            NodeKind::Group(Group {
                sub,
                capture,
                atomic,
            })
        };
        let kind = match wrap {
            Wrap::Capture(index, name) => group(sub, Some(Capture { index, name }), false),
            Wrap::Plain => group(sub, None, false),
            Wrap::Atomic => group(sub, None, true),
            Wrap::Look { behind, negated } => look(sub, behind, negated),
        };
        Ok(Node::new(kind, self.span_from(start)))
    }

    fn close(&mut self, start: usize) -> Result<()> {
        if self.eat(")") {
            Ok(())
        } else {
            Err(Error::syntax(
                Span::new(start, start + 1),
                "missing closing parenthesis",
            ))
        }
    }

    /// Takes the next group number.
    fn new_group(&mut self, name: Option<&str>, start: usize) -> Result<u32> {
        if self.group == MAX_GROUP {
            return self.error(start, "too many capturing groups");
        }
        self.group += 1;
        let number = self.group;
        let index = number as usize - 1;
        if index == self.captures.len() {
            self.captures.push(None);
        }
        if let Some(name) = name {
            let mut dup = false;
            for n in &mut self.names {
                if n.name == name {
                    if n.group == number {
                        return Ok(number);
                    }
                    if !self.flags.dup_names {
                        return self.error(start, format!("two groups are named {name}"));
                    }
                    n.dup = true;
                    dup = true;
                } else if n.group == number {
                    return self.error(start, "groups with one number must have one name");
                }
            }
            self.names.push(Name {
                name: name.to_string(),
                group: number,
                dup,
            });
            self.captures[index] = Some(name.to_string());
        }
        Ok(number)
    }

    fn named_group(&mut self, start: usize, terminator: char) -> Result<(Option<Node>, bool)> {
        let name = self.name(terminator)?;
        let index = self.new_group(Some(&name), start)?;
        let node = self.group(start, Wrap::Capture(index, Some(name)), self.flags)?;
        Ok((Some(node), true))
    }

    /// After `(`.
    fn parenthesis(&mut self, start: usize) -> Result<(Option<Node>, bool)> {
        let flags = self.flags;
        if self.peek() == Some('*') {
            return self.star_group(start);
        }
        if !self.eat("?") {
            let wrap = if flags.no_capture {
                Wrap::Plain
            } else {
                Wrap::Capture(self.new_group(None, start)?, None)
            };
            return Ok((Some(self.group(start, wrap, flags)?), true));
        }
        if self.peek().is_none() {
            return self.error(start, "missing closing parenthesis");
        }
        for (text, behind, negated) in [
            ("=", false, false),
            ("!", false, true),
            ("<=", true, false),
            ("<!", true, true),
        ] {
            if self.eat(text) {
                let node = self.group(start, Wrap::Look { behind, negated }, flags)?;
                return Ok((Some(node), true));
            }
        }
        for (text, behind) in [("*", false), ("<*", true)] {
            if self.eat(text) {
                return self.non_atomic_look(start, behind);
            }
        }
        if self.eat("|") {
            self.branch_reset = true;
            self.enter(start)?;
            let sub = Box::new(self.alternatives(true)?);
            self.flags = flags;
            self.depth -= 1;
            self.close(start)?;
            let kind = NodeKind::Group(Group {
                sub,
                capture: None,
                atomic: false,
            });
            return Ok((Some(Node::new(kind, self.span_from(start))), true));
        }
        if self.eat(">") {
            return Ok((Some(self.group(start, Wrap::Atomic, flags)?), true));
        }
        if self.eat("(") {
            return self.conditional(start);
        }
        if self.eat("P<") || self.eat("<") {
            return self.named_group(start, '>');
        }
        if self.eat("'") {
            return self.named_group(start, '\'');
        }
        if self.eat("P=") {
            let name = self.name(')')?;
            return Ok((Some(self.backref(GroupRef::Name(name), start)), true));
        }
        if self.eat("P>") || self.eat("&") {
            let name = self.name(')')?;
            return Ok((self.subroutine_call(GroupRef::Name(name), start), true));
        }
        if self.eat("P") {
            return self.error(start, "unrecognized character after (?P");
        }
        if self.eat("R") {
            if !self.eat(")") {
                return self.error(start, "(?R must be followed by a closing parenthesis");
            }
            return Ok((self.subroutine_call(GroupRef::Number(0), start), true));
        }
        if self.eat("C") {
            self.callout(start)?;
            return Ok((None, false));
        }
        let digit_after_sign = self.byte(1).is_some_and(|b| b.is_ascii_digit());
        match self.peek() {
            Some('0'..='9') => {}
            Some('+' | '-') if digit_after_sign => {}
            Some('+') => return self.error(start, "digit expected after (?+"),
            _ => return self.flag_group(start),
        }
        let Some(n) = self.group_number()? else {
            return self.error(start, "group number expected");
        };
        self.close(start)?;
        Ok((self.subroutine_call(GroupRef::Number(n), start), true))
    }

    /// `(?flags)`, which holds up to the end of the enclosing group, or `(?flags:...)`.
    fn flag_group(&mut self, start: usize) -> Result<(Option<Node>, bool)> {
        let mut flags = self.flags;
        let mut hyphen_allowed = true;
        if self.eat("^") {
            hyphen_allowed = false;
            flags = Flags {
                i: false,
                m: false,
                s: false,
                x: false,
                xx: false,
                no_capture: false,
                restrict: false,
                ..flags
            };
        }
        // Switching off comes last: `(?i-i)` is off.
        let mut on: Vec<fn(&mut Flags, bool)> = Vec::new();
        let mut off: Vec<fn(&mut Flags, bool)> = Vec::new();
        let mut negative = false;
        loop {
            let at = self.pos;
            let Some(c) = self.bump() else {
                return self.error(start, "missing closing parenthesis");
            };
            let set: fn(&mut Flags, bool) = match c {
                ')' | ':' => {
                    on.iter().for_each(|set| set(&mut flags, true));
                    off.iter().for_each(|set| set(&mut flags, false));
                    if c == ')' {
                        self.flags = flags;
                        return Ok((None, false));
                    }
                    return Ok((Some(self.group(start, Wrap::Plain, flags)?), true));
                }
                '-' if hyphen_allowed => {
                    hyphen_allowed = false;
                    negative = true;
                    continue;
                }
                '-' => return self.error(at, "invalid hyphen in option setting"),
                'a' if self.eat("D") => |f, v| f.ascii_d = v,
                'a' if self.eat("S") => |f, v| f.ascii_s = v,
                'a' if self.eat("W") => |f, v| f.ascii_w = v,
                'a' if self.eat("T") => |f, v| f.ascii_digit = v,
                'a' if self.eat("P") => |f, v| (f.ascii_posix, f.ascii_digit) = (v, v),
                'a' => |f, v| {
                    (f.ascii_d, f.ascii_s, f.ascii_w) = (v, v, v);
                    (f.ascii_posix, f.ascii_digit) = (v, v);
                },
                'J' => |f, v| f.dup_names = v,
                'U' => |f, v| f.ungreedy = v,
                'i' => |f, v| f.i = v,
                'm' => |f, v| f.m = v,
                'n' => |f, v| f.no_capture = v,
                'r' => |f, v| f.restrict = v,
                's' => |f, v| f.s = v,
                'x' if self.eat("x") => |f, v| (f.x, f.xx) = (v, v),
                'x' => {
                    // `(?x)` ends an earlier `(?xx)`, but not one in the same parentheses.
                    let set: fn(&mut Flags, bool) = |f, v| (f.x, f.xx) = (v, false);
                    if negative { &mut off } else { &mut on }.insert(0, set);
                    continue;
                }
                _ => return self.error(at, "unrecognized character after (? or (?-"),
            };
            if negative { &mut off } else { &mut on }.push(set);
        }
    }

    /// A non-atomic look-around differs from the usual one only in what its groups hold.
    fn non_atomic_look(&mut self, start: usize, behind: bool) -> Result<(Option<Node>, bool)> {
        let groups = self.group;
        let negated = false;
        let node = self.group(start, Wrap::Look { behind, negated }, self.flags)?;
        if self.group > groups {
            self.unsupported(start, "non-atomic look-around with a group in it");
        }
        Ok((Some(node), true))
    }

    /// `(*name:...)` and the verbs; the position is at the `*`.
    fn star_group(&mut self, start: usize) -> Result<(Option<Node>, bool)> {
        self.pos += 1;
        let name = self.eat_while(|c| c.is_ascii_alphanumeric() || c == '_');
        if !name.starts_with(|c: char| c.is_ascii_lowercase()) {
            return self.verb(name, start);
        }
        if !self.eat(":") {
            return self.error(start, "(*alpha_assertion) not recognized");
        }
        let (behind, negated) = match name {
            "pla" | "positive_lookahead" => (false, false),
            "plb" | "positive_lookbehind" => (true, false),
            "nla" | "negative_lookahead" => (false, true),
            "nlb" | "negative_lookbehind" => (true, true),
            "napla" | "non_atomic_positive_lookahead" => return self.non_atomic_look(start, false),
            "naplb" | "non_atomic_positive_lookbehind" => return self.non_atomic_look(start, true),
            "atomic" => return Ok((Some(self.group(start, Wrap::Atomic, self.flags)?), true)),
            "sr" | "script_run" | "asr" | "atomic_script_run" => {
                let node = self.group(start, Wrap::Plain, self.flags)?;
                self.unsupported(start, "script runs");
                return Ok((Some(node), true));
            }
            _ => return self.error(start, "(*alpha_assertion) not recognized"),
        };
        let node = self.group(start, Wrap::Look { behind, negated }, self.flags)?;
        Ok((Some(node), true))
    }

    /// `(*VERB)` or `(*VERB:argument)`, after the name.
    fn verb(&mut self, name: &str, start: usize) -> Result<(Option<Node>, bool)> {
        let known = [
            "", "MARK", "ACCEPT", "F", "FAIL", "COMMIT", "PRUNE", "SKIP", "THEN",
        ];
        if !known.contains(&name) || !matches!(self.peek(), Some(':' | ')')) {
            return self.error(start, "(*VERB) not recognized or malformed");
        }
        let argument = if self.eat(":") {
            self.eat_while(|c| c != ')')
        } else {
            ""
        };
        if argument.len() > MAX_MARK {
            return self.error(
                start,
                "name is too long in (*MARK), (*PRUNE), (*SKIP), or (*THEN)",
            );
        }
        if !self.eat(")") {
            return self.error(start, "(*VERB) not recognized or malformed");
        }
        let span = self.span_from(start);
        match name {
            "" | "MARK" if argument.is_empty() => {
                self.error(start, "(*MARK) must have an argument")
            }
            // A mark only gives a name to a place for `(*SKIP)`.
            "" | "MARK" => Ok((None, false)),
            "F" | "FAIL" => {
                let nothing = Box::new(Node::new(NodeKind::Empty, span));
                Ok((Some(Node::new(look(nothing, false, true), span)), false))
            }
            _ => {
                self.unsupported(start, &format!("the verb (*{name})"));
                Ok((Some(Node::new(NodeKind::Empty, span)), name == "ACCEPT"))
            }
        }
    }

    /// After `(?C`. PHP sets no function to call, so a callout does nothing.
    fn callout(&mut self, start: usize) -> Result<()> {
        match self.peek() {
            Some(')' | '0'..='9') => {
                self.number(255)?;
            }
            Some(open @ ('`' | '\'' | '"' | '^' | '%' | '#' | '$' | '{')) => {
                self.pos += 1;
                let end = if open == '{' { '}' } else { open };
                loop {
                    match self.bump() {
                        None => {
                            return self.error(start, "missing terminating delimiter for callout");
                        }
                        Some(c) if c == end && self.peek() == Some(end) => self.pos += 1,
                        Some(c) if c == end => break,
                        Some(_) => {}
                    }
                }
            }
            _ => return self.error(start, "unrecognized string delimiter follows (?C"),
        }
        if !self.eat(")") {
            return self.error(start, "closing parenthesis for (?C expected");
        }
        Ok(())
    }

    /// After `(?(`.
    fn conditional(&mut self, start: usize) -> Result<(Option<Node>, bool)> {
        enum Condition {
            /// Is this group set? An index into `refs`.
            Group(u32),
            Assertion(Node),
            Define,
            /// Not analysed.
            Other,
        }
        let flags = self.flags;
        self.enter(start)?;
        let condition = match self.peek() {
            None => return self.error(start, "missing closing parenthesis"),
            Some('?' | '*') => {
                self.pos -= 1;
                Condition::Assertion(self.condition_assertion(start)?)
            }
            Some(_) => {
                let condition = if let Some(n) = self.group_number()? {
                    if n == 0 {
                        return self.error(start, "reference to a group that does not exist");
                    }
                    Condition::Group(self.reference(GroupRef::Number(n), start))
                } else if self.is_version_condition() {
                    self.version_condition(start)?;
                    self.unsupported(start, "conditions on the version of PCRE2");
                    Condition::Other
                } else if self.eat("R&") {
                    let name = self.name(')')?;
                    self.pos -= 1;
                    self.reference(GroupRef::Name(name), start);
                    self.unsupported(start, ON_RECURSION);
                    Condition::Other
                } else if self.eat("<") {
                    let name = self.name('>')?;
                    Condition::Group(self.reference(GroupRef::Name(name), start))
                } else if self.eat("'") {
                    let name = self.name('\'')?;
                    Condition::Group(self.reference(GroupRef::Name(name), start))
                } else {
                    let name = self.name(')')?;
                    self.pos -= 1;
                    let recursion = name
                        .strip_prefix('R')
                        .is_some_and(|digits| digits.bytes().all(|b| b.is_ascii_digit()));
                    if name == "DEFINE" {
                        Condition::Define
                    } else if recursion {
                        Condition::Group(self.reference(GroupRef::Recursion(name), start))
                    } else {
                        Condition::Group(self.reference(GroupRef::Name(name), start))
                    }
                };
                if !self.eat(")") {
                    return self.error(start, "missing closing parenthesis for condition");
                }
                condition
            }
        };
        let body = self.pos;
        let yes = self.sequence()?;
        let no = if self.eat("|") {
            Some(self.sequence()?)
        } else {
            None
        };
        if self.peek() == Some('|') {
            return self.error(start, "conditional group contains more than two branches");
        }
        let body = self.span_from(body);
        self.flags = flags;
        self.depth -= 1;
        self.close(start)?;
        if no.is_none() && self.look_depth > 0 && matches!(condition, Condition::Assertion(_)) {
            self.unsupported(start, ONE_BRANCH);
        }
        let span = self.span_from(start);
        let sequence =
            |first: Node, then: Node| Node::new(NodeKind::Concat(vec![first, then]), body);
        let kind = match condition {
            Condition::Group(group) => NodeKind::Conditional(Conditional {
                group,
                yes: Box::new(yes),
                no: no.map(Box::new),
            }),
            // `(?(?=a)b|c)` is `(?=a)b|(?!a)c`: the assertion holds in one of the two only.
            Condition::Assertion(assertion) => {
                let opposite = match &assertion.kind {
                    NodeKind::Look(l) => {
                        Node::new(look(l.sub.clone(), l.behind, !l.negated), assertion.span)
                    }
                    _ => assertion.clone(),
                };
                self.items.insert(start, Item::Condition);
                let no = no.unwrap_or(Node::new(NodeKind::Empty, body));
                let either = vec![sequence(assertion, yes), sequence(opposite, no)];
                NodeKind::Group(Group {
                    sub: Box::new(Node::new(NodeKind::Alt(either), body)),
                    capture: None,
                    atomic: false,
                })
            }
            Condition::Define => {
                if no.is_some() {
                    return self.error(start, "DEFINE group contains more than one branch");
                }
                self.unreachable.push(yes);
                NodeKind::Empty
            }
            Condition::Other => {
                self.unreachable.push(yes);
                self.unreachable.extend(no);
                NodeKind::Empty
            }
        };
        Ok((Some(Node::new(kind, span)), true))
    }

    /// The assertion of a condition, from its parenthesis. A callout may stand before it.
    fn condition_assertion(&mut self, start: usize) -> Result<Node> {
        const EXPECTED: &str = "assertion expected after (?( or (?(?C)";
        if self.eat("(?C") {
            self.callout(start)?;
            self.skip_ignored()?;
        }
        let at = self.pos;
        let rest = self.rest();
        let is_assertion = ["(?=", "(?!", "(?<=", "(?<!"]
            .iter()
            .any(|s| rest.starts_with(s))
            || (rest.starts_with("(*") && self.byte(2).is_some_and(|b| b.is_ascii_lowercase()));
        if !is_assertion {
            return self.error(at, EXPECTED);
        }
        if self.in_condition {
            self.unsupported(
                at,
                "a condition with an assertion inside the assertion of another",
            );
        }
        let outer = std::mem::replace(&mut self.in_condition, true);
        self.pos += 1;
        let (node, _) = self.parenthesis(at)?;
        self.in_condition = outer;
        let non_atomic = rest.starts_with("(*na") || rest.starts_with("(*non_");
        match node {
            Some(n) if matches!(n.kind, NodeKind::Look(_)) && !non_atomic => Ok(n),
            _ => self.error(at, EXPECTED),
        }
    }

    fn is_version_condition(&self) -> bool {
        self.rest().len() >= 10 && self.rest().starts_with("VERSION") && self.byte(7) != Some(b')')
    }

    /// `VERSION>=10.4` or `VERSION=10`.
    fn version_condition(&mut self, start: usize) -> Result<()> {
        self.pos += "VERSION".len();
        self.eat(">");
        let equals = self.eat("=");
        let major = self.eat_while(|c| c.is_ascii_digit());
        let mut valid = equals && major.parse::<u32>().is_ok_and(|n| n <= 1000);
        if self.eat(".") {
            let minor = self.eat_while(|c| c.is_ascii_digit());
            valid &= matches!(minor.len(), 1 | 2);
        }
        if valid && self.peek() == Some(')') {
            Ok(())
        } else {
            self.error(
                start,
                "syntax error or number too big in (?(VERSION condition",
            )
        }
    }
}

fn not_newline() -> CharSet {
    CharSet::single('\n').complement()
}

/// The ASCII members of a class, as PCRE2 has them without Unicode properties.
fn ascii_class(name: &str) -> CharSet {
    unicode::posix_class(name).unwrap_or_default()
}

fn look(sub: Box<Node>, behind: bool, negated: bool) -> NodeKind {
    NodeKind::Look(Look {
        sub,
        behind,
        negated,
        window: None,
        window_empty: false,
        units: false,
    })
}

/// `\R`: `(?>\r\n|[\n\x{b}\f\r\x{85}\x{2028}\x{2029}])`.
fn line_ending(span: Span) -> Node {
    let node = |kind| Node::new(kind, span);
    let literal = |c| node(NodeKind::Literal(c));
    let pair = node(NodeKind::Concat(vec![literal('\r'), literal('\n')]));
    let one = node(NodeKind::Class(VERTICAL.get().clone()));
    node(NodeKind::Group(Group {
        sub: Box::new(node(NodeKind::Alt(vec![pair, one]))),
        capture: None,
        atomic: true,
    }))
}

/// A class under construction, as `compile_branch` builds it: a bit map for the characters below
/// U+0100, and a list of the rest. A class made of bits only has one answer for all the rest,
/// and that is not always the expected one: `(?aD)[\D\x{100}]` does not match U+0101.
#[derive(Default)]
struct ClassSet {
    low: CharSet,
    /// `Some` as soon as an item needs the list.
    list: Option<CharSet>,
    /// `should_flip_negation`: the last such item was negative, so all other characters are in.
    others: bool,
    /// `match_all_or_no_wide_chars`: all other characters are in, even if there is a list.
    others_with_list: bool,
}

impl ClassSet {
    fn bits() -> CharSet {
        CharSet::range('\0', '\u{FF}')
    }

    /// Characters given one by one or as a range.
    fn add(&mut self, chars: &CharSet) {
        self.low = self.low.union(&chars.intersect(&Self::bits()));
        let rest = chars.difference(&Self::bits());
        if !rest.is_empty() {
            self.add_extended(&rest);
        }
    }

    /// Properties, and other sets that are stored in the list.
    fn add_extended(&mut self, chars: &CharSet) {
        let list = self.list.get_or_insert_with(CharSet::empty);
        *list = list.union(chars);
    }

    /// `\d` and the like when they are ASCII.
    fn add_ascii(&mut self, chars: &CharSet, negated: bool) {
        self.low = self.low.union(&chars.intersect(&Self::bits()));
        self.others |= negated;
    }

    /// POSIX classes that are ASCII. Unlike the escapes, they forget about earlier items.
    fn add_posix_bits(&mut self, chars: &CharSet, negated: bool, unicode: bool) {
        self.low = self.low.union(&chars.intersect(&Self::bits()));
        self.others = negated;
        self.others_with_list |= negated && unicode;
    }

    fn finish(self, negated: bool) -> CharSet {
        let others = match self.list {
            None => self.others,
            Some(_) => self.others_with_list,
        };
        let mut set = self.low.union(&self.list.unwrap_or_default());
        if others {
            set = set.union(&Self::bits().complement());
        }
        if negated { set.complement() } else { set }
    }
}

/// `check_lookbehinds`: every branch of a look-behind needs a maximum length.
struct Lengths<'a> {
    roots: Vec<&'a Node>,
    /// The first group with each number.
    groups: HashMap<u32, &'a Node>,
    /// Lengths of groups; `None` while they are being computed and when there is no maximum.
    known: HashMap<u32, Option<(u64, u64)>>,
    calls: &'a HashSet<usize>,
    branch_reset: bool,
    visits: u32,
}

/// Why a part has no length: the error, or `None` for "no maximum".
type NoLength = Option<Error>;

impl<'a> Lengths<'a> {
    fn new(root: &'a Node, unreachable: &'a [Node], calls: &'a HashSet<usize>) -> Self {
        let roots: Vec<&Node> = std::iter::once(root).chain(unreachable).collect();
        let mut groups = HashMap::new();
        for r in &roots {
            r.walk(&mut |n| {
                if let NodeKind::Group(Group {
                    capture: Some(c), ..
                }) = &n.kind
                {
                    groups.entry(c.index).or_insert(n);
                }
            });
        }
        Lengths {
            roots,
            groups,
            known: HashMap::new(),
            calls,
            branch_reset: false,
            visits: 0,
        }
    }

    fn check(&mut self, deferred: &mut Option<Error>) -> Result<()> {
        let mut behinds = Vec::new();
        for r in &self.roots {
            r.walk(&mut |n| {
                if let NodeKind::Look(l) = &n.kind
                    && l.behind
                {
                    behinds.push((n.span, &*l.sub));
                }
            });
        }
        for (span, sub) in behinds {
            self.visits = 0;
            let branches = match &sub.kind {
                NodeKind::Alt(xs) => xs.iter().collect(),
                _ => vec![sub],
            };
            let mut variable = false;
            let mut longest = 0;
            for b in branches {
                match self.length(b) {
                    Ok((min, max)) => {
                        variable |= min != max;
                        longest = longest.max(max);
                    }
                    Err(None) => {
                        return Err(Error::syntax(span, "length of look-behind is not limited"));
                    }
                    Err(Some(e)) if e.kind.engine_accepts() => {
                        deferred.get_or_insert(e);
                    }
                    Err(Some(e)) => return Err(e),
                }
            }
            if variable && looks_ahead(sub) {
                deferred.get_or_insert(Error::unsupported(
                    span,
                    "PCRE2 has two answers for a variable-length look-behind that also looks \
                     ahead: its JIT compiler takes the current position for the end of the text",
                ));
            }
            if variable && longest > MAX_VARIABLE_LOOKBEHIND {
                return Err(Error::syntax(
                    span,
                    format!(
                        "a branch of a variable-length look-behind is longer than \
                         {MAX_VARIABLE_LOOKBEHIND} characters"
                    ),
                ));
            }
        }
        Ok(())
    }

    /// The least and the greatest length.
    fn length(&mut self, n: &'a Node) -> std::result::Result<(u64, u64), NoLength> {
        if matches!(n.kind, NodeKind::Group(_) | NodeKind::Alt(_)) {
            self.visits += 1;
        }
        if self.visits > MAX_BRANCH_VISITS {
            return Err(Some(Error::unsupported(
                n.span,
                "a look-behind this complicated (PCRE2 has a limit that is not modelled)",
            )));
        }
        let limit = |(min, max): (u64, u64)| {
            if max > MAX_LOOKBEHIND {
                Err(Some(Error::syntax(n.span, "look-behind is too long")))
            } else {
                Ok((min, max))
            }
        };
        match &n.kind {
            NodeKind::Empty | NodeKind::Assert(_) => Ok((0, 0)),
            NodeKind::Look(l) => self.nested(l),
            NodeKind::Literal(_) | NodeKind::Class(_) => Ok((1, 1)),
            NodeKind::Concat(xs) => {
                let mut sum = (0, 0);
                for x in xs {
                    let (min, max) = self.length(x)?;
                    sum = limit((sum.0 + min, sum.1 + max))?;
                }
                Ok(sum)
            }
            NodeKind::Alt(xs) => {
                let mut all = (u64::MAX, 0);
                for x in xs {
                    let (min, max) = self.length(x)?;
                    all = (all.0.min(min), all.1.max(max));
                }
                Ok(all)
            }
            NodeKind::Group(g) => match &g.capture {
                Some(c) if !self.branch_reset => self.group_length(c.index),
                _ => self.length(&g.sub),
            },
            NodeKind::Repeat(r) => {
                // A look-ahead is skipped with its quantifier; a look-behind is not.
                if let NodeKind::Look(l) = &r.sub.kind
                    && !l.behind
                {
                    return self.nested(l);
                }
                let (min, max) = self.length(&r.sub)?;
                let times = r.max.ok_or(None)?;
                limit((min * u64::from(r.min), max * u64::from(times)))
            }
            NodeKind::Conditional(c) => {
                let yes = self.length(&c.yes)?;
                let Some(no) = &c.no else {
                    return Err(Some(Error::unsupported(n.span, ONE_BRANCH)));
                };
                let no = self.length(no)?;
                Ok((yes.0.min(no.0), yes.1.max(no.1)))
            }
            NodeKind::Backref(group, _) => {
                let is_call = self.calls.contains(&n.span.start);
                let inside = self
                    .groups
                    .get(group)
                    .is_some_and(|g| g.span.start < n.span.start && n.span.end < g.span.end);
                if inside || (self.branch_reset && !is_call) {
                    return Err(None);
                }
                self.group_length(*group)
            }
        }
    }

    /// A look-around has no length, but the look-behinds in it need one. A reference can lead back to
    /// the look-behind it is in: `(a(?<=\2))(\1)`.
    fn nested(&mut self, l: &'a Look) -> std::result::Result<(u64, u64), NoLength> {
        if l.behind {
            self.length(&l.sub)?;
            return Ok((0, 0));
        }
        let mut behinds = Vec::new();
        l.sub.walk(&mut |n| {
            if let NodeKind::Look(l) = &n.kind
                && l.behind
            {
                behinds.push(&*l.sub);
            }
        });
        for sub in behinds {
            self.length(sub)?;
        }
        Ok((0, 0))
    }

    fn group_length(&mut self, group: u32) -> std::result::Result<(u64, u64), NoLength> {
        if let Some(known) = self.known.get(&group) {
            return known.ok_or(None);
        }
        // A group that refers to itself has no maximum.
        self.known.insert(group, None);
        let Some(NodeKind::Group(g)) = self.groups.get(&group).map(|n| &n.kind) else {
            return Err(None);
        };
        let length = self.length(&g.sub)?;
        self.known.insert(group, Some(length));
        Ok(length)
    }
}

/// Why PCRE2 (`is_startline`) tries a pattern at the start of a line only.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum LineStart {
    /// It starts with `^` or `.*`, whichever way it goes.
    Right,
    /// The same, but for the "no" part of a conditional, which PCRE2 does not look at.
    Misjudged,
}

/// `None` if the pattern is tried everywhere. It may say `Some` of a few patterns more than
/// PCRE2: `.*` counts wherever it stands.
fn line_start(n: &Node, items: &HashMap<usize, Item>) -> Option<LineStart> {
    let all = |xs: &[Node]| {
        xs.iter()
            .map(|x| line_start(x, items))
            .try_fold(LineStart::Right, |all, x| x.map(|x| all.max(x)))
    };
    match &n.kind {
        NodeKind::Assert(Assertion::TextStart | Assertion::PcreLineStart) => Some(LineStart::Right),
        NodeKind::Concat(xs) => {
            let first = xs.iter().find(|x| match &x.kind {
                NodeKind::Look(l) => !l.behind && !l.negated,
                NodeKind::Assert(a) => !matches!(
                    a,
                    Assertion::WordBoundary { .. } | Assertion::NotWordBoundary { .. }
                ),
                NodeKind::Empty => false,
                _ => true,
            });
            first.and_then(|x| line_start(x, items))
        }
        NodeKind::Group(g) if items.get(&n.span.start) == Some(&Item::Condition) => {
            let NodeKind::Alt(parts) = &g.sub.kind else {
                return None;
            };
            let [NodeKind::Concat(yes), NodeKind::Concat(no)] =
                [&parts.first()?.kind, &parts.get(1)?.kind]
            else {
                return None;
            };
            let [condition, yes] = yes.as_slice() else {
                return None;
            };
            let NodeKind::Look(l) = &condition.kind else {
                return None;
            };
            let judged = line_start(&l.sub, items)?.max(line_start(yes, items)?);
            let no = no.last().and_then(|no| line_start(no, items));
            Some(judged.max(no.unwrap_or(LineStart::Misjudged)))
        }
        NodeKind::Alt(xs) => all(xs),
        NodeKind::Group(g) => line_start(&g.sub, items),
        NodeKind::Look(l) if !l.behind && !l.negated => line_start(&l.sub, items),
        NodeKind::Repeat(r) => match &r.sub.kind {
            NodeKind::Class(_) if r.min == 0 && r.max.is_none() => Some(LineStart::Right),
            NodeKind::Group(_) if r.min > 0 => line_start(&r.sub, items),
            _ => None,
        },
        _ => None,
    }
}

/// Can a match of `n` depend on what comes after it? Atomic parts take what they can get.
fn looks_ahead(n: &Node) -> bool {
    let mut found = false;
    n.walk(&mut |n| {
        found |= match &n.kind {
            NodeKind::Look(l) => !l.behind,
            NodeKind::Group(g) => g.atomic,
            NodeKind::Repeat(r) => r.possessive,
            NodeKind::Assert(a) => *a != Assertion::TextStart,
            _ => false,
        };
    });
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree(p: &str) -> String {
        match parse(p) {
            Ok(re) => re.root.to_string(),
            Err(e) => format!("{}: {}", e.kind.engine_accepts(), e.message),
        }
    }

    #[test]
    fn quantifiers_stand_apart_from_their_suffix() {
        assert_eq!(tree("a*(?#c)?"), "(rep{0,}? 'a')");
        assert_eq!(tree("(?x)a + + b"), "(cat (rep{1,}+ 'a') 'b')");
        assert_eq!(tree("(?U)a*b*?"), "(cat (rep{0,}? 'a') (rep{0,} 'b'))");
        assert_eq!(tree("a{ 1 , 2 }"), "(rep{1,2} 'a')");
        assert_eq!(tree("a{,}"), "(cat 'a' '{' ',' '}')");
    }

    #[test]
    fn flags_reach_over_alternatives() {
        assert_eq!(
            tree("(a(?i)1|b)c"),
            "(cat (cap1 (alt (cat 'a' '1') [Bb])) 'c')"
        );
    }

    #[test]
    fn branch_reset_numbers_groups_again() {
        assert_eq!(
            tree("(?|(a)|(b)(c))(d)"),
            "(cat (grp (alt (cap1 'a') (cat (cap1 'b') (cap2 'c')))) (cap3 'd'))"
        );
    }

    #[test]
    fn a_condition_with_an_assertion_becomes_two_alternatives() {
        assert_eq!(
            tree("(?(?=a)b|c)"),
            "(grp (alt (cat (ahead 'a') 'b') (cat (not-ahead 'a') 'c')))"
        );
    }

    #[test]
    fn nothing_after_fail_is_kept_but_it_must_be_valid() {
        assert_eq!(tree("a(*F)b|c"), "(alt (cat 'a' (not-ahead ())) 'c')");
        assert_eq!(
            tree("a(*F)(?<=b+)"),
            "false: length of look-behind is not limited"
        );
    }

    #[test]
    fn ascii_classes_forget_wide_characters() {
        let matches = |p: &str, c| match parse(p).unwrap().root.kind {
            NodeKind::Class(s) => s.contains(c),
            _ => panic!("{p} is not a class"),
        };
        assert!(matches(r"(?aD)[\D]", '\u{101}'));
        assert!(!matches(r"(?aD)[\D\x{100}]", '\u{101}'));
        assert!(matches(r"[[:^ascii:]\x{100}]", '\u{101}'));
    }

    /// PCRE2 has two answers for these, or a wrong one (docs/findings.md).
    #[test]
    fn defects_that_are_not_modelled_are_unsupported() {
        use crate::error::ErrorKind;
        let unsupported = |p: &str| match parse(p) {
            Err(e) => e.kind == ErrorKind::Unsupported,
            Ok(_) => false,
        };
        for p in [
            r"(?<=(?:$|a))b",
            r"(?<=x(?>a{1,3}))",
            r"(?<!(?:a(?!b)|cc))",
            r"(?(?=^)^a|b)",
            r"(?(?!^).*x|b)",
        ] {
            assert!(unsupported(p), "{p}");
        }
        for p in [
            r"(?<=$|a)b",
            r"(?<=a|bc)b",
            r"(?(?=^)a|b)",
            r"(?(?=^)^a|^b)",
            r"x(?(?=^)^a|b)",
        ] {
            assert!(!unsupported(p), "{p}");
        }
    }
}
