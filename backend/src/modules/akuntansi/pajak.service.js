/**
 * LAYANAN PAJAK (N2-08) — pengaturan pemotong, lawan transaksi (NPWP/NIK/NITKU), objek pajak,
 * bukti potong BP21/BPPU, data BPMP & BPA1 dari slip gaji, rekap per masa, dan ekspor impor Coretax.
 *
 * Bukti potong BP21/BPPU dibuat oleh transaksi sumber di DALAM transaksi DB yang sama dengan jurnalnya
 * (buatBuktiPotong(conn, …)) — tidak pernah ada bukti potong tanpa jurnal utang PPh, dan sebaliknya.
 * BPMP (bulanan pegawai tetap, metode TER) & BPA1 (tahunan, masa pajak terakhir) disusun langsung dari
 * slip gaji periode yang sudah DISETUJUI/DIKUNCI sehingga selalu sama dengan jurnal gaji.
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { likeParam, pageMeta, parsePaging } from '../../core/http.js';
import { kolomA1, normalisasiNitku, normalisasiTin, PTKP_VALID } from './pajak.calc.js';
import { cekNpwp, validNitku } from '../../core/standar/index.js';

export const PAJAK_DEFAULT = {
  npwp_pemotong: '',
  nitku_pemotong: '',
  nama_pemotong: '',
  pph21_bp_kode: '21-100-07',
  pph21_bp_deemed: 50,
};

export async function getPengaturanPajak(conn) {
  const row = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'pajak'", [], conn);
  return { ...PAJAK_DEFAULT, ...(row?.nilai ?? {}) };
}

/** Identitas pemotong untuk XML (lempar 422 bila belum diatur). */
export async function pemotong(conn) {
  const p = await getPengaturanPajak(conn);
  const tin = normalisasiTin(p.npwp_pemotong);
  const nitku = normalisasiNitku(p.nitku_pemotong, tin);
  if (!tin || !nitku) throw new AppError(422, 'PAJAK_BELUM_DIATUR', 'NPWP & NITKU pemotong (RS) belum diatur. Isi di Akuntansi → Pajak & e-Bupot → Pengaturan.');
  return { tin, nitku, nama: p.nama_pemotong || '' };
}

// ---------------------------------------------------------------------------
// Lawan transaksi
// ---------------------------------------------------------------------------
const SELECT_LAWAN = `SELECT l.*, n.nama AS nakes_nama, n.kode AS nakes_kode, pm.nama AS pemasok_nama
  FROM pajak_lawan l LEFT JOIN nakes n ON n.id = l.nakes_id LEFT JOIN pemasok pm ON pm.id = l.pemasok_id`;

/** Kelengkapan identitas untuk bukti potong. */
export function cekIdentitas(l) {
  const tin = normalisasiTin(l?.npwp);
  const nitku = normalisasiNitku(l?.nitku, tin);
  const masalah = [];
  if (!tin) masalah.push('NPWP/NIK 16 digit belum diisi');
  if (tin && !nitku) masalah.push('NITKU harus 22 digit dan diawali NPWP 16 digit');
  if (l?.jenis === 'ORANG_PRIBADI' && l?.ptkp && !PTKP_VALID.includes(l.ptkp)) masalah.push('Status PTKP tidak valid');
  return { tin, nitku, lengkap: masalah.length === 0, masalah };
}

export async function getLawan(id, conn) {
  const l = await queryOne(`${SELECT_LAWAN} WHERE l.id = ?`, [id], conn);
  if (!l) throw NotFound('Lawan transaksi pajak');
  return { ...l, identitas: cekIdentitas(l) };
}

export async function daftarLawan(q = {}) {
  const where = ['1=1'];
  const params = [];
  if (q.jenis && ['ORANG_PRIBADI', 'BADAN'].includes(String(q.jenis))) {
    where.push('l.jenis = ?');
    params.push(String(q.jenis));
  }
  if (q.aktif !== 'semua') where.push('l.aktif = 1');
  if (q.q) {
    where.push('(l.nama LIKE ? OR l.npwp LIKE ?)');
    params.push(likeParam(String(q.q)), likeParam(String(q.q)));
  }
  const rows = await query(`${SELECT_LAWAN} WHERE ${where.join(' AND ')} ORDER BY l.nama LIMIT 500`, params);
  return rows.map((l) => ({ ...l, identitas: cekIdentitas(l) }));
}

