/**
 * PORTAL PASIEN — JADWAL & KARTU IMUNISASI ANAK  →  dipasang di /api/v1/portal/imunisasi
 *
 *   GET /portal/imunisasi          status jadwal (KMK HK.01.07/MENKES/1098/2024) + riwayat dosis
 *   GET /portal/imunisasi/kartu    data kartu imunisasi (untuk dicetak/disimpan dari portal)
 *
 * Prefix HARUS di bawah /portal agar cookie `portal_session` (path /api/v1/portal) ikut terkirim.
 * Orang tua/wali membuka data anak lewat akses keluarga (portal_akses_keluarga, hak RIWAYAT) — sesi
 * divalidasi ulang setiap permintaan oleh requirePortal; akses wali dicatat di audit_log.
 *
 * Router ini TIDAK memuat dirinya sendiri (modul imunisasi ber-prefix /imunisasi). Pemasangan oleh
 * koordinator: berkas baru backend/src/modules/portal-imunisasi/module.js berisi
 *     import router from '../imunisasi/portal.routes.js';
 *     export default { prefix: '/portal/imunisasi', router };
 */
import { Router } from 'express';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { requirePortal } from '../portal/portal.auth.js';
import { perluHak } from '../portal/portal.keluarga.js';
import * as jdw from './jadwal.service.js';

const router = Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
router.use(requirePortal);

const reqLite = (req) => ({ ip: req.ip, id: req.id, user: null });
const auditPortal = (req, aksi) =>
  audit(reqLite(req), {
    aksi,
    entitas: 'portal',
    entitasId: req.portal?.pasienId ?? null,
    data: req.portal?.akses ? { fitur: 'imunisasi', wali_pasien_id: req.portal.pemilikId, akses_id: req.portal.akses.id } : { fitur: 'imunisasi' },
  });

/** Bentuk aman untuk portal: tanpa ID internal & catatan klinis petugas (KIPI tidak ditampilkan). */
export function bentukPortal(st) {
  if (!st.tersedia) return { tersedia: false, alasan: st.alasan, pasien: { nama: st.pasien.nama, tanggal_lahir: st.pasien.tanggal_lahir } };
  return {
    tersedia: true,
    anak: st.anak,
    pasien: { nama: st.pasien.nama, tanggal_lahir: st.pasien.tanggal_lahir, jenis_kelamin: st.pasien.jenis_kelamin },
    hari_ini: st.hari_ini,
    usia_bulan: st.usia_bulan,
    idl: st.idl,
    baduta: st.baduta,
    ringkasan: st.ringkasan,
    items: st.items.map((it) => ({
      kode: it.kode,
      label: it.label,
      kategori: it.kategori,
      kelompok: it.kelompok,
      usia_label: it.usia_label,
      status: it.status,
      tgl_rekomendasi: it.tgl_rekomendasi,
      tgl_jatuh_tempo: it.tgl_jatuh_tempo,
      tgl_paling_awal: it.tgl_paling_awal,
      dapat_diberi_sekarang: it.dapat_diberi_sekarang,
      kejar: it.kejar,
      perlu_ulang: Boolean(it.perlu_ulang),
      tanggal_diberikan: it.pemberian?.tanggal ?? null,
    })),
  };
}

router.get('/', perluHak('RIWAYAT'), async (req, res) => {
  const st = await jdw.statusPasien(req.portal.pasienId);
  if (req.portal.akses) await auditPortal(req, 'PORTAL_WALI');
  return ok(res, bentukPortal(st));
});

router.get('/kartu', perluHak('RIWAYAT'), async (req, res) => {
  const k = await jdw.kartu(req.portal.pasienId);
  await auditPortal(req, req.portal.akses ? 'PORTAL_WALI' : 'PORTAL_KARTU_IMN');
  return ok(res, {
    rs: k.rs,
    pasien: { nama: k.pasien.nama, tanggal_lahir: k.pasien.tanggal_lahir, jenis_kelamin: k.pasien.jenis_kelamin, no_rm: k.pasien.no_rm },
    tersedia: k.tersedia,
    idl: k.idl,
    baduta: k.baduta,
    berikutnya: k.berikutnya,
    dicetak: k.dicetak,
    dosis: k.dosis.map((d) => ({ tanggal: d.tanggal, vaksin_nama: d.vaksin_nama, dosis_ke: d.dosis_ke, no_batch: d.no_batch, tempat: d.tempat, petugas: d.petugas, sah: d.sah, sumber: d.sumber })),
  });
});

export default router;
