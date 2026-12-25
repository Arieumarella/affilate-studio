use std::path::{Component, Path, PathBuf};

use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use base64::Engine as _;
use chrono::{DateTime, NaiveDateTime, Utc};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::auth::{require_admin, require_worker};
use crate::db::{ensure_worker_row, log_event};
use crate::error::AppError;
use crate::models::{ContentItemDetailDto, QueueCountsDto, WorkerStatusDto};
use crate::routes::items::load_item_detail;
use crate::routes::settings::load_auto_pick_config;
use crate::scoring::{
    is_valid_canonical_url, parse_id_number, pick_best_candidate_with_photos, score_candidates,
    CandidateInput, CandidateWithPhotos, DisqualifiedCandidate, PhotoCandidate, SnapshotPrev,
};
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct WorkerStatusQuery {
    pub worker_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WorkerControlRequest {
    pub worker_id: Option<String>,
    pub action: String,
    pub max_jobs_per_run: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct WorkerHeartbeatRequest {
    pub worker_id: Option<String>,
    pub status: String,
    pub current_job_id: Option<i64>,
    pub last_error_code: Option<String>,
    pub last_error_msg: Option<String>,
    pub last_screenshot_path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WorkerClaimRequest {
    pub worker_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawCandidateInput {
    pub platform: String,
    pub shop_name: String,
    pub title: String,
    pub category: Option<String>,
    pub product_url: String,
    pub affiliate_url: Option<String>,
    pub price: Option<f64>,
    pub commission_snapshot: Option<f64>,
    pub commission_pct: f64,
    #[serde(default)]
    pub commission_xtra: bool,
    #[serde(default = "default_true")]
    pub affiliate_active: bool,
    pub rating: f64,
    pub review_count: Option<i64>,
    pub review_count_raw: Option<String>,
    pub shop_rating: Option<f64>,
    pub shop_badge: Option<String>,
    pub sold_total: Option<i64>,
    pub sold_total_raw: Option<String>,
    pub sold_30d: Option<i64>,
    pub sold_30d_raw: Option<String>,
    pub rank_position: Option<i64>,
    #[serde(default = "default_true")]
    pub stock_ok: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct SubmitCandidatesRequest {
    pub keyword_id: i64,
    pub worker_id: Option<String>,
    pub candidates: Vec<RawCandidateInput>,
}

#[derive(Debug, Serialize)]
pub struct RankedCandidateOutput {
    pub rank: usize,
    pub product_id: i64,
    pub listing_id: i64,
    pub platform: String,
    pub shop_name: String,
    pub title: String,
    pub product_url: String,
    pub affiliate_url: Option<String>,
    pub weighted_rating: f64,
    pub velocity_per_day: f64,
    pub velocity_source: String,
    pub selection_score: f64,
    pub selection_reason: String,
}

#[derive(Debug, Serialize)]
pub struct SubmitCandidatesResponse {
    pub keyword_id: i64,
    pub ranked: Vec<RankedCandidateOutput>,
    pub disqualified: Vec<DisqualifiedCandidate>,
}

#[derive(Debug, Deserialize)]
pub struct UploadedMedia {
    pub filename: Option<String>,
    pub content_base64: Option<String>,
    pub relative_path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CandidatePhotoSubmission {
    pub listing_id: i64,
    pub slide_no: i64,
    pub local_path: Option<String>,
    pub content_base64: Option<String>,
    pub filename: Option<String>,
    pub file_size_bytes: Option<u64>,
    pub width: i32,
    pub height: i32,
    pub content_hash: Option<String>,
    pub quality_score: f64,
    pub quality_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SceneSubmission {
    pub scene_no: i64,
    pub mode: Option<String>,
    pub beat_summary_id: Option<String>,
    pub prompt_en: Option<String>,
    pub status: Option<String>,
    pub clip_local_path: Option<String>,
    pub preview_path: Option<String>,
    pub error_code: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CompleteJobRequest {
    pub worker_id: Option<String>,
    pub job_id: i64,
    #[serde(default = "default_true")]
    pub success: bool,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub debug_screenshot: Option<UploadedMedia>,

    // Research completion
    pub product_url: Option<String>,
    pub affiliate_url: Option<String>,
    pub ranked_listing_ids: Option<Vec<i64>>,
    pub photos: Option<Vec<CandidatePhotoSubmission>>,

    // Gemini prompt completion
    pub gemini_chat_url: Option<String>,
    pub voiceover_id: Option<String>,
    pub caption_tiktok: Option<String>,
    pub hashtags_tiktok: Option<String>,
    pub caption_shopee: Option<String>,
    pub hashtags_shopee: Option<String>,
    pub scenes: Option<Vec<SceneSubmission>>,

    // Flow render completion
    pub flow_project_url: Option<String>,
    pub preview_video: Option<UploadedMedia>,
    pub thumb_image: Option<UploadedMedia>,
}

pub async fn worker_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<WorkerStatusQuery>,
) -> Result<Json<WorkerStatusDto>, AppError> {
    require_admin(&headers, &state.config)?;

    let worker_id = query
        .worker_id
        .unwrap_or_else(|| "default".to_string());
    let offline_secs = state.config.worker_offline_secs;

    let dto = state
        .db
        .with_conn(move |conn| {
            let worker_row = conn
                .query_row(
                    "SELECT id, status, desired_action, max_jobs_per_run, current_job_id,
                            last_error_code, last_error_msg, last_screenshot_path, last_seen_at
                     FROM workers WHERE id = ?1",
                    [&worker_id],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, Option<String>>(2)?,
                            r.get::<_, i64>(3)?,
                            r.get::<_, Option<i64>>(4)?,
                            r.get::<_, Option<String>>(5)?,
                            r.get::<_, Option<String>>(6)?,
                            r.get::<_, Option<String>>(7)?,
                            r.get::<_, Option<String>>(8)?,
                        ))
                    },
                )
                .optional()?;

            let queues = load_queue_counts(conn)?;

            let Some((id, mut status, desired_action, max_jobs_per_run, current_job_id, last_error_code, last_error_msg, last_screenshot_path, last_seen_at)) = worker_row else {
                return Ok(WorkerStatusDto {
                    id: worker_id,
                    status: "OFFLINE".to_string(),
                    desired_action: None,
                    max_jobs_per_run: 3,
                    current_job_id: None,
                    last_error_code: None,
                    last_error_msg: None,
                    last_screenshot_path: None,
                    last_seen_at: None,
                    queues,
                });
            };

            if is_worker_stale(last_seen_at.as_deref(), offline_secs) {
                status = "OFFLINE".to_string();
            }

            Ok(WorkerStatusDto {
                id,
                status,
                desired_action,
                max_jobs_per_run,
                current_job_id,
                last_error_code,
                last_error_msg,
                last_screenshot_path,
                last_seen_at,
                queues,
            })
        })
        .await?;

    Ok(Json(dto))
}

pub async fn worker_control(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<WorkerControlRequest>,
) -> Result<Json<Value>, AppError> {
    require_admin(&headers, &state.config)?;

    let action = req.action.trim().to_uppercase();
    if !matches!(
        action.as_str(),
        "START_BATCH" | "RESUME" | "STOP_GRACEFUL" | "STOP_NOW"
    ) {
        return Err(AppError::BadRequest(
            "action harus salah satu dari: START_BATCH, RESUME, STOP_GRACEFUL, STOP_NOW"
                .to_string(),
        ));
    }

    let worker_id = req.worker_id.unwrap_or_else(|| "default".to_string());
    let max_jobs = req.max_jobs_per_run.map(|n| n.clamp(1, 30));

    let result = state
        .db
        .with_immediate_tx(move |tx| {
            ensure_worker_row(tx, &worker_id)?;
            if let Some(mj) = max_jobs {
                tx.execute(
                    "UPDATE workers SET desired_action = ?1, max_jobs_per_run = ?2 WHERE id = ?3",
                    rusqlite::params![action, mj, worker_id],
                )?;
            } else {
                tx.execute(
                    "UPDATE workers SET desired_action = ?1 WHERE id = ?2",
                    rusqlite::params![action, worker_id],
                )?;
            }
            let current_max: i64 = tx.query_row(
                "SELECT max_jobs_per_run FROM workers WHERE id = ?1",
                [&worker_id],
                |r| r.get(0),
            )?;
            log_event(
                tx,
                None,
                "admin",
                "worker_control",
                json!({ "worker_id": worker_id, "action": action, "max_jobs_per_run": current_max }),
            )?;
            Ok(json!({
                "worker_id": worker_id,
                "desired_action": action,
                "max_jobs_per_run": current_max,
            }))
        })
        .await?;

    state.emit_event("worker_control", result.clone());
    Ok(Json(result))
}

pub async fn worker_heartbeat(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<WorkerHeartbeatRequest>,
) -> Result<Json<Value>, AppError> {
    require_worker(&headers, &state.config)?;

    let worker_id = req.worker_id.unwrap_or_else(|| "default".to_string());
    let status = req.status.trim().to_uppercase();
    let allowed = [
        "OFFLINE",
        "IDLE_STANDBY",
        "STARTING",
        "RUNNING",
        "PAUSED_AUTH",
        "PAUSED_ERROR",
        "STOPPING",
    ];
    if !allowed.contains(&status.as_str()) {
        return Err(AppError::BadRequest(format!("status worker tidak valid: {status}")));
    }

    let result = state
        .db
        .with_immediate_tx(move |tx| {
            ensure_worker_row(tx, &worker_id)?;
            let (desired_action, max_jobs_per_run): (Option<String>, i64) = tx.query_row(
                "SELECT desired_action, max_jobs_per_run FROM workers WHERE id = ?1",
                [&worker_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;

            tx.execute(
                "UPDATE workers
                 SET status = ?1,
                     desired_action = NULL,
                     current_job_id = ?2,
                     last_error_code = ?3,
                     last_error_msg = ?4,
                     last_screenshot_path = COALESCE(?5, last_screenshot_path),
                     last_seen_at = datetime('now')
                 WHERE id = ?6",
                rusqlite::params![
                    status,
                    req.current_job_id,
                    req.last_error_code,
                    req.last_error_msg,
                    req.last_screenshot_path,
                    worker_id,
                ],
            )?;

            Ok(json!({
                "worker_id": worker_id,
                "status": status,
                "desired_action": desired_action,
                "max_jobs_per_run": max_jobs_per_run,
            }))
        })
        .await?;

    state.emit_event("worker_heartbeat", result.clone());
    Ok(Json(result))
}

pub async fn worker_claim(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<WorkerClaimRequest>,
) -> Result<Json<Value>, AppError> {
    require_worker(&headers, &state.config)?;

    let worker_id = req.worker_id.unwrap_or_else(|| "default".to_string());

    let claimed = state
        .db
        .with_immediate_tx(move |tx| {
            ensure_worker_row(tx, &worker_id)?;

            // Auto-recover stale LOCKED jobs left behind if worker laptop crashed/closed mid-job.
            // Free stages (gemini_prompt/research) safely return to PENDING after 15 min.
            tx.execute(
                "UPDATE worker_jobs
                 SET status = 'PENDING', worker_id = NULL, locked_at = NULL,
                     error_message = 'Auto-unlock setelah worker terputus > 15 menit'
                 WHERE status = 'LOCKED'
                   AND job_type IN ('gemini_prompt', 'research')
                   AND locked_at IS NOT NULL
                   AND locked_at < datetime('now', '-15 minutes')",
                [],
            )?;
            // Paid Flow stages are NEVER auto-retried (anti double-billing); mark FAILED clearly.
            let mut stale_flow_stmt = tx.prepare(
                "SELECT id, content_item_id FROM worker_jobs
                 WHERE status = 'LOCKED'
                   AND job_type = 'flow_render'
                   AND locked_at IS NOT NULL
                   AND locked_at < datetime('now', '-25 minutes')",
            )?;
            let stale_flows = stale_flow_stmt
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stale_flow_stmt);
            for (sj_id, s_item_id) in stale_flows {
                let msg = "Worker terputus saat render Google Flow > 25 menit (cek riwayat Flow dulu sebelum Coba Ulang).";
                tx.execute(
                    "UPDATE worker_jobs SET status = 'FAILED', error_message = ?1 WHERE id = ?2",
                    rusqlite::params![msg, sj_id],
                )?;
                if let Some(iid) = s_item_id {
                    tx.execute(
                        "UPDATE content_items SET status = 'RENDER_FAILED', reject_reason = ?1, updated_at = datetime('now')
                         WHERE id = ?2 AND status = 'RENDERING'",
                        rusqlite::params![msg, iid],
                    )?;
                }
            }

            // Prioritize finishing in-flight videos (flow_render -> gemini_prompt -> research)
            // so complete videos reach Meja QC instead of leaving items stuck in RENDERING.
            let job_opt: Option<(i64, Option<i64>, Option<i64>, String, Option<String>, i64)> = tx
                .query_row(
                    "SELECT id, content_item_id, keyword_id, job_type, payload_json, attempts
                     FROM worker_jobs
                     WHERE status = 'PENDING'
                     ORDER BY
                       CASE job_type
                         WHEN 'flow_render' THEN 1
                         WHEN 'gemini_prompt' THEN 2
                         WHEN 'research' THEN 3
                         ELSE 4
                       END ASC,
                       created_at ASC,
                       id ASC
                     LIMIT 1",
                    [],
                    |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get(3)?,
                            r.get(4)?,
                            r.get(5)?,
                        ))
                    },
                )
                .optional()?;

            let Some((job_id, content_item_id, keyword_id, job_type, payload_json, attempts)) = job_opt else {
                return Ok(None);
            };

            let updated = tx.execute(
                "UPDATE worker_jobs
                 SET status = 'LOCKED',
                     worker_id = ?1,
                     locked_at = datetime('now'),
                     attempts = attempts + 1
                 WHERE id = ?2 AND status = 'PENDING'",
                rusqlite::params![worker_id, job_id],
            )?;
            if updated == 0 {
                return Ok(None);
            }

            if job_type == "research" {
                if let Some(kw_id) = keyword_id {
                    tx.execute(
                        "UPDATE research_keywords SET status = 'SEARCHING' WHERE id = ?1",
                        [kw_id],
                    )?;
                }
            }

            tx.execute(
                "UPDATE workers SET current_job_id = ?1, status = 'RUNNING', last_seen_at = datetime('now') WHERE id = ?2",
                rusqlite::params![job_id, worker_id],
            )?;

            let payload_val: Value = payload_json
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_else(|| json!({}));

            Ok(Some(json!({
                "id": job_id,
                "content_item_id": content_item_id,
                "keyword_id": keyword_id,
                "job_type": job_type,
                "payload": payload_val,
                "attempts": attempts + 1,
            })))
        })
        .await?;

    if let Some(ref job) = claimed {
        state.emit_event("job_claimed", job.clone());
    }
    Ok(Json(json!({ "job": claimed })))
}

pub async fn worker_submit_candidates(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SubmitCandidatesRequest>,
) -> Result<Json<SubmitCandidatesResponse>, AppError> {
    require_worker(&headers, &state.config)?;

    if req.candidates.is_empty() {
        return Err(AppError::BadRequest(
            "candidates tidak boleh kosong".to_string(),
        ));
    }

    let response = state
        .db
        .with_immediate_tx(move |tx| {
            let kw_exists: Option<i64> = tx
                .query_row(
                    "SELECT id FROM research_keywords WHERE id = ?1",
                    [req.keyword_id],
                    |r| r.get(0),
                )
                .optional()?;
            if kw_exists.is_none() {
                return Err(AppError::NotFound(format!(
                    "keyword {} tidak ditemukan",
                    req.keyword_id
                )));
            }

            let cfg = load_auto_pick_config(tx)?;
            let now = Utc::now();

            let mut scoring_inputs = Vec::with_capacity(req.candidates.len());
            let mut fingerprints = Vec::with_capacity(req.candidates.len());

            for raw in &req.candidates {
                let platform = raw.platform.trim().to_lowercase();
                if !matches!(platform.as_str(), "tiktok" | "shopee") {
                    return Err(AppError::BadRequest(format!(
                        "platform tidak valid: {}",
                        raw.platform
                    )));
                }

                let review_count = raw
                    .review_count
                    .or_else(|| raw.review_count_raw.as_deref().and_then(parse_id_number))
                    .unwrap_or(0);
                let sold_total = raw
                    .sold_total
                    .or_else(|| raw.sold_total_raw.as_deref().and_then(parse_id_number));
                let sold_30d = raw
                    .sold_30d
                    .or_else(|| raw.sold_30d_raw.as_deref().and_then(parse_id_number));

                let fingerprint = compute_fingerprint(&platform, &raw.product_url, &raw.title);
                fingerprints.push(fingerprint.clone());

                let cooldown_active: bool = tx
                    .query_row(
                        "SELECT CASE WHEN cooldown_until IS NOT NULL AND datetime(cooldown_until) > datetime('now')
                                     THEN 1 ELSE 0 END
                         FROM products WHERE fingerprint = ?1",
                        [&fingerprint],
                        |r| r.get::<_, i64>(0).map(|v| v != 0),
                    )
                    .optional()?
                    .unwrap_or(false);

                // Find previous snapshot >= 24h old for true velocity delta.
                let prev_row: Option<(Option<i64>, String)> = tx
                    .query_row(
                        "SELECT sold_total, captured_at
                         FROM listing_snapshots
                         WHERE platform = ?1 AND product_url = ?2
                           AND datetime(captured_at) <= datetime('now', '-24 hours')
                         ORDER BY captured_at DESC
                         LIMIT 1",
                        rusqlite::params![&platform, &raw.product_url],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;

                let prev_snapshot = prev_row.and_then(|(prev_sold, captured_at)| {
                    let dt = parse_sqlite_datetime(&captured_at)?;
                    let elapsed_hours = (now - dt).num_seconds() as f64 / 3600.0;
                    Some(SnapshotPrev {
                        sold_total: prev_sold,
                        elapsed_hours,
                    })
                });

                // Always record current snapshot for future delta computation.
                tx.execute(
                    "INSERT INTO listing_snapshots
                     (platform, product_url, sold_total, sold_30d, review_count, rating, commission_pct)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    rusqlite::params![
                        &platform,
                        &raw.product_url,
                        sold_total,
                        sold_30d,
                        review_count,
                        raw.rating,
                        raw.commission_pct,
                    ],
                )?;

                scoring_inputs.push(CandidateInput {
                    platform,
                    shop_name: raw.shop_name.clone(),
                    title: raw.title.clone(),
                    category: raw.category.clone(),
                    product_url: raw.product_url.clone(),
                    affiliate_url: raw.affiliate_url.clone(),
                    price: raw.price,
                    commission_snapshot: raw.commission_snapshot,
                    commission_pct: raw.commission_pct,
                    commission_xtra: raw.commission_xtra,
                    affiliate_active: raw.affiliate_active,
                    rating: raw.rating,
                    review_count,
                    shop_rating: raw.shop_rating,
                    shop_badge: raw.shop_badge.clone(),
                    sold_total,
                    sold_30d,
                    rank_position: raw.rank_position,
                    stock_ok: raw.stock_ok,
                    cooldown_active,
                    prev_snapshot,
                });
            }

            let ranking = score_candidates(&scoring_inputs, &cfg);
            let mut ranked_out = Vec::with_capacity(ranking.eligible.len());

            for sc in ranking.eligible {
                let c = &scoring_inputs[sc.input_index];
                let fp = &fingerprints[sc.input_index];

                tx.execute(
                    "INSERT OR IGNORE INTO products (fingerprint, source, title)
                     VALUES (?1, ?2, ?3)",
                    rusqlite::params![fp, &c.platform, &c.title],
                )?;
                let product_id: i64 = tx.query_row(
                    "SELECT id FROM products WHERE fingerprint = ?1",
                    [fp],
                    |r| r.get(0),
                )?;

                let is_primary = if sc.rank == 1 { 1 } else { 0 };
                let match_status = if sc.rank == 1 { "PRIMARY" } else { "UNVERIFIED" };
                tx.execute(
                    "INSERT INTO platform_listings (
                        product_id, platform, is_primary, match_status, shop_name,
                        product_url, affiliate_url, price_snapshot, commission_snapshot,
                        commission_pct, commission_xtra, rating_snapshot, review_count_snapshot,
                        shop_rating_snapshot, shop_badge, sold_total_snapshot, sold_30d_snapshot,
                        rank_position, weighted_rating, velocity_per_day, velocity_source,
                        selection_score, selection_reason, stock_ok
                    ) VALUES (
                        ?1, ?2, ?3, ?4, ?5,
                        ?6, ?7, ?8, ?9,
                        ?10, ?11, ?12, ?13,
                        ?14, ?15, ?16, ?17,
                        ?18, ?19, ?20, ?21,
                        ?22, ?23, ?24
                    )",
                    rusqlite::params![
                        product_id,
                        &c.platform,
                        is_primary,
                        match_status,
                        &c.shop_name,
                        &c.product_url,
                        &c.affiliate_url,
                        c.price,
                        c.commission_snapshot,
                        c.commission_pct,
                        if c.commission_xtra { 1 } else { 0 },
                        c.rating,
                        c.review_count,
                        c.shop_rating,
                        &c.shop_badge,
                        c.sold_total,
                        c.sold_30d,
                        c.rank_position,
                        sc.weighted_rating,
                        sc.velocity_per_day,
                        sc.velocity_source.as_str(),
                        sc.selection_score,
                        &sc.selection_reason,
                        if c.stock_ok { 1 } else { 0 },
                    ],
                )?;
                let listing_id = tx.last_insert_rowid();

                ranked_out.push(RankedCandidateOutput {
                    rank: sc.rank,
                    product_id,
                    listing_id,
                    platform: c.platform.clone(),
                    shop_name: c.shop_name.clone(),
                    title: c.title.clone(),
                    product_url: c.product_url.clone(),
                    affiliate_url: c.affiliate_url.clone(),
                    weighted_rating: sc.weighted_rating,
                    velocity_per_day: sc.velocity_per_day,
                    velocity_source: sc.velocity_source.as_str().to_string(),
                    selection_score: sc.selection_score,
                    selection_reason: sc.selection_reason,
                });
            }

            Ok(SubmitCandidatesResponse {
                keyword_id: req.keyword_id,
                ranked: ranked_out,
                disqualified: ranking.disqualified,
            })
        })
        .await?;

    Ok(Json(response))
}

#[derive(Debug, Deserialize)]
pub struct ShopeeImportCandidate {
    #[serde(flatten)]
    pub base: RawCandidateInput,
    #[serde(default)]
    pub image_urls: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct ShopeeImportRequest {
    pub keyword: String,
    pub worker_id: Option<String>,
    #[serde(default)]
    pub auto_queue: bool,
    pub candidates: Vec<ShopeeImportCandidate>,
}

const SHOPEE_CDN_PREFIX: &str = "https://down-id.img.susercontent.com/file/";
const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;

pub fn is_allowed_shopee_image_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if !trimmed.starts_with(SHOPEE_CDN_PREFIX) {
        return false;
    }
    let rest = &trimmed[SHOPEE_CDN_PREFIX.len()..];
    !rest.is_empty() && !rest.contains("..") && !rest.contains('\\')
}

fn sniff_image_ext(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some("jpg");
    }
    if bytes.len() >= 8 && bytes[0..8] == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] {
        return Some("png");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("webp");
    }
    None
}

