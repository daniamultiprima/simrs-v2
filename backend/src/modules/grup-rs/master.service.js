/**
 * MASTER BERSAMA GRUP RS (N3-04).
 *  HUB     : susun paket (potret item master hub) → terbit (versi per jenis) → distribusi ke anggota AKTIF
 *            (pekerja ber-kunci, coba ulang bertahap) → terima laporan keputusan anggota.
 *  ANGGOTA : terima paket (idempoten per uid) → pratinjau perbedaan per item terhadap data LOKAL →
 *            terima/tolak per item (transaksi; hanya field daftar putih) → log sinkron → laporan ke hub.
 * Data lokal TIDAK PERNAH ditimpa tanpa keputusan pengguna berizin.
 */
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { DEF_JENIS, JENIS_MASTER, MAKS_ITEM_PAKET, cekPrasyarat, hitungSimpul, validasiItems } from './master-jenis.js';
import { bacaKonfigurasi, wajibPeran } from './konfigurasi.js';
import { kirimDistribusi, uidBaru } from './hub.service.js';
import { panggilHub } from './anggota.service.js';

const MAKS_BYTE_PAKET = 3_500_000; // batas body JSON API 4 MB
const MAKS_SIMPUL_PAKET = 40_000; // batas jsonShapeGuard 50.000 node

const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

// =============================================================================
// HUB
// =============================================================================
export const paketSchema = z
  .object({
    jenis: z.enum(JENIS_MASTER),
    judul: z.string().trim().min(3, 'Judul wajib diisi').max(150),
    catatan: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(1000).nullable().optional()),
    kunci: z.array(z.string().trim().min(1).max(60)).min(1, 'Pilih minimal satu item').max(MAKS_ITEM_PAKET),
    opsi: z.object({ sertakan_tarif: z.boolean().default(false), sertakan_formularium: z.boolean().default(false) }).strict().default({ sertakan_tarif: false, sertakan_formularium: false }),
  })
  .strict();

export async function cariSumber(jenis, q) {
  await wajibPeran('HUB');
  const d = DEF_JENIS[jenis];
  if (!d) throw BadRequest('Jenis master tidak dikenal');
  return d.cariSumber(String(q ?? '').trim().slice(0, 60));
}

export async function buatPaket(data, user) {
  await wajibPeran('HUB');
  const kunci = [...new Set(data.kunci)];
  const items = await DEF_JENIS[data.jenis].ambilSumber(kunci, data.opsi);
  const ditemukan = new Set(items.map((i) => String(i.kode).toUpperCase()));
  const hilang = kunci.filter((k) => !ditemukan.has(k.toUpperCase()));
  if (hilang.length) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { kunci: `Tidak ditemukan di master hub: ${hilang.slice(0, 10).join(', ')}${hilang.length > 10 ? ' …' : ''}` });
  const v = validasiItems(data.jenis, items);
  if (v.galat) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { kunci: `Item ${v.galat.kunci ?? v.galat.indeks} tidak memenuhi skema master grup: ${v.galat.pesan}` });
  const teks = JSON.stringify(v.items);
  if (Buffer.byteLength(teks) > MAKS_BYTE_PAKET || hitungSimpul(v.items) > MAKS_SIMPUL_PAKET) throw BadRequest('Paket terlalu besar — pecah menjadi beberapa paket');
  const uid = uidBaru();
  const r = await query(
    'INSERT INTO grup_master_paket (uid, jenis, judul, catatan, opsi, items, jumlah_item, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [uid, data.jenis, data.judul, data.catatan ?? null, JSON.stringify(data.opsi), teks, v.items.length, user.id],
  );
  return detailPaket(r.insertId);
}

