/**
 * KESELAMATAN OBAT SAAT PERESEPAN (P1-10) — dipanggil resep.service#createResep & POST /cdss/cek-resep.
 *
 *  1. FORMULARIUM RS (Permenkes 72/2016): obat NON_FORMULARIUM & pelanggaran RESTRIKSI (layanan,
 *     spesialis, indikasi/ICD-10, jumlah maksimal) → peringatan `blokir` yang hanya bisa dilanjutkan
 *     dengan ALASAN (dicatat di cdss_override bersama peringatan CDSS lain).
 *  2. PPRA (Permenkes 28/2021): antibiotik RESERVE (+WATCH bila kebijakan ppra_watch_wajib_setuju)
 *     wajib persetujuan Tim PPRA per kunjungan. Persetujuan DISETUJUI & masih berlaku → lolos.
 *     Kebijakan ppra_darurat_izinkan: permintaan "darurat" yang masih MENUNGGU (≤ 24 jam) boleh
 *     dipakai untuk dosis awal (peringatan MAYOR) sambil menunggu keputusan.
 *  3. LASA (SKP 3): info nama mirip + peringatan bila dua obat pasangan LASA ada di satu resep.
 *
 * Fungsi `evaluasiFormularium` & `evaluasiPpra` MURNI (diuji tanpa DB).
 */
import { query, queryOne } from '../../db/pool.js';

const BOOL = (v) => v === true || v === 'true' || v === 1 || v === '1';

let kebijakanCache = null;
let kebijakanAt = 0;
// cdss_tahan_dosis_maks (kebijakan KFT): resep dengan dosis melebihi batas maksimum CDSS ditahan server (409
// DOSIS_MELEBIHI_MAKS) sampai dokter menuliskan alasan klinis — lihat farmasi/resep.service.js#createResep.
export const KEBIJAKAN_BAWAAN = { ppra_watch_wajib_setuju: false, ppra_darurat_izinkan: true, formularium_ketat: false, cdss_tahan_dosis_maks: true };
export function invalidateKebijakan() {
  kebijakanCache = null;
}
/** Kebijakan farmasi RS (cache 30 detik). */
export async function kebijakan(conn) {
  if (kebijakanCache && Date.now() - kebijakanAt < 30_000) return kebijakanCache;
  const rows = await query('SELECT kunci, nilai FROM farmasi_kebijakan', [], conn);
  const out = { ...KEBIJAKAN_BAWAAN };
  for (const r of rows) {
    const v = typeof r.nilai === 'string' ? JSON.parse(r.nilai) : r.nilai;
    if (r.kunci in out) out[r.kunci] = typeof KEBIJAKAN_BAWAAN[r.kunci] === 'boolean' ? BOOL(v) : v;
  }
  kebijakanCache = out;
  kebijakanAt = Date.now();
  return out;
}

