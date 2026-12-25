use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use base64::Engine as _;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use studio_api::build_router;
use studio_api::config::AppConfig;
use studio_api::db::Db;
use studio_api::models::AutoPickConfig;
use studio_api::scoring::{
    calculate_velocity, parse_id_number, pick_best_candidate_with_photos, score_candidates,
    weighted_rating, CandidateInput, CandidateWithPhotos, PhotoCandidate, SnapshotPrev,
    VelocitySource,
};
use studio_api::state::AppState;
use tower::ServiceExt;

const ADMIN_TOKEN: &str = "test-admin-secret-token";
const WORKER_TOKEN: &str = "test-worker-secret-token";

fn test_state(media_dir: PathBuf) -> AppState {
    let _ = std::fs::create_dir_all(&media_dir);
    let config = AppConfig {
        bind_addr: "127.0.0.1:8080".parse().unwrap(),
        db_path: PathBuf::from(":memory:"),
        media_dir,
        admin_token: ADMIN_TOKEN.to_string(),
        worker_token: WORKER_TOKEN.to_string(),
        cf_access_client_id: None,
        cf_access_client_secret: None,
        worker_offline_secs: 30,
    };
    let db = Db::open_in_memory().expect("open in-memory db");
    AppState::new(config, db)
}

fn temp_media_dir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "affiliate_studio_test_{}_{}",
        label,
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    bearer: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(tok) = bearer {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let req = if let Some(b) = body {
        builder = builder.header(header::CONTENT_TYPE, "application/json");
        builder.body(Body::from(serde_json::to_vec(&b).unwrap())).unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };

    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let val = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::String(String::from_utf8_lossy(&bytes).into_owned()))
    };
    (status, val)
}

#[test]
fn test_parse_id_number_variants() {
    assert_eq!(parse_id_number("1,2 rb"), Some(1200));
    assert_eq!(parse_id_number("1.2K"), Some(1200));
    assert_eq!(parse_id_number("3,5 jt"), Some(3_500_000));
    assert_eq!(parse_id_number("3.5M"), Some(3_500_000));
    assert_eq!(parse_id_number("12.400"), Some(12400));
    assert_eq!(parse_id_number("12,400"), Some(12400));
    assert_eq!(parse_id_number("10rb+ terjual"), Some(10000));
    assert_eq!(parse_id_number("terjual 2,3 rb"), Some(2300));
    assert_eq!(parse_id_number("850"), Some(850));
    assert_eq!(parse_id_number("0"), Some(0));
    assert_eq!(parse_id_number("-50"), None);
    assert_eq!(parse_id_number(""), None);
    assert_eq!(parse_id_number("tidak ada angka"), None);
}

#[test]
fn test_weighted_rating_bayesian_prefers_volume() {
    let high_volume = weighted_rating(4.8, 2000, 50.0, 4.6);
    let low_volume = weighted_rating(5.0, 5, 50.0, 4.6);
    assert!(
        high_volume > low_volume,
        "expected 4.8 (2000) [{high_volume:.4}] > 5.0 (5) [{low_volume:.4}]"
    );
    assert!((high_volume - 4.7951).abs() < 0.001);
    assert!((low_volume - 4.6364).abs() < 0.001);
}

#[test]
fn test_velocity_delta_and_fallbacks() {
    // Priority 1: delta_snapshot (>= 24h)
    let prev = SnapshotPrev {
        sold_total: Some(1000),
        elapsed_hours: 48.0,
    };
    let (v1, s1) = calculate_velocity(Some(1300), Some(900), Some(1), Some(&prev));
    assert_eq!(s1, VelocitySource::DeltaSnapshot);
    assert!((v1 - 150.0).abs() < 0.01);

    // Too recent snapshot (< 24h) -> fallback to sold_30d_proxy
    let recent = SnapshotPrev {
        sold_total: Some(1000),
        elapsed_hours: 12.0,
    };
    let (v2, s2) = calculate_velocity(Some(1100), Some(600), Some(1), Some(&recent));
    assert_eq!(s2, VelocitySource::Sold30dProxy);
    assert!((v2 - 20.0).abs() < 0.01);

    // No snapshot and no sold_30d -> fallback to bestseller_rank
    let (v3, s3) = calculate_velocity(Some(500), None, Some(4), None);
    assert_eq!(s3, VelocitySource::BestsellerRank);
    assert!((v3 - 0.25).abs() < 0.001);
}

#[test]
fn test_auto_pick_disqualification_and_scoring() {
    let cfg = AutoPickConfig::default();
    let candidates = vec![
        CandidateInput {
            platform: "tiktok".into(),
            shop_name: "Toko Juara Official".into(),
            title: "Botol Minum Vacuum 1L".into(),
            category: Some("Rumah Tangga".into()),
            product_url: "https://shop.tiktok.com/product/1".into(),
            affiliate_url: Some("https://vt.tiktok.com/a1".into()),
            price: Some(99000.0),
            commission_snapshot: Some(12000.0),
            commission_pct: 12.0,
            commission_xtra: true,
            affiliate_active: true,
            rating: 4.85,
            review_count: 1500,
            shop_rating: Some(4.9),
            shop_badge: Some("official".into()),
            sold_total: Some(12000),
            sold_30d: Some(3000),
            rank_position: Some(1),
            stock_ok: true,
            cooldown_active: false,
            prev_snapshot: None,
        },
        CandidateInput {
            platform: "tiktok".into(),
            shop_name: "Toko KW".into(),
            title: "Botol Minum KW Murah".into(),
            category: None,
            product_url: "https://shop.tiktok.com/product/2".into(),
            affiliate_url: None,
            price: Some(35000.0),
            commission_snapshot: None,
            commission_pct: 15.0,
            commission_xtra: true,
            affiliate_active: true,
            rating: 4.9,
            review_count: 500,
            shop_rating: Some(4.8),
            shop_badge: None,
            sold_total: Some(5000),
            sold_30d: Some(2000),
            rank_position: Some(2),
            stock_ok: true,
            cooldown_active: false,
            prev_snapshot: None,
        },
        CandidateInput {
            platform: "tiktok".into(),
            shop_name: "Toko Komisi Kecil".into(),
            title: "Botol Minum Biasa".into(),
            category: None,
            product_url: "https://shop.tiktok.com/product/3".into(),
            affiliate_url: None,
            price: Some(80000.0),
            commission_snapshot: None,
            commission_pct: 2.0,
            commission_xtra: false,
            affiliate_active: true,
            rating: 4.8,
            review_count: 200,
            shop_rating: Some(4.8),
            shop_badge: None,
            sold_total: Some(1000),
            sold_30d: Some(300),
            rank_position: Some(3),
            stock_ok: true,
            cooldown_active: false,
            prev_snapshot: None,
        },
    ];

    let result = score_candidates(&candidates, &cfg);
    assert_eq!(result.eligible.len(), 1);
    assert_eq!(result.eligible[0].input_index, 0);
    assert_eq!(result.eligible[0].rank, 1);
    assert_eq!(result.disqualified.len(), 2);
}