export async function daftarPaket({ status, jenis, limit, offset }) {
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('p.status = ?');
    params.push(status);
  }
  if (jenis) {
    where.push('p.jenis = ?');
    params.push(jenis);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(
      `SELECT p.id, p.uid, p.jenis, p.versi, p.judul, p.jumlah_item, p.status, p.terbit_at, p.created_at, u.nama AS dibuat_oleh_nama,
              (SELECT COUNT(*) FROM grup_master_distribusi d WHERE d.paket_id = p.id) AS distribusi_total,
              (SELECT COUNT(*) FROM grup_master_distribusi d WHERE d.paket_id = p.id AND d.status = 'TERKIRIM') AS distribusi_terkirim,
              (SELECT COUNT(*) FROM grup_master_distribusi d WHERE d.paket_id = p.id AND d.status = 'GAGAL') AS distribusi_gagal,
              (SELECT COUNT(*) FROM grup_master_distribusi d WHERE d.paket_id = p.id AND d.laporan IS NOT NULL) AS distribusi_dilaporkan
         FROM grup_master_paket p LEFT JOIN pengguna u ON u.id = p.dibuat_oleh
        WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM grup_master_paket p WHERE ${w}`, params),
  ]);
  return { rows, total: Number(total.n) };
}

export async function detailPaket(id) {
  const p = await queryOne('SELECT p.*, u.nama AS dibuat_oleh_nama FROM grup_master_paket p LEFT JOIN pengguna u ON u.id = p.dibuat_oleh WHERE p.id = ?', [id]);
  if (!p) throw NotFound('Paket master');
  const distribusi = await query(
    `SELECT d.id, d.anggota_id, a.kode, a.nama, d.status, d.percobaan, d.berikut_at, d.galat, d.terkirim_at, d.laporan, d.laporan_at
       FROM grup_master_distribusi d JOIN grup_anggota a ON a.id = d.anggota_id WHERE d.paket_id = ? ORDER BY a.kode`,
    [id],
  );
  return { ...p, items: parse(p.items), opsi: parse(p.opsi), distribusi };
}

export async function hapusPaket(id) {
  const r = await query("DELETE FROM grup_master_paket WHERE id = ? AND status = 'DRAFT'", [id]);
  if (!r.affectedRows) {
    if (await queryOne('SELECT id FROM grup_master_paket WHERE id = ?', [id])) throw Conflict('Paket yang sudah terbit tidak bisa dihapus');
    throw NotFound('Paket master');
  }
  return { id };
}

/** Terbitkan: tetapkan versi (per jenis), buat baris distribusi utk semua anggota AKTIF, kirim segera. */
export async function terbitkanPaket(id, user, { requestId } = {}) {
  await wajibPeran('HUB');
  const dist = await transaction(async (conn) => {
    const p = await queryOne('SELECT id, jenis, status FROM grup_master_paket WHERE id = ? FOR UPDATE', [id], conn);
    if (!p) throw NotFound('Paket master');
    if (p.status !== 'DRAFT') throw Conflict('Paket sudah terbit');
    // Kunci baris paket per jenis agar dua terbit bersamaan tidak berebut nomor versi.
    const maks = await queryOne('SELECT COALESCE(MAX(versi), 0) AS v FROM grup_master_paket WHERE jenis = ? FOR UPDATE', [p.jenis], conn);
    await query("UPDATE grup_master_paket SET status = 'TERBIT', versi = ?, terbit_oleh = ?, terbit_at = NOW() WHERE id = ?", [Number(maks.v) + 1, user.id, id], conn);
    await query(
      `INSERT INTO grup_master_distribusi (paket_id, anggota_id, status, berikut_at)
       SELECT ?, a.id, 'MENUNGGU', NOW() FROM grup_anggota a WHERE a.status = 'AKTIF'`,
      [id],
      conn,
    );
    return query('SELECT id FROM grup_master_distribusi WHERE paket_id = ?', [id], conn);
  });
  const hasil = await Promise.all(dist.map((d) => kirimDistribusi(d.id, { requestId })));
  return { paket: await detailPaket(id), terkirim: hasil.filter((h) => h.ok).length, gagal: hasil.filter((h) => !h.ok).length };
}

