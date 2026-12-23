/**
 * DASHBOARD DIREKSI (BI) — data mart harian + perhitungan KPI. Backlog P2-11 (ANALISIS-GAP-2026 §2.19).
 *
 * ALUR DATA
 *   tabel transaksi ──(hitungUlang: job berkala / tombol)──▶ bi_agregat_harian ──(SUM per periode)──▶ API
 *   - hitungUlang(dari, sampai) IDEMPOTEN: dalam satu transaksi menghapus rentang tanggal lalu menulis
 *     ulang semua metrik → dijalankan berapa kali pun hasilnya sama. Diserialkan di proses ini dan
 *     dikunci GET_LOCK (aman bila beberapa instance API berjalan).
 *   - Indikator rawat inap memakai RUMUS & FUNGSI YANG SAMA dengan RL SIRS 6.3
 *     (pelaporan/rl.service.js: indikatorRuang, hariPerawatanSegmen, MENINGGAL, MATI48, UNIT_TERAKHIR),
 *     sehingga BOR/ALOS/TOI/BTO/NDR/GDR dashboard = RL 3.1 untuk periode yang sama.
 *   - Piutang (umur) & kepatuhan regulasi dibaca langsung (titik waktu, query kecil berindeks).
 *
 * Catatan: RI_TT (jumlah TT) disimpan sebagai potret saat dihitung; menghitung ulang hari lampau
 * memakai jumlah TT saat ini (sama dengan RL yang juga memakai TT aktif saat laporan disusun).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { formatDate } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { indikatorRuang, hariPerawatanSegmen, MENINGGAL, MATI48, UNIT_TERAKHIR } from '../pelaporan/rl.service.js';

export const DIMENSI = ['RS', 'UNIT', 'PENJAMIN', 'DPJP', 'GRUP'];
export const MAKS_HARI_PERIODE = 366;
export const MAKS_HARI_HITUNG = 400;

const n = (v) => Number(v ?? 0);
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

// ---- Tanggal (string YYYY-MM-DD, aritmetika UTC agar bebas zona waktu) ---------------------
export const tambahHari = (s, d) => new Date(Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
export const selisihHari = (a, b) => Math.round((Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86_400_000);
export function daftarHari(dari, sampai) {
  const out = [];
  for (let d = dari; d <= sampai; d = tambahHari(d, 1)) out.push(d);
  return out;
}

// =============================================================================
// HITUNG ULANG (job idempoten)
// =============================================================================
/** Baris metrik: [tanggal, metrik, dimensi, dimensi_id, dimensi_kode, n, nilai]. */
function push(out, tanggal, metrik, dimensi, id, kode, jumlah, nilai = 0) {
  if (!n(jumlah) && !n(nilai)) return;
  out.push([String(tanggal).slice(0, 10), metrik, dimensi, Number(id ?? 0) || 0, kode ?? '', n(jumlah), Math.round(n(nilai) * 100) / 100]);
}

const RANGE = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;

/** Kunjungan per jenis & dimensi + pasien baru (tanggal daftar). */
async function metrikKunjungan(conn, dari, sampai, out) {
  const rows = await query(
    `SELECT DATE(k.waktu_daftar) AS tgl, k.jenis, k.unit_id, k.penjamin_id, COALESCE(k.dokter_id, 0) AS dokter_id,
            COUNT(*) AS jml, SUM(k.is_pasien_baru = 1) AS baru
       FROM kunjungan k
      WHERE k.status <> 'BATAL' AND ${RANGE('k.waktu_daftar')}
      GROUP BY tgl, k.jenis, k.unit_id, k.penjamin_id, dokter_id`,
    [dari, sampai],
    conn,
  );
  const acc = new Map();
  const tambah = (key, v) => acc.set(key, (acc.get(key) ?? 0) + v);
  for (const r of rows) {
    const m = `KUNJUNGAN_${r.jenis}`;
    tambah(`${r.tgl}|${m}|RS|0`, n(r.jml));
    tambah(`${r.tgl}|${m}|UNIT|${r.unit_id}`, n(r.jml));
    tambah(`${r.tgl}|${m}|PENJAMIN|${r.penjamin_id}`, n(r.jml));
    tambah(`${r.tgl}|${m}|DPJP|${r.dokter_id}`, n(r.jml));
    tambah(`${r.tgl}|PASIEN_BARU|RS|0`, n(r.baru));
  }
  for (const [key, v] of acc) {
    const [tgl, m, dim, id] = key.split('|');
    push(out, tgl, m, dim, id, '', v);
  }
}

