//! WebSocket geçidi: istemci bağlantısını Rust sonlandırır, kareleri Python hub'ına (`/ws/office`) aktarır.
//! Hub durumu (kişiler, odalar, oyunlar) Python'da kaldığından kareler olduğu gibi taşınır.
use crate::AppState;
use axum::{
    extract::{ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade}, State},
    http::{header, HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest, protocol::frame::coding::CloseCode};

/// İstemciden Python'a iletilen başlıklar (kimlik çerezi/Basic, kaynak, vekil bilgisi).
const FORWARD: [&str; 6] = ["cookie", "authorization", "origin", "user-agent", "x-forwarded-for", "x-forwarded-proto"];

pub async fn office(State(st): State<AppState>, uri: Uri, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    if let Some(link) = crate::link::get() { return via_link(link, headers, ws).await; }
    let base = st.cfg.upstream.replacen("http", "ws", 1);
    let url = format!("{}{}", base.trim_end_matches('/'), uri.path_and_query().map(|p| p.as_str()).unwrap_or("/ws/office"));
    let mut req = match url.into_client_request() {
        Ok(r) => r,
        Err(_) => return StatusCode::BAD_GATEWAY.into_response(),
    };
    for name in FORWARD {
        if let Some(v) = headers.get(name) { req.headers_mut().insert(header::HeaderName::from_static(name), v.clone()); }
    }
    // Yukarı akış önce bağlanır: kimlik reddi (1008) istemciye el sıkışma hatası olarak döner.
    let upstream = match tokio_tungstenite::connect_async(req).await {
        Ok((s, _)) => s,
        Err(tungstenite::Error::Http(r)) => return StatusCode::from_u16(r.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY).into_response(),
        Err(e) => { tracing::warn!("ws yukarı akış bağlanamadı: {e}"); return StatusCode::BAD_GATEWAY.into_response(); }
    };
    ws.on_upgrade(move |client| relay(client, upstream))
}

type Upstream = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

fn to_up(m: Message) -> Option<tungstenite::Message> {
    Some(match m {
        Message::Text(t) => tungstenite::Message::text(t.as_str()),
        Message::Binary(b) => tungstenite::Message::binary(b.to_vec()),
        Message::Ping(b) => tungstenite::Message::Ping(b.to_vec().into()),
        Message::Pong(b) => tungstenite::Message::Pong(b.to_vec().into()),
        Message::Close(c) => tungstenite::Message::Close(c.map(|c| tungstenite::protocol::CloseFrame { code: CloseCode::from(c.code), reason: c.reason.as_str().into() })),
    })
}

fn to_client(m: tungstenite::Message) -> Option<Message> {
    Some(match m {
        tungstenite::Message::Text(t) => Message::Text(t.as_str().into()),
        tungstenite::Message::Binary(b) => Message::Binary(b.to_vec().into()),
        tungstenite::Message::Ping(b) => Message::Ping(b.to_vec().into()),
        tungstenite::Message::Pong(b) => Message::Pong(b.to_vec().into()),
        tungstenite::Message::Close(c) => Message::Close(c.map(|c| CloseFrame { code: u16::from(c.code), reason: c.reason.as_str().into() })),
        tungstenite::Message::Frame(_) => return None,
    })
}

async fn relay(client: WebSocket, upstream: Upstream) {
    let (mut c_tx, mut c_rx) = client.split();
    let (mut u_tx, mut u_rx) = upstream.split();
    let up = async {
        while let Some(Ok(m)) = c_rx.next().await {
            let close = matches!(m, Message::Close(_));
            if let Some(m) = to_up(m) { if u_tx.send(m).await.is_err() { break; } }
            if close { break; }
        }
        let _ = u_tx.close().await;
    };
    let down = async {
        while let Some(Ok(m)) = u_rx.next().await {
            let close = matches!(m, tungstenite::Message::Close(_));
            if let Some(m) = to_client(m) { if c_tx.send(m).await.is_err() { break; } }
            if close { break; }
        }
        let _ = c_tx.close().await;
    };
    // Biri bitince diğeri de kapanır.
    tokio::select! { _ = up => {}, _ = down => {} }
}

/// Çoğullanmış hat: bağlantı Rust'ta sonlanır, kareler `gid` ile hub'a gider.
async fn via_link(link: std::sync::Arc<crate::link::Link>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    use crate::link::Out;
    let mut fwd = std::collections::HashMap::new();
    for name in FORWARD {
        if let Some(v) = headers.get(name).and_then(|v| v.to_str().ok()) { fwd.insert(name.to_string(), v.to_string()); }
    }
    let gid = hex::encode(rand::random::<[u8; 8]>());
    let Some(mut out) = link.open(&gid, fwd).await else { return StatusCode::FORBIDDEN.into_response() };
    use crate::metrics::{self as mx, Verdict};
    use std::sync::atomic::Ordering::Relaxed;
    // Aşırı büyük kare: axum 1009 ile kapatır (okuma hatası), hub'a hiç ulaşmaz.
    ws.max_message_size(mx::max_frame()).on_upgrade(move |socket| async move {
        let (mut tx, mut rx) = socket.split();
        let mut bucket = mx::Bucket::new();
        mx::OPEN.fetch_add(1, Relaxed);
        loop {
            tokio::select! {
                m = rx.next() => match m {
                    Some(Ok(Message::Text(t))) => match bucket.take() {
                        Verdict::Pass => { mx::FRAMES_IN.fetch_add(1, Relaxed); if !link.signal(&gid, t.as_str()) { link.message(&gid, t.as_str()) } }
                        Verdict::Drop => { mx::DROPPED.fetch_add(1, Relaxed); }
                        Verdict::Close => { mx::RATE_CLOSED.fetch_add(1, Relaxed); let _ = tx.send(Message::Close(Some(CloseFrame { code: 1008, reason: "hız sınırı".into() }))).await; let _ = tokio::time::timeout(std::time::Duration::from_secs(1), async { while let Some(Ok(_)) = rx.next().await {} }).await; break; }
                    },
                    Some(Ok(Message::Binary(b))) => if let Ok(t) = std::str::from_utf8(&b) { mx::FRAMES_IN.fetch_add(1, Relaxed); link.message(&gid, t) },
                    Some(Ok(Message::Ping(_))) | Some(Ok(Message::Pong(_))) => {}
                    Some(Err(_)) => { mx::OVERSIZE.fetch_add(1, Relaxed); let _ = tx.send(Message::Close(Some(CloseFrame { code: 1009, reason: "kare çok büyük".into() }))).await; let _ = tokio::time::timeout(std::time::Duration::from_secs(1), async { while let Some(Ok(_)) = rx.next().await {} }).await; break }
                    _ => break,
                },
                o = out.recv() => match o {
                    Some(Out::Text(t)) => { mx::FRAMES_OUT.fetch_add(1, Relaxed); if tx.send(Message::Text(t.as_ref().into())).await.is_err() { break; } }
                    Some(Out::Close(code)) => { let _ = tx.send(Message::Close(Some(CloseFrame { code, reason: "".into() }))).await; break; }
                    None => break,
                },
            }
        }
        mx::OPEN.fetch_sub(1, Relaxed);
        link.closed(&gid);
    })
}
