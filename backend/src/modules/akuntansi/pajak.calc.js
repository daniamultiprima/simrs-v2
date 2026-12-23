/**
 * PAJAK — FUNGSI MURNI (tanpa database): PPh 21 bukan pegawai, PPh 23, identitas NPWP/NITKU,
 * dan penyusun berkas XML impor e-Bupot Coretax DJP. Diuji di tests/pajak-f1.test.js.
 *
 * Dasar:
 *  - PMK 168/2023 Ps. 12 ayat (3) & Lampiran: PPh 21 bukan pegawai (mis. dokter mitra / tenaga ahli)
 *      = tarif Pasal 17 ayat (1) huruf a UU PPh × DPP, DPP = 50% × penghasilan bruto; dihitung per
 *      pembayaran, TIDAK kumulatif (berkesinambungan maupun tidak). Bruto dokter = jasa sebelum
 *      dikurangi bagi hasil RS.
 *  - UU PPh Ps. 23 ayat (1) huruf c jo. PMK 141/PMK.03/2015: PPh 23 atas jasa lain 2% × bruto (tanpa PPN);
 *      sewa harta 2%; dividen/bunga/royalti 15%.
 *  - PER-24/PJ/2021 jo. PER-11/PJ/2025 jo. PER-12/PJ/2026 (berlaku 1-10-2026): bukti pemotongan
 *      dibuat di Coretax (BPMP = bulanan pegawai tetap, BP21 = selain pegawai tetap, BPA1 = tahunan
 *      pegawai tetap, BPPU = bupot unifikasi PPh 23/4(2)/15/22). PER-12 memperluas BP21 untuk PPh 21
 *      final & tidak final bukan pegawai.
 *  - PMK 136/2023 & PER-6/PJ/2024: NIK sebagai NPWP (16 digit); NPWP lama 15 digit → 16 digit
 *      dengan awalan "0"; NITKU (ID TKU) = NPWP 16 digit + 6 digit nomor tempat kegiatan usaha
 *      ("000000" untuk pusat / orang pribadi).
 *
 * Format XML mengikuti TEMPLAT RESMI DJP "Template XML dan Converter Excel ke XML" (pajak.go.id/
 * reformdjp/coretax/template-xml-dan-converter-excel-ke-xml — bpmp.zip, bp21.zip, bppu.zip, bpa1.zip
 * & skema XSD di converter BPMP v3, BP21 v4, BPPU v3, BPA1; diunduh 17-11-2026):
 *   MmPayrollBulk/ListOfMmPayroll/MmPayroll · Bp21Bulk/ListOfBp21/Bp21 · BpuBulk/ListOfBpu/Bpu ·
 *   A1Bulk/ListOfA1/A1, root berisi <TIN> NPWP pemotong (15–16 digit).
 * ASUMSI (dicatat di laporan): untuk objek BP21 bertarif "PS17" (tenaga ahli 21-100-07) kolom Rate diisi
 * tarif lapisan Pasal 17 TERTINGGI yang dicapai DPP (contoh resmi: DPP ≤ Rp60 jt → 5); Coretax
 * menghitung ulang PPh progresif dari DPP.
 */
import { LAPISAN_PASAL17, pasal17 } from '../penggajian/kalkulasi.js';
import { normalNpwp, validNitku } from '../../core/standar/index.js';

// ---------------------------------------------------------------------------
// Identitas wajib pajak
// ---------------------------------------------------------------------------

/**
 * Normalisasi NPWP/NIK → 16 digit (NPWP lama 15 digit diberi awalan 0), atau null bila tidak valid.
 * Memakai standar bersama (core/standar normalNpwp): 16 digit tanpa awalan 0 = NIK → struktur NIK
 * Dukcapil wajib valid; semua nol ditolak.
 */
export function normalisasiTin(v) {
  return normalNpwp(v);
}

/**
 * NITKU (22 digit = NPWP 16 + 6 digit tempat usaha). Kosong → TIN + "000000".
 * Bila `tin` diketahui, 16 digit pertama NITKU WAJIB sama dengan NPWP 16 digit tsb.
 * Mengembalikan null bila tidak valid.
 */
export function normalisasiNitku(nitku, tin) {
  const d = String(nitku ?? '').replace(/\D/g, '');
  const t = normalisasiTin(tin);
  if (!d) return t ? `${t}000000` : null;
  if (!validNitku(d)) return null;
  if (t && d.slice(0, 16) !== t) return null;
  return d;
}

