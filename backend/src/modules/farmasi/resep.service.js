/**
 * LOGIKA BISNIS RESEP ELEKTRONIK.
 *
 * Alur (sesuai standar pelayanan kefarmasian RS — Permenkes 72/2016):
 *
 *   DIKIRIM ──telaah──▶ DITELAAH ──siapkan──▶ DISIAPKAN ──serahkan──▶ DISERAHKAN ──(retur)
 *      └──────────── batal (sebelum diserahkan, wajib alasan) ──────────▶ BATAL
 *
 *  - Dokter menulis resep di RME → otomatis masuk worklist depo farmasi.
 *  - Apoteker menelaah (administratif, farmasetik, klinis).
 *  - Saat DISERAHKAN: stok dipotong FEFO + item tagihan OBAT dibuat, dalam
 *    SATU transaksi (tidak mungkin obat keluar tanpa tertagih, atau sebaliknya).
 *  - [N2-25] resep.racikan = penanda racikan per resep (otomatis dari item ber-grup racikan, dapat
 *    dikoreksi apoteker saat telaah) → standar waktu tunggu ≤ 60 menit (racikan) / ≤ 30 menit.
 *  - [N2-26] Saat DISIAPKAN, setiap item yang diberikan kurang dari jumlah diresepkan WAJIB dicatat
 *    alasannya (kekosongan.service.js), termasuk hak penggantian biaya bagi pasien JKN.
 */
