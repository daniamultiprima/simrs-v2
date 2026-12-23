/**
 * DOKTER TERSEDIA UNTUK PENDAFTARAN — pemilih dokter di wizard Pendaftaran Kunjungan.
 *
 *   GET /kunjungan/dokter-tersedia?jenis=RJ|IGD
 *
 * RAWAT JALAN: satu baris per (poli, dokter) yang punya jadwal_dokter HARI INI. Dokter dengan >1 sesi
 * di poli yang sama digabung (kuota = jumlah semua sesi, sama dengan pengecekan di buatAntrean);
 * jam yang ditampilkan = sesi yang sedang berjalan, atau sesi berikutnya, atau sesi terakhir.
 *
 * GAWAT DARURAT: dokter jaga unit IGD — jadwal dinas SDM (sdm_jadwal + sdm_shift, termasuk shift malam
 * kemarin yang masih berjalan) dan/atau jadwal_dokter unit IGD hari ini; bila RS belum mengatur jadwal
 * jaga, dokter dengan unit kerja IGD (sdm_pegawai.unit_id) ditawarkan sebagai cadangan (sumber UNIT).
 *
 * Status:
 *   PRAKTIK      sedang praktik / jaga sekarang                         → boleh dipilih
 *   BELUM_MULAI  jadwal hari ini belum mulai                            → boleh dipilih
 *   TANPA_JADWAL dokter unit IGD, jadwal jaga belum diatur              → boleh dipilih (IGD)
 *   SELESAI      jam praktik / jaga hari ini sudah berakhir             → di luar jadwal
 *   CUTI · TIDAK_PRAKTIK · DINAS_LUAR  (kehadiran dokter — modul visite, event 'jadwal.berubah' —
 *                atau cuti SDM yang DISETUJUI)                          → di luar jadwal
 * `penuh` = kuota RJ habis (server menolak tanpa "abaikan kuota").
 * `tersedia` = boleh dipilih tanpa peringatan.
 */
import { query } from '../../db/pool.js';
import { formatDate, hariIso } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { STATUS_TIDAK_PRAKTIK } from '../antrean/antrean.service.js';

const PROFESI_DOKTER = ['DOKTER', 'DOKTER_SPESIALIS', 'DOKTER_GIGI'];
const pad2 = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
/** Urutan status (terbaik dulu) untuk memilih sesi wakil & mengurutkan daftar. */
const PERINGKAT = { PRAKTIK: 0, BELUM_MULAI: 1, TANPA_JADWAL: 2, SELESAI: 3, CUTI: 4, TIDAK_PRAKTIK: 4, DINAS_LUAR: 4 };

/** Status waktu sebuah sesi [mulai, selesai) terhadap `now` (Date). */
function statusWaktu(mulai, selesai, now) {
  if (now < mulai) return 'BELUM_MULAI';
  if (now < selesai) return 'PRAKTIK';
  return 'SELESAI';
}

/** "HH:MM[:SS]" pada tanggal `tgl` (YYYY-MM-DD) → Date waktu lokal server. */
function padaTanggal(tgl, jam) {
  const [y, m, d] = tgl.split('-').map(Number);
  const [hh, mm] = String(jam).split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0);
}

/** Kehadiran (modul visite) + cuti SDM yang disetujui untuk hari ini. */
async function ketidakhadiran(tanggal) {
  const [kehadiran, cuti] = await Promise.all([
    query('SELECT nakes_id, unit_id, status, keterangan FROM dokter_kehadiran WHERE tanggal = ?', [tanggal]),
    query(
      `SELECT pg.nakes_id, jc.nama AS jenis
         FROM sdm_cuti c
         JOIN sdm_pegawai pg ON pg.id = c.pegawai_id AND pg.nakes_id IS NOT NULL
         LEFT JOIN sdm_jenis_cuti jc ON jc.id = c.jenis_cuti_id
        WHERE c.status = 'DISETUJUI' AND ? BETWEEN c.tanggal_mulai AND c.tanggal_selesai`,
      [tanggal],
    ).catch(() => []),
  ]);
  /** { status, keterangan } bila dokter tidak praktik di unit tsb hari ini, selain itu null. */
  return (nakesId, unitId) => {
    const k =
      kehadiran.find((r) => Number(r.nakes_id) === Number(nakesId) && Number(r.unit_id) === Number(unitId)) ??
      kehadiran.find((r) => Number(r.nakes_id) === Number(nakesId) && Number(r.unit_id) === 0);
    if (k && STATUS_TIDAK_PRAKTIK.includes(k.status)) return { status: k.status, keterangan: k.keterangan || null };
    const c = cuti.find((r) => Number(r.nakes_id) === Number(nakesId));
    if (c) return { status: 'CUTI', keterangan: c.jenis ? `Cuti SDM: ${c.jenis}` : 'Cuti SDM disetujui' };
    return null;
  };
}