/** Status PTKP yang diterima Coretax untuk BP21/BPMP. */
export const PTKP_VALID = ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3'];

// ---------------------------------------------------------------------------
// Perhitungan
// ---------------------------------------------------------------------------

/** Tarif lapisan Pasal 17 tertinggi yang dicapai sebuah DPP (persen). */
export function tarifLapisanTertinggi(dpp) {
  const n = Number(dpp) || 0;
  return (LAPISAN_PASAL17.find((l) => n <= l.sampai) ?? LAPISAN_PASAL17[LAPISAN_PASAL17.length - 1]).tarif;
}

/**
 * PPh 21 bukan pegawai (non-kumulatif, PMK 168/2023).
 * @param {number} bruto  penghasilan bruto (rupiah)
 * @param {{ deemed?: number }} opt  persen DPP dari bruto (bawaan 50)
 * @returns {{ bruto:number, deemed:number, dpp:number, pph:number, tarif:number, neto:number }}
 */
export function pph21BukanPegawai(bruto, { deemed = 50 } = {}) {
  const b = Math.round(Number(bruto) || 0);
  if (b < 0) throw new Error('Penghasilan bruto tidak boleh negatif');
  const d = Number(deemed);
  if (!(d > 0 && d <= 100)) throw new Error('Persentase DPP harus 0–100');
  const dpp = Math.floor((b * d) / 100);
  const pph = pasal17(dpp);
  return { bruto: b, deemed: d, dpp, pph, tarif: dpp > 0 ? tarifLapisanTertinggi(dpp) : LAPISAN_PASAL17[0].tarif, neto: b - pph };
}

/**
 * PPh berbasis tarif tunggal (PPh 23 / objek bertarif tetap): pph = floor(dpp × tarif%).
 * @param {number} dpp  dasar pemotongan (jasa: bruto tanpa PPN)
 * @param {number} tarif persen
 */
export function pphTarif(dpp, tarif) {
  const d = Math.round(Number(dpp) || 0);
  const t = Number(tarif);
  if (d < 0) throw new Error('DPP tidak boleh negatif');
  if (!(t >= 0 && t <= 100)) throw new Error('Tarif harus 0–100%');
  return { dpp: d, tarif: t, pph: Math.floor((d * t) / 100) };
}

// ---------------------------------------------------------------------------
// XML e-Bupot Coretax
// ---------------------------------------------------------------------------
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tgl = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const angka = (v) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return '0';
  // Rupiah bulat tanpa pemisah ribuan; tarif boleh desimal dengan titik.
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
};

function el(nama, nilai, { nil = false } = {}) {
  if (nil || nilai === null || nilai === undefined || nilai === '') return `\t\t\t<${nama} xsi:nil="true"/>`;
  return `\t\t\t<${nama}>${esc(nilai)}</${nama}>`;
}

function dokumen(root, list, item, tin, rows, toFields) {
  const tinPemotong = normalisasiTin(tin);
  if (!tinPemotong) throw new Error('NPWP pemotong (16 digit) belum diatur');
  const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', `<${root} xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`, `\t<TIN>${tinPemotong}</TIN>`, `\t<${list}>`];
  for (const r of rows) {
    out.push(`\t\t<${item}>`);
    for (const [k, v, o] of toFields(r)) out.push(el(k, v, o));
    out.push(`\t\t</${item}>`);
  }
  out.push(`\t</${list}>`, `</${root}>`, '');
  return out.join('\n');
}

/**
 * BPMP — bukti pemotongan bulanan pegawai tetap (TER).
 * @param {{ tin:string, nitku:string }} pemotong
 * @param {Array<{ bulan:number, tahun:number, tin:string, ptkp:string, posisi:string, kode_objek?:string, bruto:number, tarif:number, tanggal_potong:string, fasilitas?:string }>} rows
 */
