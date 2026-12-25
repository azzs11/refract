//! `refract check` reads files that need not be valid source code. The first byte chooses the
//! language.
#![no_main]

use libfuzzer_sys::fuzz_target;
use refract_core::extract::{Lang, extract};

fuzz_target!(|data: &[u8]| {
    let Some((&first, rest)) = data.split_first() else { return };
    let Ok(source) = std::str::from_utf8(rest) else { return };
    let langs = ["a.py", "a.js", "a.ts", "a.go", "a.java", "a.rs"];
    if let Some(lang) = Lang::from_path(langs[first as usize % langs.len()]) {
        let _ = extract(source, lang);
    }
});
