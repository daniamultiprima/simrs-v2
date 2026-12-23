-- =============================================================================
-- 660 — PEMBARUAN DATA WAJIB (Permenkes 6/2026 Ps. 74) & JEJAK "SUDAH DILAPORKAN"
--
-- Dasar:
--  * Permenkes 6/2026 tentang Rumah Sakit Ps. 74 ayat (1)–(3): RS wajib mencatat & melaporkan
--    semua kegiatan lewat sistem informasi yang terintegrasi SIKN, dan bila data RS berubah RS
--    harus melakukan perubahan data pada sistem tersebut. Rincian "nakes, alkes, penutupan
--    layanan, kapasitas TT" berasal dari sumber sekunder (lihat docs/ANALISIS-GAP-2026.md §5 [S4]).
--  * SISDMK (data tenaga — RL 2 SIRS 6.3 dilaporkan lewat SISDMK), ASPAK (Permenkes 31/2018 —
--    RL 1.4 sarana/alat), RS Online/SIRANAP (RL 1.3 tempat tidur & ketersediaan layanan).
--  * PMK 30/2022 (INM dilaporkan bulanan ke portal mutu fasyankes) & PMK 11/2017 (IKP ke KNKP).
--
-- Tidak ada API resmi SISDMK/ASPAK/portal INM untuk SIMRS → SIMRS menyiapkan berkas isian dan
-- MENCATAT perubahan yang wajib dimutakhirkan + jejak "sudah dilaporkan" (siapa, kapan, no. bukti).
--
--   lapor_eksternal   satu baris per (sistem, periode) yang sudah dilaporkan (INM, IKP, RL, …)
--   pembaruan_data    antrean perubahan data yang wajib diperbarui (SISDMK / ASPAK / SIRANAP),
--                     diisi otomatis oleh TRIGGER (semua jalur tulis: layar, impor, ETL)
--   siranap_penutupan penutupan layanan rawat inap sementara/permanen per ruang (± kelas)
--   alat.aspak_kode   kode nomenklatur alat ASPAK (opsional)
-- Idempoten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS lapor_eksternal (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sistem           VARCHAR(20)  NOT NULL COMMENT 'INM | IKP | RL | SISDMK | ASPAK | SIRANAP',
  periode          CHAR(7)      NOT NULL COMMENT 'YYYY-MM',
  dilaporkan_at    DATETIME     NOT NULL,
  dilaporkan_oleh  BIGINT UNSIGNED NULL,
  no_bukti         VARCHAR(80)  NULL COMMENT 'No. tanda terima / tangkapan layar portal',
  catatan          VARCHAR(500) NULL,
  ringkasan        JSON         NULL COMMENT 'Cuplikan nilai yang dilaporkan (deteksi perubahan setelah lapor)',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_lapor_eksternal (sistem, periode),
  CONSTRAINT fk_lapor_eks_oleh FOREIGN KEY (dilaporkan_oleh) REFERENCES pengguna(id) ON DELETE SET NULL,
  CONSTRAINT chk_lapor_eks_periode CHECK (periode REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pembaruan_data (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sistem           ENUM('SISDMK','ASPAK','SIRANAP') NOT NULL,
  entitas          VARCHAR(40)  NOT NULL COMMENT 'sdm_pegawai | alat | unit',
  entitas_id       BIGINT UNSIGNED NOT NULL,
  jenis            VARCHAR(30)  NOT NULL COMMENT 'MASUK, KELUAR, MUTASI, UBAH_DATA, KREDENSIAL, ALAT_BARU, KONDISI, PINDAH, DIHAPUS, LAYANAN_TUTUP, LAYANAN_BUKA, KAPASITAS',
  ringkasan        VARCHAR(255) NOT NULL,
  terjadi_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status           ENUM('PERLU','DILAPORKAN','DIABAIKAN') NOT NULL DEFAULT 'PERLU',
  dilaporkan_at    DATETIME     NULL,
  dilaporkan_oleh  BIGINT UNSIGNED NULL,
  no_bukti         VARCHAR(80)  NULL,
  catatan          VARCHAR(255) NULL,
  -- Satu baris PERLU per (sistem, entitas, id, jenis): perubahan berulang sebelum dilaporkan cukup diperbarui.
  kunci_aktif      VARCHAR(120) GENERATED ALWAYS AS (IF(status = 'PERLU', CONCAT(sistem, ':', entitas, ':', entitas_id, ':', jenis), NULL)) STORED,
  UNIQUE KEY uq_pembaruan_aktif (kunci_aktif),
  KEY idx_pembaruan_status (sistem, status, terjadi_at),
  KEY idx_pembaruan_entitas (entitas, entitas_id),
  CONSTRAINT fk_pembaruan_oleh FOREIGN KEY (dilaporkan_oleh) REFERENCES pengguna(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS siranap_penutupan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id          BIGINT UNSIGNED NOT NULL,
  kelas_id         BIGINT UNSIGNED NULL COMMENT 'NULL = seluruh kelas di ruang tsb',
  jenis            ENUM('SEMENTARA','PERMANEN') NOT NULL DEFAULT 'SEMENTARA',
  alasan           VARCHAR(255) NOT NULL,
  mulai            DATETIME     NOT NULL,
  rencana_selesai  DATETIME     NULL,
  selesai          DATETIME     NULL,
  status           ENUM('AKTIF','SELESAI','BATAL') NOT NULL DEFAULT 'AKTIF',
  dibuat_oleh      BIGINT UNSIGNED NULL,
  diakhiri_oleh    BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_penutupan_aktif (status, unit_id),
  CONSTRAINT fk_penutupan_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id),
  CONSTRAINT fk_penutupan_kelas FOREIGN KEY (kelas_id) REFERENCES kelas(id),
  CONSTRAINT fk_penutupan_buat  FOREIGN KEY (dibuat_oleh) REFERENCES pengguna(id) ON DELETE SET NULL,
  CONSTRAINT fk_penutupan_akhir FOREIGN KEY (diakhiri_oleh) REFERENCES pengguna(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- alat.aspak_kode (kolom baru, idempoten) --------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'alat' AND COLUMN_NAME = 'aspak_kode');
SET @sql := IF(@ada = 0, "ALTER TABLE alat ADD COLUMN aspak_kode VARCHAR(30) NULL COMMENT 'Kode nomenklatur alat ASPAK' AFTER no_izin_edar", 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- TRIGGER antrean pembaruan data ------------------------------------------
-- SISDMK: pegawai masuk / keluar / mutasi / ubah data identitas.
DROP TRIGGER IF EXISTS trg_pd_pegawai_ins;
CREATE TRIGGER trg_pd_pegawai_ins AFTER INSERT ON sdm_pegawai FOR EACH ROW
BEGIN
  INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
  VALUES ('SISDMK', 'sdm_pegawai', NEW.id, 'MASUK', LEFT(CONCAT('Pegawai baru: ', NEW.nama, ' (', NEW.nip, ')'), 255))
  ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
END;

DROP TRIGGER IF EXISTS trg_pd_pegawai_upd;
CREATE TRIGGER trg_pd_pegawai_upd AFTER UPDATE ON sdm_pegawai FOR EACH ROW
BEGIN
  IF (NEW.tanggal_keluar IS NOT NULL AND OLD.tanggal_keluar IS NULL)
     OR (OLD.aktif = 1 AND NEW.aktif = 0)
     OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL) THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    VALUES ('SISDMK', 'sdm_pegawai', NEW.id, 'KELUAR', LEFT(CONCAT('Pegawai keluar/nonaktif: ', NEW.nama, ' (', NEW.nip, ')'), 255))
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  ELSEIF NOT (NEW.unit_id <=> OLD.unit_id) OR NOT (NEW.jabatan_id <=> OLD.jabatan_id) THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    VALUES ('SISDMK', 'sdm_pegawai', NEW.id, 'MUTASI', LEFT(CONCAT('Mutasi unit/jabatan: ', NEW.nama, ' (', NEW.nip, ')'), 255))
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  ELSEIF NOT (NEW.nama <=> OLD.nama) OR NOT (NEW.nik <=> OLD.nik) OR NOT (NEW.gelar_depan <=> OLD.gelar_depan)
      OR NOT (NEW.gelar_belakang <=> OLD.gelar_belakang) OR NOT (NEW.jenis_kelamin <=> OLD.jenis_kelamin)
      OR NOT (NEW.tanggal_lahir <=> OLD.tanggal_lahir) OR NOT (NEW.status_kepegawaian <=> OLD.status_kepegawaian)
      OR (OLD.aktif = 0 AND NEW.aktif = 1) THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    VALUES ('SISDMK', 'sdm_pegawai', NEW.id, 'UBAH_DATA', LEFT(CONCAT('Perubahan data pegawai: ', NEW.nama, ' (', NEW.nip, ')'), 255))
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  END IF;
END;

-- ASPAK: alat kesehatan baru / kondisi berubah / pindah ruang / dihapus / data teknis berubah.
DROP TRIGGER IF EXISTS trg_pd_alat_ins;
CREATE TRIGGER trg_pd_alat_ins AFTER INSERT ON alat FOR EACH ROW
BEGIN
  IF NEW.kategori = 'ALKES' THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    VALUES ('ASPAK', 'alat', NEW.id, 'ALAT_BARU', LEFT(CONCAT('Alat kesehatan baru: ', NEW.nama, ' [', NEW.kode, ']'), 255))
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  END IF;
END;

DROP TRIGGER IF EXISTS trg_pd_alat_upd;
CREATE TRIGGER trg_pd_alat_upd AFTER UPDATE ON alat FOR EACH ROW
BEGIN
  IF NEW.kategori = 'ALKES' OR OLD.kategori = 'ALKES' THEN
    IF (NEW.status = 'DIHAPUS' AND OLD.status <> 'DIHAPUS') OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL) THEN
      INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
      VALUES ('ASPAK', 'alat', NEW.id, 'DIHAPUS', LEFT(CONCAT('Alat dihapus dari inventaris: ', NEW.nama, ' [', NEW.kode, ']'), 255))
      ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
    ELSE
      IF NOT (NEW.status <=> OLD.status) THEN
        INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
        VALUES ('ASPAK', 'alat', NEW.id, 'KONDISI', LEFT(CONCAT('Kondisi ', NEW.nama, ' [', NEW.kode, ']: ', OLD.status, ' → ', NEW.status), 255))
        ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
      END IF;
      IF NOT (NEW.unit_id <=> OLD.unit_id) THEN
        INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
        VALUES ('ASPAK', 'alat', NEW.id, 'PINDAH', LEFT(CONCAT('Alat pindah ruangan: ', NEW.nama, ' [', NEW.kode, ']'), 255))
        ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
      END IF;
      IF NOT (NEW.nama <=> OLD.nama) OR NOT (NEW.merk <=> OLD.merk) OR NOT (NEW.tipe <=> OLD.tipe) OR NOT (NEW.no_seri <=> OLD.no_seri)
         OR NOT (NEW.no_izin_edar <=> OLD.no_izin_edar) OR NOT (NEW.aspak_kode <=> OLD.aspak_kode) OR NOT (NEW.kategori <=> OLD.kategori) THEN
        INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
        VALUES ('ASPAK', 'alat', NEW.id, 'UBAH_DATA', LEFT(CONCAT('Perubahan data alat: ', NEW.nama, ' [', NEW.kode, ']'), 255))
        ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
      END IF;
    END IF;
  END IF;
END;

-- SIRANAP / RS Online: kapasitas tempat tidur berubah (tambah, nonaktif/aktif kembali).
DROP TRIGGER IF EXISTS trg_pd_tt_ins;
CREATE TRIGGER trg_pd_tt_ins AFTER INSERT ON tempat_tidur FOR EACH ROW
BEGIN
  INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
  SELECT 'SIRANAP', 'unit', km.unit_id, 'KAPASITAS', LEFT(CONCAT('Kapasitas tempat tidur berubah: ', u.nama), 255)
    FROM kamar km JOIN unit u ON u.id = km.unit_id WHERE km.id = NEW.kamar_id
  ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
END;

DROP TRIGGER IF EXISTS trg_pd_tt_upd;
CREATE TRIGGER trg_pd_tt_upd AFTER UPDATE ON tempat_tidur FOR EACH ROW
BEGIN
  IF NOT (NEW.aktif <=> OLD.aktif) OR NOT (NEW.kamar_id <=> OLD.kamar_id) THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    SELECT 'SIRANAP', 'unit', km.unit_id, 'KAPASITAS', LEFT(CONCAT('Kapasitas tempat tidur berubah: ', u.nama), 255)
      FROM kamar km JOIN unit u ON u.id = km.unit_id WHERE km.id = NEW.kamar_id
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  END IF;
END;

-- SIRANAP: penutupan / pembukaan kembali layanan.
DROP TRIGGER IF EXISTS trg_pd_penutupan_ins;
CREATE TRIGGER trg_pd_penutupan_ins AFTER INSERT ON siranap_penutupan FOR EACH ROW
BEGIN
  INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
  SELECT 'SIRANAP', 'unit', NEW.unit_id, 'LAYANAN_TUTUP',
         LEFT(CONCAT('Penutupan layanan ', LOWER(NEW.jenis), ': ', u.nama, ' — ', NEW.alasan), 255)
    FROM unit u WHERE u.id = NEW.unit_id
  ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
END;

DROP TRIGGER IF EXISTS trg_pd_penutupan_upd;
CREATE TRIGGER trg_pd_penutupan_upd AFTER UPDATE ON siranap_penutupan FOR EACH ROW
BEGIN
  IF OLD.status = 'AKTIF' AND NEW.status IN ('SELESAI','BATAL') THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    SELECT 'SIRANAP', 'unit', NEW.unit_id, 'LAYANAN_BUKA', LEFT(CONCAT('Layanan dibuka kembali: ', u.nama), 255)
      FROM unit u WHERE u.id = NEW.unit_id
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  END IF;
END;

-- ---- Izin bawaan (database berjalan; database baru lewat seed.js blok 1c-g) --
-- pembaruan_data.lihat/kelola = petugas pelaporan lintas sistem. Pemilik data per sistem tetap
-- bisa melihat & menandai antreannya sendiri (SDM → SISDMK, Logistik → ASPAK, Admin → SIRANAP).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pembaruan_data.lihat')
 WHERE kode IN ('MANAJEMEN', 'ADMIN') AND JSON_TYPE(izin) = 'ARRAY' AND NOT JSON_CONTAINS(izin, '"pembaruan_data.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pembaruan_data.kelola')
 WHERE kode = 'ADMIN' AND JSON_TYPE(izin) = 'ARRAY' AND NOT JSON_CONTAINS(izin, '"pembaruan_data.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mutu_lapor.kelola')
 WHERE kode IN ('KOMITE_MUTU', 'ADMIN') AND JSON_TYPE(izin) = 'ARRAY' AND NOT JSON_CONTAINS(izin, '"mutu_lapor.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
