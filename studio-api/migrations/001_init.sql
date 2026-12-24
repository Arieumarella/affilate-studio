-- Affiliate Studio SQLite Initial Schema (001_init.sql)
-- Connections also enforce WAL, NORMAL sync, foreign_keys, and busy_timeout.

CREATE TABLE IF NOT EXISTS research_keywords (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    keyword TEXT NOT NULL,
    niche TEXT,
    platform_target TEXT NOT NULL CHECK(platform_target IN ('tiktok', 'shopee', 'both')) DEFAULT 'both',
    status TEXT NOT NULL CHECK(status IN ('PENDING', 'SEARCHING', 'SEARCHED', 'FAILED')) DEFAULT 'PENDING',
    source TEXT NOT NULL CHECK(source IN ('hermes_cron', 'telegram', 'manual')) DEFAULT 'manual',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fingerprint TEXT NOT NULL UNIQUE,
    source TEXT,
    title TEXT NOT NULL,
    physical_notes TEXT,
    cooldown_until TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS platform_listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK(platform IN ('tiktok', 'shopee')),
    is_primary INTEGER NOT NULL DEFAULT 0 CHECK(is_primary IN (0, 1)),
    match_status TEXT NOT NULL CHECK(match_status IN ('PRIMARY', 'VERIFIED_MATCH', 'UNVERIFIED', 'NOT_MATCHED')) DEFAULT 'UNVERIFIED',
    shop_name TEXT,
    product_url TEXT,
    affiliate_url TEXT,
    price_snapshot REAL,
    commission_snapshot REAL,
    commission_pct REAL,
    commission_xtra INTEGER NOT NULL DEFAULT 0 CHECK(commission_xtra IN (0, 1)),
    rating_snapshot REAL,
    review_count_snapshot INTEGER,
    shop_rating_snapshot REAL,
    shop_badge TEXT,
    sold_total_snapshot INTEGER,
    sold_30d_snapshot INTEGER,
    rank_position INTEGER,
    weighted_rating REAL,
    velocity_per_day REAL,
    velocity_source TEXT CHECK(velocity_source IN ('delta_snapshot', 'sold_30d_proxy', 'bestseller_rank')),
    selection_score REAL,
    selection_reason TEXT,
    stock_ok INTEGER NOT NULL DEFAULT 1 CHECK(stock_ok IN (0, 1)),
    snapshot_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_platform_listings_product
    ON platform_listings(product_id);
CREATE INDEX IF NOT EXISTS idx_platform_listings_platform_url
    ON platform_listings(platform, product_url);

CREATE TABLE IF NOT EXISTS listing_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL CHECK(platform IN ('tiktok', 'shopee')),
    product_url TEXT NOT NULL,
    sold_total INTEGER,
    sold_30d INTEGER,
    review_count INTEGER,
    rating REAL,
    commission_pct REAL,
    captured_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_listing_snapshots_lookup
    ON listing_snapshots(platform, product_url, captured_at DESC);

CREATE TABLE IF NOT EXISTS product_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    listing_id INTEGER REFERENCES platform_listings(id) ON DELETE CASCADE,
    slide_no INTEGER NOT NULL,
    local_path TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    quality_score REAL,
    quality_reason TEXT,
    is_selected INTEGER NOT NULL DEFAULT 0 CHECK(is_selected IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_product_images_listing
    ON product_images(listing_id, is_selected);

CREATE TABLE IF NOT EXISTS content_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    primary_listing_id INTEGER REFERENCES platform_listings(id) ON DELETE SET NULL,
    status TEXT NOT NULL CHECK(status IN (
        'DRAFTED',
        'RENDERING',
        'PENDING_QC',
        'APPROVED',
        'UPLOADED',
        'REJECTED',
        'EXPIRED',
        'RESEARCH_INCOMPLETE',
        'RENDER_FAILED'
    )) DEFAULT 'DRAFTED',
    storyboard_mode TEXT NOT NULL CHECK(storyboard_mode IN ('ai_recommend', 'custom')) DEFAULT 'ai_recommend',
    storyboard_input TEXT,
    qc_mode TEXT NOT NULL CHECK(qc_mode IN ('full_chain', 'pause_after_scene_1')) DEFAULT 'full_chain',
    gemini_chat_url TEXT,
    flow_project_url TEXT,
    caption_tiktok TEXT,
    hashtags_tiktok TEXT,
    caption_shopee TEXT,
    hashtags_shopee TEXT,
    preview_video_path TEXT,
    thumb_path TEXT,
    reject_reason TEXT,
    review_note TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_content_items_status
    ON content_items(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS content_scenes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content_item_id INTEGER NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
    scene_no INTEGER NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('generate', 'extend')),
    beat_summary_id TEXT,
    prompt_en TEXT,
    status TEXT NOT NULL CHECK(status IN ('PENDING', 'RENDERING', 'DONE', 'FAILED', 'STALE')) DEFAULT 'PENDING',
    clip_local_path TEXT,
    preview_path TEXT,
    error_code TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    UNIQUE(content_item_id, scene_no)
);

CREATE TABLE IF NOT EXISTS auto_pick_config (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workers (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'OFFLINE',
    desired_action TEXT,
    max_jobs_per_run INTEGER NOT NULL DEFAULT 3,
    current_job_id INTEGER,
    last_error_code TEXT,
    last_error_msg TEXT,
    last_screenshot_path TEXT,
    last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS worker_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content_item_id INTEGER REFERENCES content_items(id) ON DELETE SET NULL,
    keyword_id INTEGER REFERENCES research_keywords(id) ON DELETE SET NULL,
    job_type TEXT NOT NULL CHECK(job_type IN ('research', 'gemini_prompt', 'flow_render', 'upload')),
    status TEXT NOT NULL CHECK(status IN ('PENDING', 'LOCKED', 'DONE', 'FAILED', 'CANCELLED')) DEFAULT 'PENDING',
    worker_id TEXT REFERENCES workers(id) ON DELETE SET NULL,
    payload_json TEXT,
    error_message TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    locked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_worker_jobs_status
    ON worker_jobs(status, created_at ASC);

CREATE TABLE IF NOT EXISTS events_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content_item_id INTEGER REFERENCES content_items(id) ON DELETE SET NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    detail_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_log_item
    ON events_log(content_item_id, created_at DESC);

CREATE TABLE IF NOT EXISTS performance_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content_item_id INTEGER REFERENCES content_items(id) ON DELETE SET NULL,
    product_title TEXT NOT NULL,
    platform TEXT NOT NULL CHECK(platform IN ('tiktok', 'shopee', 'ig_reels', 'yt_shorts', 'other')) DEFAULT 'shopee',
    hook_note TEXT,
    views INTEGER NOT NULL DEFAULT 0,
    clicks INTEGER NOT NULL DEFAULT 0,
    orders INTEGER NOT NULL DEFAULT 0,
    commission_idr REAL NOT NULL DEFAULT 0,
    recorded_date TEXT NOT NULL DEFAULT (date('now')),
    source TEXT NOT NULL CHECK(source IN ('manual', 'csv', 'email_digest', 'hermes')) DEFAULT 'manual',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_performance_logs_date
    ON performance_logs(recorded_date DESC, id DESC);

CREATE TABLE IF NOT EXISTS candidate_pool (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    keyword_id INTEGER REFERENCES research_keywords(id) ON DELETE SET NULL,
    keyword TEXT NOT NULL,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    listing_id INTEGER NOT NULL REFERENCES platform_listings(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK(platform IN ('tiktok', 'shopee')) DEFAULT 'shopee',
    title TEXT NOT NULL,
    shop_name TEXT,
    product_url TEXT NOT NULL UNIQUE,
    affiliate_url TEXT,
    price REAL,
    commission_snapshot REAL,
    commission_pct REAL,
    commission_xtra INTEGER NOT NULL DEFAULT 0 CHECK(commission_xtra IN (0, 1)),
    rating REAL,
    review_count INTEGER,
    shop_rating REAL,
    shop_badge TEXT,
    sold_total INTEGER,
    sold_30d INTEGER,
    selection_score REAL NOT NULL DEFAULT 0,
    selection_reason TEXT,
    image_urls_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_candidate_pool_score
    ON candidate_pool(selection_score DESC, updated_at DESC);

INSERT OR IGNORE INTO workers (id, status, max_jobs_per_run)
VALUES ('default', 'OFFLINE', 3);

INSERT OR IGNORE INTO auto_pick_config (key, value_json)
VALUES ('default', '{"min_commission_pct":10.0,"require_commission_xtra":true,"min_sold_total":100,"min_product_rating":4.6,"min_shop_rating":4.7,"min_review_count":30,"min_photo_short_side":600,"min_photo_quality":6.0,"bayesian_m":50.0,"bayesian_c":4.6,"weight_velocity":0.35,"weight_sold":0.25,"weight_trust":0.25,"weight_commission":0.15,"forbidden_keywords":["replika","kw","palsu","counterfeit","obat keras"]}');
