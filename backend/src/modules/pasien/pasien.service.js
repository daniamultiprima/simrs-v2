/**
 * Logika bisnis data pasien (Master Pasien Index).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { sinkronTeks } from '../alergi/alergi.service.js';
import { nextNoRM } from '../../core/numbering.js';
import { parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { AppError, Conflict, NotFound } from '../../core/errors.js';
import { hitungUmur } from '../../utils/date.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { ValidationError } from '../../core/errors.js';
import { cariNegara, normalBahasa, cekNik, namaNegara } from '../../core/standar/index.js';
import { peringatanNik } from '../../core/standar/db.js';
import { adaIndeks, kondisiAkhiranRm } from '../../core/cari.js';
import { klasifikasiCari } from './cari-identitas.js';

/** Kolom yang dikembalikan untuk daftar (ringkas, cepat). */
const LIST_COLUMNS = `p.id, p.no_rm, p.nik, p.no_bpjs, p.nama, p.jenis_kelamin, p.tempat_lahir, p.tanggal_lahir,
  p.no_hp, p.alamat, p.alergi, p.is_meninggal, p.created_at,
  (SELECT MAX(k.waktu_daftar) FROM kunjungan k WHERE k.pasien_id = p.id) AS kunjungan_terakhir`;

/** Tambahkan umur terhitung ke objek pasien. */
const withUmur = (p) => (p ? { ...p, umur: hitungUmur(p.tanggal_lahir) } : p);

/**
 * Cari pasien. Satu kotak pencarian bisa menerima:
 *  - No. RM (angka ≤ 10 digit) → cocok persis / awalan
 *  - NIK (16 digit) / No. BPJS (13 digit) → cocok persis
 *  - Nama → mengandung teks
 *  - Tanggal lahir "dd-mm-yyyy" → cocok persis
 */
