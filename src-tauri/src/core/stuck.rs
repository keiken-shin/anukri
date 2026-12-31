//! Does a run still get anywhere (T11.31)?
//!
//! A count of steps cannot tell long work from a model that goes round in
//! circles. What its calls bring can.

use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};

/// The same call with the same result, this often.
const SAME: usize = 3;
/// Calls in a row that brought nothing new. Not fewer: a model that looks for 24
/// names in a manual may find none of the first ten, and that is real work.
const BARREN: usize = 15;

#[derive(Debug, Default)]
pub struct Stuck {
    seen: HashMap<u64, usize>,
    barren: usize,
    told: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Now {
    Fine,
    /// Say it once to the model, and let it try another way.
    Hint,
    /// That did not help: it must answer with what it has.
    Answer,
}

impl Stuck {
    /// `brought`: the call worked, and what it read was not read before. The
    /// result counts and not only the call: a test may run three times.
    pub fn saw(&mut self, call: &str, result: &str, brought: bool) -> Now {
        let mut h = DefaultHasher::new();
        (call, result).hash(&mut h);
        let times = self.seen.entry(h.finish()).or_default();
        *times += 1;
        self.barren = if brought && *times == 1 { 0 } else { self.barren + 1 };
        if *times < SAME && self.barren < BARREN {
            return Now::Fine;
        }
        self.seen.clear();
        self.barren = 0;
        if std::mem::replace(&mut self.told, true) {
            Now::Answer
        } else {
            Now::Hint
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_result_three_times_is_stuck() {
        let mut s = Stuck::default();
        assert_eq!([0; 3].map(|_| s.saw("read p. 1", "text", true)), [Now::Fine, Now::Fine, Now::Hint]);
        let mut s = Stuck::default();
        assert!((0..20).all(|i| s.saw("run tests", &format!("{i} failed"), true) == Now::Fine), "a test may run often");
    }

    #[test]
    fn many_calls_with_nothing_new_are_stuck() {
        let mut s = Stuck::default();
        let mut go = |brought: bool, i: usize| s.saw(&format!("search {i}"), &format!("nothing {i}"), brought);
        assert!((1..BARREN).all(|i| go(false, i) == Now::Fine));
        assert_eq!(go(true, 100), Now::Fine, "something new, so it counts from the start");
        assert!((101..100 + BARREN).all(|i| go(false, i) == Now::Fine));
        assert_eq!(go(false, 200), Now::Hint);
    }

    #[test]
    fn after_the_hint_it_gets_a_new_chance_and_then_answers() {
        let mut s = Stuck::default();
        let three = |s: &mut Stuck| [0; 3].map(|_| s.saw("a", "b", true))[2];
        assert_eq!(three(&mut s), Now::Hint);
        assert_eq!(three(&mut s), Now::Answer);
    }
}
