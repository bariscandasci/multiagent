//! The Rust port of `api/okey101.py`.

#![forbid(unsafe_code)]

use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

const COLORS: [&str; 4] = ["K", "M", "S", "L"];

type Spent = Vec<(usize, i32)>;

enum Plan {
    Nil,
    Cons(Spent, i32, Rc<Plan>),
}

type Ranked = (i32, i32);
type Entry = (Ranked, Rc<Plan>);

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

fn int_value(v: &Value) -> Result<i64, String> {
    match v {
        Value::Bool(b) => Ok(*b as i64),
        Value::Number(n) => n
            .as_i64()
            .or_else(|| n.as_f64().filter(|f| f.is_finite()).map(|f| f as i64))
            .ok_or_else(|| "OverflowError: cannot convert float to integer".to_string()),
        Value::String(s) => s
            .trim()
            .parse::<i64>()
            .map_err(|_| format!("ValueError: invalid literal for int() with base 10: '{s}'")),
        _ => Err(
            "TypeError: int() argument must be a string, a bytes-like object or a real number"
                .into(),
        ),
    }
}

/// `int(tile.get("v") or 0)`
fn int_or_zero(v: Option<&Value>) -> Result<i64, String> {
    match v {
        Some(x) if truthy(Some(x)) => int_value(x),
        _ => Ok(0),
    }
}

/// `tile.get(key)`: only dicts have `.get`.
fn tile_get<'a>(tile: &'a Value, key: &str) -> Result<Option<&'a Value>, String> {
    match tile {
        Value::Object(o) => Ok(o.get(key)),
        _ => Err("AttributeError: object has no attribute 'get'".into()),
    }
}

/// `value[key]` on a dict, a string, or something else.
fn subscript<'a>(v: &'a Value, key: &str) -> Result<&'a Value, String> {
    match v {
        Value::Object(o) => o.get(key).ok_or_else(|| format!("KeyError: '{key}'")),
        Value::String(_) => Err("TypeError: string indices must be integers, not 'str'".into()),
        Value::Array(_) => {
            Err("TypeError: list indices must be integers or slices, not str".into())
        }
        _ => Err("TypeError: object is not subscriptable".into()),
    }
}

fn is_wild(tile: &Value, okey: &Value) -> Result<bool, String> {
    if truthy(tile_get(tile, "joker")?) {
        return Ok(false);
    }
    if tile_get(tile, "c")? != Some(subscript(okey, "c")?) {
        return Ok(false);
    }
    Ok(int_or_zero(tile_get(tile, "v")?)? == int_value(subscript(okey, "v")?)?)
}

fn str_of(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn face(tile: &Value, okey: &Value) -> Result<Option<(String, i64)>, String> {
    if is_wild(tile, okey)? {
        return Ok(None);
    }
    if truthy(tile_get(tile, "joker")?) {
        return Ok(Some((
            str_of(subscript(okey, "c")?),
            int_value(subscript(okey, "v")?)?,
        )));
    }
    Ok(Some((
        str_of(subscript(tile, "c")?),
        int_value(subscript(tile, "v")?)?,
    )))
}

fn color_index(c: &str) -> Result<usize, String> {
    COLORS
        .iter()
        .position(|x| *x == c)
        .ok_or_else(|| "ValueError: tuple.index(x): x not in tuple".to_string())
}

fn upsert(spent: &mut Spent, idx: usize) {
    match spent.iter_mut().find(|(i, _)| *i == idx) {
        Some(slot) => slot.1 += 1,
        None => spent.push((idx, 1)),
    }
}

fn spent_of(spent: &Spent, idx: usize) -> i32 {
    spent.iter().find(|(i, _)| *i == idx).map_or(0, |(_, n)| *n)
}

fn combinations(items: &[usize], k: usize) -> Vec<Vec<usize>> {
    fn rec(
        items: &[usize],
        k: usize,
        start: usize,
        cur: &mut Vec<usize>,
        out: &mut Vec<Vec<usize>>,
    ) {
        if cur.len() == k {
            out.push(cur.clone());
            return;
        }
        for i in start..items.len() {
            cur.push(items[i]);
            rec(items, k, i + 1, cur, out);
            cur.pop();
        }
    }
    let mut out = Vec::new();
    rec(items, k, 0, &mut Vec::new(), &mut out);
    out
}

struct Solver<'a> {
    keys: &'a [(String, i64)],
    index: HashMap<(String, i64), usize>,
    cover_first: bool,
    wrap: bool,
    memo: HashMap<(Vec<i16>, i32), Entry>,
}

