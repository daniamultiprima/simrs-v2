/**
 * KASIR × PENJAMIN JKN (BPJS Kesehatan).
 *
 * Dasar (dicek Nov 2026):
 *  - Perpres 82/2018 Ps. 68: fasilitas kesehatan mitra DILARANG menarik biaya dari peserta selama
 *    peserta mendapat manfaat sesuai haknya → bagian JKN TIDAK dibayar di kasir; tagihan ditutup
 *    sebagai piutang klaim JKN (diajukan lewat E-Klaim, Ps. 76–77: maks. 6 bulan setelah layanan).
 *  - Yang boleh dibayar pasien hanya selisih naik kelas atas permintaan sendiri (Ps. 51; Permenkes
 *    3/2023 Ps. 48 — dalam satu tagihan, tidak dipecah) atau layanan di luar manfaat JKN.
 *
 * Saat finalisasi: tagihan BPJS (satu penjamin) → ditanggung = total − diskon − selisih naik kelas
 * tersimpan di klaim, KECUALI kasir sudah mengisi bagian ditanggung secara manual (dipertahankan).
 * Multi-penjamin (COB) tetap lewat porsi-penjamin.js.
 *
 * SEMUA fungsi tulis WAJIB dipanggil di dalam transaksi dengan baris tagihan terkunci.
 */
import { query, queryOne } from '../../db/pool.js';

const rp = (n) => Math.round(Number(n ?? 0));

export const LABEL_NAIK = { kelas_1: 'Kelas 1', kelas_2: 'Kelas 2', vip: 'VIP (di atas kelas 1)', vvip: 'VVIP' };

/** Baris klaim JKN sebuah kunjungan (null bila belum dibuat). */
async function klaimKunjungan(conn, kunjunganId) {
  return queryOne(
    `SELECT id, status, tarif_klaim, naik_kelas, naik_kelas_payor, selisih_naik_kelas, selisih_sumber, nominal_disetujui, nominal_dibayar
       FROM klaim WHERE kunjungan_id = ?`,
    [kunjunganId],
    conn,
  );
}

/** Status selisih naik kelas: TIDAK_ADA | TERHITUNG | MENUNGGU (naik kelas tercatat, selisih belum dihitung). */
export function statusSelisih(kl) {
  if (!kl?.naik_kelas) return 'TIDAK_ADA';
  return kl.selisih_naik_kelas == null ? 'MENUNGGU' : 'TERHITUNG';
}

/**
 * Info JKN untuk layar kasir (detail tagihan). null bila bukan tagihan kunjungan BPJS.
 * @param {*} conn
 * @param {{ kunjungan_id:number|null, penjamin_jenis:string, total:number, diskon:number }} t
 */
export async function infoJknTagihan(conn, t) {
  if (t?.penjamin_jenis !== 'BPJS' || !t.kunjungan_id) return null;
  const [kl, k] = await Promise.all([
    klaimKunjungan(conn, t.kunjungan_id),
    queryOne('SELECT k.jenis, kh.nama AS hak_kelas_nama, kl.nama AS kelas_nama FROM kunjungan k LEFT JOIN kelas kh ON kh.id = k.kelas_hak_id LEFT JOIN kelas kl ON kl.id = k.kelas_id WHERE k.id = ?', [t.kunjungan_id], conn),
  ]);
  const st = statusSelisih(kl);
  const selisih = st === 'TERHITUNG' ? rp(kl.selisih_naik_kelas) : 0;
  return {
    jenis_kunjungan: k?.jenis ?? null,
    hak_kelas_nama: k?.jenis === 'RI' ? k?.hak_kelas_nama ?? null : null,
    kelas_rawat_nama: k?.jenis === 'RI' ? k?.kelas_nama ?? null : null,
    klaim_id: kl?.id ?? null,
    klaim_status: kl?.status ?? null,
    tarif_klaim: kl?.tarif_klaim == null ? null : rp(kl.tarif_klaim),
    nominal_disetujui: kl?.nominal_disetujui == null ? null : rp(kl.nominal_disetujui),
    nominal_dibayar: kl?.nominal_dibayar == null ? null : rp(kl.nominal_dibayar),
    naik_kelas: kl?.naik_kelas ?? null,
    naik_kelas_label: kl?.naik_kelas ? LABEL_NAIK[kl.naik_kelas] ?? kl.naik_kelas : null,
    naik_kelas_payor: kl?.naik_kelas ? kl.naik_kelas_payor ?? 'peserta' : null,
    selisih_naik_kelas: selisih,
    selisih_status: st,
    /** Nilai ditanggung JKN bila dihitung otomatis sekarang (total − diskon − selisih naik kelas). */
    ditanggung_otomatis: Math.max(0, rp(t.total) - rp(t.diskon) - selisih),
  };
}

