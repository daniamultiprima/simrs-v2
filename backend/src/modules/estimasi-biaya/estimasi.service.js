/**
 * LAYANAN ESTIMASI BIAYA SEBELUM LAYANAN (N2-27).
 *
 * Sumber harga (tidak ada angka karangan):
 *   - Layanan  : tarif_layanan aktual per kelas pada tanggal rencana (master/tarif.service.js#getTarif).
 *   - Kamar    : tarif_harian kamar AKTIF pada kelas terpilih — rentang MIN–MAKS antarkamar × lama rawat.
 *   - Paket    : paket_layanan — mode PAKET = harga paket; mode PER_ITEM = tarif tiap layanan isi paket.
 *   - Manual   : perkiraan petugas (mis. obat & BMHP) dengan rentang min–maks, ditandai "MANUAL".
 * Jaminan: kontrak penjamin (kontrak.service.js#cariKontrak/cekJaminan + kontrak.calc.js) atau aturan
 * JKN (naik kelas) — logika billing/kontrak TIDAK diubah, hanya dipanggil.
 *
 * Siklus dokumen: DRAF (boleh diubah) → DITERBITKAN (harga dihitung ulang & dibekukan, berlaku s.d.
 * tanggal) → DISETUJUI (lembar cetak ditandatangani pasien/wali; petugas mencatat) | BATAL.
 * Revisi = salin isian ke DRAF baru (dokumen lama tetap utuh sebagai jejak).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { audit } from '../../core/audit.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { getTarif } from '../master/tarif.service.js';
import { getPaket, labelPaket } from '../paket/paket.service.js';
import { cariKontrak, cekJaminan, JENIS_BERKONTRAK } from '../kontrak/kontrak.service.js';
import { konfigRiskSharing } from '../kontrak/kontrak.calc.js';
import { getPengaturanKlaimElektronik } from '../klaim-elektronik/kelengkapan.js';
import { assertAksesKunjungan, assertAksesPasien, getKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { hitungEstimasi, sumberDariKategori, bandingkan } from './estimasi.calc.js';

const rp = (n) => Math.round(Number(n ?? 0));

export const JENIS_LAYANAN = {
  RAWAT_INAP: 'Rawat inap',
  OPERASI: 'Operasi',
  TINDAKAN: 'Tindakan',
  PAKET: 'Paket layanan',
  RAWAT_JALAN: 'Rawat jalan',
};
export const HUBUNGAN = {
  DIRI_SENDIRI: 'Pasien sendiri',
  SUAMI_ISTRI: 'Suami / istri',
  ANAK: 'Anak',
  ORANG_TUA: 'Orang tua',
  SAUDARA: 'Saudara kandung',
  WALI: 'Wali / pengampu',
  LAINNYA: 'Lainnya',
};
/** Masa berlaku bawaan dokumen estimasi (hari) — tarif/kontrak dapat berubah setelahnya. */
export const BERLAKU_BAWAAN_HARI = 14;

const tambahHari = (tgl, n) => {
  const d = new Date(`${tgl}T12:00:00`);
  d.setDate(d.getDate() + n);
  return formatDate(d);
};

// =============================================================================
// PENYUSUNAN ITEM BERHARGA
// =============================================================================
/** Galat validasi per isian item (422 dengan path items.N.field). */
const galatItem = (i, field, pesan) => ValidationError({ [`items.${i}.${field}`]: pesan });

/**
 * Susun item berharga + konteks penjamin dari isian (tanpa menulis apa pun).
 * @returns {Promise<{ pasien:object, penjamin:object, kelas:object|null, kunjungan:object|null, items:any[], ctx:object,
 *                     kontrakInfo:object|null, tanggal:string, peringatan:string[] }>}
 */
