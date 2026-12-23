/**
 * STOK FARMASI, LOGISTIK, KEUANGAN, MUTU/PPI/KEPUASAN, ALAT MEDIS & NOTIFIKASI — demo.
 */
import * as D from './data.js';
import { log, setJam, hariLalu, fmtTgl, tambahHari, hariIniNyata, jam, sekarangNyata } from './lib.js';

const pada = async (n, hhmm) => setJam(hariLalu(n, hhmm));

// =============================================================================
// PEMASOK (dibutuhkan sebelum penerimaan farmasi)
// =============================================================================
export async function seedPemasok(ctx) {
  const { db, api, langkah } = ctx;
  log.judul('Pemasok (fiktif)');
  const log1 = api.sebagai('log.bambang');
  for (const p of D.PEMASOK.slice(0, ctx.opsi.pemasok)) {
    const r = await langkah(`pemasok:${p.kode}`, 'pemasok', async () => (await db.idDari('pemasok', 'kode', p.kode)) ?? (await log1.post('/logistik/pemasok', {
      kode: p.kode, nama: p.nama, kategori: p.kategori, alamat: p.alamat, kota: p.kota, telepon: p.telepon, kontak_nama: p.kontak_nama,
      email: `${p.kode.toLowerCase()}@demo-pemasok.id`, termin_hari: p.termin_hari, no_izin: p.no_izin, izin_berlaku: p.izin ? tambahHari(hariIniNyata(), p.izin) : null, aktif: true,
    })).id);
    (r.baru ? log.ok : log.lewat)(`${p.nama} (${p.kategori}, termin ${p.termin_hari} hari)`);
  }
}

/**
 * Lunasi utang pemasok (utang dibuat otomatis & asinkron oleh posting akuntansi
 * setelah penerimaan barang → tunggu sebentar sampai barisnya ada).
 */
async function bayarHutang(ctx, { kunci, noFaktur, n, referensi, pemasok }) {
  const { db, api, langkah } = ctx;
  let h = null;
  for (let i = 0; i < 20 && !h; i++) {
    h = await db.satu('SELECT id, sisa, status FROM hutang WHERE no_faktur = ? ORDER BY id LIMIT 1', [noFaktur]);
    if (!h) await new Promise((r) => setTimeout(r, 250));
  }
  if (!h) return log.peringatan(`Utang faktur ${noFaktur} belum terbentuk — pelunasan dilewati (jalankan ulang nanti)`);
  const r = await langkah(`akuntansi:bayar-hutang:${kunci}`, 'hutang_pembayaran', async () => {
    if (h.status !== 'TERBUKA') return { id: h.id, jumlah: 0 };
    await pada(n, '10:00');
    const jumlah = Number(h.sisa);
    await api.sebagai('keu.hendra').post(`/akuntansi/hutang/${h.id}/bayar`, { tanggal: fmtTgl(hariLalu(n)), jumlah, rekening_id: await db.idDari('rekening_kas', 'kode', 'BANK-1'), referensi });
    return { id: h.id, jumlah };
  });
  (r.baru ? log.ok : log.lewat)(`Utang ${pemasok} (faktur ${noFaktur}) dilunasi via Bank Operasional 1`);
}

const namaPemasok = (ctx, i) => (D.PEMASOK.slice(0, Math.max(ctx.opsi.pemasok, 1))[i] ?? D.PEMASOK[i]).nama;

