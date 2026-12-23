/**
 * PASIEN & PERJALANAN KLINIS DEMO — seluruhnya lewat API aplikasi
 * (pendaftaran → antrean → TTV/asesmen → CPPT → diagnosis → order lab/radiologi →
 *  resep & farmasi → kasir), dengan jam demo dimundurkan agar riwayatnya realistis.
 *
 * Pasien 1 (BPJS): Tn. Tigor Hasudungan Sitompul, 58 th — hipertensi + DM tipe 2 (calon PRB)
 *   • ±3 minggu lalu: rawat jalan Poli Penyakit Dalam (selesai, lab + radiologi, resep kronis)
 *   • 2 hari lalu: IGD (triase, lab cito nilai kritis, konsultasi Sp.PD) → RAWAT INAP Melati (masih dirawat)
 *   • hari ini: tiket antrean admisi (keluarga mengurus administrasi)
 * Pasien 2 (Asuransi): An. Aisyah Putri Ramadhani, 4 th — alergi kotrimoksazol
 *   • ±10 hari lalu: rawat jalan Poli Anak (bronkitis akut; lab + radiologi; surat sakit; bayar QRIS)
 *   • hari ini: kontrol Poli Anak (antrean menunggu)
 */
import * as D from './data.js';
import { log, setJam, hariLalu, hariKerjaLalu, sudahLewat, fmtWaktu, fmtTgl, tambahHari, hariIniNyata, sekarangNyata, jam } from './lib.js';

const TTD_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const TELAAH = {
  administratif: { identitas_pasien: true, nama_dokter_sip: true, tanggal_resep: true },
  farmasetik: { bentuk_kekuatan_sediaan: true, stabilitas: true },
  klinis: { indikasi: true, dosis: true, interaksi: true, alergi: true, duplikasi: true },
};

// -----------------------------------------------------------------------------
// Utilitas skenario
// -----------------------------------------------------------------------------
/** Setel jam demo ke hari-n pukul hh:mm; kembalikan string waktu untuk field `waktu`. */
async function pada(n, hhmm) {
  const d = await setJam(hariLalu(n, hhmm));
  return fmtWaktu(d);
}

/** NIK format Dukcapil: 6 digit kecamatan + DDMMYY (tgl +40 bila perempuan) + nomor urut 9001+. */
export function buatNik(kodeKelurahan, tglLahir, jk, urut) {
  const kec = (kodeKelurahan ?? '127101').slice(0, 6);
  const [y, m, d] = tglLahir.split('-');
  const dd = String(Number(d) + (jk === 'P' ? 40 : 0)).padStart(2, '0');
  return `${kec}${dd}${m}${y.slice(2)}${String(9000 + urut).padStart(4, '0')}`;
}

function buatHelper(ctx, prefix) {
  const { api, langkah, db } = ctx;
  const L = (kunci, fn, entitas = 'langkah') => langkah(`${prefix}:${kunci}`, entitas, fn);

  const templateCache = {};
  async function templateId(as, kode) {
    if (!Object.keys(templateCache).length) {
      for (const jenis of ['RJ', 'IGD', 'RI']) for (const t of await as.get(`/rme/form-template?jenis=${jenis}`)) templateCache[t.kode] = t.id;
    }
    if (!templateCache[kode]) throw new Error(`Template formulir ${kode} tidak ada`);
    return templateCache[kode];
  }

  return {
    L,
    async ttv(user, kid, waktu, v, kunci = 'ttv') {
      return L(`${kunci}`, async () => (await api.sebagai(user).post(`/rme/kunjungan/${kid}/ttv`, { waktu, ...v })).id, 'ttv');
    },
    async asesmen(user, kid, kode, waktu, data, kunci = kode) {
      const as = api.sebagai(user);
      return L(`asesmen:${kunci}`, async () => (await as.post(`/rme/kunjungan/${kid}/asesmen`, { template_id: await templateId(as, kode), waktu, data })).id, 'asesmen');
    },
    async cppt(user, kid, kunci, waktu, soap) {
      return L(`cppt:${kunci}`, async () => (await api.sebagai(user).post(`/rme/kunjungan/${kid}/cppt`, { waktu, ...soap })).id, 'cppt');
    },
    async diagnosa(user, kid, kode, tipe) {
      return L(`diagnosa:${kode}`, async () => (await api.sebagai(user).post(`/rme/kunjungan/${kid}/diagnosa`, { icd10_kode: kode, tipe })).id, 'diagnosa');
    },
    async tindakan(user, kid, kodeLayanan, waktu, extra = {}) {
      return L(`tindakan:${kodeLayanan}`, async () => (await api.sebagai(user).post(`/rme/kunjungan/${kid}/tindakan`, { layanan_id: await ctx.layananId(kodeLayanan), qty: 1, waktu, ...extra })).id, 'tindakan');
    },
    /** Order penunjang lengkap: order (dokter) → terima & sampel → hasil → [lapor kritis] → validasi. */
    async penunjang({ kunci, kid, jenis, dokter, items, diagnosa, prioritas = 'RUTIN', n, jamOrder, jamTerima, jamHasil, petugas, validator, hasilLab, hasilRad, kritis, dokterPengirim }) {
      const order = await L(`order:${kunci}`, async () => {
        await pada(n, jamOrder);
        const unit = await ctx.unitId(jenis === 'LAB' ? 'LAB' : 'RAD');
        const layanan = [];
        for (const k of items) layanan.push(await ctx.layananId(k));
        const o = await api.sebagai(dokter).post('/penunjang/order', {
          kunjungan_id: kid, jenis, unit_tujuan_id: unit, prioritas, diagnosa_klinis: diagnosa, items: layanan,
          dokter_pengirim_id: dokterPengirim ? await ctx.nakesId(dokterPengirim) : undefined, catatan: D.PENANDA,
        });
        return { id: o.id, no_order: o.no_order };
      }, 'order_penunjang');
      await L(`order:${kunci}:terima`, async () => {
        await pada(n, jamTerima);
        const as = api.sebagai(petugas);
        await as.post(`/penunjang/order/${order.id}/terima`);
        if (jenis === 'LAB') await as.post(`/penunjang/order/${order.id}/sampel`);
        return order.id;
      });
      await L(`order:${kunci}:hasil`, async () => {
        const waktu = await pada(n, jamHasil);
        const as = api.sebagai(jenis === 'LAB' ? petugas : validator);
        const detail = await as.get(`/penunjang/order/${order.id}`);
        if (jenis === 'LAB') {
          const hasil = [];
          for (const it of detail.items) for (const p of it.parameter ?? []) if (hasilLab[p.kode] !== undefined) hasil.push({ order_item_id: it.id, parameter_id: p.id, nilai: String(hasilLab[p.kode]) });
          const r = await as.put(`/penunjang/order/${order.id}/hasil-lab`, { hasil });
          if (r.kritis?.length && kritis) {
            await as.post(`/penunjang/order/${order.id}/lapor-kritis`, { waktu, penerima: kritis.penerima, media: 'TELEPON', baca_ulang: true, catatan: kritis.catatan });
          }
        } else {
          const itemsHasil = detail.items.map((it) => ({ order_item_id: it.id, ...(hasilRad[it.layanan_kode] ?? Object.values(hasilRad)[0]) }));
          await as.put(`/penunjang/order/${order.id}/hasil-radiologi`, { items: itemsHasil });
        }
        await api.sebagai(validator).post(`/penunjang/order/${order.id}/validasi`);
        return order.id;
      });
      return order;
    },
    /** Resep elektronik → telaah → siapkan → serahkan. */
    async resep({ kunci, kid, dokter, n, jamResep, jamTelaah, jamSerah, apoteker, items, diterima, catatan }) {
      const resep = await L(`resep:${kunci}`, async () => {
        await pada(n, jamResep);
        const body = { kunjungan_id: kid, catatan: catatan ?? D.PENANDA, items: [] };
        for (const it of items) body.items.push({ barang_id: await ctx.barangId(it.kode), qty: it.qty, signa: it.signa, rute: it.rute ?? null, catatan: it.catatan ?? null, kronis: Boolean(it.kronis) });
        const r = await api.sebagai(dokter).post('/farmasi/resep', body);
        return { id: r.id, no_resep: r.no_resep, items: r.items.map((x) => ({ id: x.id, barang_id: x.barang_id })) };
      }, 'resep');
      await L(`resep:${kunci}:serah`, async () => {
        const apt = api.sebagai(apoteker);
        await pada(n, jamTelaah);
        await apt.post(`/farmasi/resep/${resep.id}/telaah`, { telaah: TELAAH, catatan: null });
        await apt.post(`/farmasi/resep/${resep.id}/siapkan`, {});
        await pada(n, jamSerah);
        await apt.post(`/farmasi/resep/${resep.id}/serahkan`, { diterima_oleh: diterima, identitas_dicek: true, pio: true, pio_catatan: 'Cara pakai, efek samping & penyimpanan obat dijelaskan' });
        return resep.id;
      });
      return resep;
    },
    /** Kasir: finalkan & selesaikan tagihan kunjungan. */
    async kasir({ kunci = 'kasir', kid, n, jamKasir, bpjs = false, metode = 'TUNAI', referensi }) {
      return L(kunci, async () => {
        await pada(n, jamKasir);
        const kasir = api.sebagai('kasir.lina');
        let t = await kasir.get(`/billing/kunjungan/${kid}`);
        if (bpjs) await kasir.patch(`/billing/tagihan/${t.id}/penjamin`, { ditanggung: t.total - t.diskon });
        await kasir.post(`/billing/tagihan/${t.id}/final`);
        t = await kasir.get(`/billing/tagihan/${t.id}`);
        let kwitansi = null;
        if (t.sisa > 0) {
          const tunai = metode === 'TUNAI';
          const r = await kasir.post(`/billing/tagihan/${t.id}/bayar`, {
            metode, jumlah: t.sisa, uang_diterima: tunai ? Math.ceil(t.sisa / 50000) * 50000 : undefined, referensi: tunai ? undefined : referensi,
          }, { 'Idempotency-Key': `demo-${prefix}-${kid}`.replace(/[^A-Za-z0-9_-]/g, '-') });
          kwitansi = r.no_kwitansi;
        } else {
          await kasir.post(`/billing/tagihan/${t.id}/lunaskan-penjamin`);
        }
        return { id: t.id, no_tagihan: t.no_tagihan, total: t.total, ditanggung: t.ditanggung, diskon: t.diskon, dibayar_pasien: t.sisa, kwitansi };
      }, 'tagihan');
    },
    db,
  };
}