impl Solver<'_> {
    fn rank(&self, score: i32, covered: i32) -> Ranked {
        if self.cover_first {
            (covered, score)
        } else {
            (score, covered)
        }
    }

    fn take(counts: &[i16], spent: &Spent) -> Vec<i16> {
        let mut next = counts.to_vec();
        for (i, n) in spent {
            next[*i] -= *n as i16;
        }
        next
    }

    fn solve(&mut self, counts: &[i16], w: i32) -> Entry {
        let Some(pos) = counts.iter().position(|c| *c > 0) else {
            return ((0, 0), Rc::new(Plan::Nil));
        };
        let state = (counts.to_vec(), w);
        if let Some(hit) = self.memo.get(&state) {
            return (hit.0, hit.1.clone());
        }
        let (color, value) = self.keys[pos].clone();

        // 1) taşı per dışında bırak
        let mut best = self.solve(&Self::take(counts, &vec![(pos, 1)]), w);
        let mut best_rank = self.rank(best.0.0, best.0.1);

        // 2) aynı sayı, farklı renk
        let others: Vec<usize> = (pos + 1..self.keys.len())
            .filter(|j| self.keys[*j].1 == value && counts[*j] > 0)
            .collect();
        for pick in 0..=others.len().min(3) {
            for combo in combinations(&others, pick) {
                let have = 1 + pick as i32;
                let lo = (3 - have).max(0);
                let hi = w.min(4 - have);
                for use_w in lo..=hi {
                    let size = have + use_w;
                    if size < 3 {
                        continue;
                    }
                    let mut spent: Spent = vec![(pos, 1)];
                    spent.extend(combo.iter().map(|j| (*j, 1)));
                    let (sub, sub_plan) = self.solve(&Self::take(counts, &spent), w - use_w);
                    let score = sub.0 + value as i32 * size;
                    let covered = sub.1 + size;
                    let r = self.rank(score, covered);
                    if r > best_rank {
                        best_rank = r;
                        best = (
                            (score, covered),
                            Rc::new(Plan::Cons(spent, use_w, sub_plan)),
                        );
                    }
                }
            }
        }

        // 3) aynı renk seri
        let mut anchors = vec![value];
        if self.wrap && value == 1 {
            anchors.push(14);
        }
        let top: i64 = if self.wrap { 14 } else { 13 };
        for anchor in anchors {
            for start in (anchor - 12).max(1)..=anchor {
                let end_lo = (start + 2).max(anchor);
                let end_hi = top.min(start + 12);
                for end in end_lo..=end_hi {
                    if start == 1 && end == 14 {
                        continue;
                    }
                    let mut spent: Spent = Vec::new();
                    let mut missing = 0i32;
                    let mut score = 0i32;
                    let mut ok = true;
                    for q in start..=end {
                        let val = if q <= 13 { q } else { 1 };
                        score += val as i32;
                        if q == anchor {
                            upsert(&mut spent, pos);
                            continue;
                        }
                        match self.index.get(&(color.clone(), val)) {
                            Some(&j) if (counts[j] as i32) - spent_of(&spent, j) > 0 => {
                                upsert(&mut spent, j)
                            }
                            _ => {
                                missing += 1;
                                if missing > w {
                                    ok = false;
                                    break;
                                }
                            }
                        }
                    }
                    if !ok {
                        continue;
                    }
                    let size = (end - start + 1) as i32;
                    let (sub, sub_plan) = self.solve(&Self::take(counts, &spent), w - missing);
                    let total = sub.0 + score;
                    let covered = sub.1 + size;
                    let r = self.rank(total, covered);
                    if r > best_rank {
                        best_rank = r;
                        best = (
                            (total, covered),
                            Rc::new(Plan::Cons(spent, missing, sub_plan)),
                        );
                    }
                }
            }
        }
        self.memo.insert(state, (best.0, best.1.clone()));
        best
    }
}

