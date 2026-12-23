# Izin peran tambahan per modul (database BARU)

Setiap file `*.js` di folder ini mengekspor `default { KODE_PERAN: ['izin.a', 'izin.b', ...] }`.
`seed.js` memuat semua file (urut nama) di akhir seed dan **menambahkan** (union, idempoten) izin
tersebut ke peran yang sudah ada. Peran berizin `"*"` dilewati; kode peran yang tidak ada dilewati.

Untuk database yang SUDAH berjalan, berikan izin yang sama lewat migrasi
(`UPDATE peran SET izin = JSON_ARRAY_APPEND(...) WHERE kode = ... AND NOT JSON_CONTAINS(...)`).
Satu modul = satu file di sini + satu migrasi → tidak ada bentrok antarmodul di `seed.js`.
