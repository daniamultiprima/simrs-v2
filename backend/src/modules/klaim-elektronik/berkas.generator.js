/**
 * PEMBANGKIT BERKAS KLAIM ELEKTRONIK (PDF dirender di server dari RME & billing).
 *
 * Setiap jenis berkas dipetakan ke `file_class` E-Klaim (Manual WS E-Klaim 5.8 §19 "Upload file"):
 *
 *   jenis            file_class        isi
 *   RESUME_MEDIS     resume_medis      resume medis / ringkasan pulang (versi ber-TTE bila ada)
 *   RUANG_RAWAT      ruang_rawat       riwayat ruang & kelas rawat inap (RI)
 *   HASIL_LAB        laboratorium      hasil laboratorium tervalidasi
 *   HASIL_RADIOLOGI  radiologi         ekspertise radiologi tervalidasi
 *   RESEP            resep_obat        resep / obat yang diserahkan
 *   RINCIAN_TAGIHAN  tagihan           rincian tagihan RS
 *   IDENTITAS        kartu_identitas   identitas pasien & kepesertaan JKN
 *   SEP              lain_lain         salinan SEP (tidak ada file_class khusus SEP)
 *
 * Fungsi `render*` mengembalikan { pdf, sidik, judul } atau null bila data sumber tidak ada
 * (mis. tidak ada pemeriksaan lab). `sidik` = hash isi halaman (tanpa tanggal pembuatan PDF)
 * untuk mendeteksi apakah data sumber berubah sejak berkas terakhir dibangkitkan.
 */
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { PdfSederhana } from '../../core/pdf-sederhana.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { dataResume, getKunjunganLengkap as kunjunganRme } from '../rme/resume.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';

export const JENIS_BERKAS = {
  RESUME_MEDIS: { file_class: 'resume_medis', nama: 'Resume medis / ringkasan pulang', berkas: 'resume_medis' },
  RUANG_RAWAT: { file_class: 'ruang_rawat', nama: 'Riwayat ruang rawat', berkas: 'ruang_rawat' },
  HASIL_LAB: { file_class: 'laboratorium', nama: 'Hasil laboratorium', berkas: 'hasil_lab' },
  HASIL_RADIOLOGI: { file_class: 'radiologi', nama: 'Hasil radiologi', berkas: 'hasil_radiologi' },
  RESEP: { file_class: 'resep_obat', nama: 'Resep / obat diserahkan', berkas: 'resep_obat' },
  RINCIAN_TAGIHAN: { file_class: 'tagihan', nama: 'Rincian tagihan', berkas: 'rincian_tagihan' },
  IDENTITAS: { file_class: 'kartu_identitas', nama: 'Identitas pasien & peserta JKN', berkas: 'identitas' },
  SEP: { file_class: 'lain_lain', nama: 'Surat Eligibilitas Peserta (SEP)', berkas: 'sep' },
};

/** file_class yang diterima E-Klaim 5.8 (termasuk tambahan per 1 Okt 2021). */
export const FILE_CLASS = ['resume_medis', 'ruang_rawat', 'laboratorium', 'radiologi', 'penunjang_lain', 'resep_obat', 'tagihan', 'kartu_identitas', 'dokumen_kipi', 'bebas_biaya', 'surat_kematian', 'lain_lain'];

export const LABEL_FILE_CLASS = {
  resume_medis: 'Resume medis',
  ruang_rawat: 'Ruang rawat',
  laboratorium: 'Laboratorium',
  radiologi: 'Radiologi',
  penunjang_lain: 'Penunjang lain',
  resep_obat: 'Resep obat',
  tagihan: 'Tagihan',
  kartu_identitas: 'Kartu identitas',
  dokumen_kipi: 'Dokumen KIPI',
  bebas_biaya: 'Bebas biaya',
  surat_kematian: 'Surat kematian',
  lain_lain: 'Lain-lain',
};