export function xmlBpmp(pemotong, rows) {
  return dokumen('MmPayrollBulk', 'ListOfMmPayroll', 'MmPayroll', pemotong.tin, rows, (r) => [
    ['TaxPeriodMonth', r.bulan],
    ['TaxPeriodYear', r.tahun],
    ['CounterpartOpt', 'Resident'],
    ['CounterpartPassport', null],
    ['CounterpartTin', r.tin],
    ['StatusTaxExemption', r.ptkp],
    ['Position', r.posisi || '-'],
    ['TaxCertificate', r.fasilitas || 'N/A'],
    ['TaxObjectCode', r.kode_objek || '21-100-01'],
    ['Gross', angka(r.bruto)],
    ['Rate', angka(r.tarif)],
    ['IDPlaceOfBusinessActivity', pemotong.nitku],
    ['WithholdingDate', tgl(r.tanggal_potong)],
  ]);
}

/**
 * BP21 — bukti pemotongan PPh 21 selain pegawai tetap (final & tidak final).
 * @param {{ tin:string, nitku:string }} pemotong
 */
export function xmlBp21(pemotong, rows) {
  return dokumen('Bp21Bulk', 'ListOfBp21', 'Bp21', pemotong.tin, rows, (r) => [
    ['TaxPeriodMonth', r.bulan],
    ['TaxPeriodYear', r.tahun],
    ['CounterpartTin', r.tin],
    ['IDPlaceOfBusinessActivityOfIncomeRecipient', r.nitku],
    ['StatusTaxExemption', r.ptkp || 'TK/0'],
    ['TaxCertificate', r.fasilitas || 'N/A'],
    ['TaxObjectCode', r.kode_objek],
    ['Gross', angka(r.bruto)],
    ['Deemed', angka(r.deemed)],
    ['Rate', angka(r.tarif)],
    ['Document', r.dokumen_jenis || 'PaymentProof'],
    ['DocumentNumber', r.dokumen_no],
    ['DocumentDate', tgl(r.dokumen_tanggal)],
    ['IDPlaceOfBusinessActivity', pemotong.nitku],
    ['WithholdingDate', tgl(r.tanggal_potong)],
  ]);
}

/** BPPU — bukti pemotongan/pemungutan unifikasi (PPh 23 dll.). */
export function xmlBppu(pemotong, rows) {
  return dokumen('BpuBulk', 'ListOfBpu', 'Bpu', pemotong.tin, rows, (r) => [
    ['TaxPeriodMonth', r.bulan],
    ['TaxPeriodYear', r.tahun],
    ['CounterpartTin', r.tin],
    ['IDPlaceOfBusinessActivityOfIncomeRecipient', r.nitku],
    ['TaxCertificate', r.fasilitas || 'N/A'],
    ['TaxObjectCode', r.kode_objek],
    ['TaxBase', angka(r.dpp)],
    ['Rate', angka(r.tarif)],
    ['Document', r.dokumen_jenis || 'CommercialInvoice'],
    ['DocumentNumber', r.dokumen_no],
    ['DocumentDate', tgl(r.dokumen_tanggal)],
    ['IDPlaceOfBusinessActivity', pemotong.nitku],
    ['GovTreasurerOpt', 'N/A'],
    ['SP2DNumber', null],
    ['WithholdingDate', tgl(r.tanggal_potong)],
  ]);
}

/** BPA1 — bukti pemotongan tahunan pegawai tetap (masa pajak terakhir). */
export function xmlBpa1(pemotong, rows) {
  return dokumen('A1Bulk', 'ListOfA1', 'A1', pemotong.tin, rows, (r) => [
    ['WorkForSecondEmployer', 'No'],
    ['TaxPeriodMonthStart', r.bulan_awal],
    ['TaxPeriodMonthEnd', r.bulan_akhir],
    ['TaxPeriodYear', r.tahun],
    ['CounterpartOpt', 'Resident'],
    ['CounterpartPassport', null],
    ['CounterpartTin', r.tin],
    ['TaxExemptOpt', r.ptkp],
    ['StatusOfWithholding', r.status_potong],
    ['CounterpartPosition', r.posisi || '-'],
    ['TaxObjectCode', r.kode_objek || '21-100-01'],
    ['NumberOfMonths', 0],
    ['SalaryPensionJhtTht', angka(r.gaji)],
    ['GrossUpOpt', 'No'],
    ['IncomeTaxBenefit', 0],
    ['OtherBenefit', angka(r.tunjangan_lain)],
    ['Honorarium', angka(r.honorarium)],
    ['InsurancePaidByEmployer', angka(r.asuransi)],
    ['Natura', 0],
    ['TantiemBonusThr', angka(r.bonus_thr)],
    ['PensionContributionJhtThtFee', angka(r.iuran_pensiun)],
    ['Zakat', 0],
    ['PrevWhTaxSlip', null],
    ['TaxCertificate', r.fasilitas || 'N/A'],
    // Petunjuk converter BPA1 resmi: "DIISI 0" (Coretax mengambil PPh yang telah dipotong dari BPMP).
    ['Article21IncomeTax', 0],
    ['IDPlaceOfBusinessActivity', pemotong.nitku],
    ['WithholdingDate', tgl(r.tanggal_potong)],
  ]);
}

