//! The cheapest colour order for a whole print.
//!
//! Each step (a layer, or a block of layers) needs a set of filaments and
//! may use them in any order. A change costs time whatever the colours, and
//! filament by colour: white after black needs several times what black after
//! white does. Looking at one step alone misses savings (ending with a colour
//! the next step needs skips a change), so this looks at all of them.

use std::collections::HashMap;

/// What a change costs besides its purge, as mm³ of filament. It keeps the
/// number of changes, each about a minute on the Kobra, ahead of the purge.
const CHANGE: f64 = 300.0;
/// The same between two nozzles, where the filament stays loaded.
const SWITCH: f64 = 60.0;
/// Steps with more filaments than this keep their slot order: the search
/// doubles with each one.
const MOST: usize = 8;

/// Purge between filaments, mm³: a square matrix, `from * n + to`.
pub struct Costs<'a> {
    pub volumes: &'a [f64],
    pub multiplier: f64,
    /// Used where the matrix has no value.
    pub fallback: f64,
    /// The nozzle of each filament; empty with a single one.
    pub nozzles: &'a [usize],
}

impl Costs<'_> {
    fn of(&self, from: u8, to: u8) -> f64 {
        if from == to {
            return 0.0;
        }
        let nozzle = |t: u8| self.nozzles.get(usize::from(t));
        if nozzle(from) != nozzle(to) {
            // Free when the nozzle still holds it. When others share that
            // nozzle, count on the cheapest of them being there.
            let shared = (0..self.nozzles.len() as u8)
                .filter(|&t| t != to && nozzle(t) == nozzle(to))
                .map(|t| self.of(t, to))
                .reduce(f64::min);
            return SWITCH + shared.unwrap_or(0.0);
        }
        let n = self.volumes.len().isqrt();
        let (f, t) = (usize::from(from), usize::from(to));
        let purge = if f < n && t < n {
            self.volumes[f * n + t]
        } else {
            self.fallback
        };
        CHANGE + purge * self.multiplier
    }
}

/// The best way through `set` for every (first, last) pair: cost and order.
type Ways = Vec<(u8, u8, f64, Vec<u8>)>;

fn ways(set: &[u8], costs: &Costs) -> Ways {
    let n = set.len();
    if n > MOST {
        let cost = set.windows(2).map(|w| costs.of(w[0], w[1])).sum();
        return vec![(set[0], set[n - 1], cost, set.to_vec())];
    }
    let mut out = Vec::new();
    for first in 0..n {
        // best[done][last]: cost, and the filament before `last`.
        let mut best = vec![vec![(f64::INFINITY, first); n]; 1 << n];
        best[1 << first][first].0 = 0.0;
        for done in 0..1usize << n {
            for last in 0..n {
                let (so_far, _) = best[done][last];
                if so_far.is_infinite() {
                    continue;
                }
                for next in (0..n).filter(|k| done & (1 << k) == 0) {
                    let c = so_far + costs.of(set[last], set[next]);
                    let slot = &mut best[done | (1 << next)][next];
                    if c < slot.0 - 1e-9 {
                        *slot = (c, last);
                    }
                }
            }
        }
        let all = (1 << n) - 1;
        for last in 0..n {
            let cost = best[all][last].0;
            if cost.is_infinite() {
                continue;
            }
            let (mut order, mut done, mut at) = (vec![set[last]], all, last);
            while at != first {
                let before = best[done][at].1;
                done &= !(1 << at);
                at = before;
                order.push(set[at]);
            }
            order.reverse();
            out.push((set[first], set[last], cost, order));
        }
    }
    out
}

