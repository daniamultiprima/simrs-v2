-- =============================================================================
-- 815 — Notifikasi in-app untuk STAF (lonceng topbar) + nilai baku "cara datang" IGD.
-- Idempoten.
--
-- 1) notif_staf: satu baris per PENERIMA (target peran/izin/unit/nakes dijabarkan menjadi
--    daftar pengguna saat dikirim → status dibaca per orang, endpoint cukup "milik sendiri").
--    `sasaran` mencatat asal penargetan (mis. "izin:farmasi.telaah@unit:14") untuk penelusuran.
--    `kunci` mencegah notifikasi ganda untuk peristiwa yang sama (UNIQUE per pengguna).
--    Retensi: modules/notif-staf (sudah dibaca > 30 hari & semua > 90 hari dihapus harian).
--
-- 2) CARA_DATANG_IGD semula berisi cara MOBILISASI (jalan kaki / kursi roda / brankar /
--    digendong / ambulans) — "Datang sendiri" & rujukan tidak bisa dicatat. Diganti nilai baku
--    cara kedatangan (asal/pengantar). Kode lama DINONAKTIFKAN (bukan dihapus) agar label riwayat
--    triase lama tetap tampil; mobilisasi kini dicatat di triase.data.mobilisasi.
-- =============================================================================

CREATE TABLE IF NOT EXISTS notif_staf (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  jenis        VARCHAR(40)  NOT NULL COMMENT 'mis. PASIEN_BARU, KONSUL_MASUK, HASIL_PENUNJANG, HASIL_KRITIS, TTE_MENUNGGU, RESEP_BARU, ...',
  tingkat      ENUM('INFO','PENTING','KRITIS') NOT NULL DEFAULT 'INFO',
  judul        VARCHAR(150) NOT NULL,
  pesan        VARCHAR(500) NULL,
  tautan       VARCHAR(300) NULL COMMENT 'Path internal frontend, mis. /kunjungan/12',
  sasaran      VARCHAR(120) NULL COMMENT 'Asal penargetan: pengguna | nakes:<id> | izin:<kode>[@unit:<id>]',
  entitas      VARCHAR(40)  NULL,
  entitas_id   BIGINT UNSIGNED NULL,
  kunci        VARCHAR(120) NULL COMMENT 'Dedup per pengguna (NULL = tanpa dedup)',
  dibaca_at    DATETIME     NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_notif_staf_kunci (pengguna_id, kunci),
  KEY idx_notif_staf_pengguna (pengguna_id, dibaca_at, id),
  KEY idx_notif_staf_waktu (created_at),
  CONSTRAINT fk_notif_staf_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cara datang IGD (nilai baku). INSERT IGNORE: nama yang sudah disesuaikan RS tidak ditimpa.
INSERT IGNORE INTO referensi (kategori, kode, nama, urutan) VALUES
  ('CARA_DATANG_IGD', 'DATANG_SENDIRI',   'Datang sendiri', 0),
  ('CARA_DATANG_IGD', 'DIANTAR_KELUARGA', 'Diantar keluarga / kerabat', 1),
  ('CARA_DATANG_IGD', 'AMBULANS_RS',      'Ambulans RS', 2),
  ('CARA_DATANG_IGD', 'AMBULANS_LUAR',    'Ambulans luar / 118 / PSC', 3),
  ('CARA_DATANG_IGD', 'RUJUKAN_FASKES',   'Rujukan faskes (FKTP / RS lain)', 4),
  ('CARA_DATANG_IGD', 'POLISI',           'Polisi / aparat', 5),
  ('CARA_DATANG_IGD', 'LAINNYA',          'Lainnya', 6);
UPDATE referensi SET aktif = 1
 WHERE kategori = 'CARA_DATANG_IGD' AND kode IN ('DATANG_SENDIRI','DIANTAR_KELUARGA','AMBULANS_RS','AMBULANS_LUAR','RUJUKAN_FASKES','POLISI','LAINNYA');
-- Nilai lama (mobilisasi) → nonaktif; label tetap tersedia untuk riwayat.
UPDATE referensi SET aktif = 0, urutan = 90
 WHERE kategori = 'CARA_DATANG_IGD' AND kode IN ('JALAN_KAKI','KURSI_RODA','BRANKAR','DIGENDONG','AMBULANS');