// ---- format -------------------------------------------------------------------------
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const p2 = (n) => String(n).padStart(2, '0');
const tglDb = (v) => {
  if (!v) return null;
  const s = String(v).replace(' ', 'T');
  const d = new Date(s.length === 10 ? `${s}T00:00:00` : s);
  return Number.isNaN(d.getTime()) ? null : d;
};
export const tgl = (v) => {
  const d = tglDb(v);
  return d ? `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}` : '-';
};
export const tglJam = (v) => {
  const d = tglDb(v);
  return d ? `${tgl(v)} ${p2(d.getHours())}:${p2(d.getMinutes())}` : '-';
};
export const tglPanjang = (d = new Date()) => `${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
export const rupiah = (n) => `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
const angka = (n) => {
  const v = Number(n);
  return Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : v.toLocaleString('id-ID', { maximumFractionDigits: 2 })) : '-';
};
const JK = { L: 'Laki-laki', P: 'Perempuan' };

/** Header kunjungan RME + nama hak kelas JKN. */
async function getKunjunganLengkap(kid) {
  const k = await kunjunganRme(kid);
  const hak = k.kelas_hak_id ? await queryOne('SELECT nama FROM kelas WHERE id = ?', [k.kelas_hak_id]) : null;
  return { ...k, kelas_hak_nama: hak?.nama ?? null };
}
const JENIS_RAWAT = { RJ: 'Rawat jalan', IGD: 'Gawat darurat', RI: 'Rawat inap' };

/** Kop & opsi dokumen dari Pengaturan RS. */
async function dasar(kunjungan, judul, { nomor } = {}) {
  const s = await getAllSettings();
  const rs = s.rumah_sakit ?? {};
  const kontak = [rs.telepon && `Telp. ${rs.telepon}`, rs.email, rs.website].filter(Boolean).join(' · ');
  const pdf = new PdfSederhana({
    kop: { nama: rs.nama || 'Rumah Sakit', alamat: [rs.alamat, rs.kota].filter(Boolean).join(', '), kontak },
    judul,
    nomor: nomor ?? kunjungan?.no_registrasi,
    kaki: `Berkas klaim elektronik — dibangkitkan SIMRS dari rekam medis elektronik · ${kunjungan?.no_registrasi ?? ''}`,
    info: { judul, subjek: `Berkas klaim ${kunjungan?.no_sep ?? ''}`, pembuat: rs.nama || 'SIMRS v2' },
  });
  return { pdf, kota: s.dokumen?.kota_ttd || rs.kota || '' };
}

/** Kotak identitas singkat di kepala setiap berkas. */
function identitas(pdf, k) {
  pdf.kv(
    [
      ['Nama pasien', k.pasien_nama],
      ['No. RM', k.no_rm],
      ['Tgl. lahir / JK', `${tgl(k.tanggal_lahir)} / ${JK[k.jenis_kelamin] ?? k.jenis_kelamin ?? '-'}`],
      ['No. SEP', k.no_sep],
      ['Jenis rawat', JENIS_RAWAT[k.jenis] ?? k.jenis],
      ['No. kartu JKN', k.no_kartu || k.no_bpjs],
      ['Masuk', tglJam(k.waktu_mulai ?? k.waktu_daftar)],
      ['Pulang', tglJam(k.waktu_selesai)],
    ],
    { kolom: 2 },
  );
}

const hasil = (pdf, judul) => {
  const sidik = crypto.createHash('sha256').update(pdf.halaman.map((h) => h.join('\n')).join('\f')).digest('hex');
  return { pdf: pdf.selesai(), sidik, judul };
};

/** Nilai isian formulir dinamis → teks. */
function nilaiForm(v) {
  if (v == null || v === '') return null;
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : null;
  if (typeof v === 'boolean') return v ? 'Ya' : 'Tidak';
  if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x != null && x !== '').map(([a, x]) => `${a}: ${x}`).join('; ') || null;
  return String(v);
}

// =============================================================================
// RESUME MEDIS / RINGKASAN PULANG
// =============================================================================
/**
 * @param {number} kid
 * @param {{ ttd?: { nama:string, waktu?:string, keterangan?:string } }} [opsi]
 */
