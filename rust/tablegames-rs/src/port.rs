//! The Rust port of `api/meld_partition.py`.

#![forbid(unsafe_code)]

use serde_json::Value;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

#[derive(Default)]
struct Fx(u64);

impl Hasher for Fx {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.0 = (self.0.rotate_left(5) ^ *b as u64).wrapping_mul(0x517c_c1b7_2722_0a95);
        }
    }
}

type Memo = HashMap<u64, bool, BuildHasherDefault<Fx>>;

type Field<T> = Result<T, String>;

/// A tile read once. A field that Python would fail to read keeps its error and raises it only
/// where the original first touches it (`t.get("wild")`, `t["v"]`, `t["c"]`).
struct Tile {
    wild: Field<bool>,
    color: Field<u32>,
    value: Field<i64>,
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::Bool(true)) => true,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

fn int_value(v: &Value) -> Field<i64> {
    match v {
        Value::Bool(b) => Ok(*b as i64),
        Value::Number(n) => n
            .as_i64()
            .or_else(|| n.as_f64().filter(|f| f.is_finite()).map(|f| f as i64))
            .ok_or_else(|| "OverflowError: cannot convert float to integer".to_string()),
        Value::String(s) => s
            .trim()
            .parse()
            .map_err(|_| format!("ValueError: invalid literal for int() with base 10: '{s}'")),
        _ => Err(
            "TypeError: int() argument must be a string, a bytes-like object or a real number"
                .into(),
        ),
    }
}

fn read_tile(t: &Value, colors: &mut Vec<String>) -> Tile {
    let Some(o) = t.as_object() else {
        let e = "AttributeError: object has no attribute 'get'".to_string();
        return Tile {
            wild: Err(e.clone()),
            color: Err(e.clone()),
            value: Err(e),
        };
    };
    let key = |k: &str| o.get(k).ok_or_else(|| format!("KeyError: '{k}'"));
    let color = key("c").and_then(|c| match c {
        Value::Array(_) => Err("TypeError: unhashable type: 'list'".to_string()),
        Value::Object(_) => Err("TypeError: unhashable type: 'dict'".to_string()),
        other => {
            let s = other.to_string();
            Ok(colors.iter().position(|x| *x == s).unwrap_or_else(|| {
                colors.push(s);
                colors.len() - 1
            }) as u32)
        }
    });
    Tile {
        wild: Ok(truthy(o.get("wild"))),
        color,
        value: key("v").and_then(int_value),
    }
}

/// Reads `field` of each non-wild tile in the group, in order, like the original's comprehensions.
fn non_wild<T: Copy>(
    tiles: &[Tile],
    group: &[usize],
    field: fn(&Tile) -> &Field<T>,
) -> Field<Vec<T>> {
    let mut out = Vec::with_capacity(group.len());
    for &i in group {
        if !tiles[i].wild.clone()? {
            out.push(field(&tiles[i]).clone()?);
        }
    }
    Ok(out)
}

