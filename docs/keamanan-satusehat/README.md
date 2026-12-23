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
| `sumber/` | Sumber HTML yang bisa disunting untuk dokumen 01–06 (+ `gaya.css`) | — |
| [ARSITEKTUR-JARINGAN.md](ARSITEKTUR-JARINGAN.md) | Topologi, port/protokol, IP allowlist, syarat reverse proxy, least privilege, pemisahan environment | 4, 5, 6 |
| [ENKRIPSI-AT-REST.md](ENKRIPSI-AT-REST.md) | Lapisan perlindungan data tersimpan, keyring MySQL, alat `enkripsi-db.js`, backup terenkripsi | 15 |
| [MANAJEMEN-KERENTANAN.md](MANAJEMEN-KERENTANAN.md) | SBOM, SCA (`npm audit`, Dependabot), gitleaks, penyimpanan secret, tenggat perbaikan | 10–13 |
| [PRA-PENTEST-INTERNAL.md](PRA-PENTEST-INTERNAL.md) | Uji keamanan internal pra-pentest: ruang lingkup, temuan T-01..T-06, status | 8 (persiapan) |
| `sbom/backend.cdx.json`, `sbom/frontend.cdx.json` | Software Bill of Materials CycloneDX 1.5 | 11 |
| `T1-…` s.d. `T5-….pdf` | Versi PDF dari 4 dokumen teknis + panduan bukti. Lampirkan PDF ini ke GDrive; markdown tetap sumbernya. | sesuai dokumen sumber |

## Yang masih harus dilakukan pihak DMP / RS

Detailnya ada di bagian "Tindakan prioritas" pada [PANDUAN-BUKTI-ASESMEN.md](PANDUAN-BUKTI-ASESMEN.md).

- **Dokumen 01–06:** isi semua isian `[ … ]` (nama, tanggal, nomor, kontak, lokasi DR site), lalu disahkan atau ditandatangani Direktur. Angka usulan seperti SLA dan RTO/RPO harus diputuskan manajemen.
- **Pentest:** lakukan pentest independen atau internal yang kompeten (OWASP Top 10 + jaringan) pada instalasi setara produksi. Semua temuan harus ditutup dan diuji ulang.
- **Konfigurasi server produksi:**
  - reverse proxy TLS
  - keyring + enkripsi tabel
  - enkripsi disk
  - secret via `*_FILE`
  - wajib 2FA admin
  - daftar IP admin
  - SIEM
- **Repositori Git untuk kode v2:** diperlukan agar CI (job `keamanan`) dan Dependabot aktif.

## Memperbarui SBOM

```bash
cd backend  && npm sbom --sbom-format cyclonedx --package-lock-only > ../docs/keamanan-satusehat/sbom/backend.cdx.json
cd frontend && npm sbom --sbom-format cyclonedx --package-lock-only > ../docs/keamanan-satusehat/sbom/frontend.cdx.json
```
