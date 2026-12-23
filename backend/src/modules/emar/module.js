/**
 * eMAR — PEMBERIAN OBAT ELEKTRONIK (closed-loop medication) — /api/v1/emar
 *
 * Alur: dokter e-resep → farmasi telaah & serahkan → JADWAL eMAR dibuat dari
 * signa → perawat memberi obat di samping pasien dengan SCAN GELANG → tercatat.
 *
 *   GET    /ruangan?unit_id=&tanggal=            worklist perawat per ruangan (jatuh tempo, terlambat)
 *   GET    /kunjungan/:kid?tanggal=              jadwal & riwayat pemberian 1 pasien (MAR)
 *   GET    /kunjungan/:kid/sumber                obat dari resep yang sudah diserahkan (bisa dijadwalkan)
 *   POST   /kunjungan/:kid/jadwalkan             { resep_item_ids?, mulai? } → jadwal otomatis dari signa
 *   POST   /jadwal                               jadwal manual (signa tidak terbaca / instruksi khusus)
 *   POST   /:id/beri                             catat pemberian (6 benar ditegakkan di server)
 *   POST   /prn                                  pemberian obat "bila perlu" (PRN)
 *   POST   /hentikan                             hentikan jadwal ke depan suatu obat { kunjungan_id, resep_item_id|barang_id, alasan }
 *   GET    /rekonsiliasi/:kid                    rekonsiliasi obat (admisi/transfer/pulang)
 *   POST   /rekonsiliasi/:kid                    tambah baris rekonsiliasi
 *   DELETE /rekonsiliasi/item/:id                hapus (soft) dengan alasan
 *
 * PRINSIP 6 BENAR yang dicek server saat status DIBERIKAN:
 *   1. Benar pasien  — No. RM hasil scan gelang = pasien kunjungan (atau identifikasi
 *                      manual 2 identitas + alasan bila scanner tidak tersedia)
 *   2. Benar obat    — bila kode obat di-scan, harus sama dengan obat terjadwal
 *   3. Benar dosis   — dosis berbeda dari jadwal wajib disertai catatan
 *   4. Benar waktu   — di luar jendela ±60 menit wajib alasan
 *   5. Benar rute    — rute berbeda wajib catatan
 *   6. Benar dokumentasi — dicatat oleh petugas (nakes) + waktu; obat HIGH-ALERT
 *                      wajib diverifikasi petugas kedua (double-check)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kunjunganAkses, nakesPelaku, assertUnitDiizinkan } from '../klinis-common/akses.js';
import { maskPribadi } from '../../core/mask.js';
import { jumlahSediaanPerDosis, parseSigna } from './signa.js';
import { cocokScanObat } from './scan-obat.js';

const router = Router();
router.use(requireAuth);

/** Jendela waktu pemberian "tepat waktu" (menit). */
export const JENDELA_MENIT = 60;
/** Batas jadwal otomatis (hari) agar tidak menumpuk jadwal berlebihan. */
const MAKS_HARI = 14;
const MAKS_DOSIS = 120;

const parseDb = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);
const notify = (k) => {
  emitTo(`kunjungan:${k.id}`, 'rme:update', { kunjunganId: k.id, tipe: 'emar' });
  emitTo(`unit:${k.unit_id}`, 'emar:update', { kunjunganId: k.id });
};
const normRm = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');

/**
 * Hasilkan waktu-waktu dosis dari signa.
 * @returns {Date[]}
 */
export function hitungJadwal({ jam, mulai, jumlahDosis }) {
  const out = [];
  if (!jam.length || jumlahDosis <= 0) return out;
  const start = new Date(mulai);
  // Toleransi 30 menit: dosis yang baru saja lewat masih ikut dijadwalkan.
  const batasBawah = start.getTime() - 30 * 60_000;
  for (let hari = 0; hari < MAKS_HARI && out.length < jumlahDosis; hari++) {
    for (const j of jam) {
      const [hh, mm] = j.split(':').map(Number);
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + hari, hh === 24 ? 23 : hh, hh === 24 ? 59 : mm, 0);
      if (d.getTime() < batasBawah) continue;
      out.push(d);
      if (out.length >= Math.min(jumlahDosis, MAKS_DOSIS)) break;
    }
  }
  return out;
}

