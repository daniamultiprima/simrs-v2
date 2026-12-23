/**
 * INTEGRASI ACCURATE ONLINE lewat berkas (migrasi 825) — tanpa API, tanpa kredensial.
 *
 *   EKSPOR (SIMRS → Accurate) — berkas diimpor di Accurate: Buku Besar → Jurnal Umum → Impor Data → Impor dari File.
 *     GET  /akuntansi/accurate/ekspor/pratinjau?dari&sampai&mode&saldo_awal   cek: pemetaan akun, seimbang, peringatan
 *     POST /akuntansi/accurate/ekspor          buat batch → jurnalnya ditandai "sudah diekspor"
 *     GET  /akuntansi/accurate/ekspor           riwayat batch
 *     GET  /akuntansi/accurate/ekspor/:id       detail batch + daftar jurnal
 *     GET  /akuntansi/accurate/ekspor/:id/berkas  isi berkas (snapshot; unduhan ulang identik)
 *     POST /akuntansi/accurate/ekspor/:id/batal  batalkan batch (bila impor di Accurate gagal) → bisa diekspor ulang
 *   IMPOR (Accurate → SIMRS) — baris sudah dinormalisasi di browser (pemetaan kolom berkas):
 *     POST /akuntansi/accurate/impor/pratinjau  validasi tanpa menulis
 *     POST /akuntansi/accurate/impor            buat jurnal IMPOR_ACCURATE (DRAFT / DIAJUKAN → persetujuan jurnal)
 *     GET  /akuntansi/accurate/impor  /:id       riwayat
 *   PEMETAAN AKUN
 *     GET  /akuntansi/accurate/akun   PUT /akuntansi/accurate/akun
 *
 * Aturan alur (jangan diubah tanpa memahami akibatnya):
 *  - Yang diekspor = jurnal EFEKTIF (POSTED & DIBATALKAN) — jurnal yang dibatalkan SUDAH pernah membukukan, dan
 *    jurnal pembaliknya ikut diekspor pada tanggalnya sendiri. Saldo Accurate = saldo SIMRS.
 *  - Penanda per jurnal (bukan per tanggal): jurnal bertanggal mundur (posting ulang, koreksi) yang dibuat setelah
 *    tanggal itu diekspor tetap terjaring di batch berikutnya; jurnal tidak mungkin terkirim dua kali.
 *  - Tidak diekspor: PENUTUP (Accurate menutup laba-rugi sendiri → laba ganda), jurnal IMPOR_ACCURATE & pembaliknya
 *    (asalnya Accurate → putaran ganda), SALDO_AWAL kecuali dipilih (Accurate punya saldo awal sendiri).
 *  - Impor dari Accurate tidak langsung POSTED: tetap lewat persetujuan jurnal oleh pengguna lain.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { createJurnal, statusPeriode } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { getPengaturanAkt } from './coa.js';
import { tanggalRange } from './jurnal.routes.js';

export const accurateRouter = Router();

export const SUMBER_IMPOR = 'IMPOR_ACCURATE';
const MAKS_JURNAL = 20_000;
const MAKS_BARIS = 100_000;
const MAKS_BARIS_IMPOR = 10_000;

const tglStr = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10));

/** "2026-12-07" → format tanggal berkas Accurate. */
export function formatTanggal(iso, fmt) {
  const [y, m, d] = iso.split('-');
  if (fmt === 'MM/DD/YYYY') return `${m}/${d}/${y}`;
  if (fmt === 'YYYY-MM-DD') return iso;
  if (fmt === 'DD-MM-YYYY') return `${d}-${m}-${y}`;
  return `${d}/${m}/${y}`;
}

/** Nilai satu sel berkas dari baris kanonik (nilai uang dalam SEN → rupiah). */
export function nilaiKolom(isi, b, fmt) {
  switch (isi) {
    case 'no_bukti': return b.no_bukti;
    case 'tanggal': return formatTanggal(b.tanggal, fmt);
    case 'keterangan': return b.keterangan;
    case 'no_akun': return b.no_akun;
    case 'nama_akun': return b.nama_akun;
    case 'debit': return fromSen(b.debit);
    case 'kredit': return fromSen(b.kredit);
    case 'nilai': return fromSen(b.debit || b.kredit);
    case 'nilai_bertanda': return fromSen(b.debit - b.kredit);
    case 'tipe': return b.debit > 0 ? 'Debit' : 'Kredit';
    case 'tipe_dk': return b.debit > 0 ? 'D' : 'K';
    case 'catatan': return b.catatan ?? '';
    case 'departemen': return b.departemen ?? '';
    case 'no_jurnal_simrs': return b.no_jurnal_simrs ?? '';
    case 'sumber': return b.sumber ?? '';
    default: return '';
  }
}

/**
 * Filter jurnal yang BOLEH diekspor (alias j = jurnal, ja = jurnal asal, ea = penanda ekspor jurnal asal).
 * Dipakai untuk pemilihan batch DAN untuk hitungan "tertinggal" agar keduanya konsisten.
 */
