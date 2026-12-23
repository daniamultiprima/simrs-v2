/**
 * TELE-EKSPERTISE ANTAR-RS (N3-03b) — RS diampu (spoke) meminta ekspertise ke RS pengampu (hub).
 *
 * Status (sudut pandang hub; spoke mencerminkan):
 *   DIKIRIM → DITERIMA | DITUNDA (alasan) | STABILISASI (instruksi stabilisasi sebelum rujuk) | DITOLAK (alasan)
 *   DITUNDA/STABILISASI → DITERIMA | DITUNDA | STABILISASI | DITOLAK
 *   DITERIMA/DITUNDA/STABILISASI → DIJAWAB (temuan, rekomendasi, saran rujuk)
 *   spoke: BATAL (sebelum DIJAWAB/DITOLAK) · SELESAI (setelah DIJAWAB — jawaban sudah ditindaklanjuti)
 * Terhubung modul lain: permintaan dapat berasal dari KONSUL internal (konsul_id), rekomendasi rujuk
 * ditindaklanjuti dengan RUJUKAN keluar (rujukan_id ditautkan).
 *
 * PROTOKOL ANTAR-SIMRS v2 (mitra mode API) — protokol SIMRS v2 sendiri (BUKAN standar nasional; belum ada
 * spesifikasi Kemenkes untuk tele-ekspertise antar-SIMRS):
 *   POST {base_url}/api/v1/telekonsultasi/antar-rs/masuk    permintaan baru → { ref, no_permintaan }
 *   POST {base_url}/api/v1/telekonsultasi/antar-rs/status   perubahan status/jawaban
 *   Header: X-Tele-Pengirim: <kode RS pengirim di sisi penerima>, X-Tele-Waktu: <detik epoch>,
 *           X-Tele-Tanda: sha256=<hex HMAC-SHA256(rahasia, "<waktu>.<JSON kanonik body>")>
 *   (JSON kanonik = kunci diurutkan, core/audit.canonicalJson — tidak bergantung urutan serialisasi).
 *   Toleransi waktu ±300 dtk; operasi idempoten (ref ganda → data yang ada; status sama → OK).
 *   Pengiriman lewat antrean tele_outbox (coba ulang 1→60 menit, GAGAL setelah 10 percobaan).
 * Minimisasi (UU 27/2022): identitas pasien ke mitra hanya inisial, umur & jenis kelamin; teks klinis
 * disamarkan (nama/NIK/No. RM pasien & nakes) sebelum dikirim.
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { canonicalJson } from '../../core/audit.js';
import { decryptSecret, encryptSecret } from '../../core/vault.js';
import { logIntegrasi } from '../../core/integrasi.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { nextDailyNo } from '../../core/numbering.js';
import { hitungUmur } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { samarkanTeks } from '../ai/pseudonim.js';

export const KODE_LOG = 'TELE_EKSPERTISE';
const BATAS_WAKTU_MS = 15_000;
const MAKS_PERCOBAAN = 10;
export const TOLERANSI_DETIK = 300;

export const TRANSISI_HUB = {
  DIKIRIM: ['DITERIMA', 'DITUNDA', 'STABILISASI', 'DITOLAK'],
  DITUNDA: ['DITERIMA', 'STABILISASI', 'DITOLAK'],
  STABILISASI: ['DITERIMA', 'DITUNDA', 'DITOLAK'],
  DITERIMA: ['DITUNDA', 'STABILISASI', 'DITOLAK'],
};
const BISA_DIJAWAB = ['DITERIMA', 'DITUNDA', 'STABILISASI'];
const BISA_BATAL = ['DIKIRIM', 'DITERIMA', 'DITUNDA', 'STABILISASI'];
const STATUS_DARI_HUB = ['DITERIMA', 'DITUNDA', 'STABILISASI', 'DITOLAK', 'DIJAWAB'];
const STATUS_DARI_SPOKE = ['BATAL', 'SELESAI'];

// =============================================================================
// Mitra
// =============================================================================
export const publikMitra = (m) => {
  if (!m) return m;
  const { rahasia, ...rest } = m;
  return { ...rest, rahasia_terisi: Boolean(rahasia) };
};

export async function simpanMitra(id, b, userId) {
  if (b.mode === 'API') {
    if (!b.base_url) throw ValidationError({ base_url: 'URL SIMRS mitra wajib diisi untuk mode API' });
    if (!b.kode_kami) throw ValidationError({ kode_kami: 'Kode RS ini di sisi mitra wajib diisi untuk mode API' });
  }
  if (b.base_url) {
    if (!/^https?:\/\/[^\s]+$/i.test(b.base_url)) throw ValidationError({ base_url: 'URL harus diawali http:// atau https://' });
    // KEAMANAN (anti SSRF): PROD wajib https; jaringan RS/VPN (privat) diizinkan, metadata/link-local ditolak.
    await assertUrlAman(b.base_url, { label: 'URL SIMRS mitra', mode: process.env.NODE_ENV === 'production' ? 'PROD' : 'DEV', izinkanPrivat: true });
  }
  const lama = id ? await queryOne('SELECT * FROM tele_mitra WHERE id = ? AND deleted_at IS NULL', [id]) : null;
  if (id && !lama) throw NotFound('Mitra');
  if (b.rahasia !== undefined && b.rahasia !== null && b.rahasia !== '' && b.rahasia.length < 32) throw ValidationError({ rahasia: 'Rahasia minimal 32 karakter (acak) — samakan dengan yang diisi di SIMRS mitra' });
  let rahasia = lama?.rahasia ?? null;
  if (b.rahasia === null) rahasia = null;
  else if (b.rahasia) rahasia = encryptSecret({ secret: b.rahasia });
  if (b.mode === 'API' && !rahasia) throw ValidationError({ rahasia: 'Rahasia HMAC wajib diisi untuk mode API' });
  const dup = await queryOne('SELECT id FROM tele_mitra WHERE kode = ? AND id <> ?', [b.kode, id ?? 0]);
  if (dup) throw ValidationError({ kode: 'Kode mitra sudah dipakai' });
  const nilai = [b.kode, b.kode_kami ?? null, b.nama, b.peran, b.mode, b.base_url ?? null, rahasia, b.layanan ?? null, b.kontak ?? null, b.aktif ? 1 : 0];
  if (id) {
    await query('UPDATE tele_mitra SET kode = ?, kode_kami = ?, nama = ?, peran = ?, mode = ?, base_url = ?, rahasia = ?, layanan = ?, kontak = ?, aktif = ?, updated_by = ? WHERE id = ?', [...nilai, userId, id]);
    return id;
  }
  const r = await query('INSERT INTO tele_mitra (kode, kode_kami, nama, peran, mode, base_url, rahasia, layanan, kontak, aktif, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [...nilai, userId, userId]);
  return r.insertId;
}

// =============================================================================
// Tanda tangan HMAC
// =============================================================================
export function tandaTangan(secret, waktu, body) {
  return `sha256=${crypto.createHmac('sha256', secret).update(`${waktu}.${canonicalJson(body)}`).digest('hex')}`;
}

/** Verifikasi permintaan masuk → mitra. Galat seragam 401 (tidak membocorkan penyebab). */
export async function verifikasiMasuk(req) {
  const gagal = () => new AppError(401, 'TANDA_TANGAN_TIDAK_SAH', 'Permintaan antar-RS tidak sah');
  const kode = String(req.get('X-Tele-Pengirim') ?? '').trim();
  const waktu = String(req.get('X-Tele-Waktu') ?? '').trim();
  const tanda = String(req.get('X-Tele-Tanda') ?? '').trim();
  if (!kode || kode.length > 30 || !/^\d{9,11}$/.test(waktu) || !/^sha256=[0-9a-f]{64}$/.test(tanda)) throw gagal();
  if (Math.abs(Date.now() / 1000 - Number(waktu)) > TOLERANSI_DETIK) throw gagal();
  const m = await queryOne("SELECT * FROM tele_mitra WHERE kode = ? AND aktif = 1 AND mode = 'API' AND deleted_at IS NULL", [kode]);
  if (!m?.rahasia) throw gagal();
  let secret;
  try {
    secret = decryptSecret(m.rahasia)?.secret;
  } catch {
    secret = null;
  }
  if (!secret) throw gagal();
  const harap = Buffer.from(tandaTangan(secret, waktu, req.body ?? {}));
  const terima = Buffer.from(tanda);
  if (harap.length !== terima.length || !crypto.timingSafeEqual(harap, terima)) throw gagal();
  return m;
}

