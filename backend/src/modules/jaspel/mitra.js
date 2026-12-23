/**
 * PENYALURAN JASA PELAYANAN DOKTER MITRA (bukan pegawai) + PEMOTONGAN PPh 21 (N2-08).
 *
 * Mesin distribusi (jaspel.engine.js) mencatat porsi nakes yang BUKAN pegawai penerima gaji sebagai
 * "TIDAK TERSALUR" per nakes_id. Porsi itu disalurkan di sini — tidak lewat slip gaji — dengan:
 *   PPh 21 bukan pegawai = tarif Ps. 17 × (DPP% × bruto)   (PMK 168/2023, tidak kumulatif; DPP & kode objek
 *                                                         dapat diatur di Pajak & e-Bupot → Pengaturan)
 *   Jurnal penetapan : Dr JASPEL_MITRA.BEBAN (bruto) / Cr JASPEL_MITRA.HUTANG (neto) + Cr PAJAK.PPH21 (PPh)
 *   Bukti potong BP21 (sumber JASPEL_MITRA) — diekspor ke Coretax dari menu Pajak.
 *   Jurnal pembayaran: Dr JASPEL_MITRA.HUTANG (neto) / Cr rekening kas/bank yang dipilih.
 *
 *   GET  /jaspel/periode/:gajiPeriodeId/mitra             kandidat + perhitungan + yang sudah disalurkan
 *   POST /jaspel/periode/:gajiPeriodeId/mitra/tetapkan    { tanggal, nakes_ids? }   (jaspel.kelola)
 *   POST /jaspel/mitra/:id/bayar                          { tanggal, rekening_id, referensi? } (kasbank.kelola / hutang.kelola)
 *   POST /jaspel/mitra/:id/batal                          { alasan }  (hanya yang belum dibayar)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { assertPeriodeBuka, createJurnal, cr, dr, findActive, getLines, resolveAkun, reverseJurnal } from '../akuntansi/jurnal.service.js';
import { fromSen, toSen } from '../akuntansi/money.js';
import { hitungPotongan, normalisasiTin } from '../akuntansi/pajak.calc.js';
import { batalkanBuktiPotong, buatBuktiPotong, cekIdentitas, getObjek, getPengaturanPajak, lawanUntukNakes } from '../akuntansi/pajak.service.js';
import { ALASAN_MITRA } from './jaspel.engine.js';
import { distribusiTersimpan, getPeriodeGaji } from './jaspel.service.js';

export const mitraRouter = Router();
const KET_UTANG = 'Utang jasa dokter mitra';

/** Distribusi tidak boleh diubah/dibatalkan selama ada penyaluran mitra aktif (nominal harus tetap sama). */
export async function assertTanpaMitraAktif(conn, gajiPeriodeId) {
  const r = await queryOne("SELECT COUNT(*) AS n FROM jaspel_mitra WHERE gaji_periode_id = ? AND status <> 'BATAL'", [gajiPeriodeId], conn);
  if (r.n) throw Conflict('Jasa dokter mitra periode ini sudah disalurkan — batalkan penyaluran dokter mitra (yang belum dibayar) terlebih dahulu');
}

async function objekMitra(conn) {
  const p = await getPengaturanPajak(conn);
  const objek = await getObjek(conn, p.pph21_bp_kode, { jenis: 'PPH21', bukti: 'BP21' });
  return { objek, deemed: Number(p.pph21_bp_deemed) || Number(objek.deemed) };
}

function hitung(objek, deemed, bruto) {
  try {
    return hitungPotongan(objek, bruto, { deemed });
  } catch (err) {
    throw new AppError(422, 'VALIDATION_ERROR', err.message);
  }
}

