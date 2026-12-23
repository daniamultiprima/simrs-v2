-- =============================================================================
--  615 — LAPISAN FHIR R4 INTERNAL BACA-SAJA (mesin-ke-mesin) — backlog P2-19.
--
--  Klien API (aplikasi/sistem lain di lingkungan RS: TTE, E-Klaim bridging, data
--  warehouse, aplikasi mitra) membaca Patient / Encounter / Composition /
--  DocumentReference lewat /api/v1/fhir/r4 dengan token OAuth2 client-credentials
--  (RFC 6749 §4.4) atau API key. Dasar: HL7 FHIR R4 (https://hl7.org/fhir/R4/),
--  SMART App Launch v2 "system scopes" (https://hl7.org/fhir/smart-app-launch/scopes-and-launch-context.html),
--  SEB 2431/2026 (API M2M berbasis FHIR antar RME–TTE–SATUSEHAT–E-Klaim).
--
--  KEAMANAN:
--   - Secret klien TIDAK disimpan: hanya HMAC-SHA256(pepper turunan APP_KEY, secret).
--     Secret acak 256-bit ditampilkan SEKALI saat dibuat / dirotasi.
--   - Token akses = JWT HS256 berumur pendek (15 menit) dengan kunci turunan APP_KEY
--     yang BERBEDA dari kunci JWT sesi pengguna. Token yang terbit sebelum
--     `token_berlaku_sejak` (rotasi/cabut) ditolak.
--   - Setiap pembacaan dicatat di fhir_akses_log (jejak akses RM untuk klien API,
--     setara akses_rm_log untuk pengguna); penerbitan token & perubahan klien di audit_log.
-- =============================================================================

CREATE TABLE IF NOT EXISTS fhir_api_klien (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_id            VARCHAR(40)  NOT NULL COMMENT 'Pengenal publik klien (fhc_…)',
  secret_hash          CHAR(64)     NOT NULL COMMENT 'HMAC-SHA256 (hex) dari secret — secret asli tidak disimpan',
  secret_akhir         CHAR(4)      NOT NULL COMMENT '4 karakter terakhir secret (penanda di UI)',
  nama                 VARCHAR(120) NOT NULL,
  deskripsi            VARCHAR(500) NULL COMMENT 'Sistem/pemilik, tujuan pemakaian, dasar PKS',
  scopes               JSON         NOT NULL COMMENT 'Daftar scope yang diizinkan, mis. ["system/Patient.read"]',
  ip_izin              JSON         NULL COMMENT 'Daftar IP/CIDR yang boleh memakai klien (kosong = semua)',
  aktif                TINYINT(1)   NOT NULL DEFAULT 1,
  kedaluwarsa_at       DATETIME     NULL COMMENT 'Klien tidak berlaku setelah waktu ini',
  token_berlaku_sejak  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'Token yang terbit sebelum ini ditolak (rotasi/cabut)',
  terakhir_dipakai_at  DATETIME     NULL,
  dicabut_at           DATETIME     NULL,
  alasan_cabut         VARCHAR(255) NULL,
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fhirklien_client (client_id),
  KEY idx_fhirklien_aktif (aktif, dicabut_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jejak akses data pasien oleh klien API (satu baris per permintaan).
CREATE TABLE IF NOT EXISTS fhir_akses_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  klien_id      BIGINT UNSIGNED NULL,
  client_id     VARCHAR(40)  NULL,
  aksi          VARCHAR(20)  NOT NULL COMMENT 'TOKEN | READ | SEARCH | BINARY | DITOLAK',
  resource      VARCHAR(40)  NULL,
  resource_id   VARCHAR(64)  NULL COMMENT 'ID opak FHIR',
  parameter     VARCHAR(500) NULL COMMENT 'Parameter pencarian (tanpa rahasia)',
  pasien_ids    JSON         NULL COMMENT 'ID internal pasien yang datanya dikembalikan',
  jumlah        INT          NOT NULL DEFAULT 0,
  status_http   SMALLINT     NOT NULL,
  ip            VARCHAR(45)  NULL,
  request_id    VARCHAR(64)  NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_fhirakses_klien (klien_id, created_at),
  KEY idx_fhirakses_waktu (created_at),
  CONSTRAINT fk_fhirakses_klien FOREIGN KEY (klien_id) REFERENCES fhir_api_klien(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
