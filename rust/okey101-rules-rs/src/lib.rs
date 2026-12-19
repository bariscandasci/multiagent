//! Python bindings for `api/okey101_rules.py`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

#![allow(clippy::too_many_arguments)]
// Without the module (a front door links the crate as a plain library) nothing calls these.
#![cfg_attr(not(feature = "python-module"), allow(dead_code, unused_imports))]

use pyo3::prelude::*;

pub mod js;
pub mod port;

/// mimalloc: faster than the system allocator per call, and batches on all cores do not
/// serialize on it.
#[cfg(feature = "global-allocator")]
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

pub mod pyconv;
pub mod pynum;

#[allow(unused_imports)]
use pynum::Num;

/// The subclass that prints the message, made once per original class and kept, so every raise
/// of the class gives the same type. It pickles through `_unpickled_error`, since pickle looks the
/// name up and finds the original.
fn printing<'py>(
    py: Python<'py>,
    class: &Bound<'py, pyo3::types::PyType>,
) -> Option<Bound<'py, pyo3::types::PyType>> {
    static MADE: pyo3::sync::PyOnceLock<Py<pyo3::types::PyDict>> = pyo3::sync::PyOnceLock::new();
    let made = MADE
        .get_or_init(py, || pyo3::types::PyDict::new(py).unbind())
        .bind(py);
    if let Ok(Some(found)) = made.get_item(class) {
        return found.cast_into().ok();
    }
    let attrs = pyo3::types::PyDict::new(py);
    for key in ["__module__", "__qualname__", "__doc__"] {
        attrs.set_item(key, class.getattr(key).ok()?).ok()?;
    }
    // A bypassed initializer may leave the original __str__ without
    // fields it needs. Keep the recorded rendering independent of args.
    let globals = pyo3::types::PyDict::new(py);
    globals.set_item("native", NATIVE.get(py)?.bind(py)).ok()?;
    py.run(
        cr"
def render(self):
    state = BaseException.__dict__['__dict__'].__get__(self)
    if '_rust_anything_message' in state:
        return state['_rust_anything_message']
    return BaseException.__str__(self)

def reduce(self):
    state = BaseException.__dict__['__dict__'].__get__(self)
    if '_rust_anything_payload' in state:
        return (native._replay_error, (state['_rust_anything_payload'],), state)
    kind = f'{type(self).__module__}.{type(self).__name__}'
    return (native._unpickled_error, (kind, str(self)), state)
",
        Some(&globals),
        None,
    )
    .ok()?;
    attrs
        .set_item("__str__", globals.get_item("render").ok()??)
        .ok()?;
    attrs
        .set_item("__reduce__", globals.get_item("reduce").ok()??)
        .ok()?;
    let built = py
        .import("builtins")
        .ok()?
        .getattr("type")
        .ok()?
        .call1((class.name().ok()?, (class,), attrs))
        .ok()?;
    let kept = made
        .call_method1("setdefault", (class, &built))
        .unwrap_or(built);
    kept.cast_into().ok()
}

