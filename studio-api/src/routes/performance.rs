use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::auth::{require_admin, require_worker};
use crate::error::AppError;
use crate::models::{PerformanceLogDto, PerformanceSummaryDto, PerformanceTopItemDto};
use crate::state::AppState;

const ALLOWED_PLATFORMS: &[&str] = &["tiktok", "shopee", "ig_reels", "yt_shorts", "other"];
const ALLOWED_SOURCES: &[&str] = &["manual", "csv", "email_digest", "hermes"];

#[derive(Debug, Deserialize)]
pub struct ListPerformanceQuery {
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePerformanceRequest {
    pub content_item_id: Option<i64>,
    pub product_title: String,
    pub platform: Option<String>,
    pub hook_note: Option<String>,
    #[serde(default)]
    pub views: i64,
    #[serde(default)]
    pub clicks: i64,
    #[serde(default)]
    pub orders: i64,
    #[serde(default)]
    pub commission_idr: f64,
    pub recorded_date: Option<String>,
    pub source: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ImportPerformanceRequest {
    pub csv: Option<String>,
    pub rows: Option<Vec<CreatePerformanceRequest>>,
    pub source: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PerformanceListResponse {
    pub logs: Vec<PerformanceLogDto>,
    pub summary: PerformanceSummaryDto,
}

#[derive(Debug, Serialize)]
pub struct ImportPerformanceResponse {
    pub inserted: usize,
    pub skipped: usize,
    pub errors: Vec<String>,
}

fn normalize_platform(raw: Option<&str>) -> Result<String, AppError> {
    let val = raw.unwrap_or("shopee").trim().to_lowercase();
    let mapped = match val.as_str() {
        "tt" | "tiktok_shop" | "tiktok shop" => "tiktok",
        "sp" | "shopee_video" | "shopee video" => "shopee",
        "ig" | "instagram" | "reels" => "ig_reels",
        "yt" | "youtube" | "shorts" => "yt_shorts",
        other => other,
    };
    if ALLOWED_PLATFORMS.contains(&mapped) {
        Ok(mapped.to_string())
    } else {
        Err(AppError::BadRequest(format!(
            "platform tidak valid: '{val}'. Gunakan tiktok, shopee, ig_reels, yt_shorts, atau other."
        )))
    }
}

fn normalize_source(raw: Option<&str>, default_src: &str) -> String {
    let val = raw.unwrap_or(default_src).trim().to_lowercase();
    if ALLOWED_SOURCES.contains(&val.as_str()) {
        val
    } else {
        default_src.to_string()
    }
}

fn normalize_date(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.len() >= 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' {
        let d = &s[..10];
        if d.chars()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
        {
            let month: u32 = d[5..7].parse().ok()?;
            let day: u32 = d[8..10].parse().ok()?;
            if (1..=12).contains(&month) && (1..=31).contains(&day) {
                return Some(d.to_string());
            }
        }
    }
    None
}

fn insert_log(
    conn: &Connection,
    req: &CreatePerformanceRequest,
    default_source: &str,
) -> Result<i64, AppError> {
    let title = req.product_title.trim();
    if title.is_empty() {
        return Err(AppError::BadRequest(
            "product_title wajib diisi.".to_string(),
        ));
    }
    if req.views < 0
        || req.clicks < 0
        || req.orders < 0
        || !req.commission_idr.is_finite()
        || req.commission_idr < 0.0
    {
        return Err(AppError::BadRequest(
            "views, clicks, orders, dan commission_idr harus valid dan tidak boleh negatif."
                .to_string(),
        ));
    }
    let platform = normalize_platform(req.platform.as_deref())?;
    let source = normalize_source(req.source.as_deref(), default_source);
    let hook = req
        .hook_note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let valid_item_id = match req.content_item_id {
        Some(id) if id > 0 => {
            let exists: i64 = conn
                .query_row(
                    "SELECT COUNT(1) FROM content_items WHERE id = ?1",
                    [id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if exists > 0 { Some(id) } else { None }
        }
        _ => None,
    };

    if let Some(date) = normalize_date(req.recorded_date.as_deref()) {
        conn.execute(
            "INSERT INTO performance_logs
                (content_item_id, product_title, platform, hook_note, views, clicks, orders, commission_idr, recorded_date, source)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                valid_item_id,
                title,
                platform,
                hook,
                req.views,
                req.clicks,
                req.orders,
                req.commission_idr,
                date,
                source
            ],
        )?;
    } else {
        conn.execute(
            "INSERT INTO performance_logs
                (content_item_id, product_title, platform, hook_note, views, clicks, orders, commission_idr, source)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                valid_item_id,
                title,
                platform,
                hook,
                req.views,
                req.clicks,
                req.orders,
                req.commission_idr,
                source
            ],
        )?;
    }
    Ok(conn.last_insert_rowid())
}

fn format_idr_short(amount: f64) -> String {
    let n = amount.round() as i64;
    let s = n.to_string();
    let mut out = String::with_capacity(s.len() + 4);
    for (i, ch) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    out.chars().rev().collect()
}

pub fn load_performance_summary(conn: &Connection) -> Result<PerformanceSummaryDto, AppError> {
    let (total_logs, total_views, total_clicks, total_orders, total_commission_idr): (
        i64,
        i64,
        i64,
        i64,
        f64,
    ) = conn.query_row(
        "SELECT
            COUNT(1),
            COALESCE(SUM(views), 0),
            COALESCE(SUM(clicks), 0),
            COALESCE(SUM(orders), 0),
            COALESCE(SUM(commission_idr), 0.0)
         FROM performance_logs",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    )?;

    let mut stmt = conn.prepare(
        "SELECT
            product_title,
            platform,
            MAX(hook_note) AS hook_note,
            SUM(views) AS views,
            SUM(clicks) AS clicks,
            SUM(orders) AS orders,
            SUM(commission_idr) AS commission_idr
         FROM performance_logs
         GROUP BY LOWER(TRIM(product_title)), platform
         ORDER BY commission_idr DESC, orders DESC, views DESC
         LIMIT 5",
    )?;
    let top_items = stmt
        .query_map([], |r| {
            Ok(PerformanceTopItemDto {
                product_title: r.get(0)?,
                platform: r.get(1)?,
                hook_note: r.get(2)?,
                views: r.get(3)?,
                clicks: r.get(4)?,
                orders: r.get(5)?,
                commission_idr: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let prompt_context = if top_items.is_empty() {
        String::new()
    } else {
        let mut lines = vec![format!(
            "Ringkasan performa historis ({total_logs} log | {} views | {} order | Rp{} komisi):",
            total_views,
            total_orders,
            format_idr_short(total_commission_idr)
        )];
        for (idx, it) in top_items.iter().enumerate() {
            let hook_part = it
                .hook_note
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(|h| format!(" | hook: \"{h}\""))
                .unwrap_or_default();
            lines.push(format!(
                "{}. [{}] {} — {} views, {} order, Rp{}{}",
                idx + 1,
                it.platform.to_uppercase(),
                it.product_title,
                it.views,
                it.orders,
                format_idr_short(it.commission_idr),
                hook_part
            ));
        }
        lines.push(
            "Gunakan pola hook/angle dari pemenang di atas sebagai inspirasi (tetap fokus 100% pada foto produk saat ini tanpa mengarang harga)."
                .to_string(),
        );
        lines.join("\n")
    };

    Ok(PerformanceSummaryDto {
        total_logs,
        total_views,
        total_clicks,
        total_orders,
        total_commission_idr,
        top_items,
        prompt_context,
    })
}

fn split_csv_line(line: &str, delim: char) -> Vec<String> {
    let mut fields = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    cur.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                cur.push(ch);
            }
        } else if ch == '"' {
            in_quotes = true;
        } else if ch == delim {
            fields.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(ch);
        }
    }
    fields.push(cur.trim().to_string());
    fields
}

fn parse_csv_rows(csv: &str) -> Result<Vec<(usize, CreatePerformanceRequest)>, String> {
    let lines: Vec<(usize, &str)> = csv
        .lines()
        .enumerate()
        .map(|(i, l)| (i + 1, l.trim()))
        .filter(|(_, l)| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return Ok(Vec::new());
    }

    let first = lines[0].1;
    let delim = if first.matches(';').count() > first.matches(',').count() {
        ';'
    } else {
        ','
    };

    let first_cols: Vec<String> = split_csv_line(first, delim)
        .into_iter()
        .map(|c| c.to_lowercase())
        .collect();
    let has_header = first_cols.iter().any(|c| {
        matches!(
            c.as_str(),
            "product_title" | "produk" | "title" | "views" | "commission_idr" | "komisi"
        )
    });

    let find_col = |names: &[&str]| -> Option<usize> {
        if !has_header {
            return None;
        }
        first_cols
            .iter()
            .position(|c| names.contains(&c.as_str()))
    };

    let col_item_id = find_col(&["content_item_id", "item_id"]);
    let col_title = find_col(&["product_title", "produk", "title", "nama_produk"]);
    let col_platform = find_col(&["platform"]);
    let col_hook = find_col(&["hook_note", "hook", "catatan"]);
    let col_views = find_col(&["views", "tayangan"]);
    let col_clicks = find_col(&["clicks", "klik"]);
    let col_orders = find_col(&["orders", "order", "pesanan"]);
    let col_comm = find_col(&["commission_idr", "komisi", "commission"]);
    let col_date = find_col(&["recorded_date", "tanggal", "date"]);

    let start_idx = if has_header { 1 } else { 0 };
    let mut parsed = Vec::new();
    for (line_no, raw_line) in &lines[start_idx..] {
        let cols = split_csv_line(raw_line, delim);
        let get = |opt_idx: Option<usize>, fallback_idx: usize| -> Option<String> {
            let idx = if has_header { opt_idx? } else { fallback_idx };
            cols.get(idx).cloned()
        };

        let parse_i64 = |opt: Option<String>| -> i64 {
            opt.as_deref()
                .map(|s| s.replace(['.', ',', ' '], ""))
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0)
        };
        let parse_f64 = |opt: Option<String>| -> f64 {
            opt.as_deref()
                .map(|s| {
                    s.replace("Rp", "")
                        .replace("rp", "")
                        .replace(['.', ' '], "")
                        .replace(',', ".")
                })
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0)
        };

        let product_title = get(col_title, 0).unwrap_or_default();
        if product_title.trim().is_empty() {
            return Err(format!("Baris {line_no}: kolom product_title kosong"));
        }

        let content_item_id = get(col_item_id, usize::MAX)
            .and_then(|s| s.parse::<i64>().ok())
            .filter(|id| *id > 0);

        parsed.push((
            *line_no,
            CreatePerformanceRequest {
                content_item_id,
                product_title,
                platform: get(col_platform, 1).filter(|s| !s.is_empty()),
                hook_note: get(col_hook, 2).filter(|s| !s.is_empty()),
                views: parse_i64(get(col_views, 3)),
                clicks: parse_i64(get(col_clicks, 4)),
                orders: parse_i64(get(col_orders, 5)),
                commission_idr: parse_f64(get(col_comm, 6)),
                recorded_date: get(col_date, 7).filter(|s| !s.is_empty()),
                source: Some("csv".to_string()),
            },
        ));
    }
    Ok(parsed)
}

pub async fn list_performance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ListPerformanceQuery>,
) -> Result<Json<PerformanceListResponse>, AppError> {
    require_admin(&headers, &state.config)?;
    let limit = query.limit.unwrap_or(100).clamp(1, 500);

    let out = state
        .db
        .with_conn(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT id, content_item_id, product_title, platform, hook_note,
                        views, clicks, orders, commission_idr, recorded_date, source, created_at
                 FROM performance_logs
                 ORDER BY recorded_date DESC, id DESC
                 LIMIT ?1",
            )?;
            let logs = stmt
                .query_map([limit], |r| {
                    Ok(PerformanceLogDto {
                        id: r.get(0)?,
                        content_item_id: r.get(1)?,
                        product_title: r.get(2)?,
                        platform: r.get(3)?,
                        hook_note: r.get(4)?,
                        views: r.get(5)?,
                        clicks: r.get(6)?,
                        orders: r.get(7)?,
                        commission_idr: r.get(8)?,
                        recorded_date: r.get(9)?,
                        source: r.get(10)?,
                        created_at: r.get(11)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let summary = load_performance_summary(conn)?;
            Ok(PerformanceListResponse { logs, summary })
        })
        .await?;

    Ok(Json(out))
}

pub async fn create_performance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreatePerformanceRequest>,
) -> Result<(StatusCode, Json<PerformanceLogDto>), AppError> {
    require_admin(&headers, &state.config)?;

    let created = state
        .db
        .with_conn(move |conn| {
            let id = insert_log(conn, &req, "manual")?;
            let row = conn.query_row(
                "SELECT id, content_item_id, product_title, platform, hook_note,
                        views, clicks, orders, commission_idr, recorded_date, source, created_at
                 FROM performance_logs WHERE id = ?1",
                [id],
                |r| {
                    Ok(PerformanceLogDto {
                        id: r.get(0)?,
                        content_item_id: r.get(1)?,
                        product_title: r.get(2)?,
                        platform: r.get(3)?,
                        hook_note: r.get(4)?,
                        views: r.get(5)?,
                        clicks: r.get(6)?,
                        orders: r.get(7)?,
                        commission_idr: r.get(8)?,
                        recorded_date: r.get(9)?,
                        source: r.get(10)?,
                        created_at: r.get(11)?,
                    })
                },
            )?;
            Ok(row)
        })
        .await?;

    state.emit_event("performance_updated", json!({ "id": created.id }));
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn import_performance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ImportPerformanceRequest>,
) -> Result<Json<ImportPerformanceResponse>, AppError> {
    require_admin(&headers, &state.config)?;

    let default_source = normalize_source(req.source.as_deref(), "csv");
    let entries: Vec<(usize, CreatePerformanceRequest)> = if let Some(csv) = req.csv {
        parse_csv_rows(&csv).map_err(AppError::BadRequest)?
    } else if let Some(rows) = req.rows {
        rows.into_iter()
            .enumerate()
            .map(|(i, r)| (i + 1, r))
            .collect()
    } else {
        return Err(AppError::BadRequest(
            "Kirim field 'csv' (teks CSV) atau 'rows' (array JSON).".to_string(),
        ));
    };

    let res = state
        .db
        .with_conn(move |conn| {
            let mut inserted = 0usize;
            let mut skipped = 0usize;
            let mut errors = Vec::new();
            for (line_no, row) in entries {
                match insert_log(conn, &row, &default_source) {
                    Ok(_) => inserted += 1,
                    Err(e) => {
                        skipped += 1;
                        if errors.len() < 10 {
                            errors.push(format!("Baris {line_no}: {e}"));
                        }
                    }
                }
            }
            Ok(ImportPerformanceResponse {
                inserted,
                skipped,
                errors,
            })
        })
        .await?;

    if res.inserted > 0 {
        state.emit_event("performance_updated", json!({ "inserted": res.inserted }));
    }
    Ok(Json(res))
}

pub async fn delete_performance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Result<Json<Value>, AppError> {
    require_admin(&headers, &state.config)?;
    let affected = state
        .db
        .with_conn(move |conn| {
            let n = conn.execute("DELETE FROM performance_logs WHERE id = ?1", [id])?;
            Ok(n)
        })
        .await?;
    if affected == 0 {
        return Err(AppError::NotFound(format!(
            "performance_log {id} tidak ditemukan"
        )));
    }
    state.emit_event("performance_updated", json!({ "deleted_id": id }));
    Ok(Json(json!({ "deleted": true, "id": id })))
}

pub async fn worker_performance_summary(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<PerformanceSummaryDto>, AppError> {
    require_worker(&headers, &state.config)?;
    let summary = state
        .db
        .with_conn(|conn| load_performance_summary(conn))
        .await?;
    Ok(Json(summary))
}
