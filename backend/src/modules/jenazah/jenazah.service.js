/**
 * PEMULASARAAN JENAZAH — logika bisnis.
 *
 * Sumber register:
 *   1. Pasien meninggal di RS → otomatis (event 'kunjungan.selesai' dengan cara
 *      pulang MENINGGAL / keadaan pulang MENINGGAL_*) → register DITERIMA.
 *   2. DOA (death on arrival) & kiriman luar → input manual. Jenazah tanpa
 *      identitas boleh didaftarkan dengan nama sementara + ciri-ciri.
 *
 * Alur:  DITERIMA ──simpan──▶ DISIMPAN ⇄ DIPULASARA ──serah terima──▶ DISERAHKAN
 *           └── batal (hanya register keliru, sebelum ada tindakan) ──▶ BATAL
 *
 * Aturan penting:
 *  - Slot (lemari pendingin/meja) hanya untuk satu jenazah aktif sekaligus.
 *  - Serah terima DITOLAK selama permintaan visum/otopsi penyidik belum selesai.
 *  - Serah terima TIDAK memeriksa pelunasan tagihan: jenazah tidak boleh ditahan
 *    karena biaya (prinsip kemanusiaan & hak keluarga).
 *  - Surat kematian dibuat di modul Surat; di sini hanya DITAUTKAN.
 *  - Penagihan: KUNJUNGAN → item masuk tagihan kunjungan saat meninggal (harus
 *    masih TERBUKA); TERPISAH → tagihan mandiri (penjamin Umum) milik register ini.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { addItem, ensureTagihanKunjungan, recalc, removeItemByRef } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { formatDate, formatDateTime } from '../../utils/date.js';

export const STATUS = ['DITERIMA', 'DISIMPAN', 'DIPULASARA', 'DISERAHKAN', 'BATAL'];
export const TRANSISI = {
  DITERIMA: ['DISIMPAN', 'DIPULASARA', 'DISERAHKAN', 'BATAL'],
  DISIMPAN: ['DIPULASARA', 'DISERAHKAN'],
  DIPULASARA: ['DISIMPAN', 'DISERAHKAN'],
  DISERAHKAN: [],
  BATAL: [],
};

/** Lempar 409 bila perpindahan status tidak sah (fungsi murni, diuji). */
export function assertTransisi(dari, ke) {
  if (!(TRANSISI[dari] ?? []).includes(ke)) throw Conflict(`Status jenazah ${dari} tidak bisa diubah menjadi ${ke}`);
}

/** Apakah kunjungan berakhir dengan kematian? (fungsi murni) */
export function isPulangMeninggal(k) {
  return k?.cara_pulang === 'MENINGGAL' || String(k?.keadaan_pulang ?? '').startsWith('MENINGGAL');
}

/** Asal register dari jenis kunjungan. */
export const asalDariJenis = (jenis) => ({ RI: 'RAWAT_INAP', IGD: 'IGD', RJ: 'RAWAT_JALAN' })[jenis] ?? 'RAWAT_JALAN';

/**
 * Prasyarat serah terima (fungsi murni, diuji). Mengembalikan pesan galat atau null.
 * Status tagihan sengaja TIDAK diperiksa.
 */
export function cekSerahTerima(j, data) {
  if (j.forensik_status === 'DIMINTA') return 'Pemeriksaan forensik (visum/otopsi) atas permintaan penyidik belum selesai — jenazah belum boleh diserahkan';
  if (!data?.penerima_nama) return 'Nama penerima jenazah wajib diisi';
  if (!data?.penerima_hubungan) return 'Hubungan penerima dengan almarhum wajib diisi';
  if (data.penerima_nik && !/^\d{16}$/.test(data.penerima_nik)) return 'NIK penerima harus 16 digit angka';
  if (!j.identitas_diketahui && !/polisi|polri|polsek|polres|dinas|instansi|sosial/i.test(`${data.penerima_hubungan} ${data.penerima_nama}`)) {
    return 'Jenazah tanpa identitas hanya dapat diserahkan kepada keluarga yang telah teridentifikasi atau instansi berwenang (kepolisian/dinas sosial) — lengkapi identitas terlebih dahulu';
  }
  return null;
}

