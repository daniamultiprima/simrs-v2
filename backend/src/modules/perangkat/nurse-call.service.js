/**
 * NURSE CALL — penerimaan event, siklus panggilan, realtime & laporan waktu respons (N3-13).
 *
 * Event (kanal HTTP / MQTT / HL7 ORU^R40 / MANUAL):
 *   PANGGIL | DARURAT | TOILET  → membuka panggilan pada titik (bila titik sudah punya panggilan terbuka:
 *                                 DARURAT menaikkan jenis panggilan; selain itu diabaikan)
 *   HADIR                        → petugas tiba di titik panggil (respon_detik = dipanggil → hadir)
 *   RESET                        → panggilan diselesaikan di bed (tombol reset/cancel di unit bed hanya
 *                                 bisa ditekan di lokasi → bila belum ada HADIR, waktu reset = waktu hadir)
 *   BATAL                        → panggilan dibatalkan sistem nurse call (tidak dihitung waktu responsnya)
 * Status panggilan: AKTIF → (DITANGGAPI) → HADIR → SELESAI; BATAL; KEDALUWARSA (ditutup sistem setelah
 * batas jam — dihitung "tidak tertangani").
 *
 * Realtime: event Socket.IO 'nursecall:update' { unitId, bedId, panggilanId, jenis, status } (TANPA data
 * pasien) ke room yang sudah ada: 'bed:papan' (manajemen bed), 'unit:RI' (bed board), 'unit:<unitId>'.
 * Klien memuat ulang daftar panggilan lewat API berizin.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDateTime } from '../../utils/date.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { hasPermission } from '../../config/permissions.js';
import { cfgNurseCall } from './konfigurasi.js';

export const JENIS_EVENT = ['PANGGIL', 'DARURAT', 'TOILET', 'HADIR', 'RESET', 'BATAL'];
const TERBUKA = ['AKTIF', 'DITANGGAPI', 'HADIR'];
const toMs = (s) => new Date(String(s).replace(' ', 'T')).getTime();
const detik = (a, b) => Math.max(0, Math.round((toMs(b) - toMs(a)) / 1000));

function umumkan(p) {
  const payload = { unitId: Number(p.unit_id), bedId: p.tempat_tidur_id ? Number(p.tempat_tidur_id) : null, panggilanId: Number(p.id), jenis: p.jenis, status: p.status };
  emitTo('bed:papan', 'nursecall:update', payload);
  emitTo('unit:RI', 'nursecall:update', payload);
  emitTo(`unit:${p.unit_id}`, 'nursecall:update', payload);
}

/** Normalisasi waktu event: ISO/"YYYY-MM-DD HH:MM:SS" → DATETIME lokal; kosong → sekarang. */
export function waktuEvent(v) {
  if (v == null || v === '') return formatDateTime();
  const t = new Date(String(v).includes('T') || /Z|[+-]\d{2}:?\d{2}$/.test(String(v)) ? String(v) : String(v).replace(' ', 'T'));
  if (Number.isNaN(t.getTime())) throw BadRequest('Waktu event tidak valid');
  if (t.getTime() > Date.now() + 5 * 60_000) throw BadRequest('Waktu event di masa depan (periksa jam sistem nurse call)');
  if (t.getTime() < Date.now() - 24 * 3_600_000) throw BadRequest('Waktu event lebih dari 24 jam yang lalu');
  return formatDateTime(t);
}

/**
 * Proses satu event. TIDAK melempar untuk galat data (dicatat GALAT); melempar hanya untuk galat sistem.
 * @param {{ titik:string, event:string, waktu?:string|null, id_event?:string|null, petugas?:string|null }} e
 * @param {'HTTP'|'MQTT'|'HL7'} sumber
 * @param {{ remote?:string|null, lewatHl7?:boolean }} [o]  lewatHl7 = `titik` adalah kode lokasi HL7 (PV1-3)
 * @returns {Promise<{ hasil:'DIPROSES'|'DIABAIKAN'|'GALAT', pesan:string, panggilan_id?:number }>}
 */
