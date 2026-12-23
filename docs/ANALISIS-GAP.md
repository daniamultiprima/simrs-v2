# Analisis Gap & Riset Pembanding — SIMRS v2

Tujuan: memastikan **semua fitur v1 (non-daerah)** sudah ada di v2, lalu menambah
fitur yang membuat SIMRS populer di pasar, dengan **keamanan sebagai prioritas nomor 1**.

## A. Fitur v1 yang belum ada di v2 (non-daerah)

Hasil pemetaan ±1.300 endpoint & seluruh menu v1 terhadap v2.

> **Status:** seluruh butir A1–A19, B1–B8, dan C sudah dikerjakan & diuji (lihat laporan akhir di README).

| # | Fitur v1 | Status v2 sebelum fase ini | Tindak lanjut |
|---|---|---|---|
| A1 | Patologi Anatomi, Mikrobiologi (kultur & sensitivitas), Endoskopi (gambar + keterangan) | Penunjang hanya LAB & RADIOLOGI | Tambah jenis penunjang PA, MIKRO, ENDOSKOPI + hasil khusus (antibiogram, makroskopis/mikroskopis, galeri gambar ber-caption) |
| A2 | Hemodialisa (asesmen awal HD, observasi program dialisis) | Belum | Unit HD: jadwal & mesin, formulir HD, observasi intradialisis |
| A3 | MCU (antrean, kasir, pelayanan, verifikasi, riwayat) | Belum | Modul MCU: paket per perusahaan, alur multi-pos, kesimpulan fit/unfit, sertifikat, rekap perusahaan |
| A4 | Paket lab / paket tindakan | Belum | Master paket layanan (bundle) untuk order & billing cepat |
| A5 | Integrasi alat lab ("Kirim HIS/LIS", status LIS) | Belum | API masuk LIS (HL7-like JSON, ditandatangani HMAC) → hasil lab otomatis |
| A6 | Konsul antar poli/dokter & jawaban konsul | Belum | Modul konsultasi (permintaan → jawaban → tindak lanjut) di RME |
| A7 | Penggunaan alkes/BMHP per pasien, retur alkes | Hanya via resep | Pemakaian BMHP di RME: potong stok depo/ruangan + tagihan otomatis, retur |
| A8 | Implementasi asuhan keperawatan, pengkajian harian | Template umum | Asuhan keperawatan SDKI–SLKI–SIKI (diagnosis, luaran, intervensi, implementasi, evaluasi) |
| A9 | Lembar visite dokter RI, kehadiran dokter (hadir/cuti) | Belum | Visite DPJP (jam visite, INM 7) & status kehadiran dokter → sinkron jadwal Mobile JKN |
| A10 | Verif CPPT / Verif CPPT PJRM (layar daftar) | API ada, halaman belum | Halaman verifikasi massal untuk DPJP |
| A11 | Catatan kebidanan, EWS dewasa, kriteria masuk/keluar ICU, severity, PRMRJ, hasil penunjang RS lain, surat pengantar dirawat | Sebagian (form dinamis) | Tambah template: partograf/catatan kebidanan, PEWS & MEOWS, kriteria ICU, PRMRJ, transfer pasien; lampiran hasil luar di RME |
| A12 | Edit tanggal registrasi/tindakan (koreksi) | Belum | Koreksi data oleh Admin RS dengan alasan wajib & audit |
| A13 | Diskon, perusahaan/CR, aturan plafon peserta perusahaan | Penjamin sederhana | Kontrak penjamin: diskon per kategori, plafon, hak kelas, eksklusi, masa berlaku, tagihan kolektif |
| A14 | Margin tunai vs non-tunai | Satu harga jual | Harga obat per jenis penjamin |
| A15 | Resep obat kronis 23 hari (billing obat23) | Belum | Obat kronis JKN (7 hari INA-CBG + 23 hari Apotek Online) |
| A16 | Limit price BPJS RJ | Belum | Monitoring biaya berjalan vs estimasi tarif klaim (peringatan) |
| A17 | Laporan: pemeriksaan lab/penunjang, obat retur/expired/rusak, rekap dokter, kamar detail, pasien pulang RI, No. RM terakhir | Sebagian | Tambah laporan |
| A18 | Daftar referensi, daftar aplikasi, link COVID/perpustakaan | — | Sudah: tautan kustom di Konsol Super Admin → Menu |
| A19 | Running text layar antrean | Ada | Dapat diatur dari pengaturan |

Tidak dipindahkan (khusus daerah / sudah usang): SIMKEUDA/BLUD, SIBAJA, golongan PNS/eselon,
modul COVID khusus (PCR, deteksi dini, transmisi lokal — pemeriksaan PCR tetap bisa sebagai layanan lab).

