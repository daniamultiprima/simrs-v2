/**
 * BUILDER FHIR `Immunization` (SATUSEHAT) — fungsi murni, diuji di tests/imunisasi.test.js.
 *
 * Mengikuti contoh Playbook SATUSEHAT use case Imunisasi: vaccineCode KFA, patient,
 * encounter (wajib), occurrenceDateTime, recorded, primarySource, lotNumber, route
 * (sistem http://www.whocc.no/atc, kode inj.intramuscular/inj.subcutaneous/...),
 * doseQuantity (UCUM), performer AP (Administering Provider), reasonCode program/non-
 * program, protocolApplied.doseNumberPositiveInt. Data ini yang dibaca ASIK & SATUSEHAT
 * Mobile. Kode reasonCode & route WAJIB diuji ulang di sandbox sebelum produksi.
 */
import { CS, fhirDate, fhirDateTime } from '../satusehat/fhir.util.js';

export const RUTE = {
  IM: { code: 'inj.intramuscular', display: 'Injection Intramuscular' },
  SC: { code: 'inj.subcutaneous', display: 'Injection Subcutaneous' },
  ID: { code: 'inj.intradermal', display: 'Injection Intradermal' },
  ORAL: { code: 'O', display: 'Oral' },
  IN: { code: 'N', display: 'Nasal' },
};
export const SYS_ALASAN = 'http://terminology.kemkes.go.id/CodeSystem/immunization-reason';

/** Prasyarat yang belum terpenuhi (pesan Bahasa Indonesia). */
export function prasyaratImunisasi(d) {
  const kurang = [];
  if (!d.ihs_pasien) kurang.push('IHS Number pasien belum ada (sinkronkan pasien ke SATUSEHAT)');
  if (!d.kfa_kode) kurang.push(`Kode KFA vaksin ${d.vaksin_nama ?? ''} belum diisi di master vaksin`.trim());
  if (!d.kunjungan_id) kurang.push('Pemberian tidak terkait kunjungan — Immunization wajib merujuk Encounter; input di ASIK lalu tandai "dilaporkan manual"');
  else if (!d.encounter_id) kurang.push('Encounter kunjungan belum terkirim ke SATUSEHAT');
  if (!d.no_batch) kurang.push('Nomor batch vaksin wajib');
  // expirationDate WAJIB di SATUSEHAT (RuleNumber 10307, uji sandbox 26-11-2026).
  if (!d.kedaluwarsa) kurang.push('Tanggal kedaluwarsa vaksin wajib (diminta SATUSEHAT)');
  return kurang;
}

/**
 * @param {object} d  baris imunisasi + join (ihs_pasien, pasien_nama, kfa_kode, vaksin_nama,
 *                    encounter_id, ihs_nakes, nakes_nama, program, dosis_ke, waktu, ...)
 * @param {{ orgId?:string }} [ctx]
 */
export function buildImmunization(d, ctx = {}) {
  const r = RUTE[d.rute] ?? RUTE.IM;
  const res = {
    resourceType: 'Immunization',
    status: 'completed',
    vaccineCode: { coding: [{ system: CS.kfa, code: String(d.kfa_kode), display: d.vaksin_nama }] },
    patient: { reference: `Patient/${d.ihs_pasien}`, display: d.pasien_nama },
    encounter: { reference: `Encounter/${d.encounter_id}` },
    occurrenceDateTime: fhirDateTime(d.waktu),
    recorded: fhirDateTime(d.created_at ?? d.waktu),
    primarySource: true,
    lotNumber: String(d.no_batch),
    route: { coding: [{ system: CS.atcRoute, code: r.code, display: r.display }] },
    reasonCode: [
      { coding: [{ system: SYS_ALASAN, code: d.program ? 'IM-Program' : 'IM-NonProgram', display: d.program ? 'Imunisasi Program' : 'Imunisasi Pilihan' }] },
    ],
    protocolApplied: [{ doseNumberPositiveInt: Number(d.dosis_ke) || 1 }],
  };
  if (d.kedaluwarsa) res.expirationDate = fhirDate(d.kedaluwarsa);
  if (d.dosis_ml != null && d.dosis_ml !== '') res.doseQuantity = { value: Number(d.dosis_ml), unit: 'mL', system: CS.ucum, code: 'mL' };
  if (d.lokasi_suntik) res.site = { text: String(d.lokasi_suntik) };
  if (d.ihs_nakes) {
    res.performer = [
      {
        function: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0443', code: 'AP', display: 'Administering Provider' }] },
        actor: { reference: `Practitioner/${d.ihs_nakes}`, display: d.nakes_nama },
      },
    ];
  }
  if (d.location_id) res.location = { reference: `Location/${d.location_id}` };
  if (ctx.orgId) res.identifier = [{ system: `http://sys-ids.kemkes.go.id/immunization/${ctx.orgId}`, use: 'official', value: String(d.id) }];
  return res;
}

/** Validasi dosis & kedaluwarsa saat pencatatan (fungsi murni). */
export function cekPemberian({ dosisKe, dosisMaks, waktu, kedaluwarsa }) {
  if (dosisKe < 1 || dosisKe > dosisMaks) return `Dosis ke-${dosisKe} di luar seri vaksin (maks ${dosisMaks})`;
  if (kedaluwarsa && String(kedaluwarsa).slice(0, 10) < String(waktu).slice(0, 10)) return 'Vaksin sudah kedaluwarsa pada tanggal pemberian — jangan diberikan';
  return null;
}
