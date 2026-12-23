/**
 * SELISIH BIAYA NAIK KELAS JKN (P2-06).
 *
 * Dasar regulasi (diverifikasi November 2026):
 *  - Perpres 82/2018 Ps. 51 jo. Perpres 64/2020: peserta boleh meningkatkan kelas perawatan atas
 *    keinginan sendiri, KECUALI peserta PBI JK dan PBPU/BP kelas III; selisih biaya dibayar peserta,
 *    pemberi kerja, atau asuransi kesehatan tambahan.
 *  - Permenkes 3/2023 Ps. 48 (standar tarif JKN):
 *      kelas 2 → kelas 1        : tarif INA-CBG kelas 1 − tarif INA-CBG kelas 2
 *      kelas 1 → di atas kelas 1: paling banyak 75% × tarif INA-CBG kelas 1
 *      kelas 2 → di atas kelas 1: (tarif kelas 1 − tarif kelas 2) + paling banyak 75% × tarif kelas 1
 *      rawat jalan eksekutif    : paling banyak Rp400.000 per episode
 *    Selisih dihitung per EPISODE (tarif INA-CBG adalah paket per episode), bukan per hari.
 *  - Manual WS E-Klaim 5.8 set_claim_data: upgrade_class_ind / _class (kelas_1|kelas_2|vip|vvip) /
 *    _los / _payor (peserta|pemberi_kerja|asuransi_tambahan) / add_payment_pct; grouper
 *    mengembalikan `tarif_alt` (tarif per kelas) & `add_payment_amt` (selisih resmi hitungan E-Klaim).
 *  - KRIS (Perpres 59/2024): bila RS sudah menerapkan KRIS penuh, ketentuan naik kelas mengikuti
 *    Perpres/Permenkes turunan yang terbit kemudian — sesuaikan aturan di sini.
 *
 * Nilai yang tersimpan: klaim.naik_kelas*, klaim.selisih_naik_kelas (+ sumber EKLAIM/HITUNG).
 * Di kasir, "Terapkan ke tagihan" mengisi bagian ditanggung BPJS = total − diskon − selisih,
 * sehingga sisa yang dibayar pasien = selisih naik kelas.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { setDitanggung } from '../billing/billing.service.js';
import { getPengaturanKlaimElektronik } from './kelengkapan.js';
import { formatDateTime } from '../../utils/date.js';

export const KELAS_NAIK = ['kelas_1', 'kelas_2', 'vip', 'vvip'];
export const PAYOR = ['peserta', 'pemberi_kerja', 'asuransi_tambahan'];
export const BATAS_PCT_VIP = 75;
export const BATAS_RJ_EKSEKUTIF = 400_000;

/**
 * Jenis peserta yang TIDAK boleh naik kelas (Perpres 82/2018 Ps. 51 ayat 3 jo. Perpres 59/2024;
 * Permenkes 3/2023 Ps. 48 ayat 8): PBI JK, penduduk didaftarkan Pemda, PPU yang terkena PHK.
 * PBPU/BP kelas III tertangkap lewat hak kelas 3. Sumber: jnsPeserta respons SEP VClaim.
 */
export const POLA_TIDAK_BOLEH_NAIK = /PBI|PENERIMA BANTUAN|APBD|PEMDA|PHK/i;
export const jenisTidakBolehNaik = (jenis) => Boolean(jenis) && POLA_TIDAK_BOLEH_NAIK.test(String(jenis));

/** Peringkat kelas (makin besar makin tinggi). */
const PERINGKAT = { kelas_3: 1, kelas_2: 2, kelas_1: 3, vip: 4, vvip: 5 };
const hakKe = (h) => ({ 1: 'kelas_1', 2: 'kelas_2', 3: 'kelas_3' })[String(h)] ?? null;
export const LABEL_KELAS = { kelas_1: 'Kelas 1', kelas_2: 'Kelas 2', kelas_3: 'Kelas 3', vip: 'VIP (di atas kelas 1)', vvip: 'VVIP' };

/** Kode klsRawatNaik VClaim → upgrade_class_class E-Klaim. 3/4 = kelas 1/2, 1/2/8 = VVIP/VIP/di atas kelas 1. */
export const NAIK_DARI_SEP = { 1: 'vvip', 2: 'vip', 3: 'kelas_1', 4: 'kelas_2', 8: 'vip' };
/** Pembiayaan naik kelas VClaim → upgrade_class_payor E-Klaim. */
export const PAYOR_DARI_SEP = { 1: 'peserta', 2: 'pemberi_kerja', 3: 'asuransi_tambahan' };

