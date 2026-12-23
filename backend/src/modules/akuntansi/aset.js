/**
 * ASET TETAP & PENYUSUTAN (SAK EP).
 *
 *   GET   /akuntansi/aset                        register aset (+ nilai buku saat ini)
 *   GET   /akuntansi/aset/:id                    detail + jadwal penyusutan lengkap
 *   POST  /akuntansi/aset                        daftarkan aset (opsional jurnal perolehan)
 *   PATCH /akuntansi/aset/:id                    ubah data (nilai hanya jika belum disusutkan)
 *   GET   /akuntansi/aset/penyusutan?tahun&bulan pratinjau penyusutan bulan itu
 *   POST  /akuntansi/aset/penyusutan             posting penyusutan bulan itu (idempoten)
 *   POST  /akuntansi/aset/:id/lepas              pelepasan / penjualan aset (laba/rugi)
 *
 * Kebijakan: penyusutan dimulai pada BULAN perolehan (satu bulan penuh). Tanah tidak
 * disusutkan. Garis lurus: (harga − residu) / umur; bulan terakhir menyerap sisa
 * pembulatan. Saldo menurun ganda: nilai buku × 2/umur, tidak melewati residu; bulan
 * terakhir disusutkan hingga tepat residu.
 */
import { formatDate } from '../../utils/date.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertPeriodeBuka, createJurnal, cr, dr, findActive, resolveAkun } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { getPengaturanAkt } from './coa.js';

export const asetRouter = Router();
const KELOMPOK = ['TANAH', 'GEDUNG', 'ALAT_MEDIS', 'ALAT_NON_MEDIS', 'KENDARAAN', 'INVENTARIS', 'TAKBERWUJUD'];

/**
 * Jadwal penyusutan lengkap (fungsi murni). Nilai dalam SEN.
 * @returns {{ ke:number, tahun:number, bulan:number, nilai:number, akumulasi:number, nilai_buku:number }[]}
 */
export function jadwalPenyusutan({ harga_perolehan, nilai_residu = 0, umur_bulan, metode = 'GARIS_LURUS', tanggal_perolehan, kelompok }) {
  if (kelompok === 'TANAH' || !umur_bulan) return [];
  const harga = toSen(harga_perolehan);
  const residu = toSen(nilai_residu);
  const dasar = harga - residu;
  if (dasar <= 0) return [];
  const [y0, m0] = String(tanggal_perolehan).slice(0, 10).split('-').map(Number);
  const out = [];
  let akum = 0;
  const bulanan = Math.round(dasar / umur_bulan);
  for (let i = 1; i <= umur_bulan; i++) {
    const nb = harga - akum;
    let nilai;
    if (i === umur_bulan) nilai = nb - residu; // bulan terakhir: tepat sampai residu
    else if (metode === 'SALDO_MENURUN') nilai = Math.min(Math.round((nb * 2) / umur_bulan), nb - residu);
    else nilai = Math.min(bulanan, nb - residu);
    if (nilai < 0) nilai = 0;
    akum += nilai;
    const idx = m0 - 1 + (i - 1);
    out.push({ ke: i, tahun: y0 + Math.floor(idx / 12), bulan: (idx % 12) + 1, nilai, akumulasi: akum, nilai_buku: harga - akum });
  }
  return out;
}

const rowsToRupiah = (rows) => rows.map((r) => ({ ...r, nilai: fromSen(r.nilai), akumulasi: fromSen(r.akumulasi), nilai_buku: fromSen(r.nilai_buku) }));

asetRouter.get('/aset', requirePermission('aset.lihat', 'akuntansi.lihat'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.kelompok) {
    where.push('a.kelompok = ?');
    params.push(String(req.query.kelompok));
  }
  if (req.query.status) {
    where.push('a.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.q) {
    where.push('(a.kode LIKE ? OR a.nama LIKE ? OR a.no_seri LIKE ?)');
    params.push(likeParam(String(req.query.q)), likeParam(String(req.query.q)), likeParam(String(req.query.q)));
  }
  const rows = await query(
    `SELECT a.*, u.nama AS unit_nama,
            COALESCE((SELECT SUM(p.nilai) FROM aset_penyusutan p LEFT JOIN jurnal j ON j.id = p.jurnal_id
                       WHERE p.aset_id = a.id AND (p.jurnal_id IS NULL OR j.status = 'POSTED')), 0) AS akumulasi,
            (SELECT CONCAT(p.tahun, '-', LPAD(p.bulan, 2, '0')) FROM aset_penyusutan p LEFT JOIN jurnal j ON j.id = p.jurnal_id
              WHERE p.aset_id = a.id AND (p.jurnal_id IS NULL OR j.status = 'POSTED') ORDER BY p.tahun DESC, p.bulan DESC LIMIT 1) AS terakhir_disusutkan
       FROM aset_tetap a LEFT JOIN unit u ON u.id = a.unit_id WHERE ${where.join(' AND ')} ORDER BY a.kode LIMIT 2000`,
    params,
  );
  const out = rows.map((r) => ({ ...r, nilai_buku: fromSen(toSen(r.harga_perolehan) - toSen(r.akumulasi)) }));
  const total = out.reduce((a, r) => ({ harga: a.harga + toSen(r.harga_perolehan), akum: a.akum + toSen(r.akumulasi) }), { harga: 0, akum: 0 });
  return ok(res, out, { total_harga: fromSen(total.harga), total_akumulasi: fromSen(total.akum), total_nilai_buku: fromSen(total.harga - total.akum) });
});