## B. Riset SIMRS pembanding

| Produk | Jenis | Kelebihan | Kekurangan (dari jurnal/ulasan) |
|---|---|---|---|
| SIMRS Khanza | Open source (desktop Java) | Gratis, modul sangat lengkap, komunitas besar, bridging VClaim | UI lama & berat, usability "poor" (SUS 26 di salah satu RSUD), terlalu banyak kolom, tanpa menu bantuan, butuh tim IT kuat, sinkron SIRS 6.3 bermasalah, SATUSEHAT/Antrol belum built-in |
| SIMGOS v2 (Kemenkes) | Gratis dari pemerintah | Sesuai metadata Kemenkes, RL built-in, SATUSEHAT & BPJS | Kustomisasi terbatas, pengembangan lambat, dukungan terbatas, kurang cocok RS swasta |
| SaaS komersial (Trustmedis, KMS, Kardia HIS, MedMinutes, Aviat, dll.) | Cloud berlangganan | Akses web di mana saja, update otomatis, dashboard, BPJS lengkap (VClaim, Antrol, iCare), audit klaim, CDSS/AI, TTE, audit trail tamper-proof | Biaya bulanan, vendor lock-in, kustomisasi alur terbatas (multi-tenant), bergantung internet |

**Mengapa banyak dipakai:** (1) bridging BPJS & SATUSEHAT lengkap — syarat bertahan secara finansial
& akreditasi; (2) gratis/terjangkau; (3) alur end-to-end dari pendaftaran sampai klaim; (4) akses web/mobile;
(5) dukungan & pembaruan mengikuti regulasi.

**Keluhan utama pengguna (jurnal HOT-Fit/TAM/SUS):** tampilan rumit & banyak isian, lambat/gangguan
jaringan, tidak ada panduan, pelatihan kurang, data ganda/isi ulang, laporan eksternal tidak sinkron.

**Fitur yang diadopsi ke v2 (yang belum ada):**
1. iCare JKN, audit klaim pra-kirim, aging klaim & batas waktu pengajuan, CMI, peringatan obat non-FORNAS.
2. Closed-loop medication: e-resep → telaah → penyerahan → **pemberian obat di ruangan dengan scan gelang (eMAR/BCMA, prinsip 6 benar)** + rekonsiliasi obat.
3. CDSS dasar: interaksi obat, duplikasi terapi, dosis maksimum, alergi, peringatan nilai kritis.
4. Clinical pathway (INM 10) & template CPPT/teks cepat.
5. Portal pasien (PWA): booking non-JKN, lacak antrean, riwayat & hasil yang sudah divalidasi, tagihan.
6. Pusat notifikasi WhatsApp/email: pengingat kontrol H-1, hasil siap, panggilan antrean.
7. **Audit trail anti-manipulasi** (hash berantai) — setara "blockchain audit" vendor komersial, tanpa biaya.
8. Bantuan kontekstual di setiap halaman (mengatasi keluhan "tidak ada panduan").

## C. Keamanan (prioritas nomor 1)

Mengacu Permenkes 24/2022 (keamanan, keutuhan, kerahasiaan, ketersediaan RME + cadangan), UU 27/2022 PDP,
kontrol ISO/IEC 27001:2022, OWASP ASVS/API Top 10, dan ancaman nyata (ransomware RS 2025–2026).

| Area | Sudah | Ditambahkan fase ini |
|---|---|---|
| Autentikasi | bcrypt, lockout, rate limit, refresh berotasi, logout idle | **2FA TOTP** (wajib untuk Super Admin/Admin RS bisa diatur), daftar & cabut sesi aktif |
| Otorisasi | RBAC + hierarki, cek izin tiap endpoint | **Pembatasan unit** (pengguna hanya melihat pasien unitnya) di worklist, **pasien rahasia/VIP + break-the-glass** dengan alasan |
| Kerahasiaan | Kredensial terenkripsi AES-256-GCM | **Masking** NIK/HP untuk peran tanpa hak; log akses baca rekam medis (siapa membuka RM pasien) |
| Integritas | Transaksi, FK, soft delete RM | **Audit log hash berantai** + verifikasi integritas; idempotency key pembayaran |
| API | Validasi Zod, CSRF header, CORS, helmet, batas body | **CSP & security header Next**, rate limit per pengguna, request-id, API masuk (LIS/WS RS) ditandatangani HMAC/token, penolakan field asing |
| Ketersediaan | — | **Backup otomatis terenkripsi** + rotasi + uji restore, panduan pemulihan bencana |
| Tata kelola | Audit log | Dokumen kebijakan keamanan, pemetaan kontrol ISO 27001, checklist PSE Komdigi |