async function susun(input, conn) {
  const peringatan = [];
  const tanggal = input.tanggal_rencana ?? formatDate();

  // ---- Pasien & kunjungan ----
  let kunjungan = null;
  let pasienId = input.pasien_id ?? null;
  if (input.kunjungan_id) {
    kunjungan = await queryOne(
      `SELECT k.id, k.pasien_id, k.unit_id, k.jenis, k.status, k.penjamin_id, kh.kode_bpjs AS hak_bpjs
         FROM kunjungan k LEFT JOIN kelas kh ON kh.id = k.kelas_hak_id WHERE k.id = ?`,
      [input.kunjungan_id],
      conn,
    );
    if (!kunjungan) throw ValidationError({ kunjungan_id: 'Kunjungan tidak ditemukan' });
    if (kunjungan.status === 'BATAL') throw ValidationError({ kunjungan_id: 'Kunjungan sudah dibatalkan' });
    if (pasienId && Number(pasienId) !== Number(kunjungan.pasien_id)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien yang dipilih' });
    pasienId = kunjungan.pasien_id;
  }
  if (!pasienId) throw ValidationError({ pasien_id: 'Pasien wajib dipilih' });
  const pasien = await queryOne('SELECT id, no_rm, nama, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId], conn);
  if (!pasien) throw ValidationError({ pasien_id: 'Pasien tidak ditemukan' });
  if (pasien.is_meninggal) throw ValidationError({ pasien_id: 'Pasien tercatat sudah meninggal dunia' });

  // ---- Penjamin ----
  const penjamin = await queryOne('SELECT id, kode, nama, jenis FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [input.penjamin_id], conn);
  if (!penjamin) throw ValidationError({ penjamin_id: 'Penjamin tidak ditemukan / tidak aktif' });

  // ---- Kelas & lama rawat ----
  let kelas = null;
  if (input.kelas_id) {
    kelas = await queryOne('SELECT id, kode, nama, kode_bpjs FROM kelas WHERE id = ? AND aktif = 1', [input.kelas_id], conn);
    if (!kelas) throw ValidationError({ kelas_id: 'Kelas tidak ditemukan / tidak aktif' });
  }
  const adaLos = input.los_min != null;
  const items = [];
  let urut = 0;
  const key = () => `i${++urut}`;

  if (adaLos) {
    const km = await queryOne(
      'SELECT MIN(tarif_harian) AS mn, MAX(tarif_harian) AS mk, COUNT(*) AS n FROM kamar WHERE kelas_id = ? AND aktif = 1 AND deleted_at IS NULL',
      [kelas.id],
      conn,
    );
    if (!Number(km.n)) throw ValidationError({ kelas_id: `Belum ada kamar aktif untuk ${kelas.nama} — pilih kelas lain` });
    items.push({
      key: key(), jenis: 'KAMAR', sumber: 'KAMAR', kelas_id: kelas.id, layanan_id: null, paket_id: null, per_hari: true, tidak_dijamin: false,
      deskripsi: `Kamar ${kelas.nama} (${input.los_min === input.los_maks ? `${input.los_min}` : `${input.los_min}–${input.los_maks}`} hari)`,
      qty_min: input.los_min, qty_maks: input.los_maks, harga_min: rp(km.mn), harga_maks: rp(km.mk),
    });
    if (Number(km.mn) !== Number(km.mk)) peringatan.push(`Tarif kamar ${kelas.nama} bervariasi antar-kamar (Rp ${rp(km.mn).toLocaleString('id-ID')}–Rp ${rp(km.mk).toLocaleString('id-ID')}/hari).`);
  }

  const qtyRentang = (it) => {
    const qMin = Number(it.qty_min);
    const qMaks = Number(it.qty_maks ?? it.qty_min);
    return it.per_hari ? [qMin * input.los_min, qMaks * input.los_maks] : [qMin, qMaks];
  };

  for (const [i, it] of input.items.entries()) {
    if (it.jenis === 'LAYANAN') {
      const l = await queryOne('SELECT id, nama, kategori, aktif FROM layanan WHERE id = ? AND deleted_at IS NULL', [it.layanan_id], conn);
      if (!l) throw galatItem(i, 'layanan_id', 'Layanan tidak ditemukan');
      if (!l.aktif) throw galatItem(i, 'layanan_id', `Layanan "${l.nama}" tidak aktif`);
      if (it.per_hari && !adaLos) throw galatItem(i, 'per_hari', 'Isi lama rawat untuk item per hari');
      const { tarif } = await getTarif(l.id, kelas?.id ?? null, tanggal, conn);
      if (!(tarif > 0)) peringatan.push(`Tarif "${l.nama}" belum diatur (Rp 0) — perbarui master tarif.`);
      const [qMin, qMaks] = qtyRentang(it);
      items.push({
        key: key(), jenis: 'LAYANAN', sumber: sumberDariKategori(l.kategori), layanan_id: l.id, paket_id: null, kelas_id: kelas?.id ?? null,
        per_hari: Boolean(it.per_hari), tidak_dijamin: Boolean(it.tidak_dijamin), deskripsi: l.nama.slice(0, 255),
        qty_min: qMin, qty_maks: qMaks, harga_min: rp(tarif), harga_maks: rp(tarif),
      });
    } else if (it.jenis === 'PAKET') {
      const p = await getPaket(it.paket_id, conn).catch(() => null);
      if (!p) throw galatItem(i, 'paket_id', 'Paket tidak ditemukan');
      if (!p.aktif) throw galatItem(i, 'paket_id', `Paket "${p.nama}" tidak aktif`);
      if (!p.items.length) throw galatItem(i, 'paket_id', `Paket "${p.nama}" belum memiliki isi layanan`);
      const label = labelPaket(p.nama);
      if (p.mode_tagih === 'PAKET') {
        if (p.harga_paket == null) throw galatItem(i, 'paket_id', `Paket "${p.nama}" belum memiliki harga paket`);
        items.push({
          key: key(), jenis: 'PAKET', sumber: 'TINDAKAN', layanan_id: null, paket_id: p.id, kelas_id: null, per_hari: false,
          tidak_dijamin: Boolean(it.tidak_dijamin), deskripsi: `${label} (tarif paket)`.slice(0, 255), qty_min: 1, qty_maks: 1,
          harga_min: rp(p.harga_paket), harga_maks: rp(p.harga_paket),
        });
      } else {
        const nonaktif = p.items.filter((x) => !x.aktif);
        if (nonaktif.length) throw galatItem(i, 'paket_id', `Layanan dalam paket tidak aktif: ${nonaktif.map((x) => x.nama).join(', ')}`);
        for (const x of p.items) {
          const { tarif } = await getTarif(x.layanan_id, kelas?.id ?? null, tanggal, conn);
          if (!(tarif > 0)) peringatan.push(`Tarif "${x.nama}" (isi ${label}) belum diatur (Rp 0).`);
          items.push({
            key: key(), jenis: 'PAKET', sumber: sumberDariKategori(x.kategori), layanan_id: x.layanan_id, paket_id: p.id, kelas_id: kelas?.id ?? null,
            per_hari: false, tidak_dijamin: Boolean(it.tidak_dijamin), deskripsi: `${label}: ${x.nama}`.slice(0, 255),
            qty_min: Number(x.qty), qty_maks: Number(x.qty), harga_min: rp(tarif), harga_maks: rp(tarif),
          });
        }
      }
    } else {
      if (it.per_hari && !adaLos) throw galatItem(i, 'per_hari', 'Isi lama rawat untuk item per hari');
      const [qMin, qMaks] = qtyRentang(it);
      items.push({
        key: key(), jenis: 'MANUAL', sumber: it.sumber, layanan_id: null, paket_id: null, kelas_id: null, per_hari: Boolean(it.per_hari),
        tidak_dijamin: Boolean(it.tidak_dijamin), deskripsi: it.deskripsi, qty_min: qMin, qty_maks: qMaks,
        harga_min: rp(it.harga_min), harga_maks: rp(it.harga_maks),
      });
    }
  }
  if (!items.length) throw ValidationError({ items: 'Tambahkan minimal satu item layanan' });
  if (items.length > 200) throw ValidationError({ items: 'Terlalu banyak item (maks. 200 baris setelah paket diurai)' });

  // ---- Konteks penjamin ----
  const rawatInap = input.jenis_layanan === 'RAWAT_INAP' || adaLos;
  let ctx;
  let kontrakInfo = null;
  if (penjamin.jenis === 'UMUM') {
    ctx = { mode: 'UMUM' };
  } else if (penjamin.jenis === 'BPJS') {
    const hak = input.jkn?.hak_kelas ?? kunjungan?.hak_bpjs ?? null;
    const pg = await getPengaturanKlaimElektronik();
    ctx = {
      mode: 'JKN',
      jkn: {
        rawatInap,
        hak: hak ? String(hak) : null,
        naik: input.jkn?.naik_kelas ?? null,
        tarif: { kelas_1: input.jkn?.tarif_kelas_1 ?? null, kelas_2: input.jkn?.tarif_kelas_2 ?? null },
        pct: Number(pg.naik_kelas_pct_vip ?? 75),
      },
    };
  } else if (JENIS_BERKONTRAK.includes(penjamin.jenis)) {
    const found = await cariKontrak(conn, { penjaminId: penjamin.id, pasienId: pasien.id, tanggal });
    if (!found) {
      ctx = { mode: 'TANPA_KONTRAK', alasan: `Tidak ada kontrak aktif ${penjamin.nama} pada ${tanggal}` };
    } else if (found.alasanTidakDijamin) {
      ctx = { mode: 'TANPA_KONTRAK', alasan: found.alasanTidakDijamin };
      kontrakInfo = { id: found.kontrak.id, no_kontrak: found.kontrak.no_kontrak, nama: found.kontrak.nama };
    } else {
      const { kontrak, tingkat, peserta } = found;
      const [diskon, eksklusi, jaminan, hak] = await Promise.all([
        query('SELECT sumber, tipe, nilai FROM kontrak_diskon WHERE kontrak_id = ?', [kontrak.id], conn),
        query('SELECT jenis, layanan_id, barang_id, sumber FROM kontrak_eksklusi WHERE kontrak_id = ?', [kontrak.id], conn),
        cekJaminan({ pasienId: pasien.id, penjaminId: penjamin.id, tanggal }),
        tingkat?.kelas_hak_id ?? kontrak.kelas_hak_id
          ? queryOne('SELECT MIN(tarif_harian) AS t FROM kamar WHERE kelas_id = ? AND aktif = 1 AND deleted_at IS NULL', [tingkat?.kelas_hak_id ?? kontrak.kelas_hak_id], conn)
          : null,
      ]);
      ctx = {
        mode: 'KONTRAK',
        kontrak: {
          diskon,
          eksklusi,
          plafonKunjungan: tingkat?.plafon_kunjungan ?? kontrak.plafon_kunjungan,
          sisaPlafonTahunan: jaminan?.sisa_plafon_tahunan ?? null,
          tarifHakKamar: hak?.t != null ? Number(hak.t) : null,
          riskSharing: konfigRiskSharing(kontrak, tingkat, { jenisKunjungan: rawatInap ? 'RI' : 'RJ', tanggal }),
        },
      };
      kontrakInfo = {
        id: kontrak.id, no_kontrak: kontrak.no_kontrak, nama: kontrak.nama, wajib_jaminan: Boolean(kontrak.wajib_jaminan),
        peserta: peserta ? { no_peserta: peserta.no_peserta } : null, tingkat: tingkat ? { kode: tingkat.kode, nama: tingkat.nama } : null,
        plafon_kunjungan: ctx.kontrak.plafonKunjungan == null ? null : rp(ctx.kontrak.plafonKunjungan),
        sisa_plafon_tahunan: ctx.kontrak.sisaPlafonTahunan,
      };
      if (kontrak.wajib_jaminan) peringatan.push(`${penjamin.nama} mewajibkan surat jaminan (GL) sebelum pelayanan.`);
    }
  } else {
    ctx = { mode: 'UMUM' };
  }
  return { pasien, penjamin, kelas, kunjungan, items, ctx, kontrakInfo, tanggal, peringatan };
}

/** Susun + hitung (tanpa menulis). Melempar 422 bila aturan jaminan menolak (mis. naik kelas PBI). */
export async function hitung(input, conn) {
  const s = await susun(input, conn);
  const h = hitungEstimasi(s.items, s.ctx);
  if (h.error) throw ValidationError({ jkn: h.error });
  const min = h.min;
  const maks = h.maks;
  return {
    pasien: { id: s.pasien.id, no_rm: s.pasien.no_rm, nama: s.pasien.nama },
    penjamin: s.penjamin,
    kelas: s.kelas ? { id: s.kelas.id, nama: s.kelas.nama } : null,
    kunjungan_id: s.kunjungan?.id ?? null,
    tanggal_hitung: s.tanggal,
    mode: s.ctx.mode,
    kontrak: s.kontrakInfo,
    ringkas: {
      total_min: min.total, total_maks: maks.total, diskon_min: min.diskon, diskon_maks: maks.diskon,
      ditanggung_min: min.ditanggung, ditanggung_maks: maks.ditanggung, pasien_min: min.bagian_pasien, pasien_maks: maks.bagian_pasien,
    },
    skenario: { min: min.rincian, maks: maks.rincian },
    items: h.items.map(({ key: _k, ...it }) => it),
    peringatan: [...s.peringatan, ...h.peringatan],
  };
}

// =============================================================================
// PENYIMPANAN
// =============================================================================
async function simpanHasil(conn, id, input, hasil) {
  const r = hasil.ringkas;
  await query(
    `UPDATE estimasi_biaya SET pasien_id = ?, kunjungan_id = ?, penjamin_id = ?, kontrak_id = ?, jenis_layanan = ?, kelas_id = ?, los_min = ?, los_maks = ?,
            tanggal_rencana = ?, dokter_id = ?, diagnosa_kerja = ?, rencana_tindakan = ?, catatan = ?,
            total_min = ?, total_maks = ?, diskon_min = ?, diskon_maks = ?, ditanggung_min = ?, ditanggung_maks = ?, pasien_min = ?, pasien_maks = ?,
            input = ?, hasil = ?
      WHERE id = ?`,
    [hasil.pasien.id, hasil.kunjungan_id, hasil.penjamin.id, hasil.kontrak?.id ?? null, input.jenis_layanan, input.kelas_id ?? null, input.los_min ?? null, input.los_maks ?? null,
      input.tanggal_rencana ?? null, input.dokter_id ?? null, input.diagnosa_kerja ?? null, input.rencana_tindakan ?? null, input.catatan ?? null,
      r.total_min, r.total_maks, r.diskon_min, r.diskon_maks, r.ditanggung_min, r.ditanggung_maks, r.pasien_min, r.pasien_maks,
      JSON.stringify(input),
      JSON.stringify({ mode: hasil.mode, penjamin: hasil.penjamin, kontrak: hasil.kontrak, skenario: hasil.skenario, peringatan: hasil.peringatan, tanggal_hitung: hasil.tanggal_hitung, dihitung_at: formatDateTime() }),
      id],
    conn,
  );
  await query('DELETE FROM estimasi_biaya_item WHERE estimasi_id = ?', [id], conn);
  for (const [i, it] of hasil.items.entries()) {
    await query(
      `INSERT INTO estimasi_biaya_item (estimasi_id, urutan, jenis, sumber, layanan_id, paket_id, kelas_id, deskripsi, qty_min, qty_maks, harga_min, harga_maks,
         subtotal_min, subtotal_maks, per_hari, tidak_dijamin, status_jaminan, keterangan_jaminan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, i, it.jenis, it.sumber, it.layanan_id ?? null, it.paket_id ?? null, it.kelas_id ?? null, it.deskripsi, it.qty_min, it.qty_maks, it.harga_min, it.harga_maks,
        it.subtotal_min, it.subtotal_maks, it.per_hari ? 1 : 0, it.tidak_dijamin ? 1 : 0, it.status_jaminan, it.keterangan_jaminan?.slice(0, 255) ?? null],
      conn,
    );
  }
}

/** Akses pasien/kunjungan untuk isian baru (rahasia, pembatasan unit kunjungan). */
async function cekAksesIsian(req, input, aksi = 'TULIS') {
  if (input.kunjungan_id) {
    const k = await getKunjungan(input.kunjungan_id).catch(() => null);
    if (!k) throw ValidationError({ kunjungan_id: 'Kunjungan tidak ditemukan' });
    await assertAksesKunjungan(req.user, k, { aksi, req, sumber: 'Estimasi biaya' });
  } else if (input.pasien_id) {
    await assertAksesPasien(req.user, input.pasien_id, { aksi, req, sumber: 'Estimasi biaya' });
  }
}

export async function pratinjau(req, input) {
  await cekAksesIsian(req, input, 'BACA');
  return hitung(input);
}

export async function buat(req, input, { revisiDariId = null } = {}) {
  await cekAksesIsian(req, input);
  const id = await transaction(async (conn) => {
    const hasil = await hitung(input, conn);
    const no = await nextDailyNo(conn, 'EST');
    const r = await query(
      `INSERT INTO estimasi_biaya (no_estimasi, pasien_id, penjamin_id, jenis_layanan, input, hasil, status, revisi_dari_id, created_by)
       VALUES (?, ?, ?, ?, '{}', '{}', 'DRAF', ?, ?)`,
      [no, hasil.pasien.id, hasil.penjamin.id, input.jenis_layanan, revisiDariId, req.user.id],
      conn,
    );
    await simpanHasil(conn, r.insertId, input, hasil);
    await audit(req, { aksi: 'CREATE', entitas: 'estimasi_biaya', entitasId: r.insertId, data: { no_estimasi: no, pasien_id: hasil.pasien.id, penjamin_id: hasil.penjamin.id, total_maks: hasil.ringkas.total_maks, revisi_dari_id: revisiDariId } }, conn);
    return r.insertId;
  });
  return detail(req, id, { catatAkses: false });
}

/** Kunci baris estimasi & cek akses pasien. */
async function kunci(req, conn, id) {
  const e = await queryOne('SELECT * FROM estimasi_biaya WHERE id = ? FOR UPDATE', [id], conn);
  if (!e) throw NotFound('Estimasi biaya');
  await assertAksesPasien(req.user, e.pasien_id, { aksi: 'TULIS', req, sumber: 'Estimasi biaya' });
  return e;
}

export async function ubah(req, id, input) {
  await cekAksesIsian(req, input);
  await transaction(async (conn) => {
    const e = await kunci(req, conn, id);
    if (e.status !== 'DRAF') throw Conflict('Hanya estimasi berstatus DRAF yang dapat diubah. Buat revisi untuk estimasi yang sudah diterbitkan.');
    const hasil = await hitung(input, conn);
    if (Number(hasil.pasien.id) !== Number(e.pasien_id)) throw ValidationError({ pasien_id: 'Pasien estimasi tidak dapat diganti — buat estimasi baru' });
    await simpanHasil(conn, id, input, hasil);
    await audit(req, { aksi: 'UPDATE', entitas: 'estimasi_biaya', entitasId: id, data: { total_min: hasil.ringkas.total_min, total_maks: hasil.ringkas.total_maks } }, conn);
  });
  return detail(req, id, { catatAkses: false });
}

/** Terbitkan: harga dihitung ULANG dengan tarif & kontrak saat ini lalu dibekukan. */
export async function terbitkan(req, id, { berlaku_hari: hari = BERLAKU_BAWAAN_HARI } = {}) {
  await transaction(async (conn) => {
    const e = await kunci(req, conn, id);
    if (e.status !== 'DRAF') throw Conflict(`Estimasi berstatus ${e.status} tidak dapat diterbitkan`);
    const input = typeof e.input === 'string' ? JSON.parse(e.input) : e.input;
    const hasil = await hitung(input, conn);
    await simpanHasil(conn, id, input, hasil);
    const berlaku = tambahHari(formatDate(), hari);
    await query("UPDATE estimasi_biaya SET status = 'DITERBITKAN', berlaku_sampai = ?, diterbitkan_at = NOW(), diterbitkan_by = ? WHERE id = ?", [berlaku, req.user.id, id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'estimasi_biaya', entitasId: id, data: { status: 'DITERBITKAN', berlaku_sampai: berlaku, total_min: hasil.ringkas.total_min, total_maks: hasil.ringkas.total_maks } }, conn);
  });
  return detail(req, id, { catatAkses: false });
}

export async function setujui(req, id, { nama, hubungan }) {
  await transaction(async (conn) => {
    const e = await kunci(req, conn, id);
    if (e.status !== 'DITERBITKAN') throw Conflict(e.status === 'DISETUJUI' ? 'Persetujuan estimasi sudah tercatat' : `Estimasi berstatus ${e.status} — terbitkan terlebih dahulu`);
    if (e.berlaku_sampai && String(e.berlaku_sampai).slice(0, 10) < formatDate()) throw Conflict('Masa berlaku estimasi sudah lewat — buat revisi agar tarif dihitung ulang');
    await query(
      "UPDATE estimasi_biaya SET status = 'DISETUJUI', persetujuan_nama = ?, persetujuan_hubungan = ?, persetujuan_at = NOW(), persetujuan_by = ? WHERE id = ?",
      [nama, hubungan, req.user.id, id],
      conn,
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'estimasi_biaya', entitasId: id, data: { status: 'DISETUJUI', persetujuan_hubungan: hubungan } }, conn);
  });
  return detail(req, id, { catatAkses: false });
}

export async function batal(req, id, alasan) {
  await transaction(async (conn) => {
    const e = await kunci(req, conn, id);
    if (e.status === 'BATAL') throw Conflict('Estimasi sudah dibatalkan');
    await query("UPDATE estimasi_biaya SET status = 'BATAL', batal_at = NOW(), batal_alasan = ?, batal_by = ? WHERE id = ?", [alasan, req.user.id, id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'estimasi_biaya', entitasId: id, data: { status: 'BATAL', alasan } }, conn);
  });
  return detail(req, id, { catatAkses: false });
}

/** Tautkan ke kunjungan (pasien sama) — null = lepas tautan. */
export async function tautkan(req, id, kunjunganId) {
  await transaction(async (conn) => {
    const e = await kunci(req, conn, id);
    if (e.status === 'BATAL') throw Conflict('Estimasi yang dibatalkan tidak dapat ditautkan');
    if (kunjunganId) {
      const k = await getKunjungan(kunjunganId, conn).catch(() => null);
      if (!k) throw ValidationError({ kunjungan_id: 'Kunjungan tidak ditemukan' });
      if (Number(k.pasien_id) !== Number(e.pasien_id)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien estimasi ini' });
      if (k.status === 'BATAL') throw ValidationError({ kunjungan_id: 'Kunjungan sudah dibatalkan' });
      await assertAksesKunjungan(req.user, k, { aksi: 'TULIS', req, sumber: 'Estimasi biaya' });
    }
    await query('UPDATE estimasi_biaya SET kunjungan_id = ? WHERE id = ?', [kunjunganId ?? null, id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'estimasi_biaya', entitasId: id, data: { kunjungan_id: kunjunganId ?? null, sebelumnya: e.kunjungan_id ?? null } }, conn);
  });
  return detail(req, id, { catatAkses: false });
}

/** Revisi: salin isian ke DRAF baru (dokumen lama tidak berubah). */
export async function revisi(req, id) {
  const e = await queryOne('SELECT id, pasien_id, input FROM estimasi_biaya WHERE id = ?', [id]);
  if (!e) throw NotFound('Estimasi biaya');
  const input = typeof e.input === 'string' ? JSON.parse(e.input) : e.input;
  // Tanggal rencana yang sudah lewat tidak dibawa (estimasi baru dihitung dengan tarif hari ini).
  if (input.tanggal_rencana && input.tanggal_rencana < formatDate()) input.tanggal_rencana = null;
  return buat(req, input, { revisiDariId: e.id });
}

// =============================================================================
// BACA
// =============================================================================
const statusEfektif = (r) =>
  r.status === 'DITERBITKAN' && r.berlaku_sampai && String(r.berlaku_sampai).slice(0, 10) < formatDate() ? 'KEDALUWARSA' : r.status;

const angkaHeader = (r) => {
  const out = { ...r };
  for (const k of ['total_min', 'total_maks', 'diskon_min', 'diskon_maks', 'ditanggung_min', 'ditanggung_maks', 'pasien_min', 'pasien_maks']) out[k] = rp(r[k]);
  return out;
};

export async function detail(req, id, { catatAkses = true, aksi = 'BACA' } = {}) {
  const e = await queryOne(
    `SELECT e.*, p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, p.jenis_kelamin, p.alamat AS pasien_alamat, p.is_rahasia,
            pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, kl.nama AS kelas_nama,
            NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dokter_nama, k.no_registrasi, k.jenis AS kunjungan_jenis, k.status AS kunjungan_status,
            ub.nama AS dibuat_oleh, ut.nama AS diterbitkan_oleh, us.nama AS persetujuan_oleh, ux.nama AS batal_oleh,
            er.no_estimasi AS revisi_dari_no
       FROM estimasi_biaya e
       JOIN pasien p ON p.id = e.pasien_id
       JOIN penjamin pj ON pj.id = e.penjamin_id
       LEFT JOIN kelas kl ON kl.id = e.kelas_id
       LEFT JOIN nakes n ON n.id = e.dokter_id
       LEFT JOIN kunjungan k ON k.id = e.kunjungan_id
       LEFT JOIN pengguna ub ON ub.id = e.created_by
       LEFT JOIN pengguna ut ON ut.id = e.diterbitkan_by
       LEFT JOIN pengguna us ON us.id = e.persetujuan_by
       LEFT JOIN pengguna ux ON ux.id = e.batal_by
       LEFT JOIN estimasi_biaya er ON er.id = e.revisi_dari_id
      WHERE e.id = ?`,
    [id],
  );
  if (!e) throw NotFound('Estimasi biaya');
  if (catatAkses) await assertAksesPasien(req.user, e.pasien_id, { aksi, req, sumber: 'Estimasi biaya' });
  const items = await query('SELECT * FROM estimasi_biaya_item WHERE estimasi_id = ? ORDER BY urutan, id', [id]);
  const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  const { is_rahasia: _r, ...rest } = e;
  return {
    ...angkaHeader(rest),
    input: parse(e.input),
    hasil: parse(e.hasil),
    status_efektif: statusEfektif(e),
    items: items.map((it) => ({
      ...it,
      qty_min: Number(it.qty_min), qty_maks: Number(it.qty_maks), harga_min: rp(it.harga_min), harga_maks: rp(it.harga_maks),
      subtotal_min: rp(it.subtotal_min), subtotal_maks: rp(it.subtotal_maks), per_hari: Boolean(it.per_hari), tidak_dijamin: Boolean(it.tidak_dijamin),
    })),
  };
}

/** Daftar (dengan pasien rahasia disamarkan bagi pengguna tanpa akses.rahasia). */
export async function daftar(user, q) {
  const where = ['1 = 1'];
  const params = [];
  if (q.status === 'KEDALUWARSA') {
    where.push("e.status = 'DITERBITKAN' AND e.berlaku_sampai < CURDATE()");
  } else if (q.status) {
    where.push('e.status = ?');
    params.push(q.status);
  }
  if (q.pasien_id) {
    where.push('e.pasien_id = ?');
    params.push(q.pasien_id);
  }
  if (q.kunjungan_id) {
    where.push('e.kunjungan_id = ?');
    params.push(q.kunjungan_id);
  }
  if (q.jenis_layanan) {
    where.push('e.jenis_layanan = ?');
    params.push(q.jenis_layanan);
  }
  if (q.dari) {
    where.push('e.created_at >= ?');
    params.push(`${q.dari} 00:00:00`);
  }
  if (q.sampai) {
    where.push('e.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(q.sampai);
  }
  if (q.q) {
    where.push('(e.no_estimasi LIKE ? OR p.no_rm = ? OR (p.nama LIKE ? AND (p.is_rahasia = 0 OR ?)))');
    const term = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(term, q.q, term, hasPermission(user.izin, 'akses.rahasia') ? 1 : 0);
  }
  const w = where.join(' AND ');
  const offset = (q.page - 1) * q.limit;
  const [rows, total] = await Promise.all([
    query(
      `SELECT e.id, e.no_estimasi, e.pasien_id, e.kunjungan_id, e.jenis_layanan, e.status, e.berlaku_sampai, e.total_min, e.total_maks, e.pasien_min, e.pasien_maks,
              e.created_at, e.tanggal_rencana, p.no_rm, p.nama AS pasien_nama, p.is_rahasia, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
              kl.nama AS kelas_nama, k.no_registrasi
         FROM estimasi_biaya e JOIN pasien p ON p.id = e.pasien_id JOIN penjamin pj ON pj.id = e.penjamin_id
         LEFT JOIN kelas kl ON kl.id = e.kelas_id LEFT JOIN kunjungan k ON k.id = e.kunjungan_id
        WHERE ${w} ORDER BY e.id DESC LIMIT ? OFFSET ?`,
      [...params, q.limit, offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM estimasi_biaya e JOIN pasien p ON p.id = e.pasien_id WHERE ${w}`, params),
  ]);
  const bolehRahasia = hasPermission(user.izin, 'akses.rahasia');
  return {
    rows: rows.map((r) => {
      const { is_rahasia: rahasia, ...x } = angkaHeader(r);
      const out = { ...x, status_efektif: statusEfektif(r) };
      return rahasia && !bolehRahasia ? { ...out, pasien_nama: 'PASIEN RAHASIA', no_rm: r.no_rm ? `${String(r.no_rm).slice(0, 2)}******` : null, rahasia: true } : out;
    }),
    total: Number(total.n),
  };
}

// =============================================================================
// PEMBANDING DI KASIR — estimasi vs biaya berjalan
// =============================================================================
const SUMBER = ['ADMINISTRASI', 'TINDAKAN', 'LAB', 'RADIOLOGI', 'OBAT', 'KAMAR', 'LAINNYA'];

export async function pembanding(req, kunjunganId) {
  const k = await getKunjungan(kunjunganId);
  await assertAksesKunjungan(req.user, k, { aksi: 'BACA', req, sumber: 'Pembanding estimasi biaya' });
  // Estimasi yang berlaku: DISETUJUI terbaru, lalu DITERBITKAN terbaru (yang tertaut ke kunjungan ini).
  const e = await queryOne(
    `SELECT id, no_estimasi, status, berlaku_sampai, jenis_layanan, total_min, total_maks, pasien_min, pasien_maks, ditanggung_min, ditanggung_maks, persetujuan_at
       FROM estimasi_biaya WHERE kunjungan_id = ? AND status IN ('DISETUJUI','DITERBITKAN')
      ORDER BY status = 'DISETUJUI' DESC, id DESC LIMIT 1`,
    [kunjunganId],
  );
  const jumlahLain = await queryOne(
    "SELECT COUNT(*) AS n FROM estimasi_biaya WHERE pasien_id = ? AND kunjungan_id IS NULL AND status IN ('DISETUJUI','DITERBITKAN') AND (berlaku_sampai IS NULL OR berlaku_sampai >= CURDATE())",
    [k.pasien_id],
  );
  const t = await queryOne('SELECT id, no_tagihan, status, total, diskon, ditanggung, dibayar FROM tagihan WHERE kunjungan_id = ?', [kunjunganId]);
  const perSumberTagihan = t
    ? await query('SELECT sumber, SUM(subtotal) AS n FROM tagihan_item WHERE tagihan_id = ? AND deleted_at IS NULL GROUP BY sumber', [t.id])
    : [];
  const tagihan = t
    ? { id: t.id, no_tagihan: t.no_tagihan, status: t.status, total: rp(t.total), diskon: rp(t.diskon), ditanggung: rp(t.ditanggung), bagian_pasien: rp(t.total) - rp(t.diskon) - rp(t.ditanggung), dibayar: rp(t.dibayar) }
    : { id: null, no_tagihan: null, status: null, total: 0, diskon: 0, ditanggung: 0, bagian_pasien: 0, dibayar: 0 };
  if (!e) return { estimasi: null, estimasi_belum_tertaut: Number(jumlahLain.n), tagihan, perbandingan: null, per_sumber: [] };

  const perSumberEst = await query(
    'SELECT sumber, SUM(subtotal_min) AS mn, SUM(subtotal_maks) AS mk FROM estimasi_biaya_item WHERE estimasi_id = ? GROUP BY sumber',
    [e.id],
  );
  const per = SUMBER.map((s) => {
    const es = perSumberEst.find((r) => r.sumber === s);
    const tg = perSumberTagihan.find((r) => r.sumber === s);
    return { sumber: s, estimasi_min: rp(es?.mn), estimasi_maks: rp(es?.mk), berjalan: rp(tg?.n) };
  }).filter((r) => r.estimasi_maks || r.berjalan);
  return {
    estimasi: { ...angkaHeader(e), status_efektif: statusEfektif(e) },
    estimasi_belum_tertaut: Number(jumlahLain.n),
    tagihan,
    perbandingan: bandingkan(tagihan.total, e.total_min, e.total_maks),
    perbandingan_pasien: bandingkan(tagihan.bagian_pasien, e.pasien_min, e.pasien_maks),
    per_sumber: per,
  };
}

/** Pilihan combobox (value/label) untuk form estimasi. */
export async function opsiCari(user, jenis, { q = '', pasien_id: pasienId = null }) {
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  if (jenis === 'pasien') {
    if (q.length < 2) return [];
    const rahasia = hasPermission(user.izin, 'akses.rahasia') ? 1 : 0;
    const rows = await query(
      `SELECT id, no_rm, nama, tanggal_lahir, no_bpjs FROM pasien
        WHERE deleted_at IS NULL AND digabung_ke_id IS NULL AND is_meninggal = 0 AND (is_rahasia = 0 OR ?) AND (nama LIKE ? OR no_rm = ? OR no_bpjs = ? OR nik = ?)
        ORDER BY nama LIMIT 15`,
      [rahasia, like, q, q, q],
    );
    return rows.map((p) => ({ value: p.id, label: `${p.nama} — RM ${p.no_rm}`, no_rm: p.no_rm, nama: p.nama, tanggal_lahir: p.tanggal_lahir, punya_bpjs: Boolean(p.no_bpjs) }));
  }
  if (jenis === 'layanan') {
    const rows = await query(
      `SELECT id, kode, nama, kategori FROM layanan WHERE deleted_at IS NULL AND aktif = 1 AND (nama LIKE ? OR kode LIKE ?) ORDER BY nama LIMIT 30`,
      [like, like],
    );
    return rows.map((l) => ({ value: l.id, label: `${l.nama} (${l.kode})`, kategori: l.kategori }));
  }
  if (jenis === 'paket') {
    const rows = await query(
      `SELECT id, kode, nama, mode_tagih, harga_paket FROM paket_layanan WHERE deleted_at IS NULL AND aktif = 1 AND (nama LIKE ? OR kode LIKE ?) ORDER BY nama LIMIT 30`,
      [like, like],
    );
    return rows.map((p) => ({ value: p.id, label: `${p.nama} (${p.kode})`, mode_tagih: p.mode_tagih, harga_paket: p.harga_paket == null ? null : rp(p.harga_paket) }));
  }
  if (jenis === 'penjamin') {
    const rows = await query('SELECT id, nama, jenis FROM penjamin WHERE deleted_at IS NULL AND aktif = 1 AND (nama LIKE ? OR kode LIKE ?) ORDER BY jenis <> \'UMUM\', jenis <> \'BPJS\', nama LIMIT 50', [like, like]);
    return rows.map((p) => ({ value: p.id, label: p.nama, jenis: p.jenis }));
  }
  if (jenis === 'dokter') {
    const rows = await query(
      `SELECT n.id, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS nama, n.spesialisasi FROM nakes n
        WHERE n.deleted_at IS NULL AND n.aktif = 1 AND n.profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') AND n.nama LIKE ? ORDER BY n.nama LIMIT 30`,
      [like],
    );
    return rows.map((d) => ({ value: d.id, label: d.spesialisasi ? `${d.nama} — ${d.spesialisasi}` : d.nama }));
  }
  // kunjungan pasien (untuk ditautkan) — 20 terakhir yang tidak batal
  if (!pasienId) return [];
  await assertAksesPasien(user, pasienId, { aksi: 'BACA', sumber: 'Estimasi biaya — pilih kunjungan' });
  const rows = await query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, u.nama AS unit_nama FROM kunjungan k JOIN unit u ON u.id = k.unit_id
      WHERE k.pasien_id = ? AND k.status <> 'BATAL' ORDER BY k.waktu_daftar DESC LIMIT 20`,
    [pasienId],
  );
  return rows.map((k) => ({ value: k.id, label: `${k.no_registrasi} · ${k.unit_nama} (${k.status})`, jenis: k.jenis, status: k.status, waktu_daftar: k.waktu_daftar }));
}

/** Opsi isian: kelas aktif + rentang tarif kamar per kelas. */
export async function opsi() {
  const kelas = await query(
    `SELECT kl.id, kl.kode, kl.nama, kl.kode_bpjs, MIN(km.tarif_harian) AS tarif_min, MAX(km.tarif_harian) AS tarif_maks, COUNT(km.id) AS jumlah_kamar
       FROM kelas kl LEFT JOIN kamar km ON km.kelas_id = kl.id AND km.aktif = 1 AND km.deleted_at IS NULL
      WHERE kl.aktif = 1 GROUP BY kl.id, kl.kode, kl.nama, kl.kode_bpjs, kl.urutan ORDER BY kl.urutan, kl.nama`,
  );
  return {
    kelas: kelas.map((k) => ({ ...k, tarif_min: k.tarif_min == null ? null : rp(k.tarif_min), tarif_maks: k.tarif_maks == null ? null : rp(k.tarif_maks), jumlah_kamar: Number(k.jumlah_kamar) })),
    jenis_layanan: JENIS_LAYANAN,
    hubungan: HUBUNGAN,
    berlaku_bawaan_hari: BERLAKU_BAWAAN_HARI,
  };
}

