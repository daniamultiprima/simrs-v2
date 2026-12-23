/**
 * Pembuatan tiket hak subjek data — dipakai loket (petugas) & portal pasien.
 * Nomor tiket harian `PSD-YYYYMMDD-0001`; tenggat verifikasi = diterima + jam_verifikasi.
 * Tenggat layanan (3×24 jam bawaan) baru dihitung setelah identitas & otorisasi diverifikasi.
 */
import { query, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDateTime } from '../../utils/date.js';
import { logPermintaan, pengaturanPdp, tambahJam } from './pdp.service.js';

/** @returns {Promise<number>} id tiket */
export async function buatPermintaan(b, penggunaId) {
  const cfg = await pengaturanPdp();
  const diterima = b.diterima_at ?? formatDateTime(new Date());
  return transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'PSD');
    const r = await query(
      `INSERT INTO pdp_permintaan (no_tiket, jenis, sumber, pasien_id, pemohon_nama, pemohon_hubungan, pemohon_identitas_jenis, pemohon_identitas_no,
         pemohon_hp, pemohon_email, uraian, rincian, diterima_at, tenggat_verifikasi_at, sla_jam, pic_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        no, b.jenis, b.sumber ?? 'LOKET', b.pasien_id ?? null, b.pemohon_nama, b.pemohon_hubungan ?? 'DIRI_SENDIRI', b.pemohon_identitas_jenis ?? null, b.pemohon_identitas_no ?? null,
        b.pemohon_hp ?? null, b.pemohon_email ?? null, b.uraian, b.rincian ? JSON.stringify(b.rincian) : null, diterima, tambahJam(diterima, cfg.jam_verifikasi),
        Number(cfg.sla_jam?.[b.jenis] ?? 72), b.pic_id ?? null, penggunaId ?? null,
      ],
      conn,
    );
    await logPermintaan(r.insertId, 'DITERIMA', `Sumber ${b.sumber ?? 'LOKET'}`, penggunaId ?? null, conn);
    return r.insertId;
  });
}
