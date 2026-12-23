/**
 * LAYANAN e-METERAI (N3-08) — penanda dokumen wajib meterai, pembubuhan lewat distributor resmi Peruri
 * (adapter dapat dikonfigurasi, nonaktif bawaan), pencatatan pembubuhan manual, dan pembukuan biaya.
 *
 * Dasar: UU 10/2020 Ps. 3 ayat (2) huruf g (dokumen penerimaan uang / pelunasan bernominal > Rp5 juta),
 * Ps. 5 (tarif tetap Rp10.000); PP 86/2021 (meterai elektronik); PMK 134/2021.
 * Ambang, tarif, jenis dokumen, dan pembukuan biaya diatur di akuntansi_pengaturan kunci "emeterai".
 *
 * Status: PERLU → (DIPROSES) → TERBUBUH | GAGAL (boleh diulang) ; PERLU/GAGAL → DIBATALKAN bila kuitansi batal.
 * Biaya bea meterai dijurnal setelah TERBUBUH (posting-f1.js postBiayaMeterai, idempoten, gagal → antrean
 * posting ulang) — meterai yang sudah terpakai tetap dibukukan walau kuitansinya kemudian dibatalkan.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, NotFound } from '../../core/errors.js';
import { getIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { storeFile } from '../../core/files.js';
import { likeParam, pageMeta, parsePaging } from '../../core/http.js';
import { formatDate } from '../../utils/date.js';
import { postBiayaMeterai } from '../akuntansi/posting-f1.js';
import { KODE, bubuh } from './peruri.adapter.js';
import { pdfDokumen } from './emeterai.pdf.js';

export const EMETERAI_DEFAULT = { ambang: 5_000_000, tarif: 10_000, kuitansi: true, invoice_penjamin: true, bukukan_biaya: true };

export async function pengaturan(conn) {
  const row = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'emeterai'", [], conn);
  return { ...EMETERAI_DEFAULT, ...(row?.nilai ?? {}) };
}

/** Apakah nominal wajib meterai (LEBIH DARI ambang). */
export const wajibMeterai = (nominal, ambang) => Math.round(Number(nominal)) > Math.round(Number(ambang));

/** Tandai kuitansi kasir (dipanggil setelah pembayaran.dibuat). Idempoten. */
export async function tandaiPembayaran(pembayaranId) {
  const p = await pengaturan();
  if (!p.kuitansi) return null;
  const b = await queryOne('SELECT id, no_kwitansi, jumlah, metode, waktu, dibatalkan_at FROM pembayaran WHERE id = ?', [pembayaranId]);
  // Pemakaian deposit bukan penerimaan uang baru (uang diterima saat deposit) → bukan objek meterai kuitansi ini.
  if (!b || b.dibatalkan_at || b.metode === 'DEPOSIT' || !wajibMeterai(b.jumlah, p.ambang)) return null;
  await query(
    "INSERT IGNORE INTO emeterai_dokumen (jenis_dokumen, ref_id, nomor_dokumen, tanggal_dokumen, nominal) VALUES ('KUITANSI', ?, ?, ?, ?)",
    [b.id, b.no_kwitansi, String(b.waktu).slice(0, 10), b.jumlah],
  );
  return true;
}

/** Kuitansi dibatalkan: dokumen yang belum bermeterai ikut batal; yang sudah bermeterai diberi catatan. */
export async function batalPembayaran(pembayaranId) {
  await query("UPDATE emeterai_dokumen SET status = 'DIBATALKAN', catatan = 'Kuitansi dibatalkan' WHERE jenis_dokumen = 'KUITANSI' AND ref_id = ? AND status IN ('PERLU','GAGAL')", [pembayaranId]);
  await query("UPDATE emeterai_dokumen SET catatan = 'Kuitansi dibatalkan setelah bermeterai — meterai tetap terpakai' WHERE jenis_dokumen = 'KUITANSI' AND ref_id = ? AND status = 'TERBUBUH'", [pembayaranId]);
}

/** Tandai invoice penjamin yang terkirim/dibayar dengan total > ambang (dipindai saat daftar dibuka). */
export async function sinkronInvoice() {
  const p = await pengaturan();
  if (!p.invoice_penjamin) return 0;
  const r = await query(
    `INSERT IGNORE INTO emeterai_dokumen (jenis_dokumen, ref_id, nomor_dokumen, tanggal_dokumen, nominal)
     SELECT 'INVOICE_PENJAMIN', i.id, i.no_invoice, DATE(COALESCE(i.dikirim_at, i.created_at)), i.total
       FROM invoice_penjamin i
      WHERE i.status IN ('DIKIRIM','SEBAGIAN','DIBAYAR') AND i.total > ? AND i.created_at >= NOW() - INTERVAL 400 DAY`,
    [Math.round(Number(p.ambang))],
  );
  await query(
    `UPDATE emeterai_dokumen e JOIN invoice_penjamin i ON i.id = e.ref_id
        SET e.status = 'DIBATALKAN', e.catatan = 'Invoice dibatalkan'
      WHERE e.jenis_dokumen = 'INVOICE_PENJAMIN' AND e.status IN ('PERLU','GAGAL') AND i.status = 'BATAL'`,
  );
  return r.affectedRows;
}