/** Lama penyimpanan dalam hari (pembulatan ke atas, min 1 bila sudah masuk slot). */
export function lamaSimpanHari(masuk, keluar = null, now = new Date()) {
  if (!masuk) return 0;
  const a = new Date(String(masuk).replace(' ', 'T')).getTime();
  const b = keluar ? new Date(String(keluar).replace(' ', 'T')).getTime() : now.getTime();
  return Math.max(1, Math.ceil((b - a) / 86_400_000));
}

const COLS = `j.*, p.no_rm, p.tanggal_lahir, s.kode AS slot_kode, s.nama AS slot_nama,
  sk.no_surat AS surat_kematian_no, k.no_registrasi, u.nama AS unit_nama, pg.nama AS petugas_serah_nama,
  t.no_tagihan, t.status AS tagihan_status`;
const FROM = `jenazah j
  LEFT JOIN pasien p ON p.id = j.pasien_id
  LEFT JOIN jenazah_slot s ON s.id = j.slot_id
  LEFT JOIN surat sk ON sk.id = j.surat_kematian_id
  LEFT JOIN kunjungan k ON k.id = j.kunjungan_id
  LEFT JOIN unit u ON u.id = k.unit_id
  LEFT JOIN pengguna pg ON pg.id = j.petugas_serah_id
  LEFT JOIN tagihan t ON t.id = COALESCE(j.tagihan_id, (SELECT t2.id FROM tagihan t2 WHERE t2.kunjungan_id = j.kunjungan_id AND j.penagihan = 'KUNJUNGAN'))`;

