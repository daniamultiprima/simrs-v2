/**
 * MESIN DISTRIBUSI JASA PELAYANAN (fungsi murni — tanpa DB, diuji di tests/jaspel.test.js).
 *
 * Alur per tindakan:
 *   nilai = komponen jasa_pelayanan tarif × qty × persen_dibagi%
 *   aturan = yang PALING SPESIFIK cocok (layanan 4 > kategori layanan 2 > unit 1; seri → id terkecil);
 *            tanpa aturan cocok → 100% ke PELAKSANA (perilaku lama, tanpa persentase per periode).
 *   setiap porsi peran:
 *     PELAKSANA / DPJP / OPERATOR / ANESTESI → pegawai yang tertaut ke nakes tsb (sdm_pegawai.nakes_id);
 *        peran tidak terisi di data (mis. tanpa dokter anestesi) → masuk KEBERSAMAAN;
 *        nakes bukan pegawai penerima gaji periode ini → TIDAK TERSALUR (dilaporkan per nakes_id, mis. dokter
 *        mitra — disalurkan terpisah dengan pemotongan PPh 21 bukan pegawai lewat jaspel/mitra.js).
 *     TIM_UNIT  → pegawai unit tindakan (opsional disaring profesi nakes) dibagi menurut poin;
 *        tidak ada anggota/poin → KEBERSAMAAN.
 *     KEBERSAMAAN → dikumpulkan lalu dibagi ke SEMUA pegawai penerima menurut poin.
 * Pembulatan: hasil per pegawai & per baris tidak-tersalur dibulatkan ke rupiah dengan metode
 * sisa terbesar (largest remainder) → Σ hasil + Σ tidak tersalur = total pool (rupiah bulat) persis.
 */

/** Alasan baris tidak tersalur untuk nakes non-pegawai (dokter mitra) — dipakai jaspel/mitra.js. */
export const ALASAN_MITRA = 'Nakes bukan pegawai penerima gaji periode ini';

export const PERAN = ['PELAKSANA', 'DPJP', 'OPERATOR', 'ANESTESI', 'TIM_UNIT', 'KEBERSAMAAN'];
export const PERAN_LABEL = {
  PELAKSANA: 'Pelaksana tindakan',
  DPJP: 'DPJP kunjungan',
  OPERATOR: 'Dokter operator',
  ANESTESI: 'Dokter anestesi',
  TIM_UNIT: 'Tim unit (dibagi poin)',
  KEBERSAMAAN: 'Kebersamaan RS (dibagi poin)',
};

/** Skor kekhususan aturan terhadap tindakan; -1 = tidak cocok. */
export function skorAturan(a, t) {
  if (a.layanan_id != null && Number(a.layanan_id) !== Number(t.layanan_id)) return -1;
  if (a.kategori_layanan && a.kategori_layanan !== t.kategori) return -1;
  if (a.unit_id != null && Number(a.unit_id) !== Number(t.unit_id)) return -1;
  return (a.layanan_id != null ? 4 : 0) + (a.kategori_layanan ? 2 : 0) + (a.unit_id != null ? 1 : 0);
}

export function pilihAturan(aturan, t) {
  let best = null;
  let bestSkor = -1;
  for (const a of aturan) {
    const s = skorAturan(a, t);
    if (s > bestSkor || (s === bestSkor && s >= 0 && best && Number(a.id) < Number(best.id))) {
      best = a;
      bestSkor = s;
    }
  }
  return bestSkor >= 0 ? best : null;
}

/** Poin pegawai = Σ bobot × nilai faktor aktif (nilai khusus → ref grade/jabatan → default). */
export function hitungPoin(peg, faktor, ref, khusus) {
  let poin = 0;
  const rincian = {};
  for (const f of faktor) {
    let nilai = khusus?.get(`${peg.id}:${f.id}`);
    if (nilai == null && f.sumber === 'GRADE' && peg.grade_id != null) nilai = ref?.get(`${f.id}:GRADE:${peg.grade_id}`);
    if (nilai == null && f.sumber === 'JABATAN' && peg.jabatan_id != null) nilai = ref?.get(`${f.id}:JABATAN:${peg.jabatan_id}`);
    if (nilai == null) nilai = Number(f.nilai_default ?? 0);
    rincian[f.kode] = Number(nilai);
    poin += Number(f.bobot) * Number(nilai);
  }
  return { poin: Math.round(poin * 10_000) / 10_000, rincian };
}