/// Port of `best_melds` (`api/okey101.py:312`).
///
/// `objective` defaults to `"score"` in the source.
///
/// `wrap` defaults to `False` in the source.
pub fn best_melds(
    hand: serde_json::Value,
    okey: serde_json::Value,
    objective: Option<String>,
    wrap: Option<bool>,
) -> Result<serde_json::Value, String> {
    // Python iterates a list by item and a dict by key; anything else is not iterable.
    let hand: Vec<Value> = match hand {
        Value::Array(items) => items,
        Value::Object(map) => map.keys().map(|k| Value::String(k.clone())).collect(),
        Value::String(s) => s.chars().map(|c| Value::String(c.to_string())).collect(),
        _ => return Err("TypeError: object is not iterable".into()),
    };
    let objective = objective.unwrap_or_else(|| "score".to_string());
    let wrap = wrap.unwrap_or(false);
    let mut wild_tiles: Vec<usize> = Vec::new();
    for (i, t) in hand.iter().enumerate() {
        if is_wild(t, &okey)? {
            wild_tiles.push(i);
        }
    }
    let mut buckets: HashMap<(String, i64), Vec<usize>> = HashMap::new();
    for (i, t) in hand.iter().enumerate() {
        if let Some(f) = face(t, &okey)? {
            buckets.entry(f).or_default().push(i);
        }
    }
    let mut keys: Vec<(String, i64)> = buckets.keys().cloned().collect();
    let mut sort_keys = Vec::with_capacity(keys.len());
    for k in &keys {
        sort_keys.push((color_index(&k.0)?, k.1));
    }
    let mut order: Vec<usize> = (0..keys.len()).collect();
    order.sort_by_key(|i| sort_keys[*i]);
    keys = order.iter().map(|i| keys[*i].clone()).collect();
    let index: HashMap<(String, i64), usize> = keys
        .iter()
        .cloned()
        .enumerate()
        .map(|(i, k)| (k, i))
        .collect();
    let start_counts: Vec<i16> = keys.iter().map(|k| buckets[k].len() as i16).collect();

    let mut solver = Solver {
        keys: &keys,
        index,
        cover_first: objective != "score",
        wrap,
        memo: HashMap::new(),
    };
    let ((score, covered), plan) = solver.solve(&start_counts, wild_tiles.len() as i32);

    let mut pools: HashMap<(String, i64), Vec<usize>> = buckets;
    let mut wilds = wild_tiles;
    let mut groups: Vec<Value> = Vec::new();
    let mut used: HashSet<String> = HashSet::new();
    let mut node = &plan;
    while let Plan::Cons(spent, wild_n, next) = &**node {
        let mut group: Vec<usize> = Vec::new();
        for (i, n) in spent {
            for _ in 0..*n {
                let idx = pools
                    .get_mut(&keys[*i])
                    .and_then(|p| p.pop())
                    .ok_or_else(|| "IndexError: pop from empty list".to_string())?;
                group.push(idx);
            }
        }
        for _ in 0..*wild_n {
            group.push(
                wilds
                    .pop()
                    .ok_or_else(|| "IndexError: pop from empty list".to_string())?,
            );
        }
        for idx in &group {
            used.insert(subscript(&hand[*idx], "id")?.to_string());
        }
        groups.push(Value::Array(
            group.iter().map(|i| hand[*i].clone()).collect(),
        ));
        node = next;
    }
    let mut rest: Vec<Value> = Vec::new();
    for t in &hand {
        if !used.contains(&subscript(t, "id")?.to_string()) {
            rest.push(t.clone());
        }
    }
    Ok(json!({"score": score, "covered": covered, "groups": groups, "rest": rest}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tile(c: &str, v: i64, copy: i64) -> Value {
        json!({"id": format!("{c}{v}-{copy}"), "c": c, "v": v, "joker": false})
    }

    #[test]
    fn finds_known_partition() {
        let okey = json!({"c": "K", "v": 9});
        let hand = vec![
            tile("M", 1, 0),
            tile("M", 2, 0),
            tile("M", 3, 0),
            tile("S", 7, 0),
            tile("L", 7, 0),
            tile("K", 7, 0),
            tile("S", 12, 0),
            tile("S", 13, 0),
            tile("S", 1, 0),
            tile("L", 2, 0),
        ];
        let plan = best_melds(Value::Array(hand), okey, None, None).unwrap();
        assert_eq!(plan["score"], 27);
        assert_eq!(plan["groups"].as_array().unwrap().len(), 2);
        assert_eq!(plan["rest"].as_array().unwrap().len(), 4);
    }

    #[test]
    fn wild_fills_a_gap() {
        let okey = json!({"c": "K", "v": 9});
        let hand = vec![tile("M", 4, 0), tile("M", 6, 0), tile("K", 9, 0)];
        let plan = best_melds(Value::Array(hand), okey, Some("cover".into()), None).unwrap();
        assert_eq!(plan["covered"], 3);
        assert_eq!(plan["score"], 15);
    }

    #[test]
    fn non_dict_tile_is_an_error() {
        let err = best_melds(json!(["x"]), json!({"c": "K", "v": 1}), None, None).unwrap_err();
        assert!(err.starts_with("AttributeError"));
    }
}