// =============================================================================
// STOK FARMASI: penerimaan ke Gudang Farmasi (±75 hari lalu) → distribusi ke depo
// =============================================================================
export async function seedStokFarmasi(ctx) {
  const { api, langkah, db } = ctx;
  log.judul('Stok farmasi (batch, kedaluwarsa, distribusi depo)');
  const ttk = api.sebagai('ttk.dimas');
  const gdf = await ctx.unitId('GDF');
  const hariIni = hariIniNyata();
  const kelompok = [
    { kunci: 'obat', supplier: namaPemasok(ctx, 0), faktur: 'FPS/DEMO/0001', barang: ctx.obatAktif, n: 75 },
    { kunci: 'bmhp', supplier: namaPemasok(ctx, 1), faktur: 'MAM/DEMO/0001', barang: ctx.bmhpAktif, n: 74 },
  ];
  for (const k of kelompok) {
    if (!k.barang.length) continue;
    const r = await langkah(`stok-penerimaan:${k.kunci}`, 'penerimaan_barang', async () => {
      await pada(k.n, '10:00');
      const items = [];
      for (const b of k.barang) {
        for (const [batch, expHari, qty] of b.batch) {
          let exp = tambahHari(hariIni, expHari);
          if (!jam.aktif && expHari <= 0) exp = tambahHari(hariIni, 7); // tanpa jam demo batch kedaluwarsa tidak bisa diterima
          items.push({ barang_id: await ctx.barangId(b.kode), no_batch: batch, expired_at: exp, qty, harga_beli: b.hb });
        }
      }
      const res = await ttk.post('/farmasi/stok/penerimaan', { depo_id: gdf, tanggal: fmtTgl(hariLalu(k.n)), no_faktur: k.faktur, supplier: k.supplier, catatan: `${D.PENANDA} Pengadaan awal`, items });
      return { id: res.id, no_penerimaan: res.no_penerimaan, baris: items.length };
    });
    (r.baru ? log.ok : log.lewat)(`Penerimaan ${k.kunci.toUpperCase()} dari ${k.supplier}: ${r.no_penerimaan} (${r.baris} batch)`);
  }
  for (const [depo, nHari] of [['FRJ', 70], ['FRI', 70]]) {
    const r = await langkah(`stok-transfer:${depo}`, 'stok_transfer', async () => {
      await pada(nHari, depo === 'FRJ' ? '09:00' : '09:30');
      const items = [];
      const spesial = { ...(D.TRANSFER_DEPO[depo] ?? {}), ...(D.TRANSFER_BMHP[depo] ?? {}) };
      for (const b of [...ctx.obatAktif, ...ctx.bmhpAktif]) {
        const total = b.batch.reduce((s, x) => s + x[2], 0);
        const qty = spesial[b.kode] ?? Math.floor(total * (depo === 'FRJ' ? 0.3 : 0.2));
        if (qty > 0) items.push({ barang_id: await ctx.barangId(b.kode), qty });
      }
      if (!items.length) return null;
      const res = await ttk.post('/farmasi/stok/transfer', { dari_depo_id: gdf, ke_depo_id: await ctx.unitId(depo), catatan: `${D.PENANDA} Distribusi rutin gudang → depo`, items });
      return { id: null, no_transfer: res.no_transfer, baris: items.length };
    });
    (r.baru ? log.ok : log.lewat)(`Distribusi Gudang Farmasi → ${depo}: ${r.no_transfer ?? '-'} (${r.baris ?? 0} item)`);
  }
  if (ctx.obatAktif.length) await bayarHutang(ctx, { kunci: 'farmasi-obat', noFaktur: 'FPS/DEMO/0001', n: 45, referensi: 'TRF-DEMO-0101', pemasok: namaPemasok(ctx, 0) });
  await setJam(null);
  const exp = await db.nilai('SELECT COUNT(*) FROM stok WHERE qty > 0 AND expired_at < CURDATE()');
  const hampir = await db.nilai('SELECT COUNT(*) FROM stok WHERE qty > 0 AND expired_at BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 90 DAY)');
  log.info(`Batch kedaluwarsa: ${exp}, hampir kedaluwarsa (≤ 90 hari): ${hampir}`);
}

