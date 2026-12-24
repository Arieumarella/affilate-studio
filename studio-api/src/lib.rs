pub mod auth;
pub mod config;
pub mod db;
pub mod error;
pub mod models;
pub mod routes;
pub mod scoring;
pub mod state;

use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post};
use axum::Router;

use crate::state::AppState;

pub fn build_router(state: AppState) -> Router {
    Router::new()
        // Public health check
        .route("/api/health", get(routes::health::health))
        // Admin endpoints
        .route("/api/events", get(routes::events::sse_events))
        .route(
            "/api/keywords",
            get(routes::keywords::list_keywords).post(routes::keywords::create_keyword),
        )
        .route("/api/candidates", get(routes::candidates::list_candidates))
        .route(
            "/api/candidates/enqueue",
            post(routes::candidates::enqueue_candidates),
        )
        .route(
            "/api/candidates/{id}",
            axum::routing::delete(routes::candidates::delete_candidate),
        )
        .route("/api/items", get(routes::items::list_items))
        .route(
            "/api/items/{id}",
            get(routes::items::get_item).patch(routes::items::patch_item),
        )
        .route("/api/items/{id}/action", post(routes::items::item_action))
        .route("/api/media/{id}", get(routes::media::serve_media))
        .route(
            "/api/settings/auto-pick",
            get(routes::settings::get_auto_pick_settings)
                .put(routes::settings::update_auto_pick_settings),
        )
        .route(
            "/api/performance",
            get(routes::performance::list_performance)
                .post(routes::performance::create_performance),
        )
        .route(
            "/api/performance/import",
            post(routes::performance::import_performance),
        )
        .route(
            "/api/performance/{id}",
            axum::routing::delete(routes::performance::delete_performance),
        )
        .route("/api/worker/status", get(routes::worker::worker_status))
        .route("/api/worker/control", post(routes::worker::worker_control))
        // Worker endpoints
        .route(
            "/api/worker/heartbeat",
            post(routes::worker::worker_heartbeat),
        )
        .route("/api/worker/claim", post(routes::worker::worker_claim))
        .route(
            "/api/worker/candidates",
            post(routes::worker::worker_submit_candidates),
        )
        .route(
            "/api/worker/shopee-import",
            post(routes::worker::worker_shopee_import),
        )
        .route(
            "/api/worker/items/{id}/context",
            get(routes::worker::worker_item_context),
        )
        .route(
            "/api/worker/media/{id}",
            get(routes::media::serve_worker_media),
        )
        .route(
            "/api/worker/performance-summary",
            get(routes::performance::worker_performance_summary),
        )
        .route(
            "/api/worker/complete",
            post(routes::worker::worker_complete).layer(DefaultBodyLimit::max(50 * 1024 * 1024)),
        )
        .fallback(routes::static_ui::serve_embedded_ui)
        .with_state(state)
}
