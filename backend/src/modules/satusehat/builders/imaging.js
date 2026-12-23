/**
 * BUILDER IMAGING SATUSEHAT (N1-04) — fungsi MURNI, diuji di tests/satusehat-imaging.test.js.
 *
 * Alur resmi (https://satusehat.kemkes.go.id/platform/docs/id/dicom-system/architecture/ &
 * .../dicom-router/, dicek 2026-11-17):
 *   1. SIMRS membuat order + Accession Number (ACSN), menyimpan order ke MWL (bila ada) dan PADA
 *      SAAT YANG SAMA mengirim ServiceRequest ber-ACSN ke SATUSEHAT.
 *   2. Modalitas memotret pasien → C-STORE → DICOM Router membaca ACSN (0008,0050), mencocokkan
 *      ServiceRequest ber-ACSN di SATUSEHAT, lalu POST ImagingStudy (basedOn ServiceRequest).
 *   Jadi ServiceRequest WAJIB sudah ada sebelum citra dikirim (sebelum pemeriksaan), bukan
 *   setelah hasil divalidasi.
 *
 * Struktur ServiceRequest radiologi — Playbook Rawat Inap v6.0 Tabel 12 (dan RJ/IGD):
 *   identifier[0] system http://sys-ids.kemkes.go.id/servicerequest/{org} = nomor permintaan
 *   identifier[1] type v2-0203#ACSN, system http://sys-ids.kemkes.go.id/acsn/{org} = ACSN
 *   category SNOMED 363679005 Imaging, code LOINC pemeriksaan, status/intent, subject,
 *   encounter, occurrenceDateTime (wajib), requester.
 * Catatan: halaman resource ImagingStudy menulis system "…/accessionno/{org}" di tabel tetapi
 * "…/acsn/{org}" di contoh JSON; Playbook RI v6.0 & contoh resmi memakai "acsn" → dipakai "acsn".
 *
 * ACSN: unik per fasyankes (halaman DICOM Router), dibatasi 16 karakter ASCII tanpa "\" karena
 * Accession Number DICOM (0008,0050) ber-VR SH (PS3.5 §6.2) dan OBR-18 HL7.
 */
import { CS, SYS, fhirDateTime } from '../fhir.util.js';
import { clean, ref, refNakes, refPasien, pesanTanpaIhs } from './fhir-dasar.js';

export const ACSN_MAKS = 16;
const RE_ACSN = /^[\x21-\x5B\x5D-\x7E]{1,16}$/; // ASCII cetak tanpa spasi & tanpa "\"

/**
 * ACSN deterministik & unik dari ID item order (ID unik di DB) + tanggal order:
 *   "R" + YYMMDD + ID (minimal 7 digit)  → mis. R261117 0000123 = "R2611170000123" (14 karakter)
 *   ID ≥ 10^9 → "X" + YYMMDD + base36(ID) (tetap ≤ 16 karakter, tidak pernah bentrok dengan pola "R").
 * @param {number} itemId
 * @param {string} tanggal "YYYY-MM-DD"
 */
