/**
 * HASIL PENUNJANG LANJUT — Patologi Anatomi, Mikrobiologi, Endoskopi.
 *
 * Ketiganya memakai alur order yang sama dengan lab/radiologi (lihat
 * penunjang.service.js): DIMINTA → DITERIMA → (SAMPEL_DIAMBIL) → DIPROSES → SELESAI.
 * Yang berbeda hanya BENTUK hasilnya:
 *   - PA         : makroskopis, mikroskopis (HTML tersanitasi), kesimpulan, ICD-O
 *   - MIKROBIOLOGI: spesimen, Gram, hasil kultur, isolat + uji sensitivitas (S/I/R, MIC)
 *   - ENDOSKOPI  : prosedur, temuan per lokasi, kesimpulan, saran, gambar (lampiran), biopsi → order PA
 *
 * Saat hasil disimpan, ringkasan teks juga ditulis ke order_penunjang_item.hasil_teks
 * agar validasi generik, resume medis, & SATUSEHAT tetap membaca hasilnya.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { emitTo } from '../../realtime/socket.js';
import { sanitizeHtml, htmlToText } from './sanitize.js';
import { assertSampelTercatat } from './sampel.js';

const BISA_INPUT_HASIL = ['DITERIMA', 'SAMPEL_DIAMBIL', 'DIPROSES'];

/** Tempelkan hasil khusus ke setiap item (dipanggil oleh loadDetails, tanpa N+1). */
export async function attachHasilKhusus(items) {
  if (!items.length) return;
  const ids = items.map((i) => i.id);
  const [pa, mikro, endo] = await Promise.all([
    query('SELECT * FROM hasil_pa WHERE order_item_id IN (?)', [ids]),
    query('SELECT * FROM hasil_mikro WHERE order_item_id IN (?)', [ids]),
    query('SELECT * FROM hasil_endoskopi WHERE order_item_id IN (?)', [ids]),
  ]);
  let isolat = [];
  let sens = [];
  if (mikro.length) {
    isolat = await query('SELECT * FROM mikro_isolat WHERE hasil_mikro_id IN (?) ORDER BY urutan, id', [mikro.map((m) => m.id)]);
    if (isolat.length) {
      sens = await query(
        `SELECT s.*, a.kode AS antibiotik_kode, a.nama AS antibiotik_nama, a.golongan
           FROM mikro_sensitivitas s JOIN antibiotik a ON a.id = s.antibiotik_id
          WHERE s.isolat_id IN (?) ORDER BY a.urutan, a.nama`,
        [isolat.map((i) => i.id)],
      );
    }
  }
  const byItem = (rows) => new Map(rows.map((r) => [r.order_item_id, r]));
  const paMap = byItem(pa);
  const endoMap = byItem(endo);
  const mikroMap = byItem(mikro);
  for (const it of items) {
    it.hasil_pa = paMap.get(it.id) ?? null;
    it.hasil_endoskopi = endoMap.get(it.id) ?? null;
    const m = mikroMap.get(it.id);
    it.hasil_mikro = m
      ? {
          ...m,
          isolat: isolat
            .filter((i) => i.hasil_mikro_id === m.id)
            .map((i) => ({ ...i, sensitivitas: sens.filter((s) => s.isolat_id === i.id) })),
        }
      : null;
  }
}

/** Kunci order & pastikan jenis + status boleh diisi hasil. */
async function lockForResult(conn, orderId, jenis) {
  const o = await queryOne('SELECT * FROM order_penunjang WHERE id = ? FOR UPDATE', [orderId], conn);
  if (!o) throw NotFound('Order penunjang');
  if (o.jenis !== jenis) throw BadRequest(`Order ini bukan order ${jenis}`);
  if (!BISA_INPUT_HASIL.includes(o.status)) {
    throw Conflict(o.status === 'DIMINTA' ? 'Terima order terlebih dahulu sebelum input hasil' : `Order sudah ${o.status}, hasil terkunci`);
  }
  // PA & mikrobiologi: spesimen wajib dicatat diterima dulu (fungsi ini hanya dipanggil isian petugas).
  assertSampelTercatat(o);
  const items = await query("SELECT id FROM order_penunjang_item WHERE order_id = ? AND status <> 'BATAL'", [orderId], conn);
  return { o, itemIds: new Set(items.map((i) => i.id)) };
}

function assertItem(itemIds, id) {
  if (!itemIds.has(id)) throw BadRequest(`Item order ${id} bukan bagian dari order ini`);
}

async function tandaiDiproses(conn, o, itemId, ringkasan) {
  await query('UPDATE order_penunjang_item SET hasil_teks = ? WHERE id = ?', [ringkasan || null, itemId], conn);
  if (o.status !== 'DIPROSES') await query("UPDATE order_penunjang SET status = 'DIPROSES' WHERE id = ?", [o.id], conn);
}

