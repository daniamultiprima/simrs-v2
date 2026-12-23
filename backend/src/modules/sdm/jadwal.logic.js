/**
 * LOGIKA PEMERIKSAAN JADWAL DINAS (fungsi murni, mudah diuji).
 *
 *  ERROR    : dua shift yang jam kerjanya tumpang tindih untuk pegawai yang sama
 *  PERINGATAN:
 *   - jeda istirahat antar shift < MIN_ISTIRAHAT_JAM (default 8 jam)
 *   - total jam kerja dalam satu minggu ISO > MAKS_JAM_MINGGU (default 40 jam)
 */

const pad = (n) => String(n).padStart(2, '0');

/** "2026-11-03" + "07:00:00" → Date lokal. */
function at(tanggal, jam) {
  const [y, m, d] = tanggal.split('-').map(Number);
  const [hh, mm] = String(jam).split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm || 0, 0);
}

/**
 * Ubah baris jadwal menjadi interval waktu kerja.
 * Shift yang jam selesainya ≤ jam mulai dianggap melewati tengah malam.
 * @param {{ tanggal:string, jam_mulai:string|null, jam_selesai:string|null, is_libur:number|boolean, kode?:string }} j
 * @returns {{ start: Date, end: Date } | null}
 */
export function intervalShift(j) {
  if (j.is_libur || !j.jam_mulai || !j.jam_selesai) return null;
  const start = at(j.tanggal, j.jam_mulai);
  const end = at(j.tanggal, j.jam_selesai);
  if (end <= start) end.setDate(end.getDate() + 1);
  return { start, end };
}

/** Minggu ISO "2026-W45" dari Date. */
export function isoWeek(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${pad(week)}`;
}

/**
 * Periksa semua jadwal SATU pegawai.
 * @param {Array} rows jadwal pegawai (sudah termasuk data shift)
 * @param {{ minIstirahatJam:number, maksJamMinggu:number }} opt
 * @returns {{ errors: {tanggal:string,pesan:string}[], warnings: {tanggal:string,pesan:string}[] }}
 */
export function periksaJadwal(rows, { minIstirahatJam = 8, maksJamMinggu = 40 } = {}) {
  const errors = [];
  const warnings = [];
  const iv = rows
    .map((r) => ({ r, i: intervalShift(r) }))
    .filter((x) => x.i)
    .sort((a, b) => a.i.start - b.i.start);

  for (let k = 1; k < iv.length; k++) {
    const prev = iv[k - 1];
    const cur = iv[k];
    if (cur.i.start < prev.i.end) {
      errors.push({ tanggal: cur.r.tanggal, pesan: `Shift ${cur.r.kode ?? ''} bertabrakan dengan shift ${prev.r.kode ?? ''} (${prev.r.tanggal})` });
    } else {
      const jeda = (cur.i.start - prev.i.end) / 3_600_000;
      if (jeda < minIstirahatJam) {
        warnings.push({ tanggal: cur.r.tanggal, pesan: `Jeda istirahat hanya ${jeda.toFixed(1)} jam sebelum shift ${cur.r.kode ?? ''}` });
      }
    }
  }

  const perMinggu = new Map();
  for (const { i, r } of iv) {
    const w = isoWeek(i.start);
    const cur = perMinggu.get(w) ?? { jam: 0, tanggal: r.tanggal };
    cur.jam += (i.end - i.start) / 3_600_000;
    perMinggu.set(w, cur);
  }
  for (const [w, v] of perMinggu) {
    if (v.jam > maksJamMinggu) warnings.push({ tanggal: v.tanggal, pesan: `Total ${v.jam.toFixed(1)} jam pada minggu ${w} (batas ${maksJamMinggu} jam)` });
  }
  return { errors, warnings };
}
