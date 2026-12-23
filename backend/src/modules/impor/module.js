/**
 * IMPOR DATA MASSAL — /api/v1/impor
 *
 *   GET  /impor                          katalog jenis impor (sesuai izin) + tautan (wilayah)
 *   GET  /impor/riwayat                  10–100 impor terakhir
 *   GET  /impor/:jenis/templat?format=xlsx|csv   templat kosong berisi header & keterangan kolom
 *   POST /impor/:jenis/periksa           multipart: berkas, mode, tanggal → pratinjau + galat per baris
 *   POST /impor/:jenis/proses            multipart: berkas, mode, tanggal, uji (dry-run), lewati_galat
 *                                        → laporan hasil per baris (TAMBAH/UBAH/LEWATI/GAGAL)
 *
 * Alur yang dianjurkan di layar: unduh templat → isi → Periksa (validasi tanpa menyimpan)
 * → Uji coba (dry-run: dijalankan penuh di dalam transaksi lalu DIBATALKAN) → Proses.
 *
 * Keamanan & keandalan:
 *  - Izin `impor.proses` + izin modul tujuan (mis. pasien.tambah).
 *  - Berkas maks 5 MB; jumlah baris dibatasi per jenis; satu impor per jenis pada satu waktu.
 *  - CSV: deteksi encoding (UTF-8 BOM / UTF-8 / UTF-16 / Windows-1252) & pemisah ( , ; TAB ).
 *  - Nilai yang tampak sebagai RUMUS (= + - @ di awal) ditolak (CSV/formula injection).
 *  - Validasi memakai skema Zod yang SAMA dengan formulir di layar.
 *  - Seluruh baris disimpan dalam SATU transaksi: gagal = batal semua (kecuali "lewati baris
 *    bergalat" dipilih → baris gagal dibatalkan per SAVEPOINT, baris lain tetap tersimpan).
 *  - Jejak audit (IMPOR / IMPOR_UJI) + tabel impor_log untuk riwayat.
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, BadRequest, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { csvLine, readTable, xlsxBuffer } from '../../core/spreadsheet.js';
import { normalisasiSel } from './impor.normalisasi.js';
import { validTanggal } from '../../core/standar/index.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { JENIS_IMPOR, TAUTAN_IMPOR } from './impor.jenis.js';

export const MAKS_MB = 5;
const router = Router();
router.use(requireAuth);

const bolehJenis = (user, j) => hasPermission(user.izin, 'impor.proses') && j.izin.every((c) => hasPermission(user.izin, c));

/** Ambil definisi jenis + periksa izin. Templat cukup izin impor.lihat (tanpa menyimpan apa pun). */
function ambilJenis(req, { hanyaLihat = false } = {}) {
  const kode = String(req.params.jenis);
  const j = Object.hasOwn(JENIS_IMPOR, kode) ? JENIS_IMPOR[kode] : null;
  if (!j) throw NotFound('Jenis impor');
  if (hanyaLihat && hasPermission(req.user.izin, 'impor.lihat')) return { kode, j };
  if (!bolehJenis(req.user, j)) throw Forbidden(`Butuh izin impor.proses dan ${j.izin.join(', ')}`);
  return { kode, j };
}

const unggah = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAKS_MB * 1024 * 1024, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) =>
    /\.(csv|txt|tsv|xlsx)$/i.test(file.originalname) ? cb(null, true) : cb(BadRequest('Format berkas harus .xlsx atau .csv')),
}).single('berkas');
const terimaBerkas = (req, res, next) =>
  unggah(req, res, (e) => next(e?.code === 'LIMIT_FILE_SIZE' ? BadRequest(`Ukuran berkas maksimal ${MAKS_MB} MB`) : e));

const opsiSchema = z.object({
  mode: z.enum(['tambah', 'tambah_ubah']).default('tambah'),
  tanggal: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD').refine(validTanggal, 'Tanggal tidak ada di kalender').optional()),
  uji: z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).default(false),
  lewati_galat: z.preprocess((v) => v === true || v === 'true' || v === '1', z.boolean()).default(false),
});

// =============================================================================
// Katalog & templat
// =============================================================================
const publik = (kode, j) => ({
  kode,
  nama: j.nama,
  keterangan: j.keterangan,
  maks_baris: j.maksBaris,
  perlu_tanggal: Boolean(j.perluTanggal),
  kolom: j.kolom.map(({ key, label, tipe = 'teks', wajib = false, ket = null, contoh = null }) => ({ key, label, tipe, wajib, ket, contoh })),
});