/**
 * Finalisasi tagihan BPJS satu penjamin: isi bagian ditanggung JKN otomatis.
 * @param {*} conn
 * @param {number} tagihanId
 * @param {{ manual?: boolean, ditanggungManual?: number }} [opsi] kondisi tagihan SEBELUM finalisasi
 * @returns {Promise<null | { ditanggung:number, selisih:number, selisih_status:string, manual:boolean }>} null = bukan BPJS
 */
export async function terapkanJknJikaAda(conn, tagihanId, { manual = false, ditanggungManual = 0 } = {}) {
  const t = await queryOne(
    'SELECT t.id, t.kunjungan_id, t.total, t.diskon, t.ditanggung, t.dibayar, pj.jenis AS penjamin_jenis FROM tagihan t JOIN penjamin pj ON pj.id = t.penjamin_id WHERE t.id = ?',
    [tagihanId],
    conn,
  );
  if (!t || t.penjamin_jenis !== 'BPJS' || !t.kunjungan_id) return null;
  const kl = await klaimKunjungan(conn, t.kunjungan_id);
  const st = statusSelisih(kl);
  const selisih = st === 'TERHITUNG' ? rp(kl.selisih_naik_kelas) : 0;
  // Nilai manual kasir (mis. "Terapkan ke tagihan" naik kelas) dipertahankan.
  if (manual && rp(ditanggungManual) > 0) return { ditanggung: rp(t.ditanggung), selisih, selisih_status: st, manual: true };
  const ditanggung = Math.max(0, rp(t.total) - rp(t.diskon) - selisih);
  // Bagian pasien tidak boleh lebih kecil dari yang sudah dibayar (mis. uang muka selisih naik kelas).
  const ditanggungAman = Math.min(ditanggung, Math.max(0, rp(t.total) - rp(t.diskon) - rp(t.dibayar)));
  await query('UPDATE tagihan SET ditanggung = ? WHERE id = ?', [ditanggungAman, tagihanId], conn);
  return { ditanggung: ditanggungAman, selisih, selisih_status: st, manual: false };
}

/**
 * Penutupan tagihan BPJS sebagai piutang klaim: tolak bila naik kelas tercatat tetapi selisihnya
 * belum dihitung — menutup tagihan sekarang berarti selisih tidak pernah tertagih (satu tagihan,
 * Permenkes 3/2023 Ps. 48 ayat 11).
 * @returns {Promise<string|null>} alasan penolakan, null = boleh
 */
export async function alasanTolakTutupJkn(conn, tagihanId) {
  const t = await queryOne('SELECT t.kunjungan_id, pj.jenis AS penjamin_jenis FROM tagihan t JOIN penjamin pj ON pj.id = t.penjamin_id WHERE t.id = ?', [tagihanId], conn);
  if (!t || t.penjamin_jenis !== 'BPJS' || !t.kunjungan_id) return null;
  const kl = await klaimKunjungan(conn, t.kunjungan_id);
  if (statusSelisih(kl) === 'MENUNGGU') {
    return 'Naik kelas JKN tercatat tetapi selisih biayanya belum dihitung (menunggu grouping). Hitung selisih di Klaim → Naik kelas lalu "Terapkan ke tagihan" sebelum menutup tagihan.';
  }
  return null;
}
