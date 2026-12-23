/**
 * MONITORING BIAYA JKN BERJALAN (RJ / IGD / RI) + PERINGATAN AMBANG.
 *
 * Biaya berjalan = total tagihan kunjungan + biaya kamar yang sudah berjalan tetapi belum ditagihkan
 * (rawat-inap.chargeRoom baru menulis item KAMAR saat pindah/pulang). Pembanding = estimasi tarif
 * INA-CBG: hasil grouper klaim (bila sudah grouping) atau plafon yang diatur RS (plafon_jkn).
 *
 * Aturan kelas (dicek Nov 2026):
 *  - Tarif INA-CBG rawat jalan TIDAK berkelas → RJ/IGD memakai plafon tanpa kelas, tanpa selisih kelas.
 *  - Rawat inap dibayar sesuai HAK kelas peserta (Perpres 82/2018 Ps. 51 jo. Perpres 59/2024; masa
 *    transisi KRIS: BPJS membayar sesuai tarif kelas yang menjadi hak peserta, Ps. 103B ayat 3).
 *    Hak kelas: kunjungan.kelas_hak_id → fallback SEP (klsRawatHak). Bed di atas hak = naik kelas
 *    (perlu persetujuan) atau titip kelas karena kamar hak penuh (tanpa selisih).
 *  - Selisih naik kelas (Permenkes 3/2023 Ps. 48): kelas 2→1 = tarif kelas 1 − kelas 2; di atas kelas 1
 *    paling banyak 75% tarif kelas 1 (+ selisih 2→1 bila hak kelas 2). Tidak untuk PBI / kelas 3.
 *
 * Ambang 75/90/100% hanya INFORMASI KENDALI BIAYA RS: tidak ada plafon per pasien dalam JKN, RS dilarang
 * menarik biaya dari peserta (Perpres 82/2018 Ps. 68) dan layanan yang dibutuhkan secara medis tidak
 * boleh ditunda/ditolak karena biaya. Penerima: DPJP (≥75%), + MPP & kepala ruang (≥90%).
 */
import { query, queryOne } from '../../db/pool.js';
import { onEvent } from '../../core/events.js';
import { emitTo } from '../../realtime/socket.js';
import { AMBANG_JKN, levelBiaya } from '../kontrak/kontrak.calc.js';
import { BATAS_PCT_VIP, LABEL_KELAS, hitungSelisihRi, tarifPerKelas } from '../klaim-elektronik/naik-kelas.js';
import { kirimNotifStaf, labelPasien } from '../notif-staf/notif-staf.service.js';
import { formatRupiah } from '../../core/standar/uang.js';

const rp = (n) => Math.round(Number(n ?? 0));

/** Kolom monitoring per kunjungan JKN (dipakai daftar & detail). */
export const SELECT_MONITOR_JKN = `
  SELECT k.id AS kunjungan_id, k.no_registrasi, k.jenis, k.kelas_id, k.kelas_hak_id, k.status, k.waktu_daftar, k.no_sep, k.unit_id, k.dokter_id,
         p.no_rm, p.nama AS pasien_nama, p.is_rahasia, u.nama AS unit_nama,
         kl.nama AS kelas_nama, kl.kode AS kelas_kode, kl.kode_bpjs AS kelas_bpjs, kh.nama AS kelas_hak_nama, kh.kode_bpjs AS hak_bpjs,
         t.id AS tagihan_id, t.status AS tagihan_status, COALESCE(t.total, 0) AS tagihan_total,
         IF(k.jenis = 'RI' AND (t.id IS NULL OR t.status = 'TERBUKA'),
            (SELECT COALESCE(SUM(GREATEST(0, GREATEST(DATEDIFF(COALESCE(kb.keluar_at, NOW()), kb.masuk_at), 0) * kb.tarif_harian
                    - COALESCE((SELECT ti.subtotal FROM tagihan_item ti WHERE ti.ref_tipe = 'kunjungan_bed' AND ti.ref_id = kb.id AND ti.deleted_at IS NULL), 0))), 0)
               FROM kunjungan_bed kb WHERE kb.kunjungan_id = k.id), 0) AS kamar_berjalan,
         kj.status AS klaim_status, kj.tarif_klaim, kj.naik_kelas, kj.naik_kelas_pct, kj.naik_kelas_payor, kj.selisih_naik_kelas, kj.selisih_sumber,
         COALESCE(kj.tarif_klaim,
           (SELECT pf.plafon FROM plafon_jkn pf
             WHERE pf.jenis = k.jenis AND (pf.kelas_id IS NULL OR (k.jenis = 'RI' AND pf.kelas_id = COALESCE(k.kelas_hak_id, k.kelas_id)))
             ORDER BY pf.kelas_id IS NULL LIMIT 1)) AS estimasi,
         IF(kj.tarif_klaim IS NULL, 'PLAFON', 'GROUPER') AS sumber_estimasi
    FROM kunjungan k
    JOIN penjamin pj ON pj.id = k.penjamin_id AND pj.jenis = 'BPJS'
    JOIN pasien p ON p.id = k.pasien_id
    JOIN unit u ON u.id = k.unit_id
    LEFT JOIN kelas kl ON kl.id = k.kelas_id
    LEFT JOIN kelas kh ON kh.id = k.kelas_hak_id
    LEFT JOIN tagihan t ON t.kunjungan_id = k.id
    LEFT JOIN klaim kj ON kj.kunjungan_id = k.id`;

