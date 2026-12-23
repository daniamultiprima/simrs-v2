/**
 * VCLAIM 2.0 — semua layanan BPJS Kesehatan untuk FKRTL.
 *
 * Prefix: /api/v1/bpjs  (lihat daftar lengkap di bagian bawah file / docs/BPJS.md)
 *
 *   Referensi   GET  /referensi/:jenis[/...]            diagnosa, poli, faskes, dpjp, wilayah, prb, klaim
 *   Peserta     GET  /peserta?nik=|noka=&tgl=
 *   SEP         GET  /sep/:noSep · POST /sep · PUT /sep/:noSep · DELETE /sep/:noSep
 *               PUT  /sep/:noSep/tgl-pulang · GET /sep-tgl-pulang?bulan&tahun&filter
 *               GET  /sep/:noSep/internal · DELETE /sep/:noSep/internal
 *               GET  /sep/:noSep/inacbg · GET /suplesi?noka&tgl · GET /kll-induk/:noka
 *               POST /sep-pengajuan · POST /sep-pengajuan/approval · GET /sep-pengajuan?bulan&tahun
 *               GET  /fingerprint?noka&tgl · GET /fingerprint/list?tgl
 *   Rujukan     GET  /rujukan?noRujukan|noka&asal=FKTP|RS&multi=1 · POST/PUT/DELETE /rujukan-keluar
 *               GET  /rujukan-keluar?dari&sampai · GET /rujukan-keluar/:no · GET /rujukan/jumlah-sep
 *               POST /rujukan-khusus · DELETE /rujukan-khusus · GET /rujukan-khusus?bulan&tahun
 *               GET  /rujukan/spesialistik?ppk&tgl · GET /rujukan/sarana?ppk
 *   Kontrol     POST/PUT/DELETE /surat-kontrol · POST/PUT /spri · GET /surat-kontrol/:no
 *               GET  /surat-kontrol?dari&sampai&filter · GET /surat-kontrol/kartu?bulan&tahun&noka&filter
 *               GET  /surat-kontrol/sep/:noSep · GET /surat-kontrol/poli?jenis&nomor&tgl · GET /surat-kontrol/dokter?jenis&poli&tgl
 *   PRB         POST/PUT/DELETE /prb · GET /prb/:noSrb?noSep · GET /prb?dari&sampai
 *   LPK         POST/PUT/DELETE /lpk · GET /lpk?tgl&jenis
 *   Monitoring  GET  /monitoring/kunjungan|klaim|histori|jasa-raharja
 *   Dokumen     GET  /dokumen?jenis&q&kunjungan_id · GET /dokumen/:id   (salinan lokal)
 *
 * Catatan: path BPJS mengikuti katalog VClaim 2.0 yang beredar luas. Bila BPJS
 * memperbarui katalog, cukup sesuaikan string path di file ini.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { vclaim, loadConfig, callWithConfig, seg, sekaliJalan } from './bpjs.client.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { simpanDokumen, tandaiDihapus, kunjunganUntukBpjs } from './bpjs.dokumen.js';
import * as PL from './bpjs.payload.js';
import * as BIO from '../sep-biometrik/biometrik.service.js';

export const vclaimRouter = Router();

const TGL = /^\d{4}-\d{2}-\d{2}$/;
const tgl = (v, nama = 'tanggal') => {
  const s = String(v ?? '');
  if (!TGL.test(s)) throw BadRequest(`Parameter ${nama} wajib format YYYY-MM-DD`);
  return s;
};
const wajib = (v, nama) => {
  const s = String(v ?? '').trim();
  if (!s) throw BadRequest(`Parameter ${nama} wajib diisi`);
  return s;
};
const angka = (v, nama, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw BadRequest(`Parameter ${nama} harus ${min}–${max}`);
  return n;
};
/** Nama petugas untuk field "user" BPJS (maks 30 karakter). */
const userBpjs = (req) => PL.userBpjs(req.user);

// Izin baca: petugas BPJS/pendaftaran/rekam medis.
const LIHAT = ['bpjs.lihat', 'pendaftaran.lihat', 'klaim.lihat'];

/**
 * Daftarkan proxy GET sederhana.
 * @param {string} route  path SIMRS (express)
 * @param {(req)=>string} build  pembangun path BPJS
 */
function proxyGet(route, perms, build) {
  vclaimRouter.get(route, requirePermission(...perms), async (req, res) => {
    const { response } = await vclaim('GET', build(req), undefined, req.user.id);
    return ok(res, response);
  });
}

// =============================================================================
// REFERENSI
// =============================================================================
proxyGet('/referensi/diagnosa', LIHAT, (r) => `/referensi/diagnosa/${seg(wajib(r.query.q, 'q'))}`);
proxyGet('/referensi/poli', LIHAT, (r) => `/referensi/poli/${seg(wajib(r.query.q, 'q'))}`);
proxyGet('/referensi/faskes', LIHAT, (r) => `/referensi/faskes/${seg(wajib(r.query.q, 'q'))}/${angka(r.query.jenis ?? 1, 'jenis (1=FKTP, 2=FKRTL)', 1, 2)}`);
proxyGet('/referensi/dpjp', LIHAT, (r) =>
  `/referensi/dokter/pelayanan/${angka(r.query.jenis ?? 2, 'jenis (1=RI, 2=RJ)', 1, 2)}/tglPelayanan/${seg(tgl(r.query.tgl ?? formatDate()))}/Spesialis/${seg(wajib(r.query.spesialis, 'spesialis'))}`,
);
proxyGet('/referensi/propinsi', LIHAT, () => '/referensi/propinsi');
proxyGet('/referensi/kabupaten', LIHAT, (r) => `/referensi/kabupaten/propinsi/${seg(wajib(r.query.propinsi, 'propinsi'))}`);
proxyGet('/referensi/kecamatan', LIHAT, (r) => `/referensi/kecamatan/kabupaten/${seg(wajib(r.query.kabupaten, 'kabupaten'))}`);
proxyGet('/referensi/diagnosa-prb', LIHAT, () => '/referensi/diagnosaprb');
proxyGet('/referensi/obat-prb', LIHAT, (r) => `/referensi/obatprb/${seg(wajib(r.query.q, 'q'))}`);
proxyGet('/referensi/prosedur', LIHAT, (r) => `/referensi/procedure/${seg(wajib(r.query.q, 'q'))}`);
proxyGet('/referensi/kelas-rawat', LIHAT, () => '/referensi/kelasrawat');
proxyGet('/referensi/dokter', LIHAT, (r) => `/referensi/dokter/${seg(wajib(r.query.q, 'q'))}`);
proxyGet('/referensi/spesialistik', LIHAT, () => '/referensi/spesialistik');
proxyGet('/referensi/ruang-rawat', LIHAT, () => '/referensi/ruangrawat');
proxyGet('/referensi/cara-keluar', LIHAT, () => '/referensi/carakeluar');
proxyGet('/referensi/pasca-pulang', LIHAT, () => '/referensi/pascapulang');

/** No. kartu JKN pada dokumen VClaim (SEP, SPRI, PRB, pengajuan): 13 digit; spasi/titik/tanda hubung dibuang. */
const noKartuZ = () =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.replace(/[\s.\-]/g, '') : v),
    z.string({ error: 'No. kartu BPJS wajib diisi' }).regex(/^\d{13}$/, 'No. kartu BPJS harus 13 digit (punya NIK saja? cari No. kartunya lewat Cek Peserta)'),
  );

