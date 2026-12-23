/**
 * MASTER FASKES TUJUAN (Organization SATUSEHAT) — Master Sarana Index (MSI).
 * Sumber: https://satusehat.kemkes.go.id/platform/docs/id/master-data/master-sarana-index/rest-api-msi/
 *   GET {host}/masterdata/v1/mastersaranaindex/mastersarana?limit=&page=&jenis_sarana=104&jenis_sarana=103…
 *       &nama=&kode_provinsi=&kode_kabkota=&kode_satusehat=   (token OAuth2 yang sama dengan FHIR)
 *   Respons: { status_code, message, page, total_page, data:[{ kode_satusehat, kode_sarana, nama, telp,
 *     alamat, provinsi{nama}, kabkota{nama}, jenis_sarana{kode,nama}, subjenis{nama}, kelas_sarana{nama},
 *     operasional, status_aktif }] }
 * ASUMSI: kode_satusehat (10 digit) = Organization ID SATUSEHAT fasyankes (dipakai sebagai
 * ServiceRequest.performer / Task.owner). Faskes juga tercatat otomatis dari rekomendasi SATUSEHAT Rujukan.
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { likeParam } from '../../core/http.js';
import { requireIntegrasi } from '../../core/integrasi.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';

export const ORG_ID_RE = /^[A-Za-z0-9\-.]{1,64}$/;
export const JENIS_SARANA = { 101: 'Praktik mandiri', 102: 'Puskesmas', 103: 'Klinik', 104: 'Rumah sakit' };

function msiBase(cfg) {
  try {
    return `${new URL(String(cfg.konfigurasi.base_url ?? '')).origin}/masterdata`;
  } catch {
    throw BadRequest('FHIR Base URL SATUSEHAT belum valid (Konsol Sistem → Integrasi)');
  }
}

const s = (v, n) => (v == null || v === '' ? null : String(v).slice(0, n));
/** Petakan satu baris MSI ke bentuk master faskes. */
export function petakanMsi(d) {
  return {
    org_id: s(d?.kode_satusehat, 64),
    kode_sarana: s(d?.kode_sarana, 40),
    nama: s(d?.nama, 200),
    jenis_sarana: s(d?.jenis_sarana?.kode, 10),
    jenis_nama: s(d?.jenis_sarana?.nama, 80),
    subjenis_nama: s(d?.subjenis?.nama, 120),
    kelas: s(d?.kelas_sarana?.nama, 40),
    alamat: s(d?.alamat, 500),
    provinsi: s(d?.provinsi?.nama, 80),
    kabkota: s(d?.kabkota?.nama, 120),
    telp: s(String(d?.telp ?? '').replace(/_+$/, ''), 60),
    operasional: d?.operasional ?? null,
    status_aktif: d?.status_aktif ?? null,
  };
}

/** Cari langsung ke MSI. */
export async function cariMsi({ nama, jenis, kodeProvinsi, kodeKabkota, kodeSatusehat, page = 1, limit = 20 }, penggunaId) {
  const cfg = await requireIntegrasi('SATUSEHAT');
  const p = new URLSearchParams({ limit: String(limit), page: String(page) });
  for (const j of jenis?.length ? jenis : ['104', '103', '102']) p.append('jenis_sarana', String(j));
  if (nama) p.set('nama', nama);
  if (kodeProvinsi) p.set('kode_provinsi', kodeProvinsi);
  if (kodeKabkota) p.set('kode_kabkota', kodeKabkota);
  if (kodeSatusehat) p.set('kode_satusehat', kodeSatusehat);
  const res = await fhirRequest('GET', `/v1/mastersaranaindex/mastersarana?${p}`, undefined, { cfg, baseOverride: msiBase(cfg), penggunaId });
  const data = (Array.isArray(res?.data) ? res.data : []).map(petakanMsi).filter((x) => x.org_id && ORG_ID_RE.test(x.org_id) && x.nama);
  return { page: Number(res?.page ?? page), total_page: Number(res?.total_page ?? 1), data };
}

/** Simpan / perbarui faskes (idempoten per org_id). */
export async function simpanFaskes(f, sumber = 'MANUAL', conn) {
  if (!f.org_id || !ORG_ID_RE.test(f.org_id)) throw BadRequest('Organization ID SATUSEHAT tidak valid');
  if (!f.nama) throw BadRequest('Nama faskes wajib diisi');
  await query(
    `INSERT INTO faskes_satusehat (org_id, kode_sarana, kode_bpjs, nama, jenis_sarana, jenis_nama, subjenis_nama, kelas, strata, alamat, provinsi, kabkota, telp, sumber, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${sumber === 'MANUAL' ? 'NULL' : 'NOW()'})
     ON DUPLICATE KEY UPDATE nama = VALUES(nama), kode_sarana = COALESCE(VALUES(kode_sarana), kode_sarana), kode_bpjs = COALESCE(VALUES(kode_bpjs), kode_bpjs),
       jenis_sarana = COALESCE(VALUES(jenis_sarana), jenis_sarana), jenis_nama = COALESCE(VALUES(jenis_nama), jenis_nama),
       subjenis_nama = COALESCE(VALUES(subjenis_nama), subjenis_nama), kelas = COALESCE(VALUES(kelas), kelas), strata = COALESCE(VALUES(strata), strata),
       alamat = COALESCE(VALUES(alamat), alamat), provinsi = COALESCE(VALUES(provinsi), provinsi), kabkota = COALESCE(VALUES(kabkota), kabkota),
       telp = COALESCE(VALUES(telp), telp), sumber = IF(sumber = 'MSI', sumber, VALUES(sumber)), synced_at = COALESCE(VALUES(synced_at), synced_at), aktif = 1`,
    [f.org_id, f.kode_sarana ?? null, f.kode_bpjs ?? null, f.nama, f.jenis_sarana ?? null, f.jenis_nama ?? null, f.subjenis_nama ?? null, f.kelas ?? null, f.strata ?? null, f.alamat ?? null, f.provinsi ?? null, f.kabkota ?? null, f.telp ?? null, sumber],
    conn,
  );
  return queryOne('SELECT * FROM faskes_satusehat WHERE org_id = ?', [f.org_id], conn);
}

export async function daftarFaskes({ q, aktif, paging }) {
  const where = ['1=1'];
  const params = [];
  if (aktif !== undefined) {
    where.push('aktif = ?');
    params.push(aktif ? 1 : 0);
  }
  if (q) {
    where.push('(nama LIKE ? OR org_id LIKE ? OR kode_sarana LIKE ? OR kode_bpjs LIKE ? OR kabkota LIKE ?)');
    const l = likeParam(q);
    params.push(l, l, l, l, l);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT * FROM faskes_satusehat ${w} ORDER BY nama LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM faskes_satusehat ${w}`, params),
  ]);
  return { rows, total: count.total };
}

export async function ubahFaskes(id, b) {
  const cur = await queryOne('SELECT id FROM faskes_satusehat WHERE id = ?', [id]);
  if (!cur) throw NotFound('Faskes');
  const cols = ['kode_bpjs', 'strata', 'telp', 'aktif'].filter((c) => b[c] !== undefined);
  if (cols.length) await query(`UPDATE faskes_satusehat SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => (c === 'aktif' ? (b[c] ? 1 : 0) : b[c])), id]);
  return queryOne('SELECT * FROM faskes_satusehat WHERE id = ?', [id]);
}