import { cekResep, beratBadanTerakhir, catatOverride, dosisMelebihiMaks } from '../cdss/cdss.service.js';
import { hargaJualPenjamin } from '../kontrak/kontrak.service.js';
import { bagiKronis, qtyDitagih } from '../kontrak/kontrak.calc.js';
import { emitEvent } from '../../core/events.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo, nextNumber } from '../../core/numbering.js';
import { parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { AppError, BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { formatDateCompact, formatDate, formatDateTime } from '../../utils/date.js';
import { addItem, upsertItemByRef, removeItemByRef, recalc } from '../billing/billing.core.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { catatWaktu } from '../antrean/taskid.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { emitTo } from '../../realtime/socket.js';
import { keluarFEFO, masukBatch, r2 } from './stok.service.js';
import { cekKeselamatanResep, kebijakan } from '../farmasi-klinis/keselamatan.service.js';
import { cekSyaratSerah, tagihDimuka, batalTagihDimuka, perluTagihDimuka } from '../farmasi-klinis/serah-obat.service.js';
import { batalkanTagihan } from '../billing/tagihan-batal.js';
import { catatKekosongan, kekosonganResep } from './kekosongan.service.js';

/** Angka format Indonesia untuk pesan galat (1.395,5). */
const fmtId = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

const JENIS_RESEP = { RJ: 'RAWAT_JALAN', IGD: 'IGD', RI: 'RAWAT_INAP' };
/** Panjang minimal alasan klinis untuk melanjutkan resep berdosis di atas batas maksimum (kebijakan KFT). */
export const ALASAN_DOSIS_MIN = 10;

/** Resep racikan bila ada item ber-grup racikan (R1, R2, ...). */
export const adaRacikan = (items) => (items ?? []).some((i) => Boolean(i.racikan_grup));
const AKTIF = ['DIKIRIM', 'DITELAAH', 'DISIAPKAN'];

// -----------------------------------------------------------------------------
// Helper
// -----------------------------------------------------------------------------

/** Pastikan unit adalah depo farmasi aktif. */
async function assertDepo(depoId, conn) {
  const d = await queryOne("SELECT id, nama, prefix_antrean FROM unit WHERE id = ? AND jenis = 'FARMASI' AND aktif = 1 AND deleted_at IS NULL", [depoId], conn);
  if (!d) throw BadRequest('Depo farmasi tidak ditemukan / tidak aktif');
  return d;
}

/** Ambil data barang untuk item resep & pastikan semuanya aktif. */
async function loadBarang(ids, conn) {
  const unique = [...new Set(ids)];
  const rows = await query('SELECT id, kode, nama, nama_generik, kekuatan, satuan, harga_jual, golongan, aktif FROM barang WHERE id IN (?) AND deleted_at IS NULL', [unique], conn);
  if (rows.length !== unique.length) throw BadRequest('Ada obat/barang yang tidak ditemukan');
  const nonaktif = rows.filter((b) => !b.aktif);
  if (nonaktif.length) throw BadRequest(`Obat tidak aktif: ${nonaktif.map((b) => b.nama).join(', ')}`);
  return new Map(rows.map((b) => [b.id, b]));
}

/**
 * Cek kecocokan obat dengan riwayat alergi pasien (teks bebas).
 * Pencocokan sederhana & konservatif: kata alergi (≥ 3 huruf) muncul di nama
 * dagang / generik, atau sebaliknya. Lebih baik memperingatkan berlebih
 * daripada terlewat — dokter bisa tetap melanjutkan (force) dengan sadar.
 */
export function cocokAlergi(alergi, barangList) {
  if (!alergi) return [];
  const tokens = alergi
    .toLowerCase()
    .split(/[,;/\n]|\bdan\b/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  if (!tokens.length) return [];
  return barangList.filter((b) => {
    const names = [b.nama, b.nama_generik].filter(Boolean).map((n) => n.toLowerCase());
    return tokens.some((t) => names.some((n) => n.includes(t) || (n.length >= 4 && t.includes(n))));
  });
}

/** Buat nomor antrean farmasi untuk resep yang ditunggu pasien (RJ & bebas). */
async function buatAntreanFarmasi(conn, { depo, kunjunganId, pasienId }) {
  const tanggal = formatDate();
  if (kunjunganId) {
    const ada = await queryOne(
      "SELECT id FROM antrean WHERE tanggal = ? AND jenis = 'FARMASI' AND unit_id = ? AND kunjungan_id = ? AND status NOT IN ('SELESAI','BATAL')",
      [tanggal, depo.id, kunjunganId],
      conn,
    );
    if (ada) return ada.id;
  }
  const nomor = await nextNumber(conn, `ANTREAN-FARMASI-${depo.id}-${formatDateCompact()}`);
  const kode = `${depo.prefix_antrean || 'R'}-${String(nomor).padStart(3, '0')}`;
  const r = await query(
    "INSERT INTO antrean (tanggal, jenis, unit_id, nomor, kode, sumber, pasien_id, kunjungan_id) VALUES (?, 'FARMASI', ?, ?, ?, 'LOKET', ?, ?)",
    [tanggal, depo.id, nomor, kode, pasienId ?? null, kunjunganId ?? null],
    conn,
  );
  return r.insertId;
}

/** Tutup antrean farmasi terkait resep (saat diserahkan / dibatalkan). */
async function tutupAntrean(conn, antreanId, status) {
  if (!antreanId) return;
  const col = status === 'SELESAI' ? ', selesai_at = NOW()' : '';
  await query(`UPDATE antrean SET status = ?${col} WHERE id = ? AND status NOT IN ('SELESAI','BATAL')`, [status, antreanId], conn);
}

function notify(resep, event = 'resep:update') {
  emitTo(`farmasi:${resep.depo_id}`, event, { id: resep.id, no_resep: resep.no_resep, status: resep.status });
  if (resep.kunjungan_id) emitTo(`kunjungan:${resep.kunjungan_id}`, 'resep:update', { id: resep.id });
  if (resep.antrean_id) emitTo('antrean:FARMASI', 'antrean:update', { id: resep.antrean_id, unit_id: resep.depo_id });
  // Layar TV farmasi (modul display): "sedang disiapkan" / "siap diambil". Dipanggil setelah commit.
  emitEvent('resep.status', { resepId: resep.id, depoId: resep.depo_id, status: resep.status });
}

/** Kunci resep untuk diproses. */
async function lockResep(conn, id) {
  const r = await queryOne('SELECT * FROM resep WHERE id = ? FOR UPDATE', [id], conn);
  if (!r) throw NotFound('Resep');
  return r;
}

/**
 * Simpan item resep (dipakai resep RME & penjualan bebas).
 * [Kontrak penjamin] Harga snapshot memakai harga per JENIS PENJAMIN (margin tunai vs
 * non-tunai; lihat modules/kontrak → hargaJualPenjamin), jatuh ke harga jual standar.
 * [Obat kronis JKN] Item bertanda `kronis` pada pasien BPJS dibagi: porsi 7 hari ditagih
 * ke kunjungan, porsi 23 hari (qty_kronis) diklaim lewat Apotek Online.
 * @param {{ penjaminJenis?: string|null }} [opts]
 */
async function insertItems(conn, resepId, items, barangMap, opts = {}) {
  const harga = await hargaJualPenjamin(conn, items.map((it) => it.barang_id), opts.penjaminJenis ?? 'UMUM');
  for (const it of items) {
    const b = barangMap.get(it.barang_id);
    const kronis = Boolean(it.kronis) && opts.penjaminJenis === 'BPJS';
    const { qtyKronis } = kronis ? bagiKronis(it.qty) : { qtyKronis: null };
    await query(
      `INSERT INTO resep_item (resep_id, barang_id, racikan_grup, racikan_nama, racikan_jumlah, qty, signa, rute, catatan, indikasi, ppra_permintaan_id, kronis, qty_kronis, kronis_status, harga)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [resepId, it.barang_id, it.racikan_grup ?? null, it.racikan_grup ? (it.racikan_nama ?? null) : null, it.racikan_grup ? (it.racikan_jumlah ?? null) : null,
        r2(it.qty), it.signa, it.rute ?? null, it.catatan ?? null, it.indikasi ?? null, opts.ppra?.get(Number(it.barang_id)) ?? null, kronis ? 1 : 0, kronis ? qtyKronis : null, kronis ? 'BELUM' : null,
        harga.get(Number(it.barang_id)) ?? b.harga_jual],
      conn,
    );
  }
}

// -----------------------------------------------------------------------------
// BACA
// -----------------------------------------------------------------------------

const RESEP_COLUMNS = `r.*, p.no_rm, COALESCE(p.nama, r.nama_pembeli) AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
  k.no_registrasi, k.jenis AS kunjungan_jenis, uk.nama AS unit_asal_nama, d.nama AS depo_nama, pj.nama AS penjamin_nama,
  ${NAMA_NAKES_SQL('dk')} AS dokter_nama, ${NAMA_NAKES_SQL('ap')} AS apoteker_nama, a.kode AS antrean_kode, a.status AS antrean_status,
  (SELECT COUNT(*) FROM resep_item ri WHERE ri.resep_id = r.id) AS jumlah_item`;

const RESEP_FROM = `resep r
  JOIN unit d ON d.id = r.depo_id
  LEFT JOIN pasien p ON p.id = r.pasien_id
  LEFT JOIN kunjungan k ON k.id = r.kunjungan_id
  LEFT JOIN unit uk ON uk.id = k.unit_id
  LEFT JOIN penjamin pj ON pj.id = k.penjamin_id
  LEFT JOIN nakes dk ON dk.id = r.dokter_id
  LEFT JOIN nakes ap ON ap.id = r.apoteker_id
  LEFT JOIN antrean a ON a.id = r.antrean_id`;

export async function listResep(q) {
  const paging = parsePaging(q, {});
  const where = ['1=1'];
  const params = [];
  if (q.depo_id) {
    where.push('r.depo_id = ?');
    params.push(Number(q.depo_id));
  }
  // KEAMANAN: batas depo penugasan petugas (akses-depo.js). [] → tidak ada baris.
  if (Array.isArray(q.depoIdsScope)) {
    where.push(q.depoIdsScope.length ? 'r.depo_id IN (?)' : '0 = 1');
    if (q.depoIdsScope.length) params.push(q.depoIdsScope);
  }
  let statuses = [];
  if (q.status) {
    statuses = String(q.status).split(',').filter(Boolean);
    // "?status=," → daftar kosong; jangan bangun "IN ()" (galat SQL).
    if (statuses.length) {
      where.push('r.status IN (?)');
      params.push(statuses);
    }
  }
  if (q.jenis) {
    where.push('r.jenis = ?');
    params.push(q.jenis);
  }
  if (q.tanggal) {
    where.push('r.waktu_resep >= ? AND r.waktu_resep < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(q.tanggal, q.tanggal);
  }
  if (paging.search) {
    const like = likeParam(paging.search);
    where.push('(r.no_resep LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR r.nama_pembeli LIKE ? OR a.kode LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  // Antrean aktif dilayani FIFO (terlama dulu, CITO di atas); daftar selesai terbaru dulu.
  const hanyaSelesai = statuses.length > 0 && statuses.every((s) => !AKTIF.includes(s));
  const order = hanyaSelesai
    ? 'ORDER BY r.waktu_resep DESC'
    : `ORDER BY (r.status IN ('DIKIRIM','DITELAAH','DISIAPKAN')) DESC, (r.is_cito = 1) DESC, r.waktu_resep ASC`;

  const [rows, count] = await Promise.all([
    query(`SELECT ${RESEP_COLUMNS} FROM ${RESEP_FROM} ${whereSql} ${order} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM ${RESEP_FROM} ${whereSql}`, params),
  ]);
  return { rows, meta: pageMeta(paging, count.total) };
}

async function loadItems(resepList) {
  if (!resepList.length) return resepList;
  const items = await query(
    `SELECT ri.*, b.kode AS barang_kode, b.nama AS barang_nama, b.nama_generik, b.kekuatan, b.satuan, b.bentuk, b.golongan,
            b.nama_tallman, b.lasa, b.high_alert, b.aware, b.kategori_generik,
            (SELECT COALESCE(SUM(s.qty), 0) FROM stok s JOIN resep r2 ON r2.id = ri.resep_id
              WHERE s.barang_id = ri.barang_id AND s.unit_id = r2.depo_id AND (s.expired_at IS NULL OR s.expired_at >= CURDATE())) AS stok_tersedia
       FROM resep_item ri JOIN barang b ON b.id = ri.barang_id
      WHERE ri.resep_id IN (?) ORDER BY ri.racikan_grup IS NOT NULL, ri.racikan_grup, ri.id`,
    [resepList.map((r) => r.id)],
  );
  for (const r of resepList) r.items = items.filter((i) => i.resep_id === r.id);
  return resepList;
}

export async function getResep(id) {
  const r = await queryOne(`SELECT ${RESEP_COLUMNS} FROM ${RESEP_FROM} WHERE r.id = ?`, [id]);
  if (!r) throw NotFound('Resep');
  await loadItems([r]);
  // [P2-20] Syarat penyerahan (serah setelah lunas per penjamin) untuk tampilan worklist/drawer.
  r.syarat_serah = await cekSyaratSerah(r).catch(() => null);
  // [N2-26] Catatan item tidak/sebagian terlayani (alasan, tindak lanjut, penggantian JKN).
  r.kekosongan = await kekosonganResep(r.id);
  return r;
}

export async function resepByKunjungan(kunjunganId) {
  const rows = await query(`SELECT ${RESEP_COLUMNS} FROM ${RESEP_FROM} WHERE r.kunjungan_id = ? ORDER BY r.waktu_resep DESC`, [kunjunganId]);
  return loadItems(rows);
}

// -----------------------------------------------------------------------------
// TULIS
// -----------------------------------------------------------------------------

/** Dokter menulis resep dari RME. */
export async function createResep(data, user) {
  const out = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(data.kunjungan_id, conn);
    const sistem = await getSetting('sistem');
    const depoDefault = { RJ: sistem.depo_rj_id, IGD: sistem.depo_igd_id, RI: sistem.depo_ri_id }[k.jenis];
    const depoId = data.depo_id ?? depoDefault;
    if (!depoId) throw BadRequest('Depo farmasi belum dipilih (atur default di Pengaturan → Sistem)');
    const depo = await assertDepo(depoId, conn);

    const barangMap = await loadBarang(data.items.map((i) => i.barang_id), conn);

    // CDSS (alergi terstruktur + kelas/reaksi silang, interaksi, duplikasi, dosis maksimum) — lihat
    // modules/cdss & modules/alergi. Ditambah keselamatan obat (formularium RS, PPRA, LASA) — modules/farmasi-klinis.
    const cdss = await cekResep({
      items: data.items,
      kunjunganId: k.id,
      pasien: { id: k.pasien_id, alergi: k.alergi, tanggal_lahir: k.tanggal_lahir },
      beratBadanKg: await beratBadanTerakhir(k.id, conn),
    }, conn);
    const aman = await cekKeselamatanResep({ items: data.items, kunjungan: k, user }, conn);
    cdss.peringatan.push(...aman.peringatan);

    // Peringatan alergi (kontraindikasi) → 409 kecuali dokter sudah mengonfirmasi (force).
    const alergiHit = cdss.peringatan.filter((p) => p.jenis === 'ALERGI' && p.level === 'KONTRAINDIKASI');
    const cocok = [...new Set(alergiHit.flatMap((p) => p.barang))].map((nama) => ({ nama }));
    if (cocok.length && !data.force) {
      throw new AppError(409, 'ALERGI', `Pasien memiliki riwayat alergi "${k.alergi ?? '-'}". Obat berisiko: ${cocok.map((b) => b.nama).join(', ')}`, {
        alergi: k.alergi,
        barang: cocok.map((b) => b.nama).join(', '),
        peringatan: alergiHit,
      });
    }

    // PPRA: antibiotik Reserve (+Watch sesuai kebijakan) tanpa persetujuan Tim PPRA → 409 PPRA.
    const perluPpra = aman.ppra.filter((p) => p.status === 'PERLU');
    if (perluPpra.length) {
      const ket = (p) => (p.permintaan_id ? ' — permintaan sedang menunggu keputusan' : p.ditolak ? ' — permintaan sebelumnya ditolak' : '');
      throw new AppError(409, 'PPRA', `Antibiotik berikut memerlukan persetujuan Tim PPRA: ${perluPpra.map((p) => `${p.nama} (${p.aware})${ket(p)}`).join(', ')}`, { ppra: perluPpra });
    }

    // Hanya KONTRAINDIKASI & pelanggaran formularium (blokir) yang memblokir; dokter boleh melanjutkan
    // dengan alasan (dicatat di cdss_override). Alergi yang sudah dikonfirmasi (force) tidak diblokir ulang.
    const pemblokir = cdss.peringatan.filter((p) => (p.level === 'KONTRAINDIKASI' || p.blokir) && !(p.jenis === 'ALERGI' && data.force));
    if (pemblokir.length && !data.cdss_alasan) {
      throw new AppError(409, 'CDSS', `Resep mengandung kontraindikasi: ${pemblokir.map((p) => p.pesan).join('; ')}`, { peringatan: cdss.peringatan });
    }

    // [Kebijakan KFT] Dosis melebihi batas maksimum CDSS (per kali / per hari / anak per kg) ditahan server —
    // dulu hanya dicegah dialog UI sehingga klien lain/API langsung lolos. Dilanjutkan hanya dengan alasan
    // klinis (≥ 10 karakter) yang dicatat di cdss_override. Racikan tidak dihitung otomatis (telaah apoteker).
    const dosisMaks = (await kebijakan(conn)).cdss_tahan_dosis_maks ? dosisMelebihiMaks(cdss.peringatan) : [];
    if (dosisMaks.length) {
      const alasan = String(data.cdss_alasan ?? '').trim();
      if (!alasan) {
        throw new AppError(
          409,
          'DOSIS_MELEBIHI_MAKS',
          `Dosis melebihi batas maksimum: ${dosisMaks.map((p) => p.pesan).join('; ')}. Sesuaikan dosis, atau tuliskan alasan klinis (minimal ${ALASAN_DOSIS_MIN} karakter) untuk tetap melanjutkan.`,
          { peringatan: cdss.peringatan },
        );
      }
      if (alasan.length < ALASAN_DOSIS_MIN) {
        throw new AppError(422, 'VALIDATION_ERROR', `Alasan klinis melanjutkan dosis di atas batas maksimum minimal ${ALASAN_DOSIS_MIN} karakter`, {
          cdss_alasan: `Alasan klinis minimal ${ALASAN_DOSIS_MIN} karakter`,
        });
      }
    }

    const noResep = await nextDailyNo(conn, 'RSP');
    const jenis = JENIS_RESEP[k.jenis];
    const antreanId = jenis === 'RAWAT_JALAN' ? await buatAntreanFarmasi(conn, { depo, kunjunganId: k.id, pasienId: k.pasien_id }) : null;
    const catatanAlergi = cocok.length ? `[ALERGI DIKONFIRMASI DOKTER: ${cocok.map((b) => b.nama).join(', ')}] ` : '';

    const r = await query(
      `INSERT INTO resep (no_resep, kunjungan_id, pasien_id, dokter_id, depo_id, antrean_id, jenis, status, is_cito, racikan, catatan, waktu_resep, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'DIKIRIM', ?, ?, ?, ?, ?)`,
      [noResep, k.id, k.pasien_id, user.nakesId ?? k.dokter_id ?? null, depo.id, antreanId, jenis, data.is_cito ? 1 : 0, adaRacikan(data.items) ? 1 : 0,
        `${catatanAlergi}${data.catatan ?? ''}`.slice(0, 500) || null, formatDateTime(), user.id],
      conn,
    );
    const pjJenis = await queryOne('SELECT pj.jenis FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.id = ?', [k.id], conn);
    const ppraMap = new Map(aman.ppra.filter((p) => p.permintaan_id).map((p) => [p.barang_id, p.permintaan_id]));
    await insertItems(conn, r.insertId, data.items, barangMap, { penjaminJenis: pjJenis?.jenis ?? 'UMUM', ppra: ppraMap });
    // Permintaan PPRA (darurat/disetujui) dikaitkan ke resep pertama yang memakainya.
    if (ppraMap.size) await query('UPDATE ppra_permintaan SET resep_id = ? WHERE id IN (?) AND resep_id IS NULL', [r.insertId, [...ppraMap.values()]], conn);
    // Catat override CDSS (kontraindikasi/mayor/formularium yang tetap dilanjutkan dokter).
    const dioverride = cdss.peringatan.filter((p) => p.level === 'KONTRAINDIKASI' || p.level === 'MAYOR' || p.blokir);
    if (dioverride.length && (data.cdss_alasan || cocok.length)) {
      await catatOverride(conn, { kunjunganId: k.id, resepId: r.insertId, penggunaId: user.id, peringatan: dioverride, alasan: data.cdss_alasan || 'Alergi dikonfirmasi dokter' });
    }
    return { id: r.insertId, no_resep: noResep, depo_id: depo.id, kunjungan_id: k.id, antrean_id: antreanId, status: 'DIKIRIM', cdss: cdss.peringatan };
  });
  notify(out, 'resep:baru');
  return out;
}

/**
 * Penjualan obat bebas / resep luar (tanpa registrasi kunjungan).
 * Tagihan dibuat langsung per resep (penjamin UMUM).
 */
export async function createPenjualanBebas(data, user) {
  const out = await transaction(async (conn) => {
    const depo = await assertDepo(data.depo_id, conn);
    const barangMap = await loadBarang(data.items.map((i) => i.barang_id), conn);
    // Obat keras, psikotropika & narkotika hanya boleh diserahkan atas resep dokter
    // (UU 17/2023, PMK 3/2015, Permenkes 72/2016) → resep luar wajib mencantumkan dokter penulis.
    const wajibResep = [...barangMap.values()].filter((b) => ['KERAS', 'PSIKOTROPIKA', 'NARKOTIKA'].includes(b.golongan));
    if (wajibResep.length && !data.dokter_luar) {
      throw new AppError(400, 'VALIDATION', `Obat berikut wajib dengan resep dokter: ${wajibResep.map((b) => b.nama).join(', ')}. Isi nama dokter penulis resep luar.`, { dokter_luar: 'Nama dokter penulis resep wajib diisi' });
    }
    const umum = await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND deleted_at IS NULL ORDER BY id LIMIT 1", [], conn);
    if (!umum) throw Conflict('Master penjamin UMUM belum ada');
    if (data.pasien_id) {
      const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [data.pasien_id], conn);
      if (!p) throw BadRequest('Pasien tidak ditemukan');
    }

    const noResep = await nextDailyNo(conn, 'RSP');
    const antreanId = await buatAntreanFarmasi(conn, { depo, kunjunganId: null, pasienId: data.pasien_id ?? null });
    const r = await query(
      `INSERT INTO resep (no_resep, pasien_id, nama_pembeli, dokter_id, depo_id, antrean_id, jenis, status, racikan, catatan, waktu_resep, created_by)
       VALUES (?, ?, ?, NULL, ?, ?, 'BEBAS', 'DIKIRIM', ?, ?, ?, ?)`,
      [noResep, data.pasien_id ?? null, data.nama_pembeli, depo.id, antreanId, adaRacikan(data.items) ? 1 : 0,
        [data.dokter_luar ? `[Resep luar: ${data.dokter_luar}]` : '', data.catatan ?? ''].filter(Boolean).join(' ').slice(0, 500) || null, formatDateTime(), user.id],
      conn,
    );
    await insertItems(conn, r.insertId, data.items, barangMap);
    const noTagihan = await nextDailyNo(conn, 'INV');
    await query('INSERT INTO tagihan (no_tagihan, resep_id, penjamin_id) VALUES (?, ?, ?)', [noTagihan, r.insertId, umum.id], conn);
    return { id: r.insertId, no_resep: noResep, depo_id: depo.id, kunjungan_id: null, antrean_id: antreanId, status: 'DIKIRIM' };
  });
  notify(out, 'resep:baru');
  return out;
}

/** Telaah resep oleh apoteker. */
/** Pengkajian (telaah) resep adalah kewenangan APOTEKER (Permenkes 72/2016); TTK membantu penyiapan & penyerahan. */
export const bolehTelaah = (user) => !user?.nakesId || user.nakesProfesi === 'APOTEKER';

export async function telaah(id, data, user) {
  if (!bolehTelaah(user)) throw Forbidden('Telaah resep hanya dapat dilakukan oleh apoteker (Permenkes 72/2016). Minta apoteker jaga untuk menelaah.');
  const r = await transaction(async (conn) => {
    const r = await lockResep(conn, id);
    if (!['DIKIRIM', 'DITELAAH'].includes(r.status)) throw Conflict(`Resep berstatus ${r.status}, tidak bisa ditelaah`);
    await query(
      "UPDATE resep SET status = 'DITELAAH', telaah = ?, apoteker_id = ?, waktu_telaah = NOW() WHERE id = ?",
      [JSON.stringify({ ...data.telaah, catatan: data.catatan ?? null, oleh: user.nama }), user.nakesId ?? null, id],
      conn,
    );
    // [N2-25] Koreksi penanda racikan oleh apoteker (mis. tablet digerus menjadi puyer) — wajib beralasan.
    if (typeof data.racikan === 'boolean' && data.racikan !== Boolean(r.racikan)) {
      if (!data.racikan_alasan) throw BadRequest('Alasan perubahan penanda racikan wajib diisi');
      await query("UPDATE resep SET racikan = ?, racikan_sumber = 'APOTEKER', racikan_alasan = ? WHERE id = ?", [data.racikan ? 1 : 0, data.racikan_alasan, id], conn);
    }
    // TaskID 6 (Antrean BPJS): akhir tunggu farmasi / mulai layan farmasi membuat obat.
    if (r.kunjungan_id) await catatWaktu(conn, { kunjunganId: r.kunjungan_id, antreanId: r.antrean_id, taskId: 6 });
    return { ...r, status: 'DITELAAH' };
  });
  notify(r);
}

/**
 * Siapkan obat (isi jumlah yang benar-benar diberikan). Task 7 = obat selesai dibuat (task 6 bila telaah dilewati).
 * [N2-26] Item yang diberikan kurang dari jumlah diresepkan wajib disertai catatan `kekosongan`
 * ({ item_id, alasan, tindak_lanjut, ... }) — dicatat di resep_kekosongan dalam transaksi yang sama.
 */
export async function siapkan(id, items, user, kekosongan = []) {
  const r = await transaction(async (conn) => {
    const r = await lockResep(conn, id);
    if (r.status !== 'DITELAAH') throw Conflict(r.status === 'DIKIRIM' ? 'Resep harus ditelaah terlebih dahulu' : `Resep berstatus ${r.status}`);

    const rows = await query('SELECT id, barang_id, qty FROM resep_item WHERE resep_id = ?', [id], conn);
    const input = new Map((items ?? []).map((i) => [i.id, i.qty_diberikan]));
    for (const id2 of input.keys()) if (!rows.some((x) => x.id === id2)) throw BadRequest(`Item ${id2} bukan bagian dari resep ini`);
    const hasil = [];
    for (const row of rows) {
      const q = input.has(row.id) ? r2(input.get(row.id)) : Number(row.qty);
      if (q < 0 || q > Number(row.qty)) throw BadRequest('Jumlah diberikan harus antara 0 dan jumlah yang diresepkan');
      await query('UPDATE resep_item SET qty_diberikan = ? WHERE id = ?', [q, row.id], conn);
      hasil.push({ ...row, qty_diberikan: q });
    }
    await catatKekosongan(conn, { resep: r, items: hasil, catatan: kekosongan, user });
    await query("UPDATE resep SET status = 'DISIAPKAN', waktu_siap = NOW(), apoteker_id = COALESCE(apoteker_id, ?) WHERE id = ?", [user.nakesId ?? null, id], conn);
    // [P2-20] Penjamin dengan aturan "serah setelah lunas": obat ditagihkan sekarang agar bisa dibayar di kasir.
    if (await perluTagihDimuka(conn, r)) await tagihDimuka(conn, r, { tagihResepBebas });
    if (r.kunjungan_id) {
      await catatWaktu(conn, { kunjunganId: r.kunjungan_id, antreanId: r.antrean_id, taskId: 6 }); // idempoten
      await catatWaktu(conn, { kunjunganId: r.kunjungan_id, antreanId: r.antrean_id, taskId: 7 });
    }
    return { ...r, status: 'DISIAPKAN' };
  });
  notify(r);
}

/** Tambah item tagihan untuk resep penjualan bebas (tagihan per resep). */
async function tagihResepBebas(conn, resep, item, nama, qty) {
  const t = await queryOne('SELECT id, status FROM tagihan WHERE resep_id = ? FOR UPDATE', [resep.id], conn);
  if (!t) throw Conflict('Tagihan penjualan bebas tidak ditemukan');
  if (t.status !== 'TERBUKA') throw Conflict('Tagihan sudah difinalkan/dibayar');
  await query(
    `INSERT INTO tagihan_item (tagihan_id, sumber, ref_tipe, ref_id, deskripsi, unit_id, qty, harga, waktu) VALUES (?, 'OBAT', 'resep_item', ?, ?, ?, ?, ?, ?)`,
    [t.id, item.id, `${nama} (${resep.no_resep})`.slice(0, 255), resep.depo_id, qty, item.harga, formatDateTime()],
    conn,
  );
  await recalc(conn, t.id);
}

/**
 * SERAHKAN OBAT — satu transaksi:
 *  1. kunci resep (mencegah penyerahan ganda bila dua petugas klik bersamaan)
 *  2. potong stok FEFO per item (diurutkan per barang → urutan kunci konsisten, cegah deadlock)
 *  3. jika ada yang kurang → batalkan semua & laporkan daftar kekurangannya
 *  4. buat item tagihan OBAT, ubah status, tutup antrean, catat task 7
 */
export async function serahkan(id, diterimaOleh, user, opts = {}) {
  const r = await transaction(async (conn) => {
    const r = await lockResep(conn, id);
    if (r.status !== 'DISIAPKAN') {
      throw Conflict(r.status === 'DISERAHKAN' ? 'Obat untuk resep ini sudah diserahkan' : 'Resep harus disiapkan terlebih dahulu');
    }
    // [P2-20] Obat baru boleh diserahkan setelah tagihan lunas (aturan per penjamin).
    const syarat = await cekSyaratSerah(r, conn);
    if (syarat && !syarat.boleh) throw new AppError(409, 'BELUM_LUNAS', syarat.pesan, { sisa: syarat.sisa });
    const items = await query(
      `SELECT ri.*, b.nama, b.kekuatan FROM resep_item ri JOIN barang b ON b.id = ri.barang_id WHERE ri.resep_id = ? ORDER BY ri.barang_id, ri.id`,
      [id],
      conn,
    );

    const kurang = [];
    for (const it of items) {
      const qty = Number(it.qty_diberikan ?? it.qty);
      if (qty <= 0) continue;
      const res = await keluarFEFO(conn, {
        barangId: it.barang_id,
        unitId: r.depo_id,
        qty,
        jenis: 'KELUAR',
        refTipe: 'RESEP_ITEM',
        refId: it.id,
        keterangan: `Resep ${r.no_resep}`,
        userId: user.id,
      });
      if (res.kurang > 0) kurang.push(`${it.nama} (butuh ${fmtId(qty)}, tersedia ${fmtId(res.tersedia)})`);
    }
    if (kurang.length) throw new AppError(409, 'STOK_KURANG', `Stok tidak cukup: ${kurang.join('; ')}`, { stok: kurang.join('; ') });

    const waktu = formatDateTime();
    for (const it of items) {
      const qty = Number(it.qty_diberikan ?? it.qty);
      if (qty <= 0) continue;
      const nama = `${it.nama}${it.kekuatan ? ` ${it.kekuatan}` : ''}`;
      if (r.tagih_dimuka) {
        // Sudah ditagihkan saat DISIAPKAN (aturan serah setelah lunas) — tidak ditagih ulang.
      } else if (r.kunjungan_id) {
        // [Obat kronis JKN] hanya porsi 7 hari yang ditagih ke kunjungan.
        const qtyTagih = qtyDitagih(it, qty);
        if (qtyTagih > 0) await addItem(conn, { kunjunganId: r.kunjungan_id, sumber: 'OBAT', refTipe: 'resep_item', refId: it.id, deskripsi: `${nama} (${r.no_resep})${it.kronis ? ' [kronis: 7 hari]' : ''}`, unitId: r.depo_id, qty: qtyTagih, harga: it.harga, waktu });
      } else {
        await tagihResepBebas(conn, r, it, nama, qty);
      }
      if (it.qty_diberikan == null) await query('UPDATE resep_item SET qty_diberikan = ? WHERE id = ?', [qty, it.id], conn);
    }

    // Bukti penyerahan (identitas dicocokkan + PIO) disimpan bersama dokumen telaah.
    const penyerahan = JSON.stringify({ identitas_dicek: true, pio: true, pio_catatan: opts.pio_catatan ?? null, oleh: user.nama, waktu });
    await query(
      "UPDATE resep SET status = 'DISERAHKAN', waktu_serah = ?, diterima_oleh = ?, telaah = JSON_SET(COALESCE(telaah, JSON_OBJECT()), '$.penyerahan', CAST(? AS JSON)) WHERE id = ?",
      [waktu, diterimaOleh, penyerahan, id],
      conn,
    );
    await tutupAntrean(conn, r.antrean_id, 'SELESAI');
    if (r.kunjungan_id) await catatWaktu(conn, { kunjunganId: r.kunjungan_id, antreanId: r.antrean_id, taskId: 7 });
    return { ...r, status: 'DISERAHKAN' };
  });
  notify(r);
  emitEvent('resep.diserahkan', { resepId: id, kunjunganId: r.kunjungan_id ?? null });
}

/** Batalkan resep sebelum diserahkan. */
export async function batal(id, alasan, user) {
  const r = await transaction(async (conn) => {
    const r = await lockResep(conn, id);
    if (!AKTIF.includes(r.status)) throw Conflict(`Resep berstatus ${r.status}, tidak bisa dibatalkan`);
    // Dokter (tanpa izin telaah) hanya boleh membatalkan resep yang belum diproses farmasi.
    if (user.bolehBatalTerproses !== true && r.status !== 'DIKIRIM') throw Conflict('Resep sudah diproses farmasi; minta apoteker untuk membatalkan');
    if (r.tagih_dimuka) await batalTagihDimuka(conn, r);
    await query("UPDATE resep SET status = 'BATAL', catatan = ? WHERE id = ?", [`[BATAL] ${alasan}${r.catatan ? ` | ${r.catatan}` : ''}`.slice(0, 500), id], conn);
    // Penjualan bebas punya tagihan sendiri (dibuat saat transaksi). Belum ada obat diserahkan →
    // tagihan kosong ikut dibatalkan agar tidak menggantung sebagai tagihan TERBUKA di kasir.
    if (!r.kunjungan_id) {
      for (const t of await query("SELECT id FROM tagihan WHERE resep_id = ? AND status = 'TERBUKA' AND dibayar = 0", [id], conn)) {
        await batalkanTagihan(conn, t.id, { alasan: `Resep dibatalkan: ${alasan}`, hanyaStatus: ['TERBUKA'], lewatiBilaTerkunci: true });
      }
    }
    await tutupAntrean(conn, r.antrean_id, 'BATAL');
    return { ...r, status: 'BATAL' };
  });
  notify(r);
}

/**
 * RETUR obat setelah diserahkan (mis. pasien pulang, obat tidak jadi dipakai).
 *  - Stok dikembalikan ke batch ASAL (dilacak dari kartu stok RESEP_ITEM),
 *    batch dengan kedaluwarsa terjauh lebih dulu agar FEFO tetap rapi.
 *  - qty_diberikan dikurangi & item tagihan disesuaikan (bukan baris minus),
 *    sehingga tagihan selalu mencerminkan obat yang benar-benar dipakai pasien.
 */
export async function retur(id, items, user) {
  const r = await transaction(async (conn) => {
    const r = await lockResep(conn, id);
    if (r.status !== 'DISERAHKAN') throw Conflict('Retur hanya untuk resep yang sudah diserahkan');

    for (const req of items) {
      const it = await queryOne(
        'SELECT ri.*, b.nama, b.kekuatan FROM resep_item ri JOIN barang b ON b.id = ri.barang_id WHERE ri.id = ? AND ri.resep_id = ? FOR UPDATE',
        [req.id, id],
        conn,
      );
      if (!it) throw BadRequest(`Item ${req.id} bukan bagian dari resep ini`);
      const diberikan = Number(it.qty_diberikan ?? 0);
      const qtyRetur = r2(req.qty);
      if (qtyRetur <= 0 || qtyRetur > diberikan) throw BadRequest(`Jumlah retur ${it.nama} harus antara 0 dan ${diberikan}`);

      // Sisa per batch = keluar − sudah diretur.
      const batches = await query(
        `SELECT m.no_batch, -SUM(CASE WHEN m.jenis = 'KELUAR' THEN m.qty ELSE 0 END) - SUM(CASE WHEN m.jenis = 'RETUR' THEN m.qty ELSE 0 END) AS sisa,
                MAX(s.expired_at) AS expired_at
           FROM stok_mutasi m
           LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
          WHERE m.ref_tipe = 'RESEP_ITEM' AND m.ref_id = ? AND m.barang_id = ? AND m.unit_id = ?
          GROUP BY m.no_batch
         HAVING sisa > 0
          ORDER BY expired_at IS NULL DESC, expired_at DESC`,
        [it.id, it.barang_id, r.depo_id],
        conn,
      );
      let sisa = qtyRetur;
      for (const b of batches) {
        if (sisa <= 0) break;
        const kembali = r2(Math.min(sisa, Number(b.sisa)));
        await masukBatch(conn, {
          barangId: it.barang_id, unitId: r.depo_id, noBatch: b.no_batch, qty: kembali, jenis: 'RETUR',
          refTipe: 'RESEP_ITEM', refId: it.id, keterangan: `Retur resep ${r.no_resep}`, userId: user.id,
        });
        sisa = r2(sisa - kembali);
      }
      if (sisa > 0) throw Conflict(`Data batch keluar untuk ${it.nama} tidak lengkap, retur dibatalkan`);

      const baru = r2(diberikan - qtyRetur);
      await query('UPDATE resep_item SET qty_diberikan = ? WHERE id = ?', [baru, it.id], conn);

      const nama = `${it.nama}${it.kekuatan ? ` ${it.kekuatan}` : ''} (${r.no_resep})`;
      if (r.kunjungan_id) {
        // [Obat kronis JKN] tagihan kunjungan hanya memuat porsi 7 hari.
        const baruTagih = qtyDitagih(it, baru);
        if (baruTagih > 0) await upsertItemByRef(conn, { kunjunganId: r.kunjungan_id, sumber: 'OBAT', refTipe: 'resep_item', refId: it.id, deskripsi: nama, unitId: r.depo_id, qty: baruTagih, harga: it.harga });
        else await removeItemByRef(conn, 'resep_item', it.id);
      } else {
        const t = await queryOne('SELECT id, status FROM tagihan WHERE resep_id = ? FOR UPDATE', [id], conn);
        if (!t || t.status !== 'TERBUKA') throw Conflict('Tagihan penjualan sudah difinalkan/dibayar; retur harus melalui kasir');
        if (baru > 0) await query("UPDATE tagihan_item SET qty = ? WHERE ref_tipe = 'resep_item' AND ref_id = ? AND deleted_at IS NULL", [baru, it.id], conn);
        else await query("UPDATE tagihan_item SET deleted_at = NOW(), ref_tipe = NULL, ref_id = NULL, deskripsi = CONCAT('[RETUR] ', deskripsi) WHERE ref_tipe = 'resep_item' AND ref_id = ? AND deleted_at IS NULL", [it.id], conn);
        await recalc(conn, t.id);
        // Semua obat diretur & belum ada pembayaran → tagihan kosong dibatalkan (sama dengan batal resep),
        // agar tidak menggantung sebagai tagihan TERBUKA Rp 0 di kasir.
        const sisaItem = await queryOne('SELECT COUNT(*) AS n FROM tagihan_item WHERE tagihan_id = ? AND deleted_at IS NULL', [t.id], conn);
        if (!Number(sisaItem.n)) await batalkanTagihan(conn, t.id, { alasan: 'Seluruh obat diretur', hanyaStatus: ['TERBUKA'], lewatiBilaTerkunci: true });
      }
    }
    return r;
  });
  notify(r);
  emitEvent('resep.retur', { resepId: id }); // akuntansi: jurnal pembalik HPP
}
