/**
 * LOGIKA ALERGI TERSTRUKTUR (P1-09) — dipakai modul alergi, pasien (teks lama → baris),
 * CDSS/resep (pemeriksaan alergi obat), SATUSEHAT (AllergyIntolerance), MESO, gabung pasien.
 *
 * Prinsip:
 *  - Baris alergi TIDAK pernah dihapus. Salah catat → SALAH_INPUT; tidak terbukti → DISANGKAL
 *    (keduanya wajib alasan + izin alergi.verifikasi). Jejak lengkap di audit_log.
 *  - `pasien.alergi` = ringkasan turunan (perbaruiRingkasan) → semua layar & cetakan lama tetap benar.
 *  - Teks bebas yang masuk lewat form/impor/API pasien diubah menjadi baris BELUM_TERKONFIRMASI
 *    (sinkronTeks) — tidak pernah menghapus alergi yang sudah ada (lebih aman memperingatkan berlebih).
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { alergiBerlaku, cekKodeAlergi, isTeksNihil, kategoriDariTeks, kelasObat, ringkasanAlergi, zatBaruDariTeks } from './alergi.rules.js';

/** Manifestasi reaksi umum (SNOMED CT, value set reaksi alergi IPS/GPS) untuk pemilih di layar. */
export const MANIFESTASI = [
  { kode: '39579001', display: 'Anaphylaxis (disorder)', nama: 'Anafilaksis' },
  { kode: '126485001', display: 'Urticaria (disorder)', nama: 'Urtikaria (biduran)' },
  { kode: '271807003', display: 'Eruption of skin (disorder)', nama: 'Ruam kulit' },
  { kode: '418290006', display: 'Itching (finding)', nama: 'Gatal' },
  { kode: '41291007', display: 'Angioedema (disorder)', nama: 'Angioedema' },
  { kode: '267036007', display: 'Dyspnea (finding)', nama: 'Sesak napas' },
  { kode: '56018004', display: 'Wheezing (finding)', nama: 'Mengi' },
  { kode: '422587007', display: 'Nausea (finding)', nama: 'Mual' },
  { kode: '422400008', display: 'Vomiting (disorder)', nama: 'Muntah' },
  { kode: '62315008', display: 'Diarrhea (finding)', nama: 'Diare' },
  { kode: '73442001', display: 'Stevens-Johnson syndrome (disorder)', nama: 'Sindrom Stevens-Johnson' },
  { kode: '25064002', display: 'Headache (finding)', nama: 'Sakit kepala' },
];

const SELECT = `
  SELECT pa.*, ar.nama AS alergen_nama, b.nama AS barang_nama, b.kfa_kode AS barang_kfa,
         u1.nama AS dicatat_nama, u2.nama AS diverifikasi_nama
    FROM pasien_alergi pa
    LEFT JOIN alergen_ref ar ON ar.id = pa.alergen_id
    LEFT JOIN barang b ON b.id = pa.barang_id
    LEFT JOIN pengguna u1 ON u1.id = pa.dicatat_oleh
    LEFT JOIN pengguna u2 ON u2.id = pa.diverifikasi_oleh`;

/** Semua baris alergi pasien (yang berlaku di atas). */
export async function alergiPasien(pasienId, conn) {
  return query(
    `${SELECT} WHERE pa.pasien_id = ?
      ORDER BY (pa.status_klinis = 'AKTIF' AND pa.status_verifikasi IN ('BELUM_TERKONFIRMASI','TERKONFIRMASI')) DESC,
               FIELD(pa.kritikalitas, 'TINGGI') DESC, pa.id`,
    [pasienId],
    conn,
  );
}

/** Baris alergi yang berlaku (untuk CDSS). */
export async function alergiBerlakuPasien(pasienId, conn) {
  return query(
    `SELECT id, kategori, nama_zat, kode_sistem, kode, kode_display, kelas_silang, barang_id, status_klinis, status_verifikasi, keparahan, kritikalitas
       FROM pasien_alergi WHERE pasien_id = ? AND status_klinis = 'AKTIF' AND status_verifikasi IN ('BELUM_TERKONFIRMASI','TERKONFIRMASI')`,
    [pasienId],
    conn,
  );
}

