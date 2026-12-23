/**
 * PENGATURAN BENTUK PENGELOLAAN KEUANGAN & PEMETAAN EFEKTIF AKUN SAK → POS SAP.
 *
 * Bentuk pengelolaan (akuntansi_pengaturan kunci `bentuk_pengelolaan`):
 *   SWASTA (bawaan) — laporan basis SAP & SP3B NONAKTIF (409 SAP_NONAKTIF);
 *   BLU   — RS vertikal/K-L (PMK 220/2016, SAKTI);
 *   BLUD  — RSUD (Permendagri 79/2018, SIPD).
 * Anggaran/RKAP & costing berlaku untuk semua bentuk.
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { pemetaanBawaan } from './sap.pos.js';

export const BENTUK = ['SWASTA', 'BLU', 'BLUD'];

export const BENTUK_DEFAULT = {
  bentuk: 'SWASTA',
  nama_satker: '',
  kode_satker: '',
  kode_skpd: '',
  pemimpin_nama: '',
  pemimpin_nip: '',
  pejabat_keuangan_nama: '',
  pejabat_keuangan_nip: '',
  dasar_penetapan: '',
};

/** Pengaturan bentuk pengelolaan keuangan (selalu objek lengkap). */
export async function getBentuk(conn) {
  const row = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'bentuk_pengelolaan'", [], conn);
  const v = { ...BENTUK_DEFAULT, ...(row?.nilai ?? {}) };
  if (!BENTUK.includes(v.bentuk)) v.bentuk = 'SWASTA';
  return v;
}

/** Lempar 409 bila RS bukan BLU/BLUD (fitur laporan SAP opsional). */
export async function assertSapAktif(conn) {
  const b = await getBentuk(conn);
  if (b.bentuk === 'SWASTA') {
    throw new AppError(409, 'SAP_NONAKTIF', 'Laporan basis SAP hanya untuk RS berbentuk BLU/BLUD. Ubah "Bentuk pengelolaan keuangan" di Laporan SAP → Pengaturan bila RS Anda BLU/BLUD.');
  }
  return b;
}

/** Semua pos SAP. */
export async function muatPos(conn) {
  return query('SELECT id, kode, kode_resmi, nama, laporan, kelompok, urutan, bawaan, aktif, keterangan FROM sap_pos ORDER BY laporan, urutan, kode', [], conn);
}

/**
 * Pemetaan efektif semua akun rinci: baris eksplisit `sap_pemetaan` bila ada, selain itu bawaan.
 * @returns {Promise<{ pos: any[], posById: Map<number, any>, akun: any[], peta: Map<number, { lra:any|null, lo:any|null, neraca:any|null, sumber:'EKSPLISIT'|'BAWAAN' }> }>}
 */
export async function petaEfektif(conn) {
  const [pos, akun, eksplisit] = await Promise.all([
    muatPos(conn),
    query('SELECT id, kode, nama, tipe, saldo_normal, kategori, arus_kas, is_header, aktif FROM akun ORDER BY kode', [], conn),
    query('SELECT akun_id, lra_pos_id, lo_pos_id, neraca_pos_id, keterangan FROM sap_pemetaan', [], conn),
  ]);
  const posById = new Map(pos.map((p) => [p.id, p]));
  const posByKode = new Map(pos.map((p) => [p.kode, p]));
  const eks = new Map(eksplisit.map((e) => [e.akun_id, e]));
  const peta = new Map();
  for (const a of akun) {
    if (a.is_header) continue;
    const e = eks.get(a.id);
    if (e) {
      peta.set(a.id, { lra: posById.get(e.lra_pos_id) ?? null, lo: posById.get(e.lo_pos_id) ?? null, neraca: posById.get(e.neraca_pos_id) ?? null, sumber: 'EKSPLISIT', keterangan: e.keterangan });
    } else {
      const b = pemetaanBawaan(a);
      peta.set(a.id, { lra: posByKode.get(b.lra) ?? null, lo: posByKode.get(b.lo) ?? null, neraca: posByKode.get(b.neraca) ?? null, sumber: 'BAWAAN', keterangan: null });
    }
    // Akun kas = sumber arus kas, tidak pernah punya pos LRA.
    if (a.arus_kas === 'KAS' && a.tipe === 'ASET') peta.get(a.id).lra = null;
  }
  return { pos, posById, posByKode, akun, peta };
}