/// A `$error` message: `{"$error": {"type": "...", "message": ..., "args": [...]}}`. The
/// message is plain text or the lone-surrogate markers (`$utf16`, `$codepoints`), and `args`,
/// when recorded, are the original exception's constructor arguments, so the port raises the
/// class exactly as the original did (`ValueError("negative", -2)`, not one string).
fn encoded_error(message: &str) -> Option<PyErr> {
    let value: serde_json::Value = serde_json::from_str(message).ok()?;
    let error = value.get("$error")?;
    let kind = error.get("type")?.as_str()?;
    let encoded = error.get("message")?;
    let recorded_args = error.get("args").filter(|args| args.is_array());
    Python::attach(|py| {
        use pyo3::types::{PyList, PyString, PyType};

        const ORIGINAL_PACKAGES: &[&str] = &["api"];
        let builtins = py.import("builtins").ok()?;
        let text = pyconv::to_py(py, encoded)
            .ok()?
            .into_bound(py)
            .cast_into::<PyString>()
            .ok()?;
        let class = match kind.rsplit_once('.') {
            Some((module, name)) => {
                let loaded = py.import("sys").ok()?.getattr("modules").ok()?;
                let top = module.split('.').next().unwrap_or(module);
                let target = match loaded.get_item(module) {
                    Ok(module) => module,
                    Err(_) if ORIGINAL_PACKAGES.contains(&top) => {
                        py.import(module).ok()?.into_any()
                    }
                    Err(_) => return None,
                };
                target.getattr(name).ok()?.cast_into::<PyType>().ok()?
            }
            // The recorder qualifies every non-builtin class, even if the
            // source module also defines a TypeError or KeyError.
            None => builtins.getattr(kind).ok()?.cast_into::<PyType>().ok()?,
        };
        if !class
            .is_subclass_of::<pyo3::exceptions::PyException>()
            .ok()?
        {
            return None;
        }
        let value = if let Some(args) = recorded_args {
            let list = PyList::empty(py);
            for argument in args.as_array()? {
                list.append(pyconv::to_py(py, argument).ok()?).ok()?;
            }
            let tuple = pyo3::types::PyTuple::new(py, list.iter()).ok()?;
            // BaseException.args can contain *more* than __init__ accepts.
            // Preserve normal construction (including any extra fields) when
            // possible, else allocate the original class without its initializer.
            let value = match class.call1(&tuple) {
                Ok(value) if value.get_type().is(&class) => value,
                _ => {
                    let base = builtins.getattr("BaseException").ok()?;
                    let needs_text = !class
                        .getattr("__str__")
                        .ok()?
                        .is(&base.getattr("__str__").ok()?);
                    let target = if needs_text {
                        printing(py, &class)?
                    } else {
                        class.clone()
                    };
                    let value = base
                        .call_method1("__new__", (&target,))
                        .or_else(|_| target.call_method1("__new__", (&target,)))
                        .ok()?;
                    if !value.get_type().is(&target) {
                        return None;
                    }
                    if needs_text {
                        let state = base
                            .getattr("__dict__")
                            .ok()?
                            .get_item("__dict__")
                            .ok()?
                            .call_method1("__get__", (&value,))
                            .ok()?;
                        state.set_item("_rust_anything_message", &text).ok()?;
                        state.set_item("_rust_anything_payload", message).ok()?;
                    }
                    value
                }
            };
            builtins
                .getattr("BaseException")
                .ok()?
                .getattr("args")
                .ok()?
                .call_method1("__set__", (&value, &tuple))
                .ok()?;
            if value.is_instance_of::<pyo3::exceptions::PyOSError>() {
                for key in ["filename", "filename2", "winerror"] {
                    if let Some(v) = error.get(key) {
                        // Resolve the actual field without running getters or
                        // __setattr__. A subclass may override a slot with a property.
                        let lookup = py.import("inspect").ok()?.getattr("getattr_static").ok()?;
                        let field = lookup.call1((value.get_type(), key, py.None())).ok()?;
                        let setter = lookup
                            .call1((field.get_type(), "__set__", py.None()))
                            .ok()?;
                        let restored = pyconv::to_py(py, v).ok()?;
                        if setter.is_none() {
                            // On Unix, winerror can be an ordinary instance attribute.
                            builtins
                                .getattr("BaseException")
                                .ok()?
                                .getattr("__dict__")
                                .ok()?
                                .get_item("__dict__")
                                .ok()?
                                .call_method1("__get__", (&value,))
                                .ok()?
                                .set_item(key, restored)
                                .ok()?;
                        } else {
                            setter.call1((&field, &value, restored)).ok()?;
                        }
                    }
                }
            }
            value
        } else if class.is(&builtins.getattr("KeyError").ok()?) {
            let key = py
                .import("ast")
                .ok()?
                .call_method1("literal_eval", (&text,))
                .ok()?;
            class.call1((key,)).ok()?
        } else {
            match class.call1((&text,)) {
                Ok(value) if value.is_instance(&class).ok()? => value,
                _ => {
                    let value = class.call_method1("__new__", (&class, &text)).ok()?;
                    if !value.is_instance(&class).ok()? {
                        return None;
                    }
                    builtins
                        .getattr("BaseException")
                        .ok()?
                        .getattr("args")
                        .ok()?
                        .call_method1("__set__", (&value, (&text,)))
                        .ok()?;
                    value
                }
            }
        };
        Some(PyErr::from_value(value))
    })
}

