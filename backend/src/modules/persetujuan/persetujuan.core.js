/**
 * PERSETUJUAN BERBASIS NILAI (maker–checker) — migrasi 824.
 *
 * Modul pemilik aksi memanggil `mintaPersetujuanBila()` SEBELUM menjalankan aksi; bila nominal melebihi batas
 * (Pengaturan Akuntansi kunci `persetujuan`, 0 = nonaktif) dibuat pengajuan berisi data aksi dan aksi tidak
 * dijalankan. Modul pemilik mendaftarkan PELAKSANA (`daftarkanPelaksana`) yang menjalankan aksi aslinya saat
 * pengajuan disetujui — dengan validasi ulang penuh (periode, sisa, status). Pola registri ini menghindari impor
 * melingkar (persetujuan → akuntansi/billing/logistik → persetujuan).
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { getPengaturanAkt } from '../akuntansi/coa.js';

/** Jenis pengajuan: label, kunci batas di pengaturan `persetujuan`, izin penyetuju. */
export const JENIS_PERSETUJUAN = {
  KAS_KELUAR: { label: 'Kas/bank keluar', kunci: 'kas_keluar', izin: 'akuntansi.setujui' },
  BAYAR_HUTANG: { label: 'Pembayaran utang pemasok', kunci: 'bayar_hutang', izin: 'akuntansi.setujui' },
  PO_LOGISTIK: { label: 'Penerbitan PO logistik', kunci: 'po_logistik', izin: 'logistik.setujui' },
  DISKON_KASIR: { label: 'Diskon tagihan pasien', kunci: 'diskon_kasir', izin: 'kasir.diskon_setuju' },
};

const pelaksana = new Map();

/**
 * @param {keyof typeof JENIS_PERSETUJUAN} jenis
 * @param {(conn: any, data: any, ctx: { pengajuId: number, penyetujuId: number, pengajuan: any }) => Promise<any>} fn
 *   dijalankan di dalam transaksi persetujuan; kembalikan ringkasan hasil (disimpan sebagai JSON).
 */
export function daftarkanPelaksana(jenis, fn) {
  if (!JENIS_PERSETUJUAN[jenis]) throw new Error(`Jenis persetujuan tidak dikenal: ${jenis}`);
  pelaksana.set(jenis, fn);
}

/** Batas (rupiah) untuk jenis; 0 = tanpa persetujuan. */
export async function batasPersetujuan(jenis, conn) {
  const set = await getPengaturanAkt('persetujuan', conn);
  return Math.max(0, Number(set[JENIS_PERSETUJUAN[jenis].kunci] ?? 0));
}

/**
 * Bila nominal > batas → buat pengajuan (dalam transaksi pemanggil) dan kembalikan ringkasannya; selain itu null
 * (pemanggil melanjutkan aksi). `kecuali`: true bila aksi sedang dijalankan oleh pelaksana persetujuan.
 */
export async function mintaPersetujuanBila(conn, { jenis, nominal, refTipe = null, refId = null, ringkasan, data, userId, kecuali = false }) {
  if (kecuali) return null;
  const batas = await batasPersetujuan(jenis, conn);
  const sen = (x) => Math.round(Number(x || 0) * 100);
  if (!(batas > 0) || sen(nominal) <= sen(batas)) return null;
  if (refId) {
    const ada = await queryOne("SELECT no_pengajuan FROM persetujuan_nilai WHERE jenis = ? AND ref_tipe = ? AND ref_id = ? AND status = 'DIAJUKAN' LIMIT 1", [jenis, refTipe, refId], conn);
    if (ada) throw Conflict(`Sudah ada pengajuan ${ada.no_pengajuan} yang menunggu persetujuan untuk data ini`);
  }
  const no = await nextDailyNo(conn, 'PSN');
  const r = await query(
    'INSERT INTO persetujuan_nilai (no_pengajuan, jenis, ref_tipe, ref_id, nominal, batas, ringkasan, data, diajukan_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [no, jenis, refTipe, refId, Number(nominal), batas, String(ringkasan).slice(0, 255), JSON.stringify(data ?? {}), userId],
    conn,
  );
  return {
    menunggu_persetujuan: true,
    pengajuan_id: r.insertId,
    no_pengajuan: no,
    batas,
    pesan: `${JENIS_PERSETUJUAN[jenis].label} Rp ${Number(nominal).toLocaleString('id-ID')} melebihi batas Rp ${batas.toLocaleString('id-ID')} — diajukan (${no}) dan dijalankan setelah disetujui.`,
  };
}