export async function prosesEvent(e, sumber, { remote = null, lewatHl7 = false } = {}) {
  const jenis = String(e.event ?? '').toUpperCase();
  const titikKode = String(e.titik ?? '').trim().slice(0, 120);
  const idEks = e.id_event ? String(e.id_event).trim().slice(0, 80) : null;
  let waktu;
  try {
    waktu = waktuEvent(e.waktu);
  } catch (err) {
    return catat({ sumber, idEks, titikKode, jenis, waktu: formatDateTime(), hasil: 'GALAT', pesan: err.message, remote });
  }
  if (!JENIS_EVENT.includes(jenis)) return catat({ sumber, idEks, titikKode, jenis: jenis.slice(0, 20) || '?', waktu, hasil: 'GALAT', pesan: 'Jenis event tidak dikenal', remote });
  if (!titikKode) return catat({ sumber, idEks, titikKode: '?', jenis, waktu, hasil: 'GALAT', pesan: 'Kode titik panggil kosong', remote });

  return transaction(async (conn) => {
    const titik = await queryOne(`SELECT * FROM nurse_call_titik WHERE ${lewatHl7 ? 'kode_hl7' : 'kode'} = ? FOR UPDATE`, [titikKode], conn);
    // Idempotensi: id event yang sama dari sumber yang sama hanya diproses sekali (diperiksa SETELAH
    // baris titik dikunci agar dua kiriman bersamaan tidak sama-sama lolos).
    if (idEks) {
      const dup = await queryOne('SELECT id FROM nurse_call_event WHERE sumber = ? AND id_eksternal = ?', [sumber, idEks], conn);
      if (dup) return { hasil: 'DIABAIKAN', pesan: 'Event duplikat (sudah diterima)' };
    }
    if (!titik || !titik.aktif) return catat({ sumber, idEks, titikKode, jenis, waktu, hasil: 'GALAT', pesan: titik ? 'Titik panggil nonaktif' : 'Titik panggil tidak terdaftar', remote }, conn);
    await query('UPDATE nurse_call_titik SET terakhir_event_at = ? WHERE id = ?', [waktu, titik.id], conn);
    const buka = await queryOne(`SELECT * FROM nurse_call_panggilan WHERE titik_id = ? AND status IN (?) FOR UPDATE`, [titik.id, TERBUKA], conn);
    const petugas = e.petugas ? String(e.petugas).slice(0, 80) : null;
    let hasil;
    if (['PANGGIL', 'DARURAT', 'TOILET'].includes(jenis)) {
      if (buka) {
        if (jenis === 'DARURAT' && buka.jenis !== 'DARURAT') {
          await query("UPDATE nurse_call_panggilan SET jenis = 'DARURAT' WHERE id = ?", [buka.id], conn);
          hasil = { hasil: 'DIPROSES', pesan: 'Panggilan dinaikkan menjadi DARURAT', p: { ...buka, jenis: 'DARURAT' } };
        } else hasil = { hasil: 'DIABAIKAN', pesan: 'Titik masih punya panggilan terbuka', p: null, panggilanId: buka.id };
      } else {
        const bed = titik.tempat_tidur_id ? await queryOne('SELECT t.kunjungan_id, km.id AS kamar_id FROM tempat_tidur t JOIN kamar km ON km.id = t.kamar_id WHERE t.id = ?', [titik.tempat_tidur_id], conn) : null;
        const jenisPanggil = jenis === 'PANGGIL' && titik.jenis_titik === 'TOILET' ? 'TOILET' : jenis;
        const r = await query(
          `INSERT INTO nurse_call_panggilan (titik_id, unit_id, kamar_id, tempat_tidur_id, kunjungan_id, jenis, status, sumber, dipanggil_at)
           VALUES (?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?)`,
          [titik.id, titik.unit_id, titik.kamar_id ?? bed?.kamar_id ?? null, titik.tempat_tidur_id, bed?.kunjungan_id ?? null, jenisPanggil, sumber, waktu],
          conn,
        );
        hasil = { hasil: 'DIPROSES', pesan: `Panggilan ${jenisPanggil} dibuka`, p: await queryOne('SELECT * FROM nurse_call_panggilan WHERE id = ?', [r.insertId], conn) };
      }
    } else if (!buka) {
      hasil = { hasil: 'DIABAIKAN', pesan: 'Tidak ada panggilan terbuka pada titik ini', p: null };
    } else {
      const w = String(waktu) < String(buka.dipanggil_at) ? String(buka.dipanggil_at) : waktu;
      if (jenis === 'HADIR') {
        if (buka.hadir_at) hasil = { hasil: 'DIABAIKAN', pesan: 'Kehadiran sudah tercatat', p: null, panggilanId: buka.id };
        else {
          await query("UPDATE nurse_call_panggilan SET status = 'HADIR', hadir_at = ?, respon_detik = ?, petugas_eksternal = COALESCE(?, petugas_eksternal) WHERE id = ?", [w, detik(buka.dipanggil_at, w), petugas, buka.id], conn);
          hasil = { hasil: 'DIPROSES', pesan: 'Petugas hadir', p: { ...buka, status: 'HADIR' } };
        }
      } else if (jenis === 'RESET') {
        const hadir = buka.hadir_at ?? w;
        await query(
          `UPDATE nurse_call_panggilan SET status = 'SELESAI', hadir_at = ?, respon_detik = ?, selesai_at = ?, durasi_detik = ?, ditutup_oleh = 'PERANGKAT', petugas_eksternal = COALESCE(?, petugas_eksternal) WHERE id = ?`,
          [hadir, detik(buka.dipanggil_at, hadir), w, detik(buka.dipanggil_at, w), petugas, buka.id],
          conn,
        );
        hasil = { hasil: 'DIPROSES', pesan: 'Panggilan selesai (reset di bed)', p: { ...buka, status: 'SELESAI' } };
      } else {
        await query("UPDATE nurse_call_panggilan SET status = 'BATAL', selesai_at = ?, ditutup_oleh = 'PERANGKAT' WHERE id = ?", [w, buka.id], conn);
        hasil = { hasil: 'DIPROSES', pesan: 'Panggilan dibatalkan sistem nurse call', p: { ...buka, status: 'BATAL' } };
      }
    }
    const panggilanId = hasil.p?.id ?? hasil.panggilanId ?? null;
    await catat({ sumber, idEks, titikKode, jenis, waktu, hasil: hasil.hasil, pesan: hasil.pesan, remote, panggilanId }, conn);
    if (hasil.p) {
      const p = hasil.p;
      setImmediate(() => umumkan(p));
    }
    return { hasil: hasil.hasil, pesan: hasil.pesan, ...(panggilanId ? { panggilan_id: Number(panggilanId) } : {}) };
  });
}

