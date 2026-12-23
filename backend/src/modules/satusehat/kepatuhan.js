/**
 * KEPATUHAN 5 MODUL SATUSEHAT (N1-05) — fungsi MURNI (diuji tests/satusehat-kepatuhan.test.js).
 *
 * Dasar: SE Menkes 971/2026 (5 modul wajib RME terintegrasi SATUSEHAT — sumber sekunder, lihat
 * ANALISIS-GAP §4) & publikasi SATUSEHAT RME 1-9-2026. Definisi per kunjungan SELESAI:
 *   ENCOUNTER    wajib semua kunjungan; terpenuhi bila Encounter tersimpan di satusehat_resource
 *   CONDITION    wajib semua kunjungan; terpenuhi bila ada diagnosis ICD-10 & SEMUA terkirim (Condition)
 *   MEDICATION   wajib bila ada resep DISERAHKAN; terpenuhi bila jumlah MedicationDispense ≥ jumlah obat
 *                (non-racikan per item, racikan per grup — sama dengan fase OBAT)
 *   SPECIMEN     wajib bila ada order lab SELESAI; terpenuhi bila Specimen ≥ jumlah item lab
 *   IMAGINGSTUDY wajib bila ada order radiologi SELESAI; terpenuhi bila ImagingStudy setiap item sudah
 *                datang (imaging_pantau DITERIMA — dibuat DICOM Router, dicari per ACSN)
 */

export const MODUL = ['ENCOUNTER', 'CONDITION', 'MEDICATION', 'SPECIMEN', 'IMAGINGSTUDY'];
export const MODUL_LABEL = {
  ENCOUNTER: 'Encounter (kunjungan)',
  CONDITION: 'Condition (diagnosis)',
  MEDICATION: 'Medication (resep & pengeluaran obat)',
  SPECIMEN: 'Specimen (laboratorium)',
  IMAGINGSTUDY: 'ImagingStudy (radiologi)',
};
/** Fase antrean yang mengirim tiap modul. */
export const MODUL_FASE = { ENCOUNTER: ['ENCOUNTER', 'INTI'], CONDITION: ['INTI'], MEDICATION: ['OBAT'], SPECIMEN: ['LAB'], IMAGINGSTUDY: ['RADIOLOGI'] };
/** Ambang alarm (% terpenuhi). */
export const AMBANG = { kritis: 80, peringatan: 95 };

const n = (v) => Number(v ?? 0) || 0;
export const persen = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

/**
 * Status modul satu kunjungan dari hitungan SQL.
 * @returns {Record<string, { wajib: boolean, ok: boolean }>}
 */
export function statusModul(r) {
  return {
    ENCOUNTER: { wajib: true, ok: Boolean(n(r.enc_ok)) },
    CONDITION: { wajib: true, ok: n(r.n_diag) > 0 && n(r.n_diag_ok) >= n(r.n_diag) },
    MEDICATION: { wajib: n(r.n_obat) > 0, ok: n(r.n_obat) > 0 && n(r.n_obat_ok) >= n(r.n_obat) },
    SPECIMEN: { wajib: n(r.n_lab) > 0, ok: n(r.n_lab) > 0 && n(r.n_lab_ok) >= n(r.n_lab) },
    IMAGINGSTUDY: { wajib: n(r.n_rad) > 0, ok: n(r.n_rad) > 0 && n(r.n_rad_ok) >= n(r.n_rad) },
  };
}

/** Ringkas status antrean fase menjadi alasan yang bisa ditindaklanjuti. */
export function alasanAntrian(a) {
  if (!a) return 'Belum diantrekan ke SATUSEHAT (integrasi nonaktif saat pasien pulang?) — buka detail kunjungan lalu "Kirim sekarang"';
  const pras = Array.isArray(a.prasyarat) ? a.prasyarat : [];
  if (a.status === 'GAGAL') return `Gagal: ${pras.length ? pras.join('; ') : a.last_error || 'tanpa keterangan'}`;
  if (a.status === 'DILEWATI') return pras.length ? `Ditahan: ${pras.join('; ')}` : 'Dilewati (tidak ada data yang dapat dikirim)';
  if (a.status === 'PENDING') return `Menunggu dikirim (percobaan ${n(a.attempts)})${a.last_error ? ` — ${a.last_error}` : ''}`;
  if (a.status === 'PROSES') return 'Sedang dikirim';
  return null;
}

/**
 * Susun daftar kekurangan satu kunjungan.
 * @param {object} r baris hitungan kunjungan (enc_ok, n_diag, …)
 * @param {{ antrian: Record<string, object>, alasanIdentitas?: string|null, obatTanpaKfa?: number,
 *           layananTanpaLoinc?: string[], imaging?: object[] }} info
 * @returns {{ modul: string, alasan: string[] }[]}
 */
