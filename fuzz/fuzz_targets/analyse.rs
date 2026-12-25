//! The analyses stop with an answer or an error within their budget, and what a translation prints
//! parses in the target. The first three bytes choose
//! two flavours and the operation.
#![no_main]

use libfuzzer_sys::fuzz_target;
use refract_core::{Budget, Flavor, Op, equiv, lens, parse, redos, testgen, translate};
use std::time::Duration;

fuzz_target!(|data: &[u8]| {
    let [a, b, op, rest @ ..] = data else { return };
    let Ok(pattern) = std::str::from_utf8(rest) else { return };
    let flavours: Vec<Flavor> = Flavor::ALL.into_iter().filter(|f| f.is_implemented()).collect();
    let (a, b) = (flavours[*a as usize % flavours.len()], flavours[*b as usize % flavours.len()]);
    let op = if op % 2 == 0 { Op::FullMatch } else { Op::Search };
    let Ok(source) = parse(a, pattern) else { return };

    let budget = || {
        let mut b = Budget::small();
        b.time_limit = Some(Duration::from_millis(250));
        b.start()
    };
    let _ = redos::analyse(&source, op, &budget());
    let _ = lens::tree(&source);
    let _ = lens::nfa(&source, op, "aa0", &budget());
    let _ = testgen::sample(&source, op, 3, &budget());
    if let Ok(translate::Outcome::PrinterBug { text, error }) = translate::translate(&source, b, &budget()) {
        panic!("{a}:{pattern:?} -> {b}: printed {text:?} does not parse: {error}");
    }
    if let Ok(other) = parse(b, pattern) {
        let _ = equiv::compare(&source, &other, op, &budget());
        let _ = lens::product(&source, &other, op, None, &budget());
    }
});
