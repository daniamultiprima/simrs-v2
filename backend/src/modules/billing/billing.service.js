/**
 * LOGIKA KASIR / BILLING.
 *
 * Siklus tagihan:
 *   TERBUKA  → item masih bertambah otomatis dari pelayanan
 *   FINAL    → item dikunci, siap dibayar (kasir menekan "Finalkan")
 *   LUNAS    → sisa tagihan = 0 (dibayar pasien dan/atau ditanggung penjamin)
 *   BATAL    → tagihan dibatalkan (tidak dipakai di alur normal)
 *
 * Rumus (semua dalam rupiah bulat):
 *   neto  = total − diskon − ditanggung
 *   sisa  = neto − dibayar        (dibayar = jumlah pembayaran yang TIDAK dibatalkan)
 *
 * Semua perubahan uang dilakukan di dalam transaksi dengan baris tagihan
 * dikunci (SELECT ... FOR UPDATE) sehingga dua kasir yang menekan "Bayar"
 * bersamaan tidak bisa membuat pembayaran melebihi sisa.
 */
import { mintaPersetujuanBila } from '../persetujuan/persetujuan.core.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';
import { ensureTagihanKunjungan, recalc } from './billing.core.js';
import { simulasiKontrak, terapkanKontrakJikaAda } from '../kontrak/kontrak.service.js';
import { getTarif } from '../master/tarif.service.js';
import { AppError } from '../../core/errors.js';
import { batalPakaiDeposit, pakaiDeposit, rekapDeposit, saldoDeposit } from './deposit.service.js';
import { porsiTersimpan, tagihanMultiPenjamin, terapkanPorsi } from './porsi-penjamin.js';
import { alasanTolakTutupJkn, infoJknTagihan, terapkanJknJikaAda } from './jkn-kasir.js';
import { rekapPenggantianObat } from './kas-keluar.js';
import { formatRupiah } from '../../core/standar/uang.js';
import { capShift } from './shift.service.js';

/** Bulatkan ke rupiah utuh — mencegah selisih pecahan desimal. */
export const rp = (n) => Math.round(Number(n ?? 0));

/** Hitung neto & sisa dari baris tagihan. */
export function hitung(t) {
  const total = rp(t.total);
  const diskon = rp(t.diskon);
  const ditanggung = rp(t.ditanggung);
  const dibayar = rp(t.dibayar);
  const neto = Math.max(0, total - diskon - ditanggung);
  return { total, diskon, ditanggung, dibayar, neto, sisa: neto - dibayar };
}

const NAMA_NAKES = `TRIM(CONCAT_WS(' ', NULLIF(n.gelar_depan,''), CONCAT(n.nama, IF(n.gelar_belakang IS NULL OR n.gelar_belakang = '', '', CONCAT(', ', n.gelar_belakang)))))`;

/** Kolom ringkas tagihan untuk daftar & detail. */
const SELECT_TAGIHAN = `
  SELECT t.*, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
         k.no_registrasi, k.jenis AS kunjungan_jenis, k.waktu_daftar, k.waktu_selesai, k.status AS kunjungan_status, k.no_sep,
         u.nama AS unit_nama, ${NAMA_NAKES} AS dokter_nama,
         COALESCE(p.id, pr.id, pa.id) AS pasien_id, COALESCE(p.no_rm, pr.no_rm, pa.no_rm) AS no_rm,
         COALESCE(p.nama, pr.nama, pa.nama, r.nama_pembeli) AS pasien_nama,
         COALESCE(p.jenis_kelamin, pr.jenis_kelamin, pa.jenis_kelamin) AS jenis_kelamin,
         COALESCE(p.tanggal_lahir, pr.tanggal_lahir, pa.tanggal_lahir) AS tanggal_lahir,
         COALESCE(p.alamat, pr.alamat, pa.alamat) AS alamat,
         r.no_resep, ab.id AS alat_bantu_id, ab.no_klaim AS alat_bantu_no,
         -- Piutang JKN: status klaim kunjungan (modul klaim) ditampilkan di kasir.
         IF(pj.jenis = 'BPJS' AND t.kunjungan_id IS NOT NULL, (SELECT kj.status FROM klaim kj WHERE kj.kunjungan_id = t.kunjungan_id), NULL) AS klaim_status
    FROM tagihan t
    JOIN penjamin pj ON pj.id = t.penjamin_id
    LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
    LEFT JOIN pasien p ON p.id = k.pasien_id
    LEFT JOIN unit u ON u.id = k.unit_id
    LEFT JOIN nakes n ON n.id = k.dokter_id
    LEFT JOIN resep r ON r.id = t.resep_id
    LEFT JOIN pasien pr ON pr.id = r.pasien_id
    -- Tagihan alat bantu kesehatan JKN (non-INA-CBG) tidak bertaut kunjungan/resep → pasien dari klaimnya.
    LEFT JOIN alat_bantu_klaim ab ON ab.tagihan_id = t.id
    LEFT JOIN pasien pa ON pa.id = ab.pasien_id`;

const withHitung = (t) => (t ? { ...t, ...hitung(t) } : t);

// -----------------------------------------------------------------------------
// DAFTAR
// -----------------------------------------------------------------------------
const MAX_RANGE_DAYS = 366;

