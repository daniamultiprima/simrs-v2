-- ID SATUSEHAT (Patient/Practitioner) bisa berupa UUID 36 karakter (sandbox & MPI baru),
-- tidak hanya "P0xxxxxxxxx"/angka. Samakan dengan satusehat_resource.resource_id (VARCHAR 64).
ALTER TABLE nakes MODIFY ihs_id VARCHAR(64) NULL COMMENT 'ID Practitioner SATUSEHAT';
ALTER TABLE pasien MODIFY ihs_number VARCHAR(64) NULL COMMENT 'ID Patient SATUSEHAT';
ALTER TABLE satusehat_kyc_log MODIFY ihs_number VARCHAR(64) NULL;
