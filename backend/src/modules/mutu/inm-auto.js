/**
 * PERHITUNGAN OTOMATIS INDIKATOR MUTU dari data pelayanan.
 *
 * Setiap fungsi menerima { dari, sampai (eksklusif), unitId } dan mengembalikan
 * { numerator, denominator, catatan }. unitId = 0 → tingkat rumah sakit.
 *
 * Catatan metodologi (perlu disepakati Komite Mutu):
 *  - WAKTU_TUNGGU_RJ : selisih TaskID 3 (mulai tunggu poli) → TaskID 4 (mulai dilayani) ≤ 60 menit.
 *  - HASIL_KRITIS    : order lab dengan hasil kritis (LL/HH); patuh bila waktu pelaporan yang
 *                      tercatat (`order_penunjang.kritis_lapor_at`, SKP 2 — migrasi 191) ≤ 30 menit
 *                      sejak nilai kritis pertama kali tercatat (`hasil_lab.updated_at` baris LL/HH).
 *                      Hasil kritis yang belum dilaporkan = tidak patuh (tetap dihitung di denominator).
 *  - VISITE          : hari-rawat pasien RI yang memiliki catatan CPPT; patuh bila catatan
 *                      pertama DPJP hari itu antara 06.00–14.00.
 *  - FORNAS          : item OBAT pada resep yang sudah diserahkan; patuh bila obat Fornas.
 *  - TUNDA_OPERASI   : operasi elektif yang pernah ditunda > 1 jam / berstatus DITUNDA.
 *  - SC_EMERGENSI    : SC emergensi dengan keputusan → insisi ≤ 30 menit.
 *  - KOMPLAIN        : komplain ditanggapi sesuai grading (merah ≤24 jam, kuning ≤72 jam, hijau ≤168 jam).
 *  - KEPUASAN        : rata-rata nilai indeks survei (skala 25–100).
 *  - MORTALITAS_RI, READMISI_30, IDO, LOS_PATHWAY : indikator luaran klinis (luaran.service.js, N2-18).
 */
import { query, queryOne } from '../../db/pool.js';
import { agregatLuaran, barisKeluarRi, barisOperasi } from './luaran.service.js';

const unitFilter = (col, unitId, params) => {
  if (!unitId) return '';
  params.push(unitId);
  return ` AND ${col} = ?`;
};

const n = (v) => Number(v ?? 0);

/** INM pelaporan hasil kritis: dilaporkan (kritis_lapor_at) ≤ 30 menit sejak nilai kritis tercatat. */
export function patuhLaporKritis(kritisAt, laporAt) {
  if (!kritisAt || !laporAt) return false;
  const toMs = (v) => new Date(String(v).replace(' ', 'T')).getTime();
  const selisih = toMs(laporAt) - toMs(kritisAt);
  return Number.isFinite(selisih) && selisih <= 30 * 60_000;
}

