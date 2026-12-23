/**
 * MEDICAL CHECK UP (MCU) — logika bisnis.
 *
 * Alur:
 *   1. Daftar peserta (satu per satu atau impor rombongan dari perusahaan).
 *      → pasien dicari/dibuat (NIK), kunjungan RJ di unit MCU dibuat,
 *        paket MCU diterapkan: order lab/radiologi + tindakan pemeriksaan.
 *        Bila ada KONTRAK perusahaan untuk paket tsb → satu baris tagihan
 *        seharga kontrak, ditagihkan ke penjamin perusahaan.
 *   2. Pemeriksaan multi-pos: anamnesis, fisik, visus/buta warna,
 *      audiometri, spirometri (opsional sesuai paket) + hasil penunjang.
 *   3. Kesimpulan dokter: FIT / FIT DENGAN CATATAN / TEMPORARY UNFIT / UNFIT + saran.
 *      Syarat: anamnesis & fisik selesai, semua order penunjang selesai/batal.
 *   4. Sertifikat & laporan hasil; rekap per perusahaan (Excel).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo, nextNoRegistrasi } from '../../core/numbering.js';
import { formatDate, formatDateTime, hitungUmur } from '../../utils/date.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import * as pasienService from '../pasien/pasien.service.js';
import { batalkanTagihan } from '../billing/tagihan-batal.js';
import { terapkanPaketTx } from '../paket/paket.service.js';

/** Pos pemeriksaan MCU. `wajib` = harus selesai sebelum kesimpulan. */
export const POS = {
  anamnesis: { label: 'Anamnesis', wajib: true },
  fisik: { label: 'Pemeriksaan fisik', wajib: true },
  visus: { label: 'Visus & buta warna', wajib: false },
  audiometri: { label: 'Audiometri', wajib: false },
  spirometri: { label: 'Spirometri', wajib: false },
};

export const KESIMPULAN = {
  FIT: 'Fit (layak kerja)',
  FIT_CATATAN: 'Fit dengan catatan',
  TEMPORARY_UNFIT: 'Temporary unfit (sementara tidak layak)',
  UNFIT: 'Unfit (tidak layak)',
};

const COLS = `m.*, p.no_rm, p.nik, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
  pk.kode AS paket_kode, pk.nama AS paket_nama, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
  k.no_registrasi, k.status AS kunjungan_status, ${NAMA_NAKES_SQL('d')} AS dokter_nama, kt.harga AS harga_kontrak`;
const FROM = `mcu_peserta m
  JOIN pasien p ON p.id = m.pasien_id
  JOIN kunjungan k ON k.id = m.kunjungan_id
  JOIN paket_layanan pk ON pk.id = m.paket_id
  JOIN penjamin pj ON pj.id = m.penjamin_id
  LEFT JOIN nakes d ON d.id = m.dokter_id
  LEFT JOIN mcu_kontrak kt ON kt.id = m.kontrak_id`;

export async function list(q, paging) {
  const where = ['1=1'];
  const params = [];
  if (q.tanggal) {
    where.push('m.tanggal = ?');
    params.push(q.tanggal);
  }
  if (q.dari && q.sampai) {
    where.push('m.tanggal BETWEEN ? AND ?');
    params.push(q.dari, q.sampai);
  }
  if (q.penjamin_id) {
    where.push('m.penjamin_id = ?');
    params.push(q.penjamin_id);
  }
  if (q.status) {
    where.push('m.status IN (?)');
    params.push(String(q.status).split(','));
  }
  if (q.batch) {
    where.push('m.batch = ?');
    params.push(q.batch);
  }
  if (q.unitIdsScope?.length) {
    where.push('k.unit_id IN (?)');
    params.push(q.unitIdsScope);
  }
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR m.no_mcu LIKE ? OR m.nip_karyawan LIKE ?)');
    const like = `%${paging.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(like, like, like, like);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT ${COLS} FROM ${FROM} ${w} ORDER BY m.tanggal DESC, m.id DESC LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM ${FROM} ${w}`, params),
  ]);
  return { rows: rows.map(progres), total: count.total };
}