pub(crate) async fn download_shopee_images_detailed(
    media_dir: &Path,
    listing_id: i64,
    urls: &[String],
) -> (Vec<(i64, String, usize)>, Option<String>) {
    let Ok(client) = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
    else {
        return (Vec::new(), Some("gagal inisialisasi HTTP client untuk CDN".to_string()));
    };

    if urls.is_empty() {
        return (Vec::new(), Some("produk tidak memiliki URL foto di daftar kandidat".to_string()));
    }

    let mut saved = Vec::new();
    let mut last_err: Option<String> = None;
    let mut slide_no = 1i64;
    for raw_url in urls.iter().take(5) {
        if saved.len() >= 3 {
            break;
        }
        let trimmed = raw_url.trim();
        if !is_allowed_shopee_image_url(trimmed) {
            tracing::warn!(listing_id, url = trimmed, "shopee image rejected by allowlist");
            last_err = Some("URL foto tidak sesuai allowlist CDN Shopee".to_string());
            continue;
        }
        let resp = match client
            .get(trimmed)
            .header("Referer", "https://shopee.co.id/")
            .header("Accept", "image/jpeg,image/png,image/webp,*/*;q=0.8")
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                tracing::warn!(listing_id, url = trimmed, error = %e, "shopee image request failed");
                last_err = Some(format!("koneksi ke CDN Shopee gagal: {e}"));
                continue;
            }
        };
        let status = resp.status();
        if !status.is_success() {
            tracing::warn!(listing_id, url = trimmed, %status, "shopee image HTTP error");
            last_err = Some(format!("CDN Shopee menolak unduhan (HTTP {status})"));
            continue;
        }
        let bytes = match resp.bytes().await {
            Ok(b) => b,
            Err(e) => {
                tracing::warn!(listing_id, url = trimmed, error = %e, "shopee image body read failed");
                last_err = Some(format!("gagal membaca byte foto dari CDN: {e}"));
                continue;
            }
        };
        if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
            tracing::warn!(listing_id, url = trimmed, len = bytes.len(), "shopee image invalid size");
            last_err = Some(format!("ukuran foto tidak valid ({} byte)", bytes.len()));
            continue;
        }
        let Some(ext) = sniff_image_ext(&bytes) else {
            tracing::warn!(listing_id, url = trimmed, len = bytes.len(), "shopee image unsupported format");
            last_err = Some("format file foto bukan JPEG/PNG/WebP".to_string());
            continue;
        };
        let fname = format!("shopee_{listing_id}_s{slide_no}.{ext}");
        match write_media_bytes(media_dir, "product_images", &fname, &bytes) {
            Ok(rel) => {
                saved.push((slide_no, rel, bytes.len()));
                slide_no += 1;
            }
            Err(e) => {
                tracing::warn!(listing_id, fname, error = %e, "shopee image write failed");
                last_err = Some(format!("gagal menyimpan foto ke server: {e}"));
            }
        }
    }
    (saved, last_err)
}

