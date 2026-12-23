-- =============================================================================
-- 832 — PEMENUHAN SATUSEHAT SECURITY SELF-ASSESSMENT (template Vendor On-Premises / SaaS)
--
-- Dasar: "SATUSEHAT – Security Self-Assessment Scoring Matrix (Vendor)" Kemenkes (kontrol
-- monitoring akses data sensitif, logging transaksi API, hashing password, enkripsi at rest,
-- pembatasan akses berbasis IP).
--
--   keamanan_anomali      temuan deteksi otomatis pola akses rekam medis tidak wajar
--                         (modules/keamanan/anomali.js) + tinjauan petugas keamanan
--   integrasi_log.klien   identitas klien API (client ID / kode klien; BUKAN rahasia) per transaksi
--   ssa_kontrol           butir periksa otomatis baru (hash password, enkripsi at rest, anomali,
--                         IP admin, SBOM) + cek otomatis hash untuk V2.4.1
-- Idempoten.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS keamanan_anomali (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis           ENUM('VOLUME_AKSES_RM','CETAK_MASSAL','BTG_BERULANG') NOT NULL,
  tingkat         ENUM('PERINGATAN','KRITIS') NOT NULL DEFAULT 'PERINGATAN',
  pengguna_id     BIGINT UNSIGNED NOT NULL,
  nilai           INT UNSIGNED NOT NULL COMMENT 'Jumlah terukur (pasien berbeda / akses darurat) dalam jendela',
  ambang          INT UNSIGNED NOT NULL COMMENT 'Ambang yang berlaku saat terdeteksi',
  jendela_menit   INT UNSIGNED NOT NULL,
  mulai           DATETIME     NOT NULL COMMENT 'Akses pertama dalam jendela',
  selesai         DATETIME     NOT NULL COMMENT 'Akses terakhir yang terhitung',
  ip_terakhir     VARCHAR(45)  NULL,
  status          ENUM('BARU','DITINJAU') NOT NULL DEFAULT 'BARU',
  hasil_tinjau    ENUM('WAJAR','TINDAK_LANJUT') NULL,
  catatan_tinjau  VARCHAR(1000) NULL,
  ditinjau_oleh   BIGINT UNSIGNED NULL,
  ditinjau_at     DATETIME     NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kan_status (status, created_at),
  KEY idx_kan_pengguna (pengguna_id, jenis, created_at),
  CONSTRAINT fk_kan_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Indeks pendukung deteksi (pengguna + aksi + waktu) — akses_rm_log sudah punya (pengguna_id, created_at).
SET @ada := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'akses_darurat' AND index_name = 'idx_btg_waktu');
SET @sql := IF(@ada = 0, 'ALTER TABLE akses_darurat ADD KEY idx_btg_waktu (created_at, pengguna_id)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- ---- integrasi_log: identitas klien API --------------------------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'integrasi_log' AND column_name = 'klien');
SET @sql := IF(@ada = 0, "ALTER TABLE integrasi_log ADD COLUMN klien VARCHAR(100) NULL COMMENT 'Identitas klien API (client ID / kode klien) — bukan rahasia' AFTER endpoint", 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- ---- Katalog self security assessment ----------------------------------------------------------------
UPDATE ssa_kontrol SET cek_otomatis = 'hash_password',
       panduan_bukti = 'bcrypt cost 12; MD5 warisan v1 dibungkus bcrypt (bmd5:) — cek otomatis: 0 hash MD5 polos'
 WHERE kode = 'V2.4.1';

INSERT IGNORE INTO ssa_kontrol (kode, sumber, bab, judul, panduan_bukti, cek_otomatis, urutan) VALUES
('SS-IP', 'INTERNAL', 'SATUSEHAT Security Assessment', 'Akses akun ber-hak administratif dibatasi berdasarkan alamat IP (allowlist).', 'Konsol Super Admin → Keamanan → Pembatasan IP akun admin (daftar IP/CIDR terisi)', 'admin_ip', 3001),
('SS-ENK', 'INTERNAL', 'SATUSEHAT Security Assessment', 'Data sensitif dienkripsi saat disimpan (encryption at rest) di basis data; backup terenkripsi.', 'node scripts/enkripsi-db.js --json (semua tabel ENCRYPTION=Y, redo/undo terenkripsi) + backup terenkripsi (BACKUP_KEY)', 'enkripsi_db', 3002),
('SS-ANM', 'INTERNAL', 'SATUSEHAT Security Assessment', 'Akses data sensitif dimonitor untuk mendeteksi anomali (akses massal, cetak massal, akses darurat berulang) dan ditinjau.', 'Keamanan & Audit → Anomali akses (deteksi aktif, tidak ada temuan lama belum ditinjau)', 'anomali_akses', 3003),
('SS-SBOM', 'INTERNAL', 'SATUSEHAT Security Assessment', 'Daftar komponen perangkat lunak (SBOM) dipelihara dan dependensi dipatch berkala.', 'docs/keamanan-satusehat/sbom/*.cdx.json (npm sbom, CycloneDX) + job CI "keamanan" (npm audit, gitleaks) + Dependabot', NULL, 3004);