// =============================================================================
// Data permintaan
// =============================================================================
export const SELECT_EKS = `
  SELECT e.*, m.kode AS mitra_kode, m.nama AS mitra_nama, m.mode AS mitra_mode, k.no_registrasi, p.no_rm, p.nama AS pasien_nama,
         ks.no_konsul, rj.no_rujukan
    FROM tele_ekspertise e JOIN tele_mitra m ON m.id = e.mitra_id
    LEFT JOIN kunjungan k ON k.id = e.kunjungan_id LEFT JOIN pasien p ON p.id = e.pasien_id
    LEFT JOIN konsul ks ON ks.id = e.konsul_id LEFT JOIN rujukan rj ON rj.id = e.rujukan_id`;

export async function getEkspertise(id, conn) {
  const e = await queryOne(`${SELECT_EKS} WHERE e.id = ?`, [id], conn);
  if (!e) throw NotFound('Permintaan tele-ekspertise');
  e.lampiran = await query('SELECT id, jenis, sumber_id, judul, isi, created_at FROM tele_ekspertise_lampiran WHERE ekspertise_id = ? ORDER BY id', [id], conn);
  e.log = await query('SELECT id, status, catatan, pelaku, created_at FROM tele_ekspertise_log WHERE ekspertise_id = ? ORDER BY id', [id], conn);
  e.outbox = await query('SELECT id, jenis, status, percobaan, berikutnya_at, galat, terkirim_at FROM tele_outbox WHERE ekspertise_id = ? ORDER BY id', [id], conn);
  return e;
}

const logEks = (id, status, catatan, pelaku, penggunaId, conn) =>
  query('INSERT INTO tele_ekspertise_log (ekspertise_id, status, catatan, pelaku, pengguna_id) VALUES (?, ?, ?, ?, ?)', [id, status, catatan ? String(catatan).slice(0, 1000) : null, pelaku ? String(pelaku).slice(0, 150) : null, penggunaId ?? null], conn);

