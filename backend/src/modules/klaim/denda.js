/**
 * BERITA ACARA KELENGKAPAN BERKAS & DENDA KETERLAMBATAN BAYAR BPJS (ANALISIS-GAP-2026-NOV N2-02, migrasi 672).
 *
 * Dasar: Perpres 82/2018 — BPJS Kesehatan membayar FKRTL paling lambat 15 hari sejak dokumen klaim
 * diterima lengkap (Berita Acara kelengkapan berkas); keterlambatan → ganti rugi 1% dari jumlah yang
 * harus dibayarkan untuk setiap 1 bulan keterlambatan.
 * SEMUA PARAMETER DAPAT DIKONFIGURASI (pengaturan klaim_lanjut.denda) karena penafsiran jenis hari &
 * cara menghitung "bulan" bisa berbeda per PKS/kebijakan BPJS — verifikasi sebelum dipakai menagih:
 *   jatuh_tempo_hari (15) · jenis_hari KERJA|KALENDER (hari kerja: Sen–Jum, kecuali libur NASIONAL
 *   di sdm_hari_libur) · persen_per_bulan (1) · metode:
 *     PRORATA      denda = nominal × % × (hari terlambat / 30)
 *     BULAN_PENUH  denda = nominal × % × floor(hari terlambat / 30)
 *     BULAN_MULAI  denda = nominal × % × ceil(hari terlambat / 30)   (setiap bulan yang dimulai)
 * Dasar nominal = nominal disetujui (verifikasi LAYAK) atau tarif klaim; klaim PENDING/DISPUTE/TIDAK_LAYAK
 * tidak dihitung (belum/tidak wajib dibayar). Klaim belum dibayar dihitung sampai hari ini (estimasi berjalan).
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { getPengaturanLanjut, hariLibur, selisihHari, tambahHari, tambahHariKerja } from './pengaturan-lanjut.js';

export const STATUS_DIHITUNG = ['TERKIRIM', 'LAYAK', 'DIBAYAR'];
export const STATUS_BOLEH_BA = ['TERKIRIM', 'LAYAK', 'PENDING', 'DISPUTE', 'TIDAK_LAYAK', 'DIBAYAR'];

/**
 * Hitung denda satu klaim (fungsi murni).
 * @param {{ jatuhTempo:string, tglBayar?:string|null, hariIni:string, nominal:number, persen:number, metode:string }} p
 */
export function hitungDenda({ jatuhTempo, tglBayar, hariIni, nominal, persen, metode }) {
  const akhir = tglBayar ?? hariIni;
  const hari = Math.max(0, selisihHari(jatuhTempo, akhir));
  if (!hari || !(nominal > 0)) return { hari_terlambat: hari, bulan: 0, denda: 0 };
  const bulan = metode === 'BULAN_PENUH' ? Math.floor(hari / 30) : metode === 'BULAN_MULAI' ? Math.ceil(hari / 30) : hari / 30;
  return { hari_terlambat: hari, bulan: Math.round(bulan * 10000) / 10000, denda: Math.round(nominal * (persen / 100) * bulan) };
}

/** Jatuh tempo bayar dari tanggal BA. */
export async function jatuhTempo(tglBa, denda) {
  const n = Math.max(0, Number(denda.jatuh_tempo_hari) || 0);
  if (denda.jenis_hari === 'KALENDER') return tambahHari(tglBa, n);
  return tambahHariKerja(tglBa, n, await hariLibur(tglBa, tambahHari(tglBa, n * 2 + 30)));
}

async function klaimBa(baId) {
  return query(
    `SELECT kl.id AS klaim_id, kl.kunjungan_id, kl.no_sep, kl.status, kl.tarif_klaim, kl.nominal_disetujui, kl.nominal_dibayar, kl.tgl_bayar, kl.tgl_kirim,
            k.no_registrasi, k.jenis, k.waktu_selesai, p.no_rm, p.nama AS pasien_nama
       FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
      WHERE kl.ba_id = ? ORDER BY k.waktu_selesai, kl.id`,
    [baId],
  );
}

