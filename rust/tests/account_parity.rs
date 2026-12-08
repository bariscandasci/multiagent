//! Python (`api/account.py`) çıktısıyla birebir karşılaştırma. Fixture:
//! `python scripts/gen_rust_parity_fixture.py > rust/tests/fixtures/parity.json`
use axum::{body::Body, http::Request};
use bcd_server::{app, config::Config, store::Store, users::{Backend, Users}, AppState};
use http_body_util::BodyExt;
use serde_json::Value;
use std::sync::Arc;
use tower::ServiceExt;

#[tokio::test]
async fn matches_python() {
    let fx: Value = serde_json::from_str(include_str!("fixtures/parity.json")).unwrap();
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("kullanicilar.json"), fx["users"].to_string()).unwrap();
    let cfg = Config {
        upstream: "http://127.0.0.1:1".into(),
        root: dir.path().into(),
        admin_username: "boss".into(),
        admin_password: "founder-pass-1".into(),
        session_secret: "s3cret".into(),
        ..Default::default()
    };
    let st = AppState {
        cfg: Arc::new(cfg),
        store: Arc::new(Store::file(dir.path().into())),
        users: Arc::new(Users::new(Backend::File(dir.path().join("kullanicilar.json")))),
        http: reqwest::Client::new(),
        db: None,
        hub: None,
    };
    let a = app(st);
    for (name, case) in fx["cases"].as_object().unwrap() {
        for path in ["/api/account", "/api/account/prefs"] {
            let mut r = Request::get(path);
            for (k, v) in case["headers"].as_object().unwrap() {
                r = r.header(k, v.as_str().unwrap());
            }
            let resp = a.clone().oneshot(r.body(Body::empty()).unwrap()).await.unwrap();
            let want = &case[path];
            // Oturumsuz istek kimlik kapısında Python'a aktarılır (bu testte yukarı akış yok → 502); yanıtı e2e doğrular.
            if want["status"].as_u64() == Some(401) && resp.status().as_u16() == 502 { continue; }
            assert_eq!(resp.status().as_u16() as u64, want["status"].as_u64().unwrap(), "{name} {path} status");
            let got: Value = serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
            assert_eq!(got, want["body"], "{name} {path} body");
        }
    }
}