export const inisialNama = (nama) =>
  String(nama ?? '')
    .split(/\s+/)
    .filter((w) => /^\p{L}/u.test(w) && !/^(tn|ny|nn|an|by)\.?$/i.test(w))
    .map((w) => w[0].toUpperCase())
    .join('')
    .slice(0, 4) || '-';

/** Ringkasan hasil penunjang (tanpa identitas) dari order milik kunjungan. */
async function lampiranPenunjang(kunjunganId, orderIds, identitas, conn) {
  if (!orderIds.length) return [];
  const orders = await query(
    `SELECT o.id, o.jenis, o.status, o.no_order FROM order_penunjang o WHERE o.id IN (?) AND o.kunjungan_id = ?`,
    [orderIds, kunjunganId],
    conn,
  );
  if (orders.length !== new Set(orderIds).size) throw ValidationError({ order_penunjang_ids: 'Order penunjang tidak ditemukan pada kunjungan ini' });
  const belum = orders.filter((o) => o.status !== 'SELESAI');
  if (belum.length) throw ValidationError({ order_penunjang_ids: `Hasil ${belum.map((o) => o.no_order).join(', ')} belum divalidasi — hanya hasil final yang boleh dilampirkan` });
  const out = [];
  for (const o of orders) {
    const items = await query(
      `SELECT oi.id, l.nama, oi.hasil_teks, oi.kesan FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id WHERE oi.order_id = ? AND oi.status <> 'BATAL' ORDER BY oi.id`,
      [o.id],
      conn,
    );
    const lab = await query(
      `SELECT h.order_item_id, lp.nama AS parameter, h.nilai, h.satuan, h.nilai_rujukan, h.flag FROM hasil_lab h JOIN lab_parameter lp ON lp.id = h.parameter_id
        JOIN order_penunjang_item oi ON oi.id = h.order_item_id WHERE oi.order_id = ? ORDER BY lp.urutan, lp.id`,
      [o.id],
      conn,
    );
    const isi = items
      .map((it) => {
        const nilai = lab.filter((h) => h.order_item_id === it.id).map((h) => `${h.parameter}: ${h.nilai}${h.satuan ? ` ${h.satuan}` : ''}${h.nilai_rujukan ? ` (rujukan ${h.nilai_rujukan})` : ''}${h.flag && h.flag !== 'N' ? ` [${h.flag}]` : ''}`);
        return [`${it.nama}`, ...nilai, it.hasil_teks && `Hasil: ${it.hasil_teks}`, it.kesan && `Kesan: ${it.kesan}`].filter(Boolean).join('\n');
      })
      .join('\n\n');
    out.push({ jenis: o.jenis === 'LAB' ? 'LAB' : 'RADIOLOGI', sumber_id: o.id, judul: `${o.jenis === 'LAB' ? 'Laboratorium' : 'Radiologi'} ${o.no_order}`, isi: samarkanTeks(isi, identitas).slice(0, 20_000) || '-' });
  }
  return out;
}

/** Payload permintaan untuk mitra (minimisasi). */
async function payloadPermintaan(id, conn) {
  const e = await getEkspertise(id, conn);
  const pas = e.pasien_id ? await queryOne('SELECT nama, nik, no_rm, no_bpjs, no_hp, alamat, tanggal_lahir FROM pasien WHERE id = ?', [e.pasien_id], conn) : null;
  const identitas = pas ? { ...pas, tanggal_lahir: pas.tanggal_lahir ? String(pas.tanggal_lahir).slice(0, 10) : null, nama_lain: [e.peminta_nama].filter(Boolean) } : {};
  const sam = (t) => (t ? samarkanTeks(t, identitas) : null);
  return {
    ref: String(e.id),
    no_permintaan: e.no_permintaan,
    layanan: e.layanan,
    urgensi: e.urgensi,
    pertanyaan: sam(e.pertanyaan),
    ringkasan_klinis: sam(e.ringkasan_klinis),
    diagnosa_kerja: sam(e.diagnosa_kerja),
    peminta_nama: e.peminta_nama ?? null,
    pasien: { inisial: e.pasien_inisial, umur_tahun: e.pasien_umur_tahun, umur_hari: e.pasien_umur_hari, jenis_kelamin: e.pasien_jk },
    lampiran: e.lampiran.map((l) => ({ jenis: l.jenis, judul: l.judul, isi: sam(l.isi) })),
  };
}

/**
 * Buat permintaan KELUAR (RS ini diampu → pengampu).
 * @param {import('express').Request} req
 * @param {object} k kunjungan (sudah lewat kunjunganAkses)
 */