const kabarkan = (o) => emitTo(`kunjungan:${o.kunjungan_id}`, 'order:update', { id: o.id });

// =============================================================================
// PATOLOGI ANATOMI
// =============================================================================
export async function simpanHasilPA(orderId, items, user) {
  const o = await transaction(async (conn) => {
    const { o, itemIds } = await lockForResult(conn, orderId, 'PA');
    for (const it of items) {
      assertItem(itemIds, it.order_item_id);
      const makro = sanitizeHtml(it.makroskopis);
      const mikro = sanitizeHtml(it.mikroskopis);
      await query(
        `INSERT INTO hasil_pa (order_item_id, no_sediaan, jenis_spesimen, lokasi_jaringan, fiksasi, makroskopis, mikroskopis, kesimpulan,
                               icdo_morfologi, icdo_topografi, catatan, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE no_sediaan = VALUES(no_sediaan), jenis_spesimen = VALUES(jenis_spesimen), lokasi_jaringan = VALUES(lokasi_jaringan),
           fiksasi = VALUES(fiksasi), makroskopis = VALUES(makroskopis), mikroskopis = VALUES(mikroskopis), kesimpulan = VALUES(kesimpulan),
           icdo_morfologi = VALUES(icdo_morfologi), icdo_topografi = VALUES(icdo_topografi), catatan = VALUES(catatan)`,
        [it.order_item_id, it.no_sediaan ?? null, it.jenis_spesimen ?? null, it.lokasi_jaringan ?? null, it.fiksasi ?? null, makro, mikro,
          it.kesimpulan ?? null, it.icdo_morfologi ?? null, it.icdo_topografi ?? null, it.catatan ?? null, user.id],
        conn,
      );
      // Ringkasan teks = kesimpulan (diagnosis histopatologi) bila ada.
      const ringkasan = it.kesimpulan?.trim() || htmlToText(mikro) || htmlToText(makro);
      await tandaiDiproses(conn, o, it.order_item_id, ringkasan ? `Diagnosis PA: ${ringkasan}`.slice(0, 20000) : null);
    }
    return o;
  });
  kabarkan(o);
}

// =============================================================================
// MIKROBIOLOGI
// =============================================================================
const LABEL_KULTUR = { TUMBUH: 'Tumbuh kuman', TIDAK_TUMBUH: 'Tidak tumbuh kuman', KONTAMINASI: 'Kontaminasi' };

export async function simpanHasilMikro(orderId, items, user) {
  const o = await transaction(async (conn) => {
    const { o, itemIds } = await lockForResult(conn, orderId, 'MIKRO');

    // Validasi id antibiotik sekali untuk semua isolat.
    const abIds = [...new Set(items.flatMap((i) => (i.isolat ?? []).flatMap((x) => (x.sensitivitas ?? []).map((s) => s.antibiotik_id))))];
    if (abIds.length) {
      const ada = await query('SELECT id FROM antibiotik WHERE id IN (?)', [abIds], conn);
      if (ada.length !== abIds.length) throw BadRequest('Ada antibiotik yang tidak dikenal');
    }

    for (const it of items) {
      assertItem(itemIds, it.order_item_id);
      if (it.hasil_kultur !== 'TUMBUH' && it.isolat?.length) throw BadRequest('Isolat hanya boleh diisi bila hasil kultur "Tumbuh"');
      await query(
        `INSERT INTO hasil_mikro (order_item_id, spesimen, waktu_tanam, pewarnaan_gram, hasil_kultur, kesimpulan, catatan, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE spesimen = VALUES(spesimen), waktu_tanam = VALUES(waktu_tanam), pewarnaan_gram = VALUES(pewarnaan_gram),
           hasil_kultur = VALUES(hasil_kultur), kesimpulan = VALUES(kesimpulan), catatan = VALUES(catatan)`,
        [it.order_item_id, it.spesimen ?? null, it.waktu_tanam ?? null, it.pewarnaan_gram ?? null, it.hasil_kultur ?? null, it.kesimpulan ?? null, it.catatan ?? null, user.id],
        conn,
      );
      const hm = await queryOne('SELECT id FROM hasil_mikro WHERE order_item_id = ?', [it.order_item_id], conn);
      // Isolat diganti utuh (lebih sederhana & konsisten daripada diff per baris).
      await query('DELETE FROM mikro_isolat WHERE hasil_mikro_id = ?', [hm.id], conn);
      const namaOrg = [];
      for (const [idx, iso] of (it.isolat ?? []).entries()) {
        const r = await query(
          'INSERT INTO mikro_isolat (hasil_mikro_id, organisme, jumlah_koloni, is_esbl, is_mdro, urutan) VALUES (?, ?, ?, ?, ?, ?)',
          [hm.id, iso.organisme, iso.jumlah_koloni ?? null, iso.is_esbl ? 1 : 0, iso.is_mdro ? 1 : 0, idx],
          conn,
        );
        namaOrg.push(iso.organisme + (iso.is_mdro ? ' (MDRO)' : ''));
        const seen = new Set();
        for (const s of iso.sensitivitas ?? []) {
          if (seen.has(s.antibiotik_id)) throw BadRequest(`Antibiotik ganda pada isolat ${iso.organisme}`);
          seen.add(s.antibiotik_id);
          await query('INSERT INTO mikro_sensitivitas (isolat_id, antibiotik_id, interpretasi, mic) VALUES (?, ?, ?, ?)', [r.insertId, s.antibiotik_id, s.interpretasi, s.mic ?? null], conn);
        }
      }
      const parts = [it.hasil_kultur ? LABEL_KULTUR[it.hasil_kultur] : null, namaOrg.length ? `Isolat: ${namaOrg.join(', ')}` : null, it.kesimpulan ?? null].filter(Boolean);
      await tandaiDiproses(conn, o, it.order_item_id, parts.join('. ') || it.pewarnaan_gram || null);
    }
    return o;
  });
  kabarkan(o);
}

