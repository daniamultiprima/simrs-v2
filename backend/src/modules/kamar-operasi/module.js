/**
 * KAMAR OPERASI — /api/v1/kamar-operasi
 *
 *   GET    /ruang                         daftar ruang OK
 *   GET    /jadwal?tanggal=&tanggal_akhir=&ruang_ok=&status=&q=
 *   GET    /jadwal/:id                    detail + checklist + laporan
 *   GET    /kunjungan/:kid                jadwal operasi milik kunjungan (panel RME)
 *   GET    /checklist-definisi            butir WHO Surgical Safety Checklist
 *   GET    /ketersediaan?tanggal=&kecuali_id=   pemakaian ruang OK & dokter (operator/anestesi) pada tanggal tsb
 *   POST   /jadwal                        buat jadwal (cek bentrok ruang + dokter operator/anestesi, terkunci)
 *   PATCH  /jadwal/:id                    ubah / jadwal ulang (penundaan > 1 jam tercatat → INM 6)
 *   POST   /jadwal/:id/status             PERSIAPAN | BERLANGSUNG | SELESAI | DITUNDA | BATAL | DIJADWALKAN
 *   PUT    /jadwal/:id/checklist/:fase    sign_in | time_out | sign_out
 *   PUT    /jadwal/:id/laporan            laporan operasi & anestesi
 *   POST   /jadwal/:id/koreksi            batalkan status SELESAI (hapus tagihan tindakan) + alasan
 *
 * Aturan keselamatan (WHO Surgical Safety Checklist, sasaran keselamatan pasien):
 *  - Operasi tidak bisa DIMULAI sebelum Sign-in & Time-out lengkap.
 *  - Operasi tidak bisa SELESAI sebelum Sign-out lengkap & laporan operasi diisi.
 *  - Saat SELESAI, tarif tindakan operasi otomatis masuk tagihan (satu transaksi).
 */