export async function renderResume(kid, opsi = {}) {
  const d = await dataResume(kid);
  const k = { ...d.kunjungan, ...(await getKunjunganLengkap(kid)) };
  const judul = k.jenis === 'RI' ? 'RINGKASAN PASIEN PULANG' : 'RESUME MEDIS';
  const { pdf, kota } = await dasar(k, judul);
  identitas(pdf, k);
  pdf.kv(
    [
      ['Unit / DPJP', `${k.unit_nama ?? '-'} / ${k.dokter_nama ?? '-'}`],
      k.jenis === 'RI' ? ['Ruang / kelas', `${k.bed_nama ?? '-'} / ${k.kelas_nama ?? '-'}`] : null,
      k.jenis === 'RI' ? ['Lama rawat', d.lama_rawat ? `${d.lama_rawat} hari` : '-'] : null,
      ['Cara / keadaan pulang', `${k.cara_pulang_nama ?? k.cara_pulang ?? '-'} / ${k.keadaan_pulang_nama ?? k.keadaan_pulang ?? '-'}`],
      k.alergi ? ['Alergi', k.alergi] : null,
    ].filter(Boolean),
  );

  if (d.resume?.data) {
    const tpl = await queryOne("SELECT skema FROM form_template WHERE kode = 'RESUME_MEDIS'");
    const skema = typeof tpl?.skema === 'string' ? JSON.parse(tpl.skema) : tpl?.skema;
    const data = typeof d.resume.data === 'string' ? JSON.parse(d.resume.data) : d.resume.data;
    pdf.subjudul('Ringkasan perawatan');
    const dikenal = new Set();
    for (const sec of skema?.sections ?? []) {
      for (const f of sec.fields ?? []) {
        dikenal.add(f.key);
        const v = nilaiForm(data?.[f.key]);
        if (v == null) continue;
        pdf.paragraf(f.label, { tebal: true, ukuran: 9 });
        pdf.paragraf(f.type === 'date' ? tgl(v) : v, { indent: 8 });
      }
    }
    for (const [key, v] of Object.entries(data ?? {})) {
      if (dikenal.has(key) || nilaiForm(v) == null || key.startsWith('_')) continue;
      pdf.paragraf(key.replace(/_/g, ' '), { tebal: true, ukuran: 9 });
      pdf.paragraf(nilaiForm(v), { indent: 8 });
    }
  } else {
    pdf.subjudul('Keluhan utama');
    pdf.paragraf(k.keluhan_utama ?? d.triase?.keluhan ?? '-');
  }

  if (d.ttv_awal) {
    const t = d.ttv_awal;
    pdf.subjudul('Tanda vital');
    pdf.paragraf(`TD ${t.sistolik ?? '-'}/${t.diastolik ?? '-'} mmHg · Nadi ${t.nadi ?? '-'} x/menit · RR ${t.respirasi ?? '-'} x/menit · Suhu ${t.suhu ?? '-'} °C · SpO2 ${t.spo2 ?? '-'}%`);
  }

  pdf.subjudul('Diagnosis & tindakan');
  const primer = d.diagnosa.filter((x) => x.tipe === 'PRIMER');
  const lain = d.diagnosa.filter((x) => x.tipe !== 'PRIMER');
  pdf.tabel({
    kolom: [{ judul: 'Jenis', lebar: 1.4 }, { judul: 'Diagnosis / tindakan', lebar: 4 }, { judul: 'Kode ICD', lebar: 1 }],
    baris: [
      ...(primer.length ? primer.map((x, i) => [i === 0 ? 'Diagnosis utama' : '', x.icd10_nama, x.icd10_kode]) : [['Diagnosis utama', '-', '']]),
      ...lain.map((x, i) => [i === 0 ? 'Diagnosis sekunder' : '', x.icd10_nama, x.icd10_kode]),
      ...d.prosedur.map((x, i) => [i === 0 ? 'Prosedur (ICD-9-CM)' : '', x.icd9_nama, x.icd9_kode]),
      ...[...new Set(d.tindakan.map((t) => t.layanan_nama))].map((n, i) => [i === 0 ? 'Tindakan lain' : '', n, '']),
    ],
  });

  const lab = d.penunjang.filter((p) => p.jenis === 'LAB' && p.hasil_lab?.length);
  const rad = d.penunjang.filter((p) => p.jenis === 'RADIOLOGI' && (p.kesan || p.hasil_teks));
  if (lab.length || rad.length) {
    pdf.subjudul('Pemeriksaan penunjang');
    for (const o of lab) {
      pdf.paragraf(`${o.layanan_nama} (${tglJam(o.waktu_order)})`, { tebal: true, ukuran: 9 });
      pdf.paragraf(o.hasil_lab.map((h) => `${h.parameter} ${h.nilai}${h.satuan ? ` ${h.satuan}` : ''}${h.flag !== 'N' ? ` (${h.flag})` : ''}`).join(' · '), { indent: 8, ukuran: 9 });
    }
    for (const o of rad) {
      pdf.paragraf(o.layanan_nama, { tebal: true, ukuran: 9 });
      pdf.paragraf(o.kesan ?? o.hasil_teks, { indent: 8, ukuran: 9 });
    }
  }
  const obatTabel = (rows) =>
    pdf.tabel({
      kolom: [{ judul: 'Nama obat', lebar: 3 }, { judul: 'Jumlah', lebar: 1, rata: 'kanan' }, { judul: 'Aturan pakai', lebar: 2.4 }],
      baris: rows.map((o) => [`${o.racikan_nama ? `${o.racikan_nama}: ` : ''}${o.obat} ${o.kekuatan ?? ''}`.trim(), `${angka(o.qty_diberikan ?? o.qty)} ${o.satuan ?? ''}`, [o.signa, o.rute].filter(Boolean).join(' · ')]),
    });
  if (d.obat_selama_dirawat.length) {
    pdf.subjudul(k.jenis === 'RI' ? 'Obat selama dirawat' : 'Obat selama pelayanan');
    obatTabel(d.obat_selama_dirawat);
  }
  if (d.obat_pulang.length) {
    pdf.subjudul('Obat pulang');
    obatTabel(d.obat_pulang);
  }
  const ttd = opsi.ttd;
  pdf.ttd({
    kotaTanggal: `${kota ? `${kota}, ` : ''}${tglPanjang(tglDb(k.waktu_selesai) ?? new Date())}`,
    jabatan: 'Dokter Penanggung Jawab Pelayanan',
    nama: ttd?.nama ?? k.dokter_nama ?? null,
    keterangan: ttd?.keterangan ?? null,
  });
  return hasil(pdf, `${judul === 'RESUME MEDIS' ? 'Resume medis' : 'Ringkasan pasien pulang'} ${k.no_registrasi}`);
}