/** Pasien keluar rawat inap (D, LD, mati, mati ≥ 48 jam) — rumus RL 3.1/3.2, ruang = ruang terakhir dirawat. */
async function metrikKeluarRI(conn, dari, sampai, out) {
  const rows = await query(
    `SELECT DATE(x.waktu_selesai) AS tgl, x.unit_id, x.penjamin_id, x.dokter_id,
            COUNT(*) AS d, SUM(x.ld) AS ld, SUM(x.mati) AS mati, SUM(x.mati48) AS mati48
       FROM (SELECT k.waktu_selesai, ${UNIT_TERAKHIR} AS unit_id, k.penjamin_id, COALESCE(k.dokter_id, 0) AS dokter_id,
                    ${MENINGGAL} AS mati, ${MATI48} AS mati48,
                    GREATEST(1, DATEDIFF(DATE(k.waktu_selesai), DATE(COALESCE(k.waktu_mulai, k.waktu_daftar)))) AS ld
               FROM kunjungan k
              WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND ${RANGE('k.waktu_selesai')}) x
      GROUP BY tgl, x.unit_id, x.penjamin_id, x.dokter_id`,
    [dari, sampai],
    conn,
  );
  const acc = new Map();
  for (const r of rows) {
    for (const [dim, id] of [['RS', 0], ['UNIT', r.unit_id], ['PENJAMIN', r.penjamin_id], ['DPJP', r.dokter_id]]) {
      const key = `${r.tgl}|${dim}|${id}`;
      const a = acc.get(key) ?? { d: 0, ld: 0, mati: 0, mati48: 0 };
      a.d += n(r.d);
      a.ld += n(r.ld);
      a.mati += n(r.mati);
      a.mati48 += n(r.mati48);
      acc.set(key, a);
    }
  }
  for (const [key, a] of acc) {
    const [tgl, dim, id] = key.split('|');
    push(out, tgl, 'RI_KELUAR', dim, id, '', a.d, a.ld);
    push(out, tgl, 'RI_MATI', dim, id, '', a.mati);
    push(out, tgl, 'RI_MATI48', dim, id, '', a.mati48);
  }
}

/**
 * Hari perawatan per hari per ruang (sensus harian) memakai hariPerawatanSegmen RL dengan periode
 * satu hari → jumlah per hari dalam sebulan SAMA dengan HP RL 3.2 bulan itu. Ditambah potret TT aktif.
 */
async function metrikHariPerawatan(conn, dari, sampai, hariIni, out) {
  const akhir = sampai < hariIni ? sampai : hariIni; // hari yang belum terjadi tidak dihitung
  if (akhir < dari) return;
  const [segs, tt] = await Promise.all([
    query(
      `SELECT kb.id, kb.kunjungan_id, kb.masuk_at, kb.keluar_at, km.unit_id
         FROM kunjungan_bed kb JOIN tempat_tidur t ON t.id = kb.tempat_tidur_id JOIN kamar km ON km.id = t.kamar_id
         JOIN kunjungan k ON k.id = kb.kunjungan_id
        WHERE k.status <> 'BATAL' AND kb.masuk_at < DATE_ADD(?, INTERVAL 1 DAY) AND (kb.keluar_at IS NULL OR kb.keluar_at >= ?)`,
      [akhir, dari],
      conn,
    ),
    query(
      `SELECT km.unit_id, COUNT(t.id) AS a FROM tempat_tidur t JOIN kamar km ON km.id = t.kamar_id JOIN unit u ON u.id = km.unit_id
        WHERE t.aktif = 1 AND km.aktif = 1 AND u.deleted_at IS NULL GROUP BY km.unit_id`,
      [],
      conn,
    ),
  ]);
  const ttTotal = tt.reduce((a, r) => a + n(r.a), 0);
  for (const hari of daftarHari(dari, akhir)) {
    const besok = tambahHari(hari, 1);
    // Semua segmen kunjungan yang beririsan dengan hari ini (fungsi RL mengevaluasi aturan "masuk-keluar hari sama" per kunjungan).
    const hariSegs = segs.filter((s) => String(s.masuk_at).slice(0, 10) < besok && (!s.keluar_at || String(s.keluar_at).slice(0, 10) >= hari));
    const hp = hariPerawatanSegmen(hariSegs, { dari: hari, sampai: hari }, hariIni);
    const perUnit = new Map();
    let total = 0;
    for (const s of hariSegs) {
      const v = hp.get(s.id) ?? 0;
      if (!v) continue;
      perUnit.set(s.unit_id, (perUnit.get(s.unit_id) ?? 0) + v);
      total += v;
    }
    push(out, hari, 'RI_HP', 'RS', 0, '', total);
    for (const [u, v] of perUnit) push(out, hari, 'RI_HP', 'UNIT', u, '', v);
    push(out, hari, 'RI_TT', 'RS', 0, '', ttTotal);
    for (const r of tt) push(out, hari, 'RI_TT', 'UNIT', r.unit_id, '', n(r.a));
  }
}

