/**
 * SISI ANGGOTA GRUP RS (N3-04): aktivasi dengan paket dari hub, verifikasi permintaan hub,
 * rotasi kunci, pencabutan/pemutusan, dan opsi berbagi (keuangan, SSO).
 * Anggota HANYA berbicara dengan SATU hub; tidak ada jalur langsung antar-anggota.
 */
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { encryptSecret } from '../../core/vault.js';
import { AppError, BadRequest, Conflict } from '../../core/errors.js';
import { panggilM2M, rahasiaValid } from './m2m.js';
import { bacaKonfigurasi, rahasiaAnggota, wajibAnggotaAktif, wajibPeran } from './konfigurasi.js';
import { KODE_RS_RE, PREFIX_AKTIVASI } from './hub.service.js';

export const VERSI_APLIKASI = 'simrs-v2';
const MASA_TENGGANG_MENIT = 15;

const kunciSchema = z.object({ id: z.string(), secret: z.string() }).strict();
const paketSchema = z
  .object({
    v: z.literal(1),
    hub: z.object({ kode: z.string().regex(KODE_RS_RE), nama: z.string().min(1).max(150), url_api: z.url().max(255) }).strict(),
    anggota: z.object({ kode: z.string().regex(KODE_RS_RE), nama: z.string().min(1).max(150) }).strict(),
    kunci: z.object({ hub: kunciSchema, anggota: kunciSchema }).strict(),
    dibuat: z.string().max(40),
  })
  .strict();

/** Uraikan paket aktivasi (string dari hub). Lempar 422 bila rusak. */
export function uraikanPaket(teks) {
  const s = String(teks ?? '').trim();
  const salah = () => new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { paket_aktivasi: 'Paket aktivasi tidak valid / rusak — salin ulang utuh dari hub' });
  if (!s.startsWith(PREFIX_AKTIVASI) || s.length > 4000) throw salah();
  let isi;
  try {
    isi = JSON.parse(Buffer.from(s.slice(PREFIX_AKTIVASI.length), 'base64url').toString('utf8'));
  } catch {
    throw salah();
  }
  const r = paketSchema.safeParse(isi);
  if (!r.success || !rahasiaValid(r.data.kunci)) throw salah();
  return r.data;
}

/** Panggil hub memakai kunci ANGGOTA. */
export async function panggilHub(opt, ctx = null) {
  const { konf, rahasia } = ctx ?? (await wajibAnggotaAktif());
  return panggilM2M({ baseUrl: konf.hub_url_api, kunci: rahasia.anggota, mitraKode: konf.hub_kode, izinkanPrivat: Boolean(konf.izinkan_privat), ...opt });
}

/**
 * AKTIVASI: simpan kunci (status MENUNGGU) → panggil hub /hub/aktivasi → hub memanggil balik /anggota/ping
 * → AKTIF. Gagal → status tetap MENUNGGU + galat_terakhir (aktivasi bisa diulang dengan paket yang sama).
 */
export async function aktivasi({ paket_aktivasi, izinkan_privat }, { user, requestId }) {
  const p = uraikanPaket(paket_aktivasi);
  await transaction(async (conn) => {
    const konf = await bacaKonfigurasi(conn, { kunci: true });
    if (konf.peran === 'HUB') throw Conflict('Instalasi ini berperan sebagai HUB — tidak bisa sekaligus menjadi anggota');
    if (konf.peran === 'ANGGOTA' && konf.status === 'AKTIF') throw Conflict('Instalasi ini sudah AKTIF sebagai anggota. Putuskan dulu bila ingin pindah hub.');
    await query(
      `UPDATE grup_rs_konfigurasi SET peran = 'ANGGOTA', status = 'MENUNGGU', kode_rs = ?, nama_rs = ?, hub_kode = ?, hub_nama = ?, hub_url_api = ?,
              kunci_hub_id = ?, kunci_anggota_id = ?, rahasia = ?, kunci_hub_id_lama = NULL, rahasia_lama = NULL, rahasia_lama_sampai = NULL,
              izinkan_privat = ?, galat_terakhir = NULL, diubah_oleh = ? WHERE id = 1`,
      [p.anggota.kode, p.anggota.nama, p.hub.kode, p.hub.nama, p.hub.url_api.replace(/\/+$/, ''), p.kunci.hub.id, p.kunci.anggota.id, encryptSecret(p.kunci),
        izinkan_privat ? 1 : 0, user.id],
      conn,
    );
  });
  const konf = await bacaKonfigurasi();
  try {
    const r = await panggilM2M({
      baseUrl: konf.hub_url_api, kunci: p.kunci.anggota, mitraKode: konf.hub_kode, izinkanPrivat: Boolean(konf.izinkan_privat),
      method: 'POST', path: '/hub/aktivasi', body: { versi_aplikasi: VERSI_APLIKASI }, requestId, timeoutMs: 30_000,
    });
    await query("UPDATE grup_rs_konfigurasi SET status = 'AKTIF', aktivasi_at = NOW(), galat_terakhir = NULL, hub_nama = COALESCE(?, hub_nama) WHERE id = 1", [r?.hub?.nama ?? null]);
    return { status: 'AKTIF', hub: { kode: konf.hub_kode, nama: r?.hub?.nama ?? konf.hub_nama }, kode_rs: konf.kode_rs };
  } catch (err) {
    await query('UPDATE grup_rs_konfigurasi SET galat_terakhir = ? WHERE id = 1', [String(err.message).slice(0, 500)]);
    throw err;
  }
}

