/**
 * REGISTRI INTEGRASI EKSTERNAL.
 *
 * Setiap integrasi (BPJS VClaim, Antrean RS, Aplicares, SATUSEHAT, E-Klaim,
 * SIRANAP, SMTP, WhatsApp) didefinisikan sekali di INTEGRASI_DEF: field
 * konfigurasi biasa (mis. URL, kode PPK) & field rahasia (mis. secret key).
 * Super Admin mengisinya dari UI; modul bridging membaca lewat getIntegrasi().
 *
 *   const cfg = await getIntegrasi('BPJS_VCLAIM');
 *   if (!cfg.aktif) throw ...;  cfg.konfigurasi.base_url, cfg.rahasia.secret_key
 *
 * Modul bridging juga bisa mendaftarkan fungsi "uji koneksi":
 *   registerTester('BPJS_VCLAIM', async (cfg) => ({ ok: true, pesan: 'Terhubung' }))
 */
import { query, queryOne } from '../db/pool.js';
import { decryptSecret } from './vault.js';
import { AppError } from './errors.js';
import { cekNik, hanyaDigit, validKodePpk, validKodeRs } from './standar/index.js';

/**
 * Definisi field. type: text | url | password | select | number | bool
 * `rahasia: true` → disimpan terenkripsi & tidak pernah dikirim ke browser.
 */