/** Kirim ulang distribusi yang gagal (atau ke anggota yang baru aktif setelah paket terbit). */
export async function kirimUlangPaket(id, { requestId } = {}) {
  await wajibPeran('HUB');
  const p = await queryOne('SELECT id, status FROM grup_master_paket WHERE id = ?', [id]);
  if (!p) throw NotFound('Paket master');
  if (p.status !== 'TERBIT') throw Conflict('Paket belum terbit');
  await query(
    `INSERT IGNORE INTO grup_master_distribusi (paket_id, anggota_id, status, berikut_at)
     SELECT ?, a.id, 'MENUNGGU', NOW() FROM grup_anggota a WHERE a.status = 'AKTIF'`,
    [id],
  );
  await query(
    `UPDATE grup_master_distribusi d JOIN grup_anggota a ON a.id = d.anggota_id
        SET d.status = 'MENUNGGU', d.percobaan = 0, d.berikut_at = NOW()
      WHERE d.paket_id = ? AND d.status = 'GAGAL' AND a.status = 'AKTIF'`,
    [id],
  );
  const dist = await query("SELECT id FROM grup_master_distribusi WHERE paket_id = ? AND status = 'MENUNGGU'", [id]);
  const hasil = await Promise.all(dist.map((d) => kirimDistribusi(d.id, { requestId })));
  return { paket: await detailPaket(id), terkirim: hasil.filter((h) => h.ok).length, gagal: hasil.filter((h) => !h.ok).length };
}

// =============================================================================
// ANGGOTA
// =============================================================================
export const paketMasukSchema = z
  .object({
    uid: z.uuid(),
    jenis: z.enum(JENIS_MASTER),
    versi: z.number().int().positive(),
    judul: z.string().trim().min(1).max(150),
    catatan: z.string().max(1000).nullable(),
    opsi: z.object({ sertakan_tarif: z.boolean().optional(), sertakan_formularium: z.boolean().optional() }).strict(),
    items: z.array(z.unknown()).min(1).max(MAKS_ITEM_PAKET),
  })
  .strict();

/** Terima paket dari hub (M2M). Idempoten per uid. */
export async function terimaPaket(body, { hubKode }) {
  const v = validasiItems(body.jenis, body.items);
  if (v.galat) throw new AppError(422, 'VALIDATION_ERROR', 'Paket master tidak valid', { items: `Item ${v.galat.kunci ?? v.galat.indeks}: ${v.galat.pesan}` });
  return transaction(async (conn) => {
    const ada = await queryOne('SELECT id FROM grup_master_masuk WHERE uid = ?', [body.uid], conn);
    if (ada) return { diterima: true, duplikat: true, id: ada.id };
    const r = await query(
      'INSERT INTO grup_master_masuk (uid, hub_kode, jenis, versi, judul, catatan, opsi, jumlah_item) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [body.uid, hubKode, body.jenis, body.versi, body.judul, body.catatan, JSON.stringify(body.opsi ?? {}), v.items.length],
      conn,
    );
    for (let i = 0; i < v.items.length; i += 200) {
      const potong = v.items.slice(i, i + 200);
      await query(`INSERT INTO grup_master_masuk_item (masuk_id, kunci, data) VALUES ${potong.map(() => '(?, ?, ?)').join(', ')}`, potong.flatMap((it) => [r.insertId, it.kode, JSON.stringify(it)]), conn);
    }
    return { diterima: true, duplikat: false, id: r.insertId };
  });
}

export async function daftarMasuk({ status, jenis, limit, offset }) {
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('m.status = ?');
    params.push(status);
  }
  if (jenis) {
    where.push('m.jenis = ?');
    params.push(jenis);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(
      `SELECT m.id, m.uid, m.hub_kode, m.jenis, m.versi, m.judul, m.jumlah_item, m.status, m.diterima_at, m.selesai_at, m.laporan_terkirim,
              (SELECT COUNT(*) FROM grup_master_masuk_item i WHERE i.masuk_id = m.id AND i.status = 'MENUNGGU') AS menunggu,
              (SELECT COUNT(*) FROM grup_master_masuk_item i WHERE i.masuk_id = m.id AND i.status = 'DITERAPKAN') AS diterapkan,
              (SELECT COUNT(*) FROM grup_master_masuk_item i WHERE i.masuk_id = m.id AND i.status = 'DITOLAK') AS ditolak
         FROM grup_master_masuk m WHERE ${w} ORDER BY m.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM grup_master_masuk m WHERE ${w}`, params),
  ]);
  return { rows, total: Number(total.n) };
}