import { paramKunjungan, paramDariTabel, assertAksesKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { hariIni } from '../../core/standar/index.js';
import { nextDailyNo } from '../../core/numbering.js';
import { emitEvent } from '../../core/events.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getTarif } from '../master/tarif.service.js';
import { addItem, removeItemByRef } from '../billing/billing.core.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { kunciSumberDaya } from '../../core/kunci-sumber-daya.js';
import { sanitizeHtml } from './sanitize.js';
import { GOLONGAN_OPERASI, SPESIALISASI_RL312 } from '../pelaporan/rl3-kegiatan.js';
import { okLanjutRouter } from './ok-lanjut.js';
import { okImplanRouter } from './implan.js';

// -----------------------------------------------------------------------------
// WHO Surgical Safety Checklist (adaptasi Indonesia). `wajib: true` harus dicentang.
// -----------------------------------------------------------------------------
export const CHECKLIST = {
  sign_in: {
    label: 'Sign In — sebelum induksi anestesi',
    items: [
      { key: 'identitas', label: 'Identitas pasien, lokasi, prosedur & persetujuan telah dikonfirmasi pasien', wajib: true },
      { key: 'penandaan', label: 'Lokasi operasi sudah ditandai (atau tidak relevan)', wajib: true },
      { key: 'consent', label: 'Persetujuan tindakan bedah & anestesi lengkap', wajib: true },
      { key: 'mesin_anestesi', label: 'Mesin & obat anestesi sudah dicek lengkap', wajib: true },
      { key: 'pulse_oksimeter', label: 'Pulse oksimeter terpasang & berfungsi', wajib: true },
      { key: 'alergi', label: 'Riwayat alergi pasien sudah dinilai', wajib: true },
      { key: 'jalan_napas', label: 'Risiko kesulitan jalan napas / aspirasi sudah dinilai (alat & bantuan siap)', wajib: true },
      { key: 'perdarahan', label: 'Risiko perdarahan > 500 ml (anak 7 ml/kg) sudah dinilai (akses IV & cairan siap)', wajib: true },
    ],
  },
  time_out: {
    label: 'Time Out — sebelum insisi kulit',
    items: [
      { key: 'perkenalan', label: 'Seluruh anggota tim memperkenalkan nama & peran', wajib: true },
      { key: 'konfirmasi', label: 'Operator, anestesi & perawat mengonfirmasi nama pasien, prosedur & lokasi insisi', wajib: true },
      { key: 'antibiotik', label: 'Antibiotik profilaksis diberikan ≤ 60 menit sebelumnya (atau tidak relevan)', wajib: true },
      { key: 'kritis_bedah', label: 'Operator: langkah kritis, durasi, antisipasi perdarahan', wajib: true },
      { key: 'kritis_anestesi', label: 'Anestesi: perhatian khusus pasien', wajib: true },
      { key: 'sterilitas', label: 'Perawat: sterilitas alat dikonfirmasi, masalah alat sudah diatasi', wajib: true },
      { key: 'imaging', label: 'Hasil imaging penting ditampilkan (atau tidak relevan)', wajib: false },
    ],
  },
  sign_out: {
    label: 'Sign Out — sebelum pasien keluar kamar operasi',
    items: [
      { key: 'nama_prosedur', label: 'Nama prosedur yang dilakukan sudah dicatat', wajib: true },
      { key: 'hitung_alat', label: 'Jumlah instrumen, kasa & jarum lengkap / sesuai', wajib: true },
      { key: 'label_spesimen', label: 'Spesimen diberi label (nama pasien) dengan benar (atau tidak ada)', wajib: true },
      { key: 'masalah_alat', label: 'Masalah peralatan yang perlu ditangani sudah dicatat', wajib: false },
      { key: 'pemulihan', label: 'Operator, anestesi & perawat membahas perhatian utama pemulihan pasien', wajib: true },
    ],
  },
};
const FASE = Object.keys(CHECKLIST);

/** Apakah fase checklist sudah lengkap (semua butir wajib dicentang)? */
export function faseLengkap(checklist, fase) {
  const data = checklist?.[fase];
  if (!data?.selesai) return false;
  return CHECKLIST[fase].items.filter((i) => i.wajib).every((i) => data.items?.[i.key] === true);
}

const TRANSISI = {
  DIJADWALKAN: ['PERSIAPAN', 'DITUNDA', 'BATAL'],
  PERSIAPAN: ['BERLANGSUNG', 'DITUNDA', 'BATAL'],
  DITUNDA: ['DIJADWALKAN', 'BATAL'],
  BERLANGSUNG: ['SELESAI'],
  SELESAI: [],
  BATAL: [],
};

const SELECT = `
  SELECT j.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
         k.no_registrasi, k.jenis AS kunjungan_jenis, k.status AS kunjungan_status,
         r.nama AS ruang_nama, l.nama AS layanan_nama,
         ${NAMA_NAKES_SQL('op')} AS operator_nama, ${NAMA_NAKES_SQL('an')} AS anestesi_nama
    FROM jadwal_operasi j
    JOIN pasien p ON p.id = j.pasien_id
    JOIN kunjungan k ON k.id = j.kunjungan_id
    JOIN unit r ON r.id = j.ruang_ok
    JOIN nakes op ON op.id = j.dokter_operator_id
    LEFT JOIN nakes an ON an.id = j.dokter_anestesi_id
    LEFT JOIN layanan l ON l.id = j.layanan_id`;

const toDt = (tgl, jam) => new Date(`${tgl}T${(jam ?? '00:00').slice(0, 5)}:00`);
const pad2 = (n) => String(n).padStart(2, '0');
const tglGeser = (tgl, hari) => {
  const d = new Date(`${tgl}T00:00:00`);
  d.setDate(d.getDate() + hari);
  return formatDate(d);
};
/** Jendela [mulai, selesai) dalam ms (waktu lokal server). */
const jendela = (tgl, jamMulai, durasi) => {
  const s = toDt(String(tgl).slice(0, 10), jamMulai).getTime();
  return [s, s + (Number(durasi) || 60) * 60_000];
};
/** 'HH:mm' (+ tanggal bila beda hari dari `tglAcuan`). */
const jamDari = (ms, tglAcuan) => {
  const d = new Date(ms);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return formatDate(d) === tglAcuan ? hm : `${hm} (${formatDate(d)})`;
};
/** Status yang TIDAK memakai slot ruang/dokter (dipakai sebagai NOT IN). */
const STATUS_TANPA_SLOT = "('BATAL','SELESAI','DITUNDA')";

/** Kunci sumber daya OK (ruang + dokter) — panggil sebelum pembacaan biasa pertama di transaksi. */
const kunciOk = (conn, d) =>
  kunciSumberDaya(conn, [d.ruang_ok ? `ok-ruang:${Number(d.ruang_ok)}` : null, ...[d.dokter_operator_id, d.dokter_anestesi_id].filter(Boolean).map((id) => `ok-nakes:${Number(id)}`)]);

/**
 * Cari bentrok jadwal: (1) ruang OK yang sama, (2) dokter operator / anestesi yang sama (baik sebagai
 * operator maupun anestesi di jadwal lain) pada jendela waktu yang tumpang tindih. Jadwal yang melewati
 * tengah malam ikut diperhitungkan (tanggal −1 s.d. +1). Jadwal tanpa jam mulai tidak diperiksa.
 * Dipanggil SETELAH kunciOk() agar dua penjadwalan bersamaan diserialkan & membaca data terbaru.
 * @returns {Promise<{ ruang: object|null, dokter: { peran:'dokter_operator_id'|'dokter_anestesi_id', nama:string, row:object }[] }>}
 */
async function cariBentrok(conn, d, exceptId = 0) {
  if (!d.jam_mulai || !d.tanggal_operasi) return { ruang: null, dokter: [] };
  const tgl = String(d.tanggal_operasi).slice(0, 10);
  const [mulai, selesai] = jendela(tgl, d.jam_mulai, d.durasi_menit);
  const dokter = [d.dokter_operator_id, d.dokter_anestesi_id].filter(Boolean).map(Number);
  const ids = dokter.length ? dokter : [0];
  const rows = await query(
    `SELECT j.id, j.kodebooking, j.tanggal_operasi, j.jam_mulai, j.durasi_menit, j.jenis_tindakan, j.ruang_ok, r.nama AS ruang_nama,
            j.dokter_operator_id, j.dokter_anestesi_id, ${NAMA_NAKES_SQL('op')} AS operator_nama, ${NAMA_NAKES_SQL('an')} AS anestesi_nama
       FROM jadwal_operasi j
       JOIN unit r ON r.id = j.ruang_ok
       JOIN nakes op ON op.id = j.dokter_operator_id
       LEFT JOIN nakes an ON an.id = j.dokter_anestesi_id
      WHERE j.tanggal_operasi BETWEEN ? AND ? AND j.id <> ? AND j.status NOT IN ${STATUS_TANPA_SLOT} AND j.jam_mulai IS NOT NULL
        AND (j.ruang_ok = ? OR j.dokter_operator_id IN (?) OR j.dokter_anestesi_id IN (?))
      ORDER BY j.tanggal_operasi, j.jam_mulai`,
    [tglGeser(tgl, -1), tglGeser(tgl, 1), exceptId, Number(d.ruang_ok ?? 0), ids, ids],
    conn,
  );
  const tumpang = rows
    .map((r) => {
      const [rs, re] = jendela(r.tanggal_operasi, r.jam_mulai, r.durasi_menit);
      return { ...r, _mulai: rs, _selesai: re, jam: `${jamDari(rs, tgl)}–${jamDari(re, tgl)}` };
    })
    .filter((r) => mulai < r._selesai && r._mulai < selesai);
  const ruang = tumpang.find((r) => Number(r.ruang_ok) === Number(d.ruang_ok)) ?? null;
  const hasilDokter = [];
  for (const [peran, id] of [['dokter_operator_id', d.dokter_operator_id], ['dokter_anestesi_id', d.dokter_anestesi_id]]) {
    if (!id) continue;
    const row = tumpang.find((r) => Number(r.dokter_operator_id) === Number(id) || Number(r.dokter_anestesi_id) === Number(id));
    if (row) hasilDokter.push({ peran, id: Number(id), nama: Number(row.dokter_operator_id) === Number(id) ? row.operator_nama : row.anestesi_nama, row });
  }
  return { ruang, dokter: hasilDokter };
}

/** Lempar 409 (kode JADWAL_BENTROK, detail per kolom) bila ada bentrok. CITO + `paksa` boleh lanjut. */
function tolakBentrok(b, { ruang, dokter }, prioritas) {
  if (!ruang && !dokter.length) return;
  if (b.paksa && prioritas === 'CITO') return;
  const details = {};
  const pesan = [];
  if (ruang) {
    details.ruang_ok = `Terpakai ${ruang.jam} (${ruang.kodebooking})`;
    pesan.push(`Ruang ${ruang.ruang_nama} sudah terpakai pukul ${ruang.jam} (${ruang.kodebooking} — ${ruang.jenis_tindakan})`);
  }
  for (const x of dokter) {
    const sbg = Number(x.row.dokter_operator_id) === x.id ? 'operator' : 'dokter anestesi';
    details[x.peran] = `Sudah terjadwal ${x.row.jam} (${x.row.kodebooking})`;
    pesan.push(`${x.nama} sudah terjadwal sebagai ${sbg} pukul ${x.row.jam} di ${x.row.ruang_nama} (${x.row.kodebooking})`);
  }
  const saran = prioritas === 'CITO' ? ' Untuk CITO, centang "tetap jadwalkan walau bentrok" bila memang harus berjalan.' : ' Pilih jam, ruang, atau dokter lain.';
  throw new AppError(409, 'JADWAL_BENTROK', `Jadwal bentrok: ${pesan.join('; ')}.${saran}`, details);
}

const jam = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format jam HH:mm (00:00–23:59)');
const jadwalSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  tanggal_operasi: zx.date('Tanggal operasi wajib diisi'),
  jam_mulai: jam.nullable().optional(),
  durasi_menit: zx.num(z.number().int().min(10).max(1440)).default(60),
  ruang_ok: zx.id('Ruang operasi wajib dipilih'),
  jenis_tindakan: zx.str(255, 'Jenis tindakan wajib diisi'),
  layanan_id: zx.optId(),
  dokter_operator_id: zx.id('Dokter operator wajib dipilih'),
  dokter_anestesi_id: zx.optId(),
  jenis_anestesi: zx.optStr(40),
  prioritas: z.enum(['ELEKTIF', 'CITO']).default('ELEKTIF'),
  is_sc_emergensi: zx.bool().default(false),
  keputusan_at: zx.datetime().nullable().optional(),
  catatan: zx.optStr(500),
  /** Abaikan bentrok jadwal ruang (hanya untuk CITO). */
  paksa: zx.bool().default(false),
});

