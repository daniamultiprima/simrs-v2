/**
 * DEMO — PENGKAJIAN REKAM MEDIS (MRMIK 12, migrasi 662).
 * Satu putaran berjalan atas kunjungan yang sudah pulang 90 hari terakhir: sampel acak berstrata
 * per unit (seed tetap), sebagian RM sudah dikaji Koder (Maya Anggraini) & Komite Mutu (Sari Indah
 * Permata) — sisanya menunggu, sehingga alur "kaji → tutup → laporan" bisa dicoba.
 */
import { log, hariLalu, fmtTgl } from './lib.js';

export async function seedPengkajianRm(ctx) {
  const { db, api, admin, langkah } = ctx;
  log.judul('Pengkajian rekam medis');
  if (!(await db.satu("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rm_pengkajian'"))) {
    log.peringatan('Tabel rm_pengkajian belum ada (migrasi 662) — dilewati');
    return;
  }
  const putaran = await langkah('pengkajian-rm:putaran-1', 'rm_pengkajian', async () => {
    const r = await admin.post('/pengkajian-rm', {
      judul: 'Pengkajian Rekam Medis Triwulan Berjalan',
      periode_dari: fmtTgl(hariLalu(90)),
      periode_sampai: fmtTgl(hariLalu(0)),
      jenis_kunjungan: ['RJ', 'IGD', 'RI'],
      metode: 'STRATA_UNIT',
      besar_sampel: 8,
      seed: 20261106,
      catatan: 'Sampel demo — kunjungan yang sudah pulang 90 hari terakhir.',
    });
    return { id: r.id, sampel: r.sampel, populasi: r.populasi };
  }).catch((e) => {
    log.peringatan(`Putaran pengkajian tidak dibuat: ${e.message}`);
    return null;
  });
  if (!putaran?.id) return;
  (putaran.baru ? log.ok : log.lewat)(`Putaran pengkajian (${putaran.sampel ?? '?'} sampel dari ${putaran.populasi ?? '?'} RM)`);

  const sampel = await db.q("SELECT id, jenis FROM rm_pengkajian_sampel WHERE pengkajian_id = ? ORDER BY urutan", [putaran.id]);
  const instrumen = (await admin.get('/pengkajian-rm/instrumen')) ?? { kuantitatif: [], kualitatif: [] };
  // Sisakan satu sampel belum dikaji (bila ada > 1) agar alur kaji bisa dicoba.
  for (const [i, s] of sampel.slice(0, Math.max(1, sampel.length - 1)).entries()) {
    const pengkaji = api.sebagai(i % 2 === 0 ? 'koder.maya' : 'mutu.sari');
    const r = await langkah(`pengkajian-rm:kaji:${putaran.id}:${s.id}`, 'rm_pengkajian_sampel', async () => {
      const d = await pengkaji.get(`/pengkajian-rm/sampel/${s.id}`);
      const kuantitatif = Object.fromEntries(
        instrumen.kuantitatif.filter((b) => b.berlaku.includes(s.jenis)).map((b) => [b.kode, d.saran?.[b.kode] ?? (b.kode === 'WAKTU_ENTRI' ? (i % 3 === 2 ? 'TIDAK' : 'YA') : 'YA')]),
      );
      const kualitatif = Object.fromEntries(instrumen.kualitatif.map((b, j) => [b.kode, b.kode === 'PEMBETULAN' ? null : 3 + ((i + j) % 2)]));
      const out = await pengkaji.put(`/pengkajian-rm/sampel/${s.id}`, {
        kuantitatif,
        kualitatif,
        catatan: kuantitatif.CONSENT === 'TIDAK' ? 'Persetujuan umum belum ditandatangani — umpan balik ke admisi.' : 'Dokumentasi baik.',
        selesai: true,
      });
      return { id: s.id, skor: out.skor_kuantitatif };
    }).catch((e) => {
      log.peringatan(`Sampel ${s.id} tidak dikaji: ${e.message}`);
      return null;
    });
    if (r) (r.baru ? log.ok : log.lewat)(`Sampel ${s.id} dikaji (kelengkapan ${r.skor ?? '-'}%)`);
  }
}
