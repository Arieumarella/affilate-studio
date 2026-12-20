use axum::http::{header, HeaderMap};
use subtle::ConstantTimeEq;

use crate::config::AppConfig;
use crate::error::AppError;

pub fn constant_time_eq_str(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    ab.ct_eq(bb).into()
}

fn extract_bearer(headers: &HeaderMap) -> Option<&str> {
    let raw = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = raw.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("Bearer") {
        return None;
    }
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed)
}

pub fn require_admin(headers: &HeaderMap, config: &AppConfig) -> Result<(), AppError> {
    let token = extract_bearer(headers)
        .ok_or_else(|| AppError::Unauthorized("Missing or malformed Bearer token".to_string()))?;

    if !constant_time_eq_str(token, &config.admin_token) {
        return Err(AppError::Unauthorized("Invalid admin token".to_string()));
    }

    Ok(())
}

pub fn require_worker(headers: &HeaderMap, config: &AppConfig) -> Result<(), AppError> {
    let token = extract_bearer(headers)
        .ok_or_else(|| AppError::Unauthorized("Missing or malformed Bearer token".to_string()))?;

    if !constant_time_eq_str(token, &config.worker_token) {
        return Err(AppError::Unauthorized("Invalid worker token".to_string()));
    }

    if let (Some(expected_id), Some(expected_secret)) = (
        config.cf_access_client_id.as_deref(),
        config.cf_access_client_secret.as_deref(),
    ) {
        let got_id = headers
            .get("cf-access-client-id")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let got_secret = headers
            .get("cf-access-client-secret")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");

        let id_ok = constant_time_eq_str(got_id, expected_id);
        let secret_ok = constant_time_eq_str(got_secret, expected_secret);
        if !(id_ok && secret_ok) {
            return Err(AppError::Forbidden(
                "Invalid Cloudflare Access Service Token".to_string(),
            ));
        }
    }

    Ok(())
}
