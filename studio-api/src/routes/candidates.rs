use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::require_admin;
use crate::db::log_event;
use crate::error::AppError;
use crate::models::CandidatePoolDto;
use crate::routes::worker::download_shopee_images_detailed;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct ListCandidatesQuery {
    pub keyword: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct ListCandidatesResponse {
    pub candidates: Vec<CandidatePoolDto>,
    pub keywords: Vec<String>,
    pub total: usize,
}

#[derive(Debug, Deserialize)]
pub struct EnqueueCandidateItem {
    pub candidate_id: i64,
    #[serde(default = "default_video_count")]
    pub video_count: i64,
    #[serde(default)]
    pub scenario_hints: Vec<String>,
}

fn default_video_count() -> i64 {
    1
}

#[derive(Debug, Deserialize)]
pub struct EnqueueCandidatesRequest {
    pub items: Vec<EnqueueCandidateItem>,
}

#[derive(Debug, Serialize)]
pub struct EnqueueCandidatesResponse {
    pub created_items: Vec<i64>,
    pub created_jobs: Vec<i64>,
    pub skipped: Vec<Value>,
}

pub async fn list_candidates(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListCandidatesQuery>,
) -> Result<Json<ListCandidatesResponse>, AppError> {
    require_admin(&headers, &state.config)?;
    let limit = query.limit.unwrap_or(100).clamp(1, 300);
    let kw_filter = query
        .keyword
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let out = state
        .db
        .with_conn(move |conn| {
            let mut kw_stmt = conn.prepare(
                "SELECT keyword FROM candidate_pool
                 GROUP BY keyword
                 ORDER BY MAX(updated_at) DESC",
            )?;
            let keywords = kw_stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;

            let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<CandidatePoolDto> {
                let imgs_json: String = r.get(22)?;
                let image_urls: Vec<String> = serde_json::from_str(&imgs_json).unwrap_or_default();
                Ok(CandidatePoolDto {
                    id: r.get(0)?,
                    keyword_id: r.get(1)?,
                    keyword: r.get(2)?,
                    product_id: r.get(3)?,
                    listing_id: r.get(4)?,
                    platform: r.get(5)?,
                    title: r.get(6)?,
                    shop_name: r.get(7)?,
                    product_url: r.get(8)?,
                    affiliate_url: r.get(9)?,
                    price: r.get(10)?,
                    commission_snapshot: r.get(11)?,
                    commission_pct: r.get(12)?,
                    commission_xtra: r.get::<_, i64>(13)? != 0,
                    rating: r.get(14)?,
                    review_count: r.get(15)?,
                    shop_rating: r.get(16)?,
                    shop_badge: r.get(17)?,
                    sold_total: r.get(18)?,
                    sold_30d: r.get(19)?,
                    selection_score: r.get(20)?,
                    selection_reason: r.get(21)?,
                    image_urls,
                    created_at: r.get(23)?,
                    updated_at: r.get(24)?,
                })
            };

            let candidates = if let Some(kw) = kw_filter {
                let mut stmt = conn.prepare(
                    "SELECT id, keyword_id, keyword, product_id, listing_id, platform, title, shop_name,
                            product_url, affiliate_url, price, commission_snapshot, commission_pct,
                            commission_xtra, rating, review_count, shop_rating, shop_badge,
                            sold_total, sold_30d, selection_score, selection_reason, image_urls_json,
                            created_at, updated_at
                     FROM candidate_pool
                     WHERE LOWER(keyword) = LOWER(?1)
                     ORDER BY selection_score DESC, updated_at DESC
                     LIMIT ?2",
                )?;
                let rows = stmt
                    .query_map(params![kw, limit], map_row)?
                    .collect::<Result<Vec<_>, _>>()?;
                rows
            } else {
                let mut stmt = conn.prepare(
                    "SELECT id, keyword_id, keyword, product_id, listing_id, platform, title, shop_name,
                            product_url, affiliate_url, price, commission_snapshot, commission_pct,
                            commission_xtra, rating, review_count, shop_rating, shop_badge,
                            sold_total, sold_30d, selection_score, selection_reason, image_urls_json,
                            created_at, updated_at
                     FROM candidate_pool
                     ORDER BY updated_at DESC, selection_score DESC
                     LIMIT ?1",
                )?;
                let rows = stmt
                    .query_map([limit], map_row)?
                    .collect::<Result<Vec<_>, _>>()?;
                rows
            };

            let total = candidates.len();
            Ok(ListCandidatesResponse {
                candidates,
                keywords,
                total,
            })
        })
        .await?;

    Ok(Json(out))
}

pub async fn enqueue_candidates(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<EnqueueCandidatesRequest>,
) -> Result<(StatusCode, Json<EnqueueCandidatesResponse>), AppError> {
    require_admin(&headers, &state.config)?;
    if req.items.is_empty() {
        return Err(AppError::BadRequest("Pilih minimal 1 produk.".to_string()));
    }

    let mut created_items = Vec::new();
    let mut created_jobs = Vec::new();
    let mut skipped = Vec::new();

    for entry in req.items {
        let video_count = entry.video_count.clamp(1, 5) as usize;
        let cand_id = entry.candidate_id;

        let loaded: Option<(Option<i64>, i64, i64, String, String, String)> = state
            .db
            .with_conn(move |conn| {
                conn.query_row(
                    "SELECT keyword_id, product_id, listing_id, title, platform, image_urls_json
                     FROM candidate_pool WHERE id = ?1",
                    [cand_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                )
                .optional()
                .map_err(AppError::from)
            })
            .await?;

        let Some((keyword_id, product_id, listing_id, title, _platform, imgs_json)) = loaded else {
            skipped.push(json!({ "candidate_id": cand_id, "reason": "kandidat tidak ditemukan" }));
            continue;
        };

        // Reuse existing product_images if already downloaded, else fetch from allowlisted Shopee CDN.
        let existing_img_count: i64 = state
            .db
            .with_conn(move |conn| {
                conn.query_row(
                    "SELECT COUNT(1) FROM product_images WHERE product_id = ?1",
                    [product_id],
                    |r| r.get(0),
                )
                .map_err(AppError::from)
            })
            .await?;

        let downloaded = if existing_img_count == 0 {
            let urls: Vec<String> = serde_json::from_str(&imgs_json).unwrap_or_default();
            let (imgs, dl_err) =
                download_shopee_images_detailed(&state.config.media_dir, listing_id, &urls).await;
            if imgs.is_empty() {
                let reason = dl_err
                    .unwrap_or_else(|| "foto asli produk gagal diunduh dari CDN".to_string());
                tracing::warn!(candidate_id = cand_id, listing_id, %reason, "candidate enqueue skipped");
                skipped.push(json!({
                    "candidate_id": cand_id,
                    "title": title,
                    "reason": reason
                }));
                continue;
            }
            imgs
        } else {
            Vec::new()
        };

        let hints = entry.scenario_hints;
        let (new_items, new_jobs) = state
            .db
            .with_immediate_tx(move |tx| {
                if !downloaded.is_empty() {
                    tx.execute(
                        "UPDATE product_images SET is_selected = 0 WHERE product_id = ?1",
                        [product_id],
                    )?;
                    for (slide_no, rel_path, _bytes_len) in &downloaded {
                        let is_sel = if *slide_no == 1 { 1 } else { 0 };
                        tx.execute(
                            "INSERT INTO product_images
                             (product_id, listing_id, slide_no, local_path, quality_score, quality_reason, is_selected)
                             VALUES (?1, ?2, ?3, ?4, 8.0, 'shopee_cdn_selected', ?5)",
                            params![product_id, listing_id, slide_no, rel_path, is_sel],
                        )?;
                    }
                } else {
                    // Ensure at least one photo is marked is_selected = 1.
                    let has_sel: i64 = tx.query_row(
                        "SELECT COUNT(1) FROM product_images WHERE product_id = ?1 AND is_selected = 1",
                        [product_id],
                        |r| r.get(0),
                    )?;
                    if has_sel == 0 {
                        tx.execute(
                            "UPDATE product_images SET is_selected = 1
                             WHERE id = (SELECT id FROM product_images WHERE product_id = ?1 ORDER BY slide_no ASC LIMIT 1)",
                            [product_id],
                        )?;
                    }
                }

                tx.execute(
                    "UPDATE platform_listings SET is_primary = 0 WHERE product_id = ?1",
                    [product_id],
                )?;
                tx.execute(
                    "UPDATE platform_listings SET is_primary = 1, match_status = 'PRIMARY' WHERE id = ?1",
                    [listing_id],
                )?;

                let mut item_ids = Vec::with_capacity(video_count);
                let mut job_ids = Vec::with_capacity(video_count);
                for idx in 1..=video_count {
                    tx.execute(
                        "INSERT INTO content_items (product_id, primary_listing_id, status, storyboard_mode, qc_mode)
                         VALUES (?1, ?2, 'DRAFTED', 'ai_recommend', 'full_chain')",
                        params![product_id, listing_id],
                    )?;
                    let item_id = tx.last_insert_rowid();
                    let hint = hints
                        .get(idx - 1)
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    let payload = json!({
                        "content_item_id": item_id,
                        "variant_index": idx,
                        "variant_total": video_count,
                        "scenario_hint": hint,
                    })
                    .to_string();
                    tx.execute(
                        "INSERT INTO worker_jobs (content_item_id, keyword_id, job_type, status, payload_json)
                         VALUES (?1, ?2, 'gemini_prompt', 'PENDING', ?3)",
                        params![item_id, keyword_id, payload],
                    )?;
                    let job_id = tx.last_insert_rowid();
                    log_event(
                        tx,
                        Some(item_id),
                        "admin",
                        "candidate_enqueued",
                        json!({
                            "candidate_id": cand_id,
                            "variant_index": idx,
                            "variant_total": video_count,
                            "job_id": job_id,
                        }),
                    )?;
                    item_ids.push(item_id);
                    job_ids.push(job_id);
                }

                Ok((item_ids, job_ids))
            })
            .await?;

        created_items.extend(new_items);
        created_jobs.extend(new_jobs);
    }

    if !created_jobs.is_empty() {
        state.emit_event(
            "candidates_enqueued",
            json!({ "items": created_items.len(), "jobs": created_jobs.len() }),
        );
    }

    Ok((
        StatusCode::CREATED,
        Json(EnqueueCandidatesResponse {
            created_items,
            created_jobs,
            skipped,
        }),
    ))
}

pub async fn delete_candidate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Result<Json<Value>, AppError> {
    require_admin(&headers, &state.config)?;
    let n = state
        .db
        .with_conn(move |conn| {
            let affected = conn.execute("DELETE FROM candidate_pool WHERE id = ?1", [id])?;
            Ok(affected)
        })
        .await?;
    if n == 0 {
        return Err(AppError::NotFound(format!("kandidat {id} tidak ditemukan")));
    }
    state.emit_event("candidates_updated", json!({ "deleted_id": id }));
    Ok(Json(json!({ "deleted": true, "id": id })))
}