/** Versi tertinggi yang sudah diterapkan untuk satu item (pengaman paket lama menimpa paket baru). */
async function versiTerapan(jenis, kunci, conn) {
  const r = await queryOne("SELECT MAX(versi) AS v FROM grup_master_sinkron_log WHERE jenis = ? AND kunci = ? AND aksi IN ('TAMBAH','UBAH','SAMA')", [jenis, kunci], conn);
  return r?.v == null ? null : Number(r.v);
}

/** Pratinjau perbedaan satu item terhadap data lokal. */
async function pratinjauItem(jenis, versi, item, conn) {
  const d = DEF_JENIS[jenis];
  const lokal = await d.bacaLokal(item.kode, conn);
  let galat = await cekPrasyarat(jenis, item, lokal, conn);
  const vt = await versiTerapan(jenis, item.kode, conn);
  if (!galat && vt != null && vt > versi) galat = `Versi lebih baru (v${vt}) dari item ini sudah diterapkan`;
  const beda = galat ? [] : d.beda(item, lokal);
  return { lokal, galat, beda, aksi: galat ? 'GALAT' : !lokal ? 'BARU' : beda.length ? 'UBAH' : 'SAMA' };
}

export async function detailMasuk(id) {
  const m = await queryOne('SELECT * FROM grup_master_masuk WHERE id = ?', [id]);
  if (!m) throw NotFound('Paket master masuk');
  const items = await query(
    `SELECT i.id, i.kunci, i.data, i.status, i.alasan, i.diputuskan_at, u.nama AS diputuskan_oleh_nama
       FROM grup_master_masuk_item i LEFT JOIN pengguna u ON u.id = i.diputuskan_oleh WHERE i.masuk_id = ? ORDER BY i.id`,
    [id],
  );
  const out = [];
  for (const it of items) {
    const data = parse(it.data);
    const base = { id: it.id, kunci: it.kunci, nama: data.nama ?? null, status: it.status, alasan: it.alasan, diputuskan_at: it.diputuskan_at, diputuskan_oleh_nama: it.diputuskan_oleh_nama, data };
    if (it.status !== 'MENUNGGU') out.push({ ...base, aksi: null, beda: [], galat: null });
    else {
      const p = await pratinjauItem(m.jenis, m.versi, data);
      out.push({ ...base, aksi: p.aksi, beda: p.beda, galat: p.galat });
    }
  }
  return { ...m, opsi: parse(m.opsi), izin_lokal: DEF_JENIS[m.jenis].izinLokal, items: out };
}

export const keputusanSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            kunci: z.string().trim().min(1).max(60),
            keputusan: z.enum(['TERIMA', 'TOLAK']),
            alasan: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(255).nullable().optional()),
          })
          .strict(),
      )
      .min(1, 'Pilih minimal satu item')
      .max(MAKS_ITEM_PAKET),
  })
  .strict();

/** Ringkas data lokal pada field yang dikirim paket (untuk log "sebelum"). */
function potretSebelum(item, lokal) {
  if (!lokal) return null;
  const out = {};
  for (const k of Object.keys(item)) {
    if (k === 'kode') continue;
    if (k === 'formularium') out.formularium = lokal.formularium ? Object.fromEntries(Object.keys(item.formularium).map((f) => [f, lokal.formularium[f] ?? null])) : null;
    else if (k === 'tarif') out.tarif = lokal.tarif ?? [];
    else out[k] = lokal[k] ?? null;
  }
  return out;
}

/**
 * Terapkan keputusan per item (SATU transaksi — bila satu item yang diterima gagal prasyarat,
 * seluruh keputusan dibatalkan & galat per item dikembalikan 409).
 */
