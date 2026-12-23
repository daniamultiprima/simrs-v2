/**
 * Validasi isian formulir dinamis di SERVER — cermin dari
 * frontend/src/components/forms/dynamic-form.tsx (validateDynamicForm).
 * Frontend boleh dilewati (mis. request langsung via API), jadi aturan wajib
 * & batas angka harus diperiksa ulang di sini.
 *
 * Juga MEMBERSIHKAN data: hanya key yang dikenal template yang disimpan,
 * nilai dibatasi panjangnya, dan skor bagian dihitung ulang di server.
 */
import { z } from 'zod';

const optValue = (o) => (typeof o === 'string' ? o : o?.value);

/** Tipe field yang dikenal renderer (frontend/src/components/forms/dynamic-form.tsx). */
export const TIPE_FIELD = ['text', 'textarea', 'number', 'date', 'time', 'datetime', 'select', 'radio', 'checkbox', 'scale', 'toggle', 'info'];

/**
 * Skema struktur template formulir (form_template.skema) — dipakai saat template dibuat/diubah
 * (Pengaturan → Formulir Asesmen). Template rusak (field tanpa key, key ganda, tipe tak dikenal,
 * pilihan kosong, showIf ke field yang tidak ada) membuat formulir asesmen gagal tampil / data
 * tertimpa, jadi ditolak sejak disimpan.
 */
const opsiSchema = z.union([z.string().min(1).max(200), z.object({ value: z.string().min(1).max(200), label: z.string().min(1).max(300), score: z.number().optional() }).passthrough()]);
const fieldSchema = z
  .object({
    key: z.string().regex(/^(?!_skor_)[A-Za-z0-9_]{1,80}$/, 'Key field: huruf/angka/_ (maks. 80; awalan "_skor_" dipakai sistem)'),
    type: z.enum(TIPE_FIELD, { error: 'Tipe field tidak dikenal' }),
    label: z.string().max(300).optional(),
    options: z.array(opsiSchema).max(100).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .passthrough();
export const skemaFormSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'ID bagian: huruf/angka/_/- (maks. 40)'),
            title: z.string().trim().min(1, 'Judul bagian wajib').max(200),
            fields: z.array(fieldSchema).max(300),
          })
          .passthrough(),
      )
      .min(1, 'Minimal satu bagian')
      .max(60),
  })
  .passthrough()
  .superRefine((sk, ctx) => {
    const keys = new Map();
    const ids = new Set();
    sk.sections.forEach((s, si) => {
      if (ids.has(s.id)) ctx.addIssue({ code: 'custom', path: ['sections', si, 'id'], message: `ID bagian "${s.id}" ganda` });
      ids.add(s.id);
      s.fields.forEach((f, fi) => {
        if (f.type !== 'info' && keys.has(f.key)) ctx.addIssue({ code: 'custom', path: ['sections', si, 'fields', fi, 'key'], message: `Key "${f.key}" ganda` });
        if (f.type !== 'info') keys.set(f.key, f);
        if (['select', 'radio', 'checkbox'].includes(f.type)) {
          const vals = (f.options ?? []).map(optValue);
          if (!vals.length) ctx.addIssue({ code: 'custom', path: ['sections', si, 'fields', fi, 'options'], message: `Field "${f.key}" wajib punya pilihan` });
          if (new Set(vals).size !== vals.length) ctx.addIssue({ code: 'custom', path: ['sections', si, 'fields', fi, 'options'], message: `Pilihan field "${f.key}" ganda` });
        }
        if (f.min !== undefined && f.max !== undefined && f.min > f.max) ctx.addIssue({ code: 'custom', path: ['sections', si, 'fields', fi, 'min'], message: `Min > max pada "${f.key}"` });
      });
    });
    sk.sections.forEach((s, si) =>
      s.fields.forEach((f, fi) => {
        const ref = f.showIf?.field;
        if (ref !== undefined && !keys.has(ref)) ctx.addIssue({ code: 'custom', path: ['sections', si, 'fields', fi, 'showIf'], message: `showIf "${f.key}" merujuk field "${ref}" yang tidak ada` });
      }),
    );
  });
const optScore = (o) => (typeof o === 'string' ? undefined : o?.score);