/** Validasi & normalisasi isian lawan (dipanggil rute). */
export async function normalisasiLawan(b, conn, kecualiId = 0) {
  const out = { ...b };
  if (b.npwp !== undefined) {
    if (b.npwp === null || b.npwp === '') out.npwp = null;
    else {
      out.npwp = normalisasiTin(b.npwp);
      if (!out.npwp) {
        const pesan = cekNpwp(b.npwp) ?? 'NPWP tidak valid';
        throw new AppError(422, 'VALIDATION_ERROR', pesan, { npwp: pesan });
      }
    }
  }
  if (b.nitku !== undefined) {
    if (b.nitku === null || b.nitku === '') out.nitku = null;
    else {
      const d = String(b.nitku).replace(/\D/g, '');
      if (d.length !== 22) throw new AppError(422, 'VALIDATION_ERROR', 'NITKU harus 22 digit', { nitku: 'NITKU harus 22 digit angka' });
      if (!validNitku(d)) throw new AppError(422, 'VALIDATION_ERROR', 'NITKU tidak valid (16 digit pertama harus NPWP yang valid)', { nitku: '16 digit pertama NITKU harus NPWP 16 digit yang valid' });
      out.nitku = d;
    }
  }
  // NITKU = NPWP 16 + 6 digit → 16 digit pertama wajib sama dengan NPWP lawan (nilai lama dipakai saat PATCH sebagian).
  if (b.npwp !== undefined || b.nitku !== undefined) {
    let { npwp, nitku } = out;
    if ((npwp === undefined || nitku === undefined) && kecualiId) {
      const lama = await queryOne('SELECT npwp, nitku FROM pajak_lawan WHERE id = ?', [kecualiId], conn);
      if (npwp === undefined) npwp = normalisasiTin(lama?.npwp);
      if (nitku === undefined) nitku = lama?.nitku ?? null;
    }
    if (nitku && npwp && String(nitku).slice(0, 16) !== npwp) {
      throw new AppError(422, 'VALIDATION_ERROR', 'NITKU harus diawali NPWP 16 digit lawan transaksi', { nitku: `16 digit pertama NITKU harus ${npwp}` });
    }
    if (nitku && !npwp && b.nitku) throw new AppError(422, 'VALIDATION_ERROR', 'Isi NPWP sebelum NITKU', { npwp: 'NPWP wajib diisi bila NITKU diisi' });
  }
  if (out.nakes_id) {
    if (!(await queryOne('SELECT id FROM nakes WHERE id = ? AND deleted_at IS NULL', [out.nakes_id], conn))) throw new AppError(422, 'VALIDATION_ERROR', 'Nakes tidak ditemukan', { nakes_id: 'Nakes tidak ditemukan' });
    const ada = await queryOne('SELECT nama FROM pajak_lawan WHERE nakes_id = ? AND id <> ?', [out.nakes_id, kecualiId], conn);
    if (ada) throw new AppError(409, 'DUPLICATE', `Nakes ini sudah tertaut ke lawan "${ada.nama}"`, { nakes_id: 'Sudah tertaut ke lawan lain' });
  }
  if (out.pemasok_id) {
    if (!(await queryOne('SELECT id FROM pemasok WHERE id = ? AND deleted_at IS NULL', [out.pemasok_id], conn))) throw new AppError(422, 'VALIDATION_ERROR', 'Pemasok tidak ditemukan', { pemasok_id: 'Pemasok tidak ditemukan' });
    const ada = await queryOne('SELECT nama FROM pajak_lawan WHERE pemasok_id = ? AND id <> ?', [out.pemasok_id, kecualiId], conn);
    if (ada) throw new AppError(409, 'DUPLICATE', `Pemasok ini sudah tertaut ke lawan "${ada.nama}"`, { pemasok_id: 'Sudah tertaut ke lawan lain' });
  }
  return out;
}

/**
 * Lawan untuk dokter mitra: tertaut nakes_id; bila belum ada dibuat otomatis dari data nakes
 * (NIK nakes = NPWP orang pribadi). Mengembalikan baris lawan (dengan identitas).
 */
