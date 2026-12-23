/**
 * PRESENSI — /api/v1/sdm/presensi
 *
 *   POST /impor                  { csv } — data mesin sidik jari / wajah: "nip,tanggal,jam" per baris
 *   POST /                       koreksi / input manual satu pegawai-satu hari
 *   GET  /harian?unit_id&tanggal jadwal vs kehadiran per pegawai
 *   GET  /rekap?unit_id&bulan    rekap bulanan (hadir, terlambat, pulang cepat, alpa, cuti)
 *
 * Pemetaan scan ke jadwal: setiap scan dicocokkan ke shift yang jendela waktunya
 * [mulai − 3 jam, selesai + 6 jam] memuat jam scan — sehingga shift MALAM yang
 * pulang esok pagi tetap tercatat pada tanggal mulai shift.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Forbidden } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { getParam } from '../penggajian/param.js';
import { intervalShift } from './jadwal.logic.js';
import { NAMA_PEGAWAI_SQL, getPegawai, rentangTanggal, ymd } from './common.js';

export const presensiRouter = Router();

const fmt = (d) => `${ymd(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
const parseDT = (s) => {
  const m = String(s).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)) : null;
};

/** Jadwal kerja (non-libur) pegawai di rentang tanggal → interval per tanggal. */
async function intervalJadwal(pegawaiId, awal, akhir, conn) {
  const rows = await query(
    `SELECT DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, s.kode, s.jam_mulai, s.jam_selesai, s.is_libur
       FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id WHERE j.pegawai_id = ? AND j.tanggal BETWEEN ? AND ?
      ORDER BY j.tanggal, s.jam_mulai`,
    [pegawaiId, awal, akhir],
    conn,
  );
  const map = new Map();
  for (const r of rows) {
    const iv = intervalShift(r);
    if (!iv) continue;
    const cur = map.get(r.tanggal);
    // Dua shift sehari → ambil mulai paling awal & selesai paling akhir.
    map.set(r.tanggal, cur ? { start: iv.start < cur.start ? iv.start : cur.start, end: iv.end > cur.end ? iv.end : cur.end } : iv);
  }
  return map;
}

/**
 * Tanggal jadwal untuk satu scan: di antara shift yang jendelanya [mulai − 3 jam, selesai + 6 jam]
 * memuat scan, pilih yang batas (mulai/selesai) TERDEKAT dengan jam scan. Tanpa ini, scan pulang
 * shift malam (mis. 07:10) bisa jatuh ke shift pagi esok harinya hanya karena urutan iterasi.
 * Seri → shift yang lebih awal (yang sedang berjalan).
 * @returns {string|null}
 */
export function tanggalJadwalScan(dt, ivMap) {
  let best = null;
  for (const [t, iv] of ivMap) {
    if (dt < new Date(iv.start.getTime() - 3 * 3_600_000) || dt > new Date(iv.end.getTime() + 6 * 3_600_000)) continue;
    const jarak = Math.min(Math.abs(dt - iv.start), Math.abs(dt - iv.end));
    if (!best || jarak < best.jarak || (jarak === best.jarak && iv.start < best.start)) best = { t, jarak, start: iv.start };
  }
  return best?.t ?? null;
}

/** Hitung keterlambatan & pulang cepat terhadap jadwal. */
function hitungSelisih(iv, masuk, pulang, toleransi) {
  if (!iv) return { terlambat: 0, cepat: 0 };
  const telat = masuk ? Math.round((masuk - iv.start) / 60000) : 0;
  const cepat = pulang ? Math.round((iv.end - pulang) / 60000) : 0;
  return { terlambat: telat > toleransi ? telat : 0, cepat: cepat > 0 ? cepat : 0 };
}

