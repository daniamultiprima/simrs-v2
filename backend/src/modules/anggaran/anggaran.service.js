/**
 * ANGGARAN / RKAP / RBA — layanan inti (N3-20).
 *
 * REALISASI = jurnal efektif (POSTED & DIBATALKAN + pembaliknya), TANPA input ganda:
 *  - akun PENDAPATAN : kredit − debit
 *  - akun BEBAN      : debit − kredit
 *  - akun ASET tidak lancar bersaldo normal debit (belanja modal/capex): debit − kredit, kecuali
 *    jurnal pelepasan aset (sumber ASET_PELEPASAN) — pelepasan bukan "penghematan belanja".
 *  Jurnal PENUTUP & SALDO_AWAL tidak dihitung.
 * Pencocokan realisasi (akun, unit) → baris anggaran: baris (akun, unit yang sama) lebih dulu, lalu
 * baris (akun, tingkat RS / unit NULL); tanpa keduanya → "tidak dianggarkan". Karena setiap rupiah
 * jatuh ke tepat satu tempat, Σ realisasi baris + tidak dianggarkan = buku besar (diuji).
 *
 * PERINGATAN saat pencatatan pengeluaran (kas keluar, utang manual, persetujuan jurnal manual):
 * mode PERINGATAN (bawaan) hanya memperingatkan; mode BLOKIR menolak (422 ANGGARAN_TERLAMPAUI) bila
 * melampaui anggaran — untuk RBA BLU/BLUD dengan ambang batas, yang ditolak hanya yang melampaui
 * ambang batas (Permendagri 79/2018 Ps. 74 ayat 5: di atas ambang perlu persetujuan kepala daerah).
 */
import { pool, query, queryOne } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { toSen, fromSen } from '../akuntansi/money.js';
import { EFEKTIF } from '../akuntansi/jurnal.service.js';
import { getBentuk } from '../blu/sap.peta.js';

export const BULAN = ['b01', 'b02', 'b03', 'b04', 'b05', 'b06', 'b07', 'b08', 'b09', 'b10', 'b11', 'b12'];

export const PENGATURAN_DEFAULT = { mode: 'PERINGATAN', ambang_peringatan_persen: 90, blokir_tanpa_anggaran: false };

export async function getPengaturan(conn) {
  const row = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'anggaran'", [], conn);
  return { ...PENGATURAN_DEFAULT, ...(row?.nilai ?? {}) };
}

/** Akun yang boleh dianggarkan: pendapatan, beban, aset tidak lancar bersaldo debit (belanja modal). */
export const SQL_AKUN_ANGGARAN = "(a.tipe IN ('PENDAPATAN','BEBAN') OR (a.tipe = 'ASET' AND a.kategori = 'ASET_TIDAK_LANCAR' AND a.saldo_normal = 'D'))";
export const akunBolehAnggaran = (a) => Boolean(a) && !a.is_header && (a.tipe === 'PENDAPATAN' || a.tipe === 'BEBAN' || (a.tipe === 'ASET' && a.kategori === 'ASET_TIDAK_LANCAR' && a.saldo_normal === 'D'));
/** Kelompok anggaran: PENDAPATAN · BELANJA (beban) · MODAL (capex). */
export const kelompokAkun = (a) => (a.tipe === 'PENDAPATAN' ? 'PENDAPATAN' : a.tipe === 'BEBAN' ? 'BELANJA' : 'MODAL');

/**
 * Bagi nilai tahunan rata ke 12 bulan dalam sen; sisa pembulatan ke Desember. Fungsi murni.
 * @returns {number[]} rupiah per bulan (Σ = total persis)
 */
export function bagiRata(total) {
  const s = toSen(total);
  const dasar = Math.trunc(s / 12);
  const arr = Array(12).fill(dasar);
  arr[11] += s - dasar * 12;
  return arr.map(fromSen);
}

/** Bulan terakhir yang diperhitungkan untuk "anggaran s.d." (1–12). */
export function bulanSampai(tahun, sampai) {
  const y = Number(String(sampai).slice(0, 4));
  if (y < tahun) return 0;
  if (y > tahun) return 12;
  return Number(String(sampai).slice(5, 7));
}

