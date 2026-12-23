/**
 * RIWAYAT LINTAS FASYANKES DARI SATUSEHAT (N3-17) — baca-saja.
 *
 * Pencarian per resource memakai parameter pasien standar FHIR R4 yang juga dipakai SATUSEHAT
 * (Encounter/Condition/MedicationRequest/MedicationStatement/Composition `subject`,
 * AllergyIntolerance/Immunization `patient`) dengan nilai ID IHS pasien (`pasien.ihs_number`).
 *
 * ASUMSI & BATASAN (dicatat juga di laporan):
 *  - Cakupan data yang dikembalikan SATUSEHAT (hanya data kiriman organisasi sendiri atau seluruh
 *    fasyankes) ditentukan hak akses kredensial RS di SATUSEHAT Platform, BUKAN oleh SIMRS. Panel
 *    menandai entri yang ID-nya tercatat di satusehat_resource sebagai "dikirim RS ini"; lainnya
 *    "fasyankes lain / tidak diketahui".
 *  - Hanya halaman pertama hasil pencarian yang dibaca (dibatasi `maks_entri`); bila server memberi
 *    tautan `next`, panel menandai hasil terpotong.
 *  - Isi resource TIDAK disimpan di database SIMRS (hanya jumlah per resource di log akses).
 *  - Narasi XHTML dari fasyankes lain dikonversi ke teks polos (tanpa HTML) sebelum dikirim ke browser.
 */
import { query } from '../../db/pool.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';
import { RESOURCE_RIWAYAT } from './konfigurasi.js';

const cod = (cc) => {
  const c = cc?.coding?.find((x) => x?.code) ?? cc?.coding?.[0] ?? null;
  return c ? { system: c.system ?? null, code: c.code ?? null, display: c.display ?? null } : null;
};
const teksKode = (cc) => cc?.text ?? cod(cc)?.display ?? cod(cc)?.code ?? null;
const ref = (r) => (r ? { reference: r.reference ?? null, display: r.display ?? null } : null);
const potong = (s, n = 500) => (s == null ? null : String(s).slice(0, n));

/** XHTML/HTML → teks polos (tanpa tag, entitas dasar didekode, spasi dirapikan). */
export function teksPolos(html, maks = 2000) {
  if (!html) return null;
  const t = String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
  return t ? t.slice(0, maks) : null;
}

/** Nama obat dari medicationCodeableConcept atau Medication "contained" (#id). */
function namaObat(r) {
  if (r.medicationCodeableConcept) return { teks: teksKode(r.medicationCodeableConcept), kode: cod(r.medicationCodeableConcept) };
  const id = String(r.medicationReference?.reference ?? '');
  if (id.startsWith('#')) {
    const m = (r.contained ?? []).find((c) => c?.resourceType === 'Medication' && `#${c.id}` === id);
    if (m) return { teks: teksKode(m.code) ?? r.medicationReference.display ?? null, kode: cod(m.code) };
  }
  return { teks: r.medicationReference?.display ?? null, kode: null };
}

/**
 * Ringkas satu resource FHIR → baris panel (fungsi MURNI).
 * @returns {{ resourceType:string, id:string, tanggal:string|null, judul:string|null, kode:object|null, status:string|null, rincian:object, encounter:string|null }}
 */
export function ringkasResource(r) {
  const dasar = { resourceType: r.resourceType, id: String(r.id ?? ''), encounter: r.encounter?.reference ?? r.context?.reference ?? null };
  switch (r.resourceType) {
    case 'Encounter':
      return {
        ...dasar,
        tanggal: r.period?.start ?? null,
        judul: [r.class?.display ?? r.class?.code, r.serviceType ? teksKode(r.serviceType) : null].filter(Boolean).join(' · ') || 'Kunjungan',
        kode: r.class ? { system: r.class.system ?? null, code: r.class.code ?? null, display: r.class.display ?? null } : null,
        status: r.status ?? null,
        rincian: {
          selesai: r.period?.end ?? null,
          penyedia: ref(r.serviceProvider),
          lokasi: (r.location ?? []).map((l) => l?.location?.display).filter(Boolean).slice(0, 3),
          jumlah_diagnosis: Array.isArray(r.diagnosis) ? r.diagnosis.length : 0,
        },
      };
    case 'Condition':
      return {
        ...dasar,
        tanggal: r.recordedDate ?? r.onsetDateTime ?? r.meta?.lastUpdated ?? null,
        judul: teksKode(r.code),
        kode: cod(r.code),
        status: cod(r.clinicalStatus)?.code ?? null,
        rincian: { kategori: (r.category ?? []).map((c) => cod(c)?.code).filter(Boolean), verifikasi: cod(r.verificationStatus)?.code ?? null },
      };
    case 'AllergyIntolerance':
      return {
        ...dasar,
        tanggal: r.recordedDate ?? r.onsetDateTime ?? r.meta?.lastUpdated ?? null,
        judul: teksKode(r.code),
        kode: cod(r.code),
        status: cod(r.clinicalStatus)?.code ?? null,
        rincian: {
          kategori: r.category ?? [],
          kekritisan: r.criticality ?? null,
          reaksi: (r.reaction ?? []).flatMap((x) => (x?.manifestation ?? []).map(teksKode)).filter(Boolean).slice(0, 5),
        },
      };
    case 'MedicationRequest': {
      const o = namaObat(r);
      return {
        ...dasar,
        tanggal: r.authoredOn ?? r.meta?.lastUpdated ?? null,
        judul: o.teks,
        kode: o.kode,
        status: r.status ?? null,
        rincian: { aturan_pakai: potong((r.dosageInstruction ?? []).map((d) => d?.text).filter(Boolean).join('; '), 300), peresep: ref(r.requester) },
      };
    }
    case 'MedicationStatement': {
      const o = namaObat(r);
      return {
        ...dasar,
        tanggal: r.effectiveDateTime ?? r.effectivePeriod?.start ?? r.dateAsserted ?? r.meta?.lastUpdated ?? null,
        judul: o.teks,
        kode: o.kode,
        status: r.status ?? null,
        rincian: { aturan_pakai: potong((r.dosage ?? []).map((d) => d?.text).filter(Boolean).join('; '), 300) },
      };
    }
    case 'Immunization':
      return {
        ...dasar,
        tanggal: r.occurrenceDateTime ?? r.recorded ?? null,
        judul: teksKode(r.vaccineCode),
        kode: cod(r.vaccineCode),
        status: r.status ?? null,
        rincian: { dosis_ke: r.protocolApplied?.[0]?.doseNumberPositiveInt ?? r.protocolApplied?.[0]?.doseNumberString ?? null, lokasi: ref(r.location), lot: r.lotNumber ?? null },
      };
    case 'Composition':
      return {
        ...dasar,
        tanggal: r.date ?? null,
        judul: r.title ?? teksKode(r.type),
        kode: cod(r.type),
        status: r.status ?? null,
        rincian: {
          penulis: (r.author ?? []).map((a) => a?.display).filter(Boolean).slice(0, 3),
          pemegang: ref(r.custodian),
          bagian: (r.section ?? []).slice(0, 15).map((s) => ({ judul: s?.title ?? teksKode(s?.code), teks: teksPolos(s?.text?.div, 1500) })),
        },
      };
    default:
      return { ...dasar, tanggal: r.meta?.lastUpdated ?? null, judul: r.resourceType, kode: null, status: r.status ?? null, rincian: {} };
  }
}

