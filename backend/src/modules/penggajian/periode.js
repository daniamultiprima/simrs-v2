/**
 * PERIODE PENGGAJIAN — /api/v1/penggajian/periode
 *
 * Alur status:  DRAFT → (hitung) → DIHITUNG → (setujui) → DISETUJUI → (kunci) → DIKUNCI
 *   - Hitung ulang boleh berkali-kali selama DRAFT/DIHITUNG; input manual periode
 *     ini (insentif, THR, potongan koperasi) dipertahankan.
 *   - Penyetuju TIDAK boleh orang yang sama dengan penghitung (pemisahan tugas),
 *     kecuali Super Admin.
 *   - Setelah DIKUNCI: data beku, lembur ditandai terbayar, dan event
 *     `gaji.diposting` dikirim SEKALI setelah commit (didengar modul akuntansi).
 *
 *   GET  /                     daftar periode
 *   POST /                     buat periode { tahun, bulan, tanggal_bayar, jasa_pelayanan_persen }
 *   GET  /:id                  ringkasan + daftar slip
 *   PATCH /:id                 ubah tanggal bayar / % jasa pelayanan / catatan (DRAFT/DIHITUNG)
 *   POST /:id/hitung           hitung semua slip
 *   POST /:id/setujui  /:id/batal-setujui  /:id/kunci
 *   POST /:id/slip/:slipId/item         input manual { komponen_kode, nominal, keterangan }
 *   DELETE /:id/slip/:slipId/item/:itemId
 *   GET  /:id/bank.csv         file transfer bank
 *   GET  /:id/rekap-unit       rekap per unit
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { getParam, getTER } from './param.js';
import { hitungSlip } from './kalkulasi.js';

export const periodeRouter = Router();

const pad = (n) => String(n).padStart(2, '0');
const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function batas(periode) {
  const awal = `${periode.tahun}-${pad(periode.bulan)}-01`;
  const hari = new Date(periode.tahun, periode.bulan, 0).getDate();
  const akhir = `${periode.tahun}-${pad(periode.bulan)}-${pad(hari)}`;
  return { awal, akhir, hari };
}

async function lockPeriode(conn, id) {
  const p = await queryOne('SELECT * FROM gaji_periode WHERE id = ? FOR UPDATE', [id], conn);
  if (!p) throw NotFound('Periode gaji');
  return p;
}
function assertBisaDiubah(p) {
  if (!['DRAFT', 'DIHITUNG'].includes(p.status)) throw Conflict(`Periode berstatus ${p.status} — batalkan persetujuan terlebih dahulu untuk mengubah`);
}

/** Pegawai yang digaji pada periode: aktif dalam bulan tsb & punya komponen gaji / input manual. */
export async function pegawaiPeriode(conn, periode) {
  const { awal, akhir } = batas(periode);
  return query(
    `SELECT p.*, DATE_FORMAT(p.tanggal_masuk, '%Y-%m-%d') AS tgl_masuk, DATE_FORMAT(p.tanggal_keluar, '%Y-%m-%d') AS tgl_keluar,
            u.nama AS unit_nama, j.nama AS jabatan_nama
       FROM sdm_pegawai p LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id
      WHERE p.deleted_at IS NULL AND p.tanggal_masuk <= ? AND (p.tanggal_keluar IS NULL OR p.tanggal_keluar >= ?)
        AND (p.aktif = 1 OR p.tanggal_keluar >= ?)
        AND (EXISTS (SELECT 1 FROM gaji_komponen_pegawai g WHERE g.pegawai_id = p.id)
             OR EXISTS (SELECT 1 FROM gaji_slip s WHERE s.pegawai_id = p.id AND s.periode_id = ?))`,
    [akhir, awal, awal, periode.id],
    conn,
  );
}

/**
 * Hitung (atau hitung ulang) slip seorang pegawai di dalam transaksi.
 * @returns {Promise<number>} id slip
 */
