-- Editor menu: menggeser urutan satu menu menormalkan urutan SELURUH menu di grupnya.
-- Sebelumnya setiap menu yang tergeser ditandai is_diubah = 1 → semua tampil "Diubah"
-- (+ tombol Kembalikan default) dan label/ikon bawaannya membeku (pembaruan dari kode
-- tidak lagi diterapkan). Urutan kini punya penanda sendiri.
ALTER TABLE menu ADD COLUMN urutan_diubah TINYINT(1) NOT NULL DEFAULT 0 AFTER is_diubah;
