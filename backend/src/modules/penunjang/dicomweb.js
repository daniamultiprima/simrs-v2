/**
 * VIEWER DICOMweb (N2-39) — SIMRS sebagai PROXY BERIZIN ke PACS (QIDO-RS / WADO-RS, DICOM PS3.18).
 * Browser TIDAK pernah menerima URL/kredensial PACS: setiap permintaan melewati sesi SIMRS, izin
 * (radiologi.* atau rme.lihat), aturan akses kunjungan (unit, pasien rahasia, log akses RM), dan
 * pencocokan Accession Number (ACSN) item order — studi milik pasien lain tidak bisa dibuka walau
 * StudyInstanceUID-nya diketahui.
 *
 *   GET /penunjang/order/:id/dicom                         studi per item radiologi (QIDO-RS /studies?AccessionNumber=)
 *   GET /penunjang/order/:id/dicom/:itemId/series?study=   seri studi (QIDO-RS /studies/{s}/series)
 *   GET /penunjang/order/:id/dicom/:itemId/instances?study=&series=   instance (QIDO-RS …/instances)
 *   GET /penunjang/order/:id/dicom/:itemId/rendered?study=&series=&instance=&frame=   JPEG (WADO-RS …/rendered)
 *
 * Konfigurasi: Konsol Sistem → Integrasi → PACS (dicomweb_url, dicomweb_auth none|basic|bearer,
 * dicomweb_user, dicomweb_secret terenkripsi). Diuji dengan server DICOMweb tiruan di
 * tests/satusehat-imaging.test.js. Kompatibel dcm4chee-arc (…/aets/{AET}/rs) & Orthanc (…/dicom-web).
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { paramId, ok } from '../../core/http.js';
import { AppError, BadRequest, Forbidden, NotFound } from '../../core/errors.js';
import { getIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { hasPermission } from '../../config/permissions.js';
import { assertAksesKunjungan, getKunjungan } from '../kunjungan/kunjungan.helpers.js';

const TIMEOUT_MS = 20_000;
const MAKS_JSON = 5 * 1024 * 1024;
const MAKS_GAMBAR = 25 * 1024 * 1024;
const RE_UID = /^[0-9]+(\.[0-9]+)*$/; // UID DICOM: angka & titik, ≤ 64 karakter (PS3.5 §9)
export const uidValid = (s) => typeof s === 'string' && s.length <= 64 && RE_UID.test(s);

// ---- Model JSON DICOM (PS3.18 Annex F) -------------------------------------------------------
const nilai = (obj, tag) => {
  const v = obj?.[tag]?.Value;
  if (!Array.isArray(v) || !v.length) return null;
  const x = v[0];
  if (x && typeof x === 'object') return x.Alphabetic ?? null; // PersonName
  return x;
};
const semua = (obj, tag) => (Array.isArray(obj?.[tag]?.Value) ? obj[tag].Value.map(String) : []);
const angka = (v) => (v == null ? null : Number(v));

/** Ringkas hasil QIDO-RS studies/series/instances (fungsi murni, diuji). */
export function ringkasStudi(arr) {
  return (Array.isArray(arr) ? arr : []).map((s) => ({
    study_uid: nilai(s, '0020000D'),
    tanggal: nilai(s, '00080020'),
    jam: nilai(s, '00080030'),
    deskripsi: nilai(s, '00081030'),
    accession: nilai(s, '00080050'),
    modalitas: semua(s, '00080061'),
    jumlah_series: angka(nilai(s, '00201206')),
    jumlah_instance: angka(nilai(s, '00201208')),
  })).filter((s) => uidValid(s.study_uid));
}
export function ringkasSeri(arr) {
  return (Array.isArray(arr) ? arr : []).map((s) => ({
    series_uid: nilai(s, '0020000E'),
    modalitas: nilai(s, '00080060'),
    nomor: angka(nilai(s, '00200011')),
    deskripsi: nilai(s, '0008103E'),
    jumlah_instance: angka(nilai(s, '00201209')),
  })).filter((s) => uidValid(s.series_uid)).sort((a, b) => (a.nomor ?? 0) - (b.nomor ?? 0));
}
export function ringkasInstance(arr) {
  return (Array.isArray(arr) ? arr : []).map((s) => ({
    instance_uid: nilai(s, '00080018'),
    nomor: angka(nilai(s, '00200013')),
    jumlah_frame: angka(nilai(s, '00280008')) ?? 1,
  })).filter((s) => uidValid(s.instance_uid)).sort((a, b) => (a.nomor ?? 0) - (b.nomor ?? 0));
}