/** Tarif per kelas dari hasil grouper E-Klaim (`tarif_alt`, format 5.8 & iDRG 5.10). */
export function tarifPerKelas(hasilGrouper) {
  const g = typeof hasilGrouper === 'string' ? JSON.parse(hasilGrouper) : hasilGrouper;
  const alt = g?.tarif_alt ?? g?.response?.tarif_alt ?? g?.response_inacbg?.tarif_alt ?? null;
  if (!Array.isArray(alt)) return null;
  const out = {};
  for (const t of alt) {
    if (!t?.kelas) continue;
    out[t.kelas] = Math.round((Number(t.tarif_inacbg) || 0) + (Number(t.tarif_sp) || 0) + (Number(t.tarif_sr) || 0) + (Number(t.tarif_si) || 0) + (Number(t.tarif_sd) || 0));
  }
  return Object.keys(out).length ? out : null;
}

/** add_payment_amt resmi dari E-Klaim (bila klaim di-grouping dengan data naik kelas). */
export function addPaymentAmt(hasilGrouper) {
  const g = typeof hasilGrouper === 'string' ? JSON.parse(hasilGrouper) : hasilGrouper;
  const v = g?.response?.add_payment_amt ?? g?.response_inacbg?.add_payment_amt ?? g?.add_payment_amt;
  return v == null || v === '' ? null : Math.round(Number(v)) || 0;
}

/**
 * Hitung selisih naik kelas (fungsi murni, diuji di test).
 * @param {{ hak:'1'|'2'|'3'|string, naik:string|null, tarif?:Record<string,number>|null, pct?:number }} p
 * @returns {{ boleh:boolean, naik:boolean, selisih:number|null, rumus:string, alasan?:string }}
 */
export function hitungSelisihRi({ hak, naik, tarif = null, pct = BATAS_PCT_VIP }) {
  const hk = hakKe(hak);
  if (!naik) return { boleh: true, naik: false, selisih: 0, rumus: 'Tidak naik kelas' };
  if (!KELAS_NAIK.includes(naik)) return { boleh: false, naik: true, selisih: null, rumus: '-', alasan: `Kelas tujuan ${naik} tidak dikenal` };
  if (!hk) return { boleh: false, naik: true, selisih: null, rumus: '-', alasan: 'Hak kelas peserta belum diketahui (isi hak kelas di kunjungan / SEP)' };
  if (hk === 'kelas_3') {
    return { boleh: false, naik: true, selisih: null, rumus: '-', alasan: 'Peserta hak kelas 3 (PBI / PBPU-BP kelas III) tidak dapat naik kelas — Perpres 82/2018 Ps. 51 jo. Perpres 64/2020, PMK 3/2023 Ps. 48' };
  }
  if (PERINGKAT[naik] <= PERINGKAT[hk]) return { boleh: false, naik: true, selisih: null, rumus: '-', alasan: `${LABEL_KELAS[naik]} tidak lebih tinggi dari hak kelas (${LABEL_KELAS[hk]})` };
  const p = Math.min(BATAS_PCT_VIP, Math.max(0, Number(pct) || 0));
  if (!tarif?.kelas_1 || (hk === 'kelas_2' && !tarif?.kelas_2)) {
    return { boleh: true, naik: true, selisih: null, rumus: 'Menunggu hasil grouping (tarif INA-CBG per kelas / tarif_alt)' };
  }
  const t1 = tarif.kelas_1;
  const t2 = tarif.kelas_2 ?? 0;
  if (naik === 'kelas_1') return { boleh: true, naik: true, selisih: Math.max(0, t1 - t2), rumus: `Tarif kelas 1 (${t1}) − tarif kelas 2 (${t2})` };
  // VIP / VVIP (di atas kelas 1)
  const tambahan = Math.round((p / 100) * t1);
  if (hk === 'kelas_1') return { boleh: true, naik: true, selisih: tambahan, rumus: `${p}% × tarif kelas 1 (${t1})` };
  return { boleh: true, naik: true, selisih: Math.max(0, t1 - t2) + tambahan, rumus: `(tarif kelas 1 ${t1} − tarif kelas 2 ${t2}) + ${p}% × tarif kelas 1` };
}

/** Kelas BED → kelas E-Klaim (VIP/VVIP dari kode kelas, kelas 1–3 dari kode BPJS). */
const kelasBed = (r) => (r.kode === 'VVIP' ? 'vvip' : r.kode === 'VIP' ? 'vip' : hakKe(r.kode_bpjs));

