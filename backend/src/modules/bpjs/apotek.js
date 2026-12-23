/**
 * APOTEK ONLINE BPJS — klaim obat PRB / kronis belum stabil / kemoterapi (non paket INA-CBG).
 *
 * Aturan obat kronis belum stabil (Permenkes 3/2023): resep 30 hari → 7 hari masuk paket
 * INA-CBG kunjungan, 23 hari diklaim terpisah lewat Apotek Online. Porsi 23 hari dicatat di
 * resep_item.qty_kronis (modul farmasi) dan statusnya di resep_item.kronis_status.
 *
 *   GET    /bpjs/apotek/dpho                       daftar obat DPHO
 *   GET    /bpjs/apotek/obat?q&tgl&jenis           referensi obat (jenis 1 PRB, 2 kronis, 3 kemoterapi)
 *   GET    /bpjs/apotek/poli?q                     referensi poli
 *   GET    /bpjs/apotek/sep/:noSep                 data SEP kunjungan (flag PRB peserta)
 *   GET    /bpjs/apotek/resep/:resepId/draft       draf pengajuan dari resep lokal (tanpa memanggil BPJS)
 *   POST   /bpjs/apotek/resep/:resepId/kirim       simpan resep (/sjpresep/v3/insert) + obat (non)racikan
 *   DELETE /bpjs/apotek/resep/:resepId             hapus resep di Apotek Online (/hapusresep)
 *   POST   /bpjs/apotek/daftar-resep               daftar resep terkirim (/daftarresep)
 *   PATCH  /bpjs/apotek/barang/:id                 simpan kode obat BPJS untuk barang lokal
 *
 * Endpoint tulis Apotek Online memakai Content-Type "Application/x-www-form-urlencoded"
 * dengan body JSON (sama dengan VClaim) — diatur di bpjs.client.js (SERVICE_DEFAULTS).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { bpjsCall, loadConfig, seg, sekaliJalan } from './bpjs.client.js';
import { simpanDokumen, tandaiDihapus } from './bpjs.dokumen.js';
import * as PL from './bpjs.payload.js';
import { guardDepoResep } from '../farmasi/akses-depo.js';

export const apotekRouter = Router();
const P = ['bpjs.lihat', 'farmasi.lihat'];
const TULIS = ['farmasi.serah', 'bpjs.prb'];
const call = (req, method, path, body) => bpjsCall('BPJS_APOTEK', { method, path, body, penggunaId: req.user.id });
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const parse = (schema, body) => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};

apotekRouter.get('/dpho', requirePermission(...P), async (req, res) => ok(res, (await call(req, 'GET', '/referensi/dpho')).response));
apotekRouter.get('/poli', requirePermission(...P), async (req, res) => ok(res, (await call(req, 'GET', `/referensi/poli/${seg(req.query.q ?? '')}`)).response));
apotekRouter.get('/obat', requirePermission(...P), async (req, res) => {
  const jenis = Number(req.query.jenis ?? 1);
  if (![1, 2, 3].includes(jenis)) throw BadRequest('jenis obat 1/2/3');
  const tgl = TGL.test(String(req.query.tgl ?? '')) ? String(req.query.tgl) : formatDate();
  return ok(res, (await call(req, 'GET', `/referensi/obat/${jenis}/${seg(tgl)}/${seg(req.query.q ?? '')}`)).response);
});
apotekRouter.get('/sep/:noSep', requirePermission(...P), async (req, res) => ok(res, (await call(req, 'GET', `/sep/${seg(req.params.noSep)}`)).response));

/** Data resep lokal + kunjungan untuk pengajuan Apotek Online. */
async function dataResep(resepId) {
  const r = await queryOne(
    `SELECT r.id, r.no_resep, r.status, r.waktu_resep, r.waktu_serah, r.kunjungan_id, k.no_sep, k.jenis AS kunjungan_jenis, k.unit_id,
            u.kode_bpjs AS poli_bpjs, n.kode_bpjs AS dokter_bpjs, pj.jenis AS penjamin_jenis, p.nama AS pasien_nama, p.no_rm
       FROM resep r LEFT JOIN kunjungan k ON k.id = r.kunjungan_id LEFT JOIN unit u ON u.id = k.unit_id
       LEFT JOIN nakes n ON n.id = r.dokter_id LEFT JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN pasien p ON p.id = r.pasien_id
      WHERE r.id = ?`,
    [resepId],
  );
  if (!r) throw NotFound('Resep');
  const items = await query(
    `SELECT ri.id, ri.barang_id, ri.racikan_grup, ri.racikan_nama, ri.racikan_jumlah, ri.qty, ri.qty_diberikan, ri.signa, ri.kronis, ri.qty_kronis, ri.kronis_status,
            b.nama AS barang_nama, b.kode_obat_bpjs, b.is_kronis
       FROM resep_item ri JOIN barang b ON b.id = ri.barang_id WHERE ri.resep_id = ? ORDER BY ri.id`,
    [resepId],
  );
  const dok = await queryOne("SELECT nomor, respons FROM bpjs_dokumen WHERE jenis = 'APOTEK_RESEP' AND status <> 'DIHAPUS' AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.resep_id')) = ? ORDER BY id DESC LIMIT 1", [String(resepId)]);
  return { r, items, dok };
}