/**
 * Realisasi per (akun, unit, bulan) dari jurnal untuk tahun anggaran s.d. tanggal `sampai`.
 * @returns {Promise<Array<{ akun_id:number, unit_id:number|null, bulan:number, nilai:number(sen), tipe:string, kode:string, nama:string }>>}
 */
export async function realisasiJurnal(tahun, sampai, conn) {
  const dari = `${tahun}-01-01`;
  const akhir = `${tahun}-12-31`;
  const batas = sampai && sampai < akhir ? sampai : akhir;
  if (batas < dari) return [];
  const rows = await query(
    `SELECT d.akun_id, d.unit_id, MONTH(j.tanggal) AS bulan, a.tipe, a.kode, a.nama, a.kategori,
            SUM(d.debit) AS d, SUM(d.kredit) AS k
       FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
      WHERE j.status IN ${EFEKTIF} AND j.jenis NOT IN ('PENUTUP','SALDO_AWAL') AND j.tanggal BETWEEN ? AND ?
        AND ${SQL_AKUN_ANGGARAN}
        AND NOT (a.tipe = 'ASET' AND j.sumber = 'ASET_PELEPASAN')
      GROUP BY d.akun_id, d.unit_id, MONTH(j.tanggal), a.tipe, a.kode, a.nama, a.kategori`,
    [dari, batas],
    conn,
  );
  return rows.map((r) => ({
    akun_id: r.akun_id, unit_id: r.unit_id, bulan: Number(r.bulan), tipe: r.tipe, kode: r.kode, nama: r.nama,
    nilai: r.tipe === 'PENDAPATAN' ? toSen(r.k) - toSen(r.d) : toSen(r.d) - toSen(r.k),
  }));
}

const BARIS_SQL = `SELECT b.*, a.kode AS akun_kode, a.nama AS akun_nama, a.tipe AS akun_tipe, a.kategori AS akun_kategori, u.nama AS unit_nama
  FROM anggaran_baris b JOIN akun a ON a.id = b.akun_id LEFT JOIN unit u ON u.id = b.unit_id`;

export async function barisAnggaran(anggaranId, conn) {
  const rows = await query(`${BARIS_SQL} WHERE b.anggaran_id = ? ORDER BY a.kode, u.nama IS NOT NULL, u.nama`, [anggaranId], conn);
  return rows.map((r) => ({ ...r, kelompok: kelompokAkun({ tipe: r.akun_tipe }), bulan: BULAN.map((k) => Number(r[k])), total: Number(r.total) }));
}

export async function detail(id, conn) {
  const a = await queryOne(
    `SELECT g.*, u1.nama AS dibuat_nama, u2.nama AS diajukan_nama, u3.nama AS diverifikasi_nama, u4.nama AS disetujui_nama, d.versi AS dasar_versi
       FROM anggaran g LEFT JOIN pengguna u1 ON u1.id = g.dibuat_oleh LEFT JOIN pengguna u2 ON u2.id = g.diajukan_oleh
       LEFT JOIN pengguna u3 ON u3.id = g.diverifikasi_oleh LEFT JOIN pengguna u4 ON u4.id = g.disetujui_oleh LEFT JOIN anggaran d ON d.id = g.dasar_id
      WHERE g.id = ?`,
    [id],
    conn,
  );
  if (!a) throw new AppError(404, 'NOT_FOUND', 'Anggaran tidak ditemukan');
  const [baris, riwayat, pergeseran] = await Promise.all([
    barisAnggaran(id, conn),
    query('SELECT r.*, p.nama AS pengguna_nama FROM anggaran_riwayat r LEFT JOIN pengguna p ON p.id = r.pengguna_id WHERE r.anggaran_id = ? ORDER BY r.id DESC LIMIT 200', [id], conn),
    query(
      `SELECT s.*, p1.nama AS diajukan_nama, p2.nama AS diputus_nama,
              CONCAT(a1.kode, ' ', a1.nama, IFNULL(CONCAT(' · ', u1.nama), '')) AS dari_label,
              CONCAT(a2.kode, ' ', a2.nama, IFNULL(CONCAT(' · ', u2.nama), '')) AS ke_label
         FROM anggaran_pergeseran s JOIN anggaran_baris b1 ON b1.id = s.dari_baris_id JOIN akun a1 ON a1.id = b1.akun_id LEFT JOIN unit u1 ON u1.id = b1.unit_id
         JOIN anggaran_baris b2 ON b2.id = s.ke_baris_id JOIN akun a2 ON a2.id = b2.akun_id LEFT JOIN unit u2 ON u2.id = b2.unit_id
         LEFT JOIN pengguna p1 ON p1.id = s.diajukan_oleh LEFT JOIN pengguna p2 ON p2.id = s.diputus_oleh
        WHERE s.anggaran_id = ? ORDER BY s.id DESC`,
      [id],
      conn,
    ),
  ]);
  const sum = (k) => fromSen(baris.filter((b) => b.kelompok === k).reduce((s, b) => s + toSen(b.total), 0));
  return { ...a, ambang_batas_persen: a.ambang_batas_persen == null ? null : Number(a.ambang_batas_persen), baris, riwayat, pergeseran, total: { pendapatan: sum('PENDAPATAN'), belanja: sum('BELANJA'), modal: sum('MODAL') } };
}