/** Pendapatan akrual (item tagihan) & penerimaan kas (pembayaran kasir). */
async function metrikKeuangan(conn, dari, sampai, out) {
  const [items, bayar] = await Promise.all([
    query(
      `SELECT DATE(ti.waktu) AS tgl, COALESCE(ti.unit_id, k.unit_id, 0) AS unit_id, t.penjamin_id, COALESCE(k.dokter_id, 0) AS dokter_id,
              SUM(ti.subtotal) AS nilai, COUNT(*) AS jml
         FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
        WHERE ti.deleted_at IS NULL AND t.status <> 'BATAL' AND ${RANGE('ti.waktu')}
        GROUP BY tgl, unit_id, t.penjamin_id, dokter_id`,
      [dari, sampai],
      conn,
    ),
    query(
      `SELECT DATE(p.waktu) AS tgl, t.penjamin_id, SUM(p.jumlah) AS nilai, COUNT(*) AS jml
         FROM pembayaran p JOIN tagihan t ON t.id = p.tagihan_id
        WHERE p.dibatalkan_at IS NULL AND ${RANGE('p.waktu')}
        GROUP BY tgl, t.penjamin_id`,
      [dari, sampai],
      conn,
    ),
  ]);
  const acc = new Map();
  const tambah = (key, jml, nilai) => {
    const a = acc.get(key) ?? [0, 0];
    a[0] += n(jml);
    a[1] += n(nilai);
    acc.set(key, a);
  };
  for (const r of items) {
    for (const [dim, id] of [['RS', 0], ['UNIT', r.unit_id], ['PENJAMIN', r.penjamin_id], ['DPJP', r.dokter_id]]) tambah(`${r.tgl}|PENDAPATAN|${dim}|${id}`, r.jml, r.nilai);
  }
  for (const r of bayar) {
    tambah(`${r.tgl}|PENERIMAAN|RS|0`, r.jml, r.nilai);
    tambah(`${r.tgl}|PENERIMAAN|PENJAMIN|${r.penjamin_id}`, r.jml, r.nilai);
  }
  for (const [key, [jml, nilai]] of acc) {
    const [tgl, m, dim, id] = key.split('|');
    push(out, tgl, m, dim, id, '', jml, nilai);
  }
}

/** Klaim ber-tarif grouper (INA-CBG/iDRG) per tanggal pulang: tarif RS vs tarif klaim per grup & DPJP. */
async function metrikKlaim(conn, dari, sampai, out) {
  const rows = await query(
    `SELECT DATE(k.waktu_selesai) AS tgl, COALESCE(kl.kode_grup, '') AS grup, COALESCE(k.dokter_id, 0) AS dokter_id,
            COUNT(*) AS jml, SUM(kl.tarif_rs) AS rs, SUM(kl.tarif_klaim) AS klaim
       FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id
      WHERE kl.tarif_klaim IS NOT NULL AND ${RANGE('k.waktu_selesai')}
      GROUP BY tgl, grup, dokter_id`,
    [dari, sampai],
    conn,
  );
  const acc = new Map();
  for (const r of rows) {
    for (const [dim, id, kode] of [['RS', 0, ''], ['GRUP', 0, r.grup || '-'], ['DPJP', r.dokter_id, '']]) {
      const key = `${r.tgl}|${dim}|${id}|${kode}`;
      const a = acc.get(key) ?? [0, 0, 0];
      a[0] += n(r.jml);
      a[1] += n(r.rs);
      a[2] += n(r.klaim);
      acc.set(key, a);
    }
  }
  for (const [key, [jml, rs, klaim]] of acc) {
    const [tgl, dim, id, kode] = key.split('|');
    push(out, tgl, 'KLAIM_TARIF_RS', dim, id, kode, jml, rs);
    push(out, tgl, 'KLAIM_TARIF_KLAIM', dim, id, kode, jml, klaim);
  }
}

/** Hitung semua baris metrik untuk rentang [dari, sampai] (fungsi tanpa tulis — dipakai juga di uji). */
export async function susunAgregat(conn, dari, sampai, hariIni = formatDate()) {
  const out = [];
  await metrikKunjungan(conn, dari, sampai, out);
  await metrikKeluarRI(conn, dari, sampai, out);
  await metrikHariPerawatan(conn, dari, sampai, hariIni, out);
  await metrikKeuangan(conn, dari, sampai, out);
  await metrikKlaim(conn, dari, sampai, out);
  return out;
}

let antrean = Promise.resolve();

/**
 * Hitung ulang data mart untuk rentang tanggal (inklusif). Idempoten & diserialkan.
 * @returns {Promise<{ status:'OK'|'DILEWATI', baris:number, durasi_ms:number }>}
 */
export function hitungUlang({ dari, sampai, sumber = 'JADWAL', penggunaId = null }) {
  const run = antrean.then(() => hitungUlangSekali({ dari, sampai, sumber, penggunaId }));
  antrean = run.catch(() => null);
  return run;
}

async function hitungUlangSekali({ dari, sampai, sumber, penggunaId }) {
  const mulai = Date.now();
  try {
    const hasil = await transaction(async (conn) => {
      const kunci = await queryOne("SELECT GET_LOCK('simrs_bi_agregat', 0) AS ok", [], conn);
      if (!n(kunci?.ok)) return { status: 'DILEWATI', baris: 0 };
      try {
        const rows = await susunAgregat(conn, dari, sampai);
        await query('DELETE FROM bi_agregat_harian WHERE tanggal >= ? AND tanggal <= ?', [dari, sampai], conn);
        for (let i = 0; i < rows.length; i += 1000) {
          await query('INSERT INTO bi_agregat_harian (tanggal, metrik, dimensi, dimensi_id, dimensi_kode, n, nilai) VALUES ?', [rows.slice(i, i + 1000)], conn);
        }
        return { status: 'OK', baris: rows.length };
      } finally {
        await query("SELECT RELEASE_LOCK('simrs_bi_agregat')", [], conn);
      }
    });
    const durasi = Date.now() - mulai;
    await query('INSERT INTO bi_hitung_log (dari, sampai, sumber, baris, durasi_ms, status, pesan, pengguna_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      dari, sampai, sumber, hasil.baris, durasi, hasil.status, hasil.status === 'DILEWATI' ? 'Perhitungan lain sedang berjalan' : null, penggunaId,
    ]);
    return { ...hasil, durasi_ms: durasi };
  } catch (err) {
    await query('INSERT INTO bi_hitung_log (dari, sampai, sumber, baris, durasi_ms, status, pesan, pengguna_id) VALUES (?, ?, ?, 0, ?, ?, ?, ?)', [
      dari, sampai, sumber, Date.now() - mulai, 'GAGAL', String(err.message).slice(0, 255), penggunaId,
    ]).catch(() => {});
    throw err;
  }
}