/** Data layar: kandidat dari distribusi tersimpan + penyaluran yang sudah ada. */
export async function dataMitra(gajiPeriodeId, conn) {
  const p = await getPeriodeGaji(conn, gajiPeriodeId);
  const dist = await distribusiTersimpan(gajiPeriodeId, conn);
  const { objek, deemed } = await objekMitra(conn);
  const tersimpan = await query(
    `SELECT m.*, ${NAMA_NAKES_SQL('n')} AS nama, b.no_bukti, b.no_bupot_djp, j.no_jurnal, jb.no_jurnal AS no_jurnal_bayar, r.nama AS rekening_nama
       FROM jaspel_mitra m JOIN nakes n ON n.id = m.nakes_id LEFT JOIN bukti_potong b ON b.id = m.bukti_potong_id
       LEFT JOIN jurnal j ON j.id = m.jurnal_id LEFT JOIN jurnal jb ON jb.id = m.jurnal_bayar_id LEFT JOIN rekening_kas r ON r.id = m.rekening_id
      WHERE m.gaji_periode_id = ? ORDER BY m.status = 'BATAL', nama`,
    [gajiPeriodeId],
    conn,
  );
  const aktif = new Map(tersimpan.filter((t) => t.status !== 'BATAL').map((t) => [Number(t.nakes_id), t]));
  const daftar = (dist?.tidak_tersalur ?? []).filter((x) => x.alasan === ALASAN_MITRA && Number(x.nominal) > 0);
  const nakesIds = daftar.map((x) => x.nakes_id).filter((v) => v != null);
  const lawan = nakesIds.length ? await query('SELECT * FROM pajak_lawan WHERE nakes_id IN (?)', [nakesIds], conn) : [];
  const nakes = nakesIds.length ? await query('SELECT id, nik FROM nakes WHERE id IN (?)', [nakesIds], conn) : [];
  const kandidat = daftar.map((x) => {
    const nid = x.nakes_id == null ? null : Number(x.nakes_id);
    const l = lawan.find((r) => Number(r.nakes_id) === nid) ?? null;
    // Belum ada lawan → pratinjau identitas dari NIK nakes (lawan dibuat otomatis saat ditetapkan).
    const idt = l ? cekIdentitas(l) : cekIdentitas({ jenis: 'ORANG_PRIBADI', npwp: normalisasiTin(nakes.find((n) => Number(n.id) === nid)?.nik) });
    const s = nid != null ? aktif.get(nid) : null;
    return {
      nakes_id: nid,
      nama: x.nama,
      bruto: Math.round(Number(x.nominal)),
      ...hitung(objek, deemed, x.nominal),
      lawan_id: l?.id ?? null,
      identitas: idt,
      status: s?.status ?? null,
      mitra_id: s?.id ?? null,
      selisih: s ? toSen(s.bruto) !== toSen(Math.round(Number(x.nominal))) : false,
    };
  });
  return {
    periode: { id: p.id, tahun: p.tahun, bulan: p.bulan, status: p.status },
    distribusi_ada: Boolean(dist),
    bulan_layanan: dist?.bulan_layanan ?? null,
    perlu_tetapkan_ulang: daftar.some((x) => x.nakes_id == null),
    objek: { kode: objek.kode, nama: objek.nama, deemed },
    kandidat,
    tersimpan: tersimpan.map((t) => ({ ...t, bruto: Number(t.bruto), dpp: Number(t.dpp), pph21: Number(t.pph21), neto: Number(t.neto) })),
  };
}

mitraRouter.get('/periode/:gajiPeriodeId/mitra', requirePermission('jaspel.lihat', 'jaspel.kelola'), async (req, res) => ok(res, await dataMitra(paramId(req, 'gajiPeriodeId'))));

const tetapkanSchema = z.object({
  tanggal: zx.date(),
  nakes_ids: z.array(zx.id()).min(1).max(500).optional(),
}).strict();

