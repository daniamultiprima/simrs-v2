-- Isi ulang tautan referensi alergen untuk baris alergi lama berupa teks dengan keterangan reaksi
-- dalam kurung, mis. "Penisilin (sesak)" / "Kotrimoksazol (ruam kulit)". Dulu pencocokan teks
-- (alergi.service.js cocokReferensi) tidak membuang keterangan dalam kurung → baris tersimpan tanpa
-- alergen_id/kode/kelas_silang: kode ATC tidak terkirim ke SATUSEHAT dan CDSS hanya mengandalkan
-- cadangan pencocokan teks. Sama seperti cocokReferensi: nama persis atau salah satu sinonim.
-- Konservatif: hanya baris tanpa alergen/obat/kode, bukan SALAH_INPUT, dan hanya bila TEPAT SATU
-- referensi aktif yang cocok. Idempoten (baris yang sudah tertaut tidak disentuh lagi).
UPDATE pasien_alergi pa
  JOIN (
    SELECT pa2.id AS pa_id, MIN(ar.id) AS ar_id
      FROM pasien_alergi pa2
      JOIN alergen_ref ar
        ON ar.aktif = 1
       AND (LOWER(ar.nama) = LOWER(TRIM(SUBSTRING_INDEX(pa2.nama_zat, '(', 1)))
            OR FIND_IN_SET(LOWER(TRIM(SUBSTRING_INDEX(pa2.nama_zat, '(', 1))), REPLACE(LOWER(ar.sinonim), ', ', ',')) > 0)
     WHERE pa2.alergen_id IS NULL AND pa2.barang_id IS NULL AND pa2.kode IS NULL
       AND pa2.status_verifikasi <> 'SALAH_INPUT'
       AND TRIM(SUBSTRING_INDEX(pa2.nama_zat, '(', 1)) <> ''
     GROUP BY pa2.id
    HAVING COUNT(DISTINCT ar.id) = 1
  ) m ON m.pa_id = pa.id
  JOIN alergen_ref r ON r.id = m.ar_id
   SET pa.alergen_id   = r.id,
       pa.kategori     = r.kategori,
       pa.kode_sistem  = r.sistem,
       pa.kode         = r.kode,
       pa.kode_display = r.display,
       pa.kelas_silang = COALESCE(pa.kelas_silang, r.kelas_silang)
