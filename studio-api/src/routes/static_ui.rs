use axum::body::Body;
use axum::http::{header, HeaderValue, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rust_embed::RustEmbed;
use serde_json::json;

#[derive(RustEmbed)]
#[folder = "../studio-web/dist"]
struct EmbeddedUi;

pub async fn serve_embedded_ui(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');

    // Never return SPA HTML for unknown /api/* routes.
    if raw_path == "api" || raw_path.starts_with("api/") {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({
                "error": "NOT_FOUND",
                "message": "Endpoint API tidak ditemukan"
            })),
        )
            .into_response();
    }

    let path = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    if let Some(file) = EmbeddedUi::get(path) {
        let mime = mime_guess::from_path(path).first_or_octet_stream();
        let cache = if path.starts_with("assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        return build_asset_response(file.data.into_owned(), mime.as_ref(), cache);
    }

    // SPA fallback to index.html for browser navigation routes.
    if let Some(index) = EmbeddedUi::get("index.html") {
        return build_asset_response(
            index.data.into_owned(),
            "text/html; charset=utf-8",
            "no-cache",
        );
    }

    (
        StatusCode::NOT_FOUND,
        Json(json!({
            "error": "UI_NOT_BUILT",
            "message": "studio-web/dist belum di-build"
        })),
    )
        .into_response()
}

fn build_asset_response(bytes: Vec<u8>, content_type: &str, cache_control: &str) -> Response {
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    let headers = resp.headers_mut();
    if let Ok(val) = HeaderValue::from_str(content_type) {
        headers.insert(header::CONTENT_TYPE, val);
    }
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if cache_control.starts_with("public") {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        }),
    );
    resp
}