// =============================================================================
// LOGISTIK UMUM: barang umum, PR → PO → penerimaan, permintaan unit
// =============================================================================
export async function seedLogistik(ctx) {
  const { api, langkah, db } = ctx;
  log.judul('Logistik umum (PR → PO → penerimaan, permintaan unit)');
  const lg = api.sebagai('log.bambang');
  const barang = D.BARANG_UMUM.slice(0, ctx.opsi.barang);
  for (const b of barang) {
    await langkah(`barang-umum:${b.kode}`, 'barang', async () => (await db.idDari('barang', 'kode', b.kode)) ?? (await lg.post('/logistik/barang-umum', {
      kode: b.kode, nama: b.nama, jenis: b.jenis, kategori_umum: b.kategori, satuan: b.satuan, harga_beli: b.hb, stok_minimum: b.min, lead_time_hari: 7, kelas_ven: 'N', aktif: true,
    })).id);
  }
  log.ok(`${barang.length} barang umum (ATK, linen, kebersihan)`);
  if (!barang.length || ctx.opsi.pemasok < 3) {
    log.peringatan('Alur PR/PO dilewati (butuh ≥ 1 barang umum & 3 pemasok)');
    return;
  }
  const gdu = await ctx.unitId('GDU');
  const pemasokId = await db.idDari('pemasok', 'kode', 'SUP-003');

  const pr = await langkah('logistik:pr', 'permintaan_pembelian', async () => {
    await pada(40, '10:00');
    const items = [];
    for (const b of barang) items.push({ barang_id: await ctx.barangId(b.kode), qty: b.qty, harga_perkiraan: b.hb });
    const r = await lg.post('/logistik/pr', { unit_id: gdu, gudang_id: gdu, dibutuhkan_tgl: fmtTgl(hariLalu(30)), justifikasi: `${D.PENANDA} Pengadaan rutin bulanan ATK, linen & bahan kebersihan`, items });
    await lg.post(`/logistik/pr/${r.id}/ajukan`);
    await pada(39, '09:15');
    await api.sebagai('karu.lusiana').post(`/logistik/pr/${r.id}/putuskan`, { setuju: true, catatan: 'Disetujui sesuai kebutuhan rutin' });
    return { id: r.id, no_pr: r.no_pr };
  });
  const po = await langkah('logistik:po', 'purchase_order', async () => {
    await pada(38, '10:30');
    const items = [];
    for (const b of barang) items.push({ barang_id: await ctx.barangId(b.kode), qty: b.qty, harga: b.hb, diskon_persen: b.kategori === 'Linen' ? 5 : 0 });
    const r = await lg.post('/logistik/po', { pr_id: pr.id, pemasok_id: pemasokId, gudang_id: gdu, tanggal_kirim: fmtTgl(hariLalu(33)), ppn_persen: 11, catatan: D.PENANDA, items });
    await lg.post(`/logistik/po/${r.id}/terbitkan`);
    return { id: r.id, no_po: r.no_po, total: r.total };
  });
  const grn = await langkah('logistik:penerimaan', 'penerimaan_logistik', async () => {
    await pada(33, '13:00');
    const detail = await lg.get(`/logistik/po/${po.id}`);
    const r = await lg.post('/logistik/penerimaan', {
      po_id: po.id, no_faktur: 'SRA/DEMO/2026/0187', tanggal_faktur: fmtTgl(hariLalu(33)), tanggal: fmtTgl(hariLalu(33)), no_surat_jalan: 'SJ-DEMO-0187', catatan: D.PENANDA,
      items: detail.items.map((it) => ({ po_item_id: it.id, qty: it.qty_sisa ?? it.qty })),
    });
    return { id: r.id, no_penerimaan: r.no_penerimaan, total: r.total, no_faktur: 'SRA/DEMO/2026/0187' };
  });
  log.ok(`PR ${pr.no_pr} → PO ${po.no_po} → penerimaan ${grn.no_penerimaan} (faktur Rp${Number(grn.total ?? po.total).toLocaleString('id-ID')})`);

  const minta = barang.filter((b) => ['BU005', 'BU006', 'BU009', 'BU010'].includes(b.kode));
  if (minta.length) {
    const pu = await langkah('logistik:permintaan-unit', 'permintaan_unit', async () => {
      await pada(20, '09:00');
      const karu = api.sebagai('karu.lusiana');
      const items = [];
      for (const b of minta) items.push({ barang_id: await ctx.barangId(b.kode), qty: b.kode === 'BU010' ? 6 : 10 });
      const r = await karu.post('/logistik/permintaan-unit', { unit_peminta_id: await ctx.unitId('RIMEL'), gudang_id: gdu, keperluan: `${D.PENANDA} Kebutuhan linen & kebersihan Ruang Melati`, ajukan: true, items });
      await pada(20, '13:30');
      await ctx.admin.post(`/logistik/permintaan-unit/${r.id}/putuskan`, { setuju: true, catatan: 'Setuju' });
      await pada(19, '09:00');
      await lg.post(`/logistik/permintaan-unit/${r.id}/distribusi`, {});
      await pada(19, '10:15');
      await karu.post(`/logistik/permintaan-unit/${r.id}/terima`, {});
      return { id: r.id, no: r.no_permintaan ?? r.nomor ?? r.id };
    });
    log.ok(`Permintaan barang unit Ruang Melati → Gudang Umum: ${pu.no} (diterima)`);
  }
  await bayarHutang(ctx, { kunci: 'logistik', noFaktur: 'SRA/DEMO/2026/0187', n: 12, referensi: 'TRF-DEMO-0102', pemasok: namaPemasok(ctx, 2) });
  await setJam(null);
}