fn error(message: String) -> PyErr {
    if let Some(error) = encoded_error(&message) {
        return error;
    }
    use pyo3::exceptions as e;
    const ORIGINAL_PACKAGES: &[&str] = &["api"];
    /// The class made without running its `__init__`, for a constructor that takes other arguments
    /// than the message (or none): `__new__` keeps the message as the exception's `args`. A class
    /// whose own `__str__` reads what its `__init__` would have set is raised through a subclass of
    /// the same name and module that prints the message, so `except` on the class still catches it.
    fn without_init<'py>(
        py: Python<'py>,
        class: &Bound<'py, pyo3::types::PyType>,
        text: &str,
    ) -> Option<Bound<'py, PyAny>> {
        let builtins = py.import("builtins").ok()?;
        let base_str = builtins
            .getattr("BaseException")
            .ok()?
            .getattr("__str__")
            .ok()?;
        let target = if class.getattr("__str__").ok()?.is(&base_str) {
            class.clone()
        } else {
            printing(py, class)?
        };
        let value = target.call_method1("__new__", (&target, text)).ok()?;
        // A `__new__` of the class's own may hand back another object: leave that one alone.
        if !value.is_instance(class).ok()? {
            return None;
        }
        // It may also drop its arguments: the message goes in `args` either way, through
        // `BaseException.args` itself, since the class may override `__setattr__`.
        builtins
            .getattr("BaseException")
            .ok()?
            .getattr("args")
            .ok()?
            .call_method1("__set__", (&value, (text,)))
            .ok()?;
        Some(value)
    }
    /// `Err("Kind: text")` for a `Kind` the match below does not know: a built-in exception's name or
    /// `package.module.Class`, called with the text, or made without its `__init__` when that takes
    /// other arguments. None when it names no `Exception` subclass or no instance can be made.
    fn named_error(kind: &str, text: &str) -> Option<PyErr> {
        Python::attach(|py| {
            // Each dotted part must be a Python identifier, by Python's own rules (`str.isidentifier`).
            let identifier = |part: &str| {
                pyo3::types::PyString::new(py, part)
                    .call_method0("isidentifier")
                    .and_then(|ok| ok.extract::<bool>())
                    .unwrap_or(false)
            };
            if !kind.split('.').all(identifier) {
                return None;
            }
            let (module, name) = kind.rsplit_once('.').unwrap_or(("builtins", kind));
            let target_mod = if module == "builtins" {
                py.import("builtins").ok()?.into_any()
            } else {
                let sys_modules = py.import("sys").ok()?.getattr("modules").ok()?;
                let top = module.split('.').next().unwrap_or(module);
                match sys_modules.get_item(module) {
                    Ok(loaded) => loaded,
                    Err(_) if ORIGINAL_PACKAGES.contains(&top) => {
                        py.import(module).ok()?.into_any()
                    }
                    Err(_) => return None,
                }
            };
            let class = target_mod.getattr(name).ok()?;
            let class = class.cast_into::<pyo3::types::PyType>().ok()?;
            if !class
                .is_subclass_of::<pyo3::exceptions::PyException>()
                .ok()?
            {
                return None;
            }
            let value = match class.call1((text,)) {
                Ok(value) if value.is_instance(&class).ok()? => value,
                _ => without_init(py, &class, text)?,
            };
            Some(PyErr::from_value(value))
        })
    }
    let (kind, text) = message.split_once(": ").unwrap_or(("", message.as_str()));
    let text = text.to_string();
    match kind {
        "TypeError" => e::PyTypeError::new_err(text),
        "KeyError" => key_error(text),
        "IndexError" => e::PyIndexError::new_err(text),
        "OverflowError" => e::PyOverflowError::new_err(text),
        "ZeroDivisionError" => e::PyZeroDivisionError::new_err(text),
        "AttributeError" => e::PyAttributeError::new_err(text),
        "RuntimeError" => e::PyRuntimeError::new_err(text),
        "NotImplementedError" => e::PyNotImplementedError::new_err(text),
        "LookupError" => e::PyLookupError::new_err(text),
        "ArithmeticError" => e::PyArithmeticError::new_err(text),
        "UnicodeError" => e::PyUnicodeError::new_err(text),
        "ValueError" => e::PyValueError::new_err(text),
        _ => named_error(kind, &text).unwrap_or_else(|| e::PyValueError::new_err(message)),
    }
}