export const INTEGRASI_DEF = {
  BPJS_VCLAIM: {
    nama: 'BPJS Kesehatan — VClaim 2.0',
    deskripsi: 'Kepesertaan, rujukan, SEP, rencana kontrol/SPRI, PRB, LPK, monitoring klaim.',
    fields: [
      { key: 'base_url', label: 'Base URL', type: 'url', placeholder: 'https://apijkn.bpjs-kesehatan.go.id/vclaim-rest', default_dev: 'https://apijkn-dev.bpjs-kesehatan.go.id/vclaim-rest-dev' },
      { key: 'kode_ppk', label: 'Kode PPK / Faskes RS', type: 'text' },
      { key: 'cons_id', label: 'Consumer ID (cons-id)', type: 'text' },
      { key: 'secret_key', label: 'Consumer Secret', type: 'password', rahasia: true },
      { key: 'user_key', label: 'User Key VClaim', type: 'password', rahasia: true },
      // iCare JKN (riwayat pelayanan peserta lintas faskes). Konfirmasi URL di katalog trust-mark terbaru.
      { key: 'icare_url', label: 'URL iCare JKN (validate)', type: 'url', placeholder: 'https://apijkn.bpjs-kesehatan.go.id/wsihs/api/rs/validate', default_dev: 'https://apijkn-dev.bpjs-kesehatan.go.id/ihs_dev/api/rs/validate' },
    ],
  },
  BPJS_ANTREAN: {
    nama: 'BPJS Kesehatan — Antrean RS (Mobile JKN)',
    deskripsi: 'Kirim antrean & TaskID ke BPJS; terima permintaan Mobile JKN (WS RS).',
    fields: [
      { key: 'base_url', label: 'Base URL', type: 'url', placeholder: 'https://apijkn.bpjs-kesehatan.go.id/antreanrs', default_dev: 'https://apijkn-dev.bpjs-kesehatan.go.id/antreanrs_dev' },
      { key: 'cons_id', label: 'Consumer ID (kosongkan = sama dgn VClaim)', type: 'text' },
      { key: 'secret_key', label: 'Consumer Secret (kosongkan = sama dgn VClaim)', type: 'password', rahasia: true },
      { key: 'user_key', label: 'User Key Antrean', type: 'password', rahasia: true },
      { key: 'ws_username', label: 'Username WS RS (dipakai BPJS memanggil RS)', type: 'text' },
      { key: 'ws_password', label: 'Password WS RS', type: 'password', rahasia: true },
      // Antrean farmasi (katalog Antrean RS): task 5 menyertakan jenisresep & RS melapor /antrean/farmasi/add.
      { key: 'antrean_farmasi', label: 'RS memakai antrean farmasi Mobile JKN', type: 'bool' },
    ],
  },
  BPJS_APLICARES: {
    nama: 'BPJS Kesehatan — Aplicares (ketersediaan kamar)',
    deskripsi: 'Sinkronisasi jumlah tempat tidur tersedia per kelas ke BPJS.',
    fields: [
      { key: 'base_url', label: 'Base URL', type: 'url', placeholder: 'https://new-api.bpjs-kesehatan.go.id/aplicaresws', default_dev: 'https://dvlp.bpjs-kesehatan.go.id:8888/aplicaresws' },
      { key: 'kode_ppk', label: 'Kode PPK', type: 'text' },
      { key: 'cons_id', label: 'Consumer ID (kosongkan = sama dgn VClaim)', type: 'text' },
      { key: 'secret_key', label: 'Consumer Secret (kosongkan = sama dgn VClaim)', type: 'password', rahasia: true },
      { key: 'user_key', label: 'User Key (opsional, kosongkan = sama dgn VClaim)', type: 'password', rahasia: true },
    ],
  },
  BPJS_APOTEK: {
    nama: 'BPJS Kesehatan — Apotek Online',
    deskripsi: 'Klaim obat kronis / PRB melalui Apotek Online.',
    fields: [
      { key: 'base_url', label: 'Base URL', type: 'url', placeholder: 'https://apijkn.bpjs-kesehatan.go.id/apotek-rest', default_dev: 'https://apijkn-dev.bpjs-kesehatan.go.id/apotek-rest-dev' },
      { key: 'kode_apotek', label: 'Kode Apotek', type: 'text' },
      { key: 'user_key', label: 'User Key Apotek', type: 'password', rahasia: true },
    ],
  },
  SATUSEHAT: {
    nama: 'SATUSEHAT (Kemenkes) — FHIR R4',
    deskripsi: 'Kirim data rekam medis elektronik ke platform SATUSEHAT (wajib, Permenkes 24/2022).',
    fields: [
      { key: 'auth_url', label: 'Auth URL', type: 'url', placeholder: 'https://api-satusehat.kemkes.go.id/oauth2/v1', default_dev: 'https://api-satusehat-stg.dto.kemkes.go.id/oauth2/v1' },
      { key: 'base_url', label: 'FHIR Base URL', type: 'url', placeholder: 'https://api-satusehat.kemkes.go.id/fhir-r4/v1', default_dev: 'https://api-satusehat-stg.dto.kemkes.go.id/fhir-r4/v1' },
      { key: 'organization_id', label: 'Organization ID (IHS)', type: 'text' },
      { key: 'client_id', label: 'Client ID', type: 'text' },
      { key: 'client_secret', label: 'Client Secret', type: 'password', rahasia: true },
      // Location.position (longitude & latitude) wajib di SATUSEHAT — titik lokasi gedung RS.
      { key: 'latitude', label: 'Latitude RS (mis. -6.2297)', type: 'text', placeholder: '-6.2297' },
      { key: 'longitude', label: 'Longitude RS (mis. 106.8295)', type: 'text', placeholder: '106.8295' },
    ],
  },
  EKLAIM: {
    nama: 'E-Klaim INA-CBG / iDRG (Kemenkes)',
    deskripsi: 'Web service aplikasi E-Klaim lokal untuk grouping & finalisasi klaim JKN.',
    fields: [
      { key: 'base_url', label: 'URL WS E-Klaim', type: 'url', placeholder: 'http://ip-server-eklaim/E-Klaim/ws.php' },
      { key: 'coder_nik', label: 'NIK Coder (default)', type: 'text' },
      { key: 'kode_tarif', label: 'Kode tarif RS (mis. CP, BP, AP, CS, BS, AS)', type: 'text', placeholder: 'CS' },
      { key: 'encryption_key', label: 'Encryption Key E-Klaim', type: 'password', rahasia: true },
      // E-Klaim 5.10+: grouping iDRG dulu (idrg_diagnosa_set → grouper idrg → final → import ke INA-CBG).
      { key: 'idrg', label: 'Pakai alur iDRG (E-Klaim 5.10 ke atas)', type: 'bool' },
    ],
  },
  SIRANAP: {
    nama: 'SIRANAP (Kemenkes) — ketersediaan tempat tidur',
    deskripsi: 'Pelaporan ketersediaan tempat tidur secara real-time.',
    fields: [
      { key: 'base_url', label: 'Base URL', type: 'url', placeholder: 'https://sirs.kemkes.go.id/fo/index.php' },
      { key: 'kode_rs', label: 'Kode RS (Kemenkes)', type: 'text' },
      { key: 'password', label: 'Password', type: 'password', rahasia: true },
    ],
  },
  SMTP: {
    nama: 'Email (SMTP)',
    deskripsi: 'Kirim hasil pemeriksaan / slip gaji / notifikasi lewat email.',
    fields: [
      { key: 'host', label: 'Host', type: 'text' },
      { key: 'port', label: 'Port', type: 'number', placeholder: '587' },
      { key: 'secure', label: 'SSL/TLS', type: 'bool' },
      { key: 'user', label: 'Username', type: 'text' },
      { key: 'from', label: 'Alamat pengirim', type: 'text' },
      { key: 'password', label: 'Password', type: 'password', rahasia: true },
    ],
  },
  WHATSAPP: {
    nama: 'WhatsApp Gateway (HTTP)',
    deskripsi: 'Pengingat kontrol & antrean via gateway WhatsApp pilihan RS (format HTTP POST generik).',
    fields: [
      { key: 'url', label: 'Endpoint kirim pesan', type: 'url' },
      { key: 'pengirim', label: 'Nomor pengirim', type: 'text' },
      { key: 'token', label: 'Token / API key', type: 'password', rahasia: true },
      // Pesan masuk (chatbot) dari gateway: POST /api/v1/notifikasi/wa/gateway-masuk, header X-Webhook-Token.
      { key: 'webhook_token', label: 'Token webhook pesan masuk (opsional, untuk chatbot)', type: 'password', rahasia: true },
    ],
  },
  // WhatsApp Business Platform resmi (modules/notifikasi/wa-cloud.js, migrasi 711–712). Bila AKTIF, semua
  // pesan WA dikirim lewat Cloud API (template HSM di luar jendela 24 jam) menggantikan gateway generik.
  WHATSAPP_CLOUD: {
    nama: 'WhatsApp Business Platform — Cloud API (Meta)',
    deskripsi:
      'Pengirim resmi WhatsApp: template HSM terdaftar, jendela layanan 24 jam, webhook status kirim/baca/gagal (tanda tangan X-Hub-Signature-256), STOP/opt-out, chatbot dua arah. Bila aktif, menggantikan gateway HTTP generik.',
    kategori: 'NOTIFIKASI',
    webhook_path: '/api/v1/notifikasi/wa/webhook',
    fields: [
      { key: 'phone_number_id', label: 'Phone Number ID', type: 'text' },
      { key: 'waba_id', label: 'WhatsApp Business Account ID (catatan)', type: 'text' },
      { key: 'versi_api', label: 'Versi Graph API', type: 'text', placeholder: 'v21.0' },
      { key: 'api_url', label: 'URL API (khusus mode DEV / server tiruan; PROD selalu graph.facebook.com)', type: 'url', placeholder: 'https://graph.facebook.com' },
      { key: 'bahasa_template', label: 'Kode bahasa template bawaan', type: 'text', placeholder: 'id' },
      { key: 'chatbot_aktif', label: 'Aktifkan chatbot pesan masuk', type: 'bool' },
      { key: 'access_token', label: 'Access token (System User, permanen)', type: 'password', rahasia: true },
      { key: 'app_secret', label: 'App Secret (verifikasi tanda tangan webhook)', type: 'password', rahasia: true },
      { key: 'verify_token', label: 'Verify token webhook (bebas, samakan dengan di Meta)', type: 'password', rahasia: true },
    ],
  },
  // WhatsApp lewat perangkat tertaut (modules/notifikasi/wa-baileys.js, pustaka Baileys — TIDAK RESMI).
  // Super Admin menautkan nomor dengan memindai QR di kartu integrasi ini (tidak ada kredensial).
  // Urutan pengirim WA: Cloud API (bila aktif) → Baileys (aktif & terhubung) → gateway HTTP generik.
  WHATSAPP_BAILEYS: {
    nama: 'WhatsApp (scan QR — Baileys, tidak resmi)',
    deskripsi:
      'Hubungkan nomor WhatsApp RS cukup dengan memindai QR (seperti WhatsApp Web) — tanpa pihak ketiga. Protokol TIDAK RESMI: ada risiko nomor diblokir WhatsApp; pakai nomor khusus RS dan utamakan Cloud API resmi untuk produksi.',
    kategori: 'NOTIFIKASI',
    fields: [
      { key: 'jeda_kirim_ms', label: 'Jeda minimum antar pesan (ms) — mengurangi risiko blokir', type: 'number', placeholder: '3000' },
      { key: 'maks_per_menit', label: 'Maksimum pesan per menit', type: 'number', placeholder: '20' },
      { key: 'chatbot_aktif', label: 'Aktifkan chatbot pesan masuk (bila Cloud API nonaktif)', type: 'bool' },
    ],
  },
  // Ditambahkan modul penunjang lanjut (migrasi 130).
  LIS: {
    nama: 'LIS / Alat Laboratorium',
    deskripsi:
      'Middleware alat lab mengirim hasil ke POST /api/v1/lis/hasil (Content-Type application/vnd.simrs.lis+json) dengan tanda tangan HMAC-SHA256. Hasil tetap divalidasi petugas.',
    fields: [
      { key: 'base_url', label: 'URL middleware LIS (opsional, untuk catatan)', type: 'url' },
      { key: 'key_id', label: 'Key ID (header X-LIS-Key)', type: 'text' },
      { key: 'secret', label: 'Secret HMAC', type: 'password', rahasia: true },
    ],
  },
  // Gateway HL7 v2 / ASTM (modules/hl7, migrasi 614). MLLP tidak punya autentikasi → batasi lewat
  // jaringan LAN/VPN + daftar IP sumber. Host divalidasi saat dihubungi (anti SSRF, port ≥ 1024).
  HL7_GATEWAY: {
    nama: 'Gateway HL7 v2 / ASTM (LIS & RIS/Modality Worklist)',
    deskripsi:
      'Kirim ORM^O01 (order baru/batal) lewat MLLP ke LIS & broker Modality Worklist/RIS (ACSN di OBR-18); terima ORU^R01 (MLLP) & ASTM E1394 (E1381/TCP) dari alat. Hasil masuk tetap divalidasi petugas.',
    kategori: 'PENUNJANG',
    fields: [
      { key: 'lis_host', label: 'Host LIS (IP/nama host, kosong = order lab tidak dikirim)', type: 'text', placeholder: '192.168.10.20' },
      { key: 'lis_port', label: 'Port MLLP LIS', type: 'number', placeholder: '2575' },
      { key: 'lis_app', label: 'Nama aplikasi LIS (MSH-5)', type: 'text', placeholder: 'LIS' },
      { key: 'ris_host', label: 'Host broker MWL / RIS (kosong = order radiologi tidak dikirim)', type: 'text', placeholder: '192.168.10.30' },
      { key: 'ris_port', label: 'Port MLLP broker MWL / RIS', type: 'number', placeholder: '2576' },
      { key: 'ris_app', label: 'Nama aplikasi RIS/MWL (MSH-5)', type: 'text', placeholder: 'MWL' },
      { key: 'sending_app', label: 'Nama aplikasi pengirim (MSH-3)', type: 'text', placeholder: 'SIMRS' },
      { key: 'sending_facility', label: 'Kode fasilitas pengirim (MSH-4)', type: 'text', placeholder: 'RS' },
      { key: 'versi', label: 'Versi HL7 (MSH-12)', type: 'text', placeholder: '2.3.1' },
      { key: 'timeout_ms', label: 'Batas tunggu ACK (ms)', type: 'number', placeholder: '10000' },
      { key: 'listen_aktif', label: 'Aktifkan pendengar hasil (ORU^R01 MLLP / ASTM)', type: 'bool' },
      { key: 'listen_host', label: 'Alamat bind pendengar', type: 'text', placeholder: '0.0.0.0' },
      { key: 'listen_port', label: 'Port pendengar MLLP (ORU^R01)', type: 'number', placeholder: '2575' },
      { key: 'astm_port', label: 'Port pendengar ASTM E1381 (kosong = nonaktif)', type: 'number', placeholder: '5000' },
      { key: 'ip_diizinkan', label: 'IP sumber yang diizinkan (pisahkan koma; kosong = semua di LAN)', type: 'text', placeholder: '192.168.10.20, 192.168.10.30' },
      { key: 'maks_kb', label: 'Ukuran pesan maksimum (KB)', type: 'number', placeholder: '1024' },
      // ADT keluar (N2-37): A01/A04/A08/A03/A40 dari event kunjungan/pasien/gabung pasien.
      { key: 'adt_lis', label: 'Kirim ADT (A01/A04/A08/A03/A40) ke LIS', type: 'bool' },
      { key: 'adt_ris', label: 'Kirim ADT (A01/A04/A08/A03/A40) ke RIS / broker PACS', type: 'bool' },
    ],
  },
  PACS: {
    nama: 'PACS (viewer citra radiologi)',
    deskripsi: 'Tombol "Buka di PACS" pada hasil radiologi. Template URL memakai {acc} (accession number) dan {rm} (No. RM).',
    fields: [
      { key: 'viewer_url', label: 'Template URL viewer', type: 'url', placeholder: 'https://pacs.rs.id/viewer?accession={acc}' },
      // Viewer DICOMweb di RME (N2-39): SIMRS menjadi proxy berizin QIDO-RS/WADO-RS (kredensial PACS tidak ke browser).
      { key: 'dicomweb_url', label: 'Base URL DICOMweb (QIDO-RS/WADO-RS), mis. dcm4chee …/rs atau Orthanc …/dicom-web', type: 'url', placeholder: 'http://192.168.10.30:8080/dcm4chee-arc/aets/DCM4CHEE/rs' },
      { key: 'dicomweb_auth', label: 'Autentikasi DICOMweb: none | basic | bearer', type: 'text', placeholder: 'none' },
      { key: 'dicomweb_user', label: 'Username DICOMweb (basic)', type: 'text' },
      { key: 'dicomweb_secret', label: 'Password / token DICOMweb', type: 'password', rahasia: true },
    ],
  },
  // Pembayaran online (modules/payment-gateway, migrasi 180). Mode DEV = sandbox, PROD = produksi;
  // URL API provider tertanam di kode (tidak bisa diarahkan ke host lain dari UI).
  PG_MIDTRANS: {
    nama: 'Pembayaran Online — Midtrans (QRIS, VA, e-wallet, kartu)',
    deskripsi: 'QRIS tampil di layar kasir/portal (Core API) atau halaman pembayaran Snap. Konfirmasi via notifikasi HTTP bertanda tangan SHA-512 + cek status ke API.',
    kategori: 'PEMBAYARAN',
    webhook_path: '/api/v1/payment-gateway/webhook/midtrans',
    fields: [
      { key: 'server_key', label: 'Server Key', type: 'password', rahasia: true },
      { key: 'merchant_id', label: 'Merchant ID (catatan)', type: 'text' },
      { key: 'url_publik', label: 'URL publik SIMRS (untuk halaman kembali)', type: 'url', placeholder: 'https://simrs.rs-anda.id' },
      { key: 'metode_qris', label: 'Aktifkan QRIS di layar', type: 'bool' },
      { key: 'qris_acquirer', label: 'Acquirer QRIS (gopay / airpay shopee)', type: 'text', placeholder: 'gopay' },
      { key: 'metode_link', label: 'Aktifkan halaman pembayaran Snap (VA, e-wallet, kartu)', type: 'bool' },
      { key: 'snap_metode', label: 'Saluran Snap (pisahkan koma; kosong = semua yang aktif)', type: 'text', placeholder: 'other_qris,bca_va,bni_va,bri_va,gopay,shopeepay' },
      { key: 'masa_berlaku_menit', label: 'Masa berlaku pembayaran (menit)', type: 'number', placeholder: '15' },
    ],
  },
  PG_XENDIT: {
    nama: 'Pembayaran Online — Xendit (QRIS, VA, e-wallet)',
    deskripsi: 'QRIS lewat Payments API v3 (Payment Request) atau halaman pembayaran Payment Session. Webhook diverifikasi token x-callback-token + cek status ke API.',
    kategori: 'PEMBAYARAN',
    webhook_path: '/api/v1/payment-gateway/webhook/xendit',
    fields: [
      { key: 'secret_key', label: 'Secret API Key (xnd_development_… / xnd_production_…)', type: 'password', rahasia: true },
      { key: 'webhook_token', label: 'Webhook Verification Token', type: 'password', rahasia: true },
      { key: 'url_publik', label: 'URL publik SIMRS (untuk halaman kembali, wajib https)', type: 'url', placeholder: 'https://simrs.rs-anda.id' },
      { key: 'metode_qris', label: 'Aktifkan QRIS di layar', type: 'bool' },
      { key: 'metode_link', label: 'Aktifkan halaman pembayaran (Payment Session)', type: 'bool' },
      { key: 'saluran_link', label: 'Saluran halaman pembayaran (pisahkan koma; kosong = semua)', type: 'text', placeholder: 'QRIS,BCA_VIRTUAL_ACCOUNT,BNI_VIRTUAL_ACCOUNT,OVO,DANA' },
      { key: 'masa_berlaku_menit', label: 'Masa berlaku pembayaran (menit)', type: 'number', placeholder: '15' },
    ],
  },
  PG_STRIPE: {
    nama: 'Pembayaran Online — Stripe (kartu; QRIS preview)',
    deskripsi: 'Stripe Checkout (halaman hosted). PERHATIAN: akun bisnis Indonesia & QRIS di Stripe masih berstatus preview — lihat docs/PEMBAYARAN-ONLINE.md.',
    kategori: 'PEMBAYARAN',
    webhook_path: '/api/v1/payment-gateway/webhook/stripe',
    fields: [
      { key: 'secret_key', label: 'Secret key / restricted key (sk_… / rk_…)', type: 'password', rahasia: true },
      { key: 'webhook_secret', label: 'Signing secret webhook (whsec_…)', type: 'password', rahasia: true },
      { key: 'url_publik', label: 'URL publik SIMRS (wajib, untuk halaman kembali)', type: 'url', placeholder: 'https://simrs.rs-anda.id' },
      { key: 'metode_link', label: 'Aktifkan Stripe Checkout', type: 'bool' },
      { key: 'masa_berlaku_menit', label: 'Masa berlaku pembayaran (menit, min. 30 untuk Stripe)', type: 'number', placeholder: '30' },
    ],
  },
  // ---- Pelaporan wajib program Kemenkes (modules/surveilans, migrasi 270) ----------
  // Aplikasi program belum menerbitkan spesifikasi API publik untuk SIMRS. Adapter HTTP
  // generik di bawah SIAP dipakai begitu RS memperoleh spesifikasi/PKS (endpoint, cara
  // autentikasi). Sebelum itu: kasus ditinjau di SIMRS → diekspor/diinput ke aplikasi resmi
  // → ditandai "dilaporkan manual" + nomor registrasinya. Lihat docs/INTEGRASI-WAJIB.md.
  SITB: {
    nama: 'SITB — Sistem Informasi Tuberkulosis (Kemenkes)',
    deskripsi: 'Notifikasi kasus TBC (ICD-10 A15–A19) dari diagnosis dokter. ADAPTER SIAP, MENUNGGU SPESIFIKASI/PKS bridging SITB.',
    kategori: 'PELAPORAN',
    fields: [
      { key: 'base_url', label: 'Base URL API (dari tim SITB)', type: 'url', placeholder: 'https://sitb.kemkes.go.id' },
      { key: 'path_kirim', label: 'Path kirim kasus', type: 'text', placeholder: '/api/...' },
      { key: 'auth', label: 'Autentikasi: bearer | basic | header', type: 'text', placeholder: 'bearer' },
      { key: 'username', label: 'Username / Kode faskes SITB', type: 'text' },
      { key: 'field_id', label: 'Field ID kasus pada respons (mis. data.id)', type: 'text', placeholder: 'data.id' },
      { key: 'token', label: 'Token / password', type: 'password', rahasia: true },
    ],
  },
  SIHA: {
    nama: 'SIHA — Sistem Informasi HIV/AIDS & IMS (Kemenkes)',
    deskripsi: 'Notifikasi HIV (B20–B24, Z21) & IMS (A50–A64). ADAPTER SIAP, MENUNGGU SPESIFIKASI/PKS — data HIV sangat rahasia, hanya untuk petugas PDP.',
    kategori: 'PELAPORAN',
    fields: [
      { key: 'base_url', label: 'Base URL API', type: 'url' },
      { key: 'path_kirim', label: 'Path kirim kasus', type: 'text' },
      { key: 'auth', label: 'Autentikasi: bearer | basic | header', type: 'text', placeholder: 'bearer' },
      { key: 'username', label: 'Username / Kode layanan SIHA', type: 'text' },
      { key: 'field_id', label: 'Field ID kasus pada respons', type: 'text', placeholder: 'data.id' },
      { key: 'token', label: 'Token / password', type: 'password', rahasia: true },
    ],
  },
  SKDR: {
    nama: 'SKDR / EWARS — Kewaspadaan Dini Penyakit Potensial KLB',
    deskripsi: 'Laporan mingguan W2 (24 penyakit/sindrom) & notifikasi W1 ≤ 24 jam. ADAPTER SIAP, MENUNGGU SPESIFIKASI/PKS (skdr.surveilans.org).',
    kategori: 'PELAPORAN',
    fields: [
      { key: 'base_url', label: 'Base URL API', type: 'url', placeholder: 'https://skdr.surveilans.org' },
      { key: 'path_kirim', label: 'Path kirim laporan mingguan (W2)', type: 'text' },
      { key: 'path_w1', label: 'Path kirim notifikasi W1 (opsional)', type: 'text' },
      { key: 'auth', label: 'Autentikasi: bearer | basic | header', type: 'text', placeholder: 'bearer' },
      { key: 'username', label: 'Kode unit pelapor (RS sentinel)', type: 'text' },
      { key: 'awal_minggu', label: 'Minggu epidemiologi dimulai hari (SENIN / MINGGU)', type: 'text', placeholder: 'SENIN' },
      { key: 'field_id', label: 'Field ID laporan pada respons (mis. data.id)', type: 'text', placeholder: 'data.id' },
      { key: 'token', label: 'Token / password', type: 'password', rahasia: true },
    ],
  },
  MPDN: {
    nama: 'MPDN — Notifikasi Kematian Ibu & Perinatal',
    deskripsi: 'Kematian maternal (O00–O99) & perinatal/neonatal dari pemulangan meninggal. ADAPTER SIAP, MENUNGGU SPESIFIKASI/PKS (mpdn.kemkes.go.id).',
    kategori: 'PELAPORAN',
    fields: [
      { key: 'base_url', label: 'Base URL API', type: 'url' },
      { key: 'path_kirim', label: 'Path kirim notifikasi', type: 'text' },
      { key: 'auth', label: 'Autentikasi: bearer | basic | header', type: 'text', placeholder: 'bearer' },
      { key: 'username', label: 'Username / kode faskes', type: 'text' },
      { key: 'field_id', label: 'Field ID notifikasi pada respons', type: 'text', placeholder: 'data.id' },
      { key: 'token', label: 'Token / password', type: 'password', rahasia: true },
    ],
  },
  // ---- Tanda tangan elektronik tersertifikasi (modules/tte, migrasi 272) -----------
  TTE: {
    nama: 'Tanda Tangan Elektronik Tersertifikasi (PSrE)',
    deskripsi:
      'Penyedia: BSRE (BSrE–BSSN, API Esign Client Service — terdokumentasi) atau PERURI / PRIVY / VIDA / LAINNYA (adapter generik, menunggu spesifikasi & PKS penyedia). Passphrase tidak pernah disimpan.',
    kategori: 'TTE',
    fields: [
      { key: 'provider', label: 'Penyedia (BSRE / PERURI / PRIVY / VIDA / LAINNYA)', type: 'text', placeholder: 'BSRE' },
      { key: 'base_url', label: 'Base URL API Esign Client / gateway PSrE', type: 'url', placeholder: 'https://esign-client.rs-anda.id' },
      { key: 'username', label: 'Username client (Basic auth)', type: 'text' },
      { key: 'tampilan', label: 'Tampilan tanda tangan (invisible / qr)', type: 'text', placeholder: 'invisible' },
      { key: 'url_verifikasi', label: 'URL verifikasi untuk QR (opsional)', type: 'url', placeholder: 'https://tte.komdigi.go.id/verifyPDF' },
      { key: 'halaman', label: 'Halaman QR (angka)', type: 'number', placeholder: '1' },
      { key: 'x', label: 'Posisi QR X', type: 'number', placeholder: '420' },
      { key: 'y', label: 'Posisi QR Y', type: 'number', placeholder: '60' },
      { key: 'lebar', label: 'Lebar QR', type: 'number', placeholder: '80' },
      { key: 'password', label: 'Password client', type: 'password', rahasia: true },
    ],
  },
  // ---- Verifikasi NIK Dukcapil (modules/dukcapil, migrasi 272) ---------------------
  DUKCAPIL: {
    nama: 'Dukcapil — Verifikasi NIK (hak akses data kependudukan)',
    deskripsi:
      'Mencocokkan NIK + nama + tanggal lahir pasien ke Dukcapil. WAJIB PKS hak akses dengan Ditjen Dukcapil (jaringan khusus/VPN, IP terdaftar). ADAPTER SIAP, MENUNGGU PKS & spesifikasi dari Dukcapil. Data balikan tidak disimpan.',
    kategori: 'IDENTITAS',
    fields: [
      { key: 'base_url', label: 'Base URL web service (jaringan Dukcapil)', type: 'url', placeholder: 'http://172.16.x.x:8000' },
      { key: 'path', label: 'Path verifikasi NIK', type: 'text', placeholder: '/dukcapil/get_json/<instansi>/CALL_NIK' },
      { key: 'user_id', label: 'User ID', type: 'text' },
      { key: 'ip_user', label: 'IP pengguna terdaftar', type: 'text' },
      { key: 'password', label: 'Password', type: 'password', rahasia: true },
    ],
  },
};

