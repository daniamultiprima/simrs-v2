/**
 * PATIENT-LEVEL COSTING (N3-09) — biaya riil per episode (kunjungan) vs tarif RS & tarif klaim.
 *
 * Metode (dikembangkan dari unit cost akuntansi/unit-cost.js — double distribution, pemicu nilai
 * relatif — menjadi Ratio of Cost to Charges per pusat biaya), seluruhnya dari data yang ADA:
 *  1. BIAYA LANGSUNG TERTELUSUR (harga pokok, bukan harga jual):
 *     - obat resep  : Σ −qty × harga beli batch kartu stok RESEP_ITEM (KELUAR & RETUR) — rumus yang
 *                      sama dengan jurnal HPP_RESEP/HPP_RETUR (posting.js);
 *     - BMHP/alkes  : Σ −qty × harga beli batch kartu stok BMHP / BMHP_RETUR — rumus jurnal
 *                      BMHP_PASIEN (posting-stok.js).
 *     Akun beban HPP (pemetaan HPP.*) dikeluarkan dari kolam biaya agar tidak terhitung dua kali.
 *  2. JASA PELAYANAN: beban akun jasa (pemetaan JASPEL_MITRA.BEBAN atau pengaturan) periode
 *     dibagi ke tindakan menurut komponen `jasa_pelayanan` tarif × qty (pemicu).
 *  3. KOLAM BIAYA UNIT: beban lain per unit (jurnal bertanda unit). Overhead (tanpa unit / unit tanpa
 *     pemicu) dialokasikan ke unit berpemicu menurut porsi pendapatan unit (fallback: nilai pemicu).
 *     RCC unit = kolam unit ÷ Σ nilai tagihan non-obat unit tsb pada periode (tindakan, penunjang,
 *     kamar/hari rawat, administrasi). Biaya item = subtotal item × RCC unitnya.
 *  Periode tarif biaya = [dari, sampai]; episode = kunjungan SELESAI dengan waktu pulang di periode.
 *  Rekonsiliasi periode: kolam terserap + tidak terserap + jasa + HPP = total beban buku besar.
 * Data pasien: ringkasan agregat; daftar episode tanpa nama/No. RM (izin costing.rinci), rincian
 * satu episode lewat aturan akses kunjungan (log akses RM).
 */
import { query, queryOne } from '../../db/pool.js';
import { EFEKTIF } from '../akuntansi/jurnal.service.js';
import { toSen, fromSen } from '../akuntansi/money.js';
import { bagiProporsional } from '../blu/sap.pos.js';

export const PENGATURAN_DEFAULT = { akun_langsung_ids: [], akun_jasa_ids: [] };

export async function getPengaturan() {
  const row = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'costing'");
  return { ...PENGATURAN_DEFAULT, ...(row?.nilai ?? {}) };
}

/** Akun biaya langsung (HPP) & akun jasa efektif: pengaturan, bila kosong dari pemetaan jurnal otomatis. */
export async function akunKhusus() {
  const cfg = await getPengaturan();
  const peta = await query("SELECT kunci, akun_id FROM akun_pemetaan WHERE kunci LIKE 'HPP.%' OR kunci = 'JASPEL_MITRA.BEBAN'");
  const langsung = cfg.akun_langsung_ids?.length ? cfg.akun_langsung_ids.map(Number) : [...new Set(peta.filter((p) => p.kunci.startsWith('HPP.')).map((p) => p.akun_id))];
  const jasa = (cfg.akun_jasa_ids?.length ? cfg.akun_jasa_ids.map(Number) : [...new Set(peta.filter((p) => p.kunci === 'JASPEL_MITRA.BEBAN').map((p) => p.akun_id))]).filter((id) => !langsung.includes(id));
  return { langsung, jasa, sumber: cfg.akun_langsung_ids?.length || cfg.akun_jasa_ids?.length ? 'PENGATURAN' : 'PEMETAAN' };
}

