/**
 * BERKAS KLAIM ELEKTRONIK — bangkitkan, simpan, unggah ke E-Klaim, coba-ulang, rekonsiliasi.
 *
 * Alur (Manual WS E-Klaim 5.8):
 *   new_claim (saat grouping) ─▶ [bangkitkan berkas dari RME/billing] ─▶ file_upload per file_class
 *   ─▶ (file_get untuk rekonsiliasi, file_delete bila diganti) ─▶ claim_final ─▶ send_claim_individual
 *   ─▶ get_claim_status (status di BPJS) · claim_print (cetak klaim individual)
 * file_upload / file_delete "boleh dipanggil kapan saja asalkan setelah new_claim dan sebelum
 * claim_final" → unggah hanya saat klaim berstatus GROUPED.
 *
 * Status berkas: SIAP → MENGUNGGAH → TERUNGGAH | GAGAL (coba-ulang otomatis, backoff) ;
 *                DIGANTI (versi lebih baru dibangkitkan) · DIHAPUS (dihapus petugas).
 */
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound, AppError } from '../../core/errors.js';
import { getIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { storeFile, cleanName } from '../../core/files.js';
import { eklaimCall } from '../bpjs/eklaim.js';
import { bacaLampiran } from '../tte/tte.service.js';
import { JENIS_BERKAS, RENDER, FILE_CLASS } from './berkas.generator.js';
import { getPengaturanKlaimElektronik, kelasWajib, resumeTte } from './kelengkapan.js';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const STATUS_AKTIF = ['SIAP', 'MENGUNGGAH', 'TERUNGGAH', 'GAGAL'];
/** Status klaim yang masih boleh mengganti berkas (sebelum claim_final). */
export const STATUS_BOLEH_UBAH = ['DRAFT', 'KODING', 'SIAP', 'GROUPED', 'PENDING'];
/** Jeda coba-ulang (menit) per percobaan gagal; setelah habis → menunggu tindakan petugas. */
export const BACKOFF_MENIT = [5, 15, 45, 120, 360];

async function kunjunganKlaim(kunjunganId) {
  const k = await queryOne(
    // no_sep = nomor_sep E-Klaim: payor non-JKN (N1-08, mis. bayi baru lahir) memakai nomor klaim generate_claim_number.
    `SELECT k.id, k.jenis, COALESCE(kl.nomor_klaim, k.no_sep) AS no_sep, k.no_registrasi, k.status, pj.jenis AS penjamin_jenis, kl.status AS klaim_status, kl.id AS klaim_id
       FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN klaim kl ON kl.kunjungan_id = k.id WHERE k.id = ?`,
    [kunjunganId],
  );
  if (!k) throw NotFound('Kunjungan');
  if (k.penjamin_jenis !== 'BPJS') throw BadRequest('Berkas klaim elektronik hanya untuk pasien JKN');
  return { ...k, klaim_status: k.klaim_status ?? 'DRAFT' };
}

const namaBerkas = (jenis, k) => cleanName(`${String(jenis).toLowerCase()}_${(k.no_sep || k.no_registrasi || k.id).toString().replace(/[^\w-]+/g, '')}.pdf`, 'berkas.pdf').slice(0, 120);

// ---- Baca ------------------------------------------------------------------------------
export async function daftar(kunjunganId) {
  const k = await kunjunganKlaim(kunjunganId);
  const [pg, eklaim, rows, tte, klaim] = await Promise.all([
    getPengaturanKlaimElektronik(),
    getIntegrasi('EKLAIM'),
    query(
      `SELECT b.id, b.jenis, b.file_class, b.sumber, b.judul, b.nama_berkas, b.status, b.eklaim_file_id, b.upload_dc_bpjs, b.pesan, b.percobaan,
              b.coba_lagi_at, b.terunggah_at, b.ukuran, b.hash, b.tte_dokumen_id, b.created_at, u.nama AS pembuat_nama
         FROM klaim_berkas b LEFT JOIN pengguna u ON u.id = b.created_by WHERE b.kunjungan_id = ? ORDER BY b.id DESC`,
      [kunjunganId],
    ),
    resumeTte(kunjunganId),
    queryOne('SELECT eklaim_status_kode, eklaim_status_nama, eklaim_status_at FROM klaim WHERE kunjungan_id = ?', [kunjunganId]),
  ]);
  const aktif = rows.filter((r) => STATUS_AKTIF.includes(r.status));
  const wajib = await kelasWajib(kunjunganId, k.jenis, pg);
  const ada = new Set(aktif.map((r) => r.file_class));
  const terunggah = new Set(aktif.filter((r) => r.status === 'TERUNGGAH').map((r) => r.file_class));
  return {
    kunjungan: { id: k.id, jenis: k.jenis, no_sep: k.no_sep, no_registrasi: k.no_registrasi, status: k.status },
    klaim_status: k.klaim_status,
    eklaim_aktif: eklaim.aktif,
    boleh_unggah: eklaim.aktif && k.klaim_status === 'GROUPED',
    boleh_ubah: STATUS_BOLEH_UBAH.includes(k.klaim_status),
    status_bpjs: klaim?.eklaim_status_kode ? { kode: klaim.eklaim_status_kode, nama: klaim.eklaim_status_nama, dicek_at: klaim.eklaim_status_at } : null,
    pengaturan: { gerbang_tte_resume: pg.gerbang_tte_resume, gerbang_berkas: pg.gerbang_berkas, unggah_otomatis: pg.unggah_otomatis },
    wajib: wajib.map((c) => ({ file_class: c, ada: ada.has(c), terunggah: terunggah.has(c) })),
    lengkap: wajib.every((c) => (eklaim.aktif ? terunggah.has(c) : ada.has(c))),
    resume_tte: tte ?? null,
    berkas: aktif,
    riwayat: rows.filter((r) => !STATUS_AKTIF.includes(r.status)).slice(0, 30),
  };
}

export async function getBerkas(id) {
  const b = await queryOne('SELECT * FROM klaim_berkas WHERE id = ?', [id]);
  if (!b) throw NotFound('Berkas klaim');
  return b;
}

// ---- Simpan / bangkitkan ----------------------------------------------------------------
async function simpanBaru(k, { jenis, file_class, sumber, judul, buffer, mime = 'application/pdf', sidik = null, tteId = null, nama = null }, userId) {
  const lamp = await storeFile({
    file: { buffer, mimetype: mime, size: buffer.length, originalname: nama ?? namaBerkas(jenis, k) },
    entitas: 'klaim_berkas',
    entitasId: k.id,
    keterangan: `Berkas klaim ${file_class}: ${judul}`.slice(0, 255),
    userId,
    folder: 'klaim-berkas',
  });
  const r = await query(
    `INSERT INTO klaim_berkas (kunjungan_id, jenis, file_class, sumber, judul, nama_berkas, lampiran_id, tte_dokumen_id, hash, sidik, ukuran, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [k.id, jenis, file_class, sumber, String(judul).slice(0, 200), (nama ?? namaBerkas(jenis, k)).slice(0, 120), lamp.id, tteId, sha256(buffer), sidik, buffer.length, userId],
  );
  return r.insertId;
}

/** Tandai berkas lama diganti; bila sudah terunggah, hapus juga di E-Klaim (file_delete). */
async function gantikan(lama, k, userId) {
  if (lama.status === 'TERUNGGAH' && lama.eklaim_file_id) {
    try {
      await eklaimCall('file_delete', { nomor_sep: k.no_sep, file_id: String(lama.eklaim_file_id) }, { penggunaId: userId });
    } catch (err) {
      if (err?.details?.errorNo !== 'E2039') throw new AppError(409, 'BERKAS_TERKUNCI', `Berkas lama (${lama.file_class}) tidak bisa dihapus dari E-Klaim: ${err.message}`);
    }
  }
  await query("UPDATE klaim_berkas SET status = 'DIGANTI', pesan = 'Diganti versi yang lebih baru' WHERE id = ?", [lama.id]);
}

/**
 * Bangkitkan berkas otomatis.
 * @param {number} kunjunganId
 * @param {{ id:number }|null} user  null = sistem (event/pekerja latar)
 * @param {{ jenis?: string[] }} [opsi]
 * @returns {Promise<Array<{ jenis:string, hasil:'BARU'|'SAMA'|'TIDAK_ADA_DATA', id?:number }>>}
 */
export async function bangkitkan(kunjunganId, user, { jenis } = {}) {
  const k = await kunjunganKlaim(kunjunganId);
  if (!STATUS_BOLEH_UBAH.includes(k.klaim_status)) throw Conflict(`Klaim berstatus ${k.klaim_status} — berkas tidak bisa diganti setelah claim_final. Buka ulang koding (reedit_claim) bila perlu.`);
  if (k.status !== 'SELESAI') throw Conflict('Pasien belum dipulangkan — berkas klaim dibangkitkan setelah kunjungan selesai');
  const pg = await getPengaturanKlaimElektronik();
  const daftarJenis = (jenis?.length ? jenis : Object.keys(JENIS_BERKAS)).filter((j) => JENIS_BERKAS[j] && (j !== 'SEP' || pg.sertakan_sep || jenis?.includes('SEP')));
  const userId = user?.id ?? null;
  const out = [];
  for (const j of daftarJenis) {
    const def = JENIS_BERKAS[j];
    let isi = null;
    let sumber = 'OTOMATIS';
    let tteId = null;
    if (j === 'RESUME_MEDIS') {
      const t = await resumeTte(kunjunganId);
      if (t?.status === 'DITANDATANGANI' && t.lampiran_ttd_id) {
        const { buf } = await bacaLampiran(t.lampiran_ttd_id);
        isi = { pdf: buf, sidik: sha256(buf), judul: `${t.judul} (TTE)` };
        sumber = 'TTE';
        tteId = t.id;
      }
    }
    isi ??= await RENDER[j](kunjunganId);
    if (!isi) {
      out.push({ jenis: j, hasil: 'TIDAK_ADA_DATA' });
      continue;
    }
    const lama = await queryOne(`SELECT * FROM klaim_berkas WHERE kunjungan_id = ? AND jenis = ? AND status IN ('SIAP','MENGUNGGAH','TERUNGGAH','GAGAL') ORDER BY id DESC LIMIT 1`, [kunjunganId, j]);
    if (lama && lama.sidik && lama.sidik === isi.sidik && lama.sumber === sumber) {
      out.push({ jenis: j, hasil: 'SAMA', id: lama.id });
      continue;
    }
    if (lama?.status === 'MENGUNGGAH') throw Conflict(`Berkas ${def.nama} sedang diunggah — coba lagi sebentar`);
    if (lama) await gantikan(lama, k, userId);
    const id = await simpanBaru(k, { jenis: j, file_class: def.file_class, sumber, judul: isi.judul, buffer: isi.pdf, sidik: isi.sidik, tteId }, userId);
    out.push({ jenis: j, hasil: 'BARU', id });
  }
  return out;
}

/** Unggahan manual petugas (scan kartu identitas, surat kematian, dokumen KIPI, dll.). */
export async function unggahManual(kunjunganId, { file, file_class, judul }, user) {
  const k = await kunjunganKlaim(kunjunganId);
  if (!STATUS_BOLEH_UBAH.includes(k.klaim_status)) throw Conflict(`Klaim berstatus ${k.klaim_status} — berkas tidak bisa ditambah setelah claim_final`);
  if (!FILE_CLASS.includes(file_class)) throw BadRequest('Kelas berkas tidak dikenal');
  if (!file) throw BadRequest('Pilih berkas PDF / gambar');
  const ext = file.mimetype === 'application/pdf' ? '.pdf' : file.mimetype === 'image/png' ? '.png' : '.jpg';
  const nama = cleanName(`${file_class}_${(k.no_sep || k.no_registrasi).replace(/[^\w-]+/g, '')}_${Date.now().toString(36)}${ext}`, `berkas${ext}`);
  const id = await simpanBaru(k, { jenis: 'UNGGAHAN', file_class, sumber: 'UNGGAH', judul: judul || file.originalname || file_class, buffer: file.buffer, mime: file.mimetype, nama }, user.id);
  return getBerkas(id);
}

// ---- E-Klaim ------------------------------------------------------------------------------
/**
 * Unggah satu berkas (file_upload). Klaim atomik: berkas yang sama tidak diunggah dua kali
 * bersamaan (klik ganda / pekerja latar).
 */
export async function unggahSatu(berkasId, userId = null) {
  const b = await getBerkas(berkasId);
  const k = await kunjunganKlaim(b.kunjungan_id);
  if (k.klaim_status !== 'GROUPED') throw Conflict('Berkas hanya bisa diunggah setelah grouping (new_claim) dan sebelum klaim difinalkan');
  if (!k.no_sep) throw BadRequest('No. SEP belum ada');
  await requireIntegrasi('EKLAIM');
  const r = await query(
    `UPDATE klaim_berkas SET status = 'MENGUNGGAH' WHERE id = ? AND (status IN ('SIAP','GAGAL') OR (status = 'MENGUNGGAH' AND updated_at < NOW() - INTERVAL 5 MINUTE))`,
    [berkasId],
  );
  if (!r.affectedRows) throw Conflict(b.status === 'TERUNGGAH' ? 'Berkas sudah terunggah' : 'Berkas sedang diunggah');
  try {
    // Sisa unggahan gagal E2037 tetap tersimpan di E-Klaim → hapus dulu agar tidak dobel.
    if (b.eklaim_file_id && b.status === 'GAGAL') {
      await eklaimCall('file_delete', { nomor_sep: k.no_sep, file_id: String(b.eklaim_file_id) }, { penggunaId: userId }).catch((err) => {
        if (err?.details?.errorNo !== 'E2039') throw err;
      });
    }
    const { buf } = await bacaLampiran(b.lampiran_id);
    if (sha256(buf) !== b.hash) throw new AppError(409, 'INTEGRITAS', 'Isi berkas berubah sejak dibangkitkan — bangkitkan ulang');
    // Manual 5.8 §19: metadata { method, nomor_sep, file_class, file_name }, data = base64 berkas.
    const resp = await eklaimCall('file_upload', buf.toString('base64'), { meta: { nomor_sep: k.no_sep, file_class: b.file_class, file_name: b.nama_berkas }, penggunaId: userId });
    await query(
      "UPDATE klaim_berkas SET status = 'TERUNGGAH', eklaim_file_id = ?, upload_dc_bpjs = ?, pesan = NULL, coba_lagi_at = NULL, terunggah_at = NOW() WHERE id = ?",
      [resp?.file_id != null ? String(resp.file_id).slice(0, 20) : null, resp?.upload_dc_bpjs == null ? null : Number(resp.upload_dc_bpjs) ? 1 : 0, berkasId],
    );
    return { id: berkasId, status: 'TERUNGGAH', file_id: resp?.file_id ?? null };
  } catch (err) {
    const percobaan = Number(b.percobaan) + 1;
    const jeda = BACKOFF_MENIT[percobaan - 1];
    await query(
      `UPDATE klaim_berkas SET status = 'GAGAL', percobaan = ?, pesan = ?, eklaim_file_id = COALESCE(?, eklaim_file_id),
              coba_lagi_at = ${jeda ? 'NOW() + INTERVAL ? MINUTE' : 'NULL'} WHERE id = ?`,
      [percobaan, String(err.message).slice(0, 500), err?.details?.fileId ?? null, ...(jeda ? [jeda] : []), berkasId],
    );
    throw err;
  }
}

/** Unggah semua berkas SIAP/GAGAL satu kunjungan. Galat per berkas dikumpulkan (tidak menghentikan yang lain). */
export async function kirimSemua(kunjunganId, user, { ids } = {}) {
  const k = await kunjunganKlaim(kunjunganId);
  await requireIntegrasi('EKLAIM');
  if (k.klaim_status !== 'GROUPED') throw Conflict('Unggah berkas ke E-Klaim dilakukan setelah grouping (new_claim) dan sebelum klaim difinalkan');
  const rows = await query("SELECT id, file_class, judul FROM klaim_berkas WHERE kunjungan_id = ? AND status IN ('SIAP','GAGAL') ORDER BY id", [kunjunganId]);
  const pilih = ids?.length ? rows.filter((r) => ids.includes(Number(r.id))) : rows;
  const hasil = [];
  for (const r of pilih) {
    try {
      hasil.push({ ...(await unggahSatu(r.id, user?.id ?? null)), file_class: r.file_class });
    } catch (err) {
      hasil.push({ id: r.id, file_class: r.file_class, status: 'GAGAL', pesan: err.message });
    }
  }
  return { jumlah: hasil.length, berhasil: hasil.filter((h) => h.status === 'TERUNGGAH').length, hasil };
}

/** Hapus berkas (dan file_delete di E-Klaim bila sudah terunggah). */
export async function hapus(berkasId, user) {
  const b = await getBerkas(berkasId);
  if (!STATUS_AKTIF.includes(b.status)) throw Conflict('Berkas sudah tidak aktif');
  if (b.status === 'MENGUNGGAH') throw Conflict('Berkas sedang diunggah');
  const k = await kunjunganKlaim(b.kunjungan_id);
  if (!STATUS_BOLEH_UBAH.includes(k.klaim_status)) throw Conflict(`Klaim berstatus ${k.klaim_status} — berkas tidak bisa dihapus setelah claim_final`);
  if (b.eklaim_file_id && ['TERUNGGAH', 'GAGAL'].includes(b.status)) {
    if (k.klaim_status !== 'GROUPED') throw Conflict('Berkas yang sudah di E-Klaim hanya bisa dihapus saat klaim berstatus GROUPED');
    await requireIntegrasi('EKLAIM');
    try {
      await eklaimCall('file_delete', { nomor_sep: k.no_sep, file_id: String(b.eklaim_file_id) }, { penggunaId: user.id });
    } catch (err) {
      if (err?.details?.errorNo !== 'E2039') throw err; // E2039 = berkas sudah dihapus
    }
  }
  await query("UPDATE klaim_berkas SET status = 'DIHAPUS', pesan = ? WHERE id = ?", [`Dihapus oleh ${user.nama ?? user.username ?? user.id}`.slice(0, 500), berkasId]);
  return { id: berkasId, status: 'DIHAPUS' };
}

/** Rekonsiliasi dengan daftar file di E-Klaim (file_get). */
export async function sinkron(kunjunganId, user) {
  const k = await kunjunganKlaim(kunjunganId);
  if (!k.no_sep) throw BadRequest('No. SEP belum ada');
  await requireIntegrasi('EKLAIM');
  const resp = await eklaimCall('file_get', { nomor_sep: k.no_sep }, { penggunaId: user?.id ?? null });
  const remote = Array.isArray(resp?.data) ? resp.data : [];
  const lokal = await query("SELECT id, file_class, status, eklaim_file_id FROM klaim_berkas WHERE kunjungan_id = ? AND status IN ('TERUNGGAH','GAGAL','MENGUNGGAH')", [kunjunganId]);
  const byId = new Map(remote.map((f) => [String(f.file_id), f]));
  const hilang = [];
  for (const l of lokal) {
    const f = l.eklaim_file_id ? byId.get(String(l.eklaim_file_id)) : null;
    if (f) {
      await query('UPDATE klaim_berkas SET upload_dc_bpjs = ? WHERE id = ?', [Number(f.upload_dc_bpjs) ? 1 : 0, l.id]);
    } else if (l.status === 'TERUNGGAH') {
      hilang.push(l.id);
      await query("UPDATE klaim_berkas SET status = 'GAGAL', pesan = 'Tidak ditemukan di E-Klaim saat rekonsiliasi (file_get)', percobaan = 0, coba_lagi_at = NOW() WHERE id = ?", [l.id]);
    }
  }
  const dikenal = new Set(lokal.map((l) => String(l.eklaim_file_id)));
  return {
    eklaim: remote.map((f) => ({ file_id: String(f.file_id), file_name: f.file_name, file_class: f.file_class, file_size: Number(f.file_size) || null, upload_dc_bpjs: String(f.upload_dc_bpjs ?? '') === '1', dc_pesan: f.upload_dc_bpjs_response?.metaData?.message ?? null, dikenal: dikenal.has(String(f.file_id)) })),
    tidak_ditemukan: hilang,
  };
}

/** get_claim_status — status klaim di BPJS (kdStatusSep / nmStatusSep). */
export async function statusBpjs(kunjunganId, user) {
  const k = await kunjunganKlaim(kunjunganId);
  if (!k.no_sep) throw BadRequest('No. SEP belum ada');
  await requireIntegrasi('EKLAIM');
  const r = await eklaimCall('get_claim_status', { nomor_sep: k.no_sep }, { penggunaId: user?.id ?? null });
  const kode = r?.kdStatusSep != null ? String(r.kdStatusSep).slice(0, 10) : null;
  const nama = r?.nmStatusSep != null ? String(r.nmStatusSep).slice(0, 100) : null;
  if (k.klaim_id) await query('UPDATE klaim SET eklaim_status_kode = ?, eklaim_status_nama = ?, eklaim_status_at = NOW() WHERE id = ?', [kode, nama, k.klaim_id]);
  return { kode, nama, mentah: r };
}

/** claim_print — PDF klaim individual dari E-Klaim (base64 di field `data`). */
export async function cetakKlaim(kunjunganId, user) {
  const k = await kunjunganKlaim(kunjunganId);
  if (!k.no_sep) throw BadRequest('No. SEP belum ada');
  if (!['FINAL', 'TERKIRIM', 'LAYAK', 'PENDING', 'DISPUTE', 'TIDAK_LAYAK', 'DIBAYAR'].includes(k.klaim_status)) throw Conflict('Cetak klaim tersedia setelah klaim difinalkan');
  await requireIntegrasi('EKLAIM');
  const json = await eklaimCall('claim_print', { nomor_sep: k.no_sep }, { penggunaId: user?.id ?? null, full: true });
  const buf = Buffer.from(String(json?.data ?? '').replace(/\s+/g, ''), 'base64');
  if (buf.length < 8 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new AppError(502, 'EKLAIM_BAD_RESPONSE', 'claim_print tidak mengembalikan PDF yang valid');
  return { pdf: buf, nama: `klaim_${k.no_sep}.pdf` };
}

// ---- Antrean coba-ulang & worklist ------------------------------------------------------
/** Coba-ulang unggahan gagal yang sudah jatuh tempo (dipanggil pekerja latar tiap 5 menit). */
export async function prosesAntreanUlang({ batas = 20 } = {}) {
  const eklaim = await getIntegrasi('EKLAIM');
  if (!eklaim.aktif) return { diproses: 0 };
  const rows = await query(
    `SELECT b.id FROM klaim_berkas b JOIN klaim kl ON kl.kunjungan_id = b.kunjungan_id AND kl.status = 'GROUPED'
      WHERE b.status = 'GAGAL' AND b.coba_lagi_at IS NOT NULL AND b.coba_lagi_at <= NOW() ORDER BY b.coba_lagi_at LIMIT ?`,
    [batas],
  );
  let ok = 0;
  for (const r of rows) {
    try {
      await unggahSatu(r.id, null);
      ok++;
    } catch {
      /* dicatat di baris berkas (pesan, percobaan, jadwal berikutnya) */
    }
  }
  return { diproses: rows.length, berhasil: ok };
}

/** Worklist lintas klaim: kelengkapan & status unggah per kunjungan JKN. */
export async function worklist({ status, q, page = 1, limit = 50 }) {
  const where = ["pj.jenis = 'BPJS'", "k.status = 'SELESAI'", 'k.waktu_selesai >= DATE_SUB(CURDATE(), INTERVAL 120 DAY)'];
  const params = [];
  if (status === 'GAGAL') where.push("EXISTS (SELECT 1 FROM klaim_berkas b WHERE b.kunjungan_id = k.id AND b.status = 'GAGAL')");
  else if (status === 'BELUM') where.push("NOT EXISTS (SELECT 1 FROM klaim_berkas b WHERE b.kunjungan_id = k.id AND b.status IN ('SIAP','MENGUNGGAH','TERUNGGAH','GAGAL'))");
  else if (status === 'SIAP_UNGGAH') where.push("COALESCE(kl.status,'DRAFT') = 'GROUPED' AND EXISTS (SELECT 1 FROM klaim_berkas b WHERE b.kunjungan_id = k.id AND b.status = 'SIAP')");
  else if (status === 'TTE') where.push("NOT EXISTS (SELECT 1 FROM tte_dokumen t WHERE t.kunjungan_id = k.id AND t.jenis IN ('RESUME_MEDIS','RINGKASAN_PULANG') AND t.status = 'DITANDATANGANI')");
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR k.no_sep LIKE ? OR k.no_registrasi LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like, like);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = `FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id JOIN pasien p ON p.id = k.pasien_id LEFT JOIN klaim kl ON kl.kunjungan_id = k.id`;
  const lim = Math.min(100, Math.max(1, Number(limit) || 50));
  const off = (Math.max(1, Number(page) || 1) - 1) * lim;
  const [rows, total] = await Promise.all([
    query(
      `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, k.no_sep, k.waktu_selesai, p.no_rm, p.nama AS pasien_nama, COALESCE(kl.status,'DRAFT') AS klaim_status,
              kl.eklaim_status_nama,
              (SELECT COUNT(*) FROM klaim_berkas b WHERE b.kunjungan_id = k.id AND b.status IN ('SIAP','MENGUNGGAH','TERUNGGAH','GAGAL')) AS jml_berkas,
              (SELECT COUNT(*) FROM klaim_berkas b WHERE b.kunjungan_id = k.id AND b.status = 'TERUNGGAH') AS jml_terunggah,
              (SELECT COUNT(*) FROM klaim_berkas b WHERE b.kunjungan_id = k.id AND b.status = 'GAGAL') AS jml_gagal,
              (SELECT MIN(b.coba_lagi_at) FROM klaim_berkas b WHERE b.kunjungan_id = k.id AND b.status = 'GAGAL') AS coba_lagi_at,
              (SELECT t.status FROM tte_dokumen t WHERE t.kunjungan_id = k.id AND t.jenis IN ('RESUME_MEDIS','RINGKASAN_PULANG') AND t.status <> 'DIBATALKAN' ORDER BY t.status = 'DITANDATANGANI' DESC, t.id DESC LIMIT 1) AS tte_status
         ${from} ${w} ORDER BY k.waktu_selesai DESC LIMIT ? OFFSET ?`,
      [...params, lim, off],
    ),
    queryOne(`SELECT COUNT(*) AS n ${from} ${w}`, params),
  ]);
  return { rows, total: Number(total.n), page: Number(page) || 1, limit: lim };
}

/** Ringkasan berkas untuk sekumpulan kunjungan (kolom di daftar Klaim JKN). */
export async function ringkasPerKunjungan(ids) {
  if (!ids.length) return {};
  const rows = await query(
    `SELECT k.id,
            SUM(b.status IN ('SIAP','MENGUNGGAH','TERUNGGAH','GAGAL')) AS berkas, SUM(b.status = 'TERUNGGAH') AS terunggah, SUM(b.status = 'GAGAL') AS gagal,
            (SELECT t.status FROM tte_dokumen t WHERE t.kunjungan_id = k.id AND t.jenis IN ('RESUME_MEDIS','RINGKASAN_PULANG') AND t.status <> 'DIBATALKAN' ORDER BY t.status = 'DITANDATANGANI' DESC, t.id DESC LIMIT 1) AS tte
       FROM kunjungan k LEFT JOIN klaim_berkas b ON b.kunjungan_id = k.id WHERE k.id IN (?) GROUP BY k.id`,
    [ids],
  );
  return Object.fromEntries(rows.map((r) => [r.id, { berkas: Number(r.berkas ?? 0), terunggah: Number(r.terunggah ?? 0), gagal: Number(r.gagal ?? 0), tte: r.tte ?? null }]));
}
