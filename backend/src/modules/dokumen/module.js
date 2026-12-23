/**
 * DATA DOKUMEN CETAK TAMBAHAN — /api/v1/dokumen
 * (halaman cetaknya ada di frontend src/app/cetak/...)
 *
 *   GET /gelang/:kid                   penanda gelang identitas (SKP 1): jenis kelamin (biru/merah muda),
 *                                      alergi (merah), risiko jatuh (kuning), DNR (ungu), bayi
 *   GET /label-spesimen/:orderId       label tabung spesimen lab — dikelompokkan per wadah (warna tutup)
 *   GET /observasi/:kid?dari&sampai    lembar observasi & grafik TTV + skor NEWS2 (EWS)
 *   GET /partograf/:kid                partograf WHO/APN dari isian "Catatan Kebidanan" berurutan waktu
 *   GET /ringkasan-masuk-keluar/:kid   Ringkasan Masuk & Keluar rawat inap (RM 1)
 *   GET /formularium?q&golongan&jenis&fornas   daftar obat formularium RS (cetak A4)
 *
 * Semua endpoint pasien melewati pemeriksaan akses rekam medis (unit, pasien rahasia,
 * log akses aksi CETAK) — sama dengan halaman RME.
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId, likeParam } from '../../core/http.js';
import { NotFound } from '../../core/errors.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { hitungNews2, risikoNews2 } from '../rme/ews.js';
import { hitungUmur } from '../../utils/date.js';

const router = Router();
router.use(requireAuth);

const LIHAT_RM = requirePermission('rme.lihat', 'pendaftaran.lihat', 'rawat_inap.lihat', 'igd.lihat', 'rawat_jalan.lihat');
const CETAK = guardKunjungan('kid', { aksi: 'CETAK' });

/** Identitas kunjungan + pasien yang dipakai hampir semua dokumen. */
async function identitas(kid) {
  const k = await queryOne(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_mulai, k.waktu_selesai, k.cara_masuk, k.cara_pulang, k.keadaan_pulang,
            k.perujuk, k.no_rujukan, k.no_kartu, k.no_sep, k.keluhan_utama, k.kunjungan_asal_id,
            p.id AS pasien_id, p.no_rm, p.nik, p.nama AS pasien_nama, p.jenis_kelamin, p.tempat_lahir, p.tanggal_lahir, p.alergi, p.golongan_darah, p.rhesus,
            p.agama, p.pekerjaan, p.pendidikan, p.status_kawin, p.alamat, p.rt, p.rw, p.no_hp, p.nama_ibu,
            w4.nama AS kelurahan, w3.nama AS kecamatan, w2.nama AS kabupaten,
            u.nama AS unit_nama, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, kl.nama AS kelas_nama,
            ${NAMA_NAKES_SQL('n')} AS dokter_nama, n.no_sip AS dokter_sip, n.spesialisasi AS dokter_spesialisasi
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN kelas kl ON kl.id = k.kelas_id
       LEFT JOIN nakes n ON n.id = k.dokter_id
       LEFT JOIN wilayah w4 ON w4.kode = p.kelurahan_kode
       LEFT JOIN wilayah w3 ON w3.kode = LEFT(p.kelurahan_kode, 6)
       LEFT JOIN wilayah w2 ON w2.kode = LEFT(p.kelurahan_kode, 4)
      WHERE k.id = ?`,
    [kid],
  );
  if (!k) throw NotFound('Kunjungan');
  return { ...k, umur: hitungUmur(k.tanggal_lahir, k.waktu_daftar ? new Date(k.waktu_daftar.replace(' ', 'T')) : new Date()) };
}

/** Isian asesmen terakhir untuk template tertentu (episode ini, termasuk kunjungan asal IGD → RI). */
async function asesmenTerakhir(kunjunganIds, kodeTemplate) {
  return queryOne(
    `SELECT a.id, a.waktu, a.data, t.kode FROM asesmen a JOIN form_template t ON t.id = a.template_id
      WHERE a.kunjungan_id IN (?) AND t.kode IN (?) AND a.deleted_at IS NULL ORDER BY a.waktu DESC, a.id DESC LIMIT 1`,
    [kunjunganIds, kodeTemplate],
  );
}

const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? {});

// =============================================================================
// GELANG IDENTITAS (SKP 1)
// =============================================================================
router.get('/gelang/:kid', LIHAT_RM, CETAK, async (req, res) => {
  const k = await identitas(paramId(req, 'kid'));
  const ids = [k.id, k.kunjungan_asal_id].filter(Boolean);

  // Risiko jatuh: Morse ≥ 25 (sedang/tinggi) · Humpty Dumpty ≥ 12 (tinggi) → gelang kuning.
  let risiko_jatuh = null;
  const rj = await asesmenTerakhir(ids, ['RISIKO_JATUH_MORSE', 'RISIKO_JATUH_HUMPTY']);
  if (rj) {
    const d = parseJson(rj.data);
    const skorKey = Object.keys(d).find((x) => x.startsWith('_skor_'));
    const skor = skorKey ? Number(d[skorKey]?.total ?? NaN) : NaN;
    const ambang = rj.kode === 'RISIKO_JATUH_MORSE' ? 25 : 12;
    if (Number.isFinite(skor) && skor >= ambang) {
      risiko_jatuh = { skala: rj.kode === 'RISIKO_JATUH_MORSE' ? 'Morse' : 'Humpty Dumpty', skor, kategori: d[skorKey]?.kategori ?? null, waktu: rj.waktu };
    }
  }

  // DNR aktif → gelang ungu.
  let dnr = null;
  const dn = await asesmenTerakhir(ids, ['DNR']);
  if (dn) {
    const d = parseJson(dn.data);
    const aktif = typeof d.keputusan === 'string' && d.keputusan.startsWith('DNR') && !(d.dicabut === true || d.dicabut === 'true');
    if (aktif) dnr = { keputusan: d.keputusan, waktu: dn.waktu };
  }

  ok(res, {
    kunjungan_id: k.id,
    no_registrasi: k.no_registrasi,
    jenis: k.jenis,
    no_rm: k.no_rm,
    nik: k.nik,
    pasien_nama: k.pasien_nama,
    jenis_kelamin: k.jenis_kelamin,
    tanggal_lahir: k.tanggal_lahir,
    umur: k.umur,
    bayi: k.umur.tahun < 1,
    nama_ibu: k.nama_ibu,
    unit_nama: k.unit_nama,
    dokter_nama: k.dokter_nama,
    golongan_darah: k.golongan_darah && k.golongan_darah !== '-' ? `${k.golongan_darah}${k.rhesus === '?' ? '' : k.rhesus}` : null,
    alergi: k.alergi,
    risiko_jatuh,
    dnr,
  });
});

// =============================================================================
// LABEL SPESIMEN LABORATORIUM
// =============================================================================
/**
 * Wadah/tabung spesimen menurut jenis pemeriksaan (kode warna tutup umum — CLSI GP41).
 * Dipetakan dari nama/kode layanan; RS dapat menyesuaikan daftar kata kunci di sini.
 */
const WADAH = [
  { kode: 'SITRAT', wadah: 'Tabung sitrat 3,2%', warna: '#38bdf8', tutup: 'Biru muda', kata: /(pt\b|aptt|inr|fibrinogen|d-?dimer|koagulasi|hemostasis|faal hemostasis)/i },
  { kode: 'NAF', wadah: 'Tabung NaF (natrium fluorida)', warna: '#9ca3af', tutup: 'Abu-abu', kata: /(glukosa|gula darah|gds|gdp|gd2pp|gdpp|laktat|ttgo)/i },
  { kode: 'EDTA', wadah: 'Tabung EDTA', warna: '#a855f7', tutup: 'Ungu', kata: /(darah lengkap|darah rutin|hematologi|hemoglobin|\bhb\b|hba1c|leukosit|trombosit|hematokrit|led|golongan darah|retikulosit|malaria|cd4|viral load)/i },
  { kode: 'URIN', wadah: 'Pot urin steril', warna: '#facc15', tutup: 'Pot kuning', kata: /(urin|urine|urinalisa|sedimen|tes kehamilan|hcg urin|narkoba)/i },
  { kode: 'FESES', wadah: 'Pot feses', warna: '#92400e', tutup: 'Pot cokelat', kata: /(feses|tinja|darah samar)/i },
  { kode: 'SPUTUM', wadah: 'Pot sputum', warna: '#e5e7eb', tutup: 'Pot bening', kata: /(sputum|dahak|bta|tcm|genexpert)/i },
  { kode: 'HEPARIN', wadah: 'Tabung heparin', warna: '#22c55e', tutup: 'Hijau', kata: /(analisa gas|agd|bga|amonia)/i },
  { kode: 'SST', wadah: 'Tabung serum (SST/clot activator)', warna: '#ef4444', tutup: 'Merah / kuning', kata: /./ },
];
const wadahUntuk = (nama) => WADAH.find((w) => w.kata.test(nama)) ?? WADAH[WADAH.length - 1];

router.get(
  '/label-spesimen/:orderId',
  requirePermission('lab.lihat', 'lab.proses'),
  guardKunjungan('orderId', { aksi: 'CETAK', resolve: async (req) => (await queryOne('SELECT kunjungan_id FROM order_penunjang WHERE id = ?', [Number(req.params.orderId)]))?.kunjungan_id }),
  async (req, res) => {
    const id = paramId(req, 'orderId');
    const o = await queryOne(
      `SELECT o.id, o.no_order, o.jenis, o.prioritas, o.status, o.waktu_order, o.waktu_sampel, o.kunjungan_id, u.nama AS unit_tujuan, ua.nama AS unit_asal,
              ${NAMA_NAKES_SQL('n')} AS dokter_pengirim
         FROM order_penunjang o JOIN unit u ON u.id = o.unit_tujuan_id JOIN kunjungan k ON k.id = o.kunjungan_id JOIN unit ua ON ua.id = k.unit_id
         LEFT JOIN nakes n ON n.id = o.dokter_pengirim_id WHERE o.id = ?`,
      [id],
    );
    if (!o) throw NotFound('Order');
    const k = await identitas(o.kunjungan_id);
    const items = await query(
      `SELECT i.id, l.kode, l.nama FROM order_penunjang_item i JOIN layanan l ON l.id = i.layanan_id WHERE i.order_id = ? AND i.status <> 'BATAL' ORDER BY l.nama`,
      [id],
    );
    const grup = new Map();
    for (const it of items) {
      const w = wadahUntuk(`${it.nama} ${it.kode}`);
      if (!grup.has(w.kode)) grup.set(w.kode, { kode: w.kode, wadah: w.wadah, warna: w.warna, tutup: w.tutup, pemeriksaan: [] });
      grup.get(w.kode).pemeriksaan.push(it.nama);
    }
    ok(res, {
      order: o,
      pasien: { no_rm: k.no_rm, nama: k.pasien_nama, jenis_kelamin: k.jenis_kelamin, tanggal_lahir: k.tanggal_lahir, umur: k.umur, no_registrasi: k.no_registrasi },
      // Barcode per tabung: <no_order>-<kode wadah> (dipindai LIS / alat analyzer).
      tabung: [...grup.values()].map((g, i) => ({ ...g, urutan: i + 1, barcode: `${o.no_order}-${g.kode}` })),
    });
  },
);

// =============================================================================
// LEMBAR OBSERVASI TTV + NEWS2
// =============================================================================
router.get('/observasi/:kid', LIHAT_RM, CETAK, async (req, res) => {
  const k = await identitas(paramId(req, 'kid'));
  const where = ['t.kunjungan_id IN (?)', 't.deleted_at IS NULL'];
  const params = [[k.id, k.kunjungan_asal_id].filter(Boolean)];
  for (const [q, op, suffix] of [['dari', '>=', ' 00:00:00'], ['sampai', '<=', ' 23:59:59']]) {
    const v = String(req.query[q] ?? '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      where.push(`t.waktu ${op} ?`);
      params.push(v + suffix);
    }
  }
  const rows = await query(
    `SELECT t.id, t.waktu, t.sistolik, t.diastolik, t.nadi, t.respirasi, t.suhu, t.spo2, t.oksigen_tambahan, t.kesadaran,
            t.gcs_e, t.gcs_v, t.gcs_m, t.skala_nyeri, t.berat_badan, t.gula_darah, t.skor_ews, t.catatan,
            COALESCE(${NAMA_NAKES_SQL('n')}, pg.nama) AS petugas_nama
       FROM tanda_vital t LEFT JOIN nakes n ON n.id = t.petugas_id LEFT JOIN pengguna pg ON pg.id = t.created_by
      WHERE ${where.join(' AND ')} ORDER BY t.waktu ASC, t.id ASC LIMIT 500`,
    params,
  );
  const ttv = rows.map((r) => {
    let news = null;
    try {
      const h = hitungNews2(r);
      news = h.skor === null ? null : { skor: h.skor, risiko: h.risiko ?? risikoNews2(h.skor, h.ada_skor_3), lengkap: h.lengkap };
    } catch {
      news = r.skor_ews != null ? { skor: r.skor_ews, risiko: risikoNews2(r.skor_ews), lengkap: false } : null;
    }
    return { ...r, news2: news };
  });
  ok(res, { kunjungan: k, ttv });
});

// =============================================================================
// PARTOGRAF (WHO / Asuhan Persalinan Normal)
// =============================================================================
router.get('/partograf/:kid', LIHAT_RM, CETAK, async (req, res) => {
  const k = await identitas(paramId(req, 'kid'));
  const rows = await query(
    `SELECT a.id, a.waktu, a.data, COALESCE(${NAMA_NAKES_SQL('n')}, pg.nama) AS petugas_nama
       FROM asesmen a JOIN form_template t ON t.id = a.template_id
       LEFT JOIN nakes n ON n.id = a.petugas_id LEFT JOIN pengguna pg ON pg.id = a.created_by
      WHERE a.kunjungan_id IN (?) AND t.kode = 'CATATAN_KEBIDANAN' AND a.deleted_at IS NULL ORDER BY a.waktu ASC, a.id ASC LIMIT 300`,
    [[k.id, k.kunjungan_asal_id].filter(Boolean)],
  );
  const observasi = rows.map((r) => ({ id: r.id, waktu: r.waktu, petugas_nama: r.petugas_nama, ...parseJson(r.data) }));
  // Status obstetri dari isian terakhir yang memuat G/P/A.
  const obs = [...observasi].reverse().find((o) => o.gravida != null) ?? {};
  ok(res, {
    kunjungan: k,
    obstetri: { gravida: obs.gravida ?? null, para: obs.para ?? null, abortus: obs.abortus ?? null, hpht: obs.hpht ?? null, hpl: obs.hpl ?? null, usia_kehamilan: obs.usia_kehamilan ?? null },
    observasi,
  });
});

// =============================================================================
// RINGKASAN MASUK & KELUAR (RM 1 rawat inap)
// =============================================================================
router.get('/ringkasan-masuk-keluar/:kid', LIHAT_RM, CETAK, async (req, res) => {
  const k = await identitas(paramId(req, 'kid'));
  const [ref, bed, diagnosa, prosedur, asal, kontak] = await Promise.all([
    query("SELECT kategori, kode, nama FROM referensi WHERE kategori IN ('CARA_MASUK','CARA_PULANG','KEADAAN_PULANG')"),
    query(
      `SELECT kb.masuk_at, kb.keluar_at, kb.alasan_pindah, tt.kode AS bed_kode, km.nama AS kamar_nama, u.nama AS ruang_nama, kl.nama AS kelas_nama,
              DATEDIFF(COALESCE(kb.keluar_at, NOW()), kb.masuk_at) AS hari
         FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
         JOIN unit u ON u.id = km.unit_id JOIN kelas kl ON kl.id = kb.kelas_id
        WHERE kb.kunjungan_id = ? ORDER BY kb.masuk_at`,
      [k.id],
    ),
    query(
      `SELECT d.icd10_kode, i.nama, d.tipe, d.kasus FROM diagnosa d LEFT JOIN icd10 i ON i.kode = d.icd10_kode
        WHERE d.kunjungan_id = ? ORDER BY FIELD(d.tipe, 'PRIMER', 'SEKUNDER', 'KOMPLIKASI', 'PENYEBAB_LUAR'), d.id`,
      [k.id],
    ),
    query(
      `SELECT pr.icd9_kode, i.nama, pr.waktu, ${NAMA_NAKES_SQL('n')} AS dokter_nama FROM prosedur pr LEFT JOIN icd9cm i ON i.kode = pr.icd9_kode
         LEFT JOIN nakes n ON n.id = pr.dokter_id WHERE pr.kunjungan_id = ? ORDER BY pr.waktu`,
      [k.id],
    ),
    k.kunjungan_asal_id ? queryOne('SELECT k.no_registrasi, k.jenis, k.waktu_daftar, u.nama AS unit_nama FROM kunjungan k JOIN unit u ON u.id = k.unit_id WHERE k.id = ?', [k.kunjungan_asal_id]) : null,
    queryOne('SELECT nama, hubungan, no_hp, alamat FROM pasien_kontak WHERE pasien_id = ? ORDER BY is_penanggung DESC, id LIMIT 1', [k.pasien_id]).catch(() => null),
  ]);
  const label = (kat, kode) => ref.find((r) => r.kategori === kat && r.kode === kode)?.nama ?? kode ?? null;
  const masuk = bed[0]?.masuk_at ?? k.waktu_mulai ?? k.waktu_daftar;
  const keluar = k.waktu_selesai;
  const lama = masuk ? Math.max(1, Math.ceil(((keluar ? new Date(keluar.replace(' ', 'T')) : new Date()) - new Date(String(masuk).replace(' ', 'T'))) / 86_400_000)) : null;
  ok(res, {
    kunjungan: { ...k, cara_masuk_label: label('CARA_MASUK', k.cara_masuk), cara_pulang_label: label('CARA_PULANG', k.cara_pulang), keadaan_pulang_label: label('KEADAAN_PULANG', k.keadaan_pulang) },
    kunjungan_asal: asal,
    penanggung: kontak,
    riwayat_ruang: bed,
    diagnosa,
    prosedur,
    tanggal_masuk: masuk,
    tanggal_keluar: keluar,
    lama_dirawat: lama,
  });
});

// =============================================================================
// FORMULARIUM RS
// =============================================================================
router.get('/formularium', requirePermission('farmasi.lihat', 'master.lihat', 'rme.lihat'), async (req, res) => {
  const where = ['b.deleted_at IS NULL', 'b.aktif = 1'];
  const params = [];
  // Formularium hanya untuk sediaan farmasi; jenis lain/tidak dikenal → OBAT (sebelumnya tanpa
  // filter sehingga barang non-medis/linen/gizi ikut tercetak sebagai "formularium").
  const jenis = ['OBAT', 'ALKES', 'BMHP'].includes(String(req.query.jenis)) ? String(req.query.jenis) : 'OBAT';
  where.push('b.jenis = ?');
  params.push(jenis);
  if (req.query.golongan) {
    where.push('b.golongan = ?');
    params.push(String(req.query.golongan));
  }
  if (req.query.fornas === 'true') where.push('b.is_fornas = 1');
  if (req.query.q) {
    where.push('(b.nama LIKE ? OR b.nama_generik LIKE ? OR b.kode = ?)');
    params.push(likeParam(String(req.query.q)), likeParam(String(req.query.q)), String(req.query.q));
  }
  // OBAT: bila Komite/Tim Farmasi & Terapi sudah menetapkan formularium RS (menu Formularium RS,
  // tabel formularium_rs), yang dicetak HANYA obat berstatus FORMULARIUM/RESTRIKSI. Selama belum ada
  // penetapan sama sekali, dicetak seluruh obat aktif di master (sumber MASTER) dengan keterangan.
  // ?semua=1 memaksa daftar master lengkap.
  let sumber = 'MASTER';
  if (jenis === 'OBAT' && req.query.semua !== '1') {
    const ada = await queryOne("SELECT 1 AS ada FROM formularium_rs WHERE status IN ('FORMULARIUM', 'RESTRIKSI') LIMIT 1");
    if (ada) {
      sumber = 'FORMULARIUM_RS';
      where.push("f.status IN ('FORMULARIUM', 'RESTRIKSI')");
    }
  }
  const rows = await query(
    `SELECT b.kode, b.nama, b.nama_generik, b.bentuk, b.kekuatan, b.satuan, b.golongan, b.is_fornas, b.is_kronis, b.kfa_kode,
            f.status AS status_formularium, f.restriksi_indikasi
       FROM barang b LEFT JOIN formularium_rs f ON f.barang_id = b.id WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(NULLIF(b.nama_generik, ''), b.nama), b.nama LIMIT 5000`,
    params,
  );
  ok(res, { jenis, sumber, total: rows.length, terpotong: rows.length >= 5000, items: rows });
});

export default { prefix: '/dokumen', router };