/** Rincian & rekap denda satu BA. */
export async function rincianBa(ba, pgDenda, hariIni = formatDate()) {
  const tempo = await jatuhTempo(String(ba.tgl_ba).slice(0, 10), pgDenda);
  const items = (await klaimBa(ba.id)).map((r) => {
    const dihitung = STATUS_DIHITUNG.includes(r.status);
    const nominal = Number(r.nominal_disetujui ?? r.tarif_klaim ?? 0);
    const tglBayar = r.tgl_bayar ? String(r.tgl_bayar).slice(0, 10) : null;
    const h = dihitung ? hitungDenda({ jatuhTempo: tempo, tglBayar, hariIni, nominal, persen: Number(pgDenda.persen_per_bulan) || 0, metode: pgDenda.metode }) : { hari_terlambat: 0, bulan: 0, denda: 0 };
    return { ...r, dihitung, dasar_nominal: dihitung ? nominal : 0, tgl_bayar: tglBayar, terlambat: h.hari_terlambat > 0, berjalan: dihitung && !tglBayar && h.hari_terlambat > 0, ...h };
  });
  const rekap = {
    jumlah_klaim: items.length,
    nilai_dasar: items.reduce((a, r) => a + r.dasar_nominal, 0),
    klaim_terlambat: items.filter((r) => r.terlambat).length,
    belum_dibayar: items.filter((r) => r.dihitung && !r.tgl_bayar).length,
    estimasi_denda: items.reduce((a, r) => a + r.denda, 0),
    denda_diterima: ba.denda_diterima == null ? null : Number(ba.denda_diterima),
  };
  rekap.selisih_denda = rekap.denda_diterima == null ? null : rekap.denda_diterima - rekap.estimasi_denda;
  return { jatuh_tempo: tempo, items, rekap };
}

