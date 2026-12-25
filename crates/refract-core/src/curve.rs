//! Time curves of an attack (ADR-0012, ADR-0020): which lengths to try, and which growth the
//! measured times show. The command line and the web app both use this, so they cannot disagree.

use crate::redos::{Attack, Growth};

/// Below this many seconds, timer and call overhead dominate.
pub const FLOOR: f64 = 2e-4;
/// A run this long (in seconds) is the last one: the next would take several times as long.
pub const STOP: f64 = 0.25;

/// One timed run. A run in which the engine ran out of stack has no time and is no point.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    /// How often the pumps were repeated.
    pub n: usize,
    /// Characters in the haystack.
    pub len: usize,
    pub secs: f64,
    /// Stopped after `secs`.
    pub timed_out: bool,
}

/// The growth a curve shows. A base or exponent is NaN when too few runs finished to tell it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Measured {
    Linear,
    Polynomial(f64),
    Exponential(f64),
}

impl Measured {
    pub fn name(self) -> String {
        match self {
            Measured::Linear => "linear".into(),
            Measured::Polynomial(k) if k.is_nan() => "super-linear (timed out)".into(),
            Measured::Polynomial(k) => format!("polynomial ~n^{k:.1}"),
            Measured::Exponential(b) if b.is_nan() => "exponential (timed out)".into(),
            Measured::Exponential(b) => format!("exponential x{b:.2}/pump"),
        }
    }

    /// Does the curve confirm the prediction? A steep polynomial looks exponential.
    pub fn same_class(self, g: Growth) -> bool {
        matches!(
            (self, g),
            (Measured::Linear, Growth::Linear)
                | (Measured::Polynomial(_), Growth::Polynomial(_))
                | (Measured::Exponential(_), Growth::Exponential)
        ) || matches!((self, g), (Measured::Exponential(_), Growth::Polynomial(d)) if d >= 5)
    }

    /// Orders the classes from linear to exponential.
    pub fn severity(self) -> u8 {
        match self {
            Measured::Linear => 0,
            Measured::Polynomial(_) => 1,
            Measured::Exponential(_) => 2,
        }
    }

    pub fn severity_of(g: Growth) -> u8 {
        match g {
            Growth::Linear => 0,
            Growth::Polynomial(_) => 1,
            Growth::Exponential => 2,
        }
    }

    pub fn super_linear(self) -> bool {
        self != Measured::Linear
    }
}

/// The pump counts to try, shortest first. `additive` grows them by two, for attacks that are
/// expected to explode; otherwise the length doubles. No haystack is longer than `max_len`.
pub fn schedule(attack: &Attack, additive: bool, max_len: usize) -> Vec<usize> {
    let step = attack.step_len().max(1);
    let fixed = attack.build(0).chars().count();
    let most = max_len.saturating_sub(fixed) / step;
    let mut ns: Vec<usize> = if additive {
        (1..=40).map(|i| 2 * i).collect()
    } else {
        (4..usize::BITS)
            .map_while(|k| 1usize.checked_shl(k))
            .take_while(|len| *len < max_len)
            .map(|len| (len / step).max(1))
            .chain([most])
            .collect()
    };
    ns.retain(|&n| n > 0 && n <= most);
    ns.dedup();
    ns
}

fn slope(xs: &[f64], ys: &[f64]) -> f64 {
    let n = xs.len() as f64;
    let (mx, my) = (xs.iter().sum::<f64>() / n, ys.iter().sum::<f64>() / n);
    let (mut sxy, mut sxx) = (0.0, 0.0);
    for (x, y) in xs.iter().zip(ys) {
        sxy += (x - mx) * (y - my);
        sxx += (x - mx) * (x - mx);
    }
    if sxx == 0.0 { 0.0 } else { sxy / sxx }
}