// =============================================================================
// PESERTA
// =============================================================================
vclaimRouter.get('/peserta', requirePermission(...LIHAT), async (req, res) => {
  // Pemisah (spasi/tanda hubung) dibuang; NIK 16 digit yang diketik di kolom No. kartu tetap dikenali sebagai NIK.
  // Yang dipakai adalah nilai yang VALID (dulu noka tidak valid + nik valid tetap memakai path noka).
  const digit = (v) => String(v ?? '').replace(/\D/g, '');
  const nokaIn = digit(req.query.noka);
  const nikIn = digit(req.query.nik);
  const noka = /^\d{13}$/.test(nokaIn) ? nokaIn : null;
  const nik = noka ? null : /^\d{16}$/.test(nikIn) ? nikIn : /^\d{16}$/.test(nokaIn) ? nokaIn : null;
  if (!noka && !nik) throw BadRequest('Isi NIK (16 digit) atau No. kartu (13 digit)');
  const tanggal = req.query.tgl ? tgl(req.query.tgl) : formatDate();
  const path = noka ? `/Peserta/nokartu/${seg(noka)}/tglSEP/${seg(tanggal)}` : `/Peserta/nik/${seg(nik)}/tglSEP/${seg(tanggal)}`;
  const { response } = await vclaim('GET', path, undefined, req.user.id);
  const p = response?.peserta;
  if (!p) throw NotFound('Peserta BPJS');
  // Ringkasan untuk pendaftaran; data lengkap tetap disertakan di `raw`.
  return ok(res, {
    noKartu: p.noKartu,
    nik: p.nik,
    nama: p.nama,
    jenisKelamin: p.sex,
    tglLahir: p.tglLahir,
    noMR: p.mr?.noMR ?? null,
    noTelp: p.mr?.noTelepon ?? null,
    status: p.statusPeserta?.keterangan,
    aktif: String(p.statusPeserta?.kode) === '0',
    jenisPeserta: p.jenisPeserta?.keterangan,
    hakKelas: p.hakKelas?.keterangan,
    kodeHakKelas: p.hakKelas?.kode,
    faskes: p.provUmum?.nmProvider,
    kodeFaskes: p.provUmum?.kdProvider,
    prolanis: p.informasi?.prolanisPRB ?? null,
    dinsos: p.informasi?.dinsos ?? null,
    cob: p.cob?.nmAsuransi ?? null,
    tglTAT: p.tglTAT ?? null,
    umur: p.umur?.umurSaatPelayanan ?? null,
    pisa: p.pisa ?? null,
    raw: p,
  });
});

// =============================================================================
// SEP
// =============================================================================
const tglOpt = z.string().regex(TGL, 'Format YYYY-MM-DD');
const str = (max) => z.string().trim().max(max);

/** Skema t_sep 2.0 (field mengikuti katalog BPJS, nama dipertahankan). */
const sepSchema = z.object({
  kunjungan_id: z.coerce.number().int().positive().optional(),
  noKartu: noKartuZ(),
  tglSep: tglOpt,
  ppkPelayanan: str(20).optional(),
  jnsPelayanan: z.enum(['1', '2'], { error: 'Jenis pelayanan 1 (RI) / 2 (RJ)' }),
  klsRawat: z.object({
    klsRawatHak: z.enum(['1', '2', '3']),
    klsRawatNaik: z.string().max(2).default(''),
    pembiayaan: z.string().max(2).default(''),
    penanggungJawab: z.string().max(50).default(''),
  }),
  noMR: str(20),
  rujukan: z.object({
    asalRujukan: z.enum(['1', '2']).default('1'), // 1 FKTP, 2 FKRTL
    tglRujukan: z.string().max(10).default(''),
    noRujukan: str(40).default(''),
    ppkRujukan: str(20).default(''),
  }),
  catatan: str(200).default(''),
  diagAwal: str(10).min(1, 'Diagnosis awal wajib'),
  poli: z.object({ tujuan: str(10).default(''), eksekutif: z.enum(['0', '1']).default('0') }),
  cob: z.object({ cob: z.enum(['0', '1']).default('0') }).default({ cob: '0' }),
  katarak: z.object({ katarak: z.enum(['0', '1']).default('0') }).default({ katarak: '0' }),
  jaminan: z
    .object({
      lakaLantas: z.enum(['0', '1', '2', '3']).default('0'), // 0 bukan, 1 KLL & bukan KK, 2 KLL & KK, 3 KK
      noLP: str(40).default(''),
      penjamin: z
        .object({
          tglKejadian: z.string().max(10).default(''),
          keterangan: str(200).default(''),
          suplesi: z
            .object({
              suplesi: z.enum(['0', '1']).default('0'),
              noSepSuplesi: str(30).default(''),
              lokasiLaka: z.object({ kdPropinsi: str(5).default(''), kdKabupaten: str(5).default(''), kdKecamatan: str(10).default('') }).default({ kdPropinsi: '', kdKabupaten: '', kdKecamatan: '' }),
            })
            .default({ suplesi: '0', noSepSuplesi: '', lokasiLaka: { kdPropinsi: '', kdKabupaten: '', kdKecamatan: '' } }),
        })
        .default({ tglKejadian: '', keterangan: '', suplesi: { suplesi: '0', noSepSuplesi: '', lokasiLaka: { kdPropinsi: '', kdKabupaten: '', kdKecamatan: '' } } }),
    })
    .default({ lakaLantas: '0', noLP: '', penjamin: { tglKejadian: '', keterangan: '', suplesi: { suplesi: '0', noSepSuplesi: '', lokasiLaka: { kdPropinsi: '', kdKabupaten: '', kdKecamatan: '' } } } }),
  tujuanKunj: z.enum(['0', '1', '2']).default('0'), // 0 normal, 1 prosedur, 2 konsul dokter
  flagProcedure: z.enum(['', '0', '1']).default(''),
  kdPenunjang: z.string().max(3).default(''),
  assesmentPel: z.string().max(3).default(''),
  skdp: z.object({ noSurat: str(40).default(''), kodeDPJP: str(20).default('') }).default({ noSurat: '', kodeDPJP: '' }),
  dpjpLayan: str(20).default(''),
  // "0812-3456-7890" / "+62 812…" dirapikan ke format BPJS (0812…) sebelum dicek.
  noTelp: z.preprocess((v) => (typeof v === 'string' ? PL.telpBpjs(v) : v), z.string().regex(/^[0-9+]{6,15}$/, 'No. telepon tidak valid (contoh 0812-3456-7890)')),
  // [P1-12] Alasan pengecualian gerbang biometrik (TIDAK dikirim ke BPJS; dicatat di sep_biometrik).
  biometrik: z.object({ alasan_kode: z.string().max(30).default(''), alasan_teks: z.string().max(255).default('') }).optional(),
});

/**
 * Isi otomatis SEP dari data kunjungan (No. kartu, No. RM, poli BPJS, DPJP, kelas hak),
 * lalu ditimpa oleh isian petugas.
 */
