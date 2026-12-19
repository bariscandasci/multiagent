//! The Rust port of `api/okey101_rules.py`.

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

fn is_wild_ref(tile: &Value, okey: &Value) -> Result<bool, String> {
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

fn face_ref(tile: &Value, okey: &Value) -> Result<Option<(String, i64)>, String> {
    if is_wild_ref(tile, okey)? {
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

/// Python iterates a list by item, a dict by key and a string by character; anything else is not iterable.
fn items_of(v: Value) -> Result<Vec<Value>, String> {
    match v {
        Value::Array(items) => Ok(items),
        Value::Object(map) => Ok(map.keys().map(|k| Value::String(k.clone())).collect()),
        Value::String(s) => Ok(s.chars().map(|c| Value::String(c.to_string())).collect()),
        _ => Err("TypeError: object is not iterable".into()),
    }
}

fn flag(v: Option<bool>) -> bool {
    v.unwrap_or(false)
}

fn slots_of(v: Value) -> Result<Vec<Value>, String> {
    match v {
        Value::Array(items) => Ok(items),
        Value::String(s) => Ok(s.chars().map(|c| Value::String(c.to_string())).collect()),
        Value::Object(map) if map.is_empty() => Ok(Vec::new()),
        Value::Object(_) => Err("KeyError: 0".into()),
        _ => Err("TypeError: object is not subscriptable".into()),
    }
}

fn as_list(v: &Value) -> Result<&Vec<Value>, String> {
    match v {
        Value::Array(a) => Ok(a),
        _ => Err("TypeError: object is not iterable".into()),
    }
}

fn faces_of(group: &[Value], okey: &Value) -> Result<Vec<Option<(String, i64)>>, String> {
    group.iter().map(|t| face_ref(t, okey)).collect()
}

fn color_rank(c: &str) -> Result<usize, String> {
    color_index(c)
}

type Fit = (i64, i64, i64);

fn run_score(start: i64, end: i64) -> i64 {
    (start..=end).map(|q| if q <= 13 { q } else { 1 }).sum()
}

fn ordered_run_fit(group: &[Value], okey: &Value, wrap: bool) -> Result<Option<Fit>, String> {
    let n = group.len() as i64;
    let faces = faces_of(group, okey)?;
    let Some(first) = faces.iter().position(|f| f.is_some()) else {
        return Ok(None);
    };
    let color = faces[first]
        .as_ref()
        .map(|f| f.0.clone())
        .unwrap_or_default();
    if faces.iter().flatten().any(|f| f.0 != color) {
        return Ok(None);
    }
    let top: i64 = if wrap { 14 } else { 13 };
    let value = faces[first].as_ref().map_or(0, |f| f.1);
    let mut anchors = vec![value];
    if wrap && value == 1 {
        anchors.push(14);
    }
    let mut best: Option<Fit> = None;
    for anchor in anchors {
        let start = anchor - first as i64;
        let end = start + n - 1;
        if start < 1 || end > top || (start == 1 && end == 14) {
            continue;
        }
        let mut ok = true;
        for (i, f) in faces.iter().enumerate() {
            let Some(f) = f else { continue };
            let pos = start + i as i64;
            if (if pos <= 13 { pos } else { 1 }) != f.1 || (pos == 14 && !wrap) {
                ok = false;
                break;
            }
        }
        if !ok {
            continue;
        }
        let score = run_score(start, end);
        if best.is_none_or(|b| score > b.0) {
            best = Some((score, start, end));
        }
    }
    Ok(best)
}

fn run_fit_t(
    group: &[Value],
    okey: &Value,
    wrap: bool,
    ordered: bool,
) -> Result<Option<Fit>, String> {
    let n = group.len() as i64;
    if !(3..=13).contains(&n) {
        return Ok(None);
    }
    if ordered {
        let forward = ordered_run_fit(group, okey, wrap)?;
        let reversed: Vec<Value> = group.iter().rev().cloned().collect();
        let backward = ordered_run_fit(&reversed, okey, wrap)?;
        let mut best: Option<Fit> = None;
        for fit in [forward, backward].into_iter().flatten() {
            if best.is_none_or(|b| fit.0 > b.0) {
                best = Some(fit);
            }
        }
        return Ok(best);
    }
    let mut fixed: Vec<(String, i64)> = Vec::new();
    let mut wilds = 0i64;
    for f in faces_of(group, okey)? {
        match f {
            None => wilds += 1,
            Some(f) => fixed.push(f),
        }
    }
    if fixed.is_empty() || fixed.iter().any(|f| f.0 != fixed[0].0) {
        return Ok(None);
    }
    let values: Vec<i64> = fixed.iter().map(|f| f.1).collect();
    let mut seen = HashSet::new();
    if !values.iter().all(|v| seen.insert(*v)) {
        return Ok(None);
    }
    let mut options = vec![values.clone()];
    if wrap && values.contains(&1) {
        options.push(
            values
                .iter()
                .map(|v| if *v == 1 { 14 } else { *v })
                .collect(),
        );
    }
    let mut best: Option<Fit> = None;
    for positions in options {
        let lo = *positions.iter().min().unwrap_or(&0);
        let hi = *positions.iter().max().unwrap_or(&0);
        let gaps = (hi - lo + 1) - positions.len() as i64;
        if gaps > wilds {
            continue;
        }
        let spare = wilds - gaps;
        for left in 0..=spare {
            let (start, end) = (lo - left, hi + (spare - left));
            if start < 1
                || end > (if wrap { 14 } else { 13 })
                || (start == 1 && end == 14)
                || end - start + 1 != n
            {
                continue;
            }
            let score = run_score(start, end);
            if best.is_none_or(|b| score > b.0) {
                best = Some((score, start, end));
            }
        }
    }
    Ok(best)
}

fn set_fit_t(group: &[Value], okey: &Value) -> Result<Option<i64>, String> {
    if group.len() != 3 && group.len() != 4 {
        return Ok(None);
    }
    let fixed: Vec<(String, i64)> = faces_of(group, okey)?.into_iter().flatten().collect();
    if fixed.is_empty() {
        return Ok(None);
    }
    let value = fixed[0].1;
    let mut colors = HashSet::new();
    if fixed.iter().any(|f| f.1 != value) || !fixed.iter().all(|f| colors.insert(f.0.clone())) {
        return Ok(None);
    }
    Ok(Some(value * group.len() as i64))
}

fn is_pair_t(group: &[Value], okey: &Value) -> Result<bool, String> {
    if group.len() != 2 {
        return Ok(false);
    }
    let a = face_ref(&group[0], okey)?;
    let b = face_ref(&group[1], okey)?;
    Ok(a.is_none() || b.is_none() || a == b)
}

fn classify_t(
    group: &[Value],
    okey: &Value,
    wrap: bool,
    ordered: bool,
) -> Result<Option<(&'static str, i64)>, String> {
    if group.len() >= 3 {
        let mut best: Option<(&'static str, i64)> = None;
        if let Some(score) = set_fit_t(group, okey)? {
            best = Some(("set", score));
        }
        if let Some(fit) = run_fit_t(group, okey, wrap, ordered)?
            && best.is_none_or(|b| fit.0 > b.1)
        {
            best = Some(("run", fit.0));
        }
        return Ok(best);
    }
    Ok(if is_pair_t(group, okey)? {
        Some(("pair", 0))
    } else {
        None
    })
}

fn row(tile: &Value, c: &str, v: i64) -> Value {
    json!({"tile": tile, "c": c, "v": v})
}

fn ordered_meld_t(
    group: &[Value],
    okey: &Value,
    kind: &str,
    wrap: bool,
) -> Result<Vec<Value>, String> {
    let mut rows: Vec<Value> = Vec::new();
    if kind == "run"
        && let Some((_score, first, last)) = run_fit_t(group, okey, wrap, false)?
    {
        let mut fixed: Vec<(i64, usize, String)> = Vec::new();
        let mut wilds: Vec<usize> = Vec::new();
        for (i, tile) in group.iter().enumerate() {
            match face_ref(tile, okey)? {
                Some((c, v)) => match fixed.iter_mut().find(|f| f.0 == v) {
                    Some(slot) => *slot = (v, i, c),
                    None => fixed.push((v, i, c)),
                },
                None => wilds.push(i),
            }
        }
        let color = fixed.first().map(|f| f.2.clone()).ok_or("StopIteration")?;
        let mut wilds = wilds.into_iter();
        for q in first..=last {
            let value = if q <= 13 { q } else { 1 };
            match fixed.iter().find(|f| f.0 == value) {
                Some(f) => rows.push(row(&group[f.1], &color, value)),
                None => rows.push(row(
                    &group[wilds.next().ok_or("IndexError: pop from empty list")?],
                    &color,
                    value,
                )),
            }
        }
        return Ok(rows);
    }
    if kind == "set" {
        let mut fixed: Vec<(usize, String, i64)> = Vec::new();
        for (i, t) in group.iter().enumerate() {
            if let Some((c, v)) = face_ref(t, okey)? {
                fixed.push((i, c, v));
            }
        }
        let value = fixed.first().map_or(1, |f| f.2);
        let used: HashSet<&str> = fixed.iter().map(|f| f.1.as_str()).collect();
        let mut free: Vec<&str> = COLORS
            .iter()
            .copied()
            .filter(|c| !used.contains(c))
            .collect();
        free.reverse();
        let mut sorted = fixed.clone();
        let mut keys = Vec::new();
        for f in &sorted {
            keys.push(color_rank(&f.1)?);
        }
        let mut order: Vec<usize> = (0..sorted.len()).collect();
        order.sort_by_key(|i| keys[*i]);
        sorted = order.iter().map(|i| sorted[*i].clone()).collect();
        for f in &sorted {
            rows.push(row(&group[f.0], &f.1, f.2));
        }
        for tile in group {
            if face_ref(tile, okey)?.is_none() {
                rows.push(row(tile, free.pop().unwrap_or("K"), value));
            }
        }
        return Ok(rows);
    }
    for tile in group {
        match face_ref(tile, okey)? {
            Some((c, v)) => rows.push(row(tile, &c, v)),
            None => rows.push(row(
                tile,
                &str_of(subscript(okey, "c")?),
                int_value(subscript(okey, "v")?)?,
            )),
        }
    }
    Ok(rows)
}

const RACK_COLS: usize = 15;
const RACK_ROWS: usize = 2;
const RACK_SIZE: usize = RACK_COLS * RACK_ROWS;
const OPEN_GOAL: i64 = 101;
const PAIR_GOAL: usize = 5;
const OKEY_LEFTOVER: i64 = 101;

fn blocks_of(slots: &[Value]) -> Vec<(usize, usize, Vec<Value>)> {
    let mut blocks = Vec::new();
    for r in 0..RACK_ROWS {
        let base = r * RACK_COLS;
        let mut current: Vec<Value> = Vec::new();
        let mut first = base;
        for col in 0..=RACK_COLS {
            let tile = if col < RACK_COLS && base + col < slots.len() {
                Some(&slots[base + col])
            } else {
                None
            };
            match tile {
                Some(t) if truthy(Some(t)) => {
                    if current.is_empty() {
                        first = base + col;
                    }
                    current.push(t.clone());
                }
                _ => {
                    if !current.is_empty() {
                        blocks.push((first, base + col - 1, std::mem::take(&mut current)));
                    }
                }
            }
        }
    }
    blocks
}

fn ids_of(tiles: &[Value]) -> Result<Vec<Value>, String> {
    tiles.iter().map(|t| subscript(t, "id").cloned()).collect()
}

fn id_key(t: &Value) -> Result<String, String> {
    Ok(subscript(t, "id")?.to_string())
}

type Face = (String, i64);
type Buckets = (Vec<Face>, HashMap<Face, Vec<usize>>, Vec<usize>);

fn buckets_of(hand: &[Value], okey: &Value) -> Result<Buckets, String> {
    let mut wilds = Vec::new();
    for (i, t) in hand.iter().enumerate() {
        if is_wild_ref(t, okey)? {
            wilds.push(i);
        }
    }
    let mut buckets: HashMap<(String, i64), Vec<usize>> = HashMap::new();
    for (i, t) in hand.iter().enumerate() {
        if let Some(f) = face_ref(t, okey)? {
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
    Ok((keys, buckets, wilds))
}

// ---------------------------------------------------------------- dışa açılan işlevler

/// Port of `okey_for` (`api/okey101_rules.py:22`).
pub fn okey_for(indicator: serde_json::Value) -> Result<serde_json::Value, String> {
    let v = int_value(subscript(&indicator, "v")?)?;
    let value = if v == 13 { 1 } else { v + 1 };
    Ok(json!({"c": subscript(&indicator, "c")?, "v": value}))
}

/// Port of `is_wild` (`api/okey101_rules.py:27`).
pub fn is_wild(tile: serde_json::Value, okey: serde_json::Value) -> Result<bool, String> {
    is_wild_ref(&tile, &okey)
}

/// Port of `face` (`api/okey101_rules.py:32`).
pub fn face(
    tile: serde_json::Value,
    okey: serde_json::Value,
) -> Result<Option<serde_json::Value>, String> {
    Ok(face_ref(&tile, &okey)?.map(|(c, v)| json!({"$tuple": [c, v]})))
}

/// Port of `tile_points` (`api/okey101_rules.py:41`).
pub fn tile_points(tile: serde_json::Value, okey: serde_json::Value) -> Result<i64, String> {
    if truthy(tile_get(&tile, "joker")?) || is_wild_ref(&tile, &okey)? {
        return Ok(OKEY_LEFTOVER);
    }
    int_or_zero(tile_get(&tile, "v")?)
}

/// Port of `run_fit` (`api/okey101_rules.py:56`).
pub fn run_fit(
    group: serde_json::Value,
    okey: serde_json::Value,
    wrap: Option<bool>,
    ordered: Option<bool>,
) -> Result<Option<serde_json::Value>, String> {
    let group = items_of(group)?;
    Ok(run_fit_t(&group, &okey, flag(wrap), flag(ordered))?
        .map(|(s, a, b)| json!({"$tuple": [s, a, b]})))
}

/// Port of `set_fit` (`api/okey101_rules.py:143`).
pub fn set_fit(group: serde_json::Value, okey: serde_json::Value) -> Result<Option<i64>, String> {
    set_fit_t(&items_of(group)?, &okey)
}

/// Port of `is_pair` (`api/okey101_rules.py:157`).
pub fn is_pair(group: serde_json::Value, okey: serde_json::Value) -> Result<bool, String> {
    is_pair_t(&items_of(group)?, &okey)
}

/// Port of `classify` (`api/okey101_rules.py:164`).
pub fn classify(
    group: serde_json::Value,
    okey: serde_json::Value,
    wrap: Option<bool>,
    ordered: Option<bool>,
) -> Result<Option<serde_json::Value>, String> {
    let group = items_of(group)?;
    Ok(classify_t(&group, &okey, flag(wrap), flag(ordered))?
        .map(|(kind, score)| json!({"kind": kind, "score": score})))
}

/// Port of `ordered_meld` (`api/okey101_rules.py:181`).
pub fn ordered_meld(
    group: serde_json::Value,
    okey: serde_json::Value,
    kind: serde_json::Value,
    wrap: Option<bool>,
) -> Result<Vec<serde_json::Value>, String> {
    let kind = kind.as_str().unwrap_or("").to_string();
    ordered_meld_t(&items_of(group)?, &okey, &kind, flag(wrap))
}

/// Port of `rack_blocks` (`api/okey101_rules.py:224`).
pub fn rack_blocks(slots: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    let slots = slots_of(slots)?;
    Ok(blocks_of(&slots)
        .into_iter()
        .map(|(a, b, tiles)| json!({"$tuple": [a, b, tiles]}))
        .collect())
}

/// Port of `evaluate_rack` (`api/okey101_rules.py:243`).
pub fn evaluate_rack(
    slots: serde_json::Value,
    okey: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let slots = slots_of(slots)?;
    let mut melds: Vec<Value> = Vec::new();
    let mut pairs: Vec<Value> = Vec::new();
    for (first, last, tiles) in blocks_of(&slots) {
        let info = classify_t(&tiles, &okey, false, true)?;
        let entry = json!({"start": first, "end": last, "ids": ids_of(&tiles)?});
        match info {
            Some((kind @ ("set" | "run"), score)) => {
                let mut e = entry;
                if let Some(o) = e.as_object_mut() {
                    o.insert("kind".into(), json!(kind));
                    o.insert("score".into(), json!(score));
                }
                melds.push(e);
            }
            Some(("pair", _)) => pairs.push(entry),
            _ => {}
        }
    }
    let score: i64 = melds.iter().map(|m| m["score"].as_i64().unwrap_or(0)).sum();
    let mode = if score >= OPEN_GOAL {
        Some("points")
    } else if pairs.len() >= PAIR_GOAL {
        Some("pairs")
    } else {
        None
    };
    Ok(
        json!({"melds": melds, "pairs": pairs, "score": score, "pair_count": pairs.len(), "mode": mode, "can_open": mode.is_some()}),
    )
}

fn best_melds_t(
    hand: &[Value],
    okey: &Value,
    objective: &str,
    wrap: bool,
) -> Result<Value, String> {
    let (keys, buckets, wild_tiles) = buckets_of(hand, okey)?;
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
            used.insert(id_key(&hand[*idx])?);
        }
        groups.push(Value::Array(
            group.iter().map(|i| hand[*i].clone()).collect(),
        ));
        node = next;
    }
    let mut rest: Vec<Value> = Vec::new();
    for t in hand {
        if !used.contains(&id_key(t)?) {
            rest.push(t.clone());
        }
    }
    Ok(json!({"score": score, "covered": covered, "groups": groups, "rest": rest}))
}

/// Port of `best_melds` (`api/okey101_rules.py:378`).
pub fn best_melds(
    hand: serde_json::Value,
    okey: serde_json::Value,
    objective: Option<String>,
    wrap: Option<bool>,
) -> Result<serde_json::Value, String> {
    let hand = items_of(hand)?;
    best_melds_t(
        &hand,
        &okey,
        objective.as_deref().unwrap_or("score"),
        flag(wrap),
    )
}

fn best_pairs_t(hand: &[Value], okey: &Value) -> Result<Value, String> {
    let (keys, mut buckets, mut wilds) = buckets_of(hand, okey)?;
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut singles: Vec<usize> = Vec::new();
    for key in &keys {
        let mut tiles = buckets.remove(key).unwrap_or_default();
        while tiles.len() >= 2 {
            let a = tiles.pop().unwrap_or_default();
            let b = tiles.pop().unwrap_or_default();
            groups.push(vec![a, b]);
        }
        singles.extend(tiles);
    }
    while !singles.is_empty() && !wilds.is_empty() {
        let s = singles.remove(0);
        groups.push(vec![s, wilds.pop().unwrap_or_default()]);
    }
    while wilds.len() >= 2 {
        let a = wilds.pop().unwrap_or_default();
        let b = wilds.pop().unwrap_or_default();
        groups.push(vec![a, b]);
    }
    let mut used = HashSet::new();
    for g in &groups {
        for i in g {
            used.insert(id_key(&hand[*i])?);
        }
    }
    let mut rest = Vec::new();
    for t in hand {
        if !used.contains(&id_key(t)?) {
            rest.push(t.clone());
        }
    }
    let out: Vec<Value> = groups
        .iter()
        .map(|g| Value::Array(g.iter().map(|i| hand[*i].clone()).collect()))
        .collect();
    Ok(json!({"count": out.len(), "groups": out, "rest": rest}))
}

/// Port of `best_pairs` (`api/okey101_rules.py:389`).
pub fn best_pairs(
    hand: serde_json::Value,
    okey: serde_json::Value,
) -> Result<serde_json::Value, String> {
    best_pairs_t(&items_of(hand)?, &okey)
}

fn positional(group: &[Value], okey: &Value) -> Result<Vec<Value>, String> {
    if let Some(("run", _)) = classify_t(group, okey, false, false)? {
        let rows = ordered_meld_t(group, okey, "run", false)?;
        if !rows.is_empty() {
            return rows.iter().map(|r| subscript(r, "tile").cloned()).collect();
        }
    }
    Ok(group.to_vec())
}

type Slots = Vec<Option<String>>;

fn attempt(
    groups: &[Vec<Value>],
    leftovers: &[Value],
    gap: usize,
    split: bool,
) -> Result<Option<Slots>, String> {
    let mut slots: Slots = vec![None; RACK_SIZE];
    let (mut r, mut col) = (0usize, 0usize);
    let mut put = |tiles: &[Value], spacing: usize, splittable: bool| -> Result<bool, String> {
        if !splittable && col + tiles.len() > RACK_COLS {
            r += 1;
            col = 0;
        }
        for tile in tiles {
            if col >= RACK_COLS {
                r += 1;
                col = 0;
            }
            if r >= RACK_ROWS {
                return Ok(false);
            }
            slots[r * RACK_COLS + col] = Some(str_of(subscript(tile, "id")?));
            col += 1;
        }
        col += spacing;
        Ok(true)
    };
    for group in groups {
        if !put(group, gap, split)? {
            return Ok(None);
        }
    }
    if !leftovers.is_empty() && !put(leftovers, 0, true)? {
        return Ok(None);
    }
    Ok(Some(slots))
}

fn layout_t(groups: &[Vec<Value>], rest: Vec<Value>, okey: &Value) -> Result<Slots, String> {
    let groups: Vec<Vec<Value>> = groups
        .iter()
        .map(|g| positional(g, okey))
        .collect::<Result<_, _>>()?;
    let mut keyed: Vec<((i64, usize, i64), Value)> = Vec::new();
    for tile in rest {
        let key = match face_ref(&tile, okey)? {
            None => (0, 0, 0),
            Some((c, v)) => (1, color_index(&c)?, v),
        };
        keyed.push((key, tile));
    }
    keyed.sort_by_key(|k| k.0);
    let leftovers: Vec<Value> = keyed.into_iter().map(|k| k.1).collect();
    for (gap, split) in [(1, false), (0, false), (0, true)] {
        if let Some(slots) = attempt(&groups, &leftovers, gap, split)? {
            return Ok(slots);
        }
    }
    Ok(vec![None; RACK_SIZE])
}

/// Port of `layout_slots` (`api/okey101_rules.py:422`).
pub fn layout_slots(
    groups: serde_json::Value,
    rest: serde_json::Value,
    okey: serde_json::Value,
) -> Result<Vec<Option<String>>, String> {
    let groups: Vec<Vec<Value>> = items_of(groups)?
        .into_iter()
        .map(items_of)
        .collect::<Result<_, _>>()?;
    layout_t(&groups, items_of(rest)?, &okey)
}

/// Port of `auto_slots` (`api/okey101_rules.py:460`).
pub fn auto_slots(
    hand: serde_json::Value,
    okey: serde_json::Value,
    mode: serde_json::Value,
) -> Result<Vec<Option<String>>, String> {
    let hand = items_of(hand)?;
    let plan = if mode.as_str() == Some("pairs") {
        best_pairs_t(&hand, &okey)?
    } else {
        best_melds_t(&hand, &okey, "cover", false)?
    };
    let groups: Vec<Vec<Value>> = as_list(&plan["groups"])?
        .iter()
        .map(|g| as_list(g).cloned())
        .collect::<Result<_, _>>()?;
    layout_t(&groups, as_list(&plan["rest"])?.clone(), &okey)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tile(c: &str, v: i64, copy: i64) -> Value {
        json!({"id": format!("{c}{v}-{copy}"), "c": c, "v": v, "joker": false})
    }

    #[test]
    fn okey_follows_the_indicator() {
        assert_eq!(
            okey_for(tile("K", 13, 0)).unwrap(),
            json!({"c": "K", "v": 1})
        );
        assert_eq!(
            okey_for(tile("M", 4, 0)).unwrap(),
            json!({"c": "M", "v": 5})
        );
    }

    #[test]
    fn runs_and_sets_are_scored() {
        let okey = json!({"c": "K", "v": 9});
        let run = vec![tile("M", 4, 0), tile("M", 5, 0), tile("M", 6, 0)];
        assert_eq!(
            classify_t(&run, &okey, false, false).unwrap(),
            Some(("run", 15))
        );
        let set = vec![tile("M", 7, 0), tile("S", 7, 0), tile("L", 7, 0)];
        assert_eq!(
            classify_t(&set, &okey, false, false).unwrap(),
            Some(("set", 21))
        );
        let wrapped = vec![tile("M", 12, 0), tile("M", 13, 0), tile("M", 1, 0)];
        assert_eq!(classify_t(&wrapped, &okey, false, false).unwrap(), None);
    }

    #[test]
    fn the_real_okey_fills_a_gap() {
        let okey = json!({"c": "K", "v": 9});
        let run = vec![tile("M", 4, 0), tile("K", 9, 0), tile("M", 6, 0)];
        assert_eq!(
            run_fit_t(&run, &okey, false, false).unwrap(),
            Some((15, 4, 6))
        );
        assert_eq!(
            run_fit_t(&run, &okey, false, true).unwrap(),
            Some((15, 4, 6))
        );
    }

    #[test]
    fn rack_blocks_split_on_empty_slots() {
        let mut slots = vec![Value::Null; RACK_SIZE];
        slots[0] = tile("M", 1, 0);
        slots[1] = tile("M", 2, 0);
        slots[3] = tile("M", 3, 0);
        slots[15] = tile("S", 5, 0);
        let spans: Vec<(usize, usize)> = blocks_of(&slots).iter().map(|b| (b.0, b.1)).collect();
        assert_eq!(spans, vec![(0, 1), (3, 3), (15, 15)]);
    }

    #[test]
    fn layout_keeps_groups_apart_and_fits_the_rack() {
        let okey = json!({"c": "K", "v": 9});
        let groups = vec![
            vec![tile("M", 1, 0), tile("M", 2, 0), tile("M", 3, 0)],
            vec![tile("S", 7, 0), tile("L", 7, 0), tile("M", 7, 0)],
        ];
        let slots = layout_t(&groups, vec![tile("K", 2, 0)], &okey).unwrap();
        assert_eq!(slots.len(), RACK_SIZE);
        assert_eq!(slots.iter().flatten().count(), 7);
        assert!(slots[3].is_none(), "gap after the first group");
    }
}
