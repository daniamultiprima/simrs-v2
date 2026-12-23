/**
 * UNIT COST LAYANAN (Permenkes 6/2026 Ps. 72 — tarif berbasis perhitungan biaya
 * yang rasional, efisien, dan akuntabel).
 *
 *   GET /akuntansi/unit-cost?dari&sampai
 *
 * Model activity-based sederhana (double distribution):
 *  1. Biaya langsung unit  = Σ beban jurnal yang ditandai unit (pusat biaya) pada periode.
 *  2. Biaya overhead       = Σ beban tanpa unit → dialokasikan ke unit penghasil
 *                            proporsional terhadap pendapatan unit (fallback: nilai tindakan).
 *  3. Biaya unit dibagi ke layanan dengan pemicu "nilai relatif" = qty × tarif tindakan.
 *  4. Unit cost = biaya layanan / volume, dibandingkan dengan tarif berlaku.
 * Hasilnya bahan awal penyusunan/usulan tarif — bukan pengganti kajian tarif lengkap.
 */
import { Router } from 'express';
import { query } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { requirePermission } from '../../middlewares/auth.js';
import { EFEKTIF } from './jurnal.service.js';
import { tanggalRange } from './jurnal.routes.js';
import { toSen, fromSen } from './money.js';

export const unitCostRouter = Router();

export async function hitungUnitCost(dari, sampai) {
  const [beban, pendapatan, tindakan] = await Promise.all([
    query(
      `SELECT d.unit_id, SUM(d.debit) - SUM(d.kredit) AS nilai FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
        WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND a.tipe = 'BEBAN' AND j.tanggal BETWEEN ? AND ? GROUP BY d.unit_id`,
      [dari, sampai],
    ),
    query(
      `SELECT d.unit_id, SUM(d.kredit) - SUM(d.debit) AS nilai FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
        WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND a.tipe = 'PENDAPATAN' AND d.unit_id IS NOT NULL AND j.tanggal BETWEEN ? AND ? GROUP BY d.unit_id`,
      [dari, sampai],
    ),
    query(
      `SELECT t.unit_id, u.nama AS unit_nama, t.layanan_id, l.kode, l.nama, l.kategori, SUM(t.qty) AS volume, SUM(t.qty * t.tarif) AS nilai_relatif,
              (SELECT tl.total FROM tarif_layanan tl WHERE tl.layanan_id = t.layanan_id AND tl.kelas_id IS NULL AND tl.berlaku_mulai <= ?
                ORDER BY tl.berlaku_mulai DESC LIMIT 1) AS tarif_berlaku
         FROM tindakan t JOIN layanan l ON l.id = t.layanan_id JOIN unit u ON u.id = t.unit_id
        WHERE t.deleted_at IS NULL AND DATE(t.waktu) BETWEEN ? AND ?
        GROUP BY t.unit_id, u.nama, t.layanan_id, l.kode, l.nama, l.kategori`,
      [sampai, dari, sampai],
    ),
  ]);

  const units = new Map(); // unit_id → { nama, langsung, pendapatan, nilaiRel, layanan[] }
  for (const t of tindakan) {
    if (!units.has(t.unit_id)) units.set(t.unit_id, { unit_id: t.unit_id, unit_nama: t.unit_nama, langsung: 0, pendapatan: 0, nilaiRel: 0, layanan: [] });
    const u = units.get(t.unit_id);
    u.layanan.push(t);
    u.nilaiRel += toSen(t.nilai_relatif);
  }
  let overhead = 0;
  const bebanTanpaLayanan = [];
  for (const b of beban) {
    const s = toSen(b.nilai);
    if (b.unit_id == null) overhead += s;
    else if (units.has(b.unit_id)) units.get(b.unit_id).langsung += s;
    else bebanTanpaLayanan.push({ unit_id: b.unit_id, nilai: s }); // unit tanpa tindakan (mis. depo) → ikut overhead
  }
  for (const b of bebanTanpaLayanan) overhead += b.nilai;
  for (const p of pendapatan) if (units.has(p.unit_id)) units.get(p.unit_id).pendapatan += toSen(p.nilai);

  const list = [...units.values()];
  const dasarPendapatan = list.reduce((a, u) => a + Math.max(u.pendapatan, 0), 0);
  const dasarNilai = list.reduce((a, u) => a + u.nilaiRel, 0);
  const hasilUnit = [];
  const hasilLayanan = [];
  for (const u of list) {
    const porsi = dasarPendapatan > 0 ? Math.max(u.pendapatan, 0) / dasarPendapatan : dasarNilai > 0 ? u.nilaiRel / dasarNilai : 0;
    const alokasi = Math.round(overhead * porsi);
    const totalBiaya = u.langsung + alokasi;
    hasilUnit.push({ unit_id: u.unit_id, unit_nama: u.unit_nama, biaya_langsung: fromSen(u.langsung), alokasi_overhead: fromSen(alokasi), total_biaya: fromSen(totalBiaya), pendapatan: fromSen(u.pendapatan) });
    for (const l of u.layanan) {
      const rel = toSen(l.nilai_relatif);
      const biaya = u.nilaiRel > 0 ? Math.round((totalBiaya * rel) / u.nilaiRel) : 0;
      const vol = Number(l.volume);
      const uc = vol > 0 ? Math.round(biaya / vol) : 0;
      const tarif = toSen(l.tarif_berlaku ?? 0);
      hasilLayanan.push({
        unit_nama: u.unit_nama, layanan_id: l.layanan_id, kode: l.kode, nama: l.nama, kategori: l.kategori, volume: vol,
        total_biaya: fromSen(biaya), unit_cost: fromSen(uc), tarif_berlaku: fromSen(tarif),
        selisih: fromSen(tarif - uc), margin_persen: uc > 0 ? Math.round(((tarif - uc) / uc) * 10000) / 100 : null,
      });
    }
  }
  hasilLayanan.sort((a, b) => a.unit_nama.localeCompare(b.unit_nama) || b.total_biaya - a.total_biaya);
  return {
    dari, sampai,
    total_beban: fromSen(beban.reduce((a, b) => a + toSen(b.nilai), 0)),
    total_overhead: fromSen(overhead),
    dasar_alokasi: dasarPendapatan > 0 ? 'PENDAPATAN' : 'NILAI_TINDAKAN',
    unit: hasilUnit.sort((a, b) => b.total_biaya - a.total_biaya),
    layanan: hasilLayanan,
  };
}

unitCostRouter.get('/unit-cost', requirePermission('akuntansi.laporan', 'akuntansi.lihat'), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  return ok(res, await hitungUnitCost(dari, sampai));
});
