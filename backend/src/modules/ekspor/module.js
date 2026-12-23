/**
 * EKSPOR DATA SERVER (streaming) — /api/v1/ekspor
 *
 *   GET /ekspor                       katalog dataset yang boleh diekspor pengguna ini
 *   GET /ekspor/:kode?format=xlsx|csv&pemisah=koma|titikkoma&<filter>
 *        → berkas <modul>-<YYYY-MM-DD>.xlsx / .csv (dialirkan baris demi baris)
 *
 * Aturan:
 *  - Izin per dataset (sama dengan izin halaman daftarnya) — dicek di server.
 *  - Data pribadi (NIK, No. BPJS, HP, email, alamat) disamarkan bagi pengguna tanpa
 *    izin `akses.lihat_lengkap` (core/mask.js); pasien rahasia hanya bagi `akses.rahasia`.
 *  - Setiap ekspor dicatat di jejak audit (aksi EKSPOR: dataset, filter, jumlah baris).
 *  - Batas 200.000 baris per berkas & maksimal 2 ekspor berjalan per pengguna.
 *  - Teks diamankan dari formula injection (= + - @) di CSV; di XLSX semua teks
 *    ditulis sebagai string sehingga tidak pernah dievaluasi sebagai rumus.
 *  - FORMAT per RS (Super Admin -> Format Dokumen & Ekspor, modules/format-dokumen): pola nama
 *    berkas, judul & nama sheet, baris identitas RS/periode/dicetak oleh, susunan & judul kolom,
 *    format tanggal/angka/rupiah, bekukan header, lebar kolom otomatis, filter, pemisah CSV.
 */
import { Router } from 'express';
import { pool } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { maskPribadi } from '../../core/mask.js';
import { XlsxStreamWriter, csvLine } from '../../core/spreadsheet.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requireAuth } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { DATASETS, guessFormat, humanize } from './ekspor.datasets.js';
import { depoScope } from '../farmasi/akses-depo.js';
import { eksporEfektifDari } from '../format-dokumen/format.service.js';
import { formatSel, namaBerkas, teksTanggal, terapkanKolom } from '../format-dokumen/format.inti.js';

/** Sampel baris pertama untuk lebar kolom otomatis (ditahan sebelum header XLSX ditulis). */
const SAMPEL_LEBAR = 200;

/** Lebar kolom (karakter) dari judul + sampel isi. */
export function lebarKolom(kolom, sampel) {
  return kolom.map((c, i) => {
    let maks = String(c.header).length + 2;
    for (const row of sampel) {
      const v = row[i];
      if (v === null || v === undefined) continue;
      const n =
        c.format === 'date' ? 11 : c.format === 'datetime' ? 17 : c.format === 'rupiah' ? String(Math.round(Number(v) || 0)).length * 1.35 + 5 : String(v instanceof Date ? 'dd-mm-yyyy hh:mm' : v).length + 1;
      if (n > maks) maks = n;
    }
    return { ...c, width: Math.min(60, Math.max(8, Math.ceil(maks))) };
  });
}

const tglId = (s) => (s ? s.split('-').reverse().join('-') : '…');

export const MAKS_BARIS = 200_000;
const router = Router();
router.use(requireAuth);

const boleh = (user, ds) => ds.izin.some((c) => hasPermission(user.izin, c));

/** Daftar nilai z.enum (menembus optional/preprocess) — agar filter tampil sebagai pilihan, bukan teks bebas. */
function pilihanEnum(schema) {
  let s = schema;
  for (let i = 0; i < 6 && s; i++) {
    if (Array.isArray(s.options) && s.options.every((o) => typeof o === 'string')) return s.options;
    const def = s._zod?.def ?? s.def;
    s = def?.innerType ?? def?.out ?? def?.schema;
  }
  return null;
}

router.get('/', (req, res) => {
  ok(
    res,
    Object.entries(DATASETS)
      .filter(([, ds]) => boleh(req.user, ds))
      .map(([kode, ds]) => {
        const pilihan = {};
        for (const [k, v] of Object.entries(ds.filter.shape)) {
          const o = pilihanEnum(v);
          if (o) pilihan[k] = o;
        }
        return { kode, nama: ds.nama, modul: ds.modul, pii: Boolean(ds.pii), filter: Object.keys(ds.filter.shape), pilihan };
      }),
  );
});

/** Ekspor berjalan per pengguna (cegah satu akun membebani server). */
export const berjalan = new Map();

