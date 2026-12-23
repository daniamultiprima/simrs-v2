/**
 * TEMPLATE FORMULIR ASESMEN BAWAAN.
 *
 * Format skema (lihat docs/FORM-DINAMIS.md untuk penjelasan lengkap):
 *   skema.sections[]: { id, title, description?, columns? (1|2|3), score?, fields[] }
 *   field: { key, label, type, required?, span?, options?, unit?, min?, max?, placeholder?, showIf? }
 *   type : text | textarea | number | date | time | datetime | select | radio | checkbox | scale | toggle | info
 *   options: string[] atau { value, label, score? }[]
 *   score (section): { label, ranges: [{ min, max, label, tone: 'success'|'warning'|'danger' }] }
 *      → total skor dihitung otomatis dari opsi yang dipilih (mis. skrining gizi, risiko jatuh).
 *   showIf: { field, equals | in | notEmpty } → field hanya tampil jika kondisi terpenuhi.
 *
 * Rumah sakit dapat menambah/mengubah template dari menu Pengaturan → Formulir.
 */

import { FORM_TEMPLATES_KLINIS } from './form-templates-klinis.js';
import { FORM_TEMPLATES_STARKES } from './form-templates-starkes.js';

const yaTidak = ['Tidak', 'Ya'];

export const FORM_TEMPLATES = [
  // ---------------------------------------------------------------------------
  {
    kode: 'ASESMEN_AWAL_MEDIS',
    nama: 'Asesmen Awal Medis',
    kategori: 'ASESMEN_MEDIS',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'anamnesis',
          title: 'Anamnesis',
          columns: 2,
          fields: [
            { key: 'sumber', label: 'Sumber anamnesis', type: 'radio', options: ['Autoanamnesis', 'Alloanamnesis'] },
            { key: 'alloanamnesis_dari', label: 'Alloanamnesis dari (nama & hubungan)', type: 'text', required: true, showIf: { field: 'sumber', equals: 'Alloanamnesis' } },
            { key: 'keluhan_utama', label: 'Keluhan utama', type: 'textarea', required: true, span: 2 },
            { key: 'rps', label: 'Riwayat penyakit sekarang', type: 'textarea', span: 2 },
            { key: 'rpd', label: 'Riwayat penyakit dahulu', type: 'checkbox', span: 2, options: ['Hipertensi', 'Diabetes', 'Jantung', 'Asma', 'Stroke', 'TB', 'Ginjal', 'Lainnya'] },
            { key: 'rpd_lain', label: 'Riwayat penyakit lain', type: 'text', span: 2, showIf: { field: 'rpd', in: ['Lainnya'] } },
            { key: 'riwayat_obat', label: 'Riwayat pengobatan', type: 'textarea' },
            { key: 'riwayat_keluarga', label: 'Riwayat penyakit keluarga', type: 'textarea' },
            { key: 'alergi', label: 'Riwayat alergi', type: 'radio', options: ['Tidak ada', 'Obat', 'Makanan', 'Lainnya'] },
            { key: 'alergi_detail', label: 'Sebutkan alergi', type: 'text', required: true, showIf: { field: 'alergi', in: ['Obat', 'Makanan', 'Lainnya'] } },
          ],
        },
        {
          id: 'pemeriksaan_fisik',
          title: 'Pemeriksaan Fisik',
          description: 'Tanda vital diisi pada tab TTV.',
          columns: 2,
          fields: [
            { key: 'keadaan_umum', label: 'Keadaan umum', type: 'radio', options: ['Baik', 'Sedang', 'Lemah', 'Buruk'] },
            { key: 'kesadaran', label: 'Kesadaran', type: 'select', options: ['Compos mentis', 'Apatis', 'Somnolen', 'Sopor', 'Koma'] },
            { key: 'kepala_leher', label: 'Kepala & leher', type: 'text', placeholder: 'Dalam batas normal' },
            { key: 'thorax', label: 'Thorax (jantung & paru)', type: 'text', placeholder: 'Dalam batas normal' },
            { key: 'abdomen', label: 'Abdomen', type: 'text', placeholder: 'Dalam batas normal' },
            { key: 'ekstremitas', label: 'Ekstremitas', type: 'text', placeholder: 'Dalam batas normal' },
            { key: 'status_lokalis', label: 'Status lokalis', type: 'textarea', span: 2 },
          ],
        },
        {
          id: 'rencana',
          title: 'Kesimpulan & Rencana',
          columns: 1,
          fields: [
            { key: 'diagnosa_kerja', label: 'Diagnosis kerja', type: 'textarea', required: true, placeholder: 'Diagnosis ICD-10 diinput di tab Diagnosis' },
            { key: 'diagnosa_banding', label: 'Diagnosis banding', type: 'textarea' },
            { key: 'rencana_terapi', label: 'Rencana terapi / tatalaksana', type: 'textarea' },
            { key: 'edukasi', label: 'Edukasi', type: 'checkbox', options: ['Diagnosis', 'Rencana terapi', 'Obat', 'Diet', 'Tanda bahaya', 'Kontrol ulang'] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'ASESMEN_AWAL_KEPERAWATAN',
    nama: 'Asesmen Awal Keperawatan',
    kategori: 'ASESMEN_KEPERAWATAN',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'psikososial',
          title: 'Psikososial, Spiritual & Ekonomi',
          columns: 2,
          fields: [
            { key: 'status_psikologis', label: 'Status psikologis', type: 'checkbox', options: ['Tenang', 'Cemas', 'Takut', 'Marah', 'Sedih', 'Kecenderungan bunuh diri'] },
            { key: 'tinggal_bersama', label: 'Tinggal bersama', type: 'select', options: ['Keluarga', 'Sendiri', 'Panti', 'Lainnya'] },
            { key: 'hambatan_bahasa', label: 'Hambatan bahasa/komunikasi', type: 'radio', options: yaTidak },
            { key: 'butuh_penerjemah', label: 'Perlu penerjemah', type: 'radio', options: yaTidak },
            { key: 'kebutuhan_spiritual', label: 'Kebutuhan spiritual', type: 'text' },
            { key: 'kendala_biaya', label: 'Kendala ekonomi / biaya pengobatan', type: 'radio', options: yaTidak },
          ],
        },
        {
          id: 'fungsional',
          title: 'Status Fungsional & Kebutuhan Edukasi',
          columns: 2,
          fields: [
            { key: 'status_fungsional', label: 'Aktivitas sehari-hari (ADL)', type: 'radio', options: ['Mandiri', 'Perlu bantuan sebagian', 'Ketergantungan total'] },
            { key: 'alat_bantu', label: 'Alat bantu', type: 'select', options: ['Tidak ada', 'Tongkat', 'Kruk', 'Walker', 'Kursi roda', 'Lainnya'] },
            { key: 'kebutuhan_edukasi', label: 'Kebutuhan edukasi', type: 'checkbox', span: 2, options: ['Penyakit', 'Obat', 'Diet / nutrisi', 'Nyeri', 'Rehabilitasi', 'Pencegahan infeksi', 'Perawatan di rumah'] },
          ],
        },
        {
          id: 'risiko_jatuh',
          title: 'Risiko Jatuh (Get Up & Go — rawat jalan)',
          description: 'IGD / rawat inap: lanjutkan dengan formulir Morse (dewasa) atau Humpty Dumpty (anak).',
          columns: 1,
          score: {
            label: 'Risiko jatuh',
            ranges: [
              { min: 0, max: 0, label: 'Tidak berisiko', tone: 'success' },
              { min: 1, max: 1, label: 'Risiko rendah', tone: 'warning' },
              { min: 2, max: 2, label: 'Risiko tinggi', tone: 'danger' },
            ],
          },
          fields: [
            { key: 'gug_a', label: 'Cara berjalan tidak seimbang / sempoyongan / memakai alat bantu?', type: 'radio', options: [{ value: 'Tidak', label: 'Tidak', score: 0 }, { value: 'Ya', label: 'Ya', score: 1 }] },
            { key: 'gug_b', label: 'Menopang saat akan duduk (memegang kursi/meja)?', type: 'radio', options: [{ value: 'Tidak', label: 'Tidak', score: 0 }, { value: 'Ya', label: 'Ya', score: 1 }] },
          ],
        },
        {
          id: 'nyeri',
          title: 'Asesmen Nyeri',
          columns: 2,
          fields: [
            { key: 'ada_nyeri', label: 'Ada nyeri', type: 'radio', options: yaTidak },
            { key: 'skala_nyeri', label: 'Skala nyeri (NRS)', type: 'scale', min: 0, max: 10, required: true, showIf: { field: 'ada_nyeri', equals: 'Ya' } },
            { key: 'lokasi_nyeri', label: 'Lokasi', type: 'text', showIf: { field: 'ada_nyeri', equals: 'Ya' } },
            { key: 'karakter_nyeri', label: 'Karakter', type: 'select', options: ['Tajam', 'Tumpul', 'Terbakar', 'Berdenyut', 'Tertusuk'], showIf: { field: 'ada_nyeri', equals: 'Ya' } },
          ],
        },
        {
          id: 'masalah',
          title: 'Masalah & Rencana Keperawatan',
          columns: 1,
          fields: [
            { key: 'diagnosa_keperawatan', label: 'Diagnosis keperawatan (SDKI)', type: 'checkbox', options: ['Nyeri akut', 'Hipertermia', 'Risiko jatuh', 'Pola napas tidak efektif', 'Risiko infeksi', 'Ansietas', 'Defisit nutrisi', 'Intoleransi aktivitas'] },
            { key: 'rencana', label: 'Rencana / intervensi', type: 'textarea' },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'SKRINING_GIZI_MST',
    nama: 'Skrining Gizi (MST)',
    kategori: 'GIZI',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'mst',
          title: 'Malnutrition Screening Tool (MST)',
          columns: 1,
          score: {
            label: 'Skor MST',
            ranges: [
              { min: 0, max: 1, label: 'Tidak berisiko malnutrisi', tone: 'success' },
              { min: 2, max: 5, label: 'Berisiko malnutrisi — rujuk ahli gizi', tone: 'danger' },
            ],
          },
          fields: [
            {
              key: 'penurunan_bb',
              label: 'Apakah ada penurunan berat badan tanpa disengaja dalam 6 bulan terakhir?',
              type: 'radio',
              options: [
                { value: 'tidak', label: 'Tidak', score: 0 },
                { value: 'tidak_yakin', label: 'Tidak yakin', score: 2 },
                { value: '1-5', label: 'Ya, 1–5 kg', score: 1 },
                { value: '6-10', label: 'Ya, 6–10 kg', score: 2 },
                { value: '11-15', label: 'Ya, 11–15 kg', score: 3 },
                { value: '>15', label: 'Ya, > 15 kg', score: 4 },
              ],
            },
            {
              key: 'nafsu_makan',
              label: 'Apakah asupan makan berkurang karena nafsu makan menurun?',
              type: 'radio',
              options: [{ value: 'tidak', label: 'Tidak', score: 0 }, { value: 'ya', label: 'Ya', score: 1 }],
            },
            { key: 'kondisi_khusus', label: 'Kondisi khusus', type: 'checkbox', options: ['DM', 'Ginjal', 'Hati', 'Jantung', 'Kanker', 'Geriatri', 'Imunitas menurun'] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // NRS-2002 — Kondrup J dkk. Clin Nutr 2003;22(3):321-36 (rekomendasi ESPEN untuk pasien
  // dewasa rawat inap). Skor = status gizi (0–3) + keparahan penyakit (0–3) + usia ≥ 70 (1).
  // Pilih SATU kategori tertinggi yang sesuai pada tiap komponen.
  {
    kode: 'SKRINING_GIZI_NRS2002',
    nama: 'Skrining Gizi Dewasa Rawat Inap (NRS-2002)',
    kategori: 'GIZI',
    berlaku_untuk: ['RI'],
    skema: {
      sections: [
        {
          id: 'nrs_awal',
          title: 'Skrining awal (pre-screening)',
          description: 'Bila SEMUA jawaban "Tidak" → skrining ulang tiap minggu. Bila ada "Ya" → lanjutkan skrining akhir di bawah.',
          columns: 2,
          fields: [
            { key: 'imt_kurang', label: 'IMT < 20,5 kg/m²?', type: 'radio', options: yaTidak },
            { key: 'bb_turun_3bln', label: 'Berat badan turun dalam 3 bulan terakhir?', type: 'radio', options: yaTidak },
            { key: 'asupan_turun_1mg', label: 'Asupan makan berkurang dalam 1 minggu terakhir?', type: 'radio', options: yaTidak },
            { key: 'sakit_berat', label: 'Sakit berat (mis. dirawat intensif)?', type: 'radio', options: yaTidak },
          ],
        },
        {
          id: 'nrs2002',
          title: 'Skrining akhir NRS-2002',
          columns: 1,
          score: {
            label: 'Skor NRS-2002',
            ranges: [
              { min: 0, max: 2, label: 'Tidak berisiko — skrining ulang tiap minggu', tone: 'success' },
              { min: 3, max: 7, label: 'Berisiko malnutrisi — susun rencana asuhan gizi', tone: 'danger' },
            ],
          },
          fields: [
            {
              key: 'status_gizi',
              label: 'Gangguan status gizi',
              type: 'radio',
              required: true,
              options: [
                { value: '0', label: 'Tidak ada (0) — status gizi normal', score: 0 },
                { value: '1', label: 'Ringan (1) — BB turun > 5 % dalam 3 bulan, atau asupan 50–75 % kebutuhan pada minggu terakhir', score: 1 },
                { value: '2', label: 'Sedang (2) — BB turun > 5 % dalam 2 bulan, atau IMT 18,5–20,5 + kondisi umum lemah, atau asupan 25–60 % kebutuhan', score: 2 },
                { value: '3', label: 'Berat (3) — BB turun > 5 % dalam 1 bulan (> 15 % dalam 3 bulan), atau IMT < 18,5 + kondisi umum lemah, atau asupan 0–25 % kebutuhan', score: 3 },
              ],
            },
            {
              key: 'keparahan_penyakit',
              label: 'Keparahan penyakit (peningkatan kebutuhan gizi)',
              type: 'radio',
              required: true,
              options: [
                { value: '0', label: 'Tidak ada (0) — kebutuhan gizi normal', score: 0 },
                { value: '1', label: 'Ringan (1) — fraktur panggul, penyakit kronis dengan komplikasi akut: sirosis, PPOK, hemodialisis kronis, diabetes, kanker', score: 1 },
                { value: '2', label: 'Sedang (2) — bedah mayor abdomen, stroke, pneumonia berat, keganasan hematologi', score: 2 },
                { value: '3', label: 'Berat (3) — cedera kepala, transplantasi sumsum tulang, pasien intensif (APACHE II > 10)', score: 3 },
              ],
            },
            { key: 'usia_70', label: 'Usia ≥ 70 tahun', type: 'radio', required: true, options: [{ value: 'tidak', label: 'Tidak', score: 0 }, { value: 'ya', label: 'Ya (+1)', score: 1 }] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // STRONGkids — Hulst JM dkk. Clin Nutr 2010;29(1):106-11. Anak usia 1 bulan – 18 tahun.
  // 0 = risiko rendah · 1–3 = sedang · 4–5 = tinggi.
  {
    kode: 'SKRINING_GIZI_STRONGKIDS',
    nama: 'Skrining Gizi Anak (STRONGkids)',
    kategori: 'GIZI',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'strongkids',
          title: 'STRONGkids (anak 1 bulan – 18 tahun)',
          columns: 1,
          score: {
            label: 'Skor STRONGkids',
            ranges: [
              { min: 0, max: 0, label: 'Risiko rendah — skrining ulang tiap minggu', tone: 'success' },
              { min: 1, max: 3, label: 'Risiko sedang — pantau BB 2×/minggu, evaluasi ulang 1 minggu', tone: 'warning' },
              { min: 4, max: 5, label: 'Risiko tinggi — konsultasi dokter & ahli gizi', tone: 'danger' },
            ],
          },
          fields: [
            {
              key: 'klinis_subjektif',
              label: 'Penilaian klinis subjektif: anak tampak kurus/gizi kurang (lemak subkutan dan/atau massa otot berkurang, wajah cekung)?',
              type: 'radio',
              required: true,
              options: [{ value: 'tidak', label: 'Tidak', score: 0 }, { value: 'ya', label: 'Ya (1)', score: 1 }],
            },
            {
              key: 'penyakit_risiko_tinggi',
              label: 'Ada penyakit dasar berisiko malnutrisi (mis. kanker, penyakit jantung/hati/ginjal kronis, luka bakar, IBD, cystic fibrosis, prematuritas, trauma, retardasi mental) atau rencana operasi besar?',
              type: 'radio',
              required: true,
              options: [{ value: 'tidak', label: 'Tidak', score: 0 }, { value: 'ya', label: 'Ya (2)', score: 2 }],
            },
            {
              key: 'asupan_kehilangan',
              label: 'Asupan & kehilangan: diare ≥ 5×/hari dan/atau muntah > 3×/hari beberapa hari terakhir; asupan berkurang sebelum masuk; sudah ada intervensi gizi; atau tidak dapat makan cukup karena nyeri?',
              type: 'radio',
              required: true,
              options: [{ value: 'tidak', label: 'Tidak', score: 0 }, { value: 'ya', label: 'Ya (1)', score: 1 }],
            },
            {
              key: 'penurunan_bb',
              label: 'Berat badan turun atau tidak naik (bayi < 1 tahun) dalam beberapa minggu/bulan terakhir?',
              type: 'radio',
              required: true,
              options: [{ value: 'tidak', label: 'Tidak', score: 0 }, { value: 'ya', label: 'Ya (1)', score: 1 }],
            },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'RENCANA_PULANG',
    nama: 'Perencanaan Pulang (Discharge Planning)',
    kategori: 'EDUKASI',
    berlaku_untuk: ['RI'],
    skema: {
      sections: [
        {
          id: 'kriteria',
          title: 'Kriteria Pasien',
          columns: 2,
          fields: [
            { key: 'umur_65', label: 'Usia ≥ 65 tahun', type: 'radio', options: yaTidak },
            { key: 'keterbatasan_mobilitas', label: 'Keterbatasan mobilitas', type: 'radio', options: yaTidak },
            { key: 'perawatan_lanjutan', label: 'Perlu perawatan/pengobatan lanjutan', type: 'radio', options: yaTidak },
            { key: 'bantuan_adl', label: 'Butuh bantuan aktivitas sehari-hari', type: 'radio', options: yaTidak },
          ],
        },
        {
          id: 'rencana',
          title: 'Rencana Saat Pulang',
          columns: 2,
          fields: [
            { key: 'estimasi_pulang', label: 'Estimasi tanggal pulang', type: 'date' },
            { key: 'transportasi', label: 'Transportasi pulang', type: 'select', options: ['Kendaraan pribadi', 'Ambulans', 'Kendaraan umum'] },
            { key: 'edukasi', label: 'Edukasi yang diberikan', type: 'checkbox', span: 2, options: ['Obat', 'Diet', 'Perawatan luka', 'Aktivitas', 'Tanda bahaya', 'Jadwal kontrol'] },
            { key: 'catatan', label: 'Catatan', type: 'textarea', span: 2 },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'RESUME_MEDIS',
    nama: 'Resume Medis / Ringkasan Pulang',
    kategori: 'ASESMEN_MEDIS',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'ringkasan',
          title: 'Ringkasan Perawatan',
          description: 'Diagnosis, tindakan, hasil penunjang & obat ditarik otomatis saat dicetak.',
          columns: 1,
          fields: [
            { key: 'indikasi_rawat', label: 'Indikasi dirawat / alasan kunjungan', type: 'textarea', required: true },
            { key: 'ringkasan_riwayat', label: 'Ringkasan riwayat penyakit & pemeriksaan fisik', type: 'textarea' },
            { key: 'perjalanan_penyakit', label: 'Perjalanan penyakit selama dirawat', type: 'textarea' },
            { key: 'kondisi_pulang', label: 'Kondisi saat pulang', type: 'textarea', required: true },
            { key: 'instruksi_pulang', label: 'Instruksi tindak lanjut & edukasi pulang', type: 'textarea', required: true, placeholder: 'Obat pulang, diet, aktivitas, tanda bahaya, kapan kembali' },
            { key: 'tanggal_kontrol', label: 'Tanggal kontrol', type: 'date', help: 'Tanggal kontrol pada dialog Pulangkan juga tercatat di kunjungan.' },
          ],
        },
      ],
    },
  },
  // Template klinis tambahan (risiko jatuh, Braden, FLACC, PEWS, MEOWS, ICU, PRMRJ, SBAR, TB, kebidanan).
  ...FORM_TEMPLATES_KLINIS,
  // Template STARKES 2024 (pra-anestesi/sedasi, catatan anestesi, edukasi terintegrasi, DNR, transfusi).
  ...FORM_TEMPLATES_STARKES,
];
