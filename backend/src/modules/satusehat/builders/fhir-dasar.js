/**
 * PEMBANTU BERSAMA untuk builder resource SATUSEHAT di folder `builders/` (fungsi MURNI).
 *
 * Builder use case baru (imaging, klinis lanjutan rawat inap, dan paket berikutnya) memakai
 * pembantu di sini — bukan mengimpor `bundle.builder.js` — agar tidak terjadi impor melingkar
 * (bundle.builder.js mendaftarkan fase dari folder ini). Perilakunya identik dengan pembantu
 * internal bundle.builder.js:
 *   - collector(ctx).add(entitas, id, resource) → lewati resource yang SUDAH terkirim
 *     (idempoten lewat ctx.sent / ctx.sentIds), kembalikan referensi urn:uuid atau ID lama.
 *   - clean() membuang null/undefined (FHIR JSON melarang null).
 *   - prasyarat pasien/Organization/Encounter dengan pesan yang dapat ditindaklanjuti petugas.
 */
import { uuid } from '../fhir.util.js';

export const ref = (type, id, display) => ({ reference: `${type}/${id}`, ...(display ? { display } : {}) });
export const kunci = (entitas, id, type) => `${entitas}:${id}:${type}`;

/** Hapus kunci bernilai undefined/null secara rekursif. */
export function clean(obj) {
  if (Array.isArray(obj)) return obj.map(clean);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null) out[k] = clean(v);
    return out;
  }
  return obj;
}

export const bundleOf = (entries) => ({ resourceType: 'Bundle', type: 'transaction', entry: entries });

/** Pengumpul entry bundle transaksi + meta (untuk menyimpan ID hasil kiriman). */
export function collector(ctx) {
  const entries = [];
  const meta = [];
  return {
    entries,
    meta,
    add(entitas, entitasId, resource) {
      const k = kunci(entitas, entitasId, resource.resourceType);
      if (ctx.sent?.has(k)) return { reference: `${resource.resourceType}/${ctx.sentIds?.get(k) ?? ''}`, skipped: true };
      const fullUrl = `urn:uuid:${uuid()}`;
      entries.push({ fullUrl, resource, request: { method: 'POST', url: resource.resourceType } });
      meta.push({ entitas, entitas_id: entitasId, resourceType: resource.resourceType, fullUrl });
      return { reference: fullUrl };
    },
  };
}

/** Pesan prasyarat IHS pasien — memakai alasan spesifik (WNA / tanpa identitas / bayi) bila tersedia. */
export const pesanTanpaIhs = (pasien) =>
  pasien?.alasan_tanpa_ihs || `Pasien ${pasien?.nama ?? ''} belum memiliki IHS Number (sinkronkan dari NIK di menu Pasien)`;

/** Prasyarat umum: Organization ID & IHS pasien. */
export function prasyaratDasar(data, ctx, missing) {
  if (!ctx.orgId) missing.push('Organization ID SATUSEHAT belum diisi (Konsol Sistem → Integrasi)');
  if (!data.pasien?.ihs) missing.push(pesanTanpaIhs(data.pasien));
}

export function refEncounter(ctx, missing) {
  if (!ctx.encounterId) {
    missing.push('Encounter kunjungan belum terkirim (fase INTI/ENCOUNTER harus berhasil dulu)');
    return null;
  }
  return ref('Encounter', ctx.encounterId);
}

export const refPasien = (data) => ref('Patient', data.pasien.ihs, data.pasien.nama);
export const refNakes = (p) => (p?.ihs ? ref('Practitioner', p.ihs, p.nama) : null);

/** Referensi Condition diagnosis yang SUDAH terkirim (PRIMER dulu). */
export function refDiagnosisTerkirim(data, sentIds) {
  const urut = [...(data.diagnosa ?? [])].sort((a, b) => (a.tipe === 'PRIMER' ? -1 : b.tipe === 'PRIMER' ? 1 : a.id - b.id));
  const out = [];
  for (const d of urut) {
    const id = sentIds?.get(kunci('diagnosa', d.id, 'Condition'));
    if (id) out.push({ reference: `Condition/${id}`, display: `${d.kode} ${d.nama}` });
  }
  return out;
}