export async function list({ status, q, dari, sampai, limit = 200 }) {
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('j.status IN (?)');
    params.push(String(status).split(','));
  } else where.push("j.status <> 'BATAL'");
  if (dari) {
    where.push('j.waktu_diterima >= ?');
    params.push(`${dari} 00:00:00`);
  }
  if (sampai) {
    where.push('j.waktu_diterima <= ?');
    params.push(`${sampai} 23:59:59`);
  }
  if (q) {
    where.push('(j.nama LIKE ? OR p.no_rm LIKE ? OR j.no_register LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  return query(`SELECT ${COLS} FROM ${FROM} WHERE ${where.join(' AND ')} ORDER BY FIELD(j.status,'DITERIMA','DISIMPAN','DIPULASARA','DISERAHKAN','BATAL'), j.waktu_diterima DESC LIMIT ?`, [...params, limit]);
}

export async function get(id, conn) {
  const j = await queryOne(`SELECT ${COLS} FROM ${FROM} WHERE j.id = ?`, [id], conn);
  if (!j) throw NotFound('Register jenazah');
  j.layanan = await query(
    `SELECT jl.*, l.kode AS layanan_kode, l.nama AS layanan_nama FROM jenazah_layanan jl JOIN layanan l ON l.id = jl.layanan_id
      WHERE jl.jenazah_id = ? AND jl.deleted_at IS NULL ORDER BY jl.waktu`,
    [id],
    conn,
  );
  j.lama_simpan_hari = lamaSimpanHari(j.masuk_slot_at, j.keluar_slot_at);
  return j;
}

/** Papan slot: setiap slot + jenazah yang sedang menempatinya. */
export function papan() {
  return query(
    `SELECT s.*, j.id AS jenazah_id, j.no_register, j.nama AS jenazah_nama, j.status AS jenazah_status, j.masuk_slot_at
       FROM jenazah_slot s
       LEFT JOIN jenazah j ON j.slot_id = s.id AND j.status IN ('DISIMPAN','DIPULASARA')
      WHERE s.aktif = 1 ORDER BY s.jenis, s.kode`,
  );
}

/** Surat kematian (modul Surat) milik pasien — untuk ditautkan. */
export function suratKematianPasien(pasienId) {
  return query("SELECT id, no_surat, tanggal FROM surat WHERE pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL ORDER BY tanggal DESC, id DESC", [pasienId]);
}

async function assertSurat(conn, suratId, pasienId) {
  if (!suratId) return;
  const s = await queryOne("SELECT id, pasien_id FROM surat WHERE id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL", [suratId], conn);
  if (!s) throw BadRequest('Surat keterangan kematian tidak ditemukan');
  if (pasienId && Number(s.pasien_id) !== Number(pasienId)) throw BadRequest('Surat kematian bukan milik pasien ini');
}

/**
 * Buat register otomatis dari kunjungan yang berakhir meninggal. Idempoten
 * (kunjungan_id UNIK). Mengembalikan id register atau null bila bukan kematian.
 */
export async function registerDariKunjungan(kunjunganId) {
  return transaction(async (conn) => {
    const k = await queryOne(
      `SELECT k.id, k.jenis, k.pasien_id, k.cara_pulang, k.keadaan_pulang, k.waktu_selesai, p.nama, p.jenis_kelamin, p.agama
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
      [kunjunganId],
      conn,
    );
    if (!k || !isPulangMeninggal(k)) return null;
    const ada = await queryOne('SELECT id FROM jenazah WHERE kunjungan_id = ?', [k.id], conn);
    if (ada) return ada.id;
    // Pasien yang sama sudah punya register aktif (mis. didaftarkan manual sebagai DOA) → jangan dobel.
    const aktif = await queryOne("SELECT id FROM jenazah WHERE pasien_id = ? AND status <> 'BATAL' LIMIT 1", [k.pasien_id], conn);
    if (aktif) return aktif.id;
    const surat = await queryOne("SELECT id FROM surat WHERE pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL ORDER BY id DESC LIMIT 1", [k.pasien_id], conn);
    const no = await nextDailyNo(conn, 'JNZ');
    const r = await query(
      `INSERT INTO jenazah (no_register, asal, pasien_id, kunjungan_id, nama, jenis_kelamin, agama, waktu_meninggal, waktu_diterima, surat_kematian_id, penagihan, catatan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'KUNJUNGAN', 'Dibuat otomatis dari pemulangan pasien meninggal')`,
      [no, asalDariJenis(k.jenis), k.pasien_id, k.id, k.nama, k.jenis_kelamin ?? 'TIDAK_DIKETAHUI', k.agama ?? null, k.waktu_selesai, k.waktu_selesai ?? formatDateTime(), surat?.id ?? null],
      conn,
    );
    return r.insertId;
  });
}

/** Register manual (DOA / kiriman luar / pasien RS yang belum terdaftar otomatis). */
export async function buat(b, user) {
  return transaction(async (conn) => {
    let nama = b.nama ?? null;
    let jk = b.jenis_kelamin ?? 'TIDAK_DIKETAHUI';
    let agama = b.agama ?? null;
    if (b.pasien_id) {
      const p = await queryOne('SELECT id, nama, jenis_kelamin, agama FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id], conn);
      if (!p) throw NotFound('Pasien');
      const aktif = await queryOne("SELECT no_register FROM jenazah WHERE pasien_id = ? AND status <> 'BATAL' LIMIT 1", [b.pasien_id], conn);
      if (aktif) throw Conflict(`Pasien sudah memiliki register jenazah ${aktif.no_register}`);
      nama = p.nama;
      jk = p.jenis_kelamin ?? jk;
      agama = agama ?? p.agama;
    } else if (b.identitas_diketahui !== false && !nama) {
      throw BadRequest('Nama jenazah wajib diisi (atau tandai "tanpa identitas")');
    }
    if (b.identitas_diketahui === false) {
      if (!b.ciri_ciri) throw BadRequest('Ciri-ciri jenazah tanpa identitas wajib dicatat');
      nama = nama || 'Tanpa identitas (Mr./Mrs. X)';
    }
    if (b.kunjungan_id) {
      const k = await queryOne('SELECT id, pasien_id FROM kunjungan WHERE id = ?', [b.kunjungan_id], conn);
      if (!k || Number(k.pasien_id) !== Number(b.pasien_id)) throw BadRequest('Kunjungan tidak sesuai dengan pasien');
      if (await queryOne('SELECT id FROM jenazah WHERE kunjungan_id = ?', [k.id], conn)) throw Conflict('Kunjungan ini sudah memiliki register jenazah');
    }
    await assertSurat(conn, b.surat_kematian_id, b.pasien_id);
    if (b.waktu_meninggal && b.waktu_diterima && b.waktu_meninggal > b.waktu_diterima) throw BadRequest('Waktu meninggal tidak boleh setelah waktu diterima');
    const no = await nextDailyNo(conn, 'JNZ');
    const r = await query(
      `INSERT INTO jenazah (no_register, asal, pasien_id, kunjungan_id, identitas_diketahui, nama, jenis_kelamin, perkiraan_umur, ciri_ciri, agama,
         waktu_meninggal, waktu_diterima, pengantar, asal_instansi, surat_kematian_id, penagihan, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.asal, b.pasien_id ?? null, b.kunjungan_id ?? null, b.identitas_diketahui === false ? 0 : 1, nama, jk, b.perkiraan_umur ?? null, b.ciri_ciri ?? null, agama,
        b.waktu_meninggal ?? null, b.waktu_diterima ?? formatDateTime(), b.pengantar ?? null, b.asal_instansi ?? null, b.surat_kematian_id ?? null,
        b.kunjungan_id ? 'KUNJUNGAN' : 'TERPISAH', b.catatan ?? null, user.id],
      conn,
    );
    return r.insertId;
  });
}

const UBAH_KOLOM = ['nama', 'jenis_kelamin', 'perkiraan_umur', 'ciri_ciri', 'agama', 'waktu_meninggal', 'pengantar', 'asal_instansi', 'surat_kematian_id', 'catatan', 'penagihan'];

export async function ubah(id, b) {
  return transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jenazah WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Register jenazah');
    if (['DISERAHKAN', 'BATAL'].includes(j.status)) throw Conflict(`Register sudah ${j.status.toLowerCase()}`);
    if (b.surat_kematian_id !== undefined) await assertSurat(conn, b.surat_kematian_id, j.pasien_id);
    if (b.penagihan === 'KUNJUNGAN' && !j.kunjungan_id) throw BadRequest('Register tanpa kunjungan hanya bisa ditagih terpisah');
    if (b.penagihan && b.penagihan !== j.penagihan) {
      const n = await queryOne('SELECT COUNT(*) AS n FROM jenazah_layanan WHERE jenazah_id = ? AND deleted_at IS NULL', [id], conn);
      if (n.n) throw Conflict('Cara penagihan tidak bisa diubah setelah ada layanan ditagihkan');
    }
    const sets = [];
    const params = [];
    for (const c of UBAH_KOLOM) {
      if (b[c] === undefined) continue;
      sets.push(`${c} = ?`);
      params.push(b[c]);
    }
    // Identitas dilengkapi (jenazah tanpa identitas teridentifikasi keluarga/polisi).
    if (b.identitas_diketahui !== undefined) {
      sets.push('identitas_diketahui = ?');
      params.push(b.identitas_diketahui ? 1 : 0);
    }
    if (sets.length) await query(`UPDATE jenazah SET ${sets.join(', ')} WHERE id = ?`, [...params, id], conn);
  });
}

