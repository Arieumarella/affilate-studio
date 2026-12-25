(function (root) {
  const IMAGE_CDN = 'https://down-id.img.susercontent.com/file/';

  function parsePct(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val !== 'string') return 0;
    const cleaned = val.replace('%', '').replace(',', '.').trim();
    const n = Number.parseFloat(cleaned);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }

  function parsePrice(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    // Shopee v3 integer scale stores IDR * 100000.
    return Math.round(n / 100000);
  }

  function toImageUrls(card) {
    const ids = [];
    if (card?.image) ids.push(card.image);
    if (Array.isArray(card?.images)) ids.push(...card.images);
    const seen = new Set();
    const urls = [];
    for (const id of ids) {
      const s = String(id || '').trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      urls.push(s.startsWith('http') ? s : `${IMAGE_CDN}${s}`);
      if (urls.length >= 6) break;
    }
    return urls;
  }

  function deriveBadge(card) {
    if (card?.is_official_shop || card?.show_official_shop_label) return 'mall';
    if (card?.is_preferred_plus_seller) return 'star_plus';
    if (card?.shopee_verified) return 'star';
    return null;
  }

  function extractKeywordFromUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const kw = (u.searchParams.get('keyword') || '').trim();
      const offset = Number.parseInt(u.searchParams.get('page_offset') || '0', 10) || 0;
      return { keyword: kw || null, pageOffset: offset };
    } catch {
      return { keyword: null, pageOffset: 0 };
    }
  }

  function normalizeItem(it, rankPosition, sourceKeyword, capturedAt) {
    if (!it || !it.item_id) return null;
    const c = it.batch_item_for_item_card_full || {};
    const price = parsePrice(c.price ?? c.price_min);

    const defPct = parsePct(it.default_commission_rate);
    const selPct = parsePct(it.seller_commission_rate);
    const maxPct = parsePct(it.max_commission_rate);
    const detailDefPct = parsePct(it.commission_rate?.default_commission_rate);
    const detailSelPct = parsePct(it.commission_rate?.seller_commission_rate);
    const commissionPct = Math.max(defPct, selPct, maxPct, detailDefPct, detailSelPct);

    const commissionNominal =
      price && commissionPct > 0 ? Math.round((price * commissionPct) / 100) : null;

    const ratingCountArr = c.item_rating?.rating_count;
    const reviewCount = Number(c.cmt_count ?? (Array.isArray(ratingCountArr) ? ratingCountArr[0] : 0)) || 0;
    const ratingStar = Number(c.item_rating?.rating_star) || 0;
    const shopRating = Number(c.shop_rating) || null;
    const sold30d = Number(c.sold);
    const soldTotal = Number(c.historical_sold);
    const stock = Number(c.stock);
    const shopId = c.shopid ? String(c.shopid) : null;
    const itemId = String(it.item_id);
    const productUrl =
      (it.product_link && String(it.product_link).trim()) ||
      (shopId ? `https://shopee.co.id/product/${shopId}/${itemId}` : '');

    return {
      item_id: itemId,
      platform: 'shopee',
      shop_name: String(c.shop_name || shopId || 'Shopee Seller'),
      shop_id: shopId,
      title: String(c.name || '').trim(),
      category: c.catid ? String(c.catid) : null,
      product_url: productUrl,
      affiliate_url: it.long_link ? String(it.long_link).trim() : null,
      price,
      commission_snapshot: commissionNominal,
      commission_pct: commissionPct,
      commission_xtra: selPct > 0 || maxPct > defPct,
      affiliate_active: commissionPct > 0,
      rating: Math.round(ratingStar * 100) / 100,
      review_count: reviewCount,
      shop_rating: shopRating ? Math.round(shopRating * 100) / 100 : null,
      shop_badge: deriveBadge(c),
      sold_30d: Number.isFinite(sold30d) && sold30d >= 0 ? sold30d : null,
      sold_total: Number.isFinite(soldTotal) && soldTotal >= 0 ? soldTotal : null,
      rank_position: rankPosition || null,
      stock_ok: Number.isFinite(stock) ? stock > 0 : true,
      image_urls: toImageUrls(c),
      transparent_image_url: c.transparent_background_image
        ? `${IMAGE_CDN}${c.transparent_background_image}`
        : null,
      is_free_sample: Boolean(it.is_free_sample),
      affiliate_promoted_last_7days: it.affiliate_promoted_last_7days
        ? Number(it.affiliate_promoted_last_7days) || null
        : null,
      source_keyword: sourceKeyword || null,
      captured_at: capturedAt || new Date().toISOString(),
    };
  }

  function parseShopeePayload(payload) {
    if (!payload || !payload.body || !payload.body.data) return [];
    const url = String(payload.url || '');
    const data = payload.body.data;
    const capturedAt = payload.captured_at || new Date().toISOString();

    if (url.includes('/api/v3/offer/product/list') && Array.isArray(data.list)) {
      const { keyword, pageOffset } = extractKeywordFromUrl(url);
      const out = [];
      for (let i = 0; i < data.list.length; i++) {
        const rec = normalizeItem(data.list[i], pageOffset + i + 1, keyword, capturedAt);
        if (rec && rec.title && rec.product_url) out.push(rec);
      }
      return out;
    }

    if (url.includes('/api/v3/offer/product') && data.item_id) {
      const rec = normalizeItem(data, null, null, capturedAt);
      return rec && rec.title && rec.product_url ? [rec] : [];
    }

    return [];
  }

  function mergeProduct(existing, incoming) {
    if (!existing) return incoming;
    const prevPct = Number(existing.commission_pct || 0);
    const nextPct = Number(incoming.commission_pct || 0);
    const maxSold = (a, b) =>
      a == null && b == null ? null : Math.max(Number(a || 0), Number(b || 0));
    return {
      ...existing,
      ...incoming,
      // Preserve richer fields gathered from either list or detail response.
      affiliate_url: incoming.affiliate_url || existing.affiliate_url,
      commission_pct: Math.max(prevPct, nextPct),
      commission_snapshot:
        nextPct >= prevPct && incoming.commission_snapshot != null
          ? incoming.commission_snapshot
          : existing.commission_snapshot ?? incoming.commission_snapshot,
      commission_xtra: Boolean(existing.commission_xtra || incoming.commission_xtra),
      sold_total: maxSold(existing.sold_total, incoming.sold_total),
      sold_30d: maxSold(existing.sold_30d, incoming.sold_30d),
      review_count: Math.max(Number(existing.review_count || 0), Number(incoming.review_count || 0)),
      rank_position: existing.rank_position ?? incoming.rank_position,
      source_keyword: existing.source_keyword || incoming.source_keyword,
      affiliate_promoted_last_7days:
        incoming.affiliate_promoted_last_7days ?? existing.affiliate_promoted_last_7days,
      image_urls:
        incoming.image_urls && incoming.image_urls.length >= (existing.image_urls?.length || 0)
          ? incoming.image_urls
          : existing.image_urls,
      transparent_image_url:
        incoming.transparent_image_url || existing.transparent_image_url,
    };
  }

  function toApiCandidate(p) {
    return {
      platform: 'shopee',
      shop_name: p.shop_name,
      title: p.title,
      category: p.category,
      product_url: p.product_url,
      affiliate_url: p.affiliate_url,
      price: p.price,
      commission_snapshot: p.commission_snapshot,
      commission_pct: p.commission_pct,
      commission_xtra: p.commission_xtra,
      affiliate_active: p.affiliate_active,
      rating: p.rating,
      review_count: p.review_count,
      shop_rating: p.shop_rating,
      shop_badge: p.shop_badge,
      sold_total: p.sold_total,
      sold_30d: p.sold_30d,
      rank_position: p.rank_position,
      stock_ok: p.stock_ok,
    };
  }

  const api = {
    parsePct,
    parsePrice,
    parseShopeePayload,
    mergeProduct,
    toApiCandidate,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.ShopeeCollectorParser = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