/** Nomor resep Apotek Online: maks 5 digit, unik dalam sebulan → dari id resep. */
const noResepBpjs = (id) => String(Number(id) % 100000).padStart(5, '0');

apotekRouter.get('/resep/:resepId/draft', requirePermission(...P), guardDepoResep('resepId'), async (req, res) => {
  const { r, items, dok } = await dataResep(paramId(req, 'resepId'));
  const adaKronis = items.some((i) => i.kronis && Number(i.qty_kronis) > 0);
  const prb = r.kunjungan_id
    ? await queryOne("SELECT nomor FROM bpjs_dokumen WHERE jenis = 'PRB' AND status <> 'DIHAPUS' AND kunjungan_id = ? LIMIT 1", [r.kunjungan_id])
    : null;
  return ok(res, {
    resep_id: r.id,
    no_resep: r.no_resep,
    no_resep_bpjs: noResepBpjs(r.id),
    pasien: { nama: r.pasien_nama, no_rm: r.no_rm },
    noSep: r.no_sep,
    poliBpjs: r.poli_bpjs,
    kodeDokter: r.dokter_bpjs,
    jknValid: r.penjamin_jenis === 'BPJS' && Boolean(r.no_sep),
    jenisObat: prb ? PL.JENIS_OBAT_APOTEK.PRB : PL.JENIS_OBAT_APOTEK.KRONIS,
    noSrb: prb?.nomor ?? null,
    terkirim: dok ? { noSjp: dok.nomor } : null,
    items: items
      // Kronis: hanya porsi 23 hari. PRB: seluruh obat.
      .filter((i) => (prb ? true : i.kronis && Number(i.qty_kronis) > 0))
      .map((i) => {
        const { signa1, signa2 } = PL.pecahSigna(i.signa);
        const jumlah = prb ? Number(i.qty_diberikan ?? i.qty) : Number(i.qty_kronis);
        return {
          resep_item_id: i.id,
          barang_id: i.barang_id,
          namaObat: i.barang_nama,
          kodeObat: i.kode_obat_bpjs ?? '',
          racikan: i.racikan_grup ? { jenis: `R.${String(i.racikan_grup).replace(/\D/g, '').padStart(2, '0') || '01'}`, permintaan: i.racikan_jumlah ?? 1 } : null,
          signa: i.signa,
          signa1,
          signa2,
          jumlah,
          hari: PL.hariObat(jumlah, signa1, signa2),
          kronis_status: i.kronis_status,
        };
      }),
    adaKronis,
  });
});

