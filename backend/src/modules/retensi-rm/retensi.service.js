/**
 * RETENSI & PEMUSNAHAN REKAM MEDIS + PEMINJAMAN BERKAS — logika bisnis.
 *
 * Tahap retensi dihitung dari TANGGAL KUNJUNGAN TERAKHIR pasien (Permenkes 24/2022 Ps. 39):
 *   AKTIF        : terakhir + masa_aktif  > hari ini
 *   INAKTIF      : sudah lewat masa aktif, belum lewat (aktif + inaktif)
 *   JATUH_TEMPO  : terakhir + (aktif + inaktif) ≤ hari ini → boleh diusulkan musnah
 * Aturan per media dapat diubah RS, tetapi total ELEKTRONIK tidak boleh < 25 tahun
 * dan total KERTAS tidak boleh < 5 tahun (PMK 269/2008 Ps. 8).
 *
 * Dikecualikan dari pemusnahan ("dilestarikan"): pasien di daftar pelestarian
 * (kasus hukum, penelitian, nilai guna khusus, permintaan pasien) yang masih
 * berlaku; opsional pasien meninggal & pasien rahasia (diatur per media); pasien
 * yang sudah dimusnahkan / sedang berada di usulan lain.
 *
 * Alur usulan: DRAFT → DIAJUKAN → DISETUJUI → DILAKSANAKAN  (DITOLAK / BATAL)
 *   - persetujuan berjenjang (core/hierarki: bukan pembuat usulan),
 *   - setiap item DIVALIDASI ULANG saat diajukan & dilaksanakan (mis. pasien
 *     datang lagi setelah usulan dibuat → item DIKELUARKAN otomatis),
 *   - pelaksanaan menerbitkan berita acara + daftar pertelaan ber-hash SHA-256.
 *
 * RME TIDAK DIHAPUS FISIK dari tabel klinis: penghapusan baris akan memutus FK,
 * rantai hash audit_log (bukti integritas) dan statistik historis. SIMRS mencatat
 * status DIMUSNAHKAN (rm_arsip_status) + berita acara; eksekusi teknis
 * (penghapusan/anonimisasi di basis data & cadangan) mengikuti berita acara tsb.
 * Dokumen penting (identitas/ringkasan masuk-keluar, resume/ringkasan pulang,
 * persetujuan tindakan, laporan operasi, identifikasi bayi lahir, surat kematian)
 * DILESTARIKAN dan dicatat per item.
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { canonicalJson } from '../../core/audit.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { likeParam } from '../../core/http.js';

// =============================================================================
// FUNGSI MURNI (diuji di tests/retensi-rm.test.js)
// =============================================================================

/** Tambah n tahun ke tanggal YYYY-MM-DD; 29 Feb → 28 Feb pada tahun non-kabisat. */
export function tambahTahun(tgl, n) {
  const [y, m, d] = String(tgl).slice(0, 10).split('-').map(Number);
  const ty = y + n;
  const maxHari = new Date(Date.UTC(ty, m, 0)).getUTCDate();
  const p = (x) => String(x).padStart(2, '0');
  return `${ty}-${p(m)}-${p(Math.min(d, maxHari))}`;
}

/** Tahap retensi satu RM / berkas. */
export function hitungTahap(terakhir, aturan, hariIni = formatDate()) {
  const aktif = Number(aturan.masa_aktif_tahun);
  const total = aktif + Number(aturan.masa_inaktif_tahun);
  const tanggal_inaktif = tambahTahun(terakhir, aktif);
  const tanggal_musnah = tambahTahun(terakhir, total);
  const tahap = hariIni < tanggal_inaktif ? 'AKTIF' : hariIni < tanggal_musnah ? 'INAKTIF' : 'JATUH_TEMPO';
  return { tahap, tanggal_inaktif, tanggal_musnah };
}

/** Batas minimal total masa simpan per media. */
export const MIN_TOTAL = { ELEKTRONIK: 25, KERTAS: 5 };

/** Validasi aturan retensi; kembalikan pesan galat atau null. */
export function validasiAturan(media, { masa_aktif_tahun, masa_inaktif_tahun }) {
  const total = Number(masa_aktif_tahun) + Number(masa_inaktif_tahun);
  if (!MIN_TOTAL[media]) return 'Media tidak dikenal';
  if (Number(masa_aktif_tahun) < 1) return 'Masa aktif minimal 1 tahun';
  if (total < MIN_TOTAL[media]) {
    return media === 'ELEKTRONIK'
      ? `Total masa simpan RME minimal 25 tahun sejak kunjungan terakhir (Permenkes 24/2022 Ps. 39) — saat ini ${total} tahun`
      : `Total masa simpan berkas kertas minimal 5 tahun (PMK 269/2008 Ps. 8) — saat ini ${total} tahun`;
  }
  return null;
}