function filterLayak(saldoAwal) {
  return `j.status IN ('POSTED','DIBATALKAN') AND j.jenis <> 'PENUTUP' AND j.sumber <> '${SUMBER_IMPOR}'
    ${saldoAwal ? '' : "AND j.jenis <> 'SALDO_AWAL'"}
    AND NOT (j.jenis = 'PEMBALIK' AND ja.id IS NOT NULL AND (
          ja.sumber = '${SUMBER_IMPOR}' OR ja.jenis = 'PENUTUP'
          OR (ja.jenis = 'SALDO_AWAL' AND ${saldoAwal ? 0 : 1} = 1 AND ea.jurnal_id IS NULL)))`;
}
const JOIN_LAYAK = `LEFT JOIN accurate_ekspor_jurnal e ON e.jurnal_id = j.id
  LEFT JOIN jurnal ja ON ja.id = j.jurnal_asal_id
  LEFT JOIN accurate_ekspor_jurnal ea ON ea.jurnal_id = ja.id`;

/** Peta akun → No. Akun Accurate. */
async function petaAkun(conn) {
  const rows = await query('SELECT a.id, a.kode, a.nama, aa.no_akun FROM akun a LEFT JOIN akun_accurate aa ON aa.akun_id = a.id', [], conn);
  return new Map(rows.map((r) => [Number(r.id), r]));
}

/**
 * Susun isi berkas ekspor. Tidak menulis apa pun.
 * @returns {{ jurnal: any[], bukti: Array<{ no_bukti:string, jurnalIds:number[], baris:any[] }>, tanpaPemetaan: any[], kodeSimrs: any[] }}
 */
export async function susunEkspor(conn, { dari, sampai, mode, saldoAwal, noBatch, set }) {
  const jurnal = await query(
    `SELECT j.id, j.no_jurnal, j.tanggal, j.jenis, j.sumber, j.keterangan, j.status
       FROM jurnal j ${JOIN_LAYAK}
      WHERE j.tanggal BETWEEN ? AND ? AND e.jurnal_id IS NULL AND ${filterLayak(saldoAwal)}
      ORDER BY j.tanggal, j.id
      LIMIT ${MAKS_JURNAL + 1}`,
    [dari, sampai],
    conn,
  );
  if (jurnal.length > MAKS_JURNAL) throw new AppError(422, 'TERLALU_BANYAK', `Lebih dari ${MAKS_JURNAL.toLocaleString('id-ID')} jurnal — persempit rentang tanggal`);
  const akun = await petaAkun(conn);
  const detail = new Map();
  for (let i = 0; i < jurnal.length; i += 1000) {
    const ids = jurnal.slice(i, i + 1000).map((j) => j.id);
    const rows = await query(
      `SELECT d.jurnal_id, d.akun_id, d.debit, d.kredit, d.keterangan, un.nama AS unit_nama
         FROM jurnal_detail d LEFT JOIN unit un ON un.id = d.unit_id
        WHERE d.jurnal_id IN (?) ORDER BY d.jurnal_id, d.urutan, d.id`,
      [ids],
      conn,
    );
    for (const r of rows) {
      if (!detail.has(r.jurnal_id)) detail.set(r.jurnal_id, []);
      detail.get(r.jurnal_id).push(r);
    }
  }

  const tanpaPemetaan = new Map();
  const kodeSimrs = new Map();
  const noAkun = (id) => {
    const a = akun.get(Number(id));
    if (a?.no_akun) return a.no_akun;
    if (set.pakai_kode_simrs) {
      kodeSimrs.set(a.id, { id: a.id, kode: a.kode, nama: a.nama });
      return a.kode;
    }
    tanpaPemetaan.set(a.id, { id: a.id, kode: a.kode, nama: a.nama });
    return null;
  };
  const awalan = set.awalan_bukti ?? '';
  const pakaiDept = (set.kolom ?? []).some((k) => k.isi === 'departemen');
  const bukti = [];

  // Jurnal di DB selalu seimbang (createJurnal); tetap diperiksa — berkas tak seimbang ditolak Accurate.
  const cekSeimbang = (b, label) => {
    const d = b.baris.reduce((s, x) => s + x.debit, 0);
    const k = b.baris.reduce((s, x) => s + x.kredit, 0);
    if (d !== k) throw Conflict(`${label} tidak seimbang (debit ${fromSen(d)} ≠ kredit ${fromSen(k)}) — periksa jurnal SIMRS-nya`);
  };

  if (mode === 'TRANSAKSI') {
    for (const j of jurnal) {
      const tanggal = tglStr(j.tanggal);
      const nb = `${awalan}${j.no_jurnal}`;
      const b = {
        no_bukti: nb,
        jurnalIds: [j.id],
        baris: (detail.get(j.id) ?? []).map((d) => ({
          no_bukti: nb, tanggal, keterangan: j.keterangan, no_akun: noAkun(d.akun_id), nama_akun: akun.get(Number(d.akun_id))?.nama ?? '',
          debit: toSen(d.debit), kredit: toSen(d.kredit), catatan: d.keterangan ?? '', departemen: d.unit_nama ?? '',
          no_jurnal_simrs: j.no_jurnal, sumber: j.sumber,
        })),
      };
      if (!b.baris.length) throw Conflict(`Jurnal ${j.no_jurnal} tidak memiliki baris`);
      cekSeimbang(b, `Jurnal ${j.no_jurnal}`);
      bukti.push(b);
    }
  } else {
    // RINGKAS: satu bukti per (tanggal, sumber); baris = saldo bersih per No. Akun Accurate (+ departemen bila dipakai).
    const grup = new Map();
    for (const j of jurnal) {
      const kunci = `${tglStr(j.tanggal)}|${j.sumber}`;
      if (!grup.has(kunci)) grup.set(kunci, { tanggal: tglStr(j.tanggal), sumber: j.sumber, jurnal: [] });
      grup.get(kunci).jurnal.push(j);
    }
    let seq = 0;
    for (const g of grup.values()) {
      seq += 1;
      const nb = `${awalan}${noBatch}-${String(seq).padStart(3, '0')}`;
      const net = new Map();
      for (const j of g.jurnal) {
        for (const d of detail.get(j.id) ?? []) {
          const na = noAkun(d.akun_id);
          const dept = pakaiDept ? (d.unit_nama ?? '') : '';
          const k = `${na}|${dept}`;
          if (!net.has(k)) net.set(k, { no_akun: na, nama_akun: akun.get(Number(d.akun_id))?.nama ?? '', departemen: dept, sen: 0 });
          net.get(k).sen += toSen(d.debit) - toSen(d.kredit);
        }
      }
      const ket = `SIMRS ${g.sumber} ${g.tanggal} (${g.jurnal.length} jurnal)`;
      const baris = [...net.values()].filter((x) => x.sen !== 0)
        .sort((a, b) => (b.sen > 0) - (a.sen > 0) || String(a.no_akun).localeCompare(String(b.no_akun)))
        .map((x) => ({
          no_bukti: nb, tanggal: g.tanggal, keterangan: ket, no_akun: x.no_akun, nama_akun: x.nama_akun,
          debit: x.sen > 0 ? x.sen : 0, kredit: x.sen < 0 ? -x.sen : 0, catatan: '', departemen: x.departemen,
          no_jurnal_simrs: g.jurnal.length === 1 ? g.jurnal[0].no_jurnal : '', sumber: g.sumber,
        }));
      const b = { no_bukti: nb, jurnalIds: g.jurnal.map((j) => j.id), baris };
      cekSeimbang(b, `Ringkasan ${g.sumber} ${g.tanggal}`);
      bukti.push(b); // bukti bersih nol tetap dicatat (jurnalnya ditandai) tetapi tanpa baris di berkas
    }
  }
  const totalBaris = bukti.reduce((s, b) => s + b.baris.length, 0);
  if (totalBaris > MAKS_BARIS) throw new AppError(422, 'TERLALU_BANYAK', `Lebih dari ${MAKS_BARIS.toLocaleString('id-ID')} baris — persempit rentang tanggal atau pakai mode ringkas`);
  return { jurnal, bukti, tanpaPemetaan: [...tanpaPemetaan.values()], kodeSimrs: [...kodeSimrs.values()] };
}

