use std::path::Path;
use std::sync::{Arc, Mutex};

use rusqlite::{Connection, Transaction, TransactionBehavior};

use crate::error::AppError;

pub const INIT_MIGRATION_SQL: &str = include_str!("../migrations/001_init.sql");

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(path)?;
        Self::init_conn(conn)
    }

    pub fn open_in_memory() -> Result<Self, AppError> {
        let conn = Connection::open_in_memory()?;
        Self::init_conn(conn)
    }

    fn init_conn(conn: Connection) -> Result<Self, AppError> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;
        conn.execute_batch(INIT_MIGRATION_SQL)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub async fn with_conn<F, R>(&self, f: F) -> Result<R, AppError>
    where
        F: FnOnce(&mut Connection) -> Result<R, AppError> + Send + 'static,
        R: Send + 'static,
    {
        let conn = Arc::clone(&self.conn);
        tokio::task::spawn_blocking(move || {
            let mut guard = conn
                .lock()
                .map_err(|_| AppError::Config("Database mutex poisoned".to_string()))?;
            f(&mut guard)
        })
        .await
        .map_err(|e| AppError::Config(format!("blocking task failed: {e}")))?
    }

    pub async fn with_immediate_tx<F, R>(&self, f: F) -> Result<R, AppError>
    where
        F: FnOnce(&Transaction<'_>) -> Result<R, AppError> + Send + 'static,
        R: Send + 'static,
    {
        self.with_conn(move |conn| {
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let out = f(&tx)?;
            tx.commit()?;
            Ok(out)
        })
        .await
    }
}

pub fn ensure_worker_row(tx: &Transaction<'_>, worker_id: &str) -> Result<(), rusqlite::Error> {
    tx.execute(
        "INSERT OR IGNORE INTO workers (id, status, max_jobs_per_run) VALUES (?1, 'OFFLINE', 3)",
        [worker_id],
    )?;
    Ok(())
}

pub fn log_event(
    tx: &Transaction<'_>,
    content_item_id: Option<i64>,
    actor: &str,
    action: &str,
    detail: serde_json::Value,
) -> Result<(), AppError> {
    let detail_json = serde_json::to_string(&detail)?;
    tx.execute(
        "INSERT INTO events_log (content_item_id, actor, action, detail_json)
         VALUES (?1, ?2, ?3, ?4)",
        rusqlite::params![content_item_id, actor, action, detail_json],
    )?;
    Ok(())
}