export function susunKekurangan(r, info) {
  const st = statusModul(r);
  const out = [];
  const fase = (f) => info.antrian?.[f];
  for (const m of MODUL) {
    if (!st[m].wajib || st[m].ok) continue;
    const alasan = [];
    if (m === 'ENCOUNTER') {
      if (info.alasanIdentitas) alasan.push(info.alasanIdentitas);
      const a = fase('INTI') ?? fase('ENCOUNTER');
      const t = alasanAntrian(a);
      if (t) alasan.push(t);
    } else if (m === 'CONDITION') {
      if (!n(r.n_diag)) alasan.push('Belum ada diagnosis ICD-10 (koder/DPJP)');
      else {
        alasan.push(`${n(r.n_diag) - n(r.n_diag_ok)} dari ${n(r.n_diag)} diagnosis belum terkirim`);
        const t = alasanAntrian(fase('INTI'));
        if (t) alasan.push(t);
      }
    } else if (m === 'MEDICATION') {
      alasan.push(`${Math.max(0, n(r.n_obat) - n(r.n_obat_ok))} dari ${n(r.n_obat)} obat belum terkirim`);
      if (info.obatTanpaKfa) alasan.push(`${info.obatTanpaKfa} obat belum punya kode KFA (SATUSEHAT → Mapping → Obat)`);
      const t = alasanAntrian(fase('OBAT'));
      if (t) alasan.push(t);
    } else if (m === 'SPECIMEN') {
      alasan.push(`${Math.max(0, n(r.n_lab) - n(r.n_lab_ok))} dari ${n(r.n_lab)} pemeriksaan lab belum terkirim (Specimen)`);
      for (const l of info.layananTanpaLoinc?.lab ?? []) alasan.push(`Layanan "${l}" belum punya kode LOINC`);
      const t = alasanAntrian(fase('LAB'));
      if (t) alasan.push(t);
    } else if (m === 'IMAGINGSTUDY') {
      alasan.push(`${Math.max(0, n(r.n_rad) - n(r.n_rad_ok))} dari ${n(r.n_rad)} pemeriksaan radiologi belum memiliki ImagingStudy`);
      for (const l of info.layananTanpaLoinc?.rad ?? []) alasan.push(`Layanan "${l}" belum punya kode LOINC`);
      for (const p of info.imaging ?? []) {
        if (p.is_status === 'DITERIMA') continue;
        if (!p.acsn) alasan.push(`${p.layanan_nama}: ACSN belum dibuat`);
        else if (p.sr_status !== 'TERKIRIM') alasan.push(`${p.layanan_nama} (ACSN ${p.acsn}): ServiceRequest ${p.sr_status}${p.sr_error ? ` — ${p.sr_error}` : ''}`);
        else if (p.mwl_status === 'DITOLAK' || p.mwl_status === 'GAGAL') alasan.push(`${p.layanan_nama} (ACSN ${p.acsn}): order ke Modality Worklist ${p.mwl_status}${p.mwl_error ? ` — ${p.mwl_error}` : ''}`);
        else if (p.cek_berikut_at == null && n(p.jumlah_cek) > 0) alasan.push(`${p.layanan_nama} (ACSN ${p.acsn}): ImagingStudy tidak datang setelah 14 hari — periksa DICOM Router/PACS (ACSN pada citra harus sama)`);
        else alasan.push(`${p.layanan_nama} (ACSN ${p.acsn}): menunggu ImagingStudy dari DICOM Router (dicek ${n(p.jumlah_cek)}×)${p.is_error ? ` — ${p.is_error}` : ''}`);
      }
      if (!(info.imaging ?? []).length) alasan.push('Item radiologi belum dipantau (order dibuat sebelum fitur ImagingStudy aktif)');
    }
    out.push({ modul: m, alasan: [...new Set(alasan)] });
  }
  return out;
}

/**
 * Alarm kepatuhan.
 * @param {{ integrasiAktif: boolean, ringkasan: { modul:string, wajib:number, terpenuhi:number, persen:number|null }[],
 *           encounterTerlambat: number, imagingTerlambat: number, antreanGagal: number, tanpaNik: number }} x
 */
export function susunAlarm(x) {
  const out = [];
  if (!x.integrasiAktif) out.push({ tingkat: 'KRITIS', kode: 'INTEGRASI_NONAKTIF', pesan: 'Integrasi SATUSEHAT belum aktif — tidak ada data yang terkirim' });
  for (const r of x.ringkasan) {
    if (!r.wajib || r.persen == null) continue;
    if (r.persen < AMBANG.kritis) out.push({ tingkat: 'KRITIS', kode: `MODUL_${r.modul}`, pesan: `${MODUL_LABEL[r.modul]}: hanya ${r.persen}% terpenuhi (${r.wajib - r.terpenuhi} kunjungan kurang)` });
    else if (r.persen < AMBANG.peringatan) out.push({ tingkat: 'PERINGATAN', kode: `MODUL_${r.modul}`, pesan: `${MODUL_LABEL[r.modul]}: ${r.persen}% terpenuhi — di bawah target ${AMBANG.peringatan}%` });
  }
  if (x.encounterTerlambat) out.push({ tingkat: 'PERINGATAN', kode: 'ENCOUNTER_TERLAMBAT', pesan: `${x.encounterTerlambat} kunjungan pulang > 48 jam belum memiliki Encounter`, jumlah: x.encounterTerlambat });
  if (x.imagingTerlambat) out.push({ tingkat: 'PERINGATAN', kode: 'IMAGING_TERLAMBAT', pesan: `${x.imagingTerlambat} pemeriksaan radiologi tervalidasi > 24 jam belum memiliki ImagingStudy`, jumlah: x.imagingTerlambat });
  if (x.antreanGagal) out.push({ tingkat: 'PERINGATAN', kode: 'ANTREAN_GAGAL', pesan: `${x.antreanGagal} fase kiriman berstatus GAGAL — perlu dilengkapi lalu dikirim ulang`, jumlah: x.antreanGagal });
  if (x.tanpaNik) out.push({ tingkat: 'INFO', kode: 'PASIEN_TANPA_NIK', pesan: `${x.tanpaNik} pasien tanpa NIK (WNA/tak dikenal) — data ditahan, lihat SATUSEHAT → Pasien tanpa NIK`, jumlah: x.tanpaNik });
  return out;
}