/** Matriks berkas + pemecahan per maks baris tanpa memotong satu bukti. */
export function bentukBerkas(bukti, set) {
  const kolom = set.kolom.map((k) => k.judul);
  const baris = [];
  const bagian = [];
  const maks = Math.max(1, Number(set.maks_baris_berkas) || 1000);
  let awal = 0;
  for (const b of bukti) {
    if (!b.baris.length) continue;
    if (baris.length - awal > 0 && baris.length - awal + b.baris.length > maks) {
      bagian.push({ dari: awal, sampai: baris.length });
      awal = baris.length;
    }
    for (const x of b.baris) baris.push(set.kolom.map((k) => nilaiKolom(k.isi, x, set.format_tanggal)));
  }
  if (baris.length > awal) bagian.push({ dari: awal, sampai: baris.length });
  return { kolom, baris, bagian };
}

async function peringatanEkspor(conn, { dari, sampai, saldoAwal, set }) {
  const out = [];
  const mulai = set.mulai_tanggal || null;
  const tertinggal = await queryOne(
    `SELECT COUNT(*) AS n, MIN(j.tanggal) AS min FROM jurnal j ${JOIN_LAYAK}
      WHERE j.tanggal < ? ${mulai ? 'AND j.tanggal >= ?' : ''} AND e.jurnal_id IS NULL AND ${filterLayak(saldoAwal)}`,
    mulai ? [dari, mulai] : [dari],
    conn,
  );
  if (Number(tertinggal.n) > 0) {
    out.push({
      kode: 'TERTINGGAL',
      pesan: `${Number(tertinggal.n)} jurnal sebelum ${dari} (sejak ${tglStr(tertinggal.min)}) belum pernah diekspor — mis. jurnal bertanggal mundur. Mulai tanggal awal dari ${tglStr(tertinggal.min)} agar ikut terkirim${mulai ? '' : ', atau isi "Mulai tanggal" di pengaturan bila jurnal lama sudah ada di Accurate'}.`,
    });
  }
  const belum = await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE tanggal BETWEEN ? AND ? AND status IN ('DRAFT','DIAJUKAN')", [dari, sampai], conn);
  if (Number(belum.n) > 0) out.push({ kode: 'BELUM_POSTED', pesan: `${Number(belum.n)} jurnal di rentang ini masih DRAFT/DIAJUKAN — tidak ikut; akan terjaring di batch berikutnya setelah disetujui.` });
  const gagal = await queryOne('SELECT COUNT(*) AS n FROM akuntansi_posting_gagal WHERE selesai = 0', [], conn);
  if (Number(gagal.n) > 0) out.push({ kode: 'POSTING_GAGAL', pesan: `${Number(gagal.n)} posting otomatis gagal belum diselesaikan (Tutup Buku & Posting) — transaksinya belum masuk jurnal.` });
  const buka = await queryOne("SELECT COUNT(*) AS n FROM periode_akuntansi WHERE status = 'TUTUP' AND (tahun * 100 + bulan) BETWEEN ? AND ?", [Number(dari.slice(0, 4)) * 100 + Number(dari.slice(5, 7)), Number(sampai.slice(0, 4)) * 100 + Number(sampai.slice(5, 7))], conn);
  const bulanRentang = (Number(sampai.slice(0, 4)) - Number(dari.slice(0, 4))) * 12 + Number(sampai.slice(5, 7)) - Number(dari.slice(5, 7)) + 1;
  if (Number(buka.n) < bulanRentang) out.push({ kode: 'PERIODE_BUKA', tingkat: 'info', pesan: 'Sebagian periode di rentang ini masih BUKA — jurnal mundur masih bisa bertambah; tidak masalah, batch berikutnya akan menjaringnya.' });
  if (mulai && dari < mulai) out.push({ kode: 'SEBELUM_MULAI', pesan: `Tanggal awal sebelum "Mulai tanggal" (${mulai}) di pengaturan — jurnal lama itu biasanya sudah ada di Accurate.` });
  return out;
}