export const LABEL_PELESTARIAN = {
  KASUS_HUKUM: 'Kasus hukum / sengketa medis',
  PENELITIAN_PENDIDIKAN: 'Penelitian / pendidikan',
  NILAI_GUNA_KHUSUS: 'Nilai guna khusus',
  PERMINTAAN_PASIEN: 'Permintaan pasien / keluarga',
  LAINNYA: 'Lainnya',
};

/**
 * Alasan RM dikecualikan dari pemusnahan, atau null bila boleh dimusnahkan.
 * @param {{ is_meninggal?:number|boolean, is_rahasia?:number|boolean }} pasien
 * @param {{ alasan:string, sampai?:string|null }|null} pelestarian
 */
export function alasanDikecualikan({ pasien, pelestarian, aturan, hariIni = formatDate(), sudahDimusnahkan = false, dalamUsulanLain = false, sedangDipinjam = false }) {
  if (sudahDimusnahkan) return 'Sudah dimusnahkan';
  if (pelestarian && (!pelestarian.sampai || String(pelestarian.sampai).slice(0, 10) >= hariIni)) {
    return `Dilestarikan: ${LABEL_PELESTARIAN[pelestarian.alasan] ?? pelestarian.alasan}`;
  }
  if (aturan.kecualikan_meninggal && Number(pasien.is_meninggal)) return 'Pasien meninggal (dikecualikan oleh aturan RS)';
  if (aturan.kecualikan_rahasia && Number(pasien.is_rahasia)) return 'Pasien rahasia/VIP (dikecualikan oleh aturan RS)';
  if (dalamUsulanLain) return 'Sedang berada di usulan pemusnahan lain';
  if (sedangDipinjam) return 'Berkas sedang dipinjam';
  return null;
}

/** Status usulan & transisinya. */
export const TRANSISI = {
  DRAFT: ['DIAJUKAN', 'BATAL'],
  DIAJUKAN: ['DISETUJUI', 'DITOLAK'],
  DISETUJUI: ['DILAKSANAKAN', 'BATAL'],
  DITOLAK: [],
  DILAKSANAKAN: [],
  BATAL: [],
};
export function assertTransisi(dari, ke) {
  if (!(TRANSISI[dari] ?? []).includes(ke)) throw Conflict(`Usulan berstatus ${dari} tidak bisa diubah menjadi ${ke}`);
}

/** Metode yang sah per media. */
export const METODE = { ELEKTRONIK: ['PENANDAAN_ELEKTRONIK'], KERTAS: ['PENCACAHAN', 'PEMBAKARAN', 'PENGHANCURAN_KIMIA'] };

/** Daftar dokumen penting yang dilestarikan (dari jumlah dokumen pasien). */
export function daftarDilestarikan({ resume = 0, consent = 0, operasi = 0, lahir = 0, kematian = 0 } = {}) {
  const out = ['Identitas pasien / ringkasan masuk-keluar'];
  if (resume) out.push(`Ringkasan pulang / resume medis (${resume})`);
  if (consent) out.push(`Persetujuan tindakan kedokteran (${consent})`);
  if (operasi) out.push(`Laporan operasi (${operasi})`);
  if (lahir) out.push(`Identifikasi / keterangan bayi lahir (${lahir})`);
  if (kematian) out.push(`Keterangan kematian (${kematian})`);
  return out;
}

/** Hash berita acara: SHA-256 atas JSON kanonik isi berita acara + daftar pertelaan. */
export function hashBeritaAcara(header, items) {
  const isi = {
    ...header,
    items: items.map((i) => ({ berkas_id: i.berkas_id ?? null, nama: i.nama, no_rm: i.no_rm, status: i.status, tanggal_terakhir: String(i.tanggal_terakhir).slice(0, 10) })),
  };
  return crypto.createHash('sha256').update(canonicalJson(isi), 'utf8').digest('hex');
}