// =============================================================================
// RIWAYAT RUANG RAWAT (RI)
// =============================================================================
export async function renderRuangRawat(kid) {
  const k = await getKunjunganLengkap(kid);
  if (k.jenis !== 'RI') return null;
  const rows = await query(
    `SELECT kb.masuk_at, kb.keluar_at, kb.tarif_harian, kb.alasan_pindah, kl.nama AS kelas_nama, km.nama AS kamar_nama, tt.kode AS bed_kode, u.nama AS unit_nama
       FROM kunjungan_bed kb JOIN kelas kl ON kl.id = kb.kelas_id JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id
       JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
      WHERE kb.kunjungan_id = ? ORDER BY kb.masuk_at`,
    [kid],
  );
  if (!rows.length) return null;
  const { pdf } = await dasar(k, 'RIWAYAT RUANG RAWAT');
  identitas(pdf, k);
  pdf.kv([['Hak kelas JKN', k.kelas_hak_nama ?? '-']]);
  const hari = (a, b) => {
    const x = tglDb(a);
    const y = tglDb(b) ?? tglDb(k.waktu_selesai) ?? new Date();
    if (!x) return '-';
    return String(Math.max(1, Math.round((new Date(y.getFullYear(), y.getMonth(), y.getDate()) - new Date(x.getFullYear(), x.getMonth(), x.getDate())) / 86_400_000)));
  };
  pdf.tabel({
    kolom: [{ judul: 'Ruang / kamar / bed', lebar: 3 }, { judul: 'Kelas', lebar: 1.4 }, { judul: 'Masuk', lebar: 1.6 }, { judul: 'Keluar', lebar: 1.6 }, { judul: 'Hari', lebar: 0.7, rata: 'kanan' }, { judul: 'Tarif/hari', lebar: 1.4, rata: 'kanan' }],
    baris: rows.map((r) => [`${r.unit_nama} — ${r.kamar_nama} (${r.bed_kode})${r.alasan_pindah ? `\nPindah: ${r.alasan_pindah}` : ''}`, r.kelas_nama, tglJam(r.masuk_at), tglJam(r.keluar_at ?? k.waktu_selesai), hari(r.masuk_at, r.keluar_at), rupiah(r.tarif_harian)]),
  });
  return hasil(pdf, `Riwayat ruang rawat ${k.no_registrasi}`);
}