async function kelurahanDemo(db, kotaKode, urutan) {
  const r = await db.satu(
    `SELECT d.kode, d.nama FROM wilayah d JOIN wilayah c ON c.kode = d.induk_kode
      WHERE c.induk_kode = ? AND d.level = 4 AND d.aktif = 1 ORDER BY d.kode LIMIT 1 OFFSET ?`,
    [kotaKode, urutan],
  );
  return r ?? { kode: null, nama: null };
}

async function buatPasien(ctx, kunci, body) {
  const { langkah, api, db } = ctx;
  return langkah(`pasien:${kunci}`, 'pasien', async () => {
    const ada = body.nik ? await db.satu('SELECT id, no_rm FROM pasien WHERE nik = ?', [body.nik]) : null;
    if (ada) return { id: ada.id, no_rm: ada.no_rm, nama: body.nama };
    const p = await api.sebagai('daftar.yusuf').post('/pasien', body);
    return { id: p.id, no_rm: p.no_rm, nama: p.nama };
  });
}

async function daftarRJ(ctx, h, { n, jam: jamDaftar, pasienId, unit, dokter, penjamin, caraMasuk, perujuk, noRujukan, keluhan, kunci = 'kunjungan' }) {
  const { api } = ctx;
  return h.L(kunci, async () => {
    await pada(n, jamDaftar);
    const daftar = api.sebagai('daftar.yusuf');
    const tiket = await daftar.post('/antrean', { jenis: 'ADMISI', pasien_id: pasienId });
    const k = await daftar.post('/kunjungan', {
      pasien_id: pasienId, jenis: 'RJ', unit_id: await ctx.unitId(unit), dokter_id: await ctx.nakesId(dokter),
      penjamin_id: await ctx.penjaminId(penjamin), cara_masuk: caraMasuk, perujuk: perujuk ?? null, no_rujukan: noRujukan ?? null,
      keluhan_utama: keluhan, catatan: `${D.PENANDA} Kunjungan contoh`, antrean_id: tiket.id,
      // Jadwal praktik Senin–Sabtu; tanpa jam demo (API eksternal) hari ini bisa saja Minggu.
      abaikan_kuota: !jam.aktif || (n === 0 && sekarangNyata().getDay() === 0),
    });
    return { id: k.id, no_registrasi: k.no_registrasi, antrean_id: k.antrean?.id ?? null, antrean_kode: k.antrean?.kode ?? null };
  }, 'kunjungan');
}

async function panggilDanMulai(ctx, h, kunj, { n, jamPanggil, jamMulai, perawat, dokter, loket }) {
  const { api } = ctx;
  await h.L('panggil', async () => {
    await pada(n, jamPanggil);
    if (kunj.antrean_id) await api.sebagai(perawat).post(`/antrean/${kunj.antrean_id}/panggil`, { loket });
    return kunj.id;
  });
  await h.L('mulai', async () => {
    await pada(n, jamMulai);
    await api.sebagai(dokter).post(`/kunjungan/${kunj.id}/mulai`);
    return kunj.id;
  });
}

