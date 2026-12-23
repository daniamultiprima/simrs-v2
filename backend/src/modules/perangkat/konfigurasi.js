/**
 * KONFIGURASI INTEGRASI GATEWAY PERANGKAT MEDIS & NURSE CALL (N3-13) — didaftarkan ke
 * INTEGRASI_DEF (Konsol Sistem → Integrasi). Keduanya NONAKTIF secara bawaan.
 *
 * PERANGKAT_MEDIS — data perangkat (monitor/ventilator/pompa) masuk lewat pendengar MLLP Gateway HL7
 *   yang sudah ada (integrasi HL7_GATEWAY: "Aktifkan pendengar hasil" harus menyala). Konfigurasi di
 *   sini mengatur penerimaan pesan IHE PCD-01, ukuran slot antrian & kedaluwarsa.
 *
 * NURSE_CALL — kanal penerimaan event panggilan:
 *   HTTP  : POST /api/v1/perangkat/nurse-call/event (lihat module.js untuk kontrak & tanda tangan)
 *   MQTT  : klien MQTT 3.1.1 bawaan (mqtt.js) berlangganan topik broker nurse call; payload JSON sama
 *           dengan HTTP. Tanpa dependensi tambahan.
 *   HL7   : ORU^R40 (IHE PCD-04 ACM) lewat pendengar MLLP Gateway HL7 yang sama.
 */
import { INTEGRASI_DEF, getIntegrasi, registerTester } from '../../core/integrasi.js';
import { daftarIp } from '../hl7/mllp.js';
import { cfgGateway } from '../hl7/hl7.service.js';

export const KODE_PERANGKAT = 'PERANGKAT_MEDIS';
export const KODE_NURSE_CALL = 'NURSE_CALL';

INTEGRASI_DEF[KODE_PERANGKAT] = {
  nama: 'Perangkat Medis ICU — IHE PCD-01 (monitor, ventilator, pompa infus)',
  deskripsi:
    'Menerima ORU^R01 profil IHE PCD-01 dari gateway perangkat lewat pendengar MLLP Gateway HL7 (aktifkan juga pendengar di integrasi Gateway HL7). Data masuk ANTRIAN VALIDASI perawat dan baru menjadi flowsheet ICU setelah disetujui.',
  kategori: 'PERANGKAT',
  fields: [
    { key: 'slot_menit', label: 'Ukuran slot antrian per pasien (menit; 5–240, bawaan 60)', type: 'number', placeholder: '60' },
    { key: 'kedaluwarsa_jam', label: 'Antrian kedaluwarsa bila tidak divalidasi (jam; 1–48, bawaan 4)', type: 'number', placeholder: '4' },
    { key: 'wajib_pid', label: 'Tolak pesan tanpa No. RM di PID-3 (perangkat harus diasosiasikan ke pasien)', type: 'bool' },
  ],
};