export async function simpanKeSlot(id, slotId) {
  return transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jenazah WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Register jenazah');
    if (j.status !== 'DISIMPAN') assertTransisi(j.status, 'DISIMPAN');
    const s = await queryOne('SELECT * FROM jenazah_slot WHERE id = ? FOR UPDATE', [slotId], conn);
    if (!s || !s.aktif) throw BadRequest('Slot tidak ditemukan / tidak aktif');
    if (s.kondisi !== 'BAIK') throw Conflict(`Slot ${s.kode} sedang ${s.kondisi.toLowerCase()}`);
    const isi = await queryOne("SELECT no_register FROM jenazah WHERE slot_id = ? AND status IN ('DISIMPAN','DIPULASARA') AND id <> ?", [slotId, id], conn);
    if (isi) throw Conflict(`Slot ${s.kode} sedang dipakai jenazah ${isi.no_register}`);
    // Pindah slot mempertahankan waktu masuk pertama (lama simpan dihitung sejak awal).
    await query("UPDATE jenazah SET status = 'DISIMPAN', slot_id = ?, masuk_slot_at = COALESCE(masuk_slot_at, NOW()) WHERE id = ?", [slotId, id], conn);
  });
}

export async function pulasara(id) {
  return transaction(async (conn) => {
    const j = await queryOne('SELECT status FROM jenazah WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Register jenazah');
    assertTransisi(j.status, 'DIPULASARA');
    await query("UPDATE jenazah SET status = 'DIPULASARA' WHERE id = ?", [id], conn);
  });
}