vclaimRouter.get('/sep/draft/:kunjunganId', requirePermission('bpjs.sep', 'pendaftaran.ubah'), async (req, res) => {
  const k = await kunjunganUntukBpjs(paramId(req, 'kunjunganId'));
  if (!k) throw NotFound('Kunjungan');
  const cfg = await loadConfig('BPJS_VCLAIM').catch(() => null);
  const tanggal = formatDate();
  const noKartu = k.no_kartu || k.no_bpjs || '';
  // SPRI (rawat inap) & surat kontrol (kontrol RJ) yang sudah diterbitkan dari SIMRS.
  const dok = async (jenis, extra, params) =>
    queryOne(
      `SELECT d.nomor, d.tanggal, d.payload FROM bpjs_dokumen d LEFT JOIN kunjungan kk ON kk.id = d.kunjungan_id
        WHERE d.jenis = ? AND d.status <> 'DIHAPUS' AND (d.no_kartu = ? OR kk.pasien_id = ?) ${extra} ORDER BY d.id DESC LIMIT 1`,
      [jenis, noKartu, k.pasien_id, ...params],
    );
  const spriRow = k.jenis === 'RI' ? await dok('SPRI', 'AND (d.kunjungan_id = ? OR d.tanggal >= DATE_SUB(?, INTERVAL 7 DAY))', [k.id, tanggal]) : null;
  const skRow = k.jenis === 'RJ' && k.cara_masuk === 'KONTROL' ? await dok('SURAT_KONTROL', 'AND d.tanggal = ?', [tanggal]) : null;
  const pl = (r) => (typeof r?.payload === 'string' ? JSON.parse(r.payload) : r?.payload) ?? {};
  // Diagnosis awal: diagnosis primer kunjungan ini / kunjungan asal (IGD/poli → RI).
  const dx = await queryOne(
    `SELECT icd10_kode FROM diagnosa WHERE kunjungan_id IN (?, ?) AND icd10_kode IS NOT NULL ORDER BY kunjungan_id = ? DESC, tipe = 'PRIMER' DESC, id LIMIT 1`,
    [k.id, k.kunjungan_asal_id ?? 0, k.id],
  ).catch(() => null);
  // klsRawatHak = HAK kelas peserta JKN (bukan kelas bed yang ditempati). Bila hak kelas belum dicatat
  // di kunjungan, ambil dari VClaim — tanpa ini SEP RI memakai kelas bed (naik kelas tidak terdeteksi)
  // dan RJ/IGD selalu "3". Gagal (VClaim gangguan) → fallback lama, petugas tetap bisa mengubah di form.
  let hakPeserta = null;
  if (!k.kelas_hak_bpjs && cfg && /^\d{13}$/.test(noKartu)) {
    try {
      const { response } = await vclaim('GET', `/Peserta/nokartu/${seg(noKartu)}/tglSEP/${seg(tanggal)}`, undefined, req.user.id);
      hakPeserta = /^[123]$/.test(String(response?.peserta?.hakKelas?.kode ?? '')) ? String(response.peserta.hakKelas.kode) : null;
    } catch {
      hakPeserta = null;
    }
  }
  const draft = PL.sepDraftDariKunjungan(hakPeserta ? { ...k, kelas_hak_bpjs: hakPeserta } : k, {
    kodePpk: cfg?.kodePpk ?? '',
    tanggal,
    spri: spriRow ? { nomor: spriRow.nomor, kodeDokter: pl(spriRow).kodeDokter, tanggal: spriRow.tanggal } : null,
    suratKontrol: skRow ? { nomor: skRow.nomor, kodeDokter: pl(skRow).kodeDokter } : null,
    diagAwal: dx?.icd10_kode ?? '',
  });
  return ok(res, {
    ...draft,
    _info: {
      pasien: k.pasien_nama, unit: k.unit_nama, dokter: k.dokter_nama, poliBpjsKosong: k.jenis === 'RJ' && !k.poli_bpjs, dpjpKosong: !k.dpjp_bpjs,
      spri: spriRow?.nomor ?? null, suratKontrol: skRow?.nomor ?? null, kodePpkKosong: !cfg?.kodePpk, bridgingNonaktif: !cfg,
      // Rawat inap di kelas lebih tinggi dari hak (kode BPJS kelas: angka kecil = kelas lebih tinggi) → isi naik kelas.
      naikKelas: k.jenis === 'RI' && /^[123]$/.test(String(k.kelas_bpjs ?? '')) && Number(k.kelas_bpjs) < Number(draft.klsRawat.klsRawatHak),
    },
  });
});

vclaimRouter.post('/sep', requirePermission('bpjs.sep', 'pendaftaran.ubah'), async (req, res) => {
  const d = sepSchema.parse(req.body);
  const cfg = await loadConfig('BPJS_VCLAIM');
  const { kunjungan_id: kunjunganId, biometrik, ...tsep } = d;
  tsep.ppkPelayanan = tsep.ppkPelayanan || cfg.kodePpk || '';
  if (!tsep.ppkPelayanan) throw BadRequest('Kode PPK RS belum diisi di Konsol Sistem → Integrasi BPJS VClaim');
  const body = PL.sepInsertBody(tsep, req.user);
  // Cegah SEP ganda: kunjungan yang sudah ber-SEP ditolak, dan klik ganda / dua tab untuk
  // kunjungan (atau kartu + tanggal) yang sama tidak boleh memanggil BPJS dua kali.
  const kunci = kunjunganId ? `sep:k${kunjunganId}` : `sep:${d.noKartu}:${d.tglSep}:${d.jnsPelayanan}`;
  let bio = null;
  const { response } = await sekaliJalan(kunci, async () => {
    if (kunjunganId) {
      const ada = await queryOne('SELECT no_sep FROM kunjungan WHERE id = ?', [kunjunganId]);
      if (ada?.no_sep) throw Conflict(`Kunjungan ini sudah memiliki SEP ${ada.no_sep}. Hapus SEP lama bila perlu menerbitkan ulang.`);
    }
    // [P1-12] Gerbang biometrik (sidik jari / FRISTA): peringatan atau blokir + alasan pengecualian, dicatat.
    bio = await BIO.gerbang({ kunjunganId: kunjunganId ?? null, noKartu: d.noKartu, tglSep: d.tglSep, jnsPelayanan: d.jnsPelayanan, poliTujuan: d.poli.tujuan, pengecualian: biometrik }, req.user);
    return vclaim('POST', '/SEP/2.0/insert', body, req.user.id);
  }, 'SEP untuk kunjungan ini sedang diterbitkan, tunggu sebentar');
  const noSep = response?.sep?.noSep;
  if (!noSep) throw BadRequest('BPJS tidak mengembalikan nomor SEP');

  let dok = null;
  try {
    dok = await transaction(async (conn) => {
      let pasienId = null;
      if (kunjunganId) {
        const k = await queryOne('SELECT id, pasien_id FROM kunjungan WHERE id = ? FOR UPDATE', [kunjunganId], conn);
        if (k) {
          pasienId = k.pasien_id;
          await query('UPDATE kunjungan SET no_sep = ?, no_kartu = ?, no_rujukan = COALESCE(NULLIF(?, ""), no_rujukan) WHERE id = ?', [noSep, d.noKartu, d.rujukan.noRujukan, k.id], conn);
        }
      }
      return simpanDokumen({ jenis: 'SEP', nomor: noSep, kunjunganId: kunjunganId ?? null, pasienId, noKartu: d.noKartu, tanggal: d.tglSep, payload: body.request.t_sep, respons: response, userId: req.user.id }, conn);
    });
  } catch (err) {
    // SEP SUDAH terbit di BPJS: nomor tetap dikembalikan agar tidak hilang (petugas mencatatnya manual).
    console.error('[bpjs] SEP terbit tetapi gagal disimpan lokal:', err.message);
  }
  await BIO.catatNoSep(bio?.logId, noSep).catch((err) => console.error('[bpjs] log biometrik SEP gagal:', err.message));
  await audit(req, { aksi: 'CREATE', entitas: 'sep', entitasId: noSep, data: { kunjungan_id: kunjunganId ?? null, tersimpan_lokal: Boolean(dok), biometrik: bio?.keputusan ?? null, alasan_biometrik: biometrik?.alasan_kode || null } });
  return created(res, {
    noSep,
    dokumen_id: dok?.id ?? null,
    sep: response.sep,
    biometrik: bio ? { keputusan: bio.keputusan, status: bio.status, peringatan: bio.peringatan } : null,
    ...(dok ? {} : { peringatan: `SEP ${noSep} sudah terbit di BPJS tetapi gagal disimpan ke kunjungan. Catat nomor ini dan hubungi admin.` }),
  });
});

const sepUpdateSchema = sepSchema.pick({ klsRawat: true, noMR: true, catatan: true, diagAwal: true, poli: true, cob: true, katarak: true, jaminan: true, dpjpLayan: true, noTelp: true });

vclaimRouter.put('/sep/:noSep', requirePermission('bpjs.sep'), async (req, res) => {
  const noSep = wajib(req.params.noSep, 'noSep');
  const d = sepUpdateSchema.parse(req.body);
  const body = PL.sepUpdateBody(noSep, d, req.user);
  const { response } = await vclaim('PUT', '/SEP/2.0/update', body, req.user.id);
  // Salinan lokal DIGABUNG, bukan ditimpa: respons insert (peserta, poli, diagnosa — dipakai cetak SEP)
  // & tglPulangSep harus tetap ada; respons update BPJS hanya berisi nomor SEP.
  const ada = await queryOne("SELECT id FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ?", [noSep]);
  if (ada) {
    await query(
      "UPDATE bpjs_dokumen SET status = 'DIUBAH', payload = JSON_MERGE_PATCH(COALESCE(payload, JSON_OBJECT()), CAST(? AS JSON)) WHERE id = ?",
      [JSON.stringify(body.request.t_sep), ada.id],
    );
  } else {
    await simpanDokumen({ jenis: 'SEP', nomor: noSep, payload: body.request.t_sep, respons: response, userId: req.user.id });
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'sep', entitasId: noSep });
  return ok(res, response);
});