const WAKTU = (kol) => `${kol} >= ? AND ${kol} < DATE_ADD(?, INTERVAL 1 DAY)`;
const JASA_TARIF = `(SELECT tl.jasa_pelayanan FROM tarif_layanan tl WHERE tl.layanan_id = t.layanan_id AND (tl.kelas_id = k.kelas_id OR tl.kelas_id IS NULL)
   AND tl.berlaku_mulai <= DATE(t.waktu) ORDER BY tl.kelas_id IS NULL, tl.berlaku_mulai DESC LIMIT 1)`;

/**
 * Tarif biaya periode: RCC per unit & tarif jasa. Semua uang dalam SEN.
 */
export async function tarifBiaya(dari, sampai) {
  const { langsung, jasa, sumber } = await akunKhusus();
  const [beban, pendapatan, pemicu, pemicuJasa] = await Promise.all([
    query(
      `SELECT d.akun_id, d.unit_id, SUM(d.debit) - SUM(d.kredit) AS nilai FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
        WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND a.tipe = 'BEBAN' AND j.tanggal BETWEEN ? AND ? GROUP BY d.akun_id, d.unit_id`,
      [dari, sampai],
    ),
    query(
      `SELECT d.unit_id, SUM(d.kredit) - SUM(d.debit) AS nilai FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
        WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND a.tipe = 'PENDAPATAN' AND d.unit_id IS NOT NULL AND j.tanggal BETWEEN ? AND ? GROUP BY d.unit_id`,
      [dari, sampai],
    ),
    query(
      `SELECT COALESCE(ti.unit_id, k.unit_id) AS unit_id, SUM(ti.subtotal) AS nilai
         FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id LEFT JOIN kunjungan k ON k.id = tg.kunjungan_id
        WHERE ti.deleted_at IS NULL AND tg.status <> 'BATAL' AND ti.sumber <> 'OBAT' AND ${WAKTU('ti.waktu')}
        GROUP BY COALESCE(ti.unit_id, k.unit_id)`,
      [dari, sampai],
    ),
    query(
      `SELECT COALESCE(SUM(t.qty * COALESCE(${JASA_TARIF}, 0)), 0) AS nilai
         FROM tindakan t JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.deleted_at IS NULL AND ${WAKTU('t.waktu')}`,
      [dari, sampai],
    ),
  ]);
  const unitNama = new Map((await query('SELECT id, nama FROM unit')).map((u) => [u.id, u.nama]));
  let hppBuku = 0;
  let jasaBuku = 0;
  let overhead = 0;
  const kolam = new Map(); // unit → sen
  for (const b of beban) {
    const s = toSen(b.nilai);
    if (langsung.includes(b.akun_id)) hppBuku += s;
    else if (jasa.includes(b.akun_id)) jasaBuku += s;
    else if (b.unit_id == null) overhead += s;
    else kolam.set(b.unit_id, (kolam.get(b.unit_id) ?? 0) + s);
  }
  const drv = new Map(pemicu.filter((p) => p.unit_id != null && toSen(p.nilai) > 0).map((p) => [p.unit_id, toSen(p.nilai)]));
  const totalPemicuJasa = toSen(pemicuJasa[0]?.nilai ?? 0);
  // Jasa tanpa pemicu (tidak ada komponen jasa tarif) → ikut overhead agar tidak hilang.
  let jasaTerserap = jasaBuku;
  if (totalPemicuJasa <= 0) {
    overhead += jasaBuku;
    jasaTerserap = 0;
  }
  // Kolam unit tanpa pemicu → overhead.
  const kolamTanpaPemicu = [];
  for (const [u, s] of kolam) {
    if (!drv.has(u)) {
      overhead += s;
      kolamTanpaPemicu.push({ unit_id: u, unit_nama: unitNama.get(u) ?? `#${u}`, nilai: fromSen(s) });
    }
  }
  const unitPemicu = [...drv.keys()].sort((a, b) => a - b);
  const pend = new Map(pendapatan.map((p) => [p.unit_id, Math.max(toSen(p.nilai), 0)]));
  const bobotPend = unitPemicu.map((u) => pend.get(u) ?? 0);
  const pakaiPend = bobotPend.some((w) => w > 0);
  const alokasi = unitPemicu.length ? bagiProporsional(overhead, pakaiPend ? bobotPend : unitPemicu.map((u) => drv.get(u))) : [];
  const rcc = new Map();
  const unit = [];
  let terserap = 0;
  unitPemicu.forEach((u, i) => {
    const total = (kolam.get(u) ?? 0) + alokasi[i];
    terserap += total;
    rcc.set(u, total / drv.get(u));
    unit.push({ unit_id: u, unit_nama: unitNama.get(u) ?? `#${u}`, kolam_langsung: fromSen(kolam.get(u) ?? 0), alokasi_overhead: fromSen(alokasi[i]), total_biaya: fromSen(total), nilai_pemicu: fromSen(drv.get(u)), rcc: Math.round((total / drv.get(u)) * 10000) / 10000 });
  });
  const tidakTerserap = unitPemicu.length ? 0 : overhead; // tanpa satu pun unit berpemicu
  const totalBeban = beban.reduce((s, b) => s + toSen(b.nilai), 0);
  return {
    dari, sampai, rcc, unitNama,
    tarifJasa: totalPemicuJasa > 0 ? jasaTerserap / totalPemicuJasa : 0,
    akun: { langsung, jasa, sumber },
    ringkas: {
      total_beban_buku: fromSen(totalBeban),
      hpp_buku: fromSen(hppBuku),
      jasa_buku: fromSen(jasaBuku),
      jasa_terserap: fromSen(jasaTerserap),
      kolam_terserap: fromSen(terserap),
      tidak_terserap: fromSen(tidakTerserap),
      overhead_dialokasikan: fromSen(unitPemicu.length ? overhead : 0),
      dasar_alokasi: pakaiPend ? 'PENDAPATAN' : 'NILAI_PEMICU',
      // Total beban = HPP + jasa terserap + kolam terserap + tidak terserap (diuji).
      cocok: hppBuku + jasaTerserap + terserap + tidakTerserap === totalBeban,
      unit,
      kolam_tanpa_pemicu: kolamTanpaPemicu,
      tarif_jasa_per_rupiah: totalPemicuJasa > 0 ? Math.round((jasaTerserap / totalPemicuJasa) * 10000) / 10000 : null,
    },
  };
}

