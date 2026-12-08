//! Python hub'ına tek çoğullanmış WebSocket hattı (`/internal/hub/link`).
//! Hat açıkken istemci bağlantıları Rust'ta sonlanır; kareler `gid` ile hat üzerinden taşınır ve
//! hub'ın tek olay yayını Rust'ta bağlantılara dağıtılır. Hat yoksa `ws.rs` bağlantı başına aktarıma düşer.
use crate::config::Config;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex, OnceLock},
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest};

pub enum Out { Text(Arc<str>), Close(u16) }

struct Conn { out: mpsc::UnboundedSender<Out>, pending: Option<oneshot::Sender<bool>>, peer: String, room: String }

pub struct Link {
    tx: Mutex<Option<mpsc::UnboundedSender<String>>>,
    conns: Mutex<HashMap<String, Conn>>,
    connected: AtomicBool,
}

static LINK: OnceLock<Arc<Link>> = OnceLock::new();

pub fn get() -> Option<Arc<Link>> {
    LINK.get().filter(|l| l.connected.load(Ordering::Relaxed)).cloned()
}

/// Hattı arka planda kurar ve koparsa yeniden bağlanır. `INTERNAL_TOKEN` boşsa başlamaz.
pub fn start(cfg: &Config) {
    if cfg.internal_token.is_empty() { return; }
    let link = Arc::new(Link { tx: Mutex::new(None), conns: Mutex::new(HashMap::new()), connected: AtomicBool::new(false) });
    if LINK.set(link.clone()).is_err() { return; }
    let url = format!("{}/internal/hub/link", cfg.upstream.replacen("http", "ws", 1).trim_end_matches('/'));
    let token = cfg.internal_token.clone();
    tokio::spawn(async move {
        loop {
            if let Err(e) = link.run(&url, &token).await { tracing::debug!("hub hattı: {e}"); }
            link.reset();
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
}

impl Link {
    async fn run(&self, url: &str, token: &str) -> Result<(), String> {
        let mut req = url.into_client_request().map_err(|e| e.to_string())?;
        req.headers_mut().insert("x-internal-token", token.parse().map_err(|_| "token".to_string())?);
        let (ws, _) = tokio_tungstenite::connect_async(req).await.map_err(|e| e.to_string())?;
        let (mut w, mut r) = ws.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        *self.tx.lock().unwrap() = Some(tx);
        self.connected.store(true, Ordering::Relaxed);
        tracing::info!("hub hattı bağlandı");
        let writer = tokio::spawn(async move {
            while let Some(m) = rx.recv().await { if w.send(tungstenite::Message::text(m)).await.is_err() { break; } }
        });
        while let Some(Ok(m)) = r.next().await {
            if let tungstenite::Message::Text(t) = m { self.dispatch(t.as_str()); }
        }
        writer.abort();
        Ok(())
    }

    /// Hat koptu: hub durumu gitti, istemciler yeniden bağlansın (1012).
    fn reset(&self) {
        self.connected.store(false, Ordering::Relaxed);
        *self.tx.lock().unwrap() = None;
        for (_, c) in self.conns.lock().unwrap().drain() {
            if let Some(p) = c.pending { let _ = p.send(false); }
            let _ = c.out.send(Out::Close(1012));
        }
    }

    fn dispatch(&self, text: &str) {
        let Ok(m) = serde_json::from_str::<Value>(text) else { return };
        let gid = m["gid"].as_str().unwrap_or("");
        let mut conns = self.conns.lock().unwrap();
        match m["op"].as_str() {
            Some("accept") => { if let Some(p) = conns.get_mut(gid).and_then(|c| c.pending.take()) { let _ = p.send(true); } }
            Some("reject") => { if let Some(c) = conns.remove(gid) { if let Some(p) = c.pending { let _ = p.send(false); } } }
            Some("send") => {
                let frame: Arc<str> = m["frame"].as_str().unwrap_or("").into();
                for g in m["gids"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                    if let Some(c) = conns.get(g) { let _ = c.out.send(Out::Text(frame.clone())); }
                }
            }
            Some("voice") => { if let Some(c) = conns.get_mut(gid) { c.peer = m["peer"].as_str().unwrap_or("").to_string(); c.room = m["room"].as_str().unwrap_or("").to_string(); } }
            Some("close") => { if let Some(c) = conns.remove(gid) { let _ = c.out.send(Out::Close(m["code"].as_u64().unwrap_or(1000) as u16)); } }
            _ => {}
        }
    }

    fn post(&self, v: Value) -> bool {
        self.tx.lock().unwrap().as_ref().map(|t| t.send(v.to_string()).is_ok()).unwrap_or(false)
    }

    /// Yeni istemci: hub kabul ederse çıkış kanalı döner.
    pub async fn open(&self, gid: &str, headers: HashMap<String, String>) -> Option<mpsc::UnboundedReceiver<Out>> {
        let (out, rx) = mpsc::unbounded_channel();
        let (ptx, prx) = oneshot::channel();
        self.conns.lock().unwrap().insert(gid.to_string(), Conn { out, pending: Some(ptx), peer: String::new(), room: String::new() });
        if !self.post(json!({"op": "open", "gid": gid, "headers": headers})) { self.conns.lock().unwrap().remove(gid); return None; }
        match tokio::time::timeout(Duration::from_secs(5), prx).await {
            Ok(Ok(true)) => Some(rx),
            _ => { self.conns.lock().unwrap().remove(gid); None }
        }
    }

    /// Sinyal hızlı yolu: gönderen ve hedef aynı sesli odadaysa kare hub'a uğramadan iletilir
    /// (hub yalnız canlılık için `touch` alır). Karar verilemezse `false` → hub'a normal akış.
    pub fn signal(&self, gid: &str, text: &str) -> bool {
        if !text.contains("\"signal\"") { return false; }
        let Ok(m) = serde_json::from_str::<Value>(text) else { return false };
        if m["type"].as_str() != Some("signal") || !m["data"].is_object() { return false; }
        let Some(to) = m["to"].as_str() else { return false };
        let conns = self.conns.lock().unwrap();
        let Some(me) = conns.get(gid).filter(|c| !c.room.is_empty() && !c.peer.is_empty() && c.peer != to) else { return false };
        let targets: Vec<&Conn> = conns.values().filter(|c| c.peer == to && c.room == me.room).collect();
        if targets.is_empty() { return false; }
        let frame: Arc<str> = json!({"type": "signal", "from": me.peer, "data": m["data"]}).to_string().into();
        for c in targets { let _ = c.out.send(Out::Text(frame.clone())); }
        drop(conns);
        self.post(json!({"op": "touch", "gid": gid}));
        crate::metrics::SIGNALS_FAST.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        true
    }

    pub fn message(&self, gid: &str, data: &str) { self.post(json!({"op": "msg", "gid": gid, "data": data})); }

    pub fn closed(&self, gid: &str) {
        if self.conns.lock().unwrap().remove(gid).is_some() { self.post(json!({"op": "close", "gid": gid})); }
    }
}