/**
 * Kolom lembar "DATA" converter Excel resmi DJP (judul kolom sama persis), untuk ekspor .xlsx
 * yang dapat ditempel ke converter atau diperiksa sebelum impor.
 */
export const KOLOM_EXCEL = {
  BPMP: [
    ['Masa Pajak', (r) => r.bulan], ['Tahun Pajak', (r) => r.tahun], ['Status Pegawai', () => 'Resident'], ['NPWP/NIK/TIN', (r) => r.tin],
    ['Nomor Passport', () => ''], ['Status', (r) => r.ptkp], ['Posisi', (r) => r.posisi], ['Sertifikat/Fasilitas', (r) => r.fasilitas || 'N/A'],
    ['Kode Objek Pajak', (r) => r.kode_objek || '21-100-01'], ['Penghasilan Kotor', (r) => r.bruto, 'number'], ['Tarif', (r) => r.tarif, 'number'],
    ['ID TKU', (r, p) => p.nitku], ['Tgl Pemotongan', (r) => tgl(r.tanggal_potong)], ['Nama (info)', (r) => r.nama], ['PPh 21 (info)', (r) => r.pph, 'number'],
  ],
  BP21: [
    ['Masa Pajak', (r) => r.bulan], ['Tahun Pajak', (r) => r.tahun], ['NPWP', (r) => r.tin], ['ID TKU Penerima Penghasilan', (r) => r.nitku],
    ['Status PTKP', (r) => r.ptkp || 'TK/0'], ['Fasilitas', (r) => r.fasilitas || 'N/A'], ['Kode Objek Pajak', (r) => r.kode_objek],
    ['Penghasilan', (r) => r.bruto, 'number'], ['Deemed', (r) => r.deemed, 'number'], ['Tarif', (r) => r.tarif, 'number'],
    ['Jenis Dok. Referensi', (r) => r.dokumen_jenis || 'PaymentProof'], ['Nomor Dok. Referensi', (r) => r.dokumen_no], ['Tanggal Dok. Referensi', (r) => tgl(r.dokumen_tanggal)],
    ['ID TKU Pemotong', (r, p) => p.nitku], ['Tanggal Pemotongan', (r) => tgl(r.tanggal_potong)], ['Nama (info)', (r) => r.nama], ['PPh 21 (info)', (r) => r.pph, 'number'],
  ],
  BPPU: [
    ['Masa Pajak', (r) => r.bulan], ['Tahun Pajak', (r) => r.tahun], ['NPWP', (r) => r.tin], ['ID TKU Penerima Penghasilan', (r) => r.nitku],
    ['Fasilitas', (r) => r.fasilitas || 'N/A'], ['Kode Objek Pajak', (r) => r.kode_objek], ['DPP', (r) => r.dpp, 'number'], ['Tarif', (r) => r.tarif, 'number'],
    ['Jenis Dok. Referensi', (r) => r.dokumen_jenis || 'CommercialInvoice'], ['Nomor Dok. Referensi', (r) => r.dokumen_no], ['Tanggal Dok. Referensi', (r) => tgl(r.dokumen_tanggal)],
    ['ID TKU Pemotong', (r, p) => p.nitku], ['Opsi Pembayaran (IP)', () => 'N/A'], ['Nomor SP2D (IP)', () => ''], ['Tanggal Pemotongan', (r) => tgl(r.tanggal_potong)],
    ['Nama (info)', (r) => r.nama], ['PPh (info)', (r) => r.pph, 'number'],
  ],
  BPA1: [
    ['Pemberi Kerja Selanjutnya', () => 'No'], ['Masa Pajak Awal', (r) => r.bulan_awal], ['Masa Pajak Akhir', (r) => r.bulan_akhir], ['Tahun Pajak', (r) => r.tahun],
    ['WNI/WNA', () => 'Resident'], ['No. Paspor', () => ''], ['NPWP', (r) => r.tin], ['Status PTKP', (r) => r.ptkp], ['Posisi', (r) => r.posisi],
    ['Kode Objek Pajak', (r) => r.kode_objek || '21-100-01'], ['Status Bukti Potong', (r) => r.status_potong], ['Jumlah Bulan Bekerja', () => 0],
    ['Gaji', (r) => r.gaji, 'number'], ['Opsi Gross Up', () => 'No'], ['Tunjangan PPh', () => 0], ['Tunjangan Lainnya / Lembur', (r) => r.tunjangan_lain, 'number'],
    ['Honorarium', (r) => r.honorarium, 'number'], ['Asuransi', (r) => r.asuransi, 'number'], ['Natura', () => 0], ['Tantiem, Bonus, Gratifikasi, THR', (r) => r.bonus_thr, 'number'],
    ['Iuran Pensiun atau Biaya THT/JHT', (r) => r.iuran_pensiun, 'number'], ['Zakat', () => 0], ['Nomor Bukti Potong Sebelumnya', () => ''], ['Fasilitas Pajak', () => 'N/A'],
    ['PPh Pasal 21 Yang Telah Dipotong', () => 0], ['ID TKU Pemotong', (r, p) => p.nitku], ['Tanggal Pemotongan', (r) => tgl(r.tanggal_potong)],
    ['Nama (info)', (r) => r.nama], ['PPh 21 setahun (info)', (r) => r.pph_setahun, 'number'],
  ],
};