export async function hitungSlipPegawai(conn, periode, peg, ctx) {
  const { awal, akhir, hari } = batas(periode);

  // 1. Proporsi hari bekerja (pegawai baru masuk / berhenti di tengah bulan).
  const mulai = peg.tgl_masuk > awal ? peg.tgl_masuk : awal;
  const selesai = peg.tgl_keluar && peg.tgl_keluar < akhir ? peg.tgl_keluar : akhir;
  const hariKerja = Math.round((new Date(`${selesai}T00:00`) - new Date(`${mulai}T00:00`)) / 86_400_000) + 1;
  const proporsi = Math.min(1, Math.max(0, hariKerja / hari));

  // 2. Komponen tetap pegawai.
  const komponen = await query(
    `SELECT k.kode, k.nama, k.jenis, k.sifat, k.kena_pajak, k.dasar_bpjs, gkp.nominal
       FROM gaji_komponen_pegawai gkp JOIN gaji_komponen k ON k.id = gkp.komponen_id
      WHERE gkp.pegawai_id = ? AND k.aktif = 1 AND k.is_sistem = 0 ORDER BY k.urutan`,
    [peg.id],
    conn,
  );
  const items = komponen
    .filter((k) => Number(k.nominal) > 0)
    .map((k) => ({
      kode: k.kode,
      nama: proporsi < 1 && k.sifat === 'TETAP' ? `${k.nama} (prorata ${hariKerja}/${hari} hari)` : k.nama,
      jenis: k.jenis,
      kena_pajak: Boolean(k.kena_pajak),
      dasar_bpjs: Boolean(k.dasar_bpjs),
      nominal: k.sifat === 'TETAP' ? Math.round(Number(k.nominal) * proporsi) : Number(k.nominal),
      is_manual: false,
    }));

  // 3. Lembur yang sudah disetujui & belum dibayar (s.d. akhir bulan ini).
  //    Lembur DIKLAIM periode ini saat dihitung (periode_id diisi) — sehingga tidak ikut
  //    terhitung lagi di periode lain yang dihitung sebelum periode ini dikunci (bayar
  //    dobel), dan lembur yang baru disetujui SETELAH hitung tidak ikut "ditandai terbayar"
  //    saat kunci padahal tidak ada di slip. Hitung ulang melepas klaim lalu mengklaim ulang.
  await query('UPDATE sdm_lembur SET periode_id = NULL WHERE pegawai_id = ? AND periode_id = ?', [peg.id, periode.id], conn);
  await query(
    "UPDATE sdm_lembur SET periode_id = ? WHERE pegawai_id = ? AND status = 'DISETUJUI' AND tanggal <= ? AND periode_id IS NULL",
    [periode.id, peg.id, akhir],
    conn,
  );
  const [lembur] = await query(
    `SELECT COALESCE(SUM(upah), 0) AS upah, COUNT(*) AS n, COALESCE(SUM(durasi_menit), 0) AS menit FROM sdm_lembur
      WHERE pegawai_id = ? AND status = 'DISETUJUI' AND periode_id = ?`,
    [peg.id, periode.id],
    conn,
  );
  if (Number(lembur.upah) > 0) {
    items.push({ kode: 'LEMBUR', nama: `Upah lembur (${lembur.n}× · ${Math.round(Number(lembur.menit) / 6) / 10} jam)`, jenis: 'PENDAPATAN', kena_pajak: true, dasar_bpjs: false, nominal: Number(lembur.upah), is_manual: false });
  }

  // 4. Jasa pelayanan. Bila distribusi berbasis aturan (indeks/poin/tim) sudah DITETAPKAN untuk
  //    periode ini (modules/jaspel) → pakai hasilnya; selain itu perilaku lama: komponen
  //    jasa_pelayanan tarif tindakan yang dikerjakan nakes ini × % jasa pelayanan periode.
  const jaspelAturan = await queryOne(
    'SELECT jp.bulan_layanan, h.total, h.poin, h.jumlah_tindakan FROM jaspel_periode jp LEFT JOIN jaspel_hasil h ON h.jaspel_periode_id = jp.id AND h.pegawai_id = ? WHERE jp.gaji_periode_id = ?',
    [peg.id, periode.id],
    conn,
  );
  if (jaspelAturan) {
    const nominal = Math.round(Number(jaspelAturan.total ?? 0));
    if (nominal > 0) items.push({ kode: 'JASPEL', nama: `Jasa pelayanan layanan ${jaspelAturan.bulan_layanan} (${Number(jaspelAturan.poin)} poin · ${jaspelAturan.jumlah_tindakan} tindakan)`, jenis: 'PENDAPATAN', kena_pajak: true, dasar_bpjs: false, nominal, is_manual: false });
  } else if (peg.nakes_id && Number(periode.jasa_pelayanan_persen) > 0) {
    const [jp] = await query(
      `SELECT COALESCE(SUM(t.qty * COALESCE((
                SELECT tl.jasa_pelayanan FROM tarif_layanan tl
                 WHERE tl.layanan_id = t.layanan_id AND (tl.kelas_id = k.kelas_id OR tl.kelas_id IS NULL) AND tl.berlaku_mulai <= DATE(t.waktu)
                 ORDER BY (tl.kelas_id IS NULL), tl.berlaku_mulai DESC LIMIT 1), 0)), 0) AS jp,
              COUNT(*) AS n
         FROM tindakan t JOIN kunjungan k ON k.id = t.kunjungan_id
        WHERE t.pelaksana_id = ? AND t.deleted_at IS NULL AND k.status <> 'BATAL' AND t.waktu >= ? AND t.waktu < DATE_ADD(?, INTERVAL 1 DAY)`,
      [peg.nakes_id, awal, akhir],
      conn,
    );
    const nominal = Math.round((Number(jp.jp) * Number(periode.jasa_pelayanan_persen)) / 100);
    if (nominal > 0) items.push({ kode: 'JASPEL', nama: `Jasa pelayanan (${jp.n} tindakan × ${Number(periode.jasa_pelayanan_persen)}%)`, jenis: 'PENDAPATAN', kena_pajak: true, dasar_bpjs: false, nominal, is_manual: false });
  }

  // 5. Input manual periode ini (dipertahankan).
  const lama = await queryOne('SELECT id FROM gaji_slip WHERE periode_id = ? AND pegawai_id = ?', [periode.id, peg.id], conn);
  if (lama) {
    const manual = await query('SELECT * FROM gaji_slip_item WHERE slip_id = ? AND is_manual = 1', [lama.id], conn);
    for (const m of manual) items.push({ kode: m.komponen_kode, nama: m.nama, jenis: m.jenis, kena_pajak: Boolean(m.kena_pajak), dasar_bpjs: false, nominal: Number(m.nominal), is_manual: true, keterangan: m.keterangan });
  }

  // 6. Masa pajak terakhir (Desember / bulan berhenti bekerja) → Pasal 17.
  const ptkpRow = ctx.ptkp.get(peg.ptkp);
  const terakhir = periode.bulan === 12 || (peg.tgl_keluar && peg.tgl_keluar >= awal && peg.tgl_keluar <= akhir);
  let masaTerakhir;
  if (terakhir) {
    const [s] = await query(
      `SELECT COALESCE(SUM(s.bruto_pajak),0) AS bruto, COALESCE(SUM(s.jht_pegawai + s.jp_pegawai),0) AS iuran, COALESCE(SUM(s.pph21),0) AS pph, COUNT(*) AS n
         FROM gaji_slip s JOIN gaji_periode g ON g.id = s.periode_id
        WHERE s.pegawai_id = ? AND g.tahun = ? AND g.bulan < ? AND g.status IN ('DISETUJUI','DIKUNCI')`,
      [peg.id, periode.tahun, periode.bulan],
      conn,
    );
    masaTerakhir = { brutoSebelumnya: Number(s.bruto), iuranSebelumnya: Number(s.iuran), pphSebelumnya: Number(s.pph), jumlahBulan: Number(s.n) + 1, ptkp: Number(ptkpRow.nilai) };
  }

  const h = hitungSlip({
    items,
    param: ctx.param,
    ter: ctx.ter,
    kategori: ptkpRow.kategori_ter,
    ikut: { kes: Boolean(peg.ikut_bpjs_kes), tk: Boolean(peg.ikut_bpjs_tk), jp: Boolean(peg.ikut_jp) },
    masaTerakhir,
  });

  // 7. Simpan slip (snapshot) + item.
  const data = [
    peg.nama, peg.nip, peg.unit_nama ?? null, peg.jabatan_nama ?? null, peg.ptkp, ptkpRow.kategori_ter,
    h.total_pendapatan, h.upah_bpjs, h.bpjs_kes_pegawai, h.bpjs_kes_perusahaan, h.jht_pegawai, h.jht_perusahaan, h.jp_pegawai, h.jp_perusahaan,
    h.jkk, h.jkm, h.bruto_pajak, h.tarif_ter, h.pph21, h.metode_pph, h.total_potongan, h.neto,
    peg.bank_nama ?? null, peg.bank_rekening ?? null, peg.bank_atas_nama ?? peg.nama, JSON.stringify({ ...h.detail, proporsi, hari_kerja: hariKerja }),
  ];
  const COLS = 'nama, nip, unit_nama, jabatan_nama, ptkp, kategori_ter, total_pendapatan, upah_bpjs, bpjs_kes_pegawai, bpjs_kes_perusahaan, jht_pegawai, jht_perusahaan, jp_pegawai, jp_perusahaan, jkk, jkm, bruto_pajak, tarif_ter, pph21, metode_pph, total_potongan, neto, bank_nama, bank_rekening, bank_atas_nama, detail';
  let slipId;
  if (lama) {
    slipId = lama.id;
    await query(`UPDATE gaji_slip SET ${COLS.split(', ').map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...data, slipId], conn);
    await query('DELETE FROM gaji_slip_item WHERE slip_id = ? AND is_manual = 0', [slipId], conn);
  } else {
    const r = await query(`INSERT INTO gaji_slip (periode_id, pegawai_id, ${COLS}) VALUES (?, ?, ${data.map(() => '?').join(', ')})`, [periode.id, peg.id, ...data], conn);
    slipId = r.insertId;
  }
  const sistem = [
    ...items.filter((i) => !i.is_manual).map((i) => [i.kode, i.nama, i.jenis, i.kena_pajak ? 1 : 0, i.nominal]),
    ...h.potonganSistem.map((p) => [p.kode, p.nama, 'POTONGAN', 0, p.nominal]),
  ];
  for (const it of sistem) {
    await query('INSERT INTO gaji_slip_item (slip_id, komponen_kode, nama, jenis, kena_pajak, nominal, is_manual) VALUES (?, ?, ?, ?, ?, ?, 0)', [slipId, ...it], conn);
  }
  return slipId;
}

async function konteks(conn) {
  const [param, ter, ptkp] = await Promise.all([getParam(conn), getTER(), query('SELECT * FROM gaji_ptkp', [], conn)]);
  return { param, ter, ptkp: new Map(ptkp.map((p) => [p.status, p])) };
}

/** Perbarui total periode dari slip. */
async function totalPeriode(conn, id) {
  await query(
    `UPDATE gaji_periode g SET
        total_bruto = (SELECT COALESCE(SUM(total_pendapatan),0) FROM gaji_slip WHERE periode_id = g.id),
        total_potongan = (SELECT COALESCE(SUM(total_potongan),0) FROM gaji_slip WHERE periode_id = g.id),
        total_neto = (SELECT COALESCE(SUM(neto),0) FROM gaji_slip WHERE periode_id = g.id)
      WHERE g.id = ?`,
    [id],
    conn,
  );
}

/**
 * Payload event `gaji.diposting` — kontrak modules/akuntansi/posting.js#postGaji:
 *   { periodeId, tanggal, total_bruto, neto, potongan:{ pph21, bpjs_kes, bpjs_tk, lain },
 *     iuran_perusahaan:{ bpjs_kes, bpjs_tk }, label }   dengan  total_bruto = neto + Σ potongan.
 * "lain" = semua potongan selain PPh 21 & iuran BPJS pegawai (komponen potongan TETAP pegawai
 * maupun input manual) — dihitung sebagai sisa agar jurnal selalu seimbang.
 * Nama lama (total_neto, bpjs_*_pegawai, beban_perusahaan) tetap dikirim untuk kompatibilitas.
 */
export function payloadPosting(periodeId, periode, t) {
  const sen = (v) => Math.round(Number(v || 0) * 100);
  const rp = (s) => s / 100;
  const pph21 = sen(t.pph21);
  const kes = sen(t.kes_peg);
  const tk = sen(t.tk_peg);
  const lain = sen(t.potongan) - pph21 - kes - tk;
  return {
    periodeId,
    tanggal: String(periode.tanggal_bayar).slice(0, 10),
    label: `${NAMA_BULAN[periode.bulan - 1]} ${periode.tahun}`,
    total_bruto: rp(sen(t.bruto)),
    neto: rp(sen(t.neto)),
    total_neto: rp(sen(t.neto)),
    potongan: { pph21: rp(pph21), bpjs_kes: rp(kes), bpjs_tk: rp(tk), lain: rp(lain), bpjs_kes_pegawai: rp(kes), bpjs_tk_pegawai: rp(tk) },
    iuran_perusahaan: { bpjs_kes: rp(sen(t.kes_pr)), bpjs_tk: rp(sen(t.tk_pr)) },
    beban_perusahaan: { bpjs_kes: rp(sen(t.kes_pr)), bpjs_tk: rp(sen(t.tk_pr)) },
  };
}

// =============================================================================
periodeRouter.get('/', requirePermission('gaji.lihat', 'gaji.proses'), async (req, res) => {
  const params = [];
  let w = '1=1';
  if (req.query.tahun) {
    w = 'g.tahun = ?';
    params.push(Number(req.query.tahun));
  }
  const rows = await query(
    `SELECT g.*, DATE_FORMAT(g.tanggal_bayar, '%Y-%m-%d') AS tanggal_bayar, (SELECT COUNT(*) FROM gaji_slip s WHERE s.periode_id = g.id) AS jumlah_slip,
            uh.nama AS dihitung_nama, us.nama AS disetujui_nama
       FROM gaji_periode g LEFT JOIN pengguna uh ON uh.id = g.dihitung_by LEFT JOIN pengguna us ON us.id = g.disetujui_by
      WHERE ${w} ORDER BY g.tahun DESC, g.bulan DESC LIMIT 60`,
    params,
  );
  return ok(res, rows.map((r) => ({ ...r, nama: `${NAMA_BULAN[r.bulan - 1]} ${r.tahun}` })));
});

const periodeSchema = z.object({
  tahun: zx.num(z.number().int().min(2020).max(2100)),
  bulan: zx.num(z.number().int().min(1).max(12)),
  tanggal_bayar: zx.date(),
  jasa_pelayanan_persen: zx.num(z.number().min(0).max(100)).default(0),
  catatan: zx.optStr(255),
});

periodeRouter.post('/', requirePermission('gaji.proses'), validate({ body: periodeSchema }), async (req, res) => {
  const b = req.body;
  if (await queryOne('SELECT id FROM gaji_periode WHERE tahun = ? AND bulan = ?', [b.tahun, b.bulan])) throw Conflict('Periode tersebut sudah ada');
  const r = await query('INSERT INTO gaji_periode (tahun, bulan, tanggal_bayar, jasa_pelayanan_persen, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?)', [b.tahun, b.bulan, b.tanggal_bayar, b.jasa_pelayanan_persen, b.catatan ?? null, req.user.id]);
  await audit(req, { aksi: 'CREATE', entitas: 'gaji_periode', entitasId: r.insertId, data: b });
  return created(res, { id: r.insertId });
});

periodeRouter.patch('/:id', requirePermission('gaji.proses'), validate({ body: partialUpdate(periodeSchema.pick({ tanggal_bayar: true, jasa_pelayanan_persen: true, catatan: true })) }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const p = await lockPeriode(conn, id);
    assertBisaDiubah(p);
    const e = Object.entries(req.body).filter(([, v]) => v !== undefined);
    if (e.length) await query(`UPDATE gaji_periode SET ${e.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), id], conn);
    // % jasa pelayanan berubah setelah dihitung → slip basi; wajib hitung ulang sebelum disetujui.
    if (p.status === 'DIHITUNG' && req.body.jasa_pelayanan_persen !== undefined && Number(req.body.jasa_pelayanan_persen) !== Number(p.jasa_pelayanan_persen)) {
      await query("UPDATE gaji_periode SET status = 'DRAFT' WHERE id = ?", [id], conn);
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'gaji_periode', entitasId: id, data: req.body });
  return ok(res, { id });
});