const SELECT = `SELECT e.*, l.nama_asli AS lampiran_nama, j.no_jurnal, u.nama AS diproses_nama
  FROM emeterai_dokumen e LEFT JOIN lampiran l ON l.id = e.lampiran_id LEFT JOIN jurnal j ON j.id = e.jurnal_id LEFT JOIN pengguna u ON u.id = e.diproses_by`;

export async function getDokumen(id, conn) {
  const d = await queryOne(`${SELECT} WHERE e.id = ?`, [id], conn);
  if (!d) throw NotFound('Dokumen e-Meterai');
  return { ...d, nominal: Number(d.nominal), biaya: d.biaya == null ? null : Number(d.biaya) };
}

export async function daftar(q = {}) {
  await sinkronInvoice();
  const paging = parsePaging(q, { sortable: { tanggal: 'e.tanggal_dokumen', nominal: 'e.nominal' }, defaultSort: 'e.tanggal_dokumen', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const STATUS = ['PERLU', 'DIPROSES', 'TERBUBUH', 'GAGAL', 'DIBATALKAN'];
  if (q.status && STATUS.includes(String(q.status))) {
    where.push('e.status = ?');
    params.push(String(q.status));
  } else if (q.status === 'BELUM') where.push("e.status IN ('PERLU','GAGAL','DIPROSES')");
  if (['KUITANSI', 'INVOICE_PENJAMIN'].includes(String(q.jenis))) {
    where.push('e.jenis_dokumen = ?');
    params.push(String(q.jenis));
  }
  for (const [k, op] of [['dari', '>='], ['sampai', '<=']]) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(q[k] ?? ''))) {
      where.push(`e.tanggal_dokumen ${op} ?`);
      params.push(String(q[k]));
    }
  }
  if (paging.search) {
    where.push('(e.nomor_dokumen LIKE ? OR e.nomor_seri LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, ring] = await Promise.all([
    query(`${SELECT} ${w} ${paging.orderSql}, e.id DESC LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM emeterai_dokumen e ${w}`, params),
    query("SELECT status, COUNT(*) AS n, COALESCE(SUM(biaya), 0) AS biaya FROM emeterai_dokumen GROUP BY status"),
  ]);
  const cfg = await getIntegrasi(KODE);
  return {
    rows: rows.map((d) => ({ ...d, nominal: Number(d.nominal), biaya: d.biaya == null ? null : Number(d.biaya) })),
    meta: { ...pageMeta(paging, count.total), integrasi_aktif: cfg.aktif, ringkasan: Object.fromEntries(ring.map((r) => [r.status, { n: Number(r.n), biaya: Number(r.biaya) }])) },
  };
}

/** Status meterai sebuah dokumen (untuk peringatan di kuitansi / invoice). */
export async function statusDokumen(jenis, refId) {
  if (jenis === 'INVOICE_PENJAMIN') await sinkronInvoice();
  const p = await pengaturan();
  const d = await queryOne(`${SELECT} WHERE e.jenis_dokumen = ? AND e.ref_id = ?`, [jenis, refId]);
  const cfg = await getIntegrasi(KODE);
  return { ambang: Number(p.ambang), integrasi_aktif: cfg.aktif, dokumen: d ? { ...d, nominal: Number(d.nominal) } : null };
}

/** Bangun PDF dokumen (belum bermeterai) dari data sumber. */
export async function pdfAsli(d) {
  return pdfDokumen(d);
}

async function selesaiTerbubuh(id, { nomorSeri, pdf, cara, providerRef, userId, catatan }) {
  const p = await pengaturan();
  const hasil = await transaction(async (conn) => {
    const d = await queryOne('SELECT * FROM emeterai_dokumen WHERE id = ? FOR UPDATE', [id], conn);
    if (!d) throw NotFound('Dokumen e-Meterai');
    if (d.status === 'TERBUBUH') throw Conflict('Dokumen sudah bermeterai');
    if (d.status === 'DIBATALKAN' && cara === 'MANUAL') throw Conflict('Dokumen sudah dibatalkan');
    const dup = await queryOne('SELECT nomor_dokumen FROM emeterai_dokumen WHERE nomor_seri = ? AND id <> ?', [nomorSeri, id], conn);
    if (dup) throw new AppError(409, 'DUPLICATE', `Nomor seri ${nomorSeri} sudah dipakai dokumen ${dup.nomor_dokumen}`, { nomor_seri: 'Sudah dipakai dokumen lain' });
    let lampiranId = null;
    if (pdf) {
      const f = await storeFile({
        file: { buffer: pdf, mimetype: 'application/pdf', size: pdf.length, originalname: `${d.nomor_dokumen}-emeterai.pdf` },
        entitas: 'emeterai_dokumen', entitasId: id, keterangan: `PDF bermeterai ${nomorSeri}`, userId, conn,
      });
      lampiranId = f.id;
    }
    await query(
      `UPDATE emeterai_dokumen SET status = 'TERBUBUH', cara = ?, nomor_seri = ?, provider_ref = ?, lampiran_id = COALESCE(?, lampiran_id), biaya = ?,
              pesan_galat = NULL, diproses_by = ?, diproses_at = NOW(), terbubuh_at = NOW(), catatan = COALESCE(?, catatan) WHERE id = ?`,
      [cara, nomorSeri, providerRef ?? null, lampiranId, p.bukukan_biaya ? Number(p.tarif) : 0, userId ?? null, catatan ?? null, id],
      conn,
    );
    return { bukukan: p.bukukan_biaya && Number(p.tarif) > 0 };
  });
  // Jurnal biaya setelah commit: meterai sudah terpakai di distributor; kegagalan pemetaan → antrean posting ulang.
  if (hasil.bukukan) await postBiayaMeterai(id);
  return getDokumen(id);
}

