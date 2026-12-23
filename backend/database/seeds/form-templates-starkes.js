/**
 * TEMPLATE FORMULIR TAMBAHAN — STANDAR AKREDITASI RS (STARKES, KMK HK.01.07/MENKES/1596/2024).
 * Format skema sama dengan form-templates.js (lihat docs/FORM-DINAMIS.md). Setiap isian
 * tersimpan di tabel `asesmen` dan bisa dicetak dari /cetak/asesmen/<id>.
 *
 *   ASESMEN_PRA_ANESTESI     PAB — asesmen pra-anestesi + asesmen pra-induksi
 *   ASESMEN_PRA_SEDASI       PAB — asesmen pra-sedasi (sedasi moderat/dalam)
 *   LAPORAN_ANESTESI_SEDASI  PAB — catatan intra-anestesi/sedasi + pemulihan (skor Aldrete / Bromage)
 *   EDUKASI_TERINTEGRASI     HPK/KE — asesmen kebutuhan & catatan edukasi pasien–keluarga lintas profesi
 *   DNR                      HPK — keputusan tidak dilakukan resusitasi (gelang ungu)
 *   TRANSFUSI_DARAH          PP — catatan pemberian & pemantauan reaksi transfusi
 *
 * ⚠️ Isi mengikuti praktik umum (ASA PS, Mallampati, Aldrete, Bromage). Komite Medik,
 * Komite Keperawatan, & Tim Akreditasi RS wajib meninjau & menyesuaikan dengan SPO RS.
 * Lembar observasi TTV/EWS, partograf, serah terima (TRANSFER_SBAR), & rencana pulang
 * (RENCANA_PULANG) sudah tersedia di template lain / data TTV.
 */

const yaTidak = ['Tidak', 'Ya'];
const o = (value, label, score) => ({ value, label, score });

const ASA = ['ASA I', 'ASA II', 'ASA III', 'ASA IV', 'ASA V', 'ASA VI'];
const MALLAMPATI = ['I', 'II', 'III', 'IV'];

