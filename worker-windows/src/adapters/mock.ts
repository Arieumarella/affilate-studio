import fs from 'node:fs';
import path from 'node:path';
import type { ClaimedJob, RawCandidatePayload } from '../api';
import { generateMockVideoAndThumb } from '../media';
import type { AdapterContext, WorkerAdapter } from './types';

// Minimal valid 1x1 PNG buffer (used only for mock mode end-to-end dry runs).
const MOCK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MockAdapter implements WorkerAdapter {
  readonly name = 'mock';

  async handleResearch(
    job: ClaimedJob,
    ctx: AdapterContext,
  ): Promise<Record<string, unknown>> {
    const keywordId =
      job.keyword_id ?? Number(job.payload.keyword_id ?? 0);
    const keyword = String(job.payload.keyword ?? 'produk affiliate uji');
    const platformTarget = String(job.payload.platform_target ?? 'both');
    const platform: 'tiktok' | 'shopee' =
      platformTarget === 'shopee' ? 'shopee' : 'tiktok';

    console.log(`[mock] Riset keyword #${keywordId}: "${keyword}" (${platform})`);
    await sleep(300);

    const candidates: RawCandidatePayload[] = [
      {
        platform,
        shop_name: 'Toko Mock Official',
        title: `${keyword} Premium Original`,
        category: 'Lifestyle',
        product_url: `https://example.com/product/${keywordId}-a`,
        affiliate_url: `https://example.com/aff/${keywordId}-a`,
        commission_pct: 12.5,
        commission_xtra: true,
        affiliate_active: true,
        rating: 4.85,
        review_count_raw: '1,2 rb',
        shop_rating: 4.9,
        shop_badge: 'official',
        sold_total_raw: '5,4 rb',
        sold_30d_raw: '1,1 rb',
        rank_position: 1,
        stock_ok: true,
      },
      {
        platform,
        shop_name: 'Toko Mock Star+',
        title: `${keyword} Versi Matte`,
        category: 'Lifestyle',
        product_url: `https://example.com/product/${keywordId}-b`,
        affiliate_url: `https://example.com/aff/${keywordId}-b`,
        commission_pct: 10.0,
        commission_xtra: false,
        affiliate_active: true,
        rating: 4.78,
        review_count_raw: '840',
        shop_rating: 4.82,
        shop_badge: 'star_plus',
        sold_total_raw: '2,9 rb',
        sold_30d_raw: '600',
        rank_position: 2,
        stock_ok: true,
      },
    ];

    const rankedResp = await ctx.api.submitCandidates(keywordId, candidates);
    const rankedIds = rankedResp.ranked.map((r) => r.listing_id);

    const photos = rankedResp.ranked.map((r, idx) => ({
      listing_id: r.listing_id,
      slide_no: 1,
      filename: `mock_listing_${r.listing_id}.png`,
      content_base64: MOCK_PNG_BASE64,
      width: 1080,
      height: 1080,
      quality_score: idx === 0 ? 8.6 : 7.9,
      quality_reason: 'mock: foto produk bersih dan jelas',
    }));

    return {
      job_id: job.id,
      success: true,
      ranked_listing_ids: rankedIds,
      photos,
    };
  }

  async handleGeminiPrompt(
    job: ClaimedJob,
    _ctx: AdapterContext,
  ): Promise<Record<string, unknown>> {
    console.log(`[mock] Generate prompt Gemini untuk job #${job.id}`);
    await sleep(300);

    return {
      job_id: job.id,
      success: true,
      gemini_chat_url: `https://gemini.google.com/app/mock-${job.id}`,
      caption_tiktok: 'Rekomendasi produk viral yang wajib dicek detailnya di keranjang kuning!',
      hashtags_tiktok: '#tiktokshop #rekomendasi #produkviral',
      caption_shopee: 'Pilihan praktis dengan rating tinggi, cek detail produk di tautan Shopee!',
      hashtags_shopee: '#shopeevideo #racunshopee #rekomendasishopee',
      scenes: [
        {
          scene_no: 1,
          mode: 'generate',
          beat_summary_id: 'Hook visual produk asli dengan pencahayaan studio bersih.',
          prompt_en:
            'Vertical 9:16 realistic handheld shot showcasing the exact reference product on a bright minimalist desk, natural soft daylight, crisp focus, no text overlay.',
        },
        {
          scene_no: 2,
          mode: 'extend',
          beat_summary_id: 'Close-up tekstur dan demonstrasi penggunaan praktis.',
          prompt_en:
            'Seamless continuation, close-up hands demonstrating the exact same product smoothly, consistent color and logo, subtle camera push-in, photorealistic.',
        },
        {
          scene_no: 3,
          mode: 'extend',
          beat_summary_id: 'Penutup estetik dan CTA natural tanpa sebut nominal harga.',
          prompt_en:
            'Seamless continuation, clean lifestyle hero shot of the exact same product beside everyday essentials, warm balanced lighting, smooth slow pullback, no text.',
        },
      ],
    };
  }

  async handleFlowRender(
    job: ClaimedJob,
    ctx: AdapterContext,
  ): Promise<Record<string, unknown>> {
    console.log(`[mock] Render preview video Flow untuk job #${job.id}`);
    const rawPath = path.join(ctx.config.rawVideosDir, `mock_job_${job.id}_raw.mp4`);
    const previewPath = path.join(
      ctx.config.rawVideosDir,
      `mock_job_${job.id}_preview720p.mp4`,
    );
    const thumbPath = path.join(ctx.config.rawVideosDir, `mock_job_${job.id}_thumb.jpg`);

    const { usedFfmpeg } = await generateMockVideoAndThumb(
      rawPath,
      previewPath,
      thumbPath,
      ctx.config.ffmpegPath,
    );
    console.log(
      `[mock] Preview siap (ffmpeg=${usedFfmpeg ? 'ya' : 'stub'}): ${previewPath}`,
    );

    const previewBase64 = fs.readFileSync(previewPath).toString('base64');
    const thumbBase64 = fs.readFileSync(thumbPath).toString('base64');
    const fromScene = Number(job.payload.from_scene_no ?? 1);

    const scenes = [1, 2, 3]
      .filter((n) => n >= fromScene)
      .map((scene_no) => ({
        scene_no,
        status: 'DONE',
        clip_local_path: rawPath,
      }));

    return {
      job_id: job.id,
      success: true,
      flow_project_url: `https://labs.google/fx/tools/flow/mock-${job.id}`,
      preview_video: {
        filename: `preview_${job.id}.mp4`,
        content_base64: previewBase64,
      },
      thumb_image: {
        filename: `thumb_${job.id}.${usedFfmpeg ? 'jpg' : 'png'}`,
        content_base64: thumbBase64,
      },
      scenes,
    };
  }
}
