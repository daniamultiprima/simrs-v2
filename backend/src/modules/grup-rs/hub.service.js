/**
 * SISI HUB GRUP RS (N3-04): registri anggota, paket aktivasi, rotasi/terbit ulang/cabut kunci,
 * tarik KPI terjadwal, distribusi paket master.
 *
 * Paket aktivasi = "SIMRSGRUP1." + base64url(JSON{hub, anggota, kunci dua arah}) — berisi RAHASIA,
 * ditampilkan SEKALI kepada admin hub untuk diserahkan lewat saluran aman ke admin anggota.
 * Aktivasi selesai saat anggota memanggil hub (tanda tangan kunci anggota) DAN hub berhasil
 * memanggil balik anggota (tanda tangan kunci hub) — kedua arah terbukti.
 */
import crypto from 'node:crypto';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { encryptSecret, decryptSecret } from '../../core/vault.js';
import { AppError, Conflict, NotFound } from '../../core/errors.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { env } from '../../config/env.js';
import { formatDate } from '../../utils/date.js';
import { buatPasanganKunci, panggilM2M, rahasiaValid } from './m2m.js';
import { bacaKonfigurasi, wajibPeran } from './konfigurasi.js';
import { hitungKpiLokal, kpiSchema, periodeMundur, simpanSnapshot } from './kpi.js';

export const PREFIX_AKTIVASI = 'SIMRSGRUP1.';
export const KODE_RS_RE = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;

// ---- Kunci -------------------------------------------------------------------------------
function dekripsi(teks) {
  if (!teks) return null;
  try {
    const r = decryptSecret(teks);
    return rahasiaValid(r) ? r : null;
  } catch {
    return null;
  }
}
export const kunciAnggota = (a) => dekripsi(a?.rahasia);

/** Bentuk anggota untuk frontend (tanpa rahasia). */
export function anggotaPublik(a) {
  const { rahasia: _r, rahasia_baru: _rb, kunci_hub_id_baru: _kh, kunci_anggota_id_baru: _ka, ...lain } = a;
  return { ...lain, izin_keuangan: Boolean(a.izin_keuangan), rotasi_berjalan: Boolean(a.rahasia_baru) };
}

/** Cari kunci ANGGOTA (permintaan masuk ke hub). Kunci rotasi yang sedang dipasang juga diterima. */
export async function cariKunciHub(kunciId, { izinkanMenunggu = false } = {}) {
  const konf = await bacaKonfigurasi();
  if (konf.peran !== 'HUB') return null;
  const a = await queryOne('SELECT * FROM grup_anggota WHERE kunci_anggota_id = ? OR kunci_anggota_id_baru = ?', [kunciId, kunciId]);
  if (!a) return null;
  if (a.status === 'DICABUT') return null;
  if (a.status === 'MENUNGGU_AKTIVASI' && !izinkanMenunggu) return null;
  const r = a.kunci_anggota_id === kunciId ? dekripsi(a.rahasia) : dekripsi(a.rahasia_baru);
  if (!r || r.anggota.id !== kunciId) return null;
  return { secret: r.anggota.secret, mitraKode: a.kode, anggota: a, konf };
}

/** Panggil endpoint M2M seorang anggota memakai kunci HUB. */
export async function panggilAnggota(a, opt, konf = null) {
  const k = kunciAnggota(a);
  if (!k) throw new AppError(409, 'GRUP_KUNCI_HILANG', `Kunci M2M ${a.kode} tidak tersedia — terbitkan ulang paket aktivasi`);
  const c = konf ?? (await bacaKonfigurasi());
  const hasil = await panggilM2M({ baseUrl: a.url_api, kunci: k.hub, mitraKode: a.kode, izinkanPrivat: Boolean(c.izinkan_privat), ...opt });
  await query('UPDATE grup_anggota SET terakhir_kontak_at = NOW() WHERE id = ?', [a.id]).catch(() => {});
  return hasil;
}

/** Paket aktivasi (rahasia!) untuk diserahkan ke admin anggota. */
export function susunPaketAktivasi(konf, a, kunci) {
  const isi = {
    v: 1,
    hub: { kode: konf.kode_rs, nama: konf.nama_rs, url_api: konf.hub_url_api },
    anggota: { kode: a.kode, nama: a.nama },
    kunci,
    dibuat: new Date().toISOString(),
  };
  return PREFIX_AKTIVASI + Buffer.from(JSON.stringify(isi), 'utf8').toString('base64url');
}