// =============================================================================
// HASIL LABORATORIUM & RADIOLOGI (hanya order SELESAI = sudah divalidasi)
// =============================================================================
async function orderSelesai(kid, jenis) {
  return query(
    `SELECT o.id, o.no_order, o.waktu_order, o.waktu_selesai, o.diagnosa_klinis, oi.id AS item_id, l.nama AS layanan_nama, oi.hasil_teks, oi.kesan,
            ${NAMA_NAKES_SQL('v')} AS validator_nama
       FROM order_penunjang o JOIN order_penunjang_item oi ON oi.order_id = o.id AND oi.status <> 'BATAL'
       JOIN layanan l ON l.id = oi.layanan_id LEFT JOIN nakes v ON v.id = o.validator_id
      WHERE o.kunjungan_id = ? AND o.jenis = ? AND o.status = 'SELESAI' ORDER BY o.waktu_order, oi.id`,
    [kid, jenis],
  );
}

export async function renderLab(kid) {
  const items = await orderSelesai(kid, 'LAB');
  if (!items.length) return null;
  const k = await getKunjunganLengkap(kid);
  const nilai = await query(
    `SELECT h.order_item_id, lp.nama AS parameter, h.nilai, h.satuan, h.nilai_rujukan, h.flag FROM hasil_lab h JOIN lab_parameter lp ON lp.id = h.parameter_id
      WHERE h.order_item_id IN (?) ORDER BY lp.urutan, lp.id`,
    [items.map((i) => i.item_id)],
  );
  const { pdf } = await dasar(k, 'HASIL PEMERIKSAAN LABORATORIUM');
  identitas(pdf, k);
  const perOrder = new Map();
  for (const it of items) {
    if (!perOrder.has(it.id)) perOrder.set(it.id, []);
    perOrder.get(it.id).push(it);
  }
  for (const its of perOrder.values()) {
    const o = its[0];
    pdf.subjudul(`${o.no_order} · ${tglJam(o.waktu_order)}`);
    pdf.kv([['Selesai / validator', `${tglJam(o.waktu_selesai)} / ${o.validator_nama ?? '-'}`], o.diagnosa_klinis ? ['Diagnosis klinis', o.diagnosa_klinis] : null].filter(Boolean));
    const baris = [];
    for (const it of its) {
      const hs = nilai.filter((h) => h.order_item_id === it.item_id);
      baris.push({ tebal: true, sel: [it.layanan_nama, '', '', '', ''] });
      for (const h of hs) baris.push([`  ${h.parameter}`, h.nilai, h.satuan ?? '', h.nilai_rujukan ?? '', h.flag === 'N' ? '' : h.flag]);
      if (!hs.length && (it.hasil_teks || it.kesan)) baris.push([`  ${it.kesan ?? it.hasil_teks}`, '', '', '', '']);
    }
    pdf.tabel({ kolom: [{ judul: 'Pemeriksaan', lebar: 3 }, { judul: 'Hasil', lebar: 1.3 }, { judul: 'Satuan', lebar: 1 }, { judul: 'Nilai rujukan', lebar: 1.6 }, { judul: 'Flag', lebar: 0.6, rata: 'tengah' }], baris });
  }
  pdf.paragraf('Flag: L/H rendah/tinggi, LL/HH nilai kritis, A abnormal.', { ukuran: 7.5 });
  return hasil(pdf, `Hasil laboratorium ${k.no_registrasi}`);
}