/** Hitung progres pos (untuk badge di daftar). */
function progres(m) {
  const pos = m.pos ?? {};
  const selesai = Object.keys(POS).filter((k) => pos[k]?.selesai).length;
  return { ...m, pos_selesai: selesai, pos_total: Object.keys(POS).length };
}

export async function get(id, conn) {
  const m = await queryOne(`SELECT ${COLS} FROM ${FROM} WHERE m.id = ?`, [id], conn);
  if (!m) throw NotFound('Peserta MCU');
  m.umur = hitungUmur(m.tanggal_lahir);
  m.orders = await query(
    `SELECT o.id, o.no_order, o.jenis, o.status, o.waktu_selesai,
            (SELECT GROUP_CONCAT(l.nama ORDER BY l.nama SEPARATOR ', ') FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
              WHERE oi.order_id = o.id AND oi.status <> 'BATAL') AS ringkasan
       FROM order_penunjang o WHERE o.kunjungan_id = ? ORDER BY o.id`,
    [m.kunjungan_id],
    conn,
  );
  return progres(m);
}

/** Kontrak harga yang berlaku untuk perusahaan + paket pada tanggal tertentu. */
async function kontrakBerlaku(conn, penjaminId, paketId, tanggal) {
  return queryOne(
    `SELECT * FROM mcu_kontrak WHERE penjamin_id = ? AND paket_id = ? AND aktif = 1
        AND berlaku_mulai <= ? AND (berlaku_sampai IS NULL OR berlaku_sampai >= ?)
      ORDER BY berlaku_mulai DESC LIMIT 1`,
    [penjaminId, paketId, tanggal, tanggal],
    conn,
  );
}

/**
 * Daftarkan satu peserta (di dalam transaksi).
 * `pasien` boleh berupa { id } (pasien lama) atau data minimal pasien baru.
 */
export async function daftarTx(conn, b, user) {
  const paket = await queryOne("SELECT id, nama, jenis, aktif FROM paket_layanan WHERE id = ? AND deleted_at IS NULL", [b.paket_id], conn);
  if (!paket || !paket.aktif) throw BadRequest('Paket MCU tidak ditemukan / tidak aktif');
  if (paket.jenis !== 'MCU') throw BadRequest('Paket yang dipilih bukan paket MCU');
  const penjamin = await queryOne('SELECT id, jenis, aktif FROM penjamin WHERE id = ? AND deleted_at IS NULL', [b.penjamin_id], conn);
  if (!penjamin || !penjamin.aktif) throw BadRequest('Penjamin / perusahaan tidak ditemukan');
  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'MCU' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1", [], conn);
  if (!unit) throw BadRequest('Belum ada unit Medical Check Up yang aktif');

  // 1) Pasien: pakai id, cari berdasarkan NIK, atau buat baru.
  let pasienId = b.pasien_id ?? null;
  if (!pasienId && b.pasien?.nik) pasienId = (await queryOne('SELECT id FROM pasien WHERE nik = ? AND deleted_at IS NULL', [b.pasien.nik], conn))?.id ?? null;
  if (!pasienId) {
    if (!b.pasien) throw BadRequest('Data pasien wajib diisi');
    pasienId = (await pasienService.create({ kewarganegaraan: 'Indonesia', golongan_darah: '-', rhesus: '?', ...b.pasien, penjamin_id: b.penjamin_id }, user.id, conn)).id;
  }
  const pasien = await queryOne('SELECT id, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [pasienId], conn);
  if (!pasien) throw NotFound('Pasien');
  if (pasien.is_meninggal) throw Conflict('Pasien tercatat meninggal dunia');
  const dup = await queryOne("SELECT no_mcu FROM mcu_peserta WHERE pasien_id = ? AND tanggal = ? AND status <> 'BATAL'", [pasienId, b.tanggal], conn);
  if (dup) throw Conflict(`Pasien sudah terdaftar MCU pada tanggal tersebut (${dup.no_mcu})`);

  // 2) Kunjungan rawat jalan di unit MCU.
  const tgl = new Date(`${b.tanggal}T00:00:00`);
  const noReg = await nextNoRegistrasi(conn, 'RJ', tgl);
  const waktu = b.tanggal === formatDate() ? formatDateTime() : `${b.tanggal} 07:00:00`;
  const k = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, cara_masuk, keluhan_utama, waktu_daftar, waktu_mulai, created_by)
     VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', 'DATANG_SENDIRI', ?, ?, ?, ?)`,
    [noReg, pasienId, unit.id, b.penjamin_id, `Medical check up — ${paket.nama}`.slice(0, 500), waktu, waktu, user.id],
    conn,
  );

  // 3) Terapkan paket: harga kontrak perusahaan (jika ada) → satu baris tagihan.
  const kontrak = await kontrakBerlaku(conn, b.penjamin_id, paket.id, b.tanggal);
  const pp = await terapkanPaketTx(conn, {
    paketId: paket.id,
    kunjunganId: k.insertId,
    user,
    harga: kontrak ? Number(kontrak.harga) : null,
    mode: kontrak ? 'PAKET' : null,
    catatan: 'MCU',
  });

  const noMcu = await nextDailyNo(conn, 'MCU', tgl);
  const r = await query(
    `INSERT INTO mcu_peserta (no_mcu, pasien_id, kunjungan_id, paket_id, penjamin_id, kontrak_id, paket_penerapan_id, tanggal, batch,
                              nip_karyawan, bagian, jabatan, pos, data, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}', ?)`,
    [noMcu, pasienId, k.insertId, paket.id, b.penjamin_id, kontrak?.id ?? null, pp.id, b.tanggal, b.batch ?? null,
      b.nip_karyawan ?? null, b.bagian ?? null, b.jabatan ?? null, user.id],
    conn,
  );
  return { id: r.insertId, no_mcu: noMcu, kunjungan_id: k.insertId };
}