/// The class of a curve measured with `schedule(_, additive, _)`.
pub fn classify(points: &[Point], additive: bool) -> Measured {
    let mut informative: Vec<&Point> = points.iter().filter(|p| p.secs >= FLOOR).collect();
    // From next to nothing to a long run in a few steps: then the short runs count too.
    if informative.len() < 3 && points.last().is_some_and(|p| p.secs > STOP && !p.timed_out) {
        informative = points.iter().filter(|p| p.secs > 0.0).collect();
        informative.drain(..informative.len().saturating_sub(3));
    }
    let timed_out = points.last().is_some_and(|p| p.timed_out);
    if informative.len() < 3 {
        if timed_out {
            // Fast, then suddenly over the timeout.
            return if additive || points.last().is_some_and(|p| p.len <= 256) {
                Measured::Exponential(f64::NAN)
            } else {
                Measured::Polynomial(f64::NAN)
            };
        }
        return Measured::Linear;
    }
    let tail = &informative[informative.len().saturating_sub(5)..];
    let ys: Vec<f64> = tail.iter().map(|p| p.secs.ln()).collect();
    let log_n: Vec<f64> = tail.iter().map(|p| (p.n as f64).ln()).collect();
    let k = slope(&log_n, &ys);
    if additive {
        let lin_n: Vec<f64> = tail.iter().map(|p| p.n as f64).collect();
        let base = slope(&lin_n, &ys).exp();
        // Polynomial growth flattens per added pump as n grows; exponential does not.
        if base >= 1.25 && k >= 3.0 {
            return Measured::Exponential(base);
        }
    } else if k > 6.0 {
        return Measured::Exponential(f64::NAN);
    }
    if k >= 1.5 {
        Measured::Polynomial(k)
    } else {
        Measured::Linear
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attack(pump: &str) -> Attack {
        Attack {
            prefix: "x".into(),
            pumps: vec![pump.into()],
            suffix: "!".into(),
            leads: Vec::new(),
        }
    }

    fn curve(ns: &[usize], secs: impl Fn(f64) -> f64) -> Vec<Point> {
        let point = |&n: &usize| Point {
            n,
            len: n,
            secs: secs(n as f64),
            timed_out: false,
        };
        ns.iter().map(point).collect()
    }

    #[test]
    fn schedules_end_at_the_longest_haystack() {
        for (pump, additive) in [("a", false), ("aa", false), ("abc", true), ("a", true)] {
            let a = attack(pump);
            for max in [0, 2, 3, 17, 50_000] {
                let ns = schedule(&a, additive, max);
                assert!(ns.windows(2).all(|w| w[0] < w[1]), "{pump} {max}: {ns:?}");
                assert!(ns.iter().all(|&n| a.build(n).chars().count() <= max));
            }
        }
        let last = *schedule(&attack("a"), false, 50_000).last().unwrap();
        assert_eq!(attack("a").build(last).chars().count(), 50_000);
        assert_eq!(schedule(&attack("a"), true, 50_000).last(), Some(&80));
    }

    #[test]
    fn classes_of_known_curves() {
        let long = schedule(&attack("a"), false, 50_000);
        let short = schedule(&attack("a"), true, 50_000);
        assert_eq!(
            classify(&curve(&long, |n| n * 1e-7), false),
            Measured::Linear
        );
        assert_eq!(classify(&curve(&long, |_| 1e-6), false), Measured::Linear);
        let Measured::Polynomial(k) = classify(&curve(&long, |n| n * n * 1e-9), false) else {
            panic!()
        };
        assert!((k - 2.0).abs() < 0.01);
        let Measured::Exponential(b) = classify(&curve(&short, |n| 1e-6 * 2f64.powf(n)), true)
        else {
            panic!()
        };
        assert!((b - 2.0).abs() < 0.01);
        assert_eq!(classify(&[], true), Measured::Linear);
    }

    #[test]
    fn a_few_steep_runs_are_enough() {
        // CPython on `^([a-zA-Z0-9_.\-])+@(([a-zA-Z0-9\-])+\.)+([a-zA-Z0-9]{2,4})+$`.
        let points: Vec<Point> = [(2, 6e-6), (4, 189e-6), (6, 7.3e-3), (8, 0.3104)]
            .into_iter()
            .map(|(n, secs)| Point {
                n,
                len: 5 * n,
                secs,
                timed_out: false,
            })
            .collect();
        assert!(matches!(classify(&points, true), Measured::Exponential(b) if b > 5.0));
        assert_eq!(classify(&points[..3], true), Measured::Linear);
    }

    #[test]
    fn a_sudden_timeout_is_super_linear() {
        let mut points = curve(&[2, 4], |_| 1e-6);
        points.push(Point {
            n: 6,
            len: 6,
            secs: 2.0,
            timed_out: true,
        });
        assert!(matches!(classify(&points, true), Measured::Exponential(b) if b.is_nan()));
        points[2].len = 4_000;
        assert!(matches!(classify(&points, false), Measured::Polynomial(k) if k.is_nan()));
    }
}