/** HPP stok (sen) per kunjungan: obat resep & BMHP. kunjunganSql = subquery id kunjungan. */
async function hppPerKunjungan(kunjunganSql, params) {
  const [obat, bmhp] = await Promise.all([
    query(
      `SELECT r.kunjungan_id, SUM(-m.qty * COALESCE(s.harga_beli, b.harga_beli)) AS biaya
         FROM stok_mutasi m JOIN resep_item ri ON ri.id = m.ref_id JOIN resep r ON r.id = ri.resep_id JOIN barang b ON b.id = m.barang_id
         LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
        WHERE m.ref_tipe = 'RESEP_ITEM' AND m.jenis IN ('KELUAR','RETUR') AND r.kunjungan_id IN (${kunjunganSql})
        GROUP BY r.kunjungan_id`,
      params,
    ),
    query(
      `SELECT bp.kunjungan_id, SUM(-m.qty * COALESCE(NULLIF(s.harga_beli, 0), b.harga_beli, 0)) AS biaya
         FROM stok_mutasi m JOIN bmhp_pemakaian bp ON bp.id = m.ref_id JOIN barang b ON b.id = m.barang_id
         LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
        WHERE ((m.ref_tipe = 'BMHP' AND m.jenis = 'KELUAR') OR (m.ref_tipe = 'BMHP_RETUR' AND m.jenis = 'RETUR')) AND bp.kunjungan_id IN (${kunjunganSql})
        GROUP BY bp.kunjungan_id`,
      params,
    ),
  ]);
  return { obat: new Map(obat.map((r) => [r.kunjungan_id, toSen(r.biaya)])), bmhp: new Map(bmhp.map((r) => [r.kunjungan_id, toSen(r.biaya)])) };
}

const KATEGORI_ITEM = { KAMAR: 'kamar', TINDAKAN: 'tindakan', LAB: 'penunjang', RADIOLOGI: 'penunjang', ADMINISTRASI: 'administrasi', LAINNYA: 'administrasi' };

/**
 * Biaya per episode untuk kunjungan yang memenuhi filter (subquery id) dengan tarif biaya T.
 * @returns {Promise<Map<number, object>>}
 */
