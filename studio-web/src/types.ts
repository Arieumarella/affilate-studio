export type WorkerState =
  | 'OFFLINE'
  | 'IDLE_STANDBY'
  | 'STARTING'
  | 'RUNNING'
  | 'PAUSED_AUTH'
  | 'PAUSED_ERROR'
  | 'STOPPING';

export type WorkerAction = 'START_BATCH' | 'RESUME' | 'STOP_GRACEFUL' | 'STOP_NOW';

export type ItemStatus =
  | 'DRAFTED'
  | 'RENDERING'
  | 'PENDING_QC'
  | 'APPROVED'
  | 'UPLOADED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'RESEARCH_INCOMPLETE'
  | 'RENDER_FAILED';

export interface QueueCounts {
  pending_keywords: number;
  drafted: number;
  rendering: number;
  pending_qc: number;
  approved: number;
  uploaded: number;
  rejected: number;
  expired: number;
  research_incomplete: number;
  render_failed: number;
}

export interface WorkerStatus {
  id: string;
  status: WorkerState | string;
  desired_action: string | null;
  max_jobs_per_run: number;
  current_job_id: number | null;
  last_error_code: string | null;
  last_error_msg: string | null;
  last_screenshot_path: string | null;
  last_seen_at: string | null;
  queues: QueueCounts;
}

export interface KeywordRow {
  id: number;
  keyword: string;
  niche: string | null;
  platform_target: 'tiktok' | 'shopee' | 'both' | string;
  status: 'PENDING' | 'SEARCHING' | 'SEARCHED' | 'FAILED' | string;
  source: 'hermes_cron' | 'telegram' | 'manual' | string;
  created_at: string;
}

export interface PlatformListing {
  id: number;
  product_id: number;
  platform: 'tiktok' | 'shopee' | string;
  is_primary: boolean;
  match_status: string;
  shop_name: string | null;
  product_url: string | null;
  affiliate_url: string | null;
  price_snapshot: number | null;
  commission_snapshot: number | null;
  commission_pct: number | null;
  commission_xtra: boolean;
  rating_snapshot: number | null;
  review_count_snapshot: number | null;
  shop_rating_snapshot: number | null;
  shop_badge: string | null;
  sold_total_snapshot: number | null;
  sold_30d_snapshot: number | null;
  rank_position: number | null;
  weighted_rating: number | null;
  velocity_per_day: number | null;
  velocity_source: string | null;
  selection_score: number | null;
  selection_reason: string | null;
  stock_ok: boolean;
  snapshot_at: string;
}

export interface ProductImage {
  id: number;
  product_id: number;
  listing_id: number | null;
  slide_no: number;
  local_path: string;
  width: number | null;
  height: number | null;
  quality_score: number | null;
  quality_reason: string | null;
  is_selected: boolean;
}

export interface ContentScene {
  id: number;
  content_item_id: number;
  scene_no: number;
  mode: 'generate' | 'extend' | string;
  beat_summary_id: string | null;
  prompt_en: string | null;
  status: 'PENDING' | 'RENDERING' | 'DONE' | 'FAILED' | 'STALE' | string;
  clip_local_path: string | null;
  preview_path: string | null;
  error_code: string | null;
  retry_count: number;
}

export interface ContentItem {
  id: number;
  product_id: number;
  product_title: string;
  product_fingerprint: string;
  cooldown_until: string | null;
  primary_listing_id: number | null;
  status: ItemStatus | string;
  storyboard_mode: string;
  storyboard_input: string | null;
  qc_mode: string;
  gemini_chat_url: string | null;
  flow_project_url: string | null;
  caption_tiktok: string | null;
  hashtags_tiktok: string | null;
  caption_shopee: string | null;
  hashtags_shopee: string | null;
  preview_video_path: string | null;
  thumb_path: string | null;
  reject_reason: string | null;
  review_note: string | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
  primary_listing: PlatformListing | null;
  selected_image: ProductImage | null;
  images: ProductImage[];
  scenes: ContentScene[];
}

export interface AutoPickConfig {
  min_commission_pct: number;
  require_commission_xtra: boolean;
  min_sold_total: number;
  min_product_rating: number;
  min_shop_rating: number;
  min_review_count: number;
  min_photo_short_side: number;
  min_photo_quality: number;
  bayesian_m: number;
  bayesian_c: number;
  weight_velocity: number;
  weight_sold: number;
  weight_trust: number;
  weight_commission: number;
  forbidden_keywords: string[];
}

export interface StudioEvent {
  type: string;
  data: Record<string, unknown>;
  ts: string;
}

export type PerformancePlatform =
  | 'tiktok'
  | 'shopee'
  | 'ig_reels'
  | 'yt_shorts'
  | 'other';

export interface PerformanceLog {
  id: number;
  content_item_id: number | null;
  product_title: string;
  platform: PerformancePlatform | string;
  hook_note: string | null;
  views: number;
  clicks: number;
  orders: number;
  commission_idr: number;
  recorded_date: string;
  source: string;
  created_at: string;
}

export interface PerformanceTopItem {
  product_title: string;
  platform: string;
  hook_note: string | null;
  views: number;
  clicks: number;
  orders: number;
  commission_idr: number;
}

export interface PerformanceSummary {
  total_logs: number;
  total_views: number;
  total_clicks: number;
  total_orders: number;
  total_commission_idr: number;
  top_items: PerformanceTopItem[];
  prompt_context: string;
}

export interface PerformanceListResponse {
  logs: PerformanceLog[];
  summary: PerformanceSummary;
}

export interface CandidatePoolItem {
  id: number;
  keyword_id: number | null;
  keyword: string;
  product_id: number;
  listing_id: number;
  platform: string;
  title: string;
  shop_name: string | null;
  product_url: string;
  affiliate_url: string | null;
  price: number | null;
  commission_snapshot: number | null;
  commission_pct: number | null;
  commission_xtra: boolean;
  rating: number | null;
  review_count: number | null;
  shop_rating: number | null;
  shop_badge: string | null;
  sold_total: number | null;
  sold_30d: number | null;
  selection_score: number;
  selection_reason: string | null;
  image_urls: string[];
  created_at: string;
  updated_at: string;
}

export interface ListCandidatesResponse {
  candidates: CandidatePoolItem[];
  keywords: string[];
  total: number;
}