export function buatAcsn(itemId, tanggal) {
  const id = Number(itemId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('ID item order tidak valid untuk ACSN');
  const m = String(tanggal ?? '').match(/^\d{2}(\d{2})-(\d{2})-(\d{2})/);
  if (!m) throw new Error('Tanggal order tidak valid untuk ACSN');
  const ymd = `${m[1]}${m[2]}${m[3]}`;
  const acsn = id < 1e9 ? `R${ymd}${String(id).padStart(7, '0')}` : `X${ymd}${id.toString(36).toUpperCase()}`;
  if (!acsnValid(acsn)) throw new Error('ACSN melebihi 16 karakter');
  return acsn;
}

/** Validasi format ACSN (VR SH: ≤ 16 karakter, ASCII cetak, tanpa "\"). */
export const acsnValid = (s) => RE_ACSN.test(String(s ?? ''));

/** Nomor permintaan (identifier servicerequest) — sama dengan fase RADIOLOGI bundle.builder.js. */
export const nomorPermintaan = (noOrder, itemId) => `${noOrder}-${itemId}`;

/**
 * Prasyarat ServiceRequest radiologi.
 * @param {{ pasien:{ihs?:string,nama?:string,alasan_tanpa_ihs?:string}, order:object, item:object }} d
 * @param {{ orgId?:string, encounterId?:string }} ctx
 */
export function prasyaratSrRadiologi(d, ctx) {
  const missing = [];
  if (!ctx.orgId) missing.push('Organization ID SATUSEHAT belum diisi (Konsol Sistem → Integrasi)');
  if (!d.pasien?.ihs) missing.push(pesanTanpaIhs(d.pasien));
  if (!d.item?.acsn || !acsnValid(d.item.acsn)) missing.push('ACSN item radiologi belum dibuat / tidak valid');
  if (!d.item?.loinc) missing.push(`Layanan "${d.item?.layanan_nama ?? '-'}" belum punya kode LOINC (SATUSEHAT → Mapping → Layanan)`);
  if (!ctx.encounterId) missing.push('Encounter kunjungan belum terkirim ke SATUSEHAT (lengkapi IHS pasien/DPJP & Location unit)');
  if (!refNakes(d.order?.dokter) && !refNakes(d.dpjp)) missing.push('Dokter pengirim/DPJP belum memiliki IHS Practitioner (requester ServiceRequest)');
  return missing;
}

/**
 * ServiceRequest radiologi ber-ACSN (dikirim saat order diterima, SEBELUM pemeriksaan).
 * @param {{ pasien, dpjp, order:{no_order,prioritas,waktu_order,diagnosa_klinis,dokter}, item:{id,acsn,loinc,layanan_nama} }} d
 * @param {{ orgId:string, encounterId:string }} ctx
 * @param {{ status?: 'active'|'revoked'|'completed' }} [opt]
 */
export function buildSrRadiologi(d, ctx, opt = {}) {
  const { order: o, item: it } = d;
  const code = { coding: [{ system: CS.loinc, code: it.loinc, display: it.layanan_nama }], text: it.layanan_nama };
  const requester = refNakes(o.dokter) ?? refNakes(d.dpjp);
  return clean({
    resourceType: 'ServiceRequest',
    identifier: [
      { system: SYS.servicerequest(ctx.orgId), value: nomorPermintaan(o.no_order, it.id) },
      { use: 'usual', type: { coding: [{ system: CS.v2_0203, code: 'ACSN' }] }, system: SYS.acsn(ctx.orgId), value: it.acsn },
    ],
    status: opt.status ?? 'active',
    intent: 'original-order',
    priority: o.prioritas === 'CITO' ? 'stat' : 'routine',
    category: [{ coding: [{ system: CS.snomed, code: '363679005', display: 'Imaging' }] }],
    code,
    subject: refPasien(d),
    encounter: ref('Encounter', ctx.encounterId),
    occurrenceDateTime: fhirDateTime(o.waktu_order),
    authoredOn: fhirDateTime(o.waktu_order),
    requester: requester ?? undefined,
    reasonCode: o.diagnosa_klinis ? [{ text: String(o.diagnosa_klinis).slice(0, 500) }] : undefined,
  });
}

/** Query pencarian ImagingStudy berdasar ACSN (path relatif FHIR base). */
export const pathCariImagingStudy = (orgId, acsn) => `/ImagingStudy?identifier=${encodeURIComponent(`${SYS.acsn(orgId)}|${acsn}`)}`;
/** Query pencarian ServiceRequest berdasar nomor permintaan (cegah ganda setelah timeout). */
export const pathCariSr = (orgId, nomor) => `/ServiceRequest?identifier=${encodeURIComponent(`${SYS.servicerequest(orgId)}|${nomor}`)}`;

/**
 * Ambil ImagingStudy dari searchset (abaikan entry OperationOutcome). Mengembalikan ringkasan
 * { id, started, modalitas[], jumlah_series, jumlah_instance } atau null.
 */
export function ringkasImagingStudy(bundle) {
  const e = (bundle?.entry ?? []).find((x) => x?.resource?.resourceType === 'ImagingStudy' && x.resource.id);
  if (!e) return null;
  const r = e.resource;
  const mod = new Set();
  for (const m of r.modality ?? []) if (m?.code) mod.add(String(m.code));
  for (const s of r.series ?? []) if (s?.modality?.code) mod.add(String(s.modality.code));
  return {
    id: String(r.id),
    started: r.started ?? null,
    modalitas: [...mod],
    jumlah_series: Number(r.numberOfSeries ?? r.series?.length ?? 0) || 0,
    jumlah_instance: Number(r.numberOfInstances ?? 0) || (r.series ?? []).reduce((n, s) => n + (Number(s?.numberOfInstances ?? s?.instance?.length ?? 0) || 0), 0),
  };
}

/**
 * Jadwal pengecekan kedatangan ImagingStudy setelah ServiceRequest terkirim:
 * 15, 30, 60, 120, 240 menit lalu tiap 6 jam; berhenti setelah 14 hari (dianggap tidak datang,
 * tampil sebagai kekurangan di dashboard kepatuhan). Mengembalikan menit ke cek berikut / null.
 */
export function jedaCekMenit(jumlahCek, umurMenit) {
  if (umurMenit > 14 * 24 * 60) return null;
  return Math.min(360, 15 * 2 ** Math.max(0, Number(jumlahCek) || 0));
}