export async function lawanUntukNakes(conn, nakesId, userId) {
  const ada = await queryOne(`${SELECT_LAWAN} WHERE l.nakes_id = ?`, [nakesId], conn);
  if (ada) return { ...ada, identitas: cekIdentitas(ada) };
  const n = await queryOne(
    `SELECT id, nik, TRIM(CONCAT_WS(' ', NULLIF(gelar_depan,''), CONCAT(nama, IF(gelar_belakang IS NULL OR gelar_belakang = '', '', CONCAT(', ', gelar_belakang))))) AS nama
       FROM nakes WHERE id = ?`,
    [nakesId],
    conn,
  );
  if (!n) throw NotFound(`Nakes #${nakesId}`);
  const r = await query("INSERT INTO pajak_lawan (jenis, nama, npwp, nakes_id, catatan, created_by) VALUES ('ORANG_PRIBADI', ?, ?, ?, 'Dibuat otomatis dari data nakes (dokter mitra)', ?)", [
    String(n.nama).slice(0, 150), normalisasiTin(n.nik), nakesId, userId ?? null,
  ], conn);
  return getLawan(r.insertId, conn);
}

// ---------------------------------------------------------------------------
// Objek pajak
// ---------------------------------------------------------------------------
export async function getObjek(conn, kode, { jenis, bukti } = {}) {
  const o = await queryOne('SELECT * FROM pajak_objek WHERE kode = ?', [kode], conn);
  if (!o || !o.aktif) throw new AppError(422, 'VALIDATION_ERROR', `Kode objek pajak ${kode} tidak ditemukan / tidak aktif`, { kode_objek: 'Kode objek pajak tidak dikenal' });
  if (jenis && o.jenis !== jenis) throw new AppError(422, 'VALIDATION_ERROR', `Kode objek ${kode} bukan objek ${jenis}`, { kode_objek: `Pilih objek ${jenis}` });
  if (bukti && o.bukti !== bukti) throw new AppError(422, 'VALIDATION_ERROR', `Kode objek ${kode} bukan untuk ${bukti}`, { kode_objek: `Pilih objek ${bukti}` });
  return { ...o, tarif: o.tarif == null ? null : Number(o.tarif), deemed: Number(o.deemed) };
}

// ---------------------------------------------------------------------------
// Bukti potong
// ---------------------------------------------------------------------------
/**
 * Buat bukti potong (WAJIB di dalam transaksi sumber).
 * @param {*} conn
 * @param {{ jenis:'BP21'|'BPPU', lawan:object, objek:object, bruto:number, deemed:number, dpp:number, tarif:number, pph:number,
 *           dokumenJenis?:string, dokumenNo:string, dokumenTanggal:string, tanggalPotong:string, sumber:string,
 *           refTipe?:string|null, refId?:number|null, jurnalId?:number|null, userId?:number|null }} b
 */