/** Peringkat kelas (makin besar makin tinggi): kode BPJS 3/2/1, VIP, VVIP. */
const PERINGKAT_HAK = { 3: 1, 2: 2, 1: 3 };
const KE_EKLAIM = { 1: 'kelas_1', 2: 'kelas_2', 3: 'kelas_3' };
export function peringkatBed(kode, kodeBpjs) {
  if (String(kode ?? '').toUpperCase() === 'VVIP') return 5;
  if (String(kode ?? '').toUpperCase() === 'VIP') return 4;
  return PERINGKAT_HAK[String(kodeBpjs ?? '')] ?? null;
}
const kelasEklaimBed = (kode, kodeBpjs) => {
  const pr = peringkatBed(kode, kodeBpjs);
  return pr === 5 ? 'vvip' : pr === 4 ? 'vip' : KE_EKLAIM[String(kodeBpjs ?? '')] ?? null;
};

/** Hak kelas dari payload SEP tersimpan (klsRawat.klsRawatHak). */
export function hakDariSep(payload) {
  const p = typeof payload === 'string' ? JSON.parse(payload) : payload;
  const h = String(p?.klsRawat?.klsRawatHak ?? '');
  return /^[123]$/.test(h) ? h : null;
}

/**
 * Rakit status monitoring dari baris SELECT_MONITOR_JKN (fungsi murni — diuji tanpa DB).
 * @param {object} r baris query
 * @param {{ hakSep?: string|null, plafonKelas?: Record<string, number>, tarifGrouper?: Record<string, number>|null, estimasiHakSep?: number|null }} [x]
 */