// =============================================================================
// PASIEN 1 — BPJS, hipertensi + DM tipe 2
// =============================================================================
async function pasien1(ctx) {
  const { db, api } = ctx;
  const kel = await kelurahanDemo(db, '1271', 7);
  const lahir = '1968-03-14';
  const nik = buatNik(kel.kode, lahir, 'L', 1);
  const P = await buatPasien(ctx, 'P1', {
    nik, no_bpjs: '0009991000234', nama: 'Tigor Hasudungan Sitompul', jenis_kelamin: 'L', tempat_lahir: 'Tarutung', tanggal_lahir: lahir,
    golongan_darah: 'O', rhesus: '+', agama: 'KRISTEN_PROTESTAN', pendidikan: 'SMA_SMK', pekerjaan: 'WIRASWASTA', status_kawin: 'KAWIN',
    suku: 'Batak Toba', bahasa: 'Indonesia', kewarganegaraan: 'Indonesia', nama_ibu: 'Tiurma Hutabarat', no_hp: '081200001001',
    alamat: 'Jl. Flamboyan Raya No. 27', rt: '003', rw: '005', kelurahan_kode: kel.kode, domisili_sama: true,
    alergi: null, penjamin_id: await ctx.penjaminId('BPJS'),
    catatan: `${D.PENANDA} Pasien fiktif. Penyandang hipertensi & DM tipe 2 — calon peserta Program Rujuk Balik (PRB).`,
    kontak: [{ nama: 'Rosmawati Simanjuntak', hubungan: 'ISTRI', no_hp: '081200001002', alamat: 'Serumah dengan pasien', is_penanggung: true }],
  });
  log.ok(`Pasien 1: ${P.nama} — No. RM ${P.no_rm}, NIK ${nik}, BPJS 0009991000234`);

  // ---------------------------------------------------------------------------
  // A. Rawat jalan Poli Penyakit Dalam ±3 minggu lalu
  // ---------------------------------------------------------------------------
  {
    const n = hariKerjaLalu(24);
    const h = buatHelper(ctx, 'P1-RJ');
    const kunj = await daftarRJ(ctx, h, {
      n, jam: '07:52', pasienId: P.id, unit: 'PINT', dokter: 'D002', penjamin: 'BPJS', caraMasuk: 'RUJUKAN_FKTP',
      perujuk: 'Klinik Pratama Sehat Bersama', noRujukan: 'DEMO-RJK-000123', keluhan: 'Kontrol gula darah tinggi & tekanan darah tinggi, sering kesemutan di kaki',
    });
    await panggilDanMulai(ctx, h, kunj, { n, jamPanggil: '08:35', jamMulai: '09:05', perawat: 'ns.dewi', dokter: 'dr.siti', loket: 'Poli Penyakit Dalam' });
    let w = await pada(n, '08:40');
    await h.ttv('ns.dewi', kunj.id, w, { sistolik: 162, diastolik: 98, nadi: 88, respirasi: 20, suhu: 36.7, spo2: 97, kesadaran: 'ALERT', berat_badan: 78, tinggi_badan: 168, skala_nyeri: 0, gula_darah: '268 (stik)', catatan: 'Pasien datang mandiri, rujukan FKTP' });
    w = await pada(n, '08:48');
    await h.asesmen('ns.dewi', kunj.id, 'ASESMEN_AWAL_KEPERAWATAN', w, {
      status_psikologis: ['Tenang'], tinggal_bersama: 'Keluarga', hambatan_bahasa: 'Tidak', butuh_penerjemah: 'Tidak', kendala_biaya: 'Tidak',
      status_fungsional: 'Mandiri', alat_bantu: 'Tidak ada', kebutuhan_edukasi: ['Penyakit', 'Obat', 'Diet / nutrisi'], gug_a: 'Tidak', gug_b: 'Tidak', ada_nyeri: 'Tidak',
      diagnosa_keperawatan: ['Risiko jatuh'], rencana: 'Edukasi diet DM & kepatuhan minum obat',
    });
    w = await pada(n, '09:15');
    await h.asesmen('dr.siti', kunj.id, 'ASESMEN_AWAL_MEDIS', w, {
      sumber: 'Autoanamnesis', keluhan_utama: 'Kontrol gula darah & tekanan darah tinggi',
      rps: 'Diketahui DM tipe 2 sejak ±5 tahun dan hipertensi sejak ±3 tahun, minum obat tidak teratur. Sering haus, sering BAK malam, kesemutan kedua kaki 2 bulan terakhir.',
      rpd: ['Hipertensi', 'Diabetes'], riwayat_obat: 'Metformin & amlodipin dari FKTP, sering lupa minum', riwayat_keluarga: 'Ibu penyandang DM', alergi: 'Tidak ada',
      keadaan_umum: 'Baik', kesadaran: 'Compos mentis', kepala_leher: 'Konjungtiva tidak anemis, JVP tidak meningkat', thorax: 'Cor/pulmo dalam batas normal',
      abdomen: 'Supel, tidak ada nyeri tekan', ekstremitas: 'Sensasi raba berkurang pada kedua telapak kaki, tidak ada luka',
      diagnosa_kerja: 'Hipertensi esensial; DM tipe 2 tidak terkontrol', diagnosa_banding: '-', rencana_terapi: 'Lab HbA1c, profil lipid, fungsi ginjal; EKG; foto thorax; optimalisasi terapi oral',
      edukasi: ['Diagnosis', 'Rencana terapi', 'Obat', 'Diet'],
    });
    await h.tindakan('ns.dewi', kunj.id, 'TIN-EKG', await pada(n, '09:20'), { pelaksana_id: await ctx.nakesId('P001'), catatan: 'Irama sinus, LVH (-)' });
    await h.penunjang({
      kunci: 'lab', kid: kunj.id, jenis: 'LAB', dokter: 'dr.siti', items: ['LAB-GDP', 'LAB-HBA1C', 'LAB-LIPID', 'LAB-FGINJAL'], diagnosa: 'DM tipe 2, hipertensi',
      n, jamOrder: '09:25', jamTerima: '09:40', jamHasil: '10:45', petugas: 'lab.rizky', validator: 'lab.rizky',
      hasilLab: { GDP: 186, HBA1C: 8.9, CHOL: 236, HDL: 38, LDL: 158, TG: 210, UREUM: 34, KREA: 1.1 },
    });
    await h.penunjang({
      kunci: 'rad', kid: kunj.id, jenis: 'RADIOLOGI', dokter: 'dr.siti', items: ['RAD-THX'], diagnosa: 'Hipertensi, evaluasi kardiomegali',
      n, jamOrder: '09:26', jamTerima: '09:55', jamHasil: '10:35', petugas: 'rad.agus', validator: 'dr.nurul',
      hasilRad: { 'RAD-THX': { hasil_teks: 'Foto thorax PA, simetris, inspirasi cukup.\nCor: CTR ±52%, apeks sedikit tertanam.\nPulmo: corakan bronkovaskular normal, tidak tampak infiltrat maupun nodul.\nSinus kostofrenikus kanan-kiri lancip. Diafragma licin. Tulang-tulang intak.', kesan: 'Kardiomegali ringan (CTR 52%), kemungkinan HHD. Pulmo tidak tampak kelainan.' } },
    });
    w = await pada(n, '11:05');
    await h.cppt('dr.siti', kunj.id, 'dokter', w, {
      subjective: 'Kontrol DM & hipertensi, sering haus, BAK malam, kesemutan kedua kaki.',
      objective: 'TD 162/98 mmHg, N 88x/m, BB 78 kg, TB 168 cm (IMT 27,6). GDP 186 mg/dL, HbA1c 8,9%, LDL 158 mg/dL, kreatinin 1,1 mg/dL. EKG irama sinus. Thorax: kardiomegali ringan.',
      assessment: 'Hipertensi esensial tidak terkontrol; DM tipe 2 tidak terkontrol; dislipidemia.',
      plan: 'Amlodipin 1x5 mg, metformin 3x500 mg (obat kronis), diet DM 1900 kkal, olahraga teratur. Kontrol 1 bulan dengan GDP. Usul PRB bila stabil.',
    });
    await h.diagnosa('dr.siti', kunj.id, 'I10', 'PRIMER');
    await h.diagnosa('dr.siti', kunj.id, 'E11.9', 'SEKUNDER');
    await h.diagnosa('dr.siti', kunj.id, 'E78.5', 'SEKUNDER');
    w = await pada(n, '11:12');
    await h.asesmen('dr.siti', kunj.id, 'RESUME_MEDIS', w, {
      indikasi_rawat: 'Kontrol hipertensi & DM tipe 2 (rujukan FKTP)', ringkasan_riwayat: 'DM 5 tahun, HT 3 tahun, kepatuhan obat kurang',
      perjalanan_penyakit: 'Pemeriksaan lab, EKG & foto thorax; terapi oral dioptimalkan', kondisi_pulang: 'Baik, rawat jalan',
      instruksi_pulang: 'Minum obat teratur, diet DM rendah garam, kontrol 1 bulan', tanggal_kontrol: tambahHari(fmtTgl(hariLalu(n)), 30),
    });
    await h.resep({
      kunci: 'rj', kid: kunj.id, dokter: 'dr.siti', n, jamResep: '11:15', jamTelaah: '11:30', jamSerah: '11:52', apoteker: 'apt.fajar', diterima: 'Tigor Hasudungan Sitompul (pasien)',
      items: [
        { kode: 'OB004', qty: 30, signa: '1x1 pagi', rute: 'Oral', kronis: true },
        { kode: 'OB005', qty: 90, signa: '3x1 sesudah makan', rute: 'Oral', kronis: true },
      ],
    });
    await h.L('pulang', async () => {
      const waktu = await pada(n, '11:20');
      await api.sebagai('dr.siti').post(`/kunjungan/${kunj.id}/pulang`, { cara_pulang: 'KONTROL', keadaan_pulang: 'MEMBAIK', waktu_selesai: waktu, kontrol_tanggal: tambahHari(fmtTgl(hariLalu(n)), 30), catatan: 'Kontrol 1 bulan, bawa hasil GDP' });
      return kunj.id;
    });
    const t = await h.kasir({ kid: kunj.id, n, jamKasir: '12:05', bpjs: true });
    log.ok(`  RJ Poli Penyakit Dalam ${fmtTgl(hariLalu(n))} — ${kunj.no_registrasi}, tagihan ${t.no_tagihan} ditanggung BPJS`);
  }

  // ---------------------------------------------------------------------------
  // B. IGD 2 hari lalu → rawat inap Melati (masih dirawat)
  // ---------------------------------------------------------------------------
  const n = 2;
  const h = buatHelper(ctx, 'P1-IGD');
  const igd = await h.L('kunjungan', async () => {
    await pada(n, '20:15');
    const k = await api.sebagai('daftar.yusuf').post('/kunjungan', {
      pasien_id: P.id, jenis: 'IGD', unit_id: await ctx.unitId('IGD'), dokter_id: await ctx.nakesId('D001'), penjamin_id: await ctx.penjaminId('BPJS'),
      cara_masuk: 'DATANG_SENDIRI', keluhan_utama: 'Lemas, pusing, sangat haus dan sering BAK sejak 3 hari; gula darah di rumah "HIGH"', catatan: `${D.PENANDA} Diantar istri`,
    });
    return { id: k.id, no_registrasi: k.no_registrasi };
  }, 'kunjungan');
  let w = await pada(n, '20:19');
  await h.L('triase', async () => (await api.sebagai('ns.ratna').post(`/rme/kunjungan/${igd.id}/triase`, { level: 3, keluhan: 'Lemas, pusing, poliuria, polidipsia 3 hari; riwayat DM & HT', cara_datang: 'DIANTAR_KELUARGA', waktu: w, data: { mobilisasi: 'KURSI_RODA', jalan_napas: 'Paten', pernapasan: 'Spontan, 22x/m', sirkulasi: 'Akral hangat, CRT < 2 detik', kesadaran: 'GCS 15' } })).id, 'triase');
  await h.ttv('ns.ratna', igd.id, await pada(n, '20:22'), { sistolik: 172, diastolik: 102, nadi: 106, respirasi: 22, suhu: 36.9, spo2: 96, kesadaran: 'ALERT', gcs_e: 4, gcs_v: 5, gcs_m: 6, skala_nyeri: 2, gula_darah: 'HI (> 500, stik)', berat_badan: 77 });
  await h.L('mulai', async () => (await pada(n, '20:28'), await api.sebagai('dr.andi').post(`/kunjungan/${igd.id}/mulai`), igd.id));
  await h.asesmen('dr.andi', igd.id, 'ASESMEN_AWAL_MEDIS', await pada(n, '20:35'), {
    sumber: 'Alloanamnesis', alloanamnesis_dari: 'Istri pasien', keluhan_utama: 'Lemas, pusing, haus & sering BAK sejak 3 hari',
    rps: 'Pasien DM tipe 2 & hipertensi, 1 minggu terakhir tidak minum obat karena habis. Mual tanpa muntah. Tidak ada nyeri dada, tidak ada sesak.',
    rpd: ['Hipertensi', 'Diabetes'], alergi: 'Tidak ada', keadaan_umum: 'Sedang', kesadaran: 'Compos mentis',
    kepala_leher: 'Mukosa bibir kering', thorax: 'Cor/pulmo dalam batas normal', abdomen: 'Supel, BU normal', ekstremitas: 'Akral hangat, turgor menurun',
    diagnosa_kerja: 'Hiperglikemia pada DM tipe 2, hipertensi stage 2, dehidrasi ringan', rencana_terapi: 'Rehidrasi NaCl 0,9%, cek GDS/elektrolit/fungsi ginjal cito, konsul Sp.PD',
    edukasi: ['Diagnosis', 'Rencana terapi'],
  });
  await h.tindakan('ns.ratna', igd.id, 'TIN-INFUS', await pada(n, '20:38'), { pelaksana_id: await ctx.nakesId('P002') });
  await h.L('bmhp', async () => {
    const w2 = await pada(n, '20:40');
    const items = [];
    for (const [kode, qty] of [['AL001', 1], ['AL004', 1], ['AL002', 2], ['AL008', 2], ['AL006', 2]]) {
      if (ctx.bmhpAktif.some((b) => b.kode === kode)) items.push({ barang_id: await ctx.barangId(kode), qty });
    }
    return { id: null, ids: (await api.sebagai('ns.ratna').post(`/bmhp/kunjungan/${igd.id}`, { unit_id: await ctx.unitId('FRI'), waktu: w2, items })).ids };
  }, 'bmhp_pemakaian');
  await h.resep({
    kunci: 'igd', kid: igd.id, dokter: 'dr.andi', n, jamResep: '20:42', jamTelaah: '20:50', jamSerah: '20:58', apoteker: 'apt.meilani', diterima: 'Ns. Ratna Sari Siregar (perawat IGD)',
    items: [
      { kode: 'OB015', qty: 2, signa: 'Drip 20 tpm', rute: 'IV' },
      { kode: 'OB008', qty: 1, signa: '1x4 mg IV bila mual', rute: 'IV' },
    ],
  });
  await h.penunjang({
    kunci: 'lab', kid: igd.id, jenis: 'LAB', dokter: 'dr.andi', items: ['LAB-GDS', 'LAB-ELEKTROLIT', 'LAB-FGINJAL'], diagnosa: 'Hiperglikemia, DM tipe 2', prioritas: 'CITO',
    n, jamOrder: '20:44', jamTerima: '21:02', jamHasil: '21:35', petugas: 'lab.rizky', validator: 'lab.rizky',
    hasilLab: { GDS: 512, NA: 133, K: 3.4, CL: 99, UREUM: 46, KREA: 1.3 },
    kritis: { penerima: 'dr. Andi Pratama (dokter jaga IGD)', catatan: 'GDS 512 mg/dL dilaporkan & dibaca ulang' },
  });
  await h.cppt('dr.andi', igd.id, 'dokter-1', await pada(n, '21:45'), {
    subjective: 'Lemas & pusing berkurang setelah cairan masuk 1 kolf.',
    objective: 'TD 165/98, N 98x/m. GDS 512 mg/dL (kritis, dilaporkan 21:38). Na 133, K 3,4, ureum 46, kreatinin 1,3.',
    assessment: 'Hiperglikemia berat pada DM tipe 2 tidak terkontrol, HT stage 2, AKI prerenal dd/ CKD.',
    plan: 'Lanjut rehidrasi, konsul Sp.PD cito, rencana rawat inap.',
  });
  await h.diagnosa('dr.andi', igd.id, 'E11.9', 'PRIMER');
  await h.diagnosa('dr.andi', igd.id, 'I10', 'SEKUNDER');
  // Konsultasi antar dokter: dokter jaga IGD → Sp.PD (dijawab)
  const konsul = await h.L('konsul', async () => {
    await pada(n, '21:50');
    const k = await api.sebagai('dr.andi').post('/konsul', {
      kunjungan_id: igd.id, ke_nakes_id: await ctx.nakesId('D002'), jenis: 'ALIH_RAWAT', urgensi: 'CITO',
      pertanyaan: 'Mohon advis & alih rawat: pasien DM tipe 2 + HT dengan GDS 512 mg/dL, dehidrasi ringan, kreatinin 1,3.',
      ringkasan_klinis: 'TD 165/98, N 98, RR 20, SpO2 97%. Sudah rehidrasi NaCl 0,9% 1 kolf.',
    });
    await pada(n, '22:15');
    await api.sebagai('dr.siti').post(`/konsul/${k.id}/jawab`, {
      jawaban_temuan: 'Hiperglikemia berat tanpa tanda KAD/HHS (kesadaran baik), dehidrasi ringan, HT stage 2.',
      jawaban_saran: 'Rawat inap, rehidrasi lanjut, insulin basal glargine 10 IU malam, metformin ditunda bila kreatinin naik, amlodipin 1x5 mg. Saya ambil alih sebagai DPJP.',
      rekomendasi: 'ALIH_RAWAT',
    });
    return { id: k.id, no_konsul: k.no_konsul };
  }, 'konsul');
  // Instruksi lisan via telepon (TBaK) dicatat perawat, nanti diverifikasi DPJP
  const tbak = await h.L('cppt:tbak', async () => (await api.sebagai('ns.ratna').post(`/rme/kunjungan/${igd.id}/cppt`, {
    waktu: await pada(n, '22:20'), tbak: true, tbak_pemberi_id: await ctx.nakesId('D002'), tbak_konfirmasi: true,
    subjective: 'Advis dr. Siti Rahmawati, Sp.PD via telepon.', instruksi: 'Rawat inap Melati kelas II; NaCl 0,9% 20 tpm; insulin glargine 10 IU SC jam 22.00; cek GDS/6 jam.',
  })).id, 'cppt');

  // Admisi rawat inap dari IGD
  const bed = await db.satu("SELECT tt.id FROM tempat_tidur tt JOIN kamar k ON k.id = tt.kamar_id WHERE k.kode = 'MEL-02' AND tt.kode = 'TT-A'");
  const ri = await h.L('admisi-ri', async () => {
    await pada(n, '23:30');
    const k = await api.sebagai('daftar.yusuf').post('/rawat-inap/admit', {
      kunjungan_asal_id: igd.id, tempat_tidur_id: bed.id, dokter_id: await ctx.nakesId('D002'), penjamin_id: await ctx.penjaminId('BPJS'),
      kelas_hak_id: await ctx.kelasId('KELAS2'), no_kartu: '0009991000234',
      keluhan_utama: 'Indikasi rawat: hiperglikemia berat (GDS 512 mg/dL) pada DM tipe 2 tidak terkontrol, HT stage 2, dehidrasi — perlu regulasi gula darah & rehidrasi',
      catatan: `${D.PENANDA} Admisi dari IGD`,
    });
    return { id: k.id, no_registrasi: k.no_registrasi };
  }, 'kunjungan');
  const hr = buatHelper(ctx, 'P1-RI');
  await hr.L('consent-umum', async () => {
    await pada(n, '23:40');
    const ns = api.sebagai('ns.maria');
    const tpl = (await ns.get('/consent/template')).find((t) => t.kode === 'GENERAL');
    const c = await ns.post('/consent', { template_id: tpl.id, pasien_id: P.id, kunjungan_id: ri.id, judul: 'Persetujuan Umum Rawat Inap', data: {} });
    await ns.post(`/consent/${c.id}/tandatangan`, { keputusan: 'SETUJU', penanda_tangan_nama: 'Rosmawati Simanjuntak', penanda_tangan_hubungan: 'Istri', saksi1_nama: 'Maria Fransiska Nainggolan', ttd_pasien: TTD_PNG, ttd_saksi1: TTD_PNG });
    return c.id;
  }, 'consent');
  await hr.ttv('ns.maria', ri.id, await pada(n, '23:50'), { sistolik: 158, diastolik: 94, nadi: 94, respirasi: 20, suhu: 36.8, spo2: 97, kesadaran: 'ALERT', gula_darah: '388 (stik)' }, 'ttv-masuk');
  await hr.asesmen('ns.maria', ri.id, 'ASESMEN_AWAL_KEPERAWATAN', await pada(n, '23:55'), {
    status_psikologis: ['Cemas'], tinggal_bersama: 'Keluarga', hambatan_bahasa: 'Tidak', status_fungsional: 'Perlu bantuan sebagian', alat_bantu: 'Tidak ada',
    kebutuhan_edukasi: ['Penyakit', 'Obat', 'Diet / nutrisi'], ada_nyeri: 'Ya', skala_nyeri: 2, lokasi_nyeri: 'Kepala', karakter_nyeri: 'Tumpul',
    diagnosa_keperawatan: ['Risiko jatuh', 'Ansietas'], rencana: 'Pantau GDS tiap 6 jam, balance cairan, edukasi',
  });
  await hr.asesmen('ns.maria', ri.id, 'RISIKO_JATUH_MORSE', await pada(n, '23:57'), { riwayat_jatuh: 'tidak', diagnosis_sekunder: 'ya', alat_bantu: 'tidak', infus: 'ya', gaya_berjalan: 'lemah', status_mental: 'sadar' });
  await hr.asesmen('ns.maria', ri.id, 'SKRINING_GIZI_MST', await pada(n, '23:58'), { penurunan_bb: '1-5', nafsu_makan: 'tidak', kondisi_khusus: ['DM'] });
  await hr.L('askep', async () => {
    await pada(n, '23:59');
    const ns = api.sebagai('ns.maria');
    const r = await ns.post(`/askep/kunjungan/${ri.id}/rencana`, {
      diagnosa_kode: 'D.0027', penyebab: 'Resistensi insulin, ketidakpatuhan obat', tanda_gejala: 'Haus, poliuria, lemas, GDS 512 mg/dL', target_waktu: '3x24 jam',
      luaran: [{ kode: 'L.03022', kriteria: [{ nama: 'Kadar glukosa dalam darah', awal: 1, target: 4 }, { nama: 'Lelah/lesu', awal: 2, target: 4 }] }],
      intervensi: ['I.03115'],
    });
    return r.id;
  }, 'askep_rencana');

  // ---- Hari rawat ke-1 (kemarin) ----
  const d1 = 1;
  await hr.ttv('ns.maria', ri.id, await pada(d1, '05:00'), { sistolik: 150, diastolik: 92, nadi: 88, respirasi: 20, suhu: 36.6, spo2: 98, kesadaran: 'ALERT', gula_darah: '246 (stik)' }, 'ttv-h1-pagi');
  await hr.cppt('ns.maria', ri.id, 'h1-malam', await pada(d1, '06:30'), {
    subjective: 'Pasien tidur cukup, haus berkurang.', objective: 'TD 150/92, N 88, GDS 246 mg/dL (05.00). Infus NaCl lancar. Diuresis 1.600 mL/12 jam.',
    assessment: 'Ketidakstabilan kadar glukosa darah — membaik.', plan: 'Lanjut pemantauan GDS/6 jam, lapor DPJP saat visite.',
  });
  await hr.penunjang({
    kunci: 'lab-h1', kid: ri.id, jenis: 'LAB', dokter: 'ns.maria', dokterPengirim: 'D002', items: ['LAB-GDP', 'LAB-HBA1C', 'LAB-ELEKTROLIT'], diagnosa: 'DM tipe 2 hiperglikemia — evaluasi',
    n: d1, jamOrder: '05:10', jamTerima: '05:40', jamHasil: '07:20', petugas: 'lab.rizky', validator: 'lab.rizky',
    hasilLab: { GDP: 232, HBA1C: 10.2, NA: 137, K: 3.8, CL: 101 },
  });
  await hr.L('visite-h1', async () => (await pada(d1, '08:30'), await api.sebagai('dr.siti').post(`/visite/kunjungan/${ri.id}`, { peran: 'DPJP_UTAMA', catatan: 'Visite pagi' })).id, 'visite');
  await hr.L('verifikasi-tbak', async () => (await pada(d1, '08:35'), await api.sebagai('dr.siti').post(`/rme/cppt/${tbak.id}/verifikasi`, {}), tbak.id));
  await hr.asesmen('dr.siti', ri.id, 'ASESMEN_AWAL_MEDIS', await pada(d1, '08:40'), {
    sumber: 'Autoanamnesis', keluhan_utama: 'Lemas & haus (hari rawat ke-1)', rps: 'Masuk dari IGD dengan GDS 512 mg/dL, sudah rehidrasi & insulin basal.',
    rpd: ['Hipertensi', 'Diabetes'], alergi: 'Tidak ada', keadaan_umum: 'Sedang', kesadaran: 'Compos mentis', ekstremitas: 'Hipestesi kedua telapak kaki',
    diagnosa_kerja: 'Hiperglikemia pada DM tipe 2 tidak terkontrol; HT stage 2; suspek neuropati diabetik', rencana_terapi: 'Insulin basal + metformin, amlodipin, diet DM 1900 kkal, edukasi insulin',
    edukasi: ['Diagnosis', 'Rencana terapi', 'Obat', 'Diet', 'Tanda bahaya'],
  });
  await hr.cppt('dr.siti', ri.id, 'visite-h1', await pada(d1, '08:45'), {
    subjective: 'Lemas berkurang, masih sering haus.', objective: 'TD 150/92, N 88. GDP 232 mg/dL, HbA1c 10,2%, Na 137, K 3,8.',
    assessment: 'DM tipe 2 tidak terkontrol dengan hiperglikemia, perbaikan; HT stage 2.',
    plan: 'Insulin glargine 10 IU malam, metformin 3x500 mg, amlodipin 1x5 mg, omeprazol 2x20 mg. Diet DM 1900 kkal. Edukasi teknik injeksi insulin.',
  });
  await hr.diagnosa('dr.siti', ri.id, 'E11.9', 'PRIMER');
  await hr.diagnosa('dr.siti', ri.id, 'I10', 'SEKUNDER');
  await hr.diagnosa('dr.siti', ri.id, 'G63.2', 'SEKUNDER');
  const resepRi = await hr.resep({
    kunci: 'ri-h1', kid: ri.id, dokter: 'dr.siti', n: d1, jamResep: '08:50', jamTelaah: '09:05', jamSerah: '09:25', apoteker: 'apt.meilani', diterima: 'Ns. Dewi Lestari (perawat ruangan)',
    items: [
      { kode: 'OB005', qty: 15, signa: '3x1', rute: 'Oral', catatan: 'Sesudah makan' },
      { kode: 'OB004', qty: 5, signa: '1x1', rute: 'Oral' },
      { kode: 'OB003', qty: 10, signa: '2x1', rute: 'Oral', catatan: 'Sebelum makan' },
      { kode: 'OB012', qty: 1, signa: '10 IU malam (SC)', rute: 'SC', catatan: 'High alert — double check' },
      { kode: 'OB015', qty: 3, signa: 'Drip 20 tpm', rute: 'IV' },
    ],
  });
  await hr.L('diet', async () => {
    await pada(d1, '08:55');
    return (await api.sebagai('dr.siti').post('/gizi/order', {
      kunjungan_id: ri.id, tanggal_mulai: fmtTgl(hariLalu(d1)), jenis_diet: 'DM', bentuk_makanan: 'BIASA', waktu_makan: ['PAGI', 'SNACK_PAGI', 'SIANG', 'SNACK_SORE', 'MALAM'],
      kalori: 1900, pantangan: 'Gula pasir, makanan/minuman manis', catatan: 'Diet DM 1900 kkal rendah garam',
    })).id;
  }, 'diet_order');
  await hr.L('asesmen-gizi', async () => (await pada(d1, '10:30'), await api.sebagai('gizi.nuraini').post(`/gizi/kunjungan/${ri.id}/asesmen`, {
    asesmen: 'BB 77 kg, TB 168 cm, IMT 27,3 (overweight). Asupan 2 hari terakhir menurun. GDP 232 mg/dL, HbA1c 10,2%.',
    diagnosis: 'Asupan karbohidrat berlebih berkaitan dengan kurangnya pengetahuan diet DM (NI-5.8.2).',
    intervensi: 'Diet DM 1900 kkal, 3J (jadwal, jumlah, jenis), rendah garam < 2 g/hari; edukasi keluarga.', monitoring: 'GDS, sisa makanan, BB', kebutuhan_kalori: 1900,
  })).id, 'asesmen_gizi');
  // Jadwal eMAR dari resep (insulin dijadwalkan manual karena high-alert & aturan khusus)
  await hr.L('emar-jadwal', async () => {
    await pada(d1, '10:00');
    const ns = api.sebagai('ns.dewi');
    const nonInsulin = [];
    for (const it of resepRi.items) {
      const kode = (await db.satu('SELECT kode FROM barang WHERE id = ?', [it.barang_id])).kode;
      if (['OB005', 'OB004', 'OB003'].includes(kode)) nonInsulin.push(it.id);
    }
    await ns.post(`/emar/kunjungan/${ri.id}/jadwalkan`, { resep_item_ids: nonInsulin, mulai: `${fmtTgl(hariLalu(d1))} 12:00:00` });
    await ns.post('/emar/jadwal', {
      kunjungan_id: ri.id, barang_id: await ctx.barangId('OB012'), dosis: '10 IU', rute: 'SC', signa: '1x10 IU malam',
      waktu_jadwal: [`${fmtTgl(hariLalu(1))} 22:00:00`, `${fmtTgl(hariLalu(0))} 22:00:00`, `${fmtTgl(hariLalu(-1))} 22:00:00`], catatan: 'Insulin basal — double check 2 perawat',
    });
    return ri.id;
  });
  await hr.L('askep-h1', async () => {
    const ns = api.sebagai('ns.dewi');
    const rencana = await db.satu("SELECT id FROM askep_rencana WHERE kunjungan_id = ? AND diagnosa_kode = 'D.0027' ORDER BY id LIMIT 1", [ri.id]);
    await pada(d1, '11:00');
    await ns.post(`/askep/rencana/${rencana.id}/implementasi`, { tindakan: 'Memantau GDS tiap 6 jam, memberikan insulin sesuai advis, edukasi tanda hipoglikemia kepada pasien & istri.' });
    await pada(d1, '13:40');
    await ns.post(`/askep/rencana/${rencana.id}/evaluasi`, { shift: 'PAGI', s: 'Haus berkurang', o: 'GDS 214 mg/dL', a: 'Masalah teratasi sebagian', p: 'Lanjutkan intervensi', status_masalah: 'TERATASI_SEBAGIAN' });
    return rencana.id;
  });
  await hr.cppt('ns.dewi', ri.id, 'h1-pagi', await pada(d1, '13:45'), {
    subjective: 'Pasien mengatakan badan lebih segar.', objective: 'TD 146/90, N 84, GDS 214 mg/dL (12.00). Makan habis ¾ porsi.',
    assessment: 'Ketidakstabilan kadar glukosa darah teratasi sebagian.', plan: 'Lanjut terapi, pantau GDS 18.00.',
  });
  await hr.cppt('ns.wayan', ri.id, 'h1-sore', await pada(d1, '20:45'), {
    subjective: 'Tidak ada keluhan baru.', objective: 'TD 140/88, N 82, GDS 198 mg/dL (18.00).', assessment: 'Glukosa darah membaik.', plan: 'Insulin glargine 10 IU jam 22.00 (double check).',
  });
  for (const [nn, wm, jamGen] of [[1, 'SIANG', '10:45'], [1, 'MALAM', '16:30'], [0, 'PAGI', '05:30'], [0, 'SIANG', '10:45']]) {
    if (!sudahLewat(hariLalu(nn, jamGen))) continue;
    await hr.L(`gizi-distribusi:${nn}:${wm}`, async () => (await pada(nn, jamGen), await api.sebagai('gizi.nuraini').post('/gizi/distribusi/generate', { tanggal: fmtTgl(hariLalu(nn)), waktu_makan: wm, unit_id: await ctx.unitId('RIMEL') })).dibuat);
  }

  // ---- Hari ini (hanya kejadian yang jamnya sudah lewat) ----
  if (sudahLewat(hariLalu(0, '05:00'))) await hr.ttv('ns.maria', ri.id, await pada(0, '05:00'), { sistolik: 138, diastolik: 86, nadi: 80, respirasi: 18, suhu: 36.5, spo2: 98, kesadaran: 'ALERT', gula_darah: '168 (stik)' }, 'ttv-h2-pagi');
  if (sudahLewat(hariLalu(0, '06:30'))) {
    await hr.cppt('ns.maria', ri.id, 'h2-malam', await pada(0, '06:30'), {
      subjective: 'Tidur nyenyak, tidak ada keluhan hipoglikemia.', objective: 'TD 138/86, GDS 168 mg/dL (05.00). Insulin 22.00 diberikan (double check).',
      assessment: 'Glukosa darah terkontrol.', plan: 'Lapor DPJP saat visite.',
    });
  }
  if (sudahLewat(hariLalu(0, '08:40'))) {
    await hr.L('visite-h2', async () => (await pada(0, '08:30'), await api.sebagai('dr.siti').post(`/visite/kunjungan/${ri.id}`, { peran: 'DPJP_UTAMA', catatan: 'Visite pagi hari ke-2' })).id, 'visite');
    await hr.cppt('dr.siti', ri.id, 'visite-h2', await pada(0, '08:40'), {
      subjective: 'Keluhan haus & lemas hilang.', objective: 'TD 138/86, GDS puasa 168 mg/dL.', assessment: 'DM tipe 2 hiperglikemia — membaik. HT terkontrol.',
      plan: 'Lanjut terapi, edukasi insulin mandiri. Rencana pulang besok bila GDS stabil < 200 mg/dL. Usul PRB.',
    });
  }
  // Pemberian obat (eMAR) untuk semua jadwal yang sudah lewat
  await berikanObat(ctx, hr, ri.id, P.no_rm);
  log.ok(`  IGD ${fmtTgl(hariLalu(2))} (${igd.no_registrasi}) → konsul ${konsul.no_konsul ?? ''} → RAWAT INAP Melati 02 TT-A (${ri.no_registrasi}), masih dirawat`);

  // ---- Antrean hari ini: keluarga mengambil tiket admisi ----
  await buatAntreanHariIni(ctx, 'P1', { jenis: 'ADMISI', pasien_id: P.id });
  return { pasien: P, ri };
}

