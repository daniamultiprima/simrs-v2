/**
 * ATURAN KIPI (Kejadian Ikutan Pasca Imunisasi) — fungsi murni, diuji di tests/imunisasi-jadwal.test.js.
 * Pencatatan & pelaporan KIPI: Permenkes 12/2017 Penyelenggaraan Imunisasi. Kriteria "serius" mengikuti
 * definisi umum KIPI serius (kematian, mengancam jiwa, rawat inap, kecacatan, kelainan kongenital,
 * klaster/keresahan masyarakat) — klasifikasi kausalitas tetap oleh Pokja/Komda/Komnas PP-KIPI.
 */
export const GEJALA_KIPI = {
  DEMAM: 'Demam',
  NYERI_LOKAL: 'Nyeri di tempat suntikan',
  BENGKAK_LOKAL: 'Bengkak di tempat suntikan',
  KEMERAHAN: 'Kemerahan di tempat suntikan',
  ABSES: 'Abses di tempat suntikan',
  LIMFADENITIS: 'Limfadenitis (pembesaran kelenjar getah bening)',
  MENANGIS_MENETAP: 'Menangis terus-menerus ≥ 3 jam',
  RUAM: 'Ruam / urtikaria',
  MUNTAH_DIARE: 'Muntah / diare',
  KEJANG: 'Kejang',
  HHE: 'Episode hipotonik-hiporesponsif (lemas, pucat, tidak responsif)',
  SINKOP: 'Sinkop (pingsan)',
  ANAFILAKSIS: 'Reaksi anafilaksis',
  LAINNYA: 'Lainnya',
};
export const KRITERIA_SERIUS = {
  MENINGGAL: 'Meninggal dunia',
  MENGANCAM_JIWA: 'Mengancam jiwa',
  RAWAT_INAP: 'Memerlukan rawat inap / memperpanjang rawat inap',
  CACAT: 'Kecacatan / gangguan fungsi menetap',
  KELAINAN_KONGENITAL: 'Kelainan kongenital (pajanan saat hamil)',
  KLASTER: 'Klaster / menimbulkan keresahan masyarakat',
};
/** Gejala yang menandakan KIPI kemungkinan serius → klasifikasi serius wajib dipertimbangkan. */
export const GEJALA_WASPADA = ['ANAFILAKSIS', 'KEJANG', 'HHE'];

/**
 * Aturan klasifikasi: ada kriteria serius → wajib SERIUS; outcome MENINGGAL → kriteria MENINGGAL & SERIUS.
 * @returns {string|null} pesan galat
 */
export function cekKlasifikasiKipi({ klasifikasi, kriteria_serius = [], outcome }) {
  const kr = kriteria_serius ?? [];
  if (kr.length && klasifikasi !== 'SERIUS') return 'Ada kriteria serius — klasifikasi harus SERIUS';
  if (klasifikasi === 'SERIUS' && !kr.length) return 'KIPI serius wajib memilih minimal satu kriteria serius';
  if (outcome === 'MENINGGAL' && !kr.includes('MENINGGAL')) return 'Outcome meninggal — centang kriteria "Meninggal dunia"';
  return null;
}

/** Ringkasan teks untuk kolom imunisasi.kipi (lama) — tetap tampil di daftar & ekspor ASIK. */
export function ringkasKipi(b) {
  const g = (b.gejala ?? []).map((k) => (k === 'LAINNYA' && b.gejala_lain ? b.gejala_lain : (GEJALA_KIPI[k] ?? k)));
  return `${b.klasifikasi === 'SERIUS' ? 'KIPI SERIUS' : 'KIPI non-serius'}: ${g.join(', ')}`.slice(0, 500);
}