// =============================================================================
// BACA AGREGAT
// =============================================================================
/** SUM n & nilai per (metrik, dimensi, id, kode) untuk periode. */
async function bacaAgregat({ dari, sampai, metrik, dimensi }) {
  return query(
    `SELECT metrik, dimensi_id AS id, dimensi_kode AS kode, SUM(n) AS n, SUM(nilai) AS nilai, COUNT(DISTINCT tanggal) AS hari
       FROM bi_agregat_harian WHERE tanggal >= ? AND tanggal <= ? AND metrik IN (?) AND dimensi = ?
      GROUP BY metrik, dimensi_id, dimensi_kode`,
    [dari, sampai, metrik, dimensi],
  );
}

/** Indikator RI (rumus RL) dari jumlah agregat. TT rerata = ΣTT harian / hari terhitung. */
export function indikatorDariAgregat({ HP, TThari, hari, D, LD, mati, mati48 }) {
  const A = hari ? TThari / hari : 0;
  return indikatorRuang({ A, t: hari, HP, D, LD, mati, mati48 });
}

const tabelMetrik = (rows) => {
  const m = new Map();
  for (const r of rows) m.set(`${r.metrik}|${r.id}|${r.kode}`, r);
  return {
    n: (metrik, id = 0, kode = '') => n(m.get(`${metrik}|${id}|${kode}`)?.n),
    nilai: (metrik, id = 0, kode = '') => n(m.get(`${metrik}|${id}|${kode}`)?.nilai),
    hari: (metrik, id = 0, kode = '') => n(m.get(`${metrik}|${id}|${kode}`)?.hari),
  };
};

const METRIK_RI = ['RI_HP', 'RI_TT', 'RI_KELUAR', 'RI_MATI', 'RI_MATI48'];

/** Rerata tarif klaim 12 bulan s.d. `sampai` (pembanding proksi CMI, sama dengan klaim.metrik). */
async function rerataKlaim12Bulan(sampai) {
  const r = await queryOne(
    `SELECT SUM(nilai) AS nilai, SUM(n) AS n FROM bi_agregat_harian
      WHERE metrik = 'KLAIM_TARIF_KLAIM' AND dimensi = 'RS' AND tanggal > DATE_SUB(?, INTERVAL 12 MONTH) AND tanggal <= ?`,
    [sampai, sampai],
  );
  return n(r?.n) ? n(r.nilai) / n(r.n) : null;
}

/** KPI ringkas periode. `uang` = boleh melihat rupiah (laporan.keuangan). */
export async function ringkasan({ dari, sampai, uang }) {
  const [rs, ref, log] = await Promise.all([
    bacaAgregat({ dari, sampai, dimensi: 'RS', metrik: ['KUNJUNGAN_RJ', 'KUNJUNGAN_IGD', 'KUNJUNGAN_RI', 'PASIEN_BARU', ...METRIK_RI, 'PENDAPATAN', 'PENERIMAAN', 'KLAIM_TARIF_RS', 'KLAIM_TARIF_KLAIM'] }),
    uang ? rerataKlaim12Bulan(sampai) : null,
    queryOne("SELECT created_at, dari, sampai, status FROM bi_hitung_log WHERE status = 'OK' ORDER BY id DESC LIMIT 1"),
  ]);
  const t = tabelMetrik(rs);
  const ri = indikatorDariAgregat({
    HP: t.n('RI_HP'), TThari: t.n('RI_TT'), hari: t.hari('RI_TT'), D: t.n('RI_KELUAR'), LD: t.nilai('RI_KELUAR'), mati: t.n('RI_MATI'), mati48: t.n('RI_MATI48'),
  });
  const klaimN = t.n('KLAIM_TARIF_KLAIM');
  return {
    periode: { dari, sampai, hari: selisihHari(dari, sampai) + 1 },
    kunjungan: { RJ: t.n('KUNJUNGAN_RJ'), IGD: t.n('KUNJUNGAN_IGD'), RI: t.n('KUNJUNGAN_RI'), total: t.n('KUNJUNGAN_RJ') + t.n('KUNJUNGAN_IGD') + t.n('KUNJUNGAN_RI'), pasien_baru: t.n('PASIEN_BARU') },
    rawat_inap: { ...ri, pasien_keluar: t.n('RI_KELUAR'), hari_perawatan: t.n('RI_HP'), lama_dirawat: t.nilai('RI_KELUAR'), mati: t.n('RI_MATI'), mati48: t.n('RI_MATI48'), tt_rerata: t.hari('RI_TT') ? r2(t.n('RI_TT') / t.hari('RI_TT')) : 0, hari_terhitung: t.hari('RI_TT') },
    keuangan: uang
      ? {
          pendapatan: t.nilai('PENDAPATAN'),
          penerimaan: t.nilai('PENERIMAAN'),
          klaim: {
            jumlah: klaimN,
            tarif_rs: t.nilai('KLAIM_TARIF_RS'),
            tarif_klaim: t.nilai('KLAIM_TARIF_KLAIM'),
            margin: t.nilai('KLAIM_TARIF_KLAIM') - t.nilai('KLAIM_TARIF_RS'),
            margin_persen: t.nilai('KLAIM_TARIF_RS') ? r2(((t.nilai('KLAIM_TARIF_KLAIM') - t.nilai('KLAIM_TARIF_RS')) / t.nilai('KLAIM_TARIF_RS')) * 100) : null,
            // Proksi CMI: rerata tarif klaim periode ÷ rerata 12 bulan (bobot relatif grup tidak tersedia di SIMRS).
            indeks_cmi_proksi: klaimN && ref ? r2(t.nilai('KLAIM_TARIF_KLAIM') / klaimN / ref) : null,
          },
        }
      : null,
    data_mart: log ? { dihitung_at: log.created_at, dari: log.dari, sampai: log.sampai } : null,
  };
}