pub(crate) async fn download_shopee_images(
    media_dir: &Path,
    listing_id: i64,
    urls: &[String],
) -> Vec<(i64, String, usize)> {
    download_shopee_images_detailed(media_dir, listing_id, urls).await.0
}

pub async fn worker_shopee_import(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ShopeeImportRequest>,
) -> Result<Json<Value>, AppError> {
    require_worker(&headers, &state.config)?;

    let keyword = req.keyword.trim().to_string();
    if keyword.is_empty() {
        return Err(AppError::BadRequest("keyword tidak boleh kosong".to_string()));
    }
    if req.candidates.is_empty() {
        return Err(AppError::BadRequest(
            "candidates tidak boleh kosong".to_string(),
        ));
    }

    let worker_id = req.worker_id.unwrap_or_else(|| "default".to_string());
    let auto_queue = req.auto_queue;
    let image_map: Vec<Vec<String>> = req.candidates.iter().map(|c| c.image_urls.clone()).collect();
    let raw_candidates: Vec<RawCandidateInput> = req.candidates.into_iter().map(|c| c.base).collect();

    // Step 1: Atomically upsert keyword, record snapshots, score & persist listings + candidate_pool.
    let kw_for_tx = keyword.clone();
    let raw_for_pool = raw_candidates.clone();
    let (kw_id, ranked_with_imgs, pool_count, disqualified_count) = state
        .db
        .with_immediate_tx(move |tx| {
            let existing_kw: Option<i64> = tx
                .query_row(
                    "SELECT id FROM research_keywords
                     WHERE lower(keyword) = lower(?1) AND platform_target = 'shopee'
                     ORDER BY id DESC LIMIT 1",
                    [&kw_for_tx],
                    |r| r.get(0),
                )
                .optional()?;

            let kw_id = match existing_kw {
                Some(id) => {
                    tx.execute(
                        "UPDATE research_keywords SET status = 'SEARCHING' WHERE id = ?1",
                        [id],
                    )?;
                    id
                }
                None => {
                    tx.execute(
                        "INSERT INTO research_keywords (keyword, platform_target, status, source)
                         VALUES (?1, 'shopee', 'SEARCHING', 'manual')",
                        [&kw_for_tx],
                    )?;
                    tx.last_insert_rowid()
                }
            };

            let cfg = load_auto_pick_config(tx)?;
            let now = Utc::now();
            let mut scoring_inputs = Vec::with_capacity(raw_candidates.len());
            let mut fingerprints = Vec::with_capacity(raw_candidates.len());

            for raw in &raw_candidates {
                let review_count = raw
                    .review_count
                    .or_else(|| raw.review_count_raw.as_deref().and_then(parse_id_number))
                    .unwrap_or(0);
                let sold_total = raw
                    .sold_total
                    .or_else(|| raw.sold_total_raw.as_deref().and_then(parse_id_number));
                let sold_30d = raw
                    .sold_30d
                    .or_else(|| raw.sold_30d_raw.as_deref().and_then(parse_id_number));

                let fingerprint = compute_fingerprint("shopee", &raw.product_url, &raw.title);
                fingerprints.push(fingerprint.clone());

                let cooldown_active: bool = tx
                    .query_row(
                        "SELECT CASE WHEN cooldown_until IS NOT NULL AND datetime(cooldown_until) > datetime('now')
                                     THEN 1 ELSE 0 END
                         FROM products WHERE fingerprint = ?1",
                        [&fingerprint],
                        |r| r.get::<_, i64>(0).map(|v| v != 0),
                    )
                    .optional()?
                    .unwrap_or(false);

                let prev_row: Option<(Option<i64>, String)> = tx
                    .query_row(
                        "SELECT sold_total, captured_at
                         FROM listing_snapshots
                         WHERE platform = 'shopee' AND product_url = ?1
                           AND datetime(captured_at) <= datetime('now', '-24 hours')
                         ORDER BY captured_at DESC
                         LIMIT 1",
                        [&raw.product_url],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;

                let prev_snapshot = prev_row.and_then(|(prev_sold, captured_at)| {
                    let dt = parse_sqlite_datetime(&captured_at)?;
                    let elapsed_hours = (now - dt).num_seconds() as f64 / 3600.0;
                    Some(SnapshotPrev {
                        sold_total: prev_sold,
                        elapsed_hours,
                    })
                });

                tx.execute(
                    "INSERT INTO listing_snapshots
                     (platform, product_url, sold_total, sold_30d, review_count, rating, commission_pct)
                     VALUES ('shopee', ?1, ?2, ?3, ?4, ?5, ?6)",
                    rusqlite::params![
                        &raw.product_url,
                        sold_total,
                        sold_30d,
                        review_count,
                        raw.rating,
                        raw.commission_pct,
                    ],
                )?;

                scoring_inputs.push(CandidateInput {
                    platform: "shopee".to_string(),
                    shop_name: raw.shop_name.clone(),
                    title: raw.title.clone(),
                    category: raw.category.clone(),
                    product_url: raw.product_url.clone(),
                    affiliate_url: raw.affiliate_url.clone(),
                    price: raw.price,
                    commission_snapshot: raw.commission_snapshot,
                    commission_pct: raw.commission_pct,
                    commission_xtra: raw.commission_xtra,
                    affiliate_active: raw.affiliate_active,
                    rating: raw.rating,
                    review_count,
                    shop_rating: raw.shop_rating,
                    shop_badge: raw.shop_badge.clone(),
                    sold_total,
                    sold_30d,
                    rank_position: raw.rank_position,
                    stock_ok: raw.stock_ok,
                    cooldown_active,
                    prev_snapshot,
                });
            }

            let ranking = score_candidates(&scoring_inputs, &cfg);
            let mut persisted = Vec::new();
            for sc in ranking.eligible {
                let c = &scoring_inputs[sc.input_index];
                let fp = &fingerprints[sc.input_index];
                tx.execute(
                    "INSERT OR IGNORE INTO products (fingerprint, source, title)
                     VALUES (?1, 'shopee', ?2)",
                    rusqlite::params![fp, &c.title],
                )?;
                let product_id: i64 = tx.query_row(
                    "SELECT id FROM products WHERE fingerprint = ?1",
                    [fp],
                    |r| r.get(0),
                )?;

                tx.execute(
                    "INSERT INTO platform_listings (
                        product_id, platform, is_primary, match_status, shop_name,
                        product_url, affiliate_url, price_snapshot, commission_snapshot,
                        commission_pct, commission_xtra, rating_snapshot, review_count_snapshot,
                        shop_rating_snapshot, shop_badge, sold_total_snapshot, sold_30d_snapshot,
                        rank_position, weighted_rating, velocity_per_day, velocity_source,
                        selection_score, selection_reason, stock_ok
                    ) VALUES (
                        ?1, 'shopee', 0, 'UNVERIFIED', ?2,
                        ?3, ?4, ?5, ?6,
                        ?7, ?8, ?9, ?10,
                        ?11, ?12, ?13, ?14,
                        ?15, ?16, ?17, ?18,
                        ?19, ?20, ?21
                    )",
                    rusqlite::params![
                        product_id,
                        &c.shop_name,
                        &c.product_url,
                        &c.affiliate_url,
                        c.price,
                        c.commission_snapshot,
                        c.commission_pct,
                        if c.commission_xtra { 1 } else { 0 },
                        c.rating,
                        c.review_count,
                        c.shop_rating,
                        &c.shop_badge,
                        c.sold_total,
                        c.sold_30d,
                        c.rank_position,
                        sc.weighted_rating,
                        sc.velocity_per_day,
                        sc.velocity_source.as_str(),
                        sc.selection_score,
                        &sc.selection_reason,
                        if c.stock_ok { 1 } else { 0 },
                    ],
                )?;
                let listing_id = tx.last_insert_rowid();
                let safe_imgs: Vec<String> = image_map[sc.input_index]
                    .iter()
                    .filter(|u| is_allowed_shopee_image_url(u))
                    .take(6)
                    .cloned()
                    .collect();
                if !safe_imgs.is_empty() && is_valid_canonical_url(&c.product_url) {
                    let imgs_json = serde_json::to_string(&safe_imgs).unwrap_or_else(|_| "[]".to_string());
                    let orig = &raw_for_pool[sc.input_index];
                    tx.execute(
                        "INSERT INTO candidate_pool (
                            keyword_id, keyword, product_id, listing_id, platform, title, shop_name,
                            product_url, affiliate_url, price, commission_snapshot, commission_pct,
                            commission_xtra, rating, review_count, shop_rating, shop_badge,
                            sold_total, sold_30d, selection_score, selection_reason, image_urls_json
                        ) VALUES (
                            ?1, ?2, ?3, ?4, 'shopee', ?5, ?6,
                            ?7, ?8, ?9, ?10, ?11,
                            ?12, ?13, ?14, ?15, ?16,
                            ?17, ?18, ?19, ?20, ?21
                        )
                        ON CONFLICT(product_url) DO UPDATE SET
                            keyword_id = excluded.keyword_id,
                            keyword = excluded.keyword,
                            listing_id = excluded.listing_id,
                            title = excluded.title,
                            shop_name = excluded.shop_name,
                            affiliate_url = COALESCE(excluded.affiliate_url, candidate_pool.affiliate_url),
                            price = excluded.price,
                            commission_snapshot = excluded.commission_snapshot,
                            commission_pct = excluded.commission_pct,
                            commission_xtra = excluded.commission_xtra,
                            rating = excluded.rating,
                            review_count = excluded.review_count,
                            shop_rating = excluded.shop_rating,
                            shop_badge = excluded.shop_badge,
                            sold_total = excluded.sold_total,
                            sold_30d = excluded.sold_30d,
                            selection_score = excluded.selection_score,
                            selection_reason = excluded.selection_reason,
                            image_urls_json = excluded.image_urls_json,
                            updated_at = datetime('now')",
                        rusqlite::params![
                            kw_id,
                            &kw_for_tx,
                            product_id,
                            listing_id,
                            &c.title,
                            &c.shop_name,
                            &c.product_url,
                            &c.affiliate_url,
                            orig.price,
                            orig.commission_snapshot,
                            c.commission_pct,
                            if c.commission_xtra { 1 } else { 0 },
                            c.rating,
                            c.review_count,
                            c.shop_rating,
                            &c.shop_badge,
                            c.sold_total,
                            c.sold_30d,
                            sc.selection_score,
                            &sc.selection_reason,
                            imgs_json,
                        ],
                    )?;
                }
                persisted.push((
                    sc.rank,
                    product_id,
                    listing_id,
                    c.title.clone(),
                    c.product_url.clone(),
                    sc.selection_score,
                    image_map[sc.input_index].clone(),
                ));
            }

            let pool_count: usize = persisted
                .iter()
                .filter(|(_, _, _, _, url, _, imgs)| {
                    is_valid_canonical_url(url) && imgs.iter().any(|u| is_allowed_shopee_image_url(u))
                })
                .count();
            if pool_count > 0 {
                tx.execute(
                    "UPDATE research_keywords SET status = 'SEARCHED' WHERE id = ?1",
                    [kw_id],
                )?;
            }

            Ok((kw_id, persisted, pool_count, ranking.disqualified.len()))
        })
        .await?;

    // Manual picker mode (default): store all eligible candidates in candidate_pool without auto-queuing jobs.
    if !auto_queue {
        let status = if pool_count > 0 {
            "POOL_UPDATED"
        } else {
            "NO_ELIGIBLE_OR_NO_IMAGE"
        };
        if pool_count == 0 {
            state
                .db
                .with_conn(move |conn| {
                    conn.execute(
                        "UPDATE research_keywords SET status = 'FAILED' WHERE id = ?1",
                        [kw_id],
                    )?;
                    Ok(())
                })
                .await?;
        } else {
            state.emit_event(
                "candidates_updated",
                json!({ "keyword": keyword, "pool_count": pool_count }),
            );
        }
        return Ok(Json(json!({
            "keyword_id": kw_id,
            "keyword": keyword,
            "status": status,
            "pool_count": pool_count,
            "ranked_count": ranked_with_imgs.len(),
            "disqualified_count": disqualified_count,
        })));
    }

    // Step 2: Check top winner duplicate guard & download real Shopee CDN photos outside DB tx.
    let mut selected: Option<(i64, i64, String, String, f64, Vec<(i64, String, usize)>)> = None;
    for (_rank, product_id, listing_id, title, product_url, score, imgs) in
        ranked_with_imgs.iter().take(5)
    {
        if !is_valid_canonical_url(product_url) {
            continue;
        }
        let downloaded = download_shopee_images(&state.config.media_dir, *listing_id, imgs).await;
        if !downloaded.is_empty() {
            selected = Some((*product_id, *listing_id, title.clone(), product_url.clone(), *score, downloaded));
            break;
        }
    }

    // Step 3: Commit winner images + content item + enqueue gemini_prompt atomically.
    let outcome = state
        .db
        .with_immediate_tx(move |tx| {
            let Some((product_id, listing_id, title, _product_url, score, downloaded)) = selected else {
                tx.execute(
                    "UPDATE research_keywords SET status = 'FAILED' WHERE id = ?1",
                    [kw_id],
                )?;
                return Ok(json!({
                    "keyword_id": kw_id,
                    "keyword": keyword,
                    "status": "NO_ELIGIBLE_OR_NO_IMAGE",
                    "ranked_count": ranked_with_imgs.len(),
                    "disqualified_count": disqualified_count,
                }));
            };

            let active_existing: Option<i64> = tx
                .query_row(
                    "SELECT ci.id FROM content_items ci
                     WHERE ci.product_id = ?1
                       AND datetime(ci.created_at) >= datetime('now', '-24 hours')
                       AND (
                            ci.status IN ('PENDING_QC', 'APPROVED')
                            OR (
                                ci.status IN ('DRAFTED', 'RENDERING')
                                AND EXISTS (
                                    SELECT 1 FROM worker_jobs wj
                                    WHERE wj.content_item_id = ci.id
                                      AND wj.status IN ('PENDING', 'LOCKED')
                                )
                            )
                       )
                     ORDER BY ci.id DESC LIMIT 1",
                    [product_id],
                    |r| r.get(0),
                )
                .optional()?;

            if let Some(existing_item_id) = active_existing {
                tx.execute(
                    "UPDATE research_keywords SET status = 'SEARCHED' WHERE id = ?1",
                    [kw_id],
                )?;
                return Ok(json!({
                    "keyword_id": kw_id,
                    "keyword": keyword,
                    "status": "ALREADY_QUEUED",
                    "content_item_id": existing_item_id,
                    "winner_title": title,
                    "selection_score": score,
                    "ranked_count": ranked_with_imgs.len(),
                    "disqualified_count": disqualified_count,
                }));
            }

            tx.execute(
                "UPDATE platform_listings SET is_primary = 0, match_status = 'UNVERIFIED' WHERE product_id = ?1",
                [product_id],
            )?;
            tx.execute(
                "UPDATE platform_listings SET is_primary = 1, match_status = 'PRIMARY' WHERE id = ?1",
                [listing_id],
            )?;

            let mut ref_path = String::new();
            for (slide_no, rel_path, _bytes_len) in &downloaded {
                let is_sel = if *slide_no == 1 { 1 } else { 0 };
                if is_sel == 1 {
                    ref_path = rel_path.clone();
                }
                tx.execute(
                    "INSERT INTO product_images
                     (product_id, listing_id, slide_no, local_path, quality_score, quality_reason, is_selected)
                     VALUES (?1, ?2, ?3, ?4, 8.0, 'shopee_cdn_auto', ?5)",
                    rusqlite::params![product_id, listing_id, slide_no, rel_path, is_sel],
                )?;
            }

            tx.execute(
                "INSERT INTO content_items (product_id, primary_listing_id, status)
                 VALUES (?1, ?2, 'DRAFTED')",
                rusqlite::params![product_id, listing_id],
            )?;
            let item_id = tx.last_insert_rowid();

            tx.execute(
                "UPDATE research_keywords SET status = 'SEARCHED' WHERE id = ?1",
                [kw_id],
            )?;

            let next_payload = serde_json::to_string(&json!({
                "content_item_id": item_id,
                "product_id": product_id,
                "listing_id": listing_id,
                "reference_image_path": ref_path,
            }))?;
            tx.execute(
                "INSERT INTO worker_jobs (content_item_id, keyword_id, job_type, status, payload_json)
                 VALUES (?1, ?2, 'gemini_prompt', 'PENDING', ?3)",
                rusqlite::params![item_id, kw_id, next_payload],
            )?;
            let next_job_id = tx.last_insert_rowid();

            log_event(
                tx,
                Some(item_id),
                &worker_id,
                "shopee_auto_imported",
                json!({
                    "keyword_id": kw_id,
                    "listing_id": listing_id,
                    "selection_score": score,
                    "images_saved": downloaded.len(),
                    "next_job_id": next_job_id,
                }),
            )?;

            Ok(json!({
                "keyword_id": kw_id,
                "keyword": keyword,
                "status": "QUEUED",
                "content_item_id": item_id,
                "next_job_id": next_job_id,
                "winner_title": title,
                "selection_score": score,
                "images_saved": downloaded.len(),
                "ranked_count": ranked_with_imgs.len(),
                "disqualified_count": disqualified_count,
            }))
        })
        .await?;

    state.emit_event("shopee_auto_imported", outcome.clone());
    Ok(Json(outcome))
}