/** Catat pemberian obat untuk jadwal eMAR yang waktunya sudah lewat. */
async function berikanObat(ctx, h, kid, noRm) {
  const { api, db } = ctx;
  await setJam(null);
  const data = await api.sebagai('ns.dewi').get(`/emar/kunjungan/${kid}`);
  for (const e of data.items ?? []) {
    if (e.status !== 'DIJADWALKAN' || !e.waktu_jadwal) continue;
    const t = new Date(e.waktu_jadwal.replace(' ', 'T'));
    const beri = new Date(t.getTime() + 5 * 60_000);
    if (!sudahLewat(beri, 2)) continue;
    const jamKe = t.getHours();
    const [petugas, pemeriksa] = jamKe >= 7 && jamKe < 14 ? ['ns.dewi', 'P006'] : jamKe >= 14 && jamKe < 21 ? ['ns.wayan', 'P001'] : ['ns.maria', 'P005'];
    const highAlert = (await db.nilai('SELECT high_alert FROM barang WHERE id = ?', [e.barang_id])) === 1;
    await h.L(`emar:${e.id}`, async () => {
      const waktu = fmtWaktu(await setJam(beri));
      await api.sebagai(petugas).post(`/emar/${e.id}/beri`, {
        status: 'DIBERIKAN', scan_rm: noRm, waktu_beri: waktu, pemeriksa2_id: highAlert ? await ctx.nakesId(pemeriksa) : undefined,
        catatan: highAlert ? 'Double check 2 perawat sebelum pemberian' : undefined,
        // Tanpa jam demo, pencatatan dilakukan sekarang (bisa > 60 menit dari jadwal) → wajib alasan.
        alasan_waktu: jam.aktif ? undefined : 'Pencatatan susulan (data demo)',
      });
      return e.id;
    }, 'emar');
  }
  await setJam(null);
}