/** Deret harian kunjungan (& rupiah bila boleh) — untuk grafik tren. */
export async function tren({ dari, sampai, uang }) {
  const metrik = ['KUNJUNGAN_RJ', 'KUNJUNGAN_IGD', 'KUNJUNGAN_RI', 'RI_HP', 'RI_TT', ...(uang ? ['PENDAPATAN', 'PENERIMAAN'] : [])];
  const rows = await query(
    `SELECT DATE_FORMAT(tanggal, '%Y-%m-%d') AS tanggal, metrik, SUM(n) AS n, SUM(nilai) AS nilai FROM bi_agregat_harian
      WHERE tanggal >= ? AND tanggal <= ? AND dimensi = 'RS' AND metrik IN (?) GROUP BY tanggal, metrik`,
    [dari, sampai, metrik],
  );
  const by = new Map(rows.map((r) => [`${r.tanggal}|${r.metrik}`, r]));
  return daftarHari(dari, sampai).map((tgl) => {
    const g = (m, f = 'n') => n(by.get(`${tgl}|${m}`)?.[f]);
    const tt = g('RI_TT');
    return {
      tanggal: tgl,
      RJ: g('KUNJUNGAN_RJ'),
      IGD: g('KUNJUNGAN_IGD'),
      RI: g('KUNJUNGAN_RI'),
      bor: tt ? r2((g('RI_HP') / tt) * 100) : null,
      ...(uang ? { pendapatan: g('PENDAPATAN', 'nilai'), penerimaan: g('PENERIMAAN', 'nilai') } : {}),
    };
  });
}

// ---- Drill-down ---------------------------------------------------------------------------
export const RINCIAN = {
  kunjungan: { dimensi: ['UNIT', 'PENJAMIN', 'DPJP'], uang: false },
  rawat_inap: { dimensi: ['UNIT', 'PENJAMIN', 'DPJP'], uang: false },
  pendapatan: { dimensi: ['UNIT', 'PENJAMIN', 'DPJP'], uang: true },
  penerimaan: { dimensi: ['PENJAMIN'], uang: true },
  klaim: { dimensi: ['GRUP', 'DPJP'], uang: true },
};

/** Nama tampilan untuk id dimensi (unit, penjamin, DPJP) & kode grup. */
async function label(dimensi, ids, kodes) {
  const peta = new Map();
  const list = [...new Set(ids.filter(Boolean))];
  if (dimensi === 'UNIT' && list.length) for (const r of await query('SELECT id, nama FROM unit WHERE id IN (?)', [list])) peta.set(String(r.id), r.nama);
  if (dimensi === 'PENJAMIN' && list.length) for (const r of await query('SELECT id, nama FROM penjamin WHERE id IN (?)', [list])) peta.set(String(r.id), r.nama);
  if (dimensi === 'DPJP' && list.length) for (const r of await query(`SELECT id, ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE id IN (?)`, [list])) peta.set(String(r.id), r.nama);
  const kodeList = [...new Set(kodes.filter((k) => k && k !== '-'))];
  if (dimensi === 'GRUP' && kodeList.length) {
    for (const r of await query('SELECT kode_grup, MAX(deskripsi_grup) AS nama FROM klaim WHERE kode_grup IN (?) GROUP BY kode_grup', [kodeList])) peta.set(r.kode_grup, r.nama);
  }
  return (id, kode) => {
    if (dimensi === 'GRUP') return kode && kode !== '-' ? `${kode}${peta.get(kode) ? ` — ${peta.get(kode)}` : ''}` : '(Tanpa kode grup)';
    if (!id) return dimensi === 'DPJP' ? '(Tanpa DPJP)' : '(Tidak diketahui)';
    return peta.get(String(id)) ?? `#${id}`;
  };
}