vclaimRouter.delete('/sep/:noSep', requirePermission('bpjs.sep', 'pendaftaran.batal'), async (req, res) => {
  const noSep = wajib(req.params.noSep, 'noSep');
  await vclaim('DELETE', '/SEP/2.0/delete', PL.sepDeleteBody(noSep, req.user), req.user.id);
  await transaction(async (conn) => {
    await query('UPDATE kunjungan SET no_sep = NULL WHERE no_sep = ?', [noSep], conn);
    await tandaiDihapus('SEP', noSep, conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'sep', entitasId: noSep });
  return ok(res, { noSep });
});

proxyGet('/sep/:noSep', LIHAT, (r) => `/SEP/${seg(r.params.noSep)}`);
proxyGet('/sep/:noSep/inacbg', LIHAT, (r) => `/sep/cbg/${seg(r.params.noSep)}`);
proxyGet('/sep/:noSep/internal', LIHAT, (r) => `/SEP/Internal/${seg(r.params.noSep)}`);

const tglPulangSchema = z.object({
  statusPulang: z.enum(['1', '3', '4', '5'], { error: '1 Atas persetujuan dokter, 3 APS, 4 Meninggal, 5 Lain-lain' }),
  tglPulang: tglOpt,
  noSuratMeninggal: str(40).default(''),
  tglMeninggal: z.union([tglOpt, z.literal('')]).default(''),
  noLPManual: str(40).default(''),
});
vclaimRouter.put('/sep/:noSep/tgl-pulang', requirePermission('bpjs.sep', 'rawat_inap.layani', 'klaim.koding', 'klaim.kelola'), async (req, res) => {
  const noSep = wajib(req.params.noSep, 'noSep');
  const d = tglPulangSchema.parse(req.body);
  if (d.statusPulang === '4' && (!d.noSuratMeninggal || !d.tglMeninggal)) throw BadRequest('Status meninggal wajib mengisi No. surat & tanggal meninggal');
  if (d.statusPulang === '4' && d.tglMeninggal > d.tglPulang) throw BadRequest('Tanggal meninggal tidak boleh setelah tanggal pulang');
  const { response } = await vclaim('PUT', '/SEP/2.0/updtglplg', PL.sepTglPulangBody(noSep, d, req.user), req.user.id);
  // Catat lokal bahwa tanggal pulang SEP sudah diperbarui (dipakai audit klaim pra-kirim).
  await query(
    `INSERT INTO bpjs_dokumen (jenis, nomor, kunjungan_id, tanggal, respons, created_by)
     VALUES ('SEP', ?, (SELECT id FROM kunjungan WHERE no_sep = ? LIMIT 1), NULL, JSON_OBJECT('tglPulangSep', ?, 'statusPulang', ?), ?)
     ON DUPLICATE KEY UPDATE respons = JSON_SET(COALESCE(respons, JSON_OBJECT()), '$.tglPulangSep', ?, '$.statusPulang', ?)`,
    [noSep, noSep, d.tglPulang, d.statusPulang, req.user.id, d.tglPulang, d.statusPulang],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'sep', entitasId: noSep, data: { tgl_pulang: d.tglPulang } });
  return ok(res, response);
});
proxyGet('/sep-tgl-pulang', LIHAT, (r) => `/Sep/updtglplg/list/bulan/${angka(r.query.bulan, 'bulan', 1, 12)}/tahun/${angka(r.query.tahun, 'tahun', 2015, 2100)}/${seg(r.query.filter ?? '')}`);

vclaimRouter.delete('/sep/:noSep/internal', requirePermission('bpjs.sep'), async (req, res) => {
  const b = z.object({ noSurat: str(40), tglRujukanInternal: tglOpt, kdPoliTuj: str(10) }).parse(req.body ?? {});
  const { response } = await vclaim('DELETE', '/SEP/Internal/delete', { request: { t_sep: { noSep: req.params.noSep, ...b, user: userBpjs(req) } } }, req.user.id);
  return ok(res, response);
});

proxyGet('/suplesi', LIHAT, (r) => `/sep/JasaRaharja/Suplesi/${seg(wajib(r.query.noka, 'noka'))}/tglPelayanan/${seg(tgl(r.query.tgl ?? formatDate()))}`);
proxyGet('/kll-induk/:noka', LIHAT, (r) => `/sep/KllInduk/List/${seg(r.params.noka)}`);

const pengajuanSchema = z.object({
  noKartu: noKartuZ(),
  tglSep: tglOpt,
  jnsPelayanan: z.enum(['1', '2']),
  jnsPengajuan: z.enum(['1', '2'], { error: '1 = pengajuan backdate, 2 = pengajuan finger print' }),
  keterangan: str(200).min(3, 'Keterangan wajib'),
});
vclaimRouter.post('/sep-pengajuan', requirePermission('bpjs.sep'), async (req, res) => {
  const d = pengajuanSchema.parse(req.body);
  const { response } = await vclaim('POST', '/Sep/pengajuanSEP', { request: { t_sep: { ...d, user: userBpjs(req) } } }, req.user.id);
  await simpanDokumen({ jenis: 'PENGAJUAN_SEP', nomor: `${d.noKartu}-${d.tglSep}-${d.jnsPengajuan}`, noKartu: d.noKartu, tanggal: d.tglSep, payload: d, respons: response, userId: req.user.id });
  return created(res, response);
});
vclaimRouter.post('/sep-pengajuan/approval', requirePermission('bpjs.sep'), async (req, res) => {
  const d = pengajuanSchema.parse(req.body);
  const { response } = await vclaim('POST', '/Sep/aprovalSEP', { request: { t_sep: { ...d, user: userBpjs(req) } } }, req.user.id);
  return ok(res, response);
});
proxyGet('/sep-pengajuan', LIHAT, (r) => `/Sep/persetujuanSEP/list/bulan/${angka(r.query.bulan, 'bulan', 1, 12)}/tahun/${angka(r.query.tahun, 'tahun', 2015, 2100)}`);

// Status validasi biometrik (sidik jari / FRISTA) peserta pada tanggal pelayanan.
proxyGet('/fingerprint', LIHAT, (r) => `/SEP/FingerPrint/Peserta/${seg(wajib(r.query.noka, 'noka'))}/TglPelayanan/${seg(tgl(r.query.tgl ?? formatDate()))}`);
proxyGet('/fingerprint/list', LIHAT, (r) => `/SEP/FingerPrint/List/Peserta/TglPelayanan/${seg(tgl(r.query.tgl ?? formatDate()))}`);
// Validasi alternatif (pertanyaan acak: pilih FKTP terdaftar) bila sidik jari / FRISTA tidak memungkinkan.
proxyGet('/fingerprint/pertanyaan', LIHAT, (r) => `/SEP/FingerPrint/randomquestion/faskesterdaftar/nokapst/${seg(wajib(r.query.noka, 'noka'))}/tglsep/${seg(tgl(r.query.tgl ?? formatDate()))}`);
vclaimRouter.post('/fingerprint/jawaban', requirePermission('bpjs.sep', 'pendaftaran.ubah'), async (req, res) => {
  const d = z
    .object({ noKartu: noKartuZ(), tglSep: tglOpt, jenPel: z.enum(['1', '2']).default('2'), tglLahir: tglOpt, ppkPst: str(20).min(1, 'Pilih faskes terdaftar') })
    .parse(req.body ?? {});
  const cfg = await loadConfig('BPJS_VCLAIM');
  const { response, meta } = await vclaim('POST', '/SEP/FingerPrint/randomanswer', PL.randomAnswerBody({ ...d, ppkPelSep: cfg.kodePpk }, req.user), req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'validasi_peserta_bpjs', entitasId: d.noKartu });
  return ok(res, { pesan: meta.message, response });
});

