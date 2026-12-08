use axum::{body::Body, http::Request, routing::get, Json, Router};
use bcd_server::{app, config::Config, store::Store, AppState};
use http_body_util::BodyExt;
use std::sync::Arc;
use tower::ServiceExt;

async fn fake_python() -> String {
    let r = Router::new()
        .route(
            "/api/account",
            get(|h: axum::http::HeaderMap| async move {
                if h.get("cookie").is_some() {
                    Ok(Json(serde_json::json!({"username": "ali"})))
                } else {
                    Err(axum::http::StatusCode::UNAUTHORIZED)
                }
            }),
        )
        .route("/api/ping", get(|| async { "pong" }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, r).await.unwrap() });
    format!("http://{addr}")
}

async fn state(dir: &std::path::Path) -> AppState {
    let cfg = Config { bind: String::new(), upstream: fake_python().await, root: dir.into(), database_url: String::new() };
    AppState { cfg: Arc::new(cfg), store: Arc::new(Store::file(dir.join("data"))), http: reqwest::Client::new() }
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
            r = r.header("cookie", "bcd_session=x");
        }
        r.body(Body::from(body.to_string())).unwrap()
    };
    assert_eq!(a.clone().oneshot(post("{}", false)).await.unwrap().status(), 401);
    assert_eq!(a.clone().oneshot(post(r#"{"body":" "}"#, true)).await.unwrap().status(), 400);
    let r = a.clone().oneshot(post(r#"{"kind":"bug","title":"T","body":"Merhaba"}"#, true)).await.unwrap();
    assert_eq!(r.status(), 200);
    let v = json_of(r).await;
    assert_eq!(v["kind"], "bug");
    assert_eq!(v["status"], "open");
    assert!(v["id"].as_str().unwrap().starts_with("t-"));
    let r = a.clone().oneshot(Request::get("/api/support/tickets").header("cookie", "x=1").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(json_of(r).await["tickets"].as_array().unwrap().len(), 1);
    let r = a.oneshot(Request::get("/api/ping").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(&r.into_body().collect().await.unwrap().to_bytes()[..], b"pong");
}
