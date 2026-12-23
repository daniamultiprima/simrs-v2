/**
 * IMPLAN TERSTRUKTUR PADA LAPORAN OPERASI (N2-38, migrasi 722) — dipasang di /api/v1/kamar-operasi.
 *
 *   GET    /jadwal/:jid/implan                daftar implan operasi + teks implan lama (kompatibilitas)
 *   POST   /jadwal/:jid/implan                catat implan (hasil pindai GS1/UDI dan/atau isian manual)
 *   PATCH  /implan/:implanId                  lengkapi/ubah (data hasil pindai tidak dapat diubah)
 *   DELETE /implan/:implanId  { alasan }      hapus (soft delete, beralasan)
 *
 * Aturan:
 *  - Implan dicatat/diubah hanya saat operasi BERLANGSUNG (sama dengan laporan operasi: setelah
 *    SELESAI terkunci, buka lewat "Koreksi"). Izin: ok.layani; baca: ok.lihat / rme.lihat.
 *  - Bila `udi_mentah` dikirim, server mengurai ulang (sumber kebenaran): GTIN/lot/seri/kedaluwarsa
 *    diambil dari barcode; isian manual yang BERBEDA dari barcode ditolak (422).
 *  - Minimal satu pengenal ketertelusuran: GTIN, lot, atau nomor seri.
 *  - IMPLAN KEDALUWARSA (kedaluwarsa < tanggal operasi) DITOLAK (422). Pengecualian satu-satunya:
 *    implan yang TERNYATA SUDAH TERPASANG (diketahui saat dokumentasi) tetap HARUS tercatat agar
 *    pasien masuk registri recall → wajib `alasan_kedaluwarsa` (kronologi, ≥ 10 karakter); baris
 *    ditandai kedaluwarsa_saat_pasang = 1, tercatat di audit, dan pengguna diarahkan melapor IKP.
 *  - GTIN + nomor seri bersifat unik global (satu unit fisik) → seri yang sama tidak bisa dicatat
 *    dua kali (409).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { zGtin, uraiGs1, pesanGalatGs1, sudahKedaluwarsa, cariBarangGtin, MAKS_PANJANG_GS1 } from '../../core/gs1.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { paramDariTabel } from '../kunjungan/kunjungan.helpers.js';

export const SISI_IMPLAN = ['KANAN', 'KIRI', 'BILATERAL', 'TIDAK_BERLAKU'];
/** Status operasi tempat implan boleh dicatat/diubah. */
const STATUS_BOLEH = ['BERLANGSUNG'];

const kosongNull = (v) => (v === '' ? null : v);
/** Lot / seri: maks 20 karakter (GS1 AI 10/21), tanpa karakter kontrol. */
const kodeUdi = (label) =>
  z.preprocess(
    kosongNull,
    z.string().trim().max(20, `${label} maksimal 20 karakter (GS1)`).regex(/^[^\u0000-\u001f]*$/, `${label} memuat karakter tidak valid`).nullable().optional(),
  );

const dasarSchema = {
  nama: zx.optStr(500),
  gtin: zGtin(),
  lot: kodeUdi('Lot'),
  serial: kodeUdi('Nomor seri'),
  kedaluwarsa: zx.optDate(),
  tgl_produksi: zx.optDate(),
  produsen: zx.optStr(150),
  lokasi: zx.optStr(120),
  sisi: z.preprocess(kosongNull, z.enum(SISI_IMPLAN, { error: 'Sisi pemasangan tidak valid' }).nullable().optional()),
  barang_id: zx.optId(),
  alasan_kedaluwarsa: zx.optStr(255),
  catatan: zx.optStr(255),
};

const tambahSchema = z.object({
  ...dasarSchema,
  // Teks apa adanya dari pemindai (GS1 DataMatrix/GS1-128/Digital Link); GS disimpan sebagai 0x1D.
  udi_mentah: z.preprocess(kosongNull, z.string().max(MAKS_PANJANG_GS1, `Maksimal ${MAKS_PANJANG_GS1} karakter`).nullable().optional()),
  jumlah: zx.numOr(1, z.number().int('Jumlah harus bilangan bulat').min(1, 'Minimal 1').max(999)),
});

// PATCH: tanpa udi_mentah (pindai ulang = hapus + tambah); tanpa .default() (lihat partialUpdate).
const ubahSchema = z.object({ ...dasarSchema, jumlah: zx.optNum(z.number().int('Jumlah harus bilangan bulat').min(1, 'Minimal 1').max(999)) });

/** Kolom ketertelusuran yang berasal dari barcode. */
const KOLOM_PINDAI = ['gtin', 'lot', 'serial', 'kedaluwarsa', 'tgl_produksi'];