periodeRouter.get('/:id', requirePermission('gaji.lihat', 'gaji.proses'), async (req, res) => {
  const id = paramId(req);
  const p = await queryOne("SELECT g.*, DATE_FORMAT(g.tanggal_bayar, '%Y-%m-%d') AS tanggal_bayar FROM gaji_periode g WHERE g.id = ?", [id]);
  if (!p) throw NotFound('Periode gaji');
  const slip = await query(
    `SELECT s.id, s.pegawai_id, s.nama, s.nip, s.unit_nama, s.jabatan_nama, s.ptkp, s.total_pendapatan, s.bruto_pajak, s.pph21, s.metode_pph,
            s.bpjs_kes_pegawai + s.jht_pegawai + s.jp_pegawai AS iuran_pegawai, s.total_potongan, s.neto,
            (SELECT COUNT(*) FROM gaji_slip_item i WHERE i.slip_id = s.id AND i.is_manual = 1) AS jumlah_manual
       FROM gaji_slip s WHERE s.periode_id = ? ORDER BY s.unit_nama, s.nama`,
    [id],
  );
  // Peringatan: bulan-bulan sebelumnya di tahun ini yang belum disetujui (memengaruhi hitung ulang Desember).
  const belum = await query("SELECT bulan FROM gaji_periode WHERE tahun = ? AND bulan < ? AND status NOT IN ('DISETUJUI','DIKUNCI')", [p.tahun, p.bulan]);
  return ok(res, { ...p, nama: `${NAMA_BULAN[p.bulan - 1]} ${p.tahun}`, slip, peringatan: belum.map((b) => `Periode ${NAMA_BULAN[b.bulan - 1]} ${p.tahun} belum disetujui`) });
});

