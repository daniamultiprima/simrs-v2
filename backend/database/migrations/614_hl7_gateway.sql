-- =============================================================================
--  614 — GATEWAY HL7 v2 / ASTM untuk LIS & RIS (modules/hl7).
--
--  Keluar : ORM^O01 (ORC-1 NW = order baru, CA = batal) lewat MLLP ke LIS (order lab)
--           dan ke broker Modality Worklist / RIS (order radiologi, ACSN di OBR-18).
--  Masuk  : ORU^R01 lewat MLLP (hasil lab → hasil_lab, laporan radiologi → hasil_teks),
--           ASTM E1394 lewat E1381 (TCP) dari alat lab. Selalu dibalas ACK (MSA AA/AE/AR).
--  Acuan  : HL7 v2.3.1 bab 2 (MSH/MSA, aturan escape), bab 4 (ORM/ORC/OBR), bab 7 (ORU/OBX);
--           IHE Radiology SWF RAD-4 "Procedure Scheduled" (OBR-18 Accession Number,
--           OBR-19 Requested Procedure ID, OBR-20 Scheduled Procedure Step ID, OBR-24 modality);
--           HL7 MLLP (Appendix C Implementation Guide v2.5.1: 0x0B … 0x1C 0x0D);
--           ASTM E1381-02 / E1394-97 (CLSI LIS1-A / LIS2-A2).
--
--  KEAMANAN: payload yang disimpan SUDAH DISAMARKAN (nama, tanggal lahir, alamat, telepon,
--  NIK/PID-19, keluarga NK1). No. RM (PID-3) dipertahankan untuk penelusuran. Ukuran dibatasi.
-- =============================================================================

CREATE TABLE IF NOT EXISTS hl7_pesan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  arah            ENUM('KELUAR','MASUK') NOT NULL,
  protokol        ENUM('HL7','ASTM') NOT NULL DEFAULT 'HL7',
  tipe            VARCHAR(20)  NOT NULL COMMENT 'ORM^O01 | ORU^R01 | ACK | NMD^N02 | ASTM',
  kontrol         VARCHAR(4)   NULL COMMENT 'ORC-1 (NW / CA) untuk pesan keluar',
  tujuan          ENUM('LIS','RIS') NULL COMMENT 'Sistem tujuan (keluar) / asal (masuk)',
  control_id      VARCHAR(40)  NULL COMMENT 'MSH-10',
  pengirim        VARCHAR(80)  NULL COMMENT 'MSH-3^MSH-4 pesan masuk / H-5 ASTM',
  kunci_unik      VARCHAR(140) NULL COMMENT 'Pesan masuk: pengirim|control_id (anti duplikat)',
  order_id        BIGINT UNSIGNED NULL,
  no_order        VARCHAR(30)  NULL,
  status          ENUM('PENDING','PROSES','TERKIRIM','DITOLAK','GAGAL','BATAL','DITERIMA','ERROR') NOT NULL DEFAULT 'PENDING',
  ack_code        VARCHAR(4)   NULL COMMENT 'MSA-1: AA/AE/AR (atau CA/CE/CR)',
  ack_pesan       VARCHAR(255) NULL,
  error           VARCHAR(1000) NULL,
  attempts        INT          NOT NULL DEFAULT 0,
  next_attempt_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  jumlah_hasil    INT          NULL COMMENT 'Pesan masuk: jumlah nilai tersimpan',
  remote          VARCHAR(64)  NULL COMMENT 'IP:port pengirim (masuk)',
  durasi_ms       INT          NULL,
  payload         MEDIUMTEXT   NULL COMMENT 'Pesan TERSAMAR (PID-5/7/11/13/14/19, NK1, P-record ASTM)',
  terkirim_at     DATETIME     NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_hl7_kunci (kunci_unik),
  KEY idx_hl7_worker (arah, status, next_attempt_at),
  KEY idx_hl7_order (order_id),
  KEY idx_hl7_waktu (created_at),
  KEY idx_hl7_control (control_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin baru hl7.lihat untuk petugas lab/radiologi (memantau order terkirim & hasil masuk).
-- ADMIN ikut (aturan 470: izin peran yang dikelola ⊆ izin ADMIN).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'hl7.lihat')
 WHERE kode IN ('LAB','RADIOLOGI','ADMIN') AND JSON_VALID(izin) AND NOT JSON_CONTAINS(izin, '"hl7.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
