/**
 * LOGIKA PELINDUNGAN DATA PRIBADI — fungsi murni (diuji tanpa DB) + akses data.
 *
 * Dasar: UU 27/2022 (PDP) & PP 33/2026 (berlaku 16-01-2027, Ps. 225):
 *  - Layanan hak subjek data (akses, salinan, pemutakhiran/koreksi, penarikan persetujuan,
 *    pembatasan) paling lambat 3×24 jam sejak permintaan DITERIMA & DIVERIFIKASI. Untuk jenis
 *    lain (penghapusan, keberatan) SIMRS memakai SLA yang sama sebagai bawaan (dapat diubah DPO).
 *  - Notifikasi kegagalan pelindungan data ≤ 3×24 jam sejak kegagalan DIPASTIKAN (UU PDP Ps. 46).
 *  - Penghapusan data RM dibatasi retensi Permenkes 24/2022 Ps. 39 (≥ 25 tahun sejak kunjungan
 *    terakhir) — permintaan hapus sebelum masa itu hanya dapat dipenuhi untuk data NON-RM
 *    (preferensi kontak/pemasaran, sesi portal), sisanya ditolak dengan dasar hukum.
 */
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict } from '../../core/errors.js';
import { cekTelepon } from '../../core/standar/index.js';
import { formatDate, formatDateTime, hitungUmur } from '../../utils/date.js';
import { SETTING_SCHEMAS, SETTING_PERMISSION, getSetting, invalidateSettingsCache } from '../pengaturan/pengaturan.routes.js';
import { hitungTahap, getAturan } from '../retensi-rm/retensi.service.js';

// =============================================================================
// Konstanta & label
// =============================================================================
export const JENIS_PERMINTAAN = ['AKSES', 'SALINAN_RM', 'KOREKSI', 'PENGHAPUSAN', 'KEBERATAN', 'PENARIKAN_PERSETUJUAN', 'PEMBATASAN'];
export const LABEL_JENIS = {
  AKSES: 'Akses / informasi pemrosesan data',
  SALINAN_RM: 'Salinan rekam medis',
  KOREKSI: 'Koreksi / pemutakhiran data',
  PENGHAPUSAN: 'Penghapusan data',
  KEBERATAN: 'Keberatan atas pemrosesan',
  PENARIKAN_PERSETUJUAN: 'Penarikan persetujuan',
  PEMBATASAN: 'Penundaan / pembatasan pemrosesan',
};
export const STATUS_AKHIR = ['SELESAI', 'DITOLAK', 'DIBATALKAN'];
export const TRANSISI_PERMINTAAN = {
  BARU: ['DIVERIFIKASI', 'MENUNGGU_PEMOHON', 'DITOLAK', 'DIBATALKAN'],
  DIVERIFIKASI: ['DIPROSES', 'MENUNGGU_PEMOHON', 'SELESAI', 'DITOLAK', 'DIBATALKAN'],
  DIPROSES: ['MENUNGGU_PEMOHON', 'SELESAI', 'DITOLAK', 'DIBATALKAN'],
  MENUNGGU_PEMOHON: ['DIVERIFIKASI', 'DIPROSES', 'DITOLAK', 'DIBATALKAN'],
  SELESAI: [],
  DITOLAK: [],
  DIBATALKAN: [],
};
export function assertTransisi(dari, ke) {
  if (!(TRANSISI_PERMINTAAN[dari] ?? []).includes(ke)) throw Conflict(`Status permintaan ${dari} tidak dapat diubah ke ${ke}`);
}

/**
 * Otorisasi yang sah per hubungan pemohon (Permenkes 24/2022 Ps. 33–34: pembukaan isi RM
 * dengan persetujuan pasien/keluarga yang berhak, atau atas perintah/permintaan aparat & pengadilan).
 */
export const OTORISASI_SAH = {
  DIRI_SENDIRI: ['TIDAK_PERLU'],
  ORANG_TUA_WALI: ['SURAT_KUASA', 'DOKUMEN_AHLI_WARIS', 'PERSETUJUAN_UMUM'],
  SUAMI_ISTRI: ['SURAT_KUASA', 'PERSETUJUAN_UMUM'],
  ANAK: ['SURAT_KUASA', 'PERSETUJUAN_UMUM'],
  AHLI_WARIS: ['DOKUMEN_AHLI_WARIS'],
  KUASA: ['SURAT_KUASA'],
  PENJAMIN: ['PERSETUJUAN_PASIEN_PENJAMIN', 'PERSETUJUAN_UMUM'],
  PENEGAK_HUKUM: ['PERMINTAAN_RESMI_APH', 'PENETAPAN_PENGADILAN'],
  PENGADILAN: ['PENETAPAN_PENGADILAN'],
  LAINNYA: ['SURAT_KUASA', 'PENETAPAN_PENGADILAN'],
};