let silangCache = null;
let silangAt = 0;
export const invalidateReaksiSilang = () => {
  silangCache = null;
};
/** Pasangan reaksi silang aktif (cache 60 detik). */
export async function reaksiSilang(conn) {
  if (silangCache && Date.now() - silangAt < 60_000) return silangCache;
  silangCache = await query('SELECT kelas_a, kelas_b, level, keterangan FROM alergi_reaksi_silang WHERE aktif = 1', [], conn);
  silangAt = Date.now();
  return silangCache;
}

/** Status kajian NKA ("tidak ada alergi diketahui"). */
export async function kajianPasien(pasienId, conn) {
  return queryOne(
    `SELECT k.*, u.nama AS dikaji_nama FROM pasien_alergi_kajian k LEFT JOIN pengguna u ON u.id = k.dikaji_oleh WHERE k.pasien_id = ?`,
    [pasienId],
    conn,
  );
}

/** Hitung ulang ringkasan `pasien.alergi` dari baris terstruktur. */
export async function perbaruiRingkasan(conn, pasienId) {
  const rows = await query('SELECT nama_zat, status_klinis, status_verifikasi FROM pasien_alergi WHERE pasien_id = ? ORDER BY id', [pasienId], conn);
  const teks = ringkasanAlergi(rows);
  await query('UPDATE pasien SET alergi = ? WHERE id = ?', [teks, pasienId], conn);
  // Ada alergi berlaku → status NKA tidak lagi benar.
  if (rows.some(alergiBerlaku)) await query('DELETE FROM pasien_alergi_kajian WHERE pasien_id = ?', [pasienId], conn);
  return teks;
}

/**
 * Lengkapi kode dari referensi: alergen_id → kode/display/kelas; barang_id → KFA obat & kelas dari ATC.
 * Validasi kombinasi kategori ↔ sistem kode. Mengubah `data` di tempat.
 */
export async function lengkapiKode(data, conn) {
  if (data.alergen_id) {
    const r = await queryOne('SELECT * FROM alergen_ref WHERE id = ? AND aktif = 1', [data.alergen_id], conn);
    if (!r) throw ValidationError({ alergen_id: 'Alergen referensi tidak ditemukan / nonaktif' });
    data.kategori = r.kategori;
    data.kode_sistem = r.sistem;
    data.kode = r.kode;
    data.kode_display = r.display;
    data.kelas_silang = data.kelas_silang ?? r.kelas_silang;
    data.nama_zat ||= r.nama;
  }
  if (data.barang_id) {
    const b = await queryOne("SELECT id, nama, nama_generik, kfa_kode, atc_kode, kelas_alergi, jenis FROM barang WHERE id = ? AND deleted_at IS NULL", [data.barang_id], conn);
    if (!b) throw ValidationError({ barang_id: 'Obat tidak ditemukan' });
    data.kategori ??= 'OBAT';
    data.nama_zat ||= b.nama_generik || b.nama;
    data.kelas_silang = data.kelas_silang ?? kelasObat(b);
    if (!data.alergen_id && !data.kode && b.kfa_kode) {
      data.kode_sistem = 'KFA';
      data.kode = b.kfa_kode;
      data.kode_display = b.nama;
    }
  }
  if (data.kode_sistem === '') data.kode_sistem = null;
  if (data.kode === '') data.kode = null;
  if (data.kode) data.kode = String(data.kode).trim().toUpperCase();
  const pesan = cekKodeAlergi(data.kode_sistem ?? null, data.kode ?? null, data.kategori);
  if (pesan) throw ValidationError({ kode: pesan });
  if (data.kode && !data.kode_display) throw ValidationError({ kode_display: 'Display kode wajib diisi (salin dari browser KFA/SNOMED)' });
  if (!data.kode) data.kode_display = null;
  if (data.kelas_silang) data.kelas_silang = String(data.kelas_silang).toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 40);
  if (!data.nama_zat) throw ValidationError({ nama_zat: 'Nama zat/alergen wajib diisi' });
  return data;
}

