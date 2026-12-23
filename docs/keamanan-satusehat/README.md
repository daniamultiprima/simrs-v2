# Paket SATUSEHAT Security Self-Assessment — SIMRS v2 (PT Dania Multi Prima)

Paket ini berisi bukti kesiapan keamanan untuk integrasi SATUSEHAT. Acuannya adalah template resmi `TEMPLATE_SECURITY ASSESSMEN SATUSEHAT.xlsx`, yang tidak diubah. Bagian-bagiannya:

- isian asesmen
- dokumen tata kelola
- dokumen teknis
- SBOM

## Mulai dari sini

1. **[PANDUAN-BUKTI-ASESMEN.md](PANDUAN-BUKTI-ASESMEN.md)** berisi per kontrol:
   - skor saat ini
   - bukti yang dilampirkan
   - tindakan untuk mencapai skor 3
2. **[SATUSEHAT-Security-Assessment-SIMRS-DMP.xlsx](SATUSEHAT-Security-Assessment-SIMRS-DMP.xlsx)** adalah salinan template yang sudah terisi. Struktur, rumus, dropdown dan format template tetap utuh. Kolom F masih berisi `[Ganti dengan tautan GDrive]` dan harus diganti dengan tautan bukti.

## Isi folder

| Berkas | Isi | Kontrol (On-Prem) |
|---|---|---|
| `01-Kebijakan-Keamanan-Informasi.pdf` | Kebijakan KI: insiden, SLA, autentikasi & akses | 1 |
| `02-Kebijakan-Pelindungan-Data-Pribadi.pdf` | Kebijakan PDP/privasi (UU 27/2022) | 2 |
| `03-Ketentuan-Kerahasiaan-NDA.pdf` | Ketentuan + templat NDA personel | 3 |
| `04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf` | SK PIC Keamanan Informasi & PIC PDP + uraian tugas | 19, 22 |
| `05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf` | Pemisahan prod/staging/dev, larangan data produksi di dev | 6, 18 |
| `06-Rencana-Pemulihan-Bencana-DRP-BCP-dan-Uji-DR.pdf` | DRP/BCP + templat laporan uji DR | (SaaS 23) |
| `03a-NDA-Jefri-Fauzul-Mirzan.pdf` | NDA personel (Kepala IT) siap ditandatangani, 2 meterai | 3 |
| `sumber/` | Sumber HTML yang bisa disunting untuk dokumen 01–06 dan 03a (+ `gaya.css`) | — |
| [ARSITEKTUR-JARINGAN.md](ARSITEKTUR-JARINGAN.md) | Topologi, port/protokol, IP allowlist, syarat reverse proxy, least privilege, pemisahan environment | 4, 5, 6 |
| [ENKRIPSI-AT-REST.md](ENKRIPSI-AT-REST.md) | Lapisan perlindungan data tersimpan, keyring MySQL, alat `enkripsi-db.js`, backup terenkripsi, brankas berkas gocryptfs, penerapan di server demo | 15 |
| [MANAJEMEN-KERENTANAN.md](MANAJEMEN-KERENTANAN.md) | SBOM, SCA (`npm audit`, Dependabot), gitleaks, penyimpanan secret, tenggat perbaikan | 10–13 |
| [PRA-PENTEST-INTERNAL.md](PRA-PENTEST-INTERNAL.md) | Uji keamanan internal pra-pentest (kode & lingkungan uji): ruang lingkup, temuan T-01..T-06, status | 8 (persiapan) |
| [LAPORAN-PENTEST-DEMO.md](LAPORAN-PENTEST-DEMO.md) | Pentest internal pada demo live `demo-simrs.dania.id` (OWASP Top 10 + jaringan): temuan P-01..P-09, perbaikan & retest | 8 (internal, bukan pengganti independen) |
| `sbom/backend.cdx.json`, `sbom/frontend.cdx.json` | Software Bill of Materials CycloneDX 1.5 | 11 |
| `T1-…` s.d. `T6-….pdf` | Versi PDF dari 5 dokumen teknis + panduan bukti. Lampirkan PDF ini ke GDrive; markdown tetap sumbernya. | sesuai dokumen sumber |

## Yang masih harus dilakukan pihak DMP / RS

Detailnya ada di bagian "Tindakan prioritas" pada [PANDUAN-BUKTI-ASESMEN.md](PANDUAN-BUKTI-ASESMEN.md).

- **Dokumen 01–06 & 03a:** nama, jabatan, nomor, kontak, lokasi DR site, dan tanggal (23 Desember 2026) sudah terisi; SLA dan RTO/RPO sudah disetujui manajemen. Tinggal ditandatangani Direktur (dan Jefri Fauzul Mirzan untuk NDA 03a, bermeterai), lalu dipindai.
- **Pentest:** pentest internal demo sudah dilakukan (T6). Tutup temuan terbuka P-01, P-04, P-05, lalu lakukan pentest independen/kompeten (OWASP Top 10 + jaringan) pada instalasi setara produksi. Semua temuan harus ditutup dan diuji ulang.
- **Konfigurasi server produksi RS** (sudah diterapkan di server demo DMP sebagai acuan; lihat ARSITEKTUR-JARINGAN §6):
  - reverse proxy TLS
  - keyring + enkripsi tabel
  - enkripsi disk
  - secret via `*_FILE`
  - wajib 2FA admin
  - daftar IP admin
  - SIEM
- **Repositori Git:** kode v2 ada di GitHub privat `daniamultiprima/simrs-v2`. Pastikan GitHub Actions (job `keamanan`) dan Dependabot aktif, lalu lampirkan tangkapan run CI & PR Dependabot.

## Memperbarui SBOM

```bash
cd backend  && npm sbom --sbom-format cyclonedx --omit dev --package-lock-only > ../docs/keamanan-satusehat/sbom/backend.cdx.json
cd frontend && npm sbom --sbom-format cyclonedx --omit dev --package-lock-only > ../docs/keamanan-satusehat/sbom/frontend.cdx.json
```
