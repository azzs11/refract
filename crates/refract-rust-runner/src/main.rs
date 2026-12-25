//! The line protocol of `oracle/protocol.md` on standard input and output.

#![forbid(unsafe_code)]

use std::io::{BufRead, Write, stdin, stdout};

fn main() -> std::io::Result<()> {
    let mut out = stdout().lock();
    for line in stdin().lock().lines() {
        let line = line?;
        if !line.trim().is_empty() {
            writeln!(out, "{}", refract_rust_runner::answer(&line))?;
            out.flush()?;
        }
    }
    Ok(())
}