/** Cari kunci HUB (permintaan masuk ke anggota). Kunci hub lama diterima selama masa tenggang rotasi. */
export async function cariKunciAnggota(kunciId, { izinkanMenunggu = false } = {}) {
  const konf = await queryOne('SELECT *, (rahasia_lama_sampai IS NOT NULL AND rahasia_lama_sampai > NOW()) AS lama_berlaku FROM grup_rs_konfigurasi WHERE id = 1');
  if (!konf || konf.peran !== 'ANGGOTA') return null;
  if (!(konf.status === 'AKTIF' || (izinkanMenunggu && konf.status === 'MENUNGGU'))) return null;
  let r = null;
  if (konf.kunci_hub_id === kunciId) r = rahasiaAnggota(konf);
  else if (konf.kunci_hub_id_lama === kunciId && Number(konf.lama_berlaku)) r = rahasiaAnggota(konf, 'rahasia_lama');
  if (!r || r.hub.id !== kunciId) return null;
  return { secret: r.hub.secret, mitraKode: konf.hub_kode, konf };
}

/** ROTASI dari hub (M2M): pasang kunci baru; kunci hub lama tetap diterima 15 menit. */
export async function terimaRotasi({ kunci }) {
  if (!rahasiaValid(kunci)) throw BadRequest('Kunci rotasi tidak valid');
  await transaction(async (conn) => {
    const konf = await bacaKonfigurasi(conn, { kunci: true });
    if (konf.peran !== 'ANGGOTA' || konf.status !== 'AKTIF') throw Conflict('Bukan anggota aktif');
    await query(
      `UPDATE grup_rs_konfigurasi SET kunci_hub_id_lama = kunci_hub_id, rahasia_lama = rahasia, rahasia_lama_sampai = DATE_ADD(NOW(), INTERVAL ? MINUTE),
              kunci_hub_id = ?, kunci_anggota_id = ?, rahasia = ? WHERE id = 1`,
      [MASA_TENGGANG_MENIT, kunci.hub.id, kunci.anggota.id, encryptSecret(kunci)],
      conn,
    );
  });
  return { dipasang: true };
}

/** PENCABUTAN dari hub (M2M): kunci dihapus, SSO & sinkron berhenti. */
export async function terimaCabut({ alasan }) {
  await query(
    `UPDATE grup_rs_konfigurasi SET status = 'DICABUT', rahasia = NULL, rahasia_lama = NULL, kunci_hub_id_lama = NULL, rahasia_lama_sampai = NULL, kunci_hub_id = NULL, kunci_anggota_id = NULL,
            galat_terakhir = ? WHERE id = 1 AND peran = 'ANGGOTA'`,
    [`Akses dicabut hub: ${String(alasan ?? '').slice(0, 400)}`],
  );
  return { dicabut: true };
}

/** Opsi berbagi anggota (keuangan, SSO). */
export async function ubahOpsi(data, user) {
  await wajibPeran('ANGGOTA');
  const kol = Object.entries(data).filter(([k, v]) => v !== undefined && ['bagikan_keuangan', 'sso_aktif', 'sso_percaya_2fa_hub', 'izinkan_privat'].includes(k));
  if (kol.length) await query(`UPDATE grup_rs_konfigurasi SET ${kol.map(([k]) => `${k} = ?`).join(', ')}, diubah_oleh = ? WHERE id = 1`, [...kol.map(([, v]) => (v ? 1 : 0)), user.id]);
  return bacaKonfigurasi();
}