const eksporSchema = z.object({
  dari: zx.date(),
  sampai: zx.date(),
  mode: z.enum(['TRANSAKSI', 'RINGKAS']).default('TRANSAKSI'),
  saldo_awal: zx.bool().default(false),
});

function parseEkspor(src) {
  const p = eksporSchema.safeParse(src);
  if (!p.success) throw ValidationError(Object.fromEntries(p.error.issues.map((i) => [i.path.join('.') || 'body', i.message])));
  const { dari, sampai } = tanggalRange(p.data);
  return { ...p.data, dari, sampai, saldoAwal: p.data.saldo_awal };
}

const ringkasBukti = (bukti) => ({
  jumlah_jurnal: bukti.reduce((s, b) => s + b.jurnalIds.length, 0),
  jumlah_bukti: bukti.filter((b) => b.baris.length).length,
  jumlah_baris: bukti.reduce((s, b) => s + b.baris.length, 0),
  total: fromSen(bukti.reduce((s, b) => s + b.baris.reduce((t, x) => t + x.debit, 0), 0)),
});

// ---- Ekspor ------------------------------------------------------------------
accurateRouter.get('/accurate/ekspor/pratinjau', requirePermission('akuntansi.jurnal', 'akuntansi.lihat'), async (req, res) => {
  const p = parseEkspor(req.query);
  const set = await getPengaturanAkt('accurate');
  const s = await susunEkspor(undefined, { ...p, noBatch: 'ACC-XXXXXXXX-XXXX', set });
  const berkas = bentukBerkas(s.bukti, set);
  const sudah = await queryOne('SELECT COUNT(*) AS n FROM jurnal j JOIN accurate_ekspor_jurnal e ON e.jurnal_id = j.id WHERE j.tanggal BETWEEN ? AND ?', [p.dari, p.sampai]);
  return ok(res, {
    ...ringkasBukti(s.bukti),
    sudah_diekspor: Number(sudah.n),
    akun_tanpa_pemetaan: s.tanpaPemetaan,
    akun_kode_simrs: s.kodeSimrs,
    peringatan: await peringatanEkspor(undefined, { ...p, set }),
    kolom: berkas.kolom,
    contoh: berkas.baris.slice(0, 50),
    bagian: berkas.bagian.length,
  });
});