periodeRouter.post('/:id/hitung', requirePermission('gaji.proses'), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const p = await lockPeriode(conn, id);
    assertBisaDiubah(p);
    const ctx = await konteks(conn);
    const pegawai = await pegawaiPeriode(conn, p);
    // Lepas semua klaim lembur periode ini (pegawai yang tidak lagi digaji melepas lemburnya).
    await query('UPDATE sdm_lembur SET periode_id = NULL WHERE periode_id = ?', [id], conn);
    const ids = [];
    for (const peg of pegawai) {
      if (!ctx.ptkp.get(peg.ptkp)) throw BadRequest(`Status PTKP ${peg.ptkp} (${peg.nama}) tidak ada di tabel PTKP`);
      ids.push(await hitungSlipPegawai(conn, p, peg, ctx));
    }
    // Hapus slip pegawai yang tidak lagi memenuhi syarat (tanpa input manual).
    if (ids.length) await query('DELETE FROM gaji_slip WHERE periode_id = ? AND id NOT IN (?)', [id, ids], conn);
    else await query('DELETE FROM gaji_slip WHERE periode_id = ?', [id], conn);
    await totalPeriode(conn, id);
    await query("UPDATE gaji_periode SET status = 'DIHITUNG', dihitung_by = ?, dihitung_at = NOW() WHERE id = ?", [req.user.id, id], conn);
    return { jumlah_slip: ids.length };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'gaji_periode', entitasId: id, data: { hitung: hasil } });
  return ok(res, hasil);
});