/** Validasi URL M2M sesuai mode (PROD wajib https + publik, kecuali jaringan privat diizinkan). */
export async function cekUrl(url, label, konf) {
  await assertUrlAman(url, { label, mode: env.isProduction ? 'PROD' : 'DEV', izinkanPrivat: Boolean(konf?.izinkan_privat) });
}

// ---- Registri ------------------------------------------------------------------------------
export const anggotaSchema = z
  .object({
    kode: z.string().trim().toUpperCase().regex(KODE_RS_RE, 'Kode RS: huruf besar/angka/_/- (2–20 karakter)'),
    nama: z.string().trim().min(3, 'Nama RS wajib diisi').max(150),
    url_api: z.url({ error: 'URL API tidak valid' }).max(255).transform((s) => s.replace(/\/+$/, '')),
    url_web: z.preprocess((v) => (v === '' ? null : v), z.url({ error: 'URL web tidak valid' }).max(255).transform((s) => s.replace(/\/+$/, '')).nullable().optional()),
    izin_keuangan: z.boolean().default(false),
    catatan: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(500).nullable().optional()),
  })
  .strict();

export async function daftarAnggota() {
  const rows = await query(
    `SELECT a.*, (SELECT COUNT(*) FROM grup_master_distribusi d WHERE d.anggota_id = a.id AND d.status <> 'TERKIRIM') AS distribusi_tertunda
       FROM grup_anggota a ORDER BY a.status = 'DICABUT', a.kode`,
  );
  return rows.map(anggotaPublik);
}

export async function tambahAnggota(data, user) {
  const konf = await wajibPeran('HUB');
  if (!konf.kode_rs || !konf.hub_url_api) throw Conflict('Lengkapi kode RS & URL API hub di Pengaturan sebelum mendaftarkan anggota');
  if (data.kode === konf.kode_rs) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { kode: 'Kode sama dengan kode hub' });
  await cekUrl(data.url_api, 'URL API anggota', konf);
  if (data.url_web) await cekUrl(data.url_web, 'URL web anggota', konf);
  const kunci = buatPasanganKunci();
  let id;
  try {
    const r = await query(
      `INSERT INTO grup_anggota (kode, nama, url_api, url_web, izin_keuangan, catatan, kunci_hub_id, kunci_anggota_id, rahasia, kunci_dibuat_at, dibuat_oleh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
      [data.kode, data.nama, data.url_api, data.url_web ?? null, data.izin_keuangan ? 1 : 0, data.catatan ?? null, kunci.hub.id, kunci.anggota.id, encryptSecret(kunci), user.id],
    );
    id = r.insertId;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError(409, 'CONFLICT', `Kode RS ${data.kode} sudah terdaftar`, { kode: 'Kode sudah terdaftar' });
    throw err;
  }
  const a = await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id]);
  return { anggota: anggotaPublik(a), paket_aktivasi: susunPaketAktivasi(konf, a, kunci) };
}

export async function ubahAnggota(id, data) {
  const konf = await wajibPeran('HUB');
  const a = await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id]);
  if (!a) throw NotFound('Anggota');
  if (data.url_api) await cekUrl(data.url_api, 'URL API anggota', konf);
  if (data.url_web) await cekUrl(data.url_web, 'URL web anggota', konf);
  const kol = Object.entries(data).filter(([k, v]) => v !== undefined && ['nama', 'url_api', 'url_web', 'izin_keuangan', 'catatan'].includes(k));
  if (kol.length) {
    await query(`UPDATE grup_anggota SET ${kol.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kol.map(([k, v]) => (k === 'izin_keuangan' ? (v ? 1 : 0) : v)), id]);
  }
  return anggotaPublik(await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id]));
}

/**
 * TERBIT ULANG paket aktivasi (kunci bocor / anggota dipasang ulang / setelah dicabut):
 * kunci lama LANGSUNG tidak berlaku, status kembali MENUNGGU_AKTIVASI.
 */
