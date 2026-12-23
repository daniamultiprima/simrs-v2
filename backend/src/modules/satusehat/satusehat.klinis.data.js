/**
 * Pengumpul data fase KLINIS & TINDAK_LANJUT SATUSEHAT untuk satu kunjungan
 * (dipanggil dari loadKunjunganData). Hasilnya objek polos untuk bundle.builder.js:
 *   terkode[]     kunjungan_terkode (keluhan utama/penyerta, prognosis, kondisi pulang, edukasi)
 *   triase[]      triase IGD (level CTAS, DOA, sarana transportasi)
 *   rencana[]     CarePlan: rencana terapi asesmen awal medis + instruksi CPPT
 *   telaah[]      QuestionnaireResponse Q0007 dari telaah resep apoteker
 *   diet[]        NutritionOrder dari order diet gizi (+ pemetaan SNOMED subset DIET)
 *   tindakLanjut  { rawatInap, spri[], kontrol[], rujukan[] } → ServiceRequest
 */
import { query, queryOne } from '../../db/pool.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';

const nakes = (a) => NAMA_NAKES_SQL(a);
const orang = (ihs, nama) => ({ ihs: ihs ?? null, nama: nama ?? null });
const json = (v) => {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/**
 * @param {{ id:number, jenis:string, cara_pulang?:string|null }} k
 */
export async function loadKlinisData(k) {
  const [terkode, triase, asesmenAwal, cppt, telaah, telaahItem, diet, rujukan, anakRi] = await Promise.all([
    query(
      `SELECT t.id, t.jenis, t.sistem, t.kode, t.display, t.teks, t.waktu, n.ihs_id AS nakes_ihs, ${nakes('n')} AS nakes_nama
         FROM kunjungan_terkode t LEFT JOIN nakes n ON n.id = t.nakes_id
        WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu, t.id`,
      [k.id],
    ),
    k.jenis === 'IGD'
      ? query(
          `SELECT t.id, t.waktu, t.level, t.cara_datang, t.data, n.ihs_id AS petugas_ihs, ${nakes('n')} AS petugas_nama
             FROM triase t LEFT JOIN nakes n ON n.id = t.petugas_id WHERE t.kunjungan_id = ? ORDER BY t.waktu, t.id`,
          [k.id],
        )
      : [],
    queryOne(
      `SELECT a.id, a.waktu, a.data, n.ihs_id AS penulis_ihs, ${nakes('n')} AS penulis_nama
         FROM asesmen a JOIN form_template ft ON ft.id = a.template_id LEFT JOIN nakes n ON n.id = a.petugas_id
        WHERE a.kunjungan_id = ? AND ft.kode = 'ASESMEN_AWAL_MEDIS' AND a.deleted_at IS NULL ORDER BY a.waktu DESC, a.id DESC LIMIT 1`,
      [k.id],
    ),
    query(
      `SELECT c.id, c.waktu, c.instruksi, n.ihs_id AS penulis_ihs, ${nakes('n')} AS penulis_nama
         FROM cppt c LEFT JOIN nakes n ON n.id = c.penulis_id
        WHERE c.kunjungan_id = ? AND c.deleted_at IS NULL AND c.instruksi IS NOT NULL AND TRIM(c.instruksi) <> '' ORDER BY c.waktu, c.id`,
      [k.id],
    ),
    query(
      `SELECT r.id AS resep_id, r.no_resep, r.waktu_telaah, r.telaah, a.ihs_id AS apoteker_ihs, ${nakes('a')} AS apoteker_nama
         FROM resep r LEFT JOIN nakes a ON a.id = r.apoteker_id
        WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' AND r.telaah IS NOT NULL AND r.waktu_telaah IS NOT NULL ORDER BY r.id`,
      [k.id],
    ),
    query(
      `SELECT ri.id, ri.resep_id FROM resep_item ri JOIN resep r ON r.id = ri.resep_id
        WHERE r.kunjungan_id = ? AND r.status = 'DISERAHKAN' ORDER BY ri.id`,
      [k.id],
    ),
    query(
      `SELECT d.id, d.jenis_diet, rf.nama AS jenis_nama, d.bentuk_makanan, d.waktu_makan, d.kalori, d.alergi, d.pantangan, d.catatan, d.status,
              d.created_at, n.ihs_id AS pemesan_ihs, ${nakes('n')} AS pemesan_nama
         FROM diet_order d LEFT JOIN referensi rf ON rf.kategori = 'DIET' AND rf.kode = d.jenis_diet LEFT JOIN nakes n ON n.id = d.pemesan_id
        WHERE d.kunjungan_id = ? AND d.status <> 'BATAL' ORDER BY d.id`,
      [k.id],
    ),
    query(
      `SELECT r.id, r.no_rujukan, r.faskes_nama, r.faskes_tipe, r.poli_tujuan, r.diagnosa_kode, r.diagnosa_teks, r.kondisi_saat_dirujuk, r.tanggal_rujukan
         FROM rujukan r WHERE r.kunjungan_id = ? AND r.arah = 'KELUAR' AND r.status <> 'BATAL' AND r.deleted_at IS NULL ORDER BY r.id`,
      [k.id],
    ),
    k.jenis === 'RI'
      ? null
      : queryOne(
          `SELECT c.id, c.waktu_daftar AS waktu, u.nama AS unit_nama FROM kunjungan c JOIN unit u ON u.id = c.unit_id
            WHERE c.kunjungan_asal_id = ? AND c.jenis = 'RI' AND c.status <> 'BATAL' ORDER BY c.id LIMIT 1`,
          [k.id],
        ),
  ]);

  // Dokumen BPJS: SPRI (di kunjungan ini atau kunjungan RI lanjutannya) & surat kontrol.
  // SPRI yang tercatat pada kunjungan RI lanjutan dikirim di Encounter ASAL (RJ/IGD);
  // pada kunjungan RI sendiri hanya bila RI itu tidak punya kunjungan asal (cegah kirim ganda).
  const kidSpri = [k.id, anakRi?.id].filter(Boolean);
  const [spri, kontrol, dietKode] = await Promise.all([
    query(
      `SELECT id, nomor, tanggal, created_at FROM bpjs_dokumen
        WHERE jenis = 'SPRI' AND status <> 'DIHAPUS' AND kunjungan_id IN (${kidSpri.map(() => '?').join(',')})
          AND NOT EXISTS (SELECT 1 FROM kunjungan x WHERE x.id = ? AND x.jenis = 'RI' AND x.kunjungan_asal_id IS NOT NULL) ORDER BY id`,
      [...kidSpri, k.id],
    ),
    query(
      `SELECT id, nomor, tanggal, created_at FROM bpjs_dokumen
        WHERE jenis = 'SURAT_KONTROL' AND status <> 'DIHAPUS' AND kunjungan_id = ? ORDER BY id`,
      [k.id],
    ),
    diet.length
      ? query(
          `SELECT kode, display, kode_lokal FROM terminologi
            WHERE subset = 'DIET' AND sistem = 'SNOMED' AND aktif = 1 AND kode_lokal IN (${diet.map(() => '?').join(',')}) ORDER BY urutan, id`,
          diet.map((d) => d.jenis_diet),
        )
      : [],
  ]);

  // CarePlan: rencana terapi dari asesmen awal medis (1) + instruksi tiap catatan CPPT.
  const rencana = [];
  const dataAwal = json(asesmenAwal?.data);
  if (dataAwal && String(dataAwal.rencana_terapi ?? '').trim()) {
    rencana.push({ entitas: 'asesmen_rencana', id: asesmenAwal.id, jenis: 'RENCANA', teks: String(dataAwal.rencana_terapi).trim(), waktu: asesmenAwal.waktu, penulis: orang(asesmenAwal.penulis_ihs, asesmenAwal.penulis_nama) });
  }
  for (const c of cppt) rencana.push({ entitas: 'cppt_instruksi', id: c.id, jenis: 'INSTRUKSI', teks: String(c.instruksi).trim(), waktu: c.waktu, penulis: orang(c.penulis_ihs, c.penulis_nama) });

  const rawatInap = anakRi ? { kunjungan_id: anakRi.id, waktu: anakRi.waktu, unit_nama: anakRi.unit_nama } : k.cara_pulang === 'DIRAWAT' ? { kunjungan_id: null, waktu: null, unit_nama: null } : null;

  return {
    terkode: terkode.map((t) => ({ ...t, nakes: orang(t.nakes_ihs, t.nakes_nama) })),
    triase: triase.map((t) => ({ ...t, data: json(t.data) ?? {}, petugas: orang(t.petugas_ihs, t.petugas_nama) })),
    rencana,
    telaah: telaah.map((r) => ({
      ...r,
      telaah: json(r.telaah) ?? {},
      apoteker: orang(r.apoteker_ihs, r.apoteker_nama),
      item_ids: telaahItem.filter((i) => i.resep_id === r.resep_id).map((i) => i.id),
    })),
    diet: diet.map((d) => ({
      ...d,
      waktu_makan: json(d.waktu_makan) ?? [],
      pemesan: orang(d.pemesan_ihs, d.pemesan_nama),
      kode: dietKode.filter((x) => x.kode_lokal === d.jenis_diet).map((x) => ({ kode: x.kode, display: x.display })),
    })),
    tindakLanjut: { rawatInap, spri, kontrol, rujukan },
  };
}