/**
 * Validasi & normalisasi field identitas pada konfigurasi integrasi (dipanggil saat Super Admin
 * menyimpan, PUT /sistem/integrasi/:kode). Field kosong dibiarkan; field lain tidak disentuh.
 *  - kode_ppk  : Kode PPK BPJS 8 karakter "0301R001" → huruf besar.
 *  - kode_rs   : Kode RS Kemenkes 7 / 10 (/ 11 lama) digit.
 *  - coder_nik : NIK 16 digit (struktur Dukcapil) → digit saja.
 * @param {Record<string, any>} konfigurasi  (diubah di tempat: nilai dinormalisasi)
 * @returns {Record<string, string>} galat per field ({} = valid)
 */
export function cekKonfigurasiIntegrasi(konfigurasi) {
  const galat = {};
  const isi = (k) => konfigurasi[k] !== undefined && konfigurasi[k] !== null && String(konfigurasi[k]).trim() !== '';
  if (isi('kode_ppk')) {
    const v = String(konfigurasi.kode_ppk).trim().toUpperCase();
    if (validKodePpk(v)) konfigurasi.kode_ppk = v;
    else galat.kode_ppk = 'Kode PPK BPJS 8 karakter: 4 digit + 1 huruf + 3 digit (contoh 0301R001)';
  }
  if (isi('kode_rs')) {
    const v = String(konfigurasi.kode_rs).trim();
    if (validKodeRs(v)) konfigurasi.kode_rs = v;
    else galat.kode_rs = 'Kode RS Kemenkes 7 digit (lama) atau 10 digit (KMK 2/2025)';
  }
  if (isi('coder_nik')) {
    const v = String(konfigurasi.coder_nik).trim();
    const pesan = /^[\d\s.-]+$/.test(v) ? cekNik(v) : 'NIK harus 16 digit angka';
    if (pesan) galat.coder_nik = `NIK coder: ${pesan}`;
    else konfigurasi.coder_nik = hanyaDigit(v);
  }
  return galat;
}