router.get('/', requirePermission('impor.lihat', 'impor.proses'), (req, res) => {
  ok(res, {
    jenis: Object.entries(JENIS_IMPOR).map(([k, j]) => ({ ...publik(k, j), boleh: bolehJenis(req.user, j) })),
    tautan: TAUTAN_IMPOR.filter((t) => t.izin.some((c) => hasPermission(req.user.izin, c))),
    maks_mb: MAKS_MB,
  });
});

router.get('/riwayat', requirePermission('impor.lihat', 'impor.proses'), async (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const rows = await query(
    `SELECT l.id, l.jenis, l.nama_berkas, l.format, l.encoding, l.mode, l.uji, l.total, l.tambah, l.ubah, l.lewati, l.gagal, l.status, l.created_at, u.nama AS pengguna_nama
       FROM impor_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id ORDER BY l.id DESC LIMIT ?`,
    [limit],
  );
  ok(res, rows);
});

router.get('/:jenis/templat', async (req, res) => {
  const { kode, j } = ambilJenis(req, { hanyaLihat: true });
  const csv = req.query.format === 'csv';
  const header = j.kolom.map((c) => c.key);
  // Baris kedua = keterangan (diawali "#", diabaikan saat impor).
  const ket = j.kolom.map((c, i) => `${i === 0 ? '# ' : ''}${c.label}${c.wajib ? ' (WAJIB)' : ''}${c.ket ? ` — ${c.ket}` : ''}${c.identitas ? ' — format sel TEKS' : ''}${c.contoh ? ` — contoh: ${c.contoh}` : ''}`);
  const nama = `templat-impor-${kode}.${csv ? 'csv' : 'xlsx'}`;
  res.setHeader('Content-Disposition', `attachment; filename="${nama}"`);
  res.setHeader('Cache-Control', 'no-store');
  if (csv) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.send(`﻿${csvLine(header)}${csvLine(ket)}`);
  }
  const buf = await xlsxBuffer(
    { sheetName: kode, columns: j.kolom.map((c) => ({ header: c.key, width: Math.max(14, Math.min(40, c.label.length + 6)), format: 'text' })) },
    [ket],
  );
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});

// =============================================================================
// Parsing & validasi
// =============================================================================
const norm = (s) => String(s ?? '').toLowerCase().replace(/\(wajib\)|\*/g, '').replace(/[^a-z0-9]/g, '');

/**
 * Baca berkas → baris objek + galat per baris (validasi Zod jenis terkait).
 * @returns {Promise<object>} hasil pemeriksaan
 */
