use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::models::AutoPickConfig;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VelocitySource {
    DeltaSnapshot,
    Sold30dProxy,
    BestsellerRank,
}

impl VelocitySource {
    pub fn as_str(self) -> &'static str {
        match self {
            VelocitySource::DeltaSnapshot => "delta_snapshot",
            VelocitySource::Sold30dProxy => "sold_30d_proxy",
            VelocitySource::BestsellerRank => "bestseller_rank",
        }
    }
}

/// Parses Indonesian/English shorthand counts into integers.
/// Examples:
/// - "1,2 rb" -> Some(1200)
/// - "1.2K" -> Some(1200)
/// - "3,5 jt" -> Some(3_500_000)
/// - "12.400" -> Some(12400)
/// - "10rb+ terjual" -> Some(10000)
pub fn parse_id_number(input: &str) -> Option<i64> {
    let lower = input.trim().to_lowercase();
    if lower.is_empty() {
        return None;
    }

    let bytes = lower.as_bytes();
    let mut start = None;
    for (i, b) in bytes.iter().enumerate() {
        if b.is_ascii_digit() {
            // Check for negative sign directly preceding digit.
            if i > 0 && bytes[i - 1] == b'-' {
                return None;
            }
            start = Some(i);
            break;
        }
    }
    let start = start?;

    let mut end = start;
    while end < bytes.len() {
        let b = bytes[end];
        if b.is_ascii_digit() || b == b'.' || b == b',' {
            end += 1;
        } else {
            break;
        }
    }

    let num_raw = lower[start..end].trim_end_matches(|c| c == '.' || c == ',');
    if num_raw.is_empty() {
        return None;
    }

    let rest = lower[end..].trim_start();
    let suffix_token = rest
        .split(|c: char| !c.is_ascii_alphabetic())
        .find(|s| !s.is_empty())
        .unwrap_or("");

    let multiplier: f64 = match suffix_token {
        "rb" | "ribu" | "k" => 1_000.0,
        "jt" | "juta" | "m" => 1_000_000.0,
        _ => 1.0,
    };

    let normalized = if multiplier > 1.0 {
        normalize_decimal_with_suffix(num_raw)
    } else {
        normalize_plain_integer(num_raw)
    }?;

    let val: f64 = normalized.parse().ok()?;
    if !val.is_finite() || val < 0.0 {
        return None;
    }
    Some((val * multiplier).round() as i64)
}

fn normalize_decimal_with_suffix(raw: &str) -> Option<String> {
    let dots = raw.matches('.').count();
    let commas = raw.matches(',').count();

    if dots == 0 && commas == 0 {
        return Some(raw.to_string());
    }
    if commas == 1 && dots == 0 {
        return Some(raw.replace(',', "."));
    }
    if dots == 1 && commas == 0 {
        return Some(raw.to_string());
    }
    // Both separators present: last one is decimal mark.
    let last_dot = raw.rfind('.');
    let last_comma = raw.rfind(',');
    let decimal_char = match (last_dot, last_comma) {
        (Some(d), Some(c)) if c > d => ',',
        _ => '.',
    };
    let thousands_char = if decimal_char == ',' { '.' } else { ',' };
    let out = raw.replace(thousands_char, "").replace(decimal_char, ".");
    Some(out)
}