pub async fn worker_item_context(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<i64>,
) -> Result<Json<ContentItemDetailDto>, AppError> {
    require_worker(&headers, &state.config)?;

    let item = state
        .db
        .with_conn(move |conn| load_item_detail(conn, id))
        .await?
        .ok_or_else(|| AppError::NotFound(format!("content_item {id} tidak ditemukan")))?;

    Ok(Json(item))
}

pub async fn worker_complete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CompleteJobRequest>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    require_worker(&headers, &state.config)?;

    let worker_id = req.worker_id.unwrap_or_else(|| "default".to_string());
    let media_dir = state.config.media_dir.clone();

    // Persist any base64-uploaded artifacts safely before DB transaction.
    let saved_debug_path = if let Some(dbg) = &req.debug_screenshot {
        save_uploaded_media(&media_dir, "debug", dbg, "debug_screenshot.png")?
    } else {
        None
    };
    let saved_preview_path = if let Some(vid) = &req.preview_video {
        save_uploaded_media(&media_dir, "previews", vid, "preview.mp4")?
    } else {
        None
    };
    let saved_thumb_path = if let Some(th) = &req.thumb_image {
        save_uploaded_media(&media_dir, "thumbs", th, "thumb.jpg")?
    } else {
        None
    };

    let mut prepared_photos: Vec<(CandidatePhotoSubmission, String, u64)> = Vec::new();
    if let Some(photos) = req.photos {
        for p in photos {
            let (rel_path, size_bytes) = if let Some(b64) = &p.content_base64 {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(b64)
                    .map_err(|e| AppError::BadRequest(format!("base64 foto tidak valid: {e}")))?;
                let default_name = format!("listing_{}_slide_{}.jpg", p.listing_id, p.slide_no);
                let name = sanitize_filename(p.filename.as_deref().unwrap_or(&default_name));
                let rel = write_media_bytes(&media_dir, "product_images", &name, &bytes)?;
                (rel, bytes.len() as u64)
            } else if let Some(lp) = &p.local_path {
                validate_relative_path(lp)?;
                (lp.clone(), p.file_size_bytes.unwrap_or(1))
            } else {
                continue;
            };
            prepared_photos.push((p, rel_path, size_bytes));
        }
    }

    let result = state
        .db
        .with_immediate_tx(move |tx| {
            let job_row: Option<(Option<i64>, Option<i64>, String)> = tx
                .query_row(
                    "SELECT content_item_id, keyword_id, job_type FROM worker_jobs WHERE id = ?1",
                    [req.job_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;

            let Some((content_item_id, keyword_id, job_type)) = job_row else {
                return Err(AppError::NotFound(format!("worker_job {} tidak ditemukan", req.job_id)));
            };

            if let Some(ref dbg) = saved_debug_path {
                ensure_worker_row(tx, &worker_id)?;
                tx.execute(
                    "UPDATE workers SET last_screenshot_path = ?1 WHERE id = ?2",
                    rusqlite::params![dbg, worker_id],
                )?;
            }

            if !req.success {
                let err_msg = req
                    .error_message
                    .clone()
                    .or_else(|| req.error_code.clone())
                    .unwrap_or_else(|| "Job gagal".to_string());
                tx.execute(
                    "UPDATE worker_jobs SET status = 'FAILED', error_message = ?1 WHERE id = ?2",
                    rusqlite::params![err_msg, req.job_id],
                )?;
                tx.execute(
                    "UPDATE workers SET current_job_id = NULL, last_error_code = ?1, last_error_msg = ?2, last_seen_at = datetime('now') WHERE id = ?3",
                    rusqlite::params![req.error_code, err_msg, worker_id],
                )?;
                if job_type == "research" {
                    if let Some(kw_id) = keyword_id {
                        tx.execute(
                            "UPDATE research_keywords SET status = 'FAILED' WHERE id = ?1",
                            [kw_id],
                        )?;
                    }
                } else if job_type == "flow_render" || job_type == "gemini_prompt" {
                    if let Some(item_id) = content_item_id {
                        let short_reason: String = err_msg.chars().take(300).collect();
                        tx.execute(
                            "UPDATE content_items SET status = 'RENDER_FAILED', reject_reason = ?1, updated_at = datetime('now') WHERE id = ?2",
                            rusqlite::params![short_reason, item_id],
                        )?;
                    }
                }
                log_event(
                    tx,
                    content_item_id,
                    &worker_id,
                    "job_failed",
                    json!({ "job_id": req.job_id, "job_type": job_type, "error": err_msg }),
                )?;
                return Ok(json!({ "job_id": req.job_id, "status": "FAILED", "error": err_msg }));
            }

            let out = match job_type.as_str() {
                "research" => {
                    let cfg = load_auto_pick_config(tx)?;

                    // Gather ranked listings (either explicitly passed or from prepared_photos).
                    let mut candidate_ids: Vec<i64> = req.ranked_listing_ids.clone().unwrap_or_default();
                    if candidate_ids.is_empty() {
                        for (p, _, _) in &prepared_photos {
                            if !candidate_ids.contains(&p.listing_id) {
                                candidate_ids.push(p.listing_id);
                            }
                        }
                    }

                    // Persist all submitted photos first.
                    let mut candidates_with_photos = Vec::new();
                    for lid in &candidate_ids {
                        let listing_info: Option<(i64, Option<String>, Option<f64>)> = tx
                            .query_row(
                                "SELECT product_id, product_url, selection_score
                                 FROM platform_listings WHERE id = ?1",
                                [lid],
                                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                            )
                            .optional()?;
                        let Some((product_id, db_url, score)) = listing_info else {
                            continue;
                        };

                        let mut photos_for_listing = Vec::new();
                        for (p, rel_path, size_bytes) in &prepared_photos {
                            if p.listing_id == *lid {
                                tx.execute(
                                    "INSERT INTO product_images
                                     (product_id, listing_id, slide_no, local_path, width, height, quality_score, quality_reason, is_selected)
                                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0)",
                                    rusqlite::params![
                                        product_id,
                                        lid,
                                        p.slide_no,
                                        rel_path,
                                        p.width,
                                        p.height,
                                        p.quality_score,
                                        p.quality_reason,
                                    ],
                                )?;
                                photos_for_listing.push(PhotoCandidate {
                                    slide_no: p.slide_no,
                                    local_path: rel_path.clone(),
                                    file_size_bytes: *size_bytes,
                                    width: p.width,
                                    height: p.height,
                                    content_hash: p.content_hash.clone(),
                                    quality_score: p.quality_score,
                                    quality_reason: p.quality_reason.clone(),
                                });
                            }
                        }

                        let effective_url = db_url
                            .filter(|u| !u.trim().is_empty())
                            .or_else(|| req.product_url.clone())
                            .unwrap_or_default();

                        candidates_with_photos.push(CandidateWithPhotos {
                            listing_id: *lid,
                            product_url: effective_url,
                            selection_score: score.unwrap_or(0.0),
                            photos: photos_for_listing,
                        });
                    }

                    let picked = pick_best_candidate_with_photos(&candidates_with_photos, &cfg);
                    let override_url_ok = req
                        .product_url
                        .as_deref()
                        .map(is_valid_canonical_url)
                        .unwrap_or(true);

                    if let Some(pick) = picked.filter(|_| override_url_ok) {
                        let (product_id, listing_url): (i64, Option<String>) = tx.query_row(
                            "SELECT product_id, product_url FROM platform_listings WHERE id = ?1",
                            [pick.listing_id],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )?;

                        if !is_valid_canonical_url(listing_url.as_deref().unwrap_or("")) {
                            if let Some(u) = &req.product_url {
                                tx.execute(
                                    "UPDATE platform_listings SET product_url = ?1 WHERE id = ?2",
                                    rusqlite::params![u, pick.listing_id],
                                )?;
                            }
                        }
                        if let Some(aff) = &req.affiliate_url {
                            tx.execute(
                                "UPDATE platform_listings SET affiliate_url = ?1 WHERE id = ?2",
                                rusqlite::params![aff, pick.listing_id],
                            )?;
                        }

                        tx.execute(
                            "UPDATE platform_listings SET is_primary = 0, match_status = 'UNVERIFIED' WHERE product_id = ?1",
                            [product_id],
                        )?;
                        tx.execute(
                            "UPDATE platform_listings SET is_primary = 1, match_status = 'PRIMARY' WHERE id = ?1",
                            [pick.listing_id],
                        )?;
                        tx.execute(
                            "UPDATE product_images SET is_selected = 1
                             WHERE listing_id = ?1 AND slide_no = ?2",
                            rusqlite::params![pick.listing_id, pick.slide_no],
                        )?;

                        tx.execute(
                            "INSERT INTO content_items (product_id, primary_listing_id, status)
                             VALUES (?1, ?2, 'DRAFTED')",
                            rusqlite::params![product_id, pick.listing_id],
                        )?;
                        let item_id = tx.last_insert_rowid();

                        if let Some(kw_id) = keyword_id {
                            tx.execute(
                                "UPDATE research_keywords SET status = 'SEARCHED' WHERE id = ?1",
                                [kw_id],
                            )?;
                        }

                        let next_payload = serde_json::to_string(&json!({
                            "content_item_id": item_id,
                            "product_id": product_id,
                            "listing_id": pick.listing_id,
                            "reference_image_path": pick.local_path,
                        }))?;
                        tx.execute(
                            "INSERT INTO worker_jobs (content_item_id, keyword_id, job_type, status, payload_json)
                             VALUES (?1, ?2, 'gemini_prompt', 'PENDING', ?3)",
                            rusqlite::params![item_id, keyword_id, next_payload],
                        )?;
                        let next_job_id = tx.last_insert_rowid();

                        log_event(
                            tx,
                            Some(item_id),
                            &worker_id,
                            "research_completed",
                            json!({
                                "listing_id": pick.listing_id,
                                "slide_no": pick.slide_no,
                                "quality_score": pick.quality_score,
                                "fallback_reasons": pick.fallback_reasons,
                                "next_job_id": next_job_id,
                            }),
                        )?;

                        json!({
                            "job_id": req.job_id,
                            "status": "DONE",
                            "content_item_id": item_id,
                            "item_status": "DRAFTED",
                            "selected_listing_id": pick.listing_id,
                            "fallback_reasons": pick.fallback_reasons,
                            "next_job_id": next_job_id,
                        })
                    } else {
                        // Validation gate failed -> RESEARCH_INCOMPLETE (do NOT enqueue Gemini/Flow).
                        let fallback_listing_id = candidate_ids.first().copied();
                        let product_id = if let Some(lid) = fallback_listing_id {
                            tx.query_row(
                                "SELECT product_id FROM platform_listings WHERE id = ?1",
                                [lid],
                                |r| r.get::<_, i64>(0),
                            )
                            .optional()?
                        } else {
                            None
                        };

                        let pid = match product_id {
                            Some(p) => p,
                            None => {
                                let fp = format!("incomplete-job-{}", req.job_id);
                                tx.execute(
                                    "INSERT OR IGNORE INTO products (fingerprint, source, title)
                                     VALUES (?1, 'research', ?2)",
                                    rusqlite::params![fp, format!("Research Incomplete #{}", req.job_id)],
                                )?;
                                tx.query_row(
                                    "SELECT id FROM products WHERE fingerprint = ?1",
                                    [fp],
                                    |r| r.get(0),
                                )?
                            }
                        };

                        tx.execute(
                            "INSERT INTO content_items (product_id, primary_listing_id, status, review_note)
                             VALUES (?1, ?2, 'RESEARCH_INCOMPLETE', 'Validasi gate gagal: product_url tidak valid atau tidak ada foto lolos skor')",
                            rusqlite::params![pid, fallback_listing_id],
                        )?;
                        let item_id = tx.last_insert_rowid();

                        if let Some(kw_id) = keyword_id {
                            tx.execute(
                                "UPDATE research_keywords SET status = 'FAILED' WHERE id = ?1",
                                [kw_id],
                            )?;
                        }

                        log_event(
                            tx,
                            Some(item_id),
                            &worker_id,
                            "research_incomplete",
                            json!({ "job_id": req.job_id, "item_id": item_id }),
                        )?;

                        json!({
                            "job_id": req.job_id,
                            "status": "DONE",
                            "content_item_id": item_id,
                            "item_status": "RESEARCH_INCOMPLETE",
                        })
                    }
                }
                "gemini_prompt" => {
                    let item_id = content_item_id.ok_or_else(|| {
                        AppError::BadRequest("gemini_prompt job tidak punya content_item_id".to_string())
                    })?;

                    tx.execute(
                        "UPDATE content_items
                         SET gemini_chat_url = COALESCE(?1, gemini_chat_url),
                             storyboard_input = COALESCE(?2, storyboard_input),
                             caption_tiktok = COALESCE(?3, caption_tiktok),
                             hashtags_tiktok = COALESCE(?4, hashtags_tiktok),
                             caption_shopee = COALESCE(?5, caption_shopee),
                             hashtags_shopee = COALESCE(?6, hashtags_shopee),
                             status = 'RENDERING',
                             updated_at = datetime('now')
                         WHERE id = ?7",
                        rusqlite::params![
                            req.gemini_chat_url,
                            req.voiceover_id,
                            req.caption_tiktok,
                            req.hashtags_tiktok,
                            req.caption_shopee,
                            req.hashtags_shopee,
                            item_id,
                        ],
                    )?;

                    if let Some(scenes) = req.scenes {
                        let max_scene_no = scenes.iter().map(|s| s.scene_no).max().unwrap_or(0);
                        if max_scene_no > 0 {
                            tx.execute(
                                "DELETE FROM content_scenes WHERE content_item_id = ?1 AND scene_no > ?2",
                                rusqlite::params![item_id, max_scene_no],
                            )?;
                        }
                        for sc in scenes {
                            let mode = sc.mode.unwrap_or_else(|| {
                                if sc.scene_no == 1 {
                                    "generate".to_string()
                                } else {
                                    "extend".to_string()
                                }
                            });
                            let status = sc.status.unwrap_or_else(|| "PENDING".to_string());
                            tx.execute(
                                "INSERT INTO content_scenes
                                 (content_item_id, scene_no, mode, beat_summary_id, prompt_en, status)
                                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                                 ON CONFLICT(content_item_id, scene_no) DO UPDATE SET
                                    mode = excluded.mode,
                                    beat_summary_id = excluded.beat_summary_id,
                                    prompt_en = excluded.prompt_en,
                                    status = excluded.status",
                                rusqlite::params![
                                    item_id,
                                    sc.scene_no,
                                    mode,
                                    sc.beat_summary_id,
                                    sc.prompt_en,
                                    status,
                                ],
                            )?;
                        }
                    }

                    let next_payload = serde_json::to_string(&json!({
                        "content_item_id": item_id,
                        "from_scene_no": 1,
                    }))?;
                    tx.execute(
                        "INSERT INTO worker_jobs (content_item_id, keyword_id, job_type, status, payload_json)
                         VALUES (?1, ?2, 'flow_render', 'PENDING', ?3)",
                        rusqlite::params![item_id, keyword_id, next_payload],
                    )?;
                    let next_job_id = tx.last_insert_rowid();

                    log_event(
                        tx,
                        Some(item_id),
                        &worker_id,
                        "gemini_prompt_completed",
                        json!({ "job_id": req.job_id, "next_job_id": next_job_id }),
                    )?;

                    json!({
                        "job_id": req.job_id,
                        "status": "DONE",
                        "content_item_id": item_id,
                        "item_status": "RENDERING",
                        "next_job_id": next_job_id,
                    })
                }
                "flow_render" => {
                    let item_id = content_item_id.ok_or_else(|| {
                        AppError::BadRequest("flow_render job tidak punya content_item_id".to_string())
                    })?;

                    if let Some(scenes) = req.scenes {
                        for sc in scenes {
                            let status = sc.status.unwrap_or_else(|| "DONE".to_string());
                            tx.execute(
                                "UPDATE content_scenes
                                 SET status = ?1,
                                     clip_local_path = COALESCE(?2, clip_local_path),
                                     preview_path = COALESCE(?3, preview_path),
                                     error_code = ?4
                                 WHERE content_item_id = ?5 AND scene_no = ?6",
                                rusqlite::params![
                                    status,
                                    sc.clip_local_path,
                                    sc.preview_path,
                                    sc.error_code,
                                    item_id,
                                    sc.scene_no,
                                ],
                            )?;
                        }
                    }

                    tx.execute(
                        "UPDATE content_items
                         SET flow_project_url = COALESCE(?1, flow_project_url),
                             preview_video_path = COALESCE(?2, preview_video_path),
                             thumb_path = COALESCE(?3, thumb_path),
                             status = 'PENDING_QC',
                             updated_at = datetime('now')
                         WHERE id = ?4",
                        rusqlite::params![
                            req.flow_project_url,
                            saved_preview_path,
                            saved_thumb_path,
                            item_id,
                        ],
                    )?;

                    log_event(
                        tx,
                        Some(item_id),
                        &worker_id,
                        "flow_render_completed",
                        json!({ "job_id": req.job_id, "item_status": "PENDING_QC" }),
                    )?;

                    json!({
                        "job_id": req.job_id,
                        "status": "DONE",
                        "content_item_id": item_id,
                        "item_status": "PENDING_QC",
                    })
                }
                "upload" => {
                    if let Some(item_id) = content_item_id {
                        tx.execute(
                            "UPDATE content_items SET status = 'UPLOADED', updated_at = datetime('now') WHERE id = ?1",
                            [item_id],
                        )?;
                    }
                    json!({ "job_id": req.job_id, "status": "DONE" })
                }
                other => {
                    return Err(AppError::BadRequest(format!("job_type tidak dikenal: {other}")));
                }
            };

            tx.execute("UPDATE worker_jobs SET status = 'DONE' WHERE id = ?1", [req.job_id])?;
            tx.execute(
                "UPDATE workers SET current_job_id = NULL, last_seen_at = datetime('now') WHERE id = ?1",
                [&worker_id],
            )?;

            Ok(out)
        })
        .await?;

    state.emit_event("job_completed", result.clone());
    Ok((StatusCode::OK, Json(result)))
}