const parseJson = (v) => {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
const fmt = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

/**
 * Evaluasi formularium satu item (MURNI).
 * @param {{ barang:{nama:string,jenis?:string}, form:object|null, item:{qty:number, indikasi?:string|null}, ctx:{ jenisKunjungan:string|null, spesialisasi:string|null, profesi:string|null, icd:string[], ketat:boolean } }} p
 * @returns {Array<{level:string, jenis:'FORMULARIUM', pesan:string, rekomendasi?:string, barang:string[], blokir?:boolean}>}
 */
export function evaluasiFormularium({ barang, form, item, ctx }) {
  const out = [];
  const nama = barang.nama;
  const add = (pesan, rekomendasi, blokir = true, level = 'MAYOR') => out.push({ level, jenis: 'FORMULARIUM', pesan, rekomendasi, barang: [nama], ...(blokir ? { blokir: true } : {}) });
  if ((barang.jenis ?? 'OBAT') !== 'OBAT') return out;
  if (!form) {
    if (ctx.ketat) add(`${nama} belum tercantum di Formularium RS`, 'Pilih obat formularium, atau tuliskan alasan (permintaan obat non-formularium)');
    return out;
  }
  if (form.status === 'NON_FORMULARIUM') {
    add(`${nama} adalah obat NON-formularium RS`, 'Pilih alternatif formularium, atau tuliskan alasan (dicatat & ditinjau KFT)');
    return out;
  }
  if (form.status !== 'RESTRIKSI') return out;
  const layanan = parseJson(form.hanya_layanan);
  if (Array.isArray(layanan) && layanan.length && ctx.jenisKunjungan && !layanan.includes(ctx.jenisKunjungan)) {
    add(`${nama} hanya untuk layanan ${layanan.join('/')}`, 'Restriksi formularium RS');
  }
  const spes = parseJson(form.restriksi_spesialis);
  if (Array.isArray(spes) && spes.length) {
    const s = String(ctx.spesialisasi ?? '').toLowerCase();
    const boleh = s && spes.some((x) => s.includes(String(x).toLowerCase()) || String(x).toLowerCase().includes(s));
    if (!boleh) add(`${nama} hanya boleh diresepkan oleh dokter ${spes.join(' / ')}`, 'Konsultasikan ke dokter spesialis berwenang atau tuliskan alasan');
  }
  const icd = parseJson(form.restriksi_icd);
  if (Array.isArray(icd) && icd.length) {
    const cocok = ctx.icd.some((k) => icd.some((p) => String(k).toUpperCase().startsWith(String(p).toUpperCase())));
    if (!cocok) add(`${nama}: diagnosis kunjungan belum memenuhi indikasi restriksi (ICD-10 ${icd.join(', ')})`, 'Lengkapi diagnosis atau tuliskan alasan');
  }
  if (form.restriksi_indikasi && !String(item.indikasi ?? '').trim()) {
    add(`${nama} obat restriksi — tuliskan indikasi pada item resep (${form.restriksi_indikasi})`, 'Isi kolom indikasi');
  }
  if (form.maks_qty_resep != null && Number(item.qty) > Number(form.maks_qty_resep)) {
    add(`Jumlah ${nama} ${fmt(item.qty)} melebihi batas formularium ${fmt(form.maks_qty_resep)} per resep`, 'Kurangi jumlah atau tuliskan alasan');
  }
  if (form.maks_hari) out.push({ level: 'INFO', jenis: 'FORMULARIUM', pesan: `${nama}: lama pemberian maksimal ${form.maks_hari} hari (restriksi formularium)`, barang: [nama] });
  return out;
}

/** Apakah antibiotik ini wajib persetujuan PPRA (MURNI). */
export const wajibPpra = (aware, kbj) => aware === 'RESERVE' || (aware === 'WATCH' && Boolean(kbj?.ppra_watch_wajib_setuju));

/**
 * Status persetujuan PPRA satu obat (MURNI).
 * @param {Array<{id:number,status:string,darurat:number,berlaku_sampai:string|null,created_at:string}>} permintaan  milik kunjungan+obat ini
 * @returns {{ status:'DISETUJUI'|'DARURAT'|'PERLU', permintaan_id?:number, ditolak?:boolean }}
 */
export function evaluasiPpra(permintaan, { darurat = true, sekarang = new Date() } = {}) {
  const t = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : null);
  const now = sekarang.getTime();
  const ok = permintaan.find((p) => p.status === 'DISETUJUI' && (!p.berlaku_sampai || t(p.berlaku_sampai) >= now));
  if (ok) return { status: 'DISETUJUI', permintaan_id: ok.id };
  const d = darurat && permintaan.find((p) => p.status === 'MENUNGGU' && Number(p.darurat) === 1 && now - t(p.created_at) <= 24 * 3_600_000);
  if (d) return { status: 'DARURAT', permintaan_id: d.id };
  const menunggu = permintaan.find((p) => p.status === 'MENUNGGU');
  return { status: 'PERLU', permintaan_id: menunggu?.id, ditolak: permintaan.some((p) => p.status === 'DITOLAK') && !menunggu };
}

/**
 * Pemeriksaan keselamatan resep (formularium + PPRA + LASA).
 * @param {{ items:Array<{barang_id:number, qty:number, indikasi?:string|null}>, kunjungan:{id:number, jenis:string}|null, user:{nakesId?:number|null} }} p
 * @returns {Promise<{ peringatan:Array, ppra:Array<{barang_id:number, nama:string, aware:string, status:string, permintaan_id?:number, ditolak?:boolean}> }>}
 */