const kirimSchema = z.object({
  jenisObat: z.enum(['1', '2', '3'], { error: 'Jenis obat 1 PRB, 2 kronis belum stabil, 3 kemoterapi' }),
  iterasi: z.boolean().default(false),
  items: z
    .array(
      z.object({
        resep_item_id: z.coerce.number().int().positive(),
        barang_id: z.coerce.number().int().positive(),
        kodeObat: z.string().trim().min(1, 'Kode obat BPJS wajib').max(20),
        namaObat: z.string().trim().min(1).max(150),
        signa1: z.coerce.number().positive().max(24),
        signa2: z.coerce.number().positive().max(24),
        jumlah: z.coerce.number().positive().max(10000),
        hari: z.coerce.number().int().positive().max(90),
        racikan: z.object({ jenis: z.string().trim().max(10), permintaan: z.coerce.number().positive() }).nullable().default(null),
        catatan: z.string().trim().max(100).default(''),
      }),
    )
    .min(1, 'Minimal satu obat'),
});

apotekRouter.post('/resep/:resepId/kirim', requirePermission(...TULIS), guardDepoResep('resepId'), async (req, res) => {
  const resepId = paramId(req, 'resepId');
  const d = parse(kirimSchema, req.body);
  // Klik ganda / dua tab tidak boleh membuat dua SEP resep (noApotik) untuk resep yang sama.
  return sekaliJalan(`apotek:${resepId}`, () => kirimResep(req, res, resepId, d), 'Resep ini sedang dikirim ke Apotek Online, tunggu sebentar');
});

async function kirimResep(req, res, resepId, d) {
  const { r, items, dok } = await dataResep(resepId);
  if (dok) throw Conflict(`Resep sudah dikirim ke Apotek Online (No. ${dok.nomor})`);
  if (r.penjamin_jenis !== 'BPJS' || !r.no_sep) throw BadRequest('Resep bukan dari kunjungan JKN ber-SEP');
  if (!r.poli_bpjs) throw BadRequest('Kode poli BPJS unit kunjungan belum dipetakan (Bridging BPJS → Mapping)');
  const milik = new Set(items.map((i) => i.id));
  for (const it of d.items) if (!milik.has(it.resep_item_id)) throw BadRequest(`Item ${it.resep_item_id} bukan bagian dari resep ini`);
  const cfg = await loadConfig('BPJS_APOTEK');
  const noResep = noResepBpjs(r.id);

  const resepBody = PL.apotekResepBody({
    tglSjp: formatDateTime(),
    noSep: r.no_sep,
    poliBpjs: r.poli_bpjs,
    jenisObat: d.jenisObat,
    noResep,
    user: req.user,
    tglResep: r.waktu_resep,
    tglPelayanan: r.waktu_serah ?? formatDateTime(),
    kodeDokter: r.dokter_bpjs,
    iterasi: d.iterasi,
  });
  const { response } = await call(req, 'POST', '/sjpresep/v3/insert', resepBody);
  const noSjp = response?.noApotik ?? response?.noSjp ?? response?.nosjp;
  if (!noSjp) throw BadRequest('Apotek Online tidak mengembalikan nomor SEP resep (noApotik)');

  // Simpan dulu nomor resep BPJS agar bisa dihapus bila pengiriman obat gagal sebagian.
  await simpanDokumen({ jenis: 'APOTEK_RESEP', nomor: noSjp, kunjunganId: r.kunjungan_id, tanggal: formatDate(), payload: { resep_id: r.id, resep: resepBody }, respons: response, userId: req.user.id });

  const hasil = [];
  for (const it of d.items) {
    const body = PL.apotekObatBody({ noSjp, noResep, kodeObat: it.kodeObat, namaObat: it.namaObat, signa1: it.signa1, signa2: it.signa2, jumlah: it.jumlah, hari: it.hari, catatan: it.catatan, racikan: it.racikan });
    try {
      await call(req, 'POST', it.racikan ? '/obatracikan/v3/insert' : '/obatnonracikan/v3/insert', body);
      hasil.push({ resep_item_id: it.resep_item_id, ok: true });
    } catch (err) {
      hasil.push({ resep_item_id: it.resep_item_id, ok: false, pesan: err.message });
    }
  }
  const okIds = hasil.filter((h) => h.ok).map((h) => h.resep_item_id);
  await transaction(async (conn) => {
    // Ingat kode obat BPJS per barang untuk pengajuan berikutnya.
    for (const it of d.items) await query('UPDATE barang SET kode_obat_bpjs = ? WHERE id = ?', [it.kodeObat, it.barang_id], conn);
    if (okIds.length) await query("UPDATE resep_item SET kronis_status = 'DIAJUKAN' WHERE id IN (?) AND kronis = 1", [okIds], conn);
    await query("UPDATE bpjs_dokumen SET payload = JSON_SET(payload, '$.obat', CAST(? AS JSON)) WHERE jenis = 'APOTEK_RESEP' AND nomor = ?", [JSON.stringify(hasil), noSjp], conn);
  });
  await audit(req, { aksi: 'CREATE', entitas: 'apotek_online_resep', entitasId: noSjp, data: { resep_id: r.id, kode_apotek: cfg.kodeApotek ?? null } });
  return created(res, { noSjp, noResep, obat: hasil, gagal: hasil.filter((h) => !h.ok).length });
}