export async function renderRadiologi(kid) {
  const items = await orderSelesai(kid, 'RADIOLOGI');
  if (!items.length) return null;
  const k = await getKunjunganLengkap(kid);
  const { pdf } = await dasar(k, 'HASIL PEMERIKSAAN RADIOLOGI');
  identitas(pdf, k);
  for (const it of items) {
    pdf.subjudul(`${it.layanan_nama} · ${it.no_order}`);
    pdf.kv([['Tanggal / radiolog', `${tglJam(it.waktu_selesai ?? it.waktu_order)} / ${it.validator_nama ?? '-'}`]]);
    pdf.paragraf('Uraian', { tebal: true, ukuran: 9 });
    pdf.paragraf(it.hasil_teks ?? '-', { indent: 8 });
    pdf.paragraf('Kesan', { tebal: true, ukuran: 9 });
    pdf.paragraf(it.kesan ?? '-', { indent: 8 });
  }
  return hasil(pdf, `Hasil radiologi ${k.no_registrasi}`);
}

// =============================================================================
// RESEP / OBAT DISERAHKAN
// =============================================================================
export async function renderResep(kid) {
  const rows = await query(
    `SELECT r.no_resep, r.jenis, r.waktu_resep, r.waktu_serah, ${NAMA_NAKES_SQL('n')} AS dokter_nama, b.nama AS obat, b.kekuatan, b.satuan,
            ri.qty, ri.qty_diberikan, ri.signa, ri.rute, ri.racikan_nama
       FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id LEFT JOIN nakes n ON n.id = r.dokter_id
      WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' ORDER BY r.waktu_resep, ri.id`,
    [kid],
  );
  if (!rows.length) return null;
  const k = await getKunjunganLengkap(kid);
  const { pdf } = await dasar(k, 'RESEP & OBAT YANG DISERAHKAN');
  identitas(pdf, k);
  const perResep = new Map();
  for (const r of rows) {
    if (!perResep.has(r.no_resep)) perResep.set(r.no_resep, []);
    perResep.get(r.no_resep).push(r);
  }
  for (const [no, its] of perResep) {
    const r = its[0];
    pdf.subjudul(`Resep ${no} · ${String(r.jenis).replace(/_/g, ' ').toLowerCase()}`);
    pdf.kv([['Dokter / tanggal', `${r.dokter_nama ?? '-'} / ${tglJam(r.waktu_resep)}`], ['Diserahkan', tglJam(r.waktu_serah)]], { kolom: 2 });
    pdf.tabel({
      kolom: [{ judul: 'Nama obat', lebar: 3 }, { judul: 'Jumlah', lebar: 1, rata: 'kanan' }, { judul: 'Aturan pakai', lebar: 2.4 }],
      baris: its.map((o) => [`${o.racikan_nama ? `${o.racikan_nama}: ` : ''}${o.obat} ${o.kekuatan ?? ''}`.trim(), `${angka(o.qty_diberikan ?? o.qty)} ${o.satuan ?? ''}`, [o.signa, o.rute].filter(Boolean).join(' · ')]),
    });
  }
  return hasil(pdf, `Resep ${k.no_registrasi}`);
}