// =============================================================================
// iCARE JKN — riwayat pelayanan peserta lintas faskes (dibuka di tab/iframe).
// Path & body mengikuti dokumentasi umum ({"param": noKartu, "kodedokter": DPJP});
// WAJIB dikonfirmasi dengan katalog trust-mark terbaru. URL diatur di Integrasi VClaim.
// =============================================================================
vclaimRouter.post('/icare', requirePermission('rme.lihat', 'bpjs.lihat'), async (req, res) => {
  const noKartu = String(req.body?.noKartu ?? '').replace(/[\s.-]/g, '');
  if (!/^\d{13}$/.test(noKartu)) throw BadRequest('No. kartu BPJS 13 digit wajib');
  let kodeDokter = String(req.body?.kodedokter ?? '').trim();
  if (!kodeDokter && req.user.nakesId) {
    kodeDokter = (await queryOne('SELECT kode_bpjs FROM nakes WHERE id = ?', [req.user.nakesId]))?.kode_bpjs ?? '';
  }
  // Pengguna bukan dokter (mis. perawat / koder): pakai DPJP kunjungan yang sedang dibuka.
  if (!kodeDokter && req.body?.kunjungan_id) {
    kodeDokter = (await queryOne('SELECT n.kode_bpjs FROM kunjungan k JOIN nakes n ON n.id = k.dokter_id WHERE k.id = ?', [Number(req.body.kunjungan_id)]))?.kode_bpjs ?? '';
  }
  if (!kodeDokter) throw BadRequest('Kode DPJP BPJS dokter belum dipetakan (Bridging BPJS → Referensi & Mapping)');
  const c = await loadConfig('BPJS_VCLAIM');
  const cfg = await getIntegrasi('BPJS_VCLAIM');
  const icareUrl = String(cfg.konfigurasi.icare_url ?? '').trim();
  if (!icareUrl) throw BadRequest('URL iCare JKN belum diisi di Konsol Sistem → Integrasi BPJS VClaim');
  const { response } = await callWithConfig({ ...c, baseUrl: icareUrl }, { method: 'POST', path: '', body: PL.icareBody(noKartu, kodeDokter), contentType: 'json', penggunaId: req.user.id });
  const url = typeof response === 'string' ? response : response?.url;
  if (!url || !/^https:\/\//.test(url)) throw BadRequest('iCare tidak mengembalikan URL yang valid');
  await audit(req, { aksi: 'VIEW', entitas: 'icare', entitasId: noKartu });
  return ok(res, { url });
});

// =============================================================================
// RUJUKAN
// =============================================================================
vclaimRouter.get('/rujukan', requirePermission(...LIHAT), async (req, res) => {
  const asal = String(req.query.asal ?? 'FKTP').toUpperCase() === 'RS' ? '/RS' : '';
  const multi = req.query.multi === '1';
  let path;
  if (req.query.noRujukan) path = `/Rujukan${asal}/${seg(req.query.noRujukan)}`;
  else if (req.query.noka) path = multi ? `/Rujukan${asal}/List/Peserta/${seg(req.query.noka)}` : `/Rujukan${asal}/Peserta/${seg(req.query.noka)}`;
  else throw BadRequest('Isi noRujukan atau noka');
  const { response } = await vclaim('GET', path, undefined, req.user.id);
  // Bentuk respons: { rujukan: {...} } (tunggal) atau { rujukan: [...] } (multi)
  const list = Array.isArray(response?.rujukan) ? response.rujukan : response?.rujukan ? [response.rujukan] : [];
  return ok(res, list);
});
proxyGet('/rujukan/jumlah-sep', LIHAT, (r) => `/Rujukan/JumlahSEP/${angka(r.query.jenis ?? 1, 'jenis (1=FKTP, 2=RS)', 1, 2)}/${seg(wajib(r.query.noRujukan, 'noRujukan'))}`);
proxyGet('/rujukan/spesialistik', LIHAT, (r) => `/Rujukan/ListSpesialistik/PPKRujukan/${seg(wajib(r.query.ppk, 'ppk'))}/TglRujukan/${seg(tgl(r.query.tgl ?? formatDate()))}`);
proxyGet('/rujukan/sarana', LIHAT, (r) => `/Rujukan/ListSarana/PPKRujukan/${seg(wajib(r.query.ppk, 'ppk'))}`);

const rujukanKeluarSchema = z.object({
  kunjungan_id: z.coerce.number().int().positive().optional(),
  noSep: str(30).min(1),
  tglRujukan: tglOpt,
  tglRencanaKunjungan: tglOpt,
  ppkDirujuk: str(20).min(1, 'Faskes tujuan wajib'),
  jnsPelayanan: z.enum(['1', '2']),
  catatan: str(200).default(''),
  diagRujukan: str(10).min(1, 'Diagnosis wajib'),
  tipeRujukan: z.enum(['0', '1', '2'], { error: '0 penuh, 1 partial, 2 rujuk balik' }),
  poliRujukan: str(10).default(''),
});
vclaimRouter.post('/rujukan-keluar', requirePermission('bpjs.rujukan'), async (req, res) => {
  const { kunjungan_id: kid, ...d } = rujukanKeluarSchema.parse(req.body);
  // Klik ganda / dua tab tidak boleh menerbitkan dua dokumen BPJS untuk permintaan yang sama.
  const { response } = await sekaliJalan(`rujukan:${d.noSep ?? ''}:${d.ppkDirujuk ?? ''}`, () => vclaim('POST', '/Rujukan/2.0/insert', PL.rujukanKeluarBody(d, req.user), req.user.id), 'Permintaan yang sama sedang dikirim ke BPJS, tunggu sebentar');
  const no = response?.rujukan?.noRujukan;
  if (no) await simpanDokumen({ jenis: 'RUJUKAN_KELUAR', nomor: no, kunjunganId: kid ?? null, tanggal: d.tglRujukan, payload: d, respons: response, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'rujukan_bpjs', entitasId: no });
  return created(res, response);
});
vclaimRouter.put('/rujukan-keluar/:no', requirePermission('bpjs.rujukan'), async (req, res) => {
  const d = rujukanKeluarSchema.omit({ noSep: true, kunjungan_id: true }).parse(req.body);
  const { response } = await vclaim('PUT', '/Rujukan/2.0/Update', PL.rujukanKeluarBody(d, req.user, req.params.no), req.user.id);
  await simpanDokumen({ jenis: 'RUJUKAN_KELUAR', nomor: req.params.no, payload: d, respons: response, userId: req.user.id });
  return ok(res, response);
});
vclaimRouter.delete('/rujukan-keluar/:no', requirePermission('bpjs.rujukan'), async (req, res) => {
  const { response } = await vclaim('DELETE', '/Rujukan/delete', { request: { t_rujukan: { noRujukan: req.params.no, user: userBpjs(req) } } }, req.user.id);
  await tandaiDihapus('RUJUKAN_KELUAR', req.params.no);
  return ok(res, response);
});
proxyGet('/rujukan-keluar', LIHAT, (r) => `/Rujukan/Keluar/List/tglMulai/${seg(tgl(r.query.dari, 'dari'))}/tglAkhir/${seg(tgl(r.query.sampai, 'sampai'))}`);
proxyGet('/rujukan-keluar/:no', LIHAT, (r) => `/Rujukan/Keluar/${seg(r.params.no)}`);

const rujukanKhususSchema = z.object({
  noRujukan: str(40).min(1),
  diagnosa: z.array(z.object({ kode: str(20) })).min(1, 'Minimal satu diagnosis (format "P;A09" / "S;K30")'),
  procedure: z.array(z.object({ kode: str(20) })).default([]),
});
vclaimRouter.post('/rujukan-khusus', requirePermission('bpjs.rujukan'), async (req, res) => {
  const d = rujukanKhususSchema.parse(req.body);
  const { response } = await vclaim('POST', '/Rujukan/Khusus/insert', { ...d, user: userBpjs(req) }, req.user.id);
  await simpanDokumen({ jenis: 'RUJUKAN_KHUSUS', nomor: d.noRujukan, payload: d, respons: response, userId: req.user.id });
  return created(res, response);
});
vclaimRouter.delete('/rujukan-khusus', requirePermission('bpjs.rujukan'), async (req, res) => {
  const d = z.object({ idRujukan: str(40), noRujukan: str(40) }).parse(req.body ?? {});
  // Katalog VClaim: hapus rujukan khusus memakai POST (bukan DELETE).
  const { response } = await vclaim('POST', '/Rujukan/Khusus/delete', { request: { t_rujukan: { ...d, user: userBpjs(req) } } }, req.user.id);
  await tandaiDihapus('RUJUKAN_KHUSUS', d.noRujukan);
  return ok(res, response);
});
proxyGet('/rujukan-khusus', LIHAT, (r) => `/Rujukan/Khusus/List/Bulan/${angka(r.query.bulan, 'bulan', 1, 12)}/Tahun/${angka(r.query.tahun, 'tahun', 2015, 2100)}`);

// =============================================================================
// RENCANA KONTROL & SPRI
// =============================================================================
const kontrolSchema = z.object({
  kunjungan_id: z.coerce.number().int().positive().optional(),
  noSEP: str(30).min(1, 'No. SEP wajib'),
  kodeDokter: str(20).min(1, 'Dokter wajib'),
  poliKontrol: str(10).min(1, 'Poli wajib'),
  tglRencanaKontrol: tglOpt,
  noKartu: z.preprocess((v) => (typeof v === 'string' ? v.replace(/\D/g, '') || undefined : v), z.string().regex(/^\d{13}$/, 'No. kartu BPJS harus 13 digit').optional()),
  // Rencana kontrol v2: formulir potensi PRB (kdStatusPRB + data klinis) — opsional.
  formPRB: z.object({ kdStatusPRB: str(5).min(1), data: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).default({}) }).optional(),
});

