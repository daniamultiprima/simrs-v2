/**
 * REGISTER GIRO / CEK — metode "dibukukan saat cair".
 *
 *   GET  /akuntansi/giro                 daftar (arah, status, siap cair, q)
 *   GET  /akuntansi/giro/:id             detail + alokasi
 *   POST /akuntansi/giro                 daftarkan warkat + alokasi (utang untuk KELUAR, piutang untuk MASUK).
 *                                        Alokasi DICADANGKAN: tidak bisa dibayar/diterima lewat jalur lain.
 *                                        KELUAR melewati persetujuan nilai BAYAR_HUTANG (komitmen pembayaran).
 *   POST /akuntansi/giro/:id/cair        warkat cair (kliring berhasil) → baru dijurnal:
 *                                          KELUAR → pembayaran utang kolektif (Dr utang / Cr bank)
 *                                          MASUK  → penerimaan piutang (Dr bank / Cr piutang)
 *   POST /akuntansi/giro/:id/tolak       ditolak bank / kosong → cadangan dilepas, tanpa jurnal
 *   POST /akuntansi/giro/:id/batal       ditarik / salah catat sebelum cair → cadangan dilepas, tanpa jurnal
 *
 * Pembatalan SETELAH cair dilakukan lewat pembatalan pembayaran utang (kartu utang) atau pembatalan jurnal penerimaan
 * piutang; status giro otomatis menjadi BATAL (giro.core.js → tandaiGiroJurnalBatal).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { mintaPersetujuanBila } from '../persetujuan/persetujuan.core.js';
import { toSen, fromSen } from './money.js';
import { cadanganGiro } from './giro.core.js';
import { bayarHutangKolektif, kunciUtangAlokasi } from './hutang-lanjut.js';
import { terimaPiutang } from './piutang.js';
import { formatDate } from '../../utils/date.js';

export const giroRouter = Router();

const IZIN_ARAH = { KELUAR: 'hutang.kelola', MASUK: 'piutang.kelola' };
const rupiah = (sen) => `Rp ${fromSen(sen).toLocaleString('id-ID')}`;
const tgl = (v) => (v instanceof Date ? formatDate(v) : String(v ?? '').slice(0, 10));

function pastikanIzin(user, arah) {
  if (!hasPermission(user.izin, IZIN_ARAH[arah])) throw Forbidden(`Giro ${arah.toLowerCase()} memerlukan izin ${IZIN_ARAH[arah]}`);
}

/** Validasi & kunci piutang yang dialokasikan ke giro MASUK (aturan sama dengan penerimaan piutang). */
async function kunciPiutangAlokasi(conn, alokasi, { kecualiGiroId = null } = {}) {
  const ids = alokasi.map((a) => Number(a.ref_id));
  if (new Set(ids).size !== ids.length) throw BadRequest('Satu piutang hanya boleh muncul sekali dalam alokasi');
  const rows = await query('SELECT * FROM piutang WHERE id IN (?) ORDER BY id FOR UPDATE', [ids], conn);
  const pjIds = [...new Set(rows.map((r) => r.penjamin_id).filter(Boolean))];
  const bpjs = new Set(pjIds.length ? (await query("SELECT id FROM penjamin WHERE id IN (?) AND jenis = 'BPJS'", [pjIds], conn)).map((r) => Number(r.id)) : []);
  const cad = await cadanganGiro(conn, 'piutang', ids, { kecualiGiroId });
  let total = 0;
  for (const a of alokasi) {
    const p = rows.find((r) => Number(r.id) === Number(a.ref_id));
    if (!p) throw NotFound(`Piutang #${a.ref_id}`);
    if (p.status !== 'TERBUKA') throw Conflict(`Piutang #${p.id} tidak terbuka`);
    if (p.porsi === 'PASIEN' && p.tagihan_id) throw Conflict(`Piutang #${p.id} adalah porsi pasien — terima pembayarannya melalui menu Kasir`);
    if (p.status_klaim || bpjs.has(Number(p.penjamin_id))) throw Conflict(`Piutang #${p.id} adalah piutang klaim BPJS — catat pelunasannya melalui menu Klaim`);
    const sen = toSen(a.jumlah);
    const giro = cad.get(Number(p.id)) ?? 0;
    const maks = toSen(p.sisa) - giro;
    if (sen > maks) throw Conflict(`Alokasi piutang #${p.id} melebihi sisa ${rupiah(Math.max(0, maks))}${giro ? ` (${rupiah(giro)} sudah dalam giro lain)` : ''}`);
    total += sen;
  }
  return { total };
}