/**
 * Gabungkan sesi per (unit, dokter) → satu baris dengan sesi wakil.
 * @param {Array<{unit_id:number, unit_nama:string, nakes_id:number, nama:string, spesialisasi:string|null, profesi:string,
 *   jadwal_id:number|null, mulai:Date, selesai:Date, kuota:number|null, sumber:string}>} sesi
 */
function gabung(sesi, now, libur) {
  const map = new Map();
  for (const s of sesi) {
    const key = `${s.unit_id}:${s.nakes_id}`;
    const st = statusWaktu(s.mulai, s.selesai, now);
    const cur = map.get(key);
    const kandidat = { ...s, status: st };
    if (!cur) {
      map.set(key, { ...kandidat, kuota_total: s.kuota, semua: [s] });
      continue;
    }
    cur.kuota_total = cur.kuota_total == null || s.kuota == null ? (cur.kuota_total ?? s.kuota) : cur.kuota_total + s.kuota;
    cur.semua.push(s);
    // Sesi wakil: berjalan > berikutnya (paling awal) > terakhir selesai.
    const lebihBaik =
      PERINGKAT[st] < PERINGKAT[cur.status] ||
      (st === cur.status && st === 'BELUM_MULAI' && s.mulai < cur.mulai) ||
      (st === cur.status && st === 'SELESAI' && s.selesai > cur.selesai);
    if (lebihBaik) Object.assign(cur, { jadwal_id: s.jadwal_id, mulai: s.mulai, selesai: s.selesai, status: st, sumber: s.sumber });
  }
  return [...map.values()].map((r) => {
    const tidak = libur(r.nakes_id, r.unit_id);
    return {
      unit_id: Number(r.unit_id),
      unit_nama: r.unit_nama,
      nakes_id: Number(r.nakes_id),
      nama: r.nama,
      spesialisasi: r.spesialisasi ?? null,
      jadwal_id: r.jadwal_id ?? null,
      jam_mulai: hhmm(r.mulai),
      jam_selesai: hhmm(r.selesai),
      sesi: r.semua
        .slice()
        .sort((a, b) => a.mulai - b.mulai)
        .map((s) => `${hhmm(s.mulai)}–${hhmm(s.selesai)}`),
      status: tidak ? tidak.status : r.status,
      keterangan: tidak?.keterangan ?? null,
      sumber: r.sumber,
      kuota: r.kuota_total ?? null,
    };
  });
}

/** Hitung sisa kuota & tandai baris yang boleh dipilih, lalu urutkan (status terbaik → poli → jam). */
function rampungkan(rows, terpakai) {
  return rows
    .map((r) => {
      const sisa = r.kuota == null ? null : Math.max(0, r.kuota - (terpakai.get(`${r.unit_id}:${r.nakes_id}`) ?? 0));
      const penuh = sisa !== null && sisa <= 0;
      return { ...r, sisa, penuh, tersedia: ['PRAKTIK', 'BELUM_MULAI', 'TANPA_JADWAL'].includes(r.status) && !penuh };
    })
    .sort(
      (a, b) =>
        Number(b.tersedia) - Number(a.tersedia) ||
        PERINGKAT[a.status] - PERINGKAT[b.status] ||
        a.unit_nama.localeCompare(b.unit_nama) ||
        (a.jam_mulai ?? '').localeCompare(b.jam_mulai ?? '') ||
        String(a.nama).localeCompare(String(b.nama)),
    );
}

const SELECT_JADWAL = (jenisUnit) => `
  SELECT j.id AS jadwal_id, j.nakes_id, j.unit_id, u.nama AS unit_nama, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS nama,
         n.spesialisasi, n.profesi, TIME_FORMAT(j.jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(j.jam_selesai, '%H:%i') AS jam_selesai, j.kuota
    FROM jadwal_dokter j
    JOIN unit u ON u.id = j.unit_id AND u.jenis = '${jenisUnit}' AND u.aktif = 1 AND u.deleted_at IS NULL
    JOIN nakes n ON n.id = j.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL
   WHERE j.hari = ? AND j.aktif = 1`;

/**
 * @param {{ jenis: 'RJ'|'IGD' }} p
 */