/**
 * Lengkapi field kosong dari data kunjungan (No. SEP, No. kartu, kode DPJP & poli BPJS),
 * sehingga dokter cukup memilih tanggal kontrol di dialog Pulangkan / Admisi.
 * Untuk rawat inap, poli diambil dari kunjungan asal (poli / IGD) bila unit RI tak punya kode BPJS.
 */
async function isiDariKunjungan(body) {
  const b = { ...(body ?? {}) };
  if (!b.kunjungan_id) return b;
  const k = await kunjunganUntukBpjs(Number(b.kunjungan_id));
  if (!k) throw NotFound('Kunjungan');
  let poli = k.poli_bpjs;
  if (!poli && k.kunjungan_asal_id) poli = (await queryOne('SELECT u.kode_bpjs FROM kunjungan a JOIN unit u ON u.id = a.unit_id WHERE a.id = ?', [k.kunjungan_asal_id]))?.kode_bpjs;
  b.noSEP ||= k.no_sep ?? '';
  b.noKartu ||= k.no_kartu || k.no_bpjs || '';
  b.kodeDokter ||= k.dpjp_bpjs ?? '';
  b.poliKontrol ||= poli ?? '';
  return b;
}

/**
 * Tolak penerbitan ganda: dokumen yang SAMA sudah tersimpan (klik ganda berurutan, dua tab, kirim ulang
 * setelah timeout). sekaliJalan() hanya menahan permintaan yang tumpang tindih.
 */
async function tolakBilaSudahAda(jenis, where, params, label) {
  const ada = await queryOne(`SELECT nomor FROM bpjs_dokumen WHERE jenis = ? AND status <> 'DIHAPUS' AND ${where} ORDER BY id DESC LIMIT 1`, [jenis, ...params]);
  if (ada) throw Conflict(`${label} ${ada.nomor} sudah diterbitkan untuk data ini. Ubah/hapus dokumen lama bila perlu menerbitkan ulang.`);
}

vclaimRouter.post('/surat-kontrol', requirePermission('bpjs.kontrol', 'rme.tulis'), async (req, res) => {
  const { kunjungan_id: kid, noKartu, ...d } = kontrolSchema.parse(await isiDariKunjungan(req.body));
  const { path, body } = PL.rencanaKontrolReq(d, req.user);
  const { response } = await sekaliJalan(`kontrol:${d.noSEP}:${d.tglRencanaKontrol}`, async () => {
    await tolakBilaSudahAda('SURAT_KONTROL', "JSON_UNQUOTE(JSON_EXTRACT(payload, '$.noSEP')) = ? AND tanggal = ?", [d.noSEP, d.tglRencanaKontrol], 'Surat kontrol');
    return vclaim('POST', path, body, req.user.id);
  }, 'Permintaan yang sama sedang dikirim ke BPJS, tunggu sebentar');
  const no = response?.noSuratKontrol;
  if (no) await simpanDokumen({ jenis: 'SURAT_KONTROL', nomor: no, kunjunganId: kid ?? null, noKartu: noKartu || null, tanggal: d.tglRencanaKontrol, payload: d, respons: response, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'surat_kontrol', entitasId: no });
  return created(res, response);
});
vclaimRouter.put('/surat-kontrol/:no', requirePermission('bpjs.kontrol'), async (req, res) => {
  const { kunjungan_id: _k, noKartu: _n, ...d } = kontrolSchema.parse(req.body);
  void _k;
  void _n;
  const { path, body } = PL.rencanaKontrolReq(d, req.user, req.params.no);
  const { response } = await vclaim('PUT', path, body, req.user.id);
  await simpanDokumen({ jenis: 'SURAT_KONTROL', nomor: req.params.no, tanggal: d.tglRencanaKontrol, payload: d, respons: response, userId: req.user.id });
  return ok(res, response);
});
vclaimRouter.delete('/surat-kontrol/:no', requirePermission('bpjs.kontrol'), async (req, res) => {
  const { response } = await vclaim('DELETE', '/RencanaKontrol/Delete', PL.kontrolDeleteBody(req.params.no, req.user), req.user.id);
  await tandaiDihapus('SURAT_KONTROL', req.params.no);
  await tandaiDihapus('SPRI', req.params.no);
  return ok(res, response);
});