// =============================================================================
// RINCIAN TAGIHAN
// =============================================================================
const SUMBER = { ADMINISTRASI: 'Administrasi', TINDAKAN: 'Tindakan & jasa', LAB: 'Laboratorium', RADIOLOGI: 'Radiologi', OBAT: 'Obat & BMHP', KAMAR: 'Kamar / akomodasi', LAINNYA: 'Lain-lain' };
export async function renderTagihan(kid) {
  const t = await queryOne('SELECT * FROM tagihan WHERE kunjungan_id = ?', [kid]);
  if (!t) return null;
  const items = await query('SELECT sumber, deskripsi, qty, harga, subtotal, waktu FROM tagihan_item WHERE tagihan_id = ? AND deleted_at IS NULL ORDER BY FIELD(sumber,"ADMINISTRASI","KAMAR","TINDAKAN","LAB","RADIOLOGI","OBAT","LAINNYA"), waktu, id', [t.id]);
  const k = await getKunjunganLengkap(kid);
  const { pdf } = await dasar(k, 'RINCIAN TAGIHAN PASIEN', { nomor: t.no_tagihan });
  identitas(pdf, k);
  pdf.kv([['Penjamin', k.penjamin_nama], ['Status tagihan', t.status]], { kolom: 2 });
  const baris = [];
  let grup = null;
  let subGrup = 0;
  const tutupGrup = () => {
    if (grup) baris.push({ tebal: true, sel: [`Subtotal ${SUMBER[grup] ?? grup}`, '', '', rupiah(subGrup)] });
  };
  for (const it of items) {
    if (it.sumber !== grup) {
      tutupGrup();
      grup = it.sumber;
      subGrup = 0;
      baris.push({ tebal: true, sel: [SUMBER[grup] ?? grup, '', '', ''] });
    }
    subGrup += Number(it.subtotal);
    baris.push([`  ${tglJam(it.waktu)}  ${it.deskripsi}`, angka(it.qty), rupiah(it.harga), rupiah(it.subtotal)]);
  }
  tutupGrup();
  baris.push({ tebal: true, sel: ['TOTAL TAGIHAN RS', '', '', rupiah(t.total)] });
  if (Number(t.diskon)) baris.push(['Diskon', '', '', rupiah(t.diskon)]);
  baris.push(['Ditanggung penjamin', '', '', rupiah(t.ditanggung)]);
  baris.push(['Dibayar pasien', '', '', rupiah(t.dibayar)]);
  pdf.tabel({ kolom: [{ judul: 'Uraian', lebar: 4.2 }, { judul: 'Qty', lebar: 0.6, rata: 'kanan' }, { judul: 'Harga', lebar: 1.4, rata: 'kanan' }, { judul: 'Subtotal', lebar: 1.5, rata: 'kanan' }], baris });
  return hasil(pdf, `Rincian tagihan ${k.no_registrasi}`);
}

// =============================================================================
// IDENTITAS PASIEN & PESERTA JKN
// =============================================================================
export async function renderIdentitas(kid) {
  const k = await getKunjunganLengkap(kid);
  const { pdf } = await dasar(k, 'IDENTITAS PASIEN & PESERTA JKN');
  const dukcapil = await queryOne('SELECT hasil, created_at FROM dukcapil_verifikasi WHERE pasien_id = ? ORDER BY id DESC LIMIT 1', [k.pasien_id]).catch(() => null);
  pdf.kv([
    ['Nama lengkap', k.pasien_nama],
    ['NIK', k.nik],
    ['Status verifikasi NIK (Dukcapil)', dukcapil ? `${dukcapil.hasil} (${tglJam(dukcapil.created_at)})` : 'Belum diverifikasi'],
    ['No. kartu JKN', k.no_kartu || k.no_bpjs],
    ['No. rekam medis', k.no_rm],
    ['Tempat, tanggal lahir', `${k.tempat_lahir ?? '-'}, ${tgl(k.tanggal_lahir)} (${k.umur?.teks ?? k.umur?.tahun ?? '-'})`],
    ['Jenis kelamin', JK[k.jenis_kelamin] ?? k.jenis_kelamin],
    ['Alamat', k.alamat],
    ['No. HP', k.no_hp],
    ['Hak kelas', k.kelas_hak_nama ?? '-'],
    ['Penjamin', k.penjamin_nama],
    ['No. registrasi / SEP', `${k.no_registrasi} / ${k.no_sep ?? '-'}`],
  ], { lebarLabel: 150 });
  pdf.paragraf('Data identitas diambil dari data induk pasien SIMRS pada saat berkas dibangkitkan. Salinan kartu identitas fisik (bila diminta verifikator) dapat diunggah sebagai berkas tambahan kelas "kartu_identitas".', { ukuran: 8 });
  return hasil(pdf, `Identitas ${k.no_rm}`);
}