export async function rincian({ jenis, dimensi, dari, sampai }) {
  const metrikPer = {
    kunjungan: ['KUNJUNGAN_RJ', 'KUNJUNGAN_IGD', 'KUNJUNGAN_RI'],
    rawat_inap: METRIK_RI,
    pendapatan: ['PENDAPATAN'],
    penerimaan: ['PENERIMAAN'],
    klaim: ['KLAIM_TARIF_RS', 'KLAIM_TARIF_KLAIM'],
  }[jenis];
  const [rows, ref] = await Promise.all([bacaAgregat({ dari, sampai, dimensi, metrik: metrikPer }), jenis === 'klaim' ? rerataKlaim12Bulan(sampai) : null]);
  const kunci = [...new Set(rows.map((r) => `${r.id}|${r.kode}`))];
  const t = tabelMetrik(rows);
  const nama = await label(dimensi, rows.map((r) => r.id), rows.map((r) => r.kode));
  const hasil = kunci.map((k) => {
    const [idS, kode] = k.split('|');
    const id = Number(idS);
    const base = { id, kode, nama: nama(id, kode) };
    if (jenis === 'kunjungan') {
      const v = { RJ: t.n('KUNJUNGAN_RJ', id, kode), IGD: t.n('KUNJUNGAN_IGD', id, kode), RI: t.n('KUNJUNGAN_RI', id, kode) };
      return { ...base, ...v, total: v.RJ + v.IGD + v.RI };
    }
    if (jenis === 'rawat_inap') {
      const D = t.n('RI_KELUAR', id, kode);
      const ind = indikatorDariAgregat({ HP: t.n('RI_HP', id, kode), TThari: t.n('RI_TT', id, kode), hari: t.hari('RI_TT', id, kode), D, LD: t.nilai('RI_KELUAR', id, kode), mati: t.n('RI_MATI', id, kode), mati48: t.n('RI_MATI48', id, kode) });
      const adaTT = dimensi === 'UNIT';
      return {
        ...base,
        tt: adaTT && t.hari('RI_TT', id, kode) ? r2(t.n('RI_TT', id, kode) / t.hari('RI_TT', id, kode)) : null,
        hari_perawatan: adaTT ? t.n('RI_HP', id, kode) : null,
        pasien_keluar: D,
        lama_dirawat: t.nilai('RI_KELUAR', id, kode),
        mati: t.n('RI_MATI', id, kode),
        bor: adaTT ? ind.bor : null,
        alos: ind.alos,
        toi: adaTT ? ind.toi : null,
        bto: adaTT ? ind.bto : null,
        ndr: ind.ndr,
        gdr: ind.gdr,
      };
    }
    if (jenis === 'pendapatan' || jenis === 'penerimaan') {
      const m = jenis === 'pendapatan' ? 'PENDAPATAN' : 'PENERIMAAN';
      return { ...base, transaksi: t.n(m, id, kode), nilai: t.nilai(m, id, kode) };
    }
    const jml = t.n('KLAIM_TARIF_KLAIM', id, kode);
    const rsV = t.nilai('KLAIM_TARIF_RS', id, kode);
    const kl = t.nilai('KLAIM_TARIF_KLAIM', id, kode);
    return {
      ...base,
      klaim: jml,
      tarif_rs: rsV,
      tarif_klaim: kl,
      margin: kl - rsV,
      margin_persen: rsV ? r2(((kl - rsV) / rsV) * 100) : null,
      indeks_cmi_proksi: jml && ref ? r2(kl / jml / ref) : null,
    };
  });
  const urut = { kunjungan: 'total', rawat_inap: 'pasien_keluar', pendapatan: 'nilai', penerimaan: 'nilai', klaim: 'tarif_klaim' }[jenis];
  return hasil.filter((r) => Object.entries(r).some(([k, v]) => !['id', 'kode', 'nama'].includes(k) && n(v) !== 0)).sort((a, b) => n(b[urut]) - n(a[urut]) || a.nama.localeCompare(b.nama));
}

// =============================================================================
// PIUTANG — UMUR (titik waktu, langsung dari tabel piutang)
// =============================================================================
export const KELOMPOK_UMUR_PIUTANG = [
  { key: 'u0_30', label: '0–30 hari' },
  { key: 'u31_60', label: '31–60 hari' },
  { key: 'u61_90', label: '61–90 hari' },
  { key: 'u90', label: '> 90 hari' },
];