/**
 * Bulatkan daftar nilai pecahan ke bilangan bulat dengan total = Math.round(Σ nilai)
 * (sisa terbesar). Nilai negatif tidak didukung (jasa selalu ≥ 0).
 */
export function bulatkanSisaTerbesar(nilai) {
  const total = Math.round(nilai.reduce((a, v) => a + v, 0));
  const dasar = nilai.map((v) => Math.floor(v + 1e-9));
  let sisa = total - dasar.reduce((a, v) => a + v, 0);
  const urut = nilai.map((v, i) => [v - Math.floor(v + 1e-9), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; sisa > 0 && k < urut.length; k++, sisa--) dasar[urut[k][1]] += 1;
  return dasar;
}

/**
 * @param {{
 *   tindakan: { id, layanan_id, kategori, unit_id, jasa, pelaksana_id, dpjp_id, operator_id, anestesi_id }[],
 *   aturan: { id, nama, layanan_id, kategori_layanan, unit_id, peran: { peran, profesi, persen }[] }[],
 *   pegawai: { id, nama, nip, unit_id, nakes_id, profesi, poin }[],
 *   persenDibagi: number,
 *   namaNakes?: Map<number,string>,
 * }} input   `jasa` = komponen jasa pelayanan × qty (rupiah, sebelum persen_dibagi)
 */
export function distribusi({ tindakan, aturan, pegawai, persenDibagi, namaNakes = new Map() }) {
  const faktor = Number(persenDibagi) / 100;
  const byNakes = new Map(pegawai.filter((p) => p.nakes_id != null).map((p) => [Number(p.nakes_id), p]));
  const acc = new Map(pegawai.map((p) => [p.id, { langsung: 0, tim: 0, kebersamaan: 0, tindakan: new Set() }]));
  const tidak = new Map(); // kunci alasan → { alasan, nama, nominal }
  const perAturan = new Map();
  let kebersamaan = 0;
  let totalJasa = 0;

  const tambahTidak = (alasan, nama, v, nakesId = null) => {
    const k = nakesId != null ? `${alasan}|#${nakesId}` : `${alasan}|${nama}`;
    if (!tidak.has(k)) tidak.set(k, { alasan, nama, nominal: 0, ...(nakesId != null ? { nakes_id: nakesId } : {}) });
    tidak.get(k).nominal += v;
  };
  const bagiPoin = (anggota, v, bucket, tid) => {
    const totalPoin = anggota.reduce((a, p) => a + Number(p.poin), 0);
    if (!anggota.length || totalPoin <= 0) return false;
    for (const p of anggota) {
      const a = acc.get(p.id);
      a[bucket] += (v * Number(p.poin)) / totalPoin;
      if (tid != null) a.tindakan.add(tid);
    }
    return true;
  };

  for (const t of tindakan) {
    const jasa = Number(t.jasa) || 0;
    if (jasa <= 0) continue;
    totalJasa += jasa;
    const nilai = jasa * faktor;
    const a = pilihAturan(aturan, t);
    const porsi = a ? a.peran : [{ peran: 'PELAKSANA', persen: 100 }];
    const kunciAturan = a ? a.id : 0;
    if (!perAturan.has(kunciAturan)) perAturan.set(kunciAturan, { aturan_id: a?.id ?? null, nama: a?.nama ?? 'Tanpa aturan → pelaksana 100%', tindakan: 0, nominal: 0 });
    const pa = perAturan.get(kunciAturan);
    pa.tindakan++;
    pa.nominal += nilai;
    for (const pr of porsi) {
      const v = (nilai * Number(pr.persen)) / 100;
      if (pr.peran === 'KEBERSAMAAN') {
        kebersamaan += v;
        continue;
      }
      if (pr.peran === 'TIM_UNIT') {
        const anggota = pegawai.filter((p) => Number(p.unit_id) === Number(t.unit_id) && (!pr.profesi || p.profesi === pr.profesi));
        if (!bagiPoin(anggota, v, 'tim', t.id)) kebersamaan += v;
        continue;
      }
      const nakesId = { PELAKSANA: t.pelaksana_id, DPJP: t.dpjp_id, OPERATOR: t.operator_id ?? t.pelaksana_id, ANESTESI: t.anestesi_id }[pr.peran];
      if (nakesId == null) {
        kebersamaan += v; // peran tidak terisi pada tindakan ini
        continue;
      }
      const p = byNakes.get(Number(nakesId));
      if (!p) {
        tambahTidak(ALASAN_MITRA, namaNakes.get(Number(nakesId)) ?? `Nakes #${nakesId}`, v, Number(nakesId));
        continue;
      }
      const x = acc.get(p.id);
      x.langsung += v;
      x.tindakan.add(t.id);
    }
  }
  if (kebersamaan > 0 && !bagiPoin(pegawai, kebersamaan, 'kebersamaan', null)) tambahTidak('Tidak ada pegawai berpoin untuk porsi kebersamaan', '-', kebersamaan);

  // Pembulatan bersama: per pegawai (total) + per baris tidak tersalur.
  const pegList = pegawai.filter((p) => {
    const a = acc.get(p.id);
    return a.langsung + a.tim + a.kebersamaan > 0;
  });
  const tidakList = [...tidak.values()];
  const exact = [...pegList.map((p) => { const a = acc.get(p.id); return a.langsung + a.tim + a.kebersamaan; }), ...tidakList.map((x) => x.nominal)];
  const bulat = bulatkanSisaTerbesar(exact);
  const hasil = pegList.map((p, i) => {
    const a = acc.get(p.id);
    const total = bulat[i];
    // Rincian per porsi mengikuti total yang sudah dibulatkan (tidak pernah negatif).
    const langsung = Math.min(Math.round(a.langsung), total);
    const tim = Math.min(Math.round(a.tim), total - langsung);
    return {
      pegawai_id: p.id,
      nama: p.nama,
      nip: p.nip ?? null,
      unit_nama: p.unit_nama ?? null,
      jabatan_nama: p.jabatan_nama ?? null,
      poin: Number(p.poin),
      langsung,
      tim,
      kebersamaan: total - langsung - tim,
      total,
      jumlah_tindakan: a.tindakan.size,
    };
  }).sort((x, y) => y.total - x.total || String(x.nama).localeCompare(String(y.nama)));
  const tidakTersalur = tidakList.map((x, i) => ({ ...x, nominal: bulat[pegList.length + i] }));
  const totalPool = bulat.reduce((s, v) => s + v, 0);
  const totalTidak = tidakTersalur.reduce((s, x) => s + x.nominal, 0);
  return {
    total_jasa: Math.round(totalJasa * 100) / 100,
    total_pool: totalPool,
    total_tersalur: totalPool - totalTidak,
    total_tidak_tersalur: totalTidak,
    jumlah_tindakan: tindakan.filter((t) => Number(t.jasa) > 0).length,
    per_aturan: [...perAturan.values()].map((x) => ({ ...x, nominal: Math.round(x.nominal) })).sort((a, b) => b.nominal - a.nominal),
    tidak_tersalur: tidakTersalur,
    hasil,
  };
}

/** Validasi porsi peran satu aturan → pesan galat atau null. */
export function cekPorsi(peran) {
  if (!Array.isArray(peran) || !peran.length) return 'Isi minimal satu porsi peran';
  const total = peran.reduce((a, p) => a + Number(p.persen || 0), 0);
  if (Math.abs(total - 100) > 0.001) return `Total porsi peran harus 100% (sekarang ${Math.round(total * 100) / 100}%)`;
  const kunci = new Set();
  for (const p of peran) {
    const k = `${p.peran}|${p.peran === 'TIM_UNIT' ? (p.profesi ?? '') : ''}`;
    if (kunci.has(k)) return `Peran ${PERAN_LABEL[p.peran] ?? p.peran}${p.profesi ? ` (${p.profesi})` : ''} tercantum lebih dari sekali`;
    kunci.add(k);
    if (p.profesi && p.peran !== 'TIM_UNIT') return 'Saringan profesi hanya untuk peran Tim unit';
  }
  return null;
}