/**
 * Validasi otorisasi saat verifikasi. Orang tua/wali pasien ANAK (< 18 th) cukup verifikasi
 * hubungan (KK/akta) → 'TIDAK_PERLU' diterima.
 * @returns {string|null} pesan galat
 */
export function cekOtorisasi({ hubungan, otorisasi, umurPasien = null }) {
  if (hubungan === 'ORANG_TUA_WALI' && umurPasien !== null && umurPasien < 18 && otorisasi === 'TIDAK_PERLU') return null;
  const sah = OTORISASI_SAH[hubungan] ?? [];
  if (!otorisasi) return 'Pilih dasar otorisasi pemohon';
  if (!sah.includes(otorisasi)) return `Otorisasi ${otorisasi} tidak sah untuk pemohon ${hubungan} (sah: ${sah.join(', ')})`;
  return null;
}

// =============================================================================
// SLA & eskalasi
// =============================================================================
const keDate = (v) => (v instanceof Date ? v : new Date(String(v).replace(' ', 'T')));

/** Tambah N jam ke waktu (string DATETIME/Date) → string DATETIME zona RS. */
export function tambahJam(waktu, jam) {
  return formatDateTime(new Date(keDate(waktu).getTime() + Number(jam) * 3_600_000));
}

/**
 * Status tenggat sebuah tiket.
 *  - Belum diverifikasi: tenggat verifikasi (jam_verifikasi sejak diterima).
 *  - Sudah diverifikasi: tenggat layanan (sla_jam sejak terverifikasi).
 * level 0 aman · 1 mendekati (≥ ambangPersen dari jendela terpakai) · 2 lewat tenggat.
 * @returns {null | { tahap:'VERIFIKASI'|'LAYANAN', tenggat:string, sisa_menit:number, level:0|1|2 }}
 */
export function statusSla(row, now = new Date(), ambangPersen = 67) {
  if (STATUS_AKHIR.includes(row.status)) return null;
  const terverifikasi = Boolean(row.terverifikasi_at && row.tenggat_at);
  const mulai = keDate(terverifikasi ? row.terverifikasi_at : row.diterima_at);
  const tenggat = keDate(terverifikasi ? row.tenggat_at : row.tenggat_verifikasi_at);
  const jendela = Math.max(1, tenggat.getTime() - mulai.getTime());
  const sisa = tenggat.getTime() - now.getTime();
  const terpakai = ((now.getTime() - mulai.getTime()) / jendela) * 100;
  const level = sisa <= 0 ? 2 : terpakai >= ambangPersen ? 1 : 0;
  return { tahap: terverifikasi ? 'LAYANAN' : 'VERIFIKASI', tenggat: formatDateTime(tenggat), sisa_menit: Math.floor(sisa / 60_000), level };
}

// =============================================================================
// DPIA — matriks risiko 5×5
// =============================================================================
/** Skor = kemungkinan × dampak (1–25) → tingkat. */
export function tingkatRisiko(skor) {
  if (skor >= 16) return 'SANGAT_TINGGI';
  if (skor >= 10) return 'TINGGI';
  if (skor >= 5) return 'SEDANG';
  return 'RENDAH';
}
/** Skor residu tertinggi dari daftar risiko (residu kosong → risiko bawaan). */
export function evaluasiDpia(risiko = []) {
  if (!risiko.length) return { skor_tertinggi: null, tingkat: null };
  const skor = Math.max(...risiko.map((r) => (r.kemungkinan_residu ?? r.kemungkinan) * (r.dampak_residu ?? r.dampak)));
  return { skor_tertinggi: skor, tingkat: tingkatRisiko(skor) };
}
/** Pemicu yang mewajibkan DPIA (PP 33/2026: skala besar, data spesifik, teknologi baru/AI, ...). */
export const PEMICU_DPIA = {
  SKALA_BESAR: 'Pemrosesan berskala besar',
  DATA_SPESIFIK: 'Data pribadi spesifik (kesehatan, biometrik, genetika, anak, keuangan)',
  TEKNOLOGI_BARU: 'Teknologi baru (AI/machine learning, IoT, cloud baru)',
  PEMANTAUAN_SISTEMATIS: 'Pemantauan sistematis (CCTV, pelacakan lokasi)',
  PENCOCOKAN_DATA: 'Pencocokan / penggabungan data antar-sumber',
  KEPUTUSAN_OTOMATIS: 'Pengambilan keputusan otomatis / profiling',
  TRANSFER_LUAR_NEGERI: 'Transfer data ke luar wilayah Indonesia',
};