/** Validasi & normalisasi rentang tanggal (YYYY-MM-DD), maksimal 366 hari. */
export function parseRange(dari, sampai, { defaultDays = 0 } = {}) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - defaultDays);
  const d1 = dari && re.test(dari) ? dari : formatDate(start);
  const d2 = sampai && re.test(sampai) ? sampai : dari && re.test(dari) ? dari : formatDate(today);
  const a = new Date(`${d1}T00:00:00`);
  const b = new Date(`${d2}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) throw BadRequest('Tanggal tidak valid');
  // Tanggal yang tidak ada di kalender (2026-02-31) lolos regex & Date (digeser ke Maret) tetapi
  // MySQL menolaknya → 500 "Incorrect DATETIME value" di semua laporan yang memakai parseRange.
  const adaDiKalender = (s) => new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
  if (!adaDiKalender(d1) || !adaDiKalender(d2)) throw BadRequest('Tanggal tidak ada di kalender');
  if (b < a) throw BadRequest('Tanggal akhir tidak boleh sebelum tanggal awal');
  const days = Math.round((b - a) / 86_400_000) + 1;
  if (days > MAX_RANGE_DAYS) throw BadRequest(`Rentang tanggal maksimal ${MAX_RANGE_DAYS} hari`);
  return { dari: d1, sampai: d2, hari: days };
}

export async function list(q) {
  const paging = parsePaging(q, { sortable: { tanggal: 't.created_at', total: 't.total' }, defaultSort: 't.created_at', defaultDir: 'DESC' });
  const where = [];
  const params = [];

  if (q.status) {
    const statuses = String(q.status).split(',').map((s) => s.trim().toUpperCase()).filter((s) => ['TERBUKA', 'FINAL', 'LUNAS', 'BATAL'].includes(s));
    if (statuses.length) {
      where.push('t.status IN (?)');
      params.push(statuses);
    }
  }
  // Tagihan yang belum lunas tetap tampil walau sudah lama (piutang).
  // Selain itu dibatasi rentang tanggal (default 30 hari terakhir).
  const unpaidOnly = q.status && String(q.status).split(',').every((s) => ['TERBUKA', 'FINAL'].includes(s.trim().toUpperCase()));
  if (q.tanggal || !unpaidOnly) {
    const { dari, sampai } = parseRange(q.tanggal, q.tanggal_akhir, { defaultDays: 30 });
    where.push('t.created_at >= ? AND t.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(dari, sampai);
  }
  if (q.penjamin_id) {
    where.push('t.penjamin_id = ?');
    params.push(Number(q.penjamin_id));
  }
  if (q.jenis) {
    if (q.jenis === 'BEBAS') where.push('t.resep_id IS NOT NULL');
    else if (q.jenis === 'ALAT_BANTU') where.push('ab.id IS NOT NULL');
    else {
      where.push('k.jenis = ?');
      params.push(String(q.jenis));
    }
  }
  if (paging.search) {
    const s = paging.search;
    where.push('(t.no_tagihan LIKE ? OR k.no_registrasi LIKE ? OR p.no_rm LIKE ? OR p.nama LIKE ? OR r.nama_pembeli LIKE ? OR pa.no_rm LIKE ? OR pa.nama LIKE ? OR ab.no_klaim LIKE ?)');
    params.push(likeParam(s), likeParam(s), likeParam(s), likeParam(s.toUpperCase()), likeParam(s), likeParam(s), likeParam(s.toUpperCase()), likeParam(s));
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const fromSql = `FROM tagihan t
    LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
    LEFT JOIN pasien p ON p.id = k.pasien_id
    LEFT JOIN resep r ON r.id = t.resep_id
    LEFT JOIN alat_bantu_klaim ab ON ab.tagihan_id = t.id
    LEFT JOIN pasien pa ON pa.id = ab.pasien_id`;

  const [rows, count, sum] = await Promise.all([
    query(`${SELECT_TAGIHAN} ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total ${fromSql} ${whereSql}`, params),
    queryOne(`SELECT COALESCE(SUM(t.total - t.diskon - t.ditanggung - t.dibayar), 0) AS sisa ${fromSql} ${whereSql}`, params),
  ]);
  return { rows: rows.map(withHitung), meta: { ...pageMeta(paging, count.total), sisa: rp(sum.sisa) } };
}

// -----------------------------------------------------------------------------
// DETAIL
// -----------------------------------------------------------------------------
export async function detail(id, conn) {
  const t = await queryOne(`${SELECT_TAGIHAN} WHERE t.id = ?`, [id], conn);
  if (!t) throw NotFound('Tagihan');

  const [items, payments] = await Promise.all([
    query(
      `SELECT ti.id, ti.sumber, ti.ref_tipe, ti.ref_id, ti.deskripsi, ti.qty, ti.harga, ti.subtotal, ti.waktu, ti.deleted_at, u.nama AS unit_nama,
              ti.layanan_id, ti.alasan_manual, pg.nama AS dibuat_nama
         FROM tagihan_item ti LEFT JOIN unit u ON u.id = ti.unit_id LEFT JOIN pengguna pg ON pg.id = ti.created_by
        WHERE ti.tagihan_id = ? AND ti.deleted_at IS NULL
        ORDER BY FIELD(ti.sumber,'ADMINISTRASI','KAMAR','TINDAKAN','LAB','RADIOLOGI','OBAT','LAINNYA'), ti.waktu, ti.id`,
      [id],
      conn,
    ),
    query(
      `SELECT b.*, u.nama AS kasir_nama FROM pembayaran b JOIN pengguna u ON u.id = b.kasir_id
        WHERE b.tagihan_id = ? ORDER BY b.waktu`,
      [id],
      conn,
    ),
  ]);

  // Kelompokkan item per sumber + subtotal (untuk tampilan & cetak rincian).
  const groups = [];
  for (const it of items) {
    let g = groups.find((x) => x.sumber === it.sumber);
    if (!g) groups.push((g = { sumber: it.sumber, subtotal: 0, items: [] }));
    g.items.push(it);
    g.subtotal += rp(it.subtotal);
  }
  // Saldo deposit / uang muka pasien (dipakai lewat metode bayar DEPOSIT).
  const deposit = t.pasien_id ? await saldoDeposit(t.pasien_id, conn) : null;
  // [Multi-penjamin] porsi per penjamin · [JKN tertunda] status reaktivasi peserta (peringatan kasir).
  const [porsi, multi, jknTertunda, jkn] = await Promise.all([
    porsiTersimpan(id, conn),
    tagihanMultiPenjamin(conn, id),
    t.kunjungan_id
      ? queryOne('SELECT id, status, no_kartu, tanggal_nonaktif, batas_layanan, tanggal_aktif FROM jkn_tertunda WHERE kunjungan_id = ?', [t.kunjungan_id], conn)
      : null,
    // [JKN] status klaim, selisih naik kelas & bagian ditanggung otomatis (jkn-kasir.js).
    infoJknTagihan(conn, t),
  ]);
  return {
    ...withHitung(t),
    groups,
    pembayaran: payments,
    deposit_saldo: deposit?.saldo ?? 0,
    deposit_menunggu_refund: deposit?.menunggu_refund ?? 0,
    multi_penjamin: multi,
    porsi_penjamin: porsi,
    jkn_tertunda: jknTertunda ?? null,
    jkn,
  };
}

export async function detailByKunjungan(kunjunganId) {
  const k = await queryOne('SELECT id FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) throw NotFound('Kunjungan');
  const t = await transaction((conn) => ensureTagihanKunjungan(conn, kunjunganId));
  return detail(t.id);
}

// -----------------------------------------------------------------------------
// HELPER INTERNAL
// -----------------------------------------------------------------------------
async function lockTagihan(conn, id) {
  const t = await queryOne('SELECT * FROM tagihan WHERE id = ? FOR UPDATE', [id], conn);
  if (!t) throw NotFound('Tagihan');
  return t;
}

/** Hitung ulang total dibayar dari pembayaran valid (sumber kebenaran). */
async function refreshDibayar(conn, tagihanId) {
  await query(
    `UPDATE tagihan t SET t.dibayar = (SELECT COALESCE(SUM(b.jumlah),0) FROM pembayaran b WHERE b.tagihan_id = t.id AND b.dibatalkan_at IS NULL)
      WHERE t.id = ?`,
    [tagihanId],
    conn,
  );
}

/**
 * Sinkronkan status tagihan & status_bayar kunjungan berdasarkan angka terbaru.
 * - Status TERBUKA tidak diubah di sini (hanya lewat finalisasi).
 * - FINAL ↔ LUNAS mengikuti sisa.
 */
async function syncStatus(conn, tagihanId) {
  const t = await queryOne('SELECT * FROM tagihan WHERE id = ?', [tagihanId], conn);
  const h = hitung(t);
  let status = t.status;
  if (t.status === 'FINAL' && h.sisa <= 0) status = 'LUNAS';
  if (t.status === 'LUNAS' && h.sisa > 0) status = 'FINAL';
  if (status !== t.status) await query('UPDATE tagihan SET status = ? WHERE id = ?', [status, tagihanId], conn);

  if (t.kunjungan_id) {
    let statusBayar = 'BELUM';
    if (status === 'LUNAS') statusBayar = h.dibayar === 0 && h.ditanggung > 0 ? 'DITANGGUNG' : 'LUNAS';
    else if (h.dibayar > 0) statusBayar = 'SEBAGIAN';
    await query('UPDATE kunjungan SET status_bayar = ? WHERE id = ?', [statusBayar, t.kunjungan_id], conn);
  }
  return status;
}

function notify(tagihanId, status) {
  emitTo('kasir:all', 'tagihan:update', { id: tagihanId, status });
}

/**
 * Nilai tagihan yang sudah FINAL/LUNAS berubah (diskon / tanggungan / kontrak diterapkan ulang)
 * → minta modul akuntansi menyusun ulang jurnal pendapatan & piutang. postTagihanFinal()
 * membandingkan baris lama vs baru: sama → dilewati, beda → jurnal lama dibalik & dibuat baru.
 */
export function jurnalUlangBilaFinal(tagihanId, status) {
  if (status === 'FINAL' || status === 'LUNAS') emitEvent('tagihan.final', { tagihanId });
}

/**
 * Cegah perubahan nilai tagihan yang sedang "dipakai" proses lain:
 *  - pembayaran online MENUNGGU → nominal QR/link sudah terkunci di provider;
 *  - bagian penjamin sudah masuk invoice kolektif aktif (nominal invoice tidak ikut berubah).
 * WAJIB dipanggil dengan baris tagihan terkunci.
 */
export async function assertNilaiBolehBerubah(conn, tagihanId, { cekInvoice = true } = {}) {
  const online = await queryOne("SELECT order_id FROM pembayaran_online WHERE tagihan_id = ? AND status = 'MENUNGGU' LIMIT 1", [tagihanId], conn);
  if (online) throw Conflict(`Masih ada pembayaran online yang menunggu (${online.order_id}). Batalkan dulu sebelum mengubah tagihan.`);
  if (cekInvoice) {
    const inv = await queryOne(
      'SELECT i.no_invoice FROM invoice_penjamin_item it JOIN invoice_penjamin i ON i.id = it.invoice_id WHERE it.tagihan_id = ? LIMIT 1',
      [tagihanId],
      conn,
    );
    if (inv) throw Conflict(`Bagian penjamin tagihan ini sudah ditagihkan pada invoice ${inv.no_invoice}. Batalkan invoice tersebut terlebih dahulu.`);
  }
}

// -----------------------------------------------------------------------------
// AKSI
// -----------------------------------------------------------------------------

/**
 * Diskon di atas batas persetujuan (Pengaturan → Persetujuan, `diskon_kasir`) → pengajuan; diskon diterapkan
 * (setDiskon) setelah disetujui pengguna lain berizin kasir.diskon_setuju. Menurunkan diskon tidak perlu persetujuan.
 * @returns {Promise<null | { menunggu_persetujuan: true, no_pengajuan: string, pesan: string }>}
 */
export async function ajukanDiskonBilaPerlu(id, diskon, alasan, userId) {
  return transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (!['TERBUKA', 'FINAL'].includes(t.status)) throw Conflict('Diskon hanya bisa diubah untuk tagihan yang belum lunas');
    const h = hitung(t);
    const d = rp(diskon);
    if (d <= h.diskon) return null;
    if (d > h.total - h.ditanggung) throw BadRequest(`Diskon maksimal Rp ${(h.total - h.ditanggung).toLocaleString('id-ID')}`);
    return mintaPersetujuanBila(conn, {
      jenis: 'DISKON_KASIR',
      nominal: d,
      refTipe: 'tagihan',
      refId: id,
      ringkasan: `Diskon tagihan ${t.no_tagihan} Rp ${d.toLocaleString('id-ID')} (dari total Rp ${h.total.toLocaleString('id-ID')})${alasan ? ` — ${alasan}` : ''}`,
      data: { tagihan_id: id, diskon: d, alasan: alasan ?? null },
      userId,
    });
  });
}

/** Ubah diskon. Diskon ≤ total − ditanggung, dan neto tidak boleh di bawah yang sudah dibayar. */
export async function setDiskon(id, diskon) {
  const status = await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (!['TERBUKA', 'FINAL'].includes(t.status)) throw Conflict('Diskon hanya bisa diubah untuk tagihan yang belum lunas');
    const h = hitung(t);
    const d = rp(diskon);
    if (d < 0) throw BadRequest('Diskon tidak boleh negatif');
    if (d > h.total - h.ditanggung) throw BadRequest(`Diskon maksimal Rp ${(h.total - h.ditanggung).toLocaleString('id-ID')}`);
    if (h.total - d - h.ditanggung < h.dibayar) throw Conflict('Diskon membuat tagihan lebih kecil dari yang sudah dibayar. Batalkan pembayaran terlebih dahulu.');
    if (d === h.diskon) return t.status;
    await assertNilaiBolehBerubah(conn, id, { cekInvoice: false });
    // penyesuaian_manual: penjamin berkontrak → finalisasi meminta keputusan kasir (lihat finalkan).
    await query('UPDATE tagihan SET diskon = ?, penyesuaian_manual = 1 WHERE id = ?', [d, id], conn);
    return syncStatus(conn, id);
  });
  notify(id, status);
  jurnalUlangBilaFinal(id, status);
}

/** Ubah bagian yang ditanggung penjamin (BPJS / asuransi). */
export async function setDitanggung(id, ditanggung) {
  const status = await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (!['TERBUKA', 'FINAL'].includes(t.status)) throw Conflict('Tanggungan penjamin hanya bisa diubah untuk tagihan yang belum lunas');
    const h = hitung(t);
    const v = rp(ditanggung);
    if (v < 0) throw BadRequest('Nilai tidak boleh negatif');
    if (v > h.total - h.diskon) throw BadRequest(`Tanggungan penjamin maksimal ${h.total - h.diskon}`);
    if (h.total - h.diskon - v < h.dibayar) throw Conflict('Tanggungan membuat tagihan lebih kecil dari yang sudah dibayar. Batalkan pembayaran terlebih dahulu.');
    if (v === h.ditanggung) return t.status;
    // Multi-penjamin: tanggungan = Σ porsi per penjamin (dihitung otomatis) — tidak diisi manual.
    if (await tagihanMultiPenjamin(conn, id)) {
      throw new AppError(409, 'MULTI_PENJAMIN', 'Kunjungan ini memakai multi-penjamin: bagian ditanggung dihitung otomatis per penjamin. Atur urutan/plafon penjamin di Ubah Penjamin → Multi-penjamin, lalu "Hitung ulang porsi".');
    }
    await assertNilaiBolehBerubah(conn, id);
    await query('UPDATE tagihan SET ditanggung = ?, penyesuaian_manual = 1 WHERE id = ?', [v, id], conn);
    return syncStatus(conn, id);
  });
  notify(id, status);
  jurnalUlangBilaFinal(id, status);
}

/**
 * TERBUKA → FINAL: item dikunci, siap dibayar.
 * @param {{ kontrak?: 'TERAPKAN'|'MANUAL', alasan?: string }} [opsi]
 *   Penjamin berkontrak & kasir sempat mengisi diskon/tanggungan MANUAL yang berbeda dari hasil
 *   kontrak → TIDAK ditimpa diam-diam: tanpa `kontrak` server menolak (409 KONTRAK_OVERRIDE, berisi
 *   perbandingan nilai); 'TERAPKAN' = hitung ulang dengan kontrak; 'MANUAL' = pertahankan nilai
 *   manual (alasan wajib, diaudit).
 *   Peserta JKN nonaktif sementara (jkn_tertunda MENUNGGU) → ditolak 409 JKN_TERTUNDA agar pasien tidak
 *   ditagih selama reaktivasi; `abaikan_jkn_tertunda` + `alasan_jkn_tertunda` (≥ 5 karakter) = keputusan
 *   kasir untuk tetap memfinalkan (diaudit).
 *   Multi-penjamin (COB) → bagian ditanggung dibagi per penjamin (porsi-penjamin.js); kontrak satu
 *   penjamin & keputusan override manual tidak dipakai.
 *   BPJS Kesehatan (satu penjamin) → bagian ditanggung JKN otomatis (jkn-kasir.js) → 'JKN'.
 * @returns {Promise<{ kontrak: 'DITERAPKAN'|'MANUAL'|'MULTI_PENJAMIN'|'JKN'|null }>}
 */
export async function finalkan(id, userId, opsi = {}) {
  let keputusan = null;
  const status = await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (t.status !== 'TERBUKA') throw Conflict(`Tagihan berstatus ${t.status}, tidak bisa difinalkan`);
    if (t.kunjungan_id) {
      const jt = await queryOne("SELECT status, batas_layanan FROM jkn_tertunda WHERE kunjungan_id = ? AND status IN ('MENUNGGU','AKTIF_KEMBALI')", [t.kunjungan_id], conn);
      if (jt && !opsi.abaikan_jkn_tertunda) {
        throw new AppError(
          409,
          'JKN_TERTUNDA',
          jt.status === 'AKTIF_KEMBALI' ? 'Kepesertaan JKN pasien sudah aktif kembali — konversi penjamin kunjungan ke JKN (menu JKN Tertunda) sebelum memfinalkan tagihan.' : `Peserta JKN nonaktif sementara — menunggu reaktivasi s.d. ${String(jt.batas_layanan).slice(0, 10)} (SE Dirjen Keslan HK.02.02/D/539/2026). ` +
            'Sebaiknya tagihan belum difinalkan/ditagih ke pasien sampai status kepesertaan jelas (konversi ke JKN bila aktif kembali).',
          { batas_layanan: String(jt.batas_layanan).slice(0, 10), status: jt.status },
        );
      }
      if (jt && String(opsi.alasan_jkn_tertunda ?? '').trim().length < 5) throw BadRequest('Alasan tetap memfinalkan tagihan peserta JKN tertunda wajib diisi (min. 5 karakter)');
    }
    await recalc(conn, id);
    // [Multi-penjamin] bagian ditanggung = Σ porsi per penjamin (urutan, plafon, kontrak, risk sharing).
    if (await tagihanMultiPenjamin(conn, id)) {
      await terapkanPorsi(conn, id, userId);
      keputusan = 'MULTI_PENJAMIN';
      const fresh = await queryOne('SELECT * FROM tagihan WHERE id = ?', [id], conn);
      const h = hitung(fresh);
      if (h.diskon + h.ditanggung > h.total) throw Conflict('Diskon + tanggungan melebihi total tagihan. Periksa kembali.');
      await query('UPDATE tagihan SET status = ?, difinalkan_at = NOW(), difinalkan_by = ? WHERE id = ?', ['FINAL', userId, id], conn);
      return 'FINAL';
    }
    // [Kontrak penjamin] Asuransi/perusahaan berkontrak: hitung diskon & bagian ditanggung
    // otomatis (diskon per kategori, eksklusi, plafon, hak kelas). Lihat modules/kontrak.
    const sim = t.penyesuaian_manual ? await simulasiKontrak(conn, id) : null;
    const berbeda = sim && (rp(sim.hasil.diskon) !== rp(t.diskon) || rp(sim.hasil.ditanggung) !== rp(t.ditanggung));
    if (berbeda && !opsi.kontrak) {
      throw new AppError(
        409,
        'KONTRAK_OVERRIDE',
        `Diskon/tanggungan diisi manual (diskon ${rp(t.diskon).toLocaleString('id-ID')}, ditanggung ${rp(t.ditanggung).toLocaleString('id-ID')}), ` +
          `sedangkan kontrak ${sim.kontrak.nama} menghitung diskon ${rp(sim.hasil.diskon).toLocaleString('id-ID')} & ditanggung ${rp(sim.hasil.ditanggung).toLocaleString('id-ID')}. ` +
          'Pilih: terapkan kontrak atau pertahankan nilai manual (dengan alasan).',
        {
          manual_diskon: rp(t.diskon),
          manual_ditanggung: rp(t.ditanggung),
          kontrak_nama: sim.kontrak.nama,
          kontrak_diskon: rp(sim.hasil.diskon),
          kontrak_ditanggung: rp(sim.hasil.ditanggung),
          kontrak_bagian_pasien: rp(sim.hasil.bagian_pasien),
        },
      );
    }
    if (berbeda && opsi.kontrak === 'MANUAL') {
      const alasan = String(opsi.alasan ?? '').trim();
      if (alasan.length < 3) throw BadRequest('Alasan mempertahankan nilai manual wajib diisi (min. 3 karakter)');
      await query('UPDATE tagihan SET kontrak_dilewati_alasan = ? WHERE id = ?', [alasan.slice(0, 255), id], conn);
      keputusan = 'MANUAL';
    } else {
      if (await terapkanKontrakJikaAda(conn, id)) keputusan = 'DITERAPKAN';
      // [JKN] BPJS Kesehatan: bagian JKN = total − diskon − selisih naik kelas (pasien tidak membayar
      // layanan sesuai haknya — Perpres 82/2018 Ps. 68). Nilai ditanggung manual kasir dipertahankan.
      else if (await terapkanJknJikaAda(conn, id, { manual: Boolean(t.penyesuaian_manual), ditanggungManual: t.ditanggung })) keputusan = 'JKN';
      await query('UPDATE tagihan SET penyesuaian_manual = 0, kontrak_dilewati_alasan = NULL WHERE id = ?', [id], conn);
    }
    const fresh = await queryOne('SELECT * FROM tagihan WHERE id = ?', [id], conn);
    const h = hitung(fresh);
    if (h.diskon + h.ditanggung > h.total) throw Conflict('Diskon + tanggungan melebihi total tagihan. Periksa kembali.');
    await query('UPDATE tagihan SET status = ?, difinalkan_at = NOW(), difinalkan_by = ? WHERE id = ?', ['FINAL', userId, id], conn);
    // Tagihan Rp0 / ditanggung penuh tidak otomatis lunas — kasir menekan
    // "Lunaskan (ditanggung penjamin)" agar tercatat sebagai keputusan.
    return 'FINAL';
  });
  notify(id, status);
  emitEvent('tagihan.final', { tagihanId: id });
  return { kontrak: keputusan };
}

/** FINAL → TERBUKA (mis. ada tindakan susulan). Hanya jika belum ada pembayaran valid. */
export async function bukaKembali(id) {
  await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (t.status !== 'FINAL') throw Conflict('Hanya tagihan berstatus FINAL yang bisa dibuka kembali');
    if (rp(t.dibayar) > 0) throw Conflict('Tagihan sudah memiliki pembayaran. Batalkan pembayaran terlebih dahulu.');
    await assertNilaiBolehBerubah(conn, id);
    await query('UPDATE tagihan SET status = ?, difinalkan_at = NULL, difinalkan_by = NULL WHERE id = ?', ['TERBUKA', id], conn);
  });
  notify(id, 'TERBUKA');
}

/** Lunaskan tagihan yang sisanya 0 (ditanggung penuh penjamin / diskon penuh / Rp0). */
export async function lunaskanPenjamin(id) {
  const status = await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (t.status !== 'FINAL') throw Conflict('Tagihan harus berstatus FINAL');
    const h = hitung(t);
    if (h.sisa > 0) throw Conflict(`Masih ada sisa tagihan ${h.sisa}. Lakukan pembayaran terlebih dahulu.`);
    const tolakJkn = await alasanTolakTutupJkn(conn, id);
    if (tolakJkn) throw new AppError(409, 'NAIK_KELAS_BELUM_DIHITUNG', tolakJkn);
    return syncStatus(conn, id);
  });
  notify(id, status);
  return status;
}

/**
 * Terima pembayaran.
 * @returns {{ pembayaran_id, no_kwitansi, kembalian, status, sisa }}
 */
export async function bayar(id, data, kasirId) {
  return transaction((conn) => bayarDalamTransaksi(conn, id, data, kasirId));
}

/**
 * Inti penerimaan pembayaran — dipakai kasir (bayar) dan pembayaran online
 * (modules/payment-gateway) agar kuitansi, event `pembayaran.dibuat` & jurnal
 * akuntansi berjalan lewat SATU jalur yang sama. WAJIB dipanggil di dalam transaksi;
 * notifikasi & event dikirim setelah commit (onCommit).
 */
export async function bayarDalamTransaksi(conn, id, { metode, jumlah, uang_diterima, referensi }, kasirId) {
  const result = await (async () => {
    const t = await lockTagihan(conn, id);
    if (t.status !== 'FINAL') {
      throw Conflict(t.status === 'TERBUKA' ? 'Finalkan tagihan terlebih dahulu sebelum menerima pembayaran' : `Tagihan berstatus ${t.status}`);
    }
    const h = hitung(t);
    const nominal = rp(jumlah);
    if (nominal <= 0) throw BadRequest('Jumlah pembayaran harus lebih dari 0');
    if (h.sisa <= 0) throw Conflict('Tagihan sudah lunas');
    if (nominal > h.sisa) throw BadRequest(`Jumlah melebihi sisa tagihan (${formatRupiah(h.sisa)})`);
    // Pembayaran online (QRIS/link) yang MENUNGGU sudah mengunci nominal sisa di provider: bila kasir
    // menerima uang lain sekarang, pasien bisa membayar dua kali (dana online masuk → PERLU_TINJAU/refund).
    if (metode !== 'GATEWAY') {
      const online = await queryOne("SELECT order_id FROM pembayaran_online WHERE tagihan_id = ? AND status = 'MENUNGGU' LIMIT 1", [id], conn);
      if (online) {
        throw Conflict(`Masih ada pembayaran online/QRIS yang menunggu (${online.order_id}). Batalkan dulu di "Bayar online / QRIS" atau tunggu sampai kedaluwarsa agar pasien tidak membayar dua kali.`);
      }
    }

    let kembalian = 0;
    if (metode === 'TUNAI' && uang_diterima !== undefined && uang_diterima !== null) {
      const diterima = rp(uang_diterima);
      if (diterima < nominal) throw BadRequest('Uang diterima kurang dari jumlah pembayaran');
      kembalian = diterima - nominal;
    }
    if (metode !== 'TUNAI' && metode !== 'DEPOSIT' && !referensi) throw BadRequest('No. referensi / approval wajib diisi untuk pembayaran non-tunai');

    // Shift kasir (shift.service.js): pembayaran dicap shift BUKA milik kasir; TUNAI ditolak tanpa shift bila diwajibkan.
    const shiftId = await capShift(conn, kasirId, metode);
    const noKwitansi = await nextDailyNo(conn, 'KW');
    const waktu = formatDateTime();
    const r = await query(
      'INSERT INTO pembayaran (no_kwitansi, tagihan_id, metode, jumlah, referensi, kasir_id, waktu, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [noKwitansi, id, metode, nominal, metode === 'DEPOSIT' ? null : referensi ?? null, kasirId, waktu, shiftId],
      conn,
    );
    // Bayar dengan deposit / uang muka pasien: saldo dikunci & dikurangi dalam transaksi yang sama.
    if (metode === 'DEPOSIT') {
      const dep = await pakaiDeposit(conn, { tagihanId: id, pembayaranId: r.insertId, jumlah: nominal, kasirId, waktu });
      await query('UPDATE pembayaran SET referensi = ? WHERE id = ?', [dep.no_transaksi, r.insertId], conn);
    }
    await refreshDibayar(conn, id);
    const status = await syncStatus(conn, id);
    const after = hitung(await queryOne('SELECT * FROM tagihan WHERE id = ?', [id], conn));
    return { pembayaran_id: r.insertId, no_kwitansi: noKwitansi, kembalian, status, sisa: after.sisa };
  })();
  onCommit(conn, () => {
    notify(id, result.status);
    emitEvent('pembayaran.dibuat', { pembayaranId: result.pembayaran_id, tagihanId: id });
  });
  return result;
}

/** Batalkan pembayaran (koreksi). Hanya di hari yang sama, kecuali superadmin. */
export async function batalPembayaran(pembayaranId, alasan, user) {
  const res = await transaction(async (conn) => {
    const b = await queryOne('SELECT * FROM pembayaran WHERE id = ? FOR UPDATE', [pembayaranId], conn);
    if (!b) throw NotFound('Pembayaran');
    if (b.dibatalkan_at) throw Conflict('Pembayaran sudah dibatalkan');
    const isSuper = user.izin.includes('*');
    if (!isSuper && String(b.waktu).slice(0, 10) !== formatDate()) throw Forbidden('Pembayaran hari sebelumnya hanya bisa dibatalkan oleh Super Admin');

    await lockTagihan(conn, b.tagihan_id);
    // Uang dikembalikan dari laci shift pembatal (cadangan: shift asal pembayaran bila masih BUKA).
    const batalShiftId = await capShift(conn, user.id, b.metode, { cadangan: [b.shift_id] });
    await query('UPDATE pembayaran SET dibatalkan_at = NOW(), alasan_batal = ?, dibatalkan_oleh = ?, batal_shift_id = ? WHERE id = ?', [alasan.slice(0, 255), user.id, batalShiftId, pembayaranId], conn);
    // Pembayaran dari deposit dibatalkan → saldo deposit pasien pulih.
    if (b.metode === 'DEPOSIT') await batalPakaiDeposit(conn, pembayaranId, alasan);
    await refreshDibayar(conn, b.tagihan_id);
    const status = await syncStatus(conn, b.tagihan_id);
    return { tagihanId: b.tagihan_id, status };
  });
  notify(res.tagihanId, res.status);
  emitEvent('pembayaran.batal', { pembayaranId, tagihanId: res.tagihanId });
  return res;
}

/** Data kwitansi. */
export async function getPembayaran(id) {
  const b = await queryOne(
    `SELECT b.*, u.nama AS kasir_nama FROM pembayaran b JOIN pengguna u ON u.id = b.kasir_id WHERE b.id = ?`,
    [id],
  );
  if (!b) throw NotFound('Pembayaran');
  // Kuitansi menampilkan subtotal per kelompok (tagihan.groups) → pakai detail lengkap,
  // bukan baris tagihan saja (tanpa groups halaman cetak kuitansi crash).
  const tagihan = await detail(b.tagihan_id);
  // Sisa SETELAH pembayaran ini (bukan sisa saat dicetak ulang): kuitansi lama tetap benar
  // walau sesudahnya ada pembayaran lain / pembatalan.
  const sebelum = await queryOne(
    `SELECT COALESCE(SUM(jumlah), 0) AS n FROM pembayaran
      WHERE tagihan_id = ? AND dibatalkan_at IS NULL AND (waktu < ? OR (waktu = ? AND id < ?))`,
    [b.tagihan_id, b.waktu, b.waktu, b.id],
  );
  const dibayarSebelum = rp(sebelum.n);
  return { ...b, tagihan, dibayar_sebelum: dibayarSebelum, sisa_setelah: Math.max(0, tagihan.neto - dibayarSebelum - (b.dibatalkan_at ? 0 : rp(b.jumlah))) };
}

// -----------------------------------------------------------------------------
// ITEM MANUAL (kasir.item) — tambahan ad-hoc dari master layanan/tarif, hanya saat TERBUKA.
// -----------------------------------------------------------------------------

/** Kategori layanan → sumber item tagihan (sama dengan pencatatan tindakan). */
const SUMBER_LAYANAN = { LAB: 'LAB', RADIOLOGI: 'RADIOLOGI', ADMINISTRASI: 'ADMINISTRASI', KAMAR: 'KAMAR', LAINNYA: 'LAINNYA' };

/** Opsi layanan aktif (kode/nama) + tarif berlaku untuk kelas kunjungan tagihan — maks 30. */
export async function opsiLayananItem(id, q, kategori) {
  const t = await queryOne('SELECT t.id, k.kelas_id FROM tagihan t LEFT JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.id = ?', [id]);
  if (!t) throw NotFound('Tagihan');
  const where = ['l.aktif = 1', 'l.deleted_at IS NULL'];
  const params = [t.kelas_id ?? null];
  if (q.trim()) {
    where.push('(l.kode LIKE ? OR l.nama LIKE ?)');
    params.push(likeParam(q.trim()), likeParam(q.trim()));
  }
  if (kategori) {
    where.push('l.kategori = ?');
    params.push(kategori);
  }
  const rows = await query(
    `SELECT * FROM (
       SELECT l.id AS value, CONCAT(l.kode, ' — ', l.nama) AS label, l.kategori,
              (SELECT tl.total FROM tarif_layanan tl WHERE tl.layanan_id = l.id AND (tl.kelas_id = ? OR tl.kelas_id IS NULL) AND tl.berlaku_mulai <= CURDATE()
                ORDER BY (tl.kelas_id IS NULL) ASC, tl.berlaku_mulai DESC LIMIT 1) AS tarif
         FROM layanan l WHERE ${where.join(' AND ')}) x
      WHERE x.tarif > 0 ORDER BY (x.kategori = 'ADMINISTRASI') DESC, x.label LIMIT 30`,
    params,
  );
  return rows.map((r) => ({ ...r, tarif: Number(r.tarif) }));
}

export async function tambahItemManual(id, { layanan_id: layananId, qty, alasan }, userId) {
  const res = await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (t.status !== 'TERBUKA') throw Conflict(`Tagihan berstatus ${t.status === 'FINAL' ? 'FINAL' : t.status} — buka kembali tagihan untuk menambah item.`);
    const k = t.kunjungan_id ? await queryOne('SELECT id, unit_id, kelas_id, status FROM kunjungan WHERE id = ?', [t.kunjungan_id], conn) : null;
    if (k?.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
    const layanan = await queryOne('SELECT id, nama, kategori, aktif FROM layanan WHERE id = ? AND deleted_at IS NULL', [layananId], conn);
    if (!layanan || !layanan.aktif) throw NotFound('Layanan / tarif');
    const { tarif } = await getTarif(layananId, k?.kelas_id ?? null, formatDate(), conn);
    if (!(tarif > 0)) throw Conflict(`Tarif "${layanan.nama}" belum diatur di master tarif`);
    const q = Math.round(Number(qty) * 100) / 100;
    if (!(q > 0)) throw BadRequest('Jumlah harus lebih dari 0');
    const r = await query(
      `INSERT INTO tagihan_item (tagihan_id, sumber, ref_tipe, ref_id, layanan_id, deskripsi, unit_id, qty, harga, waktu, alasan_manual, created_by)
       VALUES (?, ?, 'kasir_manual', NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, SUMBER_LAYANAN[layanan.kategori] ?? 'TINDAKAN', layanan.id, layanan.nama.slice(0, 255), k?.unit_id ?? null, q, tarif, formatDateTime(), alasan.slice(0, 255), userId],
      conn,
    );
    await recalc(conn, id);
    return { itemId: r.insertId, layanan: layanan.nama, qty: q, harga: tarif, subtotal: Math.round(q * tarif * 100) / 100 };
  });
  notify(id, 'TERBUKA');
  return res;
}