async function biayaEpisode(T, kunjunganSql, params) {
  const [items, jasa, hpp] = await Promise.all([
    query(
      `SELECT tg.kunjungan_id, COALESCE(ti.unit_id, k.unit_id) AS unit_id, ti.sumber, SUM(ti.subtotal) AS nilai, SUM(IF(ti.sumber = 'KAMAR', ti.qty, 0)) AS hari
         FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id JOIN kunjungan k ON k.id = tg.kunjungan_id
        WHERE ti.deleted_at IS NULL AND tg.status <> 'BATAL' AND ti.sumber <> 'OBAT' AND tg.kunjungan_id IN (${kunjunganSql})
        GROUP BY tg.kunjungan_id, COALESCE(ti.unit_id, k.unit_id), ti.sumber`,
      params,
    ),
    query(
      `SELECT t.kunjungan_id, SUM(t.qty * COALESCE(${JASA_TARIF}, 0)) AS nilai
         FROM tindakan t JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.deleted_at IS NULL AND t.kunjungan_id IN (${kunjunganSql}) GROUP BY t.kunjungan_id`,
      params,
    ),
    hppPerKunjungan(kunjunganSql, params),
  ]);
  const out = new Map();
  const ep = (id) => {
    if (!out.has(id)) out.set(id, { obat: 0, bmhp: 0, jasa: 0, tindakan: 0, penunjang: 0, kamar: 0, administrasi: 0, hari_rawat: 0, tanpa_rcc: 0 });
    return out.get(id);
  };
  for (const it of items) {
    const e = ep(it.kunjungan_id);
    const r = T.rcc.get(it.unit_id);
    const nilai = toSen(it.nilai);
    if (r == null) e.tanpa_rcc += nilai;
    else e[KATEGORI_ITEM[it.sumber] ?? 'administrasi'] += Math.round(nilai * r);
    e.hari_rawat += Number(it.hari);
  }
  for (const j of jasa) ep(j.kunjungan_id).jasa += Math.round(toSen(j.nilai) * T.tarifJasa);
  for (const [id, s] of hpp.obat) ep(id).obat += s;
  for (const [id, s] of hpp.bmhp) ep(id).bmhp += s;
  return out;
}

const KOMPONEN = ['obat', 'bmhp', 'jasa', 'tindakan', 'penunjang', 'kamar', 'administrasi'];

/** Filter episode → { sql (subquery id), params }. */
export function filterEpisode({ dari, sampai, jenis, penjaminJenis, unitId, dokterId }) {
  const where = ["k.status = 'SELESAI'", WAKTU('k.waktu_selesai')];
  const params = [dari, sampai];
  if (jenis) {
    where.push('k.jenis = ?');
    params.push(jenis);
  }
  if (penjaminJenis) {
    where.push('k.penjamin_id IN (SELECT id FROM penjamin WHERE jenis = ?)');
    params.push(penjaminJenis);
  }
  if (unitId) {
    where.push('k.unit_id = ?');
    params.push(unitId);
  }
  if (dokterId) {
    where.push('k.dokter_id = ?');
    params.push(dokterId);
  }
  return { where: where.join(' AND '), params };
}

/**
 * Hitung episode + ringkasan.
 * @returns {Promise<{ episode:any[], tarif:any }>}
 */