fn normalize_plain_integer(raw: &str) -> Option<String> {
    let dots = raw.matches('.').count();
    let commas = raw.matches(',').count();

    if dots == 0 && commas == 0 {
        return Some(raw.to_string());
    }
    if dots > 0 && commas == 0 {
        let parts: Vec<&str> = raw.split('.').collect();
        if parts.len() > 1 && parts[1..].iter().all(|p| p.len() == 3) {
            return Some(parts.concat());
        }
        return Some(raw.to_string());
    }
    if commas > 0 && dots == 0 {
        let parts: Vec<&str> = raw.split(',').collect();
        if parts.len() > 1 && parts[1..].iter().all(|p| p.len() == 3) {
            return Some(parts.concat());
        }
        return Some(raw.replace(',', "."));
    }
    // Mixed separators: treat last separator as decimal only if trailing != 3 digits.
    let last_dot = raw.rfind('.').unwrap_or(0);
    let last_comma = raw.rfind(',').unwrap_or(0);
    let decimal_pos = last_dot.max(last_comma);
    let frac_len = raw.len().saturating_sub(decimal_pos + 1);
    if frac_len == 3 {
        Some(raw.replace(['.', ','], ""))
    } else {
        let decimal_char = raw.as_bytes()[decimal_pos] as char;
        let thousands_char = if decimal_char == ',' { '.' } else { ',' };
        Some(raw.replace(thousands_char, "").replace(decimal_char, "."))
    }
}

/// Bayesian weighted rating:
/// W = (v / (v + m)) * R + (m / (v + m)) * C
pub fn weighted_rating(rating: f64, review_count: i64, m: f64, c: f64) -> f64 {
    let v = review_count.max(0) as f64;
    let m_safe = m.max(0.0);
    let denom = v + m_safe;
    if denom == 0.0 {
        return c;
    }
    (v / denom) * rating + (m_safe / denom) * c
}

#[derive(Debug, Clone)]
pub struct SnapshotPrev {
    pub sold_total: Option<i64>,
    pub elapsed_hours: f64,
}

/// Priority:
/// 1. delta_snapshot if elapsed >= 24h and sold_now >= sold_prev
/// 2. sold_30d_proxy (sold_30d / 30.0)
/// 3. bestseller_rank (1.0 / rank_position)
pub fn calculate_velocity(
    sold_total_now: Option<i64>,
    sold_30d_now: Option<i64>,
    rank_position: Option<i64>,
    prev_snapshot: Option<&SnapshotPrev>,
) -> (f64, VelocitySource) {
    if let (Some(now), Some(prev)) = (sold_total_now, prev_snapshot) {
        if prev.elapsed_hours >= 24.0 {
            if let Some(prev_sold) = prev.sold_total {
                if now >= prev_sold {
                    let days = prev.elapsed_hours / 24.0;
                    return ((now - prev_sold) as f64 / days, VelocitySource::DeltaSnapshot);
                }
            }
        }
    }

    if let Some(s30) = sold_30d_now {
        if s30 > 0 {
            return (s30 as f64 / 30.0, VelocitySource::Sold30dProxy);
        }
    }

    if let Some(rank) = rank_position {
        if rank >= 1 {
            return (1.0 / rank as f64, VelocitySource::BestsellerRank);
        }
    }

    (0.0, VelocitySource::BestsellerRank)
}