accurateRouter.post('/accurate/ekspor', requirePermission('akuntansi.jurnal'), async (req, res) => {
  const p = parseEkspor(req.body ?? {});
  const hasil = await transaction(async (conn) => {
    const set = await getPengaturanAkt('accurate', conn);
    const noBatch = await nextDailyNo(conn, 'ACC');
    const s = await susunEkspor(conn, { ...p, noBatch, set });
    if (s.tanpaPemetaan.length) {
      throw new AppError(422, 'AKUN_BELUM_DIPETAKAN', `${s.tanpaPemetaan.length} akun belum dipetakan ke No. Akun Accurate`, { akun: s.tanpaPemetaan.map((a) => `${a.kode} ${a.nama}`).join('; ') });
    }
    if (!s.jurnal.length) throw Conflict('Tidak ada jurnal baru untuk diekspor pada rentang ini');
    const berkas = bentukBerkas(s.bukti, set);
    const rk = ringkasBukti(s.bukti);
    const r = await query(
      `INSERT INTO accurate_ekspor (no_batch, dari, sampai, mode, saldo_awal, jumlah_jurnal, jumlah_bukti, jumlah_baris, total, kolom, baris, bagian, dibuat_oleh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [noBatch, p.dari, p.sampai, p.mode, p.saldoAwal ? 1 : 0, rk.jumlah_jurnal, rk.jumlah_bukti, rk.jumlah_baris, rk.total,
        JSON.stringify(berkas.kolom), JSON.stringify(berkas.baris), JSON.stringify(berkas.bagian), req.user.id],
      conn,
    );
    const tanda = s.bukti.flatMap((b) => b.jurnalIds.map((jid) => [jid, r.insertId, b.baris.length ? b.no_bukti : '(nihil)']));
    try {
      for (let i = 0; i < tanda.length; i += 2000) await query('INSERT INTO accurate_ekspor_jurnal (jurnal_id, ekspor_id, no_bukti) VALUES ?', [tanda.slice(i, i + 2000)], conn);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw Conflict('Sebagian jurnal baru saja diekspor oleh proses lain — muat ulang pratinjau');
      throw err;
    }
    return { id: r.insertId, no_batch: noBatch, ...rk, bagian: berkas.bagian.length };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'accurate_ekspor', entitasId: hasil.id, data: { no_batch: hasil.no_batch, dari: p.dari, sampai: p.sampai, mode: p.mode, jurnal: hasil.jumlah_jurnal } });
  return created(res, hasil);
});

accurateRouter.get('/accurate/ekspor', requirePermission('akuntansi.jurnal', 'akuntansi.lihat'), async (req, res) => {
  const pg = parsePaging(req.query);
  const where = [];
  const params = [];
  if (req.query.status) { where.push('x.status = ?'); params.push(String(req.query.status)); }
  if (req.query.q) { where.push('x.no_batch LIKE ?'); params.push(likeParam(req.query.q)); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await query(
    `SELECT x.id, x.no_batch, x.dari, x.sampai, x.mode, x.saldo_awal, x.jumlah_jurnal, x.jumlah_bukti, x.jumlah_baris, x.total, x.status,
            JSON_LENGTH(x.bagian) AS jumlah_bagian, x.dibuat_at, x.diunduh_at, x.dibatalkan_at, x.alasan_batal, u.nama AS dibuat_nama, x.dibuat_oleh
       FROM accurate_ekspor x LEFT JOIN pengguna u ON u.id = x.dibuat_oleh ${w}
      ORDER BY x.id DESC LIMIT ? OFFSET ?`,
    [...params, pg.limit, pg.offset],
  );
  const total = await queryOne(`SELECT COUNT(*) AS n FROM accurate_ekspor x ${w}`, params);
  return ok(res, rows, pageMeta(pg, Number(total.n)));
});

accurateRouter.get('/accurate/ekspor/:id', requirePermission('akuntansi.jurnal', 'akuntansi.lihat'), async (req, res) => {
  const id = paramId(req);
  const x = await queryOne(
    `SELECT x.id, x.no_batch, x.dari, x.sampai, x.mode, x.saldo_awal, x.jumlah_jurnal, x.jumlah_bukti, x.jumlah_baris, x.total, x.status,
            JSON_LENGTH(x.bagian) AS jumlah_bagian, x.dibuat_at, x.diunduh_at, x.dibatalkan_at, x.alasan_batal, u.nama AS dibuat_nama, b.nama AS dibatalkan_nama
       FROM accurate_ekspor x LEFT JOIN pengguna u ON u.id = x.dibuat_oleh LEFT JOIN pengguna b ON b.id = x.dibatalkan_oleh WHERE x.id = ?`,
    [id],
  );
  if (!x) throw NotFound('Batch ekspor');
  const jurnal = x.status === 'AKTIF'
    ? await query(
      `SELECT j.id, j.no_jurnal, j.tanggal, j.jenis, j.sumber, j.keterangan, j.total, j.status, e.no_bukti
         FROM accurate_ekspor_jurnal e JOIN jurnal j ON j.id = e.jurnal_id WHERE e.ekspor_id = ? ORDER BY j.tanggal, j.id LIMIT 2000`,
      [id],
    )
    : [];
  return ok(res, { ...x, jurnal });
});

accurateRouter.get('/accurate/ekspor/:id/berkas', requirePermission('akuntansi.jurnal'), async (req, res) => {
  const id = paramId(req);
  const x = await queryOne('SELECT id, no_batch, status, kolom, baris, bagian FROM accurate_ekspor WHERE id = ?', [id]);
  if (!x) throw NotFound('Batch ekspor');
  if (x.status !== 'AKTIF') throw Conflict('Batch sudah dibatalkan — buat ekspor baru');
  await query('UPDATE accurate_ekspor SET diunduh_at = COALESCE(diunduh_at, NOW()) WHERE id = ?', [id]);
  const js = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  return ok(res, { id: x.id, no_batch: x.no_batch, kolom: js(x.kolom), baris: js(x.baris), bagian: js(x.bagian) });
});

accurateRouter.post('/accurate/ekspor/:id/batal', requirePermission('akuntansi.jurnal', 'akuntansi.setujui'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan pembatalan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const x = await queryOne('SELECT id, no_batch, status, dibuat_oleh FROM accurate_ekspor WHERE id = ? FOR UPDATE', [id], conn);
    if (!x) throw NotFound('Batch ekspor');
    if (x.status !== 'AKTIF') throw Conflict(`Batch ${x.no_batch} berstatus ${x.status}`);
    if (Number(x.dibuat_oleh) !== Number(req.user.id) && !hasPermission(req.user.izin, 'akuntansi.setujui')) throw Forbidden('Hanya pembuat batch atau penyetuju akuntansi yang dapat membatalkan');
    const r = await query('DELETE FROM accurate_ekspor_jurnal WHERE ekspor_id = ?', [id], conn);
    await query("UPDATE accurate_ekspor SET status = 'DIBATALKAN', dibatalkan_oleh = ?, dibatalkan_at = NOW(), alasan_batal = ? WHERE id = ?", [req.user.id, req.body.alasan, id], conn);
    return { id, no_batch: x.no_batch, status: 'DIBATALKAN', jurnal_dilepas: r.affectedRows };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'accurate_ekspor', entitasId: id, data: { status: 'DIBATALKAN', alasan: req.body.alasan } });
  return ok(res, hasil);
});

// ---- Impor -------------------------------------------------------------------
const imporBarisSchema = z.object({
  no_bukti: z.string().trim().min(1, 'No. bukti kosong').max(60),
  tanggal: zx.date(),
  no_akun: z.string().trim().min(1, 'No. akun kosong').max(30),
  debit: z.number().min(0).max(999_999_999_999).default(0),
  kredit: z.number().min(0).max(999_999_999_999).default(0),
  keterangan: z.string().trim().max(255).optional().nullable(),
  catatan: z.string().trim().max(255).optional().nullable(),
  baris_berkas: z.number().int().optional(),
});
const imporSchema = z.object({
  nama_berkas: z.string().trim().max(200).optional().nullable(),
  status: z.enum(['DRAFT', 'DIAJUKAN']).default('DIAJUKAN'),
  baris: z.array(imporBarisSchema).min(1, 'Berkas tidak berisi baris').max(MAKS_BARIS_IMPOR, `Maksimal ${MAKS_BARIS_IMPOR.toLocaleString('id-ID')} baris per impor — pecah berkasnya`),
});

/**
 * Kelompokkan baris per No. bukti lalu validasi tiap bukti. Tidak menulis.
 * @returns {Promise<Array<{ no_bukti, tanggal, keterangan, baris, total, galat: string[], lines }>>}
 */
export async function periksaImpor(conn, baris) {
  const set = await getPengaturanAkt('accurate', conn);
  const grup = new Map();
  for (const b of baris) {
    if (!grup.has(b.no_bukti)) grup.set(b.no_bukti, []);
    grup.get(b.no_bukti).push(b);
  }
  // Peta No. Akun Accurate → akun SIMRS (pemetaan dulu; kode SIMRS bila diizinkan).
  const semuaNo = [...new Set(baris.map((b) => b.no_akun))];
  const peta = new Map();
  for (let i = 0; i < semuaNo.length; i += 1000) {
    const part = semuaNo.slice(i, i + 1000);
    const viaPeta = await query('SELECT aa.no_akun, a.id, a.kode, a.nama, a.is_header, a.aktif FROM akun_accurate aa JOIN akun a ON a.id = aa.akun_id WHERE aa.no_akun IN (?)', [part], conn);
    for (const r of viaPeta) peta.set(r.no_akun, [...(peta.get(r.no_akun) ?? []), r]);
    if (set.pakai_kode_simrs) {
      const sisa = part.filter((n) => !peta.has(n));
      if (sisa.length) {
        const viaKode = await query('SELECT a.kode AS no_akun, a.id, a.kode, a.nama, a.is_header, a.aktif FROM akun a WHERE a.kode IN (?)', [sisa], conn);
        for (const r of viaKode) peta.set(r.no_akun, [r]);
      }
    }
  }
  const noBukti = [...grup.keys()];
  const sudahImpor = new Map();
  const dariSimrs = new Set();
  for (let i = 0; i < noBukti.length; i += 1000) {
    const part = noBukti.slice(i, i + 1000);
    for (const r of await query('SELECT b.no_bukti, j.no_jurnal, j.status FROM accurate_impor_bukti b JOIN jurnal j ON j.id = b.jurnal_id WHERE b.no_bukti IN (?)', [part], conn)) sudahImpor.set(r.no_bukti, r);
    for (const r of await query('SELECT DISTINCT no_bukti FROM accurate_ekspor_jurnal WHERE no_bukti IN (?)', [part], conn)) dariSimrs.add(r.no_bukti);
  }
  // Akun kontrol buku pembantu: jurnal impor hanya ke buku besar → kartu piutang/utang/kas SIMRS tidak ikut berubah.
  const kontrol = new Map();
  for (const r of await query("SELECT p.akun_id, MIN(p.kunci) AS kunci FROM akun_pemetaan p WHERE p.kunci LIKE 'PIUTANG.%' OR p.kunci LIKE 'HUTANG.%' GROUP BY p.akun_id", [], conn)) kontrol.set(Number(r.akun_id), r.kunci.startsWith('PIUTANG') ? 'piutang' : 'utang');
  for (const r of await query('SELECT akun_id FROM rekening_kas', [], conn)) kontrol.set(Number(r.akun_id), 'kas/bank');
  const periode = new Map();
  const hasil = [];
  for (const [nb, rows] of grup) {
    const galat = [];
    const tanggal = rows[0].tanggal;
    if (rows.some((r) => r.tanggal !== tanggal)) galat.push('Tanggal berbeda dalam satu bukti');
    const ket = rows.find((r) => r.keterangan)?.keterangan || `Jurnal Accurate ${nb}`;
    if (sudahImpor.has(nb)) {
      const s = sudahImpor.get(nb);
      galat.push(`Sudah pernah diimpor → ${s.no_jurnal} (${s.status})`);
    }
    if (dariSimrs.has(nb)) galat.push('Bukti ini berasal dari ekspor SIMRS — tidak diimpor balik (mencegah jurnal ganda)');
    if (!periode.has(tanggal)) periode.set(tanggal, await statusPeriode(conn, tanggal));
    if (periode.get(tanggal) === 'TUTUP') galat.push(`Periode ${tanggal.slice(5, 7)}/${tanggal.slice(0, 4)} sudah ditutup`);
    const lines = [];
    let d = 0;
    let k = 0;
    for (const r of rows) {
      const ds = toSen(r.debit);
      const ks = toSen(r.kredit);
      const pos = r.baris_berkas ? ` (baris ${r.baris_berkas})` : '';
      if (!ds && !ks) continue; // baris nol (mis. baris judul/subtotal) diabaikan
      if (ds && ks) { galat.push(`Akun ${r.no_akun}${pos}: debit dan kredit terisi bersamaan`); continue; }
      const cand = peta.get(r.no_akun) ?? [];
      if (!cand.length) { galat.push(`No. akun ${r.no_akun}${pos} belum dipetakan ke akun SIMRS`); continue; }
      if (cand.length > 1) { galat.push(`No. akun ${r.no_akun}${pos} dipetakan ke ${cand.length} akun SIMRS (${cand.map((c) => c.kode).join(', ')}) — ambigu`); continue; }
      const a = cand[0];
      if (a.is_header) { galat.push(`Akun ${a.kode}${pos} adalah akun induk (header)`); continue; }
      if (!a.aktif) { galat.push(`Akun ${a.kode}${pos} tidak aktif`); continue; }
      d += ds;
      k += ks;
      lines.push({ akunId: Number(a.id), debit: ds, kredit: ks, keterangan: r.catatan || null, kode: a.kode, nama: a.nama });
    }
    if (!lines.length && !galat.length) galat.push('Tidak ada baris bernilai');
    if (d !== k) galat.push(`Tidak seimbang: debit ${fromSen(d).toLocaleString('id-ID')} ≠ kredit ${fromSen(k).toLocaleString('id-ID')}`);
    const kena = [...new Set(lines.filter((l) => kontrol.has(l.akunId)).map((l) => `${l.kode} (${kontrol.get(l.akunId)})`))];
    const peringatan = kena.length ? [`Mengenai akun buku pembantu ${kena.join(', ')} — kartu/mutasinya di SIMRS tidak ikut berubah`] : [];
    hasil.push({ no_bukti: nb, tanggal, keterangan: ket, jumlah_baris: rows.length, total: fromSen(d), galat: [...new Set(galat)], peringatan, lines });
  }
  return hasil;
}

const ringkasImpor = (h) => h.map((g) => ({ no_bukti: g.no_bukti, tanggal: g.tanggal, keterangan: g.keterangan, jumlah_baris: g.jumlah_baris, total: g.total, galat: g.galat, peringatan: g.peringatan, baris: g.lines.map((l) => ({ kode: l.kode, nama: l.nama, debit: fromSen(l.debit), kredit: fromSen(l.kredit), catatan: l.keterangan })) }));

accurateRouter.post('/accurate/impor/pratinjau', requirePermission('akuntansi.jurnal'), validate({ body: imporSchema }), async (req, res) => {
  const h = await periksaImpor(undefined, req.body.baris);
  return ok(res, { jumlah_bukti: h.length, siap: h.filter((g) => !g.galat.length).length, bermasalah: h.filter((g) => g.galat.length).length, bukti: ringkasImpor(h) });
});

accurateRouter.post('/accurate/impor', requirePermission('akuntansi.jurnal'), validate({ body: imporSchema }), async (req, res) => {
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    const h = await periksaImpor(conn, b.baris);
    const siap = h.filter((g) => !g.galat.length);
    if (!siap.length) throw Conflict('Tidak ada bukti yang bisa diimpor — periksa pratinjau');
    const lewat = h.filter((g) => g.galat.length).map((g) => ({ no_bukti: g.no_bukti, galat: g.galat }));
    const noBatch = await nextDailyNo(conn, 'ACI');
    const total = siap.reduce((s, g) => s + toSen(g.total), 0);
    const r = await query(
      'INSERT INTO accurate_impor (no_batch, nama_berkas, status_jurnal, jumlah_bukti, jumlah_lewat, total, hasil, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [noBatch, b.nama_berkas || null, b.status, siap.length, lewat.length, fromSen(total), JSON.stringify({ lewat: lewat.slice(0, 500) }), req.user.id],
      conn,
    );
    const dibuat = [];
    for (const g of siap) {
      const j = await createJurnal(conn, {
        tanggal: g.tanggal,
        jenis: 'UMUM',
        sumber: SUMBER_IMPOR,
        refTipe: 'accurate_impor',
        keterangan: `${g.keterangan} [Accurate ${g.no_bukti}]`.slice(0, 255),
        status: b.status,
        userId: req.user.id,
        lines: g.lines.map(({ akunId, debit, kredit, keterangan }) => ({ akunId, debit, kredit, keterangan })),
      });
      try {
        await query('INSERT INTO accurate_impor_bukti (impor_id, no_bukti, jurnal_id) VALUES (?, ?, ?)', [r.insertId, g.no_bukti, j.id], conn);
      } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') throw Conflict(`Bukti ${g.no_bukti} baru saja diimpor oleh proses lain — ulangi pratinjau`);
        throw err;
      }
      dibuat.push({ no_bukti: g.no_bukti, jurnal_id: j.id, no_jurnal: j.no_jurnal });
    }
    return { id: r.insertId, no_batch: noBatch, jumlah_bukti: siap.length, jumlah_lewat: lewat.length, total: fromSen(total), status_jurnal: b.status, dibuat, lewat };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'accurate_impor', entitasId: hasil.id, data: { no_batch: hasil.no_batch, bukti: hasil.jumlah_bukti, lewat: hasil.jumlah_lewat, berkas: b.nama_berkas } });
  return created(res, hasil);
});

accurateRouter.get('/accurate/impor', requirePermission('akuntansi.jurnal', 'akuntansi.lihat'), async (req, res) => {
  const pg = parsePaging(req.query);
  const rows = await query(
    `SELECT x.id, x.no_batch, x.nama_berkas, x.status_jurnal, x.jumlah_bukti, x.jumlah_lewat, x.total, x.dibuat_at, u.nama AS dibuat_nama,
            (SELECT COUNT(*) FROM accurate_impor_bukti b WHERE b.impor_id = x.id) AS jurnal_tersisa
       FROM accurate_impor x LEFT JOIN pengguna u ON u.id = x.dibuat_oleh ORDER BY x.id DESC LIMIT ? OFFSET ?`,
    [pg.limit, pg.offset],
  );
  const total = await queryOne('SELECT COUNT(*) AS n FROM accurate_impor');
  return ok(res, rows, pageMeta(pg, Number(total.n)));
});

accurateRouter.get('/accurate/impor/:id', requirePermission('akuntansi.jurnal', 'akuntansi.lihat'), async (req, res) => {
  const id = paramId(req);
  const x = await queryOne('SELECT x.*, u.nama AS dibuat_nama FROM accurate_impor x LEFT JOIN pengguna u ON u.id = x.dibuat_oleh WHERE x.id = ?', [id]);
  if (!x) throw NotFound('Batch impor');
  const jurnal = await query(
    'SELECT b.no_bukti, j.id, j.no_jurnal, j.tanggal, j.keterangan, j.total, j.status FROM accurate_impor_bukti b JOIN jurnal j ON j.id = b.jurnal_id WHERE b.impor_id = ? ORDER BY j.tanggal, j.id',
    [id],
  );
  return ok(res, { ...x, hasil: typeof x.hasil === 'string' ? JSON.parse(x.hasil) : x.hasil, jurnal });
});

// ---- Pemetaan akun -----------------------------------------------------------
accurateRouter.get('/accurate/akun', requirePermission('akuntansi.master', 'akuntansi.jurnal', 'akuntansi.lihat'), async (req, res) => {
  const where = ['a.is_header = 0'];
  const params = [];
  if (req.query.q) { where.push('(a.kode LIKE ? OR a.nama LIKE ? OR aa.no_akun LIKE ?)'); const q = likeParam(req.query.q); params.push(q, q, q); }
  if (req.query.belum === '1') where.push('aa.akun_id IS NULL');
  const rows = await query(
    `SELECT a.id, a.kode, a.nama, a.tipe, a.aktif, aa.no_akun
       FROM akun a LEFT JOIN akun_accurate aa ON aa.akun_id = a.id WHERE ${where.join(' AND ')} ORDER BY a.kode`,
    params,
  );
  const ganda = await query('SELECT no_akun, COUNT(*) AS n FROM akun_accurate GROUP BY no_akun HAVING n > 1');
  return ok(res, rows, { ganda: ganda.map((g) => g.no_akun) });
});

const petaSchema = z.object({
  baris: z.array(z.object({ akun_id: z.number().int().positive(), no_akun: z.string().trim().max(30).regex(/^[^\s]*$/, 'No. akun tanpa spasi').nullable().optional() })).min(1).max(5000),
});
accurateRouter.put('/accurate/akun', requirePermission('akuntansi.master'), validate({ body: petaSchema }), async (req, res) => {
  const hasil = await transaction(async (conn) => {
    const ids = [...new Set(req.body.baris.map((b) => b.akun_id))];
    const ada = await query('SELECT id, is_header FROM akun WHERE id IN (?)', [ids], conn);
    if (ada.length !== ids.length) throw ValidationError({ baris: 'Ada akun yang tidak ditemukan' });
    if (ada.some((a) => a.is_header)) throw ValidationError({ baris: 'Akun induk (header) tidak dipetakan — hanya akun rinci' });
    let simpan = 0;
    let hapus = 0;
    for (const b of req.body.baris) {
      if (b.no_akun) {
        await query('INSERT INTO akun_accurate (akun_id, no_akun, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE no_akun = VALUES(no_akun), updated_by = VALUES(updated_by)', [b.akun_id, b.no_akun, req.user.id], conn);
        simpan += 1;
      } else {
        const r = await query('DELETE FROM akun_accurate WHERE akun_id = ?', [b.akun_id], conn);
        hapus += r.affectedRows;
      }
    }
    return { simpan, hapus };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'akun_accurate', entitasId: 0, data: hasil });
  return ok(res, hasil);
});
