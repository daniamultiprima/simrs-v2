/**
 * KLASIFIKASI RUMAH SAKIT MODEL BARU (N2-19) — skema grup pengaturan `klasifikasi_rs` + aturan turunan.
 * Berkas murni (tanpa impor modul pengaturan) agar dapat dipakai SETTING_SCHEMAS tanpa impor melingkar.
 *
 * Dasar:
 *  - Permenkes 6/2026 tentang Rumah Sakit: Ps. 2 (penyelenggara: Pemerintah Pusat/Daerah/masyarakat; RS
 *    masyarakat PMDN/PMA), Ps. 3–4 (RS statis, bergerak, lapangan), Ps. 10 (syarat tempat tidur & jumlah
 *    pelayanan klasifikasi dasar/paripurna; pelayanan unggulan), Ps. 12 (klasifikasi berdasarkan
 *    KEMAMPUAN PELAYANAN ditetapkan PER KELOMPOK PELAYANAN: paripurna, utama, madya, dasar).
 *  - SE Dirjen Kesehatan Lanjutan HK.02.02/D/7066/2026 (10-9-2026): Permenkes 3/2023 masih memakai kelas
 *    A/B/C/D untuk pengelompokan tarif INA-CBG → RS dapat diberi "keterangan kelas" A–D (dokumen tersendiri,
 *    terpisah dari Perizinan Berusaha OSS) sampai ada ketentuan keterkaitan klasifikasi kemampuan pelayanan
 *    dengan tarif JKN; RS Khusus menyesuaikan paling lambat 12 Juni 2028 dan kekhususannya menjadi
 *    PELAYANAN UNGGULAN (berdasarkan disiplin ilmu, golongan umur, organ, jenis penyakit, kekhususan lain).
 *  - Kemampuan pelayanan per kelompok disimpan di master `kompetensi_layanan` (Dasar/Madya/Utama/Paripurna).
 *
 * Kode tarif E-Klaim (Manual WS E-Klaim, field `kode_tarif`): <kelas><P|S> — AP/AS/BP/BS/CP/CS/DP/DS
 * (P = pemerintah, S = swasta) atau kode khusus RS rujukan nasional (mis. RSCM, RSJP) bila ditetapkan.
 * ASUMSI: RS "D Pratama" memakai kelompok tarif kelas D (DP/DS) — sesuaikan bila Kemenkes menetapkan lain.
 */
import { z } from 'zod';

export const BATAS_PENYESUAIAN_RS_KHUSUS = '2028-06-12';

const teks = (max) => z.string().trim().max(max).default('');
const tanggalOpsional = z
  .string()
  .trim()
  .default('')
  .refine((s) => s === '' || /^\d{4}-\d{2}-\d{2}$/.test(s), 'Format tanggal YYYY-MM-DD');

export const DASAR_UNGGULAN = ['DISIPLIN_ILMU', 'GOLONGAN_UMUR', 'ORGAN', 'JENIS_PENYAKIT', 'LAINNYA'];

export const klasifikasiSchema = z.object({
  penyelenggara: z.enum(['PEMERINTAH_PUSAT', 'PEMERINTAH_DAERAH', 'MASYARAKAT']).default('MASYARAKAT'),
  penanaman_modal: z.enum(['', 'PMDN', 'PMA']).default(''),
  bentuk: z.enum(['STATIS', 'BERGERAK', 'LAPANGAN']).default('STATIS'),
  jenis_rs: z.enum(['UMUM', 'KHUSUS']).default('UMUM'),
  kekhususan: teks(120),
  no_perizinan_berusaha: teks(80),
  // Keterangan kelas untuk tarif JKN/INA-CBG (SE 7066/2026 butir 2).
  kelas_jkn: z.enum(['', 'A', 'B', 'C', 'D', 'D_PRATAMA']).default(''),
  kelas_jkn_no_keterangan: teks(80),
  kelas_jkn_tanggal: tanggalOpsional,
  kelas_jkn_penerbit: teks(150),
  pola_tarif_jkn: z.enum(['', 'PEMERINTAH', 'SWASTA']).default(''),
  kode_tarif_eklaim: z
    .string()
    .trim()
    .toUpperCase()
    .max(10)
    .default('')
    .refine((s) => s === '' || /^[A-Z]{2,10}$/.test(s), 'Kode tarif huruf kapital 2–10 karakter (mis. CS, BP, RSCM)'),
  layanan_unggulan: z
    .array(
      z.object({
        nama: z.string().trim().min(1, 'Nama pelayanan unggulan wajib').max(150),
        dasar: z.enum(DASAR_UNGGULAN).default('DISIPLIN_ILMU'),
        kompetensi_kelompok: teks(120),
        keterangan: teks(255),
      }),
    )
    .max(30)
    .default([]),
  rs_pendidikan: z.boolean().default(false),
  jenis_rs_pendidikan: z.enum(['', 'UTAMA', 'AFILIASI', 'SATELIT']).default(''),
  no_penetapan_pendidikan: teks(80),
  catatan: teks(500),
});

