/**
 * KLASIFIKASI RS MODEL BARU — /api/v1/pengaturan/klasifikasi   (N2-19; aturan & dasar: klasifikasi.rules.js)
 *
 *   GET /pengaturan/klasifikasi      klasifikasi_rs + ringkasan kemampuan pelayanan (master Kompetensi Layanan)
 *                                    + kode tarif E-Klaim turunan/efektif + peringatan konsistensi
 *   PUT /pengaturan/klasifikasi_rs   (generik, pengaturan.routes.js — izin pengaturan.ubah)
 */
import { Router } from 'express';
import { query } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { getAllSettings } from './pengaturan.routes.js';
import { BATAS_PENYESUAIAN_RS_KHUSUS, kodeTarifTurunan, peringatanKlasifikasi, polaTarif, ringkasKompetensi } from './klasifikasi.rules.js';
import { kodeTarifEklaim } from './klasifikasi.service.js';

export const klasifikasiRouter = Router();

klasifikasiRouter.get('/klasifikasi', requireAuth, requirePermission('pengaturan.lihat', 'pengaturan.ubah'), async (_req, res) => {
  const [set, kompetensi, tarif, eklaim] = await Promise.all([
    getAllSettings(),
    query("SELECT kelompok, tingkat, no_penetapan, DATE_FORMAT(berlaku_sampai, '%Y-%m-%d') AS berlaku_sampai, aktif FROM kompetensi_layanan ORDER BY FIELD(tingkat,'PARIPURNA','UTAMA','MADYA','DASAR'), kelompok"),
    kodeTarifEklaim(),
    getIntegrasi('EKLAIM'),
  ]);
  const k = set.klasifikasi_rs;
  const hariIni = formatDate();
  return ok(res, {
    klasifikasi: k,
    kemampuan_pelayanan: { ...ringkasKompetensi(kompetensi, hariIni), rows: kompetensi },
    pola_tarif_efektif: polaTarif(k),
    kode_tarif_turunan: kodeTarifTurunan(k),
    kode_tarif_efektif: tarif,
    batas_penyesuaian_rs_khusus: BATAS_PENYESUAIAN_RS_KHUSUS,
    kelas_lama: set.rumah_sakit.kelas || null,
    peringatan: peringatanKlasifikasi(k, { kompetensi, kodeTarifIntegrasi: String(eklaim?.konfigurasi?.kode_tarif ?? '').trim().toUpperCase(), hariIni }),
  });
});