export function rakitStatusJkn(r, x = {}) {
  const ri = r.jenis === 'RI';
  const hak = (/^[123]$/.test(String(r.hak_bpjs ?? '')) ? String(r.hak_bpjs) : null) ?? x.hakSep ?? null;
  const hakSumber = r.hak_bpjs ? 'KUNJUNGAN' : x.hakSep ? 'SEP' : null;
  const tagihanTotal = rp(r.tagihan_total);
  const kamarBerjalan = rp(r.kamar_berjalan);
  const biaya = tagihanTotal + kamarBerjalan;
  let estimasi = r.estimasi == null ? null : rp(r.estimasi);
  // Hak kelas hanya dari SEP → plafon RI dihitung ulang sesuai hak (bukan kelas bed).
  if (ri && r.sumber_estimasi === 'PLAFON' && !r.hak_bpjs && x.estimasiHakSep != null) estimasi = rp(x.estimasiHakSep);

  // Naik kelas: tercatat di klaim (persetujuan) atau terdeteksi dari kelas bed di atas hak.
  let naik = null;
  if (ri && hak) {
    const hkPr = PERINGKAT_HAK[hak];
    const bedPr = peringkatBed(r.kelas_kode, r.kelas_bpjs);
    const diAtasHak = bedPr != null && bedPr > hkPr;
    const kelasNaik = r.naik_kelas ?? (diAtasHak ? kelasEklaimBed(r.kelas_kode, r.kelas_bpjs) : null);
    if (kelasNaik) {
      const tercatat = Boolean(r.naik_kelas);
      const tarif = x.tarifGrouper ?? (x.plafonKelas?.['1'] ? { kelas_1: x.plafonKelas['1'], kelas_2: x.plafonKelas['2'] ?? null } : null);
      const pct = r.naik_kelas_pct == null ? BATAS_PCT_VIP : Number(r.naik_kelas_pct);
      const h = hitungSelisihRi({ hak, naik: kelasNaik, tarif, pct });
      const tersimpan = tercatat && r.selisih_naik_kelas != null && Number(r.selisih_naik_kelas) > 0;
      naik = {
        kelas: kelasNaik,
        label: LABEL_KELAS[kelasNaik] ?? kelasNaik,
        tercatat,
        boleh: h.boleh,
        alasan: h.alasan ?? null,
        payor: r.naik_kelas_payor ?? null,
        selisih: tersimpan ? rp(r.selisih_naik_kelas) : h.boleh ? h.selisih : null,
        sumber: tersimpan ? r.selisih_sumber ?? 'HITUNG' : h.selisih == null ? null : x.tarifGrouper ? 'GROUPER' : 'PERKIRAAN_PLAFON',
        rumus: tersimpan ? null : h.rumus,
      };
    }
  }
  // Pembanding level: INA-CBG hak kelas + selisih naik kelas yang menjadi bagian peserta (bila ada).
  const tambahan = naik?.tercatat && naik.boleh && naik.selisih ? naik.selisih : 0;
  const pembanding = estimasi == null ? null : estimasi + tambahan;
  const lv = levelBiaya(biaya, pembanding);
  const catatan = [];
  if (!ri) catatan.push('Tarif INA-CBG rawat jalan/IGD tidak berkelas — tidak ada selisih kelas.');
  if (ri && !hak) catatan.push('Hak kelas peserta belum diketahui — isi hak kelas di data penjamin kunjungan / terbitkan SEP.');
  if (naik && !naik.tercatat) {
    catatan.push(
      naik.boleh
        ? `Pasien menempati ${naik.label} di atas hak kelas ${hak}. Bila atas permintaan pasien: catat persetujuan naik kelas (Klaim → Naik kelas). Bila titip kelas karena kamar hak penuh: tidak ada selisih yang boleh ditagihkan.`
        : `Pasien menempati kelas di atas hak, tetapi tidak berhak naik kelas (${naik.alasan}) — selisih TIDAK boleh ditagihkan; anggap titip kelas.`,
    );
  }
  return {
    kunjungan_id: Number(r.kunjungan_id),
    no_registrasi: r.no_registrasi,
    jenis: r.jenis,
    status: r.status,
    waktu_daftar: r.waktu_daftar,
    no_sep: r.no_sep ?? null,
    no_rm: r.no_rm,
    pasien_nama: r.pasien_nama,
    unit_id: r.unit_id == null ? null : Number(r.unit_id),
    unit_nama: r.unit_nama,
    dokter_id: r.dokter_id == null ? null : Number(r.dokter_id),
    kelas_nama: r.kelas_nama ?? null,
    hak_kelas: hak,
    hak_kelas_nama: r.kelas_hak_nama ?? (hak ? `Kelas ${hak}` : null),
    hak_sumber: hakSumber,
    kelas_tarif: ri ? hak : null,
    tagihan_id: r.tagihan_id == null ? null : Number(r.tagihan_id),
    tagihan_status: r.tagihan_status ?? null,
    tagihan_total: tagihanTotal,
    kamar_berjalan: kamarBerjalan,
    biaya,
    estimasi,
    sumber_estimasi: r.sumber_estimasi,
    pembanding,
    klaim_status: r.klaim_status ?? null,
    naik_kelas: naik,
    catatan,
    ...lv,
  };
}