asetRouter.get('/aset/penyusutan', requirePermission('aset.lihat', 'akuntansi.lihat'), async (req, res) => {
  const tahun = Number(req.query.tahun);
  const bulan = Number(req.query.bulan);
  if (!tahun || !bulan) throw BadRequest('Tahun & bulan wajib diisi');
  return ok(res, await hitungPenyusutanBulan(undefined, tahun, bulan));
});

asetRouter.get('/aset/:id', requirePermission('aset.lihat', 'akuntansi.lihat'), async (req, res) => {
  const a = await queryOne('SELECT a.*, u.nama AS unit_nama FROM aset_tetap a LEFT JOIN unit u ON u.id = a.unit_id WHERE a.id = ?', [paramId(req)]);
  if (!a) throw NotFound('Aset');
  const realisasi = await query(
    `SELECT p.*, j.no_jurnal, j.status AS jurnal_status FROM aset_penyusutan p LEFT JOIN jurnal j ON j.id = p.jurnal_id
      WHERE p.aset_id = ? ORDER BY p.tahun, p.bulan`,
    [a.id],
  );
  const posted = new Set(realisasi.filter((r) => !r.jurnal_id || r.jurnal_status === 'POSTED').map((r) => `${r.tahun}-${r.bulan}`));
  a.jadwal = rowsToRupiah(jadwalPenyusutan(a)).map((r) => ({ ...r, diposting: posted.has(`${r.tahun}-${r.bulan}`) }));
  a.realisasi = realisasi;
  return ok(res, a);
});

const asetSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9./-]{2,30}$/, 'Kode 2–30 karakter (huruf besar, angka, . / -)'),
  nama: zx.str(200),
  kelompok: z.enum(KELOMPOK),
  tanggal_perolehan: zx.date(),
  harga_perolehan: zx.num(z.number().positive('Harga perolehan harus > 0').max(999_999_999_999)),
  nilai_residu: zx.num(z.number().min(0)).default(0),
  umur_bulan: zx.num(z.number().int().min(0).max(600)).default(0),
  metode: z.enum(['GARIS_LURUS', 'SALDO_MENURUN']).default('GARIS_LURUS'),
  unit_id: zx.optId(),
  lokasi: zx.optStr(120),
  merk: zx.optStr(80),
  no_seri: zx.optStr(80),
  keterangan: zx.optStr(255),
  // Opsional: catat jurnal perolehan (Dr aset / Cr akun sumber: kas, bank, hutang, atau saldo awal ekuitas).
  akun_sumber_id: zx.optId(),
});

function validasiAset(b) {
  if (b.kelompok !== 'TANAH' && !b.umur_bulan) throw BadRequest('Umur manfaat wajib diisi (bulan) untuk aset selain tanah');
  if (toSen(b.nilai_residu) >= toSen(b.harga_perolehan)) throw BadRequest('Nilai residu harus lebih kecil dari harga perolehan');
}

