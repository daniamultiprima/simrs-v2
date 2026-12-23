-- =============================================================================
--  682 — SATUSEHAT: pasien tanpa NIK (WNA/paspor, pasien tak dikenal) di MPI (backlog N2-13).
--
--  Metode MPI resmi yang terdokumentasi publik hanya pencarian/pendaftaran berbasis NIK dan NIK ibu
--  (bayi) — https://satusehat.kemkes.go.id/platform/docs/id/master-data/master-patient-index/rest-api-mpi/
--  (dicek 2026-11-17; halaman "Pasien tanpa NIK" dipindah dan isinya tidak tersedia publik).
--  Karena itu SIMRS TIDAK mengarang identifier paspor/KITAS & tidak mencari berdasar nama: pasien
--  ditandai, dilaporkan (SATUSEHAT → Pasien tanpa NIK, dashboard kepatuhan), datanya DITAHAN, dan
--  petugas mencatat tindak lanjut (mis. diajukan ke helpdesk SATUSEHAT / IHS Number diisi manual setelah
--  diverifikasi GET Patient/{id}). Tabel ini hanya menyimpan status tindak lanjut — kategori dihitung
--  dari data pasien (builders/identitas.js) agar selalu mutakhir.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS satusehat_pasien_identitas (
  pasien_id   BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  status      ENUM('PERLU_TINDAK_LANJUT','DIAJUKAN','SELESAI','TIDAK_DAPAT_DIKIRIM') NOT NULL DEFAULT 'PERLU_TINDAK_LANJUT',
  catatan     VARCHAR(500) NULL COMMENT 'Tindak lanjut: no. tiket helpdesk SATUSEHAT, alasan tidak dapat dikirim, dsb. (tanpa nomor paspor)',
  updated_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_sspid_status (status, updated_at),
  CONSTRAINT fk_sspid_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id) ON DELETE CASCADE,
  CONSTRAINT fk_sspid_pengguna FOREIGN KEY (updated_by) REFERENCES pengguna(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