/**
 * ANTIBIOGRAM KUMULATIF (untuk PPRA / Komite PPI).
 * Mengikuti prinsip CLSI M39: hanya ISOLAT PERTAMA per pasien per organisme
 * dalam periode yang dihitung, dari order mikrobiologi yang sudah SELESAI.
 * Persentase sensitif = S / (S + I + R). Kombinasi dengan n < 30 ditandai
 * "data terbatas" (kurang andal secara statistik).
 *
 * @param {{ dari:string, sampai:string, spesimen?:string, unit_asal_id?:number }} q
 */
export async function antibiogram({ dari, sampai, spesimen, unit_asal_id }) {
  const where = ["o.jenis = 'MIKRO'", "o.status = 'SELESAI'", 'o.waktu_selesai >= ?', 'o.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [dari, sampai];
  if (spesimen) {
    where.push('hm.spesimen = ?');
    params.push(spesimen);
  }
  if (unit_asal_id) {
    where.push('k.unit_id = ?');
    params.push(unit_asal_id);
  }
  const rows = await query(
    `SELECT k.pasien_id, mi.id AS isolat_id, mi.organisme, o.waktu_selesai, s.interpretasi, a.id AS antibiotik_id, a.kode, a.nama, a.urutan
       FROM order_penunjang o
       JOIN kunjungan k ON k.id = o.kunjungan_id
       JOIN order_penunjang_item oi ON oi.order_id = o.id AND oi.status <> 'BATAL'
       JOIN hasil_mikro hm ON hm.order_item_id = oi.id
       JOIN mikro_isolat mi ON mi.hasil_mikro_id = hm.id
       JOIN mikro_sensitivitas s ON s.isolat_id = mi.id
       JOIN antibiotik a ON a.id = s.antibiotik_id
      WHERE ${where.join(' AND ')}
      ORDER BY o.waktu_selesai, mi.id`,
    params,
  );

  // Isolat pertama per pasien+organisme (nama organisme dinormalisasi huruf kecil).
  const pertama = new Map();
  for (const r of rows) {
    const key = `${r.pasien_id}|${r.organisme.trim().toLowerCase()}`;
    if (!pertama.has(key)) pertama.set(key, r.isolat_id);
  }
  const dipakai = new Set(pertama.values());

  const antibiotik = new Map();
  const org = new Map();
  for (const r of rows) {
    if (!dipakai.has(r.isolat_id)) continue;
    antibiotik.set(r.antibiotik_id, { id: r.antibiotik_id, kode: r.kode, nama: r.nama, urutan: r.urutan });
    const name = r.organisme.trim();
    const okey = name.toLowerCase();
    if (!org.has(okey)) org.set(okey, { organisme: name, isolat: new Set(), sel: new Map() });
    const o = org.get(okey);
    o.isolat.add(r.isolat_id);
    const c = o.sel.get(r.antibiotik_id) ?? { s: 0, i: 0, r: 0 };
    c[r.interpretasi.toLowerCase()] += 1;
    o.sel.set(r.antibiotik_id, c);
  }
  const abList = [...antibiotik.values()].sort((a, b) => a.urutan - b.urutan || a.nama.localeCompare(b.nama));
  const organisme = [...org.values()]
    .map((o) => ({
      organisme: o.organisme,
      jumlah_isolat: o.isolat.size,
      sel: Object.fromEntries(
        abList.map((ab) => {
          const c = o.sel.get(ab.id);
          if (!c) return [ab.kode, null];
          const n = c.s + c.i + c.r;
          return [ab.kode, { n, s: c.s, i: c.i, r: c.r, persen_s: n ? Math.round((c.s / n) * 100) : null, terbatas: n < 30 }];
        }),
      ),
    }))
    .sort((a, b) => b.jumlah_isolat - a.jumlah_isolat);
  return { dari, sampai, antibiotik: abList, organisme, total_isolat: dipakai.size };
}

// =============================================================================
// ENDOSKOPI
// =============================================================================
export async function simpanHasilEndoskopi(orderId, items, user) {
  const o = await transaction(async (conn) => {
    const { o, itemIds } = await lockForResult(conn, orderId, 'ENDOSKOPI');
    for (const it of items) {
      assertItem(itemIds, it.order_item_id);
      const temuan = (it.temuan ?? []).map((t) => ({ lokasi: String(t.lokasi).slice(0, 100), temuan: sanitizeHtml(t.temuan, 5000) }));
      await query(
        `INSERT INTO hasil_endoskopi (order_item_id, prosedur, indikasi, sedasi, temuan, kesimpulan, saran, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE prosedur = VALUES(prosedur), indikasi = VALUES(indikasi), sedasi = VALUES(sedasi),
           temuan = VALUES(temuan), kesimpulan = VALUES(kesimpulan), saran = VALUES(saran)`,
        [it.order_item_id, it.prosedur ?? null, it.indikasi ?? null, it.sedasi ?? null, JSON.stringify(temuan), it.kesimpulan ?? null, it.saran ?? null, user.id],
        conn,
      );
      const ringkasan = it.kesimpulan?.trim() || temuan.map((t) => `${t.lokasi}: ${htmlToText(t.temuan, 300)}`).join('; ');
      await tandaiDiproses(conn, o, it.order_item_id, ringkasan ? `Kesimpulan endoskopi: ${ringkasan}`.slice(0, 20000) : null);
    }
    return o;
  });
  kabarkan(o);
}

/**
 * Biopsi saat endoskopi → buat order Patologi Anatomi otomatis untuk kunjungan
 * yang sama, lalu tautkan ke hasil endoskopi.
 * @param {(conn, data, user) => Promise<{id:number,no_order:string}>} createOrderTx
 */
export async function buatBiopsi(orderId, { order_item_id, layanan_id, unit_tujuan_id, catatan }, user, createOrderTx) {
  return transaction(async (conn) => {
    const o = await queryOne('SELECT * FROM order_penunjang WHERE id = ? FOR UPDATE', [orderId], conn);
    if (!o) throw NotFound('Order penunjang');
    if (o.jenis !== 'ENDOSKOPI') throw BadRequest('Biopsi hanya dari order endoskopi');
    if (o.status === 'BATAL') throw Conflict('Order sudah dibatalkan');
    const item = await queryOne("SELECT id FROM order_penunjang_item WHERE id = ? AND order_id = ? AND status <> 'BATAL'", [order_item_id, orderId], conn);
    if (!item) throw BadRequest('Item order tidak ditemukan');
    const hasil = await queryOne('SELECT id, biopsi_order_id FROM hasil_endoskopi WHERE order_item_id = ? FOR UPDATE', [order_item_id], conn);
    if (hasil?.biopsi_order_id) throw Conflict('Biopsi untuk pemeriksaan ini sudah dikirim ke Patologi Anatomi');

    let unitId = unit_tujuan_id;
    if (!unitId) {
      const u = await queryOne("SELECT id FROM unit WHERE jenis = 'PA' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1", [], conn);
      if (!u) throw BadRequest('Belum ada unit Patologi Anatomi yang aktif');
      unitId = u.id;
    }
    const pa = await createOrderTx(
      conn,
      { kunjungan_id: o.kunjungan_id, jenis: 'PA', unit_tujuan_id: unitId, prioritas: o.prioritas, diagnosa_klinis: o.diagnosa_klinis, catatan: `Biopsi dari ${o.no_order}${catatan ? ` — ${catatan}` : ''}`, items: [layanan_id] },
      user,
    );
    if (hasil) await query('UPDATE hasil_endoskopi SET biopsi_order_id = ? WHERE id = ?', [pa.id, hasil.id], conn);
    else await query('INSERT INTO hasil_endoskopi (order_item_id, biopsi_order_id, created_by) VALUES (?, ?, ?)', [order_item_id, pa.id, user.id], conn);
    return pa;
  });
}

/** Daftar antibiotik aktif (untuk form uji sensitivitas). */
export function listAntibiotik() {
  return query('SELECT id, kode, nama, golongan FROM antibiotik WHERE aktif = 1 ORDER BY urutan, nama');
}