/** PUTUS dari hub (inisiatif anggota): hub diberi tahu (best effort), kunci dihapus. */
export async function putus(alasan, { requestId }) {
  const konf = await wajibPeran('ANGGOTA');
  let diberitahu = false;
  const r = rahasiaAnggota(konf);
  if (konf.status === 'AKTIF' && r) {
    try {
      await panggilHub({ method: 'POST', path: '/hub/putus', body: { alasan }, requestId, timeoutMs: 8000 }, { konf, rahasia: r });
      diberitahu = true;
    } catch {
      diberitahu = false;
    }
  }
  await query(
    `UPDATE grup_rs_konfigurasi SET status = 'DIPUTUS', rahasia = NULL, rahasia_lama = NULL, kunci_hub_id_lama = NULL, rahasia_lama_sampai = NULL, kunci_hub_id = NULL, kunci_anggota_id = NULL,
            sso_aktif = 0, galat_terakhir = ? WHERE id = 1`,
    [`Diputus dari hub: ${String(alasan).slice(0, 400)}`],
  );
  return { diberitahu };
}

/** Hub mencatat anggota memutuskan diri (M2M dari anggota). */
export async function catatPutusDiHub(a, alasan) {
  await query(
    `UPDATE grup_anggota SET status = 'DICABUT', dicabut_at = NOW(), alasan_cabut = ?, rahasia = NULL, rahasia_baru = NULL,
            kunci_hub_id = NULL, kunci_anggota_id = NULL, kunci_hub_id_baru = NULL, kunci_anggota_id_baru = NULL WHERE id = ?`,
    [`Diputus oleh anggota: ${String(alasan).slice(0, 220)}`, a.id],
  );
  return { dicatat: true };
}

/** Kembalikan instalasi ke NONAKTIF (hub tanpa anggota aktif / anggota yang tidak aktif). */
export async function reset(user) {
  return transaction(async (conn) => {
    const konf = await bacaKonfigurasi(conn, { kunci: true });
    if (konf.peran === 'HUB') {
      const n = await queryOne("SELECT COUNT(*) AS n FROM grup_anggota WHERE status <> 'DICABUT'", [], conn);
      if (Number(n.n)) throw Conflict(`Masih ada ${n.n} anggota belum dicabut`);
    }
    if (konf.peran === 'ANGGOTA' && konf.status === 'AKTIF') throw Conflict('Putuskan keanggotaan dari hub lebih dulu');
    await query(
      `UPDATE grup_rs_konfigurasi SET peran = 'NONAKTIF', status = 'NONAKTIF', kode_rs = NULL, nama_rs = NULL, ikut_layanan = 0, hub_kode = NULL, hub_nama = NULL,
              hub_url_api = NULL, kunci_hub_id = NULL, kunci_anggota_id = NULL, rahasia = NULL, kunci_hub_id_lama = NULL, rahasia_lama = NULL,
              rahasia_lama_sampai = NULL, sso_aktif = 0, aktivasi_at = NULL, galat_terakhir = NULL, diubah_oleh = ? WHERE id = 1`,
      [user.id],
      conn,
    );
    return { peran: 'NONAKTIF' };
  });
}

/** Jadikan instalasi ini HUB (atau ubah identitas hub). */
export async function aturHub({ kode_rs, nama_rs, url_api, ikut_layanan, izinkan_privat }, user) {
  return transaction(async (conn) => {
    const konf = await bacaKonfigurasi(conn, { kunci: true });
    if (konf.peran === 'ANGGOTA') throw Conflict('Instalasi ini anggota grup — putuskan & reset dulu sebelum menjadi hub');
    if (konf.peran === 'HUB' && konf.kode_rs && konf.kode_rs !== kode_rs) {
      const n = await queryOne("SELECT COUNT(*) AS n FROM grup_anggota WHERE status <> 'DICABUT'", [], conn);
      if (Number(n.n)) throw Conflict('Kode hub tidak bisa diubah selama masih ada anggota (paket aktivasi & SSO memakai kode ini)');
    }
    const bentrok = await queryOne('SELECT id FROM grup_anggota WHERE kode = ?', [kode_rs], conn);
    if (bentrok) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { kode_rs: 'Kode dipakai salah satu anggota' });
    await query(
      `UPDATE grup_rs_konfigurasi SET peran = 'HUB', status = 'AKTIF', kode_rs = ?, nama_rs = ?, hub_url_api = ?, ikut_layanan = ?, izinkan_privat = ?,
              diubah_oleh = ? WHERE id = 1`,
      [kode_rs, nama_rs, url_api, ikut_layanan ? 1 : 0, izinkan_privat ? 1 : 0, user.id],
      conn,
    );
    return bacaKonfigurasi(conn);
  });
}

/** Ping balasan anggota (identitas minimum). */
export async function ping() {
  const konf = await bacaKonfigurasi();
  return { kode: konf.kode_rs, nama: konf.nama_rs, versi: VERSI_APLIKASI, waktu: new Date().toISOString() };
}