export function daftar(b, user) {
  return transaction((conn) => daftarTx(conn, b, user));
}

/**
 * Impor rombongan. Setiap baris diproses dalam transaksinya sendiri:
 * baris yang gagal tidak membatalkan baris lain, dan alasannya dilaporkan.
 */
export async function imporBatch({ rows, paket_id, penjamin_id, tanggal, batch }, user) {
  const hasil = [];
  for (const [i, row] of rows.entries()) {
    try {
      const { nip_karyawan, bagian, jabatan, ...pasien } = row;
      const r = await transaction((conn) => daftarTx(conn, { pasien, paket_id, penjamin_id, tanggal, batch, nip_karyawan, bagian, jabatan }, user));
      hasil.push({ baris: i + 1, ok: true, no_mcu: r.no_mcu, nama: row.nama });
    } catch (err) {
      hasil.push({ baris: i + 1, ok: false, nama: row.nama, pesan: err.message, detail: err.details });
    }
  }
  return { total: rows.length, berhasil: hasil.filter((h) => h.ok).length, gagal: hasil.filter((h) => !h.ok).length, hasil };
}

/** Simpan isian satu pos pemeriksaan. */
export async function simpanPos(id, pos, data, selesai, user) {
  return transaction(async (conn) => {
    const m = await queryOne('SELECT * FROM mcu_peserta WHERE id = ? FOR UPDATE', [id], conn);
    if (!m) throw NotFound('Peserta MCU');
    if (m.status === 'SELESAI' || m.status === 'BATAL') throw Conflict(`MCU sudah ${m.status}, tidak bisa diubah`);
    const isi = { ...(m.data ?? {}) };
    // IMT dihitung server (bukan dipercaya dari klien).
    if (pos === 'fisik' && data.tinggi_cm && data.berat_kg) {
      const t = Number(data.tinggi_cm) / 100;
      data.imt = t > 0 ? Math.round((Number(data.berat_kg) / (t * t)) * 10) / 10 : null;
    }
    isi[pos] = data;
    const status = { ...(m.pos ?? {}) };
    status[pos] = { selesai: Boolean(selesai), at: formatDateTime(), oleh: user.nama };
    const wajibBeres = Object.entries(POS).filter(([, v]) => v.wajib).every(([k]) => status[k]?.selesai);
    const next = wajibBeres ? 'MENUNGGU_KESIMPULAN' : 'PEMERIKSAAN';
    await query('UPDATE mcu_peserta SET data = ?, pos = ?, status = ? WHERE id = ?', [JSON.stringify(isi), JSON.stringify(status), next, id], conn);
  });
}