INTEGRASI_DEF[KODE_NURSE_CALL] = {
  nama: 'Nurse Call — event panggilan per bed (HTTP / MQTT / HL7)',
  deskripsi:
    'Event panggil/darurat/toilet/hadir/reset dari sistem nurse call → tampil realtime di bed board & manajemen bed + log waktu respons (KRIS K04). Kanal HTTP & MQTT memakai payload JSON yang sama; HL7 memakai ORU^R40 (IHE PCD-04) lewat Gateway HL7.',
  kategori: 'PERANGKAT',
  webhook_path: '/api/v1/perangkat/nurse-call/event',
  fields: [
    { key: 'http_aktif', label: 'Terima event lewat HTTP (webhook)', type: 'bool' },
    { key: 'ip_diizinkan', label: 'IP sumber HTTP yang diizinkan (pisahkan koma; kosong = semua)', type: 'text', placeholder: '192.168.20.15' },
    { key: 'mqtt_aktif', label: 'Terima event lewat MQTT', type: 'bool' },
    { key: 'mqtt_url', label: 'URL broker MQTT (mqtt://host:1883 atau mqtts://host:8883)', type: 'text', placeholder: 'mqtt://192.168.20.16:1883' },
    { key: 'mqtt_topik', label: 'Topik langganan (boleh wildcard + / #)', type: 'text', placeholder: 'rs/nursecall/#' },
    { key: 'mqtt_client_id', label: 'Client ID MQTT', type: 'text', placeholder: 'simrs-nursecall' },
    { key: 'mqtt_username', label: 'Username MQTT', type: 'text' },
    { key: 'hl7_aktif', label: 'Terima ORU^R40 (IHE PCD-04) lewat Gateway HL7', type: 'bool' },
    { key: 'hl7_peta_jenis', label: 'Peta jenis alert HL7 "POLA=JENIS;…" (JENIS: PANGGIL/DARURAT/TOILET)', type: 'text', placeholder: 'CODE_BLUE=DARURAT;BATH=TOILET;NURSE_CALL=PANGGIL' },
    { key: 'target_respon_menit', label: 'Target waktu respons (menit, bawaan 5) — kebijakan RS', type: 'number', placeholder: '5' },
    { key: 'auto_tutup_jam', label: 'Panggilan terbuka ditutup sistem setelah (jam, bawaan 12)', type: 'number', placeholder: '12' },
    { key: 'token', label: 'Token webhook (header X-NurseCall-Token)', type: 'password', rahasia: true },
    { key: 'hmac_secret', label: 'Rahasia HMAC (opsional; header X-Timestamp & X-Signature)', type: 'password', rahasia: true },
    { key: 'mqtt_password', label: 'Password MQTT', type: 'password', rahasia: true },
  ],
};

const angka = (v, bawaan, min, maks) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v != null ? Math.min(maks, Math.max(min, n)) : bawaan;
};

export async function cfgPerangkat() {
  const c = await getIntegrasi(KODE_PERANGKAT);
  const k = c.konfigurasi ?? {};
  return { aktif: c.aktif, slotMenit: Math.round(angka(k.slot_menit, 60, 5, 240)), kedaluwarsaJam: angka(k.kedaluwarsa_jam, 4, 1, 48), wajibPid: Boolean(k.wajib_pid) };
}

export async function cfgNurseCall() {
  const c = await getIntegrasi(KODE_NURSE_CALL);
  const k = c.konfigurasi ?? {};
  return {
    aktif: c.aktif,
    http: Boolean(k.http_aktif),
    ipDiizinkan: daftarIp(k.ip_diizinkan),
    mqtt: {
      aktif: Boolean(k.mqtt_aktif),
      url: String(k.mqtt_url ?? '').trim(),
      topik: String(k.mqtt_topik ?? '').trim(),
      clientId: String(k.mqtt_client_id ?? '').trim() || 'simrs-nursecall',
      username: String(k.mqtt_username ?? '').trim(),
      password: String(c.rahasia?.mqtt_password ?? ''),
    },
    hl7: Boolean(k.hl7_aktif),
    hl7PetaJenis: String(k.hl7_peta_jenis ?? ''),
    targetDetik: Math.round(angka(k.target_respon_menit, 5, 1, 120) * 60),
    autoTutupJam: angka(k.auto_tutup_jam, 12, 1, 72),
    token: String(c.rahasia?.token ?? ''),
    hmacSecret: String(c.rahasia?.hmac_secret ?? ''),
  };
}

registerTester(KODE_PERANGKAT, async () => {
  const gw = await cfgGateway();
  if (!gw.aktif || !gw.listen.aktif) return { ok: false, pesan: 'Pendengar MLLP Gateway HL7 belum aktif — aktifkan integrasi "Gateway HL7 v2 / ASTM" beserta pendengarnya' };
  return { ok: true, pesan: `Pesan IHE PCD-01 diterima di pendengar MLLP ${gw.listen.host}:${gw.listen.port}${gw.listen.izinkan.length ? ` (IP diizinkan: ${gw.listen.izinkan.join(', ')})` : ''}` };
});