async function buatAntreanHariIni(ctx, kunci, body) {
  const { langkah, api } = ctx;
  await setJam(null);
  return langkah(`antrean:${kunci}`, 'antrean', async () => {
    const a = await api.sebagai('daftar.yusuf').post('/antrean', body);
    return { id: a.id, kode: a.kode };
  });
}

// =============================================================================
// PASIEN 2 — anak, asuransi swasta, alergi obat
// =============================================================================
async function pasien2(ctx) {
  const { db, api } = ctx;
  const kel = await kelurahanDemo(db, '1271', 40);
  const lahir = '2022-05-20';
  const nik = buatNik(kel.kode, lahir, 'P', 2);
  const P = await buatPasien(ctx, 'P2', {
    nik, nama: 'Aisyah Putri Ramadhani', jenis_kelamin: 'P', tempat_lahir: 'Medan', tanggal_lahir: lahir, golongan_darah: 'B', rhesus: '+',
    agama: 'ISLAM', pendidikan: 'TIDAK_SEKOLAH', pekerjaan: 'TIDAK_BEKERJA', status_kawin: 'BELUM_KAWIN', suku: 'Minangkabau', bahasa: 'Indonesia',
    kewarganegaraan: 'Indonesia', nama_ibu: 'Fitri Handayani', no_hp: '081200001011', email: 'keluarga.aisyah@demo.rs-contoh.id',
    alamat: 'Perumahan Griya Asri Blok B No. 14', rt: '002', rw: '008', kelurahan_kode: kel.kode, domisili_sama: true,
    alergi: 'Kotrimoksazol (ruam kulit)', penjamin_id: await ctx.penjaminId('ASR-SEHAT'),
    catatan: `${D.PENANDA} Pasien fiktif. Peserta PT Asuransi Sehat Sentosa (polis keluarga).`,
    kontak: [
      { nama: 'Rizal Fahmi', hubungan: 'AYAH', no_hp: '081200001012', alamat: 'Serumah', is_penanggung: true },
      { nama: 'Fitri Handayani', hubungan: 'IBU', no_hp: '081200001011', alamat: 'Serumah', is_penanggung: false },
    ],
  });
  log.ok(`Pasien 2: ${P.nama} — No. RM ${P.no_rm}, NIK ${nik}, alergi kotrimoksazol`);

  const n = hariKerjaLalu(10);
  const tglKunjungan = fmtTgl(hariLalu(n));
  const h = buatHelper(ctx, 'P2-RJ');
  const kunj = await daftarRJ(ctx, h, {
    n, jam: '08:30', pasienId: P.id, unit: 'PANA', dokter: 'D003', penjamin: 'ASR-SEHAT', caraMasuk: 'DATANG_SENDIRI',
    keluhan: 'Demam 3 hari, batuk berdahak & pilek', perujuk: null,
  });
  await panggilDanMulai(ctx, h, kunj, { n, jamPanggil: '09:20', jamMulai: '09:35', perawat: 'ns.imam', dokter: 'dr.budi', loket: 'Poli Anak' });
  await h.ttv('ns.imam', kunj.id, await pada(n, '09:25'), { nadi: 118, respirasi: 28, suhu: 38.4, spo2: 97, kesadaran: 'ALERT', berat_badan: 16.2, tinggi_badan: 103, catatan: 'Diantar ibu' });
  await h.asesmen('ns.imam', kunj.id, 'ASESMEN_AWAL_KEPERAWATAN', await pada(n, '09:28'), {
    status_psikologis: ['Takut'], tinggal_bersama: 'Keluarga', hambatan_bahasa: 'Tidak', status_fungsional: 'Perlu bantuan sebagian', alat_bantu: 'Tidak ada',
    kebutuhan_edukasi: ['Penyakit', 'Obat', 'Perawatan di rumah'], gug_a: 'Tidak', gug_b: 'Tidak', ada_nyeri: 'Tidak', diagnosa_keperawatan: ['Hipertermia'],
    rencana: 'Kompres hangat, edukasi tanda bahaya demam pada anak',
  });
  await h.asesmen('dr.budi', kunj.id, 'ASESMEN_AWAL_MEDIS', await pada(n, '09:40'), {
    sumber: 'Alloanamnesis', alloanamnesis_dari: 'Ibu pasien', keluhan_utama: 'Demam 3 hari, batuk berdahak, pilek',
    rps: 'Demam naik-turun, batuk berdahak terutama malam, pilek bening. Makan-minum berkurang. Tidak sesak, tidak kejang.',
    rpd: [], riwayat_obat: 'Paracetamol sirup dari apotek', alergi: 'Obat', alergi_detail: 'Kotrimoksazol — ruam kulit (usia 2 tahun)',
    keadaan_umum: 'Sedang', kesadaran: 'Compos mentis', kepala_leher: 'Faring hiperemis, tonsil T1-T1', thorax: 'Ronki basah kasar (+/+), wheezing (-), retraksi (-)', abdomen: 'Supel',
    ekstremitas: 'Akral hangat', diagnosa_kerja: 'Bronkitis akut', diagnosa_banding: 'Bronkopneumonia', rencana_terapi: 'Darah rutin, CRP, foto thorax; nebulisasi; antibiotik & antipiretik',
    edukasi: ['Diagnosis', 'Obat', 'Tanda bahaya', 'Kontrol ulang'],
  });
  await h.tindakan('ns.imam', kunj.id, 'TIN-NEBU', await pada(n, '09:50'), { pelaksana_id: await ctx.nakesId('P003'), catatan: 'Nebulisasi NaCl 0,9% 2,5 mL' });
  await h.penunjang({
    kunci: 'lab', kid: kunj.id, jenis: 'LAB', dokter: 'dr.budi', items: ['LAB-DR', 'LAB-CRP'], diagnosa: 'Bronkitis akut dd/ bronkopneumonia',
    n, jamOrder: '09:45', jamTerima: '09:58', jamHasil: '10:40', petugas: 'lab.rizky', validator: 'lab.rizky',
    hasilLab: { HB: 11.8, LEU: 13.2, HT: 35, TRO: 310, ERI: 4.5, CRP: 12 },
  });
  await h.penunjang({
    kunci: 'rad', kid: kunj.id, jenis: 'RADIOLOGI', dokter: 'dr.budi', items: ['RAD-THX'], diagnosa: 'Bronkitis akut dd/ bronkopneumonia',
    n, jamOrder: '09:46', jamTerima: '10:05', jamHasil: '10:35', petugas: 'rad.agus', validator: 'dr.nurul',
    hasilRad: { 'RAD-THX': { hasil_teks: 'Foto thorax AP (anak), posisi simetris.\nCor: tidak membesar.\nPulmo: corakan bronkovaskular meningkat di perihiler kanan-kiri, tidak tampak infiltrat/konsolidasi.\nSinus & diafragma baik.', kesan: 'Bronkitis. Tidak tampak gambaran pneumonia.' } },
  });
  await h.cppt('dr.budi', kunj.id, 'dokter', await pada(n, '11:00'), {
    subjective: 'Demam 3 hari, batuk berdahak, pilek. Alergi kotrimoksazol.', objective: 'S 38,4°C, N 118x/m, RR 28x/m, SpO2 97%. Ronki (+/+). Leukosit 13.200, CRP 12 mg/L. Thorax: bronkitis.',
    assessment: 'Bronkitis akut.', plan: 'Amoksisilin sirup 3x1 cth (5 hari), parasetamol sirup 3x1 cth bila demam, banyak minum. Kontrol 10 hari / bila sesak.',
  });
  await h.diagnosa('dr.budi', kunj.id, 'J20.9', 'PRIMER');
  await h.diagnosa('dr.budi', kunj.id, 'R50.9', 'SEKUNDER');
  await h.resep({
    kunci: 'rj', kid: kunj.id, dokter: 'dr.budi', n, jamResep: '11:05', jamTelaah: '11:15', jamSerah: '11:35', apoteker: 'apt.fajar', diterima: 'Fitri Handayani (ibu pasien)',
    items: [
      { kode: 'OB010', qty: 2, signa: '3x1 cth dihabiskan', rute: 'Oral', catatan: 'Kocok dahulu, larutkan dengan air matang' },
      { kode: 'OB009', qty: 1, signa: '3x1 cth bila demam', rute: 'Oral' },
    ],
  });
  await h.L('surat-sakit', async () => {
    await pada(n, '11:08');
    const s = await api.sebagai('dr.budi').post('/surat', {
      jenis: 'KET_SAKIT', pasien_id: P.id, kunjungan_id: kunj.id, dokter_id: await ctx.nakesId('D003'), tanggal: tglKunjungan,
      data: { tanggal_mulai: tglKunjungan, jumlah_hari: 3, diagnosa: 'Bronkitis akut', keperluan: 'Izin tidak masuk PAUD' },
    });
    return { id: s.id, no_surat: s.no_surat };
  }, 'surat');
  await h.L('pulang', async () => {
    const waktu = await pada(n, '11:12');
    await api.sebagai('dr.budi').post(`/kunjungan/${kunj.id}/pulang`, { cara_pulang: 'KONTROL', keadaan_pulang: 'MEMBAIK', waktu_selesai: waktu, kontrol_tanggal: hariIniNyata(), catatan: 'Kontrol 10 hari atau segera bila sesak/demam tinggi' });
    return kunj.id;
  });
  const t = await h.kasir({ kid: kunj.id, n, jamKasir: '11:50', metode: 'QRIS', referensi: `QRIS-DEMO-${tglKunjungan.replace(/-/g, '')}-0001` });
  log.ok(`  RJ Poli Anak ${tglKunjungan} — ${kunj.no_registrasi}; tagihan ${t.no_tagihan}: total Rp${Number(t.total).toLocaleString('id-ID')}, ditanggung asuransi Rp${Number(t.ditanggung).toLocaleString('id-ID')}, dibayar keluarga Rp${Number(t.dibayar_pasien).toLocaleString('id-ID')}${t.kwitansi ? ` (kuitansi ${t.kwitansi})` : ''}`);

  // ---- Hari ini: kontrol Poli Anak (menunggu dipanggil) ----
  await setJam(null);
  const h2 = buatHelper(ctx, 'P2-KONTROL');
  const now = sekarangNyata();
  const kontrol = await h2.L('kunjungan', async () => {
    const daftar = api.sebagai('daftar.yusuf');
    const k = await daftar.post('/kunjungan', {
      pasien_id: P.id, jenis: 'RJ', unit_id: await ctx.unitId('PANA'), dokter_id: await ctx.nakesId('D003'), penjamin_id: await ctx.penjaminId('ASR-SEHAT'),
      cara_masuk: 'KONTROL', keluhan_utama: 'Kontrol pasca bronkitis, batuk sisa sedikit', catatan: `${D.PENANDA} Kontrol ulang`,
      abaikan_kuota: !jam.aktif || now.getDay() === 0,
    });
    return { id: k.id, no_registrasi: k.no_registrasi, antrean: k.antrean?.kode ?? null };
  }, 'kunjungan');
  await h2.ttv('ns.imam', kontrol.id, fmtWaktu(sekarangNyata()), { nadi: 102, respirasi: 24, suhu: 36.8, spo2: 99, kesadaran: 'ALERT', berat_badan: 16.4, catatan: 'Pra-pemeriksaan sebelum masuk poli' });
  log.ok(`  Hari ini: kontrol Poli Anak ${kontrol.no_registrasi}, antrean ${kontrol.antrean ?? '-'} (menunggu dipanggil)`);
  return { pasien: P };
}

