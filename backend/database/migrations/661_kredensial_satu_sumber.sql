-- =============================================================================
-- 661 — STR/SIP SATU SUMBER KEBENARAN (P2-13): `sdm_kredensial` ↔ `nakes`
--
-- Sebelumnya STR/SIP tersimpan di DUA tempat: kolom `nakes.no_str/no_sip/sip_berlaku` (master
-- tenaga kesehatan, dipakai cetakan resume/surat/resep) dan `sdm_kredensial` (modul SDM,
-- dipakai peringatan kedaluwarsa). Keduanya bisa berbeda.
--
-- Sekarang:
--  * `sdm_kredensial` = SUMBER. Kolom `nakes_id` ditambahkan dan `pegawai_id` boleh kosong,
--    sehingga dokter mitra yang tidak tercatat sebagai pegawai tetap punya STR/SIP di satu tempat.
--  * Kolom `nakes.no_str/no_sip/sip_berlaku` menjadi CACHE turunan yang diperbarui TRIGGER
--    (STR terbaru; SIP yang masih berlaku dengan masa berlaku terpanjang) → semua cetakan lama
--    tetap membaca kolom yang sama tanpa perubahan kode.
--  * Isian STR/SIP di Master Nakes (layar, impor Excel) diteruskan otomatis ke `sdm_kredensial`
--    (trigger `nakes`), sehingga tidak ada jalur tulis yang melewati sumber.
--  * View `v_nakes_kredensial` untuk pembacaan langsung dari sumber.
--  * Perubahan STR/SIP pegawai masuk antrean pembaruan SISDMK (migrasi 660).
-- Idempoten.
-- =============================================================================

