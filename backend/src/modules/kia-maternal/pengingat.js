/**
 * PENGINGAT ANC & NIFAS (WA/email) lewat antrean notifikasi bersama (modules/notifikasi —
 * hanya MENGIMPOR picuUntukPasien, yang memakai antrikan()). Template bawaan migrasi 805
 * (KIA_ANC_PENGINGAT_WA pemicu KIA_PENGINGAT_ANC, KIA_KF_PENGINGAT_WA pemicu KIA_PENGINGAT_KF)
 * NONAKTIF — selama tidak ada template aktif untuk pemicunya, fungsi di sini tidak mengirim apa pun.
 * Izin notifikasi pasien, opt-out, batas per jam & anti-duplikat (uq_notif_ref) ditangani antrikan().
 *
 * Jadwal kirim: H-1 pukul 08.00 sebelum tanggal ANC yang disarankan; KF berikutnya pada hari pertama
 * jendelanya pukul 08.00. Tanggal yang sudah lewat tidak diantrikan.
 */
import { query, queryOne } from '../../db/pool.js';
import { formatDate } from '../../utils/date.js';
import { picuUntukPasien } from '../notifikasi/notifikasi.service.js';
import { jadwalKf, kunjunganBerikutnya, tambahHari } from './maternal.rules.js';

export const PEMICU_ANC = 'KIA_PENGINGAT_ANC';
export const PEMICU_KF = 'KIA_PENGINGAT_KF';

const adaTemplate = async (pemicu) => Boolean(await queryOne('SELECT id FROM notifikasi_template WHERE pemicu = ? AND aktif = 1 LIMIT 1', [pemicu]));
const tglIndo = (t) => {
  const [y, m, d] = String(t).split('-');
  return `${d}/${m}/${y}`;
};

/** Antrikan pengingat ANC berikutnya untuk kehamilan (setelah ANC dicatat). */
export async function jadwalkanPengingatAnc(kehamilanId) {
  if (!(await adaTemplate(PEMICU_ANC))) return { dikirim: false, alasan: 'Template pengingat ANC tidak aktif' };
  const keh = await queryOne('SELECT * FROM kia_kehamilan WHERE id = ?', [kehamilanId]);
  if (!keh || keh.status !== 'AKTIF') return { dikirim: false, alasan: 'Kehamilan tidak aktif' };
  const anc = await query('SELECT id, tanggal, trimester, is_dokter, usg FROM kia_anc WHERE kehamilan_id = ? ORDER BY tanggal, id', [kehamilanId]);
  if (!anc.length) return { dikirim: false, alasan: 'Belum ada ANC' };
  const hari = formatDate();
  const next = kunjunganBerikutnya(keh, anc, hari);
  if (!next || next.terlambat) return { dikirim: false, alasan: 'Tidak ada jadwal mendatang' };
  const kirim = tambahHari(next.tanggal, -1);
  if (kirim <= hari) return { dikirim: false, alasan: 'Jadwal terlalu dekat' };
  const hasil = await picuUntukPasien({
    pemicu: PEMICU_ANC,
    pasienId: keh.pasien_id,
    data: { tanggal: tglIndo(next.tanggal), uk: next.uk_minggu ?? '-' },
    refTipe: 'kia_anc_ingat',
    refId: anc[anc.length - 1].id, // satu pengingat per kunjungan ANC terakhir
    kirimSetelah: `${kirim} 08:00:00`,
  });
  return { dikirim: hasil.some((h) => h.id), hasil };
}

/** Antrikan pengingat KF berikutnya (setelah persalinan dicatat / setelah kunjungan nifas). */
export async function jadwalkanPengingatKf(kehamilanId) {
  if (!(await adaTemplate(PEMICU_KF))) return { dikirim: false, alasan: 'Template pengingat KF tidak aktif' };
  const keh = await queryOne('SELECT * FROM kia_kehamilan WHERE id = ?', [kehamilanId]);
  const wp = keh?.waktu_persalinan ?? (keh?.status === 'SELESAI' && keh.tanggal_selesai ? `${keh.tanggal_selesai} 00:00:00` : null);
  if (!wp) return { dikirim: false, alasan: 'Waktu persalinan belum ada' };
  const nifas = await query('SELECT id, ke, waktu FROM kia_nifas WHERE kehamilan_id = ?', [kehamilanId]);
  const hari = formatDate();
  // KF1 berlangsung saat masih dirawat; pengingat hanya untuk KF2–KF4 yang jendelanya belum mulai.
  const kf = jadwalKf(wp, nifas, hari).find((j) => j.ke > 1 && j.status === 'AKAN_DATANG' && j.mulai > hari);
  if (!kf) return { dikirim: false, alasan: 'Tidak ada jendela KF mendatang' };
  const hasil = await picuUntukPasien({
    pemicu: PEMICU_KF,
    pasienId: keh.pasien_id,
    data: { kf: `KF${kf.ke}`, mulai: tglIndo(kf.mulai), akhir: tglIndo(kf.akhir) },
    refTipe: `kia_kf${kf.ke}`,
    refId: keh.id,
    kirimSetelah: `${kf.mulai} 08:00:00`,
  });
  return { dikirim: hasil.some((h) => h.id), hasil };
}
