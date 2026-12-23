-- =============================================================================
--  820 — TELEKONSULTASI MODE CHAT (pesan realtime pasien–dokter, seperti aplikasi konsultasi online)
--
--  tele_sesi.jenis  VIDEO (sesi lama, bawaan) | CHAT. Sesi CHAT: pasien memilih poli/dokter (atau dokter jaga)
--  → persetujuan telemedis → bayar di muka (bila diatur RS) → ruang chat DIBUKA otomatis (kunjungan RJ
--  cara_masuk TELEKONSULTASI terbentuk, sama dengan video) → balasan pertama dokter = BERLANGSUNG (batas
--  waktu dihitung sejak balasan pertama bila mode SEJAK_BALASAN) → dokter menutup (ringkasan) / tutup otomatis.
--  Transkrip chat (tele_chat_pesan) + lampiran (tabel `lampiran`, entitas 'tele_chat', folder privat) adalah
--  bagian rekam medis kunjungan tsb (Permenkes 24/2022): TIDAK ADA endpoint ubah/hapus pesan; isi pesan
--  tidak berubah setelah dikirim (hanya stempel diterima/dibaca yang diisi).
--  Idempoten.
-- =============================================================================
SET NAMES utf8mb4;

-- ---- tele_sesi: kolom jenis (+ pelebaran ENUM bila kolom lama belum memuat CHAT) -----------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tele_sesi' AND COLUMN_NAME = 'jenis');
SET @sql := IF(@ada = 0,
  "ALTER TABLE tele_sesi ADD COLUMN jenis ENUM('VIDEO','CHAT') NOT NULL DEFAULT 'VIDEO' COMMENT 'VIDEO = panggilan video; CHAT = konsultasi lewat pesan' AFTER no_sesi",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @tipe := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tele_sesi' AND COLUMN_NAME = 'jenis');
SET @sql := IF(@tipe IS NOT NULL AND @tipe NOT LIKE '%''CHAT''%',
  "ALTER TABLE tele_sesi MODIFY COLUMN jenis ENUM('VIDEO','CHAT') NOT NULL DEFAULT 'VIDEO' COMMENT 'VIDEO = panggilan video; CHAT = konsultasi lewat pesan'",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tele_sesi' AND COLUMN_NAME = 'chat_balas_at');
SET @sql := IF(@ada = 0,
  "ALTER TABLE tele_sesi
     ADD COLUMN chat_balas_at DATETIME NULL COMMENT 'CHAT: balasan pertama dokter' AFTER durasi_detik,
     ADD COLUMN chat_batas_at DATETIME NULL COMMENT 'CHAT: batas waktu sesi (NULL = sampai ditutup dokter)' AFTER chat_balas_at,
     ADD COLUMN chat_pengingat_at DATETIME NULL COMMENT 'CHAT: pengingat sesi hampir berakhir sudah dikirim' AFTER chat_batas_at,
     ADD COLUMN chat_dokter_diingatkan_at DATETIME NULL COMMENT 'CHAT: dokter sudah diingatkan karena belum membalas' AFTER chat_pengingat_at,
     ADD COLUMN ringkasan TEXT NULL COMMENT 'CHAT: ringkasan/saran dokter untuk pasien saat sesi ditutup' AFTER chat_dokter_diingatkan_at",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tele_sesi' AND INDEX_NAME = 'idx_tsesi_jenis');
SET @sql := IF(@ada = 0, 'ALTER TABLE tele_sesi ADD KEY idx_tsesi_jenis (jenis, status, nakes_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- Pesan chat (bagian rekam medis; tanpa hapus/ubah isi) ---------------------------------------------
CREATE TABLE IF NOT EXISTS tele_chat_pesan (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sesi_id      BIGINT UNSIGNED NOT NULL,
  pengirim     ENUM('PASIEN','DOKTER','SISTEM') NOT NULL,
  oleh_wali    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = dikirim keluarga/wali lewat akses keluarga portal',
  pengguna_id  BIGINT UNSIGNED NULL COMMENT 'akun petugas pengirim (pengirim DOKTER)',
  jenis        ENUM('TEKS','GAMBAR','DOKUMEN','SISTEM') NOT NULL DEFAULT 'TEKS',
  teks         TEXT         NULL,
  lampiran_id  BIGINT UNSIGNED NULL COMMENT 'lampiran.id (entitas tele_chat, entitas_id = sesi_id)',
  klien_id     VARCHAR(40)  NULL COMMENT 'id buatan klien — kirim ulang tidak menggandakan pesan',
  dikirim_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  diterima_at  DATETIME(3)  NULL,
  dibaca_at    DATETIME(3)  NULL,
  UNIQUE KEY uq_tcp_klien (sesi_id, pengirim, klien_id),
  KEY idx_tcp_sesi (sesi_id, id),
  KEY idx_tcp_belum (sesi_id, pengirim, dibaca_at),
  CONSTRAINT fk_tcp_sesi FOREIGN KEY (sesi_id) REFERENCES tele_sesi(id),
  CONSTRAINT fk_tcp_lampiran FOREIGN KEY (lampiran_id) REFERENCES lampiran(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Balasan cepat (template) dokter: pengguna_id NULL = template bersama RS ------------------------------
CREATE TABLE IF NOT EXISTS tele_chat_template (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id  BIGINT UNSIGNED NULL COMMENT 'NULL = template bersama (dikelola telekonsultasi.kelola)',
  judul        VARCHAR(60)  NOT NULL,
  teks         VARCHAR(1000) NOT NULL,
  urutan       INT          NOT NULL DEFAULT 0,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at   DATETIME     NULL,
  KEY idx_tct_pengguna (pengguna_id, deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO tele_chat_template (pengguna_id, judul, teks, urutan)
SELECT NULL, 'Salam pembuka', 'Halo, saya dokter yang akan menemani konsultasi Anda hari ini. Boleh diceritakan keluhan utamanya sejak kapan dan apa saja yang dirasakan?', 1
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM tele_chat_template WHERE pengguna_id IS NULL AND judul = 'Salam pembuka');
INSERT INTO tele_chat_template (pengguna_id, judul, teks, urutan)
SELECT NULL, 'Minta foto', 'Boleh dikirimkan foto bagian yang dikeluhkan? Gunakan cahaya yang cukup dan ambil dari jarak dekat.', 2
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM tele_chat_template WHERE pengguna_id IS NULL AND judul = 'Minta foto');
INSERT INTO tele_chat_template (pengguna_id, judul, teks, urutan)
SELECT NULL, 'Riwayat obat & alergi', 'Apakah ada obat yang sedang rutin diminum, dan apakah ada riwayat alergi obat atau makanan?', 3
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM tele_chat_template WHERE pengguna_id IS NULL AND judul = 'Riwayat obat & alergi');
INSERT INTO tele_chat_template (pengguna_id, judul, teks, urutan)
SELECT NULL, 'Tanda bahaya', 'Bila muncul sesak napas, nyeri dada, penurunan kesadaran, kejang, atau perdarahan hebat, segera ke IGD rumah sakit terdekat — jangan menunggu balasan chat.', 4
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM tele_chat_template WHERE pengguna_id IS NULL AND judul = 'Tanda bahaya');
INSERT INTO tele_chat_template (pengguna_id, judul, teks, urutan)
SELECT NULL, 'Resep elektronik', 'Resep elektronik sudah saya buat. Obat dapat diambil/dikirim sesuai layanan farmasi rumah sakit; detailnya tampil di portal pada menu Resep.', 5
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM tele_chat_template WHERE pengguna_id IS NULL AND judul = 'Resep elektronik');
INSERT INTO tele_chat_template (pengguna_id, judul, teks, urutan)
SELECT NULL, 'Perlu periksa langsung', 'Dari keluhan yang disampaikan, Anda perlu diperiksa langsung. Silakan booking kunjungan poli melalui portal atau datang ke rumah sakit.', 6
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM tele_chat_template WHERE pengguna_id IS NULL AND judul = 'Perlu periksa langsung');

-- Label cara masuk mencakup chat.
UPDATE referensi SET nama = 'Telekonsultasi (video/chat)' WHERE kategori = 'CARA_MASUK' AND kode = 'TELEKONSULTASI' AND nama = 'Telekonsultasi (video)';