export async function buatKeluar(req, k, b) {
  const nakesId = req.user.nakesId;
  if (!nakesId) throw ValidationError({ peminta: 'Akun Anda belum ditautkan ke data tenaga kesehatan (dokter peminta)' });
  const id = await transaction(async (conn) => {
    const m = await queryOne("SELECT * FROM tele_mitra WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND peran IN ('PENGAMPU','KEDUANYA')", [b.mitra_id], conn);
    if (!m) throw ValidationError({ mitra_id: 'RS pengampu tidak ditemukan / tidak aktif' });
    if (b.konsul_id) {
      const ks = await queryOne('SELECT kunjungan_id FROM konsul WHERE id = ?', [b.konsul_id], conn);
      if (!ks || Number(ks.kunjungan_id) !== Number(k.id)) throw ValidationError({ konsul_id: 'Konsul bukan milik kunjungan ini' });
    }
    const p = await queryOne('SELECT nama, nik, no_rm, no_bpjs, no_hp, alamat, jenis_kelamin, tanggal_lahir FROM pasien WHERE id = ?', [k.pasien_id], conn);
    const peminta = await queryOne(`SELECT ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE n.id = ?`, [nakesId], conn);
    const tl = p.tanggal_lahir ? String(p.tanggal_lahir).slice(0, 10) : null;
    const umur = tl ? hitungUmur(tl) : null;
    const umurHari = tl && umur.tahun < 1 ? Math.floor((Date.now() - new Date(`${tl}T00:00:00`).getTime()) / 86_400_000) : null;
    const identitas = { ...p, tanggal_lahir: tl, nama_lain: [peminta?.nama].filter(Boolean) };
    const lampiran = [
      ...(await lampiranPenunjang(k.id, b.order_penunjang_ids ?? [], identitas, conn)),
      ...(b.lampiran ?? []).map((l) => ({ jenis: 'LAINNYA', sumber_id: null, judul: l.judul, isi: l.isi })),
    ];
    const no = await nextDailyNo(conn, 'TEX');
    const r = await query(
      `INSERT INTO tele_ekspertise (no_permintaan, arah, mitra_id, kunjungan_id, pasien_id, konsul_id, pasien_inisial, pasien_umur_tahun, pasien_umur_hari, pasien_jk,
                                    layanan, urgensi, pertanyaan, ringkasan_klinis, diagnosa_kerja, status, status_at, peminta_nakes_id, peminta_nama, sinkron, created_by)
       VALUES (?, 'KELUAR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DIKIRIM', NOW(), ?, ?, ?, ?)`,
      [no, m.id, k.id, k.pasien_id, b.konsul_id ?? null, inisialNama(p.nama), umur ? umur.tahun : null, umurHari, p.jenis_kelamin ?? null,
        b.layanan, b.urgensi, b.pertanyaan, b.ringkasan_klinis ?? null, b.diagnosa_kerja ?? null, nakesId, peminta?.nama ?? null, m.mode === 'API' ? 'MENUNGGU' : 'TIDAK_PERLU', req.user.id],
      conn,
    );
    for (const l of lampiran) await query('INSERT INTO tele_ekspertise_lampiran (ekspertise_id, jenis, sumber_id, judul, isi) VALUES (?, ?, ?, ?, ?)', [r.insertId, l.jenis, l.sumber_id, l.judul, l.isi], conn);
    await logEks(r.insertId, 'DIKIRIM', m.mode === 'API' ? 'Dikirim ke SIMRS mitra' : 'Dicatat (mitra manual — kirim lewat saluran yang disepakati)', req.user.nama, req.user.id, conn);
    if (m.mode === 'API') await query("INSERT INTO tele_outbox (ekspertise_id, jenis, payload) VALUES (?, 'PERMINTAAN', ?)", [r.insertId, JSON.stringify(await payloadPermintaan(r.insertId, conn))], conn);
    return r.insertId;
  });
  await prosesOutbox({ ekspertiseId: id });
  return getEkspertise(id);
}

/** Catat permintaan MASUK manual (diterima lewat telepon/surat dari RS diampu bermode MANUAL). */
export async function catatMasukManual(req, b) {
  const id = await transaction(async (conn) => {
    const m = await queryOne("SELECT * FROM tele_mitra WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND peran IN ('DIAMPU','KEDUANYA')", [b.mitra_id], conn);
    if (!m) throw ValidationError({ mitra_id: 'RS diampu tidak ditemukan / tidak aktif' });
    const no = await nextDailyNo(conn, 'TEX');
    const r = await query(
      `INSERT INTO tele_ekspertise (no_permintaan, arah, mitra_id, no_mitra, pasien_inisial, pasien_umur_tahun, pasien_umur_hari, pasien_jk, layanan, urgensi,
                                    pertanyaan, ringkasan_klinis, diagnosa_kerja, status, status_at, peminta_nama, sinkron, created_by)
       VALUES (?, 'MASUK', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DIKIRIM', NOW(), ?, 'TIDAK_PERLU', ?)`,
      [no, m.id, b.no_mitra ?? null, b.pasien_inisial ?? null, b.pasien_umur_tahun ?? null, b.pasien_umur_hari ?? null, b.pasien_jk ?? null, b.layanan, b.urgensi, b.pertanyaan, b.ringkasan_klinis ?? null, b.diagnosa_kerja ?? null, b.peminta_nama ?? null, req.user.id],
      conn,
    );
    for (const l of b.lampiran ?? []) await query("INSERT INTO tele_ekspertise_lampiran (ekspertise_id, jenis, judul, isi) VALUES (?, 'LAINNYA', ?, ?)", [r.insertId, l.judul, l.isi], conn);
    await logEks(r.insertId, 'DIKIRIM', 'Permintaan masuk dicatat manual', req.user.nama, req.user.id, conn);
    return r.insertId;
  });
  return getEkspertise(id);
}