export async function simpulkan(id, { kesimpulan, catatan_kesimpulan, saran }, user) {
  return transaction(async (conn) => {
    const m = await queryOne('SELECT * FROM mcu_peserta WHERE id = ? FOR UPDATE', [id], conn);
    if (!m) throw NotFound('Peserta MCU');
    if (m.status === 'SELESAI') throw Conflict('Kesimpulan sudah dibuat');
    if (m.status === 'BATAL') throw Conflict('MCU dibatalkan');
    const belum = Object.entries(POS).filter(([k, v]) => v.wajib && !m.pos?.[k]?.selesai).map(([, v]) => v.label);
    if (belum.length) throw Conflict(`Pos wajib belum selesai: ${belum.join(', ')}`);
    const orderBelum = await query("SELECT no_order FROM order_penunjang WHERE kunjungan_id = ? AND status NOT IN ('SELESAI','BATAL')", [m.kunjungan_id], conn);
    if (orderBelum.length) throw Conflict(`Hasil penunjang belum selesai: ${orderBelum.map((o) => o.no_order).join(', ')}`);
    if (kesimpulan !== 'FIT' && !catatan_kesimpulan && !saran) throw BadRequest('Isi catatan / saran untuk kesimpulan selain FIT');

    await query(
      "UPDATE mcu_peserta SET status = 'SELESAI', kesimpulan = ?, catatan_kesimpulan = ?, saran = ?, dokter_id = ?, disimpulkan_at = NOW() WHERE id = ?",
      [kesimpulan, catatan_kesimpulan ?? null, saran ?? null, user.nakesId ?? null, id],
      conn,
    );
    const k = await queryOne('SELECT status FROM kunjungan WHERE id = ? FOR UPDATE', [m.kunjungan_id], conn);
    if (k.status !== 'SELESAI') {
      await query("UPDATE kunjungan SET status = 'SELESAI', waktu_selesai = NOW(), cara_pulang = 'ATAS_PERSETUJUAN' WHERE id = ?", [m.kunjungan_id], conn);
      onCommit(conn, () => emitEvent('kunjungan.selesai', { kunjunganId: m.kunjungan_id, jenis: 'RJ' }));
    }
  });
}

