use std::path::{Component, Path, PathBuf};

use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::require_admin;
use crate::db::log_event;
use crate::error::AppError;
use crate::models::{ContentItemDetailDto, ContentSceneDto, PlatformListingDto, ProductImageDto};
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct ListItemsQuery {
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PatchSceneInput {
    pub scene_no: i64,
    pub beat_summary_id: Option<String>,
    pub prompt_en: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PatchItemRequest {
    pub caption_tiktok: Option<String>,
    pub hashtags_tiktok: Option<String>,
    pub caption_shopee: Option<String>,
    pub hashtags_shopee: Option<String>,
    pub review_note: Option<String>,
    pub scenes: Option<Vec<PatchSceneInput>>,
}

#[derive(Debug, Deserialize)]
pub struct ItemActionRequest {
    pub action: String,
    pub from_scene_no: Option<i64>,
    pub review_note: Option<String>,
    pub reason: Option<String>,
    pub cooldown_days: Option<i64>,
}

pub async fn list_items(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListItemsQuery>,
) -> Result<Json<Vec<ContentItemDetailDto>>, AppError> {
    require_admin(&headers, &state.config)?;

    let status_filter = query.status.map(|s| s.trim().to_uppercase());
    let items = state
        .db
        .with_conn(move |conn| {
            let ids: Vec<i64> = if let Some(status) = status_filter {
                let mut stmt = conn.prepare(
                    "SELECT id FROM content_items WHERE status = ?1 ORDER BY updated_at DESC, id DESC",
                )?;
                let rows = stmt.query_map([status], |r| r.get(0))?;
                rows.collect::<Result<Vec<_>, _>>()?
            } else {
                let mut stmt = conn.prepare(
                    "SELECT id FROM content_items ORDER BY updated_at DESC, id DESC",
                )?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<Result<Vec<_>, _>>()?
            };

            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some(detail) = load_item_detail(conn, id)? {
                    out.push(detail);
                }
            }
            Ok(out)
        })
        .await?;

    Ok(Json(items))
}

pub async fn get_item(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
) -> Result<Json<ContentItemDetailDto>, AppError> {
    require_admin(&headers, &state.config)?;

    let item = state
        .db
        .with_conn(move |conn| load_item_detail(conn, id))
        .await?
        .ok_or_else(|| AppError::NotFound(format!("content_item {id} tidak ditemukan")))?;

    Ok(Json(item))
}

pub async fn patch_item(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Json(req): Json<PatchItemRequest>,
) -> Result<Json<ContentItemDetailDto>, AppError> {
    require_admin(&headers, &state.config)?;

    let detail = state
        .db
        .with_immediate_tx(move |tx| {
            let exists: Option<i64> = tx
                .query_row("SELECT id FROM content_items WHERE id = ?1", [id], |r| r.get(0))
                .optional()?;
            if exists.is_none() {
                return Err(AppError::NotFound(format!("content_item {id} tidak ditemukan")));
            }

            if let Some(v) = req.caption_tiktok {
                tx.execute(
                    "UPDATE content_items SET caption_tiktok = ?1, updated_at = datetime('now') WHERE id = ?2",
                    rusqlite::params![v, id],
                )?;
            }
            if let Some(v) = req.hashtags_tiktok {
                tx.execute(
                    "UPDATE content_items SET hashtags_tiktok = ?1, updated_at = datetime('now') WHERE id = ?2",
                    rusqlite::params![v, id],
                )?;
            }
            if let Some(v) = req.caption_shopee {
                tx.execute(
                    "UPDATE content_items SET caption_shopee = ?1, updated_at = datetime('now') WHERE id = ?2",
                    rusqlite::params![v, id],
                )?;
            }
            if let Some(v) = req.hashtags_shopee {
                tx.execute(
                    "UPDATE content_items SET hashtags_shopee = ?1, updated_at = datetime('now') WHERE id = ?2",
                    rusqlite::params![v, id],
                )?;
            }
            if let Some(v) = req.review_note {
                tx.execute(
                    "UPDATE content_items SET review_note = ?1, updated_at = datetime('now') WHERE id = ?2",
                    rusqlite::params![v, id],
                )?;
            }

            if let Some(scenes) = req.scenes {
                for sc in scenes {
                    if let Some(beat) = sc.beat_summary_id {
                        tx.execute(
                            "UPDATE content_scenes SET beat_summary_id = ?1
                             WHERE content_item_id = ?2 AND scene_no = ?3",
                            rusqlite::params![beat, id, sc.scene_no],
                        )?;
                    }
                    if let Some(prompt) = sc.prompt_en {
                        tx.execute(
                            "UPDATE content_scenes SET prompt_en = ?1
                             WHERE content_item_id = ?2 AND scene_no = ?3",
                            rusqlite::params![prompt, id, sc.scene_no],
                        )?;
                    }
                }
            }

            log_event(tx, Some(id), "admin", "item_patched", json!({ "item_id": id }))?;

            load_item_detail(tx, id)?
                .ok_or_else(|| AppError::NotFound(format!("content_item {id} tidak ditemukan")))
        })
        .await?;

    state.emit_event("item_updated", json!({ "item_id": id }));
    Ok(Json(detail))
}

pub async fn item_action(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<i64>,
    Json(req): Json<ItemActionRequest>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    require_admin(&headers, &state.config)?;

    let action = req.action.trim().to_lowercase();
    if !matches!(action.as_str(), "approve" | "regen" | "reject" | "cancel" | "retry") {
        return Err(AppError::BadRequest(
            "action harus salah satu dari: approve, regen, reject, cancel, retry".to_string(),
        ));
    }

    let media_dir = state.config.media_dir.clone();
    let action_for_tx = action.clone();
    let (result_json, files_to_delete) = state
        .db
        .with_immediate_tx(move |tx| {
            let current: Option<(String, i64, Option<String>, Option<String>)> = tx
                .query_row(
                    "SELECT status, product_id, preview_video_path, thumb_path
                     FROM content_items WHERE id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?;

            let Some((status, product_id, preview_video_path, thumb_path)) = current else {
                return Err(AppError::NotFound(format!("content_item {id} tidak ditemukan")));
            };

            if action_for_tx == "cancel" {
                if !matches!(status.as_str(), "DRAFTED" | "RENDERING") {
                    return Err(AppError::Conflict(format!(
                        "Hanya item DRAFTED/RENDERING yang bisa dibatalkan (status saat ini: {status})"
                    )));
                }
            } else if action_for_tx == "retry" {
                if status != "RENDER_FAILED" {
                    return Err(AppError::Conflict(format!(
                        "Hanya item RENDER_FAILED yang bisa dicoba ulang (status saat ini: {status})"
                    )));
                }
            } else if status != "PENDING_QC" {
                return Err(AppError::Conflict(format!(
                    "Item {id} tidak dalam status PENDING_QC (status saat ini: {status})"
                )));
            }

            let mut delete_list = Vec::new();
            let payload = match action_for_tx.as_str() {
                "cancel" => {
                    tx.execute(
                        "UPDATE worker_jobs
                         SET status = 'CANCELLED', error_message = 'Dibatalkan oleh admin'
                         WHERE content_item_id = ?1 AND status = 'PENDING'",
                        [id],
                    )?;
                    tx.execute(
                        "UPDATE content_items
                         SET status = 'RENDER_FAILED',
                             reject_reason = 'Dibatalkan manual dari antrean',
                             updated_at = datetime('now')
                         WHERE id = ?1",
                        [id],
                    )?;
                    log_event(tx, Some(id), "admin", "queue_cancel", json!({ "item_id": id }))?;
                    json!({ "item_id": id, "status": "RENDER_FAILED" })
                }
                "retry" => {
                    tx.execute(
                        "UPDATE worker_jobs
                         SET status = 'CANCELLED', error_message = 'Digantikan oleh retry manual'
                         WHERE content_item_id = ?1 AND status = 'PENDING'",
                        [id],
                    )?;
                    let has_prompt: i64 = tx.query_row(
                        "SELECT COUNT(1) FROM content_scenes
                         WHERE content_item_id = ?1 AND prompt_en IS NOT NULL AND TRIM(prompt_en) != ''",
                        [id],
                        |r| r.get(0),
                    )?;
                    let (new_status, job_type) = if has_prompt > 0 {
                        tx.execute(
                            "UPDATE content_scenes SET status = 'PENDING' WHERE content_item_id = ?1",
                            [id],
                        )?;
                        ("RENDERING", "flow_render")
                    } else {
                        ("DRAFTED", "gemini_prompt")
                    };
                    tx.execute(
                        "UPDATE content_items
                         SET status = ?1,
                             reject_reason = NULL,
                             retry_count = retry_count + 1,
                             updated_at = datetime('now')
                         WHERE id = ?2",
                        rusqlite::params![new_status, id],
                    )?;
                    // Preserve variant_index/variant_total/scenario_hint from the latest gemini_prompt job.
                    let prev_payload: Option<String> = tx
                        .query_row(
                            "SELECT payload_json FROM worker_jobs
                             WHERE content_item_id = ?1 AND job_type = 'gemini_prompt'
                             ORDER BY id DESC LIMIT 1",
                            [id],
                            |r| r.get(0),
                        )
                        .optional()?
                        .flatten();
                    let mut payload_obj = serde_json::Map::new();
                    if let Some(raw) = prev_payload {
                        if let Ok(Value::Object(m)) = serde_json::from_str::<Value>(&raw) {
                            for k in ["variant_index", "variant_total", "scenario_hint"] {
                                if let Some(v) = m.get(k) {
                                    payload_obj.insert(k.to_string(), v.clone());
                                }
                            }
                        }
                    }
                    payload_obj.insert("content_item_id".to_string(), json!(id));
                    payload_obj.insert("retry".to_string(), json!(true));
                    let payload = serde_json::to_string(&Value::Object(payload_obj))?;
                    tx.execute(
                        "INSERT INTO worker_jobs (content_item_id, job_type, status, payload_json)
                         VALUES (?1, ?2, 'PENDING', ?3)",
                        rusqlite::params![id, job_type, payload],
                    )?;
                    let job_id = tx.last_insert_rowid();
                    log_event(
                        tx,
                        Some(id),
                        "admin",
                        "queue_retry",
                        json!({ "item_id": id, "status": new_status, "job_type": job_type, "job_id": job_id }),
                    )?;
                    json!({
                        "item_id": id,
                        "status": new_status,
                        "job_type": job_type,
                        "job_id": job_id,
                    })
                }
                "approve" => {
                    let changed = tx.execute(
                        "UPDATE content_items
                         SET status = 'APPROVED', updated_at = datetime('now')
                         WHERE id = ?1 AND status = 'PENDING_QC'",
                        [id],
                    )?;
                    if changed == 0 {
                        return Err(AppError::Conflict(format!(
                            "Item {id} sudah diproses oleh aksi lain"
                        )));
                    }
                    log_event(tx, Some(id), "admin", "qc_approve", json!({ "item_id": id }))?;
                    json!({ "item_id": id, "status": "APPROVED" })
                }
                "regen" => {
                    let from_scene_no = req.from_scene_no.unwrap_or(1);
                    if from_scene_no < 1 {
                        return Err(AppError::BadRequest(
                            "from_scene_no harus >= 1".to_string(),
                        ));
                    }
                    let review_note = req.review_note.unwrap_or_default();

                    let changed = tx.execute(
                        "UPDATE content_items
                         SET status = 'RENDERING',
                             review_note = ?1,
                             retry_count = retry_count + 1,
                             updated_at = datetime('now')
                         WHERE id = ?2 AND status = 'PENDING_QC'",
                        rusqlite::params![review_note, id],
                    )?;
                    if changed == 0 {
                        return Err(AppError::Conflict(format!(
                            "Item {id} sudah diproses oleh aksi lain"
                        )));
                    }

                    let stale_count = tx.execute(
                        "UPDATE content_scenes
                         SET status = 'STALE'
                         WHERE content_item_id = ?1 AND scene_no >= ?2",
                        rusqlite::params![id, from_scene_no],
                    )?;

                    let job_payload = serde_json::to_string(&json!({
                        "content_item_id": id,
                        "from_scene_no": from_scene_no,
                        "review_note": review_note,
                    }))?;
                    tx.execute(
                        "INSERT INTO worker_jobs (content_item_id, job_type, status, payload_json)
                         VALUES (?1, 'flow_render', 'PENDING', ?2)",
                        rusqlite::params![id, job_payload],
                    )?;
                    let job_id = tx.last_insert_rowid();

                    log_event(
                        tx,
                        Some(id),
                        "admin",
                        "qc_regen",
                        json!({
                            "item_id": id,
                            "from_scene_no": from_scene_no,
                            "stale_scenes": stale_count,
                            "job_id": job_id,
                            "review_note": review_note,
                        }),
                    )?;
                    json!({
                        "item_id": id,
                        "status": "RENDERING",
                        "from_scene_no": from_scene_no,
                        "stale_scenes": stale_count,
                        "job_id": job_id,
                    })
                }
                "reject" => {
                    let reason = req.reason.unwrap_or_else(|| "Ditolak di Meja QC".to_string());
                    let cooldown_days = req.cooldown_days.unwrap_or(30).clamp(1, 365);

                    let changed = tx.execute(
                        "UPDATE content_items
                         SET status = 'REJECTED',
                             reject_reason = ?1,
                             preview_video_path = NULL,
                             thumb_path = NULL,
                             updated_at = datetime('now')
                         WHERE id = ?2 AND status = 'PENDING_QC'",
                        rusqlite::params![reason, id],
                    )?;
                    if changed == 0 {
                        return Err(AppError::Conflict(format!(
                            "Item {id} sudah diproses oleh aksi lain"
                        )));
                    }

                    let cooldown_modifier = format!("+{cooldown_days} days");
                    tx.execute(
                        "UPDATE products
                         SET cooldown_until = datetime('now', ?1)
                         WHERE id = ?2",
                        rusqlite::params![cooldown_modifier, product_id],
                    )?;

                    if let Some(p) = preview_video_path {
                        delete_list.push(p);
                    }
                    if let Some(p) = thumb_path {
                        delete_list.push(p);
                    }

                    log_event(
                        tx,
                        Some(id),
                        "admin",
                        "qc_reject",
                        json!({
                            "item_id": id,
                            "reason": reason,
                            "cooldown_days": cooldown_days,
                        }),
                    )?;
                    json!({
                        "item_id": id,
                        "status": "REJECTED",
                        "cooldown_days": cooldown_days,
                    })
                }
                _ => unreachable!(),
            };

            Ok((payload, delete_list))
        })
        .await?;

    // Best-effort safe removal of rejected preview/thumb media inside media_dir.
    for rel in files_to_delete {
        remove_media_file_safe(&media_dir, &rel);
    }

    state.emit_event(
        "item_action",
        json!({ "item_id": id, "action": action, "result": result_json }),
    );

    Ok((StatusCode::OK, Json(result_json)))
}

fn remove_media_file_safe(media_dir: &Path, stored_path: &str) {
    let Ok(base) = std::fs::canonicalize(media_dir) else {
        return;
    };
    let rel = Path::new(stored_path);
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| matches!(c, Component::ParentDir))
    {
        return;
    }
    let joined: PathBuf = base.join(rel);
    let Ok(canonical) = std::fs::canonicalize(&joined) else {
        return;
    };
    if canonical.starts_with(&base) {
        let _ = std::fs::remove_file(canonical);
    }
}

pub fn load_item_detail(
    conn: &Connection,
    id: i64,
) -> Result<Option<ContentItemDetailDto>, AppError> {
    let row_opt = conn
        .query_row(
            "SELECT ci.id, ci.product_id, p.title, p.fingerprint, p.cooldown_until,
                    ci.primary_listing_id, ci.status, ci.storyboard_mode, ci.storyboard_input,
                    ci.qc_mode, ci.gemini_chat_url, ci.flow_project_url,
                    ci.caption_tiktok, ci.hashtags_tiktok, ci.caption_shopee, ci.hashtags_shopee,
                    ci.preview_video_path, ci.thumb_path, ci.reject_reason, ci.review_note,
                    ci.retry_count, ci.created_at, ci.updated_at
             FROM content_items ci
             JOIN products p ON p.id = ci.product_id
             WHERE ci.id = ?1",
            [id],
            |r| {
                Ok(ContentItemDetailDto {
                    id: r.get(0)?,
                    product_id: r.get(1)?,
                    product_title: r.get(2)?,
                    product_fingerprint: r.get(3)?,
                    cooldown_until: r.get(4)?,
                    primary_listing_id: r.get(5)?,
                    status: r.get(6)?,
                    storyboard_mode: r.get(7)?,
                    storyboard_input: r.get(8)?,
                    qc_mode: r.get(9)?,
                    gemini_chat_url: r.get(10)?,
                    flow_project_url: r.get(11)?,
                    caption_tiktok: r.get(12)?,
                    hashtags_tiktok: r.get(13)?,
                    caption_shopee: r.get(14)?,
                    hashtags_shopee: r.get(15)?,
                    preview_video_path: r.get(16)?,
                    thumb_path: r.get(17)?,
                    reject_reason: r.get(18)?,
                    review_note: r.get(19)?,
                    retry_count: r.get(20)?,
                    created_at: r.get(21)?,
                    updated_at: r.get(22)?,
                    primary_listing: None,
                    selected_image: None,
                    images: Vec::new(),
                    scenes: Vec::new(),
                })
            },
        )
        .optional()?;

    let Some(mut item) = row_opt else {
        return Ok(None);
    };

    if let Some(listing_id) = item.primary_listing_id {
        item.primary_listing = conn
            .query_row(
                "SELECT id, product_id, platform, is_primary, match_status, shop_name,
                        product_url, affiliate_url, price_snapshot, commission_snapshot,
                        commission_pct, commission_xtra, rating_snapshot, review_count_snapshot,
                        shop_rating_snapshot, shop_badge, sold_total_snapshot, sold_30d_snapshot,
                        rank_position, weighted_rating, velocity_per_day, velocity_source,
                        selection_score, selection_reason, stock_ok, snapshot_at
                 FROM platform_listings WHERE id = ?1",
                [listing_id],
                |r| {
                    Ok(PlatformListingDto {
                        id: r.get(0)?,
                        product_id: r.get(1)?,
                        platform: r.get(2)?,
                        is_primary: r.get::<_, i64>(3)? != 0,
                        match_status: r.get(4)?,
                        shop_name: r.get(5)?,
                        product_url: r.get(6)?,
                        affiliate_url: r.get(7)?,
                        price_snapshot: r.get(8)?,
                        commission_snapshot: r.get(9)?,
                        commission_pct: r.get(10)?,
                        commission_xtra: r.get::<_, i64>(11)? != 0,
                        rating_snapshot: r.get(12)?,
                        review_count_snapshot: r.get(13)?,
                        shop_rating_snapshot: r.get(14)?,
                        shop_badge: r.get(15)?,
                        sold_total_snapshot: r.get(16)?,
                        sold_30d_snapshot: r.get(17)?,
                        rank_position: r.get(18)?,
                        weighted_rating: r.get(19)?,
                        velocity_per_day: r.get(20)?,
                        velocity_source: r.get(21)?,
                        selection_score: r.get(22)?,
                        selection_reason: r.get(23)?,
                        stock_ok: r.get::<_, i64>(24)? != 0,
                        snapshot_at: r.get(25)?,
                    })
                },
            )
            .optional()?;
    }

    let mut img_stmt = conn.prepare(
        "SELECT id, product_id, listing_id, slide_no, local_path, width, height,
                quality_score, quality_reason, is_selected
         FROM product_images
         WHERE product_id = ?1
         ORDER BY is_selected DESC, slide_no ASC, id ASC",
    )?;
    let images = img_stmt
        .query_map([item.product_id], |r| {
            Ok(ProductImageDto {
                id: r.get(0)?,
                product_id: r.get(1)?,
                listing_id: r.get(2)?,
                slide_no: r.get(3)?,
                local_path: r.get(4)?,
                width: r.get(5)?,
                height: r.get(6)?,
                quality_score: r.get(7)?,
                quality_reason: r.get(8)?,
                is_selected: r.get::<_, i64>(9)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    item.selected_image = images.iter().find(|img| img.is_selected).cloned();
    item.images = images;

    let mut sc_stmt = conn.prepare(
        "SELECT id, content_item_id, scene_no, mode, beat_summary_id, prompt_en,
                status, clip_local_path, preview_path, error_code, retry_count
         FROM content_scenes
         WHERE content_item_id = ?1
         ORDER BY scene_no ASC",
    )?;
    item.scenes = sc_stmt
        .query_map([item.id], |r| {
            Ok(ContentSceneDto {
                id: r.get(0)?,
                content_item_id: r.get(1)?,
                scene_no: r.get(2)?,
                mode: r.get(3)?,
                beat_summary_id: r.get(4)?,
                prompt_en: r.get(5)?,
                status: r.get(6)?,
                clip_local_path: r.get(7)?,
                preview_path: r.get(8)?,
                error_code: r.get(9)?,
                retry_count: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(Some(item))
}