mitraRouter.post('/periode/:gajiPeriodeId/mitra/tetapkan', requirePermission('jaspel.kelola'), validate({ body: tetapkanSchema }), async (req, res) => {
  const gid = paramId(req, 'gajiPeriodeId');
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    await getPeriodeGaji(conn, gid, { lock: true });
    await assertPeriodeBuka(conn, b.tanggal);
    const d = await dataMitra(gid, conn);
    if (!d.distribusi_ada) throw Conflict('Distribusi jasa pelayanan periode ini belum ditetapkan');
    if (d.perlu_tetapkan_ulang) throw Conflict('Distribusi tersimpan dibuat sebelum fitur ini — tetapkan ulang distribusi jasa pelayanan agar porsi dokter mitra tercatat per nakes');
    let pilih = d.kandidat.filter((k) => !k.status);
    if (b.nakes_ids) {
      const set = new Set(b.nakes_ids.map(Number));
      for (const id of set) {
        const k = d.kandidat.find((x) => x.nakes_id === id);
        if (!k) throw BadRequest(`Nakes #${id} tidak termasuk porsi dokter mitra periode ini`);
        if (k.status) throw Conflict(`${k.nama} sudah disalurkan (${k.status})`);
      }
      pilih = pilih.filter((k) => set.has(k.nakes_id));
    }
    if (!pilih.length) throw Conflict('Tidak ada porsi dokter mitra yang belum disalurkan');
    const { objek, deemed } = await objekMitra(conn);
    const akunBeban = await resolveAkun(conn, ['JASPEL_MITRA.BEBAN']);
    const akunUtang = await resolveAkun(conn, ['JASPEL_MITRA.HUTANG']);
    const akunPph = await resolveAkun(conn, ['PAJAK.PPH21', 'GAJI.PPH21']);
    const out = [];
    for (const k of pilih) {
      const lawan = await lawanUntukNakes(conn, k.nakes_id, req.user.id);
      if (!lawan.identitas.lengkap) {
        throw new AppError(422, 'IDENTITAS_PAJAK', `Identitas pajak ${k.nama} belum lengkap (${lawan.identitas.masalah.join(', ')}). Lengkapi NIK/NPWP di Akuntansi → Pajak & e-Bupot → Lawan transaksi.`);
      }
      const h = hitung(objek, deemed, k.bruto);
      const r = await query(
        `INSERT INTO jaspel_mitra (gaji_periode_id, bulan_layanan, nakes_id, lawan_id, bruto, dpp, pph21, neto, tanggal, ditetapkan_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [gid, d.bulan_layanan, k.nakes_id, lawan.id, h.bruto, h.dpp, h.pph, h.bruto - h.pph, b.tanggal, req.user.id],
        conn,
      );
      const id = r.insertId;
      const j = await createJurnal(conn, {
        tanggal: b.tanggal,
        sumber: 'JASPEL_MITRA',
        refTipe: 'jaspel_mitra',
        refId: id,
        keterangan: `Jasa pelayanan dokter mitra ${k.nama} — layanan ${d.bulan_layanan}`,
        lines: [dr(akunBeban, h.bruto), cr(akunUtang, h.bruto - h.pph, { keterangan: KET_UTANG }), cr(akunPph, h.pph, { keterangan: `PPh 21 ${objek.kode}` })],
        userId: req.user.id,
      });
      const bp = await buatBuktiPotong(conn, {
        jenis: 'BP21', lawan, objek, bruto: h.bruto, deemed: h.deemed, dpp: h.dpp, tarif: h.tarif, pph: h.pph,
        dokumenJenis: 'PaymentProof', dokumenNo: `JASPEL-${d.bulan_layanan}-${id}`, dokumenTanggal: b.tanggal, tanggalPotong: b.tanggal,
        sumber: 'JASPEL_MITRA', refTipe: 'jaspel_mitra', refId: id, jurnalId: j.id, userId: req.user.id,
      });
      await query('UPDATE jaspel_mitra SET jurnal_id = ?, bukti_potong_id = ? WHERE id = ?', [j.id, bp.id, id], conn);
      out.push({ id, nakes_id: k.nakes_id, nama: k.nama, bruto: h.bruto, pph21: h.pph, neto: h.bruto - h.pph, no_jurnal: j.no_jurnal, no_bukti: bp.no_bukti });
    }
    return out;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'jaspel_mitra', entitasId: gid, data: { tanggal: b.tanggal, disalurkan: hasil.map((h) => ({ nakes_id: h.nakes_id, bruto: h.bruto, pph21: h.pph21 })) } });
  return ok(res, hasil);
});

async function lockMitra(conn, id) {
  const m = await queryOne('SELECT * FROM jaspel_mitra WHERE id = ? FOR UPDATE', [id], conn);
  if (!m) throw NotFound('Penyaluran jasa dokter mitra');
  return m;
}

const bayarSchema = z.object({ tanggal: zx.date(), rekening_id: zx.id('Rekening wajib dipilih'), referensi: zx.optStr(80) }).strict();

mitraRouter.post('/mitra/:id/bayar', requirePermission('kasbank.kelola', 'hutang.kelola'), validate({ body: bayarSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    const m = await lockMitra(conn, id);
    if (m.status !== 'DITETAPKAN') throw Conflict(m.status === 'DIBAYAR' ? 'Jasa dokter mitra ini sudah dibayar' : 'Penyaluran sudah dibatalkan');
    if (b.tanggal < String(m.tanggal).slice(0, 10)) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal bayar tidak boleh sebelum tanggal penetapan', { tanggal: 'Sebelum tanggal penetapan' });
    await assertPeriodeBuka(conn, b.tanggal);
    const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_id], conn);
    if (!rek) throw NotFound('Rekening');
    // Akun utang = baris kredit "utang jasa" pada jurnal penetapan (tetap benar walau pemetaan diubah setelahnya).
    const garis = m.jurnal_id ? await getLines(conn, m.jurnal_id) : [];
    const akunUtang = garis.find((l) => l.kredit > 0 && l.keterangan === KET_UTANG)?.akunId ?? (await resolveAkun(conn, ['JASPEL_MITRA.HUTANG']));
    const nama = (await queryOne(`SELECT ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE n.id = ?`, [m.nakes_id], conn))?.nama ?? `Nakes #${m.nakes_id}`;
    const j = await createJurnal(conn, {
      tanggal: b.tanggal,
      sumber: 'JASPEL_MITRA_BAYAR',
      refTipe: 'jaspel_mitra',
      refId: id,
      keterangan: `Pembayaran jasa dokter mitra ${nama} — layanan ${m.bulan_layanan}${b.referensi ? ` (${b.referensi})` : ''}`,
      lines: [dr(akunUtang, m.neto), cr(rek.akun_id, m.neto)],
      userId: req.user.id,
    });
    await query("UPDATE jaspel_mitra SET status = 'DIBAYAR', jurnal_bayar_id = ?, rekening_id = ?, referensi_bayar = ?, dibayar_at = NOW(), dibayar_by = ? WHERE id = ?", [
      j.id, rek.id, b.referensi ?? null, req.user.id, id,
    ], conn);
    return { id, status: 'DIBAYAR', neto: fromSen(toSen(m.neto)), no_jurnal: j.no_jurnal };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jaspel_mitra', entitasId: id, data: { bayar: b } });
  return ok(res, hasil);
});

mitraRouter.post('/mitra/:id/batal', requirePermission('jaspel.kelola'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const m = await lockMitra(conn, id);
    if (m.status !== 'DITETAPKAN') throw Conflict(m.status === 'DIBAYAR' ? 'Jasa dokter mitra sudah dibayar — tidak dapat dibatalkan' : 'Penyaluran sudah dibatalkan');
    const bp = m.bukti_potong_id ? await queryOne('SELECT id, no_bupot_djp FROM bukti_potong WHERE id = ? FOR UPDATE', [m.bukti_potong_id], conn) : null;
    if (bp?.no_bupot_djp) throw Conflict(`Bukti potong sudah diterbitkan di Coretax (${bp.no_bupot_djp}) — batalkan/ganti di Coretax lalu kosongkan nomornya`);
    const j = await findActive(conn, 'JASPEL_MITRA', 'jaspel_mitra', id);
    if (j && j.status !== 'POSTED') throw Conflict(`Jurnal penyaluran berstatus ${j.status}`);
    if (j) await reverseJurnal(conn, j.id, { alasan: `Penyaluran jasa dokter mitra dibatalkan: ${req.body.alasan}`, userId: req.user.id });
    if (bp) await batalkanBuktiPotong(conn, bp.id, req.body.alasan);
    await query("UPDATE jaspel_mitra SET status = 'BATAL', alasan_batal = ? WHERE id = ?", [req.body.alasan, id], conn);
    return { id, status: 'BATAL' };
  });
  await audit(req, { aksi: 'DELETE', entitas: 'jaspel_mitra', entitasId: id, data: req.body });
  return ok(res, hasil);
});