/** Ambil satu jenis resource (halaman pertama) → { entri, total, terpotong }. */
async function cariResource(cfg, tipe, ihs, maks, penggunaId) {
  const p = RESOURCE_RIWAYAT[tipe].param;
  const bundle = await fhirRequest('GET', `/${tipe}?${p}=${encodeURIComponent(ihs)}`, undefined, { cfg, penggunaId });
  const semua = (bundle?.entry ?? []).map((e) => e?.resource).filter((x) => x?.resourceType === tipe && x.id);
  // SATUSEHAT mengganti entri yang tidak boleh dibaca dengan OperationOutcome "suppressed" (consent/privasi) —
  // dihitung agar panel tidak menampilkan "total 71" tanpa penjelasan.
  const disembunyikan = (bundle?.entry ?? []).filter((e) => e?.resource?.resourceType === 'OperationOutcome' && (e.resource.issue ?? []).some((i) => i?.code === 'suppressed')).length;
  const entri = semua.slice(0, maks).map(ringkasResource).sort((a, b) => String(b.tanggal ?? '').localeCompare(String(a.tanggal ?? '')));
  const adaNext = (bundle?.link ?? []).some((l) => l?.relation === 'next');
  return { entri, total: Number.isFinite(Number(bundle?.total)) ? Number(bundle.total) : semua.length, terpotong: adaNext || semua.length > maks, disembunyikan };
}

/** Tandai entri yang ID-nya dikirim RS ini (satusehat_resource). Mutasi in-place. */
async function tandaiLokal(hasil) {
  const pasangan = [];
  for (const [tipe, h] of Object.entries(hasil)) for (const e of h.entri ?? []) pasangan.push([tipe, e.id]);
  const lokal = new Set();
  for (let i = 0; i < pasangan.length; i += 500) {
    const bag = pasangan.slice(i, i + 500);
    const rows = await query(
      `SELECT resource_type, resource_id FROM satusehat_resource WHERE ${bag.map(() => '(resource_type = ? AND resource_id = ?)').join(' OR ')}`,
      bag.flat(),
    );
    for (const r of rows) lokal.add(`${r.resource_type}/${r.resource_id}`);
  }
  for (const [tipe, h] of Object.entries(hasil)) for (const e of h.entri ?? []) e.sumber = lokal.has(`${tipe}/${e.id}`) ? 'RS_INI' : 'FASYANKES_LAIN';
}

/**
 * Baca riwayat pasien untuk daftar resource. Galat per resource tidak menggagalkan resource lain.
 * @returns {Promise<{ hasil: Record<string, {entri:any[], total:number, terpotong:boolean} | {galat:string}>, status:'BERHASIL'|'SEBAGIAN'|'GAGAL' }>}
 */
export async function bacaRiwayat(cfg, { ihs, resource, maks, penggunaId }) {
  const hasil = {};
  const jalan = await Promise.allSettled(resource.map((t) => cariResource(cfg, t, ihs, maks, penggunaId)));
  jalan.forEach((j, i) => {
    hasil[resource[i]] = j.status === 'fulfilled' ? j.value : { galat: potong(j.reason?.message ?? 'Gagal membaca', 300), entri: [] };
  });
  await tandaiLokal(hasil);
  const gagal = Object.values(hasil).filter((h) => h.galat).length;
  return { hasil, status: gagal === 0 ? 'BERHASIL' : gagal === resource.length ? 'GAGAL' : 'SEBAGIAN' };
}