/** Plafon RI per kode kelas BPJS ('1' | '2' | '3') — dasar perkiraan selisih naik kelas sebelum grouping. */
async function plafonKelasRi() {
  const rows = await query("SELECT kl.kode_bpjs, pf.plafon FROM plafon_jkn pf JOIN kelas kl ON kl.id = pf.kelas_id WHERE pf.jenis = 'RI' AND kl.kode_bpjs IN ('1','2','3')");
  const out = {};
  for (const r of rows) if (out[r.kode_bpjs] == null) out[r.kode_bpjs] = rp(r.plafon);
  return out;
}

/** Status biaya JKN satu kunjungan (chip RME, kasir, MPP). null bila bukan pasien JKN. */
export async function statusBiayaJkn(kunjunganId) {
  const r = await queryOne(`${SELECT_MONITOR_JKN} WHERE k.id = ?`, [kunjunganId]);
  if (!r) return null;
  const ri = r.jenis === 'RI';
  let hakSep = null;
  let estimasiHakSep = null;
  if (ri && !r.hak_bpjs && r.no_sep) {
    const sep = await queryOne("SELECT payload FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ? ORDER BY id DESC LIMIT 1", [r.no_sep]);
    try {
      hakSep = sep ? hakDariSep(sep.payload) : null;
    } catch {
      hakSep = null;
    }
  }
  const plafonKelas = ri ? await plafonKelasRi() : {};
  if (hakSep && plafonKelas[hakSep] != null) estimasiHakSep = plafonKelas[hakSep];
  let tarifGrouper = null;
  if (ri && r.sumber_estimasi === 'GROUPER') {
    const g = await queryOne('SELECT hasil_grouper FROM klaim WHERE kunjungan_id = ?', [kunjunganId]);
    try {
      tarifGrouper = g?.hasil_grouper ? tarifPerKelas(g.hasil_grouper) : null;
    } catch {
      tarifGrouper = null;
    }
  }
  return rakitStatusJkn(r, { hakSep, plafonKelas, tarifGrouper, estimasiHakSep });
}

/** Daftar kunjungan JKN aktif beserta persentase biaya terhadap estimasi. */
export async function daftarMonitorJkn({ unit_id, jenis, level } = {}) {
  // Status aktif eksplisit (= NOT IN ('SELESAI','BATAL')) → idx_kunjungan_status terpakai.
  const where = ["k.status IN ('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')"];
  const params = [];
  if (unit_id) {
    where.push('k.unit_id = ?');
    params.push(Number(unit_id));
  }
  if (jenis && ['RJ', 'IGD', 'RI'].includes(String(jenis))) {
    where.push('k.jenis = ?');
    params.push(String(jenis));
  }
  const [baris, plafonKelas] = await Promise.all([
    query(`${SELECT_MONITOR_JKN} WHERE ${where.join(' AND ')} ORDER BY k.waktu_daftar DESC LIMIT 500`, params),
    plafonKelasRi(),
  ]);
  const rows = baris.map((r) => rakitStatusJkn(r, { plafonKelas }));
  const filtered = level ? rows.filter((r) => r.level === level) : rows;
  // Urutkan yang paling berisiko di atas.
  filtered.sort((a, b) => (b.persen ?? -1) - (a.persen ?? -1));
  return {
    rows: filtered,
    ringkasan: {
      total: rows.length,
      melewati: rows.filter((r) => r.level === 'MELEWATI').length,
      waspada: rows.filter((r) => r.level === 'WASPADA').length,
    },
  };
}

// =============================================================================
// PERINGATAN AMBANG (notifikasi staf, sekali per ambang per kunjungan — dedup kunci notif_staf)
// =============================================================================

