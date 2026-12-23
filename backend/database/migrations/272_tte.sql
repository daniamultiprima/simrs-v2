-- =============================================================================
-- 272 — TANDA TANGAN ELEKTRONIK TERSERTIFIKASI (TTE) & VERIFIKASI NIK DUKCAPIL
--
-- TTE: Permenkes 24/2022 Ps. 31 (RME dapat dilengkapi tanda tangan elektronik),
-- PP 71/2019 Ps. 59–60 (TTE tersertifikasi = memakai sertifikat elektronik dari PSrE
-- Indonesia), SEB Kemenkes–BPJS HK.02.02/D/2431/2026 (resume medis/ringkasan pulang
-- untuk klaim JKN wajib ber-TTE tersertifikasi; RS pemerintah memakai BSrE–BSSN).
--
-- Passphrase/PIN penanda tangan TIDAK PERNAH disimpan atau dicatat di log.
-- =============================================================================

CREATE TABLE IF NOT EXISTS tte_dokumen (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis             ENUM('RESUME_MEDIS','RINGKASAN_PULANG','SURAT','HASIL_PENUNJANG','CONSENT','LAINNYA') NOT NULL,
  judul             VARCHAR(200) NOT NULL,
  pasien_id         BIGINT UNSIGNED NULL,
  kunjungan_id      BIGINT UNSIGNED NULL,
  ref_tabel         VARCHAR(40)  NULL COMMENT 'mis. surat, asesmen (dokumen sumber di SIMRS)',
  ref_id            BIGINT UNSIGNED NULL,
  lampiran_asli_id  BIGINT UNSIGNED NOT NULL COMMENT 'PDF sebelum ditandatangani',
  lampiran_ttd_id   BIGINT UNSIGNED NULL COMMENT 'PDF hasil TTE dari PSrE',
  hash_asli         CHAR(64)     NOT NULL COMMENT 'SHA-256 PDF asli',
  hash_ttd          CHAR(64)     NULL COMMENT 'SHA-256 PDF bertanda tangan (cek keaslian salinan)',
  penandatangan_id  BIGINT UNSIGNED NULL COMMENT 'pengguna yang diminta menandatangani',
  provider          VARCHAR(20)  NULL COMMENT 'BSRE | PERURI | PRIVY | VIDA | LAINNYA',
  id_dokumen_psre   VARCHAR(100) NULL,
  status            ENUM('MENUNGGU','DITANDATANGANI','GAGAL','DIBATALKAN') NOT NULL DEFAULT 'MENUNGGU',
  pesan             VARCHAR(500) NULL,
  ditandatangani_at DATETIME     NULL,
  created_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_tte_status (status, created_at),
  KEY idx_tte_penandatangan (penandatangan_id, status),
  KEY idx_tte_kunjungan (kunjungan_id),
  KEY idx_tte_hash (hash_ttd),
  CONSTRAINT fk_tte_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_tte_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_tte_asli      FOREIGN KEY (lampiran_asli_id) REFERENCES lampiran(id),
  CONSTRAINT fk_tte_ttd       FOREIGN KEY (lampiran_ttd_id)  REFERENCES lampiran(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- NIK penanda tangan (pengguna → NIK di sertifikat PSrE). Disimpan terpisah agar
-- tidak mengubah tabel pengguna; diisi Admin dari data kepegawaian / nakes.
CREATE TABLE IF NOT EXISTS tte_penanda_tangan (
  pengguna_id   BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  nik           CHAR(16)     NOT NULL,
  provider      VARCHAR(20)  NOT NULL DEFAULT 'BSRE',
  status_psre   VARCHAR(120) NULL COMMENT 'Hasil cek status sertifikat terakhir',
  dicek_at      DATETIME     NULL,
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hasil verifikasi NIK ke Dukcapil (hanya hasil cocok/tidak — data kependudukan
-- yang dikembalikan Dukcapil TIDAK disimpan; prinsip minimisasi UU 27/2022 PDP).
CREATE TABLE IF NOT EXISTS dukcapil_verifikasi (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id     BIGINT UNSIGNED NULL,
  nik_hash      CHAR(64)     NOT NULL COMMENT 'SHA-256 NIK (bukan NIK asli)',
  hasil         ENUM('SESUAI','TIDAK_SESUAI','TIDAK_DITEMUKAN','GAGAL') NOT NULL,
  rincian       JSON         NULL COMMENT '{ nama: true/false, tanggal_lahir: true/false, ... }',
  pengguna_id   BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dukcapil_pasien (pasien_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