async function catat({ sumber, idEks, titikKode, jenis, waktu, hasil, pesan, remote, panggilanId = null }, conn) {
  try {
    await query(
      'INSERT INTO nurse_call_event (sumber, id_eksternal, titik_kode, jenis_event, waktu_event, panggilan_id, hasil, pesan, remote) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [sumber, idEks, titikKode, jenis, waktu, panggilanId, hasil, String(pesan).slice(0, 255), remote ? String(remote).slice(0, 64) : null],
      conn,
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return { hasil: 'DIABAIKAN', pesan: 'Event duplikat (sudah diterima)' };
    throw err;
  }
  return { hasil, pesan };
}

/** Catat event masuk yang tidak dapat dibaca sama sekali (mis. payload MQTT bukan JSON). */
export async function catatGalatMasuk(sumber, remote, pesan) {
  await catat({ sumber, idEks: null, titikKode: '?', jenis: '?', waktu: formatDateTime(), hasil: 'GALAT', pesan, remote });
}

// =============================================================================
// AKSI PETUGAS DI SIMRS
// =============================================================================
async function kunciPanggilan(conn, id, user) {
  const p = await queryOne('SELECT * FROM nurse_call_panggilan WHERE id = ? FOR UPDATE', [id], conn);
  if (!p) throw NotFound('Panggilan');
  if (isUnitRestricted(user) && !user.unitIds.map(Number).includes(Number(p.unit_id))) throw Object.assign(Forbidden('Panggilan ini bukan di unit kerja Anda'), { code: 'BUKAN_UNIT' });
  return p;
}

/**
 * @param {'TANGGAPI'|'HADIR'|'SELESAI'|'BATAL'} aksi
 */
export async function aksiPetugas(id, aksi, user, { catatan = null } = {}) {
  const p = await transaction(async (conn) => {
    const p = await kunciPanggilan(conn, id, user);
    if (!TERBUKA.includes(p.status)) throw Conflict(`Panggilan sudah ${p.status.toLowerCase()}`);
    const kini = formatDateTime();
    if (aksi === 'TANGGAPI') {
      if (p.status !== 'AKTIF') throw Conflict('Panggilan sudah ditanggapi');
      await query("UPDATE nurse_call_panggilan SET status = 'DITANGGAPI', ditanggapi_at = ?, ditanggapi_by = ? WHERE id = ?", [kini, user.id, id], conn);
    } else if (aksi === 'HADIR') {
      if (p.hadir_at) throw Conflict('Kehadiran sudah tercatat');
      await query("UPDATE nurse_call_panggilan SET status = 'HADIR', hadir_at = ?, hadir_by = ?, respon_detik = ? WHERE id = ?", [kini, user.id, detik(p.dipanggil_at, kini), id], conn);
    } else if (aksi === 'SELESAI') {
      // Petugas menyatakan sudah di bed pasien: bila hadir belum tercatat, waktu selesai = waktu hadir.
      const hadir = p.hadir_at ?? kini;
      await query(
        `UPDATE nurse_call_panggilan SET status = 'SELESAI', hadir_at = ?, hadir_by = COALESCE(hadir_by, ?), respon_detik = ?, selesai_at = ?, selesai_by = ?, durasi_detik = ?, ditutup_oleh = 'PETUGAS', catatan = COALESCE(?, catatan) WHERE id = ?`,
        [hadir, user.id, detik(p.dipanggil_at, hadir), kini, user.id, detik(p.dipanggil_at, kini), catatan, id],
        conn,
      );
    } else {
      await query("UPDATE nurse_call_panggilan SET status = 'BATAL', selesai_at = ?, selesai_by = ?, ditutup_oleh = 'PETUGAS', catatan = ? WHERE id = ?", [kini, user.id, catatan, id], conn);
    }
    return queryOne('SELECT * FROM nurse_call_panggilan WHERE id = ?', [id], conn);
  });
  setImmediate(() => umumkan(p));
  return p;
}

// =============================================================================
// DAFTAR, LAPORAN, CAKUPAN K04
// =============================================================================
const SELECT_PANGGILAN = `
  SELECT c.*, t.kode AS titik_kode, t.nama AS titik_nama, t.jenis_titik, u.nama AS unit_nama, km.nama AS kamar_nama, tt.kode AS bed_kode,
         p.nama AS pasien_nama, p.no_rm, p.is_rahasia, gt.nama AS ditanggapi_nama, gh.nama AS hadir_nama, gs.nama AS selesai_nama
    FROM nurse_call_panggilan c
    JOIN nurse_call_titik t ON t.id = c.titik_id
    JOIN unit u ON u.id = c.unit_id
    LEFT JOIN kamar km ON km.id = c.kamar_id
    LEFT JOIN tempat_tidur tt ON tt.id = c.tempat_tidur_id
    LEFT JOIN kunjungan k ON k.id = c.kunjungan_id
    LEFT JOIN pasien p ON p.id = k.pasien_id
    LEFT JOIN pengguna gt ON gt.id = c.ditanggapi_by
    LEFT JOIN pengguna gh ON gh.id = c.hadir_by
    LEFT JOIN pengguna gs ON gs.id = c.selesai_by`;

function samarkan(r, user) {
  const rahasia = Boolean(r.is_rahasia) && !hasPermission(user.izin, 'akses.rahasia');
  const { is_rahasia: _r, ...rest } = r;
  return rahasia ? { ...rest, pasien_nama: 'Pasien rahasia', no_rm: null } : rest;
}

function filterUnit(user, unitId, where, params, kolom = 'c.unit_id') {
  if (unitId) {
    where.push(`${kolom} = ?`);
    params.push(unitId);
  }
  if (isUnitRestricted(user)) {
    where.push(`${kolom} IN (?)`);
    params.push(user.unitIds.map(Number));
  }
}

export async function panggilanAktif(user, { unitId } = {}) {
  const where = ['c.status IN (?)'];
  const params = [TERBUKA];
  filterUnit(user, unitId, where, params);
  const cfg = await cfgNurseCall();
  const rows = await query(`${SELECT_PANGGILAN} WHERE ${where.join(' AND ')} ORDER BY c.jenis = 'DARURAT' DESC, c.dipanggil_at ASC LIMIT 200`, params);
  return { rows: rows.map((r) => samarkan(r, user)), target_respon_detik: cfg.targetDetik, server_waktu: formatDateTime() };
}

export async function daftarPanggilan(user, { unitId, dari, sampai, status, page = 1, limit = 50 }) {
  const where = ['c.dipanggil_at >= ? AND c.dipanggil_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [`${dari} 00:00:00`, sampai];
  filterUnit(user, unitId, where, params);
  if (status) {
    where.push('c.status = ?');
    params.push(status);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    query(`${SELECT_PANGGILAN} ${w} ORDER BY c.dipanggil_at DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]),
    queryOne(`SELECT COUNT(*) AS n FROM nurse_call_panggilan c ${w}`, params),
  ]);
  return { rows: rows.map((r) => samarkan(r, user)), total: Number(total.n) };
}

/** Persentil (metode nearest-rank) dari daftar angka terurut naik. */
export function persentil(urut, p) {
  if (!urut.length) return null;
  const idx = Math.max(0, Math.ceil((p / 100) * urut.length) - 1);
  return urut[Math.min(idx, urut.length - 1)];
}

/** Statistik waktu respons (fungsi murni — diuji). */
export function statistikRespon(panggilan, targetDetik) {
  const respon = panggilan.filter((p) => p.respon_detik != null && p.status !== 'BATAL').map((p) => Number(p.respon_detik)).sort((a, b) => a - b);
  const tidakTertangani = panggilan.filter((p) => p.status === 'KEDALUWARSA').length;
  const batal = panggilan.filter((p) => p.status === 'BATAL').length;
  const terbuka = panggilan.filter((p) => TERBUKA.includes(p.status)).length;
  const dalamTarget = respon.filter((r) => r <= targetDetik).length;
  return {
    jumlah: panggilan.length,
    darurat: panggilan.filter((p) => p.jenis === 'DARURAT').length,
    toilet: panggilan.filter((p) => p.jenis === 'TOILET').length,
    ditangani: respon.length,
    tidak_tertangani: tidakTertangani,
    batal,
    terbuka,
    rata_detik: respon.length ? Math.round(respon.reduce((a, b) => a + b, 0) / respon.length) : null,
    median_detik: persentil(respon, 50),
    p90_detik: persentil(respon, 90),
    maks_detik: respon.length ? respon.at(-1) : null,
    persen_dalam_target: respon.length ? Math.round((dalamTarget / respon.length) * 1000) / 10 : null,
  };
}

/**
 * Shift dari master jadwal dinas SDM (sdm_shift: P/S/M, jam mulai–selesai, boleh melewati tengah malam).
 * @param {string} waktu "YYYY-MM-DD HH:MM:SS"
 */
export function shiftDari(waktu, shifts) {
  const jam = String(waktu).slice(11, 16);
  for (const s of shifts) {
    const a = String(s.jam_mulai).slice(0, 5);
    const b = String(s.jam_selesai).slice(0, 5);
    if (a <= b ? jam >= a && jam < b : jam >= a || jam < b) return s.kode;
  }
  return 'LAIN';
}

export async function laporan(user, { unitId, dari, sampai }) {
  const cfg = await cfgNurseCall();
  const where = ['c.dipanggil_at >= ? AND c.dipanggil_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [`${dari} 00:00:00`, sampai];
  filterUnit(user, unitId, where, params);
  const rows = await query(
    `SELECT c.id, c.unit_id, u.nama AS unit_nama, c.jenis, c.status, c.dipanggil_at, c.respon_detik FROM nurse_call_panggilan c JOIN unit u ON u.id = c.unit_id
      WHERE ${where.join(' AND ')} LIMIT 200000`,
    params,
  );
  // Shift dinas perawat = master shift SDM (bukan shift libur / non-shift).
  const shifts = await query("SELECT kode, nama, jam_mulai, jam_selesai FROM sdm_shift WHERE aktif = 1 AND is_libur = 0 AND jam_mulai IS NOT NULL AND jam_selesai IS NOT NULL AND kode <> 'N' ORDER BY jam_mulai");
  const perUnit = new Map();
  const perShift = new Map();
  for (const r of rows) {
    if (!perUnit.has(r.unit_id)) perUnit.set(r.unit_id, { unit_id: r.unit_id, unit_nama: r.unit_nama, data: [] });
    perUnit.get(r.unit_id).data.push(r);
    const sh = shiftDari(r.dipanggil_at, shifts);
    const kunci = `${r.unit_id}|${sh}`;
    if (!perShift.has(kunci)) perShift.set(kunci, { unit_id: r.unit_id, unit_nama: r.unit_nama, shift: sh, data: [] });
    perShift.get(kunci).data.push(r);
  }
  const namaShift = Object.fromEntries(shifts.map((s) => [s.kode, `${s.nama} (${String(s.jam_mulai).slice(0, 5)}–${String(s.jam_selesai).slice(0, 5)})`]));
  return {
    periode: { dari, sampai },
    target_respon_detik: cfg.targetDetik,
    total: statistikRespon(rows, cfg.targetDetik),
    per_unit: [...perUnit.values()].map((u) => ({ unit_id: u.unit_id, unit_nama: u.unit_nama, ...statistikRespon(u.data, cfg.targetDetik) })).sort((a, b) => a.unit_nama.localeCompare(b.unit_nama)),
    per_shift: [...perShift.values()]
      .map((s) => ({ unit_id: s.unit_id, unit_nama: s.unit_nama, shift: s.shift, shift_nama: namaShift[s.shift] ?? 'Di luar jam shift', ...statistikRespon(s.data, cfg.targetDetik) }))
      .sort((a, b) => a.unit_nama.localeCompare(b.unit_nama) || a.shift.localeCompare(b.shift)),
  };
}

/**
 * Cakupan nurse call per TT untuk bukti KRIS K04 ("setiap tempat tidur memiliki minimal 2 kotak
 * kontak dan nurse call"): TT aktif, TT yang punya titik panggil BED aktif, dan TT yang titiknya
 * mengirim event dalam `hari` terakhir (bukti berfungsi). Kotak kontak tetap dinilai manual di modul KRIS.
 */
export async function cakupanK04(user, { unitId, hari = 30 }) {
  const where = ["u.jenis IN ('RAWAT_INAP','ICU')", 'km.aktif = 1', 'km.deleted_at IS NULL'];
  const params = [hari];
  filterUnit(user, unitId, where, params, 'km.unit_id');
  const rows = await query(
    `SELECT km.id AS kamar_id, km.kode AS kamar_kode, km.nama AS kamar_nama, u.id AS unit_id, u.nama AS unit_nama,
            tt.id AS bed_id, tt.kode AS bed_kode,
            (SELECT COUNT(*) FROM nurse_call_titik t WHERE t.tempat_tidur_id = tt.id AND t.aktif = 1 AND t.jenis_titik = 'BED') AS titik,
            (SELECT MAX(t.terakhir_event_at) FROM nurse_call_titik t WHERE t.tempat_tidur_id = tt.id AND t.aktif = 1) AS terakhir_event,
            EXISTS (SELECT 1 FROM nurse_call_titik t WHERE t.tempat_tidur_id = tt.id AND t.aktif = 1 AND t.terakhir_event_at >= NOW() - INTERVAL ? DAY) AS berfungsi
       FROM kamar km JOIN unit u ON u.id = km.unit_id JOIN tempat_tidur tt ON tt.kamar_id = km.id AND tt.aktif = 1
      WHERE ${where.join(' AND ')}
      ORDER BY u.nama, km.nama, tt.kode
      LIMIT 5000`,
    params,
  );
  const kamar = new Map();
  for (const r of rows) {
    if (!kamar.has(r.kamar_id)) kamar.set(r.kamar_id, { kamar_id: r.kamar_id, kamar_kode: r.kamar_kode, kamar_nama: r.kamar_nama, unit_id: r.unit_id, unit_nama: r.unit_nama, jumlah_tt: 0, tt_bertitik: 0, tt_berfungsi: 0, tt_tanpa_titik: [] });
    const k = kamar.get(r.kamar_id);
    k.jumlah_tt++;
    if (Number(r.titik) > 0) k.tt_bertitik++;
    else k.tt_tanpa_titik.push(r.bed_kode);
    if (Number(r.berfungsi)) k.tt_berfungsi++;
  }
  const daftar = [...kamar.values()].map((k) => ({ ...k, lengkap: k.jumlah_tt > 0 && k.tt_bertitik === k.jumlah_tt }));
  return {
    hari,
    ringkasan: {
      kamar: daftar.length,
      kamar_lengkap: daftar.filter((k) => k.lengkap).length,
      tt: daftar.reduce((a, k) => a + k.jumlah_tt, 0),
      tt_bertitik: daftar.reduce((a, k) => a + k.tt_bertitik, 0),
      tt_berfungsi: daftar.reduce((a, k) => a + k.tt_berfungsi, 0),
    },
    kamar: daftar,
  };
}

/**
 * Pekerja: tutup panggilan terbuka yang melewati batas jam. Belum ada kehadiran → KEDALUWARSA (dihitung
 * "tidak tertangani"); sudah hadir tetapi lupa di-reset → SELESAI oleh SISTEM (waktu respons tetap dihitung).
 */
export async function tutupKedaluwarsa() {
  const cfg = await cfgNurseCall();
  const lama = await query('SELECT * FROM nurse_call_panggilan WHERE status IN (?) AND dipanggil_at < NOW() - INTERVAL ? MINUTE LIMIT 500', [TERBUKA, Math.round(cfg.autoTutupJam * 60)]);
  for (const p of lama) {
    const status = p.hadir_at ? 'SELESAI' : 'KEDALUWARSA';
    const r = await query("UPDATE nurse_call_panggilan SET status = ?, selesai_at = NOW(), ditutup_oleh = 'SISTEM' WHERE id = ? AND status IN (?)", [status, p.id, TERBUKA]);
    if (r.affectedRows) umumkan({ ...p, status });
  }
  return lama.length;
}
