-- =============================================================================
-- 712 — CHATBOT WHATSAPP DUA ARAH & INBOX PETUGAS (N3-06) + KOMPLAIN DARI PORTAL/WA
--
-- Dasar:
--  - WhatsApp Business Platform: pesan bebas (non-template) hanya dalam jendela layanan 24 jam sejak
--    pesan terakhir pasien; webhook pesan masuk & status pengiriman diverifikasi tanda tangan
--    X-Hub-Signature-256 (HMAC-SHA256 App Secret).
--  - Permenkes 24/2022 RME & UU 27/2022 PDP: isi percakapan memuat data pribadi/kesehatan → hanya
--    petugas berizin (wa_inbox.*), identifikasi pasien wajib (nomor WA = No. HP terdaftar + tanggal lahir),
--    akses tercatat di audit.
--  - Permenkes 4/2018 Kewajiban RS & Pasien: RS wajib menyediakan sarana pengaduan; pengaduan dari
--    portal & WhatsApp masuk register komplain (bernomor tiket) yang sama.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS wa_percakapan (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  wa_id               VARCHAR(20)  NOT NULL COMMENT 'Nomor WhatsApp pengirim (62xxxxxxxxxx)',
  nama_profil         VARCHAR(100) NULL COMMENT 'Nama profil WhatsApp (tidak dipakai untuk identifikasi)',
  status              ENUM('BOT','MENUNGGU_PETUGAS','DILAYANI_PETUGAS') NOT NULL DEFAULT 'BOT',
  petugas_id          BIGINT UNSIGNED NULL,
  langkah             VARCHAR(40)  NULL COMMENT 'Langkah dialog chatbot',
  data                JSON         NULL COMMENT 'Konteks langkah (pilihan sementara)',
  pasien_id           BIGINT UNSIGNED NULL COMMENT 'Pasien terverifikasi (No. HP + tanggal lahir)',
  verifikasi_sampai   DATETIME     NULL,
  gagal_verifikasi    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  kunci_sampai        DATETIME     NULL COMMENT 'Dikunci setelah 3× gagal verifikasi',
  jendela_mulai       DATETIME     NULL COMMENT 'Awal jendela batas laju pesan masuk',
  jumlah_jendela      INT UNSIGNED NOT NULL DEFAULT 0,
  terakhir_masuk_at   DATETIME     NULL COMMENT 'Pesan terakhir dari pasien (jendela layanan 24 jam)',
  terakhir_keluar_at  DATETIME     NULL,
  belum_dibaca        INT UNSIGNED NOT NULL DEFAULT 0,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_wa_percakapan (wa_id),
  KEY idx_wa_percakapan_status (status, terakhir_masuk_at),
  CONSTRAINT fk_wa_percakapan_pasien  FOREIGN KEY (pasien_id)  REFERENCES pasien(id) ON DELETE SET NULL,
  CONSTRAINT fk_wa_percakapan_petugas FOREIGN KEY (petugas_id) REFERENCES pengguna(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wa_pesan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  percakapan_id   BIGINT UNSIGNED NOT NULL,
  arah            ENUM('MASUK','KELUAR') NOT NULL,
  pengirim        ENUM('PASIEN','BOT','PETUGAS') NOT NULL,
  wamid           VARCHAR(128) NULL COMMENT 'ID pesan WhatsApp (dedup webhook & status)',
  tipe            VARCHAR(20)  NOT NULL DEFAULT 'text',
  isi             TEXT         NULL,
  status          ENUM('DITERIMA','TERKIRIM','SAMPAI','DIBACA','GAGAL') NOT NULL,
  error           VARCHAR(255) NULL,
  pengguna_id     BIGINT UNSIGNED NULL COMMENT 'Petugas yang membalas',
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_wa_pesan_wamid (wamid),
  KEY idx_wa_pesan_percakapan (percakapan_id, id),
  CONSTRAINT fk_wa_pesan_percakapan FOREIGN KEY (percakapan_id) REFERENCES wa_percakapan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Komplain dari portal pasien & chatbot WhatsApp (nomor tiket = no_komplain).
ALTER TABLE komplain
  MODIFY COLUMN kanal ENUM('LANGSUNG','TELEPON','WHATSAPP','EMAIL','MEDSOS','KOTAK_SARAN','SURVEI','PORTAL','LAINNYA') COLLATE utf8mb4_unicode_ci NOT NULL,
  ADD COLUMN pelapor_pasien_id BIGINT UNSIGNED NULL COMMENT 'Akun portal pengirim (pasien sendiri / keluarga berizin)' AFTER pasien_id,
  ADD COLUMN wa_percakapan_id BIGINT UNSIGNED NULL COMMENT 'Percakapan chatbot WA asal pengaduan' AFTER pelapor_pasien_id,
  ADD KEY idx_komplain_pasien (pasien_id, diterima_at),
  ADD KEY idx_komplain_pelapor (pelapor_pasien_id);