/** Data, deteksi otomatis & perhitungan untuk satu kunjungan. */
export async function infoNaikKelas(kunjunganId) {
  const k = await queryOne(
    `SELECT k.id, k.jenis, k.no_sep, k.status, k.waktu_daftar, k.waktu_selesai, pj.jenis AS penjamin_jenis, kh.kode_bpjs AS hak_bpjs, kh.nama AS hak_nama
       FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN kelas kh ON kh.id = k.kelas_hak_id WHERE k.id = ?`,
    [kunjunganId],
  );
  if (!k) throw NotFound('Kunjungan');
  const [klaim, sep, bed, tagihan, pg] = await Promise.all([
    queryOne(
      `SELECT id, status, hasil_grouper, naik_kelas, naik_kelas_los, naik_kelas_payor, naik_kelas_pct, selisih_naik_kelas, selisih_sumber, tarif_klaim,
              naik_kelas_persetujuan_nama, naik_kelas_persetujuan_at
         FROM klaim WHERE kunjungan_id = ?`,
      [kunjunganId],
    ),
    k.no_sep ? queryOne("SELECT payload, respons FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ? ORDER BY id DESC LIMIT 1", [k.no_sep]) : null,
    query(
      `SELECT kb.masuk_at, kb.keluar_at, kl.kode, kl.kode_bpjs, kl.nama FROM kunjungan_bed kb JOIN kelas kl ON kl.id = kb.kelas_id WHERE kb.kunjungan_id = ? ORDER BY kb.masuk_at`,
      [kunjunganId],
    ),
    queryOne('SELECT id, no_tagihan, status, total, diskon, ditanggung, dibayar FROM tagihan WHERE kunjungan_id = ?', [kunjunganId]),
    getPengaturanKlaimElektronik(),
  ]);
  const payload = (typeof sep?.payload === 'string' ? JSON.parse(sep.payload) : sep?.payload) ?? {};
  const respons = (typeof sep?.respons === 'string' ? JSON.parse(sep.respons) : sep?.respons) ?? {};
  const jenisPeserta = respons?.sep?.peserta?.jnsPeserta ?? respons?.peserta?.jnsPeserta ?? null;
  const tidakBolehNaik = jenisTidakBolehNaik(jenisPeserta);
  const hak = String(k.hak_bpjs ?? payload?.klsRawat?.klsRawatHak ?? '') || null;
  const hk = hakKe(hak);

  // Deteksi kelas tertinggi yang ditempati di atas hak + lama hari di kelas tsb.
  let tertinggi = null;
  let losNaik = 0;
  const hari = (a, b) => Math.max(1, Math.round((new Date(String(b ?? k.waktu_selesai ?? new Date().toISOString()).slice(0, 10)) - new Date(String(a).slice(0, 10))) / 86_400_000));
  for (const r of bed) {
    const kb = kelasBed(r);
    if (!kb || !hk || PERINGKAT[kb] <= PERINGKAT[hk]) continue;
    if (!tertinggi || PERINGKAT[kb] > PERINGKAT[tertinggi]) tertinggi = kb;
    losNaik += hari(r.masuk_at, r.keluar_at);
  }
  const naikSep = NAIK_DARI_SEP[String(payload?.klsRawat?.klsRawatNaik ?? '')] ?? null;
  const saran = {
    naik_kelas: naikSep ?? tertinggi,
    los: losNaik || null,
    payor: PAYOR_DARI_SEP[String(payload?.klsRawat?.pembiayaan ?? '')] ?? 'peserta',
    pct: Math.min(BATAS_PCT_VIP, Number(pg.naik_kelas_pct_vip) || BATAS_PCT_VIP),
    sumber: naikSep ? 'SEP' : tertinggi ? 'BED' : null,
  };
  const tarif = klaim?.hasil_grouper ? tarifPerKelas(klaim.hasil_grouper) : null;
  const addAmt = klaim?.hasil_grouper ? addPaymentAmt(klaim.hasil_grouper) : null;
  const naikDipakai = klaim?.naik_kelas ?? null;
  const hitung =
    naikDipakai && tidakBolehNaik
      ? { boleh: false, naik: true, selisih: null, rumus: '-', alasan: `Peserta ${jenisPeserta} tidak dapat naik kelas (Perpres 82/2018 Ps. 51 ayat 3, PMK 3/2023 Ps. 48 ayat 8) — selisih tidak boleh ditagihkan` }
      : hitungSelisihRi({ hak, naik: naikDipakai, tarif, pct: klaim?.naik_kelas_pct ?? saran.pct });
  // add_payment_amt E-Klaim (hasil grouper dengan data naik kelas) diutamakan sebagai nilai resmi.
  const resmi = naikDipakai && addAmt ? addAmt : null;
  return {
    berlaku: k.penjamin_jenis === 'BPJS' && k.jenis === 'RI',
    kunjungan: { id: k.id, jenis: k.jenis, no_sep: k.no_sep, penjamin_jenis: k.penjamin_jenis },
    hak_kelas: hak,
    hak_kelas_nama: k.hak_nama ?? (hk ? LABEL_KELAS[hk] : null),
    jenis_peserta: jenisPeserta,
    boleh_naik_kelas: !tidakBolehNaik && hk !== 'kelas_3',
    riwayat_kelas: bed.map((r) => ({ kelas: r.nama, kelas_eklaim: kelasBed(r), masuk_at: r.masuk_at, keluar_at: r.keluar_at })),
    saran,
    tersimpan: klaim
      ? { status_klaim: klaim.status, naik_kelas: klaim.naik_kelas, los: klaim.naik_kelas_los,
          persetujuan_nama: klaim.naik_kelas_persetujuan_nama ?? null, persetujuan_at: klaim.naik_kelas_persetujuan_at ?? null, payor: klaim.naik_kelas_payor, pct: klaim.naik_kelas_pct == null ? null : Number(klaim.naik_kelas_pct), selisih: klaim.selisih_naik_kelas == null ? null : Number(klaim.selisih_naik_kelas), sumber: klaim.selisih_sumber }
      : null,
    tarif_per_kelas: tarif,
    add_payment_amt: addAmt,
    hitung: { ...hitung, selisih: resmi ?? hitung.selisih, sumber: resmi != null ? 'EKLAIM' : hitung.selisih != null ? 'HITUNG' : null },
    tagihan: tagihan ? { id: tagihan.id, no_tagihan: tagihan.no_tagihan, status: tagihan.status, total: Number(tagihan.total), diskon: Number(tagihan.diskon), ditanggung: Number(tagihan.ditanggung), dibayar: Number(tagihan.dibayar) } : null,
    batas: { pct_vip: BATAS_PCT_VIP, rj_eksekutif: BATAS_RJ_EKSEKUTIF },
    rj_eksekutif: k.jenis !== 'RI' && payload?.poli?.eksekutif === '1',
  };
}