async function periksa({ kode, j, file, opsi, user, conn }) {
  if (!file) throw BadRequest('Pilih berkas .xlsx atau .csv terlebih dahulu');
  if (j.perluTanggal && !opsi.tanggal) throw ValidationError({ tanggal: 'Tanggal wajib diisi untuk jenis impor ini' });
  let tabel;
  try {
    tabel = readTable(file.buffer, file.originalname, { maxRows: j.maksBaris });
  } catch (e) {
    throw BadRequest(e.message);
  }
  const rows = tabel.rows;
  // Cari baris header: baris pertama yang memuat ≥ 50% kolom wajib / ≥ 2 kolom dikenal.
  const kunciKolom = new Map();
  for (const c of j.kolom) {
    kunciKolom.set(norm(c.key), c);
    kunciKolom.set(norm(c.label), c);
  }
  let hIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cocok = rows[i].filter((h) => kunciKolom.has(norm(h))).length;
    if (cocok >= Math.min(2, j.kolom.length)) {
      hIdx = i;
      break;
    }
  }
  if (hIdx < 0) throw BadRequest('Baris judul kolom tidak ditemukan. Gunakan templat dari tombol "Unduh templat".');
  const header = rows[hIdx];
  const kolomBerkas = {};
  const diabaikan = [];
  header.forEach((h, i) => {
    const c = kunciKolom.get(norm(h));
    if (c && !(c.key in kolomBerkas)) kolomBerkas[c.key] = i;
    else if (String(h).trim()) diabaikan.push(String(h).trim());
  });
  const kolomWajibHilang = j.kolom.filter((c) => c.wajib && !(c.key in kolomBerkas)).map((c) => c.label);
  if (kolomWajibHilang.length) throw BadRequest(`Kolom wajib tidak ada di berkas: ${kolomWajibHilang.join(', ')}`);

  // Baris data (abaikan baris kosong & baris komentar "#").
  const data = [];
  for (let i = hIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some((v) => String(v ?? '').trim() !== '')) continue;
    if (String(r[0] ?? '').trim().startsWith('#')) continue;
    data.push({ baris: i + 1, idx: i, sel: r });
  }
  if (data.length > j.maksBaris) throw BadRequest(`Berkas berisi ${data.length.toLocaleString('id-ID')} baris — maksimal ${j.maksBaris.toLocaleString('id-ID')} per impor. Pecah menjadi beberapa berkas.`);

  const ctx = {
    mode: opsi.mode,
    tanggal: opsi.tanggal,
    user,
    userId: user.id,
    kolomBerkas,
    namaBerkas: file.originalname,
    dibuat: new Set(),
    ...(j.siapkan ? await j.siapkan(conn ?? pool) : {}),
  };

  // Tahap 1: normalisasi sel
  const selTeks = rows.selTeks;
  const selAngka = rows.selAngka;
  const objek = data.map(({ baris, idx, sel }) => {
    const obj = {};
    const galat = {};
    for (const c of j.kolom) {
      if (!(c.key in kolomBerkas)) continue;
      const ci = kolomBerkas[c.key];
      const pos = `${idx}:${ci}`;
      // 'xlsx-angka' = sel bertipe ANGKA → kolom identitas ditolak (digit/nol depan bisa sudah hilang).
      const fmt = tabel.format === 'xlsx' && selTeks?.has(pos) ? 'xlsx-teks' : tabel.format === 'xlsx' && selAngka?.has(pos) ? 'xlsx-angka' : tabel.format;
      const n = normalisasiSel(sel[ci], c.tipe, fmt, c);
      if (n.galat) galat[c.key] = n.galat;
      else if (n.v !== undefined) obj[c.key] = n.v;
    }
    return { baris, obj, galat };
  });
  ctx.kodeBerkas = new Set(objek.map((o) => o.obj.kode).filter(Boolean).map(String));

  // Tahap 2: validasi skema + duplikat di dalam berkas
  const sudah = new Map();
  const hasil = objek.map(({ baris, obj, galat }) => {
    let errors = { ...galat };
    let val = null;
    if (!j.delegasiIcd) {
      const v = j.validasi(obj, ctx);
      errors = { ...v.errors, ...errors };
      val = v.data;
    } else {
      for (const c of j.kolom) if (c.wajib && !obj[c.key]) errors[c.key] = 'Wajib diisi';
      val = obj;
    }
    const k = j.kunci(obj);
    if (k && sudah.has(k)) errors._duplikat = `Duplikat dengan baris ${sudah.get(k)} di berkas yang sama`;
    else if (k) sudah.set(k, baris);
    return { baris, obj, data: Object.keys(errors).length ? null : val, errors };
  });

  const valid = hasil.filter((h) => h.data);
  const galatBerkas = j.validasiBerkas && valid.length ? j.validasiBerkas(valid.map((h) => h.data), ctx) : [];
  const galat = hasil
    .filter((h) => !h.data)
    .flatMap((h) => Object.entries(h.errors).map(([kolom, pesan]) => ({ baris: h.baris, kolom: kolom === '_duplikat' ? null : kolom, pesan })));

  return {
    kode,
    ctx,
    hasil,
    ringkasan: {
      jenis: kode,
      nama_berkas: file.originalname,
      format: tabel.format,
      encoding: tabel.encoding ?? null,
      pemisah: tabel.delimiter === '\t' ? 'TAB' : (tabel.delimiter ?? null),
      baris_header: hIdx + 1,
      kolom_dikenali: Object.keys(kolomBerkas),
      kolom_diabaikan: diabaikan,
      total: hasil.length,
      valid: valid.length,
      tidak_valid: hasil.length - valid.length,
      galat_berkas: galatBerkas,
    },
    galat,
  };
}

const pratinjau = (hasil, n = 50) => hasil.slice(0, n).map((h) => ({ baris: h.baris, data: h.obj, valid: Boolean(h.data), galat: h.errors }));