#[derive(Debug, Clone)]
pub struct CandidateInput {
    pub platform: String,
    pub shop_name: String,
    pub title: String,
    pub category: Option<String>,
    pub product_url: String,
    pub affiliate_url: Option<String>,
    pub price: Option<f64>,
    pub commission_snapshot: Option<f64>,
    pub commission_pct: f64,
    pub commission_xtra: bool,
    pub affiliate_active: bool,
    pub rating: f64,
    pub review_count: i64,
    pub shop_rating: Option<f64>,
    pub shop_badge: Option<String>,
    pub sold_total: Option<i64>,
    pub sold_30d: Option<i64>,
    pub rank_position: Option<i64>,
    pub stock_ok: bool,
    pub cooldown_active: bool,
    pub prev_snapshot: Option<SnapshotPrev>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoredCandidate {
    pub input_index: usize,
    pub rank: usize,
    pub weighted_rating: f64,
    pub velocity_per_day: f64,
    pub velocity_source: VelocitySource,
    pub velocity_score: f64,
    pub sold_score: f64,
    pub trust_score: f64,
    pub commission_score: f64,
    pub selection_score: f64,
    pub selection_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DisqualifiedCandidate {
    pub input_index: usize,
    pub title: String,
    pub product_url: String,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CandidateRankingResult {
    pub eligible: Vec<ScoredCandidate>,
    pub disqualified: Vec<DisqualifiedCandidate>,
}

pub fn check_eligibility(c: &CandidateInput, cfg: &AutoPickConfig) -> Vec<String> {
    let mut reasons = Vec::new();

    if !c.affiliate_active {
        reasons.push("program affiliate tidak aktif".to_string());
    }
    if c.commission_pct < cfg.min_commission_pct {
        reasons.push(format!(
            "komisi {:.1}% < min {:.1}%",
            c.commission_pct, cfg.min_commission_pct
        ));
    }
    if cfg.require_commission_xtra && !c.commission_xtra {
        reasons.push("tidak memiliki label Komisi XTRA".to_string());
    }
    if cfg.min_sold_total > 0 {
        let sold_best = c.sold_total.unwrap_or(0).max(c.sold_30d.unwrap_or(0));
        if sold_best < cfg.min_sold_total {
            reasons.push(format!(
                "terjual {} < min {}",
                sold_best, cfg.min_sold_total
            ));
        }
    }
    if c.rating < cfg.min_product_rating {
        reasons.push(format!(
            "rating produk {:.2} < min {:.2}",
            c.rating, cfg.min_product_rating
        ));
    }
    if let Some(sr) = c.shop_rating {
        if sr < cfg.min_shop_rating {
            reasons.push(format!(
                "rating toko {:.2} < min {:.2}",
                sr, cfg.min_shop_rating
            ));
        }
    }
    if c.review_count < cfg.min_review_count {
        reasons.push(format!(
            "ulasan {} < min {}",
            c.review_count, cfg.min_review_count
        ));
    }
    if !c.stock_ok {
        reasons.push("stok habis / tidak tersedia".to_string());
    }
    if c.cooldown_active {
        reasons.push("produk sedang dalam masa cooldown".to_string());
    }

    let haystack = format!(
        "{} {} {}",
        c.title.to_lowercase(),
        c.shop_name.to_lowercase(),
        c.category.as_deref().unwrap_or("").to_lowercase()
    );
    for kw in &cfg.forbidden_keywords {
        let needle = kw.trim().to_lowercase();
        if !needle.is_empty() && haystack.contains(&needle) {
            reasons.push(format!("mengandung kata terlarang '{kw}'"));
        }
    }

    reasons
}

pub fn score_candidates(candidates: &[CandidateInput], cfg: &AutoPickConfig) -> CandidateRankingResult {
    let mut disqualified = Vec::new();
    let mut passed: Vec<(usize, &CandidateInput, f64, f64, VelocitySource)> = Vec::new();

    for (idx, c) in candidates.iter().enumerate() {
        let reasons = check_eligibility(c, cfg);
        if !reasons.is_empty() {
            disqualified.push(DisqualifiedCandidate {
                input_index: idx,
                title: c.title.clone(),
                product_url: c.product_url.clone(),
                reasons,
            });
            continue;
        }
        let wr = weighted_rating(c.rating, c.review_count, cfg.bayesian_m, cfg.bayesian_c);
        let (vel, vel_src) = calculate_velocity(
            c.sold_total,
            c.sold_30d,
            c.rank_position,
            c.prev_snapshot.as_ref(),
        );
        passed.push((idx, c, wr, vel, vel_src));
    }

    if passed.is_empty() {
        return CandidateRankingResult {
            eligible: Vec::new(),
            disqualified,
        };
    }

    // Separate velocity normalization: count-based (delta/sold_30d) vs rank-based fallback.
    let count_vels: Vec<f64> = passed
        .iter()
        .filter(|p| p.4 != VelocitySource::BestsellerRank)
        .map(|p| p.3.max(0.0).ln_1p())
        .collect();
    let rank_vels: Vec<f64> = passed
        .iter()
        .filter(|p| p.4 == VelocitySource::BestsellerRank)
        .map(|p| p.3.max(0.0))
        .collect();
    let has_count_vel = !count_vels.is_empty();
    let (cv_min, cv_max) = min_max(&count_vels);
    let (rv_min, rv_max) = min_max(&rank_vels);

    let sold_logs: Vec<f64> = passed
        .iter()
        .map(|p| p.1.sold_30d.or(p.1.sold_total).unwrap_or(0).max(0) as f64)
        .map(f64::ln_1p)
        .collect();
    let (s_min, s_max) = min_max(&sold_logs);

    let comm_vals: Vec<f64> = passed.iter().map(|p| p.1.commission_pct.max(0.0)).collect();
    let (c_min, c_max) = min_max(&comm_vals);

    let weight_sum = (cfg.weight_velocity + cfg.weight_sold + cfg.weight_trust + cfg.weight_commission)
        .max(f64::EPSILON);

    let mut scored: Vec<ScoredCandidate> = passed
        .into_iter()
        .enumerate()
        .map(|(i, (idx, c, wr, vel, vel_src))| {
            let velocity_score = match vel_src {
                VelocitySource::BestsellerRank => {
                    let norm = normalize_value(vel.max(0.0), rv_min, rv_max);
                    // Keep rank-only proxy conservative when real velocity data exists.
                    if has_count_vel { norm * 0.5 } else { norm }
                }
                _ => normalize_value(vel.max(0.0).ln_1p(), cv_min, cv_max),
            };

            let sold_score = normalize_value(sold_logs[i], s_min, s_max);

            let wr_norm = ((wr - 3.5) / 1.5).clamp(0.0, 1.0);
            let sr_norm = c
                .shop_rating
                .map(|sr| ((sr - 3.5) / 1.5).clamp(0.0, 1.0))
                .unwrap_or(wr_norm);
            let badge_bonus = match c
                .shop_badge
                .as_deref()
                .unwrap_or("")
                .trim()
                .to_lowercase()
                .as_str()
            {
                "mall" | "official" | "official_store" | "star_plus" | "star+" => 0.10,
                "star" | "preferred" => 0.05,
                _ => 0.0,
            };
            let trust_score = (0.65 * wr_norm + 0.25 * sr_norm + badge_bonus).clamp(0.0, 1.0);

            let base_comm = normalize_value(c.commission_pct.max(0.0), c_min, c_max);
            let xtra_bonus = if c.commission_xtra { 0.10 } else { 0.0 };
            let commission_score = (base_comm + xtra_bonus).clamp(0.0, 1.0);

            let raw_total = (cfg.weight_velocity * velocity_score
                + cfg.weight_sold * sold_score
                + cfg.weight_trust * trust_score
                + cfg.weight_commission * commission_score)
                / weight_sum
                * 100.0;
            let selection_score = round2(raw_total);

            let sold_display = c.sold_30d.or(c.sold_total).unwrap_or(0);
            let selection_reason = format!(
                "Skor {selection_score:.1} | vel={} ({:.2}/hr, {}) | sold={} | wr={:.2} | komisi={:.1}%{}",
                round2(velocity_score * 100.0),
                vel,
                vel_src.as_str(),
                sold_display,
                wr,
                c.commission_pct,
                if c.commission_xtra { " XTRA" } else { "" }
            );

            ScoredCandidate {
                input_index: idx,
                rank: 0,
                weighted_rating: round4(wr),
                velocity_per_day: round2(vel),
                velocity_source: vel_src,
                velocity_score: round4(velocity_score),
                sold_score: round4(sold_score),
                trust_score: round4(trust_score),
                commission_score: round4(commission_score),
                selection_score,
                selection_reason,
            }
        })
        .collect();

    scored.sort_by(|a, b| {
        b.selection_score
            .partial_cmp(&a.selection_score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                b.weighted_rating
                    .partial_cmp(&a.weighted_rating)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });

    for (pos, item) in scored.iter_mut().enumerate() {
        item.rank = pos + 1;
    }

    CandidateRankingResult {
        eligible: scored,
        disqualified,
    }
}

#[derive(Debug, Clone)]
pub struct PhotoCandidate {
    pub slide_no: i64,
    pub local_path: String,
    pub file_size_bytes: u64,
    pub width: i32,
    pub height: i32,
    pub content_hash: Option<String>,
    pub quality_score: f64,
    pub quality_reason: Option<String>,
}

#[derive(Debug, Clone)]
pub struct CandidateWithPhotos {
    pub listing_id: i64,
    pub product_url: String,
    pub selection_score: f64,
    pub photos: Vec<PhotoCandidate>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PickedCandidatePhoto {
    pub listing_id: i64,
    pub slide_no: i64,
    pub local_path: String,
    pub quality_score: f64,
    pub fallback_reasons: Vec<String>,
}

pub fn is_valid_canonical_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return false;
    }
    let has_scheme = trimmed.starts_with("https://") || trimmed.starts_with("http://");
    if !has_scheme {
        return false;
    }
    let without_scheme = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or("");
    let host = without_scheme.split('/').next().unwrap_or("");
    !host.is_empty() && host.contains('.')
}

/// Picks the best passing photo from the highest-ranked candidate (#1 -> #2 -> #3 fallback).
pub fn pick_best_candidate_with_photos(
    ranked_candidates: &[CandidateWithPhotos],
    cfg: &AutoPickConfig,
) -> Option<PickedCandidatePhoto> {
    let mut fallback_reasons = Vec::new();
    let min_side = cfg.min_photo_short_side.max(1);

    for (idx, candidate) in ranked_candidates.iter().enumerate() {
        if !is_valid_canonical_url(&candidate.product_url) {
            fallback_reasons.push(format!(
                "kandidat #{} (listing {}) dilewati: product_url tidak valid",
                idx + 1,
                candidate.listing_id
            ));
            continue;
        }

        let mut seen_hashes = HashSet::new();
        let mut best_photo: Option<&PhotoCandidate> = None;

        for photo in &candidate.photos {
            if photo.file_size_bytes == 0 || photo.width <= 0 || photo.height <= 0 {
                continue;
            }
            let short_side = photo.width.min(photo.height);
            if short_side < min_side {
                continue;
            }
            let ratio = photo.width as f64 / photo.height as f64;
            if !(0.33..=3.0).contains(&ratio) {
                continue;
            }
            if let Some(hash) = &photo.content_hash {
                if !hash.is_empty() && !seen_hashes.insert(hash.clone()) {
                    continue;
                }
            }
            if photo.quality_score < cfg.min_photo_quality {
                continue;
            }
            match best_photo {
                Some(current) if photo.quality_score <= current.quality_score => {}
                _ => best_photo = Some(photo),
            }
        }

        if let Some(photo) = best_photo {
            return Some(PickedCandidatePhoto {
                listing_id: candidate.listing_id,
                slide_no: photo.slide_no,
                local_path: photo.local_path.clone(),
                quality_score: photo.quality_score,
                fallback_reasons,
            });
        }

        fallback_reasons.push(format!(
            "kandidat #{} (listing {}) fallback: tidak ada foto lolos skor >= {:.1} & sisi >= {}px",
            idx + 1,
            candidate.listing_id,
            cfg.min_photo_quality,
            min_side
        ));
    }

    None
}

fn min_max(vals: &[f64]) -> (f64, f64) {
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for &v in vals {
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
    }
    if min.is_infinite() {
        (0.0, 0.0)
    } else {
        (min, max)
    }
}

fn normalize_value(val: f64, min: f64, max: f64) -> f64 {
    if (max - min).abs() < f64::EPSILON {
        return if max > 0.0 { 1.0 } else { 0.0 };
    }
    ((val - min) / (max - min)).clamp(0.0, 1.0)
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn round4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}