export async function terbitkanUlang(id) {
  const konf = await wajibPeran('HUB');
  const kunci = buatPasanganKunci();
  const a = await transaction(async (conn) => {
    const cur = await queryOne('SELECT * FROM grup_anggota WHERE id = ? FOR UPDATE', [id], conn);
    if (!cur) throw NotFound('Anggota');
    await query(
      `UPDATE grup_anggota SET status = 'MENUNGGU_AKTIVASI', kunci_hub_id = ?, kunci_anggota_id = ?, rahasia = ?, kunci_hub_id_baru = NULL,
              kunci_anggota_id_baru = NULL, rahasia_baru = NULL, kunci_dibuat_at = NOW(), dicabut_at = NULL, alasan_cabut = NULL, aktivasi_at = NULL
        WHERE id = ?`,
      [kunci.hub.id, kunci.anggota.id, encryptSecret(kunci), id],
      conn,
    );
    return queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id], conn);
  });
  return { anggota: anggotaPublik(a), paket_aktivasi: susunPaketAktivasi(konf, a, kunci) };
}

/**
 * ROTASI KUNCI otomatis lewat M2M (anggota harus AKTIF & terjangkau):
 *  1. kunci baru disimpan sebagai "baru" (hub sudah menerima tanda tangan kunci anggota baru),
 *  2. kunci baru dikirim ke anggota dengan tanda tangan kunci hub LAMA,
 *  3. berhasil → kunci baru menggantikan lama; gagal → kunci baru dibuang, kunci lama tetap.
 */
export async function rotasiKunci(id, { requestId } = {}) {
  const konf = await wajibPeran('HUB');
  const a = await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id]);
  if (!a) throw NotFound('Anggota');
  if (a.status !== 'AKTIF') throw Conflict(`Rotasi otomatis hanya untuk anggota AKTIF (status: ${a.status}). Gunakan "Terbitkan ulang paket aktivasi".`);
  if (a.rahasia_baru) throw Conflict('Rotasi lain sedang berjalan — coba lagi sebentar');
  const baru = buatPasanganKunci();
  await query('UPDATE grup_anggota SET kunci_hub_id_baru = ?, kunci_anggota_id_baru = ?, rahasia_baru = ? WHERE id = ? AND rahasia_baru IS NULL', [baru.hub.id, baru.anggota.id, encryptSecret(baru), id]);
  try {
    await panggilAnggota(a, { method: 'POST', path: '/anggota/rotasi', body: { kunci: baru }, requestId }, konf);
  } catch (err) {
    await query('UPDATE grup_anggota SET kunci_hub_id_baru = NULL, kunci_anggota_id_baru = NULL, rahasia_baru = NULL WHERE id = ?', [id]);
    throw err;
  }
  await query(
    `UPDATE grup_anggota SET kunci_hub_id = kunci_hub_id_baru, kunci_anggota_id = kunci_anggota_id_baru, rahasia = rahasia_baru,
            kunci_hub_id_baru = NULL, kunci_anggota_id_baru = NULL, rahasia_baru = NULL, kunci_dibuat_at = NOW() WHERE id = ?`,
    [id],
  );
  return anggotaPublik(await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id]));
}

/** CABUT AKSES: anggota diberi tahu (best effort), lalu kunci dihapus → semua panggilan ditolak. */
export async function cabutAnggota(id, alasan, { requestId } = {}) {
  const konf = await wajibPeran('HUB');
  const a = await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id]);
  if (!a) throw NotFound('Anggota');
  if (a.status === 'DICABUT') throw Conflict('Anggota sudah dicabut');
  let diberitahu = false;
  if (a.status === 'AKTIF') {
    try {
      await panggilAnggota(a, { method: 'POST', path: '/anggota/cabut', body: { alasan }, requestId, timeoutMs: 8000 }, konf);
      diberitahu = true;
    } catch {
      diberitahu = false; // tetap dicabut — anggota tidak bisa lagi memakai kunci (dihapus di bawah)
    }
  }
  await query(
    `UPDATE grup_anggota SET status = 'DICABUT', dicabut_at = NOW(), alasan_cabut = ?, rahasia = NULL, rahasia_baru = NULL,
            kunci_hub_id = NULL, kunci_anggota_id = NULL, kunci_hub_id_baru = NULL, kunci_anggota_id_baru = NULL WHERE id = ?`,
    [alasan, id],
  );
  await query("UPDATE grup_master_distribusi SET status = 'GAGAL', galat = 'Anggota dicabut' WHERE anggota_id = ? AND status = 'MENUNGGU'", [id]);
  return { anggota: anggotaPublik(await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id])), diberitahu };
}

/** Uji koneksi dua arah: hub → anggota (ping). */
export async function ujiAnggota(id, { requestId } = {}) {
  const a = await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [id]);
  if (!a) throw NotFound('Anggota');
  if (a.status !== 'AKTIF') throw Conflict(`Anggota berstatus ${a.status}`);
  const mulai = Date.now();
  const r = await panggilAnggota(a, { path: '/anggota/ping', requestId, timeoutMs: 8000 });
  return { ok: true, durasi_ms: Date.now() - mulai, anggota: r };
}

