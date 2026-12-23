/**
 * LOGIKA KUNJUNGAN (Encounter) — inti alur pasien.
 *
 *   daftar() → MENUNGGU → mulai() → DILAYANI → pulang() → SELESAI
 *                      ↘ batal() → BATAL
 *   (IGD: triase oleh modul RME memindahkan status ke TRIASE)
 *   (RI : pendaftaran rawat inap ditangani modul rawat-inap → POST /rawat-inap/admit)
 *
 * Setiap langkah dijalankan di dalam SATU transaksi bersama efek sampingnya
 * (antrean, tagihan, jejak waktu TaskID) agar data selalu konsisten.
 */
import { emitEvent } from '../../core/events.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextNoRegistrasi } from '../../core/numbering.js';
import { JENIS_UNIT_RAWAT } from '../rawat-inap/jenis-unit.js';
import { parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { formatDate, formatDateTime, hitungUmur } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getTarif } from '../master/tarif.service.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { addItem } from '../billing/billing.core.js';
import * as pasienService from '../pasien/pasien.service.js';
import { buatAntrean, broadcast, getAntrean } from '../antrean/antrean.service.js';
import { catatWaktu } from '../antrean/taskid.js';
import { releaseBedAndChargeRoom } from '../rawat-inap/rawat-inap.service.js';
import { assertTransition } from './kunjungan.helpers.js';
import { klasifikasiCari } from '../pasien/cari-identitas.js';
import { batalkanTagihan } from '../billing/tagihan-batal.js';
import { FIELD_JAMINAN, siapkanUbahJaminan, selesaikanUbahJaminan, normalisasiNoKartuJaminan, validasiNoSep } from './kunjungan.penjamin.js';

/** Kolom & join standar (sesuai tipe `Kunjungan` di frontend/src/lib/types.ts). */
const SELECT_KUNJUNGAN = `
  SELECT k.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
         u.nama AS unit_nama, u.jenis AS unit_jenis, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dokter_nama,
         pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
         kl.nama AS kelas_nama,
         IF(tt.id IS NULL, NULL, CONCAT(km.nama, ' — ', tt.kode)) AS bed_nama,
         (SELECT a.kode FROM antrean a WHERE a.kunjungan_id = k.id AND a.jenis = 'POLI' ORDER BY a.id DESC LIMIT 1) AS antrean_kode,
         (SELECT t.level FROM triase t WHERE t.kunjungan_id = k.id ORDER BY t.waktu DESC, t.id DESC LIMIT 1) AS triase_level
    FROM kunjungan k
    JOIN pasien p    ON p.id = k.pasien_id
    JOIN unit u      ON u.id = k.unit_id
    JOIN penjamin pj ON pj.id = k.penjamin_id
    LEFT JOIN nakes n        ON n.id = k.dokter_id
    LEFT JOIN kelas kl       ON kl.id = k.kelas_id
    LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
    LEFT JOIN kamar km       ON km.id = tt.kamar_id`;

/** Tanggal berikutnya (YYYY-MM-DD) untuk batas atas rentang tanggal. */
function nextDay(ymd) {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return formatDate(d);
}

// =============================================================================
// DAFTAR & DETAIL
// =============================================================================

