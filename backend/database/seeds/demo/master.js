/**
 * DATA MASTER DEMO — unit, kamar/bed, penjamin & kontrak, nakes, jadwal praktik,
 * layanan/tarif/parameter lab, obat & BMHP, paket layanan & MCU.
 * Semua lewat endpoint master yang sama dengan layar aplikasi (validasi identik).
 */
import * as D from './data.js';
import { log, tambahHari, hariIniNyata } from './lib.js';

/** Tanggal mulai berlaku tarif demo: 1 Januari tahun lalu (agar kunjungan masa lalu ikut bertarif). */
export const tarifBerlakuMulai = () => `${Number(hariIniNyata().slice(0, 4)) - 1}-01-01`;

export async function seedMaster(ctx) {
  const { db, admin, langkah } = ctx;

  // ---------------------------------------------------------------------------
  log.judul('Referensi ICD-10 / ICD-9-CM tambahan');
  // Tabel kode ICD tidak punya endpoint tulis (data referensi WHO) → INSERT IGNORE.
  for (const [kode, nama] of D.ICD10_TAMBAHAN) await db.q('INSERT IGNORE INTO icd10 (kode, nama, bab) VALUES (?, ?, ?)', [kode, nama, kode[0]]);
  for (const [kode, nama] of D.ICD9_TAMBAHAN) await db.q('INSERT IGNORE INTO icd9cm (kode, nama) VALUES (?, ?)', [kode, nama]);
  log.ok(`${D.ICD10_TAMBAHAN.length} kode ICD-10 & ${D.ICD9_TAMBAHAN.length} kode ICD-9-CM dipastikan ada`);

  // ---------------------------------------------------------------------------
  log.judul('Unit layanan, kamar & tempat tidur');
  for (const u of D.UNIT_TAMBAHAN) {
    const r = await langkah(`unit:${u.kode}`, 'unit', async () => {
      const ada = await db.idDari('unit', 'kode', u.kode);
      if (ada) return ada;
      return (await admin.post('/master/unit', { ...u, aktif: true })).id;
    });
    (r.baru ? log.ok : log.lewat)(`Unit ${u.nama}`);
  }
  for (const k of D.KAMAR_TAMBAHAN) {
    const r = await langkah(`kamar:${k.kode}`, 'kamar', async () => {
      let id = await db.idDari('kamar', 'kode', k.kode);
      if (!id) id = (await admin.post('/master/kamar', { unit_id: await ctx.unitId(k.unit), kelas_id: await ctx.kelasId(k.kelas), kode: k.kode, nama: k.nama, tarif_harian: k.tarif })).id;
      for (const bed of k.bed) {
        const adaBed = await db.satu('SELECT id FROM tempat_tidur WHERE kamar_id = ? AND kode = ?', [id, bed]);
        if (!adaBed) await admin.post('/master/tempat-tidur', { kamar_id: id, kode: bed, status: 'KOSONG' });
      }
      return id;
    });
    (r.baru ? log.ok : log.lewat)(`Kamar ${k.nama} (${k.bed.length} bed)`);
  }

  // ---------------------------------------------------------------------------
  log.judul('Penjamin (asuransi & perusahaan fiktif)');
  for (const p of D.PENJAMIN_TAMBAHAN) {
    const r = await langkah(`penjamin:${p.kode}`, 'penjamin', async () => (await db.idDari('penjamin', 'kode', p.kode)) ?? (await admin.post('/master/penjamin', { ...p, aktif: true })).id);
    (r.baru ? log.ok : log.lewat)(p.nama);
  }

  // ---------------------------------------------------------------------------
  log.judul('Tenaga kesehatan & jadwal praktik dokter');
  for (const [i, n] of D.NAKES.entries()) {
    const sipSampai = tambahHari(hariIniNyata(), n.sipHari ?? 400 + i * 37);
    const body = {
      kode: n.kode, nama: n.nama, gelar_depan: n.gd, gelar_belakang: n.gb, jenis_kelamin: n.jk, profesi: n.profesi,
      spesialisasi: n.spes ?? null,
      no_str: `STR-DEMO-${n.kode}-${String(2016 + (i % 8))}`,
      no_sip: `SIP/DEMO/${n.kode}/${2024 + (i % 2)}`,
      sip_berlaku: sipSampai,
      no_hp: `08120000${String(2001 + i).padStart(4, '0')}`,
      aktif: true,
    };
    const r = await langkah(`nakes:${n.kode}`, 'nakes', async () => {
      const ada = await db.idDari('nakes', 'kode', n.kode);
      if (ada) {
        // Nakes dasar dari seed.js → lengkapi STR/SIP & profesi tanpa mengubah identitasnya.
        await admin.patch(`/master/nakes/${ada}`, { no_str: body.no_str, no_sip: body.no_sip, sip_berlaku: body.sip_berlaku, no_hp: body.no_hp, spesialisasi: body.spesialisasi, profesi: body.profesi });
        return { id: ada, dasar: true };
      }
      return (await admin.post('/master/nakes', body)).id;
    });
    (r.baru ? log.ok : log.lewat)(`${[n.gd, n.nama].filter(Boolean).join(' ')}${n.gb ? `, ${n.gb}` : ''} — ${n.profesi}`);
  }
  for (const j of D.JADWAL_PRAKTIK) {
    for (const hari of j.hari) {
      await langkah(`jadwal-dokter:${j.nakes}:${j.unit}:${hari}`, 'jadwal_dokter', async () => {
        const nakesId = await ctx.nakesId(j.nakes);
        const unitId = await ctx.unitId(j.unit);
        const ada = await db.satu('SELECT id FROM jadwal_dokter WHERE nakes_id = ? AND unit_id = ? AND hari = ?', [nakesId, unitId, hari]);
        if (ada) return ada.id;
        return (await admin.post('/master/jadwal-dokter', { nakes_id: nakesId, unit_id: unitId, hari, jam_mulai: j.mulai, jam_selesai: j.selesai, kuota: 25, kuota_jkn: 15 })).id;
      });
    }
  }
  log.ok(`Jadwal praktik: ${await db.nilai('SELECT COUNT(*) FROM jadwal_dokter WHERE aktif = 1')} slot (Senin–Sabtu)`);

  // ---------------------------------------------------------------------------
  log.judul('Layanan, tarif & parameter laboratorium');
  const mulai = tarifBerlakuMulai();
  for (const l of D.LAYANAN_TAMBAHAN) {
    await langkah(`layanan:${l.kode}`, 'layanan', async () => (await db.idDari('layanan', 'kode', l.kode)) ?? (await admin.post('/master/layanan', { kode: l.kode, nama: l.nama, kategori: l.kategori, icd9_kode: l.icd9 ?? null, aktif: true })).id);
  }
  // Tarif umum semua layanan aktif (termasuk layanan dasar seed.js) berlaku sejak 1 Jan tahun lalu.
  const semuaLayanan = await db.q('SELECT id, kode FROM layanan WHERE deleted_at IS NULL AND aktif = 1');
  const tarifTambahan = Object.fromEntries(D.LAYANAN_TAMBAHAN.map((l) => [l.kode, l.tarif]));
  let tarifBaru = 0;
  for (const l of semuaLayanan) {
    const r = await langkah(`tarif:${l.kode}:umum:${mulai}`, 'tarif_layanan', async () => {
      const ada = await db.satu('SELECT id FROM tarif_layanan WHERE layanan_id = ? AND kelas_id IS NULL AND berlaku_mulai = ?', [l.id, mulai]);
      if (ada) return ada.id;
      // Layanan dasar: salin komponen tarif terbaru; layanan demo: dari katalog.
      let [js, jp, bhn] = tarifTambahan[l.kode] ?? [];
      if (js === undefined) {
        const t = await db.satu('SELECT jasa_sarana, jasa_pelayanan, bahan FROM tarif_layanan WHERE layanan_id = ? AND kelas_id IS NULL ORDER BY berlaku_mulai DESC LIMIT 1', [l.id]);
        if (!t) return null;
        [js, jp, bhn] = [t.jasa_sarana, t.jasa_pelayanan, t.bahan];
      }
      return (await admin.post('/master/tarif', { layanan_id: l.id, kelas_id: null, jasa_sarana: js, jasa_pelayanan: jp, bahan: bhn, berlaku_mulai: mulai })).id;
    });
    if (r.baru) tarifBaru++;
  }
  for (const t of D.TARIF_PER_KELAS) {
    const r = await langkah(`tarif:${t.layanan}:${t.kelas}:${mulai}`, 'tarif_layanan', async () => {
      const [js, jp, bhn] = t.tarif;
      return (await admin.post('/master/tarif', { layanan_id: await ctx.layananId(t.layanan), kelas_id: await ctx.kelasId(t.kelas), jasa_sarana: js, jasa_pelayanan: jp, bahan: bhn, berlaku_mulai: mulai })).id;
    });
    if (r.baru) tarifBaru++;
  }
  for (const [kodeLay, params] of Object.entries(D.LAB_PARAMETER)) {
    const layananId = await ctx.layananId(kodeLay);
    for (const [i, [kode, nama, satuan, min, max, kmin, kmax, loinc]] of params.entries()) {
      await langkah(`lab-parameter:${kodeLay}:${kode}`, 'lab_parameter', async () => {
        const ada = await db.satu('SELECT id FROM lab_parameter WHERE layanan_id = ? AND kode = ?', [layananId, kode]);
        if (ada) return ada.id;
        return (await admin.post('/master/lab-parameter', { layanan_id: layananId, kode, nama, satuan, tipe_hasil: 'ANGKA', rujukan_min: min, rujukan_max: max, kritis_min: kmin, kritis_max: kmax, loinc, urutan: i })).id;
      });
    }
  }
  const nLay = await db.q("SELECT kategori, COUNT(*) n FROM layanan WHERE deleted_at IS NULL GROUP BY kategori ORDER BY kategori");
  log.ok(`Layanan per kategori: ${nLay.map((r) => `${r.kategori} ${r.n}`).join(', ')}`);
  log.ok(`${tarifBaru} baris tarif baru (berlaku mulai ${mulai}); visite spesialis dibedakan per kelas`);

  // ---------------------------------------------------------------------------
  log.judul('Obat & BMHP');
  const obat = D.OBAT.slice(0, Math.max(ctx.opsi.obat, 0));
  const bmhp = D.BMHP.slice(0, Math.max(ctx.opsi.bmhp, 0));
  ctx.obatAktif = obat;
  ctx.bmhpAktif = bmhp;
  for (const o of obat) await simpanBarang(ctx, { ...o, jenis: 'OBAT' });
  for (const b of bmhp) await simpanBarang(ctx, { ...b, jenis: 'BMHP', gol: 'LAINNYA' });
  log.ok(`${obat.length} obat (${obat.filter((o) => o.ha).length} high-alert, ${obat.filter((o) => ['NARKOTIKA', 'PSIKOTROPIKA'].includes(o.gol)).length} narkotika/psikotropika) & ${bmhp.length} BMHP`);

  // ---------------------------------------------------------------------------
  log.judul('Paket layanan, paket MCU & kontrak penjamin');
  for (const p of D.PAKET) {
    const r = await langkah(`paket:${p.kode}`, 'paket_layanan', async () => {
      const ada = await db.idDari('paket_layanan', 'kode', p.kode).catch(() => null);
      if (ada) return ada;
      const items = [];
      for (const kode of p.items) items.push({ layanan_id: await ctx.layananId(kode), qty: 1 });
      return (await admin.post('/paket', { kode: p.kode, nama: p.nama, jenis: p.jenis, mode_tagih: p.mode_tagih, harga_paket: p.harga_paket, deskripsi: p.deskripsi, aktif: true, items })).id;
    });
    (r.baru ? log.ok : log.lewat)(`${p.nama}${p.harga_paket ? ` (Rp${p.harga_paket.toLocaleString('id-ID')})` : ''}`);
  }
  await seedKontrak(ctx);
}

