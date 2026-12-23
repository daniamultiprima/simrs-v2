-- =============================================================================
--  131 — Petakan unit hasil migrasi v1 ke jenis unit penunjang yang baru.
--  Data v1 sudah punya poli "Patologi Anatomi" (kode PA, tercatat sebagai LAB)
--  dan "Medical Check Up" (kode MCU, tercatat sebagai POLI). Unit itu yang
--  dipakai, sehingga INSERT IGNORE di 130 tidak membuat unit ganda.
-- =============================================================================
UPDATE unit SET jenis = 'PA'  WHERE kode = 'PA'  AND jenis = 'LAB'  AND nama LIKE '%atologi%';
UPDATE unit SET jenis = 'MCU' WHERE kode = 'MCU' AND jenis = 'POLI' AND nama LIKE '%heck%';
