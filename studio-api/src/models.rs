use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AutoPickConfig {
    pub min_commission_pct: f64,
    #[serde(default = "default_true")]
    pub require_commission_xtra: bool,
    #[serde(default = "default_min_sold_total")]
    pub min_sold_total: i64,
    pub min_product_rating: f64,
    pub min_shop_rating: f64,
    pub min_review_count: i64,
    pub min_photo_short_side: i32,
    pub min_photo_quality: f64,
    pub bayesian_m: f64,
    pub bayesian_c: f64,
    pub weight_velocity: f64,
    pub weight_sold: f64,
    pub weight_trust: f64,
    pub weight_commission: f64,
    pub forbidden_keywords: Vec<String>,
}

impl Default for AutoPickConfig {
    fn default() -> Self {
        Self {
            min_commission_pct: 10.0,
            require_commission_xtra: true,
            min_sold_total: 100,
            min_product_rating: 4.6,
            min_shop_rating: 4.7,
            min_review_count: 30,
            min_photo_short_side: 600,
            min_photo_quality: 6.0,
            bayesian_m: 50.0,
            bayesian_c: 4.6,
            weight_velocity: 0.35,
            weight_sold: 0.25,
            weight_trust: 0.25,
            weight_commission: 0.15,
            forbidden_keywords: vec![
                "replika".to_string(),
                "kw".to_string(),
                "palsu".to_string(),
                "counterfeit".to_string(),
                "obat keras".to_string(),
            ],
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_min_sold_total() -> i64 {
    100
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeywordRow {
    pub id: i64,
    pub keyword: String,
    pub niche: Option<String>,
    pub platform_target: String,
    pub status: String,
    pub source: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformListingDto {
    pub id: i64,
    pub product_id: i64,
    pub platform: String,
    pub is_primary: bool,
    pub match_status: String,
    pub shop_name: Option<String>,
    pub product_url: Option<String>,
    pub affiliate_url: Option<String>,
    pub price_snapshot: Option<f64>,
    pub commission_snapshot: Option<f64>,
    pub commission_pct: Option<f64>,
    pub commission_xtra: bool,
    pub rating_snapshot: Option<f64>,
    pub review_count_snapshot: Option<i64>,
    pub shop_rating_snapshot: Option<f64>,
    pub shop_badge: Option<String>,
    pub sold_total_snapshot: Option<i64>,
    pub sold_30d_snapshot: Option<i64>,
    pub rank_position: Option<i64>,
    pub weighted_rating: Option<f64>,
    pub velocity_per_day: Option<f64>,
    pub velocity_source: Option<String>,
    pub selection_score: Option<f64>,
    pub selection_reason: Option<String>,
    pub stock_ok: bool,
    pub snapshot_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProductImageDto {
    pub id: i64,
    pub product_id: i64,
    pub listing_id: Option<i64>,
    pub slide_no: i64,
    pub local_path: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub quality_score: Option<f64>,
    pub quality_reason: Option<String>,
    pub is_selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContentSceneDto {
    pub id: i64,
    pub content_item_id: i64,
    pub scene_no: i64,
    pub mode: String,
    pub beat_summary_id: Option<String>,
    pub prompt_en: Option<String>,
    pub status: String,
    pub clip_local_path: Option<String>,
    pub preview_path: Option<String>,
    pub error_code: Option<String>,
    pub retry_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContentItemDetailDto {
    pub id: i64,
    pub product_id: i64,
    pub product_title: String,
    pub product_fingerprint: String,
    pub cooldown_until: Option<String>,
    pub primary_listing_id: Option<i64>,
    pub status: String,
    pub storyboard_mode: String,
    pub storyboard_input: Option<String>,
    pub qc_mode: String,
    pub gemini_chat_url: Option<String>,
    pub flow_project_url: Option<String>,
    pub caption_tiktok: Option<String>,
    pub hashtags_tiktok: Option<String>,
    pub caption_shopee: Option<String>,
    pub hashtags_shopee: Option<String>,
    pub preview_video_path: Option<String>,
    pub thumb_path: Option<String>,
    pub reject_reason: Option<String>,
    pub review_note: Option<String>,
    pub retry_count: i64,
    pub created_at: String,
    pub updated_at: String,
    pub primary_listing: Option<PlatformListingDto>,
    pub selected_image: Option<ProductImageDto>,
    pub images: Vec<ProductImageDto>,
    pub scenes: Vec<ContentSceneDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkerStatusDto {
    pub id: String,
    pub status: String,
    pub desired_action: Option<String>,
    pub max_jobs_per_run: i64,
    pub current_job_id: Option<i64>,
    pub last_error_code: Option<String>,
    pub last_error_msg: Option<String>,
    pub last_screenshot_path: Option<String>,
    pub last_seen_at: Option<String>,
    pub queues: QueueCountsDto,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct QueueCountsDto {
    pub pending_keywords: i64,
    pub drafted: i64,
    pub rendering: i64,
    pub pending_qc: i64,
    pub approved: i64,
    pub uploaded: i64,
    pub rejected: i64,
    pub expired: i64,
    pub research_incomplete: i64,
    pub render_failed: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PerformanceLogDto {
    pub id: i64,
    pub content_item_id: Option<i64>,
    pub product_title: String,
    pub platform: String,
    pub hook_note: Option<String>,
    pub views: i64,
    pub clicks: i64,
    pub orders: i64,
    pub commission_idr: f64,
    pub recorded_date: String,
    pub source: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PerformanceTopItemDto {
    pub product_title: String,
    pub platform: String,
    pub hook_note: Option<String>,
    pub views: i64,
    pub clicks: i64,
    pub orders: i64,
    pub commission_idr: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PerformanceSummaryDto {
    pub total_logs: i64,
    pub total_views: i64,
    pub total_clicks: i64,
    pub total_orders: i64,
    pub total_commission_idr: f64,
    pub top_items: Vec<PerformanceTopItemDto>,
    pub prompt_context: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CandidatePoolDto {
    pub id: i64,
    pub keyword_id: Option<i64>,
    pub keyword: String,
    pub product_id: i64,
    pub listing_id: i64,
    pub platform: String,
    pub title: String,
    pub shop_name: Option<String>,
    pub product_url: String,
    pub affiliate_url: Option<String>,
    pub price: Option<f64>,
    pub commission_snapshot: Option<f64>,
    pub commission_pct: Option<f64>,
    pub commission_xtra: bool,
    pub rating: Option<f64>,
    pub review_count: Option<i64>,
    pub shop_rating: Option<f64>,
    pub shop_badge: Option<String>,
    pub sold_total: Option<i64>,
    pub sold_30d: Option<i64>,
    pub selection_score: f64,
    pub selection_reason: Option<String>,
    pub image_urls: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}
