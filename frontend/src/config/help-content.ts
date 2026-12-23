/**
 * BANTUAN KONTEKSTUAL — isi panduan singkat per layar, dipakai <HelpButton topic="..."/>.
 *
 * Prinsip penulisan (agar staf baru bisa langsung bekerja):
 *  - "langkah": urutan kerja normal, kalimat perintah singkat.
 *  - "aturan": hal yang DITOLAK sistem & alasannya (regulasi / keselamatan pasien).
 *  - "tips": pintasan & kebiasaan baik.
 * Tambahkan topik baru cukup di objek HELP di bawah; tidak perlu mengubah komponen.
 */
export type HelpTopic = {
  judul: string;
  ringkas: string;
  langkah: string[];
  aturan?: string[];
  tips?: string[];
  /** Dasar regulasi/standar (ditampilkan kecil di bawah). */
  rujukan?: string[];
};

export const HELP = {
  pendaftaran: {
    judul: "Pendaftaran pasien",
    ringkas: "Mendaftarkan kunjungan rawat jalan / IGD dan menerbitkan nomor antrean.",
    langkah: [
      "Cari pasien dengan No. RM, NIK, No. BPJS, atau nama (minimal 3 huruf). Pasien baru: klik Tambah pasien.",
      "Pilih poli & dokter. Jadwal dokter yang cuti/tidak praktik otomatis tidak bisa dipilih.",
      "Pilih penjamin. Untuk JKN: cek kepesertaan, masukkan rujukan, lalu terbitkan SEP.",
      "Simpan → cetak bukti daftar / gelang (rawat inap) / tiket antrean.",
    ],
    aturan: [
      "Satu pasien tidak dapat didaftarkan dua kali di poli yang sama pada hari yang sama.",
      "SEP hanya dapat diterbitkan bila kepesertaan aktif & rujukan masih berlaku.",
    ],
    tips: ["Tekan Ctrl+K untuk mencari pasien dari mana saja.", "Gunakan tombol Pindai (Ctrl+Shift+S) untuk membaca kartu/gelang pasien."],
    rujukan: ["Permenkes 24/2022 tentang Rekam Medis", "Peraturan BPJS Kesehatan tentang Antrean Online"],
  },
  rme: {
    judul: "Rekam medis elektronik (RME)",
    ringkas: "Satu layar untuk seluruh catatan pelayanan satu kunjungan.",
    langkah: [
      "Mulai pelayanan → isi TTV & asesmen awal.",
      "Tulis CPPT format SOAP setiap kali memberi pelayanan. Catatan profesi lain wajib diverifikasi DPJP.",
      "Tegakkan diagnosis (ICD-10) & prosedur (ICD-9-CM), catat tindakan, order penunjang, dan resep.",
      "Pasien rawat inap: gunakan tab Pemberian Obat (eMAR), Askep, BMHP, Pathway, dan Konsultasi sesuai kebutuhan.",
      "Akhiri dengan Pulangkan / Selesai — resume medis dibuat otomatis.",
    ],
    aturan: [
      "Catatan hanya dapat diubah/dihapus oleh penulisnya dalam 24 jam, dengan alasan (jejak audit tersimpan).",
      "Kunjungan yang selesai > 48 jam otomatis menjadi baca-saja. Koreksi waktu hanya lewat menu Koreksi Data.",
    ],
    tips: ["Tab aktif tersimpan di URL — salin tautan untuk dibagikan ke rekan."],
    rujukan: ["Permenkes 24/2022", "SNARS / STARKES (standar MRMIK & PP)"],
  },
  farmasi: {
    judul: "Resep & farmasi",
    ringkas: "Menulis resep elektronik, telaah, penyiapan, dan penyerahan obat.",
    langkah: [
      "Dokter memilih obat dari formularium, mengisi signa & jumlah, lalu Kirim ke farmasi.",
      "Sistem CDSS memeriksa alergi, interaksi, duplikasi terapi, dan dosis maksimum secara otomatis.",
      "Apoteker melakukan telaah resep (administratif, farmasetik, klinis), menyiapkan, lalu menyerahkan obat dengan edukasi.",
    ],
    aturan: [
      "Peringatan KONTRAINDIKASI menahan resep; dokter wajib menuliskan alasan klinis untuk melanjutkan (tercatat di log override).",
      "Stok dikeluarkan otomatis dengan prinsip FEFO (kedaluwarsa terdekat lebih dulu).",
    ],
    rujukan: ["Permenkes 72/2016 Standar Pelayanan Kefarmasian di RS", "PMK 6/2026 (Formularium & keselamatan obat)"],
  },
  kasir: {
    judul: "Kasir & tagihan",
    ringkas: "Menerima pembayaran dan menerbitkan kuitansi.",
    langkah: [
      "Cari tagihan pasien. Periksa rincian (tindakan, obat, BMHP, kamar).",
      "Finalkan tagihan → terima pembayaran (tunai, transfer, QRIS, dsb).",
      "Cetak kuitansi. Pembatalan bayar memerlukan alasan & izin khusus.",
    ],
    aturan: ["Tagihan yang sudah LUNAS terkunci; koreksi data klinis yang mempengaruhi tagihan ditolak."],
  },
  emar: {
    judul: "Pemberian obat (eMAR)",
    ringkas: "Pencatatan pemberian obat closed-loop dengan prinsip 6 benar.",
    langkah: [
      "Setelah obat rawat inap/IGD diserahkan farmasi, klik Jadwalkan dari resep — jam dosis dihitung dari signa (mis. 3x1 → 06:00, 14:00, 22:00).",
      "Saat memberi obat: pindai gelang pasien (QR No. RM). Bila scanner rusak, isi alasan & konfirmasi 2 identitas (nama + tanggal lahir).",
      "Periksa obat, dosis, rute, dan waktu, lalu klik Berikan. Pilih Ditunda / Ditolak pasien / Tidak diberikan bila perlu, dengan alasan.",
      "Obat bila perlu (PRN): gunakan tombol Pemberian PRN dan tuliskan indikasinya.",
      "Lakukan rekonsiliasi obat saat admisi, transfer, dan pulang.",
    ],
    aturan: [
      "Gelang yang tidak cocok menolak pencatatan (benar pasien).",
      "Pemberian di luar ±60 menit dari jadwal wajib diberi alasan (benar waktu).",
      "Obat HIGH-ALERT wajib double-check oleh petugas kedua yang berbeda.",
      "Dosis/rute berbeda dari jadwal wajib dijelaskan di catatan.",
    ],
    tips: ["Baris merah = terlambat; kuning = jatuh tempo dalam ±60 menit."],
    rujukan: ["Standar SKP 3 (Keamanan obat high-alert)", "Permenkes 72/2016", "INM: kepatuhan identifikasi pasien"],
  },
  klaim: {
    judul: "Klaim JKN",
    ringkas: "Menyusun berkas, grouping INA-CBG, dan mengirim klaim ke BPJS.",
    langkah: [
      "Pastikan resume medis, diagnosis & prosedur lengkap serta sudah diverifikasi DPJP.",
      "Lakukan grouping, periksa tarif & special CMG, lalu Finalkan.",
      "Kirim klaim. Pantau status (layak / pending / dispute) dan tindak lanjuti catatan verifikator.",
    ],
    aturan: ["Klaim yang sudah FINAL mengunci koreksi waktu kunjungan & tindakan."],
  },
  konsul: {
    judul: "Konsultasi antar dokter",
    ringkas: "Permintaan konsul, rawat bersama, atau alih rawat kepada dokter/poli lain.",
    langkah: [
      "Dari RME pasien, buka tab Konsultasi → Minta konsultasi. Pilih dokter tujuan (atau poli bila dokter belum ditentukan).",
      "Tuliskan pertanyaan & ringkasan klinis. Tandai CITO bila mendesak.",
      "Dokter tujuan menerima notifikasi seketika di Kotak Konsul, membuka (status Dibaca), lalu menjawab temuan & saran.",
    ],
    aturan: ["Hanya dokter tujuan (atau dokter yang praktik di poli tujuan) yang dapat menjawab.", "Konsultasi yang sudah dijawab tidak dapat dibatalkan."],
    rujukan: ["SNARS PP (Pelayanan Pasien) — asuhan terintegrasi & DPJP"],
  },
  visite: {
    judul: "Visite DPJP & kehadiran dokter",
    ringkas: "Mencatat visite dokter di ruangan dan status kehadiran praktik harian.",
    langkah: [
      "Pilih ruangan & tanggal → daftar pasien dengan status visite hari ini.",
      "Klik Catat visite pada pasien (dokter, peran, waktu).",
      "Tab Kehadiran: tandai dokter Hadir/Terlambat/Cuti/Tidak praktik. Status cuti memberi tahu modul antrean.",
      "Tab INM 7: persentase visite DPJP pukul 07.00–14.00.",
    ],
    rujukan: ["Indikator Nasional Mutu (INM) 7 — Kepatuhan waktu visite dokter"],
  },
  cppt: {
    judul: "Verifikasi CPPT",
    ringkas: "DPJP memverifikasi catatan terintegrasi yang ditulis profesi lain.",
    langkah: ["Pilih tanggal/ruangan. Baca ringkasan SOAP setiap catatan.", "Centang catatan yang disetujui, lalu klik Verifikasi terpilih."],
    aturan: ["Verifikasi hanya untuk pasien dengan Anda sebagai DPJP (kecuali Super Admin memilih dokter)."],
  },
  pathway: {
    judul: "Clinical pathway",
    ringkas: "Alur pelayanan terstandar per diagnosis, dengan checklist harian dan pencatatan varian.",
    langkah: [
      "Komite Medik menyusun pathway (kode ICD-10, target LOS, aktivitas per hari).",
      "Di RME pasien rawat inap, tab Pathway menyarankan pathway sesuai diagnosis → Terapkan.",
      "Setiap hari centang aktivitas: Ya / Tidak (varian, wajib alasan) / NA.",
      "Laporan kepatuhan menghitung persentase aktivitas wajib yang dijalankan.",
    ],
    rujukan: ["INM 10 — Kepatuhan terhadap alur klinis (clinical pathway)"],
  },
  cdss: {
    judul: "Aturan CDSS obat",
    ringkas: "Basis aturan interaksi, dosis maksimum, kelas terapi, dan obat high-alert.",
    langkah: [
      "Interaksi: tambahkan pasangan zat aktif & tingkat keparahan. Nama zat dinormalisasi otomatis (mis. Aspirin → asam asetilsalisilat).",
      "Dosis: isi batas sekali minum, harian, dan dosis anak per kg/hari.",
      "Atribut obat: kelas terapi dipakai untuk deteksi duplikasi; tandai obat high-alert.",
      "Log override: tinjau secara berkala oleh Komite Farmasi & Terapi.",
    ],
    aturan: ["Isi basis aturan harus diverifikasi apoteker klinis/KFT sebelum dipakai."],
  },
  koreksi: {
    judul: "Koreksi data",
    ringkas: "Memperbaiki waktu registrasi/pelayanan/tindakan yang salah input, dengan jejak audit.",
    langkah: ["Cari kunjungan.", "Pilih data yang dikoreksi, isi waktu baru dan alasan (minimal 10 karakter).", "Simpan — nilai lama & baru tercatat permanen."],
    aturan: [
      "Ditolak bila tagihan sudah LUNAS atau klaim JKN sudah final/terkirim (kecuali Super Admin).",
      "Urutan waktu harus logis (daftar ≤ mulai ≤ selesai) dan tidak di masa depan.",
    ],
    rujukan: ["Permenkes 24/2022 Pasal tentang pembetulan rekam medis"],
  },
  askep: {
    judul: "Asuhan keperawatan (SDKI–SLKI–SIKI)",
    ringkas: "Diagnosis, luaran, intervensi, implementasi, dan evaluasi keperawatan.",
    langkah: [
      "Pilih diagnosis keperawatan (SDKI). Luaran (SLKI) & intervensi (SIKI) terkait disarankan otomatis.",
      "Tetapkan skor awal & target tiap kriteria hasil (skala 1–5) dan target waktu.",
      "Catat implementasi setiap tindakan dan evaluasi SOAP per shift.",
      "Evaluasi TERATASI menutup rencana secara otomatis.",
    ],
    rujukan: ["Standar SDKI, SLKI, SIKI — DPP PPNI"],
  },
  bmhp: {
    judul: "Pemakaian BMHP",
    ringkas: "Bahan medis habis pakai & alkes per kunjungan — memotong stok unit dan masuk tagihan.",
    langkah: ["Pilih barang dari stok unit, isi jumlah, simpan.", "Salah input? Gunakan Retur dengan alasan — stok & tagihan dikembalikan."],
    aturan: ["Obat tidak dicatat di sini (gunakan resep).", "Retur ditolak bila tagihan sudah difinalkan kasir."],
  },
} satisfies Record<string, HelpTopic>;

export type HelpKey = keyof typeof HELP;