/** Pola tarif bawaan dari penyelenggara bila tidak diisi. */
export const polaTarif = (k) => k.pola_tarif_jkn || (k.penyelenggara === 'MASYARAKAT' ? 'SWASTA' : 'PEMERINTAH');

/** Kode tarif E-Klaim turunan klasifikasi (null bila kelas JKN belum diisi). */
export function kodeTarifTurunan(k) {
  if (!k) return null;
  if (k.kode_tarif_eklaim) return k.kode_tarif_eklaim;
  if (!k.kelas_jkn) return null;
  const kelas = k.kelas_jkn === 'D_PRATAMA' ? 'D' : k.kelas_jkn;
  return `${kelas}${polaTarif(k) === 'PEMERINTAH' ? 'P' : 'S'}`;
}

/** Label kelas JKN untuk tampilan/laporan. */
export const labelKelasJkn = (kelas) => (kelas ? (kelas === 'D_PRATAMA' ? 'D Pratama' : kelas) : '');

/**
 * Peringatan konsistensi klasifikasi (ditampilkan di Pengaturan → Klasifikasi RS).
 * @param {object} k klasifikasi_rs
 * @param {{ kompetensi?: {tingkat:string, aktif:any, berlaku_sampai?:string|null}[], kodeTarifIntegrasi?: string, hariIni?: string }} ctx
 */
export function peringatanKlasifikasi(k, { kompetensi = [], kodeTarifIntegrasi = '', hariIni = new Date().toISOString().slice(0, 10) } = {}) {
  const out = [];
  if (!k.kelas_jkn) out.push('Keterangan kelas A–D untuk tarif JKN/INA-CBG belum diisi (SE 7066/2026). Klaim E-Klaim memakai kode tarif dari konfigurasi integrasi.');
  else if (!k.kelas_jkn_no_keterangan) out.push('Nomor dokumen keterangan kelas JKN belum diisi.');
  if (k.jenis_rs === 'KHUSUS') out.push(`RS Khusus wajib menyesuaikan penyelenggaraan & perizinan paling lambat ${BATAS_PENYESUAIAN_RS_KHUSUS}; kekhususan dicatat sebagai pelayanan unggulan (SE 7066/2026).`);
  if (k.jenis_rs === 'KHUSUS' && !k.layanan_unggulan.length) out.push('Isi pelayanan unggulan yang menggantikan kekhususan RS.');
  if (k.penyelenggara === 'MASYARAKAT' && !k.penanaman_modal) out.push('Pilih jenis penanaman modal (PMDN/PMA) untuk RS yang diselenggarakan masyarakat (Permenkes 6/2026 Ps. 2 & 10).');
  if (k.penyelenggara !== 'MASYARAKAT' && k.penanaman_modal) out.push('Penanaman modal hanya berlaku untuk RS yang diselenggarakan masyarakat.');
  if (k.rs_pendidikan && !k.jenis_rs_pendidikan) out.push('Pilih jenis RS pendidikan (utama/afiliasi/satelit).');
  const aktif = kompetensi.filter((x) => Number(x.aktif) === 1 && (!x.berlaku_sampai || String(x.berlaku_sampai).slice(0, 10) >= hariIni));
  if (!aktif.length) out.push('Belum ada kemampuan pelayanan (Dasar/Madya/Utama/Paripurna) per kelompok pelayanan yang berlaku di master Kompetensi Layanan (Permenkes 6/2026 Ps. 12).');
  if (k.penanaman_modal === 'PMDN' && aktif.length && aktif.length < 2) out.push('RS PMDN menyelenggarakan paling sedikit 2 pelayanan klasifikasi dasar (Permenkes 6/2026 Ps. 10 ayat 1).');
  if (k.penanaman_modal === 'PMA' && !aktif.some((x) => x.tingkat === 'PARIPURNA')) out.push('RS PMA wajib memiliki pelayanan klasifikasi paripurna (Permenkes 6/2026 Ps. 10 ayat 2).');
  const turunan = kodeTarifTurunan(k);
  if (turunan && kodeTarifIntegrasi && turunan !== kodeTarifIntegrasi) {
    out.push(`Kode tarif E-Klaim di Konsol Integrasi (${kodeTarifIntegrasi}) berbeda dengan klasifikasi (${turunan}). Klaim tetap memakai nilai Konsol Integrasi — samakan bila klasifikasi sudah benar.`);
  }
  return out;
}

/** Ringkasan kemampuan pelayanan dari master kompetensi_layanan (jumlah per tingkat & tertinggi). */
export function ringkasKompetensi(rows, hariIni = new Date().toISOString().slice(0, 10)) {
  const urut = ['DASAR', 'MADYA', 'UTAMA', 'PARIPURNA'];
  const aktif = rows.filter((x) => Number(x.aktif) === 1 && (!x.berlaku_sampai || String(x.berlaku_sampai).slice(0, 10) >= hariIni));
  const jumlah = Object.fromEntries(urut.map((t) => [t, aktif.filter((x) => x.tingkat === t).length]));
  const tertinggi = [...urut].reverse().find((t) => jumlah[t] > 0) ?? null;
  return { jumlah, tertinggi, kelompok_berlaku: aktif.length };
}