// =============================================================================
// KEUANGAN: saldo awal kas/bank, aset tetap + penyusutan, pembayaran utang
// =============================================================================
export async function seedKeuangan(ctx) {
  const { api, langkah, db } = ctx;
  log.judul('Keuangan & akuntansi');
  const keu = api.sebagai('keu.hendra');
  const akun = async (kode) => {
    const id = await db.idDari('akun', 'kode', kode);
    if (!id) throw new Error(`Akun ${kode} belum ada (bagan akun standar belum dimuat)`);
    return id;
  };
  const now = sekarangNyata();
  const awal = new Date(now.getFullYear(), now.getMonth() - 4, 1);
  const tglAwal = fmtTgl(awal);
  const saldo = [['1-1101', 5_000_000], ['1-1102', 5_000_000], ['1-1103', 2_500_000], ['1-1110', 1_250_000_000], ['1-1111', 350_000_000]];
  const total = saldo.reduce((s, [, v]) => s + v, 0);
  const sa = await langkah('akuntansi:saldo-awal', 'jurnal', async () => {
    await setJam(new Date(awal.getFullYear(), awal.getMonth(), awal.getDate(), 9, 0));
    const baris = [];
    for (const [kode, v] of saldo) baris.push({ akun_id: await akun(kode), debit: v, kredit: 0, keterangan: 'Saldo awal' });
    baris.push({ akun_id: await akun('3-1001'), debit: 0, kredit: total, keterangan: 'Modal disetor (saldo awal)' });
    const j = await keu.post('/akuntansi/jurnal', { tanggal: tglAwal, jenis: 'SALDO_AWAL', keterangan: `${D.PENANDA} Saldo awal kas & bank`, baris, ajukan: true });
    await setJam(new Date(awal.getFullYear(), awal.getMonth(), awal.getDate(), 10, 0));
    await ctx.admin.post(`/akuntansi/jurnal/${j.id}/setujui`, { catatan: 'Sesuai neraca pembukaan' });
    return { id: j.id, no_jurnal: j.no_jurnal };
  });
  log.ok(`Saldo awal ${tglAwal}: kas & bank Rp${total.toLocaleString('id-ID')} (${sa.no_jurnal}, POSTED)`);

  const perolehan = new Date(awal.getFullYear(), awal.getMonth(), 10);
  const aset = await langkah('akuntansi:aset:USG', 'aset_tetap', async () => {
    await setJam(new Date(perolehan.getFullYear(), perolehan.getMonth(), perolehan.getDate(), 11, 0));
    const r = await keu.post('/akuntansi/aset', {
      kode: 'AST-ALM-0001', nama: 'Mesin USG 4D (Radiologi)', kelompok: 'ALAT_MEDIS', tanggal_perolehan: fmtTgl(perolehan), harga_perolehan: 385_000_000,
      nilai_residu: 25_000_000, umur_bulan: 96, metode: 'GARIS_LURUS', unit_id: await ctx.unitId('RAD'), lokasi: 'Ruang USG Radiologi', merk: 'Sonomedika SM-400',
      no_seri: 'DEMO-USG-0001', keterangan: `${D.PENANDA} Dibeli tunai via Bank Operasional 1`, akun_sumber_id: await akun('1-1110'),
    });
    return { id: r.id, kode: r.kode };
  });
  let bulanSusut = 0;
  for (let m = 0; ; m++) {
    const b = new Date(perolehan.getFullYear(), perolehan.getMonth() + m, 1);
    if (b.getFullYear() > now.getFullYear() || (b.getFullYear() === now.getFullYear() && b.getMonth() >= now.getMonth())) break;
    const r = await langkah(`akuntansi:penyusutan:${b.getFullYear()}-${b.getMonth() + 1}`, 'aset_penyusutan', async () => {
      await setJam(new Date(b.getFullYear(), b.getMonth() + 1, 1, 8, 0));
      try {
        const res = await keu.post('/akuntansi/aset/penyusutan', { tahun: b.getFullYear(), bulan: b.getMonth() + 1 });
        return { id: res.jurnal?.id ?? null, total: res.total };
      } catch (e) {
        if (e.status === 409) return { id: null, total: null, catatan: 'sudah diposting' };
        throw e;
      }
    });
    if (r.id || r.total) bulanSusut++;
  }
  log.ok(`Aset tetap ${aset.kode} Mesin USG Rp385.000.000 (umur 8 tahun, garis lurus) + penyusutan ${bulanSusut} bulan`);

  await setJam(null);
  const jurnal = await db.q("SELECT sumber, COUNT(*) n FROM jurnal WHERE status = 'POSTED' GROUP BY sumber ORDER BY n DESC").catch(() => []);
  if (jurnal.length) log.info(`Jurnal POSTED per sumber: ${jurnal.map((j) => `${j.sumber ?? '-'} ${j.n}`).join(', ')}`);
}