fn is_run(tiles: &[Tile], group: &[usize]) -> Field<bool> {
    let n = group.len();
    if !(3..=13).contains(&n) {
        return Ok(false);
    }
    let colors = non_wild(tiles, group, |t| &t.color)?;
    if colors.iter().any(|c| *c != colors[0]) {
        return Ok(false);
    }
    let wilds = (n - colors.len()) as i64;
    let values = non_wild(tiles, group, |t| &t.value)?;
    if values.is_empty() {
        return Ok(wilds >= 3);
    }
    if values
        .iter()
        .enumerate()
        .any(|(i, v)| values[..i].contains(v))
    {
        return Ok(false);
    }
    for pass in 0..1 + values.contains(&1) as usize {
        let at = |v: &i64| if pass == 1 && *v == 1 { 14 } else { *v };
        let (lo, hi) = (
            values.iter().map(at).min().unwrap_or(0),
            values.iter().map(at).max().unwrap_or(0),
        );
        let gaps = (hi - lo + 1) - values.len() as i64;
        for left in 0..=(wilds - gaps).max(-1) {
            let (start, end) = (lo - left, hi + (wilds - gaps - left));
            if start >= 1 && end <= 14 && !(start == 1 && end == 14) && end - start + 1 == n as i64
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn is_set(tiles: &[Tile], group: &[usize]) -> Field<bool> {
    if group.len() != 3 && group.len() != 4 {
        return Ok(false);
    }
    let values = non_wild(tiles, group, |t| &t.value)?;
    if values.iter().any(|v| *v != values[0]) {
        return Ok(false);
    }
    let colors = non_wild(tiles, group, |t| &t.color)?;
    Ok(!colors
        .iter()
        .enumerate()
        .any(|(i, c)| colors[..i].contains(c)))
}

/// Tries every group that holds the first tile of `mask`, as the original does.
fn ok(mask: u64, tiles: &[Tile], memo: &mut Memo) -> Field<bool> {
    if mask == 0 {
        return Ok(true);
    }
    if let Some(hit) = memo.get(&mask) {
        return Ok(*hit);
    }
    let remaining: Vec<usize> = (0..tiles.len())
        .filter(|i| mask & (1u64 << i) != 0)
        .collect();
    let mut found = false;
    for size in 3..=14usize.min(remaining.len()) {
        found = pick(
            &remaining[1..],
            size - 1,
            &mut vec![remaining[0]],
            &mut |group| {
                if !(is_set(tiles, group)? || is_run(tiles, group)?) {
                    return Ok(false);
                }
                ok(
                    group.iter().fold(mask, |m, i| m & !(1u64 << i)),
                    tiles,
                    memo,
                )
            },
        )?;
        if found {
            break;
        }
    }
    memo.insert(mask, found);
    Ok(found)
}

/// Extends `cur` with `k` of `pool` in lexicographic order until `visit` says yes.
fn pick(
    pool: &[usize],
    k: usize,
    cur: &mut Vec<usize>,
    visit: &mut dyn FnMut(&[usize]) -> Field<bool>,
) -> Field<bool> {
    if k == 0 {
        return visit(cur);
    }
    for i in 0..pool.len() {
        cur.push(pool[i]);
        let hit = pick(&pool[i + 1..], k - 1, cur, visit)?;
        cur.pop();
        if hit {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Port of `can_partition_melds` (`api/meld_partition.py:58`).
pub fn can_partition_melds(tiles: serde_json::Value) -> Result<bool, String> {
    // Python: `len(tiles)` then `tiles[i]`; a dict has a length but no integer keys.
    let tiles: Vec<Value> = match tiles {
        Value::Array(items) => items,
        Value::String(s) => s.chars().map(|c| Value::String(c.to_string())).collect(),
        Value::Object(map) => {
            return if map.len() < 3 {
                Ok(map.is_empty())
            } else {
                Err("KeyError: 0".into())
            };
        }
        _ => return Err("TypeError: object has no len()".into()),
    };
    match tiles.len() {
        0 => return Ok(true),
        1 | 2 => return Ok(false),
        64.. => return Err("OverflowError: hand too large".into()),
        _ => {}
    }
    let mut colors = Vec::new();
    let read: Vec<Tile> = tiles.iter().map(|t| read_tile(t, &mut colors)).collect();
    ok((1u64 << read.len()) - 1, &read, &mut Memo::default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn t(c: &str, v: i64) -> Value {
        json!({"c": c, "v": v, "wild": false})
    }

    #[test]
    fn partitions_runs_sets_and_wilds() {
        let wild = json!({"c": "K", "v": 9, "wild": true});
        assert!(
            can_partition_melds(json!([
                t("K", 1),
                t("K", 2),
                t("K", 3),
                t("M", 5),
                t("S", 5),
                t("L", 5)
            ]))
            .unwrap()
        );
        assert!(can_partition_melds(json!([t("K", 12), t("K", 13), t("K", 1)])).unwrap());
        assert!(can_partition_melds(json!([t("K", 4), wild, t("K", 6)])).unwrap());
        assert!(!can_partition_melds(json!([t("K", 13), t("K", 1), t("K", 2)])).unwrap());
        assert!(!can_partition_melds(json!([t("K", 1), t("K", 2), t("K", 3), t("M", 5)])).unwrap());
    }

    #[test]
    fn malformed_tiles_raise_like_python() {
        assert!(
            can_partition_melds(json!(["a", "b", "c"]))
                .unwrap_err()
                .starts_with("AttributeError")
        );
        assert!(
            can_partition_melds(json!([{"c": "K"}, t("K", 2), t("K", 3)]))
                .unwrap_err()
                .starts_with("KeyError: 'v'")
        );
    }
}
