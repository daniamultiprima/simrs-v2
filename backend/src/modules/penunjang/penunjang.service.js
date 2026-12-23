/**
 * LOGIKA BISNIS PENUNJANG — Laboratorium & Radiologi.
 *
 * Alur order (mengikuti konsep FHIR ServiceRequest → DiagnosticReport):
 *
 *   DIMINTA ──terima──▶ DITERIMA ──sampel (lab)──▶ SAMPEL_DIAMBIL ──hasil──▶ DIPROSES ──validasi──▶ SELESAI
 *      └──────────────────────────── batal (sebelum SELESAI) ─────────────────────────────▶ BATAL
 *
 * Lab / PA / mikrobiologi: hasil MANUAL baru boleh diisi setelah sampel/spesimen dicatat (sampel.js);
 * radiologi & endoskopi langsung DITERIMA → hasil. Hasil dari alat (HL7/LIS) tidak ditahan.
 *
 * Penagihan dibuat saat order DITERIMA (bukan saat diminta) agar order yang
 * dibatalkan sebelum dikerjakan tidak ikut tertagih.
 */
import { emitEvent } from '../../core/events.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { addItem, removeItemByRef } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { angkaMesinKeIndonesia, parseAngkaKlinis } from '../../core/standar/uang.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { emitTo } from '../../realtime/socket.js';
import { onCommit } from '../../core/events.js';
import { attachHasilKhusus } from './hasil-lanjut.service.js';
import { siapkanAcsnTx } from '../satusehat/imaging.acsn.js';
import { assertSampelTercatat } from './sampel.js';

/**
 * Peta jenis order → jenis unit, kategori layanan, prefix nomor, room socket,
 * sumber tagihan, & apakah ada tahap pengambilan sampel.
 *
 * Catatan desain (lihat migrasi 130):
 *  - PA & MIKRO ditagihkan sebagai sumber 'LAB', ENDOSKOPI sebagai 'TINDAKAN',
 *    agar pemetaan akun pendapatan di modul akuntansi tetap berlaku.
 *  - Room socket memakai pola yang diizinkan server (lab:/radiologi:) dengan
 *    id unit masing-masing, jadi notifikasi tetap terpisah per unit.
 */
export const JENIS = {
  LAB: { unit: 'LAB', kategori: 'LAB', prefix: 'LAB', room: 'lab', sumber: 'LAB', sampel: true, label: 'laboratorium' },
  RADIOLOGI: { unit: 'RADIOLOGI', kategori: 'RADIOLOGI', prefix: 'RAD', room: 'radiologi', sumber: 'RADIOLOGI', sampel: false, label: 'radiologi' },
  PA: { unit: 'PA', kategori: 'PA', prefix: 'PA', room: 'lab', sumber: 'LAB', sampel: true, label: 'patologi anatomi' },
  MIKRO: { unit: 'MIKRO', kategori: 'MIKRO', prefix: 'MIK', room: 'lab', sumber: 'LAB', sampel: true, label: 'mikrobiologi' },
  ENDOSKOPI: { unit: 'ENDOSKOPI', kategori: 'ENDOSKOPI', prefix: 'END', room: 'radiologi', sumber: 'TINDAKAN', sampel: false, label: 'endoskopi' },
};

export const JENIS_ORDER = Object.keys(JENIS);

/** Status yang masih bisa menerima input hasil. */
const BISA_INPUT_HASIL = ['DITERIMA', 'SAMPEL_DIAMBIL', 'DIPROSES'];

// -----------------------------------------------------------------------------
// FLAG HASIL LAB
// -----------------------------------------------------------------------------

/** Teks nilai rujukan untuk dicetak (desimal koma, format Indonesia), mis. "12 - 17,5" / "< 200" / "Negatif". */
export function teksRujukan(p) {
  if (p.tipe_hasil !== 'ANGKA') return p.rujukan_teks ?? null;
  const fmt = (n) => String(Number(n)).replace('.', ',');
  if (p.rujukan_min != null && p.rujukan_max != null) return `${fmt(p.rujukan_min)} - ${fmt(p.rujukan_max)}`;
  if (p.rujukan_max != null) return `< ${fmt(p.rujukan_max)}`;
  if (p.rujukan_min != null) return `> ${fmt(p.rujukan_min)}`;
  return p.rujukan_teks ?? null;
}

/**
 * Hitung flag hasil:
 *   ANGKA : HH/LL jika melewati batas kritis, H/L jika di luar rujukan, N jika normal
 *   TEKS  : A (abnormal) jika berbeda dari rujukan_teks (tidak peka huruf besar/kecil)
 */