/** Antrekan pesan STATUS ke mitra (bila mode API). */
async function antreStatus(e, isi, conn) {
  if (e.mitra_mode !== 'API') return;
  await query("INSERT INTO tele_outbox (ekspertise_id, jenis, payload) VALUES (?, 'STATUS', ?)", [e.id, JSON.stringify({ ref_pengirim: String(e.id), ...isi })], conn);
  await query("UPDATE tele_ekspertise SET sinkron = 'MENUNGGU' WHERE id = ?", [e.id], conn);
}

const kabari = (e) => {
  const payload = { id: e.id, no_permintaan: e.no_permintaan, status: e.status, arah: e.arah };
  if (e.peminta_nakes_id) emitTo(`unit:nakes-${e.peminta_nakes_id}`, 'tele:ekspertise', payload);
  if (e.penjawab_nakes_id) emitTo(`unit:nakes-${e.penjawab_nakes_id}`, 'tele:ekspertise', payload);
};

/** Hub: ubah status permintaan MASUK. */
export async function ubahStatusHub(req, id, { status, alasan }) {
  if (['DITUNDA', 'STABILISASI', 'DITOLAK'].includes(status) && !alasan) throw ValidationError({ alasan: status === 'STABILISASI' ? 'Tuliskan instruksi stabilisasi' : 'Alasan wajib diisi' });
  await transaction(async (conn) => {
    const e = await queryOne(`${SELECT_EKS} WHERE e.id = ? FOR UPDATE`, [id], conn);
    if (!e) throw NotFound('Permintaan tele-ekspertise');
    if (e.arah !== 'MASUK') throw Conflict('Status hanya diubah oleh RS pengampu (permintaan masuk)');
    if (!(TRANSISI_HUB[e.status] ?? []).includes(status)) throw Conflict(`Status ${e.status} tidak dapat diubah ke ${status}`);
    await query('UPDATE tele_ekspertise SET status = ?, alasan_status = ?, status_at = NOW() WHERE id = ?', [status, alasan ?? null, id], conn);
    await logEks(id, status, alasan, req.user.nama, req.user.id, conn);
    await antreStatus(e, { ref_penerima: e.ref_mitra, status, alasan: alasan ?? null }, conn);
  });
  await prosesOutbox({ ekspertiseId: id });
  const e = await getEkspertise(id);
  kabari(e);
  return e;
}

/** Hub: jawab permintaan MASUK. */
export async function jawab(req, id, b) {
  const nakesId = req.user.nakesId;
  if (!nakesId) throw ValidationError({ penjawab: 'Akun Anda belum ditautkan ke data tenaga kesehatan (dokter penjawab)' });
  await transaction(async (conn) => {
    const e = await queryOne(`${SELECT_EKS} WHERE e.id = ? FOR UPDATE`, [id], conn);
    if (!e) throw NotFound('Permintaan tele-ekspertise');
    if (e.arah !== 'MASUK') throw Conflict('Jawaban hanya diberikan RS pengampu (permintaan masuk)');
    if (!BISA_DIJAWAB.includes(e.status)) throw Conflict(e.status === 'DIKIRIM' ? 'Terima permintaan terlebih dahulu' : `Permintaan berstatus ${e.status} tidak dapat dijawab`);
    const n = await queryOne(`SELECT ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE n.id = ?`, [nakesId], conn);
    await query(
      "UPDATE tele_ekspertise SET status = 'DIJAWAB', status_at = NOW(), dijawab_at = NOW(), jawaban_temuan = ?, jawaban_rekomendasi = ?, saran_rujuk = ?, penjawab_nakes_id = ?, penjawab_nama = ? WHERE id = ?",
      [b.temuan, b.rekomendasi, b.saran_rujuk ? 1 : 0, nakesId, n?.nama ?? null, id],
      conn,
    );
    await logEks(id, 'DIJAWAB', b.saran_rujuk ? 'Disarankan dirujuk' : null, req.user.nama, req.user.id, conn);
    await antreStatus(e, { ref_penerima: e.ref_mitra, status: 'DIJAWAB', jawaban: { temuan: b.temuan, rekomendasi: b.rekomendasi, saran_rujuk: Boolean(b.saran_rujuk), penjawab_nama: n?.nama ?? null } }, conn);
  });
  await prosesOutbox({ ekspertiseId: id });
  const e = await getEkspertise(id);
  kabari(e);
  return e;
}