/** Anggaran DISETUJUI (aktif) untuk satu tahun, atau null. */
export async function anggaranAktif(tahun, conn) {
  const a = await queryOne("SELECT * FROM anggaran WHERE tahun = ? AND status = 'DISETUJUI'", [tahun], conn);
  if (!a) return null;
  return { ...a, ambang_batas_persen: a.ambang_batas_persen == null ? null : Number(a.ambang_batas_persen), baris: await barisAnggaran(a.id, conn) };
}

/** Cocokkan (akun, unit) ke baris: unit sama → tingkat RS → null. */
function indeksBaris(baris) {
  const m = new Map();
  for (const b of baris) m.set(`${b.akun_id}|${b.unit_id ?? 0}`, b);
  return (akunId, unitId) => m.get(`${akunId}|${unitId ?? 0}`) ?? m.get(`${akunId}|0`) ?? null;
}

/**
 * Realisasi & serapan per baris anggaran s.d. `sampai`.
 * @param {object} g  anggaran (dengan baris)
 * @param {{ sampai?:string, unitIds?:number[]|null, ambangPeringatan?:number }} o
 */
export async function hitungRealisasi(g, { sampai, unitIds = null, ambangPeringatan = 90 } = {}) {
  const tahun = Number(g.tahun);
  const sd = sampai ?? `${tahun}-12-31`;
  const mSd = bulanSampai(tahun, sd);
  const real = await realisasiJurnal(tahun, sd);
  const cari = indeksBaris(g.baris);
  const perBaris = new Map(g.baris.map((b) => [b.id, Array(12).fill(0)]));
  const tidak = new Map();
  const bukuBesar = { PENDAPATAN: 0, BELANJA: 0, MODAL: 0 };
  for (const r of real) {
    bukuBesar[kelompokAkun(r)] += r.nilai;
    const b = cari(r.akun_id, r.unit_id);
    if (b) perBaris.get(b.id)[r.bulan - 1] += r.nilai;
    else {
      const key = `${r.akun_id}|${r.unit_id ?? 0}`;
      const t = tidak.get(key) ?? { akun_id: r.akun_id, unit_id: r.unit_id, kode: r.kode, nama: r.nama, kelompok: kelompokAkun(r), nilai: 0 };
      t.nilai += r.nilai;
      tidak.set(key, t);
    }
  }
  const ambang = g.jenis === 'RBA' && g.ambang_batas_persen != null ? Number(g.ambang_batas_persen) : 0;
  const unitNama = new Map((await query('SELECT id, nama FROM unit WHERE id IN (?)', [[0, ...[...tidak.values()].map((t) => t.unit_id).filter(Boolean)]])).map((u) => [u.id, u.nama]));
  const boleh = (unitId) => !unitIds || (unitId != null && unitIds.includes(Number(unitId)));
  const baris = g.baris.filter((b) => boleh(b.unit_id)).map((b) => {
    const bulanReal = perBaris.get(b.id);
    const realSen = bulanReal.reduce((a, x) => a + x, 0);
    const angSen = toSen(b.total);
    const angSdSen = b.bulan.slice(0, mSd).reduce((a, x) => a + toSen(x), 0);
    const pendapatan = b.kelompok === 'PENDAPATAN';
    const persen = angSen > 0 ? Math.round((realSen / angSen) * 10000) / 100 : null;
    let status = 'NORMAL';
    if (pendapatan) status = angSen > 0 && realSen >= angSen ? 'TERCAPAI' : 'NORMAL';
    else if (angSen === 0 && realSen > 0) status = 'MELAMPAUI';
    else if (ambang > 0 && realSen > Math.round(angSen * (1 + ambang / 100))) status = 'MELAMPAUI_AMBANG';
    else if (realSen > angSen) status = 'MELAMPAUI';
    else if (persen != null && persen >= ambangPeringatan) status = 'MENDEKATI';
    return {
      id: b.id, akun_id: b.akun_id, akun_kode: b.akun_kode, akun_nama: b.akun_nama, unit_id: b.unit_id, unit_nama: b.unit_nama, uraian: b.uraian, kelompok: b.kelompok,
      anggaran: fromSen(angSen), anggaran_sd: fromSen(angSdSen), realisasi: fromSen(realSen), sisa: fromSen(angSen - realSen),
      serapan_persen: persen, capaian_sd_persen: angSdSen > 0 ? Math.round((realSen / angSdSen) * 10000) / 100 : null,
      anggaran_bulan: b.bulan, realisasi_bulan: bulanReal.map(fromSen), status,
    };
  });
  const tidakList = [...tidak.values()].filter((t) => boleh(t.unit_id)).map((t) => ({ ...t, unit_nama: t.unit_id ? unitNama.get(t.unit_id) ?? null : null, nilai: fromSen(t.nilai) })).filter((t) => t.nilai !== 0).sort((a, b) => b.nilai - a.nilai);
  const tot = (k, f) => fromSen(baris.filter((b) => b.kelompok === k).reduce((s, b) => s + toSen(b[f]), 0));
  const totTidak = (k) => fromSen(tidakList.filter((t) => t.kelompok === k).reduce((s, t) => s + toSen(t.nilai), 0));
  const ringkasan = Object.fromEntries(['PENDAPATAN', 'BELANJA', 'MODAL'].map((k) => {
    const ang = tot(k, 'anggaran');
    const rea = tot(k, 'realisasi');
    return [k, { anggaran: ang, realisasi: rea, tidak_dianggarkan: totTidak(k), serapan_persen: ang > 0 ? Math.round((rea / ang) * 10000) / 100 : null, buku_besar: unitIds ? null : fromSen(bukuBesar[k]) }];
  }));
  // Rekonsiliasi (hanya tanpa filter unit): realisasi baris + tidak dianggarkan = buku besar.
  const cocok = unitIds ? null : ['PENDAPATAN', 'BELANJA', 'MODAL'].every((k) => toSen(ringkasan[k].realisasi) + toSen(ringkasan[k].tidak_dianggarkan) === bukuBesar[k]);
  return { tahun, sampai: sd, bulan_sd: mSd, ambang_batas_persen: ambang || null, baris, tidak_dianggarkan: tidakList, ringkasan, cocok_buku_besar: cocok };
}