export async function cekKeselamatanResep({ items, kunjungan, user }, conn) {
  const ids = [...new Set(items.map((i) => Number(i.barang_id)).filter(Boolean))];
  if (!ids.length) return { peringatan: [], ppra: [] };
  const [barang, form, kbj, nakes, diag, lasa] = await Promise.all([
    query('SELECT id, nama, jenis, aware, lasa, nama_tallman FROM barang WHERE id IN (?)', [ids], conn),
    query('SELECT * FROM formularium_rs WHERE barang_id IN (?)', [ids], conn),
    kebijakan(conn),
    user?.nakesId ? queryOne('SELECT profesi, spesialisasi FROM nakes WHERE id = ?', [user.nakesId], conn) : null,
    kunjungan?.id ? query('SELECT icd10_kode FROM diagnosa WHERE kunjungan_id = ?', [kunjungan.id], conn) : [],
    query(
      `SELECT l.barang_a, l.barang_b, l.jenis, ba.nama AS nama_a, bb.nama AS nama_b FROM barang_lasa l
         JOIN barang ba ON ba.id = l.barang_a JOIN barang bb ON bb.id = l.barang_b
        WHERE l.barang_a IN (?) OR l.barang_b IN (?)`,
      [ids, ids],
      conn,
    ),
  ]);
  const bMap = new Map(barang.map((b) => [b.id, b]));
  const fMap = new Map(form.map((f) => [f.barang_id, f]));
  const ctx = { jenisKunjungan: kunjungan?.jenis ?? null, spesialisasi: nakes?.spesialisasi ?? null, profesi: nakes?.profesi ?? null, icd: diag.map((d) => d.icd10_kode), ketat: kbj.formularium_ketat };
  const peringatan = [];
  // Formularium (per item; qty dijumlah per obat agar item ganda tidak lolos batas).
  const qtyPer = new Map();
  for (const it of items) qtyPer.set(Number(it.barang_id), { qty: (qtyPer.get(Number(it.barang_id))?.qty ?? 0) + Number(it.qty ?? 0), indikasi: it.indikasi || qtyPer.get(Number(it.barang_id))?.indikasi || null });
  for (const [id, it] of qtyPer) {
    const b = bMap.get(id);
    if (b) peringatan.push(...evaluasiFormularium({ barang: b, form: fMap.get(id) ?? null, item: it, ctx }));
  }
  // LASA
  for (const id of ids) {
    const b = bMap.get(id);
    if (!b?.lasa) continue;
    const pasangan = lasa.filter((l) => l.barang_a === id || l.barang_b === id).map((l) => (l.barang_a === id ? l.nama_b : l.nama_a));
    peringatan.push({ level: 'INFO', jenis: 'LASA', pesan: `${b.nama_tallman || b.nama} termasuk obat LASA (nama/rupa mirip)${pasangan.length ? ` — mirip: ${pasangan.join(', ')}` : ''}. Pastikan nama, kekuatan & bentuk sediaan`, barang: [b.nama] });
  }
  for (const l of lasa) {
    if (ids.includes(l.barang_a) && ids.includes(l.barang_b)) {
      peringatan.push({ level: 'PERINGATAN', jenis: 'LASA', pesan: `Dua obat LASA dalam satu resep: ${l.nama_a} & ${l.nama_b} — konfirmasi bahwa keduanya memang dimaksud`, barang: [l.nama_a, l.nama_b] });
    }
  }
  // PPRA
  const ppra = [];
  const perlu = barang.filter((b) => wajibPpra(b.aware, kbj));
  if (perlu.length && kunjungan?.id) {
    const rows = await query(
      'SELECT id, barang_id, status, darurat, berlaku_sampai, created_at FROM ppra_permintaan WHERE kunjungan_id = ? AND barang_id IN (?) ORDER BY id DESC',
      [kunjungan.id, perlu.map((b) => b.id)],
      conn,
    );
    for (const b of perlu) {
      const ev = evaluasiPpra(rows.filter((r) => r.barang_id === b.id), { darurat: kbj.ppra_darurat_izinkan });
      ppra.push({ barang_id: b.id, nama: b.nama, aware: b.aware, ...ev });
      if (ev.status === 'DARURAT') peringatan.push({ level: 'MAYOR', jenis: 'PPRA', pesan: `${b.nama} (antibiotik ${b.aware}) diberikan sebagai dosis awal darurat — menunggu keputusan Tim PPRA`, barang: [b.nama] });
      if (ev.status === 'DISETUJUI') peringatan.push({ level: 'INFO', jenis: 'PPRA', pesan: `${b.nama} (antibiotik ${b.aware}) telah disetujui Tim PPRA`, barang: [b.nama] });
    }
  }
  return { peringatan, ppra };
}