export async function hitungEpisode(filter, T) {
  const f = filterEpisode(filter);
  const sub = `SELECT k.id FROM kunjungan k WHERE ${f.where}`;
  const [eps, biaya] = await Promise.all([
    query(
      `SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, DATE(k.waktu_selesai) AS tanggal_pulang, k.unit_id, u.nama AS unit_nama,
              k.dokter_id, CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang) AS dpjp_nama, k.penjamin_id, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
              p.is_rahasia, tg.total AS tagihan_total, tg.diskon AS tagihan_diskon,
              kl.kode_grup, kl.deskripsi_grup, kl.severity, kl.tarif_klaim, kl.status AS klaim_status, kl.koding
         FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN penjamin pj ON pj.id = k.penjamin_id JOIN pasien p ON p.id = k.pasien_id
         LEFT JOIN nakes n ON n.id = k.dokter_id
         LEFT JOIN tagihan tg ON tg.kunjungan_id = k.id AND tg.status <> 'BATAL'
         LEFT JOIN klaim kl ON kl.kunjungan_id = k.id
        WHERE ${f.where} ORDER BY k.waktu_selesai DESC, k.id DESC LIMIT 20000`,
      f.params,
    ),
    biayaEpisode(T, sub, f.params),
  ]);
  return eps.map((e) => {
    const b = biaya.get(e.kunjungan_id) ?? { obat: 0, bmhp: 0, jasa: 0, tindakan: 0, penunjang: 0, kamar: 0, administrasi: 0, hari_rawat: 0, tanpa_rcc: 0 };
    const total = KOMPONEN.reduce((s, k) => s + b[k], 0);
    const tarifRs = e.tagihan_total == null ? 0 : toSen(e.tagihan_total) - toSen(e.tagihan_diskon);
    const klaim = e.tarif_klaim == null ? null : toSen(e.tarif_klaim);
    const acuan = klaim ?? tarifRs;
    let koding = e.koding;
    if (typeof koding === 'string') {
      try {
        koding = JSON.parse(koding);
      } catch {
        koding = null;
      }
    }
    return {
      kunjungan_id: e.kunjungan_id, no_registrasi: e.is_rahasia ? `${String(e.no_registrasi).slice(0, 3)}•••` : e.no_registrasi, rahasia: Boolean(e.is_rahasia),
      jenis: e.jenis, tanggal_pulang: e.tanggal_pulang, unit_id: e.unit_id, unit_nama: e.unit_nama, dokter_id: e.dokter_id, dpjp_nama: e.dpjp_nama || null,
      penjamin_id: e.penjamin_id, penjamin_nama: e.penjamin_nama, penjamin_jenis: e.penjamin_jenis,
      kode_grup: e.kode_grup, deskripsi_grup: e.deskripsi_grup, severity: e.severity, klaim_status: e.klaim_status,
      koding_lengkap: Boolean(koding && Array.isArray(koding.diagnosa) && koding.diagnosa.length),
      hari_rawat: b.hari_rawat,
      biaya: Object.fromEntries(KOMPONEN.map((k) => [k, fromSen(b[k])])),
      biaya_total: fromSen(total), _total: total,
      tagihan_tanpa_tarif_biaya: fromSen(b.tanpa_rcc),
      tarif_rs: fromSen(tarifRs), _rs: tarifRs,
      tarif_klaim: klaim == null ? null : fromSen(klaim), _klaim: klaim,
      pendapatan_acuan: fromSen(acuan), _acuan: acuan,
      margin: fromSen(acuan - total),
      margin_persen: acuan ? Math.round(((acuan - total) / acuan) * 10000) / 100 : null,
      rasio_biaya_tarif: acuan ? Math.round((total / acuan) * 1000) / 1000 : null,
    };
  });
}