/** Simpan pilihan naik kelas di klaim (dipakai set_claim_data saat grouping). */
export async function simpanNaikKelas(kunjunganId, { naik_kelas, los, payor, pct, persetujuan_nama }, user) {
  const info = await infoNaikKelas(kunjunganId);
  if (info.kunjungan.penjamin_jenis !== 'BPJS') throw BadRequest('Kunjungan ini bukan pasien JKN');
  if (naik_kelas && info.kunjungan.jenis !== 'RI') throw BadRequest('Naik kelas hanya untuk rawat inap (rawat jalan eksekutif memakai paket maks Rp400.000)');
  if (naik_kelas && jenisTidakBolehNaik(info.jenis_peserta)) {
    throw BadRequest(`Peserta ${info.jenis_peserta} tidak dapat naik kelas (Perpres 82/2018 Ps. 51 ayat 3). Bila menempati kelas lebih tinggi karena kamar hak penuh, catat sebagai titip kelas — tanpa selisih.`);
  }
  // Permenkes 3/2023 Ps. 48 ayat 9–10: naik kelas atas keinginan sendiri, setelah peserta diberi penjelasan
  // estimasi biaya → persetujuan tertulis wajib dicatat (nama penanda tangan).
  const penyetuju = String(persetujuan_nama ?? '').trim();
  if (naik_kelas && penyetuju.length < 3) throw BadRequest('Persetujuan tertulis naik kelas wajib dicatat (nama pasien/keluarga yang menandatangani)');
  const pg = await getPengaturanKlaimElektronik();
  const maksPct = Math.min(BATAS_PCT_VIP, Number(pg.naik_kelas_pct_vip) || BATAS_PCT_VIP);
  const diAtasKelas1 = ['vip', 'vvip'].includes(naik_kelas);
  // pct kosong untuk VIP/VVIP → persentase bawaan pengaturan RS. Sebelumnya selisih dihitung dengan 75%
  // (bawaan parameter) tetapi yang tersimpan pct 0 → hitungan ulang & add_payment_pct E-Klaim tidak cocok.
  const pctPakai = diAtasKelas1 ? (pct ?? maksPct) : 0;
  if (naik_kelas && diAtasKelas1 && Number(pctPakai) > maksPct) {
    throw BadRequest(`Persentase tambahan biaya maksimal ${maksPct}% dari tarif INA-CBG kelas 1`);
  }
  const h = hitungSelisihRi({ hak: info.hak_kelas, naik: naik_kelas, tarif: info.tarif_per_kelas, pct: pctPakai });
  if (naik_kelas && !h.boleh) throw BadRequest(h.alasan);
  return transaction(async (conn) => {
    await query("INSERT IGNORE INTO klaim (kunjungan_id, no_sep, tarif_rs) VALUES (?, (SELECT no_sep FROM kunjungan WHERE id = ?), 0)", [kunjunganId, kunjunganId], conn);
    const kl = await queryOne('SELECT id, status FROM klaim WHERE kunjungan_id = ? FOR UPDATE', [kunjunganId], conn);
    if (!['DRAFT', 'KODING', 'SIAP', 'GROUPED', 'PENDING'].includes(kl.status)) throw Conflict(`Klaim berstatus ${kl.status} — buka ulang koding sebelum mengubah data naik kelas`);
    await query(
      'UPDATE klaim SET naik_kelas = ?, naik_kelas_los = ?, naik_kelas_payor = ?, naik_kelas_pct = ?, selisih_naik_kelas = ?, selisih_sumber = ? WHERE id = ?',
      naik_kelas
        ? [naik_kelas, los ?? null, payor ?? 'peserta', pctPakai, h.selisih, h.selisih == null ? null : 'HITUNG', kl.id]
        : [null, null, null, null, 0, null, kl.id],
      conn,
    );
    await query(
      'UPDATE klaim SET naik_kelas_persetujuan_nama = ?, naik_kelas_persetujuan_at = ?, naik_kelas_persetujuan_oleh = ? WHERE id = ?',
      naik_kelas ? [penyetuju.slice(0, 150), formatDateTime(), user.id, kl.id] : [null, null, null, kl.id],
      conn,
    );
    // add_payment_amt hasil grouping lama dihitung dari data naik kelas SEBELUMNYA → buang agar tidak
    // ditampilkan/diterapkan sebagai "nilai resmi E-Klaim" (tarif_alt per kelas tetap dipakai untuk hitungan).
    // Grouping berikutnya mengembalikan add_payment_amt baru sesuai data ini.
    await query(
      "UPDATE klaim SET hasil_grouper = JSON_REMOVE(hasil_grouper, '$.add_payment_amt', '$.response.add_payment_amt', '$.response_inacbg.add_payment_amt') WHERE id = ? AND hasil_grouper IS NOT NULL",
      [kl.id],
      conn,
    );
    await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [
      kl.id, kl.status, kl.status, naik_kelas ? `Naik kelas ${LABEL_KELAS[naik_kelas]} (${payor ?? 'peserta'}) — selisih ${h.selisih ?? 'menunggu grouping'}${kl.status === 'GROUPED' ? '; grouping ulang agar E-Klaim menghitung add_payment_amt' : ''}` : 'Data naik kelas dihapus', user.id,
    ], conn);
    return { status_klaim: kl.status, perlu_grouping_ulang: kl.status === 'GROUPED', pct: naik_kelas ? pctPakai : null, ...h };
  });
}

/**
 * Terapkan selisih ke tagihan: ditanggung BPJS = total − diskon − selisih → pasien membayar selisih.
 */
export async function terapkanKeTagihan(kunjunganId) {
  const info = await infoNaikKelas(kunjunganId);
  if (!info.berlaku) throw BadRequest('Hanya untuk rawat inap pasien JKN');
  if (!info.tagihan) throw NotFound('Tagihan kunjungan');
  if (!info.tersimpan?.naik_kelas) throw BadRequest('Data naik kelas belum disimpan di klaim');
  const selisih = info.hitung.selisih;
  if (selisih == null) throw Conflict('Selisih belum dapat dihitung — lakukan grouping E-Klaim terlebih dahulu (tarif per kelas)');
  const t = info.tagihan;
  const ditanggung = Math.max(0, t.total - t.diskon - selisih);
  await setDitanggung(t.id, ditanggung);
  await query('UPDATE klaim SET selisih_naik_kelas = ?, selisih_sumber = ? WHERE kunjungan_id = ?', [selisih, info.hitung.sumber, kunjunganId]);
  return { tagihan_id: t.id, total: t.total, diskon: t.diskon, ditanggung, selisih, dibayar_pasien: t.total - t.diskon - ditanggung };
}
