/**
 * INDIKATOR LUARAN KLINIS OTOMATIS dari RME (N2-18) — dipakai dashboard luaran (/mutu/luaran),
 * indikator mutu otomatis (inm-auto.js) dan OPPE per DPJP (modules/sdm/oppe.js).
 *
 * Definisi operasional (disepakati Komite Mutu/Komite Medik; tertulis juga di respons `definisi`):
 *  - Populasi dasar   : kunjungan RAWAT INAP berstatus SELESAI dengan waktu keluar dalam periode.
 *                       DPJP = kunjungan.dokter_id (DPJP utama saat pulang). Unit = ruang rawat terakhir.
 *  - Mortalitas       : cara pulang MENINGGAL / keadaan pulang MENINGGAL_* (sama dengan rumus RL/GDR).
 *                       Mortalitas ≥ 48 jam dihitung terpisah (setara NDR).
 *  - Readmisi ≤ 30 hr : pasien pulang HIDUP dan TIDAK dirujuk yang memiliki kunjungan RI baru (semua
 *                       sebab, DPJP mana pun) dengan waktu masuk > waktu pulang dan ≤ 30 hari setelahnya.
 *                       Data tidak membedakan readmisi terencana — tampilkan daftar kasus untuk ditelaah.
 *                       Pasien yang pulang < 30 hari lalu dihitung, tetapi ditandai "pemantauan belum lengkap".
 *  - IDO (ILO)        : operasi SELESAI dalam periode yang memiliki kejadian IDO surveilans PPI (ppi_kejadian
 *                       jenis IDO, pasien/kunjungan sama) dalam 30 hari pasca operasi, 90 hari bila ada implan
 *                       (kriteria waktu CDC/NHSN). Per DPJP = dokter operator.
 *  - Komplikasi       : pasien RI dengan diagnosis tipe KOMPLIKASI, atau laporan operasi dengan isian
 *                       komplikasi bermakna (bukan "-", "tidak ada", "nihil").
 *  - LOS vs pathway   : pasien yang masuk clinical pathway (bukan KELUAR_PATHWAY); patuh bila LOS
 *                       (tanggal pulang − tanggal masuk, minimal 1 hari) ≤ target LOS pathway.
 * Semua parameter tanggal: `dari` (inklusif) & `sampaiEks` (eksklusif), format YYYY-MM-DD.
 */
import { query, queryOne } from '../../db/pool.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { MENINGGAL, MATI48, UNIT_TERAKHIR } from '../pelaporan/rl.service.js';

const n = (v) => Number(v ?? 0);
export const persen = (num, den) => (den > 0 ? Math.round((num / den) * 10000) / 100 : null);
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

/** 'YYYY-MM-DD' + h hari. */
export function tambahHari(tgl, h) {
  const [y, m, d] = String(tgl).slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + h));
  return t.toISOString().slice(0, 10);
}

/** Isian komplikasi laporan operasi yang BUKAN komplikasi (normalisasi huruf kecil). */
const KOMPLIKASI_KOSONG = ['', '-', '--', 'tidak ada', 'tidak', 'tdk ada', 'nihil', 'none', 'tidak ditemukan', 'tak ada', 'negatif', 'nil'];

export const DEFINISI_LUARAN = {
  mortalitas: 'Pasien RI keluar meninggal / seluruh pasien RI keluar × 100',
  mortalitas_48: 'Pasien RI meninggal ≥ 48 jam setelah masuk / seluruh pasien RI keluar × 100',
  readmisi: 'Pasien pulang hidup (bukan dirujuk) yang dirawat inap ulang ≤ 30 hari (semua sebab) / pasien pulang hidup bukan dirujuk × 100',
  ido: 'Operasi dengan kejadian IDO surveilans PPI ≤ 30 hari pasca operasi (≤ 90 hari bila implan) / operasi selesai × 100',
  komplikasi: 'Pasien RI dengan diagnosis tipe KOMPLIKASI atau komplikasi bermakna di laporan operasi / pasien RI keluar × 100',
  los_pathway: 'Pasien clinical pathway (tidak keluar pathway) dengan LOS ≤ target / pasien pathway keluar × 100',
};

