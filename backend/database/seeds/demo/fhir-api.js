/**
 * DEMO — KLIEN API FHIR (lapisan FHIR R4 internal baca-saja, migrasi 615, modules/fhir).
 *  - Satu klien "Data Warehouse Demo" berscope minimal (Patient + Encounter), HANYA dari 127.0.0.1.
 *  - Secret dicetak SEKALI ke konsol (tidak disimpan di _demo_data); server hanya menyimpan hash.
 *    Bila hilang: Sistem → Klien API FHIR → Rotasi.
 * Lewat API (validasi + jejak audit) sebagai demo.admin.
 */
import { log } from './lib.js';

export async function seedFhirApi(ctx) {
  const { db, admin, langkah } = ctx;
  log.judul('Klien API FHIR (M2M)');
  if (!(await db.satu("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'fhir_api_klien'"))) {
    log.peringatan('Tabel fhir_api_klien belum ada (migrasi 615) — dilewati');
    return;
  }
  try {
    let secret = null;
    const r = await langkah('fhir-api:klien:dwh', 'fhir_api_klien', async () => {
      const k = await admin.post('/fhir/klien', {
        nama: 'Data Warehouse Demo',
        deskripsi: 'Contoh klien M2M: ETL data kunjungan ke data warehouse internal (PKS pemrosesan data internal).',
        scopes: ['system/Patient.read', 'system/Encounter.read'],
        ip_izin: ['127.0.0.1'],
      });
      secret = k.client_secret;
      return { id: k.id, client_id: k.client_id }; // secret TIDAK disimpan di _demo_data
    });
    if (r.baru) {
      log.ok(`Klien API "Data Warehouse Demo" dibuat — client_id ${r.client_id}`);
      console.log(`   🔑 client_secret (SEKALI TAMPIL, hanya berlaku dari 127.0.0.1): ${secret}`);
    } else log.ok(`Klien API demo sudah ada (client_id ${r.client_id}) — secret tidak bisa ditampilkan ulang; gunakan Rotasi bila perlu`);
  } catch (e) {
    log.peringatan(`Klien API FHIR demo gagal: ${e.message}`);
  }
}