export const FORM_TEMPLATES_STARKES = [
  // ---------------------------------------------------------------------------
  {
    kode: 'ASESMEN_PRA_ANESTESI',
    nama: 'Asesmen Pra-Anestesi & Pra-Induksi',
    kategori: 'ASESMEN_MEDIS',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'anamnesis',
          title: 'Anamnesis',
          columns: 2,
          fields: [
            { key: 'tindakan_rencana', label: 'Rencana tindakan / operasi', type: 'text', required: true, span: 2 },
            { key: 'diagnosis', label: 'Diagnosis pra-operasi', type: 'text', required: true, span: 2 },
            { key: 'riwayat_anestesi', label: 'Riwayat anestesi/operasi sebelumnya', type: 'textarea', span: 2 },
            { key: 'komplikasi_anestesi', label: 'Komplikasi anestesi sebelumnya (pasien/keluarga)', type: 'checkbox', span: 2, options: ['Tidak ada', 'Mual muntah pasca-operasi', 'Sulit intubasi', 'Hipertermia maligna', 'Reaksi alergi obat anestesi', 'Lainnya'] },
            { key: 'alergi', label: 'Alergi obat / makanan / lateks', type: 'text' },
            { key: 'obat_rutin', label: 'Obat rutin (antikoagulan, antidiabetik, dll.)', type: 'text' },
            { key: 'penyakit_penyerta', label: 'Penyakit penyerta', type: 'checkbox', span: 2, options: ['Hipertensi', 'Diabetes melitus', 'Penyakit jantung', 'Asma / PPOK', 'Penyakit ginjal', 'Penyakit hati', 'Kejang / stroke', 'OSA / mendengkur', 'Kehamilan', 'Lainnya'] },
            { key: 'kebiasaan', label: 'Kebiasaan', type: 'checkbox', options: ['Merokok', 'Alkohol', 'Obat terlarang'] },
            { key: 'puasa_mulai', label: 'Puasa mulai (jam)', type: 'time' },
          ],
        },
        {
          id: 'fisik',
          title: 'Pemeriksaan Fisik',
          columns: 3,
          fields: [
            { key: 'bb', label: 'Berat badan', type: 'number', unit: 'kg', min: 0.3, max: 400 },
            { key: 'tb', label: 'Tinggi badan', type: 'number', unit: 'cm', min: 20, max: 250 },
            { key: 'td', label: 'Tekanan darah', type: 'text', placeholder: '120/80' },
            { key: 'nadi', label: 'Nadi', type: 'number', unit: 'x/menit', min: 20, max: 250 },
            { key: 'rr', label: 'Respirasi', type: 'number', unit: 'x/menit', min: 4, max: 80 },
            { key: 'suhu', label: 'Suhu', type: 'number', unit: '°C', min: 30, max: 45 },
            { key: 'spo2', label: 'SpO₂', type: 'number', unit: '%', min: 50, max: 100 },
            { key: 'gcs', label: 'GCS', type: 'number', min: 3, max: 15 },
            { key: 'mallampati', label: 'Mallampati', type: 'radio', options: MALLAMPATI },
            { key: 'buka_mulut', label: 'Buka mulut', type: 'select', options: ['≥ 3 jari', '2 jari', '< 2 jari'] },
            { key: 'jarak_tiromental', label: 'Jarak tiromental', type: 'select', options: ['≥ 6 cm', '< 6 cm'] },
            { key: 'gerak_leher', label: 'Gerak leher', type: 'select', options: ['Bebas', 'Terbatas'] },
            { key: 'gigi', label: 'Gigi', type: 'checkbox', span: 3, options: ['Utuh', 'Gigi palsu lepasan', 'Gigi goyang', 'Gigi menonjol'] },
            { key: 'prediksi_sulit', label: 'Prediksi jalan napas sulit', type: 'radio', options: yaTidak },
            { key: 'sistem_lain', label: 'Kardiovaskular / respirasi / sistem lain', type: 'textarea', span: 3 },
          ],
        },
        {
          id: 'penunjang',
          title: 'Pemeriksaan Penunjang',
          columns: 2,
          fields: [
            { key: 'lab', label: 'Laboratorium (Hb, leukosit, trombosit, PT/APTT, GDS, ureum/kreatinin, elektrolit)', type: 'textarea', span: 2 },
            { key: 'ekg', label: 'EKG', type: 'text' },
            { key: 'thorax', label: 'Foto toraks', type: 'text' },
          ],
        },
        {
          id: 'kesimpulan',
          title: 'Kesimpulan & Rencana Anestesi',
          columns: 2,
          fields: [
            { key: 'asa', label: 'Status fisik ASA', type: 'radio', required: true, options: ASA, span: 2 },
            { key: 'asa_emergensi', label: 'Emergensi (E)', type: 'toggle' },
            { key: 'rencana_anestesi', label: 'Rencana anestesi', type: 'select', required: true, options: ['Anestesi umum', 'Anestesi regional — spinal', 'Anestesi regional — epidural', 'Blok saraf perifer', 'Anestesi lokal + MAC', 'Sedasi'] },
            { key: 'teknik', label: 'Teknik / alat jalan napas', type: 'text', placeholder: 'ETT no. 7, LMA no. 4, ...' },
            { key: 'premedikasi', label: 'Premedikasi', type: 'text' },
            { key: 'analgesia_pasca', label: 'Rencana analgesia pasca-operasi', type: 'text' },
            { key: 'perawatan_pasca', label: 'Rencana perawatan pasca-operasi', type: 'select', options: ['Ruang pulih → ruang rawat', 'ICU / HCU', 'Pulang (ODC)'] },
            { key: 'persiapan_darah', label: 'Persiapan darah', type: 'text' },
            { key: 'risiko_dijelaskan', label: 'Risiko, manfaat & alternatif sudah dijelaskan ke pasien/keluarga', type: 'toggle', required: true },
          ],
        },
        {
          id: 'pra_induksi',
          title: 'Asesmen Pra-Induksi (sesaat sebelum induksi)',
          description: 'Reasesmen di kamar operasi — wajib terpisah dari asesmen pra-anestesi.',
          columns: 3,
          fields: [
            { key: 'pi_waktu', label: 'Waktu', type: 'datetime' },
            { key: 'pi_kesadaran', label: 'Kesadaran', type: 'select', options: ['Compos mentis', 'Apatis', 'Somnolen', 'Sopor', 'Koma'] },
            { key: 'pi_td', label: 'TD', type: 'text', placeholder: '120/80' },
            { key: 'pi_nadi', label: 'Nadi', type: 'number', unit: 'x/menit', min: 20, max: 250 },
            { key: 'pi_spo2', label: 'SpO₂', type: 'number', unit: '%', min: 50, max: 100 },
            { key: 'pi_puasa', label: 'Puasa cukup', type: 'radio', options: yaTidak },
            { key: 'pi_perubahan', label: 'Perubahan kondisi sejak asesmen pra-anestesi', type: 'textarea', span: 3 },
            { key: 'pi_lanjut', label: 'Keputusan', type: 'radio', options: ['Lanjut sesuai rencana', 'Ubah rencana anestesi', 'Tunda tindakan'], span: 3 },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'ASESMEN_PRA_SEDASI',
    nama: 'Asesmen Pra-Sedasi',
    kategori: 'ASESMEN_MEDIS',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'umum',
          title: 'Data Sedasi',
          columns: 2,
          fields: [
            { key: 'tindakan', label: 'Tindakan yang memerlukan sedasi', type: 'text', required: true, span: 2, placeholder: 'mis. endoskopi, MRI anak, reposisi' },
            { key: 'lokasi', label: 'Lokasi', type: 'select', options: ['Kamar operasi', 'Endoskopi', 'Radiologi', 'IGD', 'ICU', 'Poli', 'Lainnya'] },
            { key: 'tingkat_sedasi', label: 'Rencana tingkat sedasi', type: 'radio', required: true, options: ['Minimal (ansiolisis)', 'Moderat', 'Dalam'] },
            { key: 'alergi', label: 'Alergi', type: 'text' },
            { key: 'riwayat_sedasi', label: 'Riwayat sedasi/anestesi & komplikasi', type: 'text' },
            { key: 'puasa_mulai', label: 'Puasa mulai (jam)', type: 'time' },
          ],
        },
        {
          id: 'pemeriksaan',
          title: 'Pemeriksaan',
          columns: 3,
          fields: [
            { key: 'bb', label: 'Berat badan', type: 'number', unit: 'kg', min: 0.3, max: 400 },
            { key: 'td', label: 'TD', type: 'text', placeholder: '120/80' },
            { key: 'nadi', label: 'Nadi', type: 'number', unit: 'x/menit', min: 20, max: 250 },
            { key: 'rr', label: 'Respirasi', type: 'number', unit: 'x/menit', min: 4, max: 80 },
            { key: 'spo2', label: 'SpO₂', type: 'number', unit: '%', min: 50, max: 100 },
            { key: 'mallampati', label: 'Mallampati', type: 'radio', options: MALLAMPATI },
            { key: 'osa', label: 'Riwayat mendengkur / OSA', type: 'radio', options: yaTidak },
            { key: 'asa', label: 'Status fisik ASA', type: 'radio', required: true, options: ASA.slice(0, 5), span: 3 },
          ],
        },
        {
          id: 'rencana',
          title: 'Rencana & Kesiapan',
          columns: 2,
          fields: [
            { key: 'obat_sedasi', label: 'Rencana obat sedasi & dosis', type: 'textarea', required: true, span: 2 },
            { key: 'reversal', label: 'Obat reversal tersedia (nalokson / flumazenil)', type: 'toggle' },
            { key: 'alat_resusitasi', label: 'Alat resusitasi & suction siap', type: 'toggle', required: true },
            { key: 'pemantau', label: 'Petugas pemantau sedasi (terpisah dari operator)', type: 'text', required: true },
            { key: 'edukasi', label: 'Risiko, manfaat & alternatif sedasi sudah dijelaskan', type: 'toggle', required: true },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'LAPORAN_ANESTESI_SEDASI',
    nama: 'Catatan Anestesi/Sedasi & Pemulihan',
    kategori: 'MONITORING',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'intra',
          title: 'Intra Anestesi / Sedasi',
          columns: 3,
          fields: [
            { key: 'jenis', label: 'Jenis', type: 'select', required: true, options: ['Anestesi umum', 'Spinal', 'Epidural', 'Blok saraf', 'Sedasi moderat', 'Sedasi dalam', 'Lokal + MAC'] },
            { key: 'mulai', label: 'Mulai anestesi', type: 'datetime', required: true },
            { key: 'selesai', label: 'Selesai anestesi', type: 'datetime' },
            { key: 'posisi', label: 'Posisi pasien', type: 'select', options: ['Terlentang', 'Litotomi', 'Lateral', 'Tengkurap', 'Duduk'] },
            { key: 'jalan_napas', label: 'Jalan napas', type: 'select', options: ['Sungkup muka', 'Nasal kanul', 'LMA', 'ETT', 'Trakeostomi', 'Napas spontan'] },
            { key: 'ukuran_alat', label: 'Ukuran alat (ETT/LMA)', type: 'text' },
            { key: 'ventilasi', label: 'Ventilasi', type: 'select', options: ['Spontan', 'Kendali (manual)', 'Ventilator'] },
            { key: 'obat', label: 'Obat & dosis (induksi, rumatan, analgesik, pelumpuh otot)', type: 'textarea', required: true, span: 3 },
            { key: 'cairan_masuk', label: 'Cairan masuk', type: 'number', unit: 'ml', min: 0, max: 50000 },
            { key: 'perdarahan', label: 'Perdarahan', type: 'number', unit: 'ml', min: 0, max: 50000 },
            { key: 'urin', label: 'Urin', type: 'number', unit: 'ml', min: 0, max: 20000 },
            { key: 'transfusi', label: 'Transfusi', type: 'text', placeholder: 'jenis & volume' },
            { key: 'pemantauan', label: 'Ringkasan pemantauan TD/nadi/SpO₂/EtCO₂ (tiap 5 menit)', type: 'textarea', span: 3 },
            { key: 'komplikasi', label: 'Kejadian/komplikasi intra-anestesi', type: 'textarea', span: 3 },
          ],
        },
        {
          id: 'aldrete',
          title: 'Pemulihan — Skor Aldrete (anestesi umum / sedasi)',
          description: 'Pasien boleh pindah dari ruang pulih bila skor ≥ 9 (atau sesuai SPO RS).',
          columns: 1,
          score: {
            label: 'Skor Aldrete',
            ranges: [
              { min: 0, max: 8, label: 'Belum boleh pindah dari ruang pulih', tone: 'danger' },
              { min: 9, max: 10, label: 'Boleh pindah ke ruang rawat', tone: 'success' },
            ],
          },
          fields: [
            { key: 'ald_aktivitas', label: 'Aktivitas', type: 'radio', options: [o('4', 'Gerak 4 ekstremitas', 2), o('2', 'Gerak 2 ekstremitas', 1), o('0', 'Tidak bergerak', 0)] },
            { key: 'ald_respirasi', label: 'Respirasi', type: 'radio', options: [o('2', 'Napas dalam & batuk', 2), o('1', 'Napas dangkal / sesak', 1), o('0', 'Apnea', 0)] },
            { key: 'ald_sirkulasi', label: 'Sirkulasi (TD vs pra-anestesi)', type: 'radio', options: [o('20', '± 20% nilai awal', 2), o('50', '± 20–50% nilai awal', 1), o('lebih', '> 50% nilai awal', 0)] },
            { key: 'ald_kesadaran', label: 'Kesadaran', type: 'radio', options: [o('sadar', 'Sadar penuh', 2), o('panggil', 'Bangun bila dipanggil', 1), o('tidak', 'Tidak berespons', 0)] },
            { key: 'ald_spo2', label: 'SpO₂', type: 'radio', options: [o('92', '> 92% udara ruang', 2), o('o2', 'Perlu O₂ untuk > 90%', 1), o('90', '< 90% dengan O₂', 0)] },
          ],
        },
        {
          id: 'bromage',
          title: 'Pemulihan — Skor Bromage (anestesi spinal/epidural)',
          description: 'Pindah ruang bila skor ≤ 2.',
          columns: 1,
          fields: [
            { key: 'bromage', label: 'Skor Bromage', type: 'radio', options: ['0 — gerak penuh tungkai', '1 — tidak mampu ekstensi tungkai', '2 — tidak mampu fleksi lutut', '3 — tidak mampu fleksi pergelangan kaki'] },
          ],
        },
        {
          id: 'serah',
          title: 'Serah Terima dari Ruang Pulih',
          columns: 2,
          fields: [
            { key: 'keluar_rr', label: 'Waktu keluar ruang pulih', type: 'datetime' },
            { key: 'tujuan', label: 'Dipindahkan ke', type: 'text' },
            { key: 'instruksi', label: 'Instruksi pasca-anestesi (analgesik, puasa, posisi, pemantauan)', type: 'textarea', span: 2 },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'EDUKASI_TERINTEGRASI',
    nama: 'Edukasi Pasien & Keluarga Terintegrasi',
    kategori: 'EDUKASI',
    berlaku_untuk: ['RJ', 'IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'kebutuhan',
          title: 'Asesmen Kebutuhan & Kesiapan Edukasi',
          columns: 3,
          fields: [
            { key: 'bahasa', label: 'Bahasa', type: 'select', options: ['Indonesia', 'Daerah', 'Asing'] },
            { key: 'penerjemah', label: 'Perlu penerjemah', type: 'radio', options: yaTidak },
            { key: 'baca_tulis', label: 'Baca & tulis', type: 'radio', options: ['Baik', 'Kurang', 'Tidak bisa'] },
            { key: 'hambatan', label: 'Hambatan belajar', type: 'checkbox', span: 3, options: ['Tidak ada', 'Penglihatan', 'Pendengaran', 'Kognitif', 'Emosional', 'Budaya / kepercayaan', 'Bahasa', 'Fisik lemah'] },
            { key: 'kesediaan', label: 'Kesediaan menerima informasi', type: 'radio', options: ['Bersedia', 'Tidak bersedia'] },
            { key: 'preferensi', label: 'Cara belajar yang disukai', type: 'checkbox', span: 2, options: ['Verbal', 'Tulisan / leaflet', 'Audio-visual', 'Demonstrasi'] },
          ],
        },
        {
          id: 'edukasi',
          title: 'Pemberian Edukasi',
          columns: 2,
          fields: [
            { key: 'pemberi_profesi', label: 'Profesi pemberi edukasi', type: 'select', required: true, options: ['Dokter / DPJP', 'Perawat', 'Bidan', 'Apoteker', 'Nutrisionis', 'Fisioterapis', 'Rohaniwan', 'Petugas PPI', 'Lainnya'] },
            { key: 'sasaran', label: 'Sasaran', type: 'radio', required: true, options: ['Pasien', 'Keluarga', 'Pasien & keluarga'] },
            { key: 'nama_penerima', label: 'Nama penerima edukasi', type: 'text', required: true },
            { key: 'hubungan', label: 'Hubungan dengan pasien', type: 'text', showIf: { field: 'sasaran', in: ['Keluarga', 'Pasien & keluarga'] } },
            {
              key: 'topik',
              label: 'Materi edukasi',
              type: 'checkbox',
              required: true,
              span: 2,
              options: [
                'Diagnosis & kondisi kesehatan', 'Hasil pemeriksaan', 'Rencana asuhan & tindakan', 'Persetujuan tindakan (risiko, manfaat, alternatif)', 'Penggunaan obat yang aman',
                'Interaksi obat & makanan', 'Diet & nutrisi', 'Manajemen nyeri', 'Teknik rehabilitasi', 'Penggunaan alat medis yang aman', 'Cuci tangan & pencegahan infeksi',
                'Pencegahan risiko jatuh', 'Tanda bahaya & kapan kembali ke RS', 'Perawatan di rumah / rencana pulang', 'Hak & kewajiban pasien', 'Kebutuhan spiritual',
              ],
            },
            { key: 'uraian', label: 'Uraian singkat materi', type: 'textarea', span: 2 },
            { key: 'metode', label: 'Metode', type: 'checkbox', options: ['Diskusi', 'Ceramah', 'Demonstrasi', 'Simulasi'] },
            { key: 'media', label: 'Media', type: 'checkbox', options: ['Lisan', 'Leaflet / brosur', 'Lembar balik', 'Video', 'Alat peraga'] },
            { key: 'durasi', label: 'Durasi', type: 'number', unit: 'menit', min: 1, max: 240 },
          ],
        },
        {
          id: 'evaluasi',
          title: 'Evaluasi',
          columns: 2,
          fields: [
            { key: 'evaluasi', label: 'Hasil evaluasi', type: 'radio', required: true, options: ['Mengerti & mampu menjelaskan kembali', 'Mampu mendemonstrasikan', 'Perlu edukasi ulang', 'Menolak edukasi'] },
            { key: 'rencana_ulang', label: 'Rencana edukasi ulang', type: 'date', showIf: { field: 'evaluasi', equals: 'Perlu edukasi ulang' } },
            { key: 'verifikasi_ttd', label: 'Penerima edukasi menandatangani lembar edukasi', type: 'toggle' },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'DNR',
    nama: 'Keputusan Tidak Dilakukan Resusitasi (DNR)',
    kategori: 'PERSETUJUAN',
    berlaku_untuk: ['IGD', 'RI'],
    skema: {
      sections: [
        {
          id: 'medis',
          title: 'Pertimbangan Medis',
          columns: 2,
          fields: [
            { key: 'diagnosis', label: 'Diagnosis', type: 'text', required: true, span: 2 },
            { key: 'prognosis', label: 'Prognosis', type: 'select', required: true, options: ['Buruk (dubia ad malam)', 'Terminal', 'Lainnya'] },
            { key: 'alasan', label: 'Alasan keputusan', type: 'textarea', required: true, span: 2 },
          ],
        },
        {
          id: 'keputusan',
          title: 'Keputusan',
          columns: 2,
          fields: [
            { key: 'keputusan', label: 'Keputusan', type: 'radio', required: true, span: 2, options: ['DNR — tidak dilakukan RJP', 'DNR + tidak dilakukan intubasi (DNI)', 'Resusitasi penuh (DNR dibatalkan)'] },
            { key: 'tindakan_tetap', label: 'Tindakan yang TETAP diberikan', type: 'checkbox', span: 2, options: ['Oksigen', 'Cairan infus', 'Obat-obatan', 'Nutrisi', 'Pereda nyeri & kenyamanan', 'Perawatan rutin'] },
            { key: 'pembuat_keputusan', label: 'Keputusan oleh', type: 'radio', required: true, options: ['Pasien (kompeten)', 'Keluarga / wali (pasien tidak kompeten)'] },
            { key: 'nama_pemberi', label: 'Nama pasien/keluarga yang memutuskan', type: 'text', required: true },
            { key: 'hubungan', label: 'Hubungan dengan pasien', type: 'text', showIf: { field: 'pembuat_keputusan', equals: 'Keluarga / wali (pasien tidak kompeten)' } },
            { key: 'saksi_1', label: 'Saksi 1 (keluarga)', type: 'text', required: true },
            { key: 'saksi_2', label: 'Saksi 2 (petugas)', type: 'text', required: true },
            { key: 'dpjp_ttd', label: 'Dibahas & ditetapkan oleh DPJP', type: 'toggle', required: true },
            { key: 'gelang_ungu', label: 'Gelang penanda DNR (ungu) sudah dipasang', type: 'toggle' },
          ],
        },
        {
          id: 'tinjau',
          title: 'Peninjauan / Pencabutan',
          columns: 2,
          fields: [
            { key: 'dicabut', label: 'Keputusan DNR dicabut', type: 'toggle' },
            { key: 'alasan_cabut', label: 'Alasan pencabutan', type: 'text', showIf: { field: 'dicabut', equals: true } },
            { key: 'tanggal_tinjau', label: 'Tanggal peninjauan berikutnya', type: 'date' },
          ],
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  {
    kode: 'TRANSFUSI_DARAH',
    nama: 'Catatan Pemberian Transfusi Darah',
    kategori: 'MONITORING',
    berlaku_untuk: ['IGD', 'RI', 'RJ'],
    skema: {
      sections: [
        {
          id: 'produk',
          title: 'Produk Darah & Verifikasi',
          description: 'Verifikasi identitas pasien & kantong darah dilakukan 2 petugas di samping tempat tidur.',
          columns: 3,
          fields: [
            { key: 'indikasi', label: 'Indikasi', type: 'text', required: true, span: 2 },
            { key: 'hb_pra', label: 'Hb pra-transfusi', type: 'number', unit: 'g/dL', min: 1, max: 25 },
            { key: 'komponen', label: 'Komponen', type: 'select', required: true, options: ['PRC', 'Whole blood', 'TC (trombosit)', 'FFP', 'Kriopresipitat', 'Leukodepleted PRC', 'Washed eritrosit'] },
            { key: 'no_kantong', label: 'No. kantong', type: 'text', required: true },
            { key: 'volume', label: 'Volume', type: 'number', unit: 'ml', min: 1, max: 2000, required: true },
            { key: 'gol_pasien', label: 'Gol. darah pasien', type: 'select', required: true, options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
            { key: 'gol_kantong', label: 'Gol. darah kantong', type: 'select', required: true, options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
            { key: 'kedaluwarsa', label: 'Tgl kedaluwarsa kantong', type: 'date', required: true },
            { key: 'crossmatch', label: 'Uji silang serasi', type: 'radio', required: true, options: ['Kompatibel', 'Inkompatibel minor (dengan persetujuan DPJP)'] },
            { key: 'petugas_1', label: 'Petugas verifikasi 1', type: 'text', required: true },
            { key: 'petugas_2', label: 'Petugas verifikasi 2', type: 'text', required: true },
            { key: 'kantong_ke', label: 'Kantong ke-', type: 'number', min: 1, max: 50 },
          ],
        },
        {
          id: 'pemantauan',
          title: 'Pemantauan Tanda Vital',
          columns: 3,
          fields: [
            { key: 'mulai', label: 'Mulai transfusi', type: 'datetime', required: true },
            { key: 'selesai', label: 'Selesai transfusi', type: 'datetime' },
            { key: 'kecepatan', label: 'Kecepatan', type: 'text', placeholder: 'tetes/menit' },
            { key: 'ttv_pra', label: 'TTV pra (TD/N/S/RR)', type: 'text', required: true, placeholder: '120/80 · 88 · 36,7 · 18' },
            { key: 'ttv_15', label: 'TTV 15 menit pertama', type: 'text', required: true },
            { key: 'ttv_akhir', label: 'TTV selesai', type: 'text' },
          ],
        },
        {
          id: 'reaksi',
          title: 'Reaksi Transfusi',
          columns: 2,
          fields: [
            { key: 'ada_reaksi', label: 'Terjadi reaksi transfusi', type: 'radio', required: true, options: yaTidak },
            { key: 'gejala', label: 'Gejala', type: 'checkbox', span: 2, showIf: { field: 'ada_reaksi', equals: 'Ya' }, options: ['Demam', 'Menggigil', 'Urtikaria / gatal', 'Sesak napas', 'Hipotensi', 'Takikardia', 'Nyeri dada / punggung', 'Urin merah (hemoglobinuria)', 'Mual muntah'] },
            { key: 'tindakan_reaksi', label: 'Tindakan (hentikan transfusi, lapor DPJP, kirim sampel & kantong ke BDRS)', type: 'textarea', span: 2, showIf: { field: 'ada_reaksi', equals: 'Ya' } },
            { key: 'dilaporkan_bdrs', label: 'Dilaporkan ke BDRS / UTD (hemovigilans)', type: 'toggle', showIf: { field: 'ada_reaksi', equals: 'Ya' } },
          ],
        },
      ],
    },
  },
];