async function simpanPresensi(conn, pegawaiId, tanggal, masuk, pulang, sumber, keterangan, userId, toleransi) {
  const ivMap = await intervalJadwal(pegawaiId, tanggal, tanggal, conn);
  const lama = await queryOne('SELECT jam_masuk, jam_pulang FROM sdm_presensi WHERE pegawai_id = ? AND tanggal = ? FOR UPDATE', [pegawaiId, tanggal], conn);
  // Gabung dengan data sebelumnya: masuk = paling awal, pulang = paling akhir (impor ulang aman).
  let m = masuk;
  let p = pulang;
  if (lama && sumber === 'MESIN') {
    const lm = lama.jam_masuk ? parseDT(lama.jam_masuk) : null;
    const lp = lama.jam_pulang ? parseDT(lama.jam_pulang) : null;
    if (lm && (!m || lm < m)) m = lm;
    if (lp && (!p || lp > p)) p = lp;
  }
  if (m && p && p <= m) p = null;
  const { terlambat, cepat } = hitungSelisih(ivMap.get(tanggal), m, p, toleransi);
  await query(
    `INSERT INTO sdm_presensi (pegawai_id, tanggal, jam_masuk, jam_pulang, sumber, terlambat_menit, pulang_cepat_menit, keterangan, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE jam_masuk = VALUES(jam_masuk), jam_pulang = VALUES(jam_pulang), sumber = VALUES(sumber),
       terlambat_menit = VALUES(terlambat_menit), pulang_cepat_menit = VALUES(pulang_cepat_menit),
       keterangan = COALESCE(VALUES(keterangan), keterangan), updated_by = VALUES(updated_by)`,
    [pegawaiId, tanggal, m ? fmt(m) : null, p ? fmt(p) : null, sumber, terlambat, cepat, keterangan ?? null, userId],
    conn,
  );
}

/**
 * Kunci pencocokan NIP (MURNI): huruf besar, tanpa spasi/kutip pembungkus — "19800101 200501 1 001",
 * "198001012005011001" dan "k-001" vs "K-001" dianggap sama (mesin absensi/Excel menulis NIP beragam).
 */