/**
 * Gabungkan isian manual dengan hasil pindai. Fungsi murni (diuji).
 * @returns {{ data: object, err: Record<string,string>, sumber: 'PINDAI'|'MANUAL' }}
 */
export function gabungPindai(body, opsi = {}) {
  const err = {};
  const data = { ...body };
  if (!body.udi_mentah) return { data, err, sumber: 'MANUAL' };
  const h = uraiGs1(body.udi_mentah, opsi);
  if (!h.gs1) {
    err.udi_mentah = h.galat[0]?.kode === 'HIBC' ? h.galat[0].pesan : 'Bukan barcode GS1/UDI — pindai DataMatrix/GS1-128 pada label implan, atau isi data secara manual';
    return { data, err, sumber: 'PINDAI' };
  }
  if (h.galat.length) {
    err.udi_mentah = `Barcode tidak terbaca benar: ${pesanGalatGs1(h)}`;
    return { data, err, sumber: 'PINDAI' };
  }
  const dariPindai = { gtin: h.gtin, lot: h.batch, serial: h.serial, kedaluwarsa: h.kedaluwarsa, tgl_produksi: h.tgl_produksi };
  for (const k of KOLOM_PINDAI) {
    const v = dariPindai[k];
    if (v == null) continue;
    if (data[k] != null && String(data[k]) !== String(v)) err[k] = `Berbeda dengan hasil pindai barcode (${v})`;
    else data[k] = v;
  }
  return { data, err, sumber: 'PINDAI' };
}

/**
 * Validasi bisnis implan (setelah digabung dengan data lama untuk PATCH). Fungsi murni (diuji).
 * @param {object} v nilai akhir
 * @param {string} tanggalPasang YYYY-MM-DD
 * @param {{ migrasiTeks?: boolean }} [o]
 */
export function cekImplan(v, tanggalPasang, o = {}) {
  const err = {};
  if (!v.nama || !String(v.nama).trim()) err.nama = 'Nama implan wajib diisi (atau pilih barang master / pindai GTIN terdaftar)';
  if (!o.migrasiTeks && !v.gtin && !v.lot && !v.serial) err.lot = 'Isi minimal salah satu: GTIN, lot, atau nomor seri — wajib untuk ketertelusuran recall';
  if (v.kedaluwarsa && v.tgl_produksi && v.tgl_produksi > v.kedaluwarsa) err.tgl_produksi = 'Tanggal produksi setelah tanggal kedaluwarsa';
  let kedaluwarsaSaatPasang = 0;
  if (sudahKedaluwarsa(v.kedaluwarsa, tanggalPasang)) {
    if (!v.alasan_kedaluwarsa || String(v.alasan_kedaluwarsa).trim().length < 10) {
      err.kedaluwarsa = `IMPLAN KEDALUWARSA (${v.kedaluwarsa}) — JANGAN dipasang. Ganti dengan implan lain.`;
      err.alasan_kedaluwarsa = 'Bila implan ini ternyata SUDAH terpasang, tulis kronologinya (min. 10 karakter) agar tetap tercatat untuk recall, lalu laporkan sebagai insiden keselamatan pasien';
    } else kedaluwarsaSaatPasang = 1;
  }
  return { err, kedaluwarsaSaatPasang };
}

const SELECT_IMPLAN = `
  SELECT oi.*, b.kode AS barang_kode, b.nama AS barang_nama, g.nama AS dibuat_nama
    FROM operasi_implan oi
    LEFT JOIN barang b ON b.id = oi.barang_id
    LEFT JOIN pengguna g ON g.id = oi.dibuat_oleh`;

/** Daftar implan aktif suatu operasi (dipakai juga oleh cetak). */
export async function daftarImplan(jadwalId, conn) {
  return query(`${SELECT_IMPLAN} WHERE oi.jadwal_id = ? AND oi.deleted_at IS NULL ORDER BY oi.created_at, oi.id`, [jadwalId], conn);
}

const tanggalPasangDari = (j) => (j.mulai_at ? String(j.mulai_at).slice(0, 10) : formatDate());

/** Lengkapi barang master (dari barang_id atau GTIN) & nama. Lempar 422 bila tidak konsisten. */
async function lengkapiBarang(v, err, conn) {
  if (v.barang_id) {
    const b = await queryOne('SELECT id, nama, kekuatan, gtin FROM barang WHERE id = ? AND deleted_at IS NULL', [v.barang_id], conn);
    if (!b) err.barang_id = 'Barang master tidak ditemukan';
    else {
      if (v.gtin && b.gtin && b.gtin !== v.gtin) err.barang_id = `GTIN barang master (${b.gtin}) berbeda dengan GTIN implan (${v.gtin})`;
      if (!v.gtin && b.gtin) v.gtin = b.gtin;
      if (!v.nama) v.nama = `${b.nama}${b.kekuatan ? ` ${b.kekuatan}` : ''}`.slice(0, 500);
    }
  } else if (v.gtin) {
    const b = await cariBarangGtin(v.gtin, conn);
    if (b) {
      v.barang_id = b.id;
      if (!v.nama) v.nama = `${b.nama}${b.kekuatan ? ` ${b.kekuatan}` : ''}`.slice(0, 500);
    }
  }
}