/**
 * Golongkan item slip gaji ke kolom BPA1. Hanya item PENDAPATAN kena pajak.
 * @param {{ komponen_kode:string, nama:string, nominal:number, dasar_bpjs?:boolean }} it
 * @returns {'gaji'|'bonus_thr'|'honorarium'|'tunjangan_lain'}
 */
export function kolomA1(it) {
  const kode = String(it.komponen_kode ?? '').toUpperCase();
  const nama = String(it.nama ?? '');
  if (/^(THR|BONUS|TANTIEM|GRATIFIKASI)/.test(kode) || /\b(THR|bonus|tantiem|gratifikasi|hari raya)\b/i.test(nama)) return 'bonus_thr';
  if (/HONOR/.test(kode) || /honorarium/i.test(nama)) return 'honorarium';
  if (it.dasar_bpjs) return 'gaji';
  return 'tunjangan_lain';
}

/**
 * Hitung potongan untuk satu objek pajak.
 *  - metode PS17 (BP21 bukan pegawai): DPP = deemed% × bruto, PPh = Pasal 17 progresif atas DPP.
 *  - metode TARIF (BPPU/BP21 tarif tetap): DPP = `dpp` (bila diisi, mis. tanpa PPN) atau deemed% × bruto,
 *    PPh = floor(DPP × tarif%).
 * @param {{ metode:'TARIF'|'PS17'|'TER', tarif:number|null, deemed:number }} objek
 * @param {number} bruto
 * @param {{ dpp?:number|null, deemed?:number|null }} [opt]  `deemed` menimpa norma objek (pengaturan RS)
 */
export function hitungPotongan(objek, bruto, { dpp = null, deemed = null } = {}) {
  const b = Math.round(Number(bruto) || 0);
  if (!(b > 0)) throw new Error('Penghasilan bruto harus lebih dari 0');
  const d = Number(deemed ?? objek.deemed ?? 100);
  if (objek.metode === 'PS17') {
    const h = pph21BukanPegawai(b, { deemed: d });
    return { bruto: b, deemed: d, dpp: h.dpp, tarif: h.tarif, pph: h.pph };
  }
  if (objek.metode !== 'TARIF' || objek.tarif == null) throw new Error('Objek pajak ini tidak dapat dihitung otomatis (gunakan slip gaji untuk TER)');
  const dasar = dpp != null ? Math.round(Number(dpp)) : Math.floor((b * d) / 100);
  if (!(dasar > 0) || dasar > b) throw new Error('DPP harus lebih dari 0 dan tidak melebihi bruto');
  const h = pphTarif(dasar, objek.tarif);
  return { bruto: b, deemed: Math.round((dasar / b) * 10000) / 100, dpp: h.dpp, tarif: h.tarif, pph: h.pph };
}