export async function putuskan(id, { items }, user, { requestId } = {}) {
  await wajibPeran('ANGGOTA');
  const m0 = await queryOne('SELECT jenis FROM grup_master_masuk WHERE id = ?', [id]);
  if (!m0) throw NotFound('Paket master masuk');
  const izin = DEF_JENIS[m0.jenis].izinLokal;
  if (!hasPermission(user.izin, izin)) throw new AppError(403, 'FORBIDDEN', `Menerapkan master ${DEF_JENIS[m0.jenis].label} memerlukan izin ${izin}`);
  for (const k of items) if (k.keputusan === 'TOLAK' && (!k.alasan || k.alasan.length < 3)) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { items: `Alasan penolakan item ${k.kunci} wajib diisi` });
  const unik = new Set(items.map((k) => k.kunci.toUpperCase()));
  if (unik.size !== items.length) throw BadRequest('Item ganda dalam keputusan');

  const hasil = await transaction(async (conn) => {
    const m = await queryOne('SELECT * FROM grup_master_masuk WHERE id = ? FOR UPDATE', [id], conn);
    const d = DEF_JENIS[m.jenis];
    const galat = [];
    const ringkas = { TAMBAH: 0, UBAH: 0, SAMA: 0, TOLAK: 0 };
    for (const k of items) {
      const it = await queryOne('SELECT * FROM grup_master_masuk_item WHERE masuk_id = ? AND kunci = ? FOR UPDATE', [id, k.kunci], conn);
      if (!it) {
        galat.push({ kunci: k.kunci, pesan: 'Item tidak ada di paket' });
        continue;
      }
      if (it.status !== 'MENUNGGU') {
        galat.push({ kunci: k.kunci, pesan: `Item sudah diputuskan (${it.status})` });
        continue;
      }
      const item = parse(it.data);
      if (k.keputusan === 'TOLAK') {
        await query("UPDATE grup_master_masuk_item SET status = 'DITOLAK', alasan = ?, diputuskan_oleh = ?, diputuskan_at = NOW() WHERE id = ?", [k.alasan, user.id, it.id], conn);
        await query('INSERT INTO grup_master_sinkron_log (masuk_id, item_id, jenis, kunci, versi, aksi, alasan, pengguna_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, it.id, m.jenis, it.kunci, m.versi, 'TOLAK', k.alasan, user.id], conn);
        ringkas.TOLAK += 1;
        continue;
      }
      // Validasi ulang item (skema bisa berubah sejak paket diterima).
      const ulang = d.itemSchema.safeParse(item);
      if (!ulang.success) {
        galat.push({ kunci: k.kunci, pesan: `Tidak sesuai skema: ${ulang.error.issues[0]?.message}` });
        continue;
      }
      const lokal = await d.bacaLokal(item.kode, conn, { kunci: true });
      let pesan = await cekPrasyarat(m.jenis, item, lokal, conn);
      const vt = await versiTerapan(m.jenis, item.kode, conn);
      if (!pesan && vt != null && vt > m.versi) pesan = `Versi lebih baru (v${vt}) sudah diterapkan`;
      if (pesan) {
        galat.push({ kunci: k.kunci, pesan });
        continue;
      }
      const beda = d.beda(item, lokal);
      const aksi = !lokal ? 'TAMBAH' : beda.length ? 'UBAH' : 'SAMA';
      if (aksi !== 'SAMA') await d.terapkan(ulang.data, lokal, conn, { penggunaId: user.id });
      await query("UPDATE grup_master_masuk_item SET status = 'DITERAPKAN', alasan = NULL, diputuskan_oleh = ?, diputuskan_at = NOW() WHERE id = ?", [user.id, it.id], conn);
      await query(
        'INSERT INTO grup_master_sinkron_log (masuk_id, item_id, jenis, kunci, versi, aksi, sebelum, sesudah, pengguna_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, it.id, m.jenis, it.kunci, m.versi, aksi, JSON.stringify(potretSebelum(item, lokal)), JSON.stringify(item), user.id],
        conn,
      );
      ringkas[aksi] += 1;
    }
    if (galat.length) throw new AppError(409, 'GRUP_MASTER_GAGAL', `${galat.length} item tidak dapat diproses — tidak ada perubahan yang disimpan`, { items: galat });
    const sisa = await queryOne("SELECT COUNT(*) AS n FROM grup_master_masuk_item WHERE masuk_id = ? AND status = 'MENUNGGU'", [id], conn);
    const selesai = Number(sisa.n) === 0;
    await query(
      `UPDATE grup_master_masuk SET status = ?, selesai_at = IF(? = 1, NOW(), NULL), laporan_terkirim = 0, laporan_percobaan = 0, laporan_berikut_at = NOW() WHERE id = ?`,
      [selesai ? 'SELESAI' : 'SEBAGIAN', selesai ? 1 : 0, id],
      conn,
    );
    return { ringkas, selesai, menunggu: Number(sisa.n) };
  });
  const laporan = await kirimLaporan(id, { requestId });
  return { ...hasil, laporan_terkirim: laporan.ok };
}