// =============================================================================
// Retensi vs permintaan penghapusan
// =============================================================================
/**
 * @param {{ terakhir:string|null, aturan:object, pelestarian:object|null, hariIni?:string }} p
 * @returns {{ boleh_hapus_rm:boolean, tanggal_boleh:string|null, alasan:string }}
 */
export function cekRetensiPenghapusan({ terakhir, aturan, pelestarian, hariIni = formatDate() }) {
  if (!terakhir) return { boleh_hapus_rm: true, tanggal_boleh: null, alasan: 'Tidak ada kunjungan tercatat — tidak ada data rekam medis yang wajib disimpan.' };
  if (pelestarian && (!pelestarian.sampai || pelestarian.sampai >= hariIni)) {
    return { boleh_hapus_rm: false, tanggal_boleh: null, alasan: `Rekam medis dilestarikan (${pelestarian.alasan}) — tidak dapat dihapus.` };
  }
  const t = hitungTahap(terakhir, aturan, hariIni);
  if (t.tahap === 'JATUH_TEMPO') return { boleh_hapus_rm: true, tanggal_boleh: t.tanggal_musnah, alasan: 'Masa retensi telah lewat — penghapusan RM dilakukan melalui usulan pemusnahan (menu Retensi & Pemusnahan RM).' };
  return {
    boleh_hapus_rm: false,
    tanggal_boleh: t.tanggal_musnah,
    alasan: `Rekam medis wajib disimpan sampai ${t.tanggal_musnah} (${aturan.masa_aktif_tahun + aturan.masa_inaktif_tahun} tahun sejak kunjungan terakhir ${String(terakhir).slice(0, 10)}; Permenkes 24/2022 Ps. 39). Data non-RM (preferensi kontak, sesi portal) dapat dihapus.`,
  };
}

export async function retensiPasien(pasienId) {
  const [k, pel, aturan] = await Promise.all([
    queryOne("SELECT DATE_FORMAT(MAX(waktu_daftar), '%Y-%m-%d') AS terakhir FROM kunjungan WHERE pasien_id = ? AND status <> 'BATAL'", [pasienId]),
    queryOne("SELECT alasan, DATE_FORMAT(sampai, '%Y-%m-%d') AS sampai FROM rm_pelestarian WHERE pasien_id = ?", [pasienId]),
    getAturan('ELEKTRONIK'),
  ]);
  return { kunjungan_terakhir: k?.terakhir ?? null, ...cekRetensiPenghapusan({ terakhir: k?.terakhir ?? null, aturan, pelestarian: pel }) };
}

/** Insiden: tenggat notifikasi 3×24 jam sejak kegagalan dipastikan. */
export const JAM_NOTIFIKASI_INSIDEN = 72;