const cache = new Map();
const TTL = 30_000;

/** Hapus cache (dipanggil setelah Super Admin menyimpan integrasi). */
export function invalidateIntegrasi(kode) {
  if (kode) cache.delete(kode);
  else cache.clear();
}

/**
 * Ambil konfigurasi integrasi (rahasia sudah didekripsi). Hanya untuk dipakai di SERVER.
 * @returns {Promise<{ kode:string, aktif:boolean, mode:'DEV'|'PROD', konfigurasi:Record<string,any>, rahasia:Record<string,string> }>}
 */
export async function getIntegrasi(kode) {
  const hit = cache.get(kode);
  if (hit && hit.exp > Date.now()) return hit.val;
  const row = await queryOne('SELECT kode, aktif, mode, konfigurasi, rahasia FROM integrasi WHERE kode = ?', [kode]);
  let rahasia = {};
  try {
    rahasia = row?.rahasia ? decryptSecret(row.rahasia) ?? {} : {};
  } catch {
    console.error(`[integrasi] Rahasia ${kode} tidak bisa didekripsi (APP_KEY berubah?)`);
  }
  const val = { kode, aktif: Boolean(row?.aktif), mode: row?.mode ?? 'DEV', konfigurasi: row?.konfigurasi ?? {}, rahasia };
  cache.set(kode, { val, exp: Date.now() + TTL });
  return val;
}