/** Kirim ringkasan keputusan sebuah paket ke hub. Tidak melempar. */
export async function kirimLaporan(id, { requestId } = {}) {
  const m = await queryOne('SELECT * FROM grup_master_masuk WHERE id = ?', [id]);
  if (!m || Number(m.laporan_terkirim)) return { ok: true };
  const r = await queryOne(
    `SELECT SUM(status = 'DITERAPKAN') AS diterapkan, SUM(status = 'DITOLAK') AS ditolak, SUM(status = 'MENUNGGU') AS menunggu FROM grup_master_masuk_item WHERE masuk_id = ?`,
    [id],
  );
  const ringkasan = { diterapkan: Number(r.diterapkan ?? 0), ditolak: Number(r.ditolak ?? 0), menunggu: Number(r.menunggu ?? 0), status: m.status };
  try {
    await panggilHub({ method: 'POST', path: '/hub/master/laporan', body: { uid: m.uid, ringkasan }, requestId, timeoutMs: 15_000 });
    await query('UPDATE grup_master_masuk SET laporan_terkirim = 1 WHERE id = ?', [id]);
    return { ok: true };
  } catch (err) {
    const n = Number(m.laporan_percobaan) + 1;
    await query('UPDATE grup_master_masuk SET laporan_percobaan = ?, laporan_berikut_at = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?', [n, Math.min(60, 2 ** (n - 1)), id]);
    return { ok: false, galat: err.message };
  }
}

/** Pekerja anggota: kirim laporan yang tertunda. */
export async function pekerjaLaporan() {
  const konf = await bacaKonfigurasi();
  if (konf.peran !== 'ANGGOTA' || konf.status !== 'AKTIF') return { lewati: true };
  const rows = await query('SELECT id FROM grup_master_masuk WHERE laporan_terkirim = 0 AND laporan_berikut_at <= NOW() AND laporan_percobaan < 20 ORDER BY id LIMIT 20');
  let ok = 0;
  for (const r of rows) if ((await kirimLaporan(r.id)).ok) ok += 1;
  return { diproses: rows.length, terkirim: ok };
}

export async function sinkronLog({ jenis, kunci, limit, offset }) {
  const where = ['1=1'];
  const params = [];
  if (jenis) {
    where.push('l.jenis = ?');
    params.push(jenis);
  }
  if (kunci) {
    where.push('l.kunci = ?');
    params.push(kunci);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(
      `SELECT l.id, l.masuk_id, l.jenis, l.kunci, l.versi, l.aksi, l.sebelum, l.sesudah, l.alasan, l.created_at, u.nama AS pengguna_nama, m.judul
         FROM grup_master_sinkron_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id LEFT JOIN grup_master_masuk m ON m.id = l.masuk_id
        WHERE ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM grup_master_sinkron_log l WHERE ${w}`, params),
  ]);
  return { rows, total: Number(total.n) };
}
