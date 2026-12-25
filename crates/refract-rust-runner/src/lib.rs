//! The real `regex` crate behind the requests of `oracle/protocol.md`, for the browser and for the
//! web app's recordings (ADR-0021).

#![forbid(unsafe_code)]

use regex::Regex;
use serde_json::{Value, json};
use wasm_bindgen::prelude::wasm_bindgen;

/// The version of the `regex` crate that is linked; a test compares it with `Cargo.lock`.
const VERSION: &str = "1.13.2";

/// The regex as it is run for a mode, and its source.
fn compile(pattern: &str, mode: &str) -> Result<(Regex, String), String> {
    // The bare regex must compile: wrapping it can hide an error such as `a)(b`.
    let bare = Regex::new(pattern).map_err(|e| reason(&e))?;
    let end = match mode {
        "search" => return Ok((bare, pattern.to_string())),
        "start" => ")",
        "full" => r")\z",
        other => return Err(format!("unknown mode `{other}`")),
    };
    let wrap = |gap: &str| {
        let source = format!(r"\A(?:{pattern}{gap}{end}");
        Regex::new(&source).map(|r| (r, source))
    };
    // A regex that ends in a comment (flag `x`) swallows the bracket unless the line ends first.
    wrap("").or_else(|_| wrap("\n")).map_err(|e| reason(&e))
}

/// The last line of the message: the lines before it draw the regex and point into it.
fn reason(e: &regex::Error) -> String {
    let text = e.to_string();
    let last = text.lines().last().unwrap_or_default();
    last.strip_prefix("error: ").unwrap_or(last).to_string()
}

/// Bytes to code points.
fn span(input: &str, m: regex::Match<'_>) -> Value {
    let at = |byte: usize| input[..byte].chars().count();
    json!([at(m.start()), at(m.end())])
}

fn matched(re: &Regex, source: &str, input: &str) -> Value {
    let call = format!("Regex::new({source:?})?.captures({input:?})");
    match re.captures(input) {
        None => json!({"span": null, "groups": [], "raw": format!("{call}\n→ None")}),
        Some(c) => {
            let groups: Vec<Value> = c
                .iter()
                .skip(1)
                .map(|g| g.map_or(Value::Null, |m| span(input, m)))
                .collect();
            let raw = format!("{call}\n→ {:?}", c.iter().collect::<Vec<_>>());
            json!({"span": c.get(0).map(|m| span(input, m)), "groups": groups, "raw": raw})
        }
    }
}

fn respond(request: &Value) -> Result<Value, String> {
    let op = request["op"].as_str().unwrap_or_default();
    if op == "version" {
        return Ok(json!({"results": [], "engine": "regex", "version": VERSION}));
    }
    let pattern = request["pattern"].as_str().ok_or("no pattern")?;
    let mode = match op {
        "match" => request["mode"].as_str().unwrap_or_default(),
        "compile" => "search",
        other => other,
    };
    let (re, source) = compile(pattern, mode)?;
    let inputs = || {
        let all = request["inputs"].as_array().into_iter().flatten();
        all.filter_map(Value::as_str)
    };
    Ok(match op {
        "match" => {
            json!({"matches": inputs().map(|i| matched(&re, &source, i)).collect::<Vec<_>>()})
        }
        "compile" => json!({"results": []}),
        _ => json!({"results": inputs().map(|i| re.is_match(i)).collect::<Vec<_>>()}),
    })
}

/// Answers one request of `oracle/protocol.md`, except `time`: a clock is the caller's, see [`Run`].
#[wasm_bindgen]
pub fn answer(request: &str) -> String {
    let parsed: Result<Value, _> = serde_json::from_str(request);
    let id = parsed.as_ref().map_or(Value::Null, |r| r["id"].clone());
    let mut out = match parsed.map_err(|e| e.to_string()).and_then(|r| respond(&r)) {
        Ok(mut v) => {
            v["ok"] = json!(true);
            v
        }
        Err(e) => json!({"ok": false, "error": e}),
    };
    out["id"] = id;
    out.to_string()
}

/// One regex and one text, ready to be timed.
#[wasm_bindgen]
pub struct Run {
    re: Regex,
    input: String,
}

#[wasm_bindgen]
impl Run {
    /// `mode`: `search`, `start` or `full`.
    #[wasm_bindgen(constructor)]
    pub fn new(pattern: &str, mode: &str, input: String) -> Result<Run, String> {
        let (re, _) = compile(pattern, mode)?;
        Ok(Run { re, input })
    }

    /// Matches so many times; how many of them succeeded.
    pub fn repeat(&self, times: u32) -> u32 {
        let hits = (0..times).filter(|_| std::hint::black_box(&self.re).is_match(&self.input));
        u32::try_from(hits.count()).unwrap_or(times)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(request: Value) -> Value {
        serde_json::from_str(&answer(&request.to_string())).unwrap()
    }
    fn matches(pattern: &str, mode: &str, input: &str) -> Value {
        let r = ask(
            json!({"id": 1, "op": "match", "mode": mode, "pattern": pattern, "inputs": [input]}),
        );
        assert_eq!(r["ok"], true, "{r}");
        r["matches"][0].clone()
    }

    #[test]
    fn the_version_is_the_linked_one() {
        let lock = include_str!("../../../Cargo.lock");
        assert!(lock.contains(&format!("name = \"regex\"\nversion = \"{VERSION}\"")));
        assert_eq!(ask(json!({"id": 7, "op": "version"}))["version"], VERSION);
        assert_eq!(ask(json!({"id": 7, "op": "version"}))["id"], 7);
    }

    #[test]
    fn spans_and_groups_count_characters() {
        let m = matches("(b)|(c)", "search", "é😀b");
        assert_eq!(m["span"], json!([2, 3]));
        assert_eq!(m["groups"], json!([[2, 3], null]));
        assert_eq!(matches("x", "search", "a")["span"], json!(null));
    }

    #[test]
    fn modes() {
        for (mode, input, expected) in [
            ("search", "xab", json!([1, 2])),
            ("start", "xab", json!(null)),
            ("start", "ab", json!([0, 1])),
            ("full", "ab", json!([0, 2])),
            ("full", "abx", json!(null)),
        ] {
            assert_eq!(
                matches("a|ab", mode, input)["span"],
                expected,
                "{mode} {input}"
            );
        }
    }

    #[test]
    fn a_trailing_comment_does_not_swallow_the_wrapper() {
        assert_eq!(matches("(?x)a # note", "full", "a")["span"], json!([0, 1]));
        // Elsewhere nothing is added.
        assert_eq!(matches("a", "full", "a\n")["span"], json!(null));
    }

    #[test]
    fn errors_are_answers() {
        for p in ["(", "a)(b", r"(?=a)", r"(a)\1"] {
            for mode in ["search", "full"] {
                let r =
                    ask(json!({"id": 1, "op": "match", "mode": mode, "pattern": p, "inputs": []}));
                assert_eq!(r["ok"], false, "{p}: {r}");
                assert!(!r["error"].as_str().unwrap().is_empty());
            }
        }
        let r: Value = serde_json::from_str(&answer("{")).unwrap();
        assert_eq!(r["ok"], false);
    }

    #[test]
    fn repeats() {
        assert_eq!(
            Run::new("a+", "full", "aaa".into()).ok().unwrap().repeat(5),
            5
        );
        assert_eq!(
            Run::new("a+", "full", "aab".into()).ok().unwrap().repeat(5),
            0
        );
        assert!(Run::new("(", "full", String::new()).is_err());
    }
}
