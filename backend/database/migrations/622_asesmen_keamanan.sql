-- =============================================================================
-- 622 — SELF SECURITY ASSESSMENT & PENTEST (kredensialing FKRTL 2026)
--
-- Dasar: kriteria (re)kredensialing FKRTL 2026 (self security assessment & uji penetrasi
-- pihak ketiga — sumber sekunder, verifikasi); OWASP Application Security Verification
-- Standard (ASVS) 4.0.3 Level 2; ISO/IEC 27001:2022 A.8.8 (kerentanan teknis) & A.8.29
-- (pengujian keamanan).
--
--   ssa_kontrol   katalog butir periksa (ASVS L2 terpilih + kredensialing + internal) — dapat
--                 ditambah RS; `cek_otomatis` = bukti dihitung sistem saat asesmen dibuka
--   ssa_asesmen   satu putaran asesmen (mis. semester), skor kepatuhan
--   ssa_hasil     hasil per butir + bukti (teks & lampiran entitas 'ssa_hasil')
--   keamanan_pentest  jadwal & laporan uji penetrasi / VA (lampiran 'keamanan_pentest')
--   keamanan_temuan   temuan (dari pentest / asesmen) + status remediasi & tenggat per tingkat
-- Idempoten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS ssa_kontrol (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode          VARCHAR(30)  NOT NULL UNIQUE,
  sumber        ENUM('ASVS','KREDENSIALING','INTERNAL') NOT NULL,
  bab           VARCHAR(120) NOT NULL,
  judul         VARCHAR(500) NOT NULL,
  panduan_bukti VARCHAR(500) NULL COMMENT 'Bukti yang diharapkan auditor',
  cek_otomatis  VARCHAR(40)  NULL COMMENT 'Kunci pemeriksaan otomatis (modules/asesmen-keamanan)',
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  urutan        INT          NOT NULL DEFAULT 0,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ssa_asesmen (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_asesmen    VARCHAR(30)  NOT NULL UNIQUE,
  judul         VARCHAR(200) NOT NULL,
  periode       VARCHAR(40)  NOT NULL COMMENT 'mis. Semester II 2026',
  status        ENUM('BERJALAN','SELESAI','BATAL') NOT NULL DEFAULT 'BERJALAN',
  penanggung_jawab VARCHAR(150) NULL,
  ringkasan     VARCHAR(2000) NULL,
  skor          DECIMAL(5,2) NULL COMMENT '% butir memenuhi (sebagian = 0,5) dari butir yang berlaku',
  dibuat_by     BIGINT UNSIGNED NULL,
  selesai_by    BIGINT UNSIGNED NULL,
  selesai_at    DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ssa_hasil (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  asesmen_id    BIGINT UNSIGNED NOT NULL,
  kontrol_id    BIGINT UNSIGNED NOT NULL,
  status        ENUM('BELUM','MEMENUHI','SEBAGIAN','TIDAK_MEMENUHI','TIDAK_BERLAKU') NOT NULL DEFAULT 'BELUM',
  bukti         VARCHAR(2000) NULL,
  catatan       VARCHAR(1000) NULL,
  hasil_otomatis JSON        NULL COMMENT 'Snapshot hasil cek otomatis saat dinilai',
  dinilai_by    BIGINT UNSIGNED NULL,
  dinilai_at    DATETIME     NULL,
  UNIQUE KEY uq_ssa_hasil (asesmen_id, kontrol_id),
  CONSTRAINT fk_ssah_asesmen FOREIGN KEY (asesmen_id) REFERENCES ssa_asesmen(id),
  CONSTRAINT fk_ssah_kontrol FOREIGN KEY (kontrol_id) REFERENCES ssa_kontrol(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS keamanan_pentest (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_pentest      VARCHAR(30)  NOT NULL UNIQUE,
  jenis           ENUM('PENTEST_EKSTERNAL','PENTEST_INTERNAL','VA_SCAN','AUDIT_KODE','REVIEW_KONFIGURASI') NOT NULL,
  pelaksana       VARCHAR(150) NOT NULL COMMENT 'Vendor / tim independen',
  independen      TINYINT(1)   NOT NULL DEFAULT 1,
  lingkup         VARCHAR(1000) NOT NULL,
  metodologi      VARCHAR(255) NULL COMMENT 'mis. OWASP WSTG 4.2, PTES, NIST SP 800-115',
  jadwal_mulai    DATE         NOT NULL,
  jadwal_selesai  DATE         NULL,
  status          ENUM('TERJADWAL','BERLANGSUNG','LAPORAN_DITERIMA','SELESAI','BATAL') NOT NULL DEFAULT 'TERJADWAL',
  laporan_diterima_at DATE     NULL,
  ringkasan       VARCHAR(2000) NULL,
  pentest_berikut DATE         NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS keamanan_temuan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_temuan       VARCHAR(30)  NOT NULL UNIQUE,
  pentest_id      BIGINT UNSIGNED NULL,
  asesmen_id      BIGINT UNSIGNED NULL,
  judul           VARCHAR(255) NOT NULL,
  deskripsi       TEXT         NULL,
  tingkat         ENUM('KRITIS','TINGGI','SEDANG','RENDAH','INFO') NOT NULL,
  cvss            DECIMAL(3,1) NULL,
  referensi       VARCHAR(255) NULL COMMENT 'CWE / ASVS / CVE',
  komponen        VARCHAR(255) NULL,
  rekomendasi     VARCHAR(2000) NULL,
  status          ENUM('TERBUKA','DALAM_PERBAIKAN','SELESAI_DIPERBAIKI','DIVERIFIKASI','DITERIMA_RISIKO','BUKAN_TEMUAN') NOT NULL DEFAULT 'TERBUKA',
  pic             VARCHAR(150) NULL,
  target_selesai  DATE         NULL,
  diperbaiki_at   DATETIME     NULL,
  diperbaiki_by   BIGINT UNSIGNED NULL,
  catatan_perbaikan VARCHAR(2000) NULL,
  diverifikasi_by BIGINT UNSIGNED NULL,
  diverifikasi_at DATETIME     NULL,
  alasan_terima_risiko VARCHAR(1000) NULL,
  risiko_disetujui_by BIGINT UNSIGNED NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ktem_status (status, tingkat, target_selesai),
  KEY idx_ktem_pentest (pentest_id),
  CONSTRAINT fk_ktem_pentest FOREIGN KEY (pentest_id) REFERENCES keamanan_pentest(id),
  CONSTRAINT fk_ktem_asesmen FOREIGN KEY (asesmen_id) REFERENCES ssa_asesmen(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Katalog butir periksa ---------------------------------------------------------
-- ASVS 4.0.3 L2 (butir terpilih yang relevan untuk SIMRS web/API; teks diringkas dalam Bahasa
-- Indonesia — rujuk teks resmi https://github.com/OWASP/ASVS/tree/v4.0.3 saat audit).
INSERT IGNORE INTO ssa_kontrol (kode, sumber, bab, judul, panduan_bukti, cek_otomatis, urutan) VALUES
('V1.1.2', 'ASVS', 'V1 Arsitektur', 'Pemodelan ancaman dilakukan untuk setiap perubahan desain/sprint.', 'Dokumen model ancaman (KEAMANAN.md §1) & catatan tinjauan', NULL, 101),
('V1.4.1', 'ASVS', 'V1 Arsitektur', 'Kontrol akses ditegakkan di lapisan layanan tepercaya (server), bukan hanya di klien.', 'Uji akses langsung ke API tanpa izin → 403', NULL, 102),
('V2.1.1', 'ASVS', 'V2 Autentikasi', 'Panjang kata sandi pengguna minimal 12 karakter (L2).', 'Pengaturan Keamanan → panjang minimal', 'password_min', 201),
('V2.1.7', 'ASVS', 'V2 Autentikasi', 'Kata sandi diperiksa terhadap daftar kata sandi bocor/umum.', 'Kebijakan & bukti uji', NULL, 202),
('V2.2.1', 'ASVS', 'V2 Autentikasi', 'Kontrol anti-otomasi efektif terhadap brute force / credential stuffing (rate limit, penguncian).', 'Rate limit login & penguncian akun aktif', 'lockout', 203),
('V2.4.1', 'ASVS', 'V2 Autentikasi', 'Kata sandi disimpan dengan fungsi hash satu arah bergaram yang disetujui (bcrypt/scrypt/Argon2/PBKDF2).', 'bcrypt cost 12 (ARSITEKTUR.md)', NULL, 204),
('V2.8.1', 'ASVS', 'V2 Autentikasi', 'OTP berbasis waktu memiliki masa berlaku terbatas dan tidak dapat dipakai ulang.', 'TOTP RFC 6238 anti-replay', NULL, 205),
('V3.2.1', 'ASVS', 'V3 Sesi', 'Token sesi baru dibuat setiap autentikasi berhasil.', 'Rotasi refresh token', NULL, 301),
('V3.3.1', 'ASVS', 'V3 Sesi', 'Logout & kedaluwarsa membatalkan token sesi sehingga tombol kembali tidak membuka sesi lama.', 'Uji logout + cabut sesi', NULL, 302),
('V3.3.2', 'ASVS', 'V3 Sesi', 'Sesi berakhir setelah tidak aktif (idle) dan ada batas waktu absolut.', 'Pengaturan logout idle', 'logout_idle', 303),
('V3.4.1', 'ASVS', 'V3 Sesi', 'Cookie sesi memakai atribut Secure (HTTPS).', 'COOKIE_SECURE=true di produksi', 'cookie_secure', 304),
('V3.4.2', 'ASVS', 'V3 Sesi', 'Cookie sesi memakai atribut HttpOnly.', 'Token di cookie httpOnly', NULL, 305),
('V3.4.3', 'ASVS', 'V3 Sesi', 'Cookie sesi memakai atribut SameSite.', 'SameSite=Lax/Strict', NULL, 306),
('V4.1.3', 'ASVS', 'V4 Kontrol Akses', 'Prinsip hak minimum (least privilege) diterapkan pada peran & izin.', 'Matriks peran-izin, pembatasan unit/depo', NULL, 401),
('V4.2.1', 'ASVS', 'V4 Kontrol Akses', 'Data sensitif & API terlindung dari IDOR (akses objek milik pihak lain).', 'assertAksesKunjungan/assertAksesPasien; uji IDOR', NULL, 402),
('V4.2.2', 'ASVS', 'V4 Kontrol Akses', 'Mekanisme anti-CSRF yang kuat untuk fungsi terautentikasi.', 'Header X-Requested-With wajib + SameSite', NULL, 403),
('V4.3.1', 'ASVS', 'V4 Kontrol Akses', 'Antarmuka administratif memakai autentikasi multi-faktor.', 'Admin (level ≥ 80) wajib & sudah 2FA', 'admin_2fa', 404),
('V5.1.3', 'ASVS', 'V5 Validasi', 'Semua masukan divalidasi dengan daftar izin (allow list) / skema ketat.', 'Skema Zod per endpoint', NULL, 501),
('V5.2.1', 'ASVS', 'V5 Validasi', 'Masukan HTML dari editor teks kaya disanitasi.', 'Sanitasi server', NULL, 502),
('V5.3.3', 'ASVS', 'V5 Validasi', 'Output di-escape sesuai konteks untuk mencegah XSS.', 'React escaping + CSP', NULL, 503),
('V5.3.4', 'ASVS', 'V5 Validasi', 'Kueri basis data memakai kueri berparameter / ORM (anti SQL injection).', 'Placeholder ? di seluruh kueri', NULL, 504),
('V6.2.1', 'ASVS', 'V6 Kriptografi', 'Modul kriptografi gagal secara aman dan galat ditangani tanpa membuka celah.', 'AES-256-GCM dengan tag autentikasi', NULL, 601),
('V6.4.1', 'ASVS', 'V6 Kriptografi', 'Rahasia dikelola dengan solusi manajemen kunci (vault), tidak di kode sumber.', 'Brankas kredensial (APP_KEY), BACKUP_KEY terpisah', NULL, 602),
('V7.1.1', 'ASVS', 'V7 Log & Galat', 'Kredensial & token sesi tidak pernah tercatat di log.', 'Sensor field sensitif di audit', NULL, 701),
('V7.2.1', 'ASVS', 'V7 Log & Galat', 'Semua keputusan autentikasi tercatat (berhasil & gagal).', 'login_log / audit LOGIN_GAGAL', NULL, 702),
('V7.3.3', 'ASVS', 'V7 Log & Galat', 'Log keamanan terlindung dari perubahan/penghapusan tidak sah.', 'Rantai hash audit utuh', 'audit_integritas', 703),
('V7.4.1', 'ASVS', 'V7 Log & Galat', 'Pesan galat generik dengan ID unik untuk penelusuran (tanpa detail teknis).', 'X-Request-Id di respons galat', NULL, 704),
('V8.1.1', 'ASVS', 'V8 Pelindungan Data', 'Data sensitif tidak di-cache di komponen server/proxy (Cache-Control no-store).', 'Header no-store pada portal & berkas', NULL, 801),
('V8.3.4', 'ASVS', 'V8 Pelindungan Data', 'Seluruh data sensitif teridentifikasi dan ada kebijakan penanganannya.', 'ROPA aktif per kegiatan pemrosesan', 'ropa_aktif', 802),
('V8.3.5', 'ASVS', 'V8 Pelindungan Data', 'Akses ke data sensitif diaudit (tanpa mencatat data sensitif itu sendiri).', 'Log akses RM', NULL, 803),
('V8.3.8', 'ASVS', 'V8 Pelindungan Data', 'Data pribadi sensitif tunduk pada klasifikasi retensi; data usang dihapus sesuai jadwal.', 'Modul Retensi & Pemusnahan RM', NULL, 804),
('V9.1.1', 'ASVS', 'V9 Komunikasi', 'TLS dipakai untuk seluruh konektivitas klien (tanpa fallback tidak aman).', 'HTTPS + HSTS aktif', NULL, 901),
('V9.2.1', 'ASVS', 'V9 Komunikasi', 'Koneksi ke server lain memakai sertifikat TLS tepercaya.', 'URL integrasi wajib HTTPS (assertUrlAman)', NULL, 902),
('V10.3.2', 'ASVS', 'V10 Kode Berbahaya', 'Aplikasi memakai perlindungan integritas kode/pustaka (lock file, SRI, sumber tepercaya).', 'package-lock.json & npm audit', NULL, 1001),
('V12.1.1', 'ASVS', 'V12 Berkas', 'Berkas besar ditolak (batas ukuran unggahan).', 'UPLOAD_MAX_MB', NULL, 1201),
('V12.4.1', 'ASVS', 'V12 Berkas', 'Berkas unggahan disimpan di luar web root dengan izin terbatas.', 'uploads/private + nama acak', NULL, 1202),
('V12.6.1', 'ASVS', 'V12 Berkas', 'Server hanya memanggil URL/host tujuan yang diizinkan (anti SSRF).', 'url-guard.js', NULL, 1203),
('V13.2.1', 'ASVS', 'V13 API', 'Metode HTTP RESTful divalidasi sesuai aksi & izin.', 'Uji metode tak terdaftar → 404/405', NULL, 1301),
('V14.2.1', 'ASVS', 'V14 Konfigurasi', 'Komponen/pustaka mutakhir & bebas kerentanan diketahui (npm audit berkala).', 'Laporan npm audit bulanan', NULL, 1401),
('V14.3.2', 'ASVS', 'V14 Konfigurasi', 'Mode debug server/framework nonaktif di produksi.', 'NODE_ENV=production', 'node_env', 1402),
('V14.4.3', 'ASVS', 'V14 Konfigurasi', 'Header Content-Security-Policy diterapkan.', 'Header CSP (KEAMANAN.md §2.5)', NULL, 1403),
('V14.4.5', 'ASVS', 'V14 Konfigurasi', 'Header Strict-Transport-Security diterapkan.', 'ENABLE_HSTS=true', NULL, 1404),
-- Kriteria kredensialing FKRTL 2026 (aspek keamanan & PDP; sumber sekunder — verifikasi juknis BPJS)
('KR-01', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Self security assessment SIMRS dilakukan berkala (minimal tahunan) dan didokumentasikan.', 'Asesmen ini + laporan bertanda tangan', NULL, 2001),
('KR-02', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Uji penetrasi oleh pihak independen dalam 12 bulan terakhir; temuan kritis/tinggi ditindaklanjuti.', 'Laporan pentest + status remediasi', 'pentest_12_bulan', 2002),
('KR-03', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'PKS dengan pihak ketiga pemroses data memuat klausul pelindungan data pribadi dan masih berlaku.', 'Register prosesor & PKS', 'pks_pdp', 2003),
('KR-04', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Pejabat Pelindungan Data Pribadi (DPO) ditunjuk dan kontaknya dipublikasikan.', 'SK penunjukan + kontak DPO di portal', 'dpo_terisi', 2004),
('KR-05', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Backup terenkripsi berjalan & uji pemulihan dilakukan berkala.', 'Status backup terakhir + berita acara uji restore', 'backup_terbaru', 2005),
('KR-06', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Prosedur downtime (MRMIK 13.1) tersedia, snapshot baca-saja aktif, dan latihan dilakukan.', 'Log downtime, snapshot terakhir', 'snapshot_downtime', 2006),
('KR-07', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Hak akses RME berbasis peran, log akses RM, dan penanganan pasien rahasia (BTG) berjalan.', 'Laporan akses RM & tinjauan BTG', NULL, 2007),
('KR-08', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Register insiden PDP & prosedur notifikasi 3×24 jam tersedia.', 'Register insiden & templat notifikasi', NULL, 2008),
('KR-09', 'KREDENSIALING', 'Kredensialing FKRTL 2026', 'Pelatihan kesadaran keamanan & PDP bagi pegawai minimal tahunan.', 'Daftar hadir / sertifikat diklat', NULL, 2009);