export const AUTO = {
  async HAND_HYGIENE({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(`SELECT SUM(patuh) num, SUM(peluang) den FROM ppi_audit WHERE jenis = 'KEBERSIHAN_TANGAN' AND deleted_at IS NULL AND tanggal >= ? AND tanggal < ?${unitFilter('unit_id', unitId, p)}`, p);
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  async APD({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(`SELECT SUM(patuh) num, SUM(peluang) den FROM ppi_audit WHERE jenis = 'APD' AND deleted_at IS NULL AND tanggal >= ? AND tanggal < ?${unitFilter('unit_id', unitId, p)}`, p);
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  async SC_EMERGENSI({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(
      `SELECT COUNT(*) den, SUM(TIMESTAMPDIFF(MINUTE, keputusan_at, insisi_at) <= 30) num FROM jadwal_operasi
        WHERE is_sc_emergensi = 1 AND keputusan_at IS NOT NULL AND insisi_at IS NOT NULL AND status <> 'BATAL'
          AND keputusan_at >= ? AND keputusan_at < ?${unitFilter('ruang_ok', unitId, p)}`,
      p,
    );
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  async WAKTU_TUNGGU_RJ({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(
      `SELECT COUNT(*) den, SUM(TIMESTAMPDIFF(MINUTE, t3.waktu, t4.waktu) <= 60) num
         FROM kunjungan k
         JOIN kunjungan_waktu t3 ON t3.kunjungan_id = k.id AND t3.task_id = 3
         JOIN kunjungan_waktu t4 ON t4.kunjungan_id = k.id AND t4.task_id = 4
        WHERE k.jenis = 'RJ' AND k.status <> 'BATAL' AND t4.waktu >= t3.waktu
          AND k.waktu_daftar >= ? AND k.waktu_daftar < ?${unitFilter('k.unit_id', unitId, p)}`,
      p,
    );
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  async TUNDA_OPERASI({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(
      `SELECT COUNT(*) den, SUM(pernah_ditunda = 1 OR status = 'DITUNDA') num FROM jadwal_operasi
        WHERE prioritas = 'ELEKTIF' AND status <> 'BATAL' AND tanggal_operasi >= ? AND tanggal_operasi < ?${unitFilter('ruang_ok', unitId, p)}`,
      p,
    );
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  async VISITE({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const rows = await query(
      `SELECT c.kunjungan_id, DATE(c.waktu) AS hari,
              MIN(CASE WHEN c.penulis_id = k.dokter_id THEN TIME(c.waktu) END) AS visite_dpjp
         FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id
        WHERE k.jenis = 'RI' AND c.deleted_at IS NULL AND c.waktu >= ? AND c.waktu < ?${unitFilter('k.unit_id', unitId, p)}
        GROUP BY c.kunjungan_id, DATE(c.waktu)`,
      p,
    );
    const num = rows.filter((r) => r.visite_dpjp && r.visite_dpjp >= '06:00:00' && r.visite_dpjp <= '14:00:00').length;
    return { numerator: num, denominator: rows.length };
  },
  async HASIL_KRITIS({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    // Waktu nilai kritis diketahui = baris LL/HH paling awal (updated_at: nilai yang diubah MENJADI
    // kritis tercatat saat diubah, bukan saat baris dibuat). Bila nilai kritis berubah setelah
    // dilaporkan, kritis_lapor_at dikosongkan (wajib lapor ulang) — lihat penunjang.service.js.
    const rows = await query(
      `SELECT o.id, MIN(h.updated_at) AS kritis_at, o.kritis_lapor_at
         FROM order_penunjang o
         JOIN order_penunjang_item i ON i.order_id = o.id
         JOIN hasil_lab h ON h.order_item_id = i.id
        WHERE o.jenis = 'LAB' AND h.flag IN ('LL','HH') AND o.status <> 'BATAL' AND o.waktu_order >= ? AND o.waktu_order < ?${unitFilter('o.unit_tujuan_id', unitId, p)}
        GROUP BY o.id, o.kritis_lapor_at`,
      p,
    );
    return { numerator: rows.filter((r) => patuhLaporKritis(r.kritis_at, r.kritis_lapor_at)).length, denominator: rows.length };
  },
  async FORNAS({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(
      `SELECT COUNT(*) den, SUM(b.is_fornas = 1) num FROM resep_item ri JOIN resep r ON r.id = ri.resep_id JOIN barang b ON b.id = ri.barang_id
        WHERE r.status = 'DISERAHKAN' AND b.jenis = 'OBAT' AND r.waktu_resep >= ? AND r.waktu_resep < ?${unitFilter('r.depo_id', unitId, p)}`,
      p,
    );
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  async KOMPLAIN({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(
      `SELECT COUNT(*) den,
              SUM(ditanggapi_at IS NOT NULL AND TIMESTAMPDIFF(HOUR, diterima_at, ditanggapi_at) <= CASE grading WHEN 'MERAH' THEN 24 WHEN 'KUNING' THEN 72 ELSE 168 END) num
         FROM komplain WHERE diterima_at >= ? AND diterima_at < ?${unitFilter('unit_id', unitId, p)}`,
      p,
    );
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  async KEPUASAN({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(`SELECT SUM(nilai_ikm) num, COUNT(*) den FROM survei_respon WHERE created_at >= ? AND created_at < ?${unitFilter('unit_id', unitId, p)}`, p);
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  // [IGD, migrasi 641] Waktu tanggap dokter IGD ≤ 5 menit sejak TIBA (SPM Kepmenkes 129/2008).
  // Kontak dokter = waktu_dokter_at (fallback "Mulai Layani" waktu_mulai); tiba = waktu_tiba (fallback waktu_daftar).
  async RESPON_IGD({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(
      `SELECT COUNT(*) den, SUM(TIMESTAMPDIFF(SECOND, COALESCE(waktu_tiba, waktu_daftar), COALESCE(waktu_dokter_at, waktu_mulai)) <= 300) num
         FROM kunjungan
        WHERE jenis = 'IGD' AND status <> 'BATAL' AND COALESCE(waktu_dokter_at, waktu_mulai) IS NOT NULL
          AND COALESCE(waktu_dokter_at, waktu_mulai) >= COALESCE(waktu_tiba, waktu_daftar)
          AND COALESCE(waktu_tiba, waktu_daftar) >= ? AND COALESCE(waktu_tiba, waktu_daftar) < ?${unitFilter('unit_id', unitId, p)}`,
      p,
    );
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  // [IGD, migrasi 641] Lama tinggal di IGD (tiba → keluar) ≤ 6 jam — ambang kebijakan RS.
  async LOS_IGD({ dari, sampai, unitId }) {
    const p = [dari, sampai];
    const r = await queryOne(
      `SELECT COUNT(*) den, SUM(TIMESTAMPDIFF(MINUTE, COALESCE(waktu_tiba, waktu_daftar), waktu_selesai) <= 360) num
         FROM kunjungan
        WHERE jenis = 'IGD' AND status = 'SELESAI' AND waktu_selesai IS NOT NULL
          AND COALESCE(waktu_tiba, waktu_daftar) >= ? AND COALESCE(waktu_tiba, waktu_daftar) < ?${unitFilter('unit_id', unitId, p)}`,
      p,
    );
    return { numerator: n(r.num), denominator: n(r.den) };
  },
  // [N2-18, migrasi 705] Indikator luaran klinis — definisi di luaran.service.js. unitId = ruang rawat
  // terakhir (RI) / ruang OK (IDO).
  async MORTALITAS_RI({ dari, sampai, unitId }) {
    const a = agregatLuaran(await barisKeluarRi({ dari, sampaiEks: sampai, unitId: unitId || null }));
    return { numerator: a.meninggal, denominator: a.keluar };
  },
  async READMISI_30({ dari, sampai, unitId }) {
    const a = agregatLuaran(await barisKeluarRi({ dari, sampaiEks: sampai, unitId: unitId || null }));
    return { numerator: a.readmisi, denominator: a.readmisi_den };
  },
  async IDO({ dari, sampai, unitId }) {
    const a = agregatLuaran([], await barisOperasi({ dari, sampaiEks: sampai, unitId: unitId || null }));
    return { numerator: a.ido, denominator: a.operasi };
  },
  async LOS_PATHWAY({ dari, sampai, unitId }) {
    const a = agregatLuaran(await barisKeluarRi({ dari, sampaiEks: sampai, unitId: unitId || null }));
    return { numerator: a.pathway_los_patuh, denominator: a.pathway_den };
  },
};

/** Rentang periode 'YYYY-MM' → { dari, sampai } (sampai eksklusif). */
export function rentangPeriode(periode) {
  const [y, m] = periode.split('-').map(Number);
  const pad = (x) => String(x).padStart(2, '0');
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return { dari: `${y}-${pad(m)}-01`, sampai: `${ny}-${pad(nm)}-01` };
}

/** Nilai capaian dari numerator/denominator sesuai satuan. */
export function hitungNilai(satuan, numerator, denominator) {
  const num = Number(numerator);
  const den = Number(denominator);
  if (!den) return null;
  const v = satuan === 'PERSEN' ? (num / den) * 100 : num / den;
  return Math.round(v * 100) / 100;
}

/** Apakah capaian memenuhi target? */
export function tercapai(arah, nilai, target) {
  if (nilai == null) return null;
  return arah === 'TURUN' ? Number(nilai) <= Number(target) : Number(nilai) >= Number(target);
}