#[test]
fn test_photo_fallback_from_rank_1_to_rank_2() {
    let cfg = AutoPickConfig::default();
    let ranked = vec![
        CandidateWithPhotos {
            listing_id: 101,
            product_url: "https://shop.tiktok.com/item/101".into(),
            selection_score: 92.0,
            photos: vec![
                // Too small resolution
                PhotoCandidate {
                    slide_no: 1,
                    local_path: "product_images/bad_small.jpg".into(),
                    file_size_bytes: 50_000,
                    width: 400,
                    height: 400,
                    content_hash: Some("h1".into()),
                    quality_score: 9.0,
                    quality_reason: Some("kecil".into()),
                },
                // Low cleanliness score (< 6.0)
                PhotoCandidate {
                    slide_no: 2,
                    local_path: "product_images/bad_sticker.jpg".into(),
                    file_size_bytes: 80_000,
                    width: 1000,
                    height: 1000,
                    content_hash: Some("h2".into()),
                    quality_score: 4.5,
                    quality_reason: Some("penuh stiker promo".into()),
                },
            ],
        },
        CandidateWithPhotos {
            listing_id: 102,
            product_url: "https://shop.tiktok.com/item/102".into(),
            selection_score: 85.0,
            photos: vec![PhotoCandidate {
                slide_no: 1,
                local_path: "product_images/good_2.jpg".into(),
                file_size_bytes: 120_000,
                width: 1080,
                height: 1080,
                content_hash: Some("h3".into()),
                quality_score: 8.4,
                quality_reason: Some("bersih & terang".into()),
            }],
        },
    ];

    let picked = pick_best_candidate_with_photos(&ranked, &cfg).expect("should fall back to #2");
    assert_eq!(picked.listing_id, 102);
    assert_eq!(picked.slide_no, 1);
    assert_eq!(picked.fallback_reasons.len(), 1);
}