export async function umurPiutang(perTanggal = formatDate()) {
  const rows = await query(
    `SELECT pi.porsi, COALESCE(pi.penjamin_id, 0) AS penjamin_id, COALESCE(pj.nama, '') AS penjamin_nama,
            SUM(IF(DATEDIFF(?, pi.tanggal) <= 30, pi.sisa, 0)) AS u0_30,
            SUM(IF(DATEDIFF(?, pi.tanggal) BETWEEN 31 AND 60, pi.sisa, 0)) AS u31_60,
            SUM(IF(DATEDIFF(?, pi.tanggal) BETWEEN 61 AND 90, pi.sisa, 0)) AS u61_90,
            SUM(IF(DATEDIFF(?, pi.tanggal) > 90, pi.sisa, 0)) AS u90,
            SUM(pi.sisa) AS total, COUNT(*) AS dokumen
       FROM piutang pi LEFT JOIN penjamin pj ON pj.id = pi.penjamin_id
      WHERE pi.status = 'TERBUKA' AND pi.sisa > 0 AND pi.tanggal <= ?
      GROUP BY pi.porsi, penjamin_id, penjamin_nama`,
    [perTanggal, perTanggal, perTanggal, perTanggal, perTanggal],
  );
  const baris = rows.map((r) => ({
    nama: r.porsi === 'PASIEN' ? 'Pasien (porsi pribadi)' : r.penjamin_nama || (r.porsi === 'LAIN' ? 'Lain-lain' : '(Tanpa penjamin)'),
    porsi: r.porsi,
    penjamin_id: n(r.penjamin_id) || null,
    dokumen: n(r.dokumen),
    ...Object.fromEntries(KELOMPOK_UMUR_PIUTANG.map((k) => [k.key, n(r[k.key])])),
    total: n(r.total),
  }));
  baris.sort((a, b) => b.total - a.total);
  const total = Object.fromEntries([...KELOMPOK_UMUR_PIUTANG.map((k) => k.key), 'total', 'dokumen'].map((k) => [k, baris.reduce((a, r) => a + r[k], 0)]));
  return { per_tanggal: perTanggal, kelompok: KELOMPOK_UMUR_PIUTANG, rows: baris, total };
}

// =============================================================================
// KEPATUHAN REGULASI (degradasi anggun bila tabel/kolom modul lain belum ada)
// =============================================================================
let skemaCache = null;
/** Daftar tabel & kolom DB sekarang (cache 10 menit) — untuk indikator yang bergantung modul lain. */
async function skema() {
  if (skemaCache && skemaCache.exp > Date.now()) return skemaCache;
  const rows = await query('SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()');
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.t)) map.set(r.t, new Set());
    map.get(r.t).add(r.c);
  }
  skemaCache = { exp: Date.now() + 10 * 60_000, ada: (t, ...cols) => map.has(t) && cols.every((c) => map.get(t).has(c)) };
  return skemaCache;
}
export function resetSkemaCache() {
  skemaCache = null;
}

const persen = (a, b) => (b ? r2((a / b) * 100) : null);
const indikator = (kode, nama, dasar, target, pembilang, penyebut, catatan) => ({
  kode, nama, dasar, target, pembilang, penyebut, persen: persen(pembilang, penyebut), tersedia: true, catatan: catatan ?? null,
  tercapai: penyebut ? persen(pembilang, penyebut) >= target : null,
});
const tidakTersedia = (kode, nama, dasar, catatan) => ({ kode, nama, dasar, target: null, pembilang: null, penyebut: null, persen: null, tersedia: false, tercapai: null, catatan });