/** Seperti getIntegrasi, tapi lempar 503 yang jelas bila belum aktif. */
export async function requireIntegrasi(kode) {
  const cfg = await getIntegrasi(kode);
  if (!cfg.aktif) {
    const nama = INTEGRASI_DEF[kode]?.nama ?? kode;
    throw new AppError(503, 'INTEGRASI_NONAKTIF', `${nama} belum diaktifkan. Super Admin dapat mengisinya di Konsol Sistem → Integrasi.`);
  }
  return cfg;
}

// ---- Uji koneksi ------------------------------------------------------------
const testers = new Map();
/** Modul bridging mendaftarkan fungsi uji koneksinya sendiri. */
export function registerTester(kode, fn) {
  testers.set(kode, fn);
}
export function getTester(kode) {
  return testers.get(kode);
}

// ---- Log integrasi ----------------------------------------------------------
const trunc = (v, n = 4000) => (v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, n));

/**
 * Identitas klien API untuk log (SATUSEHAT Security Assessment: log transaksi API mencatat identitas
 * client). Diambil dari KONFIGURASI integrasi (nilai non-rahasia; rahasia disimpan terpisah di kolom
 * `rahasia` terenkripsi) — mis. client_id SATUSEHAT, cons_id BPJS. Panggilan MASUK sebaiknya mengisi
 * `klien` sendiri (identitas pemanggil).
 */
