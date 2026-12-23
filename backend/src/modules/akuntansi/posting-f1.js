/**
 * JURNAL OTOMATIS PAKET F1.
 *
 *   penggantian_obat.dibayar → Dr Beban penggantian obat (PENGGANTIAN_OBAT.BEBAN, unit = depo)
 *                              / Cr Kas kasir (KAS.TUNAI) | Bank (KAS.TRANSFER)
 *      Pengembalian biaya obat FORNAS/formularium yang terpaksa dibeli pasien JKN di luar karena kosong
 *      (farmasi/kekosongan.service.js, Perpres 82/2018 Ps. 82). Uang KELUAR dari kasir → ikut rekap kas
 *      harian kasir (billing.rekapKasir → penggantian_obat) dengan nominal & tanggal yang sama.
 *
 *   emeterai terbubuh        → Dr Beban bea meterai (EMETERAI.BEBAN) / Cr EMETERAI.KREDIT (postBiayaMeterai)
 *
 * Idempoten (sumber PENGGANTIAN_OBAT / EMETERAI + id); kegagalan (mis. pemetaan belum diatur) masuk
 * akuntansi_posting_gagal dan bisa diposting ulang dari menu Jurnal → Posting gagal.
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { createJurnal, cr, dr, resolveAkun } from './jurnal.service.js';
import { runPosting } from './posting.js';
import { toSen } from './money.js';

export async function postPenggantianObat(kekosonganId) {
  const id = Number(kekosonganId);
  if (!Number.isSafeInteger(id) || id <= 0) return 'KOSONG';
  return runPosting('PENGGANTIAN_OBAT', 'resep_kekosongan', id, async (conn) => {
    const k = await queryOne(
      `SELECT k.id, k.depo_id, k.penggantian_status, k.nominal_disetujui, k.bayar_no_bukti, k.bayar_metode, k.bayar_at, k.bayar_penerima,
              b.nama AS barang_nama, p.no_rm
         FROM resep_kekosongan k JOIN barang b ON b.id = k.barang_id LEFT JOIN pasien p ON p.id = k.pasien_id
        WHERE k.id = ?`,
      [id],
      conn,
    );
    if (!k) throw new AppError(404, 'NOT_FOUND', `Penggantian obat #${id} tidak ditemukan`);
    if (k.penggantian_status !== 'DIBAYAR') return 'KOSONG';
    const nominal = toSen(k.nominal_disetujui);
    if (nominal <= 0) return 'KOSONG';
    const metode = k.bayar_metode === 'TRANSFER' ? 'TRANSFER' : 'TUNAI';
    const beban = await resolveAkun(conn, ['PENGGANTIAN_OBAT.BEBAN'], k.depo_id ?? 0);
    const kas = await resolveAkun(conn, [`KAS.${metode}`, 'KAS.TUNAI']);
    await createJurnal(conn, {
      tanggal: String(k.bayar_at).slice(0, 10),
      jenis: 'OTOMATIS',
      sumber: 'PENGGANTIAN_OBAT',
      refTipe: 'resep_kekosongan',
      refId: id,
      keterangan: `Penggantian obat ${k.bayar_no_bukti} — ${k.barang_nama}${k.no_rm ? ` (RM ${k.no_rm})` : ''} ${metode}`,
      lines: [dr(beban, k.nominal_disetujui, { unitId: k.depo_id ?? null }), cr(kas, k.nominal_disetujui, { keterangan: k.bayar_no_bukti })],
      fallbackPeriodeBuka: true,
    });
    return 'POSTED';
  });
}

/**
 * Bea meterai elektronik terbubuh (modules/emeterai) → Dr EMETERAI.BEBAN / Cr EMETERAI.KREDIT.
 * Nominal = biaya yang dicatat di dokumen (tarif saat dibubuhkan). Setelah jurnal dibuat, jurnal_id ditautkan.
 */
export async function postBiayaMeterai(dokumenId) {
  const id = Number(dokumenId);
  if (!Number.isSafeInteger(id) || id <= 0) return 'KOSONG';
  return runPosting('EMETERAI', 'emeterai_dokumen', id, async (conn) => {
    const d = await queryOne('SELECT * FROM emeterai_dokumen WHERE id = ? FOR UPDATE', [id], conn);
    if (!d) throw new AppError(404, 'NOT_FOUND', `Dokumen e-Meterai #${id} tidak ditemukan`);
    if (d.status !== 'TERBUBUH' || toSen(d.biaya) <= 0) return 'KOSONG';
    const beban = await resolveAkun(conn, ['EMETERAI.BEBAN']);
    const lawan = await resolveAkun(conn, ['EMETERAI.KREDIT']);
    const j = await createJurnal(conn, {
      tanggal: String(d.terbubuh_at ?? d.diproses_at ?? d.tanggal_dokumen).slice(0, 10),
      jenis: 'OTOMATIS',
      sumber: 'EMETERAI',
      refTipe: 'emeterai_dokumen',
      refId: id,
      keterangan: `Bea meterai elektronik ${d.nomor_seri ?? ''} — ${d.jenis_dokumen === 'KUITANSI' ? 'kuitansi' : 'invoice'} ${d.nomor_dokumen}`,
      lines: [dr(beban, d.biaya), cr(lawan, d.biaya, { keterangan: d.nomor_seri ?? undefined })],
      fallbackPeriodeBuka: true,
    });
    await query('UPDATE emeterai_dokumen SET jurnal_id = ? WHERE id = ?', [j.id, id], conn);
    return 'POSTED';
  });
}