/**
 * Nilai angka hasil lab: format Indonesia ("12,5", "150.000", "1.250,5"; "4.5" & "0.015" tetap desimal),
 * boleh diawali pembanding batas deteksi alat ("<0,5", ">1000", "≤ 5"). null bila bukan angka.
 * Bentuk ambigu "1.025"/"10.500" ditafsirkan dengan acuan rentang rujukan/kritis parameter `p`
 * (berat jenis urine → 1,025; leukosit 4.000–11.000/µL → 10500) — lihat standar/uang parseAngkaKlinis.
 */
export function angkaHasil(nilai, p = null) {
  return parseAngkaKlinis(nilai, p ? [p.rujukan_min, p.rujukan_max, p.kritis_min, p.kritis_max] : []);
}

/**
 * Validasi isian manual hasil berparameter ANGKA (QA3): teks bebas ("abc") dulu tersimpan sebagai flag "*"
 * dan nilai negatif ("-3" leukosit) ikut dihitung KRITIS. Nilai negatif tetap boleh untuk parameter yang
 * rentang rujukan/kritisnya memang negatif (mis. Base Excess). Hasil alat (HL7/LIS) tidak melewati cek ini.
 * @returns {string|null} pesan galat
 */
export function cekNilaiAngka(p, nilai) {
  if (p.tipe_hasil !== 'ANGKA') return null;
  const n = angkaHasil(nilai, p);
  if (n === null) return `Hasil ${p.nama} harus berupa angka (mis. 12,5 atau <0,5)`;
  const bolehNegatif = [p.rujukan_min, p.kritis_min].some((v) => v != null && Number(v) < 0);
  if (n < 0 && !bolehNegatif) return `Hasil ${p.nama} tidak boleh negatif`;
  return null;
}

export function hitungFlag(p, nilai) {
  const raw = String(nilai ?? '').trim();
  if (p.tipe_hasil === 'ANGKA') {
    // Format angka Indonesia: "12,5" (desimal koma), "150.000" (titik ribuan), "1.250,5"; "4.5" tetap desimal.
    const n = angkaHasil(raw, p);
    if (n === null) return 'A';
    if (p.kritis_min != null && n < Number(p.kritis_min)) return 'LL';
    if (p.kritis_max != null && n > Number(p.kritis_max)) return 'HH';
    if (p.rujukan_min != null && n < Number(p.rujukan_min)) return 'L';
    if (p.rujukan_max != null && n > Number(p.rujukan_max)) return 'H';
    return 'N';
  }
  if (p.rujukan_teks && raw.toLowerCase() !== String(p.rujukan_teks).trim().toLowerCase()) return 'A';
  return 'N';
}

// -----------------------------------------------------------------------------
// BACA DATA
// -----------------------------------------------------------------------------

const ORDER_COLUMNS = `o.*, k.no_registrasi, k.jenis AS kunjungan_jenis, k.pasien_id, k.status AS kunjungan_status,
  p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
  ua.nama AS unit_asal_nama, ut.nama AS unit_tujuan_nama, pj.nama AS penjamin_nama,
  ${NAMA_NAKES_SQL('dp')} AS dokter_pengirim_nama, ${NAMA_NAKES_SQL('vl')} AS validator_nama, vl.profesi AS validator_profesi,
  (SELECT pg.nama FROM pengguna pg WHERE pg.id = o.kritis_lapor_oleh) AS kritis_pelapor_nama,
  (SELECT COUNT(*) FROM order_penunjang_item oi JOIN hasil_lab h ON h.order_item_id = oi.id
    WHERE oi.order_id = o.id AND oi.status <> 'BATAL' AND h.flag IN ('LL','HH')) AS jumlah_kritis,
  (SELECT COUNT(*) FROM order_penunjang_item oi WHERE oi.order_id = o.id AND oi.status <> 'BATAL') AS jumlah_item,
  (SELECT GROUP_CONCAT(l.nama ORDER BY l.nama SEPARATOR ', ') FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
    WHERE oi.order_id = o.id AND oi.status <> 'BATAL') AS ringkasan_item`;

const ORDER_FROM = `order_penunjang o
  JOIN kunjungan k ON k.id = o.kunjungan_id
  JOIN pasien p ON p.id = k.pasien_id
  JOIN unit ua ON ua.id = k.unit_id
  JOIN unit ut ON ut.id = o.unit_tujuan_id
  JOIN penjamin pj ON pj.id = k.penjamin_id
  LEFT JOIN nakes dp ON dp.id = o.dokter_pengirim_id
  LEFT JOIN nakes vl ON vl.id = o.validator_id`;

