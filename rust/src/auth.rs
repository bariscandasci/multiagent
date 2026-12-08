//! Kimlik: oturum çerezi / Basic Auth doğrulaması Python'da kalır (iptal edilmiş oturum,
//! devre dışı hesap, 2FA kuralları aynen geçerli). Rust, istek başlıklarını `/api/account`'a
//! iletir ve dönen `username` değerini kullanır.
use axum::http::{header, HeaderMap};

pub async fn username(http: &reqwest::Client, upstream: &str, headers: &HeaderMap) -> Option<String> {
    let mut req = http.get(format!("{upstream}/api/account"));
    for name in [header::COOKIE, header::AUTHORIZATION] {
        if let Some(v) = headers.get(&name) {
            req = req.header(name, v);
        }
    }
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: serde_json::Value = resp.json().await.ok()?;
    let name = body.get("username")?.as_str()?.trim().to_string();
    (!name.is_empty()).then_some(name)
}