/**
 * Baris per pasien RI keluar dalam periode (dasar seluruh indikator luaran).
 * @param {{ dari:string, sampaiEks:string, unitId?:number|null, dokterId?:number|null }} f
 */
export async function barisKeluarRi({ dari, sampaiEks, unitId = null, dokterId = null }) {
  const where = ["k.jenis = 'RI'", "k.status = 'SELESAI'", 'k.waktu_selesai IS NOT NULL', 'k.waktu_selesai >= ?', 'k.waktu_selesai < ?'];
  const params = [dari, sampaiEks];
  if (dokterId) {
    where.push('k.dokter_id = ?');
    params.push(dokterId);
  }
  const rows = await query(
    `SELECT k.id, k.no_registrasi, k.pasien_id, k.dokter_id, ${UNIT_TERAKHIR} AS unit_id, k.waktu_selesai,
            COALESCE(k.waktu_mulai, k.waktu_daftar) AS waktu_masuk,
            GREATEST(1, DATEDIFF(DATE(k.waktu_selesai), DATE(COALESCE(k.waktu_mulai, k.waktu_daftar)))) AS los,
            ${MENINGGAL} AS meninggal, ${MATI48} AS mati48,
            COALESCE(k.cara_pulang, '') = 'DIRUJUK' AS dirujuk,
            (SELECT d.icd10_kode FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' ORDER BY d.id LIMIT 1) AS icd_utama,
            (EXISTS (SELECT 1 FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'KOMPLIKASI')
              OR EXISTS (SELECT 1 FROM jadwal_operasi jo JOIN laporan_operasi lo ON lo.jadwal_id = jo.id
                          WHERE jo.kunjungan_id = k.id AND jo.status = 'SELESAI' AND lo.komplikasi IS NOT NULL
                            AND LOWER(TRIM(lo.komplikasi)) NOT IN (?))) AS komplikasi,
            (SELECT r.id FROM kunjungan r WHERE r.pasien_id = k.pasien_id AND r.jenis = 'RI' AND r.status <> 'BATAL' AND r.id <> k.id
                AND COALESCE(r.waktu_mulai, r.waktu_daftar) > k.waktu_selesai
                AND COALESCE(r.waktu_mulai, r.waktu_daftar) <= DATE_ADD(k.waktu_selesai, INTERVAL 30 DAY)
              ORDER BY COALESCE(r.waktu_mulai, r.waktu_daftar) LIMIT 1) AS readmisi_kunjungan_id,
            k.waktu_selesai <= DATE_SUB(NOW(), INTERVAL 30 DAY) AS pantau_lengkap,
            (SELECT pw.los_target_hari FROM pathway_pasien pp JOIN pathway pw ON pw.id = pp.pathway_id
              WHERE pp.kunjungan_id = k.id ORDER BY pp.id LIMIT 1) AS los_target,
            (SELECT pp.status FROM pathway_pasien pp WHERE pp.kunjungan_id = k.id ORDER BY pp.id LIMIT 1) AS pathway_status,
            (SELECT pw.nama FROM pathway_pasien pp JOIN pathway pw ON pw.id = pp.pathway_id WHERE pp.kunjungan_id = k.id ORDER BY pp.id LIMIT 1) AS pathway_nama
       FROM kunjungan k
      WHERE ${where.join(' AND ')}`,
    [KOMPLIKASI_KOSONG, ...params],
  );
  const out = rows.map((r) => ({
    ...r,
    los: n(r.los),
    meninggal: Boolean(n(r.meninggal)),
    mati48: Boolean(n(r.mati48)),
    dirujuk: Boolean(n(r.dirujuk)),
    komplikasi: Boolean(n(r.komplikasi)),
    readmisi: r.readmisi_kunjungan_id != null,
    pantau_lengkap: Boolean(n(r.pantau_lengkap)),
    los_target: r.los_target == null ? null : n(r.los_target),
  }));
  return unitId ? out.filter((r) => Number(r.unit_id) === Number(unitId)) : out;
}