// ---- Klien -----------------------------------------------------------------------------------
/** Alamat yang tidak pernah boleh dihubungi (metadata cloud / link-local / unspecified / multicast). */
function ipTerlarang(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || (a === 169 && b === 254) || a >= 224;
  }
  const s = ip.toLowerCase();
  return s === '::' || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff') || /^::ffff:(0\.|169\.254\.)/.test(s);
}

async function cfgDicom() {
  const cfg = await getIntegrasi('PACS');
  const base = String(cfg.konfigurasi?.dicomweb_url ?? '').trim().replace(/\/+$/, '');
  if (!cfg.aktif || !base) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Viewer DICOMweb belum dikonfigurasi (Konsol Sistem → Integrasi → PACS: Base URL DICOMweb)');
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Base URL DICOMweb tidak valid');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Base URL DICOMweb harus http(s) tanpa kredensial di URL');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let alamat;
  try {
    alamat = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  } catch {
    throw new AppError(502, 'PACS_TIDAK_TERJANGKAU', `Host PACS ${host} tidak dapat di-resolve`);
  }
  if (!alamat.length || alamat.some(ipTerlarang)) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Host DICOMweb mengarah ke alamat terlarang');
  const auth = String(cfg.konfigurasi?.dicomweb_auth ?? 'none').toLowerCase();
  const secret = cfg.rahasia?.dicomweb_secret ?? '';
  const headers = {};
  if (auth === 'basic') headers.Authorization = `Basic ${Buffer.from(`${cfg.konfigurasi?.dicomweb_user ?? ''}:${secret}`).toString('base64')}`;
  else if (auth === 'bearer' && secret) headers.Authorization = `Bearer ${secret}`;
  return { base, headers };
}