// ---------------------------------------------------------------------------
// PERINGATAN / BLOKIR SAAT PENCATATAN PENGELUARAN
// ---------------------------------------------------------------------------

/** Realisasi satu baris anggaran (sen) — konsisten dengan aturan pencocokan hitungRealisasi. */
async function realisasiBarisSen(g, b, runner) {
  const params = [`${g.tahun}-01-01`, `${g.tahun}-12-31`, b.akun_id];
  let filterUnit;
  if (b.unit_id) {
    filterUnit = 'AND d.unit_id = ?';
    params.push(b.unit_id);
  } else {
    filterUnit = 'AND (d.unit_id IS NULL OR d.unit_id NOT IN (SELECT x.unit_id FROM anggaran_baris x WHERE x.anggaran_id = ? AND x.akun_id = ? AND x.unit_id IS NOT NULL))';
    params.push(g.id, b.akun_id);
  }
  const [r] = await runner.query(
    `SELECT a.tipe, COALESCE(SUM(d.debit),0) AS d, COALESCE(SUM(d.kredit),0) AS k
       FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
      WHERE j.status IN ${EFEKTIF} AND j.jenis NOT IN ('PENUTUP','SALDO_AWAL') AND j.tanggal BETWEEN ? AND ? AND d.akun_id = ? ${filterUnit}
        AND NOT (a.tipe = 'ASET' AND j.sumber = 'ASET_PELEPASAN')
      GROUP BY a.tipe`,
    params,
  );
  const row = r[0];
  if (!row) return 0;
  return toSen(row.d) - toSen(row.k);
}