// =============================================================================
// Pengaturan grup `pdp` (didaftarkan ke SETTING_SCHEMAS → PUT /pengaturan/pdp, 3-way merge)
// =============================================================================
const jamSla = (bawaan = 72) => z.coerce.number().int().min(1).max(720).default(bawaan);
export const SKEMA_PENGATURAN_PDP = z.object({
  dpo_nama: z.string().trim().max(150).default(''),
  dpo_jabatan: z.string().trim().max(150).default('Pejabat Pelindungan Data Pribadi'),
  dpo_email: z.string().trim().max(150).default(''),
  // Standar telepon (E.164). '' = belum diisi. Nilai lama yang tidak valid jatuh ke '' saat dibaca
  // (parseFieldByField di pengaturan.routes) — admin cukup mengisi ulang.
  dpo_telepon: z
    .string()
    .trim()
    .max(40)
    .superRefine((v, ctx) => {
      if (!v) return;
      const h = cekTelepon(v);
      if (!h.ok) ctx.addIssue({ code: 'custom', message: h.pesan });
    })
    .transform((v) => (v ? cekTelepon(v).e164 : ''))
    .default(''),
  dpo_alamat: z.string().trim().max(255).default(''),
  kebijakan_privasi: z.string().max(8000).default(''),
  kebijakan_versi: z.string().trim().max(40).default(''),
  sla_jam: z
    .object({
      AKSES: jamSla(), SALINAN_RM: jamSla(), KOREKSI: jamSla(), PENGHAPUSAN: jamSla(), KEBERATAN: jamSla(), PENARIKAN_PERSETUJUAN: jamSla(), PEMBATASAN: jamSla(),
    })
    .default({ AKSES: 72, SALINAN_RM: 72, KOREKSI: 72, PENGHAPUSAN: 72, KEBERATAN: 72, PENARIKAN_PERSETUJUAN: 72, PEMBATASAN: 72 }),
  jam_verifikasi: z.coerce.number().int().min(1).max(168).default(24),
  ambang_eskalasi_persen: z.coerce.number().int().min(10).max(95).default(67),
  biaya_salinan_aktif: z.boolean().default(false),
  biaya_salinan_per_dokumen: z.coerce.number().min(0).max(10_000_000).default(0),
  biaya_salinan_maks: z.coerce.number().min(0).max(100_000_000).default(0),
  lembaga_nama: z.string().trim().max(150).default('Lembaga Pelindungan Data Pribadi'),
  lembaga_kontak: z.string().trim().max(255).default(''),
});
SETTING_SCHEMAS.pdp = SKEMA_PENGATURAN_PDP;
SETTING_PERMISSION.pdp = 'pdp.kelola';
invalidateSettingsCache();

export const pengaturanPdp = async () => (await getSetting('pdp')) ?? SKEMA_PENGATURAN_PDP.parse({});

/** Biaya salinan: per dokumen, dibatasi maksimum (0 = tanpa batas). Rupiah bulat. */
export function hitungBiayaSalinan(jumlahDokumen, cfg) {
  if (!cfg.biaya_salinan_aktif) return 0;
  const total = Math.round(Number(jumlahDokumen) * Number(cfg.biaya_salinan_per_dokumen));
  return cfg.biaya_salinan_maks > 0 ? Math.min(total, Math.round(cfg.biaya_salinan_maks)) : total;
}

/** Umur pasien (tahun) atau null. */
export async function umurPasien(pasienId) {
  if (!pasienId) return null;
  const p = await queryOne("SELECT DATE_FORMAT(tanggal_lahir, '%Y-%m-%d') AS tl FROM pasien WHERE id = ?", [pasienId]);
  return p?.tl ? hitungUmur(p.tl).tahun : null;
}

/** Catat langkah tiket (linimasa). */
export const logPermintaan = (id, aksi, catatan, penggunaId, conn) =>
  query('INSERT INTO pdp_permintaan_log (permintaan_id, aksi, catatan, pengguna_id) VALUES (?, ?, ?, ?)', [id, aksi, catatan ? String(catatan).slice(0, 1000) : null, penggunaId ?? null], conn);

/**
 * Perbarui level eskalasi semua tiket terbuka (idempoten — hanya naik level).
 * @returns {Promise<Array<{id:number,no_tiket:string,level:number}>>} tiket yang naik level
 */
export async function jalankanEskalasi(now = new Date()) {
  const cfg = await pengaturanPdp();
  const rows = await query(
    `SELECT id, no_tiket, status, diterima_at, tenggat_verifikasi_at, terverifikasi_at, tenggat_at, eskalasi_level
       FROM pdp_permintaan WHERE status NOT IN ('SELESAI','DITOLAK','DIBATALKAN') LIMIT 2000`,
  );
  const naik = [];
  for (const r of rows) {
    const s = statusSla(r, now, cfg.ambang_eskalasi_persen);
    if (!s || s.level <= Number(r.eskalasi_level)) continue;
    const u = await query('UPDATE pdp_permintaan SET eskalasi_level = ?, eskalasi_at = NOW() WHERE id = ? AND eskalasi_level < ?', [s.level, r.id, s.level]);
    if (u.affectedRows) {
      await logPermintaan(r.id, s.level === 2 ? 'ESKALASI_LEWAT' : 'ESKALASI_MENDEKATI', `${s.tahap === 'VERIFIKASI' ? 'Verifikasi' : 'Layanan'} — tenggat ${s.tenggat}`, null);
      naik.push({ id: r.id, no_tiket: r.no_tiket, level: s.level });
    }
  }
  return naik;
}

/** Validasi kode integrasi terhadap Konsol Integrasi. */
export function assertKodeIntegrasi(kode, defs) {
  if (kode && !defs[kode]) throw BadRequest(`Kode integrasi "${kode}" tidak dikenal`);
}