export async function mintaForensik(id, b) {
  return transaction(async (conn) => {
    const j = await queryOne('SELECT status, forensik_status FROM jenazah WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Register jenazah');
    if (['DISERAHKAN', 'BATAL'].includes(j.status)) throw Conflict('Jenazah sudah diserahkan / register batal');
    if (j.forensik_status === 'DIMINTA') throw Conflict('Permintaan forensik sebelumnya belum selesai');
    await query(
      "UPDATE jenazah SET forensik_jenis = ?, forensik_status = 'DIMINTA', penyidik_instansi = ?, penyidik_no_surat = ?, penyidik_tgl_surat = ?, forensik_selesai_at = NULL, forensik_catatan = NULL WHERE id = ?",
      [b.jenis, b.penyidik_instansi, b.penyidik_no_surat, b.penyidik_tgl_surat, id],
      conn,
    );
  });
}

export async function selesaiForensik(id, catatan) {
  const r = await query("UPDATE jenazah SET forensik_status = 'SELESAI', forensik_selesai_at = NOW(), forensik_catatan = ? WHERE id = ? AND forensik_status = 'DIMINTA'", [catatan ?? null, id]);
  if (!r.affectedRows) throw Conflict('Tidak ada permintaan forensik yang berjalan');
}

export async function serahTerima(id, b, user) {
  return transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jenazah WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Register jenazah');
    assertTransisi(j.status, 'DISERAHKAN');
    const galat = cekSerahTerima(j, b);
    if (galat) throw Conflict(galat);
    if (b.surat_kematian_id) await assertSurat(conn, b.surat_kematian_id, j.pasien_id);
    await query(
      `UPDATE jenazah SET status = 'DISERAHKAN', serah_at = ?, penerima_nama = ?, penerima_nik = ?, penerima_hubungan = ?, penerima_hp = ?,
              penerima_alamat = ?, tujuan = ?, transportasi = ?, ambulans_keterangan = ?, barang_titipan = ?, petugas_serah_id = ?,
              surat_kematian_id = COALESCE(?, surat_kematian_id), keluar_slot_at = IF(masuk_slot_at IS NULL, NULL, NOW())
        WHERE id = ?`,
      [b.serah_at ?? formatDateTime(), b.penerima_nama, b.penerima_nik ?? null, b.penerima_hubungan, b.penerima_hp ?? null, b.penerima_alamat ?? null,
        b.tujuan ?? null, b.transportasi ?? null, b.ambulans_keterangan ?? null, b.barang_titipan ?? null, user.id, b.surat_kematian_id ?? null, id],
      conn,
    );
  });
}