const SELECT_EMAR = `
  SELECT e.*, b.kode AS barang_kode, b.satuan, ${NAMA_NAKES_SQL('n')} AS petugas_nama, ${NAMA_NAKES_SQL('n2')} AS pemeriksa2_nama
    FROM emar e
    JOIN barang b ON b.id = e.barang_id
    LEFT JOIN nakes n ON n.id = e.petugas_id
    LEFT JOIN nakes n2 ON n2.id = e.pemeriksa2_id`;

/** Tambahkan status "terlambat" & "jatuh tempo" untuk tampilan. */
function decorate(rows, now = Date.now()) {
  return rows.map((r) => {
    const t = parseDb(r.waktu_jadwal)?.getTime();
    const selisih = t ? Math.round((now - t) / 60_000) : null;
    return {
      ...r,
      terlambat: r.status === 'DIJADWALKAN' && selisih !== null && selisih > JENDELA_MENIT,
      jatuh_tempo: r.status === 'DIJADWALKAN' && selisih !== null && Math.abs(selisih) <= JENDELA_MENIT,
      selisih_menit: selisih,
    };
  });
}

// =============================================================================
// WORKLIST & MAR
// =============================================================================
router.get('/ruangan', requirePermission('emar.lihat', 'emar.beri'), async (req, res) => {
  const unitId = Number(req.query.unit_id);
  if (!unitId) throw ValidationError({ unit_id: 'Pilih ruangan' });
  assertUnitDiizinkan(req.user, unitId);
  const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal)) ? String(req.query.tanggal) : formatDate();
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
            CONCAT(km.nama, ' / ', tt.kode) AS bed_nama,
            SUM(e.status = 'DIJADWALKAN' AND e.waktu_jadwal < NOW() - INTERVAL ${JENDELA_MENIT} MINUTE) AS terlambat,
            SUM(e.status = 'DIJADWALKAN' AND e.waktu_jadwal BETWEEN NOW() - INTERVAL ${JENDELA_MENIT} MINUTE AND NOW() + INTERVAL ${JENDELA_MENIT} MINUTE) AS jatuh_tempo,
            SUM(e.status = 'DIBERIKAN' AND DATE(e.waktu_beri) = ?) AS diberikan_hari_ini,
            SUM(e.status = 'DIJADWALKAN' AND DATE(e.waktu_jadwal) = ?) AS sisa_hari_ini,
            MIN(IF(e.status = 'DIJADWALKAN' AND e.waktu_jadwal >= NOW() - INTERVAL ${JENDELA_MENIT} MINUTE, e.waktu_jadwal, NULL)) AS berikutnya
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN emar e ON e.kunjungan_id = k.id AND DATE(COALESCE(e.waktu_jadwal, e.waktu_beri)) BETWEEN DATE_SUB(?, INTERVAL 1 DAY) AND ?
      WHERE k.unit_id = ? AND k.status IN ('DILAYANI','TRIASE','MENUNGGU') AND k.jenis IN ('RI','IGD')
      GROUP BY k.id
      ORDER BY terlambat DESC, jatuh_tempo DESC, bed_nama`,
    [tanggal, tanggal, tanggal, tanggal, unitId],
  );
  return ok(res, maskPribadi(rows, req.user).map((r) => ({ ...r, terlambat: Number(r.terlambat ?? 0), jatuh_tempo: Number(r.jatuh_tempo ?? 0), diberikan_hari_ini: Number(r.diberikan_hari_ini ?? 0), sisa_hari_ini: Number(r.sisa_hari_ini ?? 0) })));
});

router.get('/kunjungan/:kid', requirePermission('emar.lihat', 'emar.beri', 'rme.lihat'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const tanggal = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal)) ? String(req.query.tanggal) : null;
  const where = tanggal ? 'AND DATE(COALESCE(e.waktu_jadwal, e.waktu_beri)) = ?' : '';
  const rows = await query(`${SELECT_EMAR} WHERE e.kunjungan_id = ? ${where} ORDER BY COALESCE(e.waktu_jadwal, e.waktu_beri), e.id`, tanggal ? [k.id, tanggal] : [k.id]);
  return ok(res, { kunjungan: { id: k.id, no_rm: k.no_rm, pasien_nama: k.pasien_nama, alergi: k.alergi, jenis: k.jenis, status: k.status }, items: decorate(rows) });
});

router.get('/kunjungan/:kid/sumber', requirePermission('emar.lihat', 'emar.beri'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const rows = await query(
    `SELECT ri.id AS resep_item_id, ri.barang_id, ri.qty, ri.qty_diberikan, ri.signa, ri.rute, ri.racikan_grup, ri.racikan_nama,
            r.no_resep, r.waktu_serah, b.nama, b.kekuatan, b.satuan, b.high_alert,
            (SELECT COUNT(*) FROM emar e WHERE e.resep_item_id = ri.id) AS sudah_dijadwalkan,
            (SELECT COUNT(*) FROM emar e WHERE e.resep_item_id = ri.id AND e.status = 'DIBERIKAN') AS sudah_diberikan
       FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
      WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' AND r.jenis IN ('RAWAT_INAP','IGD')
      ORDER BY r.waktu_serah DESC, ri.id`,
    [k.id],
  );
  return ok(res, rows.map((r) => ({ ...r, signa_info: parseSigna(r.signa) })));
});

// =============================================================================
// PENJADWALAN
// =============================================================================
router.post(
  '/kunjungan/:kid/jadwalkan',
  requirePermission('emar.beri'),
  validate({ body: z.object({ resep_item_ids: z.array(zx.id()).max(50).optional(), mulai: zx.datetime().optional() }) }),
  async (req, res) => {
    const kid = paramId(req, 'kid');
    const hasil = await transaction(async (conn) => {
      const k = await kunjunganAkses(req, kid, 'TULIS', conn);
      if (!['RI', 'IGD'].includes(k.jenis)) throw Conflict('eMAR hanya untuk pasien rawat inap / IGD');
      const ids = req.body.resep_item_ids;
      const items = await query(
        `SELECT ri.*, b.nama, b.kekuatan, b.satuan, b.high_alert FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
          WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' AND r.jenis IN ('RAWAT_INAP','IGD') ${ids?.length ? 'AND ri.id IN (?)' : ''} FOR UPDATE`,
        ids?.length ? [k.id, ids] : [k.id],
        conn,
      );
      const mulai = req.body.mulai ? parseDb(req.body.mulai) : new Date();
      const dibuat = [];
      const dilewati = [];
      for (const it of items) {
        const sg = parseSigna(it.signa);
        if (!sg.dikenali || sg.prn || !sg.jam.length) {
          dilewati.push({ resep_item_id: it.id, nama: it.nama, alasan: sg.prn ? 'Obat PRN (bila perlu) — dicatat saat diberikan' : 'Aturan pakai tidak terbaca — jadwalkan manual' });
          continue;
        }
        const [{ n: sudah }] = await query('SELECT COUNT(*) AS n FROM emar WHERE resep_item_id = ?', [it.id], conn);
        // "3x1 tab" → 1 sediaan; "1x8 mg" + "4 mg/2 mL" → 2 ampul. Takaran tanpa padanan sediaan ("3x5 ml" sirup
        // ber-qty botol, "3x10 unit") tidak bisa dihitung jumlah dosisnya dari qty → jadwalkan manual (jangan menebak).
        const perDosis = jumlahSediaanPerDosis(sg, it.kekuatan);
        if (perDosis == null) {
          dilewati.push({ resep_item_id: it.id, nama: it.nama, alasan: `Takaran ${sg.takaran ?? ''} ${sg.satuanDosis ?? ''} tidak dapat dikonversi ke jumlah ${it.satuan ?? 'sediaan'} — jadwalkan manual`.replace(/\s+/g, ' ') });
          continue;
        }
        const totalDosis = Math.floor(Number(it.qty_diberikan ?? it.qty) / perDosis) - Number(sudah);
        if (totalDosis <= 0) {
          dilewati.push({ resep_item_id: it.id, nama: it.nama, alasan: 'Semua dosis sudah dijadwalkan' });
          continue;
        }
        const jadwal = hitungJadwal({ jam: sg.jam, mulai, jumlahDosis: totalDosis });
        const namaObat = `${it.nama}${it.kekuatan ? ` ${it.kekuatan}` : ''}`.slice(0, 200);
        const dosis = `${perDosis} ${it.satuan ?? ''}`.trim();
        let n = 0;
        for (const w of jadwal) {
          const r = await query(
            `INSERT IGNORE INTO emar (kunjungan_id, resep_item_id, barang_id, nama_obat, dosis, rute, signa, waktu_jadwal, is_high_alert, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [k.id, it.id, it.barang_id, namaObat, dosis, it.rute ?? null, it.signa, formatDateTime(w), it.high_alert ? 1 : 0, req.user.id],
            conn,
          );
          n += r.affectedRows;
        }
        dibuat.push({ resep_item_id: it.id, nama: it.nama, jumlah: n });
      }
      return { k, dibuat, dilewati };
    });
    notify(hasil.k);
    await audit(req, { aksi: 'CREATE', entitas: 'emar', entitasId: kid, data: { dibuat: hasil.dibuat } });
    return created(res, { dibuat: hasil.dibuat, dilewati: hasil.dilewati });
  },
);

const jadwalManualSchema = z.object({
  kunjungan_id: zx.id(),
  barang_id: zx.id('Obat wajib dipilih'),
  dosis: zx.str(60, 'Dosis wajib diisi'),
  rute: zx.optStr(30),
  signa: zx.optStr(100),
  waktu_jadwal: z.array(zx.datetime()).min(1, 'Minimal satu jam pemberian').max(MAKS_DOSIS),
  catatan: zx.optStr(255),
});

router.post('/jadwal', requirePermission('emar.beri'), validate({ body: jadwalManualSchema }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, b.kunjungan_id, 'TULIS', conn);
    if (!['RI', 'IGD'].includes(k.jenis)) throw Conflict('eMAR hanya untuk pasien rawat inap / IGD');
    const brg = await queryOne('SELECT id, nama, kekuatan, high_alert FROM barang WHERE id = ? AND deleted_at IS NULL', [b.barang_id], conn);
    if (!brg) throw NotFound('Obat');
    for (const w of b.waktu_jadwal) {
      await query(
        `INSERT INTO emar (kunjungan_id, barang_id, nama_obat, dosis, rute, signa, waktu_jadwal, is_high_alert, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [k.id, brg.id, `${brg.nama}${brg.kekuatan ? ` ${brg.kekuatan}` : ''}`.slice(0, 200), b.dosis, b.rute ?? null, b.signa ?? null, w, brg.high_alert ? 1 : 0, b.catatan ?? null, req.user.id],
        conn,
      );
    }
    return k;
  });
  notify(out);
  await audit(req, { aksi: 'CREATE', entitas: 'emar', entitasId: b.kunjungan_id, data: { manual: b } });
  return created(res, { jumlah: b.waktu_jadwal.length });
});

