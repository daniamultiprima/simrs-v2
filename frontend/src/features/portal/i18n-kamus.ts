/**
 * KAMUS TERJEMAHAN PORTAL PASIEN (Indonesia → Inggris) — N3-18.
 *
 * Kunci = teks Indonesia PERSIS seperti yang dikirim ke `t()` atau pesan galat dari server
 * (modules/portal, payment-gateway/pg.portal, pdp-portal). Teks komponen umumnya diberi
 * terjemahan langsung lewat argumen ke-2 `t("…", "…")`; kamus ini untuk:
 *  - pesan galat server yang diterjemahkan lewat `galat(e)`;
 *  - istilah yang dipakai berulang (jenis kunjungan, status, nama entitas pada "… tidak ditemukan").
 * Teks yang tidak ada di kamus ditampilkan dalam Bahasa Indonesia (tidak pernah kosong).
 */
export const KAMUS_EN: Readonly<Record<string, string>> = {
  // ---- Istilah umum -------------------------------------------------------------
  "Rawat jalan": "Outpatient",
  IGD: "Emergency",
  "Rawat inap": "Inpatient",
  Farmasi: "Pharmacy",
  Laboratorium: "Laboratory",
  Radiologi: "Radiology",
  Lab: "Lab",
  Tunai: "Cash",
  "Kartu debit": "Debit card",
  "Kartu kredit": "Credit card",
  Transfer: "Bank transfer",
  QRIS: "QRIS",
  "Pembayaran online": "Online payment",
  Administrasi: "Administration",
  Tindakan: "Procedures",
  Obat: "Medication",
  Kamar: "Room",
  Lainnya: "Other",
  "Laki-laki": "Male",
  Perempuan: "Female",

  // ---- Nama entitas pada pesan "<X> tidak ditemukan" -------------------------------
  "Akses keluarga": "Family access",
  Booking: "Booking",
  "Data keluarga (periksa No. RM & tanggal lahir)": "Family member data (check the MR number & date of birth)",
  Hasil: "Result",
  Jadwal: "Schedule",
  "Keluarga/wali": "Family member/guardian",
  "Kode booking": "Booking code",
  "Materi edukasi": "Education material",
  Order: "Order",
  Pasien: "Patient",
  Pengingat: "Reminder",
  "Permintaan resep ulang": "Repeat prescription request",
  "Resep asal": "Original prescription",
  Surat: "Letter",
  Tagihan: "Bill",
  "Transaksi pembayaran online": "Online payment transaction",
  Data: "Data",

  // ---- Pesan galat server (login & sesi) -----------------------------------------
  "Kode salah atau sudah kedaluwarsa": "The code is incorrect or has expired",
  "Sesi portal berakhir, silakan masuk kembali": "Your portal session has ended, please sign in again",
  "Silakan masuk ke portal pasien": "Please sign in to the patient portal",
  "Terlalu banyak permintaan kode. Coba lagi 15 menit lagi.": "Too many code requests. Please try again in 15 minutes.",
  "Terlalu banyak percobaan. Coba lagi nanti.": "Too many attempts. Please try again later.",
  "Terlalu banyak percobaan, tunggu sebentar": "Too many attempts, please wait a moment",
  "Terlalu banyak permintaan. Coba lagi nanti.": "Too many requests. Please try again later.",
  "Jika data cocok, kode masuk telah dikirim ke kontak yang terdaftar di rumah sakit. Bila tidak menerima kode, hubungi bagian pendaftaran.":
    "If the details match, a sign-in code has been sent to the contact registered at the hospital. If you do not receive the code, please contact the registration desk.",
  "Akses keluarga sudah tidak berlaku. Anda kembali ke akun sendiri.": "Family access is no longer valid. You are back in your own account.",
  "Akses keluarga tidak berlaku (dicabut, kedaluwarsa, atau belum diterima)": "Family access is not valid (revoked, expired, or not yet accepted)",
  "Hak atas data pribadi hanya dapat diajukan pasien sendiri. Kembali ke akun Anda.": "Personal data rights can only be exercised by the patients themselves. Please return to your own account.",
  "Kembali ke akun Anda sendiri untuk mengubah pengaturan ini": "Return to your own account to change this setting",
  "Data yang diisi belum benar": "Some of the information entered is not valid",
  "Terjadi kesalahan": "Something went wrong",
  "Tidak dapat terhubung. Periksa koneksi internet Anda.": "Unable to connect. Please check your internet connection.",
  "Layanan sedang sibuk. Coba beberapa saat lagi.": "The service is busy. Please try again shortly.",
  "Permintaan gagal": "The request failed",

  // ---- Pesan galat server (booking, resep ulang, pengingat, keluarga, pengaduan) ----
  "Cara bayar tidak valid": "Invalid payment method",
  "Dokter tidak praktik pada hari tersebut": "The doctor does not practise on that day",
  "Jam praktik hari ini sudah selesai": "Today's practice hours are over",
  "Pasien JKN/BPJS mendaftar melalui aplikasi Mobile JKN": "JKN/BPJS patients must register through the Mobile JKN app",
  "Tanggal tersebut hari libur": "That date is a public holiday",
  "Unit tidak valid": "Invalid clinic",
  "Booking sudah check-in": "This booking has already been checked in",
  "Booking sudah diproses": "This booking has already been processed",
  "Booking tidak dapat dibatalkan": "This booking cannot be cancelled",
  "Booking telekonsultasi tidak perlu check-in — sesi dimulai dari ruang video (menu Telekonsultasi di portal)":
    "Teleconsultation bookings do not need check-in — the session starts from the video room (Teleconsultation menu in the portal)",
  "Dokter berhalangan praktik hari ini. Silakan ke loket pendaftaran untuk dialihkan ke dokter lain.":
    "The doctor is unavailable today. Please go to the registration desk to be transferred to another doctor.",
  "Dokter tidak praktik pada tanggal tersebut. Silakan pilih jadwal lain.": "The doctor does not practise on that date. Please choose another schedule.",
  "Kuota booking online untuk jadwal ini sudah penuh": "The online booking quota for this schedule is full",
  "Maksimal 3 booking aktif. Batalkan booking lain terlebih dahulu.": "A maximum of 3 active bookings is allowed. Please cancel another booking first.",
  "Hanya obat kronis dari resep tersebut yang dapat diminta ulang": "Only chronic medications from that prescription can be requested again",
  "Obat tidak ditemukan": "Medication not found",
  "Resep tersebut sudah dibatalkan": "That prescription has been cancelled",
  "Tanggal ambil tidak boleh sebelum hari ini": "The pick-up date cannot be before today",
  "Permintaan tidak dapat dibatalkan (sudah diputuskan atau bukan milik Anda)": "The request cannot be cancelled (already decided or not yours)",
  "Permintaan sudah diputuskan / dibatalkan": "The request has already been decided / cancelled",
  "Status permintaan berubah, muat ulang": "The request status has changed, please reload",
  "Pengingat maksimal 1 tahun": "Reminders can last at most 1 year",
  "Tanggal mulai tidak boleh sebelum hari ini": "The start date cannot be before today",
  "Tanggal selesai tidak boleh sebelum tanggal mulai": "The end date cannot be before the start date",
  "Maksimal 10 pengingat aktif": "A maximum of 10 active reminders is allowed",
  "Masa berlaku maksimal 5 tahun": "The validity period can be at most 5 years",
  "Pasien dan keluarga tidak boleh orang yang sama": "The patient and the family member cannot be the same person",
  "Tanggal berlaku tidak boleh sebelum hari ini": "The validity date cannot be before today",
  "Tidak dapat memberi akses ke diri sendiri": "You cannot grant access to yourself",
  "Keluarga ini sudah memiliki akses / undangan yang masih berlaku": "This family member already has valid access / an active invitation",
  "Undangan tidak ditemukan atau sudah dijawab": "The invitation was not found or has already been answered",
  "Tidak ada perubahan": "No changes",
  "Maksimal 3 pengaduan per 24 jam. Pengaduan Anda sebelumnya sedang ditindaklanjuti.": "A maximum of 3 complaints per 24 hours. Your previous complaint is being followed up.",
};