// =============================================================================
// PASIEN TAMBAHAN (--pasien > 2): kunjungan Poli Umum sederhana, bayar tunai
// =============================================================================
async function pasienTambahan(ctx, idx) {
  const { db, api } = ctx;
  const data = D.PASIEN_TAMBAHAN[(idx - 3) % D.PASIEN_TAMBAHAN.length];
  const putaran = Math.floor((idx - 3) / D.PASIEN_TAMBAHAN.length);
  const nama = putaran ? `${data.nama} ${['', 'II', 'III', 'IV'][putaran] ?? putaran + 1}` : data.nama;
  const kel = await kelurahanDemo(db, '1271', 60 + idx * 3);
  const nik = buatNik(kel.kode, data.lahir, data.jk, idx);
  const P = await buatPasien(ctx, `P${idx}`, {
    nik, nama, jenis_kelamin: data.jk, tempat_lahir: data.tempat, tanggal_lahir: data.lahir, agama: data.agama, suku: data.suku, pekerjaan: data.pekerjaan,
    status_kawin: data.pekerjaan === 'PELAJAR_MAHASISWA' ? 'BELUM_KAWIN' : 'KAWIN', kewarganegaraan: 'Indonesia',
    no_hp: `08120000${String(1000 + idx * 10 + 1).padStart(4, '0')}`, alamat: `Jl. Contoh Demo No. ${idx * 7}`, rt: '001', rw: '002', kelurahan_kode: kel.kode,
    penjamin_id: await ctx.penjaminId('UMUM'), catatan: `${D.PENANDA} Pasien fiktif tambahan`,
  });
  const n = hariKerjaLalu(3 + ((idx * 4) % 25));
  const h = buatHelper(ctx, `P${idx}-RJ`);
  const kunj = await daftarRJ(ctx, h, { n, jam: `${String(8 + (idx % 3)).padStart(2, '0')}:1${idx % 6}`, pasienId: P.id, unit: 'PUMUM', dokter: 'D001', penjamin: 'UMUM', caraMasuk: 'DATANG_SENDIRI', keluhan: data.keluhan });
  const j = 9 + (idx % 3);
  await panggilDanMulai(ctx, h, kunj, { n, jamPanggil: `${j}:00`, jamMulai: `${j}:10`, perawat: 'ns.imam', dokter: 'dr.andi', loket: 'Poli Umum' });
  await h.ttv('ns.imam', kunj.id, await pada(n, `${j}:05`), { sistolik: 120 + (idx % 5) * 6, diastolik: 78 + (idx % 4) * 3, nadi: 82, respirasi: 18, suhu: 36.7, spo2: 98, kesadaran: 'ALERT' });
  await h.cppt('dr.andi', kunj.id, 'dokter', await pada(n, `${j}:20`), { subjective: data.keluhan, objective: 'Keadaan umum baik, tanda vital dalam batas normal.', assessment: data.diag, plan: 'Terapi simptomatik, edukasi, kontrol bila keluhan menetap.' });
  await h.diagnosa('dr.andi', kunj.id, data.diag, 'PRIMER');
  await h.resep({ kunci: 'rj', kid: kunj.id, dokter: 'dr.andi', n, jamResep: `${j}:25`, jamTelaah: `${j}:35`, jamSerah: `${j}:50`, apoteker: 'apt.fajar', diterima: `${nama} (pasien)`, items: data.terapi.map(([kode, qty, signa]) => ({ kode, qty, signa, rute: 'Oral' })) });
  await h.L('pulang', async () => (await api.sebagai('dr.andi').post(`/kunjungan/${kunj.id}/pulang`, { cara_pulang: 'ATAS_PERSETUJUAN', keadaan_pulang: 'MEMBAIK', waktu_selesai: await pada(n, `${j}:30`) }), kunj.id));
  await h.kasir({ kid: kunj.id, n, jamKasir: `${j}:55`, metode: 'TUNAI' });
  log.ok(`Pasien ${idx}: ${nama} — RJ Poli Umum ${fmtTgl(hariLalu(n))}, bayar tunai`);
}

// -----------------------------------------------------------------------------
export async function seedKlinis(ctx) {
  log.judul('Pasien & perjalanan klinis');
  if (!jam.aktif) log.peringatan('Mode API eksternal: jam tidak bisa dimundurkan — semua riwayat tercatat pada waktu sekarang.');
  const hasil = {};
  if (ctx.opsi.pasien >= 1) hasil.p1 = await pasien1(ctx);
  if (ctx.opsi.pasien >= 2) hasil.p2 = await pasien2(ctx);
  for (let i = 3; i <= ctx.opsi.pasien; i++) await pasienTambahan(ctx, i);
  await setJam(null);
  return hasil;
}