// ---- Input manual per slip ---------------------------------------------------
const itemSchema = z.object({ komponen_kode: zx.str(30), nominal: zx.num(z.number().positive('Nominal harus > 0').max(9_999_999_999)), keterangan: zx.optStr(255) });

periodeRouter.post('/:id/slip/:slipId/item', requirePermission('gaji.proses'), validate({ body: itemSchema }), async (req, res) => {
  const id = paramId(req);
  const slipId = paramId(req, 'slipId');
  await transaction(async (conn) => {
    const p = await lockPeriode(conn, id);
    assertBisaDiubah(p);
    const slip = await queryOne('SELECT * FROM gaji_slip WHERE id = ? AND periode_id = ?', [slipId, id], conn);
    if (!slip) throw NotFound('Slip');
    const k = await queryOne('SELECT * FROM gaji_komponen WHERE kode = ? AND aktif = 1', [req.body.komponen_kode], conn);
    if (!k) throw NotFound('Komponen gaji');
    if (k.is_sistem) throw BadRequest('Komponen ini dihitung otomatis oleh sistem');
    await query('INSERT INTO gaji_slip_item (slip_id, komponen_kode, nama, jenis, kena_pajak, nominal, is_manual, keterangan) VALUES (?, ?, ?, ?, ?, ?, 1, ?)', [slipId, k.kode, k.nama, k.jenis, k.kena_pajak, Math.round(req.body.nominal), req.body.keterangan ?? null], conn);
    const [peg] = await pegawaiPeriode(conn, p).then((rows) => rows.filter((r) => r.id === slip.pegawai_id));
    if (peg) await hitungSlipPegawai(conn, p, peg, await konteks(conn));
    await totalPeriode(conn, id);
    // Pengubah slip = penghitung → tidak boleh sekaligus menyetujui (pemisahan tugas).
    await query('UPDATE gaji_periode SET dihitung_by = ?, dihitung_at = NOW() WHERE id = ?', [req.user.id, id], conn);
  });
  await audit(req, { aksi: 'CREATE', entitas: 'gaji_slip_item', entitasId: slipId, data: req.body });
  return ok(res, { slip_id: slipId });
});

