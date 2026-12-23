-- =============================================================================
-- 603 — Lebarkan integrasi_log.method (VARCHAR(10) → VARCHAR(40)).
--
-- E-Klaim mencatat NAMA METODE web service di kolom ini (set_claim_data, send_claim_individual,
-- get_claim_status, idrg_to_inacbg_import, …) yang lebih dari 10 karakter → INSERT log gagal
-- ("Data too long for column 'method'") sehingga jejak integrasi E-Klaim selama ini hilang.
-- Ditemukan saat membangun berkas klaim elektronik (P1-01).
-- =============================================================================
ALTER TABLE integrasi_log MODIFY COLUMN method VARCHAR(40) NULL;
