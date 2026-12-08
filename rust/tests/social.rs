//! Hub bildirimleri ve presence: sahte Python köprüsü, gerçek SQLite.
use axum::{body::Body, extract::State, http::Request, routing::{get, post}, Json, Router};
use bcd_server::{app, config::Config, db::Db, hub::Hub, session::hash_password, store::Store, users::{Backend, Users}, AppState};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tower::ServiceExt;

type Log = Arc<Mutex<Vec<Value>>>;

async fn fake_hub(log: Log) -> String {
    let r = Router::new()
        .route("/internal/hub/notify", post(|State(l): State<Log>, headers: axum::http::HeaderMap, Json(b): Json<Value>| async move {
            assert_eq!(headers["x-internal-token"], "tok");
            l.lock().unwrap().push(b);
            Json(json!({"ok": true}))
        }))
        .route("/internal/hub/presence", get(|| async { Json(json!({"online": ["veli"], "statuses": {"veli": "busy"}})) }))
        .with_state(log);
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, r).await.unwrap() });
    format!("http://{addr}")
}

async fn j(r: axum::response::Response) -> (u16, Value) {
    (r.status().as_u16(), serde_json::from_slice(&r.into_body().collect().await.unwrap().to_bytes()).unwrap_or(Value::Null))
}

#[tokio::test]
async fn notifications_and_presence() {
    let dir = tempfile::tempdir().unwrap();
    let hash = hash_password("pw2");
    std::fs::write(dir.path().join("kullanicilar.json"), json!({"users": [{"username": "veli", "name": "Veli", "title": "Dev", "password_hash": hash, "role": "employee"}]}).to_string()).unwrap();
    let log: Log = Default::default();
    let upstream = fake_hub(log.clone()).await;
    let cfg = Config { upstream: upstream.clone(), root: dir.path().into(), admin_username: "boss".into(), admin_password: "pw".into(), internal_token: "tok".into(), ..Default::default() };
    let http = reqwest::Client::new();
    let st = AppState {
        cfg: Arc::new(cfg.clone()),
        store: Arc::new(Store::file(dir.path().join("data"))),
        users: Arc::new(Users::new(Backend::File(dir.path().join("kullanicilar.json")))),
        db: Some(Arc::new(Db::connect("", dir.path()).await.unwrap())),
        hub: Some(Arc::new(Hub::new(http.clone(), &upstream, "tok"))),
        http,
    };
    let a = app(st);
    let boss = "Basic Ym9zczpwdw=="; // boss:pw
    let veli = format!("Basic {}", base64_of("veli:pw2"));
    let call = |m: &str, p: &str, auth: &str, body: Option<Value>| {
        let mut r = Request::builder().method(m).uri(p).header("authorization", auth);
        let body = match body { Some(b) => { r = r.header("content-type", "application/json"); Body::from(b.to_string()) } None => Body::empty() };
        let a = a.clone();
        let req = r.body(body).unwrap();
        async move { j(a.oneshot(req).await.unwrap()).await }
    };

    assert_eq!(call("POST", "/api/social/requests", boss, Some(json!({"username": "veli"}))).await, (200, json!({"status": "pending"})));
    assert_eq!(log.lock().unwrap().last().unwrap(), &json!({"users": ["veli", "boss"], "payload": {"type": "social", "event": "request"}}));
    assert_eq!(call("POST", "/api/social/requests/boss/accept", &veli, None).await.0, 200);
    assert_eq!(log.lock().unwrap().last().unwrap()["payload"]["event"], "accepted");

    let (code, msg) = call("POST", "/api/social/dm/veli", boss, Some(json!({"text": "hi"}))).await;
    assert_eq!(code, 200);
    let n = log.lock().unwrap().last().unwrap().clone();
    assert_eq!(n["payload"]["type"], "dm");
    assert_eq!(n["payload"]["message"], msg);

    call("POST", "/api/social/dm/veli/typing", boss, None).await;
    assert_eq!(log.lock().unwrap().last().unwrap(), &json!({"users": ["veli"], "payload": {"type": "dm_typing", "from": "boss"}}));

    let (_, ov) = call("GET", "/api/social", boss, None).await;
    assert_eq!(ov["friends"][0]["online"], true);
    assert_eq!(ov["friends"][0]["status"], "busy");
    assert_eq!(ov["friends"][0]["last"]["text"], "hi");

    // Arkadaş olmayana typing bildirimi gitmez.
    let before = log.lock().unwrap().len();
    call("POST", "/api/social/dm/nobody/typing", boss, None).await;
    assert_eq!(log.lock().unwrap().len(), before);
    // Giriş yok -> kimlik kapısı isteği Python'a aktarır (bu testte sahte yukarı akış 404 döner); asla 200 olmaz.
    assert_ne!(call("GET", "/api/social", "Basic eDp5", None).await.0, 200);
}

fn base64_of(s: &str) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    STANDARD.encode(s)
}