export async function dokterTersedia({ jenis }) {
  const now = new Date();
  const tanggal = formatDate(now);
  const libur = await ketidakhadiran(tanggal);
  const hariLibur = await query('SELECT nama FROM sdm_hari_libur WHERE tanggal = ?', [tanggal]).catch(() => []);
  const meta = { jenis, tanggal, jam: hhmm(now), hari_libur: hariLibur[0]?.nama ?? null };

  if (jenis === 'RJ') {
    const [jadwal, pakai] = await Promise.all([
      query(SELECT_JADWAL('POLI'), [hariIso(now)]),
      query(
        "SELECT unit_id, nakes_id, COUNT(*) AS n FROM antrean WHERE tanggal = ? AND jenis = 'POLI' AND nakes_id IS NOT NULL AND status <> 'BATAL' GROUP BY unit_id, nakes_id",
        [tanggal],
      ),
    ]);
    const terpakai = new Map(pakai.map((r) => [`${r.unit_id}:${r.nakes_id}`, Number(r.n)]));
    const sesi = jadwal
      .filter((r) => PROFESI_DOKTER.includes(r.profesi))
      .map((r) => ({ ...r, mulai: padaTanggal(tanggal, r.jam_mulai), selesai: padaTanggal(tanggal, r.jam_selesai), kuota: Number(r.kuota), sumber: 'JADWAL' }));
    return { ...meta, dokter: rampungkan(gabung(sesi, now, libur), terpakai) };
  }

  // ---- IGD ------------------------------------------------------------------
  const kemarin = formatDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const [jadwal, shift, unitIgd] = await Promise.all([
    query(SELECT_JADWAL('IGD'), [hariIso(now)]),
    query(
      `SELECT j.unit_id, u.nama AS unit_nama, pg.nakes_id, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS nama, n.spesialisasi, n.profesi,
              DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, TIME_FORMAT(s.jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(s.jam_selesai, '%H:%i') AS jam_selesai
         FROM sdm_jadwal j
         JOIN sdm_shift s ON s.id = j.shift_id AND s.is_libur = 0 AND s.jam_mulai IS NOT NULL AND s.jam_selesai IS NOT NULL
         JOIN unit u ON u.id = j.unit_id AND u.jenis = 'IGD' AND u.aktif = 1 AND u.deleted_at IS NULL
         JOIN sdm_pegawai pg ON pg.id = j.pegawai_id AND pg.aktif = 1 AND pg.deleted_at IS NULL AND pg.nakes_id IS NOT NULL
         JOIN nakes n ON n.id = pg.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL AND n.profesi IN (?)
        WHERE j.tanggal IN (?, ?)`,
      [PROFESI_DOKTER, kemarin, tanggal],
    ).catch(() => []),
    query(
      `SELECT pg.unit_id, u.nama AS unit_nama, pg.nakes_id, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS nama, n.spesialisasi
         FROM sdm_pegawai pg
         JOIN unit u ON u.id = pg.unit_id AND u.jenis = 'IGD' AND u.aktif = 1 AND u.deleted_at IS NULL
         JOIN nakes n ON n.id = pg.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL AND n.profesi IN (?)
        WHERE pg.aktif = 1 AND pg.deleted_at IS NULL`,
      [PROFESI_DOKTER],
    ).catch(() => []),
  ]);
  const sesi = [
    ...jadwal
      .filter((r) => PROFESI_DOKTER.includes(r.profesi))
      .map((r) => ({ ...r, mulai: padaTanggal(tanggal, r.jam_mulai), selesai: padaTanggal(tanggal, r.jam_selesai), kuota: null, sumber: 'JADWAL' })),
    ...shift
      .map((r) => {
        const mulai = padaTanggal(r.tanggal, r.jam_mulai);
        const selesai = padaTanggal(r.tanggal, r.jam_selesai);
        // Shift melewati tengah malam (mis. 21:00–07:00).
        if (selesai <= mulai) selesai.setDate(selesai.getDate() + 1);
        return { ...r, jadwal_id: null, mulai, selesai, kuota: null, sumber: 'SHIFT' };
      })
      // Shift kemarin hanya relevan bila masih berjalan sekarang.
      .filter((r) => r.tanggal === tanggal || r.selesai > now),
  ];
  const rows = gabung(sesi, now, libur);
  // Cadangan: dokter unit IGD tanpa jadwal jaga hari ini (RS belum memakai jadwal dinas dokter).
  const ada = new Set(rows.map((r) => `${r.unit_id}:${r.nakes_id}`));
  for (const d of unitIgd) {
    if (ada.has(`${d.unit_id}:${d.nakes_id}`)) continue;
    const tidak = libur(d.nakes_id, d.unit_id);
    rows.push({
      unit_id: Number(d.unit_id), unit_nama: d.unit_nama, nakes_id: Number(d.nakes_id), nama: d.nama, spesialisasi: d.spesialisasi ?? null,
      jadwal_id: null, jam_mulai: null, jam_selesai: null, sesi: [], status: tidak ? tidak.status : 'TANPA_JADWAL', keterangan: tidak?.keterangan ?? null,
      sumber: 'UNIT', kuota: null,
    });
  }
  return { ...meta, dokter: rampungkan(rows, new Map()) };
}