// =============================================================================
// MUTU, PPI, KEPUASAN, ALAT MEDIS, NOTIFIKASI
// =============================================================================
export async function seedMutuDanLainnya(ctx) {
  const { api, langkah, db } = ctx;
  const mutu = api.sebagai('mutu.sari');

  log.judul('Indikator mutu (INM), insiden, risiko, PPI & kepuasan');
  const INM = {
    'INM-01': [[176, 200], [183, 200], [188, 200]],
    'INM-03': [[412, 420], [433, 438], [427, 430]],
    'INM-05': [[612, 780], [655, 790], [690, 805]],
    'INM-07': [[118, 140], [124, 142], [131, 145]],
    'INM-09': [[1820, 2010], [1904, 2050], [1960, 2080]],
    'INM-11': [[96, 100], [104, 106], [99, 100]],
    'INM-13': [[3970, 50], [4040, 51], [4180, 52]],
  };
  const now = sekarangNyata();
  let nCapaian = 0;
  for (const [kode, nilai] of Object.entries(INM)) {
    const indikatorId = await db.idDari('mutu_indikator', 'kode', kode);
    if (!indikatorId) continue;
    for (const [i, [num, den]] of nilai.entries()) {
      const b = new Date(now.getFullYear(), now.getMonth() - (3 - i), 1);
      const periode = `${b.getFullYear()}-${String(b.getMonth() + 1).padStart(2, '0')}`;
      const r = await langkah(`mutu-capaian:${kode}:${periode}`, 'mutu_capaian', async () => {
        await mutu.put('/mutu/capaian', { indikator_id: indikatorId, unit_id: 0, periode, numerator: num, denominator: den, analisis: `${D.PENANDA} Capaian bulanan` });
        return null;
      });
      if (r.baru) nCapaian++;
    }
  }
  log.ok(`Capaian INM 3 bulan terakhir untuk ${Object.keys(INM).length} indikator${nCapaian ? ` (${nCapaian} baris baru)` : ''}`);

  const ikp = await langkah('mutu:ikp-knc', 'ikp', async () => {
    const t = await pada(12, '14:35');
    const r = await api.sebagai('ns.maria').post('/mutu/ikp', {
      jenis: 'KNC', tanggal_insiden: `${fmtTgl(t)} 14:20:00`, unit_id: await ctx.unitId('RIMEL'), kategori: 'Kesalahan pemberian obat (LASA)',
      kronologi: `${D.PENANDA} Saat persiapan obat siang, amlodipin 5 mg hampir diberikan kepada pasien bed sebelah yang mendapat amlodipin 10 mg. Terdeteksi saat double check dengan rekan sebelum diberikan.`,
      tindakan_segera: 'Obat dikembalikan ke kotak obat pasien yang benar, dilakukan verifikasi ulang 6 benar.', tindakan_oleh: 'PERAWAT', pelapor_pertama: 'KARYAWAN',
      dampak: 1, probabilitas: 2, anonim: false,
    });
    await pada(11, '09:00');
    await mutu.post(`/mutu/ikp/${r.id}/status`, { status: 'DIVERIFIKASI', catatan: 'Grading biru — investigasi sederhana oleh kepala ruangan' });
    return { id: r.id, no: r.no_laporan, grading: r.grading };
  });
  log.ok(`Laporan insiden KNC ${ikp.no} (grading ${ikp.grading ?? '-'}, diverifikasi)`);

  const risiko = await langkah('mutu:risiko', 'risiko_register', async () => (await mutu.post('/mutu/risiko', {
    unit_id: await ctx.unitId('FRJ'), kategori: 'KLINIS', risiko: 'Kesalahan penyerahan obat LASA (look-alike sound-alike)',
    penyebab: 'Kemasan & nama obat mirip, beban kerja tinggi jam sibuk', akibat: 'Pasien menerima obat yang salah', pengendalian: 'Label LASA, penyimpanan terpisah, double check, edukasi',
    dampak: 4, probabilitas: 3, dampak_residual: 3, probabilitas_residual: 2, pic_id: await db.idDari('pengguna', 'username', 'apt.fajar'), tenggat: tambahHari(hariIniNyata(), 60), status: 'DIMITIGASI',
  })).id);
  log.ok(`Register risiko: LASA di depo farmasi RJ (#${risiko.id})`);

  await langkah('ppi:kejadian', 'ppi_kejadian', async () => (await pada(15, '10:00'), await mutu.post('/ppi/kejadian', {
    tanggal: fmtTgl(hariLalu(15)), unit_id: await ctx.unitId('RIMEL'), jenis: 'PHLEBITIS', keterangan: `${D.PENANDA} Plebitis grade 1 di vena metakarpal hari ke-3 pemasangan infus; kateter dilepas & dipindah`,
  })).id);
  for (const [unit, profesi, peluang, patuh] of [['RIMEL', 'PERAWAT', 40, 36], ['IGD', 'DOKTER', 20, 16]]) {
    await langkah(`ppi:audit:${unit}:${profesi}`, 'ppi_audit', async () => (await pada(16, '11:00'), await mutu.post('/ppi/audit', { tanggal: fmtTgl(hariLalu(16)), unit_id: await ctx.unitId(unit), jenis: 'KEBERSIHAN_TANGAN', profesi, peluang, patuh })).id);
  }
  log.ok('PPI: 1 kejadian plebitis + 2 audit kepatuhan kebersihan tangan');

  const komplain = await langkah('kepuasan:komplain', 'komplain', async () => {
    await pada(6, '10:00');
    const r = await mutu.post('/kepuasan/komplain', {
      diterima_at: `${fmtTgl(hariLalu(6))} 09:45:00`, kanal: 'WHATSAPP', kategori: 'ADMINISTRASI', grading: 'HIJAU', pelapor_nama: 'Keluarga pasien (inisial H.S.)', pelapor_kontak: '081200009901',
      unit_id: await ctx.unitId('ADM'), deskripsi: `${D.PENANDA} Antrean pendaftaran pagi hari terlalu lama (± 45 menit) dan informasi nomor antrean kurang jelas.`,
    });
    await pada(6, '13:00');
    await mutu.post(`/kepuasan/komplain/${r.id}/tanggapi`, { tanggapan: 'Mohon maaf atas ketidaknyamanannya. Mulai minggu ini loket pendaftaran pagi ditambah 1 petugas dan layar antrean diperbaiki.' });
    await mutu.post(`/kepuasan/komplain/${r.id}/selesai`);
    return { id: r.id, no: r.no_komplain };
  });
  log.ok(`Pengaduan ${komplain.no} (ditanggapi & selesai)`);

  await setJam(null);
  const survei = await langkah('kepuasan:survei', 'survei_respon', async () => {
    const ip = `10.99.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`;
    const f = await api.mentah('GET', '/kepuasan/publik/form?unit=PANA', { headers: { 'x-forwarded-for': ip } });
    if (!f.res.ok) throw new Error(`Form survei: ${JSON.stringify(f.json).slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, 3500)); // token formulir minimal berumur 3 detik (anti-bot)
    const jawaban = Object.fromEntries(f.json.data.template.pertanyaan.map((p, i) => [p.kode, i % 4 === 0 ? 3 : 4]));
    const r = await api.mentah('POST', '/kepuasan/publik/respon', {
      headers: { 'x-forwarded-for': ip },
      body: { unit: 'PANA', form_token: f.json.data.form_token, jawaban, saran: 'Dokter & perawat ramah. Ruang tunggu anak mohon ditambah mainan.', jenis_kelamin: 'P', kelompok_umur: '30-39' },
    });
    if (!r.res.ok) throw new Error(`Respon survei: ${JSON.stringify(r.json).slice(0, 200)}`);
    return null;
  }).catch((e) => log.peringatan(`Survei kepuasan dilewati: ${e.message}`));
  if (survei) log.ok('1 respon survei kepuasan (IKM) Poli Anak');

  // ---------------------------------------------------------------------------
  log.judul('Inventaris alat medis & kalibrasi');
  const lg = api.sebagai('log.bambang');
  const asetUsg = await db.idDari('aset_tetap', 'kode', 'AST-ALM-0001');
  const pemasokAlkes = await db.idDari('pemasok', 'kode', 'SUP-002');
  for (const a of D.ALAT) {
    const r = await langkah(`alat:${a.kode}`, 'alat', async () => {
      let id = await db.idDari('alat', 'kode', a.kode);
      if (!id) {
        id = (await lg.post('/alat', {
          kode: a.kode, nama: a.nama, kategori: 'ALKES', merk: a.merk, tipe: a.tipe, no_seri: a.no_seri, no_izin_edar: `AKL DEMO ${a.no_seri.slice(-4)}`,
          kelas_risiko: a.kelas_risiko, unit_id: await ctx.unitId(a.unit), tanggal_perolehan: tambahHari(hariIniNyata(), -(a.kalibrasiHariLalu + 30)),
          nilai_perolehan: a.nilai, sumber_perolehan: 'PEMBELIAN', pemasok_id: pemasokAlkes, aset_id: a.aset ? asetUsg : null, status: 'BAIK',
          interval_pemeliharaan_hari: 180, wajib_kalibrasi: true, interval_kalibrasi_bulan: 12, catatan: D.PENANDA,
        })).id;
      }
      const tgl = tambahHari(hariIniNyata(), -a.kalibrasiHariLalu);
      await lg.post(`/alat/${id}/kalibrasi`, { tanggal: tgl, lembaga: 'PT Kalibrasi Medika Nusantara', no_sertifikat: `KAL-DEMO-${a.no_seri.slice(-4)}`, berlaku_sampai: tambahHari(tgl, 365), hasil: 'LAIK', biaya: 750000, catatan: 'Kalibrasi berkala' });
      await lg.post(`/alat/${id}/pemeliharaan`, { jenis: 'PREVENTIF', tanggal: tambahHari(tgl, 2), pelaksana: 'Teknisi IPSRS', hasil: 'BAIK', catatan: 'Pemeliharaan preventif berkala' });
      return id;
    });
    const sisa = a.kalibrasiHariLalu > 365 ? `kalibrasi kedaluwarsa ${a.kalibrasiHariLalu - 365} hari` : `kalibrasi berlaku ${365 - a.kalibrasiHariLalu} hari lagi`;
    (r.baru ? log.ok : log.lewat)(`${a.nama} (${a.unit}) — ${sisa}`);
  }

  // ---------------------------------------------------------------------------
  log.judul('Notifikasi');
  const tpl = await langkah('notifikasi:template:TAGIHAN_FINAL_WA', 'notifikasi_template', async () => (await db.idDari('notifikasi_template', 'kode', 'TAGIHAN_FINAL_WA')) ?? (await ctx.admin.post('/notifikasi/template', {
    kode: 'TAGIHAN_FINAL_WA', nama: 'Info tagihan siap dibayar (WhatsApp)', kanal: 'WA', pemicu: 'TAGIHAN_FINAL',
    isi: 'Yth. {nama}, tagihan {no_tagihan} di {rs} sudah final. Silakan melakukan pembayaran di kasir atau melalui portal pasien. Terima kasih.', aktif: true,
  })).id);
  (tpl.baru ? log.ok : log.lewat)('Template WA "Info tagihan siap dibayar" (pemicu TAGIHAN_FINAL)');
}