// =============================================================================
// PEMBERIAN (6 BENAR)
// =============================================================================
const beriSchema = z.object({
  status: z.enum(['DIBERIKAN', 'DITUNDA', 'DITOLAK_PASIEN', 'TIDAK_DIBERIKAN'], { error: 'Status pemberian tidak valid' }),
  scan_rm: zx.optStr(40), // isi QR gelang pasien (No. RM)
  identitas_manual: zx.optStr(255), // alasan bila tidak scan gelang (mis. scanner rusak) — wajib konfirmasi 2 identitas
  konfirmasi_identitas: zx.bool().default(false),
  scan_obat: zx.optStr(512), // kode obat internal ATAU barcode GS1/GTIN kemasan hasil scan (opsional) — lihat scan-obat.js
  waktu_beri: zx.datetime().optional(),
  dosis: zx.optStr(60),
  rute: zx.optStr(30),
  alasan: zx.optStr(255),
  alasan_waktu: zx.optStr(255),
  petugas_id: zx.optId(),
  pemeriksa2_id: zx.optId(),
  catatan: zx.optStr(255),
});

/**
 * Validasi "6 benar". Dilempar sebagai ValidationError per field agar UI bisa
 * menunjukkan langkah mana yang belum terpenuhi.
 */
export function cekEnamBenar({ jadwal, pasien, barang, body, petugasId, now = new Date() }) {
  const err = {};
  const flags = { scan_pasien: 0, scan_obat: 0, gs1: null };
  // 1. Benar pasien
  if (body.scan_rm) {
    if (normRm(body.scan_rm) !== normRm(pasien.no_rm)) err.scan_rm = `Gelang yang dipindai BUKAN milik pasien ini (No. RM ${pasien.no_rm}). Hentikan & periksa ulang identitas.`;
    else flags.scan_pasien = 1;
  } else if (!(body.identitas_manual && body.identitas_manual.length >= 5 && body.konfirmasi_identitas)) {
    err.scan_rm = 'Pindai gelang pasien, atau isi alasan identifikasi manual & konfirmasi 2 identitas (nama + tanggal lahir)';
  }
  // 2. Benar obat
  if (body.scan_obat) {
    // Kode internal (perilaku lama) atau barcode GS1/GTIN: GTIN = obat terjadwal & tidak kedaluwarsa (N2-38).
    const tanggal = body.waktu_beri ? String(body.waktu_beri).slice(0, 10) : formatDate(now);
    const c = cocokScanObat(body.scan_obat, barang, { tanggal, namaObat: jadwal.nama_obat });
    if (!c.ok) err.scan_obat = c.pesan;
    else {
      flags.scan_obat = 1;
      flags.gs1 = c.gs1;
    }
  }
  // 3 & 5. Benar dosis & rute (perbedaan wajib dijelaskan)
  if (body.dosis && body.dosis !== jadwal.dosis && !body.catatan) err.catatan = `Dosis berbeda dari jadwal (${jadwal.dosis}) — tulis alasannya`;
  if (body.rute && jadwal.rute && body.rute !== jadwal.rute && !body.catatan) err.catatan = `Rute berbeda dari jadwal (${jadwal.rute}) — tulis alasannya`;
  // 4. Benar waktu
  if (jadwal.waktu_jadwal) {
    const t = parseDb(jadwal.waktu_jadwal).getTime();
    const beri = body.waktu_beri ? parseDb(body.waktu_beri).getTime() : now.getTime();
    if (Math.abs(beri - t) > JENDELA_MENIT * 60_000 && !(body.alasan_waktu && body.alasan_waktu.length >= 3)) {
      err.alasan_waktu = `Pemberian di luar jendela ±${JENDELA_MENIT} menit dari jadwal — isi alasan`;
    }
  }
  if (body.waktu_beri && parseDb(body.waktu_beri).getTime() > now.getTime() + 5 * 60_000) err.waktu_beri = 'Waktu pemberian tidak boleh di masa depan';
  // 6. Dokumentasi + double-check high-alert
  if (jadwal.is_high_alert) {
    if (!body.pemeriksa2_id) err.pemeriksa2_id = 'Obat HIGH-ALERT wajib diverifikasi petugas kedua (double-check)';
    else if (Number(body.pemeriksa2_id) === Number(petugasId)) err.pemeriksa2_id = 'Petugas kedua harus orang yang berbeda';
  }
  return { err, flags };
}

