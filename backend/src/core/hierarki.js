/**
 * PERSETUJUAN BERJENJANG berbasis hierarki pengguna.
 *
 * Seorang pengguna boleh menyetujui pengajuan (cuti, permintaan pembelian,
 * jurnal manual, dsb.) milik pengguna lain bila:
 *   1. ia berada di rantai atasan pemohon (pengguna.atasan_id, naik maks 6 tingkat), ATAU
 *   2. levelnya lebih tinggi dari pemohon DAN punya izin persetujuan modul tsb, ATAU
 *   3. ia Super Admin.
 * Tidak ada yang boleh menyetujui pengajuannya sendiri.
 */
import { query, queryOne } from '../db/pool.js';
import { Forbidden } from './errors.js';
import { hasPermission } from '../config/permissions.js';

/** Daftar id atasan (langsung → paling atas) dari seorang pengguna. */
export async function rantaiAtasan(userId, maks = 6) {
  const chain = [];
  let current = userId;
  for (let i = 0; i < maks; i++) {
    const row = await queryOne('SELECT atasan_id FROM pengguna WHERE id = ?', [current]);
    if (!row?.atasan_id || chain.includes(row.atasan_id)) break;
    chain.push(row.atasan_id);
    current = row.atasan_id;
  }
  return chain;
}

/**
 * Lempar 403 bila `approver` tidak berhak menyetujui pengajuan milik `pemohonId`.
 * @param {object} approver  req.user
 * @param {number} pemohonId id pengguna pembuat pengajuan
 * @param {string} izinSetuju mis. 'sdm.setujui'
 */
export async function assertCanApprove(approver, pemohonId, izinSetuju) {
  if (approver.id === pemohonId) throw Forbidden('Pengajuan tidak boleh disetujui oleh pembuatnya sendiri');
  if (approver.peran.level >= 100) return;
  if ((await rantaiAtasan(pemohonId)).includes(approver.id)) return;
  const [p] = await query('SELECT r.level FROM pengguna u JOIN peran r ON r.id = u.peran_id WHERE u.id = ?', [pemohonId]);
  if (p && approver.peran.level > p.level && hasPermission(approver.izin, izinSetuju)) return;
  throw Forbidden('Anda bukan atasan pemohon atau tidak memiliki wewenang persetujuan');
}
