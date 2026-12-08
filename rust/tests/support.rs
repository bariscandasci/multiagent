use axum::{body::Body, http::Request, routing::get, Router};
use bcd_server::{app, config::Config, store::Store, users::{Backend, Users}, AppState};
use http_body_util::BodyExt;
use std::sync::Arc;
use tower::ServiceExt;

async fn state(dir: &std::path::Path) -> AppState {
    let cfg = Config {
        upstream: fake_python().await,
        root: dir.into(),
        admin_username: "boss".into(),
        admin_password: "pw".into(),
        ..Default::default()
    };
    AppState {
        cfg: Arc::new(cfg),
        store: Arc::new(Store::file(dir.join("data"))),
        users: Arc::new(Users::new(Backend::File(dir.join("kullanicilar.json")))),
        http: reqwest::Client::new(),
        db: None,
        hub: None,
    }
}

async fn fake_python() -> String {
    let r = Router::new().route("/api/ping", get(|| async { "pong" }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, r).await.unwrap() });
    format!("http://{addr}")
}

async fn json_of(r: axum::response::Response) -> serde_json::Value {
    serde_json::from_slice(&r.into_body().collect().await.unwrap().to_bytes()).unwrap()
}

#[tokio::test]
async fn ticket_flow_and_proxy() {
    let dir = tempfile::tempdir().unwrap();
    let a = app(state(dir.path()).await);
    let post = |body: &str, cookie: bool| {
        let mut r = Request::post("/api/support/tickets").header("content-type", "application/json");
        if cookie {
            r = r.header("authorization", "Basic Ym9zczpwdw==");
        }
        r.body(Body::from(body.to_string())).unwrap()
    };
    // Oturumsuz: kimlik kapısı Python'a aktarır (sahte yukarı akış 404); asla 2xx olmaz.
    assert!(!a.clone().oneshot(post("{}", false)).await.unwrap().status().is_success());
    assert_eq!(a.clone().oneshot(post(r#"{"body":" "}"#, true)).await.unwrap().status(), 400);
    let r = a.clone().oneshot(post(r#"{"kind":"bug","title":"T","body":"Merhaba"}"#, true)).await.unwrap();
    assert_eq!(r.status(), 200);
    let v = json_of(r).await;
    assert_eq!(v["kind"], "bug");
    assert_eq!(v["status"], "open");
    assert!(v["id"].as_str().unwrap().starts_with("t-"));
    let r = a.clone().oneshot(Request::get("/api/support/tickets").header("authorization", "Basic Ym9zczpwdw==").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(json_of(r).await["tickets"].as_array().unwrap().len(), 1);
    let r = a.clone().oneshot(Request::get("/api/ping").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(&r.into_body().collect().await.unwrap().to_bytes()[..], b"pong");

    // Rust.ta olmayan uçlar (ve Rust.ta yalnız GET olan yollardaki diğer yöntemler) Python.a gider.
    let a2 = app(state(dir.path()).await);
    let r = a2.oneshot(Request::patch("/api/account/privacy").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(r.status(), 404);
}
