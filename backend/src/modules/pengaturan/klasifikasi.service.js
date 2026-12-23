/**
 * Layanan klasifikasi RS (N2-19) untuk modul lain (E-Klaim). Sengaja TIDAK diimpor oleh
 * pengaturan.routes.js agar tidak terjadi impor melingkar saat modul lain memuatnya lebih dulu.
 */
import { getIntegrasi } from '../../core/integrasi.js';
import { getAllSettings } from './pengaturan.routes.js';
import { kodeTarifTurunan } from './klasifikasi.rules.js';

/**
 * Kode tarif E-Klaim efektif + asalnya: isian Konsol Integrasi E-Klaim (perilaku lama dipertahankan) →
 * turunan klasifikasi RS (kelas JKN A–D + pola tarif P/S) → 'CS' (bawaan lama).
 * @returns {Promise<{ kode: string, sumber: 'KONSOL_INTEGRASI'|'KLASIFIKASI_RS'|'BAWAAN' }>}
 */
export async function kodeTarifEklaim() {
  const [set, eklaim] = await Promise.all([getAllSettings(), getIntegrasi('EKLAIM')]);
  const integrasi = String(eklaim?.konfigurasi?.kode_tarif ?? '').trim().toUpperCase();
  if (integrasi) return { kode: integrasi, sumber: 'KONSOL_INTEGRASI' };
  const turunan = kodeTarifTurunan(set.klasifikasi_rs);
  if (turunan) return { kode: turunan, sumber: 'KLASIFIKASI_RS' };
  return { kode: 'CS', sumber: 'BAWAAN' };
}