const KOLOM = ['kategori', 'jenis', 'nama_zat', 'alergen_id', 'barang_id', 'kode_sistem', 'kode', 'kode_display', 'kelas_silang', 'reaksi', 'manifestasi_kode',
  'manifestasi_display', 'keparahan', 'kritikalitas', 'status_klinis', 'status_verifikasi', 'onset_tanggal', 'onset_teks', 'sumber', 'catatan', 'kunjungan_id'];

/** Cegah alergen ganda yang masih berlaku (nama sama / kode sama). */
async function assertTidakGanda(conn, pasienId, data, kecualiId = 0) {
  const dup = await queryOne(
    `SELECT id, nama_zat FROM pasien_alergi
      WHERE pasien_id = ? AND id <> ? AND status_verifikasi NOT IN ('SALAH_INPUT','DISANGKAL')
        AND (LOWER(nama_zat) = LOWER(?) OR (? IS NOT NULL AND kode_sistem = ? AND kode = ?))`,
    [pasienId, kecualiId, data.nama_zat, data.kode ?? null, data.kode_sistem ?? null, data.kode ?? null],
    conn,
  );
  if (dup) throw Conflict(`Alergi "${dup.nama_zat}" sudah tercatat untuk pasien ini — ubah baris yang ada`);
}

/** Tambah alergi. `user` = { id }, `bolehVerifikasi` menentukan status TERKONFIRMASI boleh langsung. */
export async function tambahAlergi(conn, pasienId, input, { userId, bolehVerifikasi = false }) {
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [pasienId], conn);
  if (!p) throw NotFound('Pasien');
  const data = await lengkapiKode({ ...input }, conn);
  data.kategori ??= kategoriDariTeks(data.nama_zat);
  data.status_verifikasi ??= 'BELUM_TERKONFIRMASI';
  if (['DISANGKAL', 'SALAH_INPUT'].includes(data.status_verifikasi)) throw ValidationError({ status_verifikasi: 'Alergi baru tidak boleh berstatus disangkal/salah input' });
  if (data.status_verifikasi === 'TERKONFIRMASI' && !bolehVerifikasi) throw ValidationError({ status_verifikasi: 'Konfirmasi alergi memerlukan izin verifikasi (dokter/apoteker)' });
  await assertTidakGanda(conn, pasienId, data);
  const cols = KOLOM.filter((c) => data[c] !== undefined);
  const extra = data.status_verifikasi === 'TERKONFIRMASI' ? ', diverifikasi_oleh, diverifikasi_at' : '';
  const r = await query(
    `INSERT INTO pasien_alergi (pasien_id, ${cols.join(', ')}, dicatat_oleh${extra}) VALUES (?, ${cols.map(() => '?').join(', ')}, ?${extra ? ', ?, NOW()' : ''})`,
    [pasienId, ...cols.map((c) => data[c] ?? null), userId, ...(extra ? [userId] : [])],
    conn,
  );
  await perbaruiRingkasan(conn, pasienId);
  return r.insertId;
}