const KUNCI_KLIEN = ['client_id', 'cons_id', 'merchant_id', 'ws_username', 'username', 'user_id', 'key_id', 'organization_id', 'kode_ppk'];
async function klienBawaan(kode) {
  try {
    const cfg = await getIntegrasi(kode);
    for (const k of KUNCI_KLIEN) {
      const v = cfg.konfigurasi?.[k];
      if (typeof v === 'string' && v.trim()) return `${k}=${v.trim()}`.slice(0, 100);
    }
  } catch {
    /* kode integrasi tidak terdaftar (mis. log internal) — klien kosong */
  }
  return null;
}

/**
 * Catat setiap panggilan ke/dari sistem eksternal (untuk penelusuran masalah
 * bridging & bukti ke BPJS/Kemenkes). Jangan pernah mengirim rahasia ke sini.
 * Tidak pernah melempar error.
 */
export async function logIntegrasi({ kode, arah = 'KELUAR', method, endpoint, klien, statusHttp, kodeRespon, pesan, durasiMs, request, response, penggunaId, _tanpaKlien = false }) {
  try {
    const idKlien = klien !== undefined ? (klien == null ? null : String(klien).slice(0, 100)) : arah === 'KELUAR' ? await klienBawaan(kode) : null;
    const nilai = [kode, arah, method ?? null, trunc(endpoint, 500), idKlien, statusHttp ?? null, kodeRespon == null ? null : String(kodeRespon).slice(0, 20),
      trunc(pesan, 500), durasiMs ?? null, trunc(request), trunc(response), penggunaId ?? null];
    if (_tanpaKlien) nilai.splice(4, 1);
    await query(
      `INSERT INTO integrasi_log (kode, arah, method, endpoint, ${_tanpaKlien ? '' : 'klien, '}status_http, kode_respon, pesan, durasi_ms, request, response, pengguna_id)
       VALUES (${nilai.map(() => '?').join(', ')})`,
      nilai,
    );
  } catch (err) {
    if (err.code === 'ER_BAD_FIELD_ERROR' && !_tanpaKlien) {
      // Migrasi 832 (kolom klien) belum dijalankan — tetap catat tanpa identitas klien.
      return logIntegrasi({ kode, arah, method, endpoint, klien: null, statusHttp, kodeRespon, pesan, durasiMs, request, response, penggunaId, _tanpaKlien: true });
    }
    console.error('[integrasi_log] gagal:', err.message);
  }
}