export async function hapusItemManual(id, itemId, alasan) {
  const res = await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (t.status !== 'TERBUKA') throw Conflict('Item hanya bisa dihapus selama tagihan TERBUKA');
    const it = await queryOne('SELECT * FROM tagihan_item WHERE id = ? AND tagihan_id = ? AND deleted_at IS NULL FOR UPDATE', [itemId, id], conn);
    if (!it) throw NotFound('Item tagihan');
    if (it.ref_tipe !== 'kasir_manual') throw Conflict('Hanya item yang ditambahkan manual oleh kasir yang bisa dihapus di sini. Item dari pelayanan dibatalkan di modul asalnya.');
    await query(
      "UPDATE tagihan_item SET deleted_at = NOW(), ref_tipe = NULL, deskripsi = LEFT(CONCAT('[BATAL] ', deskripsi), 255), alasan_manual = LEFT(CONCAT(COALESCE(alasan_manual, ''), ' | dihapus: ', ?), 255) WHERE id = ?",
      [alasan, itemId],
      conn,
    );
    await recalc(conn, id);
    return { deskripsi: it.deskripsi, qty: Number(it.qty), harga: Number(it.harga) };
  });
  notify(id, 'TERBUKA');
  return res;
}

/** Rekap kasir per hari (tutup shift). */
export async function rekapKasir({ tanggal, kasir_id }) {
  const tgl = tanggal && /^\d{4}-\d{2}-\d{2}$/.test(tanggal) ? tanggal : formatDate();
  const where = ['b.waktu >= ? AND b.waktu < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [tgl, tgl];
  if (kasir_id) {
    where.push('b.kasir_id = ?');
    params.push(Number(kasir_id));
  }
  const rows = await query(
    `SELECT b.id, b.no_kwitansi, b.metode, b.jumlah, b.referensi, b.waktu, b.dibatalkan_at, b.alasan_batal,
            u.nama AS kasir_nama, t.no_tagihan,
            COALESCE(p.nama, pr.nama, r.nama_pembeli) AS pasien_nama, COALESCE(p.no_rm, pr.no_rm) AS no_rm
       FROM pembayaran b
       JOIN pengguna u ON u.id = b.kasir_id
       JOIN tagihan t ON t.id = b.tagihan_id
       LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
       LEFT JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN resep r ON r.id = t.resep_id
       LEFT JOIN pasien pr ON pr.id = r.pasien_id
      WHERE ${where.join(' AND ')}
      ORDER BY b.waktu`,
    params,
  );
  const perMetode = {};
  let total = 0;
  let jumlahBatal = 0;
  for (const r of rows) {
    if (r.dibatalkan_at) {
      jumlahBatal += 1;
      continue;
    }
    // Pembayaran memakai DEPOSIT bukan uang masuk hari ini (uangnya diterima saat deposit) →
    // tidak dihitung di total penerimaan / setoran; ditampilkan terpisah.
    if (r.metode === 'DEPOSIT') continue;
    perMetode[r.metode] = (perMetode[r.metode] ?? 0) + rp(r.jumlah);
    total += rp(r.jumlah);
  }
  const deposit = await rekapDeposit({ tanggal: tgl, kasirId: kasir_id });
  // Kas keluar kasir: pengembalian biaya obat JKN (penggantian obat kosong) — paket F1.
  const penggantian = await rekapPenggantianObat({ tanggal: tgl, kasirId: kasir_id });
  return {
    tanggal: tgl,
    total,
    jumlah_transaksi: rows.filter((r) => !r.dibatalkan_at && r.metode !== 'DEPOSIT').length,
    jumlah_pakai_deposit: rows.filter((r) => !r.dibatalkan_at && r.metode === 'DEPOSIT').length,
    jumlah_batal: jumlahBatal,
    per_metode: Object.entries(perMetode).map(([metode, jumlah]) => ({ metode, jumlah })),
    transaksi: rows,
    // Kas yang harus disetor = penerimaan tagihan + deposit diterima − deposit dikembalikan − penggantian obat dibayar.
    deposit,
    penggantian_obat: penggantian,
    total_kas: total + deposit.terima - deposit.refund - penggantian.total,
  };
}

// -----------------------------------------------------------------------------
// MULTI-PENJAMIN — hitung ulang porsi per penjamin (TERBUKA/FINAL; sama seperti "terapkan kontrak").
// -----------------------------------------------------------------------------
export async function hitungUlangPorsi(id, userId) {
  const res = await transaction(async (conn) => {
    const t = await lockTagihan(conn, id);
    if (!['TERBUKA', 'FINAL'].includes(t.status)) throw Conflict('Porsi penjamin hanya bisa dihitung ulang pada tagihan yang belum lunas');
    if (!(await tagihanMultiPenjamin(conn, id))) throw Conflict('Tagihan ini tidak memakai multi-penjamin');
    // Nominal porsi yang sudah masuk invoice / pembayaran online menunggu tidak boleh berubah diam-diam.
    await assertNilaiBolehBerubah(conn, id);
    await recalc(conn, id);
    const hasil = await terapkanPorsi(conn, id, userId);
    const fresh = hitung(await queryOne('SELECT * FROM tagihan WHERE id = ?', [id], conn));
    if (fresh.diskon + fresh.ditanggung > fresh.total) throw Conflict('Diskon + tanggungan melebihi total tagihan. Periksa kembali.');
    const status = await syncStatus(conn, id);
    return { hasil, status };
  });
  notify(id, res.status);
  // Tagihan FINAL yang porsinya berubah → jurnal pendapatan & piutang per penjamin disusun ulang.
  jurnalUlangBilaFinal(id, res.status);
  return res;
}