/** Ubah isian alergi (bukan status verifikasi — lihat ubahStatus). */
export async function ubahAlergi(conn, id, input) {
  const lama = await queryOne('SELECT * FROM pasien_alergi WHERE id = ? FOR UPDATE', [id], conn);
  if (!lama) throw NotFound('Alergi');
  if (lama.status_verifikasi === 'SALAH_INPUT') throw Conflict('Baris berstatus salah input tidak dapat diubah — catat alergi baru');
  const gabung = { ...lama, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  // Kode dihitung ulang bila sumber kode berubah.
  if (input.alergen_id !== undefined || input.barang_id !== undefined || input.kode !== undefined || input.kode_sistem !== undefined || input.kategori !== undefined) {
    if (input.alergen_id === null) gabung.alergen_id = null;
    if (input.kode === undefined && input.kode_sistem === undefined && (input.alergen_id !== undefined || input.barang_id !== undefined)) {
      gabung.kode = null;
      gabung.kode_sistem = null;
      gabung.kode_display = null;
    }
    // Sumber zat berganti (alergen referensi / obat) → kelas reaksi silang lama TIDAK berlaku lagi:
    // tanpa ini alergi yang diganti dari "penisilin" ke "NSAID" tetap berkelas PENISILIN dan CDSS
    // memperingatkan obat yang salah (dan melewatkan kelas yang benar).
    const sumberBerganti = (input.alergen_id !== undefined && input.alergen_id !== lama.alergen_id) || (input.barang_id !== undefined && input.barang_id !== lama.barang_id);
    if (sumberBerganti && input.kelas_silang === undefined) gabung.kelas_silang = null;
    await lengkapiKode(gabung, conn);
  }
  if (input.nama_zat !== undefined || input.kode !== undefined || input.alergen_id !== undefined || input.barang_id !== undefined) await assertTidakGanda(conn, lama.pasien_id, gabung, id);
  const ubah = KOLOM.filter((c) => !['status_verifikasi', 'status_klinis', 'sumber', 'kunjungan_id'].includes(c) && gabung[c] !== lama[c]);
  if (ubah.length) await query(`UPDATE pasien_alergi SET ${ubah.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...ubah.map((c) => gabung[c] ?? null), id], conn);
  await perbaruiRingkasan(conn, lama.pasien_id);
  return { pasienId: lama.pasien_id, diubah: ubah };
}

/** Ubah status klinis / verifikasi. Sangkal / salah input / nonaktif wajib alasan. */
export async function ubahStatus(conn, id, { status_klinis, status_verifikasi, alasan }, { userId }) {
  const lama = await queryOne('SELECT * FROM pasien_alergi WHERE id = ? FOR UPDATE', [id], conn);
  if (!lama) throw NotFound('Alergi');
  if (lama.status_verifikasi === 'SALAH_INPUT') throw Conflict('Baris berstatus salah input bersifat final');
  const perluAlasan = ['DISANGKAL', 'SALAH_INPUT'].includes(status_verifikasi) || (status_klinis && status_klinis !== 'AKTIF');
  if (perluAlasan && !alasan) throw ValidationError({ alasan: 'Alasan wajib diisi' });
  const set = [];
  const params = [];
  if (status_klinis && status_klinis !== lama.status_klinis) {
    set.push('status_klinis = ?');
    params.push(status_klinis);
  }
  if (status_verifikasi && status_verifikasi !== lama.status_verifikasi) {
    set.push('status_verifikasi = ?', 'diverifikasi_oleh = ?', 'diverifikasi_at = NOW()');
    params.push(status_verifikasi, userId);
  }
  if (!set.length) throw BadRequest('Tidak ada perubahan status');
  if (alasan) {
    set.push('alasan_ubah_status = ?');
    params.push(alasan);
  }
  await query(`UPDATE pasien_alergi SET ${set.join(', ')} WHERE id = ?`, [...params, id], conn);
  await perbaruiRingkasan(conn, lama.pasien_id);
  return { pasienId: lama.pasien_id, sebelum: { status_klinis: lama.status_klinis, status_verifikasi: lama.status_verifikasi } };
}

/** Catat "tidak ada alergi diketahui" (NKA). Ditolak bila masih ada alergi berlaku. */
export async function tandaiTidakAda(conn, pasienId, { userId, sumber = 'PASIEN' }) {
  const ada = await queryOne(
    "SELECT COUNT(*) AS n FROM pasien_alergi WHERE pasien_id = ? AND status_klinis = 'AKTIF' AND status_verifikasi IN ('BELUM_TERKONFIRMASI','TERKONFIRMASI')",
    [pasienId],
    conn,
  );
  if (Number(ada.n) > 0) throw Conflict('Pasien masih memiliki alergi yang berlaku — sangkal/nonaktifkan dulu bila memang tidak benar');
  await query(
    `INSERT INTO pasien_alergi_kajian (pasien_id, status, sumber, dikaji_oleh, dikaji_at) VALUES (?, 'TIDAK_ADA', ?, ?, NOW())
     ON DUPLICATE KEY UPDATE sumber = VALUES(sumber), dikaji_oleh = VALUES(dikaji_oleh), dikaji_at = NOW()`,
    [pasienId, sumber, userId],
    conn,
  );
  await perbaruiRingkasan(conn, pasienId);
}

/** Cocokkan nama zat dengan referensi alergen (nama/sinonim persis) — untuk teks lama. */
async function cocokReferensi(nama, conn) {
  // Keterangan reaksi dalam kurung ("Penisilin (sesak)") bukan bagian nama alergen.
  const n = String(nama).replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const rows = await query('SELECT id, nama, sinonim FROM alergen_ref WHERE aktif = 1', [], conn);
  return rows.find((r) => r.nama.toLowerCase() === n || String(r.sinonim ?? '').toLowerCase().split(',').map((s) => s.trim()).includes(n)) ?? null;
}

/**
 * Teks alergi dari form/impor/API pasien → baris BELUM_TERKONFIRMASI (hanya menambah).
 * "Tidak ada" → kajian NKA bila belum ada alergi berlaku. Ringkasan dihitung ulang.
 */
export async function sinkronTeks(conn, pasienId, teks, { userId = null, sumber = 'PETUGAS' } = {}) {
  if (teks === undefined) return;
  const s = String(teks ?? '').trim();
  if (!s) {
    await perbaruiRingkasan(conn, pasienId);
    return;
  }
  if (isTeksNihil(s)) {
    const ada = await queryOne("SELECT COUNT(*) AS n FROM pasien_alergi WHERE pasien_id = ? AND status_klinis = 'AKTIF' AND status_verifikasi IN ('BELUM_TERKONFIRMASI','TERKONFIRMASI')", [pasienId], conn);
    if (!Number(ada.n)) await tandaiTidakAda(conn, pasienId, { userId, sumber });
    else await perbaruiRingkasan(conn, pasienId);
    return;
  }
  // Teks bisa berupa ringkasan turunan yang dikirim ulang form pasien (nama dengan pemisah / terpotong) —
  // zatBaruDariTeks mencegah baris palsu dari potongan nama yang sudah tercatat.
  const ada = await query("SELECT nama_zat FROM pasien_alergi WHERE pasien_id = ? AND status_verifikasi <> 'SALAH_INPUT'", [pasienId], conn);
  for (const zat of zatBaruDariTeks(s, ada.map((r) => r.nama_zat))) {
    const ref = await cocokReferensi(zat, conn);
    const data = { nama_zat: zat, kategori: kategoriDariTeks(zat), sumber, status_verifikasi: 'BELUM_TERKONFIRMASI', status_klinis: 'AKTIF' };
    if (ref) {
      data.alergen_id = ref.id;
      data.kategori = undefined;
      await lengkapiKode(data, conn);
      data.nama_zat = zat;
    }
    const cols = KOLOM.filter((c) => data[c] !== undefined);
    await query(`INSERT INTO pasien_alergi (pasien_id, ${cols.join(', ')}, dicatat_oleh) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`, [pasienId, ...cols.map((c) => data[c] ?? null), userId], conn);
  }
  await perbaruiRingkasan(conn, pasienId);
}

/** Baris alergi untuk SATUSEHAT (dengan status kirim). */
export async function alergiSatusehat(pasienId) {
  return query(
    `SELECT pa.id, pa.kategori, pa.jenis, pa.nama_zat, pa.kode_sistem, pa.kode, pa.kode_display, pa.reaksi, pa.manifestasi_kode, pa.manifestasi_display,
            pa.keparahan, pa.kritikalitas, pa.status_klinis, pa.status_verifikasi, pa.onset_tanggal, pa.onset_teks, pa.catatan, pa.created_at
       FROM pasien_alergi pa WHERE pa.pasien_id = ? ORDER BY pa.id`,
    [pasienId],
  );
}
