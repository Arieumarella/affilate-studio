use tokio::sync::broadcast;

use crate::config::AppConfig;
use crate::db::Db;

#[derive(Clone)]
pub struct AppState {
    pub config: AppConfig,
    pub db: Db,
    pub events_tx: broadcast::Sender<String>,
}

impl AppState {
    pub fn new(config: AppConfig, db: Db) -> Self {
        let (events_tx, _) = broadcast::channel(128);
        Self {
            config,
            db,
            events_tx,
        }
    }

    pub fn emit_event(&self, event_type: &str, payload: serde_json::Value) {
        let msg = serde_json::json!({
            "type": event_type,
            "data": payload,
            "ts": chrono::Utc::now().to_rfc3339(),
        });
        if let Ok(s) = serde_json::to_string(&msg) {
            let _ = self.events_tx.send(s);
        }
    }
}
