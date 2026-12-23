-- =============================================================================
-- 711 — NOTIFIKASI PROAKTIF (N2-24) & WHATSAPP BUSINESS PLATFORM / CLOUD API (N2-31)
--
-- Dasar:
--  - UU 27/2022 Pelindungan Data Pribadi & PP 33/2026: pesan ke pasien hanya dengan persetujuan
--    (pasien_notifikasi) dan pasien bisa berhenti kapan saja (opt-out "STOP").
--  - Kebijakan WhatsApp Business Platform (Meta): pesan yang dimulai bisnis di luar jendela layanan
--    24 jam WAJIB memakai template (HSM) yang sudah disetujui; permintaan berhenti wajib dihormati.
--    https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates
--    https://developers.facebook.com/docs/whatsapp/pricing (model per pesan template, 1 Jul 2025)
--  - Keluhan publik (Ombudsman 2025): pasien menunggu obat 3 jam / antre 4–6 jam tanpa informasi →
--    estimasi waktu tunggu, "giliran ±N lagi", "obat siap diambil", survei otomatis.
--
--  1. notifikasi_kebijakan  : pengaturan notifikasi proaktif (batas harian, jam tenang, N giliran, URL publik)
--  2. notifikasi_optout     : daftar tujuan yang menolak pesan (STOP via WA / permintaan ke petugas)
--  3. notifikasi_template   : pemetaan ke template HSM Meta (nama, bahasa, urutan parameter, kategori)
--  4. notifikasi_antrian    : variabel template + id & status pesan dari penyedia (webhook terkirim/dibaca/gagal)
--  5. survei_undangan       : tautan survei kepuasan per kunjungan (sekali pakai, berbatas waktu)
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS notifikasi_kebijakan (
  kunci       VARCHAR(60) NOT NULL PRIMARY KEY,
  nilai       JSON        NOT NULL,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO notifikasi_kebijakan (kunci, nilai) VALUES
  ('proaktif_aktif', 'true'),
  ('giliran_sisa', '3'),
  ('giliran_min_menit', '5'),
  ('survei_aktif', 'true'),
  ('survei_jeda_menit', '60'),
  ('survei_berlaku_hari', '7'),
  ('maks_proaktif_per_hari', '8'),
  ('jam_tenang_mulai', '"21:00"'),
  ('jam_tenang_selesai', '"06:00"'),
  ('url_publik', '""'),
  ('pengingat_obat_aktif', 'true');

CREATE TABLE IF NOT EXISTS notifikasi_optout (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kanal       ENUM('WA','EMAIL') NOT NULL,
  tujuan      VARCHAR(150) NOT NULL COMMENT 'WA: 62xxxxxxxxxx; email: huruf kecil',
  sumber      ENUM('WA_STOP','PETUGAS','PORTAL') NOT NULL,
  alasan      VARCHAR(255) NULL,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_optout (kanal, tujuan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE notifikasi_template
  ADD COLUMN wa_template_nama   VARCHAR(512) NULL COMMENT 'Nama template HSM yang disetujui Meta (WhatsApp Cloud API)' AFTER isi,
  ADD COLUMN wa_template_bahasa VARCHAR(10)  NULL COMMENT 'Kode bahasa template, mis. id' AFTER wa_template_nama,
  ADD COLUMN wa_parameter       JSON         NULL COMMENT 'Urutan placeholder untuk {{1}}, {{2}}, ... mis. ["nama","kode"]' AFTER wa_template_bahasa,
  ADD COLUMN wa_kategori        ENUM('UTILITY','MARKETING','AUTHENTICATION') NULL AFTER wa_parameter;

ALTER TABLE notifikasi_antrian
  ADD COLUMN variabel            JSON         NULL COMMENT 'Nilai placeholder (untuk parameter template HSM)' AFTER isi,
  ADD COLUMN provider            VARCHAR(20)  NULL COMMENT 'WA_CLOUD / WA_GATEWAY / SMTP' AFTER terkirim_at,
  ADD COLUMN provider_msg_id     VARCHAR(128) NULL COMMENT 'ID pesan dari penyedia (wamid Cloud API)' AFTER provider,
  ADD COLUMN status_provider     ENUM('SENT','DELIVERED','READ','FAILED') NULL AFTER provider_msg_id,
  ADD COLUMN status_provider_at  DATETIME     NULL AFTER status_provider,
  ADD COLUMN error_provider      VARCHAR(255) NULL AFTER status_provider_at,
  ADD KEY idx_notif_provider_msg (provider_msg_id),
  ADD KEY idx_notif_pasien_waktu (pasien_id, created_at);

-- Template OTP via Cloud API wajib kategori AUTHENTICATION (kode di body + tombol salin kode).
UPDATE notifikasi_template SET wa_parameter = JSON_ARRAY('kode'), wa_kategori = 'AUTHENTICATION'
 WHERE kode = 'OTP_PORTAL_WA' AND wa_parameter IS NULL;
UPDATE notifikasi_template SET wa_parameter = JSON_ARRAY('nama', 'tanggal', 'rs'), wa_kategori = 'UTILITY' WHERE kode = 'KONTROL_H1_WA' AND wa_parameter IS NULL;
UPDATE notifikasi_template SET wa_parameter = JSON_ARRAY('nama', 'jenis', 'rs'), wa_kategori = 'UTILITY' WHERE kode = 'HASIL_SIAP_WA' AND wa_parameter IS NULL;
UPDATE notifikasi_template SET wa_parameter = JSON_ARRAY('nama', 'no_tagihan', 'rs'), wa_kategori = 'UTILITY' WHERE kode = 'TAGIHAN_LUNAS_WA' AND wa_parameter IS NULL;

INSERT IGNORE INTO notifikasi_template (kode, nama, kanal, pemicu, subjek, isi, wa_parameter, wa_kategori) VALUES
  ('GILIRAN_DEKAT_WA', 'Giliran sebentar lagi (WA)', 'WA', 'GILIRAN_DEKAT', NULL,
   'Yth. {nama}, antrean {kode} di {unit} tinggal ±{sisa} pasien lagi (perkiraan {eta} menit). Mohon bersiap di ruang tunggu. Balas STOP untuk berhenti menerima pesan.',
   JSON_ARRAY('nama', 'kode', 'unit', 'sisa', 'eta'), 'UTILITY'),
  ('OBAT_SIAP_WA', 'Obat siap diambil (WA)', 'WA', 'OBAT_SIAP', NULL,
   'Yth. {nama}, obat Anda (antrean {kode}) sudah siap diambil di {depo}. Bawa kartu berobat/identitas. Balas STOP untuk berhenti menerima pesan.',
   JSON_ARRAY('nama', 'kode', 'depo'), 'UTILITY'),
  ('SURVEI_KUNJUNGAN_WA', 'Survei kepuasan setelah kunjungan (WA)', 'WA', 'SURVEI_KUNJUNGAN', NULL,
   'Yth. {nama}, terima kasih telah berobat di {unit} {rs}. Mohon nilai pelayanan kami (±1 menit): {tautan} — berlaku {berlaku} hari. Balas STOP untuk berhenti menerima pesan.',
   JSON_ARRAY('nama', 'unit', 'rs', 'tautan', 'berlaku'), 'UTILITY'),
  ('SURVEI_KUNJUNGAN_EMAIL', 'Survei kepuasan setelah kunjungan (Email)', 'EMAIL', 'SURVEI_KUNJUNGAN', 'Bagaimana pelayanan kami?',
   'Yth. {nama},\n\nTerima kasih telah berobat di {unit} {rs}. Mohon luangkan ±1 menit menilai pelayanan kami:\n{tautan}\n\nTautan berlaku {berlaku} hari.\n\nSalam,\n{rs}', NULL, NULL),
  ('KOMPLAIN_DITANGGAPI_WA', 'Pengaduan ditanggapi (WA)', 'WA', 'KOMPLAIN_DITANGGAPI', NULL,
   'Yth. {nama}, pengaduan Anda nomor {no_komplain} telah {status} oleh {rs}. Lihat tanggapan di portal pasien atau hubungi bagian pengaduan.',
   JSON_ARRAY('nama', 'no_komplain', 'status', 'rs'), 'UTILITY'),
  ('RESEP_ULANG_WA', 'Permintaan resep ulang diputuskan (WA)', 'WA', 'RESEP_ULANG', NULL,
   'Yth. {nama}, permintaan resep ulang {no_permintaan} {status}. {keterangan} — {rs}',
   JSON_ARRAY('nama', 'no_permintaan', 'status', 'keterangan', 'rs'), 'UTILITY'),
  ('PENGINGAT_OBAT_WA', 'Pengingat minum obat (WA)', 'WA', 'PENGINGAT_OBAT', NULL,
   'Yth. {nama}, saatnya minum obat: {obat} {dosis} (pukul {jam}). Pengingat ini Anda atur di portal pasien {rs}.',
   JSON_ARRAY('nama', 'obat', 'dosis', 'jam', 'rs'), 'UTILITY'),
  ('PENGGANTIAN_OBAT_WA', 'Penggantian biaya obat JKN disetujui (WA)', 'WA', 'PENGGANTIAN_OBAT', NULL,
   'Yth. {nama}, penggantian biaya obat {obat} sebesar {nominal} telah disetujui. Silakan ambil di kasir {rs} dengan membawa nota asli & identitas.',
   JSON_ARRAY('nama', 'obat', 'nominal', 'rs'), 'UTILITY');

CREATE TABLE IF NOT EXISTS survei_undangan (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  token_hash     CHAR(64) NOT NULL COMMENT 'SHA-256 token tautan (token asli hanya ada di pesan)',
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  pasien_id      BIGINT UNSIGNED NOT NULL,
  unit_id        BIGINT UNSIGNED NOT NULL,
  berlaku_sampai DATETIME NOT NULL,
  dipakai_at     DATETIME NULL,
  respon_id      BIGINT UNSIGNED NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_undangan_token (token_hash),
  UNIQUE KEY uq_undangan_kunjungan (kunjungan_id),
  KEY idx_undangan_pasien (pasien_id),
  CONSTRAINT fk_undangan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE CASCADE,
  CONSTRAINT fk_undangan_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id) ON DELETE CASCADE,
  CONSTRAINT fk_undangan_unit      FOREIGN KEY (unit_id)      REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE survei_respon
  ADD COLUMN undangan_id  BIGINT UNSIGNED NULL COMMENT 'Diisi lewat tautan survei otomatis setelah kunjungan' AFTER ip_hash,
  ADD COLUMN kunjungan_id BIGINT UNSIGNED NULL AFTER undangan_id,
  ADD UNIQUE KEY uq_survei_undangan (undangan_id),
  ADD KEY idx_survei_kunjungan (kunjungan_id);
