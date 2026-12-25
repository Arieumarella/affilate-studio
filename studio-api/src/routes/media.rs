use std::io::SeekFrom;
use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use rusqlite::OptionalExtension;
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::auth::require_admin;
use crate::error::AppError;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct MediaQuery {
    pub kind: Option<String>,
    pub slide: Option<i64>,
    pub image_id: Option<i64>,
}

pub async fn serve_media(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Query(query): Query<MediaQuery>,
) -> Result<Response, AppError> {
    require_admin(&headers, &state.config)?;
    serve_media_inner(state, headers, id, query).await
}

pub async fn serve_worker_media(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Query(query): Query<MediaQuery>,
) -> Result<Response, AppError> {
    crate::auth::require_worker(&headers, &state.config)?;
    serve_media_inner(state, headers, id, query).await
}

async fn serve_media_inner(
    state: AppState,
    headers: HeaderMap,
    id: i64,
    query: MediaQuery,
) -> Result<Response, AppError> {
    let kind = query
        .kind
        .unwrap_or_else(|| "video".to_string())
        .to_lowercase();
    if !matches!(kind.as_str(), "video" | "ref" | "thumb") {
        return Err(AppError::BadRequest(
            "kind harus salah satu dari: video, ref, thumb".to_string(),
        ));
    }

    let kind_for_db = kind.clone();
    let stored_path: Option<String> = state
        .db
        .with_conn(move |conn| match kind_for_db.as_str() {
            "video" => conn
                .query_row(
                    "SELECT preview_video_path FROM content_items WHERE id = ?1",
                    [id],
                    |r| r.get::<_, Option<String>>(0),
                )
                .optional()
                .map(|o| o.flatten())
                .map_err(AppError::from),
            "thumb" => conn
                .query_row(
                    "SELECT thumb_path FROM content_items WHERE id = ?1",
                    [id],
                    |r| r.get::<_, Option<String>>(0),
                )
                .optional()
                .map(|o| o.flatten())
                .map_err(AppError::from),
            "ref" => {
                if let Some(image_id) = query.image_id {
                    conn.query_row(
                        "SELECT pi.local_path
                         FROM content_items ci
                         JOIN product_images pi ON pi.product_id = ci.product_id
                         WHERE ci.id = ?1 AND pi.id = ?2
                         LIMIT 1",
                        rusqlite::params![id, image_id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(AppError::from)
                } else if let Some(slide) = query.slide {
                    conn.query_row(
                        "SELECT pi.local_path
                         FROM content_items ci
                         JOIN product_images pi ON pi.product_id = ci.product_id
                         WHERE ci.id = ?1 AND pi.slide_no = ?2
                         ORDER BY pi.is_selected DESC, pi.id ASC
                         LIMIT 1",
                        rusqlite::params![id, slide],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(AppError::from)
                } else {
                    conn.query_row(
                        "SELECT pi.local_path
                         FROM content_items ci
                         JOIN product_images pi ON pi.product_id = ci.product_id
                         WHERE ci.id = ?1 AND pi.is_selected = 1
                         ORDER BY pi.slide_no ASC
                         LIMIT 1",
                        [id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(AppError::from)
                }
            }
            _ => unreachable!(),
        })
        .await?;

    let rel_path = stored_path
        .ok_or_else(|| AppError::NotFound(format!("Media {kind} untuk item {id} tidak ditemukan")))?;

    let full_path = resolve_safe_media_path(&state.config.media_dir, &rel_path)?;
    let mut file = tokio::fs::File::open(&full_path)
        .await
        .map_err(|_| AppError::NotFound("File media tidak ditemukan di disk".to_string()))?;
    let total_len = file.metadata().await?.len();

    let content_type = mime_guess::from_path(&full_path)
        .first_or_octet_stream()
        .to_string();

    if let Some(range_header) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        let Some((start, end)) = parse_byte_range(range_header, total_len) else {
            return Ok(Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
                .header(header::CACHE_CONTROL, "private")
                .body(Body::empty())
                .unwrap());
        };

        let chunk_len = end - start + 1;
        file.seek(SeekFrom::Start(start)).await?;
        let mut buf = vec![0u8; chunk_len as usize];
        file.read_exact(&mut buf).await?;

        let mut resp = Response::new(Body::from(buf));
        *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
        let h = resp.headers_mut();
        h.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_str(&content_type)
                .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
        );
        h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
        h.insert(
            header::CONTENT_RANGE,
            HeaderValue::from_str(&format!("bytes {start}-{end}/{total_len}"))
                .unwrap_or_else(|_| HeaderValue::from_static("bytes */0")),
        );
        h.insert(
            header::CONTENT_LENGTH,
            HeaderValue::from_str(&chunk_len.to_string())
                .unwrap_or_else(|_| HeaderValue::from_static("0")),
        );
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private"));
        return Ok(resp);
    }

    let mut buf = Vec::with_capacity(total_len as usize);
    file.read_to_end(&mut buf).await?;

    let mut resp = Response::new(Body::from(buf));
    *resp.status_mut() = StatusCode::OK;
    let h = resp.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&content_type)
            .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
    );
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&total_len.to_string())
            .unwrap_or_else(|_| HeaderValue::from_static("0")),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private"));
    Ok(resp)
}

pub fn resolve_safe_media_path(media_dir: &Path, stored_path: &str) -> Result<PathBuf, AppError> {
    let rel = Path::new(stored_path);
    if stored_path.trim().is_empty()
        || rel.is_absolute()
        || rel.components().any(|c| matches!(c, Component::ParentDir))
    {
        return Err(AppError::Forbidden("Path media tidak diizinkan".to_string()));
    }

    let base = std::fs::canonicalize(media_dir)
        .map_err(|_| AppError::NotFound("Direktori media tidak ditemukan".to_string()))?;
    let candidate = base.join(rel);
    let canonical = std::fs::canonicalize(&candidate)
        .map_err(|_| AppError::NotFound("File media tidak ditemukan".to_string()))?;

    if !canonical.starts_with(&base) {
        return Err(AppError::Forbidden("Path traversal terdeteksi".to_string()));
    }

    Ok(canonical)
}

fn parse_byte_range(header_val: &str, total_len: u64) -> Option<(u64, u64)> {
    if total_len == 0 {
        return None;
    }
    let spec = header_val.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;

    if start_s.is_empty() {
        let suffix_len: u64 = end_s.parse().ok()?;
        if suffix_len == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix_len);
        return Some((start, total_len - 1));
    }

    let start: u64 = start_s.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.is_empty() {
        total_len - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}
