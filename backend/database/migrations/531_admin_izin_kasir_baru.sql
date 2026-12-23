-- =============================================================================
-- 531 — Admin RS memegang izin baru peran KASIR (kasir.item, kasir.deposit)
--
-- Aturan 470: ADMIN = gabungan izin peran pelayanan yang ia kelola (termasuk KASIR) agar tetap
-- bisa membuat/menetapkan akun kasir ("peran ⊆ izin aktor"). Izin persetujuan pengembalian
-- deposit (kasir.deposit_setuju) TIDAK diberikan — milik Keuangan (pemisahan tugas).
-- =============================================================================
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.item')
 WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"kasir.item"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.deposit')
 WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"kasir.deposit"') AND NOT JSON_CONTAINS(izin, '"*"');
