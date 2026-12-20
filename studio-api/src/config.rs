use std::net::SocketAddr;
use std::path::PathBuf;

use crate::error::AppError;

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub bind_addr: SocketAddr,
    pub db_path: PathBuf,
    pub media_dir: PathBuf,
    pub admin_token: String,
    pub worker_token: String,
    pub cf_access_client_id: Option<String>,
    pub cf_access_client_secret: Option<String>,
    pub worker_offline_secs: i64,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, AppError> {
        let host = std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
        if host != "127.0.0.1" {
            return Err(AppError::Config(format!(
                "HOST wajib 127.0.0.1 (ditemukan: {host}). Dilarang bind ke alamat publik."
            )));
        }

        let port: u16 = std::env::var("PORT")
            .unwrap_or_else(|_| "8080".to_string())
            .parse()
            .map_err(|_| AppError::Config("PORT tidak valid".to_string()))?;

        let bind_addr: SocketAddr = format!("127.0.0.1:{port}")
            .parse()
            .map_err(|_| AppError::Config("bind_addr tidak valid".to_string()))?;

        let admin_token = std::env::var("ADMIN_TOKEN")
            .map_err(|_| AppError::Config("ADMIN_TOKEN wajib diset di environment".to_string()))?;
        if admin_token.trim().is_empty() {
            return Err(AppError::Config("ADMIN_TOKEN tidak boleh kosong".to_string()));
        }

        let worker_token = std::env::var("WORKER_TOKEN")
            .map_err(|_| AppError::Config("WORKER_TOKEN wajib diset di environment".to_string()))?;
        if worker_token.trim().is_empty() {
            return Err(AppError::Config("WORKER_TOKEN tidak boleh kosong".to_string()));
        }

        let cf_access_client_id = non_empty_env("CF_ACCESS_CLIENT_ID");
        let cf_access_client_secret = non_empty_env("CF_ACCESS_CLIENT_SECRET");
        if cf_access_client_id.is_some() != cf_access_client_secret.is_some() {
            return Err(AppError::Config(
                "CF_ACCESS_CLIENT_ID dan CF_ACCESS_CLIENT_SECRET harus diset berpasangan".to_string(),
            ));
        }

        let db_path = PathBuf::from(
            std::env::var("DB_PATH").unwrap_or_else(|_| "data/studio.db".to_string()),
        );
        let media_dir = PathBuf::from(
            std::env::var("MEDIA_DIR").unwrap_or_else(|_| "data/media".to_string()),
        );
        let worker_offline_secs = std::env::var("WORKER_OFFLINE_SECS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(30);

        Ok(Self {
            bind_addr,
            db_path,
            media_dir,
            admin_token,
            worker_token,
            cf_access_client_id,
            cf_access_client_secret,
            worker_offline_secs,
        })
    }
}

fn non_empty_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}