/** Hari keterlambatan pengembalian berkas (0 bila belum lewat jatuh tempo). */
export function hariTerlambat(jatuhTempo, kembali = null, hariIni = formatDate()) {
  const akhir = kembali ? String(kembali).slice(0, 10) : hariIni;
  const ms = Date.parse(`${akhir}T00:00:00Z`) - Date.parse(`${String(jatuhTempo).slice(0, 10)}T00:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

// =============================================================================
// ATURAN & PELESTARIAN
// =============================================================================

export const listAturan = () => query('SELECT * FROM rm_retensi_aturan ORDER BY media');

export async function getAturan(media, conn) {
  const a = await queryOne('SELECT * FROM rm_retensi_aturan WHERE media = ?', [media], conn);
  if (!a) throw NotFound(`Aturan retensi ${media}`);
  return a;
}

export async function simpanAturan(media, b, userId) {
  const galat = validasiAturan(media, b);
  if (galat) throw BadRequest(galat);
  await getAturan(media);
  await query(
    `UPDATE rm_retensi_aturan SET masa_aktif_tahun = ?, masa_inaktif_tahun = ?, pelestarian_tahun = ?, kecualikan_meninggal = ?, kecualikan_rahasia = ?,
            dasar_hukum = ?, keterangan = ?, updated_by = ? WHERE media = ?`,
    [b.masa_aktif_tahun, b.masa_inaktif_tahun, b.pelestarian_tahun ?? 0, b.kecualikan_meninggal ? 1 : 0, b.kecualikan_rahasia ? 1 : 0, b.dasar_hukum ?? null, b.keterangan ?? null, userId, media],
  );
  return getAturan(media);
}

export const listPelestarian = () =>
  query(
    `SELECT pl.*, p.no_rm, p.nama, u.nama AS dibuat_oleh FROM rm_pelestarian pl JOIN pasien p ON p.id = pl.pasien_id
       LEFT JOIN pengguna u ON u.id = pl.created_by ORDER BY pl.created_at DESC LIMIT 500`,
  );

export async function tambahPelestarian(b, userId) {
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id]);
  if (!p) throw NotFound('Pasien');
  await query(
    `INSERT INTO rm_pelestarian (pasien_id, alasan, keterangan, sampai, created_by) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE alasan = VALUES(alasan), keterangan = VALUES(keterangan), sampai = VALUES(sampai), created_by = VALUES(created_by)`,
    [b.pasien_id, b.alasan, b.keterangan ?? null, b.sampai ?? null, userId],
  );
  return queryOne('SELECT * FROM rm_pelestarian WHERE pasien_id = ?', [b.pasien_id]);
}

// =============================================================================
// DAFTAR JATUH TEMPO
// =============================================================================

/** Subquery tanggal kunjungan terakhir & jumlah kunjungan per pasien. */
const TERAKHIR_SQL = `(SELECT pasien_id, DATE(MAX(waktu_daftar)) AS terakhir, COUNT(*) AS jumlah_kunjungan FROM kunjungan WHERE status <> 'BATAL' GROUP BY pasien_id)`;
const USULAN_AKTIF_SQL = `SELECT 1 FROM rm_pemusnahan_item i JOIN rm_pemusnahan u ON u.id = i.pemusnahan_id
  WHERE u.status IN ('DRAFT','DIAJUKAN','DISETUJUI') AND i.status = 'USUL'`;

/**
 * Kandidat per media. ELEKTRONIK: per pasien. KERTAS: per berkas fisik.
 * @param {{ media:'ELEKTRONIK'|'KERTAS', tahap:'INAKTIF'|'JATUH_TEMPO', q?:string, ids?:number[], kecualiUsulanId?:number, hariIni?:string, limit?:number, offset?:number, conn?:any }} o
 * ids → filter pasien_id (ELEKTRONIK) / berkas_id (KERTAS), tanpa filter pengecualian (dinilai di JS).
 */
export async function kandidat({ media, tahap = 'JATUH_TEMPO', q, ids, kecualiUsulanId = 0, hariIni = formatDate(), limit = 50, offset = 0, conn }) {
  const aturan = await getAturan(media, conn);
  const total = Number(aturan.masa_aktif_tahun) + Number(aturan.masa_inaktif_tahun);
  const batasMusnah = tambahTahun(hariIni, -total);
  const batasInaktif = tambahTahun(hariIni, -Number(aturan.masa_aktif_tahun));
  const terakhirExpr = media === 'KERTAS' ? 'COALESCE(b.tanggal_terakhir, x.terakhir, DATE(p.created_at))' : 'COALESCE(x.terakhir, DATE(p.created_at))';
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (ids?.length) {
    where.push(media === 'KERTAS' ? 'b.id IN (?)' : 'p.id IN (?)');
    params.push(ids);
  } else {
    // Tanpa ids: hanya yang belum dimusnahkan. Dengan ids: tetap dimuat agar alasannya terbaca.
    where.push(media === 'KERTAS' ? "b.status <> 'DIMUSNAHKAN'" : 'a.pasien_id IS NULL');
    if (tahap === 'JATUH_TEMPO') {
      where.push(`${terakhirExpr} <= ?`);
      params.push(batasMusnah);
    } else {
      where.push(`${terakhirExpr} <= ? AND ${terakhirExpr} > ?`);
      params.push(batasInaktif, batasMusnah);
      if (media === 'KERTAS') where.push("b.status = 'AKTIF'");
    }
    // Pengecualian di SQL agar paginasi akurat (logika sama dengan alasanDikecualikan).
    where.push('(pl.id IS NULL OR (pl.sampai IS NOT NULL AND pl.sampai < ?))');
    params.push(hariIni);
    if (aturan.kecualikan_meninggal) where.push('p.is_meninggal = 0');
    if (aturan.kecualikan_rahasia) where.push('p.is_rahasia = 0');
    if (tahap === 'JATUH_TEMPO') {
      where.push(`NOT EXISTS (${USULAN_AKTIF_SQL} AND i.pasien_id = p.id AND u.id <> ? ${media === 'KERTAS' ? 'AND i.berkas_id = b.id' : ''})`);
      params.push(kecualiUsulanId);
      if (media === 'KERTAS') where.push('b.sedang_dipinjam = 0');
    }
  }
  if (q) {
    where.push('(p.no_rm LIKE ? OR p.nama LIKE ?)');
    params.push(likeParam(q), likeParam(q));
  }
  const from = `${media === 'KERTAS' ? 'rm_berkas b JOIN pasien p ON p.id = b.pasien_id' : 'pasien p'}
    LEFT JOIN ${TERAKHIR_SQL} x ON x.pasien_id = p.id
    LEFT JOIN rm_pelestarian pl ON pl.pasien_id = p.id
    LEFT JOIN rm_arsip_status a ON a.pasien_id = p.id`;
  const cols = `p.id AS pasien_id, p.no_rm, p.nama, p.is_meninggal, p.is_rahasia, ${terakhirExpr} AS terakhir, COALESCE(x.jumlah_kunjungan, 0) AS jumlah_kunjungan,
    pl.alasan AS pel_alasan, pl.sampai AS pel_sampai, (a.pasien_id IS NOT NULL) AS sudah_musnah,
    EXISTS (${USULAN_AKTIF_SQL} AND i.pasien_id = p.id AND u.id <> ${Number(kecualiUsulanId) || 0} ${media === 'KERTAS' ? 'AND i.berkas_id = b.id' : ''}) AS dalam_usulan
    ${media === 'KERTAS' ? ', b.id AS berkas_id, b.volume, b.lokasi, b.status AS berkas_status, b.sedang_dipinjam' : ', NULL AS berkas_id'}`;
  const [rows, cnt] = await Promise.all([
    query(`SELECT ${cols} FROM ${from} WHERE ${where.join(' AND ')} ORDER BY terakhir ASC, p.no_rm LIMIT ? OFFSET ?`, [...params, limit, offset], conn),
    queryOne(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where.join(' AND ')}`, params, conn),
  ]);
  return {
    aturan,
    total: Number(cnt.n),
    rows: rows.map((r) => {
      const t = hitungTahap(r.terakhir, aturan, hariIni);
      const alasan = alasanDikecualikan({
        pasien: r,
        pelestarian: r.pel_alasan ? { alasan: r.pel_alasan, sampai: r.pel_sampai } : null,
        aturan,
        hariIni,
        sudahDimusnahkan: Boolean(Number(r.sudah_musnah)) || r.berkas_status === 'DIMUSNAHKAN',
        dalamUsulanLain: Boolean(Number(r.dalam_usulan)),
        sedangDipinjam: Boolean(Number(r.sedang_dipinjam ?? 0)),
      });
      return { ...r, ...t, dikecualikan: alasan };
    }),
  };
}