router.post('/:jenis/periksa', terimaBerkas, async (req, res) => {
  const { kode, j } = ambilJenis(req);
  const opsi = opsiSchema.safeParse(req.body ?? {});
  if (!opsi.success) throw ValidationError(formatIssues(opsi.error.issues));
  const p = await periksa({ kode, j, file: req.file, opsi: opsi.data, user: req.user });
  ok(res, { ...p.ringkasan, galat: p.galat.slice(0, 1000), galat_terpotong: p.galat.length > 1000, pratinjau: pratinjau(p.hasil) });
});

// =============================================================================
// Proses (uji / simpan)
// =============================================================================
const sedangImpor = new Set();

router.post('/:jenis/proses', terimaBerkas, async (req, res) => {
  const { kode, j } = ambilJenis(req);
  const o = opsiSchema.safeParse(req.body ?? {});
  if (!o.success) throw ValidationError(formatIssues(o.error.issues));
  const opsi = o.data;
  if (sedangImpor.has(kode)) throw new AppError(409, 'CONFLICT', 'Impor jenis ini sedang berjalan oleh pengguna lain. Coba lagi sebentar.');
  sedangImpor.add(kode);
  const mulai = Date.now();
  try {
    const p = await periksa({ kode, j, file: req.file, opsi, user: req.user });
    const { ringkasan, hasil, ctx } = p;
    if (ringkasan.galat_berkas.length) {
      return ok(res, laporan({ ringkasan, opsi, status: 'DITOLAK', pesan: ringkasan.galat_berkas.join('; '), baris: [], galat: p.galat }));
    }
    if (ringkasan.tidak_valid && !opsi.lewati_galat) {
      return ok(res, laporan({ ringkasan, opsi, status: 'DITOLAK', pesan: `${ringkasan.tidak_valid} baris tidak valid. Perbaiki berkas, atau centang "lewati baris bergalat".`, baris: [], galat: p.galat }));
    }

    let baris = hasil.filter((h) => !h.data).map((h) => ({ baris: h.baris, status: 'GAGAL', pesan: Object.values(h.errors).join('; ') }));
    let status = opsi.uji ? 'UJI_OK' : 'SELESAI';
    let pesan = null;

    if (j.delegasiIcd) {
      const { imporIcd } = await import('../master/icd.import.js');
      const validIcd = hasil.filter((h) => h.data);
      const rows = validIcd.map((h) => h.data);
      if (!rows.length) throw BadRequest('Tidak ada baris valid untuk diimpor');
      // Modul ICD menomori baris seperti CSV berheader (baris data pertama = 2) → petakan ke baris berkas asli.
      const barisAsli = (n) => validIcd[Number(n) - 2]?.baris ?? n;
      const r = await imporIcd(
        { jenis: j.delegasiIcd, mode: opsi.uji ? 'preview' : 'commit', format: 'rows', rows, nama_file: req.file.originalname.slice(0, 200), sumber: 'FILE', timpa_nama: opsi.mode === 'tambah_ubah' },
        { penggunaId: req.user.id },
      );
      baris = [...baris, ...(r.daftar_galat ?? []).map((g) => ({ baris: barisAsli(g.baris), status: 'GAGAL', pesan: g.pesan }))];
      ringkasan.icd = { baru: r.baru, diperbarui: r.diperbarui, nama_dipertahankan: r.nama_dipertahankan, dilewati: r.dilewati, duplikat: r.duplikat };
      const tambah = r.baru ?? 0;
      const ubah = r.diperbarui ?? 0;
      return selesai({ kode, j, req, res, ringkasan, opsi, status, pesan: opsi.uji ? 'Uji coba: belum ada data yang disimpan' : null, baris, galat: p.galat, hitung: { tambah, ubah, lewati: (r.dilewati ?? 0) + (r.duplikat ?? 0), gagal: baris.length }, mulai });
    }

    const conn = await pool.getConnection();
    conn.__afterCommit = [];
    try {
      await conn.beginTransaction();
      const valid = hasil.filter((h) => h.data);
      if (j.simpanBerkas) {
        baris = [...baris, ...(await j.simpanBerkas(conn, valid, ctx))];
      } else {
        for (const h of valid) {
          if (opsi.lewati_galat) await conn.query('SAVEPOINT impor_baris');
          // Event pasca-commit (mis. pasien.dibuat) dari baris yang dibatalkan ke SAVEPOINT harus ikut dibuang.
          const nAfter = conn.__afterCommit.length;
          try {
            // Sel yang benar-benar terisi di baris ini (mode tambah_ubah hanya menimpa sel terisi).
            ctx.terisi = new Set(Object.keys(h.obj));
            const r = await j.simpan(conn, h.data, ctx);
            baris.push({ baris: h.baris, status: r.status, pesan: r.pesan ?? null, ref: r.ref ?? null });
            if (opsi.lewati_galat) await conn.query('RELEASE SAVEPOINT impor_baris');
          } catch (e) {
            const msg = e.code === 'ER_DUP_ENTRY' ? `Data ganda: ${String(e.sqlMessage ?? '').replace(/^Duplicate entry/, 'nilai')}` : (e.message ?? 'Gagal menyimpan');
            if (!opsi.lewati_galat) {
              e.barisImpor = h.baris;
              e.pesanImpor = msg;
              throw e;
            }
            await conn.query('ROLLBACK TO SAVEPOINT impor_baris');
            conn.__afterCommit.length = nAfter;
            baris.push({ baris: h.baris, status: 'GAGAL', pesan: msg });
          }
        }
      }
      if (opsi.uji) {
        await conn.rollback();
        pesan = 'Uji coba berhasil dijalankan lalu DIBATALKAN — belum ada data yang disimpan.';
      } else {
        await conn.commit();
        for (const fn of conn.__afterCommit) setImmediate(fn);
      }
    } catch (e) {
      await conn.rollback().catch(() => {});
      status = 'GAGAL';
      pesan = e.barisImpor ? `Baris ${e.barisImpor}: ${e.pesanImpor} — seluruh impor dibatalkan.` : `Impor dibatalkan: ${e.message}`;
      baris = [...baris.filter((b) => b.status === 'GAGAL'), ...(e.barisImpor ? [{ baris: e.barisImpor, status: 'GAGAL', pesan: e.pesanImpor }] : [])];
    } finally {
      conn.__afterCommit = null;
      conn.release();
    }
    const hitung = { tambah: 0, ubah: 0, lewati: 0, gagal: 0 };
    for (const b of baris) hitung[b.status === 'TAMBAH' ? 'tambah' : b.status === 'UBAH' ? 'ubah' : b.status === 'LEWATI' ? 'lewati' : 'gagal']++;
    return selesai({ kode, j, req, res, ringkasan, opsi, status, pesan, baris, galat: p.galat, hitung, mulai });
  } finally {
    sedangImpor.delete(kode);
  }
});