/**
 * Periksa baris jurnal pengeluaran terhadap anggaran aktif tahun `tanggal`.
 * @param {*} conn koneksi transaksi pemanggil (null = tanpa transaksi)
 * @param {{ tanggal:string, lines:Array<{ akunId:number, unitId?:number|null, debit:number, kredit:number }> }} p  nilai dalam SEN
 * @returns {Promise<{ aktif:boolean, mode:string, blokir:boolean, peringatan:any[] }>}
 */
export async function cekAnggaran(conn, { tanggal, lines }) {
  conn = conn ?? undefined; // helper query() hanya memakai pool bawaan bila undefined
  const tahun = Number(String(tanggal).slice(0, 4));
  const cfg = await getPengaturan(conn);
  const g = await queryOne("SELECT * FROM anggaran WHERE tahun = ? AND status = 'DISETUJUI'", [tahun], conn);
  if (!g) return { aktif: false, mode: cfg.mode, blokir: false, peringatan: [] };
  // Jumlahkan kenaikan pengeluaran per (akun, unit) dari baris debit akun beban/belanja modal.
  const akunIds = [...new Set(lines.map((l) => l.akunId))];
  if (!akunIds.length) return { aktif: true, mode: cfg.mode, blokir: false, peringatan: [] };
  const akun = new Map((await query('SELECT id, kode, nama, tipe, kategori, saldo_normal, is_header FROM akun WHERE id IN (?)', [akunIds], conn)).map((a) => [a.id, a]));
  const naik = new Map();
  for (const l of lines) {
    const a = akun.get(l.akunId);
    if (!a || !akunBolehAnggaran(a) || a.tipe === 'PENDAPATAN') continue;
    const delta = (l.debit ?? 0) - (l.kredit ?? 0);
    if (delta === 0) continue;
    const key = `${l.akunId}|${l.unitId ?? 0}`;
    naik.set(key, { akun: a, unitId: l.unitId ?? null, nilai: (naik.get(key)?.nilai ?? 0) + delta });
  }
  const baris = await query('SELECT * FROM anggaran_baris WHERE anggaran_id = ?', [g.id], conn);
  const cari = indeksBaris(baris);
  const bentuk = await getBentuk(conn);
  const ambang = g.jenis === 'RBA' && bentuk.bentuk !== 'SWASTA' && g.ambang_batas_persen != null ? Number(g.ambang_batas_persen) : 0;
  const peringatan = [];
  let blokir = false;
  const unitNama = async (id) => (id ? (await queryOne('SELECT nama FROM unit WHERE id = ?', [id], conn))?.nama ?? null : null);
  for (const n of naik.values()) {
    if (n.nilai <= 0) continue; // pengembalian/pengurangan beban tidak perlu diperiksa
    const b = cari(n.akun.id, n.unitId);
    if (!b) {
      peringatan.push({ status: 'TIDAK_DIANGGARKAN', akun_kode: n.akun.kode, akun_nama: n.akun.nama, unit_nama: await unitNama(n.unitId), transaksi: fromSen(n.nilai), anggaran: 0, realisasi: null, sisa: null, pesan: `${n.akun.kode} ${n.akun.nama} tidak ada di anggaran ${tahun}` });
      if (cfg.blokir_tanpa_anggaran && cfg.mode === 'BLOKIR') blokir = true;
      continue;
    }
    // Mode BLOKIR: kunci baris anggaran agar dua pencatatan bersamaan diperiksa bergiliran, lalu baca
    // realisasi dengan koneksi BARU (snapshot terbaru setelah transaksi lain yang memegang kunci commit).
    if (cfg.mode === 'BLOKIR' && conn) await queryOne('SELECT id FROM anggaran_baris WHERE id = ? FOR UPDATE', [b.id], conn);
    const realSen = await realisasiBarisSen(g, b, cfg.mode === 'BLOKIR' ? pool : (conn ?? pool));
    const angSen = toSen(b.total);
    const setelah = realSen + n.nilai;
    const batasSen = Math.round(angSen * (1 + ambang / 100));
    let status = null;
    if (ambang > 0 && setelah > batasSen) status = 'MELAMPAUI_AMBANG';
    else if (setelah > angSen) status = 'MELAMPAUI';
    else if (angSen > 0 && (setelah / angSen) * 100 >= Number(cfg.ambang_peringatan_persen)) status = 'MENDEKATI';
    if (!status) continue;
    const persen = angSen > 0 ? Math.round((setelah / angSen) * 10000) / 100 : null;
    const un = b.unit_id ? await unitNama(b.unit_id) : null;
    peringatan.push({
      status, akun_kode: n.akun.kode, akun_nama: n.akun.nama, unit_nama: un, transaksi: fromSen(n.nilai), anggaran: fromSen(angSen),
      realisasi: fromSen(realSen), setelah: fromSen(setelah), sisa: fromSen(angSen - setelah), serapan_persen: persen,
      batas_ambang: ambang > 0 ? fromSen(batasSen) : null,
      pesan: status === 'MENDEKATI'
        ? `Serapan ${n.akun.kode}${un ? ` (${un})` : ''} menjadi ${persen}% dari anggaran`
        : `${n.akun.kode} ${n.akun.nama}${un ? ` (${un})` : ''} melampaui ${status === 'MELAMPAUI_AMBANG' ? 'ambang batas ' : ''}anggaran sebesar ${fromSen(setelah - (status === 'MELAMPAUI_AMBANG' ? batasSen : angSen)).toLocaleString('id-ID')}`,
    });
    if (cfg.mode === 'BLOKIR' && ((ambang > 0 && status === 'MELAMPAUI_AMBANG') || (ambang === 0 && status === 'MELAMPAUI'))) blokir = true;
  }
  return { aktif: true, mode: cfg.mode, blokir, peringatan };
}