/** Kepala ruang (peran KEPALA_UNIT) unit tsb; tanpa pembatasan unit bila tidak ada yang eksplisit. */
async function kepalaRuang(unitId) {
  if (!unitId) return [];
  const rows = await query(
    `SELECT u.id, u.unit_ids FROM pengguna u JOIN peran r ON r.id = u.peran_id
      WHERE r.kode = 'KEPALA_UNIT' AND u.aktif = 1 AND u.deleted_at IS NULL LIMIT 200`,
  );
  const daftar = (v) => {
    try {
      const x = typeof v === 'string' ? JSON.parse(v) : v;
      return Array.isArray(x) ? x.map(Number) : null;
    } catch {
      return null;
    }
  };
  const eksplisit = rows.filter((r) => daftar(r.unit_ids)?.includes(Number(unitId)));
  return (eksplisit.length ? eksplisit : rows.filter((r) => daftar(r.unit_ids) === null)).map((r) => Number(r.id));
}

/**
 * Evaluasi ambang satu kunjungan; kirim notifikasi bila ambang baru terlampaui.
 * @returns {Promise<{ ambang: number|null, terkirim: number }>}
 */
export async function evaluasiAmbangJkn(kunjunganId) {
  const s = await statusBiayaJkn(kunjunganId);
  if (!s || s.ambang == null || !['TERDAFTAR', 'MENUNGGU', 'TRIASE', 'DILAYANI'].includes(s.status)) return { ambang: null, terkirim: 0 };
  const k = await queryOne('SELECT p.nama AS pasien_nama, p.no_rm, p.is_rahasia FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?', [kunjunganId]);
  const a = s.ambang;
  const lanjut = a >= AMBANG_JKN[1];
  const penggunaIds = lanjut && s.jenis !== 'RJ' ? await kepalaRuang(s.unit_id) : [];
  const terkirim = await kirimNotifStaf({
    jenis: 'BIAYA_JKN',
    tingkat: a >= AMBANG_JKN[1] ? 'PENTING' : 'INFO',
    judul: a >= 100 ? `Biaya JKN melewati estimasi INA-CBG (${s.persen}%)` : `Biaya JKN mencapai ${a}% estimasi INA-CBG`,
    pesan:
      `${labelPasien(k)} · ${s.no_registrasi} · biaya ${formatRupiah(s.biaya)} dari estimasi ${formatRupiah(s.pembanding ?? s.estimasi)}` +
      `${s.sumber_estimasi === 'GROUPER' ? ' (hasil grouper)' : ' (plafon RS)'}. Info kendali biaya RS — layanan yang dibutuhkan secara medis tetap diberikan dan TIDAK ditagihkan ke pasien.`,
    tautan: `/kunjungan/${kunjunganId}`,
    nakesIds: s.dokter_id ? [s.dokter_id] : [],
    izin: lanjut && s.jenis === 'RI' ? ['mpp.tulis'] : [],
    penggunaIds,
    entitas: 'kunjungan',
    entitasId: kunjunganId,
    kunci: `biaya-jkn:${kunjunganId}:${a}`,
  });
  if (terkirim > 0) emitTo(`kunjungan:${kunjunganId}`, 'jkn:ambang', { kunjungan_id: kunjunganId, ambang: a, persen: s.persen, biaya: s.biaya, estimasi: s.pembanding ?? s.estimasi });
  return { ambang: a, terkirim };
}

const JEDA_MS = 2_000;
const tertunda = new Map();
let terpasang = false;

/** Pasang pendengar: item tagihan berubah → evaluasi ambang (di-debounce per kunjungan). */
export function pasangMonitorJkn() {
  if (terpasang) return;
  terpasang = true;
  onEvent('tagihan.item', ({ kunjunganId }) => {
    if (!kunjunganId) return;
    clearTimeout(tertunda.get(kunjunganId));
    const t = setTimeout(() => {
      tertunda.delete(kunjunganId);
      evaluasiAmbangJkn(kunjunganId).catch((err) => console.error('[jkn-monitor] evaluasi ambang gagal:', err.message));
    }, JEDA_MS);
    t.unref?.();
    tertunda.set(kunjunganId, t);
  });
  // Status klaim JKN berubah → layar kasir memuat ulang ("Piutang JKN — klaim: <status>").
  onEvent('klaim.status', ({ kunjunganId, status }) => {
    emitTo('kasir:all', 'tagihan:update', { kunjungan_id: kunjunganId ?? null, klaim_status: status });
  });
}