function laporan({ ringkasan, opsi, status, pesan, baris, galat, hitung, durasi_ms }) {
  return {
    ...ringkasan,
    status,
    pesan,
    uji: opsi.uji,
    mode: opsi.mode,
    lewati_galat: opsi.lewati_galat,
    ...(hitung ?? { tambah: 0, ubah: 0, lewati: 0, gagal: ringkasan.tidak_valid }),
    durasi_ms: durasi_ms ?? null,
    baris: baris.sort((a, b) => a.baris - b.baris).slice(0, 20_000),
    galat: galat.slice(0, 1000),
  };
}

async function selesai({ kode, j, req, res, ringkasan, opsi, status, pesan, baris, galat, hitung, mulai }) {
  const durasi = Date.now() - mulai;
  const out = laporan({ ringkasan, opsi, status, pesan, baris, galat, hitung, durasi_ms: durasi });
  try {
    await query(
      `INSERT INTO impor_log (jenis, nama_berkas, format, encoding, mode, uji, total, tambah, ubah, lewati, gagal, status, ringkasan, pengguna_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [kode, ringkasan.nama_berkas.slice(0, 200), ringkasan.format, ringkasan.encoding, opsi.mode, opsi.uji ? 1 : 0, ringkasan.total, hitung.tambah, hitung.ubah, hitung.lewati, hitung.gagal, status,
        JSON.stringify({ pesan, durasi_ms: durasi, galat: baris.filter((b) => b.status === 'GAGAL').slice(0, 50), icd: ringkasan.icd ?? undefined }), req.user.id],
    );
  } catch (e) {
    console.error('[impor] gagal mencatat impor_log:', e.message);
  }
  await audit(req, {
    aksi: opsi.uji ? 'IMPOR_UJI' : 'IMPOR',
    entitas: `impor_${kode}`.slice(0, 60),
    data: { jenis: j.nama, berkas: ringkasan.nama_berkas, format: ringkasan.format, encoding: ringkasan.encoding, mode: opsi.mode, status, total: ringkasan.total, ...hitung },
  });
  return ok(res, out);
}

export default { prefix: '/impor', router };