/**
 * b: { arah, jenis, no_warkat, bank, tanggal, jatuh_tempo, nominal, pihak?, rekening_id, keterangan?, alokasi: [{ ref_id, jumlah }] }
 */
export async function daftarGiro(conn, b, userId, { kecuali = false } = {}) {
  if (b.jatuh_tempo < b.tanggal) throw BadRequest('Tanggal efektif (jatuh tempo) tidak boleh sebelum tanggal warkat');
  const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_id], conn);
  if (!rek) throw NotFound('Rekening');
  if (rek.jenis !== 'BANK') throw BadRequest('Giro/cek dikliringkan lewat rekening BANK — pilih rekening bank');
  const dup = await queryOne(
    "SELECT no_registrasi FROM giro WHERE arah = ? AND no_warkat = ? AND bank = ? AND status IN ('TERDAFTAR','CAIR') LIMIT 1",
    [b.arah, b.no_warkat, b.bank],
    conn,
  );
  if (dup) throw Conflict(`Warkat ${b.no_warkat} (${b.bank}) sudah terdaftar sebagai ${dup.no_registrasi}`);
  const nominal = toSen(b.nominal);
  let pihak = b.pihak ? String(b.pihak).trim() : '';
  let total;
  if (b.arah === 'KELUAR') {
    const r = await kunciUtangAlokasi(conn, b.alokasi.map((a) => ({ hutang_id: a.ref_id, jumlah: a.jumlah })));
    total = r.total;
    pihak = r.pemasok;
  } else {
    if (!pihak) throw BadRequest('Nama pembayar (penjamin / perusahaan) wajib diisi');
    total = (await kunciPiutangAlokasi(conn, b.alokasi)).total;
  }
  if (total !== nominal) throw BadRequest(`Total alokasi ${rupiah(total)} harus sama dengan nominal warkat ${rupiah(nominal)}`);
  if (b.arah === 'KELUAR') {
    const p = await mintaPersetujuanBila(conn, {
      jenis: 'BAYAR_HUTANG',
      nominal: b.nominal,
      refTipe: 'giro',
      refId: null,
      ringkasan: `Terbitkan ${b.jenis.toLowerCase()} ${b.no_warkat} ke ${pihak} (jatuh tempo ${b.jatuh_tempo})`,
      data: { ...b, tipe: 'GIRO_KELUAR' },
      userId,
      kecuali,
    });
    if (p) return p;
  }
  const no = await nextDailyNo(conn, 'GR', new Date(`${b.tanggal}T00:00:00`));
  const ins = await query(
    `INSERT INTO giro (no_registrasi, arah, jenis, no_warkat, bank, tanggal, jatuh_tempo, nominal, pihak, rekening_id, keterangan, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [no, b.arah, b.jenis, b.no_warkat, b.bank, b.tanggal, b.jatuh_tempo, b.nominal, pihak.slice(0, 150), rek.id, b.keterangan ?? null, userId],
    conn,
  );
  const refTipe = b.arah === 'KELUAR' ? 'hutang' : 'piutang';
  for (const a of b.alokasi) {
    await query('INSERT INTO giro_alokasi (giro_id, ref_tipe, ref_id, jumlah) VALUES (?, ?, ?, ?)', [ins.insertId, refTipe, a.ref_id, a.jumlah], conn);
  }
  return { id: ins.insertId, no_registrasi: no, pihak, nominal: Number(b.nominal) };
}

export async function cairkanGiro(conn, id, b, userId) {
  const g = await queryOne('SELECT * FROM giro WHERE id = ? FOR UPDATE', [id], conn);
  if (!g) throw NotFound('Giro/cek');
  if (g.status !== 'TERDAFTAR') throw Conflict(`Giro ${g.no_registrasi} berstatus ${g.status}`);
  if (b.tanggal < tgl(g.jatuh_tempo)) throw BadRequest(`Warkat baru efektif ${tgl(g.jatuh_tempo)} — tanggal cair tidak boleh sebelumnya`);
  const alokasi = await query('SELECT * FROM giro_alokasi WHERE giro_id = ? ORDER BY id', [g.id], conn);
  const referensi = `${g.jenis === 'CEK' ? 'Cek' : 'Giro'} ${g.no_warkat}`.slice(0, 80);
  let jurnal;
  let hasil;
  if (g.arah === 'KELUAR') {
    hasil = await bayarHutangKolektif(
      conn,
      {
        tanggal: b.tanggal,
        rekening_id: g.rekening_id,
        referensi,
        keterangan: `Pencairan ${referensi} (${g.no_registrasi}) — ${g.pihak}`.slice(0, 255),
        alokasi: alokasi.map((a) => ({ hutang_id: Number(a.ref_id), jumlah: Number(a.jumlah) })),
      },
      userId,
      { kecuali: true, giroId: g.id },
    );
    jurnal = hasil.jurnal;
  } else {
    hasil = await terimaPiutang(
      conn,
      {
        tanggal: b.tanggal,
        rekening_id: g.rekening_id,
        referensi,
        keterangan: `Pencairan ${referensi} (${g.no_registrasi}) dari ${g.pihak}`.slice(0, 200),
        alokasi: alokasi.map((a) => ({ piutang_id: Number(a.ref_id), jumlah: Number(a.jumlah) })),
      },
      userId,
      { giroId: g.id },
    );
    jurnal = hasil.jurnal;
  }
  await query("UPDATE giro SET status = 'CAIR', tanggal_cair = ?, jurnal_id = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?", [b.tanggal, jurnal.id, userId, g.id], conn);
  return { id: g.id, no_registrasi: g.no_registrasi, status: 'CAIR', jurnal, no_bukti: hasil.no_bukti ?? null };
}

async function lepasGiro(conn, id, status, alasan, userId) {
  const g = await queryOne('SELECT * FROM giro WHERE id = ? FOR UPDATE', [id], conn);
  if (!g) throw NotFound('Giro/cek');
  if (g.status !== 'TERDAFTAR') {
    throw Conflict(
      g.status === 'CAIR'
        ? `Giro ${g.no_registrasi} sudah cair & dijurnal — batalkan pembayaran/penerimaannya (giro otomatis ikut batal)`
        : `Giro ${g.no_registrasi} berstatus ${g.status}`,
    );
  }
  await query('UPDATE giro SET status = ?, alasan = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?', [status, String(alasan).slice(0, 255), userId, g.id], conn);
  return { id: g.id, no_registrasi: g.no_registrasi, status, arah: g.arah };
}

giroRouter.get('/giro', requirePermission('hutang.lihat', 'piutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { jatuh_tempo: 'g.jatuh_tempo', tanggal: 'g.tanggal', nominal: 'g.nominal' }, defaultSort: 'g.jatuh_tempo', defaultDir: 'ASC' });
  const where = ['1=1'];
  const params = [];
  if (['MASUK', 'KELUAR'].includes(String(req.query.arah))) {
    where.push('g.arah = ?');
    params.push(String(req.query.arah));
  }
  const status = String(req.query.status ?? 'TERDAFTAR');
  if (status !== 'SEMUA') {
    where.push('g.status = ?');
    params.push(status);
  }
  if (req.query.siap === '1') where.push("g.status = 'TERDAFTAR' AND g.jatuh_tempo <= CURDATE()");
  if (paging.search) {
    where.push('(g.no_warkat LIKE ? OR g.no_registrasi LIKE ? OR g.pihak LIKE ? OR g.bank LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, sum] = await Promise.all([
    query(
      `SELECT g.*, r.nama AS rekening_nama, j.no_jurnal, DATEDIFF(g.jatuh_tempo, CURDATE()) AS hari_lagi
         FROM giro g JOIN rekening_kas r ON r.id = g.rekening_id LEFT JOIN jurnal j ON j.id = g.jurnal_id ${w} ${paging.orderSql}, g.id LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM giro g ${w}`, params),
    queryOne(
      `SELECT COALESCE(SUM(IF(g.arah = 'MASUK' AND g.status = 'TERDAFTAR', g.nominal, 0)), 0) AS masuk,
              COALESCE(SUM(IF(g.arah = 'KELUAR' AND g.status = 'TERDAFTAR', g.nominal, 0)), 0) AS keluar FROM giro g ${w}`,
      params,
    ),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), terdaftar_masuk: Number(sum.masuk), terdaftar_keluar: Number(sum.keluar) });
});

giroRouter.get('/giro/:id', requirePermission('hutang.lihat', 'piutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const g = await queryOne(
    `SELECT g.*, r.nama AS rekening_nama, r.nama_bank AS rekening_bank, r.no_rekening, j.no_jurnal, j.status AS jurnal_status,
            uc.nama AS dibuat_nama, ud.nama AS diputus_nama
       FROM giro g JOIN rekening_kas r ON r.id = g.rekening_id LEFT JOIN jurnal j ON j.id = g.jurnal_id
       LEFT JOIN pengguna uc ON uc.id = g.created_by LEFT JOIN pengguna ud ON ud.id = g.diputus_oleh WHERE g.id = ?`,
    [paramId(req)],
  );
  if (!g) throw NotFound('Giro/cek');
  g.alokasi = await query(
    `SELECT ga.*, COALESCE(h.no_hutang, CONCAT('PI-', p.id)) AS no_ref, COALESCE(h.no_faktur, t.no_tagihan) AS dokumen,
            COALESCE(h.sisa, p.sisa) AS sisa, COALESCE(h.status, p.status) AS ref_status, COALESCE(ps.nama, pj.nama) AS nama
       FROM giro_alokasi ga
       LEFT JOIN hutang h ON ga.ref_tipe = 'hutang' AND h.id = ga.ref_id
       LEFT JOIN piutang p ON ga.ref_tipe = 'piutang' AND p.id = ga.ref_id
       LEFT JOIN tagihan t ON t.id = p.tagihan_id LEFT JOIN pasien ps ON ps.id = p.pasien_id LEFT JOIN penjamin pj ON pj.id = p.penjamin_id
      WHERE ga.giro_id = ? ORDER BY ga.id`,
    [g.id],
  );
  g.pembayaran_id = g.arah === 'KELUAR' && g.jurnal_id ? (await queryOne('SELECT MIN(id) AS id FROM hutang_pembayaran WHERE jurnal_id = ?', [g.jurnal_id]))?.id ?? null : null;
  return ok(res, g);
});

const giroSchema = z
  .object({
    arah: z.enum(['MASUK', 'KELUAR']),
    jenis: z.enum(['GIRO', 'CEK']).default('GIRO'),
    no_warkat: zx.str(40, 'Nomor warkat wajib diisi'),
    bank: zx.str(80, 'Bank penerbit wajib diisi'),
    tanggal: zx.date(),
    jatuh_tempo: zx.date(),
    nominal: zx.num(z.number().positive('Nominal harus > 0').max(999_999_999_999)),
    pihak: zx.optStr(150),
    rekening_id: zx.id('Rekening bank wajib dipilih'),
    keterangan: zx.optStr(255),
    alokasi: z.array(z.object({ ref_id: zx.id(), jumlah: zx.num(z.number().positive('Jumlah harus > 0')) }).strict()).min(1, 'Alokasikan ke minimal satu utang/piutang').max(200),
  })
  .strict();

giroRouter.post('/giro', requirePermission('hutang.kelola', 'piutang.kelola'), validate({ body: giroSchema }), async (req, res) => {
  const b = req.body;
  pastikanIzin(req.user, b.arah);
  const hasil = await transaction((conn) => daftarGiro(conn, b, req.user.id));
  if (hasil.menunggu_persetujuan) {
    await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: hasil.pengajuan_id, data: { jenis: 'BAYAR_HUTANG', tipe: 'GIRO_KELUAR', ...b } });
    return res.status(202).json({ success: true, data: hasil });
  }
  await audit(req, { aksi: 'CREATE', entitas: 'giro', entitasId: hasil.id, data: b });
  return created(res, hasil);
});

async function arahGiro(id) {
  const g = await queryOne('SELECT arah FROM giro WHERE id = ?', [id]);
  if (!g) throw NotFound('Giro/cek');
  return g.arah;
}

giroRouter.post('/giro/:id/cair', requirePermission('hutang.kelola', 'piutang.kelola'), validate({ body: z.object({ tanggal: zx.date() }).strict() }), async (req, res) => {
  const id = paramId(req);
  pastikanIzin(req.user, await arahGiro(id));
  const hasil = await transaction((conn) => cairkanGiro(conn, id, req.body, req.user.id));
  await audit(req, { aksi: 'UPDATE', entitas: 'giro', entitasId: id, data: { status: 'CAIR', ...req.body } });
  return ok(res, hasil);
});

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict();
for (const [aksi, status] of [['tolak', 'DITOLAK'], ['batal', 'BATAL']]) {
  giroRouter.post(`/giro/:id/${aksi}`, requirePermission('hutang.kelola', 'piutang.kelola'), validate({ body: alasanSchema }), async (req, res) => {
    const id = paramId(req);
    pastikanIzin(req.user, await arahGiro(id));
    const hasil = await transaction((conn) => lepasGiro(conn, id, status, req.body.alasan, req.user.id));
    await audit(req, { aksi: 'UPDATE', entitas: 'giro', entitasId: id, data: { status, ...req.body } });
    return ok(res, hasil);
  });
}