export async function batal(id, alasan) {
  return transaction(async (conn) => {
    const j = await queryOne('SELECT status FROM jenazah WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Register jenazah');
    assertTransisi(j.status, 'BATAL');
    const n = await queryOne('SELECT COUNT(*) AS n FROM jenazah_layanan WHERE jenazah_id = ? AND deleted_at IS NULL', [id], conn);
    if (n.n) throw Conflict('Hapus layanan yang sudah ditagihkan terlebih dahulu');
    await query("UPDATE jenazah SET status = 'BATAL', alasan_batal = ? WHERE id = ?", [alasan, id], conn);
  });
}

/** Tagihan tujuan item layanan (dibuat bila perlu). Di dalam transaksi. */
async function tagihanTujuan(conn, j) {
  if (j.penagihan === 'KUNJUNGAN' && j.kunjungan_id) return null; // pakai addItem (tagihan kunjungan)
  if (j.tagihan_id) {
    const t = await queryOne('SELECT id, status FROM tagihan WHERE id = ? FOR UPDATE', [j.tagihan_id], conn);
    if (t.status !== 'TERBUKA') throw Conflict('Tagihan pemulasaraan sudah difinalkan/dibayar. Minta kasir membuka kembali tagihan.');
    return t.id;
  }
  const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 ORDER BY id LIMIT 1", [], conn);
  if (!pj) throw BadRequest('Penjamin Umum belum tersedia di master');
  const no = await nextDailyNo(conn, 'INV');
  const r = await query('INSERT INTO tagihan (no_tagihan, penjamin_id) VALUES (?, ?)', [no, pj.id], conn);
  await query('UPDATE jenazah SET tagihan_id = ? WHERE id = ?', [r.insertId, j.id], conn);
  return r.insertId;
}

/** Layanan pemulasaraan yang boleh ditagihkan (kode JNZ-*) + tarif umum berlaku. */
export function layananOptions() {
  return query(
    `SELECT l.id AS value, l.nama AS label, l.kode,
            (SELECT tl.total FROM tarif_layanan tl WHERE tl.layanan_id = l.id AND tl.kelas_id IS NULL AND tl.berlaku_mulai <= CURDATE() ORDER BY tl.berlaku_mulai DESC LIMIT 1) AS tarif
       FROM layanan l WHERE l.kode LIKE 'JNZ-%' AND l.aktif = 1 AND l.deleted_at IS NULL ORDER BY l.kode`,
  );
}

export async function tambahLayanan(id, b, user) {
  return transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jenazah WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Register jenazah');
    if (j.status === 'BATAL') throw Conflict('Register sudah dibatalkan');
    const lay = await queryOne("SELECT id, nama FROM layanan WHERE id = ? AND kode LIKE 'JNZ-%' AND aktif = 1 AND deleted_at IS NULL", [b.layanan_id], conn);
    if (!lay) throw BadRequest('Pilih layanan pemulasaraan (kode JNZ-*)');
    let kelasId = null;
    if (j.penagihan === 'KUNJUNGAN' && j.kunjungan_id) kelasId = (await queryOne('SELECT kelas_id FROM kunjungan WHERE id = ?', [j.kunjungan_id], conn))?.kelas_id ?? null;
    const { tarif } = await getTarif(lay.id, kelasId, formatDate(), conn);
    if (!(tarif > 0)) throw BadRequest(`Tarif "${lay.nama}" belum diatur di Master → Tarif Layanan`);
    const qty = b.qty ?? 1;
    const waktu = formatDateTime();
    const tagihanMandiri = await tagihanTujuan(conn, j);
    const r = await query(
      'INSERT INTO jenazah_layanan (jenazah_id, layanan_id, waktu, qty, tarif, tagihan_id, pelaksana, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, lay.id, waktu, qty, tarif, tagihanMandiri ?? (await ensureIdTagihanKunjungan(conn, j.kunjungan_id)), b.pelaksana ?? null, b.catatan ?? null, user.id],
      conn,
    );
    const item = { sumber: 'LAINNYA', refTipe: 'jenazah_layanan', refId: r.insertId, deskripsi: `${lay.nama} — ${j.nama}`.slice(0, 255), qty, harga: tarif, waktu };
    if (tagihanMandiri) {
      await query(
        'INSERT INTO tagihan_item (tagihan_id, sumber, ref_tipe, ref_id, deskripsi, qty, harga, waktu) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [tagihanMandiri, item.sumber, item.refTipe, item.refId, item.deskripsi, qty, tarif, waktu],
        conn,
      );
      await recalc(conn, tagihanMandiri);
    } else {
      await addItem(conn, { ...item, kunjunganId: j.kunjungan_id });
    }
    return r.insertId;
  });
}