/** Jumlah dokumen penting per pasien → daftar yang dilestarikan. */
async function dokumenDilestarikan(conn, pasienId) {
  const r = await queryOne(
    `SELECT (SELECT COUNT(*) FROM kunjungan WHERE pasien_id = ? AND jenis = 'RI' AND status = 'SELESAI') AS resume,
            (SELECT COUNT(*) FROM consent WHERE pasien_id = ?) AS consent,
            (SELECT COUNT(*) FROM laporan_operasi lo JOIN jadwal_operasi jo ON jo.id = lo.jadwal_id WHERE jo.pasien_id = ?) AS operasi,
            (SELECT COUNT(*) FROM surat WHERE pasien_id = ? AND jenis = 'KET_LAHIR' AND deleted_at IS NULL) AS lahir,
            (SELECT COUNT(*) FROM surat WHERE pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL) AS kematian`,
    [pasienId, pasienId, pasienId, pasienId, pasienId],
    conn,
  );
  return daftarDilestarikan(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])));
}

// =============================================================================
// USULAN PEMUSNAHAN
// =============================================================================

export async function listUsulan({ status } = {}) {
  const where = status ? 'WHERE u.status IN (?)' : '';
  return query(
    `SELECT u.*, b.nama AS dibuat_nama, d.nama AS diputus_nama, l.nama AS dilaksanakan_nama,
            (SELECT COUNT(*) FROM rm_pemusnahan_item i WHERE i.pemusnahan_id = u.id AND i.status <> 'DIKELUARKAN') AS jumlah_item
       FROM rm_pemusnahan u JOIN pengguna b ON b.id = u.dibuat_by LEFT JOIN pengguna d ON d.id = u.diputus_by LEFT JOIN pengguna l ON l.id = u.dilaksanakan_by
       ${where} ORDER BY u.created_at DESC LIMIT 200`,
    status ? [String(status).split(',')] : [],
  );
}

export async function getUsulan(id, conn) {
  const u = await queryOne(
    `SELECT u.*, b.nama AS dibuat_nama, d.nama AS diputus_nama, l.nama AS dilaksanakan_nama
       FROM rm_pemusnahan u JOIN pengguna b ON b.id = u.dibuat_by LEFT JOIN pengguna d ON d.id = u.diputus_by LEFT JOIN pengguna l ON l.id = u.dilaksanakan_by
      WHERE u.id = ?`,
    [id],
    conn,
  );
  if (!u) throw NotFound('Usulan pemusnahan');
  u.items = await query(
    `SELECT i.*, b.volume, b.lokasi FROM rm_pemusnahan_item i LEFT JOIN rm_berkas b ON b.id = i.berkas_id
      WHERE i.pemusnahan_id = ? ORDER BY i.status = 'DIKELUARKAN', i.tanggal_terakhir, i.no_rm`,
    [id],
    conn,
  );
  u.aturan = await getAturan(u.media, conn);
  return u;
}