fn key_error(text: String) -> PyErr {
    if text.is_empty() {
        return pyo3::exceptions::PyKeyError::new_err(());
    }
    let key = Python::attach(|py| {
        let literal = py
            .import("ast")
            .ok()?
            .call_method1("literal_eval", (&text,))
            .ok()
            .filter(|key| {
                key.repr()
                    .and_then(|r| r.extract::<String>())
                    .is_ok_and(|r| r == text)
            });
        if let Some(key) = literal {
            return Some(key.unbind());
        }
        static PRINTED: pyo3::sync::PyOnceLock<Option<Py<PyAny>>> = pyo3::sync::PyOnceLock::new();
        let printed = PRINTED.get_or_init(py, || {
            let globals = pyo3::types::PyDict::new(py);
            py.run(
                cr"
class KeyText(str):
    __slots__ = ()
    def __repr__(self):
        return str.__str__(self)
    def __reduce__(self):
        return (str, (str.__str__(self),))
",
                Some(&globals),
                None,
            )
            .ok()?;
            Some(globals.get_item("KeyText").ok()??.unbind())
        });
        Some(printed.as_ref()?.bind(py).call1((&text,)).ok()?.unbind())
    });
    match key {
        Some(key) => pyo3::exceptions::PyKeyError::new_err((key,)),
        None => pyo3::exceptions::PyKeyError::new_err(text),
    }
}

/// Batch verification needs the exception the scalar binding actually raises.
#[pyfunction]
#[pyo3(name = "_replay_error")]
fn replay_error(py: Python<'_>, payload: String) -> Py<PyAny> {
    error(payload).into_value(py).into_any()
}

/// The native module, kept so `error()` can name `_unpickled_error` for pickle.
static NATIVE: pyo3::sync::PyOnceLock<Py<PyModule>> = pyo3::sync::PyOnceLock::new();

/// What unpickling (or copying) an error of an original class calls: the error `error()` raises
/// for `kind: text`.
#[pyfunction]
#[pyo3(name = "_unpickled_error")]
fn unpickled_error(py: Python<'_>, kind: &str, text: &str) -> Py<PyAny> {
    error(format!("{kind}: {text}"))
        .value(py)
        .clone()
        .into_any()
        .unbind()
}

mod py_str {
    use pyo3::prelude::*;
    use pyo3::types::PyString;

    fn lone(obj: &Bound<'_, PyAny>) -> bool {
        obj.is_instance_of::<PyString>() && obj.extract::<String>().is_err()
    }

    fn refused(name: &str) -> PyErr {
        pyo3::exceptions::PyTypeError::new_err(format!(
            "argument '{name}': str holds a lone surrogate, which a Rust String cannot hold"
        ))
    }

    #[allow(dead_code)]
    fn one(obj: &Bound<'_, PyAny>, name: &str) -> PyResult<String> {
        obj.extract::<String>()
            .map_err(|e| if lone(obj) { refused(name) } else { e })
    }

    #[allow(dead_code)]
    fn optional(obj: &Bound<'_, PyAny>, name: &str) -> PyResult<Option<String>> {
        if obj.is_none() {
            Ok(None)
        } else {
            one(obj, name).map(Some)
        }
    }

    #[allow(dead_code)]
    fn list(obj: &Bound<'_, PyAny>, name: &str) -> PyResult<Vec<String>> {
        obj.extract::<Vec<String>>().map_err(|e| {
            let holds_lone = !obj.is_instance_of::<PyString>()
                && obj
                    .try_iter()
                    .is_ok_and(|items| items.flatten().any(|x| lone(&x)));
            if holds_lone { refused(name) } else { e }
        })
    }

    pub fn optional_objective(obj: &Bound<'_, PyAny>) -> PyResult<Option<String>> {
        optional(obj, "objective")
    }
}

fn okey_for_inner(indicator: Bound<'_, PyAny>) -> Result<serde_json::Value, String> {
    let indicator: serde_json::Value = crate::pyconv::FromPy::from_py(&indicator)?;
    let out = port::okey_for(indicator)?;
    Ok(out)
}

/// `okey_for`.
#[pyfunction]
#[pyo3(name = "okey_for", signature = (indicator))]
fn okey_for_py(py: Python<'_>, indicator: Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    okey_for_inner(indicator)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn is_wild_inner(tile: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> Result<bool, String> {
    let tile: serde_json::Value = crate::pyconv::FromPy::from_py(&tile)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::is_wild(tile, okey)?;
    Ok(out)
}

