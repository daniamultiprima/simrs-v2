/**
 * Definisi SQL bersama Monitor Integrasi (dipakai juga pemeriksa "integrasi gagal" modules/notif-staf).
 * Alias tabel integrasi_log WAJIB `l`.
 *
 * SUKSES:
 *  - SATUSEHAT : HTTP 2xx (kode_respon = status HTTP, lihat satusehat.client.js).
 *  - BPJS/E-Klaim: metaData.code 200 / 1 (Aplicares) / OK (uji koneksi) dan HTTP < 400 (atau tanpa HTTP).
 *  Galat jaringan tercatat tanpa kode (NULL) / HTTP 0 → dihitung GAGAL.
 */
export const SUKSES_SQL = `(CASE WHEN l.kode = 'SATUSEHAT' THEN COALESCE(l.status_http BETWEEN 200 AND 299, 0)
  ELSE (COALESCE(l.status_http, 200) BETWEEN 200 AND 399 AND COALESCE(l.kode_respon, '') IN ('200','1','OK')) END)`;

/** Layanan yang dipantau + izin yang membuka masing-masing (selain sistem.integrasi = semua). */
export const LAYANAN = [
  { kode: 'BPJS_VCLAIM', nama: 'BPJS VClaim', izin: 'bpjs.lihat' },
  { kode: 'BPJS_ANTREAN', nama: 'BPJS Antrean (Mobile JKN)', izin: 'bpjs.lihat' },
  { kode: 'BPJS_APLICARES', nama: 'BPJS Aplicares', izin: 'bpjs.lihat' },
  { kode: 'BPJS_APOTEK', nama: 'BPJS Apotek Online', izin: 'bpjs.lihat' },
  { kode: 'EKLAIM', nama: 'E-Klaim INA-CBG', izin: 'bpjs.lihat' },
  { kode: 'SATUSEHAT', nama: 'SATUSEHAT', izin: 'satusehat.lihat' },
];