export async function batal(id, alasan, batalPenerapan) {
  const m = await queryOne('SELECT * FROM mcu_peserta WHERE id = ?', [id]);
  if (!m) throw NotFound('Peserta MCU');
  if (m.status === 'SELESAI' || m.status === 'BATAL') throw Conflict(`MCU sudah ${m.status}`);
  const bayar = await queryOne('SELECT dibayar FROM tagihan WHERE kunjungan_id = ?', [m.kunjungan_id]);
  if (Number(bayar?.dibayar ?? 0) > 0) throw Conflict('Tagihan MCU sudah ada pembayaran. Batalkan pembayaran di kasir terlebih dahulu.');
  // Klaim status secara atomik dulu: kesimpulan yang disimpan bersamaan (simpulkan mengunci baris yang
  // sama) tidak bisa lagi tertimpa pembatalan, dan pembatalan ganda ditolak.
  const klaim = await query("UPDATE mcu_peserta SET status = 'BATAL', catatan_kesimpulan = ? WHERE id = ? AND status NOT IN ('SELESAI','BATAL')", [`[BATAL] ${alasan}`.slice(0, 500), id]);
  if (!klaim.affectedRows) throw Conflict('MCU sudah selesai / dibatalkan');
  try {
    if (m.paket_penerapan_id) await batalPenerapan(m.paket_penerapan_id, `MCU dibatalkan: ${alasan}`);
  } catch (err) {
    await query('UPDATE mcu_peserta SET status = ?, catatan_kesimpulan = ? WHERE id = ?', [m.status, m.catatan_kesimpulan ?? null, id]);
    throw err;
  }
  await transaction(async (conn) => {
    // Kunjungan MCU yang dibatalkan dicatat BATAL (bukan SELESAI/pulang) agar tidak terhitung sebagai
    // kunjungan terlayani di laporan & integrasi; tagihan (tanpa pembayaran) ikut dibatalkan.
    // Tagihan yang pernah FINAL → jurnal dibalik & piutang dinolkan (billing/tagihan-batal.js); yang sudah dibayar dilewati.
    for (const t of await query("SELECT id FROM tagihan WHERE kunjungan_id = ? AND status IN ('TERBUKA','FINAL')", [m.kunjungan_id], conn)) {
      await batalkanTagihan(conn, t.id, { alasan: `MCU dibatalkan: ${alasan}`, lewatiBilaTerkunci: true });
    }
    const r = await query("UPDATE kunjungan SET status = 'BATAL', waktu_selesai = NOW(), alasan_batal = ? WHERE id = ? AND status NOT IN ('SELESAI','BATAL')", [`MCU dibatalkan: ${alasan}`.slice(0, 255), m.kunjungan_id], conn);
    if (r.affectedRows) onCommit(conn, () => emitEvent('kunjungan.batal', { kunjunganId: m.kunjungan_id }));
  });
}

/** Rekap per perusahaan & periode (dasar laporan ke klien). */
export async function rekap({ penjamin_id, dari, sampai, unitIdsScope = null }) {
  const params = [dari, sampai];
  let w = "m.tanggal BETWEEN ? AND ? AND m.status <> 'BATAL'";
  if (penjamin_id) {
    w += ' AND m.penjamin_id = ?';
    params.push(penjamin_id);
  }
  if (unitIdsScope?.length) {
    w += ' AND m.kunjungan_id IN (SELECT id FROM kunjungan WHERE unit_id IN (?))';
    params.push(unitIdsScope);
  }
  const rows = await query(
    `SELECT m.id, m.no_mcu, m.tanggal, m.status, m.kesimpulan, m.saran, m.nip_karyawan, m.bagian, m.jabatan, m.data,
            p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, pk.nama AS paket_nama, pj.nama AS penjamin_nama,
            (SELECT COUNT(*) FROM order_penunjang o JOIN order_penunjang_item oi ON oi.order_id = o.id
               JOIN hasil_lab h ON h.order_item_id = oi.id WHERE o.kunjungan_id = m.kunjungan_id AND h.flag <> 'N') AS jumlah_lab_abnormal
       FROM mcu_peserta m JOIN pasien p ON p.id = m.pasien_id JOIN paket_layanan pk ON pk.id = m.paket_id JOIN penjamin pj ON pj.id = m.penjamin_id
      WHERE ${w} ORDER BY m.tanggal, p.nama LIMIT 5000`,
    params,
  );
  const ringkasan = { total: rows.length, selesai: 0, FIT: 0, FIT_CATATAN: 0, TEMPORARY_UNFIT: 0, UNFIT: 0, imt_obesitas: 0, hipertensi: 0 };
  const out = rows.map((r) => {
    const fisik = r.data?.fisik ?? {};
    if (r.status === 'SELESAI') ringkasan.selesai += 1;
    if (r.kesimpulan) ringkasan[r.kesimpulan] += 1;
    if (Number(fisik.imt) >= 27) ringkasan.imt_obesitas += 1;
    const [sis, dia] = String(fisik.td ?? '').split('/').map(Number);
    if (sis >= 140 || dia >= 90) ringkasan.hipertensi += 1;
    const { data: _data, ...rest } = r;
    return { ...rest, umur: hitungUmur(r.tanggal_lahir).tahun, imt: fisik.imt ?? null, td: fisik.td ?? null };
  });
  return { ringkasan, rows: out };
}