/** Satu unit fisik (GTIN + seri) hanya boleh tercatat sekali. */
async function cekSeriGanda(v, exceptId, conn) {
  if (!v.gtin || !v.serial) return;
  const dup = await queryOne(
    `SELECT oi.id, j.kodebooking FROM operasi_implan oi JOIN jadwal_operasi j ON j.id = oi.jadwal_id
      WHERE oi.gtin = ? AND oi.serial = ? AND oi.deleted_at IS NULL AND oi.id <> ? LIMIT 1`,
    [v.gtin, v.serial, exceptId],
    conn,
  );
  if (dup) throw Conflict(`Implan GTIN ${v.gtin} seri ${v.serial} sudah tercatat pada operasi ${dup.kodebooking} — satu nomor seri hanya untuk satu pemasangan`);
}

export const okImplanRouter = Router();
okImplanRouter.param('jid', paramDariTabel('jadwal_operasi', { pasienCol: 'pasien_id' }));
okImplanRouter.param('implanId', paramDariTabel('operasi_implan', { pasienCol: 'pasien_id' }));

okImplanRouter.get('/jadwal/:jid/implan', requirePermission('ok.lihat', 'rme.lihat'), async (req, res) => {
  const id = paramId(req, 'jid');
  const j = await queryOne('SELECT j.id, j.status, l.implan AS teks_lama FROM jadwal_operasi j LEFT JOIN laporan_operasi l ON l.jadwal_id = j.id WHERE j.id = ?', [id]);
  if (!j) throw NotFound('Jadwal operasi');
  ok(res, { jadwal_id: id, status: j.status, boleh_ubah: STATUS_BOLEH.includes(j.status), teks_lama: j.teks_lama ?? null, items: await daftarImplan(id) });
});