async function simpanBarang(ctx, o) {
  const { db, admin, langkah } = ctx;
  await langkah(`barang:${o.kode}`, 'barang', async () => {
    let id = await db.idDari('barang', 'kode', o.kode);
    const atribut = { is_fornas: o.jenis === 'OBAT', is_kronis: Boolean(o.kronis), stok_minimum: o.min ?? 0 };
    if (id) {
      await admin.patch(`/master/barang/${id}`, atribut);
    } else {
      id = (await admin.post('/master/barang', {
        kode: o.kode, nama: o.nama, nama_generik: o.generik ?? null, jenis: o.jenis, bentuk: o.bentuk ?? null, kekuatan: o.kekuatan ?? null,
        satuan: o.satuan, golongan: o.gol, harga_beli: o.hb, margin_persen: 25, ...atribut, aktif: true,
      })).id;
    }
    if (o.jenis === 'OBAT') await admin.patch(`/cdss/barang/${id}`, { kelas_terapi: o.kt, high_alert: Boolean(o.ha) });
    await admin.patch(`/logistik/barang/${id}/perencanaan`, { kelas_ven: o.ven ?? (o.jenis === 'BMHP' ? 'E' : null), lead_time_hari: o.jenis === 'OBAT' ? 7 : 10, stok_minimum: o.min ?? 0 });
    return id;
  });
}

