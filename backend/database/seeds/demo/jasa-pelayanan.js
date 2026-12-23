/**
 * DEMO — JASA PELAYANAN BERBASIS ATURAN (remunerasi indeks/poin/tim, migrasi 663, modules/jaspel).
 *  - Komponen gaji tetap pegawai demo (gaji pokok; dokter spesialis MITRA hanya tunjangan transport)
 *    agar pegawai ikut periode gaji.
 *  - Tiga aturan distribusi: operasi (operator/anestesi/tim perawat/kebersamaan), visite (DPJP),
 *    dan aturan umum (pelaksana/tim unit/kebersamaan).
 *  - Indeks khusus: kegawatan untuk petugas IGD, risiko untuk laboratorium & radiologi.
 *  - Periode gaji bulan berjalan → distribusi ditetapkan → gaji dihitung (status DIHITUNG,
 *    menunggu persetujuan pihak lain).
 * Semua lewat API (validasi + jejak audit) sebagai Andreas Pangaribuan (SDM).
 */
import { log, sekarangNyata } from './lib.js';

const GAJI = { DSP: 0, DU: 9_000_000, KARU: 7_000_000, APT: 7_000_000, PRW: 5_500_000, BDN: 5_500_000 };

export async function seedJasaPelayanan(ctx) {
  const { db, api, langkah } = ctx;
  log.judul('Jasa pelayanan (remunerasi berbasis aturan)');
  if (!(await db.satu("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jaspel_aturan'"))) {
    log.peringatan('Tabel jaspel_aturan belum ada (migrasi 663) — dilewati');
    return;
  }
  const sdm = api.sebagai('sdm.andreas');
  try {
    // 1. Komponen gaji tetap pegawai demo.
    const komp = Object.fromEntries((await db.q("SELECT kode, id FROM gaji_komponen WHERE kode IN ('GAPOK','TUNJ_TRANSPORT')")).map((r) => [r.kode, r.id]));
    const pegawai = await db.q("SELECT p.id, p.nip, j.kode AS jabatan, p.status_kepegawaian FROM sdm_pegawai p LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id WHERE p.nip LIKE 'DEMO-%' AND p.deleted_at IS NULL AND p.aktif = 1");
    let n = 0;
    for (const p of pegawai) {
      const r = await langkah(`jaspel:gaji-komponen:${p.nip}`, 'gaji_komponen_pegawai', async () => {
        const gapok = p.status_kepegawaian === 'MITRA' ? 0 : (GAJI[p.jabatan] ?? 4_800_000);
        const komponen = [{ komponen_id: komp.GAPOK, nominal: gapok || null }, { komponen_id: komp.TUNJ_TRANSPORT, nominal: p.status_kepegawaian === 'MITRA' ? 500_000 : 400_000 }];
        await sdm.put(`/penggajian/komponen-pegawai/${p.id}`, { komponen });
        return { id: p.id };
      });
      if (r.baru) n++;
    }
    log.ok(`Komponen gaji tetap ${pegawai.length} pegawai${n ? ` (${n} baru)` : ''}`);

    // 2. Aturan distribusi.
    const ATURAN = [
      { kunci: 'operasi', nama: 'Tindakan operasi', kategori_layanan: 'OPERASI', catatan: 'Operator 50%, anestesi 15%, perawat kamar operasi 25%, kebersamaan 10%',
        peran: [{ peran: 'OPERATOR', persen: 50 }, { peran: 'ANESTESI', persen: 15 }, { peran: 'TIM_UNIT', profesi: 'PERAWAT', persen: 25 }, { peran: 'KEBERSAMAAN', persen: 10 }] },
      { kunci: 'visite', nama: 'Visite dokter rawat inap', kategori_layanan: 'VISITE', catatan: 'Jasa visite untuk DPJP',
        peran: [{ peran: 'DPJP', persen: 85 }, { peran: 'KEBERSAMAAN', persen: 15 }] },
      { kunci: 'umum', nama: 'Tindakan & konsultasi umum', catatan: 'Aturan umum: pelaksana 60%, tim unit 25%, kebersamaan 15%',
        peran: [{ peran: 'PELAKSANA', persen: 60 }, { peran: 'TIM_UNIT', persen: 25 }, { peran: 'KEBERSAMAAN', persen: 15 }] },
    ];
    for (const a of ATURAN) {
      const { kunci, ...body } = a;
      const r = await langkah(`jaspel:aturan:${kunci}`, 'jaspel_aturan', async () => (await sdm.post('/jaspel/aturan', body)).id);
      (r.baru ? log.ok : log.lewat)(`Aturan "${a.nama}"`);
    }

    // 3. Indeks khusus (kegawatan IGD, risiko lab/radiologi).
    const faktor = Object.fromEntries((await db.q('SELECT kode, id FROM jaspel_faktor')).map((r) => [r.kode, r.id]));
    const khusus = await db.q(
      `SELECT p.id, p.nip, u.kode AS unit FROM sdm_pegawai p JOIN unit u ON u.id = p.unit_id
        WHERE p.nip LIKE 'DEMO-%' AND p.deleted_at IS NULL AND u.kode IN ('IGD','LAB','RAD')`,
    );
    for (const p of khusus) {
      const nilai = p.unit === 'IGD' ? { [faktor.KEGAWATAN]: 2 } : { [faktor.RISIKO]: 1.5 };
      await langkah(`jaspel:indeks:${p.nip}`, 'jaspel_indeks_pegawai', async () => {
        await sdm.put(`/jaspel/indeks/${p.id}`, { nilai });
        return { id: p.id };
      });
    }
    log.ok(`Indeks khusus ${khusus.length} pegawai (IGD: kegawatan, lab/radiologi: risiko)`);

    // 4. Periode gaji bulan berjalan → tetapkan distribusi → hitung gaji.
    const kini = sekarangNyata();
    const tahun = kini.getFullYear();
    const bulan = kini.getMonth() + 1;
    const periode = await langkah(`jaspel:periode-gaji:${tahun}-${bulan}`, 'gaji_periode', async () => {
      const ada = await db.satu('SELECT id FROM gaji_periode WHERE tahun = ? AND bulan = ?', [tahun, bulan]);
      if (ada) return ada.id;
      return (await sdm.post('/penggajian/periode', { tahun, bulan, tanggal_bayar: `${tahun}-${String(bulan).padStart(2, '0')}-25`, jasa_pelayanan_persen: 0, catatan: 'Demo — jasa pelayanan berbasis aturan' })).id;
    });
    const status = await db.nilai('SELECT status FROM gaji_periode WHERE id = ?', [periode.id]);
    if (!['DRAFT', 'DIHITUNG'].includes(status)) {
      log.lewat(`Periode gaji ${bulan}/${tahun} sudah ${status}`);
      return;
    }
    const tp = await langkah(`jaspel:tetapkan:${periode.id}`, 'jaspel_periode', async () => {
      const d = await sdm.post(`/jaspel/periode/${periode.id}/tetapkan`, { sumber_pool: 'DITAGIH', persen_dibagi: 100, geser_bulan: 0 });
      await sdm.post(`/penggajian/periode/${periode.id}/hitung`, {});
      return { id: d.id, pool: d.total_pool, pegawai: d.hasil.length };
    });
    (tp.baru ? log.ok : log.lewat)(`Distribusi jasa pelayanan ${bulan}/${tahun} ditetapkan${tp.pool != null ? ` — pool Rp ${Number(tp.pool).toLocaleString('id-ID')} ke ${tp.pegawai} pegawai` : ''}; gaji dihitung`);
  } catch (e) {
    log.peringatan(`Demo jasa pelayanan tidak lengkap: ${e.message}`);
  }
}