// ---- Aktivasi (dipanggil anggota lewat M2M) -------------------------------------------------
export async function prosesAktivasi(a, { versi_aplikasi }, { requestId } = {}) {
  const konf = await bacaKonfigurasi();
  // Buktikan arah sebaliknya: hub → anggota dengan kunci hub.
  const ping = await panggilAnggota(a, { path: '/anggota/ping', requestId, timeoutMs: 10_000 }, konf);
  if (ping?.kode !== a.kode) throw Conflict(`Anggota menjawab dengan kode ${ping?.kode ?? '-'} — paket aktivasi tidak cocok`);
  await query(
    "UPDATE grup_anggota SET status = 'AKTIF', aktivasi_at = COALESCE(aktivasi_at, NOW()), terakhir_kontak_at = NOW(), versi_aplikasi = ? WHERE id = ? AND status <> 'DICABUT'",
    [versi_aplikasi ?? null, a.id],
  );
  return { hub: { kode: konf.kode_rs, nama: konf.nama_rs }, anggota: { kode: a.kode, nama: a.nama } };
}

// ---- KPI --------------------------------------------------------------------------------------
/** Tarik KPI satu anggota untuk satu periode → simpan potret. */
export async function tarikKpiAnggota(a, periode, { requestId } = {}) {
  await query('UPDATE grup_anggota SET kpi_terakhir_tarik_at = NOW() WHERE id = ?', [a.id]);
  try {
    const data = await panggilAnggota(a, { path: '/anggota/kpi', query: { periode, keuangan: a.izin_keuangan ? 1 : 0 }, requestId, timeoutMs: 60_000 });
    const v = kpiSchema.safeParse(data);
    if (!v.success) throw new AppError(502, 'GRUP_KPI_TIDAK_VALID', `KPI dari ${a.kode} tidak sesuai skema: ${v.error.issues[0]?.path.join('.')} ${v.error.issues[0]?.message}`);
    if (v.data.periode !== periode) throw new AppError(502, 'GRUP_KPI_TIDAK_VALID', `KPI dari ${a.kode} untuk periode lain (${v.data.periode})`);
    // Hub tidak meminta keuangan → buang walau anggota mengirim.
    const bersih = a.izin_keuangan ? v.data : { ...v.data, keuangan: null, klaim: { ...v.data.klaim, nilai: null } };
    await simpanSnapshot({ rsKode: a.kode, anggotaId: a.id, data: bersih });
    await query('UPDATE grup_anggota SET kpi_terakhir_sukses_at = NOW(), kpi_galat = NULL, kpi_gagal_beruntun = 0 WHERE id = ?', [a.id]);
    return { kode: a.kode, periode, ok: true };
  } catch (err) {
    await query('UPDATE grup_anggota SET kpi_galat = ?, kpi_gagal_beruntun = kpi_gagal_beruntun + 1 WHERE id = ?', [String(err.message).slice(0, 500), a.id]);
    return { kode: a.kode, periode, ok: false, galat: err.message };
  }
}

/** KPI RS hub sendiri (bila hub ikut layanan). */
export async function hitungKpiHub(konf, periode) {
  const data = await hitungKpiLokal({ periode, keuangan: true });
  await simpanSnapshot({ rsKode: konf.kode_rs, anggotaId: null, data });
  return { kode: konf.kode_rs, periode, ok: true };
}

/**
 * Tarik KPI (manual / pekerja). `anggotaId` kosong = semua anggota AKTIF (+ hub bila ikut layanan).
 * `bulanMundur` = berapa bulan ke belakang ikut ditarik (0 = periode itu saja, maks 11).
 */
export async function tarikKpi({ anggotaId = null, periode = formatDate().slice(0, 7), bulanMundur = 0, requestId = null } = {}) {
  const konf = await wajibPeran('HUB');
  const anggota = await query(`SELECT * FROM grup_anggota WHERE status = 'AKTIF'${anggotaId ? ' AND id = ?' : ''} ORDER BY kode`, anggotaId ? [anggotaId] : []);
  if (anggotaId && !anggota.length) throw Conflict('Anggota tidak ditemukan / tidak AKTIF');
  const periodeList = Array.from({ length: Math.min(Math.max(bulanMundur, 0), 11) + 1 }, (_, i) => periodeMundur(periode, i));
  const hasil = [];
  for (const p of periodeList) {
    for (const a of anggota) hasil.push(await tarikKpiAnggota(a, p, { requestId }));
    if (!anggotaId && konf.ikut_layanan && konf.kode_rs) {
      try {
        hasil.push(await hitungKpiHub(konf, p));
      } catch (err) {
        hasil.push({ kode: konf.kode_rs, periode: p, ok: false, galat: err.message });
      }
    }
  }
  return { periode: periodeList, hasil, sukses: hasil.filter((h) => h.ok).length, gagal: hasil.filter((h) => !h.ok).length };
}

