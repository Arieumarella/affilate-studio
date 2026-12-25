use axum::extract::State;
use axum::http::HeaderMap;
use axum::Json;
use rusqlite::Connection;
use serde_json::json;

use crate::auth::require_admin;
use crate::error::AppError;
use crate::models::AutoPickConfig;
use crate::state::AppState;

pub fn load_auto_pick_config(conn: &Connection) -> Result<AutoPickConfig, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM auto_pick_config WHERE key = 'default'",
            [],
            |row| row.get(0),
        )
        .ok();
    match raw {
        Some(json_str) => Ok(serde_json::from_str(&json_str)?),
        None => Ok(AutoPickConfig::default()),
    }
}

pub async fn get_auto_pick_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<AutoPickConfig>, AppError> {
    require_admin(&headers, &state.config)?;
    let cfg = state.db.with_conn(|conn| load_auto_pick_config(conn)).await?;
    Ok(Json(cfg))
}

pub async fn update_auto_pick_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(cfg): Json<AutoPickConfig>,
) -> Result<Json<AutoPickConfig>, AppError> {
    require_admin(&headers, &state.config)?;

    if !cfg.min_product_rating.is_finite()
        || cfg.min_product_rating < 0.0
        || cfg.min_product_rating > 5.0
    {
        return Err(AppError::BadRequest(
            "min_product_rating harus di rentang 0..5".to_string(),
        ));
    }
    if !cfg.min_shop_rating.is_finite()
        || cfg.min_shop_rating < 0.0
        || cfg.min_shop_rating > 5.0
    {
        return Err(AppError::BadRequest(
            "min_shop_rating harus di rentang 0..5".to_string(),
        ));
    }
    if !cfg.min_commission_pct.is_finite()
        || cfg.min_commission_pct < 0.0
        || cfg.min_commission_pct > 100.0
    {
        return Err(AppError::BadRequest(
            "min_commission_pct harus di rentang 0..100".to_string(),
        ));
    }
    if cfg.min_sold_total < 0 || cfg.min_review_count < 0 || cfg.min_photo_short_side < 1 {
        return Err(AppError::BadRequest(
            "min_sold_total, min_review_count tidak boleh negatif dan min_photo_short_side >= 1"
                .to_string(),
        ));
    }

    let cfg_clone = cfg.clone();
    state
        .db
        .with_immediate_tx(move |tx| {
            let value_json = serde_json::to_string(&cfg_clone)?;
            tx.execute(
                "INSERT INTO auto_pick_config (key, value_json, updated_at)
                 VALUES ('default', ?1, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET
                    value_json = excluded.value_json,
                    updated_at = datetime('now')",
                [value_json],
            )?;
            Ok(())
        })
        .await?;

    state.emit_event("settings_updated", json!({ "key": "auto_pick_config" }));
    Ok(Json(cfg))
}