/** Bubuhkan lewat integrasi distributor (503 INTEGRASI_NONAKTIF bila belum dikonfigurasi). */
export async function prosesIntegrasi(id, userId) {
  const cfg = await requireIntegrasi(KODE);
  // Klaim atomik: hanya satu proses yang membubuhkan dokumen yang sama (mencegah meterai terpakai dua kali).
  const klaim = await query(
    "UPDATE emeterai_dokumen SET status = 'DIPROSES', percobaan = percobaan + 1, diproses_by = ?, diproses_at = NOW() WHERE id = ? AND status IN ('PERLU','GAGAL')",
    [userId, id],
  );
  if (!klaim.affectedRows) {
    const d = await getDokumen(id);
    throw Conflict(d.status === 'DIPROSES' ? 'Dokumen sedang diproses' : `Dokumen berstatus ${d.status}`);
  }
  const d = await getDokumen(id);
  let hasil;
  try {
    const pdf = await pdfDokumen(d);
    hasil = await bubuh(cfg, { nomorDokumen: d.nomor_dokumen, tanggalDokumen: String(d.tanggal_dokumen).slice(0, 10), nominal: d.nominal, namaFile: `${d.nomor_dokumen}.pdf`, pdf });
  } catch (err) {
    await query("UPDATE emeterai_dokumen SET status = 'GAGAL', pesan_galat = ? WHERE id = ? AND status = 'DIPROSES'", [String(err.message).slice(0, 255), id]);
    throw err;
  }
  try {
    return await selesaiTerbubuh(id, { nomorSeri: hasil.nomorSeri, pdf: hasil.pdf, cara: 'INTEGRASI', userId });
  } catch (err) {
    // Meterai SUDAH terpakai di distributor tetapi gagal dicatat (mis. nomor seri ganda) → simpan jejak untuk ditinjau.
    await query("UPDATE emeterai_dokumen SET status = 'GAGAL', pesan_galat = ? WHERE id = ? AND status = 'DIPROSES'", [`Terbubuh di distributor (seri ${hasil.nomorSeri}) tetapi gagal dicatat: ${err.message}`.slice(0, 255), id]);
    throw err;
  }
}

/** Catat pembubuhan di luar SIMRS (portal distributor / meterai tempel) — nomor seri wajib, PDF opsional. */
export async function catatManual(id, { nomor_seri: nomorSeri, catatan }, file, userId) {
  let pdf = null;
  if (file) {
    if (file.mimetype !== 'application/pdf') throw new AppError(422, 'VALIDATION_ERROR', 'Berkas harus PDF', { berkas: 'Harus PDF' });
    pdf = file.buffer;
  }
  const d = await getDokumen(id);
  if (!['PERLU', 'GAGAL'].includes(d.status)) throw Conflict(`Dokumen berstatus ${d.status}`);
  return selesaiTerbubuh(id, { nomorSeri, pdf, cara: 'MANUAL', userId, catatan });
}

export async function tandaiTidakPerlu(id, alasan, userId) {
  const r = await query("UPDATE emeterai_dokumen SET status = 'DIBATALKAN', catatan = ?, diproses_by = ?, diproses_at = NOW() WHERE id = ? AND status IN ('PERLU','GAGAL')", [
    String(alasan).slice(0, 255), userId, id,
  ]);
  if (!r.affectedRows) throw Conflict('Hanya dokumen yang belum bermeterai yang dapat dibatalkan');
  return getDokumen(id);
}

/** Pemindaian awal: kuitansi > ambang yang belum ditandai (mis. sebelum fitur aktif / event terlewat). */
export async function sinkronKuitansi(dari = null) {
  const p = await pengaturan();
  if (!p.kuitansi) return 0;
  const r = await query(
    `INSERT IGNORE INTO emeterai_dokumen (jenis_dokumen, ref_id, nomor_dokumen, tanggal_dokumen, nominal)
     SELECT 'KUITANSI', b.id, b.no_kwitansi, DATE(b.waktu), b.jumlah FROM pembayaran b
      WHERE b.dibatalkan_at IS NULL AND b.metode <> 'DEPOSIT' AND b.jumlah > ? AND b.waktu >= ?`,
    [Math.round(Number(p.ambang)), dari ?? formatDate(new Date(Date.now() - 31 * 86_400_000))],
  );
  return r.affectedRows;
}