const spriSchema = z.object({
  kunjungan_id: z.coerce.number().int().positive().optional(),
  noKartu: noKartuZ(),
  kodeDokter: str(20).min(1),
  poliKontrol: str(10).min(1),
  tglRencanaKontrol: tglOpt,
});
vclaimRouter.post('/spri', requirePermission('bpjs.kontrol', 'rawat_inap.layani', 'rawat_inap.kelola_bed'), async (req, res) => {
  // SPRI hanya untuk peserta JKN: kunjungan dengan penjamin non-BPJS ditolak sebelum memanggil VClaim.
  if (req.body?.kunjungan_id) {
    const k = await kunjunganUntukBpjs(Number(req.body.kunjungan_id));
    if (!k) throw NotFound('Kunjungan');
    if (k.penjamin_jenis !== 'BPJS') throw BadRequest('SPRI hanya dapat diterbitkan untuk pasien dengan penjamin BPJS Kesehatan (JKN)');
  }
  const { kunjungan_id: kid, ...d } = spriSchema.parse(await isiDariKunjungan(req.body));
  const { response } = await sekaliJalan(`spri:${d.noKartu}:${d.tglRencanaKontrol}`, async () => {
    await tolakBilaSudahAda('SPRI', 'no_kartu = ? AND tanggal = ?', [d.noKartu, d.tglRencanaKontrol], 'SPRI');
    return vclaim('POST', '/RencanaKontrol/InsertSPRI', PL.spriBody(d, req.user), req.user.id);
  }, 'Permintaan yang sama sedang dikirim ke BPJS, tunggu sebentar');
  const no = response?.noSPRI;
  if (no) await simpanDokumen({ jenis: 'SPRI', nomor: no, kunjunganId: kid ?? null, noKartu: d.noKartu, tanggal: d.tglRencanaKontrol, payload: d, respons: response, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'spri', entitasId: no });
  return created(res, response);
});
vclaimRouter.put('/spri/:no', requirePermission('bpjs.kontrol'), async (req, res) => {
  const d = spriSchema.omit({ noKartu: true, kunjungan_id: true }).parse(req.body);
  const { response } = await vclaim('PUT', '/RencanaKontrol/UpdateSPRI', PL.spriBody(d, req.user, req.params.no), req.user.id);
  await simpanDokumen({ jenis: 'SPRI', nomor: req.params.no, tanggal: d.tglRencanaKontrol, payload: d, respons: response, userId: req.user.id });
  return ok(res, response);
});
proxyGet('/surat-kontrol/sep/:noSep', LIHAT, (r) => `/RencanaKontrol/nosep/${seg(r.params.noSep)}`);
proxyGet('/surat-kontrol/kartu', LIHAT, (r) =>
  `/RencanaKontrol/ListRencanaKontrol/Bulan/${String(angka(r.query.bulan, 'bulan', 1, 12)).padStart(2, '0')}/Tahun/${angka(r.query.tahun, 'tahun', 2015, 2100)}/Nokartu/${seg(wajib(r.query.noka, 'noka'))}/filter/${angka(r.query.filter ?? 2, 'filter (1=tgl entri, 2=tgl kontrol)', 1, 2)}`,
);
proxyGet('/surat-kontrol/poli', LIHAT, (r) => `/RencanaKontrol/ListSpesialistik/JnsKontrol/${angka(r.query.jenis ?? 2, 'jenis (1=SPRI, 2=kontrol)', 1, 2)}/nomor/${seg(wajib(r.query.nomor, 'nomor'))}/TglRencanaKontrol/${seg(tgl(r.query.tgl))}`);
proxyGet('/surat-kontrol/dokter', LIHAT, (r) => `/RencanaKontrol/JadwalPraktekDokter/JnsKontrol/${angka(r.query.jenis ?? 2, 'jenis', 1, 2)}/KdPoli/${seg(wajib(r.query.poli, 'poli'))}/TglRencanaKontrol/${seg(tgl(r.query.tgl))}`);
proxyGet('/surat-kontrol', LIHAT, (r) => `/RencanaKontrol/ListRencanaKontrol/tglAwal/${seg(tgl(r.query.dari, 'dari'))}/tglAkhir/${seg(tgl(r.query.sampai, 'sampai'))}/filter/${angka(r.query.filter ?? 2, 'filter', 1, 2)}`);
proxyGet('/surat-kontrol/:no', LIHAT, (r) => `/RencanaKontrol/noSuratKontrol/${seg(r.params.no)}`);

// =============================================================================
// PRB (Program Rujuk Balik)
// =============================================================================
const obatPrb = z.object({ kdObat: str(20), signa1: str(5), signa2: str(5), jmlObat: str(5) });
const prbSchema = z.object({
  kunjungan_id: z.coerce.number().int().positive().optional(),
  noSep: str(30).min(1),
  noKartu: noKartuZ(),
  alamat: str(200).min(1),
  email: z.string().email().or(z.literal('')).default(''),
  programPRB: str(10).min(1, 'Program PRB wajib (lihat referensi diagnosis PRB)'),
  kodeDPJP: str(20).min(1),
  keterangan: str(200).default(''),
  saran: str(200).default(''),
  obat: z.array(obatPrb).min(1, 'Minimal satu obat PRB'),
});
vclaimRouter.post('/prb', requirePermission('bpjs.prb'), async (req, res) => {
  const { kunjungan_id: kid, ...d } = prbSchema.parse(req.body);
  const { response } = await sekaliJalan(`prb:${d.noSep}`, async () => {
    await tolakBilaSudahAda('PRB', "JSON_UNQUOTE(JSON_EXTRACT(payload, '$.noSep')) = ?", [d.noSep], 'SRB (PRB)');
    return vclaim('POST', '/PRB/insert', PL.prbBody(d, req.user), req.user.id);
  }, 'Permintaan yang sama sedang dikirim ke BPJS, tunggu sebentar');
  const no = response?.noSRB;
  if (no) await simpanDokumen({ jenis: 'PRB', nomor: no, kunjunganId: kid ?? null, noKartu: d.noKartu, tanggal: formatDate(), payload: d, respons: response, userId: req.user.id });
  return created(res, response);
});
vclaimRouter.put('/prb/:noSrb', requirePermission('bpjs.prb'), async (req, res) => {
  const d = prbSchema.omit({ noKartu: true, programPRB: true, kunjungan_id: true }).parse(req.body);
  const { response } = await vclaim('PUT', '/PRB/Update', PL.prbBody(d, req.user, req.params.noSrb), req.user.id);
  await simpanDokumen({ jenis: 'PRB', nomor: req.params.noSrb, payload: d, respons: response, userId: req.user.id });
  return ok(res, response);
});
vclaimRouter.delete('/prb/:noSrb', requirePermission('bpjs.prb'), async (req, res) => {
  const noSep = wajib(req.body?.noSep, 'noSep');
  const { response } = await vclaim('DELETE', '/PRB/Delete', { request: { t_prb: { noSrb: req.params.noSrb, noSep, user: userBpjs(req) } } }, req.user.id);
  await tandaiDihapus('PRB', req.params.noSrb);
  return ok(res, response);
});
proxyGet('/prb', LIHAT, (r) => `/prb/tglMulai/${seg(tgl(r.query.dari, 'dari'))}/tglAkhir/${seg(tgl(r.query.sampai, 'sampai'))}`);
// Rekap peserta potensi PRB (flag BPJS dari klaim RS).
proxyGet('/prb/potensi', LIHAT, (r) => `/prbpotensi/tahun/${angka(r.query.tahun, 'tahun', 2015, 2100)}/bulan/${angka(r.query.bulan, 'bulan', 1, 12)}`);

/**
 * Kelayakan PRB kunjungan (lokal, tanpa memanggil BPJS): diagnosis masuk program
 * PRB? Dipakai dialog pulang untuk menyarankan penerbitan SRB. Keputusan tetap di DPJP.
 */
vclaimRouter.get('/prb/saran/:kunjunganId', requirePermission(...LIHAT, 'rme.lihat'), async (req, res) => {
  const k = await kunjunganUntukBpjs(paramId(req, 'kunjunganId'));
  if (!k) throw NotFound('Kunjungan');
  const dx = await query("SELECT icd10_kode FROM diagnosa WHERE kunjungan_id = ? AND icd10_kode IS NOT NULL ORDER BY tipe = 'PRIMER' DESC, id", [k.id]);
  const hit = dx.map((d) => ({ kode: d.icd10_kode, program: PL.programPrbDariDiagnosa(d.icd10_kode) })).find((d) => d.program);
  const sudah = await queryOne("SELECT nomor FROM bpjs_dokumen WHERE jenis = 'PRB' AND status <> 'DIHAPUS' AND kunjungan_id = ? LIMIT 1", [k.id]);
  return ok(res, {
    layak: Boolean(hit) && k.penjamin_jenis === 'BPJS' && Boolean(k.no_sep),
    diagnosa: hit?.kode ?? null,
    program: hit?.program ?? null,
    noSrb: sudah?.nomor ?? null,
    noSep: k.no_sep ?? null,
    noKartu: k.no_kartu || k.no_bpjs || null,
    kodeDPJP: k.dpjp_bpjs ?? null,
    alamat: k.alamat ?? null,
  });
});
proxyGet('/prb/:noSrb', LIHAT, (r) => `/prb/${seg(r.params.noSrb)}/nosep/${seg(wajib(r.query.noSep, 'noSep'))}`);