-- ---- Kolom nakes_id + pegawai_id opsional -----------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sdm_kredensial' AND COLUMN_NAME = 'nakes_id');
SET @sql := IF(@ada = 0, "ALTER TABLE sdm_kredensial ADD COLUMN nakes_id BIGINT UNSIGNED NULL COMMENT 'Tenaga kesehatan (diisi otomatis dari pegawai bila tertaut)' AFTER pegawai_id, ADD KEY idx_kred_nakes (nakes_id, jenis), ADD CONSTRAINT fk_sdm_kred_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id) ON DELETE SET NULL", 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

ALTER TABLE sdm_kredensial MODIFY pegawai_id BIGINT UNSIGNED NULL COMMENT 'NULL = tenaga kesehatan non-pegawai (mis. dokter mitra) — wajib ada nakes_id';

-- ---- Isi nakes_id dari tautan pegawai ↔ nakes --------------------------------
UPDATE sdm_kredensial k JOIN sdm_pegawai p ON p.id = k.pegawai_id
   SET k.nakes_id = p.nakes_id
 WHERE k.nakes_id IS NULL AND p.nakes_id IS NOT NULL;

-- ---- Pindahkan STR/SIP yang hanya ada di master nakes ke sdm_kredensial ------
INSERT INTO sdm_kredensial (pegawai_id, nakes_id, jenis, nomor, berlaku_sampai, keterangan)
SELECT (SELECT p.id FROM sdm_pegawai p WHERE p.nakes_id = n.id AND p.deleted_at IS NULL ORDER BY p.id LIMIT 1),
       n.id, 'STR', UPPER(TRIM(n.no_str)), NULL, 'Dipindahkan dari master tenaga kesehatan (migrasi 661)'
  FROM nakes n
 WHERE n.deleted_at IS NULL AND TRIM(COALESCE(n.no_str, '')) <> ''
   AND NOT EXISTS (SELECT 1 FROM sdm_kredensial k
                    WHERE k.jenis = 'STR' AND k.deleted_at IS NULL AND UPPER(TRIM(k.nomor)) = UPPER(TRIM(n.no_str))
                      AND (k.nakes_id = n.id OR k.pegawai_id IN (SELECT p2.id FROM sdm_pegawai p2 WHERE p2.nakes_id = n.id)));

INSERT INTO sdm_kredensial (pegawai_id, nakes_id, jenis, nomor, berlaku_sampai, keterangan)
SELECT (SELECT p.id FROM sdm_pegawai p WHERE p.nakes_id = n.id AND p.deleted_at IS NULL ORDER BY p.id LIMIT 1),
       n.id, 'SIP', UPPER(TRIM(n.no_sip)), n.sip_berlaku, 'Dipindahkan dari master tenaga kesehatan (migrasi 661)'
  FROM nakes n
 WHERE n.deleted_at IS NULL AND TRIM(COALESCE(n.no_sip, '')) <> ''
   AND NOT EXISTS (SELECT 1 FROM sdm_kredensial k
                    WHERE k.jenis = 'SIP' AND k.deleted_at IS NULL AND UPPER(TRIM(k.nomor)) = UPPER(TRIM(n.no_sip))
                      AND (k.nakes_id = n.id OR k.pegawai_id IN (SELECT p2.id FROM sdm_pegawai p2 WHERE p2.nakes_id = n.id)));

-- ---- View pembacaan langsung dari sumber -----------------------------------
CREATE OR REPLACE VIEW v_nakes_kredensial AS
SELECT n.id AS nakes_id,
       (SELECT k.nomor FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'STR' AND k.deleted_at IS NULL
         ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.tanggal_terbit DESC, k.id DESC LIMIT 1) AS no_str,
       (SELECT k.nomor FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'SIP' AND k.deleted_at IS NULL
         ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.berlaku_sampai DESC, k.id DESC LIMIT 1) AS no_sip,
       (SELECT k.berlaku_sampai FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'SIP' AND k.deleted_at IS NULL
         ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.berlaku_sampai DESC, k.id DESC LIMIT 1) AS sip_berlaku,
       EXISTS (SELECT 1 FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis IN ('SIP','SIK') AND k.deleted_at IS NULL
                 AND (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE())) AS sip_aktif
  FROM nakes n;

-- ---- Prosedur: segarkan cache STR/SIP di nakes dari sumber ------------------
DROP PROCEDURE IF EXISTS sp_sinkron_nakes_kredensial;
CREATE PROCEDURE sp_sinkron_nakes_kredensial(IN p_nakes_id BIGINT UNSIGNED)
BEGIN
  IF p_nakes_id IS NOT NULL THEN
    UPDATE nakes n
       SET n.no_str = (SELECT LEFT(k.nomor, 50) FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'STR' AND k.deleted_at IS NULL
                        ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.tanggal_terbit DESC, k.id DESC LIMIT 1),
           n.no_sip = (SELECT LEFT(k.nomor, 50) FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'SIP' AND k.deleted_at IS NULL
                        ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.berlaku_sampai DESC, k.id DESC LIMIT 1),
           n.sip_berlaku = (SELECT k.berlaku_sampai FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'SIP' AND k.deleted_at IS NULL
                        ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.berlaku_sampai DESC, k.id DESC LIMIT 1)
     WHERE n.id = p_nakes_id;
  END IF;
END;

-- ---- Trigger sdm_kredensial: lengkapi tautan, segarkan cache, antrean SISDMK ---
DROP TRIGGER IF EXISTS trg_kred_bi;
CREATE TRIGGER trg_kred_bi BEFORE INSERT ON sdm_kredensial FOR EACH ROW
BEGIN
  IF NEW.nakes_id IS NULL AND NEW.pegawai_id IS NOT NULL THEN
    SET NEW.nakes_id = (SELECT p.nakes_id FROM sdm_pegawai p WHERE p.id = NEW.pegawai_id);
  END IF;
  IF NEW.pegawai_id IS NULL AND NEW.nakes_id IS NOT NULL THEN
    SET NEW.pegawai_id = (SELECT p.id FROM sdm_pegawai p WHERE p.nakes_id = NEW.nakes_id AND p.deleted_at IS NULL ORDER BY p.id LIMIT 1);
  END IF;
  IF NEW.pegawai_id IS NULL AND NEW.nakes_id IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Kredensial wajib terkait pegawai atau tenaga kesehatan';
  END IF;
END;

DROP TRIGGER IF EXISTS trg_kred_ai;
CREATE TRIGGER trg_kred_ai AFTER INSERT ON sdm_kredensial FOR EACH ROW
BEGIN
  -- @kred_dari_nakes = 1 → tulisan berasal dari trigger `nakes` (cache sudah benar; tabel nakes sedang dipakai).
  IF @kred_dari_nakes IS NULL AND NEW.jenis IN ('STR','SIP') THEN
    CALL sp_sinkron_nakes_kredensial(NEW.nakes_id);
  END IF;
  IF NEW.pegawai_id IS NOT NULL AND NEW.jenis IN ('STR','SIP','SIK') THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    SELECT 'SISDMK', 'sdm_pegawai', p.id, 'KREDENSIAL', LEFT(CONCAT(NEW.jenis, ' baru/diperbarui: ', p.nama, ' (', p.nip, ')'), 255)
      FROM sdm_pegawai p WHERE p.id = NEW.pegawai_id
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  END IF;
END;

DROP TRIGGER IF EXISTS trg_kred_au;
CREATE TRIGGER trg_kred_au AFTER UPDATE ON sdm_kredensial FOR EACH ROW
BEGIN
  IF @kred_dari_nakes IS NULL AND (NEW.jenis IN ('STR','SIP') OR OLD.jenis IN ('STR','SIP')) THEN
    CALL sp_sinkron_nakes_kredensial(NEW.nakes_id);
    IF NOT (OLD.nakes_id <=> NEW.nakes_id) THEN
      CALL sp_sinkron_nakes_kredensial(OLD.nakes_id);
    END IF;
  END IF;
  IF NEW.pegawai_id IS NOT NULL AND NEW.jenis IN ('STR','SIP','SIK')
     AND (NOT (NEW.nomor <=> OLD.nomor) OR NOT (NEW.berlaku_sampai <=> OLD.berlaku_sampai) OR NOT (NEW.deleted_at <=> OLD.deleted_at)) THEN
    INSERT INTO pembaruan_data (sistem, entitas, entitas_id, jenis, ringkasan)
    SELECT 'SISDMK', 'sdm_pegawai', p.id, 'KREDENSIAL', LEFT(CONCAT(NEW.jenis, IF(NEW.deleted_at IS NULL, ' diperbarui: ', ' dihapus: '), p.nama, ' (', p.nip, ')'), 255)
      FROM sdm_pegawai p WHERE p.id = NEW.pegawai_id
    ON DUPLICATE KEY UPDATE ringkasan = VALUES(ringkasan), terjadi_at = NOW();
  END IF;
END;

DROP TRIGGER IF EXISTS trg_kred_ad;
CREATE TRIGGER trg_kred_ad AFTER DELETE ON sdm_kredensial FOR EACH ROW
BEGIN
  IF @kred_dari_nakes IS NULL AND OLD.jenis IN ('STR','SIP') THEN
    CALL sp_sinkron_nakes_kredensial(OLD.nakes_id);
  END IF;
END;

-- ---- Trigger sdm_pegawai: tautan nakes berubah → kredensial ikut ------------
DROP TRIGGER IF EXISTS trg_kred_pegawai_nakes;
CREATE TRIGGER trg_kred_pegawai_nakes AFTER UPDATE ON sdm_pegawai FOR EACH ROW
BEGIN
  IF NOT (OLD.nakes_id <=> NEW.nakes_id) AND NEW.nakes_id IS NOT NULL THEN
    UPDATE sdm_kredensial SET nakes_id = NEW.nakes_id WHERE pegawai_id = NEW.id;
  END IF;
END;

-- ---- Trigger nakes: isian STR/SIP dari Master Nakes / impor → sumber --------
DROP TRIGGER IF EXISTS trg_nakes_kred_ai;
CREATE TRIGGER trg_nakes_kred_ai AFTER INSERT ON nakes FOR EACH ROW
BEGIN
  SET @kred_dari_nakes = 1;
  IF TRIM(COALESCE(NEW.no_str, '')) <> '' THEN
    INSERT INTO sdm_kredensial (nakes_id, jenis, nomor, keterangan) VALUES (NEW.id, 'STR', UPPER(TRIM(NEW.no_str)), 'Dari master tenaga kesehatan');
  END IF;
  IF TRIM(COALESCE(NEW.no_sip, '')) <> '' THEN
    INSERT INTO sdm_kredensial (nakes_id, jenis, nomor, berlaku_sampai, keterangan) VALUES (NEW.id, 'SIP', UPPER(TRIM(NEW.no_sip)), NEW.sip_berlaku, 'Dari master tenaga kesehatan');
  END IF;
  SET @kred_dari_nakes = NULL;
END;

DROP TRIGGER IF EXISTS trg_nakes_kred_au;
CREATE TRIGGER trg_nakes_kred_au AFTER UPDATE ON nakes FOR EACH ROW
BEGIN
  DECLARE v_id BIGINT UNSIGNED DEFAULT NULL;
  IF @kred_dari_nakes IS NULL THEN
    SET @kred_dari_nakes = 1;
    IF TRIM(COALESCE(NEW.no_str, '')) <> '' AND NOT (UPPER(TRIM(NEW.no_str)) <=> UPPER(TRIM(OLD.no_str)))
       AND NOT EXISTS (SELECT 1 FROM sdm_kredensial k WHERE k.nakes_id = NEW.id AND k.jenis = 'STR' AND k.deleted_at IS NULL AND UPPER(TRIM(k.nomor)) = UPPER(TRIM(NEW.no_str))) THEN
      INSERT INTO sdm_kredensial (nakes_id, jenis, nomor, keterangan) VALUES (NEW.id, 'STR', UPPER(TRIM(NEW.no_str)), 'Dari master tenaga kesehatan');
    END IF;
    IF TRIM(COALESCE(NEW.no_sip, '')) <> '' AND (NOT (UPPER(TRIM(NEW.no_sip)) <=> UPPER(TRIM(OLD.no_sip))) OR NOT (NEW.sip_berlaku <=> OLD.sip_berlaku)) THEN
      SET v_id = (SELECT k.id FROM sdm_kredensial k WHERE k.nakes_id = NEW.id AND k.jenis = 'SIP' AND k.deleted_at IS NULL AND UPPER(TRIM(k.nomor)) = UPPER(TRIM(NEW.no_sip)) ORDER BY k.id DESC LIMIT 1);
      IF v_id IS NULL THEN
        INSERT INTO sdm_kredensial (nakes_id, jenis, nomor, berlaku_sampai, keterangan) VALUES (NEW.id, 'SIP', UPPER(TRIM(NEW.no_sip)), NEW.sip_berlaku, 'Dari master tenaga kesehatan');
      ELSEIF NEW.sip_berlaku IS NOT NULL THEN
        UPDATE sdm_kredensial SET berlaku_sampai = NEW.sip_berlaku WHERE id = v_id;
      END IF;
    END IF;
    SET @kred_dari_nakes = NULL;
  END IF;
END;

-- ---- Segarkan cache seluruh nakes sekali (sumber → cache) -------------------
UPDATE nakes n
   SET n.no_str = COALESCE((SELECT LEFT(k.nomor, 50) FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'STR' AND k.deleted_at IS NULL
                     ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.tanggal_terbit DESC, k.id DESC LIMIT 1), n.no_str),
       n.no_sip = COALESCE((SELECT LEFT(k.nomor, 50) FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'SIP' AND k.deleted_at IS NULL
                     ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.berlaku_sampai DESC, k.id DESC LIMIT 1), n.no_sip),
       n.sip_berlaku = COALESCE((SELECT k.berlaku_sampai FROM sdm_kredensial k WHERE k.nakes_id = n.id AND k.jenis = 'SIP' AND k.deleted_at IS NULL
                     ORDER BY (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()) DESC, k.berlaku_sampai DESC, k.id DESC LIMIT 1), n.sip_berlaku)
 WHERE n.deleted_at IS NULL;