/** Daftar kerja (worklist) unit penunjang. CITO selalu di atas. */
export async function listOrders(q) {
  const paging = parsePaging(q, { defaultSort: 'o.waktu_order', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];

  if (q.jenis) {
    where.push('o.jenis = ?');
    params.push(q.jenis);
  }
  if (q.unit_id) {
    where.push('o.unit_tujuan_id = ?');
    params.push(Number(q.unit_id));
  }
  // KEAMANAN: pengguna terbatas unit hanya melihat order ke unitnya atau dari unitnya.
  if (Array.isArray(q.unitIdsScope) && q.unitIdsScope.length) {
    where.push('(o.unit_tujuan_id IN (?) OR k.unit_id IN (?))');
    params.push(q.unitIdsScope, q.unitIdsScope);
  }
  const statusList = q.status ? String(q.status).split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (statusList.length) {
    // (status="," dulu menghasilkan "IN ()" → galat SQL 500)
    where.push('o.status IN (?)');
    params.push(statusList);
  }
  if (q.tanggal) {
    // Rentang waktu (bukan DATE(kolom)) agar index waktu_order tetap terpakai.
    where.push('o.waktu_order >= ? AND o.waktu_order < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(q.tanggal, q.tanggal);
  }
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR o.no_order LIKE ? OR k.no_registrasi LIKE ?)');
    const like = likeParam(paging.search);
    params.push(like, like, like, like);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT ${ORDER_COLUMNS} FROM ${ORDER_FROM} ${whereSql}
        ORDER BY (o.prioritas = 'CITO' AND o.status NOT IN ('SELESAI','BATAL')) DESC, o.waktu_order DESC
        LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM ${ORDER_FROM} ${whereSql}`, params),
  ]);
  return { rows, meta: pageMeta(paging, count.total) };
}

/**
 * Muat detail lengkap beberapa order sekaligus (item, parameter lab, hasil,
 * lampiran) dengan jumlah query tetap — tidak N+1.
 */
async function loadDetails(orders) {
  if (!orders.length) return orders;
  const ids = orders.map((o) => o.id);

  const items = await query(
    `SELECT oi.*, l.kode AS layanan_kode, l.nama AS layanan_nama
       FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
      WHERE oi.order_id IN (?) ORDER BY oi.id`,
    [ids],
  );
  const itemIds = items.map((i) => i.id);
  const layananIds = [...new Set(items.map((i) => i.layanan_id))];

  const [params, hasil, lampiran] = await Promise.all([
    layananIds.length
      ? query('SELECT * FROM lab_parameter WHERE layanan_id IN (?) AND aktif = 1 ORDER BY urutan, id', [layananIds])
      : [],
    itemIds.length ? query('SELECT * FROM hasil_lab WHERE order_item_id IN (?)', [itemIds]) : [],
    query(
      `SELECT id, entitas_id AS order_id, nama_asli, mime, ukuran, keterangan, created_at
         FROM lampiran WHERE entitas = 'order_penunjang' AND entitas_id IN (?) AND deleted_at IS NULL ORDER BY id`,
      [ids],
    ),
  ]);

  const hasilByKey = new Map(hasil.map((h) => [`${h.order_item_id}:${h.parameter_id}`, h]));
  for (const it of items) {
    it.parameter = params
      .filter((p) => p.layanan_id === it.layanan_id)
      .map((p) => {
        const h = hasilByKey.get(`${it.id}:${p.id}`);
        return {
          id: p.id,
          kode: p.kode,
          nama: p.nama,
          satuan: h?.satuan ?? p.satuan,
          tipe_hasil: p.tipe_hasil,
          rujukan_min: p.rujukan_min,
          rujukan_max: p.rujukan_max,
          rujukan_teks: p.rujukan_teks,
          kritis_min: p.kritis_min,
          kritis_max: p.kritis_max,
          nilai_rujukan: h?.nilai_rujukan ?? teksRujukan(p),
          hasil: h ? { id: h.id, nilai: h.nilai, flag: h.flag, catatan: h.catatan, updated_at: h.updated_at } : null,
        };
      });
  }
  // Hasil khusus PA / Mikrobiologi / Endoskopi (dimuat sekali untuk semua item).
  await attachHasilKhusus(items);
  for (const o of orders) {
    o.items = items.filter((i) => i.order_id === o.id);
    // Accession number (ACSN, DICOM 0008,0050) per item radiologi untuk PACS/MWL/SATUSEHAT —
    // dibuat saat order (imaging.acsn.js). Jenis lain tidak memakai accession number.
    for (const it of o.items) it.accession = it.acsn ?? null;
    o.lampiran = lampiran.filter((l) => l.order_id === o.id);
  }
  return orders;
}

export async function getOrder(id) {
  const order = await queryOne(`SELECT ${ORDER_COLUMNS} FROM ${ORDER_FROM} WHERE o.id = ?`, [id]);
  if (!order) throw NotFound('Order penunjang');
  await loadDetails([order]);
  return order;
}

export async function ordersByKunjungan(kunjunganId, jenis) {
  const params = [kunjunganId];
  let extra = '';
  if (jenis) {
    extra = ' AND o.jenis = ?';
    params.push(jenis);
  }
  const orders = await query(`SELECT ${ORDER_COLUMNS} FROM ${ORDER_FROM} WHERE o.kunjungan_id = ?${extra} ORDER BY o.waktu_order DESC`, params);
  return loadDetails(orders);
}

/** Jenis order (untuk cek izin di router sebelum memproses). */
export async function getOrderJenis(id) {
  const row = await queryOne('SELECT jenis FROM order_penunjang WHERE id = ?', [id]);
  if (!row) throw NotFound('Order penunjang');
  return row.jenis;
}

// -----------------------------------------------------------------------------
// TULIS DATA
// -----------------------------------------------------------------------------

/** Kunci order (FOR UPDATE) + cek keberadaan. */
async function lockOrder(conn, id) {
  const o = await queryOne('SELECT * FROM order_penunjang WHERE id = ? FOR UPDATE', [id], conn);
  if (!o) throw NotFound('Order penunjang');
  return o;
}

/**
 * Buat order di dalam transaksi yang sudah ada (dipakai juga oleh paket & MCU).
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {object} data  sama dengan body POST /order
 * @param {object} user  req.user
 * @param {{ paketPenerapanId?: number|null, ditagih?: boolean }} [opts]
 *        ditagih=false → item sudah termasuk harga paket, tidak ditagih per item
 */
export async function createOrderTx(conn, data, user, { paketPenerapanId = null, ditagih = true } = {}) {
  const cfg = JENIS[data.jenis];
  if (!cfg) throw BadRequest('Jenis order tidak dikenal');
  const k = await assertKunjunganAktif(data.kunjungan_id, conn);

  const unit = await queryOne('SELECT id, jenis, aktif FROM unit WHERE id = ? AND deleted_at IS NULL', [data.unit_tujuan_id], conn);
  if (!unit || !unit.aktif) throw BadRequest('Unit tujuan tidak ditemukan / tidak aktif');
  if (unit.jenis !== cfg.unit) throw BadRequest(`Unit tujuan bukan unit ${cfg.label}`);

  const ids = [...new Set(data.items)];
  const layanan = await query('SELECT id, nama, kategori, aktif FROM layanan WHERE id IN (?) AND deleted_at IS NULL', [ids], conn);
  if (layanan.length !== ids.length) throw BadRequest('Ada pemeriksaan yang tidak ditemukan');
  const salah = layanan.filter((l) => l.kategori !== cfg.kategori || !l.aktif);
  if (salah.length) throw BadRequest(`Pemeriksaan tidak sesuai jenis order / tidak aktif: ${salah.map((l) => l.nama).join(', ')}`);

  const noOrder = await nextDailyNo(conn, cfg.prefix);
  const r = await query(
    `INSERT INTO order_penunjang (no_order, kunjungan_id, jenis, unit_tujuan_id, dokter_pengirim_id, prioritas, diagnosa_klinis, catatan,
                                  paket_penerapan_id, waktu_order, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [noOrder, k.id, data.jenis, unit.id, data.dokter_pengirim_id ?? user.nakesId ?? k.dokter_id ?? null, data.prioritas ?? 'RUTIN',
      data.diagnosa_klinis ?? null, data.catatan ?? null, paketPenerapanId, formatDateTime(), user.id],
    conn,
  );
  const tanggal = formatDate();
  for (const id of ids) {
    const { tarif } = await getTarif(id, k.kelas_id, tanggal, conn);
    await query('INSERT INTO order_penunjang_item (order_id, layanan_id, tarif, ditagih) VALUES (?, ?, ?, ?)', [r.insertId, id, tarif, ditagih ? 1 : 0], conn);
  }
  // Radiologi: ACSN unik ≤ 16 karakter per item + baris pemantauan ImagingStudy (N1-04) — dibuat
  // saat order agar ServiceRequest & Modality Worklist memakai nomor yang sama sejak awal.
  if (data.jenis === 'RADIOLOGI') await siapkanAcsnTx(conn, r.insertId);
  const result = { id: r.insertId, no_order: noOrder, unitId: unit.id, kunjunganId: k.id };
  // Notifikasi realtime baru dikirim setelah transaksi commit.
  onCommit(conn, () => {
    emitTo(`${cfg.room}:${result.unitId}`, 'order:baru', { id: result.id, no_order: result.no_order, prioritas: data.prioritas ?? 'RUTIN', jenis: data.jenis });
    emitTo(`kunjungan:${result.kunjunganId}`, 'order:update', { id: result.id });
  });
  return result;
}

/** Buat order baru dari ruang pemeriksaan (RME). */
export async function createOrder(data, user) {
  return transaction((conn) => createOrderTx(conn, data, user));
}

/** Terima order: buat tindakan + item tagihan untuk setiap pemeriksaan. */
export async function terimaOrder(id, user) {
  const info = await transaction(async (conn) => {
    const o = await lockOrder(conn, id);
    if (o.status !== 'DIMINTA') throw Conflict(`Order sudah berstatus ${o.status}`);
    const k = await assertKunjunganAktif(o.kunjungan_id, conn);
    const cfg = JENIS[o.jenis];
    const waktu = formatDateTime();

    const items = await query(
      `SELECT oi.id, oi.layanan_id, oi.tarif, oi.ditagih, l.nama FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
        WHERE oi.order_id = ? AND oi.status = 'DIMINTA' AND oi.tindakan_id IS NULL`,
      [id],
      conn,
    );
    for (const it of items) {
      // Item yang sudah termasuk harga paket tetap dicatat sebagai tindakan
      // (rekam medis lengkap) tetapi bertarif 0 & tidak menambah tagihan.
      const tarif = it.ditagih ? it.tarif : 0;
      const t = await query(
        `INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, catatan, paket_penerapan_id, created_by)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [k.id, it.layanan_id, o.unit_tujuan_id, waktu, tarif, `Order ${o.no_order}${it.ditagih ? '' : ' (termasuk paket)'}`, o.paket_penerapan_id ?? null, user.id],
        conn,
      );
      await query('UPDATE order_penunjang_item SET tindakan_id = ? WHERE id = ?', [t.insertId, it.id], conn);
      if (!it.ditagih) continue;
      await addItem(conn, {
        kunjunganId: k.id,
        sumber: cfg.sumber,
        refTipe: 'tindakan',
        refId: t.insertId,
        deskripsi: `${it.nama} (${o.no_order})`,
        unitId: o.unit_tujuan_id,
        qty: 1,
        harga: it.tarif,
        waktu,
      });
    }
    await query("UPDATE order_penunjang SET status = 'DITERIMA' WHERE id = ?", [id], conn);
    return o;
  });
  emitTo(`kunjungan:${info.kunjungan_id}`, 'order:update', { id });
  // Pendengar: ACSN + ServiceRequest radiologi ke SATUSEHAT (satusehat/imaging), ORM^O01 ke LIS/RIS (hl7).
  emitEvent('penunjang.diterima', { orderId: Number(id), kunjunganId: info.kunjungan_id, jenis: info.jenis });
}

/** Catat waktu pengambilan sampel (khusus lab). */
export async function sampelOrder(id) {
  const o = await transaction(async (conn) => {
    const o = await lockOrder(conn, id);
    if (!JENIS[o.jenis]?.sampel) throw BadRequest('Pengambilan sampel hanya untuk order lab / patologi anatomi / mikrobiologi');
    if (o.status !== 'DITERIMA') throw Conflict(`Order harus berstatus DITERIMA (sekarang ${o.status})`);
    await query("UPDATE order_penunjang SET status = 'SAMPEL_DIAMBIL', waktu_sampel = NOW() WHERE id = ?", [id], conn);
    return o;
  });
  emitTo(`kunjungan:${o.kunjungan_id}`, 'order:update', { id });
}

/** Batalkan order. Jika sudah diterima, tindakan & tagihannya ikut dibatalkan. */
export async function batalOrder(id, alasan) {
  const o = await transaction((conn) => batalOrderTx(conn, id, alasan));
  emitTo(`${JENIS[o.jenis].room}:${o.unit_tujuan_id}`, 'order:update', { id });
  emitTo(`kunjungan:${o.kunjungan_id}`, 'order:update', { id });
  // Pendengar: ORM^O01 pembatalan (ORC-1 CA) ke LIS/RIS (hl7), status pemantauan imaging.
  emitEvent('penunjang.batal', { orderId: Number(id), kunjunganId: o.kunjungan_id, jenis: o.jenis, statusSebelum: o.status });
}

/** Inti pembatalan order di dalam transaksi luar (dipakai juga pembatalan paket). */
export async function batalOrderTx(conn, id, alasan) {
  {
    const o = await lockOrder(conn, id);
    if (o.status === 'SELESAI' || o.status === 'BATAL') throw Conflict(`Order sudah ${o.status}, tidak bisa dibatalkan`);

    const items = await query('SELECT id, tindakan_id FROM order_penunjang_item WHERE order_id = ?', [id], conn);
    for (const it of items) {
      if (!it.tindakan_id) continue;
      await removeItemByRef(conn, 'tindakan', it.tindakan_id);
      await query('UPDATE tindakan SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [it.tindakan_id], conn);
    }
    await query("UPDATE order_penunjang_item SET status = 'BATAL' WHERE order_id = ?", [id], conn);
    const catatan = `[BATAL] ${alasan}${o.catatan ? ` | ${o.catatan}` : ''}`.slice(0, 500);
    await query("UPDATE order_penunjang SET status = 'BATAL', catatan = ? WHERE id = ?", [catatan, id], conn);
    return o;
  }
}

/**
 * Simpan / perbarui hasil lab per parameter. Flag dihitung di server
 * (sumber kebenaran), nilai rujukan & satuan di-snapshot agar hasil lama
 * tetap benar walau master parameter diubah kemudian.
 * @param {{ ketat?: boolean, manual?: boolean }} [opts] ketat=true untuk isian manual petugas (angka wajib valid — cekNilaiAngka);
 *        manual=true → wajib sampel sudah dicatat (sampel.js). Hasil alat (HL7/ASTM/LIS) memanggil tanpa keduanya.
 * @returns {{ kritis: {parameter:string, nilai:string, flag:string}[] }}
 */
export async function simpanHasilLab(id, hasil, user, { ketat = false, manual = false } = {}) {
  const out = await transaction(async (conn) => {
    const o = await lockOrder(conn, id);
    if (o.jenis !== 'LAB') throw BadRequest('Order ini bukan order laboratorium');
    if (!BISA_INPUT_HASIL.includes(o.status)) {
      throw Conflict(o.status === 'DIMINTA' ? 'Terima order terlebih dahulu sebelum input hasil' : `Order sudah ${o.status}, hasil terkunci`);
    }
    if (manual) assertSampelTercatat(o);

    const items = await query("SELECT id, layanan_id FROM order_penunjang_item WHERE order_id = ? AND status <> 'BATAL'", [id], conn);
    const itemMap = new Map(items.map((i) => [i.id, i]));
    const paramIds = [...new Set(hasil.map((h) => h.parameter_id))];
    const params = await query('SELECT * FROM lab_parameter WHERE id IN (?)', [paramIds], conn);
    const paramMap = new Map(params.map((p) => [p.id, p]));
    // Hasil tersimpan sebelumnya — untuk mendeteksi nilai kritis BARU setelah pelaporan kritis tercatat.
    const lama = items.length
      ? new Map((await query('SELECT order_item_id, parameter_id, nilai, flag FROM hasil_lab WHERE order_item_id IN (?)', [items.map((i) => i.id)], conn)).map((h) => [`${h.order_item_id}:${h.parameter_id}`, h]))
      : new Map();
    let kritisBaru = false;

    const kritis = [];
    for (const h of hasil) {
      const item = itemMap.get(h.order_item_id);
      const p = paramMap.get(h.parameter_id);
      if (!item) throw BadRequest(`Item order ${h.order_item_id} bukan bagian dari order ini`);
      if (!p || p.layanan_id !== item.layanan_id) throw BadRequest(`Parameter ${h.parameter_id} tidak sesuai pemeriksaannya`);

      // Hasil ALAT (HL7/ASTM/LIS, bukan isian manual): titik = desimal ("1.025", "<0.5") → tulisan Indonesia
      // ("1,025") agar flag, cetak & SATUSEHAT tidak membacanya sebagai ribuan (1.025 → 1025).
      const nilai = !ketat && !manual && p.tipe_hasil === 'ANGKA' ? angkaMesinKeIndonesia(h.nilai) : String(h.nilai).trim();
      if (nilai === '') {
        // Nilai dikosongkan → hapus hasil parameter tersebut.
        await query('DELETE FROM hasil_lab WHERE order_item_id = ? AND parameter_id = ?', [item.id, p.id], conn);
        continue;
      }
      if (ketat) {
        const salah = cekNilaiAngka(p, nilai);
        if (salah) throw BadRequest(salah);
      }
      const flag = hitungFlag(p, nilai);
      if (flag === 'HH' || flag === 'LL') {
        kritis.push({ parameter: p.nama, nilai, flag });
        const sebelum = lama.get(`${item.id}:${p.id}`);
        if (!sebelum || sebelum.nilai !== nilai || !['HH', 'LL'].includes(sebelum.flag)) kritisBaru = true;
      }
      await query(
        `INSERT INTO hasil_lab (order_item_id, parameter_id, nilai, satuan, nilai_rujukan, flag, catatan, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), satuan = VALUES(satuan), nilai_rujukan = VALUES(nilai_rujukan),
                                 flag = VALUES(flag), catatan = VALUES(catatan)`,
        [item.id, p.id, nilai, p.satuan, teksRujukan(p), flag, h.catatan ?? null, user.id],
        conn,
      );
    }
    // SKP 2: nilai kritis baru/berubah setelah pelaporan tercatat wajib dilaporkan ulang sebelum validasi
    // (jejak pelaporan sebelumnya tetap ada di audit log).
    if (kritisBaru && o.kritis_lapor_at) {
      await query(
        `UPDATE order_penunjang SET kritis_lapor_at = NULL, kritis_lapor_oleh = NULL, kritis_penerima = NULL, kritis_media = NULL,
                kritis_baca_ulang = 0, kritis_catatan = NULL WHERE id = ?`,
        [id],
        conn,
      );
    }
    if (o.status !== 'DIPROSES') await query("UPDATE order_penunjang SET status = 'DIPROSES' WHERE id = ?", [id], conn);
    return { o, kritis, laporUlang: kritisBaru && Boolean(o.kritis_lapor_at) };
  });

  if (out.kritis.length) {
    emitTo(`kunjungan:${out.o.kunjungan_id}`, 'hasil:kritis', { order_id: id, no_order: out.o.no_order, kritis: out.kritis });
  }
  emitTo(`kunjungan:${out.o.kunjungan_id}`, 'order:update', { id });
  return { kritis: out.kritis };
}

/**
 * Simpan hasil berbentuk teks (expertise radiologi / lab tanpa parameter).
 * @param {{ manual?: boolean }} [opts] manual=true (isian petugas) → order bersampel wajib sudah dicatat sampelnya.
 */
export async function simpanHasilTeks(id, items, { manual = false } = {}) {
  const o = await transaction(async (conn) => {
    const o = await lockOrder(conn, id);
    if (!BISA_INPUT_HASIL.includes(o.status)) {
      throw Conflict(o.status === 'DIMINTA' ? 'Terima order terlebih dahulu sebelum input hasil' : `Order sudah ${o.status}, hasil terkunci`);
    }
    if (manual) assertSampelTercatat(o);
    for (const it of items) {
      const r = await query(
        "UPDATE order_penunjang_item SET hasil_teks = ?, kesan = ? WHERE id = ? AND order_id = ? AND status <> 'BATAL'",
        [it.hasil_teks ?? null, it.kesan ?? null, it.order_item_id, id],
        conn,
      );
      if (!r.affectedRows) throw BadRequest(`Item order ${it.order_item_id} bukan bagian dari order ini`);
    }
    if (o.status !== 'DIPROSES') await query("UPDATE order_penunjang SET status = 'DIPROSES' WHERE id = ?", [id], conn);
    return o;
  });
  emitTo(`kunjungan:${o.kunjungan_id}`, 'order:update', { id });
}

/** Validasi hasil oleh dokter PK / radiolog → order SELESAI. */
/**
 * Expertise radiologi (PMK 24/2020), diagnosis patologi anatomi, dan laporan endoskopi adalah
 * kewenangan DOKTER — radiografer/analis boleh mengerjakan & mengisi draf, tetapi validasi (yang
 * dicetak sebagai tanda tangan "Dokter Spesialis …") wajib oleh akun dokter.
 */
export const VALIDASI_KHUSUS_DOKTER = ['RADIOLOGI', 'PA', 'ENDOSKOPI'];
export const bolehValidasiJenis = (jenis, user) =>
  !VALIDASI_KHUSUS_DOKTER.includes(jenis) || !user?.nakesId || String(user.nakesProfesi ?? '').startsWith('DOKTER');

export async function validasiOrder(id, user) {
  const o = await transaction(async (conn) => {
    const o = await lockOrder(conn, id);
    if (!bolehValidasiJenis(o.jenis, user)) {
      throw Forbidden(`Hasil ${JENIS[o.jenis]?.label ?? o.jenis} hanya dapat divalidasi oleh dokter (ekspertise). Simpan hasil sebagai draf lalu minta dokter memvalidasi.`);
    }
    if (o.status === 'SELESAI') throw Conflict('Order sudah divalidasi');
    if (!BISA_INPUT_HASIL.includes(o.status)) throw Conflict(`Order berstatus ${o.status}, tidak bisa divalidasi`);

    // Setiap item aktif harus punya hasil (parameter lab ATAU teks hasil).
    const kosong = await query(
      `SELECT l.nama FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
        WHERE oi.order_id = ? AND oi.status <> 'BATAL'
          AND NOT EXISTS (SELECT 1 FROM hasil_lab h WHERE h.order_item_id = oi.id)
          AND (oi.hasil_teks IS NULL OR TRIM(oi.hasil_teks) = '')`,
      [id],
      conn,
    );
    if (kosong.length) throw Conflict(`Hasil belum diisi untuk: ${kosong.map((k) => k.nama).join(', ')}`);
    // Isian wajib hasil khusus: diagnosis PA, kesimpulan endoskopi, hasil kultur mikrobiologi.
    const WAJIB = {
      PA: { tabel: 'hasil_pa', syarat: "TRIM(COALESCE(h.kesimpulan, '')) <> ''", pesan: 'Kesimpulan / diagnosis histopatologi belum diisi' },
      ENDOSKOPI: { tabel: 'hasil_endoskopi', syarat: "TRIM(COALESCE(h.kesimpulan, '')) <> ''", pesan: 'Kesimpulan endoskopi belum diisi' },
      MIKRO: { tabel: 'hasil_mikro', syarat: 'h.hasil_kultur IS NOT NULL', pesan: 'Hasil kultur belum dipilih' },
    }[o.jenis];
    if (WAJIB) {
      const kurang = await query(
        `SELECT l.nama FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
          WHERE oi.order_id = ? AND oi.status <> 'BATAL'
            AND NOT EXISTS (SELECT 1 FROM ${WAJIB.tabel} h WHERE h.order_item_id = oi.id AND ${WAJIB.syarat})`,
        [id],
        conn,
      );
      if (kurang.length) throw Conflict(`${WAJIB.pesan}: ${kurang.map((k) => k.nama).join(', ')}`);
    }
    // SKP 2: hasil kritis wajib sudah dilaporkan (dengan baca ulang) sebelum hasil dirilis.
    if (o.jenis === 'LAB' && !o.kritis_lapor_at && (await jumlahKritis(conn, id)) > 0) {
      throw Conflict('Ada hasil KRITIS yang belum dilaporkan. Catat pelaporan nilai kritis ke DPJP/perawat (baca ulang) sebelum validasi.');
    }

    await query("UPDATE order_penunjang_item SET status = 'SELESAI' WHERE order_id = ? AND status <> 'BATAL'", [id], conn);
    await query("UPDATE order_penunjang SET status = 'SELESAI', waktu_selesai = NOW(), validator_id = ? WHERE id = ?", [user.nakesId ?? null, id], conn);
    return o;
  });
  emitTo(`kunjungan:${o.kunjungan_id}`, 'hasil:selesai', { order_id: id, no_order: o.no_order, jenis: o.jenis });
  emitEvent('penunjang.selesai', { orderId: id, kunjunganId: o.kunjungan_id, jenis: o.jenis });
  emitTo(`${JENIS[o.jenis].room}:${o.unit_tujuan_id}`, 'order:update', { id });
}

/** Jumlah parameter lab ber-flag kritis (LL/HH) pada sebuah order. */
async function jumlahKritis(conn, id) {
  const r = await queryOne(
    `SELECT COUNT(*) AS n FROM order_penunjang_item oi JOIN hasil_lab h ON h.order_item_id = oi.id
      WHERE oi.order_id = ? AND oi.status <> 'BATAL' AND h.flag IN ('LL','HH')`,
    [id],
    conn,
  );
  return Number(r?.n ?? 0);
}

/**
 * Catat PELAPORAN NILAI KRITIS (SKP 2 — komunikasi efektif, INM pelaporan hasil kritis ≤ 30 menit):
 * siapa melapor, kepada siapa, kapan, media, dan konfirmasi baca ulang penerima.
 */
export async function laporKritis(id, d, user) {
  const o = await transaction(async (conn) => {
    const o = await lockOrder(conn, id);
    if (o.jenis !== 'LAB') throw BadRequest('Pelaporan nilai kritis hanya untuk order laboratorium');
    if (o.status === 'BATAL') throw Conflict('Order sudah dibatalkan');
    if (o.kritis_lapor_at) throw Conflict('Nilai kritis order ini sudah dilaporkan');
    if ((await jumlahKritis(conn, id)) === 0) throw BadRequest('Order ini tidak memiliki hasil kritis');
    const waktu = d.waktu ?? formatDateTime();
    // Isian waktu di form berpresisi MENIT ("19:27"), waktu order berdetik ("19:27:07") → bandingkan per menit,
    // kalau tidak laporan pada menit yang sama dengan order (CITO) ditolak keliru.
    if (String(waktu).slice(0, 16) < String(o.waktu_order).slice(0, 16)) throw BadRequest('Waktu lapor tidak boleh sebelum waktu order');
    await query(
      `UPDATE order_penunjang SET kritis_lapor_at = ?, kritis_lapor_oleh = ?, kritis_penerima = ?, kritis_media = ?, kritis_baca_ulang = 1, kritis_catatan = ?
        WHERE id = ?`,
      [waktu, user.id, d.penerima, d.media, d.catatan ?? null, id],
      conn,
    );
    return o;
  });
  emitTo(`kunjungan:${o.kunjungan_id}`, 'order:update', { id });
  emitTo(`${JENIS[o.jenis].room}:${o.unit_tujuan_id}`, 'order:update', { id });
}