export async function daftarBa({ dari, sampai, q } = {}) {
  const where = [];
  const params = [];
  if (dari) {
    where.push('b.tgl_ba >= ?');
    params.push(dari);
  }
  if (sampai) {
    where.push('b.tgl_ba <= ?');
    params.push(sampai);
  }
  if (q) {
    where.push('(b.no_ba LIKE ? OR b.keterangan LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like);
  }
  const rows = await query(`SELECT b.*, u.nama AS pembuat FROM klaim_ba b LEFT JOIN pengguna u ON u.id = b.created_by ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY b.tgl_ba DESC, b.id DESC LIMIT 500`, params);
  const { denda } = await getPengaturanLanjut();
  const hariIni = formatDate();
  const out = [];
  for (const b of rows) {
    const r = await rincianBa(b, denda, hariIni);
    out.push({ ...b, jatuh_tempo: r.jatuh_tempo, ...r.rekap });
  }
  return {
    pengaturan: denda,
    rows: out,
    total: {
      ba: out.length,
      klaim: out.reduce((a, r) => a + r.jumlah_klaim, 0),
      estimasi_denda: out.reduce((a, r) => a + r.estimasi_denda, 0),
      denda_diterima: out.reduce((a, r) => a + (r.denda_diterima ?? 0), 0),
    },
  };
}

export async function ambilBa(id, conn) {
  const b = await queryOne('SELECT b.*, u.nama AS pembuat FROM klaim_ba b LEFT JOIN pengguna u ON u.id = b.created_by WHERE b.id = ?', [id], conn);
  if (!b) throw NotFound('Berita acara');
  return b;
}

export async function detailBa(id) {
  const b = await ambilBa(id);
  const { denda } = await getPengaturanLanjut();
  return { ...b, pengaturan: denda, ...(await rincianBa(b, denda)) };
}

export async function buatBa(conn, d, userId) {
  if (d.tgl_ba > formatDate()) throw BadRequest('Tanggal BA tidak boleh melebihi hari ini');
  const ada = await queryOne('SELECT id FROM klaim_ba WHERE no_ba = ?', [d.no_ba], conn);
  if (ada) throw Conflict(`Nomor BA ${d.no_ba} sudah tercatat`);
  const r = await query('INSERT INTO klaim_ba (no_ba, tgl_ba, jenis_rawat, periode, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?)', [d.no_ba, d.tgl_ba, d.jenis_rawat, d.periode ?? null, d.keterangan ?? null, userId], conn);
  return r.insertId;
}

export async function ubahBa(conn, id, d) {
  const b = await queryOne('SELECT * FROM klaim_ba WHERE id = ? FOR UPDATE', [id], conn);
  if (!b) throw NotFound('Berita acara');
  if (d.tgl_ba && d.tgl_ba > formatDate()) throw BadRequest('Tanggal BA tidak boleh melebihi hari ini');
  if (d.no_ba && d.no_ba !== b.no_ba && (await queryOne('SELECT id FROM klaim_ba WHERE no_ba = ? AND id <> ?', [d.no_ba, id], conn))) throw Conflict(`Nomor BA ${d.no_ba} sudah tercatat`);
  if (d.tgl_denda_diterima && d.tgl_denda_diterima > formatDate()) throw BadRequest('Tanggal denda diterima tidak boleh melebihi hari ini');
  // Denda yang sudah dibukukan lewat Penerimaan Klaim BPJS (akuntansi) diisi otomatis dari penerimaan —
  // mengetik ulang di sini membuat BA tidak cocok dengan jurnal pendapatan denda.
  if (d.denda_diterima !== undefined || d.tgl_denda_diterima !== undefined) {
    const buku = await queryOne(
      `SELECT p.no_bukti FROM klaim_penerimaan_denda kd JOIN klaim_penerimaan p ON p.id = kd.penerimaan_id
        WHERE kd.ba_id = ? AND kd.batal = 0 LIMIT 1`,
      [id],
      conn,
    );
    const sama = (a, c) => (a == null ? null : String(a).slice(0, 10)) === (c == null ? null : String(c).slice(0, 10));
    const ubahNominal = d.denda_diterima !== undefined && Math.round(Number(d.denda_diterima ?? -1) * 100) !== Math.round(Number(b.denda_diterima ?? -1) * 100);
    const ubahTgl = d.tgl_denda_diterima !== undefined && !sama(d.tgl_denda_diterima, b.tgl_denda_diterima);
    if (buku && (ubahNominal || ubahTgl)) throw Conflict(`Denda BA ini sudah dibukukan lewat penerimaan klaim ${buku.no_bukti} — ubah/batalkan dari menu Akuntansi → Penerimaan Klaim BPJS`);
  }
  // Nilai akhir setelah perubahan: nominal & tanggal denda diterima selalu berpasangan.
  const nominal = d.denda_diterima !== undefined ? d.denda_diterima : b.denda_diterima;
  const tgl = d.tgl_denda_diterima !== undefined ? d.tgl_denda_diterima : b.tgl_denda_diterima;
  if ((nominal == null) !== (tgl == null)) throw BadRequest('Nominal & tanggal denda diterima diisi bersamaan');
  const tglBa = d.tgl_ba ?? String(b.tgl_ba).slice(0, 10);
  if (d.tgl_ba) {
    const lewat = await queryOne('SELECT no_sep FROM klaim WHERE ba_id = ? AND tgl_kirim > ? LIMIT 1', [id, d.tgl_ba], conn);
    if (lewat) throw BadRequest(`Klaim ${lewat.no_sep} dikirim setelah tanggal BA baru`);
  }
  if (tgl && String(tgl).slice(0, 10) < tglBa) throw BadRequest('Tanggal denda diterima tidak boleh sebelum tanggal BA');
  const kolom = Object.entries(d).filter(([k, v]) => v !== undefined && ['no_ba', 'tgl_ba', 'jenis_rawat', 'periode', 'keterangan', 'denda_diterima', 'tgl_denda_diterima'].includes(k));
  if (!kolom.length) throw BadRequest('Tidak ada perubahan');
  await query(`UPDATE klaim_ba SET ${kolom.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kolom.map(([, v]) => v), id], conn);
}

/**
 * Tautkan klaim ke BA (berdasarkan kunjungan_id atau No. SEP). Klaim harus sudah terkirim dan belum
 * tertaut ke BA lain; jenis rawat harus sesuai BA (RJ = RJ/IGD).
 */
export async function tautKlaim(conn, baId, { kunjungan_ids = [], no_sep = [] }, userId) {
  const b = await queryOne('SELECT * FROM klaim_ba WHERE id = ? FOR UPDATE', [baId], conn);
  if (!b) throw NotFound('Berita acara');
  const galat = [];
  const kl = [];
  for (const id of kunjungan_ids) {
    const r = await queryOne('SELECT kl.*, k.jenis FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id WHERE kl.kunjungan_id = ? FOR UPDATE', [id], conn);
    if (!r) galat.push(`Klaim kunjungan ${id} tidak ditemukan`);
    else kl.push(r);
  }
  for (const s of no_sep) {
    const r = await queryOne('SELECT kl.*, k.jenis FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id WHERE kl.no_sep = ? ORDER BY kl.id DESC LIMIT 1 FOR UPDATE', [s], conn);
    if (!r) galat.push(`Klaim SEP ${s} tidak ditemukan`);
    else kl.push(r);
  }
  const unik = [...new Map(kl.map((r) => [r.id, r])).values()];
  for (const r of unik) {
    const label = r.no_sep ?? `kunjungan ${r.kunjungan_id}`;
    if (!STATUS_BOLEH_BA.includes(r.status)) galat.push(`${label}: klaim berstatus ${r.status} (belum terkirim)`);
    if (r.ba_id && Number(r.ba_id) !== Number(baId)) galat.push(`${label}: sudah tertaut ke BA lain`);
    if (b.jenis_rawat === 'RI' && r.jenis !== 'RI') galat.push(`${label}: bukan rawat inap`);
    if (b.jenis_rawat === 'RJ' && r.jenis === 'RI') galat.push(`${label}: bukan rawat jalan`);
    if (r.tgl_kirim && String(r.tgl_kirim).slice(0, 10) > String(b.tgl_ba).slice(0, 10)) galat.push(`${label}: dikirim setelah tanggal BA`);
  }
  if (galat.length) throw BadRequest(galat.slice(0, 20).join('; '));
  if (!unik.length) throw BadRequest('Pilih minimal satu klaim');
  await query('UPDATE klaim SET ba_id = ? WHERE id IN (?)', [baId, unik.map((r) => r.id)], conn);
  for (const r of unik) {
    if (Number(r.ba_id) === Number(baId)) continue;
    await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [r.id, r.status, r.status, `Masuk BA kelengkapan berkas ${b.no_ba} (${String(b.tgl_ba).slice(0, 10)})`, userId], conn);
  }
  return { jumlah: unik.length };
}

export async function lepasKlaim(conn, baId, kunjunganId, userId) {
  const r = await queryOne('SELECT kl.id, kl.status, b.no_ba FROM klaim kl JOIN klaim_ba b ON b.id = kl.ba_id WHERE kl.kunjungan_id = ? AND kl.ba_id = ? FOR UPDATE', [kunjunganId, baId], conn);
  if (!r) throw NotFound('Klaim pada berita acara ini');
  await query('UPDATE klaim SET ba_id = NULL WHERE id = ?', [r.id], conn);
  await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [r.id, r.status, r.status, `Dilepas dari BA ${r.no_ba}`, userId], conn);
}

export async function hapusBa(conn, id) {
  const b = await queryOne('SELECT id FROM klaim_ba WHERE id = ? FOR UPDATE', [id], conn);
  if (!b) throw NotFound('Berita acara');
  const n = await queryOne('SELECT COUNT(*) AS n FROM klaim WHERE ba_id = ?', [id], conn);
  if (Number(n.n)) throw Conflict(`BA masih memuat ${n.n} klaim — lepaskan klaim terlebih dahulu`);
  const dn = await queryOne('SELECT COUNT(*) AS n FROM klaim_penerimaan_denda WHERE ba_id = ?', [id], conn);
  if (Number(dn.n)) throw Conflict('BA sudah dipakai pada penerimaan denda klaim — tidak bisa dihapus');
  await query('DELETE FROM klaim_ba WHERE id = ?', [id], conn);
}

/** Klaim terkirim yang belum tertaut BA (kandidat untuk ditautkan). */
export async function kandidat({ jenis_rawat, dari, sampai, q }) {
  const where = ['kl.ba_id IS NULL', 'kl.status IN (?)'];
  const params = [STATUS_BOLEH_BA];
  if (jenis_rawat === 'RI') where.push("k.jenis = 'RI'");
  if (jenis_rawat === 'RJ') where.push("k.jenis IN ('RJ','IGD')");
  if (dari) {
    where.push('kl.tgl_kirim >= ?');
    params.push(dari);
  }
  if (sampai) {
    where.push('kl.tgl_kirim <= ?');
    params.push(sampai);
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR kl.no_sep LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like);
  }
  return query(
    `SELECT kl.kunjungan_id, kl.no_sep, kl.status, kl.tarif_klaim, kl.tgl_kirim, k.jenis, k.no_registrasi, p.no_rm, p.nama AS pasien_nama
       FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
      WHERE ${where.join(' AND ')} ORDER BY kl.tgl_kirim DESC, kl.id DESC LIMIT 300`,
    params,
  );
}
