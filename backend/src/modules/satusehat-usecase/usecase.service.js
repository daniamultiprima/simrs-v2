/**
 * Antrean fase use case program SATUSEHAT (paket B2). Fase SMPK/KIA/KIA_LANJUT/KELAHIRAN/GIGI/MCU/PROGRAM/REGISTRI
 * TIDAK diantrekan pada setiap kunjungan pulang (agar antrean tidak dipenuhi baris kosong) — hanya bila
 * datanya ada: saat data sumber disimpan/diverifikasi, saat kunjungan selesai, atau lewat pindai ulang.
 * Pemrosesan memakai worker & processRow SATUSEHAT yang sama (coba ulang, prasyarat, idempoten).
 */
import { query } from '../../db/pool.js';
import { getIntegrasi } from '../../core/integrasi.js';
import * as svc from '../satusehat/satusehat.service.js';
import { FASE_USECASE } from '../satusehat/builders/usecase-dasar.js';

/** SQL deteksi data per fase (parameter: kunjungan_id). */
const DETEKSI = {
  SMPK: "SELECT 1 FROM smpk s JOIN surat su ON su.id = s.surat_id AND su.deleted_at IS NULL WHERE s.kunjungan_id = ? LIMIT 1",
  KIA: `SELECT 1 FROM kia_kelahiran kl WHERE kl.kunjungan_id = ? OR kl.bayi_kunjungan_id = ?
        UNION SELECT 1 FROM kia_neonatal n WHERE n.kunjungan_id = ? AND JSON_CONTAINS(n.kegiatan, '"shk"') LIMIT 1`,
  KIA_LANJUT: `SELECT 1 FROM kia_anc WHERE kunjungan_id = ? UNION SELECT 1 FROM kia_nifas WHERE kunjungan_id = ?
        UNION SELECT 1 FROM kia_skrining_bbl s JOIN kunjungan k ON k.id = s.kunjungan_id AND k.pasien_id = s.pasien_id WHERE s.kunjungan_id = ?
        UNION SELECT 1 FROM kia_bbl_esensial e JOIN kunjungan k ON k.id = e.kunjungan_id AND k.pasien_id = e.pasien_id WHERE e.kunjungan_id = ?
        UNION SELECT 1 FROM kia_kunjungan_neonatal n JOIN kunjungan k ON k.id = n.kunjungan_id AND k.pasien_id = n.pasien_id WHERE n.kunjungan_id = ?
        UNION SELECT 1 FROM usg_pemeriksaan u WHERE u.kunjungan_id = ? AND u.jenis = 'OBSTETRI' AND u.status = 'FINAL' LIMIT 1`,
  KELAHIRAN: "SELECT 1 FROM kia_kelahiran kl JOIN kia_kelahiran_akta a ON a.kia_kelahiran_id = kl.id WHERE kl.kunjungan_id = ? AND a.status = 'SIAP' LIMIT 1",
  GIGI: "SELECT 1 FROM odonto_pemeriksaan WHERE kunjungan_id = ? AND status = 'FINAL' LIMIT 1",
  MCU: "SELECT 1 FROM mcu_peserta WHERE kunjungan_id = ? AND status = 'SELESAI' LIMIT 1",
  PROGRAM: "SELECT 1 FROM surveilans_kasus WHERE kunjungan_id = ? AND program IN ('SITB','SIHA') AND status IN ('SIAP','PROSES','TERKIRIM','DILAPORKAN_MANUAL','GAGAL') LIMIT 1",
  REGISTRI: "SELECT 1 FROM registri_kjsu_kasus WHERE kunjungan_id = ? AND status = 'TERVERIFIKASI' LIMIT 1",
};
const jumlahParam = (fase) => (DETEKSI[fase].match(/\?/g) ?? []).length;

/** Fase use case yang datanya ADA untuk kunjungan ini. */
export async function faseBerdata(kunjunganId) {
  const out = [];
  for (const fase of FASE_USECASE) {
    const r = await query(DETEKSI[fase], Array(jumlahParam(fase)).fill(kunjunganId));
    if (r.length) out.push(fase);
  }
  return out;
}

/**
 * Antrekan (atau antrekan ulang) fase use case untuk satu kunjungan. Baris yang sedang PROSES tidak diubah.
 * @param {{ proses?: boolean }} opt proses=true → langsung diproses (tanpa menunggu worker) bila integrasi aktif
 */
export async function antrekan(kunjunganId, fases, { proses = true } = {}) {
  const daftar = (fases ?? []).filter((f) => FASE_USECASE.includes(f));
  if (!kunjunganId || !daftar.length) return false;
  await svc.enqueue(kunjunganId, daftar);
  await query(
    `UPDATE satusehat_antrian SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL, prasyarat = NULL
      WHERE kunjungan_id = ? AND resource IN (?) AND status <> 'PROSES'`,
    [kunjunganId, daftar],
  );
  if (proses && (await getIntegrasi('SATUSEHAT')).aktif) {
    // Jangan menahan respons HTTP pengguna untuk panggilan jaringan ke SATUSEHAT.
    setImmediate(() => svc.prosesKunjungan(kunjunganId).catch((e) => console.error('[satusehat usecase]', e.message)));
  }
  return true;
}

/** Status antrean fase tertentu untuk satu kunjungan (untuk ditampilkan di form sumber). */
export async function statusFase(kunjunganId, fase) {
  const [r] = await query(
    'SELECT id, status, attempts, last_error, prasyarat, catatan, terkirim_at, updated_at FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = ?',
    [kunjunganId, fase],
  );
  if (!r) return null;
  const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  return { ...r, prasyarat: parse(r.prasyarat), catatan: parse(r.catatan) };
}
