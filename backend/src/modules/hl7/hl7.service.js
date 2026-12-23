/**
 * LAYANAN GATEWAY HL7 v2 / ASTM — antrean kirim ORM^O01, worker coba ulang, pendengar
 * ORU^R01 (MLLP) & ASTM E1394 (E1381/TCP), pencatatan pesan tersamar (hl7_pesan).
 *
 * Alur keluar:
 *   order LAB diterima (event penunjang.diterima)            → ORM^O01 NW ke LIS
 *   ACSN radiologi siap (event imaging.acsn_siap, P1-04)     → ORM^O01 NW ke broker MWL/RIS
 *   order dibatalkan (event penunjang.batal)                 → ORM^O01 CA (bila NW pernah terkirim)
 *   ACK AA/CA → TERKIRIM · AE/AR → DITOLAK (tidak diulang) · gangguan jaringan → coba ulang
 *   (backoff 1,2,4,…,60 menit; maks 6×) lalu GAGAL.
 * Alur masuk: ORU^R01 → hasil lab (simpanHasilLab, flag dihitung ulang server) / laporan radiologi
 *   (simpanHasilTeks, item dicocokkan lewat ACSN OBR-18); OBX besaran dosis berkode DCM/SIMRS → rekam dosis
 *   radiasi pasien (N1-12, penunjang/dosis-radiasi.service.js). Hasil tetap DIPROSES — wajib validasi
 *   petugas/dokter. Setiap pesan dibalas ACK (AA/AE/AR).
 */