router.post('/:id/beri', requirePermission('emar.beri'), validate({ body: beriSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const out = await transaction(async (conn) => {
    const jadwal = await queryOne('SELECT * FROM emar WHERE id = ? FOR UPDATE', [id], conn);
    if (!jadwal) throw NotFound('Jadwal pemberian');
    const k = await kunjunganAkses(req, jadwal.kunjungan_id, 'TULIS', conn);
    if (!['DIJADWALKAN', 'DITUNDA'].includes(jadwal.status)) throw Conflict(`Dosis ini sudah berstatus ${jadwal.status} dan tidak dapat diubah`);
    const petugasId = nakesPelaku(req, b.petugas_id, 'Perawat pemberi');

    if (b.status === 'DIBERIKAN') {
      const barang = await queryOne('SELECT id, kode, gtin FROM barang WHERE id = ?', [jadwal.barang_id], conn);
      const { err, flags } = cekEnamBenar({ jadwal, pasien: { no_rm: k.no_rm }, barang, body: b, petugasId });
      if (Object.keys(err).length) throw ValidationError(err);
      await query(
        `UPDATE emar SET status = 'DIBERIKAN', waktu_beri = ?, dosis = COALESCE(?, dosis), rute = COALESCE(?, rute), alasan_waktu = ?,
                scan_pasien = ?, scan_obat = ?, scan_gtin = ?, scan_batch = ?, scan_kedaluwarsa = ?, scan_serial = ?, petugas_id = ?, pemeriksa2_id = ?, catatan = ? WHERE id = ?`,
        [b.waktu_beri ?? formatDateTime(), b.dosis ?? null, b.rute ?? null, b.alasan_waktu ?? null, flags.scan_pasien, flags.scan_obat,
          flags.gs1?.gtin ?? null, flags.gs1?.batch ?? null, flags.gs1?.kedaluwarsa ?? null, flags.gs1?.serial ?? null, petugasId, b.pemeriksa2_id ?? null,
          [b.identitas_manual ? `[Identifikasi manual: ${b.identitas_manual}]` : '', b.catatan ?? ''].join(' ').trim().slice(0, 255) || null, id],
        conn,
      );
    } else {
      if (!b.alasan || b.alasan.length < 3) throw ValidationError({ alasan: 'Alasan wajib diisi (min. 3 karakter)' });
      await query('UPDATE emar SET status = ?, alasan = ?, petugas_id = ?, waktu_beri = ?, catatan = ? WHERE id = ?', [b.status, b.alasan, petugasId, formatDateTime(), b.catatan ?? null, id], conn);
    }
    return k;
  });
  notify(out);
  await audit(req, { aksi: 'UPDATE', entitas: 'emar', entitasId: id, data: { status: b.status, scan: Boolean(b.scan_rm), manual: Boolean(b.identitas_manual), scan_obat: Boolean(b.scan_obat) } });
  const [row] = await query(`${SELECT_EMAR} WHERE e.id = ?`, [id]);
  return ok(res, decorate([row])[0]);
});

const prnSchema = beriSchema.omit({ status: true }).extend({
  kunjungan_id: zx.id(),
  barang_id: zx.id('Obat wajib dipilih'),
  dosis: zx.str(60, 'Dosis wajib diisi'),
  rute: zx.optStr(30),
  alasan: zx.str(255, 'Indikasi pemberian PRN wajib diisi (mis. "nyeri skala 6", "demam 38,7°C")'),
});

router.post('/prn', requirePermission('emar.beri'), validate({ body: prnSchema }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, b.kunjungan_id, 'TULIS', conn);
    if (!['RI', 'IGD'].includes(k.jenis)) throw Conflict('eMAR hanya untuk pasien rawat inap / IGD');
    const barang = await queryOne('SELECT id, kode, gtin, nama, kekuatan, high_alert FROM barang WHERE id = ? AND deleted_at IS NULL', [b.barang_id], conn);
    if (!barang) throw NotFound('Obat');
    const petugasId = nakesPelaku(req, b.petugas_id, 'Perawat pemberi');
    const jadwal = { nama_obat: barang.nama, dosis: b.dosis, rute: b.rute, waktu_jadwal: null, is_high_alert: barang.high_alert };
    const { err, flags } = cekEnamBenar({ jadwal, pasien: { no_rm: k.no_rm }, barang, body: b, petugasId });
    if (Object.keys(err).length) throw ValidationError(err);
    const r = await query(
      `INSERT INTO emar (kunjungan_id, barang_id, nama_obat, dosis, rute, is_prn, is_high_alert, status, waktu_beri, alasan, scan_pasien, scan_obat,
         scan_gtin, scan_batch, scan_kedaluwarsa, scan_serial, petugas_id, pemeriksa2_id, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, 1, ?, 'DIBERIKAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [k.id, barang.id, `${barang.nama}${barang.kekuatan ? ` ${barang.kekuatan}` : ''}`.slice(0, 200), b.dosis, b.rute ?? null, barang.high_alert ? 1 : 0, b.waktu_beri ?? formatDateTime(), b.alasan,
        flags.scan_pasien, flags.scan_obat, flags.gs1?.gtin ?? null, flags.gs1?.batch ?? null, flags.gs1?.kedaluwarsa ?? null, flags.gs1?.serial ?? null, petugasId, b.pemeriksa2_id ?? null, [b.identitas_manual ? `[Identifikasi manual: ${b.identitas_manual}]` : '', b.catatan ?? ''].join(' ').trim().slice(0, 255) || null, req.user.id],
      conn,
    );
    return { k, id: r.insertId };
  });
  notify(out.k);
  await audit(req, { aksi: 'CREATE', entitas: 'emar', entitasId: out.id, data: { prn: true, barang_id: b.barang_id } });
  return created(res, { id: out.id });
});

router.post(
  '/hentikan',
  requirePermission('emar.beri', 'rme.tulis'),
  validate({ body: z.object({ kunjungan_id: zx.id(), resep_item_id: zx.optId(), barang_id: zx.optId(), alasan: zx.str(255, 'Alasan wajib diisi') }) }),
  async (req, res) => {
    const b = req.body;
    if (!b.resep_item_id && !b.barang_id) throw ValidationError({ resep_item_id: 'Pilih obat yang dihentikan' });
    const out = await transaction(async (conn) => {
      const k = await kunjunganAkses(req, b.kunjungan_id, 'TULIS', conn);
      const r = await query(
        `UPDATE emar SET status = 'DIHENTIKAN', alasan = ? WHERE kunjungan_id = ? AND status = 'DIJADWALKAN' AND ${b.resep_item_id ? 'resep_item_id = ?' : 'barang_id = ?'}`,
        [b.alasan, k.id, b.resep_item_id ?? b.barang_id],
        conn,
      );
      return { k, n: r.affectedRows };
    });
    notify(out.k);
    await audit(req, { aksi: 'UPDATE', entitas: 'emar', entitasId: b.kunjungan_id, data: { hentikan: b } });
    return ok(res, { dihentikan: out.n });
  },
);

// =============================================================================
// REKONSILIASI OBAT
// =============================================================================
router.get('/rekonsiliasi/:kid', requirePermission('emar.lihat', 'rme.lihat', 'farmasi.telaah'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const rows = await query(
    `SELECT r.*, ${NAMA_NAKES_SQL('n')} AS petugas_nama FROM rekonsiliasi_obat r LEFT JOIN nakes n ON n.id = r.petugas_id
      WHERE r.kunjungan_id = ? AND r.deleted_at IS NULL ORDER BY FIELD(r.tahap,'ADMISI','TRANSFER','PULANG'), r.id`,
    [k.id],
  );
  return ok(res, rows);
});

const rekonSchema = z.object({
  tahap: z.enum(['ADMISI', 'TRANSFER', 'PULANG']),
  nama_obat: zx.str(200, 'Nama obat wajib diisi'),
  barang_id: zx.optId(),
  dosis: zx.optStr(60),
  frekuensi: zx.optStr(60),
  rute: zx.optStr(30),
  sumber: z.enum(['OBAT_RUMAH', 'OBAT_RS', 'RUJUKAN']).default('OBAT_RUMAH'),
  keputusan: z.enum(['LANJUT', 'HENTI', 'UBAH', 'BARU'], { error: 'Keputusan wajib dipilih' }),
  catatan: zx.optStr(255),
  petugas_id: zx.optId(),
});

router.post('/rekonsiliasi/:kid', requirePermission('emar.beri', 'rme.tulis', 'farmasi.telaah'), validate({ body: rekonSchema }), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'TULIS');
  const b = req.body;
  const petugasId = nakesPelaku(req, b.petugas_id);
  const r = await query(
    `INSERT INTO rekonsiliasi_obat (kunjungan_id, tahap, nama_obat, barang_id, dosis, frekuensi, rute, sumber, keputusan, catatan, petugas_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [k.id, b.tahap, b.nama_obat, b.barang_id ?? null, b.dosis ?? null, b.frekuensi ?? null, b.rute ?? null, b.sumber, b.keputusan, b.catatan ?? null, petugasId, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'rekonsiliasi_obat', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM rekonsiliasi_obat WHERE id = ?', [r.insertId]));
});

router.delete('/rekonsiliasi/item/:id', requirePermission('emar.beri', 'rme.tulis', 'farmasi.telaah'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM rekonsiliasi_obat WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Baris rekonsiliasi');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  if (Number(row.created_by) !== Number(req.user.id)) throw Forbidden('Hanya pencatat yang dapat menghapus baris ini');
  await query('UPDATE rekonsiliasi_obat SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [req.body.alasan, id]);
  await audit(req, { aksi: 'DELETE', entitas: 'rekonsiliasi_obat', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});

export default { prefix: '/emar', router };