export function isVisible(field, data) {
  const cond = field.showIf;
  if (!cond) return true;
  const v = data[cond.field];
  if (cond.equals !== undefined) return v === cond.equals;
  if (Array.isArray(cond.in)) return Array.isArray(v) ? v.some((x) => cond.in.includes(String(x))) : cond.in.includes(String(v ?? ''));
  if (cond.notEmpty) return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== '';
  return true;
}

function sectionScore(section, data) {
  let total = 0;
  for (const f of section.fields ?? []) {
    if (!f.options || !isVisible(f, data)) continue;
    const v = data[f.key];
    const values = Array.isArray(v) ? v : v === undefined ? [] : [v];
    for (const val of values) {
      const s = optScore(f.options.find((o) => optValue(o) === val));
      if (typeof s === 'number') total += s;
    }
  }
  const range = section.score?.ranges?.find((r) => total >= r.min && total <= r.max);
  return { total, kategori: range?.label ?? null };
}

/** true bila tanggal/waktu (lokal) tidak melebihi sekarang (+10 menit toleransi jam perangkat). */
export function tidakMasaDepan(s, type) {
  if (type === 'date') {
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    return s.slice(0, 10) <= today;
  }
  const t = Date.parse(s.replace(' ', 'T'));
  return Number.isNaN(t) || t <= Date.now() + 10 * 60_000;
}

const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * @param {{ sections: any[] }} skema
 * @param {Record<string, unknown>} raw
 * @returns {{ errors: Record<string,string>, data: Record<string, unknown> }}
 */
export function validateAsesmen(skema, raw) {
  const errors = {};
  const data = {};
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  for (const section of skema?.sections ?? []) {
    for (const f of section.fields ?? []) {
      if (f.type === 'info') continue;
      let v = input[f.key];
      if (!isVisible(f, input)) continue; // field tersembunyi tidak disimpan

      // Normalisasi per tipe
      if (f.type === 'checkbox') {
        v = Array.isArray(v) ? v.map(String).slice(0, 50) : isEmpty(v) ? [] : [String(v)];
        const allowed = (f.options ?? []).map(optValue);
        if (allowed.length && v.some((x) => !allowed.includes(x))) errors[f.key] = 'Pilihan tidak valid';
      } else if (f.type === 'number' || f.type === 'scale') {
        if (!isEmpty(v)) {
          const n = Number(v);
          if (Number.isNaN(n)) errors[f.key] = 'Harus berupa angka';
          else if (f.min !== undefined && n < f.min) errors[f.key] = `Minimal ${f.min}`;
          else if (f.max !== undefined && n > f.max) errors[f.key] = `Maksimal ${f.max}`;
          v = n;
        }
      } else if (f.type === 'toggle') {
        if (!isEmpty(v)) v = v === true || v === 'true' || v === 1;
      } else if (f.type === 'radio' || f.type === 'select') {
        if (!isEmpty(v)) {
          v = String(v);
          const allowed = (f.options ?? []).map(optValue);
          if (allowed.length && !allowed.includes(v)) errors[f.key] = 'Pilihan tidak valid';
        }
      } else if (!isEmpty(v)) {
        v = String(v).slice(0, f.type === 'textarea' ? 10000 : 500);
      }

      if (!isEmpty(v) && f.pattern && (f.type === 'text' || f.type === 'textarea')) {
        try {
          if (!new RegExp(f.pattern).test(String(v))) errors[f.key] = f.patternMessage ?? 'Format tidak valid';
        } catch {
          /* pola template tidak valid — abaikan */
        }
      }
      if (!isEmpty(v) && f.notFuture && (f.type === 'date' || f.type === 'datetime') && tidakMasaDepan(String(v), f.type) === false) {
        errors[f.key] = f.type === 'date' ? 'Tanggal tidak boleh melebihi hari ini' : 'Waktu tidak boleh melebihi sekarang';
      }
      if (f.required && isEmpty(v)) errors[f.key] = `${f.label ?? f.key} wajib diisi`;
      if (!isEmpty(v)) data[f.key] = v;
    }
    if (section.score) data[`_skor_${section.id}`] = sectionScore(section, data);
  }
  return { errors, data };
}
