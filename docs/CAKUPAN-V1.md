# Cakupan Migrasi v1 → v2

Status per menu v1. **Tahap 1** (sudah dikerjakan) fokus pada alur pelayanan
pasien inti — dari datang sampai pulang & bayar — karena itu jantung operasional
RS dan yang paling banyak masalah di v1.

Keterangan: ✅ sudah ada di v2 · 🟡 sebagian / digantikan cara baru · ⏳ tahap berikutnya

## Pelayanan pasien

| Menu v1 | v2 | Status |
|---|---|---|
| Antrean poli, farmasi, mesin antrean, loket, display antrean (PHP) | `/antrean`, `/kiosk`, `/display/antrean`, `/display/farmasi` | ✅ |
| Registrasi pasien, daftar registrasi | `/pendaftaran`, `/pendaftaran/baru` | ✅ |
| Pasien (pemasaran) | `/pasien` | ✅ |
| Rawat jalan / rawat darurat / rawat inap (semua sub-form) | `/rawat-jalan`, `/igd`, `/rawat-inap`, ruang kerja RME `/kunjungan/[id]` | ✅ |
| Asesmen awal medis/HD/penyakit dalam, asuhan gizi, catatan kebidanan, EWS, skrining gizi, masuk/keluar ICU, rencana pulang, dll (±40 tabel) | Formulir dinamis — 16 template bawaan (termasuk kebidanan, PEWS, MEOWS, ICU, Morse, Braden, FLACC), RS bisa menambah sendiri | ✅ |
| Sitanganpaten (CPPT), Verif CPPT, Verif CPPT PJRM, Delete & Log CPPT | Tab CPPT + `/verifikasi-cppt` (massal) + soft delete beralasan + audit log | ✅ |
| Triase IGD | Tab Triase (level 1–5) | ✅ |
| Diagnosa / tindakan medik / alkes | Tab Diagnosis (ICD-10/9) & Tindakan (otomatis ke tagihan) | ✅ |
| Laboratorium, Radiologi | `/laboratorium`, `/radiologi`, panel order di RME | ✅ |
| Endoscopy, Patologi Anatomi, Microbiologi, PCR | `/endoskopi`, `/patologi-anatomi`, `/mikrobiologi` (+ antibiogram), hasil khusus per jenis; PCR sebagai layanan lab | ✅ |
| Resep RJ/RI/IGD, Resep pasien non tunai, Resep tunai non registrasi | Resep elektronik + `/farmasi` + penjualan bebas | ✅ |
| Daftar obat farmasi, retur obat/alkes, penyesuaian stok, monitoring obat | `/farmasi/stok` (FEFO, kartu stok, penerimaan, opname, transfer, rusak/expired, retur) | ✅ |
| Amprahan ruangan, verif amprahan | `/logistik/permintaan-unit` (permintaan → persetujuan atasan → distribusi FEFO → terima) | ✅ |
| Billing, verif billing RJ, limit price BPJS | `/kasir` + kontrak penjamin + monitoring biaya JKN berjalan | ✅ |
| Management surat (sakit, sehat, lahir, kematian, visum, narkoba, covid, PCR) | `/surat` — 8 jenis, nomor otomatis | ✅ (covid & PCR dihentikan; bisa ditambah) |
| Ringkasan pasien pulang / klaim | Cetak resume medis teragregasi | ✅ |
| Gizi (pelayanan & e-tiket) | `/gizi` (asesmen, order diet, distribusi, etiket batch sesuai filter) | ✅ |
| PPI | `/ppi` (surveilans HAIs, kebersihan tangan, APD) | ✅ |
| MCU | `/mcu` (paket & kontrak perusahaan, impor peserta, multi-pos, sertifikat, rekap) | ✅ |
| Response time | Laporan waktu tunggu (TaskID) | ✅ |
| Tingkat kepuasan pasien (PHP) | `/kepuasan` + survei publik via QR (`/survei`) + komplain | ✅ |
| BPJS (VClaim, rujukan, SEP) | `/api/v1/bpjs` — dekripsi Node.js, tanpa PHP | ✅ perlu uji dengan kredensial BPJS |

## Data & laporan

| Menu v1 | v2 | Status |
|---|---|---|
| Master data (agama, ICD, info RS, kategori obat, tindakan, lab, daerah, inventory, gizi, dll) | `/master/*` generik + referensi + barang umum di Logistik | ✅ |
| Medical records | Riwayat kunjungan di detail pasien + RME | ✅ |
| Report & Laporan (kunjungan, rekap dokter, obat, kamar, pasien baru, pemakaian obat, kematian, pasien pulang, 20 besar penyakit, dll — PHP/Excel) | `/laporan` — 16 laporan + RL SIRS (`/pelaporan`), ekspor Excel (.xlsx) & cetak | ✅ |
| Pengguna | `/pengguna` (peran & izin granular) | ✅ |
| History / log (PHP) | `/pengaturan/audit` | ✅ |

## Non-klinis

Modul khusus pemerintah daerah di v1 — **SIMKEUDA/BLUD**, **SIBAJA** (pengadaan
pemerintah), master **golongan PNS / eselon / CR** — **tidak dipindahkan** karena
SIMRS v2 dibuat netral untuk semua jenis RS (swasta, BUMN, TNI/Polri, pemerintah).
Fungsinya digantikan modul umum berbasis standar terbaru:

| Menu v1 | Pengganti di v2 |
|---|---|
| SIMKEUDA BLUD / Accounting (COA, kode rekening, saldo) | **Akuntansi & Keuangan (SAK EP 2025)** — COA rumah sakit, jurnal otomatis, piutang BPJS, hutang, kas & bank, aset & penyusutan, laporan keuangan, paket laporan tahunan Kemenkes (Permenkes 6/2026 Ps. 73) |
| SIBAJA (penyedia, barang masuk, monitoring PBJ) | **Logistik & Pengadaan** umum — pemasok, perencanaan (ABC-VEN), PR → PO → penerimaan → hutang, permintaan unit, aset & kalibrasi alat |
| Human Resources (golongan PNS, eselon, IJP, DPLK) | **SDM & Penggajian** — pegawai, STR/SIP, kewenangan klinis, jadwal dinas, presensi, cuti, lembur, payroll PPh 21 TER + BPJS |
| Inventory logistik (asset, BHP non-medis, mutasi, permintaan barang) | Termasuk dalam Logistik & Aset |

Lihat rincian menu, proses, input & output di [SPESIFIKASI-MENU.md](SPESIFIKASI-MENU.md).

## Data v1 yang tidak dipindahkan otomatis

Tagihan lama, CPPT, asesmen, resep, dan hasil penunjang v1 **tetap tersimpan di
database v1** (strukturnya terlalu berbeda dan banyak data tidak konsisten).
Simpan database v1 sebagai arsip baca-saja. File gambar (KTP, tanda tangan) yang
tidak tersalin tercantum di laporan ETL.
