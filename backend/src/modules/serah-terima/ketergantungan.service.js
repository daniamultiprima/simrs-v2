/**
 * KLASIFIKASI KETERGANTUNGAN PASIEN per shift & KEBUTUHAN TENAGA PERAWAT (Douglas) vs JADWAL DINAS SDM.
 *
 * Sensus pasien ruang per shift = segmen kunjungan_bed di kamar ruang itu yang beririsan dengan
 * interval shift (pasien pindah/pulang di tengah shift tetap dihitung pada shift itu).
 * Kategori pasien pada shift = penilaian shift itu; bila belum ada, penilaian terakhir ≤ 24 jam
 * sebelumnya DIBAWA (ditandai); selebihnya "belum dinilai" dan TIDAK ikut dihitung (diperingatkan).
 *
 * Perawat terjadwal = pegawai aktif berprofesi perawat/bidan (nakes.profesi PERAWAT/BIDAN, atau jabatan
 * PRW/BDN bila belum tertaut nakes) yang terjadwal (sdm_jadwal, unit ruang itu) pada shift SDM yang
 * jam kerjanya mencakup TITIK TENGAH shift dinas tersebut — sehingga shift non-dinas (mis. N 08–16)
 * atau shift 12 jam ikut terhitung pada periode yang dilaluinya. Pegawai dengan cuti DISETUJUI pada
 * tanggal jadwalnya tidak dihitung.
 */
import { query } from '../../db/pool.js';
import { ValidationError } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { intervalShift } from '../sdm/jadwal.logic.js';
import { NAMA_PEGAWAI_SQL } from '../sdm/common.js';
import { KATEGORI, bandingkanJadwal, kebutuhanDouglas } from './ketergantungan.calc.js';
import { fmtDt, intervalDinas } from './sbar.calc.js';
import { daftarShift } from './shift.service.js';

const parse = (s) => new Date(String(s).replace(' ', 'T'));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const geser = (tanggal, n) => {
  const [y, m, d] = tanggal.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
};
export const MAKS_HARI_REKAP = 62;

/** Daftar slot (tanggal × shift dinas) dalam rentang. */
export function bangunSlot(shifts, dari, sampai) {
  const slot = [];
  for (let t = dari; t <= sampai; t = geser(t, 1)) {
    for (const s of shifts) {
      const iv = intervalDinas(t, s);
      if (iv) slot.push({ tanggal: t, shift_id: Number(s.shift_id), shift_nama: s.nama, periode: s.periode, mulai: iv.mulai, selesai: iv.selesai });
    }
  }
  return slot;
}

/**
 * Hitung sensus, kategori, kebutuhan & perawat terjadwal untuk slot-slot satu ruang.
 * @returns {Promise<Array<object>>} satu hasil per slot (urutan sama)
 */