/** Agregasi episode per dimensi (jenis/grup/dpjp/penjamin/unit/cmg). */
export function agregat(episode, per) {
  const kunci = {
    jenis: (e) => [e.jenis, e.jenis === 'RJ' ? 'Rawat Jalan' : e.jenis === 'RI' ? 'Rawat Inap' : 'Gawat Darurat'],
    grup: (e) => [e.kode_grup ?? '-', e.kode_grup ? `${e.kode_grup}${e.deskripsi_grup ? ` — ${e.deskripsi_grup}` : ''}` : '(belum di-grouping)'],
    cmg: (e) => [e.kode_grup ? e.kode_grup.charAt(0) : '-', e.kode_grup ? `CMG ${e.kode_grup.charAt(0)}` : '(belum di-grouping)'],
    dpjp: (e) => [e.dokter_id ?? 0, e.dpjp_nama ?? '(tanpa DPJP)'],
    penjamin: (e) => [e.penjamin_id, `${e.penjamin_nama} (${e.penjamin_jenis})`],
    unit: (e) => [e.unit_id, e.unit_nama],
  }[per];
  const m = new Map();
  for (const e of episode) {
    const [id, label] = kunci(e);
    const g = m.get(id) ?? { kunci: id, label, n: 0, biaya: 0, rs: 0, klaim: 0, n_klaim: 0, acuan: 0, rugi: 0, hari: 0, komponen: Object.fromEntries(KOMPONEN.map((k) => [k, 0])) };
    g.n += 1;
    g.biaya += e._total;
    g.rs += e._rs;
    g.acuan += e._acuan;
    g.hari += e.hari_rawat;
    if (e._klaim != null) {
      g.klaim += e._klaim;
      g.n_klaim += 1;
    }
    if (e._acuan < e._total) g.rugi += 1;
    for (const k of KOMPONEN) g.komponen[k] += toSen(e.biaya[k]);
    m.set(id, g);
  }
  return [...m.values()]
    .map((g) => ({
      kunci: g.kunci, label: g.label, n: g.n, hari_rawat: g.hari,
      biaya_total: fromSen(g.biaya), biaya_rata: fromSen(Math.round(g.biaya / g.n)),
      tarif_rs: fromSen(g.rs), tarif_klaim: g.n_klaim ? fromSen(g.klaim) : null, n_klaim: g.n_klaim,
      pendapatan_acuan: fromSen(g.acuan), margin: fromSen(g.acuan - g.biaya), margin_persen: g.acuan ? Math.round(((g.acuan - g.biaya) / g.acuan) * 10000) / 100 : null,
      n_rugi: g.rugi, komponen: Object.fromEntries(KOMPONEN.map((k) => [k, fromSen(g.komponen[k])])),
    }))
    .sort((a, b) => b.n - a.n || String(a.label).localeCompare(String(b.label)));
}

/** Analitik kesiapan iDRG: cakupan grouping & koding, sebaran rasio biaya/tarif, CMG rugi. */
export function kesiapanIdrg(episode) {
  const ri = episode.filter((e) => e.penjamin_jenis === 'BPJS');
  const n = ri.length;
  const grouped = ri.filter((e) => e._klaim != null);
  const ember = [
    ['< 0,8', (r) => r < 0.8], ['0,8–1,0', (r) => r >= 0.8 && r <= 1], ['1,0–1,2', (r) => r > 1 && r <= 1.2], ['> 1,2', (r) => r > 1.2],
  ].map(([label, fn]) => ({ label, n: grouped.filter((e) => e.rasio_biaya_tarif != null && fn(e.rasio_biaya_tarif)).length }));
  return {
    episode_jkn: n,
    sudah_grouping: grouped.length,
    persen_grouping: n ? Math.round((grouped.length / n) * 10000) / 100 : null,
    koding_lengkap: ri.filter((e) => e.koding_lengkap).length,
    persen_koding: n ? Math.round((ri.filter((e) => e.koding_lengkap).length / n) * 10000) / 100 : null,
    terbiaya: ri.filter((e) => e._total > 0).length,
    persen_terbiaya: n ? Math.round((ri.filter((e) => e._total > 0).length / n) * 10000) / 100 : null,
    rasio_biaya_tarif: ember,
    cmg_rugi: agregat(grouped, 'cmg').filter((g) => g.margin < 0).sort((a, b) => a.margin - b.margin).slice(0, 10),
    grup_rugi: agregat(grouped, 'grup').filter((g) => g.margin < 0).sort((a, b) => a.margin - b.margin).slice(0, 15),
  };
}

export const bersihkan = (e) => {
  const { _total, _rs, _klaim, _acuan, ...r } = e;
  void _total, void _rs, void _klaim, void _acuan;
  return r;
};