/** Buat usulan DRAFT dari id terpilih (atau semua kandidat, maks 500). */
export async function buatUsulan({ media, ids, semua, catatan }, user) {
  return transaction(async (conn) => {
    let pilih;
    if (semua) {
      pilih = (await kandidat({ media, tahap: 'JATUH_TEMPO', limit: 500, conn })).rows;
    } else {
      if (!ids?.length) throw BadRequest('Pilih minimal satu rekam medis');
      pilih = (await kandidat({ media, ids, limit: 500, conn })).rows;
      const tidakLayak = pilih.filter((r) => r.tahap !== 'JATUH_TEMPO' || r.dikecualikan);
      if (pilih.length !== new Set(ids).size) throw BadRequest('Sebagian data tidak ditemukan');
      if (tidakLayak.length) {
        throw BadRequest(`${tidakLayak.length} RM belum boleh dimusnahkan: ${tidakLayak.slice(0, 5).map((r) => `${r.no_rm} (${r.dikecualikan ?? `tahap ${r.tahap}`})`).join('; ')}`);
      }
    }
    pilih = pilih.filter((r) => r.tahap === 'JATUH_TEMPO' && !r.dikecualikan);
    if (!pilih.length) throw BadRequest('Tidak ada rekam medis yang jatuh tempo pemusnahan');
    const no = await nextDailyNo(conn, 'UPM');
    const r = await query('INSERT INTO rm_pemusnahan (no_usulan, media, catatan, dibuat_by) VALUES (?, ?, ?, ?)', [no, media, catatan ?? null, user.id], conn);
    for (const k of pilih) {
      await query(
        `INSERT INTO rm_pemusnahan_item (pemusnahan_id, pasien_id, berkas_id, no_rm, nama, tanggal_terakhir, jumlah_kunjungan, dokumen_dilestarikan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [r.insertId, k.pasien_id, k.berkas_id ?? null, k.no_rm, k.nama, k.terakhir, k.jumlah_kunjungan, JSON.stringify(await dokumenDilestarikan(conn, k.pasien_id))],
        conn,
      );
    }
    return r.insertId;
  });
}

export async function keluarkanItem(itemId, alasan) {
  const r = await query(
    `UPDATE rm_pemusnahan_item i JOIN rm_pemusnahan u ON u.id = i.pemusnahan_id
        SET i.status = 'DIKELUARKAN', i.alasan_keluar = ? WHERE i.id = ? AND u.status = 'DRAFT' AND i.status = 'USUL'`,
    [alasan, itemId],
  );
  if (!r.affectedRows) throw Conflict('Item hanya bisa dikeluarkan dari usulan berstatus DRAFT');
}

/**
 * Validasi ulang item USUL (dipanggil saat ajukan & laksanakan): pasien yang
 * berkunjung lagi / dilestarikan / dipinjam sejak usulan dibuat → DIKELUARKAN.
 * @returns {Promise<number>} jumlah item yang tetap layak
 */
async function validasiUlang(conn, u) {
  const items = await query("SELECT * FROM rm_pemusnahan_item WHERE pemusnahan_id = ? AND status = 'USUL' FOR UPDATE", [u.id], conn);
  if (!items.length) return 0;
  const ids = items.map((i) => (u.media === 'KERTAS' ? i.berkas_id : i.pasien_id));
  const now = (await kandidat({ media: u.media, ids, kecualiUsulanId: u.id, limit: 1000, conn })).rows;
  const byKey = new Map(now.map((r) => [u.media === 'KERTAS' ? r.berkas_id : r.pasien_id, r]));
  let layak = 0;
  for (const i of items) {
    const r = byKey.get(u.media === 'KERTAS' ? i.berkas_id : i.pasien_id);
    const alasan = !r ? 'Data tidak ditemukan' : r.dikecualikan ?? (r.tahap !== 'JATUH_TEMPO' ? `Belum jatuh tempo (kunjungan terakhir ${String(r.terakhir).slice(0, 10)})` : null);
    if (alasan) await query("UPDATE rm_pemusnahan_item SET status = 'DIKELUARKAN', alasan_keluar = ? WHERE id = ?", [alasan.slice(0, 255), i.id], conn);
    else layak += 1;
  }
  return layak;
}

export async function ajukan(id) {
  return transaction(async (conn) => {
    const u = await queryOne('SELECT * FROM rm_pemusnahan WHERE id = ? FOR UPDATE', [id], conn);
    if (!u) throw NotFound('Usulan pemusnahan');
    assertTransisi(u.status, 'DIAJUKAN');
    const layak = await validasiUlang(conn, u);
    if (!layak) throw Conflict('Tidak ada item yang layak dimusnahkan pada usulan ini');
    await query("UPDATE rm_pemusnahan SET status = 'DIAJUKAN', diajukan_at = NOW() WHERE id = ?", [id], conn);
    return layak;
  });
}

export async function putuskan(id, { setuju, alasan }, user) {
  return transaction(async (conn) => {
    const u = await queryOne('SELECT * FROM rm_pemusnahan WHERE id = ? FOR UPDATE', [id], conn);
    if (!u) throw NotFound('Usulan pemusnahan');
    assertTransisi(u.status, setuju ? 'DISETUJUI' : 'DITOLAK');
    await query('UPDATE rm_pemusnahan SET status = ?, diputus_by = ?, diputus_at = NOW(), alasan_tolak = ? WHERE id = ?', [setuju ? 'DISETUJUI' : 'DITOLAK', user.id, setuju ? null : alasan, id], conn);
  });
}

export async function batalkan(id) {
  return transaction(async (conn) => {
    const u = await queryOne('SELECT status FROM rm_pemusnahan WHERE id = ? FOR UPDATE', [id], conn);
    if (!u) throw NotFound('Usulan pemusnahan');
    assertTransisi(u.status, 'BATAL');
    await query("UPDATE rm_pemusnahan SET status = 'BATAL' WHERE id = ?", [id], conn);
  });
}

/** Header berita acara yang ikut di-hash (urutan kunci tidak berpengaruh — JSON kanonik). */
const headerBA = (u) => ({
  no_usulan: u.no_usulan,
  media: u.media,
  metode: u.metode,
  lokasi: u.lokasi,
  saksi: u.saksi,
  tim: typeof u.tim === 'string' ? JSON.parse(u.tim) : u.tim,
  diputus_by: u.diputus_by,
  dilaksanakan_at: String(u.dilaksanakan_at).slice(0, 19),
});

export async function laksanakan(id, b, user) {
  return transaction(async (conn) => {
    const u = await queryOne('SELECT * FROM rm_pemusnahan WHERE id = ? FOR UPDATE', [id], conn);
    if (!u) throw NotFound('Usulan pemusnahan');
    assertTransisi(u.status, 'DILAKSANAKAN');
    if (!METODE[u.media].includes(b.metode)) throw BadRequest(`Metode ${b.metode} tidak sesuai untuk media ${u.media}`);
    const layak = await validasiUlang(conn, u);
    if (!layak) throw Conflict('Semua item tidak lagi layak dimusnahkan — usulan tidak dapat dilaksanakan');
    const waktu = formatDateTime();
    const items = await query("SELECT * FROM rm_pemusnahan_item WHERE pemusnahan_id = ? AND status = 'USUL'", [id], conn);
    for (const i of items) {
      if (u.media === 'ELEKTRONIK') {
        await query('INSERT INTO rm_arsip_status (pasien_id, status, pemusnahan_id, waktu) VALUES (?, ?, ?, ?)', [i.pasien_id, 'DIMUSNAHKAN', id, waktu], conn);
      } else {
        const r = await query("UPDATE rm_berkas SET status = 'DIMUSNAHKAN' WHERE id = ? AND sedang_dipinjam = 0 AND status <> 'DIMUSNAHKAN'", [i.berkas_id], conn);
        if (!r.affectedRows) throw Conflict(`Berkas ${i.no_rm} tidak dapat dimusnahkan (sedang dipinjam / sudah musnah)`);
      }
    }
    await query("UPDATE rm_pemusnahan_item SET status = 'DIMUSNAHKAN' WHERE pemusnahan_id = ? AND status = 'USUL'", [id], conn);
    await query(
      "UPDATE rm_pemusnahan SET status = 'DILAKSANAKAN', metode = ?, lokasi = ?, saksi = ?, tim = ?, dilaksanakan_by = ?, dilaksanakan_at = ?, jumlah_musnah = ? WHERE id = ?",
      [b.metode, b.lokasi, b.saksi ?? null, JSON.stringify(b.tim), user.id, waktu, items.length, id],
      conn,
    );
    const fresh = await queryOne('SELECT * FROM rm_pemusnahan WHERE id = ?', [id], conn);
    const semua = await query('SELECT * FROM rm_pemusnahan_item WHERE pemusnahan_id = ? ORDER BY id', [id], conn);
    const hash = hashBeritaAcara(headerBA(fresh), semua);
    await query('UPDATE rm_pemusnahan SET hash_berita_acara = ? WHERE id = ?', [hash, id], conn);
    return { jumlah_musnah: items.length, hash };
  });
}

/** Periksa keutuhan berita acara (hash tersimpan vs hash dihitung ulang). */
export async function verifikasiBeritaAcara(id) {
  const u = await queryOne('SELECT * FROM rm_pemusnahan WHERE id = ?', [id]);
  if (!u) throw NotFound('Usulan pemusnahan');
  if (u.status !== 'DILAKSANAKAN') throw Conflict('Berita acara hanya ada untuk usulan yang sudah dilaksanakan');
  const items = await query('SELECT * FROM rm_pemusnahan_item WHERE pemusnahan_id = ? ORDER BY id', [id]);
  const hitung = hashBeritaAcara(headerBA(u), items);
  return { utuh: hitung === u.hash_berita_acara, hash_tersimpan: u.hash_berita_acara, hash_dihitung: hitung };
}

// =============================================================================
// BERKAS FISIK & PEMINJAMAN (TRACER)
// =============================================================================

export async function listBerkas({ q, status, limit = 100 }) {
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (status) {
    where.push('b.status = ?');
    params.push(status);
  }
  if (q) {
    where.push('(p.no_rm LIKE ? OR p.nama LIKE ? OR b.lokasi LIKE ?)');
    params.push(likeParam(q), likeParam(q), likeParam(q));
  }
  return query(
    `SELECT b.*, p.no_rm, p.nama, pj.peminjam_nama, pj.jatuh_tempo, pj.id AS peminjaman_id
       FROM rm_berkas b JOIN pasien p ON p.id = b.pasien_id
       LEFT JOIN rm_peminjaman pj ON pj.berkas_id = b.id AND pj.status = 'DIPINJAM'
      WHERE ${where.join(' AND ')} ORDER BY p.no_rm, b.volume LIMIT ?`,
    [...params, limit],
  );
}

export async function simpanBerkas(b) {
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id]);
  if (!p) throw NotFound('Pasien');
  if (await queryOne('SELECT pasien_id FROM rm_arsip_status WHERE pasien_id = ?', [b.pasien_id])) throw Conflict('Rekam medis pasien ini sudah dimusnahkan');
  const vol = b.volume ?? Number((await queryOne('SELECT COALESCE(MAX(volume), 0) + 1 AS v FROM rm_berkas WHERE pasien_id = ?', [b.pasien_id])).v);
  try {
    const r = await query('INSERT INTO rm_berkas (pasien_id, volume, lokasi, tanggal_terakhir, catatan) VALUES (?, ?, ?, ?, ?)', [b.pasien_id, vol, b.lokasi ?? null, b.tanggal_terakhir ?? null, b.catatan ?? null]);
    return r.insertId;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw Conflict(`Berkas volume ${vol} untuk pasien ini sudah terdaftar`);
    throw err;
  }
}

export async function ubahBerkas(id, b) {
  const cols = ['lokasi', 'tanggal_terakhir', 'catatan'].filter((c) => b[c] !== undefined);
  if (!cols.length) return;
  const r = await query(`UPDATE rm_berkas SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND status <> 'DIMUSNAHKAN'`, [...cols.map((c) => b[c]), id]);
  if (!r.affectedRows) throw NotFound('Berkas aktif');
}

/** Pindahkan berkas yang sudah melewati masa aktif ke penyimpanan inaktif. */
export async function inaktifkan(ids, lokasi) {
  const { rows } = await kandidat({ media: 'KERTAS', ids, limit: 1000 });
  const layak = rows.filter((r) => r.berkas_status === 'AKTIF' && r.tahap !== 'AKTIF' && !Number(r.sedang_dipinjam));
  if (!layak.length) throw BadRequest('Tidak ada berkas yang sudah melewati masa aktif (atau berkas sedang dipinjam)');
  await query(`UPDATE rm_berkas SET status = 'INAKTIF'${lokasi ? ', lokasi = ?' : ''} WHERE id IN (?)`, lokasi ? [lokasi, layak.map((r) => r.berkas_id)] : [layak.map((r) => r.berkas_id)]);
  return { dipindah: layak.length, dilewati: ids.length - layak.length };
}

export async function listPeminjaman({ status, terlambat, q }) {
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('pj.status = ?');
    params.push(status);
  }
  if (terlambat) where.push("pj.status = 'DIPINJAM' AND pj.jatuh_tempo < CURDATE()");
  if (q) {
    where.push('(p.no_rm LIKE ? OR p.nama LIKE ? OR pj.peminjam_nama LIKE ? OR pj.no_pinjam LIKE ?)');
    params.push(likeParam(q), likeParam(q), likeParam(q), likeParam(q));
  }
  const rows = await query(
    `SELECT pj.*, b.volume, b.lokasi, p.no_rm, p.nama, p.id AS pasien_id, un.nama AS unit_nama
       FROM rm_peminjaman pj JOIN rm_berkas b ON b.id = pj.berkas_id JOIN pasien p ON p.id = b.pasien_id LEFT JOIN unit un ON un.id = pj.unit_id
      WHERE ${where.join(' AND ')} ORDER BY pj.status = 'KEMBALI', pj.jatuh_tempo, pj.waktu_pinjam DESC LIMIT 300`,
    params,
  );
  return rows.map((r) => ({ ...r, hari_terlambat: hariTerlambat(r.jatuh_tempo, r.waktu_kembali) }));
}

export async function getPeminjaman(id) {
  const r = await queryOne(
    `SELECT pj.*, b.volume, b.lokasi, p.no_rm, p.nama, p.tanggal_lahir, p.jenis_kelamin, un.nama AS unit_nama, pt.nama AS petugas_nama
       FROM rm_peminjaman pj JOIN rm_berkas b ON b.id = pj.berkas_id JOIN pasien p ON p.id = b.pasien_id
       LEFT JOIN unit un ON un.id = pj.unit_id LEFT JOIN pengguna pt ON pt.id = pj.petugas_pinjam_id
      WHERE pj.id = ?`,
    [id],
  );
  if (!r) throw NotFound('Peminjaman berkas');
  return { ...r, hari_terlambat: hariTerlambat(r.jatuh_tempo, r.waktu_kembali) };
}

export async function pinjam(b, user) {
  return transaction(async (conn) => {
    let berkasId = b.berkas_id;
    if (!berkasId) {
      // Pasien tanpa register berkas → berkas volume 1 dibuat otomatis (tracer pertama).
      const ada = await queryOne("SELECT id FROM rm_berkas WHERE pasien_id = ? AND status <> 'DIMUSNAHKAN' ORDER BY volume DESC LIMIT 1", [b.pasien_id], conn);
      if (ada) berkasId = ada.id;
      else {
        const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id], conn);
        if (!p) throw NotFound('Pasien');
        // INSERT IGNORE: dua peminjaman bersamaan untuk pasien yang sama tidak gagal 500 karena UNIQUE (pasien, volume);
        // bila volume 1 ternyata sudah dimusnahkan, pengecekan status di bawah yang menolak.
        await query('INSERT IGNORE INTO rm_berkas (pasien_id, volume) VALUES (?, 1)', [b.pasien_id], conn);
        // FOR UPDATE = baca terkini (bukan snapshot transaksi) agar baris yang baru di-commit transaksi lain terlihat.
        berkasId = (await queryOne('SELECT id FROM rm_berkas WHERE pasien_id = ? AND volume = 1 FOR UPDATE', [b.pasien_id], conn)).id;
      }
    }
    const berkas = await queryOne('SELECT * FROM rm_berkas WHERE id = ? FOR UPDATE', [berkasId], conn);
    if (!berkas) throw NotFound('Berkas');
    if (berkas.status === 'DIMUSNAHKAN') throw Conflict('Berkas sudah dimusnahkan');
    if (berkas.sedang_dipinjam) throw Conflict('Berkas sedang dipinjam dan belum dikembalikan');
    // Diperiksa setelah status berkas (berkas yang masih dipinjam lebih penting diberitahukan); galat per kolom.
    if (b.jatuh_tempo < formatDate()) throw new AppError(422, 'VALIDATION_ERROR', 'Jatuh tempo tidak boleh sebelum hari ini', { jatuh_tempo: 'Jatuh tempo tidak boleh sebelum hari ini' });
    const no = await nextDailyNo(conn, 'PJM');
    const r = await query(
      `INSERT INTO rm_peminjaman (no_pinjam, berkas_id, peminjam_nama, peminjam_pengguna_id, unit_id, keperluan, keterangan, waktu_pinjam, jatuh_tempo, petugas_pinjam_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?)`,
      [no, berkasId, b.peminjam_nama, b.peminjam_pengguna_id ?? null, b.unit_id ?? null, b.keperluan, b.keterangan ?? null, b.jatuh_tempo, user.id],
      conn,
    );
    await query('UPDATE rm_berkas SET sedang_dipinjam = 1 WHERE id = ?', [berkasId], conn);
    return r.insertId;
  });
}

export async function kembalikan(id, kondisi, user) {
  return transaction(async (conn) => {
    const pj = await queryOne('SELECT * FROM rm_peminjaman WHERE id = ? FOR UPDATE', [id], conn);
    if (!pj) throw NotFound('Peminjaman berkas');
    if (pj.status !== 'DIPINJAM') throw Conflict('Berkas sudah dikembalikan');
    await query("UPDATE rm_peminjaman SET status = 'KEMBALI', waktu_kembali = NOW(), kondisi_kembali = ?, petugas_kembali_id = ? WHERE id = ?", [kondisi ?? null, user.id, id], conn);
    await query('UPDATE rm_berkas SET sedang_dipinjam = 0 WHERE id = ?', [pj.berkas_id], conn);
  });
}

export async function ringkasan() {
  const [r] = await query(
    `SELECT (SELECT COUNT(*) FROM rm_peminjaman WHERE status = 'DIPINJAM') AS dipinjam,
            (SELECT COUNT(*) FROM rm_peminjaman WHERE status = 'DIPINJAM' AND jatuh_tempo < CURDATE()) AS terlambat,
            (SELECT COUNT(*) FROM rm_berkas WHERE status = 'INAKTIF') AS berkas_inaktif,
            (SELECT COUNT(*) FROM rm_pemusnahan WHERE status IN ('DIAJUKAN')) AS menunggu_persetujuan,
            (SELECT COUNT(*) FROM rm_arsip_status) AS rme_dimusnahkan,
            (SELECT COUNT(*) FROM rm_pelestarian) AS dilestarikan`,
  );
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)]));
}