#[tokio::test]
async fn test_auth_isolation_and_cf_service_token() {
    let media_dir = temp_media_dir("auth");
    let config = AppConfig {
        bind_addr: "127.0.0.1:8080".parse().unwrap(),
        db_path: PathBuf::from(":memory:"),
        media_dir,
        admin_token: ADMIN_TOKEN.to_string(),
        worker_token: WORKER_TOKEN.to_string(),
        cf_access_client_id: Some("cf-id-123".to_string()),
        cf_access_client_secret: Some("cf-sec-456".to_string()),
        worker_offline_secs: 30,
    };
    let app = build_router(AppState::new(config, Db::open_in_memory().unwrap()));

    // Public health OK
    let (st, _) = send_json(&app, Method::GET, "/api/health", None, None).await;
    assert_eq!(st, StatusCode::OK);

    // Worker token cannot hit admin endpoint
    let (st, _) = send_json(&app, Method::GET, "/api/keywords", Some(WORKER_TOKEN), None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Admin token cannot hit worker endpoint
    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/worker/heartbeat",
        Some(ADMIN_TOKEN),
        Some(json!({ "status": "IDLE_STANDBY" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Valid worker token WITHOUT CF Access headers -> 403 Forbidden
    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/worker/heartbeat",
        Some(WORKER_TOKEN),
        Some(json!({ "status": "IDLE_STANDBY" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Valid worker token WITH CF Access headers -> 200 OK
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/worker/heartbeat")
        .header(header::AUTHORIZATION, format!("Bearer {WORKER_TOKEN}"))
        .header("cf-access-client-id", "cf-id-123")
        .header("cf-access-client-secret", "cf-sec-456")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"status":"IDLE_STANDBY"}"#))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_heartbeat_delivers_and_clears_desired_action() {
    let media_dir = temp_media_dir("hb");
    let app = build_router(test_state(media_dir));

    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/worker/control",
        Some(ADMIN_TOKEN),
        Some(json!({ "action": "START_BATCH", "max_jobs_per_run": 4 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, hb1) = send_json(
        &app,
        Method::POST,
        "/api/worker/heartbeat",
        Some(WORKER_TOKEN),
        Some(json!({ "status": "IDLE_STANDBY" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(hb1["desired_action"], "START_BATCH");
    assert_eq!(hb1["max_jobs_per_run"], 4);

    // Second heartbeat sees cleared desired_action
    let (st, hb2) = send_json(
        &app,
        Method::POST,
        "/api/worker/heartbeat",
        Some(WORKER_TOKEN),
        Some(json!({ "status": "RUNNING" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(hb2["desired_action"].is_null());
}

#[tokio::test]
async fn test_full_pipeline_fallback_media_range_double_tap_and_regen() {
    let media_dir = temp_media_dir("e2e");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    // Seed an old snapshot (> 24h ago) to verify delta_snapshot in SQLite.
    state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO listing_snapshots (platform, product_url, sold_total, sold_30d, review_count, rating, commission_pct, captured_at)
                 VALUES ('tiktok', 'https://shop.tiktok.com/product/A', 1000, 500, 1200, 4.8, 12.0, datetime('now', '-48 hours'))",
                [],
            )?;
            Ok(())
        })
        .await
        .unwrap();

    // 1. Create keyword (enqueues research job)
    let (st, kw) = send_json(
        &app,
        Method::POST,
        "/api/keywords",
        Some(ADMIN_TOKEN),
        Some(json!({
            "keyword": "botol minum estetik",
            "niche": "home",
            "platform_target": "tiktok",
            "source": "hermes_cron"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let kw_id = kw["id"].as_i64().unwrap();

    // 2. Claim research job
    let (st, claim1) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let research_job_id = claim1["job"]["id"].as_i64().unwrap();
    assert_eq!(claim1["job"]["job_type"], "research");

    // 3. Submit candidates with raw Indonesian numbers
    let (st, cand_res) = send_json(
        &app,
        Method::POST,
        "/api/worker/candidates",
        Some(WORKER_TOKEN),
        Some(json!({
            "keyword_id": kw_id,
            "candidates": [
                {
                    "platform": "tiktok",
                    "shop_name": "Toko Satu Official",
                    "title": "Botol Estetik 1L",
                    "product_url": "https://shop.tiktok.com/product/A",
                    "affiliate_url": "https://vt.tiktok.com/affA",
                    "commission_pct": 12.0,
                    "commission_xtra": true,
                    "rating": 4.85,
                    "review_count_raw": "1,2 rb",
                    "shop_rating": 4.9,
                    "shop_badge": "official",
                    "sold_total_raw": "1,4 rb",
                    "sold_30d_raw": "500"
                },
                {
                    "platform": "tiktok",
                    "shop_name": "Toko Dua Star",
                    "title": "Botol Estetik Matte",
                    "product_url": "https://shop.tiktok.com/product/B",
                    "affiliate_url": "https://vt.tiktok.com/affB",
                    "commission_pct": 10.0,
                    "commission_xtra": true,
                    "rating": 4.8,
                    "review_count_raw": "900",
                    "shop_rating": 4.85,
                    "shop_badge": "star_plus",
                    "sold_total_raw": "2,1 rb",
                    "sold_30d_raw": "450"
                }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let ranked = cand_res["ranked"].as_array().unwrap();
    assert_eq!(ranked.len(), 2);
    assert_eq!(ranked[0]["velocity_source"], "delta_snapshot");
    let lid1 = ranked[0]["listing_id"].as_i64().unwrap();
    let lid2 = ranked[1]["listing_id"].as_i64().unwrap();

    // 4. Complete research: #1 photo fails quality, #2 passes -> auto-fallback to #2
    let dummy_jpg = base64::engine::general_purpose::STANDARD.encode(b"fake-jpg-bytes");
    let (st, res_done) = send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": research_job_id,
            "success": true,
            "ranked_listing_ids": [lid1, lid2],
            "photos": [
                {
                    "listing_id": lid1,
                    "slide_no": 1,
                    "filename": "l1.jpg",
                    "content_base64": dummy_jpg,
                    "width": 1000,
                    "height": 1000,
                    "quality_score": 3.5,
                    "quality_reason": "banyak stiker"
                },
                {
                    "listing_id": lid2,
                    "slide_no": 1,
                    "filename": "l2.jpg",
                    "content_base64": dummy_jpg,
                    "width": 1080,
                    "height": 1080,
                    "quality_score": 8.8,
                    "quality_reason": "produk bersih"
                }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(res_done["item_status"], "DRAFTED");
    assert_eq!(res_done["selected_listing_id"], lid2);
    let item_id = res_done["content_item_id"].as_i64().unwrap();

    // 5. Claim and complete gemini_prompt
    let (_, claim2) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    assert_eq!(claim2["job"]["job_type"], "gemini_prompt");
    let gem_job_id = claim2["job"]["id"].as_i64().unwrap();

    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": gem_job_id,
            "success": true,
            "gemini_chat_url": "https://gemini.google.com/app/abc",
            "caption_tiktok": "Caption TikTok unik",
            "hashtags_tiktok": "#tiktokshop #racun",
            "caption_shopee": "Caption Shopee unik",
            "hashtags_shopee": "#shopeevideo #racunshopee",
            "scenes": [
                { "scene_no": 1, "mode": "generate", "beat_summary_id": "Hook", "prompt_en": "Scene 1 prompt" },
                { "scene_no": 2, "mode": "extend", "beat_summary_id": "Detail", "prompt_en": "Scene 2 prompt" },
                { "scene_no": 3, "mode": "extend", "beat_summary_id": "CTA", "prompt_en": "Scene 3 prompt" }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 6. Claim and complete flow_render
    let (_, claim3) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    assert_eq!(claim3["job"]["job_type"], "flow_render");
    let flow_job_id = claim3["job"]["id"].as_i64().unwrap();

    let video_bytes = b"0123456789ABCDEF";
    let video_b64 = base64::engine::general_purpose::STANDARD.encode(video_bytes);
    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": flow_job_id,
            "success": true,
            "flow_project_url": "https://labs.google/fx/tools/flow/p1",
            "preview_video": { "filename": "preview.mp4", "content_base64": video_b64 },
            "thumb_image": { "filename": "thumb.jpg", "content_base64": dummy_jpg },
            "scenes": [
                { "scene_no": 1, "status": "DONE" },
                { "scene_no": 2, "status": "DONE" },
                { "scene_no": 3, "status": "DONE" }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 7. Test HTTP Range on /api/media/{id}?kind=video
    let range_req = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/media/{item_id}?kind=video"))
        .header(header::AUTHORIZATION, format!("Bearer {ADMIN_TOKEN}"))
        .header(header::RANGE, "bytes=0-4")
        .body(Body::empty())
        .unwrap();
    let range_resp = app.clone().oneshot(range_req).await.unwrap();
    assert_eq!(range_resp.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        range_resp.headers().get(header::CACHE_CONTROL).unwrap(),
        "private"
    );
    assert_eq!(
        range_resp.headers().get(header::CONTENT_RANGE).unwrap(),
        "bytes 0-4/16"
    );
    let chunk = range_resp.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&chunk[..], b"01234");

    // 8. Test regen from Scene 2 -> Scene 1 stays DONE, Scene 2 & 3 become STALE
    let (st, regen_res) = send_json(
        &app,
        Method::POST,
        &format!("/api/items/{item_id}/action"),
        Some(ADMIN_TOKEN),
        Some(json!({
            "action": "regen",
            "from_scene_no": 2,
            "review_note": "Perbaiki transisi scene 2"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(regen_res["status"], "RENDERING");
    assert_eq!(regen_res["stale_scenes"], 2);

    let (_, item_after_regen) = send_json(
        &app,
        Method::GET,
        &format!("/api/items/{item_id}"),
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    let scenes = item_after_regen["scenes"].as_array().unwrap();
    assert_eq!(scenes[0]["status"], "DONE");
    assert_eq!(scenes[1]["status"], "STALE");
    assert_eq!(scenes[2]["status"], "STALE");

    // Claim and complete the regen flow_render job so item returns to PENDING_QC
    let (_, claim4) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    let regen_job_id = claim4["job"]["id"].as_i64().unwrap();
    send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": regen_job_id,
            "success": true,
            "scenes": [
                { "scene_no": 2, "status": "DONE" },
                { "scene_no": 3, "status": "DONE" }
            ]
        })),
    )
    .await;

    // 9. Double-tap approve protection -> 200 OK then 409 Conflict
    let (st1, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/items/{item_id}/action"),
        Some(ADMIN_TOKEN),
        Some(json!({ "action": "approve" })),
    )
    .await;
    assert_eq!(st1, StatusCode::OK);

    let (st2, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/items/{item_id}/action"),
        Some(ADMIN_TOKEN),
        Some(json!({ "action": "approve" })),
    )
    .await;
    assert_eq!(st2, StatusCode::CONFLICT);

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_research_incomplete_gate_and_path_traversal_blocked() {
    let media_dir = temp_media_dir("gate");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let (_, kw) = send_json(
        &app,
        Method::POST,
        "/api/keywords",
        Some(ADMIN_TOKEN),
        Some(json!({ "keyword": "produk tanpa foto bagus", "platform_target": "shopee" })),
    )
    .await;
    let _kw_id = kw["id"].as_i64().unwrap();

    let (_, claim) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    let job_id = claim["job"]["id"].as_i64().unwrap();

    // Complete research with no passing photo -> RESEARCH_INCOMPLETE and NO gemini_prompt job!
    let (st, done) = send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": job_id,
            "success": true,
            "ranked_listing_ids": [],
            "photos": []
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(done["item_status"], "RESEARCH_INCOMPLETE");
    let item_id = done["content_item_id"].as_i64().unwrap();

    // Next claim should return null job
    let (_, next_claim) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    assert!(next_claim["job"].is_null());

    // Inject path traversal attempt directly into DB and ensure /api/media returns 403
    state
        .db
        .with_conn(move |conn| {
            conn.execute(
                "UPDATE content_items SET preview_video_path = '../secret.env' WHERE id = ?1",
                [item_id],
            )?;
            Ok(())
        })
        .await
        .unwrap();

    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/media/{item_id}?kind=video"),
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_reject_sets_cooldown_and_deletes_media() {
    let media_dir = temp_media_dir("reject");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let preview_dir = media_dir.join("previews");
    std::fs::create_dir_all(&preview_dir).unwrap();
    let preview_file = preview_dir.join("reject_me.mp4");
    std::fs::write(&preview_file, b"video-to-delete").unwrap();

    let item_id: i64 = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-rej', 'tiktok', 'Produk Reject')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status, preview_video_path) VALUES (?1, 'PENDING_QC', 'previews/reject_me.mp4')",
                [pid],
            )?;
            Ok(conn.last_insert_rowid())
        })
        .await
        .unwrap();

    let (st, res) = send_json(
        &app,
        Method::POST,
        &format!("/api/items/{item_id}/action"),
        Some(ADMIN_TOKEN),
        Some(json!({ "action": "reject", "reason": "tidak sesuai foto", "cooldown_days": 30 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(res["status"], "REJECTED");
    assert!(!preview_file.exists(), "preview file should be deleted on reject");

    let (_, detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/items/{item_id}"),
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert!(detail["cooldown_until"].is_string());
    assert!(detail["preview_video_path"].is_null());

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_embedded_ui_and_api_404() {
    let media_dir = temp_media_dir("ui");
    let app = build_router(test_state(media_dir.clone()));

    let req = Request::builder()
        .method(Method::GET)
        .uri("/")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let ct = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(ct.contains("text/html"), "expected text/html, got {ct}");
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let html = String::from_utf8_lossy(&bytes);
    assert!(html.contains("Affiliate Studio"));

    let req_spa = Request::builder()
        .method(Method::GET)
        .uri("/qc")
        .body(Body::empty())
        .unwrap();
    let resp_spa = app.clone().oneshot(req_spa).await.unwrap();
    assert_eq!(resp_spa.status(), StatusCode::OK);

    let (st_api_404, body_404) =
        send_json(&app, Method::GET, "/api/unknown-route", Some(ADMIN_TOKEN), None).await;
    assert_eq!(st_api_404, StatusCode::NOT_FOUND);
    assert_eq!(body_404["error"], "NOT_FOUND");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_worker_item_context_and_ref_media() {
    let media_dir = temp_media_dir("worker_ctx");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let img_dir = media_dir.join("product_images");
    std::fs::create_dir_all(&img_dir).unwrap();
    std::fs::write(img_dir.join("orig.png"), b"real-product-photo-bytes").unwrap();

    let item_id: i64 = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-ctx', 'tiktok', 'Produk Uji GFlow')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO product_images (product_id, slide_no, local_path, width, height, quality_score, is_selected)
                 VALUES (?1, 1, 'product_images/orig.png', 1080, 1080, 9.0, 1)",
                [pid],
            )?;
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'RENDERING')",
                [pid],
            )?;
            let iid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_scenes (content_item_id, scene_no, mode, prompt_en, status)
                 VALUES (?1, 1, 'generate', 'Vertical 9:16 shot', 'PENDING')",
                [iid],
            )?;
            Ok(iid)
        })
        .await
        .unwrap();

    // Admin token cannot call worker endpoints
    let (st_unauth, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/worker/items/{item_id}/context"),
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert_eq!(st_unauth, StatusCode::UNAUTHORIZED);

    // Worker token gets full item context including scenes
    let (st_ctx, ctx_json) = send_json(
        &app,
        Method::GET,
        &format!("/api/worker/items/{item_id}/context"),
        Some(WORKER_TOKEN),
        None,
    )
    .await;
    assert_eq!(st_ctx, StatusCode::OK);
    assert_eq!(ctx_json["product_title"], "Produk Uji GFlow");
    assert_eq!(ctx_json["scenes"][0]["prompt_en"], "Vertical 9:16 shot");

    // Worker token downloads original reference image
    let req = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/worker/media/{item_id}?kind=ref"))
        .header(header::AUTHORIZATION, format!("Bearer {WORKER_TOKEN}"))
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&bytes[..], b"real-product-photo-bytes");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_worker_complete_accepts_large_video_over_2mb() {
    let media_dir = temp_media_dir("large_vid");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let job_id: i64 = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-big', 'tiktok', 'Video Besar')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'RENDERING')",
                [pid],
            )?;
            let iid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status) VALUES (?1, 'flow_render', 'LOCKED')",
                [iid],
            )?;
            Ok(conn.last_insert_rowid())
        })
        .await
        .unwrap();

    // 2.4 MB raw -> ~3.2 MB base64 (exceeds Axum's default 2 MB Json limit!)
    let big_bytes = vec![0x42u8; 2_400_000];
    let big_b64 = base64::engine::general_purpose::STANDARD.encode(&big_bytes);
    let (st, res) = send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": job_id,
            "success": true,
            "preview_video": {
                "filename": "big_preview.mp4",
                "content_base64": big_b64
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "expected 200 OK instead of 413 Payload Too Large");
    assert_eq!(res["item_status"], "PENDING_QC");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_shopee_import_auth_ssrf_and_auto_keyword() {
    let media_dir = temp_media_dir("shopee_import");
    let app = build_router(test_state(media_dir.clone()));

    let payload = json!({
        "keyword": "tumbler aestetic",
        "candidates": [
            {
                "platform": "shopee",
                "shop_name": "Toko Tumbler Official",
                "title": "Tumbler Aestetic 900ml",
                "product_url": "https://shopee.co.id/product/123/456",
                "affiliate_url": "https://shopee.co.id/universal-link/product/123/456",
                "price": 58000,
                "commission_snapshot": 4640,
                "commission_pct": 12.0,
                "commission_xtra": true,
                "affiliate_active": true,
                "rating": 4.86,
                "review_count": 3136,
                "shop_rating": 4.9,
                "shop_badge": "star_plus",
                "sold_total": 10000,
                "sold_30d": 3000,
                "rank_position": 1,
                "stock_ok": true,
                // Non-Shopee CDN URL must be blocked by SSRF allowlist -> NO_ELIGIBLE_OR_NO_IMAGE
                "image_urls": ["http://127.0.0.1:8080/api/health"]
            }
        ]
    });

    // Admin token rejected on worker endpoint
    let (st_unauth, _) = send_json(
        &app,
        Method::POST,
        "/api/worker/shopee-import",
        Some(ADMIN_TOKEN),
        Some(payload.clone()),
    )
    .await;
    assert_eq!(st_unauth, StatusCode::UNAUTHORIZED);

    // Valid worker token auto-creates keyword, scores candidate, rejects non-CDN image URL safely
    let (st_ok, body) = send_json(
        &app,
        Method::POST,
        "/api/worker/shopee-import",
        Some(WORKER_TOKEN),
        Some(payload),
    )
    .await;
    assert_eq!(st_ok, StatusCode::OK);
    assert_eq!(body["keyword"], "tumbler aestetic");
    assert_eq!(body["ranked_count"], 1);
    assert_eq!(body["status"], "NO_ELIGIBLE_OR_NO_IMAGE");

    // Auto-created keyword is persisted
    let (st_kw, kws) = send_json(&app, Method::GET, "/api/keywords", Some(ADMIN_TOKEN), None).await;
    assert_eq!(st_kw, StatusCode::OK);
    assert_eq!(kws.as_array().unwrap().len(), 1);
    assert_eq!(kws[0]["keyword"], "tumbler aestetic");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_performance_logs_csv_summary_and_auth() {
    let media_dir = temp_media_dir("perf_logs");
    let app = build_router(test_state(media_dir.clone()));

    // Admin token required on /api/performance
    let (st_unauth, _) =
        send_json(&app, Method::GET, "/api/performance", Some(WORKER_TOKEN), None).await;
    assert_eq!(st_unauth, StatusCode::UNAUTHORIZED);

    // Worker token required on /api/worker/performance-summary
    let (st_w_unauth, _) = send_json(
        &app,
        Method::GET,
        "/api/worker/performance-summary",
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert_eq!(st_w_unauth, StatusCode::UNAUTHORIZED);

    // Manual create
    let (st_create, created) = send_json(
        &app,
        Method::POST,
        "/api/performance",
        Some(ADMIN_TOKEN),
        Some(json!({
            "product_title": "Tumbler Aestetic 600ML",
            "platform": "shopee",
            "hook_note": "Tes anti tumpah 1 detik",
            "views": 12000,
            "clicks": 400,
            "orders": 15,
            "commission_idr": 120000,
            "recorded_date": "2026-12-23"
        })),
    )
    .await;
    assert_eq!(st_create, StatusCode::CREATED);
    let created_id = created["id"].as_i64().unwrap();

    // CSV bulk import with quoted comma & valid row + invalid row skipped
    let csv = concat!(
        "product_title,platform,hook_note,views,clicks,orders,commission_idr,recorded_date\n",
        "\"Lampu Meja Minimalis, Putih\",tiktok,\"Unbox malam hari\",5000,150,4,40000,2026-12-22\n",
        "Produk Invalid,invalid_platform,Hook,100,10,1,5000,2026-12-22"
    );
    let (st_imp, imp_body) = send_json(
        &app,
        Method::POST,
        "/api/performance/import",
        Some(ADMIN_TOKEN),
        Some(json!({ "csv": csv })),
    )
    .await;
    assert_eq!(st_imp, StatusCode::OK);
    assert_eq!(imp_body["inserted"], 1);
    assert_eq!(imp_body["skipped"], 1);

    // Worker summary returns prompt_context with top winner first
    let (st_sum, sum_body) = send_json(
        &app,
        Method::GET,
        "/api/worker/performance-summary",
        Some(WORKER_TOKEN),
        None,
    )
    .await;
    assert_eq!(st_sum, StatusCode::OK);
    assert_eq!(sum_body["total_logs"], 2);
    assert_eq!(sum_body["total_views"], 17000);
    assert_eq!(sum_body["total_orders"], 19);
    assert_eq!(sum_body["top_items"][0]["product_title"], "Tumbler Aestetic 600ML");
    let ctx = sum_body["prompt_context"].as_str().unwrap();
    assert!(ctx.contains("Tumbler Aestetic 600ML"));
    assert!(ctx.contains("Tes anti tumpah 1 detik"));

    // Delete log
    let (st_del, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/performance/{created_id}"),
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert_eq!(st_del, StatusCode::OK);

    let (st_list, list_body) =
        send_json(&app, Method::GET, "/api/performance", Some(ADMIN_TOKEN), None).await;
    assert_eq!(st_list, StatusCode::OK);
    assert_eq!(list_body["logs"].as_array().unwrap().len(), 1);
    assert_eq!(list_body["summary"]["total_logs"], 1);

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_failed_gemini_prompt_marks_render_failed() {
    let media_dir = temp_media_dir("gemini_fail");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let (item_id, job_id): (i64, i64) = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-gf', 'shopee', 'Wajan Test')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'DRAFTED')",
                [pid],
            )?;
            let iid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status) VALUES (?1, 'gemini_prompt', 'LOCKED')",
                [iid],
            )?;
            Ok((iid, conn.last_insert_rowid()))
        })
        .await
        .unwrap();

    let (st, res) = send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": job_id,
            "success": false,
            "error_code": "JOB_ERROR",
            "error_message": "gemini fail"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(res["status"], "FAILED");

    let (_, detail) = send_json(
        &app,
        Method::GET,
        &format!("/api/items/{item_id}"),
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert_eq!(detail["status"], "RENDER_FAILED");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_worker_multi_ref_media_and_voiceover_scene_prune() {
    let media_dir = temp_media_dir("multi_ref_vo");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let img_dir = media_dir.join("product_images");
    std::fs::create_dir_all(&img_dir).unwrap();
    std::fs::write(img_dir.join("s1.jpg"), b"slide-1").unwrap();
    std::fs::write(img_dir.join("s2.jpg"), b"slide-2").unwrap();

    let (item_id, job_id, img2_id): (i64, i64, i64) = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-mr', 'shopee', 'Wajan Halal')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO product_images (product_id, slide_no, local_path, quality_score, is_selected)
                 VALUES (?1, 1, 'product_images/s1.jpg', 8.0, 1)",
                [pid],
            )?;
            conn.execute(
                "INSERT INTO product_images (product_id, slide_no, local_path, quality_score, is_selected)
                 VALUES (?1, 2, 'product_images/s2.jpg', 8.0, 0)",
                [pid],
            )?;
            let i2 = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'DRAFTED')",
                [pid],
            )?;
            let iid = conn.last_insert_rowid();
            // Pre-existing 3 scenes should be pruned down to 1 scene on completion.
            for n in 1..=3 {
                let mode = if n == 1 { "generate" } else { "extend" };
                conn.execute(
                    "INSERT INTO content_scenes (content_item_id, scene_no, mode, status) VALUES (?1, ?2, ?3, 'PENDING')",
                    rusqlite::params![iid, n, mode],
                )?;
            }
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status) VALUES (?1, 'gemini_prompt', 'LOCKED')",
                [iid],
            )?;
            Ok((iid, conn.last_insert_rowid(), i2))
        })
        .await
        .unwrap();

    // Fetch slide 2 by ?image_id= and ?slide=
    for q in [format!("image_id={img2_id}"), "slide=2".to_string()] {
        let req = Request::builder()
            .method(Method::GET)
            .uri(format!("/api/worker/media/{item_id}?kind=ref&{q}"))
            .header(header::AUTHORIZATION, format!("Bearer {WORKER_TOKEN}"))
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(&bytes[..], b"slide-2");
    }

    // Complete gemini_prompt with 1 scene + voiceover_id -> stores storyboard_input & prunes scenes > 1
    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/worker/complete",
        Some(WORKER_TOKEN),
        Some(json!({
            "job_id": job_id,
            "success": true,
            "voiceover_id": "Stop scroll! Wajan anti lengket ini bikin masak BBQ halal makin praktis.",
            "scenes": [{ "scene_no": 1, "mode": "generate", "beat_summary_id": "Hook", "prompt_en": "Vertical 9:16" }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (_, ctx) = send_json(
        &app,
        Method::GET,
        &format!("/api/worker/items/{item_id}/context"),
        Some(WORKER_TOKEN),
        None,
    )
    .await;
    assert_eq!(ctx["storyboard_input"], "Stop scroll! Wajan anti lengket ini bikin masak BBQ halal makin praktis.");
    assert_eq!(ctx["scenes"].as_array().unwrap().len(), 1);
    assert_eq!(ctx["images"].as_array().unwrap().len(), 2);

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[test]
fn test_new_product_filter_xtra_10pct_and_sold() {
    let cfg = AutoPickConfig::default();
    assert_eq!(cfg.min_commission_pct, 10.0);
    assert!(cfg.require_commission_xtra);
    assert_eq!(cfg.min_sold_total, 100);

    let make = |comm: f64, xtra: bool, sold_total: i64| CandidateInput {
        platform: "shopee".into(),
        shop_name: "Toko Indo".into(),
        title: "Produk Test".into(),
        category: None,
        product_url: "https://shopee.co.id/product/1/2".into(),
        affiliate_url: None,
        price: Some(50000.0),
        commission_snapshot: Some(5000.0),
        commission_pct: comm,
        commission_xtra: xtra,
        affiliate_active: true,
        rating: 4.8,
        review_count: 100,
        shop_rating: Some(4.9),
        shop_badge: None,
        sold_total: Some(sold_total),
        sold_30d: Some(sold_total),
        rank_position: Some(1),
        stock_ok: true,
        cooldown_active: false,
        prev_snapshot: None,
    };

    assert!(studio_api::scoring::check_eligibility(&make(10.0, true, 150), &cfg).is_empty());
    assert!(!studio_api::scoring::check_eligibility(&make(9.9, true, 150), &cfg).is_empty());
    assert!(!studio_api::scoring::check_eligibility(&make(12.0, false, 150), &cfg).is_empty());
    assert!(!studio_api::scoring::check_eligibility(&make(12.0, true, 50), &cfg).is_empty());
}

#[tokio::test]
async fn test_cancel_action_clears_drafted_item_and_pending_jobs() {
    let media_dir = temp_media_dir("cancel_item");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let (item_id, job_id): (i64, i64) = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-cn', 'shopee', 'Item Nyangkut')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'DRAFTED')",
                [pid],
            )?;
            let iid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status) VALUES (?1, 'gemini_prompt', 'PENDING')",
                [iid],
            )?;
            Ok((iid, conn.last_insert_rowid()))
        })
        .await
        .unwrap();

    let (st, res) = send_json(
        &app,
        Method::POST,
        &format!("/api/items/{item_id}/action"),
        Some(ADMIN_TOKEN),
        Some(json!({ "action": "cancel" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(res["status"], "RENDER_FAILED");

    let job_status: String = state
        .db
        .with_conn(move |conn| {
            Ok(conn.query_row("SELECT status FROM worker_jobs WHERE id = ?1", [job_id], |r| r.get(0))?)
        })
        .await
        .unwrap();
    assert_eq!(job_status, "CANCELLED");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_candidate_pool_and_multi_video_enqueue() {
    let media_dir = temp_media_dir("candidate_pool");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let import_payload = json!({
        "keyword": "botol minum estetik",
        "candidates": [
            {
                "platform": "shopee",
                "shop_name": "Toko Botol Jaya",
                "title": "Botol Minum Estetik 700ml",
                "product_url": "https://shopee.co.id/product/777/888",
                "affiliate_url": "https://shopee.co.id/universal-link/product/777/888",
                "price": 75000,
                "commission_snapshot": 9000,
                "commission_pct": 12.0,
                "commission_xtra": true,
                "affiliate_active": true,
                "rating": 4.9,
                "review_count": 520,
                "shop_rating": 4.9,
                "shop_badge": "mall",
                "sold_total": 1200,
                "sold_30d": 350,
                "rank_position": 1,
                "stock_ok": true,
                "image_urls": ["https://down-id.img.susercontent.com/file/id-11134207-botol-1"]
            },
            {
                "platform": "shopee",
                "shop_name": "Toko Non Eligible",
                "title": "Botol Komisi Kecil",
                "product_url": "https://shopee.co.id/product/777/999",
                "price": 50000,
                "commission_pct": 4.0,
                "commission_xtra": false,
                "affiliate_active": true,
                "rating": 4.8,
                "review_count": 200,
                "sold_total": 500,
                "stock_ok": true,
                "image_urls": ["https://down-id.img.susercontent.com/file/id-11134207-botol-2"]
            }
        ]
    });

    // 1. Default auto_queue=false puts eligible product into candidate_pool without auto-queuing jobs
    let (st_imp, imp_body) = send_json(
        &app,
        Method::POST,
        "/api/worker/shopee-import",
        Some(WORKER_TOKEN),
        Some(import_payload),
    )
    .await;
    assert_eq!(st_imp, StatusCode::OK);
    assert_eq!(imp_body["status"], "POOL_UPDATED");
    assert_eq!(imp_body["pool_count"], 1);
    assert_eq!(imp_body["disqualified_count"], 1);

    let job_count_before: i64 = state
        .db
        .with_conn(|conn| Ok(conn.query_row("SELECT COUNT(1) FROM worker_jobs", [], |r| r.get(0))?))
        .await
        .unwrap();
    assert_eq!(job_count_before, 0, "no worker_jobs should be auto-queued");

    // 2. Admin auth required on GET /api/candidates
    let (st_unauth, _) =
        send_json(&app, Method::GET, "/api/candidates", Some(WORKER_TOKEN), None).await;
    assert_eq!(st_unauth, StatusCode::UNAUTHORIZED);

    let (st_list, list_body) = send_json(
        &app,
        Method::GET,
        "/api/candidates?keyword=botol%20minum%20estetik",
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert_eq!(st_list, StatusCode::OK);
    assert_eq!(list_body["total"], 1);
    assert_eq!(list_body["keywords"][0], "botol minum estetik");
    let cand_id = list_body["candidates"][0]["id"].as_i64().unwrap();
    let product_id = list_body["candidates"][0]["product_id"].as_i64().unwrap();

    // 3. Pre-seed product_images so enqueue doesn't touch external CDN during offline test
    state
        .db
        .with_conn(move |conn| {
            conn.execute(
                "INSERT INTO product_images (product_id, slide_no, local_path, quality_score, is_selected)
                 VALUES (?1, 1, 'product_images/botol.jpg', 9.0, 1)",
                [product_id],
            )?;
            Ok(())
        })
        .await
        .unwrap();

    // 4. Bulk enqueue 3 videos with custom scenario hints
    let (st_enq, enq_body) = send_json(
        &app,
        Method::POST,
        "/api/candidates/enqueue",
        Some(ADMIN_TOKEN),
        Some(json!({
            "items": [
                {
                    "candidate_id": cand_id,
                    "video_count": 3,
                    "scenario_hints": [
                        "Di dapur rumah pagi hari",
                        "Di meja kerja kantor",
                        ""
                    ]
                }
            ]
        })),
    )
    .await;
    assert_eq!(st_enq, StatusCode::CREATED);
    assert_eq!(enq_body["created_items"].as_array().unwrap().len(), 3);
    assert_eq!(enq_body["created_jobs"].as_array().unwrap().len(), 3);
    assert_eq!(enq_body["skipped"].as_array().unwrap().len(), 0);

    let payloads: Vec<String> = state
        .db
        .with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT payload_json FROM worker_jobs WHERE job_type = 'gemini_prompt' ORDER BY id ASC",
            )?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .await
        .unwrap();
    assert_eq!(payloads.len(), 3);
    let p1: Value = serde_json::from_str(&payloads[0]).unwrap();
    let p2: Value = serde_json::from_str(&payloads[1]).unwrap();
    let p3: Value = serde_json::from_str(&payloads[2]).unwrap();
    assert_eq!(p1["variant_index"], 1);
    assert_eq!(p1["variant_total"], 3);
    assert_eq!(p1["scenario_hint"], "Di dapur rumah pagi hari");
    assert_eq!(p2["variant_index"], 2);
    assert_eq!(p2["scenario_hint"], "Di meja kerja kantor");
    assert_eq!(p3["variant_index"], 3);
    assert!(p3["scenario_hint"].is_null());

    // 5. Delete candidate
    let (st_del, del_body) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/candidates/{cand_id}"),
        Some(ADMIN_TOKEN),
        None,
    )
    .await;
    assert_eq!(st_del, StatusCode::OK);
    assert_eq!(del_body["deleted"], true);

    let (_, list_after) =
        send_json(&app, Method::GET, "/api/candidates", Some(ADMIN_TOKEN), None).await;
    assert_eq!(list_after["total"], 0);

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_worker_claim_prioritizes_flow_render_over_gemini_prompt() {
    let media_dir = temp_media_dir("claim_priority");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let (gem_job_id, flow_job_id): (i64, i64) = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-prio', 'shopee', 'Produk Prioritas')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'DRAFTED')",
                [pid],
            )?;
            let item1 = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'RENDERING')",
                [pid],
            )?;
            let item2 = conn.last_insert_rowid();
            // Insert older gemini_prompt first, then newer flow_render
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status, created_at) VALUES (?1, 'gemini_prompt', 'PENDING', '2026-12-25 01:00:00')",
                [item1],
            )?;
            let j_gem = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status, created_at) VALUES (?1, 'flow_render', 'PENDING', '2026-12-25 02:00:00')",
                [item2],
            )?;
            let j_flow = conn.last_insert_rowid();
            Ok((j_gem, j_flow))
        })
        .await
        .unwrap();

    let (st1, c1) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    assert_eq!(st1, StatusCode::OK);
    assert_eq!(c1["job"]["id"], flow_job_id);
    assert_eq!(c1["job"]["job_type"], "flow_render");

    let (st2, c2) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    assert_eq!(st2, StatusCode::OK);
    assert_eq!(c2["job"]["id"], gem_job_id);
    assert_eq!(c2["job"]["job_type"], "gemini_prompt");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_retry_action_requeues_failed_item_smartly() {
    let media_dir = temp_media_dir("retry_item");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let (item_no_prompt, item_with_prompt): (i64, i64) = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-rt', 'shopee', 'Produk Retry')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status, reject_reason) VALUES (?1, 'RENDER_FAILED', 'curl 55')",
                [pid],
            )?;
            let i1 = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status, reject_reason) VALUES (?1, 'RENDER_FAILED', 'timeout')",
                [pid],
            )?;
            let i2 = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_scenes (content_item_id, scene_no, mode, prompt_en, status)
                 VALUES (?1, 1, 'generate', 'Vertical 9:16 Indonesian home scene', 'FAILED')",
                [i2],
            )?;
            Ok((i1, i2))
        })
        .await
        .unwrap();

    // Item without Gemini prompt -> DRAFTED + gemini_prompt
    let (st1, r1) = send_json(
        &app,
        Method::POST,
        &format!("/api/items/{item_no_prompt}/action"),
        Some(ADMIN_TOKEN),
        Some(json!({ "action": "retry" })),
    )
    .await;
    assert_eq!(st1, StatusCode::OK);
    assert_eq!(r1["status"], "DRAFTED");
    assert_eq!(r1["job_type"], "gemini_prompt");

    // Item with Gemini prompt already saved -> RENDERING + flow_render (skips Gemini!)
    let (st2, r2) = send_json(
        &app,
        Method::POST,
        &format!("/api/items/{item_with_prompt}/action"),
        Some(ADMIN_TOKEN),
        Some(json!({ "action": "retry" })),
    )
    .await;
    assert_eq!(st2, StatusCode::OK);
    assert_eq!(r2["status"], "RENDERING");
    assert_eq!(r2["job_type"], "flow_render");

    let _ = std::fs::remove_dir_all(&media_dir);
}

#[tokio::test]
async fn test_stale_locked_jobs_auto_recover_safely() {
    let media_dir = temp_media_dir("stale_locks");
    let state = test_state(media_dir.clone());
    let app = build_router(state.clone());

    let (gem_job, flow_job, flow_item): (i64, i64, i64) = state
        .db
        .with_conn(|conn| {
            conn.execute(
                "INSERT INTO products (fingerprint, source, title) VALUES ('fp-sl', 'shopee', 'Produk Stale')",
                [],
            )?;
            let pid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'DRAFTED')",
                [pid],
            )?;
            let i_gem = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO content_items (product_id, status) VALUES (?1, 'RENDERING')",
                [pid],
            )?;
            let i_flow = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status, locked_at)
                 VALUES (?1, 'gemini_prompt', 'LOCKED', datetime('now', '-20 minutes'))",
                [i_gem],
            )?;
            let j_gem = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO worker_jobs (content_item_id, job_type, status, locked_at)
                 VALUES (?1, 'flow_render', 'LOCKED', datetime('now', '-30 minutes'))",
                [i_flow],
            )?;
            let j_flow = conn.last_insert_rowid();
            Ok((j_gem, j_flow, i_flow))
        })
        .await
        .unwrap();

    // Claim auto-unlocks stale gemini_prompt and marks stale flow_render FAILED (never auto-retries Flow!)
    let (st, claim) = send_json(
        &app,
        Method::POST,
        "/api/worker/claim",
        Some(WORKER_TOKEN),
        Some(json!({ "worker_id": "default" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(claim["job"]["id"], gem_job);

    let (flow_job_status, flow_item_status): (String, String) = state
        .db
        .with_conn(move |conn| {
            let js: String = conn.query_row(
                "SELECT status FROM worker_jobs WHERE id = ?1",
                [flow_job],
                |r| r.get(0),
            )?;
            let is: String = conn.query_row(
                "SELECT status FROM content_items WHERE id = ?1",
                [flow_item],
                |r| r.get(0),
            )?;
            Ok((js, is))
        })
        .await
        .unwrap();
    assert_eq!(flow_job_status, "FAILED");
    assert_eq!(flow_item_status, "RENDER_FAILED");

    let _ = std::fs::remove_dir_all(&media_dir);
}
