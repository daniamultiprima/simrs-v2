/**
 * Inti register giro/cek yang dipakai modul lain tanpa ketergantungan melingkar
 * (hutang.js, hutang-lanjut.js, piutang.js, jurnal.routes.js, kontrak/invoice.service.js).
 *
 * Metode "dibukukan saat cair": giro TERDAFTAR mencadangkan sebagian sisa utang/piutang — pembayaran lain atas
 * utang/piutang yang sama hanya boleh sebesar sisa − cadangan, agar tidak dibayar dua kali ketika giro cair.
 */
import { query } from '../../db/pool.js';
import { toSen } from './money.js';

/**
 * Cadangan giro TERDAFTAR per utang/piutang (dalam sen).
 * Pemanggil sudah mengunci baris utang/piutang (FOR UPDATE) sehingga pendaftaran giro & pembayaran berjalan berurutan.
 * @returns {Promise<Map<number, number>>}
 */
export async function cadanganGiro(conn, refTipe, ids, { kecualiGiroId = null } = {}) {
  const daftar = [...new Set((ids ?? []).map(Number).filter(Boolean))];
  const map = new Map();
  if (!daftar.length) return map;
  const rows = await query(
    `SELECT ga.ref_id, SUM(ga.jumlah) AS jumlah FROM giro_alokasi ga JOIN giro g ON g.id = ga.giro_id
      WHERE g.status = 'TERDAFTAR' AND ga.ref_tipe = ? AND ga.ref_id IN (?) AND g.id <> ? GROUP BY ga.ref_id`,
    [refTipe, daftar, kecualiGiroId ?? 0],
    conn,
  );
  for (const r of rows) map.set(Number(r.ref_id), toSen(r.jumlah));
  return map;
}

/**
 * Jurnal hasil pencairan giro dibatalkan (pembayaran utang / penerimaan piutang dibatalkan setelah cair, mis. warkat
 * ternyata ditolak bank setelah dibukukan) → status giro ikut menjadi BATAL agar register tidak menyatakan "cair".
 */
export async function tandaiGiroJurnalBatal(conn, jurnalId, alasan, userId = null) {
  if (!jurnalId) return;
  await query(
    `UPDATE giro SET status = 'BATAL', alasan = LEFT(CONCAT('[dibatalkan setelah cair] ', ?), 255), diputus_oleh = ?, diputus_at = NOW()
      WHERE jurnal_id = ? AND status = 'CAIR'`,
    [alasan ?? '', userId, jurnalId],
    conn,
  );
}