asetRouter.post('/aset', requirePermission('aset.kelola'), validate({ body: asetSchema }), async (req, res) => {
  const b = req.body;
  validasiAset(b);
  const id = await transaction(async (conn) => {
    const r = await query(
      `INSERT INTO aset_tetap (kode, nama, kelompok, tanggal_perolehan, harga_perolehan, nilai_residu, umur_bulan, metode, unit_id, lokasi, merk, no_seri, keterangan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.kode, b.nama, b.kelompok, b.tanggal_perolehan, b.harga_perolehan, b.nilai_residu, b.kelompok === 'TANAH' ? 0 : b.umur_bulan, b.metode, b.unit_id ?? null, b.lokasi ?? null, b.merk ?? null, b.no_seri ?? null, b.keterangan ?? null, req.user.id],
      conn,
    );
    if (b.akun_sumber_id) {
      await assertPeriodeBuka(conn, b.tanggal_perolehan);
      const akunAset = await resolveAkun(conn, [`ASET.${b.kelompok}`]);
      const j = await createJurnal(conn, {
        tanggal: b.tanggal_perolehan,
        sumber: 'ASET_PEROLEHAN',
        refTipe: 'aset',
        refId: r.insertId,
        keterangan: `Perolehan aset ${b.kode} — ${b.nama}`,
        lines: [dr(akunAset, b.harga_perolehan, { unitId: b.unit_id ?? null }), cr(b.akun_sumber_id, b.harga_perolehan)],
        userId: req.user.id,
      });
      await query('UPDATE aset_tetap SET jurnal_perolehan_id = ? WHERE id = ?', [j.id, r.insertId], conn);
    }
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'aset_tetap', entitasId: id, data: b });
  return created(res, await queryOne('SELECT * FROM aset_tetap WHERE id = ?', [id]));
});

asetRouter.patch('/aset/:id', requirePermission('aset.kelola'), validate({ body: partialUpdate(asetSchema.omit({ akun_sumber_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const a = await queryOne('SELECT * FROM aset_tetap WHERE id = ?', [id]);
  if (!a) throw NotFound('Aset');
  const b = req.body;
  const finansial = ['kelompok', 'tanggal_perolehan', 'harga_perolehan', 'nilai_residu', 'umur_bulan', 'metode'];
  const sudah = (await queryOne('SELECT COUNT(*) AS n FROM aset_penyusutan WHERE aset_id = ?', [id])).n;
  const berubah = finansial.filter((k) => b[k] !== undefined && String(b[k]) !== String(a[k]));
  if (a.status !== 'AKTIF' && berubah.length) throw Conflict('Aset sudah dilepas — nilai & umur tidak bisa diubah');
  if (sudah && berubah.length) throw Conflict('Aset sudah disusutkan: nilai & umur tidak bisa diubah (gunakan pelepasan / jurnal koreksi)');
  // Jurnal perolehan sudah mencatat harga & kelompok (akun aset) → register tidak boleh berbeda.
  if (a.jurnal_perolehan_id && berubah.some((k) => ['kelompok', 'tanggal_perolehan', 'harga_perolehan'].includes(k))) {
    throw Conflict('Jurnal perolehan aset sudah dibuat: kelompok, tanggal & harga perolehan tidak bisa diubah (batalkan jurnal / koreksi)');
  }
  if (b.kelompok === 'TANAH') b.umur_bulan = 0;
  validasiAset({ ...a, ...b });
  const entries = Object.entries(b).filter(([, v]) => v !== undefined);
  if (entries.length) await query(`UPDATE aset_tetap SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'aset_tetap', entitasId: id, data: b });
  return ok(res, await queryOne('SELECT * FROM aset_tetap WHERE id = ?', [id]));
});

/** Hitung penyusutan semua aset aktif untuk satu bulan (tanpa menulis). */
async function hitungPenyusutanBulan(conn, tahun, bulan) {
  const akhirBulan = formatDate(new Date(tahun, bulan, 0));
  const aset = await query(
    `SELECT * FROM aset_tetap WHERE kelompok <> 'TANAH' AND umur_bulan > 0 AND tanggal_perolehan <= ?
       AND (status = 'AKTIF' OR (status = 'DILEPAS' AND tanggal_pelepasan > ?))`,
    [akhirBulan, akhirBulan],
    conn,
  );
  // Hanya penyusutan yang jurnalnya masih POSTED yang dianggap "sudah" (jurnal yang dibatalkan boleh diposting ulang).
  const sudah = new Set(
    (await query(
      `SELECT p.aset_id FROM aset_penyusutan p LEFT JOIN jurnal j ON j.id = p.jurnal_id
        WHERE p.tahun = ? AND p.bulan = ? AND (p.jurnal_id IS NULL OR j.status = 'POSTED')`,
      [tahun, bulan],
      conn,
    )).map((r) => r.aset_id),
  );
  const baris = [];
  for (const a of aset) {
    const j = jadwalPenyusutan(a).find((r) => r.tahun === tahun && r.bulan === bulan);
    if (!j || !j.nilai) continue;
    baris.push({ aset_id: a.id, kode: a.kode, nama: a.nama, kelompok: a.kelompok, unit_id: a.unit_id, ...j, sudah: sudah.has(a.id) });
  }
  const per = Object.values(
    baris.reduce((acc, r) => {
      acc[r.kelompok] ??= { kelompok: r.kelompok, nilai: 0, jumlah: 0 };
      acc[r.kelompok].nilai += r.nilai;
      acc[r.kelompok].jumlah += 1;
      return acc;
    }, {}),
  ).map((g) => ({ ...g, nilai: fromSen(g.nilai) }));
  return { tahun, bulan, baris: rowsToRupiah(baris), per_kelompok: per, total: fromSen(baris.reduce((a, r) => a + r.nilai, 0)), _sen: baris };
}

/**
 * Posting penyusutan satu bulan (idempoten per bulan: sumber PENYUSUTAN, ref periode = tahun*100+bulan).
 * Dipakai menu Aset (manual) & pekerja latar penyusutan otomatis (userId null). Lempar Conflict bila sudah diposting.
 */
export async function postingPenyusutan({ tahun, bulan, userId = null }) {
  const refId = tahun * 100 + bulan;
  return transaction(async (conn) => {
    const ada = await findActive(conn, 'PENYUSUTAN', 'periode', refId);
    if (ada) throw Conflict(`Penyusutan ${String(bulan).padStart(2, '0')}/${tahun} sudah diposting (${ada.no_jurnal}). Batalkan jurnalnya bila ingin mengulang.`);
    // Realisasi dari jurnal yang sudah dibatalkan dihapus agar bisa dicatat ulang (UNIQUE aset+bulan).
    await query(
      `DELETE p FROM aset_penyusutan p JOIN jurnal j ON j.id = p.jurnal_id
        WHERE p.tahun = ? AND p.bulan = ? AND j.status <> 'POSTED'`,
      [tahun, bulan],
      conn,
    );
    const h = await hitungPenyusutanBulan(conn, tahun, bulan);
    const baris = h._sen.filter((r) => !r.sudah);
    if (!baris.length) return { ...h, _sen: undefined, jurnal: null };
    const tanggal = formatDate(new Date(tahun, bulan, 0));
    await assertPeriodeBuka(conn, tanggal);
    const lines = [];
    for (const r of baris) {
      lines.push({ akunId: await resolveAkun(conn, [`BEBAN.PENYUSUTAN.${r.kelompok}`], r.unit_id ?? 0), debit: r.nilai, kredit: 0, unitId: r.unit_id ?? null });
      lines.push({ akunId: await resolveAkun(conn, [`AKUMULASI.${r.kelompok}`]), debit: 0, kredit: r.nilai });
    }
    const j = await createJurnal(conn, {
      tanggal,
      jenis: 'PENYESUAIAN',
      sumber: 'PENYUSUTAN',
      refTipe: 'periode',
      refId,
      keterangan: `Penyusutan aset tetap ${String(bulan).padStart(2, '0')}/${tahun}${userId ? '' : ' (otomatis)'}`,
      lines,
      userId,
    });
    for (const r of baris) {
      await query('INSERT INTO aset_penyusutan (aset_id, tahun, bulan, nilai, akumulasi, nilai_buku, jurnal_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [r.aset_id, tahun, bulan, fromSen(r.nilai), fromSen(r.akumulasi), fromSen(r.nilai_buku), j.id], conn);
    }
    return { ...h, _sen: undefined, jurnal: j };
  });
}

/**
 * Pekerja latar (akuntansi/module.js): bila Pengaturan → Aset "penyusutan otomatis" aktif, posting penyusutan
 * BULAN LALU sekali (mulai tanggal hari_posting bulan berjalan). Dilewati bila sudah diposting, tidak ada aset, atau periode tutup.
 */
export async function penyusutanOtomatis(hariIni = new Date()) {
  const set = await getPengaturanAkt('aset');
  if (!set.penyusutan_otomatis) return { dilewati: 'nonaktif' };
  // Beri waktu bagian aset mencatat perolehan/pelepasan bulan lalu (hari_posting, bawaan tgl 1).
  if (hariIni.getDate() < Number(set.hari_posting || 1)) return { dilewati: 'belum waktunya' };
  const lalu = new Date(hariIni.getFullYear(), hariIni.getMonth() - 1, 1);
  const tahun = lalu.getFullYear();
  const bulan = lalu.getMonth() + 1;
  const ada = await findActive(undefined, 'PENYUSUTAN', 'periode', tahun * 100 + bulan);
  if (ada) return { dilewati: 'sudah', jurnal: ada.no_jurnal };
  try {
    const h = await postingPenyusutan({ tahun, bulan, userId: null });
    return { tahun, bulan, total: h.total, jurnal: h.jurnal?.no_jurnal ?? null };
  } catch (err) {
    // Periode tutup / pemetaan akun kosong → catat, jangan berulang-ulang melempar (pekerja mencatat galat).
    if (err?.status === 409 || err?.status === 422) return { dilewati: err.message };
    throw err;
  }
}

asetRouter.post('/aset/penyusutan', requirePermission('aset.kelola'), validate({ body: z.object({ tahun: zx.num(z.number().int().min(2000).max(2100)), bulan: zx.num(z.number().int().min(1).max(12)) }) }), async (req, res) => {
  const { tahun, bulan } = req.body;
  const hasil = await postingPenyusutan({ tahun, bulan, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'penyusutan', entitasId: tahun * 100 + bulan, data: { total: hasil.total } });
  return ok(res, hasil);
});

const lepasSchema = z.object({
  tanggal: zx.date(),
  nilai_pelepasan: zx.num(z.number().min(0)).default(0),
  akun_penerimaan_id: zx.optId(),
  keterangan: zx.optStr(255),
});

asetRouter.post('/aset/:id/lepas', requirePermission('aset.kelola'), validate({ body: lepasSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  if (b.nilai_pelepasan > 0 && !b.akun_penerimaan_id) throw BadRequest('Pilih akun kas/bank/piutang penerimaan hasil pelepasan');
  const hasil = await transaction(async (conn) => {
    const a = await queryOne('SELECT * FROM aset_tetap WHERE id = ? FOR UPDATE', [id], conn);
    if (!a) throw NotFound('Aset');
    if (a.status !== 'AKTIF') throw Conflict('Aset sudah dilepas');
    if (b.tanggal < String(a.tanggal_perolehan)) throw BadRequest('Tanggal pelepasan sebelum tanggal perolehan');
    await assertPeriodeBuka(conn, b.tanggal);
    const akum = toSen(
      (await queryOne(
        // Akumulasi = JUMLAH penyusutan yang benar-benar dijurnal (bukan MAX(akumulasi) jadwal):
        // bila ada bulan yang dilewati, akumulasi jadwal > yang tercatat di buku besar sehingga
        // pelepasan mendebit akun akumulasi melebihi saldonya (akumulasi aset itu jadi minus).
        `SELECT COALESCE(SUM(p.nilai), 0) AS a FROM aset_penyusutan p LEFT JOIN jurnal j ON j.id = p.jurnal_id
          WHERE p.aset_id = ? AND (p.jurnal_id IS NULL OR j.status = 'POSTED')`,
        [id],
        conn,
      )).a,
    );
    const harga = toSen(a.harga_perolehan);
    const hasilJual = toSen(b.nilai_pelepasan);
    const nilaiBuku = harga - akum;
    const labaRugi = hasilJual - nilaiBuku;
    const lines = [{ akunId: await resolveAkun(conn, [`ASET.${a.kelompok}`]), debit: 0, kredit: harga, unitId: a.unit_id }];
    if (akum) lines.push({ akunId: await resolveAkun(conn, [`AKUMULASI.${a.kelompok}`]), debit: akum, kredit: 0 });
    if (hasilJual) lines.push({ akunId: b.akun_penerimaan_id, debit: hasilJual, kredit: 0 });
    if (labaRugi > 0) lines.push({ akunId: await resolveAkun(conn, ['ASET.LABA_PELEPASAN']), debit: 0, kredit: labaRugi });
    if (labaRugi < 0) lines.push({ akunId: await resolveAkun(conn, ['ASET.RUGI_PELEPASAN']), debit: -labaRugi, kredit: 0 });
    const j = await createJurnal(conn, { tanggal: b.tanggal, sumber: 'ASET_PELEPASAN', refTipe: 'aset', refId: id, keterangan: `Pelepasan aset ${a.kode} — ${a.nama}${b.keterangan ? ` (${b.keterangan})` : ''}`, lines, userId: req.user.id });
    await query("UPDATE aset_tetap SET status = 'DILEPAS', tanggal_pelepasan = ?, nilai_pelepasan = ?, jurnal_pelepasan_id = ? WHERE id = ?", [b.tanggal, b.nilai_pelepasan, j.id, id], conn);
    return { jurnal: j, nilai_buku: fromSen(nilaiBuku), laba_rugi: fromSen(labaRugi) };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'aset_tetap', entitasId: id, data: { pelepasan: b, ...hasil } });
  return ok(res, hasil);
});
