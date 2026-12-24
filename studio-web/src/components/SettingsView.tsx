import { useState, useEffect, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import type { AutoPickConfig } from '../types';
import { Card, Spinner } from './Badge';

export function SettingsView({
  config,
  onSave,
}: {
  config: AutoPickConfig | null;
  onSave: (cfg: AutoPickConfig) => Promise<void>;
}) {
  const [draft, setDraft] = useState<AutoPickConfig | null>(config);
  const [forbiddenText, setForbiddenText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (config) {
      setDraft(config);
      setForbiddenText(config.forbidden_keywords.join(', '));
    }
  }, [config]);

  if (!draft) {
    return (
      <Card className="p-6 text-center text-sm text-slate-500">
        Memuat konfigurasi Auto-Pick...
      </Card>
    );
  }

  const updateNum = (field: keyof AutoPickConfig, val: string) => {
    const n = Number(val);
    if (Number.isNaN(n)) return;
    setDraft((prev) => (prev ? { ...prev, [field]: n } : prev));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const forbidden_keywords = forbiddenText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await onSave({ ...draft, forbidden_keywords });
    } finally {
      setSaving(false);
    }
  };

  const weightSum =
    draft.weight_velocity +
    draft.weight_sold +
    draft.weight_trust +
    draft.weight_commission;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Konfigurasi Auto-Pick Toko &amp; Foto
            </h2>
            <p className="text-xs text-slate-500">
              Perubahan langsung dipakai backend <code>studio-api</code> saat menghitung
              skor kandidat berikutnya.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {saving ? <Spinner className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <NumberField
            label="Komisi Minimum (%)"
            value={draft.min_commission_pct}
            step="0.5"
            onChange={(v) => updateNum('min_commission_pct', v)}
          />
          <NumberField
            label="Terjual Minimum (total/30hr)"
            value={draft.min_sold_total ?? 100}
            step="10"
            onChange={(v) => updateNum('min_sold_total', v)}
          />
          <label className="flex items-center gap-2.5 self-end rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-800">
            <input
              type="checkbox"
              checked={draft.require_commission_xtra ?? true}
              onChange={(e) =>
                setDraft((prev) =>
                  prev ? { ...prev, require_commission_xtra: e.target.checked } : prev,
                )
              }
              className="h-4 w-4 rounded accent-slate-900"
            />
            <span>Wajib label KOMISI XTRA</span>
          </label>
          <NumberField
            label="Rating Produk Minimum"
            value={draft.min_product_rating}
            step="0.05"
            onChange={(v) => updateNum('min_product_rating', v)}
          />
          <NumberField
            label="Rating Toko Minimum"
            value={draft.min_shop_rating}
            step="0.05"
            onChange={(v) => updateNum('min_shop_rating', v)}
          />
          <NumberField
            label="Ulasan Minimum"
            value={draft.min_review_count}
            step="1"
            onChange={(v) => updateNum('min_review_count', v)}
          />
          <NumberField
            label="Sisi Foto Minimum (px)"
            value={draft.min_photo_short_side}
            step="50"
            onChange={(v) => updateNum('min_photo_short_side', v)}
          />
          <NumberField
            label="Skor Kebersihan Foto Min (0–10)"
            value={draft.min_photo_quality}
            step="0.5"
            onChange={(v) => updateNum('min_photo_quality', v)}
          />
          <NumberField
            label="Bayesian m (ambang ulasan)"
            value={draft.bayesian_m}
            step="5"
            onChange={(v) => updateNum('bayesian_m', v)}
          />
          <NumberField
            label="Bayesian C (rating rata-rata)"
            value={draft.bayesian_c}
            step="0.05"
            onChange={(v) => updateNum('bayesian_c', v)}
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
              value={draft.weight_velocity}
              step="0.05"
              onChange={(v) => updateNum('weight_velocity', v)}
            />
            <NumberField
              label="Paling Laris (Sold)"
              value={draft.weight_sold}
              step="0.05"
              onChange={(v) => updateNum('weight_sold', v)}
            />
            <NumberField
              label="Rating & Reputasi (Trust)"
              value={draft.weight_trust}
              step="0.05"
              onChange={(v) => updateNum('weight_trust', v)}
            />
            <NumberField
              label="Komisi"
              value={draft.weight_commission}
              step="0.05"
              onChange={(v) => updateNum('weight_commission', v)}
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
            onChange={(e) => setForbiddenText(e.target.value)}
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
  value: number;
  step: string;
  onChange: (val: string) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-700">{label}</span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900"
      />
    </label>
  );
}