/** Id tagihan kunjungan (dibuat bila belum ada) — addItem juga memeriksa status TERBUKA. */
async function ensureIdTagihanKunjungan(conn, kunjunganId) {
  const t = await ensureTagihanKunjungan(conn, kunjunganId);
  if (t.status !== 'TERBUKA') throw Conflict('Tagihan kunjungan sudah difinalkan/dibayar. Minta kasir membuka kembali tagihan, atau ubah penagihan menjadi terpisah.');
  return t.id;
}

export async function hapusLayanan(layananRowId) {
  return transaction(async (conn) => {
    const row = await queryOne('SELECT jl.*, t.status AS tagihan_status FROM jenazah_layanan jl JOIN tagihan t ON t.id = jl.tagihan_id WHERE jl.id = ? AND jl.deleted_at IS NULL FOR UPDATE', [layananRowId], conn);
    if (!row) throw NotFound('Layanan pemulasaraan');
    if (row.tagihan_status !== 'TERBUKA') throw Conflict('Tagihan sudah difinalkan/dibayar — tidak bisa menghapus layanan');
    await query('UPDATE jenazah_layanan SET deleted_at = NOW() WHERE id = ?', [layananRowId], conn);
    await removeItemByRef(conn, 'jenazah_layanan', layananRowId);
    return row.jenazah_id;
  });
}

export async function rekap(dari, sampai) {
  const [ringkas] = await query(
    `SELECT COUNT(*) AS total, SUM(asal IN ('RAWAT_INAP','IGD','RAWAT_JALAN')) AS dari_rs, SUM(asal = 'DOA') AS doa, SUM(asal = 'KIRIMAN_LUAR') AS kiriman_luar,
            SUM(identitas_diketahui = 0) AS tanpa_identitas, SUM(forensik_jenis <> 'TIDAK') AS forensik, SUM(status = 'DISERAHKAN') AS diserahkan
       FROM jenazah WHERE status <> 'BATAL' AND waktu_diterima BETWEEN ? AND ?`,
    [`${dari} 00:00:00`, `${sampai} 23:59:59`],
  );
  const layanan = await query(
    `SELECT l.kode, l.nama, SUM(jl.qty) AS qty, SUM(jl.qty * jl.tarif) AS nilai
       FROM jenazah_layanan jl JOIN layanan l ON l.id = jl.layanan_id JOIN jenazah j ON j.id = jl.jenazah_id
      WHERE jl.deleted_at IS NULL AND j.waktu_diterima BETWEEN ? AND ? GROUP BY l.id ORDER BY l.kode`,
    [`${dari} 00:00:00`, `${sampai} 23:59:59`],
  );
  const n = (v) => Number(v ?? 0);
  return {
    total: n(ringkas.total), dari_rs: n(ringkas.dari_rs), doa: n(ringkas.doa), kiriman_luar: n(ringkas.kiriman_luar),
    tanpa_identitas: n(ringkas.tanpa_identitas), forensik: n(ringkas.forensik), diserahkan: n(ringkas.diserahkan),
    layanan: layanan.map((r) => ({ ...r, qty: n(r.qty), nilai: n(r.nilai) })),
  };
}
