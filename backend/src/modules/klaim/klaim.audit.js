/**
 * AUDIT KLAIM PRA-KIRIM (seperti pemeriksaan otomatis sebelum klaim dikirim ke BPJS).
 *
 * Setiap aturan menghasilkan { kode, severity: 'error'|'peringatan', ok, pesan, detail? }.
 *  - error      → klaim TIDAK boleh difinalkan sampai diperbaiki
 *  - peringatan → boleh lanjut, tetapi berisiko pending/dispute saat verifikasi BPJS
 *
 * Aturan disusun dari penyebab pending klaim yang paling umum: diagnosis utama
 * tidak ada, resume medis tidak lengkap, CPPT tidak diverifikasi DPJP, SEP tidak
 * ada / tanggal pulang SEP belum diperbarui, LOS tidak wajar, readmisi ≤ 30 hari
 * dengan diagnosis sama (indikasi fragmentasi), SEP ganda, prosedur tanpa tindakan,
 * selisih tarif ekstrem, obat non-FORNAS, hasil penunjang belum selesai.
 */
import { query, queryOne } from '../../db/pool.js';
import { cekKodingKunjungan } from '../master/icd.koding.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { aturanKlaimElektronik } from '../klaim-elektronik/kelengkapan.js';

/** Diagnosa & prosedur efektif: hasil koder (klaim.koding) bila ada, jika tidak dari RME. */
export async function kodingEfektif(kunjunganId, klaim) {
  if (klaim?.koding?.diagnosa?.length) return klaim.koding;
  const diagnosa = await query(`SELECT icd10_kode AS kode, tipe FROM diagnosa WHERE kunjungan_id = ? ORDER BY tipe = 'PRIMER' DESC, id`, [kunjunganId]);
  const prosedur = await query('SELECT icd9_kode AS kode FROM prosedur WHERE kunjungan_id = ? ORDER BY id', [kunjunganId]);
  return { diagnosa, prosedur };
}

const hariAntara = (a, b) => (new Date(String(b).replace(' ', 'T')) - new Date(String(a).replace(' ', 'T'))) / 86_400_000;

/**
 * Jalankan semua aturan audit.
 * @returns {Promise<{ hasil: Array, error: number, peringatan: number, lolos: boolean }>}
 */