export async function kepatuhan({ dari, sampai }) {
  const s = await skema();
  const hasil = [];
  const RI_KELUAR = `k.jenis = 'RI' AND k.status = 'SELESAI' AND k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)`;

  // 1. Resume/ringkasan pulang ber-TTE (SEB No EMR No Claim; kredensialing FKRTL 2026).
  if (s.ada('tte_dokumen', 'kunjungan_id', 'jenis', 'status')) {
    const r = await queryOne(
      `SELECT COUNT(*) AS penyebut,
              SUM(EXISTS (SELECT 1 FROM tte_dokumen d WHERE d.kunjungan_id = k.id AND d.jenis IN ('RESUME_MEDIS','RINGKASAN_PULANG') AND d.status = 'DITANDATANGANI')) AS pembilang
         FROM kunjungan k WHERE ${RI_KELUAR}`,
      [dari, sampai],
    );
    hasil.push(indikator('TTE_RESUME', 'Resume pulang rawat inap ber-TTE', 'SEB integrasi RME–SATUSEHAT–klaim (2026); kredensialing FKRTL 2026', 100, n(r.pembilang), n(r.penyebut)));
  } else hasil.push(tidakTersedia('TTE_RESUME', 'Resume pulang rawat inap ber-TTE', 'SEB 2026', 'Modul TTE belum terpasang'));

  // 2. Klaim JKN final dengan berkas elektronik terunggah (E-Klaim file_upload — tabel klaim_berkas, P1-01).
  if (s.ada('klaim_berkas', 'kunjungan_id', 'status')) {
    const r = await queryOne(
      `SELECT COUNT(*) AS penyebut,
              SUM(EXISTS (SELECT 1 FROM klaim_berkas b WHERE b.kunjungan_id = kl.kunjungan_id AND b.status = 'TERUNGGAH')) AS pembilang
         FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id
        WHERE kl.status IN ('FINAL','TERKIRIM','LAYAK','PENDING','DISPUTE','TIDAK_LAYAK','DIBAYAR') AND k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)`,
      [dari, sampai],
    );
    hasil.push(indikator('KLAIM_BERKAS', 'Klaim final dengan berkas elektronik terunggah', 'Manual WS E-Klaim 5.8 (file_upload); SEB 2026', 100, n(r.pembilang), n(r.penyebut)));
  } else hasil.push(tidakTersedia('KLAIM_BERKAS', 'Klaim final dengan berkas elektronik terunggah', 'Manual WS E-Klaim 5.8', 'Fitur berkas klaim elektronik belum terpasang'));

  // 3. Cakupan SATUSEHAT: kunjungan selesai yang Encounter-nya sudah terkirim.
  if (s.ada('satusehat_resource', 'kunjungan_id', 'resource_type')) {
    const r = await queryOne(
      `SELECT COUNT(*) AS penyebut,
              SUM(EXISTS (SELECT 1 FROM satusehat_resource sr WHERE sr.kunjungan_id = k.id AND sr.resource_type = 'Encounter')) AS pembilang,
              SUM(EXISTS (SELECT 1 FROM satusehat_resource sr WHERE sr.kunjungan_id = k.id AND sr.resource_type = 'Condition')) AS condition_n
         FROM kunjungan k WHERE k.status = 'SELESAI' AND k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)`,
      [dari, sampai],
    );
    hasil.push(indikator('SATUSEHAT_ENCOUNTER', 'Kunjungan selesai terkirim ke SATUSEHAT (Encounter)', 'Permenkes 24/2022; SE Dirjen Yankes 2026 (5 modul wajib)', 100, n(r.pembilang), n(r.penyebut)));
    hasil.push(indikator('SATUSEHAT_CONDITION', 'Kunjungan selesai dengan diagnosis terkirim (Condition)', 'SE Dirjen Yankes 2026 (5 modul wajib)', 100, n(r.condition_n), n(r.penyebut)));
  } else hasil.push(tidakTersedia('SATUSEHAT_ENCOUNTER', 'Kunjungan terkirim ke SATUSEHAT', 'Permenkes 24/2022', 'Modul SATUSEHAT belum terpasang'));

  // 4. Nakes aktif dengan SIP berlaku (data STR/SIP master nakes — tersinkron dari kredensial SDM).
  if (s.ada('nakes', 'no_sip', 'sip_berlaku')) {
    const r = await queryOne(
      `SELECT COUNT(*) AS penyebut, SUM(n.no_sip IS NOT NULL AND n.no_sip <> '' AND n.sip_berlaku >= CURDATE()) AS pembilang
         FROM nakes n WHERE n.aktif = 1 AND n.deleted_at IS NULL AND n.profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI','PERAWAT','BIDAN','APOTEKER')`,
    );
    hasil.push(indikator('SIP_AKTIF', 'Tenaga medis/kesehatan aktif dengan SIP berlaku', 'UU 17/2023 Ps. 263; PP 28/2024', 100, n(r.pembilang), n(r.penyebut), 'Posisi hari ini (tidak mengikuti periode)'));
  }

  // 4b. KRIS: kamar peruntukan KRIS yang memenuhi 12 kriteria (atribut kamar, P1-07).
  if (s.ada('kamar', 'kris_peruntukan', 'kris_status')) {
    const r = await queryOne(
      "SELECT COUNT(*) AS penyebut, SUM(kris_status = 'MEMENUHI') AS pembilang FROM kamar WHERE aktif = 1 AND deleted_at IS NULL AND kris_peruntukan = 1",
    );
    hasil.push(indikator('KRIS_MEMENUHI', 'Kamar KRIS memenuhi 12 kriteria', 'Perpres 59/2024 Ps. 46A; kredensialing FKRTL 2026', 100, n(r.pembilang), n(r.penyebut), 'Posisi hari ini (tidak mengikuti periode)'));
  }

  // 5. INM: bulan-indikator yang capaiannya terisi; bila tersedia jejak pelaporan eksternal, bulan yang sudah dilaporkan.
  if (s.ada('mutu_indikator', 'kategori') && s.ada('mutu_capaian', 'periode')) {
    const bulan = [];
    for (let d = `${dari.slice(0, 7)}-01`; d <= sampai; d = tambahHari(`${d.slice(0, 7)}-28`, 4).slice(0, 7) + '-01') bulan.push(d.slice(0, 7));
    const ind = await queryOne("SELECT COUNT(*) AS n FROM mutu_indikator WHERE kategori = 'INM' AND aktif = 1");
    const isi = await queryOne(
      `SELECT COUNT(*) AS n FROM mutu_capaian c JOIN mutu_indikator i ON i.id = c.indikator_id
        WHERE i.kategori = 'INM' AND i.aktif = 1 AND c.unit_id = 0 AND c.nilai IS NOT NULL AND c.periode IN (?)`,
      [bulan],
    );
    hasil.push(indikator('INM_TERISI', 'Capaian Indikator Mutu Nasional terisi', 'PMK 30/2022; Permenkes 6/2026 Ps. 67–68', 100, n(isi.n), n(ind.n) * bulan.length, `${bulan.length} bulan × ${n(ind.n)} indikator`));
    if (s.ada('lapor_eksternal', 'sistem', 'periode')) {
      const kolStatus = s.ada('lapor_eksternal', 'dilaporkan_at') ? ' AND dilaporkan_at IS NOT NULL' : '';
      const lap = await queryOne(`SELECT COUNT(DISTINCT periode) AS n FROM lapor_eksternal WHERE sistem = 'INM' AND periode IN (?)${kolStatus}`, [bulan]);
      hasil.push(indikator('INM_DILAPORKAN', 'Bulan INM sudah dilaporkan ke portal mutu Kemenkes', 'PMK 30/2022', 100, n(lap.n), bulan.length));
    }
  }
  return hasil;
}