periodeRouter.delete('/:id/slip/:slipId/item/:itemId', requirePermission('gaji.proses'), async (req, res) => {
  const id = paramId(req);
  const slipId = paramId(req, 'slipId');
  await transaction(async (conn) => {
    const p = await lockPeriode(conn, id);
    assertBisaDiubah(p);
    const r = await query('DELETE i FROM gaji_slip_item i JOIN gaji_slip s ON s.id = i.slip_id WHERE i.id = ? AND i.slip_id = ? AND s.periode_id = ? AND i.is_manual = 1', [paramId(req, 'itemId'), slipId, id], conn);
    if (!r.affectedRows) throw NotFound('Item manual');
    const slip = await queryOne('SELECT pegawai_id FROM gaji_slip WHERE id = ?', [slipId], conn);
    const [peg] = (await pegawaiPeriode(conn, p)).filter((x) => x.id === slip.pegawai_id);
    if (peg) await hitungSlipPegawai(conn, p, peg, await konteks(conn));
    await totalPeriode(conn, id);
    await query('UPDATE gaji_periode SET dihitung_by = ?, dihitung_at = NOW() WHERE id = ?', [req.user.id, id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'gaji_slip_item', entitasId: req.params.itemId });
  return ok(res, { slip_id: slipId });
});

// ---- Persetujuan & penguncian ------------------------------------------------
periodeRouter.post('/:id/setujui', requirePermission('gaji.setujui'), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const p = await lockPeriode(conn, id);
    if (p.status !== 'DIHITUNG') throw Conflict('Hanya periode berstatus DIHITUNG yang dapat disetujui');
    if (p.dihitung_by === req.user.id && req.user.peran.level < 100) throw Forbidden('Penyetuju harus berbeda dengan petugas yang menghitung gaji (pemisahan tugas)');
    await query("UPDATE gaji_periode SET status = 'DISETUJUI', disetujui_by = ?, disetujui_at = NOW() WHERE id = ?", [req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'gaji_periode', entitasId: id, data: { status: 'DISETUJUI' } });
  return ok(res, { id, status: 'DISETUJUI' });
});

periodeRouter.post('/:id/batal-setujui', requirePermission('gaji.setujui'), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const p = await lockPeriode(conn, id);
    if (p.status !== 'DISETUJUI') throw Conflict('Hanya periode DISETUJUI yang dapat dibatalkan persetujuannya (periode DIKUNCI sudah final)');
    await query("UPDATE gaji_periode SET status = 'DIHITUNG', disetujui_by = NULL, disetujui_at = NULL WHERE id = ?", [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'gaji_periode', entitasId: id, data: { status: 'DIHITUNG', alasan: req.body?.alasan } });
  return ok(res, { id, status: 'DIHITUNG' });
});