const router = Router();
router.use(requireAuth);
// KEAMANAN: pemeriksaan akses (unit, pasien rahasia, log akses RM) untuk semua route ber-parameter.
router.param('kid', paramKunjungan());
router.param('id', paramDariTabel('jadwal_operasi', { pasienCol: 'pasien_id' }));

router.get('/checklist-definisi', (_req, res) => ok(res, CHECKLIST));

router.get('/ruang', requirePermission('ok.lihat'), async (_req, res) => {
  ok(res, await query("SELECT id, kode, nama FROM unit WHERE jenis = 'OK' AND aktif = 1 AND deleted_at IS NULL ORDER BY nama"));
});

/**
 * Ketersediaan untuk form penjadwalan: semua jadwal yang memakai slot (bukan BATAL/SELESAI/DITUNDA,
 * berjam mulai) pada tanggal tsb — termasuk operasi hari sebelumnya yang melewati tengah malam.
 * Tanpa identitas pasien. Klien menghitung bentrok ruang & dokter secara langsung; server tetap
 * menegakkan aturan yang sama saat simpan (cariBentrok, terkunci).
 */
router.get(
  '/ketersediaan',
  requirePermission('ok.lihat', 'ok.jadwal'),
  validate({ query: z.object({ tanggal: zx.date('Tanggal wajib diisi'), kecuali_id: zx.optId() }) }),
  async (req, res) => {
    const { tanggal, kecuali_id: kecuali } = req.validQuery;
    const [ruang, rows] = await Promise.all([
      query("SELECT id, kode, nama FROM unit WHERE jenis = 'OK' AND aktif = 1 AND deleted_at IS NULL ORDER BY nama"),
      query(
        `SELECT j.id, j.kodebooking, j.tanggal_operasi, j.jam_mulai, j.durasi_menit, j.jenis_tindakan, j.ruang_ok, j.status, j.prioritas,
                j.dokter_operator_id, j.dokter_anestesi_id, ${NAMA_NAKES_SQL('op')} AS operator_nama, ${NAMA_NAKES_SQL('an')} AS anestesi_nama
           FROM jadwal_operasi j
           JOIN nakes op ON op.id = j.dokter_operator_id
           LEFT JOIN nakes an ON an.id = j.dokter_anestesi_id
          WHERE j.tanggal_operasi BETWEEN ? AND ? AND j.status NOT IN ${STATUS_TANPA_SLOT} AND j.jam_mulai IS NOT NULL AND j.id <> ?
          ORDER BY j.jam_mulai`,
        [tglGeser(tanggal, -1), tanggal, kecuali ?? 0],
      ),
    ]);
    const awalHari = toDt(tanggal, '00:00').getTime();
    const akhirHari = awalHari + 24 * 3600_000;
    const fmt = (ms) => {
      const d = new Date(ms);
      return `${formatDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    };
    const jadwal = rows
      .map((r) => {
        const [s, e] = jendela(r.tanggal_operasi, r.jam_mulai, r.durasi_menit);
        return { ...r, jam_mulai: String(r.jam_mulai).slice(0, 5), mulai: fmt(s), selesai: fmt(e), _s: s, _e: e };
      })
      .filter((r) => r._s < akhirHari && r._e > awalHari)
      .map(({ _s, _e, ...r }) => r);
    ok(res, { tanggal, ruang, jadwal });
  },
);

router.get('/jadwal', requirePermission('ok.lihat'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal)) ? String(req.query.tanggal) : formatDateTime().slice(0, 10);
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal_akhir)) ? String(req.query.tanggal_akhir) : dari;
  if ((new Date(sampai) - new Date(dari)) / 86_400_000 > 62) throw BadRequest('Rentang tanggal maksimal 62 hari');
  where.push('j.tanggal_operasi BETWEEN ? AND ?');
  params.push(dari, sampai);
  if (req.query.ruang_ok) {
    where.push('j.ruang_ok = ?');
    params.push(Number(req.query.ruang_ok));
  }
  if (req.query.status) {
    where.push('j.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR j.kodebooking LIKE ? OR j.jenis_tindakan LIKE ?)');
    const like = likeParam(String(req.query.q).slice(0, 60));
    params.push(like, like, like, like);
  }
  const rows = await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY j.tanggal_operasi, j.prioritas = 'CITO' DESC, j.jam_mulai IS NULL, j.jam_mulai LIMIT 500`, params);
  ok(res, rows.map((r) => ({ ...r, checklist_status: Object.fromEntries(FASE.map((f) => [f, faseLengkap(r.checklist, f)])) })));
});