apotekRouter.delete('/resep/:resepId', requirePermission(...TULIS), guardDepoResep('resepId'), async (req, res) => {
  const { r, dok } = await dataResep(paramId(req, 'resepId'));
  if (!dok) throw NotFound('Resep Apotek Online');
  await call(req, 'DELETE', '/hapusresep', PL.apotekHapusResepBody({ noSjp: dok.nomor, noSep: r.no_sep, noResep: noResepBpjs(r.id) }));
  await tandaiDihapus('APOTEK_RESEP', dok.nomor);
  await query("UPDATE resep_item SET kronis_status = 'BELUM' WHERE resep_id = ? AND kronis = 1 AND kronis_status = 'DIAJUKAN'", [r.id]);
  await audit(req, { aksi: 'DELETE', entitas: 'apotek_online_resep', entitasId: dok.nomor });
  return ok(res, { noSjp: dok.nomor });
});

apotekRouter.post('/daftar-resep', requirePermission(...P), async (req, res) => {
  const d = parse(z.object({ dari: z.string().regex(TGL), sampai: z.string().regex(TGL), jenisObat: z.enum(['0', '1', '2', '3']).default('0'), jenisTanggal: z.enum(['TGLPELSJP', 'TGLRSP']).default('TGLPELSJP') }), req.body);
  const cfg = await loadConfig('BPJS_APOTEK');
  if (!cfg.kodeApotek) throw BadRequest('Kode apotek belum diisi di Konsol Sistem → Integrasi Apotek Online');
  return ok(res, (await call(req, 'POST', '/daftarresep', PL.apotekDaftarResepBody({ kodeApotek: cfg.kodeApotek, ...d }))).response);
});

apotekRouter.patch('/barang/:id', requirePermission('farmasi.stok', 'bpjs.prb', 'farmasi.serah'), async (req, res) => {
  const kode = String(req.body?.kode_obat_bpjs ?? '').trim();
  if (kode && !/^[A-Za-z0-9.-]{1,20}$/.test(kode)) throw BadRequest('Kode obat BPJS hanya huruf/angka (maks 20)');
  const r = await query('UPDATE barang SET kode_obat_bpjs = ? WHERE id = ?', [kode || null, paramId(req)]);
  if (!r.affectedRows) throw NotFound('Barang');
  return ok(res, { id: paramId(req), kode_obat_bpjs: kode || null });
});
