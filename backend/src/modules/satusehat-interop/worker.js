/**
 * Pekerja latar paket B3 (tiap 2 menit, berkunci lintas instans): dokumen resep (Kefarmasian), klaim
 * BPJS (Account/ChargeItem/Invoice + verifikasi Encounter.account), pemantauan Task TTE, persetujuan
 * tugas rujukan & kotak masuk rujukan. Fase yang nonaktif dilewati tanpa panggilan jaringan.
 */
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { workerKefarmasian } from './kefarmasian.service.js';
import { workerKlaim } from './klaim.service.js';
import { workerTte } from '../tte/satusehat-tte.service.js';
import { workerRujukan } from '../rujukan/satusehat-rujukan.service.js';

let berjalan = false;

/** Jalankan satu putaran semua fase. Galat satu fase tidak menghentikan fase lain. */
export async function jalankanSekali() {
  if (berjalan) return { dilewati: true };
  berjalan = true;
  const hasil = {};
  try {
    for (const [nama, fn] of Object.entries({ kefarmasian: workerKefarmasian, klaim: workerKlaim, tte: workerTte, rujukan: workerRujukan })) {
      try {
        hasil[nama] = await fn();
      } catch (err) {
        hasil[nama] = `galat: ${err.message}`;
        console.error(`[satusehat-interop ${nama}]`, err.message);
      }
    }
    return hasil;
  } finally {
    berjalan = false;
  }
}

let timer = null;
export function mulaiPekerja(intervalMs = 120_000) {
  if (timer) return;
  timer = jadwalkanPekerja('satusehat-interop', intervalMs, () => jalankanSekali());
}