export async function hitungSlot(unitId, slot, { rinci = false, user = null } = {}) {
  if (!slot.length) return [];
  const minMulai = new Date(Math.min(...slot.map((s) => s.mulai.getTime())));
  const maxSelesai = new Date(Math.max(...slot.map((s) => s.selesai.getTime())));
  const maxMulai = new Date(Math.max(...slot.map((s) => s.mulai.getTime())));
  const tglAwal = geser(ymd(minMulai), -1);
  const tglAkhir = ymd(maxSelesai);

  const [segmen, nilai, jadwal] = await Promise.all([
    query(
      `SELECT kb.kunjungan_id, kb.masuk_at, kb.keluar_at, k.status, k.waktu_selesai, p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.is_rahasia,
              CONCAT(km.nama, ' / ', tt.kode) AS bed_nama
         FROM kunjungan_bed kb
         JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id
         JOIN kamar km ON km.id = tt.kamar_id
         JOIN kunjungan k ON k.id = kb.kunjungan_id
         JOIN pasien p ON p.id = k.pasien_id
        WHERE km.unit_id = ? AND k.jenis = 'RI' AND k.status <> 'BATAL'
          AND kb.masuk_at < ? AND (kb.keluar_at IS NULL OR kb.keluar_at > ?)`,
      [unitId, fmtDt(maxSelesai), fmtDt(minMulai)],
    ),
    query(
      `SELECT kp.kunjungan_id, kp.kategori, kp.mulai_shift, DATE_FORMAT(kp.tanggal, '%Y-%m-%d') AS tanggal, kp.shift_id
         FROM ketergantungan_pasien kp
        WHERE kp.kunjungan_id IN (SELECT kb.kunjungan_id FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
                                   WHERE km.unit_id = ? AND kb.masuk_at < ? AND (kb.keluar_at IS NULL OR kb.keluar_at > ?))
          AND kp.mulai_shift >= ? AND kp.mulai_shift <= ?
        ORDER BY kp.mulai_shift DESC`,
      [unitId, fmtDt(maxSelesai), fmtDt(minMulai), fmtDt(new Date(minMulai.getTime() - 24 * 3_600_000)), fmtDt(maxMulai)],
    ),
    query(
      `SELECT j.pegawai_id, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, s.kode, s.jam_mulai, s.jam_selesai, s.is_libur, ${NAMA_PEGAWAI_SQL('pg')} AS nama
         FROM sdm_jadwal j
         JOIN sdm_shift s ON s.id = j.shift_id
         JOIN sdm_pegawai pg ON pg.id = j.pegawai_id AND pg.aktif = 1 AND pg.deleted_at IS NULL
         LEFT JOIN nakes n ON n.id = pg.nakes_id
         LEFT JOIN sdm_jabatan jb ON jb.id = pg.jabatan_id
        WHERE j.unit_id = ? AND j.tanggal BETWEEN ? AND ? AND s.is_libur = 0
          AND (n.profesi IN ('PERAWAT','BIDAN') OR (pg.nakes_id IS NULL AND jb.kode IN ('PRW','BDN')))
          AND NOT EXISTS (SELECT 1 FROM sdm_cuti c WHERE c.pegawai_id = j.pegawai_id AND c.status = 'DISETUJUI' AND j.tanggal BETWEEN c.tanggal_mulai AND c.tanggal_selesai)`,
      [unitId, tglAwal, tglAkhir],
    ),
  ]);

  const lihatRahasia = user ? hasPermission(user.izin, 'akses.rahasia') : false;
  const ivJadwal = jadwal.map((j) => ({ ...j, iv: intervalShift(j) })).filter((j) => j.iv);
  return slot.map((sl) => {
    const tengah = new Date((sl.mulai.getTime() + sl.selesai.getTime()) / 2);
    // Sensus: unik per kunjungan.
    const pasien = new Map();
    for (const sg of segmen) {
      const masuk = parse(sg.masuk_at);
      const keluar = sg.keluar_at ? parse(sg.keluar_at) : null;
      if (!(masuk < sl.selesai && (!keluar || keluar > sl.mulai))) continue;
      // Kunjungan selesai dengan segmen bed tidak ditutup (data lama): hanya sampai waktu selesai.
      if (sg.status === 'SELESAI' && sg.waktu_selesai && parse(sg.waktu_selesai) <= sl.mulai) continue;
      if (!pasien.has(sg.kunjungan_id)) pasien.set(sg.kunjungan_id, sg);
    }
    const jumlah = { MINIMAL: 0, PARSIAL: 0, TOTAL: 0 };
    let belum = 0;
    let dibawa = 0;
    const daftar = [];
    for (const [kid, sg] of pasien) {
      const batasBawah = sl.mulai.getTime() - 24 * 3_600_000;
      const n = nilai.find((x) => Number(x.kunjungan_id) === Number(kid) && parse(x.mulai_shift).getTime() <= sl.mulai.getTime() && parse(x.mulai_shift).getTime() >= batasBawah);
      const sumber = !n ? 'BELUM' : n.tanggal === sl.tanggal && Number(n.shift_id) === sl.shift_id ? 'SHIFT_INI' : 'DIBAWA';
      if (n) jumlah[n.kategori] += 1;
      else belum += 1;
      if (sumber === 'DIBAWA') dibawa += 1;
      if (rinci) {
        const rahasia = Boolean(sg.is_rahasia) && !lihatRahasia;
        daftar.push({ kunjungan_id: Number(kid), no_rm: sg.no_rm, pasien_nama: rahasia ? 'Pasien rahasia' : sg.pasien_nama, bed_nama: sg.bed_nama, kategori: n?.kategori ?? null, sumber });
      }
    }
    const kb = kebutuhanDouglas(jumlah, sl.periode);
    const perawat = new Map();
    for (const j of ivJadwal) if (j.iv.start <= tengah && j.iv.end > tengah) perawat.set(j.pegawai_id, j.nama);
    const cmp = bandingkanJadwal(kb.kebutuhan, perawat.size);
    // Ada pasien belum dinilai → kebutuhan masih di bawah nilai sebenarnya; jangan disimpulkan "lebih/sesuai".
    if (belum > 0) cmp.status = 'BELUM_LENGKAP';
    return {
      tanggal: sl.tanggal,
      shift_id: sl.shift_id,
      shift_nama: sl.shift_nama,
      periode: sl.periode,
      mulai: fmtDt(sl.mulai),
      selesai: fmtDt(sl.selesai),
      jumlah_pasien: pasien.size,
      ...jumlah,
      belum_dinilai: belum,
      dibawa,
      jam_perawat: kb.jam_perawat,
      kebutuhan: kb.kebutuhan,
      terjadwal: perawat.size,
      ...cmp,
      ...(rinci ? { pasien: daftar.sort((a, b) => String(a.bed_nama ?? '').localeCompare(String(b.bed_nama ?? ''))), perawat: [...perawat.values()].sort() } : {}),
    };
  });
}