periodeRouter.post('/:id/kunci', requirePermission('gaji.setujui'), async (req, res) => {
  const id = paramId(req);
  const payload = await transaction(async (conn) => {
    const p = await lockPeriode(conn, id);
    if (p.status !== 'DISETUJUI') throw Conflict('Periode harus disetujui sebelum dikunci');
    // Lembur yang dibayar periode ini sudah diklaim (periode_id) saat dihitung — tidak ditandai
    // ulang di sini, agar lembur yang disetujui SETELAH hitung tetap terbayar di periode berikutnya.
    await query("UPDATE gaji_periode SET status = 'DIKUNCI', dikunci_by = ?, dikunci_at = NOW() WHERE id = ?", [req.user.id, id], conn);
    const [t] = await query(
      `SELECT COALESCE(SUM(s.total_pendapatan),0) AS bruto, COALESCE(SUM(s.neto),0) AS neto, COALESCE(SUM(s.pph21),0) AS pph21,
              COALESCE(SUM(s.total_potongan),0) AS potongan,
              COALESCE(SUM(s.bpjs_kes_pegawai),0) AS kes_peg, COALESCE(SUM(s.jht_pegawai + s.jp_pegawai),0) AS tk_peg,
              COALESCE(SUM(s.bpjs_kes_perusahaan),0) AS kes_pr, COALESCE(SUM(s.jht_perusahaan + s.jp_perusahaan + s.jkk + s.jkm),0) AS tk_pr
         FROM gaji_slip s WHERE s.periode_id = ?`,
      [id],
      conn,
    );
    const data = payloadPosting(id, p, t);
    // Dikirim SEKALI setelah commit — status DISETUJUI→DIKUNCI hanya bisa terjadi satu kali (row lock).
    onCommit(conn, () => emitEvent('gaji.diposting', data));
    return data;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'gaji_periode', entitasId: id, data: { status: 'DIKUNCI', total_neto: payload.total_neto } });
  return ok(res, { id, status: 'DIKUNCI', posting: payload });
});