async function seedKontrak(ctx) {
  const { db, admin, langkah } = ctx;
  const hariIni = hariIniNyata();
  const awal = tarifBerlakuMulai();
  const akhir = `${Number(hariIni.slice(0, 4)) + 1}-12-31`;
  const KONTRAK = [
    {
      penjamin: 'ASR-SEHAT', no: 'PKS/ASS/2026/014', nama: 'Kerja sama layanan kesehatan PT Asuransi Sehat Sentosa', plafon_kunjungan: 2500000, plafon_tahunan: 50000000, termin: 30, hanya_peserta: false,
      aturan: { diskon: [{ sumber: 'SEMUA', tipe: 'PERSEN', nilai: 10 }], eksklusi: [{ jenis: 'SUMBER', sumber: 'ADMINISTRASI', keterangan: 'Biaya administrasi ditanggung peserta (iur biaya)' }], tingkat: [] },
    },
    {
      penjamin: 'ASR-MITRA', no: 'PKS/AMPN/2026/007', nama: 'Kerja sama PT Asuransi Mitra Proteksi Nusantara', plafon_kunjungan: 1500000, plafon_tahunan: 30000000, termin: 45, hanya_peserta: false,
      aturan: { diskon: [{ sumber: 'OBAT', tipe: 'PERSEN', nilai: 5 }, { sumber: 'LAB', tipe: 'PERSEN', nilai: 10 }], eksklusi: [], tingkat: [] },
    },
    {
      penjamin: 'PRS-AGRO', no: 'PKS/ALM/2026/003', nama: 'Pelayanan kesehatan karyawan PT Agro Lestari Makmur', plafon_kunjungan: 2000000, plafon_tahunan: 25000000, termin: 30, hanya_peserta: true,
      aturan: {
        diskon: [{ sumber: 'TINDAKAN', tipe: 'PERSEN', nilai: 15 }, { sumber: 'LAB', tipe: 'PERSEN', nilai: 10 }],
        eksklusi: [{ jenis: 'SUMBER', sumber: 'ADMINISTRASI', keterangan: 'Administrasi tidak ditanggung perusahaan' }],
        tingkat: [{ kode: 'STAF', nama: 'Staf', plafon_kunjungan: 1500000, plafon_tahunan: 15000000 }, { kode: 'MANAJER', nama: 'Manajer', plafon_kunjungan: 3500000, plafon_tahunan: 40000000 }],
      },
    },
  ];
  for (const k of KONTRAK) {
    const r = await langkah(`kontrak:${k.penjamin}`, 'kontrak_penjamin', async () => {
      const penjaminId = await db.idDari('penjamin', 'kode', k.penjamin);
      const ada = await db.satu('SELECT id FROM kontrak_penjamin WHERE penjamin_id = ? AND no_kontrak = ? AND deleted_at IS NULL', [penjaminId, k.no]);
      const id = ada?.id ?? (await admin.post('/kontrak', {
        penjamin_id: penjaminId, no_kontrak: k.no, nama: k.nama, berlaku_mulai: awal, berlaku_sampai: akhir, jenis_tagihan: 'KOLEKTIF',
        termin_hari: k.termin, wajib_jaminan: true, hanya_peserta: k.hanya_peserta, plafon_kunjungan: k.plafon_kunjungan, plafon_tahunan: k.plafon_tahunan,
        catatan: `${'[DEMO]'} Kontrak fiktif untuk demonstrasi`, aktif: true,
      })).id;
      const eksklusi = [];
      for (const e of k.aturan.eksklusi) eksklusi.push(e.layanan ? { jenis: 'LAYANAN', layanan_id: await ctx.layananId(e.layanan), keterangan: e.keterangan } : e);
      await admin.put(`/kontrak/${id}/aturan`, { diskon: k.aturan.diskon, eksklusi, tingkat: k.aturan.tingkat });
      return id;
    });
    (r.baru ? log.ok : log.lewat)(`Kontrak ${k.penjamin} (plafon/kunjungan Rp${k.plafon_kunjungan.toLocaleString('id-ID')})`);
  }
  const r = await langkah('mcu-kontrak:PRS-AGRO:MCU-DASAR', 'mcu_kontrak', async () =>
    (await admin.post('/mcu/kontrak', { penjamin_id: await db.idDari('penjamin', 'kode', 'PRS-AGRO'), paket_id: await db.idDari('paket_layanan', 'kode', 'MCU-DASAR'), harga: 400000, berlaku_mulai: awal, berlaku_sampai: akhir, catatan: '[DEMO] Harga MCU karyawan', aktif: true })).id,
  );
  (r.baru ? log.ok : log.lewat)('Harga kontrak MCU Karyawan Dasar untuk PT Agro Lestari Makmur');
}