export const kunciNip = (v) => String(v ?? '').replace(/^="?|"$/g, '').replace(/^'/, '').toUpperCase().replace(/\s+/g, '');

presensiRouter.post('/impor', requirePermission('sdm.presensi'), validate({ body: z.object({ csv: z.string().min(5).max(3_500_000) }) }), async (req, res) => {
  const baris = req.body.csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const gagal = [];
  const scans = new Map(); // nip → Date[]
  for (const [i, l] of baris.entries()) {
    const cols = l.split(/[;,\t]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (i === 0 && /nip/i.test(cols[0])) continue; // baris judul
    const dt = parseDT(`${cols[1]} ${cols[2] ?? ''}`.trim()) ?? parseDT(cols[1]);
    if (!cols[0] || !dt) {
      gagal.push({ baris: i + 1, isi: l.slice(0, 80), alasan: 'Format harus nip,YYYY-MM-DD,HH:mm' });
      continue;
    }
    const kunci = kunciNip(cols[0]);
    if (!kunci) {
      gagal.push({ baris: i + 1, isi: l.slice(0, 80), alasan: 'NIP kosong' });
      continue;
    }
    scans.set(kunci, [...(scans.get(kunci) ?? []), dt]);
  }
  if (scans.size === 0) throw BadRequest('Tidak ada baris valid');

  const param = await getParam();
  const toleransi = param.TOLERANSI_TERLAMBAT ?? 5;
  // NIP tersimpan huruf besar (pegawai.js) tetapi data lama bisa berspasi → cocokkan pada bentuk kunci yang sama.
  const pegawai = await query("SELECT id, nip FROM sdm_pegawai WHERE REPLACE(UPPER(nip), ' ', '') IN (?) AND deleted_at IS NULL", [[...scans.keys()]]);
  const byNip = new Map();
  const ganda = new Set();
  for (const p of pegawai) {
    const k = kunciNip(p.nip);
    if (byNip.has(k) && byNip.get(k) !== p.id) ganda.add(k);
    byNip.set(k, p.id);
  }
  let disimpan = 0;

  await transaction(async (conn) => {
    for (const [nip, list] of scans) {
      if (ganda.has(nip)) {
        gagal.push({ baris: null, isi: nip, alasan: 'NIP cocok dengan lebih dari satu pegawai (beda spasi/huruf) — rapikan data NIP pegawai' });
        continue;
      }
      const pid = byNip.get(nip);
      if (!pid) {
        gagal.push({ baris: null, isi: nip, alasan: 'NIP tidak ditemukan' });
        continue;
      }
      list.sort((a, b) => a - b);
      const awal = ymd(new Date(list[0].getTime() - 86_400_000));
      const akhir = ymd(list[list.length - 1]);
      const ivMap = await intervalJadwal(pid, awal, akhir, conn);
      // Kelompokkan scan per "tanggal jadwal".
      const perTanggal = new Map();
      for (const dt of list) {
        const t = tanggalJadwalScan(dt, ivMap) ?? ymd(dt);
        perTanggal.set(t, [...(perTanggal.get(t) ?? []), dt]);
      }
      for (const [tgl, arr] of perTanggal) {
        const masuk = arr[0];
        const pulang = arr.length > 1 ? arr[arr.length - 1] : null;
        await simpanPresensi(conn, pid, tgl, masuk, pulang, 'MESIN', null, req.user.id, toleransi);
        disimpan++;
      }
    }
  });
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_presensi', data: { impor: baris.length, disimpan, gagal: gagal.length } });
  return ok(res, { baris: baris.length, disimpan, gagal });
});

const manualSchema = z.object({
  pegawai_id: zx.id(),
  tanggal: zx.date(),
  jam_masuk: z.preprocess((v) => (v === '' ? null : v), z.string().nullable().optional()),
  jam_pulang: z.preprocess((v) => (v === '' ? null : v), z.string().nullable().optional()),
  keterangan: zx.str(255, 'Alasan koreksi wajib diisi'),
});
presensiRouter.post('/', requirePermission('sdm.presensi'), validate({ body: manualSchema }), async (req, res) => {
  const d = req.body;
  const peg = await getPegawai(d.pegawai_id);
  // Pemisahan tugas: koreksi presensi milik sendiri harus dilakukan petugas lain.
  if (peg.pengguna_id && Number(peg.pengguna_id) === Number(req.user.id)) throw Forbidden('Koreksi presensi diri sendiri harus dilakukan petugas lain');
  if (d.tanggal > ymd(new Date())) throw BadRequest('Presensi tidak dapat diisi untuk tanggal yang akan datang');
  const m = d.jam_masuk ? parseDT(d.jam_masuk.length <= 5 ? `${d.tanggal} ${d.jam_masuk}` : d.jam_masuk) : null;
  let p = d.jam_pulang ? parseDT(d.jam_pulang.length <= 5 ? `${d.tanggal} ${d.jam_pulang}` : d.jam_pulang) : null;
  if ((d.jam_masuk && !m) || (d.jam_pulang && !p)) throw BadRequest('Format jam HH:mm atau YYYY-MM-DD HH:mm');
  if (m && p && p <= m) p = new Date(p.getTime() + 86_400_000); // pulang lewat tengah malam
  const param = await getParam();
  await transaction((conn) => simpanPresensi(conn, d.pegawai_id, d.tanggal, m, p, 'MANUAL', d.keterangan, req.user.id, param.TOLERANSI_TERLAMBAT ?? 5));
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_presensi', data: d });
  return ok(res, { ok: true });
});

/**
 * Status kehadiran satu pegawai pada satu tanggal.
 *   LIBUR (tanpa jadwal kerja) · CUTI · HADIR · TERLAMBAT · ALPA · BELUM (hari ini/akan datang)
 */
function statusHari({ adaJadwalKerja, presensi, cuti, tanggal, hariIni }) {
  if (cuti) return 'CUTI';
  if (!adaJadwalKerja) return presensi ? 'HADIR' : 'LIBUR';
  if (presensi?.jam_masuk) return presensi.terlambat_menit > 0 ? 'TERLAMBAT' : 'HADIR';
  return tanggal < hariIni ? 'ALPA' : 'BELUM';
}

async function dataKehadiran(unitId, awal, akhir) {
  const [pegawai, jadwal, presensi, cuti] = await Promise.all([
    query(`SELECT p.id, ${NAMA_PEGAWAI_SQL('p')} AS nama, p.nip FROM sdm_pegawai p WHERE p.unit_id = ? AND p.aktif = 1 AND p.deleted_at IS NULL ORDER BY p.nama`, [unitId]),
    query(
      `SELECT j.pegawai_id, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, GROUP_CONCAT(s.kode ORDER BY s.jam_mulai SEPARATOR '+') AS shift, MAX(s.is_libur = 0) AS kerja
         FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id JOIN sdm_pegawai p ON p.id = j.pegawai_id
        WHERE p.unit_id = ? AND j.tanggal BETWEEN ? AND ? GROUP BY j.pegawai_id, j.tanggal`,
      [unitId, awal, akhir],
    ),
    query(
      `SELECT pr.*, DATE_FORMAT(pr.tanggal, '%Y-%m-%d') AS tanggal FROM sdm_presensi pr JOIN sdm_pegawai p ON p.id = pr.pegawai_id
        WHERE p.unit_id = ? AND pr.tanggal BETWEEN ? AND ?`,
      [unitId, awal, akhir],
    ),
    query(
      `SELECT c.pegawai_id, DATE_FORMAT(c.tanggal_mulai, '%Y-%m-%d') AS mulai, DATE_FORMAT(c.tanggal_selesai, '%Y-%m-%d') AS selesai, jc.nama
         FROM sdm_cuti c JOIN sdm_jenis_cuti jc ON jc.id = c.jenis_cuti_id JOIN sdm_pegawai p ON p.id = c.pegawai_id
        WHERE p.unit_id = ? AND c.status = 'DISETUJUI' AND c.tanggal_mulai <= ? AND c.tanggal_selesai >= ?`,
      [unitId, akhir, awal],
    ),
  ]);
  const jMap = new Map(jadwal.map((j) => [`${j.pegawai_id}|${j.tanggal}`, j]));
  const pMap = new Map(presensi.map((p) => [`${p.pegawai_id}|${p.tanggal}`, p]));
  const cutiDi = (pid, t) => cuti.find((c) => c.pegawai_id === pid && c.mulai <= t && c.selesai >= t);
  return { pegawai, jMap, pMap, cutiDi };
}

presensiRouter.get('/harian', requirePermission('sdm.lihat', 'sdm.presensi'), async (req, res) => {
  const unitId = Number(req.query.unit_id);
  const tanggal = String(req.query.tanggal ?? ymd(new Date()));
  if (!unitId || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) throw BadRequest('unit_id & tanggal wajib');
  const { pegawai, jMap, pMap, cutiDi } = await dataKehadiran(unitId, tanggal, tanggal);
  const hariIni = ymd(new Date());
  const rows = pegawai.map((p) => {
    const j = jMap.get(`${p.id}|${tanggal}`);
    const pr = pMap.get(`${p.id}|${tanggal}`);
    const c = cutiDi(p.id, tanggal);
    return {
      pegawai_id: p.id,
      nama: p.nama,
      nip: p.nip,
      shift: j?.shift ?? null,
      jam_masuk: pr?.jam_masuk ?? null,
      jam_pulang: pr?.jam_pulang ?? null,
      terlambat_menit: pr?.terlambat_menit ?? 0,
      pulang_cepat_menit: pr?.pulang_cepat_menit ?? 0,
      keterangan: c ? `Cuti: ${c.nama}` : pr?.keterangan ?? null,
      status: statusHari({ adaJadwalKerja: Boolean(j && Number(j.kerja)), presensi: pr, cuti: c, tanggal, hariIni }),
    };
  });
  return ok(res, rows);
});

presensiRouter.get('/rekap', requirePermission('sdm.lihat', 'sdm.presensi'), async (req, res) => {
  const unitId = Number(req.query.unit_id);
  const bulan = String(req.query.bulan ?? '');
  if (!unitId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(bulan)) throw BadRequest('unit_id & bulan (YYYY-MM) wajib');
  const [y, mo] = bulan.split('-').map(Number);
  const awal = `${bulan}-01`;
  const akhir = ymd(new Date(y, mo, 0));
  const { pegawai, jMap, pMap, cutiDi } = await dataKehadiran(unitId, awal, akhir);
  const hariIni = ymd(new Date());
  const tanggal = rentangTanggal(awal, akhir);
  const rows = pegawai.map((p) => {
    const r = { pegawai_id: p.id, nama: p.nama, nip: p.nip, hari_kerja: 0, hadir: 0, terlambat: 0, terlambat_menit: 0, pulang_cepat: 0, alpa: 0, cuti: 0, harian: {} };
    for (const t of tanggal) {
      const j = jMap.get(`${p.id}|${t}`);
      const pr = pMap.get(`${p.id}|${t}`);
      const c = cutiDi(p.id, t);
      const kerja = Boolean(j && Number(j.kerja));
      const st = statusHari({ adaJadwalKerja: kerja, presensi: pr, cuti: c, tanggal: t, hariIni });
      if (kerja) r.hari_kerja++;
      if (st === 'HADIR' || st === 'TERLAMBAT') r.hadir++;
      if (st === 'TERLAMBAT') {
        r.terlambat++;
        r.terlambat_menit += pr.terlambat_menit;
      }
      if (pr?.pulang_cepat_menit > 0) r.pulang_cepat++;
      if (st === 'ALPA') r.alpa++;
      if (st === 'CUTI' && kerja) r.cuti++;
      r.harian[t] = st;
    }
    return r;
  });
  return ok(res, { bulan, tanggal, rows });
});