// ---- Ekspor ------------------------------------------------------------------
/** Netralkan sel CSV yang bisa dianggap rumus Excel (CSV injection). */
const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

periodeRouter.get('/:id/bank.csv', requirePermission('gaji.proses', 'gaji.setujui'), async (req, res) => {
  const id = paramId(req);
  const p = await queryOne('SELECT * FROM gaji_periode WHERE id = ?', [id]);
  if (!p) throw NotFound('Periode gaji');
  if (!['DISETUJUI', 'DIKUNCI'].includes(p.status)) throw Conflict('File transfer hanya untuk periode yang sudah disetujui');
  const rows = await query('SELECT nip, nama, bank_nama, bank_rekening, bank_atas_nama, neto FROM gaji_slip WHERE periode_id = ? AND neto > 0 ORDER BY bank_nama, nama', [id]);
  const lines = [['NIP', 'Nama', 'Bank', 'No Rekening', 'Atas Nama', 'Nominal'].join(',')];
  // No. rekening: digit saja (data lama bisa berpemisah "123-456 789") — format file transfer bank.
  for (const r of rows) lines.push([r.nip, r.nama, r.bank_nama, r.bank_rekening == null ? '' : String(r.bank_rekening).replace(/\D/g, ''), r.bank_atas_nama, Math.round(Number(r.neto))].map(csvCell).join(','));
  await audit(req, { aksi: 'PRINT', entitas: 'gaji_periode', entitasId: id, data: { ekspor: 'bank.csv' } });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="transfer-gaji-${p.tahun}-${pad(p.bulan)}.csv"`);
  return res.send(`﻿${lines.join('\r\n')}`);
});

periodeRouter.get('/:id/rekap-unit', requirePermission('gaji.lihat', 'gaji.proses'), async (req, res) => {
  const rows = await query(
    `SELECT COALESCE(unit_nama, '(tanpa unit)') AS unit, COUNT(*) AS pegawai, SUM(total_pendapatan) AS bruto, SUM(pph21) AS pph21,
            SUM(bpjs_kes_pegawai + jht_pegawai + jp_pegawai) AS iuran_pegawai, SUM(bpjs_kes_perusahaan + jht_perusahaan + jp_perusahaan + jkk + jkm) AS iuran_perusahaan,
            SUM(total_potongan) AS potongan, SUM(neto) AS neto
       FROM gaji_slip WHERE periode_id = ? GROUP BY unit_nama ORDER BY unit`,
    [paramId(req)],
  );
  return ok(res, rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'unit' ? v : Number(v)]))));
});
