//! Taşınmamış tüm istekleri Python sunucusuna aktarır.
use crate::AppState;
use axum::{
    body::Body,
    extract::State,
    http::{header, Request, Response, StatusCode},
};
use futures_util::TryStreamExt;

pub async fn forward(State(st): State<AppState>, req: Request<Body>) -> Response<Body> {
    // İç köprü yalnız Rust → Python arasındadır; dışarıdan iletilmez.
    if req.uri().path().starts_with("/internal/") {
        return Response::builder().status(StatusCode::NOT_FOUND).body(Body::from("Not Found")).unwrap();
    }
    let (parts, body) = req.into_parts();
    let pq = parts.uri.path_and_query().map(|p| p.as_str()).unwrap_or("/");
    let mut out = st.http.request(parts.method.clone(), format!("{}{}", st.cfg.upstream, pq));
    for (k, v) in parts.headers.iter() {
        // Host korunur: Python `request.base_url` (davet bağlantısı, OAuth dönüş adresi) herkese açık adresi görsün.
        if k != header::CONNECTION && k != header::CONTENT_LENGTH {
            out = out.header(k, v);
        }
    }
    let stream = body.into_data_stream().map_err(std::io::Error::other);
    out = out.body(reqwest::Body::wrap_stream(stream));
    match out.send().await {
        Ok(r) => {
            let mut b = Response::builder().status(r.status());
            for (k, v) in r.headers() {
                if k != header::TRANSFER_ENCODING && k != header::CONNECTION {
                    b = b.header(k, v);
                }
            }
            b.body(Body::from_stream(r.bytes_stream())).unwrap()
        }
        Err(e) => Response::builder()
            .status(StatusCode::BAD_GATEWAY)
            .body(Body::from(format!("upstream hatası: {e}")))
            .unwrap(),
    }
}