/** Spoke: catat respons mitra MANUAL (status/jawaban yang diterima lewat saluran lain). */
export async function catatResponsManual(req, id, b) {
  await transaction(async (conn) => {
    const e = await queryOne(`${SELECT_EKS} WHERE e.id = ? FOR UPDATE`, [id], conn);
    if (!e) throw NotFound('Permintaan tele-ekspertise');
    if (e.arah !== 'KELUAR' || e.mitra_mode !== 'MANUAL') throw Conflict('Hanya untuk permintaan keluar ke mitra bermode MANUAL');
    if (['DIJAWAB', 'DITOLAK', 'SELESAI', 'BATAL'].includes(e.status)) throw Conflict(`Permintaan sudah ${e.status}`);
    if (b.status === 'DIJAWAB') {
      if (!b.temuan || !b.rekomendasi) throw ValidationError({ rekomendasi: 'Temuan & rekomendasi pengampu wajib diisi' });
      await query(
        "UPDATE tele_ekspertise SET status = 'DIJAWAB', status_at = NOW(), dijawab_at = NOW(), jawaban_temuan = ?, jawaban_rekomendasi = ?, saran_rujuk = ?, penjawab_nama = ? WHERE id = ?",
        [b.temuan, b.rekomendasi, b.saran_rujuk ? 1 : 0, b.penjawab_nama ?? null, id],
        conn,
      );
    } else {
      if (['DITUNDA', 'STABILISASI', 'DITOLAK'].includes(b.status) && !b.alasan) throw ValidationError({ alasan: 'Alasan/instruksi dari pengampu wajib diisi' });
      await query('UPDATE tele_ekspertise SET status = ?, alasan_status = ?, status_at = NOW() WHERE id = ?', [b.status, b.alasan ?? null, id], conn);
    }
    await logEks(id, b.status, `Respons pengampu dicatat manual${b.penjawab_nama ? ` (${b.penjawab_nama})` : ''}${b.alasan ? `: ${b.alasan}` : ''}`, req.user.nama, req.user.id, conn);
  });
  return getEkspertise(id);
}

/** Spoke: batal / selesai permintaan KELUAR. */
export async function tutupSpoke(req, id, { status, alasan }) {
  await transaction(async (conn) => {
    const e = await queryOne(`${SELECT_EKS} WHERE e.id = ? FOR UPDATE`, [id], conn);
    if (!e) throw NotFound('Permintaan tele-ekspertise');
    if (e.arah !== 'KELUAR') throw Conflict('Hanya untuk permintaan keluar');
    if (status === 'BATAL' && !BISA_BATAL.includes(e.status)) throw Conflict(`Permintaan berstatus ${e.status} tidak dapat dibatalkan`);
    if (status === 'SELESAI' && e.status !== 'DIJAWAB') throw Conflict('Permintaan dapat diselesaikan setelah dijawab pengampu');
    if (status === 'BATAL' && !alasan) throw ValidationError({ alasan: 'Alasan pembatalan wajib diisi' });
    await query('UPDATE tele_ekspertise SET status = ?, alasan_status = COALESCE(?, alasan_status), status_at = NOW() WHERE id = ?', [status, alasan ?? null, id], conn);
    await logEks(id, status, alasan, req.user.nama, req.user.id, conn);
    await antreStatus(e, { ref_penerima: e.ref_mitra, status, alasan: alasan ?? null }, conn);
  });
  await prosesOutbox({ ekspertiseId: id });
  return getEkspertise(id);
}

/** Spoke: tautkan rujukan keluar (rekomendasi rujuk). */
export async function tautkanRujukan(id, rujukanId) {
  const e = await getEkspertise(id);
  if (e.arah !== 'KELUAR') throw Conflict('Hanya untuk permintaan keluar');
  const r = await queryOne("SELECT id, pasien_id, kunjungan_id, arah FROM rujukan WHERE id = ? AND deleted_at IS NULL", [rujukanId]);
  if (!r || r.arah !== 'KELUAR' || Number(r.pasien_id) !== Number(e.pasien_id)) throw ValidationError({ rujukan_id: 'Rujukan keluar pasien yang sama tidak ditemukan' });
  await query('UPDATE tele_ekspertise SET rujukan_id = ? WHERE id = ?', [rujukanId, id]);
  await logEks(id, e.status, 'Rujukan keluar ditautkan', null, null);
  return getEkspertise(id);
}

// =============================================================================
// Penerimaan dari mitra (endpoint antar-RS)
// =============================================================================
export async function terimaPermintaan(m, b) {
  if (!['DIAMPU', 'KEDUANYA'].includes(m.peran)) throw new AppError(403, 'BUKAN_DIAMPU', 'Mitra tidak terdaftar sebagai RS diampu di SIMRS ini');
  const ada = await queryOne("SELECT id, no_permintaan FROM tele_ekspertise WHERE mitra_id = ? AND arah = 'MASUK' AND ref_mitra = ?", [m.id, b.ref]);
  if (ada) return { ref: String(ada.id), no_permintaan: ada.no_permintaan, duplikat: true };
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'TEX');
    const r = await query(
      `INSERT INTO tele_ekspertise (no_permintaan, arah, mitra_id, ref_mitra, no_mitra, pasien_inisial, pasien_umur_tahun, pasien_umur_hari, pasien_jk, layanan, urgensi,
                                    pertanyaan, ringkasan_klinis, diagnosa_kerja, status, status_at, peminta_nama, sinkron)
       VALUES (?, 'MASUK', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DIKIRIM', NOW(), ?, 'TIDAK_PERLU')`,
      [no, m.id, b.ref, b.no_permintaan ?? null, b.pasien?.inisial ?? null, b.pasien?.umur_tahun ?? null, b.pasien?.umur_hari ?? null, b.pasien?.jenis_kelamin ?? null, b.layanan, b.urgensi, b.pertanyaan, b.ringkasan_klinis ?? null, b.diagnosa_kerja ?? null, b.peminta_nama ?? null],
      conn,
    );
    for (const l of b.lampiran ?? []) await query('INSERT INTO tele_ekspertise_lampiran (ekspertise_id, jenis, judul, isi) VALUES (?, ?, ?, ?)', [r.insertId, l.jenis, l.judul, l.isi], conn);
    await logEks(r.insertId, 'DIKIRIM', `Diterima dari SIMRS ${m.nama}`, `Mitra: ${m.nama}`, null, conn);
    return { id: r.insertId, no };
  });
  emitTo('unit:TELE_EKSPERTISE', 'tele:ekspertise', { id: id.id, no_permintaan: id.no, status: 'DIKIRIM', arah: 'MASUK' });
  return { ref: String(id.id), no_permintaan: id.no, duplikat: false };
}