/// `is_wild`.
#[pyfunction]
#[pyo3(name = "is_wild", signature = (tile, okey))]
fn is_wild_py(tile: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> PyResult<bool> {
    is_wild_inner(tile, okey).map_err(crate::error)
}

fn face_inner(
    tile: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
) -> Result<Option<serde_json::Value>, String> {
    let tile: serde_json::Value = crate::pyconv::FromPy::from_py(&tile)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::face(tile, okey)?;
    Ok(out)
}

/// `face`.
#[pyfunction]
#[pyo3(name = "face", signature = (tile, okey))]
fn face_py(py: Python<'_>, tile: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    face_inner(tile, okey)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn tile_points_inner(tile: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> Result<i64, String> {
    let tile: serde_json::Value = crate::pyconv::FromPy::from_py(&tile)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::tile_points(tile, okey)?;
    Ok(out)
}

/// `tile_points`.
#[pyfunction]
#[pyo3(name = "tile_points", signature = (tile, okey))]
fn tile_points_py(tile: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> PyResult<i64> {
    tile_points_inner(tile, okey).map_err(crate::error)
}

fn run_fit_inner(
    group: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    wrap: Option<bool>,
    ordered: Option<bool>,
) -> Result<Option<serde_json::Value>, String> {
    let group: serde_json::Value = crate::pyconv::FromPy::from_py(&group)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::run_fit(group, okey, wrap, ordered)?;
    Ok(out)
}

/// `run_fit`.
#[pyfunction]
#[pyo3(name = "run_fit", signature = (group, okey, wrap=false, ordered=false))]
fn run_fit_py(
    py: Python<'_>,
    group: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    wrap: Option<bool>,
    ordered: Option<bool>,
) -> PyResult<Py<PyAny>> {
    run_fit_inner(group, okey, wrap, ordered)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn set_fit_inner(group: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> Result<Option<i64>, String> {
    let group: serde_json::Value = crate::pyconv::FromPy::from_py(&group)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::set_fit(group, okey)?;
    Ok(out)
}

/// `set_fit`.
#[pyfunction]
#[pyo3(name = "set_fit", signature = (group, okey))]
fn set_fit_py(group: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> PyResult<Option<i64>> {
    set_fit_inner(group, okey).map_err(crate::error)
}

fn is_pair_inner(group: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> Result<bool, String> {
    let group: serde_json::Value = crate::pyconv::FromPy::from_py(&group)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::is_pair(group, okey)?;
    Ok(out)
}

/// `is_pair`.
#[pyfunction]
#[pyo3(name = "is_pair", signature = (group, okey))]
fn is_pair_py(group: Bound<'_, PyAny>, okey: Bound<'_, PyAny>) -> PyResult<bool> {
    is_pair_inner(group, okey).map_err(crate::error)
}

fn classify_inner(
    group: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    wrap: Option<bool>,
    ordered: Option<bool>,
) -> Result<Option<serde_json::Value>, String> {
    let group: serde_json::Value = crate::pyconv::FromPy::from_py(&group)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::classify(group, okey, wrap, ordered)?;
    Ok(out)
}

/// `classify`.
#[pyfunction]
#[pyo3(name = "classify", signature = (group, okey, wrap=false, ordered=false))]
fn classify_py(
    py: Python<'_>,
    group: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    wrap: Option<bool>,
    ordered: Option<bool>,
) -> PyResult<Py<PyAny>> {
    classify_inner(group, okey, wrap, ordered)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn ordered_meld_inner(
    group: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    kind: Bound<'_, PyAny>,
    wrap: Option<bool>,
) -> Result<Vec<serde_json::Value>, String> {
    let group: serde_json::Value = crate::pyconv::FromPy::from_py(&group)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let kind: serde_json::Value = crate::pyconv::FromPy::from_py(&kind)?;
    let out = port::ordered_meld(group, okey, kind, wrap)?;
    Ok(out)
}

/// `ordered_meld`.
#[pyfunction]
#[pyo3(name = "ordered_meld", signature = (group, okey, kind, wrap=false))]
fn ordered_meld_py(
    py: Python<'_>,
    group: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    kind: Bound<'_, PyAny>,
    wrap: Option<bool>,
) -> PyResult<Py<PyAny>> {
    ordered_meld_inner(group, okey, kind, wrap)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn rack_blocks_inner(slots: Bound<'_, PyAny>) -> Result<Vec<serde_json::Value>, String> {
    let slots: serde_json::Value = crate::pyconv::FromPy::from_py(&slots)?;
    let out = port::rack_blocks(slots)?;
    Ok(out)
}

/// `rack_blocks`.
#[pyfunction]
#[pyo3(name = "rack_blocks", signature = (slots))]
fn rack_blocks_py(py: Python<'_>, slots: Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    rack_blocks_inner(slots)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn evaluate_rack_inner(
    slots: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
) -> Result<serde_json::Value, String> {
    let slots: serde_json::Value = crate::pyconv::FromPy::from_py(&slots)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::evaluate_rack(slots, okey)?;
    Ok(out)
}

/// `evaluate_rack`.
#[pyfunction]
#[pyo3(name = "evaluate_rack", signature = (slots, okey))]
fn evaluate_rack_py(
    py: Python<'_>,
    slots: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    evaluate_rack_inner(slots, okey)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn best_melds_inner(
    hand: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    objective: Option<String>,
    wrap: Option<bool>,
) -> Result<serde_json::Value, String> {
    let hand: serde_json::Value = crate::pyconv::FromPy::from_py(&hand)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::best_melds(hand, okey, objective, wrap)?;
    Ok(out)
}

/// `best_melds`.
#[pyfunction]
#[pyo3(name = "best_melds", signature = (hand, okey, objective=String::from("score"), wrap=false))]
fn best_melds_py(
    py: Python<'_>,
    hand: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    #[pyo3(from_py_with = crate::py_str::optional_objective)] objective: Option<String>,
    wrap: Option<bool>,
) -> PyResult<Py<PyAny>> {
    best_melds_inner(hand, okey, objective, wrap)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn best_pairs_inner(
    hand: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
) -> Result<serde_json::Value, String> {
    let hand: serde_json::Value = crate::pyconv::FromPy::from_py(&hand)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::best_pairs(hand, okey)?;
    Ok(out)
}

/// `best_pairs`.
#[pyfunction]
#[pyo3(name = "best_pairs", signature = (hand, okey))]
fn best_pairs_py(
    py: Python<'_>,
    hand: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    best_pairs_inner(hand, okey)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn layout_slots_inner(
    groups: Bound<'_, PyAny>,
    rest: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
) -> Result<Vec<Option<String>>, String> {
    let groups: serde_json::Value = crate::pyconv::FromPy::from_py(&groups)?;
    let rest: serde_json::Value = crate::pyconv::FromPy::from_py(&rest)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let out = port::layout_slots(groups, rest, okey)?;
    Ok(out)
}

/// `layout_slots`.
#[pyfunction]
#[pyo3(name = "layout_slots", signature = (groups, rest, okey))]
fn layout_slots_py(
    py: Python<'_>,
    groups: Bound<'_, PyAny>,
    rest: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    layout_slots_inner(groups, rest, okey)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

fn auto_slots_inner(
    hand: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    mode: Bound<'_, PyAny>,
) -> Result<Vec<Option<String>>, String> {
    let hand: serde_json::Value = crate::pyconv::FromPy::from_py(&hand)?;
    let okey: serde_json::Value = crate::pyconv::FromPy::from_py(&okey)?;
    let mode: serde_json::Value = crate::pyconv::FromPy::from_py(&mode)?;
    let out = port::auto_slots(hand, okey, mode)?;
    Ok(out)
}

/// `auto_slots`.
#[pyfunction]
#[pyo3(name = "auto_slots", signature = (hand, okey, mode))]
fn auto_slots_py(
    py: Python<'_>,
    hand: Bound<'_, PyAny>,
    okey: Bound<'_, PyAny>,
    mode: Bound<'_, PyAny>,
) -> PyResult<Py<PyAny>> {
    auto_slots_inner(hand, okey, mode)
        .map_err(crate::error)
        .and_then(|v| crate::pyconv::ToPy::into_py(v, py))
}

#[cfg(feature = "python-module")]
#[pymodule]
#[pyo3(name = "_native")]
fn native_module(m: &Bound<'_, PyModule>) -> PyResult<()> {
    let _ = crate::NATIVE.set(m.py(), m.clone().unbind());
    m.add_function(wrap_pyfunction!(crate::unpickled_error, m)?)?;
    m.add_function(wrap_pyfunction!(crate::replay_error, m)?)?;
    m.add_function(wrap_pyfunction!(crate::okey_for_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::is_wild_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::face_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::tile_points_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::run_fit_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::set_fit_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::is_pair_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::classify_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::ordered_meld_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::rack_blocks_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::evaluate_rack_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::best_melds_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::best_pairs_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::layout_slots_py, m)?)?;
    m.add_function(wrap_pyfunction!(crate::auto_slots_py, m)?)?;
    Ok(())
}