/// The order of each step's filaments that costs least over all steps.
/// Steps without filaments stay empty. Sets are sorted, without repeats.
pub fn cheapest(sets: &[Vec<u8>], costs: &Costs) -> Vec<Vec<u8>> {
    let mut known: HashMap<&[u8], Ways> = HashMap::new();
    for s in sets.iter().filter(|s| !s.is_empty()) {
        known.entry(s).or_insert_with(|| ways(s, costs));
    }
    // For each step, by last filament: total cost, way taken, and the last
    // filament of the step before.
    let mut trail: Vec<Vec<(u8, f64, usize, usize)>> = Vec::new();
    let steps: Vec<&Vec<u8>> = sets.iter().filter(|s| !s.is_empty()).collect();
    for s in &steps {
        let mut here: Vec<(u8, f64, usize, usize)> = Vec::new();
        for (w, (first, last, inside, _)) in known[s.as_slice()].iter().enumerate() {
            let (cost, from) = trail.last().map_or((0.0, 0), |before| {
                before
                    .iter()
                    .enumerate()
                    .map(|(k, b)| (b.1 + costs.of(b.0, *first), k))
                    .fold(
                        (f64::INFINITY, 0),
                        |a, b| {
                            if b.0 < a.0 - 1e-9 { b } else { a }
                        },
                    )
            });
            let total = cost + inside;
            match here.iter_mut().find(|h| h.0 == *last) {
                Some(h) if total < h.1 - 1e-9 => *h = (*last, total, w, from),
                Some(_) => {}
                None => here.push((*last, total, w, from)),
            }
        }
        trail.push(here);
    }
    let mut picked: Vec<Vec<u8>> = Vec::with_capacity(steps.len());
    let mut at = trail.last().map_or(0, |t| {
        (0..t.len()).fold(0, |a, k| if t[k].1 < t[a].1 - 1e-9 { k } else { a })
    });
    for (s, here) in steps.iter().zip(&trail).rev() {
        let (_, _, way, from) = here[at];
        picked.push(known[s.as_slice()][way].3.clone());
        at = from;
    }
    sets.iter()
        .map(|s| {
            if s.is_empty() {
                Vec::new()
            } else {
                picked.pop().unwrap_or_default()
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn total(orders: &[Vec<u8>], costs: &Costs) -> f64 {
        let flat: Vec<u8> = orders.iter().flatten().copied().collect();
        flat.windows(2).map(|w| costs.of(w[0], w[1])).sum()
    }

    fn permutations(set: &[u8]) -> Vec<Vec<u8>> {
        if set.len() < 2 {
            return vec![set.to_vec()];
        }
        let mut out = Vec::new();
        for i in 0..set.len() {
            let mut rest = set.to_vec();
            let first = rest.remove(i);
            for mut p in permutations(&rest) {
                p.insert(0, first);
                out.push(p);
            }
        }
        out
    }

    #[test]
    fn beats_or_equals_every_other_order() {
        // 0 is white, 1 black, 2 red: into white costs most.
        let volumes = [0.0, 80.0, 150.0, 600.0, 0.0, 300.0, 450.0, 120.0, 0.0];
        let costs = Costs {
            volumes: &volumes,
            multiplier: 1.0,
            fallback: 280.0,
            nozzles: &[],
        };
        let sets = [vec![0, 1, 2], vec![0, 2], vec![], vec![0, 1, 2], vec![1]];
        let best = cheapest(&sets, &costs);
        for (o, s) in best.iter().zip(&sets) {
            let mut o = o.clone();
            o.sort_unstable();
            assert_eq!(&o, s);
        }
        let mut least = f64::INFINITY;
        for a in permutations(&sets[0]) {
            for b in permutations(&sets[1]) {
                for c in permutations(&sets[3]) {
                    let all = [a.clone(), b.clone(), c, vec![1]];
                    least = least.min(total(&all, &costs));
                }
            }
        }
        assert!((total(&best, &costs) - least).abs() < 1e-6);
    }

    #[test]
    fn two_colours_alternate_from_the_first_slot() {
        let costs = Costs {
            volumes: &[],
            multiplier: 1.0,
            fallback: 280.0,
            nozzles: &[],
        };
        let sets = vec![vec![0, 1]; 3];
        assert_eq!(
            cheapest(&sets, &costs),
            [vec![0, 1], vec![1, 0], vec![0, 1]]
        );
    }
}