export async function auditKlaim(kunjunganId, klaim = null) {
  const k = await queryOne(
    `SELECT k.*, pj.jenis AS penjamin_jenis FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.id = ?`,
    [kunjunganId],
  );
  const hasil = [];
  const add = (kode, severity, ok, pesan, detail) => hasil.push({ kode, severity, ok, pesan, detail });
  if (!k) return { hasil: [], error: 1, peringatan: 0, lolos: false };
  const ri = k.jenis === 'RI';
  const koding = await kodingEfektif(kunjunganId, klaim);

  // 1. Diagnosis utama
  const primer = koding.diagnosa.find((d) => d.tipe === 'PRIMER') ?? (klaim?.koding ? koding.diagnosa[0] : null);
  add('DIAGNOSA_PRIMER', 'error', Boolean(primer), primer ? `Diagnosis utama ${primer.kode}` : 'Diagnosis utama (ICD-10) belum diisi');

  // 2. Resume medis
  const resume = await queryOne(
    `SELECT a.id FROM asesmen a JOIN form_template t ON t.id = a.template_id WHERE a.kunjungan_id = ? AND t.kode = 'RESUME_MEDIS' AND a.deleted_at IS NULL LIMIT 1`,
    [kunjunganId],
  );
  add('RESUME_MEDIS', ri ? 'error' : 'peringatan', Boolean(resume), resume ? 'Resume medis tersedia' : 'Resume medis belum dibuat');

  // 3. CPPT terverifikasi DPJP
  const cppt = await queryOne('SELECT COUNT(*) AS total, SUM(is_verified = 0) AS belum FROM cppt WHERE kunjungan_id = ? AND deleted_at IS NULL', [kunjunganId]);
  const belum = Number(cppt.belum ?? 0);
  add('CPPT_VERIFIKASI', 'peringatan', belum === 0, belum ? `${belum} dari ${cppt.total} catatan CPPT belum diverifikasi DPJP` : 'Semua CPPT terverifikasi');

  // 4. SEP & tanggal pulang SEP
  // Payor non-JKN (N1-08, mis. Jaminan Bayi Baru Lahir) memakai nomor klaim generate_claim_number, bukan SEP.
  if (klaim?.payor_kode && klaim.payor_kode !== 'JKN') {
    add('SEP', 'error', Boolean(klaim.nomor_klaim), klaim.nomor_klaim ? `Nomor klaim E-Klaim ${klaim.nomor_klaim} (payor ${klaim.payor_kode})` : 'Nomor klaim E-Klaim (generate_claim_number) belum dibuat untuk payor non-JKN');
  } else add('SEP', 'error', Boolean(k.no_sep), k.no_sep ? `SEP ${k.no_sep}` : 'Nomor SEP belum ada');
  if (ri && k.no_sep && !(klaim?.payor_kode && klaim.payor_kode !== 'JKN')) {
    const dok = await queryOne("SELECT JSON_UNQUOTE(JSON_EXTRACT(respons, '$.tglPulangSep')) AS tgl FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ?", [k.no_sep]);
    const tgl = dok?.tgl && dok.tgl !== 'null' ? dok.tgl : null;
    add('SEP_TGL_PULANG', 'error', Boolean(tgl), tgl ? `Tanggal pulang SEP diperbarui (${tgl})` : 'Tanggal pulang di SEP belum diperbarui (Bridging BPJS → SEP → Update tgl pulang)');
  }

  // 5. LOS wajar
  if (k.waktu_selesai) {
    const los = hariAntara(k.waktu_daftar, k.waktu_selesai);
    if (los < 0) add('LOS', 'error', false, 'Tanggal pulang lebih awal dari tanggal masuk');
    else if (!ri && los > 1) add('LOS', 'peringatan', false, `Kunjungan rawat jalan/IGD berlangsung ${los.toFixed(1)} hari — periksa status pulang`);
    else add('LOS', 'peringatan', true, ri ? `Lama rawat ${Math.max(1, Math.ceil(los))} hari` : 'Durasi kunjungan wajar');
  } else {
    add('LOS', 'error', false, 'Pasien belum dipulangkan (waktu selesai kosong)');
  }

  // 6. Readmisi ≤ 30 hari dengan diagnosis utama sama (indikasi fragmentasi)
  if (primer) {
    const re = await queryOne(
      `SELECT k2.no_registrasi, k2.waktu_selesai FROM kunjungan k2 JOIN diagnosa d ON d.kunjungan_id = k2.id AND d.tipe = 'PRIMER'
        WHERE k2.pasien_id = ? AND k2.id <> ? AND k2.jenis = ? AND k2.status = 'SELESAI' AND d.icd10_kode = ?
          AND k2.waktu_selesai BETWEEN DATE_SUB(?, INTERVAL 30 DAY) AND ? LIMIT 1`,
      [k.pasien_id, k.id, k.jenis, primer.kode, k.waktu_daftar, k.waktu_daftar],
    );
    add('READMISI', 'peringatan', !re, re ? `Kunjungan ${re.no_registrasi} dengan diagnosis sama selesai ≤ 30 hari sebelumnya (berisiko dianggap fragmentasi)` : 'Tidak ada readmisi ≤ 30 hari dengan diagnosis sama');
  }

  // 7. SEP ganda di hari & poli yang sama
  const dobel = await queryOne(
    `SELECT no_registrasi FROM kunjungan WHERE pasien_id = ? AND id <> ? AND unit_id = ? AND DATE(waktu_daftar) = DATE(?) AND no_sep IS NOT NULL AND status <> 'BATAL' LIMIT 1`,
    [k.pasien_id, k.id, k.unit_id, k.waktu_daftar],
  );
  add('SEP_GANDA', 'error', !dobel, dobel ? `Ada kunjungan lain (${dobel.no_registrasi}) dengan SEP di poli & tanggal yang sama` : 'Tidak ada SEP ganda');

  // 8. Prosedur ICD-9 tanpa tindakan pendukung
  if (koding.prosedur.length) {
    const tindakan = await query(
      'SELECT DISTINCT l.icd9_kode FROM tindakan t JOIN layanan l ON l.id = t.layanan_id WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL',
      [kunjunganId],
    );
    const adaTindakan = tindakan.length > 0;
    const kodeTindakan = new Set(tindakan.map((t) => t.icd9_kode).filter(Boolean));
    const tanpa = koding.prosedur.filter((p) => kodeTindakan.size && !kodeTindakan.has(p.kode)).map((p) => p.kode);
    add('PROSEDUR_TINDAKAN', 'peringatan', adaTindakan && tanpa.length === 0,
      !adaTindakan ? 'Prosedur dikoding tetapi tidak ada tindakan tercatat' : tanpa.length ? `Prosedur tanpa tindakan bertarif yang cocok: ${tanpa.join(', ')}` : 'Prosedur didukung tindakan', tanpa);
  }

  // 9. Selisih tarif RS vs hasil grouper
  if (klaim?.tarif_klaim) {
    const rasio = Number(klaim.tarif_rs) / Number(klaim.tarif_klaim);
    const wajar = rasio >= 0.5 && rasio <= 1.5;
    add('SELISIH_TARIF', 'peringatan', wajar, `Tarif RS ${Math.round(rasio * 100)}% dari tarif klaim${wajar ? '' : ' — periksa kelengkapan koding / tagihan'}`);
  }

  // 10. Obat non-FORNAS untuk pasien JKN
  if (k.penjamin_jenis === 'BPJS') {
    const non = await query(
      `SELECT DISTINCT b.nama FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' AND b.jenis = 'OBAT' AND b.is_fornas = 0`,
      [kunjunganId],
    );
    add('FORNAS', 'peringatan', non.length === 0, non.length ? `Obat di luar FORNAS: ${non.map((n) => n.nama).join(', ')}` : 'Semua obat sesuai FORNAS', non.map((n) => n.nama));
  }

  // 11. Hasil penunjang belum selesai
  const order = await query("SELECT no_order, jenis FROM order_penunjang WHERE kunjungan_id = ? AND status NOT IN ('SELESAI','BATAL')", [kunjunganId]);
  add('HASIL_PENUNJANG', 'peringatan', order.length === 0, order.length ? `Hasil belum divalidasi: ${order.map((o) => o.no_order).join(', ')}` : 'Semua hasil penunjang selesai', order.map((o) => o.no_order));

  // 12. Tagihan final
  const tg = await queryOne('SELECT status FROM tagihan WHERE kunjungan_id = ?', [kunjunganId]);
  add('TAGIHAN', 'peringatan', tg && tg.status !== 'TERBUKA', tg ? `Tagihan ${tg.status}` : 'Tagihan belum terbentuk');

  // 13. Aturan koding ICD-10 (master/icd.rules.js): penyebab luar sbg utama = error (WHO Vol. 2);
  //     asterisk/accpdx=N sbg utama, kode kategori, jenis kelamin, umur, gejala sbg utama (MB3),
  //     cedera tanpa penyebab luar = peringatan.
  if (koding.diagnosa.length) {
    const temuan = await cekKodingKunjungan(kunjunganId, koding.diagnosa.map((d, i) => ({ kode: d.kode, tipe: d.tipe ?? (i === 0 && klaim?.koding ? 'PRIMER' : d.tipe) })));
    const err = temuan.filter((t) => t.severity === 'error');
    const warn = temuan.filter((t) => t.severity !== 'error');
    if (err.length) add('KODING_ICD', 'error', false, err.map((t) => t.pesan).join('; '), err);
    add('KODING_ICD_ATURAN', 'peringatan', warn.length === 0, warn.length ? warn.map((t) => t.pesan).join('; ') : 'Koding ICD-10 sesuai aturan (jenis kelamin, umur, asterisk, diagnosis utama)', warn);
  }

  // 14–15. Klaim elektronik (SEB 2026): resume ber-TTE DPJP & berkas E-Klaim (file_upload) —
  //        error/peringatan diatur di Pengaturan Klaim Elektronik (modules/klaim-elektronik/kelengkapan.js).
  const eklaim = await getIntegrasi('EKLAIM').catch(() => null);
  hasil.push(...(await aturanKlaimElektronik(k, klaim, { eklaimAktif: Boolean(eklaim?.aktif) })));

  // 16. SITB (N1-06): diagnosis TB A15–A19 wajib tervalidasi nomor register SITB sebelum claim_final
  //     (E-Klaim E2066). Peringatan di sini; finalisasi diblokir di klaim.service bila E-Klaim aktif.
  if (koding.diagnosa.some((d) => /^A1[5-9]/i.test(String(d.kode ?? '')))) {
    const v = klaim?.sitb_status === 'VALID';
    add('SITB', 'peringatan', v, v ? `Nomor register SITB ${klaim.sitb_no_register} tervalidasi` : klaim?.sitb_no_register ? `Nomor register SITB ${klaim.sitb_no_register} ${klaim.sitb_status === 'INVALID' ? 'TIDAK VALID' : 'belum divalidasi'} — validasi sebelum final` : 'Diagnosis TB: isi & validasi nomor register SITB sebelum final');
  }

  const error = hasil.filter((h) => !h.ok && h.severity === 'error').length;
  const peringatan = hasil.filter((h) => !h.ok && h.severity === 'peringatan').length;
  return { hasil, error, peringatan, lolos: error === 0 };
}
