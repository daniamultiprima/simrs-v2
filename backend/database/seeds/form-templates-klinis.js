/**
 * TEMPLATE FORMULIR KLINIS TAMBAHAN (fase klinis lanjut).
 * Format skema sama dengan form-templates.js (lihat docs/FORM-DINAMIS.md).
 *
 * ⚠️ Skor & interpretasi mengikuti referensi klinis yang umum dipakai
 * (Morse, Humpty Dumpty, Braden, FLACC, PEWS, MEOWS). Komite Medik /
 * Keperawatan RS wajib meninjau & menyesuaikan dengan SPO RS.
 */

const o = (value, label, score) => ({ value, label, score });
const yaTidak = ['Tidak', 'Ya'];

export const FORM_TEMPLATES_KLINIS = [
  // ---------------------------------------------------------------------------
  {
    kode: 'RISIKO_JATUH_MORSE',
    nama: 'Risiko Jatuh — Morse Fall Scale (dewasa)',
    kategori: 'ASESMEN_KEPERAWATAN',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'morse',
          title: 'Morse Fall Scale',
          columns: 1,
          score: {
            label: 'Skor Morse',
            ranges: [
              { min: 0, max: 24, label: 'Risiko rendah', tone: 'success' },
              { min: 25, max: 44, label: 'Risiko sedang — pencegahan standar', tone: 'warning' },
              { min: 45, max: 125, label: 'Risiko tinggi — pencegahan risiko tinggi & pasang penanda', tone: 'danger' },
            ],
          },
          fields: [
            { key: 'riwayat_jatuh', label: 'Riwayat jatuh (3 bulan terakhir)', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 25)] },
            { key: 'diagnosis_sekunder', label: 'Diagnosis sekunder (> 1 diagnosis)', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 15)] },
            { key: 'alat_bantu', label: 'Alat bantu jalan', type: 'radio', required: true, options: [o('tidak', 'Tidak ada / tirah baring / dibantu perawat', 0), o('kruk', 'Kruk / tongkat / walker', 15), o('furnitur', 'Berpegangan pada furnitur', 30)] },
            { key: 'infus', label: 'Terpasang infus / heparin lock', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 20)] },
            { key: 'gaya_berjalan', label: 'Gaya berjalan', type: 'radio', required: true, options: [o('normal', 'Normal / tirah baring / kursi roda', 0), o('lemah', 'Lemah', 10), o('terganggu', 'Terganggu', 20)] },
            { key: 'status_mental', label: 'Status mental', type: 'radio', required: true, options: [o('sadar', 'Sadar akan kemampuan diri', 0), o('lupa', 'Lupa / tidak menyadari keterbatasan', 15)] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'RISIKO_JATUH_HUMPTY',
    nama: 'Risiko Jatuh — Humpty Dumpty (anak)',
    kategori: 'ASESMEN_KEPERAWATAN',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'humpty',
          title: 'Humpty Dumpty Fall Scale',
          columns: 1,
          score: {
            label: 'Skor Humpty Dumpty',
            ranges: [
              { min: 7, max: 11, label: 'Risiko rendah', tone: 'warning' },
              { min: 12, max: 23, label: 'Risiko tinggi — pencegahan risiko tinggi', tone: 'danger' },
            ],
          },
          fields: [
            { key: 'umur', label: 'Umur', type: 'radio', required: true, options: [o('<3', '< 3 tahun', 4), o('3-7', '3 – < 7 tahun', 3), o('7-13', '7 – < 13 tahun', 2), o('>=13', '≥ 13 tahun', 1)] },
            { key: 'jk', label: 'Jenis kelamin', type: 'radio', required: true, options: [o('L', 'Laki-laki', 2), o('P', 'Perempuan', 1)] },
            { key: 'diagnosis', label: 'Diagnosis', type: 'radio', required: true, options: [o('neuro', 'Kelainan neurologi', 4), o('oksigenasi', 'Perubahan oksigenasi (respirasi, dehidrasi, anemia, anoreksia, sinkop)', 3), o('psikis', 'Gangguan perilaku / psikiatri', 2), o('lain', 'Diagnosis lain', 1)] },
            { key: 'kognitif', label: 'Gangguan kognitif', type: 'radio', required: true, options: [o('tidak_sadar', 'Tidak menyadari keterbatasan', 3), o('lupa', 'Lupa keterbatasan', 2), o('baik', 'Orientasi baik', 1)] },
            { key: 'lingkungan', label: 'Faktor lingkungan', type: 'radio', required: true, options: [o('riwayat', 'Riwayat jatuh / bayi di tempat tidur dewasa', 4), o('alat', 'Memakai alat bantu / bayi di boks', 3), o('tt', 'Pasien di tempat tidur', 2), o('rj', 'Area rawat jalan', 1)] },
            { key: 'operasi', label: 'Respons terhadap operasi / sedasi / anestesi', type: 'radio', required: true, options: [o('<24', '< 24 jam', 3), o('<48', '< 48 jam', 2), o('>48', '> 48 jam / tidak ada', 1)] },
            { key: 'obat', label: 'Penggunaan obat', type: 'radio', required: true, options: [o('multi', 'Sedatif, hipnotik, barbiturat, fenotiazin, antidepresan, laksatif/diuretik, narkotik (≥ 2)', 3), o('satu', 'Salah satu obat di atas', 2), o('lain', 'Obat lain / tidak ada', 1)] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'BRADEN',
    nama: 'Risiko Luka Tekan — Skala Braden',
    kategori: 'ASESMEN_KEPERAWATAN',
    berlaku_untuk: ['RI'],
    skema: {
      sections: [
        {
          id: 'braden',
          title: 'Skala Braden',
          description: 'Skor rendah = risiko tinggi.',
          columns: 1,
          score: {
            label: 'Skor Braden',
            ranges: [
              { min: 6, max: 9, label: 'Risiko sangat tinggi', tone: 'danger' },
              { min: 10, max: 12, label: 'Risiko tinggi', tone: 'danger' },
              { min: 13, max: 14, label: 'Risiko sedang', tone: 'warning' },
              { min: 15, max: 18, label: 'Risiko rendah', tone: 'warning' },
              { min: 19, max: 23, label: 'Tidak berisiko', tone: 'success' },
            ],
          },
          fields: [
            { key: 'sensori', label: 'Persepsi sensori', type: 'radio', required: true, options: [o('1', 'Terbatas sepenuhnya', 1), o('2', 'Sangat terbatas', 2), o('3', 'Sedikit terbatas', 3), o('4', 'Tidak ada gangguan', 4)] },
            { key: 'kelembaban', label: 'Kelembaban kulit', type: 'radio', required: true, options: [o('1', 'Selalu lembab', 1), o('2', 'Sangat lembab', 2), o('3', 'Kadang lembab', 3), o('4', 'Jarang lembab', 4)] },
            { key: 'aktivitas', label: 'Aktivitas', type: 'radio', required: true, options: [o('1', 'Di tempat tidur', 1), o('2', 'Di kursi', 2), o('3', 'Kadang berjalan', 3), o('4', 'Sering berjalan', 4)] },
            { key: 'mobilitas', label: 'Mobilitas', type: 'radio', required: true, options: [o('1', 'Tidak dapat bergerak', 1), o('2', 'Sangat terbatas', 2), o('3', 'Sedikit terbatas', 3), o('4', 'Tidak terbatas', 4)] },
            { key: 'nutrisi', label: 'Nutrisi', type: 'radio', required: true, options: [o('1', 'Sangat buruk', 1), o('2', 'Kurang adekuat', 2), o('3', 'Adekuat', 3), o('4', 'Sangat baik', 4)] },
            { key: 'gesekan', label: 'Gesekan & pergeseran', type: 'radio', required: true, options: [o('1', 'Bermasalah', 1), o('2', 'Potensial bermasalah', 2), o('3', 'Tidak bermasalah', 3)] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'NYERI_FLACC',
    nama: 'Skala Nyeri FLACC (anak < 3 th / non-verbal)',
    kategori: 'ASESMEN_KEPERAWATAN',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'flacc',
          title: 'FLACC',
          columns: 1,
          score: {
            label: 'Skor FLACC',
            ranges: [
              { min: 0, max: 0, label: 'Rileks / nyaman', tone: 'success' },
              { min: 1, max: 3, label: 'Nyeri ringan', tone: 'warning' },
              { min: 4, max: 6, label: 'Nyeri sedang', tone: 'warning' },
              { min: 7, max: 10, label: 'Nyeri berat', tone: 'danger' },
            ],
          },
          fields: [
            { key: 'face', label: 'Wajah (Face)', type: 'radio', required: true, options: [o('0', 'Tidak ada ekspresi khusus / tersenyum', 0), o('1', 'Sesekali meringis, menarik diri', 1), o('2', 'Sering/terus-menerus mengerutkan dahi, rahang mengatup, dagu bergetar', 2)] },
            { key: 'legs', label: 'Kaki (Legs)', type: 'radio', required: true, options: [o('0', 'Posisi normal / rileks', 0), o('1', 'Gelisah, tegang', 1), o('2', 'Menendang / kaki ditarik', 2)] },
            { key: 'activity', label: 'Aktivitas (Activity)', type: 'radio', required: true, options: [o('0', 'Berbaring tenang, bergerak mudah', 0), o('1', 'Menggeliat, bergerak bolak-balik, tegang', 1), o('2', 'Melengkung, kaku, menyentak', 2)] },
            { key: 'cry', label: 'Menangis (Cry)', type: 'radio', required: true, options: [o('0', 'Tidak menangis', 0), o('1', 'Merintih / merengek, sesekali mengeluh', 1), o('2', 'Menangis terus-menerus, menjerit, sering mengeluh', 2)] },
            { key: 'consolability', label: 'Dapat ditenangkan (Consolability)', type: 'radio', required: true, options: [o('0', 'Tenang, rileks', 0), o('1', 'Tenang bila disentuh / dipeluk / diajak bicara', 1), o('2', 'Sulit ditenangkan', 2)] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'PEWS',
    nama: 'Pediatric Early Warning Score (PEWS)',
    kategori: 'MONITORING',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'pews',
          title: 'PEWS',
          columns: 1,
          score: {
            label: 'Skor PEWS',
            ranges: [
              { min: 0, max: 2, label: 'Hijau — monitoring rutin', tone: 'success' },
              { min: 3, max: 4, label: 'Kuning — lapor perawat penanggung jawab, observasi tiap 1–2 jam', tone: 'warning' },
              { min: 5, max: 11, label: 'Merah — lapor DPJP / tim reaksi cepat segera', tone: 'danger' },
            ],
          },
          fields: [
            { key: 'perilaku', label: 'Perilaku', type: 'radio', required: true, options: [o('0', 'Bermain / sesuai', 0), o('1', 'Tidur', 1), o('2', 'Rewel / iritabel', 2), o('3', 'Letargi / bingung / respons nyeri menurun', 3)] },
            { key: 'kardiovaskular', label: 'Kardiovaskular', type: 'radio', required: true, options: [o('0', 'Merah muda, CRT 1–2 detik', 0), o('1', 'Pucat, CRT 3 detik', 1), o('2', 'Abu-abu, CRT 4 detik, takikardia 20× di atas normal', 2), o('3', 'Abu-abu/mottled, CRT ≥ 5 detik, takikardia 30× / bradikardia', 3)] },
            { key: 'respirasi', label: 'Respirasi', type: 'radio', required: true, options: [o('0', 'Normal, tidak ada retraksi', 0), o('1', 'RR > 10× di atas normal, otot bantu, FiO2 30% / O2 3 L', 1), o('2', 'RR > 20× di atas normal, retraksi, FiO2 40% / O2 6 L', 2), o('3', 'RR ≤ 5× di bawah normal, retraksi & grunting, FiO2 50% / O2 8 L', 3)] },
            { key: 'tambahan', label: 'Nebulisasi tiap 15 menit / muntah persisten pasca operasi', type: 'radio', options: [o('tidak', 'Tidak', 0), o('ya', 'Ya (+2)', 2)] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'MEOWS',
    nama: 'Modified Early Obstetric Warning Score (MEOWS)',
    kategori: 'MONITORING',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'meows',
          title: 'MEOWS',
          description: 'Tiap parameter: putih = 0, kuning = 1, merah = 3. Satu merah atau dua kuning → segera lapor dokter.',
          columns: 2,
          score: {
            label: 'Total pemicu',
            ranges: [
              { min: 0, max: 0, label: 'Normal', tone: 'success' },
              { min: 1, max: 1, label: 'Satu pemicu kuning — observasi ketat', tone: 'warning' },
              { min: 2, max: 30, label: 'Segera lapor dokter obstetri (≥ 1 merah / ≥ 2 kuning)', tone: 'danger' },
            ],
          },
          fields: [
            { key: 'rr', label: 'Respirasi (x/menit)', type: 'radio', required: true, options: [o('<10', '< 10', 3), o('10-20', '10 – 20', 0), o('21-30', '21 – 30', 1), o('>30', '> 30', 3)] },
            { key: 'spo2', label: 'SpO₂ (%)', type: 'radio', required: true, options: [o('>=95', '≥ 95', 0), o('<95', '< 95', 3)] },
            { key: 'suhu', label: 'Suhu (°C)', type: 'radio', required: true, options: [o('<35', '< 35', 3), o('35-37.9', '35 – 37,9', 0), o('38-38.9', '38 – 38,9', 1), o('>=39', '≥ 39', 3)] },
            { key: 'nadi', label: 'Nadi (x/menit)', type: 'radio', required: true, options: [o('<40', '< 40', 3), o('40-50', '40 – 50', 1), o('51-100', '51 – 100', 0), o('101-120', '101 – 120', 1), o('>120', '> 120', 3)] },
            { key: 'sistolik', label: 'Sistolik (mmHg)', type: 'radio', required: true, options: [o('<90', '< 90', 3), o('90-139', '90 – 139', 0), o('140-159', '140 – 159', 1), o('>=160', '≥ 160', 3)] },
            { key: 'diastolik', label: 'Diastolik (mmHg)', type: 'radio', required: true, options: [o('<90', '< 90', 0), o('90-99', '90 – 99', 1), o('>=100', '≥ 100', 3)] },
            { key: 'kesadaran', label: 'Kesadaran (AVPU)', type: 'radio', required: true, options: [o('A', 'Alert', 0), o('V', 'Respons suara', 1), o('PU', 'Respons nyeri / tidak respons', 3)] },
            { key: 'lokia', label: 'Lokia / perdarahan', type: 'radio', options: [o('normal', 'Normal', 0), o('banyak', 'Banyak / berbau', 1)] },
            { key: 'proteinuria', label: 'Proteinuria', type: 'radio', options: [o('negatif', 'Negatif / +1', 0), o('positif', '≥ +2', 1)] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'KRITERIA_MASUK_ICU',
    nama: 'Kriteria Masuk ICU',
    kategori: 'ASESMEN_MEDIS',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'prioritas',
          title: 'Prioritas Pasien',
          columns: 1,
          fields: [
            { key: 'prioritas', label: 'Prioritas', type: 'radio', required: true, options: ['Prioritas 1 — kritis, tidak stabil, butuh terapi intensif & tertitrasi', 'Prioritas 2 — butuh pemantauan intensif, berisiko butuh terapi segera', 'Prioritas 3 — kritis, tidak stabil, kemungkinan sembuh kecil', 'Prioritas 4 — bukan indikasi masuk ICU'] },
            { key: 'indikasi', label: 'Indikasi', type: 'checkbox', options: ['Gagal napas / butuh ventilator', 'Syok / butuh vasopresor', 'Pasca operasi besar', 'Penurunan kesadaran (GCS ≤ 8)', 'Henti jantung pasca resusitasi', 'Gangguan elektrolit/metabolik berat', 'Sepsis berat', 'Lainnya'] },
            { key: 'indikasi_lain', label: 'Indikasi lain', type: 'text', showIf: { field: 'indikasi', in: ['Lainnya'] } },
            { key: 'gcs', label: 'GCS saat ini', type: 'number', min: 3, max: 15 },
            { key: 'keputusan', label: 'Keputusan intensivis', type: 'radio', required: true, options: ['Diterima ICU', 'Ditunda (ICU penuh) — rawat HCU sementara', 'Tidak diterima'] },
            { key: 'catatan', label: 'Catatan', type: 'textarea' },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'KRITERIA_KELUAR_ICU',
    nama: 'Kriteria Keluar ICU',
    kategori: 'ASESMEN_MEDIS',
    berlaku_untuk: ['RI'],
    skema: {
      sections: [
        {
          id: 'keluar',
          title: 'Kriteria Keluar',
          columns: 1,
          fields: [
            { key: 'kriteria', label: 'Kriteria terpenuhi', type: 'checkbox', required: true, options: ['Hemodinamik stabil tanpa vasopresor ≥ 24 jam', 'Pernapasan stabil tanpa ventilator', 'Kesadaran membaik / stabil', 'Tidak membutuhkan pemantauan invasif', 'Kondisi menetap, terapi intensif tidak bermanfaat (prioritas 3)', 'Permintaan keluarga (APS)'] },
            { key: 'cvp', label: 'CVP terakhir (cmH₂O)', type: 'number', min: 0, max: 40 },
            { key: 'tujuan', label: 'Pindah ke', type: 'select', options: ['Ruang rawat biasa', 'HCU', 'RS lain (dirujuk)', 'Pulang'] },
            { key: 'catatan', label: 'Catatan', type: 'textarea' },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'PRMRJ',
    nama: 'Profil Ringkas Medis Rawat Jalan (PRMRJ)',
    kategori: 'ASESMEN_MEDIS',
    berlaku_untuk: ['RJ'],
    skema: {
      sections: [
        {
          id: 'prmrj',
          title: 'Profil Ringkas',
          description: 'Wajib untuk pasien dengan diagnosis kompleks / kunjungan berulang (standar akreditasi).',
          columns: 2,
          fields: [
            { key: 'diagnosis_penting', label: 'Diagnosis penting', type: 'textarea', required: true, span: 2 },
            { key: 'obat_rutin', label: 'Obat yang sedang dikonsumsi', type: 'textarea', span: 2 },
            { key: 'alergi', label: 'Alergi', type: 'text' },
            { key: 'riwayat_operasi', label: 'Riwayat operasi / tindakan', type: 'text' },
            { key: 'rawat_inap_terakhir', label: 'Rawat inap terakhir', type: 'text' },
            { key: 'catatan_penting', label: 'Catatan penting untuk dokter berikutnya', type: 'textarea', span: 2 },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'TRANSFER_SBAR',
    nama: 'Transfer Pasien Antar Ruangan (SBAR)',
    kategori: 'LAINNYA',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'situation',
          title: 'S — Situation',
          columns: 2,
          fields: [
            { key: 'ruang_asal', label: 'Ruang asal', type: 'text', required: true },
            { key: 'ruang_tujuan', label: 'Ruang tujuan', type: 'text', required: true },
            { key: 'alasan', label: 'Alasan pindah', type: 'textarea', required: true, span: 2 },
          ],
        },
        {
          id: 'background',
          title: 'B — Background',
          columns: 2,
          fields: [
            { key: 'diagnosis', label: 'Diagnosis', type: 'text', required: true },
            { key: 'alergi', label: 'Alergi', type: 'text' },
            { key: 'tindakan', label: 'Tindakan / prosedur yang sudah dilakukan', type: 'textarea', span: 2 },
            { key: 'obat', label: 'Obat yang sedang diberikan', type: 'textarea', span: 2 },
          ],
        },
        {
          id: 'assessment',
          title: 'A — Assessment',
          columns: 3,
          fields: [
            { key: 'kesadaran', label: 'Kesadaran', type: 'select', options: ['Compos mentis', 'Apatis', 'Somnolen', 'Sopor', 'Koma'] },
            { key: 'td', label: 'Tekanan darah', type: 'text', placeholder: '120/80' },
            { key: 'nadi', label: 'Nadi', type: 'number', unit: 'x/menit', min: 20, max: 250 },
            { key: 'rr', label: 'Respirasi', type: 'number', unit: 'x/menit', min: 4, max: 80 },
            { key: 'suhu', label: 'Suhu', type: 'number', unit: '°C', min: 30, max: 45 },
            { key: 'spo2', label: 'SpO₂', type: 'number', unit: '%', min: 50, max: 100 },
            { key: 'alat', label: 'Alat terpasang', type: 'checkbox', span: 3, options: ['Infus', 'Kateter urin', 'NGT', 'Oksigen', 'Drain', 'CVC', 'Ventilator'] },
          ],
        },
        {
          id: 'recommendation',
          title: 'R — Recommendation',
          columns: 1,
          fields: [
            { key: 'rekomendasi', label: 'Hal yang perlu dilanjutkan / diwaspadai', type: 'textarea', required: true },
            { key: 'diterima_oleh', label: 'Diterima oleh (perawat ruang tujuan)', type: 'text', required: true },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'SKRINING_TB',
    nama: 'Skrining Gejala Tuberkulosis',
    kategori: 'LAINNYA',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'tb',
          title: 'Gejala',
          columns: 1,
          score: {
            label: 'Jumlah gejala',
            ranges: [
              { min: 0, max: 0, label: 'Tidak terduga TB', tone: 'success' },
              { min: 1, max: 5, label: 'Terduga TB — periksa TCM/BTA, terapkan etika batuk & masker', tone: 'danger' },
            ],
          },
          fields: [
            { key: 'batuk', label: 'Batuk ≥ 2 minggu', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 1)] },
            { key: 'demam', label: 'Demam / meriang lama tanpa sebab jelas', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 1)] },
            { key: 'keringat', label: 'Berkeringat malam tanpa aktivitas', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 1)] },
            { key: 'bb', label: 'Berat badan turun tanpa sebab jelas', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 1)] },
            { key: 'kontak', label: 'Kontak erat dengan pasien TB', type: 'radio', required: true, options: [o('tidak', 'Tidak', 0), o('ya', 'Ya', 1)] },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'CATATAN_KEBIDANAN',
    nama: 'Catatan Kebidanan & Partograf Ringkas',
    kategori: 'KEBIDANAN',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'obstetri',
          title: 'Status Obstetri',
          columns: 3,
          fields: [
            { key: 'gravida', label: 'G (gravida)', type: 'number', min: 1, max: 20, required: true },
            { key: 'para', label: 'P (para)', type: 'number', min: 0, max: 20 },
            { key: 'abortus', label: 'A (abortus)', type: 'number', min: 0, max: 20 },
            { key: 'hpht', label: 'HPHT', type: 'date' },
            { key: 'hpl', label: 'HPL (taksiran persalinan)', type: 'date' },
            { key: 'usia_kehamilan', label: 'Usia kehamilan', type: 'number', unit: 'minggu', min: 0, max: 45 },
          ],
        },
        {
          id: 'partograf',
          title: 'Observasi Persalinan (Partograf)',
          columns: 3,
          fields: [
            { key: 'kala', label: 'Kala', type: 'select', required: true, options: ['Kala I fase laten', 'Kala I fase aktif', 'Kala II', 'Kala III', 'Kala IV'] },
            { key: 'djj', label: 'DJJ', type: 'number', unit: 'x/menit', min: 60, max: 220, help: 'Normal 110–160 x/menit' },
            { key: 'pembukaan', label: 'Pembukaan serviks', type: 'number', unit: 'cm', min: 0, max: 10 },
            { key: 'penurunan', label: 'Penurunan kepala', type: 'select', options: ['5/5', '4/5', '3/5', '2/5', '1/5', '0/5'] },
            { key: 'his_frekuensi', label: 'His (per 10 menit)', type: 'number', min: 0, max: 10 },
            { key: 'his_durasi', label: 'Durasi his', type: 'number', unit: 'detik', min: 0, max: 180 },
            { key: 'ketuban', label: 'Air ketuban', type: 'select', options: ['U — utuh', 'J — jernih', 'M — bercampur mekonium', 'D — bercampur darah', 'K — kering'] },
            { key: 'molase', label: 'Molase', type: 'select', options: ['0', '1', '2', '3'] },
            { key: 'oksitosin', label: 'Oksitosin (U/L, tetes/mnt)', type: 'text' },
            { key: 'td_ibu', label: 'TD ibu', type: 'text', placeholder: '120/80' },
            { key: 'nadi_ibu', label: 'Nadi ibu', type: 'number', unit: 'x/menit', min: 20, max: 250 },
            { key: 'suhu_ibu', label: 'Suhu ibu', type: 'number', unit: '°C', min: 30, max: 45 },
            { key: 'perdarahan', label: 'Perdarahan (Kala IV)', type: 'number', unit: 'ml', min: 0, max: 10000, showIf: { field: 'kala', in: ['Kala III', 'Kala IV'] } },
            { key: 'catatan', label: 'Catatan bidan', type: 'textarea', span: 3 },
          ],
        },
      ],
    },
  },
];