okImplanRouter.post('/jadwal/:jid/implan', requirePermission('ok.layani'), validate({ body: tambahSchema }), async (req, res) => {
  const id = paramId(req, 'jid');
  const implanId = await transaction(async (conn) => {
    const j = await queryOne('SELECT id, status, kunjungan_id, pasien_id, mulai_at FROM jadwal_operasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jadwal operasi');
    if (!STATUS_BOLEH.includes(j.status)) throw Conflict(j.status === 'SELESAI' ? 'Operasi sudah selesai — daftar implan terkunci. Gunakan "Koreksi" untuk membuka kembali.' : 'Implan dicatat saat operasi berlangsung');
    const { data: v, err, sumber } = gabungPindai(req.body);
    if (Object.keys(err).length) throw ValidationError(err);
    await lengkapiBarang(v, err, conn);
    const cek = cekImplan(v, tanggalPasangDari(j));
    Object.assign(err, cek.err);
    if (Object.keys(err).length) throw ValidationError(err);
    await cekSeriGanda(v, 0, conn);
    const r = await query(
      `INSERT INTO operasi_implan (jadwal_id, kunjungan_id, pasien_id, barang_id, nama, gtin, udi_mentah, lot, serial, kedaluwarsa, tgl_produksi, produsen, jumlah, lokasi, sisi,
         sumber, kedaluwarsa_saat_pasang, alasan_kedaluwarsa, catatan, dibuat_oleh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [j.id, j.kunjungan_id, j.pasien_id, v.barang_id ?? null, v.nama, v.gtin ?? null, v.udi_mentah ?? null, v.lot ?? null, v.serial ?? null, v.kedaluwarsa ?? null, v.tgl_produksi ?? null,
        v.produsen ?? null, v.jumlah, v.lokasi ?? null, v.sisi ?? null, sumber, cek.kedaluwarsaSaatPasang, cek.kedaluwarsaSaatPasang ? v.alasan_kedaluwarsa : null, v.catatan ?? null, req.user.id],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'operasi_implan', entitasId: r.insertId, data: { jadwal_id: j.id, gtin: v.gtin ?? null, lot: v.lot ?? null, serial: v.serial ?? null, sumber, kedaluwarsa_saat_pasang: cek.kedaluwarsaSaatPasang } }, conn);
    return r.insertId;
  });
  created(res, await queryOne(`${SELECT_IMPLAN} WHERE oi.id = ?`, [implanId]));
});

okImplanRouter.patch('/implan/:implanId', requirePermission('ok.layani'), validate({ body: ubahSchema }), async (req, res) => {
  const id = paramId(req, 'implanId');
  await transaction(async (conn) => {
    const lama = await queryOne(
      'SELECT oi.*, j.status AS operasi_status, j.mulai_at FROM operasi_implan oi JOIN jadwal_operasi j ON j.id = oi.jadwal_id WHERE oi.id = ? AND oi.deleted_at IS NULL FOR UPDATE',
      [id],
      conn,
    );
    if (!lama) throw NotFound('Implan');
    if (!STATUS_BOLEH.includes(lama.operasi_status)) throw Conflict('Daftar implan hanya dapat diubah saat operasi berlangsung (gunakan "Koreksi" untuk operasi yang sudah selesai)');
    const ubah = Object.fromEntries(Object.entries(req.body).filter(([, x]) => x !== undefined));
    const awal = { ...lama, kedaluwarsa: lama.kedaluwarsa ? String(lama.kedaluwarsa).slice(0, 10) : null, tgl_produksi: lama.tgl_produksi ? String(lama.tgl_produksi).slice(0, 10) : null };
    const err = {};
    if (lama.sumber === 'PINDAI' && lama.udi_mentah) {
      // Hanya kolom yang memang terbaca dari barcode yang dikunci; kolom kosong boleh dilengkapi manual.
      const h = uraiGs1(lama.udi_mentah);
      const dariBarcode = { gtin: h.gtin, lot: h.batch, serial: h.serial, kedaluwarsa: h.kedaluwarsa, tgl_produksi: h.tgl_produksi };
      for (const k of KOLOM_PINDAI) {
        if (dariBarcode[k] != null && k in ubah && String(ubah[k] ?? '') !== String(awal[k] ?? '')) err[k] = 'Data hasil pindai barcode tidak dapat diubah — hapus lalu pindai ulang';
      }
    }
    if (Object.keys(err).length) throw ValidationError(err);
    const v = { ...awal, ...ubah };
    // Barang/GTIN berubah → cocokkan ulang (nama lama dipertahankan bila tidak diubah).
    if ('barang_id' in ubah || 'gtin' in ubah) {
      if (!('barang_id' in ubah) && ubah.gtin !== awal.gtin) v.barang_id = null;
      await lengkapiBarang(v, err, conn);
    }
    const cek = cekImplan(v, tanggalPasangDari(lama), { migrasiTeks: lama.sumber === 'MIGRASI_TEKS' });
    Object.assign(err, cek.err);
    if (Object.keys(err).length) throw ValidationError(err);
    await cekSeriGanda(v, id, conn);
    const kolom = ['barang_id', 'nama', 'gtin', 'lot', 'serial', 'kedaluwarsa', 'tgl_produksi', 'produsen', 'jumlah', 'lokasi', 'sisi', 'catatan'];
    const set = kolom.map((c) => [c, v[c] ?? null]);
    set.push(['kedaluwarsa_saat_pasang', cek.kedaluwarsaSaatPasang], ['alasan_kedaluwarsa', cek.kedaluwarsaSaatPasang ? v.alasan_kedaluwarsa : null]);
    await query(`UPDATE operasi_implan SET ${set.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, [...set.map(([, x]) => x), id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'operasi_implan', entitasId: id, data: ubah }, conn);
  });
  ok(res, await queryOne(`${SELECT_IMPLAN} WHERE oi.id = ?`, [id]));
});

okImplanRouter.delete(
  '/implan/:implanId',
  requirePermission('ok.layani'),
  validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }),
  async (req, res) => {
    const id = paramId(req, 'implanId');
    await transaction(async (conn) => {
      const row = await queryOne('SELECT oi.id, j.status FROM operasi_implan oi JOIN jadwal_operasi j ON j.id = oi.jadwal_id WHERE oi.id = ? AND oi.deleted_at IS NULL FOR UPDATE', [id], conn);
      if (!row) throw NotFound('Implan');
      if (!STATUS_BOLEH.includes(row.status)) throw Conflict('Daftar implan hanya dapat diubah saat operasi berlangsung (dasar ketertelusuran recall)');
      await query('UPDATE operasi_implan SET deleted_at = NOW(), dihapus_oleh = ?, alasan_hapus = ? WHERE id = ?', [req.user.id, req.body.alasan, id], conn);
      await audit(req, { aksi: 'DELETE', entitas: 'operasi_implan', entitasId: id, data: { alasan: req.body.alasan } }, conn);
    });
    ok(res, { id });
  },
);