/** Pekerja terjadwal: bulan berjalan + bulan lalu (koreksi data mundur). */
export async function pekerjaKpi() {
  const konf = await bacaKonfigurasi();
  if (konf.peran !== 'HUB') return { lewati: 'bukan hub' };
  return tarikKpi({ periode: formatDate().slice(0, 7), bulanMundur: 1 });
}

// ---- Distribusi paket master ------------------------------------------------------------------
const tunda = (percobaan) => Math.min(60, 2 ** Math.max(0, percobaan - 1));
const MAKS_PERCOBAAN = 10;

/** Kirim satu baris distribusi (paket → anggota). Tidak melempar. */
export async function kirimDistribusi(distribusiId, { requestId } = {}) {
  const d = await queryOne(
    `SELECT d.*, p.uid, p.jenis, p.versi, p.judul, p.catatan, p.opsi, p.items, p.status AS paket_status
       FROM grup_master_distribusi d JOIN grup_master_paket p ON p.id = d.paket_id WHERE d.id = ?`,
    [distribusiId],
  );
  if (!d || d.status === 'TERKIRIM' || d.paket_status !== 'TERBIT') return { id: distribusiId, ok: d?.status === 'TERKIRIM' };
  const a = await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [d.anggota_id]);
  if (!a || a.status !== 'AKTIF') {
    await query("UPDATE grup_master_distribusi SET status = 'GAGAL', galat = ? WHERE id = ?", [`Anggota ${a?.status ?? 'tidak ada'}`, d.id]);
    return { id: d.id, ok: false };
  }
  try {
    await panggilAnggota(a, {
      method: 'POST',
      path: '/anggota/master/paket',
      body: { uid: d.uid, jenis: d.jenis, versi: d.versi, judul: d.judul, catatan: d.catatan, opsi: d.opsi ?? {}, items: d.items },
      requestId,
      timeoutMs: 30_000,
    });
    await query("UPDATE grup_master_distribusi SET status = 'TERKIRIM', terkirim_at = NOW(), galat = NULL, percobaan = percobaan + 1 WHERE id = ?", [d.id]);
    return { id: d.id, kode: a.kode, ok: true };
  } catch (err) {
    const n = Number(d.percobaan) + 1;
    await query(
      `UPDATE grup_master_distribusi SET percobaan = ?, galat = ?, status = IF(? >= ?, 'GAGAL', 'MENUNGGU'),
              berikut_at = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?`,
      [n, String(err.message).slice(0, 500), n, MAKS_PERCOBAAN, tunda(n), d.id],
    );
    return { id: d.id, kode: a.kode, ok: false, galat: err.message };
  }
}

/** Pekerja: kirim distribusi yang jatuh tempo. */
export async function pekerjaDistribusi() {
  const rows = await query("SELECT id FROM grup_master_distribusi WHERE status = 'MENUNGGU' AND (berikut_at IS NULL OR berikut_at <= NOW()) ORDER BY id LIMIT 50");
  let ok = 0;
  for (const r of rows) if ((await kirimDistribusi(r.id)).ok) ok += 1;
  return { diproses: rows.length, terkirim: ok };
}

/** Laporan keputusan anggota atas sebuah paket (M2M masuk). */
export async function terimaLaporanMaster(a, { uid, ringkasan }) {
  const r = await query(
    `UPDATE grup_master_distribusi d JOIN grup_master_paket p ON p.id = d.paket_id
        SET d.laporan = ?, d.laporan_at = NOW(), d.status = 'TERKIRIM', d.terkirim_at = COALESCE(d.terkirim_at, NOW())
      WHERE p.uid = ? AND d.anggota_id = ?`,
    [JSON.stringify(ringkasan), uid, a.id],
  );
  if (!r.affectedRows) throw NotFound('Paket untuk anggota ini');
  return { dicatat: true };
}

export const uidBaru = () => crypto.randomUUID();