async function getDetail(id, conn) {
  const j = await queryOne(`${SELECT} WHERE j.id = ?`, [id], conn);
  if (!j) throw NotFound('Jadwal operasi');
  j.laporan = await queryOne('SELECT * FROM laporan_operasi WHERE jadwal_id = ?', [id], conn);
  j.checklist_status = Object.fromEntries(FASE.map((f) => [f, faseLengkap(j.checklist, f)]));
  return j;
}

router.get('/jadwal/:id', requirePermission('ok.lihat', 'rme.lihat'), async (req, res) => ok(res, await getDetail(paramId(req))));

router.get('/kunjungan/:kid', requirePermission('ok.lihat', 'rme.lihat'), async (req, res) => {
  ok(res, await query(`${SELECT} WHERE j.kunjungan_id = ? ORDER BY j.tanggal_operasi DESC, j.id DESC`, [paramId(req, 'kid')]));
});

router.post('/jadwal', requirePermission('ok.jadwal'), validate({ body: jadwalSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (conn) => {
    // Kunci ruang & dokter DULU (sebelum SELECT biasa) -> penjadwalan bersamaan diserialkan dan cek bentrok
    // di bawah membaca data terbaru (snapshot REPEATABLE READ dibuat setelah kunci didapat).
    await kunciOk(conn, b);
    const k = await assertKunjunganAktif(b.kunjungan_id, conn);
    if (k.status === 'SELESAI' || k.status === 'BATAL') throw Conflict('Kunjungan sudah selesai / batal');
    // KEAMANAN: kunjungan dari body (bukan :kid) → periksa akses unit / pasien rahasia secara eksplisit.
    await assertAksesKunjungan(req.user, k, { aksi: 'TULIS', req, sumber: 'Jadwal operasi' });
    const ruang = await queryOne("SELECT id FROM unit WHERE id = ? AND jenis = 'OK' AND aktif = 1", [b.ruang_ok], conn);
    if (!ruang) throw BadRequest('Ruang yang dipilih bukan kamar operasi');
    if (b.is_sc_emergensi && b.prioritas !== 'CITO') throw BadRequest('SC emergensi harus berprioritas CITO');
    // Jadwal elektif = rencana ke depan (juga tampil di Mobile JKN). CITO boleh dicatat mundur (operasi darurat
    // yang dikerjakan dulu / input susulan saat downtime).
    if (b.prioritas === 'ELEKTIF' && b.tanggal_operasi < hariIni()) throw ValidationError({ tanggal_operasi: 'Jadwal operasi elektif tidak boleh sebelum hari ini' });
    tolakBentrok(b, await cariBentrok(conn, b), b.prioritas);
    // Kode poli BPJS diambil dari unit asal kunjungan (dibutuhkan WS jadwal operasi Mobile JKN).
    const unitAsal = await queryOne('SELECT kode_bpjs, nama FROM unit WHERE id = ?', [k.unit_id], conn);
    const kode = await nextDailyNo(conn, 'OP', new Date(`${b.tanggal_operasi}T00:00:00`));
    const r = await query(
      `INSERT INTO jadwal_operasi (kodebooking, kunjungan_id, pasien_id, tanggal_operasi, jam_mulai, durasi_menit, ruang_ok, jenis_tindakan,
         layanan_id, kode_poli_bpjs, nama_poli, dokter_operator_id, dokter_anestesi_id, jenis_anestesi, prioritas, is_sc_emergensi,
         keputusan_at, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [kode, b.kunjungan_id, k.pasien_id, b.tanggal_operasi, b.jam_mulai ?? null, b.durasi_menit, b.ruang_ok, b.jenis_tindakan, b.layanan_id ?? null,
        unitAsal?.kode_bpjs ?? null, unitAsal?.nama ?? null, b.dokter_operator_id, b.dokter_anestesi_id ?? null, b.jenis_anestesi ?? null,
        b.prioritas, b.is_sc_emergensi ? 1 : 0, b.keputusan_at ?? (b.is_sc_emergensi ? formatDateTime() : null), b.catatan ?? null, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'jadwal_operasi', entitasId: id, data: b });
  created(res, await getDetail(id));
});

router.patch('/jadwal/:id', requirePermission('ok.jadwal'), validate({ body: partialUpdate(jadwalSchema.omit({ kunjungan_id: true })).extend({ alasan_tunda: zx.optStr(255) }) }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jadwal operasi');
    if (!['DIJADWALKAN', 'PERSIAPAN', 'DITUNDA'].includes(j.status)) throw Conflict(`Jadwal berstatus ${j.status} tidak dapat diubah`);
    const next = { ...j, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
    // Baris jadwal sudah terkunci (locking read, tanpa snapshot) -> kunci ruang & dokter tujuan sebelum SELECT biasa.
    await kunciOk(conn, next);
    if (Number(next.is_sc_emergensi) && next.prioritas !== 'CITO') throw BadRequest('SC emergensi harus berprioritas CITO');
    if (b.tanggal_operasi && next.prioritas === 'ELEKTIF' && b.tanggal_operasi < hariIni()) throw ValidationError({ tanggal_operasi: 'Jadwal operasi elektif tidak boleh sebelum hari ini' });
    if (b.ruang_ok) {
      const ruang = await queryOne("SELECT id FROM unit WHERE id = ? AND jenis = 'OK'", [b.ruang_ok], conn);
      if (!ruang) throw BadRequest('Ruang yang dipilih bukan kamar operasi');
    }
    // Cek ulang bila slot berubah (waktu/ruang/dokter) — mengubah catatan saja tidak boleh gagal karena bentrok lama.
    const slotBerubah = ['tanggal_operasi', 'jam_mulai', 'durasi_menit', 'ruang_ok', 'dokter_operator_id', 'dokter_anestesi_id'].some((c) => b[c] !== undefined && String(b[c] ?? '') !== String(j[c] ?? ''));
    if (slotBerubah && j.status !== 'DITUNDA') tolakBentrok(b, await cariBentrok(conn, next, id), next.prioritas);

    // INM 6: operasi elektif yang diundur > 1 jam dari jadwal sebelumnya = "tertunda".
    let ditunda = false;
    if ((b.tanggal_operasi || b.jam_mulai) && j.prioritas === 'ELEKTIF' && j.jam_mulai) {
      const lama = toDt(j.tanggal_operasi, j.jam_mulai).getTime();
      const baru = toDt(next.tanggal_operasi, next.jam_mulai ?? j.jam_mulai).getTime();
      if (baru - lama > 60 * 60_000) {
        if (!b.alasan_tunda) throw BadRequest('Jadwal diundur lebih dari 1 jam — alasan penundaan wajib diisi (INM penundaan operasi elektif)');
        ditunda = true;
      }
    }
    const cols = ['tanggal_operasi', 'jam_mulai', 'durasi_menit', 'ruang_ok', 'jenis_tindakan', 'layanan_id', 'dokter_operator_id', 'dokter_anestesi_id', 'jenis_anestesi', 'prioritas', 'is_sc_emergensi', 'keputusan_at', 'catatan', 'alasan_tunda'];
    const entries = cols.filter((c) => b[c] !== undefined).map((c) => [c, typeof b[c] === 'boolean' ? (b[c] ? 1 : 0) : b[c]]);
    if (ditunda) entries.push(['pernah_ditunda', 1]);
    if (entries.length) await query(`UPDATE jadwal_operasi SET ${entries.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jadwal_operasi', entitasId: id, data: b });
  ok(res, await getDetail(id));
});

const statusSchema = z.object({
  status: z.enum(['DIJADWALKAN', 'PERSIAPAN', 'BERLANGSUNG', 'SELESAI', 'DITUNDA', 'BATAL']),
  alasan: zx.optStr(255),
  // Waktu mulai/selesai riil — tidak boleh di masa depan (dasar INM waktu tanggap SC & durasi operasi).
  waktu: zx.datetimeLalu().optional(),
});

router.post('/jadwal/:id/status', requirePermission('ok.layani', 'ok.jadwal'), validate({ body: statusSchema }), async (req, res) => {
  const id = paramId(req);
  const { status, alasan } = req.body;
  const waktu = req.body.waktu ?? formatDateTime();
  await transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jadwal operasi');
    if (!TRANSISI[j.status]?.includes(status)) throw Conflict(`Status tidak bisa diubah dari ${j.status} ke ${status}`);

    if ((status === 'DITUNDA' || status === 'BATAL') && !alasan) throw BadRequest(`Alasan ${status === 'DITUNDA' ? 'penundaan' : 'pembatalan'} wajib diisi`);
    // Jadwal tertunda yang diaktifkan lagi memakai slot ruang & dokter kembali -> cek bentrok (terkunci).
    if (j.status === 'DITUNDA' && status === 'DIJADWALKAN') {
      await kunciOk(conn, j);
      tolakBentrok({}, await cariBentrok(conn, j, id), j.prioritas);
    }
    if (status === 'BERLANGSUNG') {
      if (!faseLengkap(j.checklist, 'sign_in') || !faseLengkap(j.checklist, 'time_out')) {
        throw Conflict('Operasi belum boleh dimulai: Sign In dan Time Out WHO Surgical Safety Checklist harus lengkap');
      }
      await query('UPDATE jadwal_operasi SET status = ?, mulai_at = ?, insisi_at = COALESCE(insisi_at, ?) WHERE id = ?', [status, waktu, waktu, id], conn);
    } else if (status === 'SELESAI') {
      if (!faseLengkap(j.checklist, 'sign_out')) throw Conflict('Operasi belum bisa diselesaikan: Sign Out checklist harus lengkap');
      const lap = await queryOne('SELECT id, diagnosa_pasca FROM laporan_operasi WHERE jadwal_id = ?', [id], conn);
      if (!lap?.diagnosa_pasca) throw Conflict('Laporan operasi (minimal diagnosis pasca operasi) wajib diisi sebelum menyelesaikan operasi');

      // Tarif tindakan operasi → tagihan (satu transaksi dengan perubahan status).
      let tindakanId = null;
      if (j.layanan_id && !j.tindakan_id) {
        const k = await assertKunjunganAktif(j.kunjungan_id, conn);
        const layanan = await queryOne('SELECT nama FROM layanan WHERE id = ?', [j.layanan_id], conn);
        const { tarif } = await getTarif(j.layanan_id, k.kelas_id, waktu.slice(0, 10), conn);
        const r = await query(
          'INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id, catatan, created_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)',
          [j.kunjungan_id, j.layanan_id, j.ruang_ok, waktu, tarif, j.dokter_operator_id, `Operasi ${j.kodebooking}`, req.user.id],
          conn,
        );
        tindakanId = r.insertId;
        await addItem(conn, { kunjunganId: j.kunjungan_id, sumber: 'TINDAKAN', refTipe: 'tindakan', refId: tindakanId, deskripsi: `${layanan.nama} (operasi)`, unitId: j.ruang_ok, qty: 1, harga: tarif, waktu });
      }
      await query('UPDATE jadwal_operasi SET status = ?, selesai_at = ?, terlaksana = 1, tindakan_id = COALESCE(tindakan_id, ?) WHERE id = ?', [status, waktu, tindakanId, id], conn);
    } else if (status === 'DITUNDA') {
      // Penundaan elektif selalu dihitung sebagai "tertunda" (INM 6).
      await query('UPDATE jadwal_operasi SET status = ?, alasan_tunda = ?, pernah_ditunda = IF(prioritas = "ELEKTIF", 1, pernah_ditunda) WHERE id = ?', [status, alasan, id], conn);
    } else if (status === 'BATAL') {
      await query('UPDATE jadwal_operasi SET status = ?, alasan_batal = ? WHERE id = ?', [status, alasan, id], conn);
    } else {
      await query('UPDATE jadwal_operasi SET status = ? WHERE id = ?', [status, id], conn);
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jadwal_operasi', entitasId: id, data: req.body });
  const detail = await getDetail(id);
  if (status === 'SELESAI') emitEvent('operasi.selesai', { jadwalId: id, kunjunganId: detail.kunjungan_id });
  ok(res, detail);
});

/** Koreksi: kembalikan SELESAI → BERLANGSUNG dan hapus tagihan tindakan operasinya. */
router.post('/jadwal/:id/koreksi', requirePermission('ok.layani'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jadwal operasi');
    if (j.status !== 'SELESAI') throw Conflict('Hanya operasi berstatus SELESAI yang dapat dikoreksi');
    if (j.tindakan_id) {
      await removeItemByRef(conn, 'tindakan', j.tindakan_id); // gagal jelas bila tagihan sudah final
      await query("UPDATE tindakan SET deleted_at = NOW(), catatan = LEFT(CONCAT(COALESCE(catatan,''), ' [KOREKSI: ', ?, ']'), 255) WHERE id = ?", [req.body.alasan, j.tindakan_id], conn);
    }
    await query("UPDATE jadwal_operasi SET status = 'BERLANGSUNG', selesai_at = NULL, terlaksana = 0, tindakan_id = NULL WHERE id = ?", [id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'jadwal_operasi', entitasId: id, data: { koreksi: req.body.alasan } }, conn);
  });
  ok(res, await getDetail(id));
});

// Divalidasi lewat middleware (galat → 422 per isian, bukan 500 dari ZodError yang tak tertangani).
const checklistSchema = z.object({ items: z.record(z.string().max(40), z.boolean()), catatan: zx.optStr(500), selesai: zx.bool().default(true) });

router.put('/jadwal/:id/checklist/:fase', requirePermission('ok.layani'), validate({ body: checklistSchema }), async (req, res) => {
  const id = paramId(req);
  const fase = req.params.fase;
  if (!FASE.includes(fase)) throw BadRequest('Fase checklist tidak dikenal');
  const def = CHECKLIST[fase];
  const parsed = req.body;
  const items = Object.fromEntries(def.items.map((i) => [i.key, parsed.items[i.key] === true]));
  const kurang = def.items.filter((i) => i.wajib && !items[i.key]);
  if (parsed.selesai && kurang.length) throw BadRequest(`Belum lengkap: ${kurang.map((i) => i.label).join('; ')}`);

  await transaction(async (conn) => {
    const j = await queryOne('SELECT status, checklist FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jadwal operasi');
    if (['SELESAI', 'BATAL'].includes(j.status)) throw Conflict('Checklist operasi yang sudah selesai/batal tidak dapat diubah');
    // Urutan fase wajib: sign_in → time_out → sign_out.
    if (fase === 'time_out' && !faseLengkap(j.checklist, 'sign_in')) throw Conflict('Lengkapi Sign In terlebih dahulu');
    if (fase === 'sign_out' && !faseLengkap(j.checklist, 'time_out')) throw Conflict('Lengkapi Time Out terlebih dahulu');
    // Fase yang sudah lengkap & sudah "dilewati" (fase berikutnya lengkap, atau operasi sudah dimulai untuk
    // Sign In/Time Out) adalah catatan titik-waktu: menyimpan ulang menimpa petugas & jam konfirmasi
    // (mis. Sign In tercatat SETELAH insisi) atau mengosongkannya (`selesai: false`) → jejak keselamatan rusak.
    if (faseLengkap(j.checklist, fase)) {
      const berikut = FASE[FASE.indexOf(fase) + 1];
      const lewat = (berikut && faseLengkap(j.checklist, berikut)) || (fase !== 'sign_out' && j.status === 'BERLANGSUNG');
      if (lewat) throw Conflict(`${def.label.split(' —')[0]} sudah dikonfirmasi dan tidak dapat diubah lagi`);
    }
    const checklist = { ...(j.checklist ?? {}), [fase]: { items, catatan: parsed.catatan ?? null, selesai: parsed.selesai, oleh_id: req.user.id, oleh_nama: req.user.nama, waktu: formatDateTime() } };
    await query('UPDATE jadwal_operasi SET checklist = ? WHERE id = ?', [JSON.stringify(checklist), id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jadwal_operasi', entitasId: id, data: { checklist: fase } });
  ok(res, await getDetail(id));
});

const laporanSchema = z.object({
  diagnosa_pra: zx.optStr(500),
  diagnosa_pasca: zx.optStr(500),
  icd9_kode: zx.optStr(10),
  // RL 3.12 Pembedahan (SIRS 6.3): golongan operasi (kebijakan RS) & spesialisasi baris laporan.
  golongan_operasi: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(GOLONGAN_OPERASI)).nullable().optional()),
  spesialisasi_rl: z.preprocess((v) => (v === '' ? null : v), z.enum(SPESIALISASI_RL312.map((s) => s.key)).nullable().optional()),
  asisten: zx.optStr(255),
  uraian_tindakan: z.string().max(200_000).nullable().optional(),
  temuan: z.string().max(200_000).nullable().optional(),
  jaringan_pa: zx.bool().default(false),
  jaringan_keterangan: zx.optStr(255),
  perdarahan_ml: zx.optNum(z.number().int().min(0).max(50_000)),
  transfusi_ml: zx.optNum(z.number().int('Transfusi harus bilangan bulat').min(0, 'Tidak boleh negatif').max(50_000)),
  komplikasi: zx.optStr(500),
  // Teks implan lama (kompatibilitas). Implan kini dicatat terstruktur di /jadwal/:jid/implan (operasi_implan);
  // bila tidak dikirim, isi lama TIDAK ditimpa.
  implan: zx.optStr(500),
  anestesi: z
    .object({
      asa: z.enum(['I', 'II', 'III', 'IV', 'V', 'VI']).nullable().optional(),
      jenis: z.string().max(40).nullable().optional(),
      obat: z.string().max(1000).nullable().optional(),
      monitoring: z.string().max(2000).nullable().optional(),
      catatan: z.string().max(2000).nullable().optional(),
    })
    .nullable()
    .optional(),
});

router.put('/jadwal/:id/laporan', requirePermission('ok.layani'), validate({ body: laporanSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const j = await queryOne('SELECT status FROM jadwal_operasi WHERE id = ?', [id]);
  if (!j) throw NotFound('Jadwal operasi');
  if (['BATAL', 'DIJADWALKAN', 'DITUNDA'].includes(j.status)) throw Conflict('Laporan operasi diisi saat / setelah operasi berlangsung');
  // Operasi SELESAI = laporan final (dasar tagihan, RL 3.12, dokumen hukum) → ubah lewat "Koreksi" dulu.
  if (j.status === 'SELESAI') throw Conflict('Operasi sudah selesai — laporan terkunci. Gunakan "Koreksi" untuk membuka kembali.');
  if (b.icd9_kode && !(await queryOne('SELECT kode FROM icd9cm WHERE kode = ?', [b.icd9_kode]))) throw BadRequest('Kode ICD-9-CM tidak dikenal');
  const vals = [b.diagnosa_pra ?? null, b.diagnosa_pasca ?? null, b.icd9_kode ?? null, b.golongan_operasi ?? null, b.spesialisasi_rl ?? null, b.asisten ?? null, sanitizeHtml(b.uraian_tindakan), sanitizeHtml(b.temuan), b.jaringan_pa ? 1 : 0,
    b.jaringan_keterangan ?? null, b.perdarahan_ml ?? null, b.transfusi_ml ?? null, b.komplikasi ?? null, b.implan ?? null, b.anestesi ? JSON.stringify(b.anestesi) : null];
  await query(
    `INSERT INTO laporan_operasi (jadwal_id, diagnosa_pra, diagnosa_pasca, icd9_kode, golongan_operasi, spesialisasi_rl, asisten, uraian_tindakan, temuan, jaringan_pa, jaringan_keterangan, perdarahan_ml, transfusi_ml, komplikasi, implan, anestesi, dibuat_oleh)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE diagnosa_pra = VALUES(diagnosa_pra), diagnosa_pasca = VALUES(diagnosa_pasca), icd9_kode = VALUES(icd9_kode), golongan_operasi = VALUES(golongan_operasi), spesialisasi_rl = VALUES(spesialisasi_rl), asisten = VALUES(asisten), transfusi_ml = VALUES(transfusi_ml),
       uraian_tindakan = VALUES(uraian_tindakan), temuan = VALUES(temuan), jaringan_pa = VALUES(jaringan_pa), jaringan_keterangan = VALUES(jaringan_keterangan),
       perdarahan_ml = VALUES(perdarahan_ml), komplikasi = VALUES(komplikasi), implan = IF(? = 1, VALUES(implan), implan), anestesi = VALUES(anestesi)`,
    [id, ...vals, req.user.id, b.implan !== undefined ? 1 : 0],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'laporan_operasi', entitasId: id, data: { diagnosa_pasca: b.diagnosa_pasca } });
  ok(res, await getDetail(id));
});

// Checklist pra-operasi & serah terima, waktu masuk/keluar OK, paket steril CSSD, utilisasi (P2-04, migrasi 642).
router.use(okLanjutRouter);
// Implan terstruktur GS1/UDI pada laporan operasi (N2-38, migrasi 722).
router.use(okImplanRouter);

export default { prefix: '/kamar-operasi', router };