// =============================================================================
// SEP (salinan dari VClaim)
// =============================================================================
export async function renderSep(kid) {
  const k = await getKunjunganLengkap(kid);
  if (!k.no_sep) return null;
  const dok = await queryOne("SELECT nomor, tanggal, payload, respons FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ? AND status <> 'DIHAPUS' ORDER BY id DESC LIMIT 1", [k.no_sep]);
  const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v) ?? {};
  const sep = parse(dok?.respons).sep ?? {};
  const p = parse(dok?.payload);
  const { pdf, kota } = await dasar(k, 'SURAT ELIGIBILITAS PESERTA', { nomor: k.no_sep });
  pdf.kv(
    [
      ['No. SEP', sep.noSep ?? k.no_sep],
      ['Tgl. SEP', tgl(sep.tglSep ?? dok?.tanggal ?? k.waktu_daftar)],
      ['No. kartu', `${sep.peserta?.noKartu ?? k.no_kartu ?? k.no_bpjs ?? '-'} (MR. ${sep.peserta?.noMr ?? k.no_rm})`],
      ['Nama peserta', sep.peserta?.nama ?? k.pasien_nama],
      ['Tgl. lahir', `${tgl(sep.peserta?.tglLahir ?? k.tanggal_lahir)}  Kelamin: ${sep.peserta?.kelamin ?? k.jenis_kelamin ?? '-'}`],
      ['No. telepon', p.noTelp ?? k.no_hp],
      ['Sub/spesialis', sep.poli ?? k.unit_nama],
      ['Dokter', sep.dpjp?.nmDPJP ?? k.dokter_nama],
      ['Faskes perujuk', p.rujukan?.ppkRujukan],
      ['No. rujukan', p.rujukan?.noRujukan],
      ['Diagnosis awal', sep.diagnosa ?? p.diagAwal],
      ['Catatan', sep.catatan ?? p.catatan],
      ['Peserta', sep.peserta?.jnsPeserta],
      ['Jenis rawat', sep.jnsPelayanan ?? JENIS_RAWAT[k.jenis]],
      ['Kelas hak', sep.peserta?.hakKelas ?? k.kelas_hak_nama],
      ['Kelas rawat', sep.kelasRawat ?? k.kelas_nama],
      ['Penjamin', sep.penjamin ?? '-'],
    ],
    { lebarLabel: 120 },
  );
  if (!dok) pdf.paragraf('Catatan: salinan respons SEP dari VClaim tidak tersimpan di SIMRS; data diambil dari kunjungan.', { ukuran: 8 });
  pdf.ttd({ kotaTanggal: `${kota ? `${kota}, ` : ''}${tglPanjang(tglDb(sep.tglSep ?? dok?.tanggal) ?? new Date())}`, jabatan: 'Pasien / keluarga pasien', nama: sep.peserta?.nama ?? k.pasien_nama });
  return hasil(pdf, `SEP ${k.no_sep}`);
}

export const RENDER = {
  RESUME_MEDIS: renderResume,
  RUANG_RAWAT: renderRuangRawat,
  HASIL_LAB: renderLab,
  HASIL_RADIOLOGI: renderRadiologi,
  RESEP: renderResep,
  RINCIAN_TAGIHAN: renderTagihan,
  IDENTITAS: renderIdentitas,
  SEP: renderSep,
};