export async function terimaStatus(m, b) {
  const e = await queryOne(`${SELECT_EKS} WHERE e.id = ? AND e.mitra_id = ?`, [Number(b.ref_penerima), m.id]);
  if (!e) throw NotFound('Permintaan tele-ekspertise');
  if (e.ref_mitra && e.ref_mitra !== String(b.ref_pengirim)) throw NotFound('Permintaan tele-ekspertise');
  const dariHub = e.arah === 'KELUAR';
  if (dariHub ? !STATUS_DARI_HUB.includes(b.status) : !STATUS_DARI_SPOKE.includes(b.status)) throw new AppError(409, 'STATUS_TIDAK_SAH', `Status ${b.status} tidak sah untuk arah ini`);
  if (e.status === b.status) return { ok: true, duplikat: true };
  if (['SELESAI', 'BATAL'].includes(e.status) || (e.status === 'DITOLAK' && b.status !== 'SELESAI')) throw new AppError(409, 'STATUS_TIDAK_SAH', `Permintaan sudah ${e.status}`);
  if (!dariHub && b.status === 'SELESAI' && e.status !== 'DIJAWAB') throw new AppError(409, 'STATUS_TIDAK_SAH', 'Belum dijawab');
  if (!dariHub && b.status === 'BATAL' && !BISA_BATAL.includes(e.status)) throw new AppError(409, 'STATUS_TIDAK_SAH', `Permintaan sudah ${e.status}`);
  await transaction(async (conn) => {
    if (b.status === 'DIJAWAB') {
      const j = b.jawaban ?? {};
      await query(
        "UPDATE tele_ekspertise SET status = 'DIJAWAB', status_at = NOW(), dijawab_at = NOW(), jawaban_temuan = ?, jawaban_rekomendasi = ?, saran_rujuk = ?, penjawab_nama = ?, ref_mitra = COALESCE(ref_mitra, ?) WHERE id = ?",
        [j.temuan ?? null, j.rekomendasi ?? null, j.saran_rujuk ? 1 : 0, j.penjawab_nama ?? null, String(b.ref_pengirim), e.id],
        conn,
      );
    } else {
      await query('UPDATE tele_ekspertise SET status = ?, alasan_status = ?, status_at = NOW(), ref_mitra = COALESCE(ref_mitra, ?) WHERE id = ?', [b.status, b.alasan ?? null, String(b.ref_pengirim), e.id], conn);
    }
    await logEks(e.id, b.status, b.alasan ?? (b.status === 'DIJAWAB' ? 'Jawaban pengampu diterima' : null), `Mitra: ${m.nama}`, null, conn);
  });
  kabari({ ...e, status: b.status });
  return { ok: true, duplikat: false };
}

// =============================================================================
// Pengiriman (outbox)
// =============================================================================
async function kirimSatu(ob) {
  const e = await queryOne('SELECT e.id, e.arah, e.ref_mitra, e.mitra_id, m.kode_kami, m.base_url, m.rahasia, m.mode, m.aktif FROM tele_ekspertise e JOIN tele_mitra m ON m.id = e.mitra_id WHERE e.id = ?', [ob.ekspertise_id]);
  if (!e || e.mode !== 'API' || !e.aktif || !e.base_url || !e.rahasia || !e.kode_kami) throw new Error('Mitra tidak aktif / konfigurasi API belum lengkap');
  let payload = typeof ob.payload === 'string' ? JSON.parse(ob.payload) : ob.payload;
  if (ob.jenis === 'STATUS') {
    if (!e.ref_mitra) throw new Error('Menunggu permintaan awal terkirim (ref mitra belum ada)');
    payload = { ...payload, ref_penerima: e.ref_mitra };
  }
  payload = JSON.parse(JSON.stringify(payload));
  const secret = decryptSecret(e.rahasia)?.secret;
  const waktu = String(Math.floor(Date.now() / 1000));
  const url = `${String(e.base_url).replace(/\/+$/, '')}/api/v1/telekonsultasi/antar-rs/${ob.jenis === 'PERMINTAAN' ? 'masuk' : 'status'}`;
  // KEAMANAN: URL dicek ulang saat dipanggil (DNS dapat berubah setelah disimpan).
  await assertUrlAman(url, { label: 'URL SIMRS mitra', mode: process.env.NODE_ENV === 'production' ? 'PROD' : 'DEV', izinkanPrivat: true });
  const mulai = Date.now();
  let res;
  let teks = '';
  try {
    res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(BATAS_WAKTU_MS),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'simrs', 'X-Tele-Pengirim': e.kode_kami, 'X-Tele-Waktu': waktu, 'X-Tele-Tanda': tandaTangan(secret, waktu, payload) },
      body: JSON.stringify(payload),
    });
    teks = await res.text();
  } catch (err) {
    await logIntegrasi({ kode: KODE_LOG, method: 'POST', endpoint: url, kodeRespon: 'JARINGAN', pesan: err.message, durasiMs: Date.now() - mulai, request: { jenis: ob.jenis, ekspertise_id: e.id } });
    throw new Error(`Mitra tidak dapat dihubungi: ${err.message}`);
  }
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    json = null;
  }
  await logIntegrasi({ kode: KODE_LOG, method: 'POST', endpoint: url, statusHttp: res.status, kodeRespon: json?.success ? 'OK' : json?.error?.code ?? res.status, pesan: json?.error?.message ?? null, durasiMs: Date.now() - mulai, request: { jenis: ob.jenis, ekspertise_id: e.id }, response: json?.data ?? null });
  if (!res.ok || !json?.success) {
    // 409 status sudah sama/terlambat untuk STATUS → tidak perlu diulang.
    if (ob.jenis === 'STATUS' && res.status === 409) return { final: true, galat: json?.error?.message ?? 'Ditolak mitra (409)' };
    throw new Error(`Mitra menolak: HTTP ${res.status}${json?.error?.message ? ` — ${json.error.message}` : ''}`);
  }
  if (ob.jenis === 'PERMINTAAN' && json.data?.ref) {
    await query('UPDATE tele_ekspertise SET ref_mitra = ?, no_mitra = ? WHERE id = ?', [String(json.data.ref).slice(0, 40), json.data.no_permintaan ? String(json.data.no_permintaan).slice(0, 40) : null, e.id]);
  }
  return { final: true, galat: null };
}