router.get('/:kode', async (req, res) => {
  const kode = String(req.params.kode);
  const ds = Object.hasOwn(DATASETS, kode) ? DATASETS[kode] : null;
  if (!ds) throw NotFound('Dataset ekspor');
  if (!boleh(req.user, ds)) throw Forbidden('Anda tidak memiliki akses untuk mengekspor data ini');
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
  const fx = await eksporEfektifDari(kode);
  // Pemisah: pilihan eksplisit menu (koma / titikkoma) > bawaan RS (Format Dokumen & Ekspor).
  const sep = req.query.pemisah === 'titikkoma' ? ';' : req.query.pemisah === 'koma' ? ',' : fx.pemisah_csv;
  const { format: _f, pemisah: _p, ...rawFilter } = req.query;
  const parsed = ds.filter.safeParse(rawFilter);
  if (!parsed.success) throw ValidationError(formatIssues(parsed.error.issues));
  const f = parsed.data;

  const aktif = berjalan.get(req.user.id) ?? 0;
  if (aktif >= 2) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Masih ada ekspor lain yang berjalan. Tunggu hingga selesai.');
  berjalan.set(req.user.id, aktif + 1);

  let kolom = ds.kolom;
  try {
    // build() di dalam try → galat apa pun tetap melepas slot "berjalan" (finally).
    // KEAMANAN: dataset farmasi dibatasi depo penugasan petugas (farmasi/akses-depo.js).
    const { sql, params } = ds.build(f, req.user, { depoScope: ds.batasDepo ? await depoScope(req.user) : null });
    // Uji query tanpa mengambil data SEBELUM header berkas dikirim → galat SQL/filter
    // tetap dikembalikan sebagai JSON (bukan berkas terpotong). Sekaligus memberi
    // metadata kolom untuk dataset berkolom otomatis.
    const [, fields] = await pool.query(`${sql} LIMIT 0`, params);
    if (!kolom) kolom = fields.map((fl) => fl.name).filter((n) => !ds.hide?.has(n)).map((n) => ({ key: n, header: humanize(n), format: guessFormat(n) }));
    kolom = terapkanKolom(kolom, fx);

    const rs = await getSetting('rumah_sakit').catch(() => null);
    const tanggal = formatDate();
    const judul = fx.judul || ds.nama;
    const filename = `${namaBerkas(fx.nama_berkas, { berkas: `${ds.modul}-${tanggal}`, modul: ds.modul, judul, dari: f.dari, sampai: f.sampai, kode_rs: rs?.kode_rs, rs: rs?.nama_singkat || rs?.nama, pengguna: req.user.username })}.${format}`;
    res.setHeader('Content-Type', format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const filterTeks = Object.entries(f)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    const ganti = (t) =>
      t.replace(/\{(\w+)\}/g, (m, k) => ({ nama_rs: rs?.nama ?? '', alamat_rs: rs?.alamat ?? '', kota_rs: rs?.kota ?? '', kode_rs: rs?.kode_rs ?? '', tanggal: tglId(tanggal), pengguna: req.user.nama, judul })[k] ?? m);
    const subtitle = [
      fx.header_identitas && rs?.nama ? [rs.nama, [rs.alamat, rs.kota].filter(Boolean).join(', ')].filter(Boolean).join(' — ') : null,
      fx.header_periode && (f.dari || f.sampai) ? `Periode ${tglId(f.dari)} s.d. ${tglId(f.sampai)}` : null,
      fx.header_dicetak ? `Diekspor ${new Date().toLocaleString('id-ID')} oleh ${req.user.nama}` : null,
      fx.header_filter && filterTeks ? `Filter: ${filterTeks}` : null,
      ...fx.baris_tambahan.map(ganti),
    ].filter(Boolean);
    const fmtSel = formatSel(fx);
    /** Nilai CSV: tanggal sesuai format RS, desimal koma bila dipilih. */
    const nilaiCsv = (values) =>
      values.map((v, i) => {
        const c = kolom[i];
        if ((c.format === 'date' || c.format === 'datetime') && v != null && v !== '') return teksTanggal(v instanceof Date ? formatDateTime(v) : v, fx.format_tanggal, c.format === 'datetime');
        if (fx.desimal_csv === 'koma' && typeof v === 'number' && !Number.isInteger(v)) return String(v).replace('.', ',');
        return v;
      });

    // Klien memutus unduhan → event 'drain' tidak akan pernah datang. Setiap penantian
    // backpressure dibalap dengan `tutup` agar handler tidak menggantung selamanya
    // (slot "berjalan" pengguna tidak terlepas → ekspor berikutnya selalu 429).
    let putus = false;
    let stream = null;
    const tutup = new Promise((r) => {
      res.once('close', () => {
        if (!res.writableFinished) {
          putus = true;
          stream?.destroy();
        }
        r();
      });
    });
    const tunggu = (p) => Promise.race([p, tutup]);

    let writer = null;
    // Lebar kolom otomatis: tahan SAMPEL_LEBAR baris pertama, hitung lebar, baru tulis header XLSX.
    let sampel = format === 'xlsx' && fx.lebar_otomatis ? [] : null;
    const mulaiXlsx = async () => {
      const cols = sampel ? lebarKolom(kolom, sampel) : kolom;
      const tahan = sampel ?? [];
      sampel = null;
      writer = new XlsxStreamWriter(res, { sheetName: fx.judul_sheet || ds.nama, columns: cols, title: judul.toUpperCase(), subtitle, numFmt: fmtSel, freeze: fx.bekukan_header, autoFilter: fx.filter_otomatis, landscape: fx.orientasi_cetak !== 'potret' });
      await tunggu(writer.start());
      for (const v of tahan) {
        if (putus) return;
        await tunggu(writer.addRow(v));
      }
    };
    if (format === 'xlsx') {
      if (!sampel) {
        await mulaiXlsx();
        if (putus) return;
      }
    } else {
      res.write('﻿'); // BOM → Excel membaca UTF-8 dengan benar
      if (fx.identitas_di_csv) {
        res.write(csvLine([judul.toUpperCase()], sep));
        for (const sub of subtitle) res.write(csvLine([sub], sep));
        res.write('\r\n');
      }
      res.write(csvLine(kolom.map((c) => c.header), sep));
    }

    // Stream baris dari MySQL (tanpa memuat semua ke memori).
    stream = pool.pool.query({ sql: `${sql} LIMIT ${MAKS_BARIS + 1}`, values: params }).stream({ highWaterMark: 256 });
    let n = 0;
    let terpotong = false;
    for await (const raw of stream) {
      if (putus) break;
      n += 1;
      if (n > MAKS_BARIS) {
        terpotong = true;
        n -= 1;
        stream.destroy();
        break;
      }
      // piiIzin: data pribadi PEGAWAI hanya utuh bagi pengelola SDM (bukan izin lihat_lengkap pasien).
      const row = !ds.pii ? raw : ds.piiIzin ? (hasPermission(req.user.izin, ds.piiIzin) ? raw : maskPribadi(raw, { izin: [] })) : maskPribadi(raw, req.user);
      // Kolom bendera (format 'bool' dari guessFormat) dicetak "Ya"/"Tidak", bukan 1/0.
      const values = kolom.map((c) => (c.format === 'bool' && /^[01]$/.test(String(row[c.key] ?? '')) ? (Number(row[c.key]) ? 'Ya' : 'Tidak') : row[c.key]));
      if (sampel) {
        sampel.push(values);
        if (sampel.length >= SAMPEL_LEBAR) await mulaiXlsx();
      } else if (writer) await tunggu(writer.addRow(values));
      else if (!res.write(csvLine(nilaiCsv(values), sep))) await tunggu(new Promise((r) => res.once('drain', r)));
      if (putus) break;
    }
    if (putus) return;
    if (sampel) await mulaiXlsx(); // kurang dari SAMPEL_LEBAR baris
    if (putus) return;
    if (terpotong) {
      const note = [`… dipotong pada ${MAKS_BARIS.toLocaleString('id-ID')} baris. Persempit filter (mis. rentang tanggal) untuk data selebihnya.`];
      if (writer) await tunggu(writer.addRow(note));
      else res.write(csvLine(note, sep));
    }
    if (writer) await tunggu(writer.end());
    if (putus) return;
    res.end();

    await audit(req, { aksi: 'EKSPOR', entitas: `ekspor_${kode}`.slice(0, 60), data: { dataset: kode, format, baris: n, terpotong, filter: f, disamarkan: Boolean(ds.pii) && !hasPermission(req.user.izin, 'akses.lihat_lengkap') } });
  } catch (err) {
    if (!res.headersSent) throw err;
    console.error('[ekspor] gagal di tengah streaming:', err.message);
    res.destroy(err);
  } finally {
    const sisa = (berjalan.get(req.user.id) ?? 1) - 1;
    if (sisa <= 0) berjalan.delete(req.user.id);
    else berjalan.set(req.user.id, sisa);
  }
});

export default { prefix: '/ekspor', router };