import { query, queryOne } from '../../db/pool.js';
import { getIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { jalankanPekerja } from '../../core/pekerja.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { simpanHasilLab, simpanHasilTeks } from '../penunjang/penunjang.service.js';
import { simpanDosisDariObx } from '../penunjang/dosis-radiasi.service.js';
import { kodeDosisDikenal } from '../penunjang/dosis-radiasi.rules.js';
import { petakanHasilLab } from '../lis/lis.mapping.js';
import * as H from './hl7.js';
import { buatServerMllp, buatServerTcp, daftarIp, kirimMllp } from './mllp.js';
import { PenerimaAstm, parseAstm, samarkanAstm } from './astm.js';

export const MAKS_PERCOBAAN = 6;
const TUJUAN_JENIS = { LAB: 'LIS', RADIOLOGI: 'RIS' };
const logKonsol = (m) => console.log(`[hl7] ${m}`);

const angka = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/** Konfigurasi gateway (aktif + nilai bawaan). */
export async function cfgGateway() {
  const cfg = await getIntegrasi('HL7_GATEWAY');
  const k = cfg.konfigurasi ?? {};
  return {
    aktif: cfg.aktif,
    mode: cfg.mode,
    lis: { host: String(k.lis_host ?? '').trim(), port: angka(k.lis_port, 2575), app: k.lis_app || 'LIS' },
    ris: { host: String(k.ris_host ?? '').trim(), port: angka(k.ris_port, 2576), app: k.ris_app || 'MWL' },
    // ADT keluar (N2-37): kirim A01/A04/A08/A03/A40 ke LIS dan/atau RIS-broker PACS.
    adt: { lis: Boolean(k.adt_lis), ris: Boolean(k.adt_ris) },
    sendingApp: k.sending_app || 'SIMRS',
    sendingFacility: k.sending_facility || 'RS',
    versi: /^2\.\d(\.\d)?$/.test(String(k.versi ?? '')) ? String(k.versi) : H.VERSI_DEFAULT,
    timeoutMs: Math.min(60_000, angka(k.timeout_ms, 10_000)),
    listen: {
      aktif: Boolean(k.listen_aktif),
      host: String(k.listen_host ?? '').trim() || '0.0.0.0',
      port: angka(k.listen_port, 2575),
      astmPort: Number(k.astm_port) > 0 ? Number(k.astm_port) : null,
      izinkan: daftarIp(k.ip_diizinkan),
      maksByte: Math.min(8 * 1024, angka(k.maks_kb, 1024)) * 1024,
    },
  };
}

// =============================================================================
// PEMBANGUN ORM DARI DATABASE
// =============================================================================
async function muatOrder(orderId) {
  const o = await queryOne(
    `SELECT o.id, o.no_order, o.jenis, o.status, o.prioritas, o.diagnosa_klinis, o.catatan, o.waktu_order,
            k.no_registrasi, k.jenis AS kunjungan_jenis, u.kode AS unit_kode, u.nama AS unit_nama,
            p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, p.jenis_kelamin,
            n.kode AS dokter_kode, ${NAMA_NAKES_SQL('n')} AS dokter_nama
       FROM order_penunjang o
       JOIN kunjungan k ON k.id = o.kunjungan_id
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       LEFT JOIN nakes n ON n.id = o.dokter_pengirim_id
      WHERE o.id = ?`,
    [orderId],
  );
  if (!o) return null;
  o.items = await query(
    `SELECT oi.id, oi.status, oi.acsn, l.kode, l.nama, l.loinc, l.dicom_modalitas AS modalitas
       FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
      WHERE oi.order_id = ? ORDER BY oi.id`,
    [orderId],
  );
  return o;
}

/** Bangun teks ORM^O01 untuk order (kontrol NW/CA) dengan control id tertentu. */
export function ormDariOrder(o, kontrol, cid, cfg) {
  const tujuan = TUJUAN_JENIS[o.jenis];
  const items = o.items.filter((it) => (kontrol === 'CA' ? true : it.status !== 'BATAL'));
  return H.bangunOrm({
    tujuan,
    kontrol,
    controlId: cid,
    versi: cfg.versi,
    sendingApp: cfg.sendingApp,
    sendingFacility: cfg.sendingFacility,
    receivingApp: tujuan === 'LIS' ? cfg.lis.app : cfg.ris.app,
    pasien: { no_rm: o.no_rm, nama: o.pasien_nama, tanggal_lahir: o.tanggal_lahir, jenis_kelamin: o.jenis_kelamin },
    kunjungan: { no_registrasi: o.no_registrasi, jenis: o.kunjungan_jenis, unit_kode: o.unit_kode, unit_nama: o.unit_nama },
    order: { no_order: o.no_order, prioritas: o.prioritas, waktu_order: o.waktu_order, diagnosa_klinis: o.diagnosa_klinis, dokter_kode: o.dokter_kode, dokter_nama: o.dokter_nama },
    items: items.map((it) => ({ id: it.id, kode: it.kode, nama: it.nama, loinc: it.loinc, acsn: it.acsn, modalitas: it.modalitas })),
  });
}

async function setMwl(orderId, status, error = null, { hanyaDari } = {}) {
  const syarat = hanyaDari ? ` AND mwl_status IN (${hanyaDari.map(() => '?').join(',')})` : '';
  await query(
    `UPDATE imaging_pantau SET mwl_status = ?, mwl_error = ?, mwl_terkirim_at = IF(? = 'TERKIRIM', NOW(), mwl_terkirim_at) WHERE order_id = ?${syarat}`,
    [status, error ? String(error).slice(0, 500) : null, status, orderId, ...(hanyaDari ?? [])],
  ).catch(() => null); // tabel imaging_pantau (migrasi 611) mungkin belum ada di DB lama
}

/**
 * Antrekan ORM untuk satu order. Mengembalikan { id, status } atau { lewati: alasan }.
 * Idempoten untuk NW: order yang sudah punya NW PENDING/PROSES/TERKIRIM tidak diantrekan lagi
 * kecuali `paksa` (tombol "Kirim ulang order").
 */
export async function antrekanOrder(orderId, kontrol = 'NW', { penggunaId = null, paksa = false } = {}) {
  const cfg = await cfgGateway();
  if (!cfg.aktif) return { lewati: 'Gateway HL7 belum diaktifkan (Konsol Sistem → Integrasi)' };
  const o = await muatOrder(orderId);
  if (!o) return { lewati: 'Order tidak ditemukan' };
  const tujuan = TUJUAN_JENIS[o.jenis];
  if (!tujuan) return { lewati: `Jenis order ${o.jenis} tidak dikirim lewat HL7` };
  const target = tujuan === 'LIS' ? cfg.lis : cfg.ris;
  if (!target.host) return { lewati: `Host ${tujuan} belum diisi` };

  const sebelumnya = await query("SELECT id, kontrol, status FROM hl7_pesan WHERE arah = 'KELUAR' AND order_id = ? ORDER BY id", [orderId]);
  if (kontrol === 'NW') {
    if (o.status === 'BATAL') return { lewati: 'Order sudah dibatalkan' };
    if (tujuan === 'RIS' && o.items.some((it) => it.status !== 'BATAL' && !it.acsn)) return { lewati: 'ACSN item radiologi belum dibuat' };
    const ada = sebelumnya.find((r) => r.kontrol === 'NW' && ['PENDING', 'PROSES', 'TERKIRIM'].includes(r.status));
    if (ada && !paksa) return { id: ada.id, status: ada.status, sudahAda: true };
  } else {
    // Batal: NW yang belum sempat terkirim cukup dibatalkan; CA hanya bila NW pernah sampai.
    await query("UPDATE hl7_pesan SET status = 'BATAL', error = 'Order dibatalkan sebelum terkirim' WHERE arah = 'KELUAR' AND order_id = ? AND kontrol = 'NW' AND status = 'PENDING'", [orderId]);
    if (!sebelumnya.some((r) => r.kontrol === 'NW' && r.status === 'TERKIRIM')) return { lewati: 'Order belum pernah terkirim — pembatalan tidak perlu dikirim' };
    if (sebelumnya.some((r) => r.kontrol === 'CA' && ['PENDING', 'PROSES', 'TERKIRIM'].includes(r.status)) && !paksa) return { lewati: 'Pembatalan sudah diantrekan' };
  }
  const cid = H.controlId('O');
  const teks = ormDariOrder(o, kontrol, cid, cfg);
  const r = await query(
    `INSERT INTO hl7_pesan (arah, protokol, tipe, kontrol, tujuan, control_id, order_id, no_order, status, payload, created_by)
     VALUES ('KELUAR', 'HL7', 'ORM^O01', ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
    [kontrol, tujuan, cid, o.id, o.no_order, H.samarkanHl7(teks), penggunaId],
  );
  if (tujuan === 'RIS' && kontrol === 'NW') await setMwl(o.id, 'PENDING', null, { hanyaDari: ['TIDAK_AKTIF', 'PENDING', 'GAGAL', 'DITOLAK'] });
  return { id: r.insertId, status: 'PENDING' };
}

/**
 * Kirim satu baris antrean (diklaim atomik PENDING → PROSES). Mengembalikan status akhir
 * atau null bila baris sedang diproses pihak lain.
 */
export async function kirimPesan(id, { penggunaId = null } = {}) {
  const klaim = await query("UPDATE hl7_pesan SET status = 'PROSES' WHERE id = ? AND arah = 'KELUAR' AND status = 'PENDING'", [id]);
  if (!klaim.affectedRows) return null;
  const row = await queryOne('SELECT * FROM hl7_pesan WHERE id = ?', [id]);
  const mulai = Date.now();
  const cfg = await cfgGateway();
  const simpan = (patch) => {
    const cols = Object.keys(patch);
    return query(`UPDATE hl7_pesan SET ${cols.map((c) => (patch[c]?.sql ? `${c} = ${patch[c].sql}` : `${c} = ?`)).join(', ')} WHERE id = ?`, [
      ...cols.filter((c) => !patch[c]?.sql).map((c) => patch[c]),
      id,
    ]);
  };
  if (!cfg.aktif) {
    await simpan({ status: 'PENDING', error: 'Gateway HL7 belum aktif', next_attempt_at: { sql: 'DATE_ADD(NOW(), INTERVAL 30 MINUTE)' } });
    return 'PENDING';
  }
  const adt = String(row.tipe).startsWith('ADT');
  let o = null;
  let teks;
  if (adt) {
    try {
      teks = await adtDariPesan(row, cfg);
    } catch (e) {
      teks = null;
      await simpan({ status: 'GAGAL', attempts: row.attempts + 1, error: String(e.message).slice(0, 1000) });
      return 'GAGAL';
    }
    if (!teks) {
      await simpan({ status: 'GAGAL', error: 'Pasien/kunjungan sudah tidak ada' });
      return 'GAGAL';
    }
  } else {
    o = await muatOrder(row.order_id);
    if (!o) {
      await simpan({ status: 'GAGAL', error: 'Order sudah tidak ada' });
      return 'GAGAL';
    }
    teks = ormDariOrder(o, row.kontrol, row.control_id, cfg);
  }
  const label = adt ? `${row.tipe} ${row.kunjungan_id ? `kunjungan#${row.kunjungan_id}` : `pasien#${row.pasien_id}`}` : o.no_order;
  const target = row.tujuan === 'LIS' ? cfg.lis : cfg.ris;
  const attempts = row.attempts + 1;
  let status;
  try {
    if (!target.host) throw Object.assign(new Error(`Host ${row.tujuan} belum diisi`), { kode: 'KONFIG' });
    const balas = await kirimMllp({ host: target.host, port: target.port, pesan: teks, timeoutMs: cfg.timeoutMs });
    let ack;
    try {
      ack = H.bacaAck(balas);
    } catch (e) {
      throw Object.assign(new Error(`Balasan bukan ACK yang valid: ${e.message}`), { kode: 'ACK' });
    }
    status = ['AA', 'CA'].includes(ack.kode) ? 'TERKIRIM' : 'DITOLAK';
    await simpan({
      status,
      attempts,
      ack_code: ack.kode.slice(0, 4),
      ack_pesan: ack.teks ? ack.teks.slice(0, 255) : null,
      error: status === 'DITOLAK' ? `Ditolak ${row.tujuan}: ${ack.teks || ack.kode}`.slice(0, 1000) : null,
      durasi_ms: Date.now() - mulai,
      payload: H.samarkanHl7(teks),
      terkirim_at: { sql: 'NOW()' },
    });
    await logIntegrasi({ kode: 'HL7_GATEWAY', method: 'MLLP', endpoint: `${row.tujuan} ${row.tipe} ${row.kontrol}`, statusHttp: null, kodeRespon: ack.kode, pesan: `${label} ${status}${ack.teks ? `: ${ack.teks}` : ''}`, durasiMs: Date.now() - mulai, penggunaId });
    if (!adt && row.tujuan === 'RIS') {
      if (row.kontrol === 'CA') await setMwl(o.id, 'BATAL');
      else await setMwl(o.id, status === 'TERKIRIM' ? 'TERKIRIM' : 'DITOLAK', status === 'DITOLAK' ? ack.teks || ack.kode : null, { hanyaDari: ['TIDAK_AKTIF', 'PENDING', 'GAGAL', 'DITOLAK', 'TERKIRIM'] });
    }
  } catch (err) {
    const final = attempts >= MAKS_PERCOBAAN || err.kode === 'KONFIG' || err.kode === 'ACK';
    status = final ? 'GAGAL' : 'PENDING';
    const menit = Math.min(60, 2 ** (attempts - 1));
    await simpan({
      status,
      attempts,
      error: String(err.message).slice(0, 1000),
      durasi_ms: Date.now() - mulai,
      next_attempt_at: { sql: `DATE_ADD(NOW(), INTERVAL ${Number(menit)} MINUTE)` },
    });
    await logIntegrasi({ kode: 'HL7_GATEWAY', method: 'MLLP', endpoint: `${row.tujuan} ${row.tipe} ${row.kontrol}`, kodeRespon: 'GAGAL', pesan: `${label}: ${err.message}`, durasiMs: Date.now() - mulai, penggunaId });
    if (!adt && row.tujuan === 'RIS' && row.kontrol === 'NW') await setMwl(o.id, final ? 'GAGAL' : 'PENDING', err.message, { hanyaDari: ['TIDAK_AKTIF', 'PENDING', 'GAGAL'] });
  }
  return status;
}

// =============================================================================
// ADT KELUAR (N2-37) — A01/A04/A08/A03/A40 ke LIS dan/atau RIS-broker PACS
// =============================================================================
/** Bangun teks ADT dari data TERKINI untuk satu baris hl7_pesan (dipakai saat kirim & kirim ulang). */
async function adtDariPesan(row, cfg) {
  const event = String(row.kontrol ?? '');
  const p = await queryOne('SELECT id, no_rm, nama, tanggal_lahir, jenis_kelamin, alamat, no_hp FROM pasien WHERE id = ?', [row.pasien_id]);
  if (!p) return null;
  let kunjungan = null;
  if (row.kunjungan_id) {
    const k = await queryOne(
      `SELECT k.no_registrasi, k.jenis, k.waktu_daftar, k.waktu_selesai, u.kode AS unit_kode, u.nama AS unit_nama,
              km.nama AS kamar, tt.kode AS bed, n.kode AS dokter_kode, ${NAMA_NAKES_SQL('n')} AS dokter_nama
         FROM kunjungan k JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes n ON n.id = k.dokter_id
         LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id
        WHERE k.id = ?`,
      [row.kunjungan_id],
    );
    if (!k) return null;
    kunjungan = k;
  }
  const konteks = typeof row.konteks === 'string' ? JSON.parse(row.konteks) : (row.konteks ?? {});
  const tujuanApp = row.tujuan === 'LIS' ? cfg.lis.app : cfg.ris.app;
  return H.bangunAdt({
    event,
    controlId: row.control_id,
    versi: cfg.versi,
    sendingApp: cfg.sendingApp,
    sendingFacility: cfg.sendingFacility,
    receivingApp: tujuanApp,
    pasien: { no_rm: p.no_rm, nama: p.nama, tanggal_lahir: p.tanggal_lahir, jenis_kelamin: p.jenis_kelamin, alamat: p.alamat, no_hp: p.no_hp },
    kunjungan,
    mrg: event === 'A40' ? { no_rm: konteks?.mrg_no_rm } : null,
  });
}

/**
 * Antrekan & kirim ADT ke setiap tujuan yang diaktifkan (LIS / RIS-PACS).
 * @param {'A01'|'A04'|'A08'|'A03'|'A40'} event
 * @returns {Promise<{ lewati?: string, pesan?: { id:number, tujuan:string, status:string }[] }>}
 */
export async function antrekanAdt(event, { pasienId, kunjunganId = null, konteks = null, penggunaId = null } = {}) {
  if (!H.ADT_EVENT[event]) return { lewati: `Event ADT ${event} tidak didukung` };
  const cfg = await cfgGateway();
  if (!cfg.aktif) return { lewati: 'Gateway HL7 belum diaktifkan (Konsol Sistem → Integrasi)' };
  const tujuan = [cfg.adt.lis && cfg.lis.host ? 'LIS' : null, cfg.adt.ris && cfg.ris.host ? 'RIS' : null].filter(Boolean);
  if (!tujuan.length) return { lewati: 'Pengiriman ADT belum diaktifkan untuk LIS/RIS (atau host kosong)' };
  const pesan = [];
  for (const t of tujuan) {
    const cid = H.controlId('D');
    const row = { tipe: `ADT^${event}`, kontrol: event, tujuan: t, control_id: cid, pasien_id: pasienId, kunjungan_id: kunjunganId, konteks };
    const teks = await adtDariPesan(row, cfg); // validasi lebih awal (mis. A40 tanpa MRG → lempar)
    if (!teks) return { lewati: 'Pasien/kunjungan tidak ditemukan' };
    const r = await query(
      `INSERT INTO hl7_pesan (arah, protokol, tipe, kontrol, tujuan, control_id, pasien_id, kunjungan_id, konteks, status, payload, created_by)
       VALUES ('KELUAR', 'HL7', ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      [row.tipe, event, t, cid, pasienId, kunjunganId, konteks ? JSON.stringify(konteks) : null, H.samarkanHl7(teks), penggunaId],
    );
    pesan.push({ id: r.insertId, tujuan: t, status: (await kirimPesan(r.insertId, { penggunaId })) ?? 'PROSES' });
  }
  return { pesan };
}

/** Antrekan lalu langsung kirim (dipakai pendengar event & tombol manual). */
export async function antrekanDanKirim(orderId, kontrol, opsi = {}) {
  const a = await antrekanOrder(orderId, kontrol, opsi);
  if (a.lewati || a.sudahAda || !a.id) return a;
  const status = await kirimPesan(a.id, opsi);
  return { id: a.id, status: status ?? 'PROSES' };
}

/** Kirim ulang satu pesan keluar (DITOLAK/GAGAL/PENDING) — membangun ulang dari data terkini. */
export async function ulangiPesan(id, penggunaId) {
  const r = await query(
    "UPDATE hl7_pesan SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), error = NULL WHERE id = ? AND arah = 'KELUAR' AND status IN ('PENDING','GAGAL','DITOLAK','TERKIRIM')",
    [id],
  );
  if (!r.affectedRows) return null;
  return kirimPesan(id, { penggunaId });
}

// ---- Worker coba ulang --------------------------------------------------------
let berjalan = false;
export async function jalankanWorker(limit = 20) {
  if (berjalan) return 0;
  berjalan = true;
  try {
    await query("UPDATE hl7_pesan SET status = 'PENDING' WHERE arah = 'KELUAR' AND status = 'PROSES' AND updated_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE)");
    const rows = await query("SELECT id FROM hl7_pesan WHERE arah = 'KELUAR' AND status = 'PENDING' AND next_attempt_at <= NOW() ORDER BY id LIMIT ?", [limit]);
    for (const r of rows) await kirimPesan(r.id);
    return rows.length;
  } catch (e) {
    logKonsol(`worker: ${e.message}`);
    return 0;
  } finally {
    berjalan = false;
  }
}

// =============================================================================
// PESAN MASUK
// =============================================================================
const ringkasNoOrder = (s) => String(s ?? '').trim().slice(0, 30);

async function cariOrder(kandidat) {
  for (const k of kandidat.filter(Boolean)) {
    for (const v of [k, k.replace(/-\d+$/, '')]) {
      const o = await queryOne('SELECT id, no_order, jenis, status FROM order_penunjang WHERE no_order = ?', [ringkasNoOrder(v)]);
      if (o) return o;
    }
  }
  return null;
}

class GalatData extends Error {
  constructor(kode, pesan) {
    super(pesan);
    this.kodeAck = kode;
  }
}

/** Proses ORU^R01 → hasil lab / laporan radiologi. @returns {{ jumlah:number, order:object, catatan:string[] }} */
export async function prosesOru(msg, pengirim) {
  const grup = H.bacaOru(msg);
  if (!grup.length) throw new GalatData('AE', 'ORU tanpa segmen OBR');
  const perOrder = new Map();
  for (const g of grup) {
    const o = await cariOrder([g.no_order, g.filler]);
    if (!o) throw new GalatData('AE', `Order ${g.no_order || g.filler || '(kosong)'} tidak ditemukan`);
    if (!perOrder.has(o.id)) perOrder.set(o.id, { o, grup: [] });
    perOrder.get(o.id).grup.push(g);
  }
  let jumlah = 0;
  const catatan = [];
  let orderUtama = null;
  for (const { o, grup: gs } of perOrder.values()) {
    orderUtama ??= o;
    const obxValid = (g) => g.obx.filter((x) => x.nilai !== '' && !['D', 'X', 'W'].includes(x.status));
    if (o.jenis === 'LAB') {
      const hasil = gs.flatMap(obxValid).map((x) => ({ kode_parameter: x.kode || undefined, loinc: x.sistem === 'LN' ? x.kode : undefined, nilai: x.nilai.slice(0, 100) }));
      const { mapped, tidakCocok } = await petakanHasilLab(o.id, hasil, `HL7: ${pengirim}`);
      if (!mapped.length) throw new GalatData('AE', `Tidak ada parameter yang cocok dengan order ${o.no_order}${tidakCocok.length ? ` (${tidakCocok.slice(0, 5).join(', ')})` : ''}`);
      try {
        await simpanHasilLab(o.id, mapped, { id: null });
      } catch (e) {
        throw new GalatData('AE', e.message);
      }
      jumlah += mapped.length;
      if (tidakCocok.length) catatan.push(`Tidak cocok: ${tidakCocok.join(', ')}`);
    } else if (o.jenis === 'RADIOLOGI') {
      const items = await query("SELECT id, acsn FROM order_penunjang_item WHERE order_id = ? AND status <> 'BATAL' ORDER BY id", [o.id]);
      const isi = [];
      const dosis = []; // [N1-12] OBX besaran dosis (skema DCM/SIMRS) → rekam dosis radiasi pasien
      for (const g of gs) {
        const it = (g.acsn && items.find((x) => x.acsn === g.acsn)) || (items.length === 1 ? items[0] : null);
        if (!it) throw new GalatData('AE', `Item radiologi untuk ACSN ${g.acsn || '(kosong)'} tidak ditemukan pada order ${o.no_order}`);
        const obxDosis = obxValid(g).filter((x) => ['DCM', 'SIMRS'].includes(x.sistem) && kodeDosisDikenal(x.sistem, x.kode));
        const teks = obxValid(g).filter((x) => ['TX', 'FT', 'ST', 'CE', ''].includes(x.tipe) && !obxDosis.includes(x));
        const kesan = teks.filter((x) => /IMP|KESAN|IMPRESSION|CONCLUSION/i.test(`${x.kode} ${x.nama}`)).map((x) => x.nilai).join('\n');
        const hasilTeks = teks.filter((x) => !/IMP|KESAN|IMPRESSION|CONCLUSION/i.test(`${x.kode} ${x.nama}`)).map((x) => x.nilai).join('\n');
        if (obxDosis.length) dosis.push({ itemId: it.id, obx: obxDosis });
        if (!hasilTeks && !kesan) {
          if (obxDosis.length) continue; // pesan berisi dosis saja (tanpa laporan teks)
          throw new GalatData('AE', `Laporan radiologi ACSN ${g.acsn || it.acsn} kosong`);
        }
        isi.push({ order_item_id: it.id, hasil_teks: hasilTeks.slice(0, 60_000) || null, kesan: kesan.slice(0, 60_000) || null });
      }
      try {
        if (isi.length) await simpanHasilTeks(o.id, isi);
        for (const d of dosis) await simpanDosisDariObx(d.itemId, d.obx);
      } catch (e) {
        throw new GalatData('AE', e.message);
      }
      jumlah += isi.length + dosis.length;
      if (dosis.length) catatan.push(`Dosis radiasi tercatat untuk ${dosis.length} pemeriksaan`);
    } else {
      throw new GalatData('AE', `Jenis order ${o.jenis} tidak didukung lewat HL7`);
    }
  }
  return { jumlah, order: orderUtama, catatan };
}

/** Status pendengar (untuk GET /hl7/status). */
export const statistik = { diterima: 0, ditolak: 0, terakhir_at: null };

/**
 * PENANGAN PESAN MASUK TAMBAHAN (didaftarkan modul lain, mis. modules/perangkat: IHE PCD-01 data
 * perangkat & PCD-04 nurse call). Diperiksa SEBELUM alur ORU lab/radiologi:
 *   daftarkanPenanganHl7({ nama, cocok(msg, tipe) → boolean, proses(msg, { pengirim, remote, hl7PesanId }) → { jumlah, pesan } })
 * `proses` boleh melempar Error ber-`kodeAck` ('AE'/'AR') → dibalas ACK sesuai kode.
 */
const penanganMasuk = [];
export function daftarkanPenanganHl7(p) {
  if (!penanganMasuk.some((x) => x.nama === p.nama)) penanganMasuk.push(p);
}

/**
 * Tangani satu pesan HL7 masuk. Mengembalikan teks ACK (atau null untuk ACK yang tak perlu dibalas).
 */
export async function terimaHl7(teks, remote = null) {
  const mulai = Date.now();
  const cfg = await cfgGateway();
  const ackOpt = { sendingApp: cfg.sendingApp, sendingFacility: cfg.sendingFacility };
  let msg;
  try {
    msg = H.parseHl7(teks);
  } catch (e) {
    statistik.ditolak++;
    await query("INSERT INTO hl7_pesan (arah, protokol, tipe, status, ack_code, error, remote, payload) VALUES ('MASUK','HL7',?,'ERROR','AR',?,?,?)", [
      'TIDAK_TERBACA', String(e.message).slice(0, 1000), remote, H.samarkanHl7(teks),
    ]);
    return H.bangunAck(null, 'AR', 'Pesan HL7 tidak dapat dibaca', ackOpt);
  }
  const msh = H.segmen(msg, 'MSH');
  const tipe = [H.nilai(msh, 9, 1, 0, msg.enc), H.nilai(msh, 9, 2, 0, msg.enc)].filter(Boolean).join('^').slice(0, 20) || '?';
  if (tipe.startsWith('ACK')) return null; // ACK tak diminta → tidak dibalas
  const cid = H.nilai(msh, 10, 1, 0, msg.enc).slice(0, 40);
  const pengirim = [H.nilai(msh, 3, 1, 0, msg.enc), H.nilai(msh, 4, 1, 0, msg.enc)].filter(Boolean).join('^').slice(0, 80) || 'TIDAK_DIKENAL';
  const kunci = cid ? `${pengirim}|${cid}`.slice(0, 140) : null;
  const payload = H.samarkanHl7(teks);

  let id;
  try {
    const r = await query(
      "INSERT INTO hl7_pesan (arah, protokol, tipe, control_id, pengirim, kunci_unik, status, remote, payload) VALUES ('MASUK','HL7',?,?,?,?,'PROSES',?,?)",
      [tipe, cid || null, pengirim, kunci, remote, payload],
    );
    id = r.insertId;
  } catch (e) {
    if (e.code !== 'ER_DUP_ENTRY') throw e;
    const lama = await queryOne('SELECT id, status FROM hl7_pesan WHERE kunci_unik = ?', [kunci]);
    if (lama?.status === 'DITERIMA') return H.bangunAck(msh, 'AA', 'Duplikat — pesan ini sudah diterima', ackOpt);
    if (lama?.status === 'PROSES') return H.bangunAck(msh, 'AE', 'Pesan dengan control id ini sedang diproses', ackOpt);
    id = lama.id; // pesan yang dulu galat boleh dikirim ulang dengan control id sama
    await query("UPDATE hl7_pesan SET status = 'PROSES', error = NULL, remote = ?, payload = ? WHERE id = ?", [remote, payload, id]);
  }

  let kode = 'AA';
  let pesan = 'OK';
  const patch = {};
  try {
    const penangan = penanganMasuk.find((p) => p.cocok(msg, tipe));
    if (penangan) {
      const h = await penangan.proses(msg, { pengirim, remote, hl7PesanId: id });
      patch.jumlah_hasil = h.jumlah;
      patch.status = 'DITERIMA';
      pesan = String(h.pesan ?? 'OK');
      statistik.diterima++;
    } else {
      if (tipe !== 'ORU^R01') throw new GalatData('AR', `Tipe pesan ${tipe} tidak didukung (hanya ORU^R01)`);
      const hasil = await prosesOru(msg, pengirim);
      patch.order_id = hasil.order?.id ?? null;
      patch.no_order = hasil.order?.no_order ?? null;
      patch.tujuan = hasil.order?.jenis === 'RADIOLOGI' ? 'RIS' : 'LIS';
      patch.jumlah_hasil = hasil.jumlah;
      patch.status = 'DITERIMA';
      pesan = `${hasil.jumlah} hasil diterima — menunggu validasi${hasil.catatan.length ? `; ${hasil.catatan.join('; ')}` : ''}`;
      statistik.diterima++;
    }
  } catch (e) {
    kode = e.kodeAck ?? 'AE';
    pesan = e.kodeAck ? e.message : `Galat pemrosesan: ${e.message}`;
    patch.status = 'ERROR';
    patch.error = pesan.slice(0, 1000);
    statistik.ditolak++;
  }
  statistik.terakhir_at = new Date().toISOString();
  patch.ack_code = kode;
  patch.ack_pesan = pesan.slice(0, 255);
  patch.durasi_ms = Date.now() - mulai;
  const cols = Object.keys(patch);
  await query(`UPDATE hl7_pesan SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => patch[c]), id]);
  await logIntegrasi({ kode: 'HL7_GATEWAY', arah: 'MASUK', method: 'MLLP', endpoint: tipe, kodeRespon: kode, pesan: `${patch.no_order ?? '-'}: ${pesan}`.slice(0, 500), durasiMs: Date.now() - mulai });
  return H.bangunAck(msh, kode, pesan, ackOpt);
}

/** Tangani satu transmisi ASTM E1394 (hasil lab). Tidak ada ACK aplikasi (E1381 sudah ACK per bingkai). */
export async function terimaAstm(teks, remote = null) {
  const mulai = Date.now();
  let parsed;
  const payload = samarkanAstm(teks);
  try {
    parsed = parseAstm(teks);
  } catch (e) {
    statistik.ditolak++;
    await query("INSERT INTO hl7_pesan (arah, protokol, tipe, status, error, remote, payload) VALUES ('MASUK','ASTM','ASTM','ERROR',?,?,?)", [String(e.message).slice(0, 1000), remote, payload]);
    return { status: 'ERROR', pesan: e.message };
  }
  let jumlah = 0;
  const galat = [];
  let orderUtama = null;
  for (const ord of parsed.order) {
    try {
      const o = await cariOrder([ord.no_order]);
      if (!o) throw new Error(`Order ${ord.no_order || '(kosong)'} tidak ditemukan`);
      if (o.jenis !== 'LAB') throw new Error(`Order ${o.no_order} bukan order laboratorium`);
      orderUtama ??= o;
      const { mapped, tidakCocok } = await petakanHasilLab(o.id, ord.hasil.filter((h) => h.nilai !== '').map((h) => ({ kode_parameter: h.kode_parameter, nilai: h.nilai.slice(0, 100) })), `ASTM: ${parsed.pengirim || 'alat'}`);
      if (!mapped.length) throw new Error(`Tidak ada parameter yang cocok (${tidakCocok.slice(0, 5).join(', ')})`);
      await simpanHasilLab(o.id, mapped, { id: null });
      jumlah += mapped.length;
    } catch (e) {
      galat.push(e.message);
    }
  }
  const status = jumlah ? 'DITERIMA' : 'ERROR';
  if (jumlah) statistik.diterima++;
  else statistik.ditolak++;
  statistik.terakhir_at = new Date().toISOString();
  await query(
    `INSERT INTO hl7_pesan (arah, protokol, tipe, tujuan, pengirim, order_id, no_order, status, jumlah_hasil, error, remote, durasi_ms, payload)
     VALUES ('MASUK','ASTM','ASTM','LIS',?,?,?,?,?,?,?,?,?)`,
    [String(parsed.pengirim || '').slice(0, 80) || null, orderUtama?.id ?? null, orderUtama?.no_order ?? null, status, jumlah, galat.length ? galat.join('; ').slice(0, 1000) : null, remote, Date.now() - mulai, payload],
  );
  await logIntegrasi({ kode: 'HL7_GATEWAY', arah: 'MASUK', method: 'ASTM', endpoint: 'E1394', kodeRespon: status, pesan: `${orderUtama?.no_order ?? '-'}: ${jumlah} hasil${galat.length ? `; ${galat[0]}` : ''}`.slice(0, 500), durasiMs: Date.now() - mulai });
  return { status, jumlah, galat };
}

// =============================================================================
// PENDENGAR (dikelola supervisor: mulai/berhenti/restart saat konfigurasi berubah)
// =============================================================================
const pendengar = { mllp: null, astm: null, kunci: '', sejak: null, galat: null, port: null, astmPort: null };

function tutup(server) {
  return new Promise((r) => (server ? server.close(() => r()) : r()));
}

function dengarkan(server, port, host) {
  return new Promise((resolve, reject) => {
    const gagal = (e) => reject(e);
    server.once('error', gagal);
    server.listen(port, host, () => {
      server.off('error', gagal);
      resolve(server.address().port);
    });
  });
}

/** Buat server ASTM E1381 (dipakai pendengar & pengujian). */
export function buatServerAstm({ maksByte, izinkan, log = logKonsol, onTransmisi = terimaAstm }) {
  return buatServerTcp({
    izinkan,
    log,
    onKoneksi(sock, remote) {
      const p = new PenerimaAstm(maksByte);
      sock.on('data', (d) => {
        try {
          const { balas, pesan } = p.terima(d);
          for (const b of balas) sock.write(b);
          for (const m of pesan) onTransmisi(m, remote).catch((e) => log(`ASTM ${remote}: ${e.message}`));
        } catch (e) {
          log(`ASTM ${remote}: ${e.message}`);
          sock.destroy();
        }
      });
    },
  });
}

/** Samakan pendengar dengan konfigurasi saat ini. */
export async function sinkronPendengar() {
  const cfg = await cfgGateway();
  const mau = cfg.aktif && cfg.listen.aktif;
  const kunci = mau ? JSON.stringify(cfg.listen) : '';
  if (kunci === pendengar.kunci) return pendengarStatus();
  await Promise.all([tutup(pendengar.mllp), tutup(pendengar.astm)]);
  Object.assign(pendengar, { mllp: null, astm: null, kunci, sejak: null, galat: null, port: null, astmPort: null });
  if (!mau) return pendengarStatus();
  const { host, port, astmPort, izinkan, maksByte } = cfg.listen;
  try {
    if (!/^[0-9.:a-fA-F]+$/.test(host)) throw new Error('Alamat bind harus berupa IP');
    if (port < 1024 || port > 65535) throw new Error('Port pendengar harus 1024–65535');
    const mllp = buatServerMllp({ onPesan: terimaHl7, maksByte, izinkan, log: logKonsol });
    pendengar.port = await dengarkan(mllp, port, host);
    pendengar.mllp = mllp;
    if (astmPort) {
      if (astmPort < 1024 || astmPort > 65535) throw new Error('Port ASTM harus 1024–65535');
      const astm = buatServerAstm({ maksByte, izinkan });
      pendengar.astmPort = await dengarkan(astm, astmPort, host);
      pendengar.astm = astm;
    }
    pendengar.sejak = new Date().toISOString();
    logKonsol(`pendengar aktif MLLP ${host}:${pendengar.port}${pendengar.astmPort ? `, ASTM :${pendengar.astmPort}` : ''}`);
  } catch (e) {
    pendengar.galat = e.message;
    logKonsol(`pendengar gagal: ${e.message}`);
  }
  return pendengarStatus();
}

export function pendengarStatus() {
  return {
    berjalan: Boolean(pendengar.mllp),
    port_mllp: pendengar.port,
    port_astm: pendengar.astmPort,
    sejak: pendengar.sejak,
    galat: pendengar.galat,
    ...statistik,
  };
}

export async function hentikanPendengar() {
  await Promise.all([tutup(pendengar.mllp), tutup(pendengar.astm)]);
  Object.assign(pendengar, { mllp: null, astm: null, kunci: '', sejak: null, port: null, astmPort: null });
}

let timer = null;
/** Mulai worker kirim ulang & supervisor pendengar (tidak dipanggil saat NODE_ENV=test). */
export function mulaiGateway(intervalMs = 60_000) {
  if (timer) return;
  const tick = () => {
    // Pendengar MLLP/ASTM sengaja per instans (pesan masuk diterima instans mana pun);
    // kirim ulang pesan keluar ber-kunci lintas instans (core/pekerja.js, N2-32).
    void sinkronPendengar().catch((e) => logKonsol(`supervisor: ${e.message}`));
    void jalankanPekerja('hl7-kirim-ulang', () => jalankanWorker(), { intervalMs });
  };
  timer = setInterval(tick, intervalMs);
  timer.unref();
  setTimeout(tick, 5_000).unref();
}