async function bacaTerbatas(res, maks) {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len && len > maks) throw new AppError(502, 'PACS_GALAT', 'Respons PACS terlalu besar');
  const chunks = [];
  let total = 0;
  for await (const c of res.body) {
    total += c.length;
    if (total > maks) throw new AppError(502, 'PACS_GALAT', 'Respons PACS terlalu besar');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/** Panggil DICOMweb. `jenis` json → array JSON DICOM; gambar → { buf, type }. */
async function panggil(path, { jenis = 'json', penggunaId = null } = {}) {
  const { base, headers } = await cfgDicom();
  const mulai = Date.now();
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      headers: { ...headers, Accept: jenis === 'json' ? 'application/dicom+json, application/json' : 'image/jpeg, image/png;q=0.8' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    await logIntegrasi({ kode: 'PACS', method: 'GET', endpoint: path.split('?')[0].slice(0, 300), statusHttp: 0, pesan: e.message, durasiMs: Date.now() - mulai, penggunaId });
    throw new AppError(502, 'PACS_TIDAK_TERJANGKAU', `PACS tidak terjangkau: ${e.message}`);
  }
  // Path QIDO memuat AccessionNumber/UID (bukan data pribadi); kueri tidak dicatat agar log ringkas.
  await logIntegrasi({ kode: 'PACS', method: 'GET', endpoint: path.split('?')[0].slice(0, 300), statusHttp: res.status, kodeRespon: res.status, pesan: res.ok ? 'OK' : `HTTP ${res.status}`, durasiMs: Date.now() - mulai, penggunaId });
  if (res.status === 204) return jenis === 'json' ? [] : null; // QIDO: tidak ada hasil
  if (res.status === 404) {
    if (jenis === 'json') return [];
    throw NotFound('Gambar DICOM');
  }
  if (!res.ok) throw new AppError(502, 'PACS_GALAT', `PACS menolak permintaan (HTTP ${res.status})`);
  if (jenis === 'json') {
    const buf = await bacaTerbatas(res, MAKS_JSON);
    try {
      return buf.length ? JSON.parse(buf.toString('utf8')) : [];
    } catch {
      throw new AppError(502, 'PACS_GALAT', 'Respons QIDO-RS bukan JSON DICOM');
    }
  }
  const type = String(res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!['image/jpeg', 'image/png'].includes(type)) throw new AppError(502, 'PACS_GALAT', `Format gambar tidak didukung (${type || 'tanpa content-type'})`);
  return { buf: await bacaTerbatas(res, MAKS_GAMBAR), type };
}

// ---- Router -----------------------------------------------------------------------------------
export const dicomRouter = Router();
const IZIN = ['radiologi.lihat', 'radiologi.order', 'radiologi.proses', 'radiologi.validasi', 'rme.lihat'];

/** Order radiologi + akses kunjungan; mengembalikan order. */
async function orderBoleh(req) {
  if (!IZIN.some((c) => hasPermission(req.user.izin, c))) throw Forbidden();
  const o = await queryOne('SELECT id, kunjungan_id, jenis FROM order_penunjang WHERE id = ?', [paramId(req)]);
  if (!o) throw NotFound('Order penunjang');
  if (o.jenis !== 'RADIOLOGI') throw BadRequest('Viewer DICOM hanya untuk order radiologi');
  await assertAksesKunjungan(req.user, await getKunjungan(o.kunjungan_id), { aksi: 'BACA', req, sumber: 'Viewer DICOMweb' });
  return o;
}

/** Item order ber-ACSN + verifikasi studi milik ACSN tersebut (cache 10 menit). */
const cacheStudi = new Map();
async function itemDanStudi(req, o) {
  const itemId = paramId(req, 'itemId');
  const it = await queryOne("SELECT id, acsn FROM order_penunjang_item WHERE id = ? AND order_id = ? AND status <> 'BATAL'", [itemId, o.id]);
  if (!it) throw NotFound('Item order');
  if (!it.acsn) throw BadRequest('Item radiologi belum memiliki ACSN');
  const study = String(req.query.study ?? '');
  if (!uidValid(study)) throw BadRequest('StudyInstanceUID tidak valid');
  const kunci = `${it.acsn}|${study}`;
  const hit = cacheStudi.get(kunci);
  if (!hit || hit < Date.now()) {
    const hasil = ringkasStudi(await panggil(`/studies?StudyInstanceUID=${study}&AccessionNumber=${encodeURIComponent(it.acsn)}`, { penggunaId: req.user.id }));
    if (!hasil.some((s) => s.study_uid === study && (s.accession == null || s.accession === it.acsn))) throw Forbidden('Studi ini bukan milik item order tersebut');
    if (cacheStudi.size > 5000) cacheStudi.clear();
    cacheStudi.set(kunci, Date.now() + 10 * 60_000);
  }
  return { it, study };
}

dicomRouter.get('/order/:id/dicom', async (req, res) => {
  const o = await orderBoleh(req);
  const items = await query(
    `SELECT oi.id, oi.acsn, l.nama AS layanan_nama FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
      WHERE oi.order_id = ? AND oi.status <> 'BATAL' ORDER BY oi.id`,
    [o.id],
  );
  const out = [];
  for (const it of items) {
    if (!it.acsn) {
      out.push({ order_item_id: it.id, layanan_nama: it.layanan_nama, acsn: null, studi: [] });
      continue;
    }
    const studi = ringkasStudi(await panggil(`/studies?AccessionNumber=${encodeURIComponent(it.acsn)}&includefield=00081030&includefield=00080061&includefield=00201206&includefield=00201208`, { penggunaId: req.user.id }));
    out.push({ order_item_id: it.id, layanan_nama: it.layanan_nama, acsn: it.acsn, studi: studi.filter((s) => s.accession == null || s.accession === it.acsn) });
  }
  return ok(res, out);
});

dicomRouter.get('/order/:id/dicom/:itemId/series', async (req, res) => {
  const o = await orderBoleh(req);
  const { study } = await itemDanStudi(req, o);
  return ok(res, ringkasSeri(await panggil(`/studies/${study}/series?includefield=0008103E&includefield=00201209`, { penggunaId: req.user.id })));
});

dicomRouter.get('/order/:id/dicom/:itemId/instances', async (req, res) => {
  const o = await orderBoleh(req);
  const { study } = await itemDanStudi(req, o);
  const series = String(req.query.series ?? '');
  if (!uidValid(series)) throw BadRequest('SeriesInstanceUID tidak valid');
  return ok(res, ringkasInstance(await panggil(`/studies/${study}/series/${series}/instances?includefield=00280008`, { penggunaId: req.user.id })));
});

dicomRouter.get('/order/:id/dicom/:itemId/rendered', async (req, res) => {
  const o = await orderBoleh(req);
  const { study } = await itemDanStudi(req, o);
  const series = String(req.query.series ?? '');
  const instance = String(req.query.instance ?? '');
  if (!uidValid(series) || !uidValid(instance)) throw BadRequest('UID seri/instance tidak valid');
  const frame = req.query.frame == null ? null : Number(req.query.frame);
  if (frame != null && (!Number.isInteger(frame) || frame < 1 || frame > 100_000)) throw BadRequest('Nomor frame tidak valid');
  const path = `/studies/${study}/series/${series}/instances/${instance}${frame ? `/frames/${frame}` : ''}/rendered`;
  const img = await panggil(path, { jenis: 'gambar', penggunaId: req.user.id });
  res.set('Content-Type', img.type);
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  return res.send(img.buf);
});