export async function list(q) {
  const paging = parsePaging(q, {
    sortable: { waktu: 'k.waktu_daftar', nama: 'p.nama', no_registrasi: 'k.no_registrasi' },
    defaultSort: 'k.waktu_daftar',
    defaultDir: 'DESC',
  });
  const where = [];
  const params = [];

  if (q.aktif) {
    // PERFORMA: daftar status aktif ditulis eksplisit (setara NOT IN ('SELESAI','BATAL') pada ENUM
    // NOT NULL) agar optimizer memakai idx_kunjungan_status (ratusan baris), bukan memindai
    // seluruh kunjungan per jenis (ratusan ribu baris).
    where.push("k.status IN ('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')");
  } else if (!q.pasien_id) {
    const dari = q.tanggal ?? formatDate();
    const sampai = q.tanggal_akhir ?? dari;
    if (sampai < dari) throw BadRequest('Tanggal akhir tidak boleh sebelum tanggal awal');
    where.push('k.waktu_daftar >= ? AND k.waktu_daftar < ?');
    params.push(`${dari} 00:00:00`, `${nextDay(sampai)} 00:00:00`);
  }
  // KEAMANAN: batasan unit kerja pengguna (diisi oleh route, bukan dari query string).
  if (Array.isArray(q.unitIdsScope) && q.unitIdsScope.length) {
    where.push('(k.unit_id IN (?) OR EXISTS (SELECT 1 FROM order_penunjang o WHERE o.kunjungan_id = k.id AND o.unit_tujuan_id IN (?)))');
    params.push(q.unitIdsScope, q.unitIdsScope);
  }
  for (const [key, col] of [['jenis', 'k.jenis'], ['unit_id', 'k.unit_id'], ['dokter_id', 'k.dokter_id'], ['penjamin_id', 'k.penjamin_id'], ['pasien_id', 'k.pasien_id']]) {
    if (q[key]) {
      where.push(`${col} = ?`);
      params.push(q[key]);
    }
  }
  if (q.status?.length) {
    where.push('k.status IN (?)');
    params.push(q.status);
  }
  if (paging.search) {
    const s = paging.search;
    // NIK / No. BPJS / No. HP / No. RM boleh diketik berpemisah (spasi, tanda hubung) — pasien/cari-identitas.js.
    const c = klasifikasiCari(s);
    if (c.jenis === 'NIK' || c.jenis === 'BPJS') {
      // NIK (16 digit) / No. BPJS (13 digit) — sebelumnya jatuh ke pencarian NAMA sehingga
      // pencarian NIK di daftar kunjungan tidak pernah menemukan apa pun.
      where.push(c.hp ? '(p.nik = ? OR p.no_bpjs = ? OR k.no_kartu = ? OR p.no_hp IN (?))' : '(p.nik = ? OR p.no_bpjs = ? OR k.no_kartu = ?)');
      params.push(c.angka, c.angka, c.angka, ...(c.hp ? [c.hp] : []));
    } else if (c.jenis === 'RM' || c.jenis === 'HP') {
      // No. RM lama dari data ganda yang sudah digabung tetap menemukan kunjungan pasien tujuannya
      // (sama dengan pencarian Data Pasien). Nomor seluler juga dicocokkan ke No. HP pasien.
      const rm = c.angka && c.angka.length <= 10 ? c.angka : null;
      const bagian = [];
      if (rm) {
        bagian.push('p.no_rm LIKE ?', 'p.id IN (SELECT g.digabung_ke_id FROM pasien g WHERE g.no_rm = ? AND g.digabung_ke_id IS NOT NULL)');
        params.push(`%${rm}`, rm);
      }
      if (c.hp) {
        bagian.push('p.no_hp IN (?)');
        params.push(c.hp);
      }
      where.push(`(${bagian.join(' OR ')})`);
    } else if (/^(RJ|IGD|RI)-/i.test(s)) {
      where.push('k.no_registrasi LIKE ?');
      params.push(`${s.toUpperCase().replace(/[\\%_]/g, '\\$&')}%`);
    } else {
      where.push('p.nama LIKE ?');
      params.push(likeParam(s.toUpperCase()));
    }
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, count] = await Promise.all([
    query(`${SELECT_KUNJUNGAN} ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id ${whereSql}`, params),
  ]);
  return { rows, meta: pageMeta(paging, count.total) };
}

export async function getById(id, conn) {
  const k = await queryOne(
    `SELECT x.*, pa.nik, pa.no_bpjs, pa.no_hp, pa.alamat, pa.tempat_lahir, pa.golongan_darah, pa.rhesus, pa.nama_ibu,
            kh.nama AS kelas_hak_nama, asal.no_registrasi AS asal_no_registrasi, asal.jenis AS asal_jenis,
            cm.nama AS cara_masuk_nama, cp.nama AS cara_pulang_nama, kp.nama AS keadaan_pulang_nama,
            pg.nama AS pendaftar_nama
       FROM (${SELECT_KUNJUNGAN} WHERE k.id = ?) x
       JOIN pasien pa ON pa.id = x.pasien_id
       LEFT JOIN kelas kh ON kh.id = x.kelas_hak_id
       LEFT JOIN kunjungan asal ON asal.id = x.kunjungan_asal_id
       LEFT JOIN referensi cm ON cm.kategori = 'CARA_MASUK' AND cm.kode = x.cara_masuk
       LEFT JOIN referensi cp ON cp.kategori = 'CARA_PULANG' AND cp.kode = x.cara_pulang
       LEFT JOIN referensi kp ON kp.kategori = 'KEADAAN_PULANG' AND kp.kode = x.keadaan_pulang
       LEFT JOIN pengguna pg ON pg.id = x.created_by`,
    [id],
    conn,
  );
  if (!k) throw NotFound('Kunjungan');
  k.umur = hitungUmur(k.tanggal_lahir, new Date(k.waktu_daftar.replace(' ', 'T')));
  return k;
}

/** Ringkasan hari ini per jenis & status (untuk chip di halaman pendaftaran / dashboard). */
export async function ringkasanHariIni(tanggal) {
  const hari = tanggal ?? formatDate();
  const rows = await query(
    `SELECT jenis, status, COUNT(*) AS jumlah FROM kunjungan
      WHERE waktu_daftar >= ? AND waktu_daftar < ? GROUP BY jenis, status`,
    [`${hari} 00:00:00`, `${nextDay(hari)} 00:00:00`],
  );
  const out = { tanggal: hari, total: 0, per_jenis: { RJ: 0, IGD: 0, RI: 0 }, per_status: {}, detail: rows };
  for (const r of rows) {
    out.total += r.jumlah;
    out.per_jenis[r.jenis] = (out.per_jenis[r.jenis] ?? 0) + r.jumlah;
    out.per_status[r.status] = (out.per_status[r.status] ?? 0) + r.jumlah;
  }
  return out;
}

// =============================================================================
// PENDAFTARAN
// =============================================================================