export async function buatBuktiPotong(conn, b) {
  const idt = cekIdentitas(b.lawan);
  if (!idt.lengkap) {
    throw new AppError(422, 'IDENTITAS_PAJAK', `Identitas pajak ${b.lawan.nama} belum lengkap: ${idt.masalah.join(', ')}. Lengkapi di Akuntansi → Pajak & e-Bupot → Lawan transaksi.`);
  }
  const [th, bl] = String(b.tanggalPotong).slice(0, 7).split('-').map(Number);
  const no = await nextDailyNo(conn, 'BPT', new Date(`${String(b.tanggalPotong).slice(0, 10)}T00:00:00`));
  try {
    const r = await query(
      `INSERT INTO bukti_potong (no_bukti, jenis, masa_tahun, masa_bulan, lawan_id, counterpart_tin, counterpart_nitku, nama, ptkp, kode_objek,
                                 bruto, deemed, dpp, tarif, pph, dokumen_jenis, dokumen_no, dokumen_tanggal, tanggal_potong, sumber, ref_tipe, ref_id, jurnal_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.jenis, th, bl, b.lawan.id, idt.tin, idt.nitku, String(b.lawan.nama).slice(0, 150), b.jenis === 'BP21' ? b.lawan.ptkp || 'TK/0' : null, b.objek.kode,
        b.bruto, b.deemed, b.dpp, b.tarif, b.pph, b.dokumenJenis ?? (b.jenis === 'BP21' ? 'PaymentProof' : 'CommercialInvoice'), String(b.dokumenNo).slice(0, 60),
        String(b.dokumenTanggal).slice(0, 10), String(b.tanggalPotong).slice(0, 10), b.sumber, b.refTipe ?? null, b.refId ?? null, b.jurnalId ?? null, b.userId ?? null],
      conn,
    );
    return { id: r.insertId, no_bukti: no };
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' && /uq_bupot_ref_aktif/.test(err.sqlMessage ?? '')) throw Conflict('Bukti potong untuk transaksi ini sudah ada');
    throw err;
  }
}

export async function batalkanBuktiPotong(conn, id, alasan) {
  const r = await query("UPDATE bukti_potong SET status = 'BATAL', alasan_batal = ? WHERE id = ? AND status = 'AKTIF'", [String(alasan ?? '').slice(0, 255) || null, id], conn);
  return r.affectedRows > 0;
}

export async function daftarBuktiPotong(q = {}) {
  const paging = parsePaging(q, { sortable: { tanggal: 'b.tanggal_potong', pph: 'b.pph', nama: 'b.nama' }, defaultSort: 'b.tanggal_potong', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (q.jenis && ['BP21', 'BPPU'].includes(String(q.jenis))) {
    where.push('b.jenis = ?');
    params.push(String(q.jenis));
  }
  if (q.status && ['AKTIF', 'BATAL'].includes(String(q.status))) {
    where.push('b.status = ?');
    params.push(String(q.status));
  }
  if (/^\d{4}$/.test(String(q.tahun ?? ''))) {
    where.push('b.masa_tahun = ?');
    params.push(Number(q.tahun));
  }
  if (/^\d{1,2}$/.test(String(q.bulan ?? '')) && Number(q.bulan) >= 1 && Number(q.bulan) <= 12) {
    where.push('b.masa_bulan = ?');
    params.push(Number(q.bulan));
  }
  if (q.sumber && ['JASPEL_MITRA', 'HUTANG', 'MANUAL'].includes(String(q.sumber))) {
    where.push('b.sumber = ?');
    params.push(String(q.sumber));
  }
  if (q.ref_tipe && /^[a-z_]{2,30}$/.test(String(q.ref_tipe)) && /^\d+$/.test(String(q.ref_id ?? ''))) {
    where.push('b.ref_tipe = ? AND b.ref_id = ?');
    params.push(String(q.ref_tipe), Number(q.ref_id));
  }
  if (paging.search) {
    where.push('(b.nama LIKE ? OR b.no_bukti LIKE ? OR b.counterpart_tin LIKE ? OR b.dokumen_no LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT b.*, o.nama AS objek_nama, j.no_jurnal FROM bukti_potong b JOIN pajak_objek o ON o.kode = b.kode_objek LEFT JOIN jurnal j ON j.id = b.jurnal_id
        ${w} ${paging.orderSql}, b.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total, COALESCE(SUM(IF(b.status = 'AKTIF', b.pph, 0)), 0) AS pph FROM bukti_potong b ${w}`, params),
  ]);
  return { rows, meta: { ...pageMeta(paging, count.total), total_pph: Number(count.pph) } };
}

// ---------------------------------------------------------------------------
// BPMP & BPA1 dari slip gaji
// ---------------------------------------------------------------------------
const STATUS_GAJI_SAH = "('DISETUJUI','DIKUNCI')";

