use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::Deserialize;
use serde_json::json;

use crate::auth::require_admin;
use crate::db::log_event;
use crate::error::AppError;
use crate::models::KeywordRow;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct ListKeywordsQuery {
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateKeywordRequest {
    pub keyword: String,
    pub niche: Option<String>,
    pub platform_target: Option<String>,
    pub source: Option<String>,
}

pub async fn list_keywords(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListKeywordsQuery>,
) -> Result<Json<Vec<KeywordRow>>, AppError> {
    require_admin(&headers, &state.config)?;

    let status_filter = query.status;
    let rows = state
        .db
        .with_conn(move |conn| {
            let mut out = Vec::new();
            if let Some(status) = status_filter {
                let mut stmt = conn.prepare(
                    "SELECT id, keyword, niche, platform_target, status, source, created_at
                     FROM research_keywords
                     WHERE status = ?1
                     ORDER BY created_at DESC, id DESC",
                )?;
                let iter = stmt.query_map([status], row_to_keyword)?;
                for r in iter {
                    out.push(r?);
                }
            } else {
                let mut stmt = conn.prepare(
                    "SELECT id, keyword, niche, platform_target, status, source, created_at
                     FROM research_keywords
                     ORDER BY created_at DESC, id DESC",
                )?;
                let iter = stmt.query_map([], row_to_keyword)?;
                for r in iter {
                    out.push(r?);
                }
            }
            Ok(out)
        })
        .await?;

    Ok(Json(rows))
}

pub async fn create_keyword(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateKeywordRequest>,
) -> Result<(StatusCode, Json<KeywordRow>), AppError> {
    require_admin(&headers, &state.config)?;

    let keyword = req.keyword.trim().to_string();
    if keyword.is_empty() {
        return Err(AppError::BadRequest("keyword tidak boleh kosong".to_string()));
    }

    let platform_target = req
        .platform_target
        .unwrap_or_else(|| "both".to_string())
        .to_lowercase();
    if !matches!(platform_target.as_str(), "tiktok" | "shopee" | "both") {
        return Err(AppError::BadRequest(
            "platform_target harus salah satu dari: tiktok, shopee, both".to_string(),
        ));
    }

    let source = req
        .source
        .unwrap_or_else(|| "manual".to_string())
        .to_lowercase();
    if !matches!(source.as_str(), "hermes_cron" | "telegram" | "manual") {
        return Err(AppError::BadRequest(
            "source harus salah satu dari: hermes_cron, telegram, manual".to_string(),
        ));
    }

    let niche = req.niche.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

    let (row, job_id) = state
        .db
        .with_immediate_tx(move |tx| {
            tx.execute(
                "INSERT INTO research_keywords (keyword, niche, platform_target, status, source)
                 VALUES (?1, ?2, ?3, 'PENDING', ?4)",
                rusqlite::params![keyword, niche, platform_target, source],
            )?;
            let kw_id = tx.last_insert_rowid();

            let payload_json = serde_json::to_string(&json!({
                "keyword_id": kw_id,
                "keyword": keyword,
                "niche": niche,
                "platform_target": platform_target,
            }))?;

            tx.execute(
                "INSERT INTO worker_jobs (keyword_id, job_type, status, payload_json)
                 VALUES (?1, 'research', 'PENDING', ?2)",
                rusqlite::params![kw_id, payload_json],
            )?;
            let job_id = tx.last_insert_rowid();

            log_event(
                tx,
                None,
                &source,
                "keyword_created",
                json!({ "keyword_id": kw_id, "job_id": job_id, "keyword": keyword }),
            )?;

            let row = tx.query_row(
                "SELECT id, keyword, niche, platform_target, status, source, created_at
                 FROM research_keywords WHERE id = ?1",
                [kw_id],
                row_to_keyword,
            )?;
            Ok((row, job_id))
        })
        .await?;

    state.emit_event(
        "keyword_created",
        json!({ "keyword_id": row.id, "job_id": job_id, "keyword": row.keyword }),
    );

    Ok((StatusCode::CREATED, Json(row)))
}

fn row_to_keyword(row: &rusqlite::Row<'_>) -> rusqlite::Result<KeywordRow> {
    Ok(KeywordRow {
        id: row.get(0)?,
        keyword: row.get(1)?,
        niche: row.get(2)?,
        platform_target: row.get(3)?,
        status: row.get(4)?,
        source: row.get(5)?,
        created_at: row.get(6)?,
    })
}
