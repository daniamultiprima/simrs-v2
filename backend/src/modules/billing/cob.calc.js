/**
 * PEMBAGIAN TAGIHAN MULTI-PENJAMIN (COB BERJENJANG) — fungsi MURNI (tanpa database) agar mudah diuji.
 *
 * Contoh:
 *   - KLL: Jasa Raharja (penjamin I, plafon Rp20 jt) → BPJS Kesehatan (sisa).
 *   - KLL + kecelakaan kerja: Jasa Raharja (plafon) → BPJS Ketenagakerjaan (sisa).
 *   - JKN + asuransi tambahan: BPJS (tidak menanggung selisih naik kelas) → asuransi (selisih, s.d. plafon).
 *
 * Aturan (berurutan sesuai `urutan` penjamin):
 *   dasar  = total − diskon                       (diskon tagihan diterapkan lebih dulu)
 *   batas  = MIN(plafon baris COB, batas kontrak penjamin, dasar − selisih naik kelas bila
 *               `kecualiSelisih`) — nilai null diabaikan; tanpa batas → seluruh sisa
 *   porsi  = MIN(sisa, batas)
 *   risk sharing (POJK 36/2025, hanya bila dikonfigurasi pada kontrak asuransi):
 *            rs = MIN(round(porsi × persen / 100), maks) → porsi penjamin dikurangi rs dan rs menjadi
 *            BAGIAN PASIEN (tidak dialihkan ke penjamin berikutnya — porsi risiko memang milik peserta).
 *   sisa  -= porsi + rs
 *   bagian_pasien = sisa akhir + Σ rs
 *
 * Invarian (diuji): diskon + Σ porsi + bagian_pasien === total; semua angka rupiah bulat ≥ 0.
 */

import { hitungRiskSharing } from '../kontrak/kontrak.calc.js';

const rp = (n) => Math.round(Number(n ?? 0));

/**
 * @param {{ total:number, diskon:number,
 *           penjamin: Array<{ penjamin_id:number, nama?:string, jenis?:string, urutan?:number,
 *                             plafon?:number|null, batasKontrak?:number|null, kecualiSelisih?:number|null,
 *                             riskSharing?: { persen:number, maks:number|null }|null, alasanNol?:string|null }> }} p
 */
export function bagiPorsi({ total, diskon = 0, penjamin = [] }) {
  const t = Math.max(0, rp(total));
  const d = Math.min(t, Math.max(0, rp(diskon)));
  const dasar = t - d;
  let sisa = dasar;
  let riskTotal = 0;
  const porsi = [];
  for (const pj of penjamin) {
    const batasList = [];
    const ket = [];
    if (pj.alasanNol) {
      batasList.push(0);
      ket.push(pj.alasanNol);
    }
    if (pj.plafon != null) {
      batasList.push(Math.max(0, rp(pj.plafon)));
      ket.push(`plafon ${rp(pj.plafon)}`);
    }
    if (pj.batasKontrak != null) {
      batasList.push(Math.max(0, rp(pj.batasKontrak)));
      ket.push(`batas kontrak ${rp(pj.batasKontrak)}`);
    }
    if (pj.kecualiSelisih != null && pj.kecualiSelisih > 0) {
      batasList.push(Math.max(0, dasar - rp(pj.kecualiSelisih)));
      ket.push(`tanpa selisih naik kelas ${rp(pj.kecualiSelisih)}`);
    }
    const batas = batasList.length ? Math.min(...batasList) : null;
    const kotor = Math.max(0, Math.min(sisa, batas ?? sisa));
    const rs = hitungRiskSharing(kotor, pj.riskSharing ?? null);
    const nominal = kotor - rs;
    sisa -= kotor;
    riskTotal += rs;
    porsi.push({
      penjamin_id: Number(pj.penjamin_id),
      nama: pj.nama ?? null,
      jenis: pj.jenis ?? null,
      urutan: pj.urutan ?? porsi.length + 1,
      batas,
      nominal,
      risk_sharing: rs,
      keterangan: ket.length ? ket.join('; ') : 'tanpa batas (menanggung seluruh sisa)',
    });
  }
  const ditanggung = porsi.reduce((a, x) => a + x.nominal, 0);
  return { total: t, diskon: d, ditanggung, bagian_pasien: sisa + riskTotal, risk_sharing: riskTotal, sisa_tak_dijamin: sisa, porsi };
}