/** Baris BPMP untuk masa (tahun, bulan): slip metode TER pada periode gaji yang sudah disetujui. */
export async function dataBpmp(tahun, bulan) {
  const rows = await query(
    `SELECT s.id, s.pegawai_id, s.nama, s.nip, s.jabatan_nama, s.ptkp, s.bruto_pajak, s.tarif_ter, s.pph21, s.metode_pph,
            DATE_FORMAT(g.tanggal_bayar, '%Y-%m-%d') AS tanggal_bayar, p.nik, p.npwp
       FROM gaji_slip s JOIN gaji_periode g ON g.id = s.periode_id JOIN sdm_pegawai p ON p.id = s.pegawai_id
      WHERE g.tahun = ? AND g.bulan = ? AND g.status IN ${STATUS_GAJI_SAH} AND s.metode_pph = 'TER'
      ORDER BY s.nama`,
    [tahun, bulan],
  );
  const masalah = [];
  const out = [];
  for (const r of rows) {
    const tin = normalisasiTin(r.npwp) ?? normalisasiTin(r.nik);
    if (!tin) masalah.push(`${r.nama}: NIK/NPWP pegawai belum 16 digit`);
    if (!PTKP_VALID.includes(r.ptkp)) masalah.push(`${r.nama}: status PTKP ${r.ptkp} tidak dikenal Coretax`);
    out.push({
      bulan, tahun, tin, nama: r.nama, ptkp: r.ptkp, posisi: r.jabatan_nama || 'Pegawai', kode_objek: '21-100-01',
      bruto: Math.round(Number(r.bruto_pajak)), tarif: Number(r.tarif_ter), pph: Math.round(Number(r.pph21)), tanggal_potong: r.tanggal_bayar,
    });
  }
  return { rows: out, masalah };
}

/**
 * Baris BPA1 tahun pajak: satu per pegawai yang masa pajak TERAKHIRNYA (Desember / bulan berhenti — slip
 * metode PASAL17) sudah ada di periode yang disetujui. Pegawai lain dilaporkan sebagai "belum masa terakhir".
 */
export async function dataBpa1(tahun) {
  const slip = await query(
    `SELECT s.id, s.pegawai_id, s.nama, s.jabatan_nama, s.ptkp, s.pph21, s.metode_pph, s.bpjs_kes_perusahaan, s.jkk, s.jkm, s.jht_pegawai, s.jp_pegawai,
            g.bulan, DATE_FORMAT(g.tanggal_bayar, '%Y-%m-%d') AS tanggal_bayar, p.nik, p.npwp
       FROM gaji_slip s JOIN gaji_periode g ON g.id = s.periode_id JOIN sdm_pegawai p ON p.id = s.pegawai_id
      WHERE g.tahun = ? AND g.status IN ${STATUS_GAJI_SAH} ORDER BY s.pegawai_id, g.bulan`,
    [tahun],
  );
  if (!slip.length) return { rows: [], masalah: [], belum: [] };
  const item = await query(
    `SELECT i.slip_id, i.komponen_kode, i.nama, i.nominal, COALESCE(k.dasar_bpjs, 0) AS dasar_bpjs
       FROM gaji_slip_item i LEFT JOIN gaji_komponen k ON k.kode = i.komponen_kode
      WHERE i.slip_id IN (?) AND i.jenis = 'PENDAPATAN' AND i.kena_pajak = 1`,
    [slip.map((s) => s.id)],
  );
  const perSlip = new Map();
  for (const it of item) {
    if (!perSlip.has(it.slip_id)) perSlip.set(it.slip_id, []);
    perSlip.get(it.slip_id).push(it);
  }
  const perPeg = new Map();
  for (const s of slip) {
    if (!perPeg.has(s.pegawai_id)) perPeg.set(s.pegawai_id, []);
    perPeg.get(s.pegawai_id).push(s);
  }
  const rows = [];
  const masalah = [];
  const belum = [];
  for (const list of perPeg.values()) {
    const akhir = list[list.length - 1];
    if (akhir.metode_pph !== 'PASAL17') {
      belum.push({ nama: akhir.nama, bulan_terakhir: akhir.bulan });
      continue;
    }
    const kol = { gaji: 0, tunjangan_lain: 0, honorarium: 0, bonus_thr: 0 };
    let asuransi = 0;
    let iuran = 0;
    let pph = 0;
    for (const s of list) {
      for (const it of perSlip.get(s.id) ?? []) kol[kolomA1({ ...it, dasar_bpjs: Boolean(it.dasar_bpjs) })] += Math.round(Number(it.nominal));
      asuransi += Math.round(Number(s.bpjs_kes_perusahaan) + Number(s.jkk) + Number(s.jkm));
      iuran += Math.round(Number(s.jht_pegawai) + Number(s.jp_pegawai));
      pph += Math.round(Number(s.pph21));
    }
    const tin = normalisasiTin(akhir.npwp) ?? normalisasiTin(akhir.nik);
    if (!tin) masalah.push(`${akhir.nama}: NIK/NPWP pegawai belum 16 digit`);
    if (!PTKP_VALID.includes(akhir.ptkp)) masalah.push(`${akhir.nama}: status PTKP ${akhir.ptkp} tidak dikenal Coretax`);
    const awal = list[0].bulan;
    rows.push({
      tahun, tin, nama: akhir.nama, ptkp: akhir.ptkp, posisi: akhir.jabatan_nama || 'Pegawai', kode_objek: '21-100-01',
      bulan_awal: awal, bulan_akhir: akhir.bulan, status_potong: awal === 1 && akhir.bulan === 12 ? 'FullYear' : 'PartialYear',
      ...kol, asuransi, iuran_pensiun: iuran, pph_setahun: pph, tanggal_potong: akhir.tanggal_bayar,
    });
  }
  return { rows, masalah, belum };
}

