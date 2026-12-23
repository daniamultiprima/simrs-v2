-- =============================================================================
--  686 — Data Kelahiran → akta kelahiran digital SIAK lewat SATUSEHAT (N2-11).
--
--  Dasar: Playbook SATUSEHAT "Data Kelahiran" v1.0 (26 Jun 2026; HANYA Environment Sandbox) —
--    https://satusehat.kemkes.go.id/platform/docs/id/interoperability/data-kelahiran/
--    + Lampiran Terminologi Data Kelahiran (agama, interpretasi BB lahir, lokasi persalinan,
--      penolong, status hubungan keluarga, golongan darah & rhesus).
--    UU 24/2013 Adminduk (kelahiran wajib dilaporkan ≤ 60 hari); Perpres 96/2018.
--  Resource: RelatedPerson (ibu NMTH / ayah NFTH / pelapor-kelahiran / saksi-kelahiran, ber-NIK),
--  Observation bayi (BB 8339-4, PB 89269-5, lokasi 72150-6, penolong OC000013, jam lahir 57715-5,
--  anak ke- 365475008, golongan darah 883-9 & 882-1, tanggal lapor tgl-lapor-kelahiran),
--  DocumentReference (surat-lahir, dokumen-buku-nikah, surat-kuasa; attachment base64),
--  Task akta (SNOMED 444561001 Birth certificate) → respons Nomor Transaksi
--  (http://sys-ids.kemkes.go.id/task/transaction-number).
--  Pelengkap per bayi pada kia_kelahiran (P2-17). Sakelar use case KELAHIRAN nonaktif bawaan (685).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS kia_kelahiran_akta (
  kia_kelahiran_id        BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  status                  ENUM('DRAF','SIAP') NOT NULL DEFAULT 'DRAF' COMMENT 'SIAP = data lengkap & diperiksa petugas → diantrekan ke SATUSEHAT',
  pihak                   JSON         NOT NULL COMMENT '{ibu:{nik,nama,tanggal_lahir,no_hp,email}, ayah:{...}|null, pelapor:{...}, saksi:[{...}]}',
  tanggal_lapor           DATETIME     NULL,
  no_kk                   VARCHAR(16)  NULL,
  nama_kepala_keluarga    VARCHAR(150) NULL,
  hubungan_keluarga       ENUM('CHILD','INLAW','GRNDCHILD','EXT','O') NULL COMMENT 'Lampiran 5 FamilyRelationshipStatus',
  agama_bayi              ENUM('ISLAM','PROTESTAN','KATOLIK','HINDU','BUDDHA','KONGHUCU','PENGHAYAT') NULL,
  lokasi_persalinan       ENUM('RUMAH','POLINDES','PUSTU','PUSKESMAS','KLINIK','RUMAH_BERSALIN','RSIA','RUMAH_SAKIT','RS_ODHA','BPM') NOT NULL DEFAULT 'RUMAH_SAKIT',
  anak_ke                 TINYINT UNSIGNED NULL COMMENT 'Urutan anak dalam keluarga (SNOMED 365475008)',
  golongan_darah          ENUM('A','B','O','AB') NULL,
  rhesus                  ENUM('POS','NEG') NULL,
  tanggal_perkawinan      DATE         NULL,
  skl_lampiran_id         BIGINT UNSIGNED NULL COMMENT 'Surat Keterangan Lahir (PDF/gambar)',
  buku_nikah_lampiran_id  BIGINT UNSIGNED NULL,
  surat_kuasa_lampiran_id BIGINT UNSIGNED NULL,
  task_id                 VARCHAR(64)  NULL COMMENT 'ID Task akta di SATUSEHAT',
  task_status             VARCHAR(30)  NULL,
  task_business_status    VARCHAR(255) NULL,
  task_nomor_transaksi    VARCHAR(80)  NULL COMMENT 'TRX-YYYYMMDD-xxxx',
  task_respons            JSON         NULL COMMENT 'Ringkasan respons GET Task (status, businessStatus, output)',
  task_sinkron_at         DATETIME     NULL,
  created_by              BIGINT UNSIGNED NULL,
  updated_by              BIGINT UNSIGNED NULL,
  created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kelahiran_akta_status (status),
  CONSTRAINT fk_kelahiran_akta FOREIGN KEY (kia_kelahiran_id) REFERENCES kia_kelahiran(id) ON DELETE CASCADE,
  CONSTRAINT fk_kelahiran_akta_skl FOREIGN KEY (skl_lampiran_id) REFERENCES lampiran(id),
  CONSTRAINT fk_kelahiran_akta_nikah FOREIGN KEY (buku_nikah_lampiran_id) REFERENCES lampiran(id),
  CONSTRAINT fk_kelahiran_akta_kuasa FOREIGN KEY (surat_kuasa_lampiran_id) REFERENCES lampiran(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
