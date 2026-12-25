import { useState, useEffect, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import type { AutoPickConfig } from '../types';
import { Card, Spinner } from './Badge';

type NumericFieldKey =
  | 'min_commission_pct'
  | 'min_sold_total'
  | 'min_product_rating'
  | 'min_shop_rating'
  | 'min_review_count'
  | 'min_photo_short_side'
  | 'min_photo_quality'
  | 'bayesian_m'
  | 'bayesian_c'
  | 'weight_velocity'
  | 'weight_sold'
  | 'weight_trust'
  | 'weight_commission';

type NumericDraft = Record<NumericFieldKey, string>;

function configToNumericDraft(cfg: AutoPickConfig): NumericDraft {
  return {
    min_commission_pct: String(cfg.min_commission_pct ?? 10),
    min_sold_total: String(cfg.min_sold_total ?? 100),
    min_product_rating: String(cfg.min_product_rating ?? 4.6),
    min_shop_rating: String(cfg.min_shop_rating ?? 4.7),
    min_review_count: String(cfg.min_review_count ?? 30),
    min_photo_short_side: String(cfg.min_photo_short_side ?? 600),
    min_photo_quality: String(cfg.min_photo_quality ?? 6),
    bayesian_m: String(cfg.bayesian_m ?? 50),
    bayesian_c: String(cfg.bayesian_c ?? 4.6),
    weight_velocity: String(cfg.weight_velocity ?? 0.35),
    weight_sold: String(cfg.weight_sold ?? 0.25),
    weight_trust: String(cfg.weight_trust ?? 0.25),
    weight_commission: String(cfg.weight_commission ?? 0.15),
  };
}

function parseLocaleNum(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}

export function SettingsView({
  config,
  onSave,
}: {
  config: AutoPickConfig | null;
  onSave: (cfg: AutoPickConfig) => Promise<void>;
}) {
  const [nums, setNums] = useState<NumericDraft | null>(() =>
    config ? configToNumericDraft(config) : null,
  );
  const [requireXtra, setRequireXtra] = useState<boolean>(
    config?.require_commission_xtra ?? true,
  );
  const [forbiddenText, setForbiddenText] = useState<string>(
    config ? config.forbidden_keywords.join(', ') : '',
  );
  const [dirty, setDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Sync from server ONLY when user is NOT actively editing (prevents 15s poll / SSE from wiping inputs).
  useEffect(() => {
    if (!config || dirty) return;
    setNums(configToNumericDraft(config));
    setRequireXtra(config.require_commission_xtra ?? true);
    setForbiddenText(config.forbidden_keywords.join(', '));
  }, [config, dirty]);

  if (!nums) {
    return (
      <Card className="flex items-center justify-center gap-2 p-6 text-sm text-slate-500">
        <Spinner className="h-4 w-4" />
        Memuat konfigurasi Auto-Pick...
      </Card>
    );
  }

  const updateField = (field: NumericFieldKey, val: string) => {
    setDirty(true);
    setFormError(null);
    setNums((prev) => (prev ? { ...prev, [field]: val } : prev));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed: Record<NumericFieldKey, number> = {} as Record<NumericFieldKey, number>;
    for (const [k, raw] of Object.entries(nums) as Array<[NumericFieldKey, string]>) {
      const n = parseLocaleNum(raw);
      if (!Number.isFinite(n)) {
        setFormError(`Nilai "${k}" tidak valid. Isi dengan angka yang benar.`);
        return;
      }
      parsed[k] = n;
    }

    if (parsed.min_commission_pct < 0 || parsed.min_commission_pct > 100) {
      setFormError('Komisi Minimum (%) harus di antara 0 sampai 100.');
      return;
    }
    if (parsed.min_sold_total < 0 || parsed.min_review_count < 0) {
      setFormError('Minimal Terjual dan Ulasan tidak boleh negatif.');
      return;
    }
    if (parsed.min_photo_short_side < 1) {
      setFormError('Sisi Terpendek Foto minimal 1 px.');
      return;
    }
    if (parsed.min_product_rating < 0 || parsed.min_product_rating > 5) {
      setFormError('Rating Produk Minimum harus di antara 0 sampai 5.');
      return;
    }
    if (parsed.min_shop_rating < 0 || parsed.min_shop_rating > 5) {
      setFormError('Rating Toko Minimum harus di antara 0 sampai 5.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const forbidden_keywords = forbiddenText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await onSave({
        min_commission_pct: parsed.min_commission_pct,
        require_commission_xtra: requireXtra,
        min_sold_total: Math.max(0, Math.round(parsed.min_sold_total)),
        min_product_rating: parsed.min_product_rating,
        min_shop_rating: parsed.min_shop_rating,
        min_review_count: Math.max(0, Math.round(parsed.min_review_count)),
        min_photo_short_side: Math.max(1, Math.round(parsed.min_photo_short_side)),
        min_photo_quality: parsed.min_photo_quality,
        bayesian_m: parsed.bayesian_m,
        bayesian_c: parsed.bayesian_c,
        weight_velocity: parsed.weight_velocity,
        weight_sold: parsed.weight_sold,
        weight_trust: parsed.weight_trust,
        weight_commission: parsed.weight_commission,
        forbidden_keywords,
      });
      setDirty(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan pengaturan Auto-Pick.',
      );
    } finally {
      setSaving(false);
    }
  };

  const weightSum =
    (parseLocaleNum(nums.weight_velocity) || 0) +
    (parseLocaleNum(nums.weight_sold) || 0) +
    (parseLocaleNum(nums.weight_trust) || 0) +
    (parseLocaleNum(nums.weight_commission) || 0);

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Konfigurasi Auto-Pick Toko &amp; Foto
              </h2>
              {dirty && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                  Belum disimpan
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Perubahan aman dari auto-refresh sampai kamu menekan{' '}
              <strong>Simpan Pengaturan</strong>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {dirty && config && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setNums(configToNumericDraft(config));
                  setRequireXtra(config.require_commission_xtra ?? true);
                  setForbiddenText(config.forbidden_keywords.join(', '));
                  setDirty(false);
                  setFormError(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? <Spinner className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          </div>
        </div>

        {formError && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {formError}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <NumberField
            label="Komisi Minimum (%)"
            value={nums.min_commission_pct}
            step="0.5"
            onChange={(v) => updateField('min_commission_pct', v)}
          />
          <NumberField
            label="Terjual Minimum (total/30hr)"
            value={nums.min_sold_total}
            step="10"
            onChange={(v) => updateField('min_sold_total', v)}
          />
          <label className="flex cursor-pointer items-center gap-2.5 self-end rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-800">
            <input
              type="checkbox"
              checked={requireXtra}
              onChange={(e) => {
                setDirty(true);
                setRequireXtra(e.target.checked);
              }}
              className="h-4 w-4 rounded accent-slate-900"
            />
            <span>Wajib label KOMISI XTRA</span>
          </label>
          <NumberField
            label="Rating Produk Minimum"
            value={nums.min_product_rating}
            step="0.05"
            onChange={(v) => updateField('min_product_rating', v)}
          />
          <NumberField
            label="Rating Toko Minimum"
            value={nums.min_shop_rating}
            step="0.05"
            onChange={(v) => updateField('min_shop_rating', v)}
          />
          <NumberField
            label="Ulasan Minimum"
            value={nums.min_review_count}
            step="1"
            onChange={(v) => updateField('min_review_count', v)}
          />
          <NumberField
            label="Sisi Foto Minimum (px)"
            value={nums.min_photo_short_side}
            step="50"
            onChange={(v) => updateField('min_photo_short_side', v)}
          />
          <NumberField
            label="Skor Kebersihan Foto Min (0–10)"
            value={nums.min_photo_quality}
            step="0.5"
            onChange={(v) => updateField('min_photo_quality', v)}
          />
          <NumberField
            label="Bayesian m (ambang ulasan)"
            value={nums.bayesian_m}
            step="5"
            onChange={(v) => updateField('bayesian_m', v)}
          />
          <NumberField
            label="Bayesian C (rating rata-rata)"
            value={nums.bayesian_c}
            step="0.05"
            onChange={(v) => updateField('bayesian_c', v)}
          />
        </div>

        <div className="mt-5 border-t border-slate-200 pt-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Bobot Skor Toko
            </h3>
            <span
              className={`text-xs font-semibold ${
                Math.abs(weightSum - 1) < 0.01 ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              Total bobot: {(weightSum * 100).toFixed(0)}%
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <NumberField
              label="Paling Laju (Velocity)"
              value={nums.weight_velocity}
              step="0.05"
              onChange={(v) => updateField('weight_velocity', v)}
            />
            <NumberField
              label="Paling Laris (Sold)"
              value={nums.weight_sold}
              step="0.05"
              onChange={(v) => updateField('weight_sold', v)}
            />
            <NumberField
              label="Rating & Reputasi (Trust)"
              value={nums.weight_trust}
              step="0.05"
              onChange={(v) => updateField('weight_trust', v)}
            />
            <NumberField
              label="Komisi"
              value={nums.weight_commission}
              step="0.05"
              onChange={(v) => updateField('weight_commission', v)}
            />
          </div>
        </div>

        <div className="mt-5 border-t border-slate-200 pt-4">
          <label className="mb-1.5 block text-xs font-semibold text-slate-700">
            Kata / Kategori Terlarang (pisahkan dengan koma)
          </label>
          <textarea
            rows={2}
            value={forbiddenText}
            onChange={(e) => {
              setDirty(true);
              setForbiddenText(e.target.value);
            }}
            placeholder="replika, kw, palsu, counterfeit, obat keras"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-900"
          />
        </div>
      </Card>
    </form>
  );
}

function NumberField({
  label,
  value,
  step,
  onChange,
}: {
  label: string;
  value: string;
  step: string;
  onChange: (val: string) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-700">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        data-step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900"
      />
    </label>
  );
}