/** Baris BP21/BPPU tersimpan untuk masa. */
export async function dataBupot(jenis, tahun, bulan) {
  const rows = await query(
    `SELECT * FROM bukti_potong WHERE jenis = ? AND masa_tahun = ? AND masa_bulan = ? AND status = 'AKTIF' ORDER BY tanggal_potong, id`,
    [jenis, tahun, bulan],
  );
  return {
    rows: rows.map((r) => ({
      bulan, tahun, tin: r.counterpart_tin, nitku: r.counterpart_nitku, nama: r.nama, ptkp: r.ptkp, kode_objek: r.kode_objek, fasilitas: r.fasilitas,
      bruto: Math.round(Number(r.bruto)), deemed: Number(r.deemed), dpp: Math.round(Number(r.dpp)), tarif: Number(r.tarif), pph: Math.round(Number(r.pph)),
      dokumen_jenis: r.dokumen_jenis, dokumen_no: r.dokumen_no, dokumen_tanggal: r.dokumen_tanggal, tanggal_potong: r.tanggal_potong, no_bukti: r.no_bukti,
    })),
    masalah: [],
  };
}

/** Rekap bukti potong per masa (jumlah, bruto, PPh) + peringatan kelengkapan. */
export async function rekapMasa(tahun, bulan) {
  const [bp21, bppu, bpmp, lawanKurang, mitraBelum] = await Promise.all([
    dataBupot('BP21', tahun, bulan),
    dataBupot('BPPU', tahun, bulan),
    dataBpmp(tahun, bulan),
    query("SELECT id, nama FROM pajak_lawan WHERE aktif = 1 AND (npwp IS NULL OR npwp = '') ORDER BY nama LIMIT 50"),
    queryOne(
      `SELECT COUNT(*) AS n FROM gaji_periode g JOIN jaspel_periode jp ON jp.gaji_periode_id = g.id
        WHERE g.tahun = ? AND g.bulan = ? AND jp.total_tidak_tersalur > 0
          AND NOT EXISTS (SELECT 1 FROM jaspel_mitra m WHERE m.gaji_periode_id = g.id AND m.status <> 'BATAL')`,
      [tahun, bulan],
    ),
  ]);
  const ring = (rows, f = 'bruto') => ({ jumlah: rows.length, bruto: rows.reduce((a, r) => a + Number(r[f] ?? 0), 0), pph: rows.reduce((a, r) => a + Number(r.pph ?? 0), 0) });
  const peringatan = [...bpmp.masalah];
  if (lawanKurang.length) peringatan.push(`${lawanKurang.length} lawan transaksi belum memiliki NPWP/NIK: ${lawanKurang.slice(0, 5).map((l) => l.nama).join(', ')}${lawanKurang.length > 5 ? ', …' : ''}`);
  if (mitraBelum.n) peringatan.push('Ada jasa pelayanan dokter mitra masa ini yang belum disalurkan (Jasa Pelayanan → Dokter mitra).');
  return {
    tahun, bulan,
    bpmp: ring(bpmp.rows),
    bp21: ring(bp21.rows),
    bppu: ring(bppu.rows, 'dpp'),
    peringatan,
  };
}