export async function list(q, { tanpaTotal = false } = {}) {
  const paging = parsePaging(q, {
    sortable: { nama: 'p.nama', no_rm: 'p.no_rm', terbaru: 'p.id' },
    defaultSort: 'p.id',
    defaultDir: 'DESC',
  });
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  const s = paging.search;
  let dari = 'pasien p';

  if (s) {
    const tgl = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
    // NIK / No. BPJS / No. HP / No. RM boleh diketik dengan spasi atau tanda hubung (cari-identitas.js).
    const c = tgl ? { jenis: null } : klasifikasiCari(s);
    if (c.jenis === 'NIK') {
      where.push('p.nik = ?');
      params.push(c.angka);
    } else if (c.jenis === 'BPJS') {
      where.push(c.hp ? '(p.no_bpjs = ? OR p.no_hp IN (?))' : 'p.no_bpjs = ?');
      params.push(c.angka, ...(c.hp ? [c.hp] : []));
    } else if (c.jenis === 'RM' || (c.jenis === 'HP' && c.angka && c.angka.length <= 10)) {
      // No. RM lama dari data ganda yang sudah digabung tetap menemukan pasien tujuannya.
      // PERFORMA: no_rm unik → paling banyak satu pasien tujuan; diambil dulu agar kondisi
      // menjadi "akhiran RM (indeks no_rm_balik) ATAU id = x" (index merge, bukan pindai tabel).
      // Angka 08… ≤ 10 digit bisa No. RM ATAU No. HP → keduanya dicocokkan.
      const rm = await kondisiAkhiranRm('p', c.angka);
      const gabung = await queryOne('SELECT digabung_ke_id AS id FROM pasien WHERE no_rm = ? AND digabung_ke_id IS NOT NULL', [c.angka]);
      const bagian = [rm.sql, ...(gabung ? ['p.id = ?'] : []), ...(c.hp ? ['p.no_hp IN (?)'] : [])];
      where.push(bagian.length > 1 ? `(${bagian.join(' OR ')})` : rm.sql);
      params.push(...rm.params, ...(gabung ? [gabung.id] : []), ...(c.hp ? [c.hp] : []));
    } else if (c.jenis === 'HP') {
      where.push('p.no_hp IN (?)');
      params.push(c.hp);
    } else if (tgl) {
      where.push('p.tanggal_lahir = ?');
      params.push(`${tgl[3]}-${tgl[2]}-${tgl[1]}`);
    } else {
      where.push('p.nama LIKE ?');
      params.push(likeParam(s.toUpperCase()));
      // PERFORMA: LIKE '%teks%' dievaluasi pada indeks sempit (nama, deleted_at) — indeks penutup
      // untuk COUNT & pemilihan id — bukan memindai baris pasien yang lebar (core/cari.js).
      if (await adaIndeks('pasien', 'idx_pasien_nama_hapus')) dari = 'pasien p FORCE INDEX (idx_pasien_nama_hapus)';
    }
  }
  if (q.jenis_kelamin) {
    where.push('p.jenis_kelamin = ?');
    params.push(q.jenis_kelamin);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  // Deferred join: id halaman dipilih dulu (lewat indeks), baru 20 baris lengkap diambil.
  const sqlRows =
    dari === 'pasien p'
      ? `SELECT ${LIST_COLUMNS} FROM pasien p ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`
      : `SELECT ${LIST_COLUMNS} FROM pasien p JOIN (SELECT p.id FROM ${dari} ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?) pilih ON pilih.id = p.id ${paging.orderSql}`;
  const [rows, count] = await Promise.all([
    query(sqlRows, [...params, paging.limit, paging.offset]),
    // Combobox (/pasien/options) tidak memakai total → COUNT(*) dilewati.
    tanpaTotal ? null : queryOne(`SELECT COUNT(*) AS total FROM ${dari} ${whereSql}`, params),
  ]);
  return { rows: rows.map(withUmur), meta: tanpaTotal ? null : pageMeta(paging, count.total) };
}

/** Detail pasien lengkap + kontak + nama wilayah + penjamin default. */
export async function getById(id) {
  const pasien = await queryOne(
    `SELECT p.*, pj.nama AS penjamin_nama,
            kel.nama AS kelurahan_nama, kec.nama AS kecamatan_nama, kab.nama AS kabupaten_nama, prov.nama AS provinsi_nama,
            ag.nama AS agama_nama, pk.nama AS pekerjaan_nama, pd.nama AS pendidikan_nama, sk.nama AS status_kawin_nama,
            (SELECT CONCAT_WS(', ', d.nama, c.nama, b.nama, a.nama) FROM wilayah d JOIN wilayah c ON c.kode = d.induk_kode
               JOIN wilayah b ON b.kode = c.induk_kode JOIN wilayah a ON a.kode = b.induk_kode
              WHERE d.kode = p.kelurahan_domisili_kode) AS domisili_wilayah
       FROM pasien p
       LEFT JOIN penjamin pj ON pj.id = p.penjamin_id
       LEFT JOIN wilayah kel  ON kel.kode = p.kelurahan_kode
       LEFT JOIN wilayah kec  ON kec.kode = kel.induk_kode
       LEFT JOIN wilayah kab  ON kab.kode = kec.induk_kode
       LEFT JOIN wilayah prov ON prov.kode = kab.induk_kode
       LEFT JOIN referensi ag ON ag.kategori = 'AGAMA' AND ag.kode = p.agama
       LEFT JOIN referensi pk ON pk.kategori = 'PEKERJAAN' AND pk.kode = p.pekerjaan
       LEFT JOIN referensi pd ON pd.kategori = 'PENDIDIKAN' AND pd.kode = p.pendidikan
       LEFT JOIN referensi sk ON sk.kategori = 'STATUS_KAWIN' AND sk.kode = p.status_kawin
      WHERE p.id = ? AND p.deleted_at IS NULL`,
    [id],
  );
  if (!pasien) {
    // Data ganda yang sudah digabung → beri tahu tujuan agar layar detail bisa mengarahkan ulang.
    const g = await queryOne('SELECT p.no_rm, p.digabung_ke_id, t.no_rm AS no_rm_tujuan FROM pasien p LEFT JOIN pasien t ON t.id = p.digabung_ke_id WHERE p.id = ? AND p.digabung_ke_id IS NOT NULL', [id]);
    if (g) throw new AppError(410, 'PASIEN_DIGABUNG', `Data pasien No. RM ${g.no_rm} sudah digabung ke No. RM ${g.no_rm_tujuan}`, { digabung_ke_id: g.digabung_ke_id, no_rm: g.no_rm_tujuan });
    throw NotFound('Pasien');
  }
  pasien.kontak = await query('SELECT * FROM pasien_kontak WHERE pasien_id = ? ORDER BY is_penanggung DESC, id', [id]);
  return withUmur(pasien);
}

/** Cek NIK / No. BPJS / No. paspor-KITAS (WNA) duplikat (kecuali pasien itu sendiri). */
async function assertUnique({ nik, no_bpjs, no_identitas_lain, kewarganegaraan_kode }, exceptId = 0, conn) {
  // WNA: paspor/KITAS adalah identitas utamanya — tanpa cek ini orang yang sama bisa
  // mendapat dua No. RM. Nomor paspor unik per negara penerbit (bila negara diketahui).
  if (no_identitas_lain) {
    const dup = await queryOne(
      `SELECT no_rm, nama FROM pasien WHERE no_identitas_lain = ? AND id <> ? AND deleted_at IS NULL
          AND (? IS NULL OR kewarganegaraan_kode IS NULL OR kewarganegaraan_kode = ?)`,
      [no_identitas_lain, exceptId, kewarganegaraan_kode ?? null, kewarganegaraan_kode ?? null],
      conn,
    );
    if (dup) throw Conflict(`No. paspor / KITAS sudah terdaftar atas nama ${dup.nama} (No. RM ${dup.no_rm})`);
  }
  if (nik) {
    const dup = await queryOne('SELECT no_rm, nama FROM pasien WHERE nik = ? AND id <> ? AND deleted_at IS NULL', [nik, exceptId], conn);
    if (dup) throw Conflict(`NIK sudah terdaftar atas nama ${dup.nama} (No. RM ${dup.no_rm})`);
  }
  if (no_bpjs) {
    const dup = await queryOne('SELECT no_rm, nama FROM pasien WHERE no_bpjs = ? AND id <> ? AND deleted_at IS NULL', [no_bpjs, exceptId], conn);
    if (dup) throw Conflict(`No. BPJS sudah terdaftar atas nama ${dup.nama} (No. RM ${dup.no_rm})`);
  }
}

const PASIEN_COLUMNS = [
  'nik', 'jenis_identitas_lain', 'no_identitas_lain', 'no_bpjs', 'nama', 'jenis_kelamin', 'tempat_lahir', 'tanggal_lahir', 'jam_lahir', 'golongan_darah', 'rhesus', 'agama',
  'pendidikan', 'pekerjaan', 'status_kawin', 'suku', 'bahasa', 'kewarganegaraan', 'nama_ibu', 'no_hp', 'telepon_rumah', 'email',
  'alamat', 'rt', 'rw', 'kelurahan_kode', 'kode_pos', 'kewarganegaraan_kode', 'bahasa_kode',
  'domisili_sama', 'alamat_domisili', 'rt_domisili', 'rw_domisili', 'kelurahan_domisili_kode', 'kode_pos_domisili', 'alergi', 'penjamin_id', 'catatan',
  // Bayi lahir di RS (migrasi 633, P2-17): tautan ibu & urutan lahir kembar — diisi modul KIA (kelahiran).
  'ibu_pasien_id', 'kelahiran_ke',
];

/**
 * Standar data: lengkapi kode ISO dari isian nama (dan sebaliknya).
 *  - kewarganegaraan (nama) ↔ kewarganegaraan_kode (ISO 3166-1 alpha-2). Nama dibakukan
 *    ("indonesia"/"WNI" → "Indonesia") karena alur lain membandingkan dengan 'Indonesia'.
 *  - bahasa (teks bebas KMK) → bahasa (nama baku) + bahasa_kode (BCP 47).
 */
export function lengkapiKodeStandar(data) {
  if (data.kewarganegaraan_kode) {
    data.kewarganegaraan = namaNegara(data.kewarganegaraan_kode);
  } else if (data.kewarganegaraan !== undefined) {
    const n = cariNegara(data.kewarganegaraan);
    data.kewarganegaraan_kode = n?.alpha2 ?? null;
    if (n) data.kewarganegaraan = n.nama;
  }
  if (data.bahasa !== undefined && data.bahasa_kode === undefined) {
    const b = normalBahasa(data.bahasa);
    data.bahasa = b.nama;
    data.bahasa_kode = b.kode;
  }
  return data;
}

/** Peringatan standar data (tidak memblokir): NIK vs tanggal lahir/jenis kelamin/wilayah. */
export async function peringatanPasien(data, conn) {
  if (!data?.nik) return [];
  return peringatanNik(data.nik, { tanggal_lahir: data.tanggal_lahir, jenis_kelamin: data.jenis_kelamin }, conn);
}

async function saveKontak(conn, pasienId, kontak) {
  if (!kontak) return;
  // Form ubah pasien tidak menampilkan NIK kontak → NIK lama dipertahankan bila kontak yang sama
  // (nama + hubungan) dikirim tanpa field `nik` (sebelumnya NIK penanggung jawab hilang tiap edit).
  const lama = await query('SELECT nama, hubungan, nik FROM pasien_kontak WHERE pasien_id = ?', [pasienId], conn);
  for (const k of kontak) {
    if (k.nik !== undefined) continue;
    const sama = lama.find((l) => l.nik && l.nama.toUpperCase() === String(k.nama ?? '').toUpperCase() && l.hubungan === k.hubungan);
    if (sama) k.nik = sama.nik;
  }
  await query('DELETE FROM pasien_kontak WHERE pasien_id = ?', [pasienId], conn);
  for (const k of kontak) {
    await query(
      'INSERT INTO pasien_kontak (pasien_id, nama, hubungan, nik, no_hp, alamat, is_penanggung) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [pasienId, k.nama, k.hubungan, k.nik ?? null, k.no_hp ?? null, k.alamat ?? null, k.is_penanggung ? 1 : 0],
      conn,
    );
  }
}

/**
 * Daftarkan pasien baru + buat No. RM otomatis.
 * Bisa dipanggil dengan `conn` dari transaksi lain (mis. pendaftaran kunjungan).
 * @param {{ allowNoNik?: boolean }} [opts] allowNoNik: lewati aturan wajib NIK
 *        (khusus pasien gawat darurat tanpa identitas / "Mr. X").
 */
export async function create(data, userId, outerConn, opts = {}) {
  const run = async (conn) => {
    lengkapiKodeStandar(data);
    await assertUnique(data, 0, conn);
    const sistem = await getSetting('sistem');
    if (sistem.wajib_nik && !opts.allowNoNik && !data.nik && (data.kewarganegaraan ?? 'Indonesia') === 'Indonesia') {
      // Tetap boleh tanpa NIK untuk bayi (< 1 tahun) — identifikasi lewat nama ibu.
      const umur = hitungUmur(data.tanggal_lahir);
      if (umur.tahun >= 1) throw Conflict('NIK wajib diisi untuk WNI berusia ≥ 1 tahun (sesuai pengaturan RS)');
    }
    // WNA tanpa NIK wajib punya identitas lain (paspor/KITAS) — KMK 1423/2022.
    if (!data.nik && (data.kewarganegaraan ?? 'Indonesia') !== 'Indonesia' && !opts.allowNoNik && !data.no_identitas_lain) {
      throw Conflict('Pasien WNA wajib mengisi nomor paspor / KITAS');
    }
    const noRm = await nextNoRM(conn, sistem.panjang_no_rm);
    const cols = PASIEN_COLUMNS.filter((c) => data[c] !== undefined);
    const r = await query(
      `INSERT INTO pasien (no_rm, ${cols.join(', ')}, created_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`,
      [noRm, ...cols.map((c) => data[c]), userId],
      conn,
    );
    await saveKontak(conn, r.insertId, data.kontak);
    // [Alergi terstruktur] teks alergi → baris pasien_alergi BELUM_TERKONFIRMASI; pasien.alergi = ringkasan turunan.
    if (data.alergi !== undefined) await sinkronTeks(conn, r.insertId, data.alergi, { userId, sumber: opts.sumberAlergi ?? 'PASIEN' });
    // SATUSEHAT: cari IHS Number otomatis setelah commit (lihat modules/satusehat/module.js).
    onCommit(conn, () => emitEvent('pasien.dibuat', { pasienId: r.insertId }));
    return { id: r.insertId, no_rm: noRm };
  };
  return outerConn ? run(outerConn) : transaction(run);
}

export async function update(id, data, opts = {}) {
  return transaction(async (conn) => {
    const exists = await queryOne('SELECT id, nik FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!exists) throw NotFound('Pasien');
    // NIK lama yang tidak berstruktur standar tetap boleh dipertahankan; NIK BARU wajib valid.
    if (data.nik && data.nik !== exists.nik) {
      const pesan = cekNik(data.nik);
      if (pesan) throw ValidationError({ nik: pesan });
    }
    lengkapiKodeStandar(data);
    await assertUnique(data, id, conn);
    const cols = PASIEN_COLUMNS.filter((c) => data[c] !== undefined);
    if (cols.length) {
      await query(`UPDATE pasien SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => data[c]), id], conn);
    }
    await saveKontak(conn, id, data.kontak);
    // [Alergi terstruktur] teks hanya MENAMBAH alergi (tidak menghapus); ringkasan dihitung ulang dari baris.
    if (data.alergi !== undefined) await sinkronTeks(conn, id, data.alergi, { userId: opts.userId ?? null, sumber: 'PETUGAS' });
    // NIK / data ibu berubah → SATUSEHAT mencoba lagi mencari IHS Number.
    if (data.nik !== undefined || data.kontak) onCommit(conn, () => emitEvent('pasien.diubah', { pasienId: id }));
  });
}

/**
 * Hapus pasien — hanya jika BELUM pernah berkunjung (salah input).
 * Pasien yang sudah punya rekam medis tidak boleh dihapus (wajib disimpan
 * sesuai PMK 24/2022); gunakan fitur gabung data duplikat (merge) sebagai gantinya.
 */
export async function remove(id) {
  const n = await queryOne('SELECT COUNT(*) AS n FROM kunjungan WHERE pasien_id = ?', [id]);
  if (n.n > 0) throw Conflict('Pasien sudah memiliki riwayat kunjungan sehingga rekam medisnya tidak boleh dihapus');
  // Dokumen lain yang melekat langsung ke pasien (tanpa kunjungan): resep luar, surat, rujukan, booking portal.
  const lain = await queryOne(
    `SELECT (SELECT COUNT(*) FROM resep WHERE pasien_id = ?) + (SELECT COUNT(*) FROM surat WHERE pasien_id = ? AND deleted_at IS NULL)
          + (SELECT COUNT(*) FROM rujukan WHERE pasien_id = ? AND deleted_at IS NULL)
          + (SELECT COUNT(*) FROM portal_booking WHERE pasien_id = ? AND status IN ('DIPESAN','CHECKIN')) AS n`,
    [id, id, id, id],
  );
  if (Number(lain.n) > 0) throw Conflict('Pasien sudah memiliki resep / surat / rujukan / booking sehingga datanya tidak boleh dihapus');
  // NIK berindeks UNIQUE (termasuk baris terhapus) → kosongkan agar orang yang sama bisa didaftarkan
  // ulang dengan benar; NIK lama dicatat di catatan (jejak) — urutan SET penting: catatan dulu.
  const r = await query(
    `UPDATE pasien SET catatan = IF(nik IS NULL, catatan, CONCAT_WS(' | ', catatan, CONCAT('NIK sebelum dihapus: ', nik))),
            nik = NULL, deleted_at = NOW()
      WHERE id = ? AND deleted_at IS NULL`,
    [id],
  );
  if (!r.affectedRows) throw NotFound('Pasien');
}

/** Riwayat kunjungan pasien (terbaru dulu). */
export async function riwayat(pasienId, limit = 50) {
  return query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_selesai, k.cara_pulang,
            u.nama AS unit_nama, n.nama AS dokter_nama, pj.nama AS penjamin_nama,
            (SELECT GROUP_CONCAT(CONCAT(d.icd10_kode, ' ', i.nama) ORDER BY d.tipe SEPARATOR '; ')
               FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = k.id) AS diagnosa
       FROM kunjungan k
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN nakes n ON n.id = k.dokter_id
      WHERE k.pasien_id = ?
      ORDER BY k.waktu_daftar DESC LIMIT ?`,
    [pasienId, limit],
  );
}