/** Satu ruang, satu shift — dengan rincian pasien & nama perawat terjadwal. */
export async function kebutuhanShift(user, unitId, tanggal, shiftId) {
  const shifts = await daftarShift();
  const s = shifts.find((x) => Number(x.shift_id) === Number(shiftId));
  if (!s) throw ValidationError({ shift_id: 'Shift bukan shift dinas keperawatan yang aktif' });
  const [hasil] = await hitungSlot(unitId, bangunSlot([s], tanggal, tanggal), { rinci: true, user });
  return hasil;
}

/** Rekap rentang tanggal semua shift dinas (tren & ekspor). */
export async function rekap(unitId, dari, sampai) {
  if (sampai < dari) throw ValidationError({ sampai: 'Tanggal akhir harus setelah tanggal awal' });
  const hari = Math.round((Date.parse(`${sampai}T00:00:00`) - Date.parse(`${dari}T00:00:00`)) / 86_400_000) + 1;
  if (hari > MAKS_HARI_REKAP) throw ValidationError({ sampai: `Rentang maksimal ${MAKS_HARI_REKAP} hari` });
  const shifts = await daftarShift();
  if (!shifts.length) throw ValidationError({ shift_id: 'Pemetaan shift dinas keperawatan belum diatur' });
  const baris = await hitungSlot(unitId, bangunSlot(shifts, dari, sampai));
  const total = { shift: baris.length, kurang: baris.filter((b) => b.status === 'KURANG').length, lebih: baris.filter((b) => b.status === 'LEBIH').length, belum_dinilai: baris.reduce((a, b) => a + b.belum_dinilai, 0) };
  const perKategori = Object.fromEntries(KATEGORI.map((k) => [k, baris.reduce((a, b) => a + b[k], 0)]));
  return { baris, ringkasan: { ...total, ...perKategori } };
}