/** Rincian biaya SATU episode (item tagihan × RCC, HPP obat/BMHP per barang, jasa per tindakan). */
export async function rincianEpisode(kunjunganId, T) {
  const [items, obat, bmhp, jasa] = await Promise.all([
    query(
      `SELECT ti.id, ti.sumber, ti.deskripsi, COALESCE(ti.unit_id, k.unit_id) AS unit_id, ti.qty, ti.harga, ti.subtotal, DATE(ti.waktu) AS tanggal
         FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id JOIN kunjungan k ON k.id = tg.kunjungan_id
        WHERE tg.kunjungan_id = ? AND tg.status <> 'BATAL' AND ti.deleted_at IS NULL AND ti.sumber <> 'OBAT' ORDER BY ti.waktu, ti.id`,
      [kunjunganId],
    ),
    query(
      `SELECT b.nama, SUM(-m.qty) AS qty, SUM(-m.qty * COALESCE(s.harga_beli, b.harga_beli)) AS biaya
         FROM stok_mutasi m JOIN resep_item ri ON ri.id = m.ref_id JOIN resep r ON r.id = ri.resep_id JOIN barang b ON b.id = m.barang_id
         LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
        WHERE m.ref_tipe = 'RESEP_ITEM' AND m.jenis IN ('KELUAR','RETUR') AND r.kunjungan_id = ? GROUP BY b.id, b.nama ORDER BY biaya DESC`,
      [kunjunganId],
    ),
    query(
      `SELECT b.nama, SUM(-m.qty) AS qty, SUM(-m.qty * COALESCE(NULLIF(s.harga_beli, 0), b.harga_beli, 0)) AS biaya
         FROM stok_mutasi m JOIN bmhp_pemakaian bp ON bp.id = m.ref_id JOIN barang b ON b.id = m.barang_id
         LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
        WHERE ((m.ref_tipe = 'BMHP' AND m.jenis = 'KELUAR') OR (m.ref_tipe = 'BMHP_RETUR' AND m.jenis = 'RETUR')) AND bp.kunjungan_id = ?
        GROUP BY b.id, b.nama ORDER BY biaya DESC`,
      [kunjunganId],
    ),
    query(
      `SELECT l.nama, t.qty, COALESCE(${JASA_TARIF}, 0) AS jasa_tarif FROM tindakan t JOIN kunjungan k ON k.id = t.kunjungan_id JOIN layanan l ON l.id = t.layanan_id
        WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu`,
      [kunjunganId],
    ),
  ]);
  return {
    item: items.map((i) => {
      const r = T.rcc.get(i.unit_id);
      return { sumber: i.sumber, deskripsi: i.deskripsi, tanggal: i.tanggal, unit_nama: T.unitNama.get(i.unit_id) ?? null, qty: Number(i.qty), subtotal: Number(i.subtotal), rcc: r == null ? null : Math.round(r * 10000) / 10000, biaya: r == null ? null : fromSen(Math.round(toSen(i.subtotal) * r)) };
    }),
    obat: obat.map((o) => ({ nama: o.nama, qty: Number(o.qty), biaya: fromSen(toSen(o.biaya)) })).filter((o) => o.qty || o.biaya),
    bmhp: bmhp.map((o) => ({ nama: o.nama, qty: Number(o.qty), biaya: fromSen(toSen(o.biaya)) })).filter((o) => o.qty || o.biaya),
    jasa: jasa.map((j) => ({ layanan: j.nama, qty: Number(j.qty), komponen_jasa_tarif: Number(j.jasa_tarif), biaya: fromSen(Math.round(toSen(Number(j.qty) * Number(j.jasa_tarif)) * T.tarifJasa)) })),
  };
}

/** HPP stok periode (sen) — rekonsiliasi dengan akun HPP buku besar. */
export async function hppStokPeriode(dari, sampai) {
  const [r] = await query(
    `SELECT
       (SELECT COALESCE(SUM(-m.qty * COALESCE(s.harga_beli, b.harga_beli)), 0) FROM stok_mutasi m JOIN barang b ON b.id = m.barang_id
          LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
         WHERE m.ref_tipe = 'RESEP_ITEM' AND m.jenis IN ('KELUAR','RETUR') AND ${WAKTU('m.created_at')}) AS obat,
       (SELECT COALESCE(SUM(-m.qty * COALESCE(NULLIF(s.harga_beli, 0), b.harga_beli, 0)), 0) FROM stok_mutasi m JOIN barang b ON b.id = m.barang_id
          LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
         WHERE ((m.ref_tipe = 'BMHP' AND m.jenis = 'KELUAR') OR (m.ref_tipe = 'BMHP_RETUR' AND m.jenis = 'RETUR')) AND ${WAKTU('m.created_at')}) AS bmhp`,
    [dari, sampai, dari, sampai],
  );
  return { obat: toSen(r.obat), bmhp: toSen(r.bmhp) };
}