/** Operasi selesai dalam periode + penanda IDO. */
export async function barisOperasi({ dari, sampaiEks, unitId = null, dokterId = null }) {
  const tgl = 'COALESCE(DATE(jo.selesai_at), jo.tanggal_operasi)';
  const where = ["jo.status = 'SELESAI'", `${tgl} >= ?`, `${tgl} < ?`];
  const params = [dari, sampaiEks];
  if (unitId) {
    where.push('jo.ruang_ok = ?');
    params.push(unitId);
  }
  if (dokterId) {
    where.push('jo.dokter_operator_id = ?');
    params.push(dokterId);
  }
  const rows = await query(
    `SELECT jo.id, jo.kunjungan_id, jo.pasien_id, jo.dokter_operator_id, jo.jenis_tindakan, ${tgl} AS tanggal,
            EXISTS (SELECT 1 FROM operasi_implan oi WHERE oi.jadwal_id = jo.id AND oi.deleted_at IS NULL) AS implan,
            (SELECT pk.id FROM ppi_kejadian pk
              WHERE pk.jenis = 'IDO' AND pk.deleted_at IS NULL AND (pk.pasien_id = jo.pasien_id OR pk.kunjungan_id = jo.kunjungan_id)
                AND pk.tanggal >= ${tgl}
                AND pk.tanggal <= DATE_ADD(${tgl}, INTERVAL IF(EXISTS (SELECT 1 FROM operasi_implan oi2 WHERE oi2.jadwal_id = jo.id AND oi2.deleted_at IS NULL), 90, 30) DAY)
              ORDER BY pk.tanggal LIMIT 1) AS ido_id,
            DATE_ADD(${tgl}, INTERVAL IF(EXISTS (SELECT 1 FROM operasi_implan oi3 WHERE oi3.jadwal_id = jo.id AND oi3.deleted_at IS NULL), 90, 30) DAY) <= CURDATE() AS pantau_lengkap
       FROM jadwal_operasi jo
      WHERE ${where.join(' AND ')}`,
    params,
  );
  return rows.map((r) => ({ ...r, implan: Boolean(n(r.implan)), ido: r.ido_id != null, pantau_lengkap: Boolean(n(r.pantau_lengkap)) }));
}

/** Agregat indikator luaran dari kumpulan baris RI (+ operasi untuk IDO). */
export function agregatLuaran(rows, operasi = null) {
  const keluar = rows.length;
  const meninggal = rows.filter((r) => r.meninggal).length;
  const mati48 = rows.filter((r) => r.mati48).length;
  const hidupTidakRujuk = rows.filter((r) => !r.meninggal && !r.dirujuk);
  const readmisi = hidupTidakRujuk.filter((r) => r.readmisi).length;
  const pantauBelum = hidupTidakRujuk.filter((r) => !r.pantau_lengkap).length;
  const komplikasi = rows.filter((r) => r.komplikasi).length;
  const pathway = rows.filter((r) => r.los_target != null && r.pathway_status !== 'KELUAR_PATHWAY');
  const losPatuh = pathway.filter((r) => r.los <= r.los_target).length;
  const totalLos = rows.reduce((s, r) => s + r.los, 0);
  const out = {
    keluar,
    meninggal,
    mortalitas: persen(meninggal, keluar),
    meninggal_48: mati48,
    mortalitas_48: persen(mati48, keluar),
    readmisi_den: hidupTidakRujuk.length,
    readmisi,
    readmisi_persen: persen(readmisi, hidupTidakRujuk.length),
    readmisi_pantau_belum_lengkap: pantauBelum,
    komplikasi,
    komplikasi_persen: persen(komplikasi, keluar),
    los_rata: keluar ? r2(totalLos / keluar) : null,
    pathway_den: pathway.length,
    pathway_los_patuh: losPatuh,
    pathway_los_persen: persen(losPatuh, pathway.length),
    pathway_keluar: rows.filter((r) => r.pathway_status === 'KELUAR_PATHWAY').length,
    pathway_selisih_rata: pathway.length ? r2(pathway.reduce((s, r) => s + (r.los - r.los_target), 0) / pathway.length) : null,
  };
  if (operasi) {
    const ido = operasi.filter((o) => o.ido).length;
    Object.assign(out, { operasi: operasi.length, ido, ido_persen: persen(ido, operasi.length), ido_pantau_belum_lengkap: operasi.filter((o) => !o.pantau_lengkap).length });
  }
  return out;
}

