//! No parser may panic, hang or blow up memory on any input, and an error must point into the
//! pattern. The first byte chooses the flavour.
#![no_main]

use libfuzzer_sys::fuzz_target;
use refract_core::{Flavor, parse};

fuzz_target!(|data: &[u8]| {
    let Some((&first, rest)) = data.split_first() else { return };
    let Ok(pattern) = std::str::from_utf8(rest) else { return };
    let flavours: Vec<Flavor> = Flavor::ALL.into_iter().filter(|f| f.is_implemented()).collect();
    match parse(flavours[first as usize % flavours.len()], pattern) {
        Ok(re) => {
            // Exercise the printers too.
            let _ = re.root.to_string();
            let _ = re.root.pretty();
        }
        Err(e) => {
            let _ = e.to_string();
            assert!(pattern.get(e.span.start..e.span.end).is_some(), "{:?} is not in {pattern:?}", e.span);
        }
    }
});