fn load_queue_counts(conn: &rusqlite::Connection) -> Result<QueueCountsDto, AppError> {
    let pending_keywords: i64 = conn.query_row(
        "SELECT COUNT(*) FROM research_keywords WHERE status = 'PENDING'",
        [],
        |r| r.get(0),
    )?;

    let mut counts = QueueCountsDto {
        pending_keywords,
        ..Default::default()
    };

    let mut stmt = conn.prepare("SELECT status, COUNT(*) FROM content_items GROUP BY status")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    for row in rows {
        let (st, n) = row?;
        match st.as_str() {
            "DRAFTED" => counts.drafted = n,
            "RENDERING" => counts.rendering = n,
            "PENDING_QC" => counts.pending_qc = n,
            "APPROVED" => counts.approved = n,
            "UPLOADED" => counts.uploaded = n,
            "REJECTED" => counts.rejected = n,
            "EXPIRED" => counts.expired = n,
            "RESEARCH_INCOMPLETE" => counts.research_incomplete = n,
            "RENDER_FAILED" => counts.render_failed = n,
            _ => {}
        }
    }
    Ok(counts)
}

fn is_worker_stale(last_seen_at: Option<&str>, offline_secs: i64) -> bool {
    let Some(ts) = last_seen_at else {
        return true;
    };
    let Some(dt) = parse_sqlite_datetime(ts) else {
        return true;
    };
    (Utc::now() - dt).num_seconds() > offline_secs
}