/** Kelompokkan baris menurut kunci → agregat. */
function kelompok(rows, kunci) {
  const m = new Map();
  for (const r of rows) {
    const k = kunci(r);
    if (k == null) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

/**
 * Dashboard luaran: ringkasan RS + per DPJP + per diagnosis utama (3 karakter ICD-10) + per unit.
 * @param {{ dari:string, sampaiEks:string, unitId?:number|null, dokterId?:number|null, topDiagnosis?:number }} f
 */
export async function dashboardLuaran(f) {
  const [rows, operasi] = await Promise.all([barisKeluarRi(f), barisOperasi({ ...f, unitId: null })]);
  const opPerDokter = kelompok(operasi, (o) => o.dokter_operator_id);
  const perDpjp = kelompok(rows, (r) => r.dokter_id);
  const ids = [...new Set([...perDpjp.keys(), ...opPerDokter.keys()])].filter(Boolean);
  const nakes = ids.length ? await query(`SELECT id, ${NAMA_NAKES_SQL('n')} AS nama, spesialisasi FROM nakes n WHERE id IN (?)`, [ids]) : [];
  const namaNakes = new Map(nakes.map((x) => [Number(x.id), x]));
  const dpjp = ids
    .map((id) => ({ dokter_id: Number(id), dokter_nama: namaNakes.get(Number(id))?.nama ?? `#${id}`, spesialisasi: namaNakes.get(Number(id))?.spesialisasi ?? null, ...agregatLuaran(perDpjp.get(id) ?? [], opPerDokter.get(id) ?? []) }))
    .sort((a, b) => b.keluar - a.keluar || b.operasi - a.operasi);

  const perIcd = kelompok(rows, (r) => (r.icd_utama ? String(r.icd_utama).slice(0, 3).toUpperCase() : '(belum dikoding)'));
  const kodeIcd = [...perIcd.keys()].filter((k) => k !== '(belum dikoding)');
  const namaIcd = kodeIcd.length ? await query('SELECT kode, nama FROM icd10 WHERE kode IN (?)', [kodeIcd]) : [];
  const mapIcd = new Map(namaIcd.map((x) => [x.kode, x.nama]));
  const diagnosis = [...perIcd.entries()]
    .map(([kode, list]) => ({ kode, nama: mapIcd.get(kode) ?? (kode === '(belum dikoding)' ? 'Diagnosis utama belum dikoding' : null), ...agregatLuaran(list) }))
    .sort((a, b) => b.keluar - a.keluar || a.kode.localeCompare(b.kode))
    .slice(0, f.topDiagnosis ?? 30);

  const perUnit = kelompok(rows, (r) => r.unit_id);
  const unitIds = [...perUnit.keys()].filter(Boolean);
  const units = unitIds.length ? await query('SELECT id, nama FROM unit WHERE id IN (?)', [unitIds]) : [];
  const mapUnit = new Map(units.map((u) => [Number(u.id), u.nama]));
  const unit = [...perUnit.entries()].map(([id, list]) => ({ unit_id: Number(id), unit_nama: mapUnit.get(Number(id)) ?? `#${id}`, ...agregatLuaran(list) })).sort((a, b) => b.keluar - a.keluar);

  const operasiFilter = f.unitId ? operasi.filter((o) => rows.some((r) => r.id === o.kunjungan_id)) : operasi;
  return {
    periode: { dari: f.dari, sampai: tambahHari(f.sampaiEks, -1) },
    ringkasan: agregatLuaran(rows, f.dokterId ? (opPerDokter.get(f.dokterId) ?? []) : operasiFilter),
    per_dpjp: f.dokterId ? dpjp.filter((d) => d.dokter_id === Number(f.dokterId)) : dpjp,
    per_diagnosis: diagnosis,
    per_unit: unit,
    definisi: DEFINISI_LUARAN,
  };
}

/** Inisial nama (daftar kasus tidak menampilkan nama lengkap — minimisasi data). */
export function inisial(nama) {
  return String(nama ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => `${s[0]}.`)
    .join(' ');
}

export const JENIS_KASUS = ['MENINGGAL', 'READMISI', 'KOMPLIKASI', 'LOS_LEWAT', 'IDO'];

/** Daftar kasus untuk telaah (drill-down) — identitas diminimalkan (No. RM + inisial). */
export async function daftarKasus(jenis, f) {
  if (jenis === 'IDO') {
    const ops = (await barisOperasi(f)).filter((o) => o.ido);
    if (!ops.length) return [];
    const info = await query(
      `SELECT jo.id, p.no_rm, p.nama, p.is_rahasia, k.no_registrasi, ${NAMA_NAKES_SQL('d')} AS dokter_nama
         FROM jadwal_operasi jo JOIN pasien p ON p.id = jo.pasien_id LEFT JOIN kunjungan k ON k.id = jo.kunjungan_id
         LEFT JOIN nakes d ON d.id = jo.dokter_operator_id
        WHERE jo.id IN (?)`,
      [ops.map((o) => o.id)],
    );
    const kej = await query('SELECT id, tanggal, hasil_kultur FROM ppi_kejadian WHERE id IN (?)', [ops.map((o) => o.ido_id)]);
    const mapInfo = new Map(info.map((x) => [Number(x.id), x]));
    const mapKej = new Map(kej.map((x) => [Number(x.id), x]));
    const rows = [];
    for (const o of ops) {
      const i = mapInfo.get(Number(o.id));
      const kj = mapKej.get(Number(o.ido_id));
      if (!i || !kj) continue;
      const r = { ...i, tanggal_ido: kj.tanggal, hasil_kultur: kj.hasil_kultur };
      rows.push({
        kunjungan_id: o.kunjungan_id, no_registrasi: r.no_registrasi, no_rm: r.no_rm, pasien: r.is_rahasia ? 'Rahasia' : inisial(r.nama), dokter_nama: r.dokter_nama,
        tanggal: o.tanggal, keterangan: `${o.jenis_tindakan ?? 'Operasi'} → IDO ${String(r.tanggal_ido).slice(0, 10)}${o.implan ? ' (implan)' : ''}${r.hasil_kultur ? ` · kultur: ${r.hasil_kultur}` : ''}`,
      });
    }
    return rows;
  }
  const base = await barisKeluarRi(f);
  const pilih = {
    MENINGGAL: (r) => r.meninggal,
    READMISI: (r) => r.readmisi && !r.meninggal && !r.dirujuk,
    KOMPLIKASI: (r) => r.komplikasi,
    LOS_LEWAT: (r) => r.los_target != null && r.pathway_status !== 'KELUAR_PATHWAY' && r.los > r.los_target,
  }[jenis];
  const terpilih = base.filter(pilih);
  if (!terpilih.length) return [];
  const info = await query(
    `SELECT k.id, p.no_rm, p.nama, p.is_rahasia, ${NAMA_NAKES_SQL('d')} AS dokter_nama, u.nama AS unit_nama, k.keadaan_pulang, k.cara_pulang,
            (SELECT CONCAT(d2.icd10_kode, ' ', i.nama) FROM diagnosa d2 JOIN icd10 i ON i.kode = d2.icd10_kode WHERE d2.kunjungan_id = k.id AND d2.tipe = 'PRIMER' ORDER BY d2.id LIMIT 1) AS diagnosis,
            (SELECT GROUP_CONCAT(CONCAT(d3.icd10_kode) SEPARATOR ', ') FROM diagnosa d3 WHERE d3.kunjungan_id = k.id AND d3.tipe = 'KOMPLIKASI') AS kode_komplikasi
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id LEFT JOIN nakes d ON d.id = k.dokter_id LEFT JOIN unit u ON u.id = k.unit_id
      WHERE k.id IN (?)`,
    [terpilih.map((r) => r.id)],
  );
  const map = new Map(info.map((x) => [Number(x.id), x]));
  const readm = jenis === 'READMISI' ? await query('SELECT id, no_registrasi, COALESCE(waktu_mulai, waktu_daftar) AS masuk FROM kunjungan WHERE id IN (?)', [terpilih.map((r) => r.readmisi_kunjungan_id)]) : [];
  const mapReadm = new Map(readm.map((x) => [Number(x.id), x]));
  return terpilih
    .map((r) => {
      const x = map.get(Number(r.id)) ?? {};
      const ket = {
        MENINGGAL: `${x.keadaan_pulang ?? x.cara_pulang ?? 'Meninggal'}${r.mati48 ? ' (≥ 48 jam)' : ''}`,
        READMISI: (() => {
          const ra = mapReadm.get(Number(r.readmisi_kunjungan_id));
          return ra ? `Rawat ulang ${ra.no_registrasi} pada ${String(ra.masuk).slice(0, 10)}` : 'Rawat ulang ≤ 30 hari';
        })(),
        KOMPLIKASI: x.kode_komplikasi ? `Diagnosis komplikasi: ${x.kode_komplikasi}` : 'Komplikasi di laporan operasi',
        LOS_LEWAT: `${r.pathway_nama ?? 'Pathway'}: LOS ${r.los} hari > target ${r.los_target} hari`,
      }[jenis];
      return {
        kunjungan_id: Number(r.id), no_registrasi: r.no_registrasi, no_rm: x.no_rm, pasien: x.is_rahasia ? 'Rahasia' : inisial(x.nama),
        dokter_nama: x.dokter_nama ?? null, unit_nama: x.unit_nama ?? null, diagnosis: x.diagnosis ?? null, tanggal: String(r.waktu_selesai).slice(0, 10), los: r.los, keterangan: ket,
      };
    })
    .sort((a, b) => a.tanggal.localeCompare(b.tanggal));
}

// =============================================================================
// INDIKATOR OPPE PER DPJP (dokumentasi, antibiotik, volume + luaran)
// =============================================================================
/**
 * Hitung seluruh indikator OPPE otomatis untuk satu tenaga medis.
 * @returns {Promise<Record<string, { num:number|null, den:number|null, nilai:number|null }>>}
 */
export async function metrikOppe(nakesId, { dari, sampaiEks }) {
  const f = { dari, sampaiEks, dokterId: nakesId };
  const [rows, operasi, rj, cppt, resume, ab, gyssens, ppra] = await Promise.all([
    barisKeluarRi(f),
    barisOperasi(f),
    queryOne(
      "SELECT COUNT(*) AS n FROM kunjungan WHERE dokter_id = ? AND jenis IN ('RJ','IGD') AND status = 'SELESAI' AND waktu_selesai >= ? AND waktu_selesai < ?",
      [nakesId, dari, sampaiEks],
    ),
    // CPPT yang WAJIB diverifikasi dokter ini: CPPT PPA lain pada pasien DPJP-nya (bukan TBaK) +
    // TBaK yang ia berikan. Belum jatuh tempo (< 24 jam & belum diverifikasi) tidak dihitung.
    queryOne(
      `SELECT COUNT(*) AS den, COALESCE(SUM(c.is_verified = 1 AND c.verified_at IS NOT NULL AND c.verified_at <= DATE_ADD(c.waktu, INTERVAL 24 HOUR)), 0) AS num
         FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id
        WHERE c.deleted_at IS NULL AND c.waktu >= ? AND c.waktu < ?
          AND ((c.tbak = 1 AND c.tbak_pemberi_id = ?) OR (c.tbak = 0 AND k.dokter_id = ? AND c.penulis_id <> ?))
          AND (c.is_verified = 1 OR c.waktu <= DATE_SUB(NOW(), INTERVAL 24 HOUR))`,
      [dari, sampaiEks, nakesId, nakesId, nakesId],
    ),
    queryOne(
      `SELECT COUNT(*) AS den,
              COALESCE(SUM(
                EXISTS (SELECT 1 FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' AND d.created_at <= DATE_ADD(k.waktu_selesai, INTERVAL 24 HOUR))
                AND NOT EXISTS (SELECT 1 FROM tte_dokumen t WHERE t.kunjungan_id = k.id AND t.jenis IN ('RESUME_MEDIS','RINGKASAN_PULANG') AND t.status <> 'DIBATALKAN'
                                  AND (t.status <> 'DITANDATANGANI' OR t.ditandatangani_at > DATE_ADD(k.waktu_selesai, INTERVAL 24 HOUR)))
              ), 0) AS num
         FROM kunjungan k
        WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND k.dokter_id = ? AND k.waktu_selesai >= ? AND k.waktu_selesai < ?
          AND k.waktu_selesai <= DATE_SUB(NOW(), INTERVAL 24 HOUR)`,
      [nakesId, dari, sampaiEks],
    ),
    queryOne(
      `SELECT COUNT(DISTINCT k.id) AS n
         FROM kunjungan k JOIN resep r ON r.kunjungan_id = k.id JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND k.dokter_id = ? AND k.waktu_selesai >= ? AND k.waktu_selesai < ?
          AND r.status = 'DISERAHKAN' AND (b.aware IS NOT NULL OR b.atc_kode LIKE 'J01%')`,
      [nakesId, dari, sampaiEks],
    ),
    queryOne(
      `SELECT COUNT(*) AS den, COALESCE(SUM(e.kategori = '0'), 0) AS num
         FROM ppra_evaluasi e JOIN kunjungan k ON k.id = e.kunjungan_id
        WHERE k.dokter_id = ? AND e.tanggal >= ? AND e.tanggal < ?`,
      [nakesId, dari, sampaiEks],
    ),
    queryOne(
      `SELECT COUNT(*) AS den, COALESCE(SUM(status = 'DITOLAK'), 0) AS num FROM ppra_permintaan
        WHERE dokter_id = ? AND status IN ('DISETUJUI','DITOLAK') AND diputuskan_at >= ? AND diputuskan_at < ?`,
      [nakesId, dari, sampaiEks],
    ),
  ]);
  const a = agregatLuaran(rows, operasi);
  const ukur = (num, den) => ({ num: n(num), den: n(den), nilai: persen(n(num), n(den)) });
  const pathwayDen = a.pathway_den;
  return {
    VOL_RI: { num: a.keluar, den: null, nilai: a.keluar },
    VOL_RJ: { num: n(rj?.n), den: null, nilai: n(rj?.n) },
    VOL_OPERASI: { num: a.operasi, den: null, nilai: a.operasi },
    MORTALITAS: ukur(a.meninggal, a.keluar),
    READMISI_30: ukur(a.readmisi, a.readmisi_den),
    IDO: ukur(a.ido, a.operasi),
    KOMPLIKASI: ukur(a.komplikasi, a.keluar),
    LOS_PATHWAY: ukur(a.pathway_los_patuh, pathwayDen),
    VERIF_CPPT: ukur(cppt?.num, cppt?.den),
    RESUME_TEPAT: ukur(resume?.num, resume?.den),
    AB_PASIEN: ukur(ab?.n, a.keluar),
    AB_GYSSENS: ukur(gyssens?.num, gyssens?.den),
    AB_PPRA_TOLAK: ukur(ppra?.num, ppra?.den),
  };
}

/**
 * Status satu indikator terhadap ambang.
 * @returns {'INFO'|'DATA_KURANG'|'BAIK'|'PERHATIAN'|'KRITIS'}
 */
export function statusIndikator(ind, m) {
  if (!m || ind.target == null) return 'INFO';
  // den = penyebut (kasus) — untuk SEJAWAT = jumlah penilai.
  if (m.nilai == null || n(m.den) < n(ind.minimal_kasus)) return 'DATA_KURANG';
  const v = Number(m.nilai);
  const t = Number(ind.target);
  const k = ind.ambang_kritis == null ? null : Number(ind.ambang_kritis);
  if (ind.arah === 'NAIK') {
    if (v >= t) return 'BAIK';
    return k != null && v < k ? 'KRITIS' : 'PERHATIAN';
  }
  if (v <= t) return 'BAIK';
  return k != null && v > k ? 'KRITIS' : 'PERHATIAN';
}

/** Rekomendasi otomatis dari status indikator: KRITIS → FPPE; ≥ 2 PERHATIAN → PEMANTAUAN; selain itu LANJUT. */
export function rekomendasiOtomatis(statusList) {
  if (statusList.includes('KRITIS')) return 'FPPE';
  if (statusList.filter((s) => s === 'PERHATIAN').length >= 2) return 'PEMANTAUAN';
  return 'LANJUT';
}