/**
 * Proses antrean kirim (dipanggil pekerja `tele-ekspertise` & langsung setelah aksi pengguna).
 * Klaim baris secara atomik (berikutnya_at digeser) agar dua proses tidak mengirim pesan yang sama.
 */
export async function prosesOutbox({ ekspertiseId = null, batas = 20 } = {}) {
  const rows = await query(
    `SELECT * FROM tele_outbox WHERE status = 'MENUNGGU' AND berikutnya_at <= NOW() ${ekspertiseId ? 'AND ekspertise_id = ?' : ''} ORDER BY id LIMIT ?`,
    ekspertiseId ? [ekspertiseId, batas] : [batas],
  );
  let terkirim = 0;
  for (const ob of rows) {
    const klaim = await query("UPDATE tele_outbox SET berikutnya_at = NOW() + INTERVAL 2 MINUTE WHERE id = ? AND status = 'MENUNGGU' AND berikutnya_at <= NOW()", [ob.id]);
    if (!klaim.affectedRows) continue;
    // Urutan per permintaan: pesan lebih awal yang belum terkirim harus lebih dulu.
    const lebihAwal = await queryOne("SELECT id FROM tele_outbox WHERE ekspertise_id = ? AND id < ? AND status = 'MENUNGGU' LIMIT 1", [ob.ekspertise_id, ob.id]);
    if (lebihAwal) {
      await query('UPDATE tele_outbox SET berikutnya_at = NOW() WHERE id = ?', [ob.id]);
      continue;
    }
    try {
      const r = await kirimSatu(ob);
      await query("UPDATE tele_outbox SET status = 'TERKIRIM', terkirim_at = NOW(), percobaan = percobaan + 1, galat = ? WHERE id = ?", [r.galat, ob.id]);
      terkirim += 1;
    } catch (err) {
      const n = Number(ob.percobaan) + 1;
      const gagal = n >= MAKS_PERCOBAAN;
      await query(`UPDATE tele_outbox SET percobaan = ?, status = ?, galat = ?, berikutnya_at = NOW() + INTERVAL ? MINUTE WHERE id = ?`, [n, gagal ? 'GAGAL' : 'MENUNGGU', String(err.message).slice(0, 500), Math.min(60, 2 ** (n - 1)), ob.id]);
    }
    const sisa = await queryOne("SELECT SUM(status = 'MENUNGGU') AS menunggu, SUM(status = 'GAGAL') AS gagal FROM tele_outbox WHERE ekspertise_id = ?", [ob.ekspertise_id]);
    await query('UPDATE tele_ekspertise SET sinkron = ? WHERE id = ?', [Number(sisa.gagal) ? 'GAGAL' : Number(sisa.menunggu) ? 'MENUNGGU' : 'TERKIRIM', ob.ekspertise_id]);
  }
  return { diproses: rows.length, terkirim };
}

/** Kirim ulang pesan GAGAL (manual). */
export async function kirimUlang(id) {
  const r = await query("UPDATE tele_outbox SET status = 'MENUNGGU', percobaan = 0, berikutnya_at = NOW() WHERE ekspertise_id = ? AND status = 'GAGAL'", [id]);
  if (!r.affectedRows) {
    const menunggu = await queryOne("SELECT id FROM tele_outbox WHERE ekspertise_id = ? AND status = 'MENUNGGU' LIMIT 1", [id]);
    if (!menunggu) throw Conflict('Tidak ada pesan yang perlu dikirim ulang');
    await query("UPDATE tele_outbox SET berikutnya_at = NOW() WHERE ekspertise_id = ? AND status = 'MENUNGGU'", [id]);
  }
  await prosesOutbox({ ekspertiseId: id });
  return getEkspertise(id);
}