// =============================================================================
// LPK (Lembar Pengajuan Klaim)
// =============================================================================
const lpkSchema = z.object({
  noSep: str(30).min(1),
  tglMasuk: tglOpt,
  tglKeluar: tglOpt,
  jaminan: z.string().max(2).default('1'),
  poli: z.object({ poli: str(10) }),
  perawatan: z.object({
    ruangRawat: str(5).default(''),
    kelasRawat: str(5).default(''),
    spesialistik: str(5).default(''),
    caraKeluar: str(5).default(''),
    kondisiPulang: str(5).default(''),
  }),
  diagnosa: z.array(z.object({ kode: str(10), level: z.enum(['1', '2']) })).min(1, 'Minimal satu diagnosis (level 1 = primer)'),
  procedure: z.array(z.object({ kode: str(10) })).default([]),
  rencanaTL: z
    .object({
      tindakLanjut: str(5).default('1'),
      dirujukKe: z.object({ kodePPK: str(20).default('') }).default({ kodePPK: '' }),
      kontrolKembali: z.object({ tglKontrol: z.string().max(10).default(''), poli: str(10).default('') }).default({ tglKontrol: '', poli: '' }),
    })
    .default({ tindakLanjut: '1', dirujukKe: { kodePPK: '' }, kontrolKembali: { tglKontrol: '', poli: '' } }),
  DPJP: str(20).min(1),
});
vclaimRouter.post('/lpk', requirePermission('bpjs.lpk', 'klaim.koding'), async (req, res) => {
  const d = lpkSchema.parse(req.body);
  const { response } = await sekaliJalan(`lpk:${d.noSep}`, () => vclaim('POST', '/LPK/insert', PL.lpkBody(d, req.user), req.user.id), 'Permintaan yang sama sedang dikirim ke BPJS, tunggu sebentar');
  await simpanDokumen({ jenis: 'LPK', nomor: d.noSep, tanggal: d.tglKeluar, payload: d, respons: response, userId: req.user.id });
  return created(res, response);
});
vclaimRouter.put('/lpk', requirePermission('bpjs.lpk', 'klaim.koding'), async (req, res) => {
  const d = lpkSchema.parse(req.body);
  const { response } = await vclaim('PUT', '/LPK/update', PL.lpkBody(d, req.user), req.user.id);
  await simpanDokumen({ jenis: 'LPK', nomor: d.noSep, tanggal: d.tglKeluar, payload: d, respons: response, userId: req.user.id });
  return ok(res, response);
});
vclaimRouter.delete('/lpk/:noSep', requirePermission('bpjs.lpk', 'klaim.koding'), async (req, res) => {
  const { response } = await vclaim('DELETE', '/LPK/delete', { request: { t_lpk: { noSep: req.params.noSep } } }, req.user.id);
  await tandaiDihapus('LPK', req.params.noSep);
  return ok(res, response);
});
/** Draf LPK dari kunjungan (tgl masuk/keluar, poli, diagnosis & prosedur dari RME). */
vclaimRouter.get('/lpk/draft/:kunjunganId', requirePermission('bpjs.lpk', 'klaim.koding'), async (req, res) => {
  const k = await kunjunganUntukBpjs(paramId(req, 'kunjunganId'));
  if (!k) throw NotFound('Kunjungan');
  if (!k.no_sep) throw BadRequest('Kunjungan belum memiliki SEP');
  const dx = await query("SELECT icd10_kode FROM diagnosa WHERE kunjungan_id = ? AND icd10_kode IS NOT NULL ORDER BY tipe = 'PRIMER' DESC, id", [k.id]);
  const px = await query('SELECT DISTINCT icd9_kode FROM prosedur WHERE kunjungan_id = ? AND icd9_kode IS NOT NULL', [k.id]).catch(() => []);
  const sk = await queryOne("SELECT payload FROM bpjs_dokumen WHERE jenis = 'SURAT_KONTROL' AND kunjungan_id = ? AND status <> 'DIHAPUS' ORDER BY id DESC LIMIT 1", [k.id]);
  const skp = (typeof sk?.payload === 'string' ? JSON.parse(sk.payload) : sk?.payload) ?? null;
  return ok(res, {
    noSep: k.no_sep,
    tglMasuk: String(k.waktu_daftar ?? '').slice(0, 10),
    tglKeluar: String(k.waktu_selesai || formatDate()).slice(0, 10),
    jaminan: '1',
    poli: { poli: k.poli_bpjs ?? '' },
    perawatan: { ruangRawat: '', kelasRawat: k.kelas_bpjs ?? '', spesialistik: '', caraKeluar: '', kondisiPulang: '' },
    diagnosa: dx.map((d, i) => ({ kode: d.icd10_kode, level: i === 0 ? '1' : '2' })),
    procedure: px.map((p) => ({ kode: p.icd9_kode })),
    rencanaTL: { tindakLanjut: skp ? '3' : '1', dirujukKe: { kodePPK: '' }, kontrolKembali: { tglKontrol: skp?.tglRencanaKontrol ?? '', poli: skp?.poliKontrol ?? '' } },
    DPJP: k.dpjp_bpjs ?? '',
  });
});
proxyGet('/lpk', LIHAT, (r) => `/LPK/TglMasuk/${seg(tgl(r.query.tgl))}/JnsPelayanan/${angka(r.query.jenis ?? 1, 'jenis', 1, 2)}`);

// =============================================================================
// MONITORING
// =============================================================================
const MON = ['bpjs.monitoring', 'klaim.lihat'];
proxyGet('/monitoring/kunjungan', MON, (r) => `/Monitoring/Kunjungan/Tanggal/${seg(tgl(r.query.tgl))}/JnsPelayanan/${angka(r.query.jenis ?? 2, 'jenis', 1, 2)}`);
proxyGet('/monitoring/klaim', MON, (r) =>
  `/Monitoring/Klaim/Tanggal/${seg(tgl(r.query.tgl))}/JnsPelayanan/${angka(r.query.jenis ?? 2, 'jenis', 1, 2)}/Status/${angka(r.query.status ?? 1, 'status (1 proses verifikasi, 2 pending, 3 klaim)', 1, 3)}`,
);
proxyGet('/monitoring/histori', [...MON, ...LIHAT], (r) => `/monitoring/HistoriPelayanan/NoKartu/${seg(wajib(r.query.noka, 'noka'))}/tglMulai/${seg(tgl(r.query.dari, 'dari'))}/tglAkhir/${seg(tgl(r.query.sampai, 'sampai'))}`);
proxyGet('/monitoring/jasa-raharja', MON, (r) => `/monitoring/JasaRaharja/JnsPelayanan/${angka(r.query.jenis ?? 2, 'jenis', 1, 2)}/tglMulai/${seg(tgl(r.query.dari, 'dari'))}/tglAkhir/${seg(tgl(r.query.sampai, 'sampai'))}`);

// =============================================================================
// SALINAN DOKUMEN LOKAL (tanpa memanggil BPJS)
// =============================================================================
export const dokumenRouter = Router();
dokumenRouter.get('/', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'd.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.jenis) {
    where.push('d.jenis = ?');
    params.push(String(req.query.jenis));
  }
  if (req.query.kunjungan_id) {
    where.push('d.kunjungan_id = ?');
    params.push(Number(req.query.kunjungan_id));
  }
  if (paging.search) {
    where.push('(d.nomor LIKE ? OR d.no_kartu LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = 'FROM bpjs_dokumen d LEFT JOIN kunjungan k ON k.id = d.kunjungan_id LEFT JOIN pasien p ON p.id = COALESCE(d.pasien_id, k.pasien_id)';
  const [rows, count] = await Promise.all([
    query(`SELECT d.id, d.jenis, d.nomor, d.kunjungan_id, d.no_kartu, d.tanggal, d.status, d.created_at, p.nama AS pasien_nama, p.no_rm, k.no_registrasi ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});
dokumenRouter.get('/:id', requirePermission(...LIHAT), async (req, res) => {
  const row = await queryOne(
    `SELECT d.*, p.nama AS pasien_nama, p.no_rm, p.tanggal_lahir, p.jenis_kelamin, k.no_registrasi, u.nama AS unit_nama
       FROM bpjs_dokumen d LEFT JOIN kunjungan k ON k.id = d.kunjungan_id
       LEFT JOIN pasien p ON p.id = COALESCE(d.pasien_id, k.pasien_id) LEFT JOIN unit u ON u.id = k.unit_id WHERE d.id = ?`,
    [paramId(req)],
  );
  if (!row) throw NotFound('Dokumen BPJS');
  return ok(res, row);
});

// Ubah error validasi Zod (dari .parse di atas) menjadi 422 dengan pesan per field.
const zodToValidation = (err, _req, _res, next) => next(err?.name === 'ZodError' ? ValidationError(formatIssues(err.issues)) : err);
vclaimRouter.use(zodToValidation);
dokumenRouter.use(zodToValidation);