fn parse_sqlite_datetime(raw: &str) -> Option<DateTime<Utc>> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return Some(dt.with_timezone(&Utc));
    }
    if let Ok(naive) = NaiveDateTime::parse_from_str(raw, "%Y-%m-%d %H:%M:%S") {
        return Some(DateTime::from_naive_utc_and_offset(naive, Utc));
    }
    None
}

fn compute_fingerprint(platform: &str, url: &str, title: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(platform.as_bytes());
    hasher.update(b"::");
    let basis = if !url.trim().is_empty() {
        url.trim().to_lowercase()
    } else {
        title.trim().to_lowercase()
    };
    hasher.update(basis.as_bytes());
    hex::encode(hasher.finalize())
}

fn sanitize_filename(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file.bin");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "file.bin".to_string()
    } else {
        cleaned
    }
}

fn validate_relative_path(raw: &str) -> Result<(), AppError> {
    let p = Path::new(raw);
    if raw.trim().is_empty()
        || p.is_absolute()
        || p.components().any(|c| matches!(c, Component::ParentDir))
    {
        return Err(AppError::BadRequest("relative_path tidak valid".to_string()));
    }
    Ok(())
}

fn write_media_bytes(
    media_dir: &Path,
    subdir: &str,
    filename: &str,
    bytes: &[u8],
) -> Result<String, AppError> {
    let target_dir: PathBuf = media_dir.join(subdir);
    std::fs::create_dir_all(&target_dir)?;
    let safe_name = format!("{}_{}", uuid::Uuid::new_v4().simple(), sanitize_filename(filename));
    let full = target_dir.join(&safe_name);
    std::fs::write(&full, bytes)?;
    Ok(format!("{subdir}/{safe_name}"))
}

fn save_uploaded_media(
    media_dir: &Path,
    subdir: &str,
    media: &UploadedMedia,
    default_filename: &str,
) -> Result<Option<String>, AppError> {
    if let Some(b64) = &media.content_base64 {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| AppError::BadRequest(format!("base64 media tidak valid: {e}")))?;
        let fname = media.filename.as_deref().unwrap_or(default_filename);
        let rel = write_media_bytes(media_dir, subdir, fname, &bytes)?;
        return Ok(Some(rel));
    }
    if let Some(rel) = &media.relative_path {
        validate_relative_path(rel)?;
        return Ok(Some(rel.clone()));
    }
    Ok(None)
}