const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? {});

/** Setujui → jalankan aksi asli dalam transaksi yang sama. Gagal → seluruhnya dibatalkan, pengajuan tetap DIAJUKAN. */
export async function setujui(conn, id, user, catatan = null) {
  const row = await queryOne('SELECT * FROM persetujuan_nilai WHERE id = ? FOR UPDATE', [id], conn);
  if (!row) throw NotFound('Pengajuan');
  if (row.status !== 'DIAJUKAN') throw Conflict(`Pengajuan ${row.no_pengajuan} berstatus ${row.status}`);
  if (Number(row.diajukan_oleh) === Number(user.id)) throw Forbidden('Pengajuan harus disetujui oleh pengguna lain (bukan pengaju)');
  const j = JENIS_PERSETUJUAN[row.jenis];
  if (!hasPermission(user.izin, j.izin)) throw Forbidden(`Menyetujui ${j.label.toLowerCase()} memerlukan izin ${j.izin}`);
  const fn = pelaksana.get(row.jenis);
  if (!fn) throw Conflict(`Pelaksana ${row.jenis} belum terdaftar`);
  const hasil = await fn(conn, parseJson(row.data), { pengajuId: Number(row.diajukan_oleh), penyetujuId: user.id, pengajuan: row });
  await query("UPDATE persetujuan_nilai SET status = 'DISETUJUI', diputus_oleh = ?, diputus_at = NOW(), catatan = ?, hasil = ? WHERE id = ?", [user.id, catatan, JSON.stringify(hasil ?? null), id], conn);
  return { id: row.id, no_pengajuan: row.no_pengajuan, jenis: row.jenis, status: 'DISETUJUI', hasil };
}

export async function tolak(conn, id, user, catatan) {
  const row = await queryOne('SELECT * FROM persetujuan_nilai WHERE id = ? FOR UPDATE', [id], conn);
  if (!row) throw NotFound('Pengajuan');
  if (row.status !== 'DIAJUKAN') throw Conflict(`Pengajuan ${row.no_pengajuan} berstatus ${row.status}`);
  const j = JENIS_PERSETUJUAN[row.jenis];
  if (!hasPermission(user.izin, j.izin)) throw Forbidden(`Menolak ${j.label.toLowerCase()} memerlukan izin ${j.izin}`);
  await query("UPDATE persetujuan_nilai SET status = 'DITOLAK', diputus_oleh = ?, diputus_at = NOW(), catatan = ? WHERE id = ?", [user.id, catatan, id], conn);
  return { id: row.id, no_pengajuan: row.no_pengajuan, status: 'DITOLAK' };
}

/** Pengaju menarik pengajuannya (atau penyetuju membatalkannya). */
export async function batalkan(conn, id, user, catatan) {
  const row = await queryOne('SELECT * FROM persetujuan_nilai WHERE id = ? FOR UPDATE', [id], conn);
  if (!row) throw NotFound('Pengajuan');
  if (row.status !== 'DIAJUKAN') throw Conflict(`Pengajuan ${row.no_pengajuan} berstatus ${row.status}`);
  if (Number(row.diajukan_oleh) !== Number(user.id) && !hasPermission(user.izin, JENIS_PERSETUJUAN[row.jenis].izin)) throw Forbidden('Hanya pengaju atau penyetuju yang dapat membatalkan');
  await query("UPDATE persetujuan_nilai SET status = 'DIBATALKAN', diputus_oleh = ?, diputus_at = NOW(), catatan = ? WHERE id = ?", [user.id, catatan, id], conn);
  return { id: row.id, no_pengajuan: row.no_pengajuan, status: 'DIBATALKAN' };
}