/**
 * Penjaga dipanggil jalur pencatatan pengeluaran (di dalam transaksinya, SEBELUM jurnal ditulis /
 * diposting). Lempar 422 bila diblokir; selain itu kembalikan daftar peringatan (bisa kosong).
 * Tabel anggaran belum ada (migrasi 731 belum dijalankan) → tidak memeriksa.
 */
export async function periksaAnggaran(conn, { tanggal, lines }) {
  let r;
  try {
    r = await cekAnggaran(conn, { tanggal: String(tanggal).slice(0, 10), lines });
  } catch (err) {
    if (err?.code === 'ER_NO_SUCH_TABLE') return [];
    throw err;
  }
  if (r.blokir) {
    const pesan = r.peringatan.filter((p) => p.status !== 'MENDEKATI').map((p) => p.pesan).join('; ');
    throw new AppError(422, 'ANGGARAN_TERLAMPAUI', `Pencatatan ditolak: ${pesan}. Ajukan pergeseran/revisi anggaran${r.peringatan.some((p) => p.status === 'MELAMPAUI_AMBANG') ? ' atau persetujuan kepala daerah (melampaui ambang batas)' : ''}.`, { anggaran: pesan });
  }
  return r.peringatan;
}

/** Tanggal default "s.d." realisasi: hari ini bila di tahun anggaran, selain itu akhir tahun. */
export function sampaiDefault(tahun) {
  const h = formatDate();
  return Number(h.slice(0, 4)) === Number(tahun) ? h : `${tahun}-12-31`;
}