/** Tambahkan biaya administrasi sesuai pengaturan (lewati diam-diam jika tidak diatur). */
async function tambahBiayaAdmin(conn, kunjungan) {
  const sistem = await getSetting('sistem');
  const kode = kunjungan.jenis === 'IGD' ? sistem.layanan_admin_igd : kunjungan.jenis === 'RI' ? sistem.layanan_admin_ri : sistem.layanan_admin_rj;
  if (!kode) return;
  const layanan = await queryOne('SELECT id FROM layanan WHERE kode = ? AND aktif = 1 AND deleted_at IS NULL', [kode], conn);
  if (!layanan) return;
  const t = await getTarif(layanan.id, kunjungan.kelas_id ?? null, null, conn);
  if (t.tarif <= 0) return;
  await addItem(conn, {
    kunjunganId: kunjungan.id,
    sumber: 'ADMINISTRASI',
    refTipe: 'kunjungan_admin',
    refId: kunjungan.id,
    deskripsi: t.nama,
    unitId: kunjungan.unit_id,
    qty: 1,
    harga: t.tarif,
  });
}

/**
 * Daftarkan kunjungan RJ / IGD.
 * @returns {Promise<{ id:number, no_registrasi:string, antrean: object|null }>}
 */
export async function daftar(b, user) {
  if (b.jenis === 'RI') {
    throw BadRequest('Pendaftaran rawat inap dilakukan melalui menu Rawat Inap (POST /rawat-inap/admit) karena memerlukan pemilihan kamar & bed.');
  }
  // Penjamin BPJS: kolom No. kartu boleh berisi NIK (peserta JKN cukup membawa KTP) atau No. kartu berpemisah →
  // diubah ke No. kartu 13 digit SEBELUM transaksi (ada panggilan VClaim).
  await normalisasiNoKartuJaminan(b, { penjaminId: b.penjamin_id, pasienId: b.pasien_id ?? null, penggunaId: user.id });

  const result = await transaction(async (conn) => {
    // 1. Pasien: pakai yang ada, atau buat baru (IGD / Mr. X).
    let pasienId = b.pasien_id;
    if (b.pasien_baru) {
      // Pasien tanpa identitas (IGD): aturan wajib-NIK tidak boleh menghalangi
      // penanganan gawat darurat. NIK dilengkapi kemudian oleh petugas.
      pasienId = (await pasienService.create({ ...b.pasien_baru }, user.id, conn, { allowNoNik: b.jenis === 'IGD' })).id;
    }
    const pasien = await queryOne('SELECT id, nama, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [pasienId], conn);
    if (!pasien) throw NotFound('Pasien');
    if (pasien.is_meninggal) throw Conflict('Pasien tercatat sudah meninggal dunia');

    // 2. Validasi unit, dokter, penjamin.
    const unit = await queryOne('SELECT id, nama, jenis, aktif FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id], conn);
    if (!unit || !unit.aktif) throw NotFound('Unit tujuan');
    if (b.jenis === 'RJ' && unit.jenis !== 'POLI') throw BadRequest('Unit tujuan rawat jalan harus poliklinik');
    if (b.jenis === 'IGD' && unit.jenis !== 'IGD') throw BadRequest('Unit tujuan harus Instalasi Gawat Darurat');

    if (b.dokter_id) {
      const dokter = await queryOne("SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [b.dokter_id], conn);
      if (!dokter) throw BadRequest('Dokter tidak ditemukan / tidak aktif');
    }
    const penjamin = await queryOne('SELECT id, jenis FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [b.penjamin_id], conn);
    if (!penjamin) throw BadRequest('Penjamin tidak ditemukan / tidak aktif');
    if (penjamin.jenis === 'BPJS' && !b.no_kartu) {
      const p = await queryOne('SELECT no_bpjs FROM pasien WHERE id = ?', [pasienId], conn);
      b.no_kartu = p?.no_bpjs ?? null;
      // Sama dengan "Ubah penjamin / SEP": kunjungan JKN tanpa No. kartu tidak bisa dibuatkan SEP/klaim.
      if (!b.no_kartu) throw ValidationError({ no_kartu: 'No. kartu BPJS wajib diisi untuk penjamin BPJS' });
    }
    // Aturan yang sama dengan "Ubah penjamin / SEP": No. kartu JKN selalu 13 digit (sebelumnya
    // pendaftaran menerima mis. "12345" sehingga cek peserta/SEP/klaim gagal belakangan).
    if (penjamin.jenis === 'BPJS' && b.no_kartu && !/^\d{13}$/.test(String(b.no_kartu))) {
      throw ValidationError({ no_kartu: 'No. kartu BPJS harus 13 digit (atau isi NIK 16 digit untuk dicarikan No. kartunya)' });
    }
    // No. SEP saat pendaftaran: aturan yang sama dengan "Ubah penjamin / SEP" (hanya BPJS; tidak dipakai kunjungan
    // lain; dokumen SEP lokal tidak dihapus & milik pasien/No. kartu yang sama).
    if (b.no_sep) {
      if (penjamin.jenis !== 'BPJS') throw ValidationError({ no_sep: 'No. SEP hanya untuk penjamin BPJS' });
      await validasiNoSep(conn, { noSep: b.no_sep, kunjunganId: 0, pasienId, noKartu: b.no_kartu });
    }

    const caraMasuk = await queryOne("SELECT kode FROM referensi WHERE kategori = 'CARA_MASUK' AND kode = ? AND aktif = 1", [b.cara_masuk], conn);
    if (!caraMasuk) throw BadRequest('Cara masuk tidak dikenal');
    // Telekonsultasi (video) tidak dijamin JKN di RS — sama dengan aturan modul telekonsultasi.
    if (b.cara_masuk === 'TELEKONSULTASI' && penjamin.jenis === 'BPJS') {
      throw ValidationError({ cara_masuk: 'Telekonsultasi rawat jalan RS tidak dijamin JKN — pilih cara bayar lain' });
    }

    // 3. Cegah pendaftaran ganda.
    const hari = formatDate();
    if (b.jenis === 'RJ') {
      const dup = await queryOne(
        `SELECT no_registrasi FROM kunjungan WHERE pasien_id = ? AND unit_id = ? AND jenis = 'RJ'
           AND waktu_daftar >= ? AND waktu_daftar < ? AND status NOT IN ('SELESAI','BATAL') LIMIT 1`,
        [pasienId, b.unit_id, `${hari} 00:00:00`, `${nextDay(hari)} 00:00:00`],
        conn,
      );
      if (dup) throw Conflict(`Pasien sudah terdaftar di ${unit.nama} hari ini (No. ${dup.no_registrasi})`);
    } else {
      const dup = await queryOne("SELECT no_registrasi FROM kunjungan WHERE pasien_id = ? AND jenis = 'IGD' AND status NOT IN ('SELESAI','BATAL') LIMIT 1", [pasienId], conn);
      if (dup) throw Conflict(`Pasien masih tercatat aktif di IGD (No. ${dup.no_registrasi})`);
    }

    // 4. Tiket antrean yang dibawa pasien (opsional).
    let tiket = null;
    if (b.antrean_id) {
      tiket = await queryOne('SELECT id, jenis, unit_id, status, kunjungan_id, tanggal FROM antrean WHERE id = ? FOR UPDATE', [b.antrean_id], conn);
      if (!tiket) throw NotFound('Tiket antrean');
      if (tiket.kunjungan_id) throw Conflict('Tiket antrean sudah dipakai untuk kunjungan lain');
      if (tiket.tanggal !== hari) throw Conflict('Tiket antrean bukan untuk hari ini');
      if (tiket.status === 'BATAL') throw Conflict('Tiket antrean sudah dibatalkan');
      if (!['ADMISI', 'POLI'].includes(tiket.jenis)) throw Conflict('Tiket antrean farmasi / kasir tidak dapat dipakai untuk pendaftaran');
      if (tiket.jenis === 'POLI' && b.jenis !== 'RJ') throw Conflict('Tiket antrean poli hanya untuk pendaftaran rawat jalan');
      if (tiket.jenis === 'POLI' && tiket.unit_id !== b.unit_id) throw Conflict('Tiket antrean poli tidak sesuai dengan poli tujuan');
    }

    // 5. Simpan kunjungan.
    // Pasien baru/lama (RL & laporan kunjungan): kunjungan yang dibatalkan (salah daftar) tidak dihitung.
    const { n: jumlahKunjungan } = await queryOne("SELECT COUNT(*) AS n FROM kunjungan WHERE pasien_id = ? AND status <> 'BATAL'", [pasienId], conn);
    const noReg = await nextNoRegistrasi(conn, b.jenis);
    const now = formatDateTime();
    const r = await query(
      `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, antrean_id, status, cara_masuk,
         perujuk, no_rujukan, no_kartu, no_sep, is_pasien_baru, keluhan_utama, catatan, waktu_daftar, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'MENUNGGU', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [noReg, pasienId, b.jenis, b.unit_id, b.dokter_id ?? null, b.penjamin_id, tiket?.id ?? null, b.cara_masuk,
        b.perujuk ?? null, b.no_rujukan ?? null, b.no_kartu ?? null, b.no_sep ?? null, jumlahKunjungan === 0 ? 1 : 0,
        b.keluhan_utama ?? null, b.catatan ?? null, now, user.id],
      conn,
    );
    const kunjunganId = r.insertId;
    // [IGD, migrasi 641] Waktu tiba (dasar response time & LOS IGD): bawaan = waktu daftar.
    if (b.jenis === 'IGD') await query('UPDATE kunjungan SET waktu_tiba = ? WHERE id = ?', [b.waktu_tiba ?? now, kunjunganId], conn);

    // 6. Antrean: tutup tiket admisi; buat / tautkan antrean poli (khusus RJ).
    let antreanPoli = null;
    if (tiket?.jenis === 'ADMISI') {
      await query("UPDATE antrean SET status = 'SELESAI', selesai_at = ?, pasien_id = ?, kunjungan_id = ?, dilayani_at = COALESCE(dilayani_at, ?) WHERE id = ?", [now, pasienId, kunjunganId, now, tiket.id], conn);
      // Jejak admisi (task 1–2) yang tercatat per-antrean kini ditautkan ke kunjungan.
      await query('UPDATE IGNORE kunjungan_waktu SET kunjungan_id = ? WHERE antrean_id = ? AND kunjungan_id IS NULL', [kunjunganId, tiket.id], conn);
    }
    if (b.jenis === 'RJ') {
      if (tiket?.jenis === 'POLI') {
        await query('UPDATE antrean SET pasien_id = ?, kunjungan_id = ?, nakes_id = COALESCE(nakes_id, ?) WHERE id = ?', [pasienId, kunjunganId, b.dokter_id, tiket.id], conn);
        antreanPoli = await getAntrean(tiket.id, conn);
      } else {
        antreanPoli = await buatAntrean(conn, {
          jenis: 'POLI', unitId: b.unit_id, nakesId: b.dokter_id, isPrioritas: b.is_prioritas, sumber: 'LOKET',
          pasienId, kunjunganId, abaikanKuota: b.abaikan_kuota,
        });
      }
    }

    // 7. Biaya administrasi & jejak waktu.
    await tambahBiayaAdmin(conn, { id: kunjunganId, jenis: b.jenis, unit_id: b.unit_id, kelas_id: null });
    await catatWaktu(conn, { kunjunganId, antreanId: tiket?.id ?? antreanPoli?.id ?? null, taskId: 3 });

    return { id: kunjunganId, no_registrasi: noReg, antrean: antreanPoli };
  });

  if (result.antrean) broadcast(result.antrean);
  emitEvent('kunjungan.dibuat', { kunjunganId: result.id, jenis: b.jenis });
  return result;
}

// =============================================================================
// MULAI DILAYANI
// =============================================================================

export async function mulai(id) {
  return transaction(async (conn) => {
    const k = await queryOne('SELECT id, status, jenis, waktu_mulai FROM kunjungan WHERE id = ? FOR UPDATE', [id], conn);
    if (!k) throw NotFound('Kunjungan');
    if (k.status === 'DILAYANI') return { id, status: k.status }; // idempoten
    assertTransition(k.status, 'DILAYANI');
    const now = formatDateTime();
    await query("UPDATE kunjungan SET status = 'DILAYANI', waktu_mulai = COALESCE(waktu_mulai, ?) WHERE id = ?", [now, id], conn);

    // Antrean poli ikut berstatus DILAYANI.
    const a = await queryOne("SELECT id FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI' AND status IN ('MENUNGGU','DIPANGGIL','LEWAT') ORDER BY id DESC LIMIT 1", [id], conn);
    if (a) await query("UPDATE antrean SET status = 'DILAYANI', dilayani_at = ?, dipanggil_at = COALESCE(dipanggil_at, ?) WHERE id = ?", [now, now, a.id], conn);
    if (k.jenis === 'RJ') await catatWaktu(conn, { kunjunganId: id, taskId: 4 });
    return { id, status: 'DILAYANI', antreanId: a?.id ?? null };
  }).then(async (r) => {
    if (r.antreanId) broadcast(await getAntrean(r.antreanId));
    return r;
  }).then((r) => {
    emitEvent('kunjungan.dimulai', { kunjunganId: id });
    return r;
  });
}

// =============================================================================
// PULANG / SELESAI
// =============================================================================

export async function pulang(id, b) {
  const result = await transaction(async (conn) => {
    const k = await queryOne('SELECT id, status, jenis, pasien_id, waktu_daftar, waktu_mulai, catatan FROM kunjungan WHERE id = ? FOR UPDATE', [id], conn);
    if (!k) throw NotFound('Kunjungan');

    const cara = await queryOne("SELECT kode FROM referensi WHERE kategori = 'CARA_PULANG' AND kode = ? AND aktif = 1", [b.cara_pulang], conn);
    if (!cara) throw BadRequest('Cara pulang tidak dikenal');
    if (b.keadaan_pulang) {
      const kp = await queryOne("SELECT kode FROM referensi WHERE kategori = 'KEADAAN_PULANG' AND kode = ? AND aktif = 1", [b.keadaan_pulang], conn);
      if (!kp) throw BadRequest('Keadaan pulang tidak dikenal');
    }

    const waktu = b.waktu_selesai ?? formatDateTime();
    if (waktu < k.waktu_daftar) throw BadRequest('Waktu pulang tidak boleh sebelum waktu pendaftaran');

    // Konsistensi data keluar (RL 3 / resume medis / SATUSEHAT Encounter.hospitalization.dischargeDisposition):
    //  - rawat inap wajib mencatat keadaan keluar (sembuh / membaik / belum sembuh / meninggal <48 / ≥48 jam)
    //  - cara pulang "Meninggal" ⇔ keadaan pulang "Meninggal …"
    //  - tanggal kontrol tidak boleh sebelum tanggal pulang
    const meninggalKeadaan = String(b.keadaan_pulang ?? '').startsWith('MENINGGAL');
    if (k.jenis === 'RI' && !b.keadaan_pulang) throw ValidationError({ keadaan_pulang: 'Keadaan pulang wajib dipilih untuk rawat inap' });
    if (b.cara_pulang === 'MENINGGAL' && b.keadaan_pulang && !meninggalKeadaan) throw ValidationError({ keadaan_pulang: 'Cara pulang Meninggal — pilih keadaan "Meninggal < 48 jam" / "≥ 48 jam"' });
    if (meninggalKeadaan && b.cara_pulang !== 'MENINGGAL') throw ValidationError({ cara_pulang: 'Keadaan pulang Meninggal — cara pulang harus "Meninggal"' });
    // Rawat inap: "< 48 jam" / "≥ 48 jam" harus sesuai lama dirawat (mulai dirawat → waktu pulang) —
    // dasar angka kematian GDR/NDR RL 3. Dulu bisa tersimpan keliru bila waktu pulang diubah setelah memilih.
    if (k.jenis === 'RI' && meninggalKeadaan) {
      const jam = (Date.parse(waktu.replace(' ', 'T')) - Date.parse(String(k.waktu_mulai ?? k.waktu_daftar).replace(' ', 'T'))) / 3_600_000;
      const seharusnya = jam >= 48 ? 'MENINGGAL_LEBIH_48' : 'MENINGGAL_KURANG_48';
      if (Number.isFinite(jam) && b.keadaan_pulang !== seharusnya) {
        throw ValidationError({ keadaan_pulang: `Lama dirawat ${Math.floor(jam)} jam — keadaan pulang harus "Meninggal ${jam >= 48 ? '≥' : '<'} 48 jam"` });
      }
    }
    if (b.kontrol_tanggal && b.kontrol_tanggal < waktu.slice(0, 10)) throw ValidationError({ kontrol_tanggal: 'Tanggal kontrol tidak boleh sebelum tanggal pulang' });
    // Cara pulang "Kontrol Ulang" tanpa tanggal → jadwal kontrol hilang (tidak tercatat di resume/surat kontrol).
    if (b.cara_pulang === 'KONTROL' && !b.kontrol_tanggal) throw ValidationError({ kontrol_tanggal: 'Isi tanggal kontrol ulang' });
    // "Dirawat Inap" hanya lewat admisi (POST /rawat-inap/admit) — memulangkan dengan cara ini
    // menutup kunjungan tanpa kunjungan RI/bed sehingga pasien hilang dari worklist & RL salah hitung.
    if (b.cara_pulang === 'DIRAWAT') throw ValidationError({ cara_pulang: 'Untuk rawat inap gunakan tombol "Rawat Inapkan" (admisi) — bukan Pulangkan' });

    // Jika belum "mulai dilayani", lakukan transisi otomatis (MENUNGGU/TRIASE → DILAYANI → SELESAI).
    if (k.status !== 'DILAYANI') {
      assertTransition(k.status, 'DILAYANI');
      await query('UPDATE kunjungan SET waktu_mulai = COALESCE(waktu_mulai, ?) WHERE id = ?', [k.waktu_mulai ?? waktu, id], conn);
    }
    assertTransition('DILAYANI', 'SELESAI');

    const catatan = [k.catatan, b.catatan, b.kontrol_tanggal ? `Kontrol ulang: ${b.kontrol_tanggal}` : null].filter(Boolean).join(' | ').slice(0, 500) || null;
    await query(
      "UPDATE kunjungan SET status = 'SELESAI', waktu_selesai = ?, cara_pulang = ?, keadaan_pulang = ?, catatan = ? WHERE id = ?",
      [waktu, b.cara_pulang, b.keadaan_pulang ?? null, catatan, id],
      conn,
    );

    // Rawat inap: lepas bed & hitung biaya kamar (diimplementasikan modul rawat-inap).
    if (k.jenis === 'RI') await releaseBedAndChargeRoom(conn, id, waktu);

    // Pasien meninggal → tandai di data induk pasien.
    if (b.cara_pulang === 'MENINGGAL' || String(b.keadaan_pulang ?? '').startsWith('MENINGGAL')) {
      await query('UPDATE pasien SET is_meninggal = 1, tanggal_meninggal = ? WHERE id = ?', [waktu, k.pasien_id], conn);
    }

    // Antrean poli selesai.
    const a = await queryOne("SELECT id FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI' AND status NOT IN ('SELESAI','BATAL') ORDER BY id DESC LIMIT 1", [id], conn);
    if (a) await query("UPDATE antrean SET status = 'SELESAI', selesai_at = ? WHERE id = ?", [waktu, a.id], conn);
    if (k.jenis === 'RJ') await catatWaktu(conn, { kunjunganId: id, taskId: 5, waktu: new Date(waktu.replace(' ', 'T')) });
    return { id, status: 'SELESAI', antreanId: a?.id ?? null, jenis: k.jenis };
  });
  if (result.antreanId) broadcast(await getAntrean(result.antreanId));
  emitEvent('kunjungan.selesai', { kunjunganId: id, jenis: result.jenis });
  return result;
}

// =============================================================================
// BATAL
// =============================================================================

export async function batal(id, alasan) {
  const result = await transaction(async (conn) => {
    const k = await queryOne('SELECT id, status, jenis, tempat_tidur_id FROM kunjungan WHERE id = ? FOR UPDATE', [id], conn);
    if (!k) throw NotFound('Kunjungan');
    if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan sebelumnya');
    if (!['TERDAFTAR', 'MENUNGGU', 'TRIASE'].includes(k.status)) {
      throw Conflict('Kunjungan yang sudah dilayani / selesai tidak bisa dibatalkan');
    }

    // Tidak boleh batal jika sudah ada pelayanan yang tercatat.
    const [{ n: nTindakan }, { n: nResep }, { n: nOrder }] = await Promise.all([
      queryOne('SELECT COUNT(*) AS n FROM tindakan WHERE kunjungan_id = ? AND deleted_at IS NULL', [id], conn),
      queryOne("SELECT COUNT(*) AS n FROM resep WHERE kunjungan_id = ? AND status <> 'BATAL'", [id], conn),
      queryOne("SELECT COUNT(*) AS n FROM order_penunjang WHERE kunjungan_id = ? AND status <> 'BATAL'", [id], conn),
    ]);
    if (nTindakan || nResep || nOrder) {
      throw Conflict('Kunjungan sudah memiliki tindakan / resep / order penunjang. Batalkan data pelayanan tersebut terlebih dahulu.');
    }

    // Tagihan: item (biaya admin) dihapus & tagihan BATAL. Tidak boleh jika sudah ada pembayaran. Tagihan yang
    // pernah FINAL (sudah dijurnal) → jurnal pendapatan dibalik & piutang dinolkan (billing/tagihan-batal.js).
    const tagihan = await queryOne('SELECT id FROM tagihan WHERE kunjungan_id = ? FOR UPDATE', [id], conn);
    if (tagihan) await batalkanTagihan(conn, tagihan.id, { alasan: `Kunjungan dibatalkan: ${alasan}`, hanyaStatus: ['TERBUKA', 'FINAL', 'LUNAS'] });

    await query("UPDATE kunjungan SET status = 'BATAL', alasan_batal = ?, waktu_selesai = ? WHERE id = ?", [alasan, formatDateTime(), id], conn);

    const antreanIds = (await query("SELECT id FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI' AND status NOT IN ('SELESAI','BATAL')", [id], conn)).map((a) => a.id);
    if (antreanIds.length) await query("UPDATE antrean SET status = 'BATAL' WHERE id IN (?)", [antreanIds], conn);
    await catatWaktu(conn, { kunjunganId: id, taskId: 99 });
    return { id, status: 'BATAL', antreanIds };
  });
  for (const aid of result.antreanIds) broadcast(await getAntrean(aid));
  emitEvent('kunjungan.batal', { kunjunganId: id });
  return { id: result.id, status: result.status };
}

// =============================================================================
// UBAH DATA ADMINISTRASI
// =============================================================================

export async function ubah(id, b, userId = null) {
  const antreanBerubah = [];
  let hasilJaminan = null;
  // No. kartu/NIK untuk penjamin BPJS → No. kartu 13 digit (di luar transaksi: ada panggilan VClaim).
  if (b.no_kartu) {
    const awal = await queryOne('SELECT penjamin_id, pasien_id FROM kunjungan WHERE id = ?', [id]);
    if (awal) await normalisasiNoKartuJaminan(b, { penjaminId: b.penjamin_id ?? awal.penjamin_id, pasienId: awal.pasien_id, penggunaId: userId });
  }
  await transaction(async (conn) => {
    const k = await queryOne(
      'SELECT id, status, jenis, unit_id, dokter_id, pasien_id, penjamin_id, kelas_hak_id, no_kartu, no_rujukan, no_sep, perujuk, waktu_daftar FROM kunjungan WHERE id = ? FOR UPDATE',
      [id],
      conn,
    );
    if (!k) throw NotFound('Kunjungan');
    // Data jaminan (penjamin/SEP/rujukan) boleh dikoreksi setelah pasien pulang selama tagihan masih terbuka;
    // data pelayanan lain (unit, dokter, keluhan, ...) terkunci setelah selesai / batal.
    const hanyaJaminan = Object.keys(b).every((f) => FIELD_JAMINAN.includes(f) || f === 'alasan');
    if (k.status === 'BATAL' || (k.status === 'SELESAI' && !hanyaJaminan)) throw Conflict('Kunjungan yang sudah selesai / batal tidak bisa diubah');
    const jaminan = await siapkanUbahJaminan(conn, k, b);
    // Rawat inap: unit mengikuti bed — pindah ruangan wajib lewat menu pindah kamar (bed & tarif kamar ikut).
    if (k.jenis === 'RI' && b.unit_id !== undefined && Number(b.unit_id) !== Number(k.unit_id)) {
      throw Conflict('Ruangan rawat inap diubah melalui menu Pindah Kamar (bed & tarif kamar ikut berpindah)');
    }
    if (k.jenis === 'RJ' && b.dokter_id === null) throw ValidationError({ dokter_id: 'Dokter wajib dipilih untuk rawat jalan' });
    if (b.dokter_id) {
      const dokter = await queryOne("SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [b.dokter_id], conn);
      if (!dokter) throw BadRequest('Dokter tidak ditemukan / tidak aktif');
    }

    if (b.unit_id !== undefined) {
      const unit = await queryOne('SELECT nama, jenis, aktif FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id], conn);
      if (!unit || !unit.aktif) throw NotFound('Unit');
      const expected = { RJ: ['POLI'], IGD: ['IGD'], RI: JENIS_UNIT_RAWAT }[k.jenis];
      if (!expected.includes(unit.jenis)) throw BadRequest('Unit tidak sesuai dengan jenis kunjungan');
      if (k.jenis === 'RJ' && Number(b.unit_id) !== Number(k.unit_id)) {
        // Pasien sudah dilayani di poli asal: antrean poli sudah berjalan & pelayanan tercatat di poli itu —
        // pindah poli lewat konsul / rujuk internal, bukan koreksi pendaftaran.
        if (k.status !== 'MENUNGGU' && k.status !== 'TERDAFTAR') {
          throw Conflict('Pasien sudah mulai dilayani di poli asal — gunakan konsul / rujuk internal untuk pindah poli');
        }
        // Aturan yang sama dengan pendaftaran: satu kunjungan aktif per poli per hari.
        const dup = await queryOne(
          `SELECT no_registrasi FROM kunjungan WHERE pasien_id = ? AND unit_id = ? AND jenis = 'RJ' AND id <> ?
             AND waktu_daftar >= ? AND waktu_daftar < ? AND status NOT IN ('SELESAI','BATAL') LIMIT 1`,
          [k.pasien_id, b.unit_id, id, `${k.waktu_daftar.slice(0, 10)} 00:00:00`, `${nextDay(k.waktu_daftar.slice(0, 10))} 00:00:00`],
          conn,
        );
        if (dup) throw Conflict(`Pasien sudah terdaftar di ${unit.nama} pada hari yang sama (No. ${dup.no_registrasi})`);
      }
    }
    if (b.penjamin_id !== undefined && !jaminan) {
      // Penjamin dikirim tetapi tidak berubah → cukup pastikan masih aktif.
      const pj = await queryOne('SELECT id FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [b.penjamin_id], conn);
      if (!pj) throw BadRequest('Penjamin tidak ditemukan / tidak aktif');
    }
    if (b.cara_masuk !== undefined) {
      const cm = await queryOne("SELECT kode FROM referensi WHERE kategori = 'CARA_MASUK' AND kode = ?", [b.cara_masuk], conn);
      if (!cm) throw BadRequest('Cara masuk tidak dikenal');
    }

    const cols = ['unit_id', 'dokter_id', 'penjamin_id', 'kelas_hak_id', 'cara_masuk', 'perujuk', 'no_rujukan', 'no_kartu', 'no_sep', 'keluhan_utama', 'catatan'].filter((c) => b[c] !== undefined);
    if (cols.length) {
      await query(`UPDATE kunjungan SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => b[c]), id], conn);
    }
    // Penjamin/SEP berubah → tagihan terbuka dihitung ulang + riwayat (lihat kunjungan.penjamin.js).
    if (jaminan) hasilJaminan = await selesaikanUbahJaminan(conn, k, jaminan, b.alasan, userId);

    // Rawat jalan: antrean poli yang masih aktif ikut menyesuaikan (pindah poli / ganti dokter),
    // agar pasien tidak tertinggal di antrean poli lama & kuota dokter terhitung benar.
    if (k.jenis === 'RJ') {
      const unitBaru = b.unit_id !== undefined && Number(b.unit_id) !== Number(k.unit_id) ? Number(b.unit_id) : null;
      const dokterBaru = b.dokter_id !== undefined && Number(b.dokter_id) !== Number(k.dokter_id) ? Number(b.dokter_id) : null;
      if (unitBaru || dokterBaru) {
        const a = await queryOne(
          "SELECT id, pasien_id, is_prioritas, sumber FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI' AND status IN ('MENUNGGU','DIPANGGIL','LEWAT') ORDER BY id DESC LIMIT 1 FOR UPDATE",
          [id],
          conn,
        );
        if (a && unitBaru) {
          // Nomor antrean berlaku per poli → nomor lama dibatalkan, nomor baru diterbitkan di poli tujuan
          // (keputusan petugas pendaftaran: tanpa cek kuota/jadwal).
          await query("UPDATE antrean SET status = 'BATAL' WHERE id = ?", [a.id], conn);
          const baru = await buatAntrean(conn, {
            jenis: 'POLI', unitId: unitBaru, nakesId: dokterBaru ?? k.dokter_id, isPrioritas: Boolean(a.is_prioritas),
            sumber: a.sumber, pasienId: a.pasien_id, kunjunganId: id, abaikanKuota: true,
          });
          antreanBerubah.push(a.id, baru.id);
        } else if (a && dokterBaru) {
          await query('UPDATE antrean SET nakes_id = ? WHERE id = ?', [dokterBaru, a.id], conn);
          antreanBerubah.push(a.id);
        }
      }
    }
  });
  for (const aid of antreanBerubah) broadcast(await getAntrean(aid));
  const out = await getById(id);
  if (hasilJaminan) out.perubahan_jaminan = { riwayat_id: hasilJaminan.riwayatId, harga_ulang: hasilJaminan.hargaUlang };
  return out;
}
