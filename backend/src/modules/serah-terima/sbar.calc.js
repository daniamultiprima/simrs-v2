/**
 * SERAH TERIMA DINAS — fungsi MURNI (tanpa database): interval shift & penyusunan draf SBAR.
 *
 * Shift dinas keperawatan = master shift SDM (sdm_shift) yang dipetakan ke periode Douglas di
 * tabel keperawatan_shift (PAGI/SIANG/MALAM). "Tanggal dinas" = tanggal MULAI shift; shift yang jam
 * selesainya ≤ jam mulai melewati tengah malam (sama dengan aturan jadwal SDM, sdm/jadwal.logic.js).
 */
import { intervalShift } from '../sdm/jadwal.logic.js';

const pad = (n) => String(n).padStart(2, '0');
export const fmtDt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const fmtTgl = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const geserHari = (tanggal, n) => {
  const [y, m, d] = tanggal.split('-').map(Number);
  return fmtTgl(new Date(y, m - 1, d + n));
};

/**
 * Interval satu shift dinas pada tanggal dinas tertentu.
 * @param {string} tanggal YYYY-MM-DD
 * @param {{ jam_mulai:string, jam_selesai:string }} shift
 * @returns {{ mulai:Date, selesai:Date } | null}
 */
export function intervalDinas(tanggal, shift) {
  const iv = intervalShift({ tanggal, jam_mulai: shift.jam_mulai, jam_selesai: shift.jam_selesai, is_libur: 0 });
  return iv ? { mulai: iv.start, selesai: iv.end } : null;
}

/**
 * Shift dinas yang sedang berjalan pada `waktu`.
 * @param {Array<{ shift_id:number, jam_mulai:string, jam_selesai:string }>} shifts
 * @returns {{ tanggal:string, shift_id:number } | null}
 */
export function shiftSaatIni(shifts, waktu = new Date()) {
  const hariIni = fmtTgl(waktu);
  for (const tanggal of [hariIni, geserHari(hariIni, -1)]) {
    for (const s of shifts) {
      const iv = intervalDinas(tanggal, s);
      if (iv && waktu >= iv.mulai && waktu < iv.selesai) return { tanggal, shift_id: Number(s.shift_id) };
    }
  }
  return null;
}

/**
 * Shift penerima: shift dinas yang mulai paling awal SETELAH shift ini mulai (hari yang sama atau
 * hari berikutnya). Pagi → siang → malam → pagi (besok).
 * @returns {{ tanggal:string, shift_id:number, mulai:Date, selesai:Date } | null}
 */
export function shiftBerikutnya(shifts, tanggal, shiftId) {
  const ini = shifts.find((s) => Number(s.shift_id) === Number(shiftId));
  if (!ini) return null;
  const awal = intervalDinas(tanggal, ini);
  if (!awal) return null;
  let terbaik = null;
  for (const t of [tanggal, geserHari(tanggal, 1)]) {
    for (const s of shifts) {
      const iv = intervalDinas(t, s);
      if (!iv || iv.mulai <= awal.mulai) continue;
      if (!terbaik || iv.mulai < terbaik.mulai) terbaik = { tanggal: t, shift_id: Number(s.shift_id), ...iv };
    }
  }
  return terbaik;
}

// =============================================================================
// RISIKO JATUH (asesmen RISIKO_JATUH_MORSE / RISIKO_JATUH_HUMPTY — migrasi 140)
// =============================================================================
/**
 * @param {'RISIKO_JATUH_MORSE'|'RISIKO_JATUH_HUMPTY'} kode
 * @param {number|null} skor
 * @returns {{ instrumen:string, skor:number, level:'RENDAH'|'SEDANG'|'TINGGI' } | null}
 */
export function levelRisikoJatuh(kode, skor) {
  const n = Number(skor);
  if (skor == null || !Number.isFinite(n)) return null;
  if (kode === 'RISIKO_JATUH_MORSE') return { instrumen: 'Morse Fall Scale', skor: n, level: n >= 45 ? 'TINGGI' : n >= 25 ? 'SEDANG' : 'RENDAH' };
  if (kode === 'RISIKO_JATUH_HUMPTY') return { instrumen: 'Humpty Dumpty', skor: n, level: n >= 12 ? 'TINGGI' : 'RENDAH' };
  return null;
}

// =============================================================================
// DRAF SBAR
// =============================================================================
const LABEL_NEWS = { TINGGI: 'tinggi', SEDANG: 'sedang', RENDAH_SEDANG: 'rendah-sedang (ada parameter skor 3)', RENDAH: 'rendah' };
const jamDari = (s) => (s ? String(s).slice(11, 16) : '');
const tglJam = (s) => (s ? `${String(s).slice(8, 10)}/${String(s).slice(5, 7)} ${String(s).slice(11, 16)}` : '');

function teksTtv(t) {
  if (!t) return 'Belum ada pengukuran tanda vital.';
  const b = [];
  if (t.sistolik != null && t.diastolik != null) b.push(`TD ${t.sistolik}/${t.diastolik} mmHg`);
  if (t.nadi != null) b.push(`N ${t.nadi}x/mnt`);
  if (t.respirasi != null) b.push(`RR ${t.respirasi}x/mnt`);
  if (t.suhu != null) b.push(`S ${t.suhu}°C`);
  if (t.spo2 != null) b.push(`SpO₂ ${t.spo2}%${t.oksigen_tambahan ? ' dengan O₂' : ''}`);
  if (t.gcs_total != null) b.push(`GCS ${t.gcs_total}`);
  if (t.skala_nyeri != null) b.push(`nyeri ${t.skala_nyeri}/10`);
  const news = t.news2?.skor != null ? `; NEWS2 ${t.news2.skor} (risiko ${LABEL_NEWS[t.news2.risiko] ?? t.news2.risiko ?? '-'})` : '';
  return `TTV terakhir ${tglJam(t.waktu)}: ${b.join(', ') || '-'}${news}.`;
}

/**
 * Susun draf teks S/B/A/R dari data otomatis RME. Perawat penyerah dapat mengubahnya sebelum diserahkan.
 * @param {object} d hasil kumpulkanDataSbar()
 * @returns {{ situation:string, background:string, assessment:string, recommendation:string }}
 */
export function susunDrafSbar(d) {
  const p = d.pasien ?? {};
  const dx = (d.diagnosis ?? []).map((x) => `${x.nama ?? x.kode} (${x.kode})`);
  const mk = (d.masalah_keperawatan ?? []).map((m) => m.nama);
  const S = [
    `${p.nama ?? '-'} (RM ${p.no_rm ?? '-'}, ${p.jenis_kelamin ?? '-'}, ${p.umur ?? '-'}), ${p.bed ? `bed ${p.bed}` : (p.unit_nama ?? '')}, hari rawat ke-${p.hari_rawat ?? '-'}, DPJP ${p.dpjp_nama ?? '-'}.`,
    dx.length ? `Diagnosis medis: ${dx.join('; ')}.` : 'Diagnosis medis belum dicatat.',
    mk.length ? `Masalah keperawatan aktif: ${mk.join('; ')}.` : null,
  ];
  const al = (d.alergi ?? []).map((a) => `${a.nama_zat}${a.reaksi ? ` (${a.reaksi})` : ''}${a.kritikalitas === 'TINGGI' ? ' [kritikalitas tinggi]' : ''}`);
  const rj = d.risiko_jatuh;
  const B = [
    `Masuk ${p.tanggal_masuk ? tglJam(p.tanggal_masuk) : '-'}${p.cara_masuk ? ` melalui ${p.cara_masuk}` : ''}${p.keluhan_utama ? `, keluhan utama: ${p.keluhan_utama}` : ''}.`,
    al.length ? `ALERGI: ${al.join(', ')}.` : p.alergi_teks ? `ALERGI: ${p.alergi_teks}.` : p.alergi_nka ? 'Tidak ada alergi (sudah dikaji).' : 'Status alergi belum dikaji.',
    rj ? `Risiko jatuh ${rj.level} (${rj.instrumen} skor ${rj.skor}, ${tglJam(rj.waktu)}).` : 'Risiko jatuh belum dinilai.',
  ];
  const ob = d.obat ?? {};
  const ktg = d.ketergantungan;
  const ev = d.evaluasi_terakhir;
  const A = [
    teksTtv(d.ttv),
    ktg ? `Ketergantungan: ${ktg.kategori.toLowerCase()} care (${ktg.tanggal}, shift ${ktg.shift}).` : 'Klasifikasi ketergantungan belum dinilai.',
    `Obat diberikan pada shift ini: ${ob.diberikan_shift_ini ?? 0} dosis.`,
    ev ? `Evaluasi askep terakhir (${tglJam(ev.waktu)}): A: ${ev.a || (ev.status_masalah ? `masalah ${ev.status_masalah.replaceAll('_', ' ').toLowerCase()}` : '-')}.` : null,
  ];
  const R = [];
  if (ob.terlambat?.length) R.push(`Dosis TERLAMBAT belum diberikan: ${ob.terlambat.map((o) => `${o.nama_obat} ${o.dosis ?? ''} (${tglJam(o.waktu_jadwal)})`).join('; ')}.`);
  if (ob.sisa_shift_ini?.length) R.push(`Obat belum diberikan hingga akhir shift ini: ${ob.sisa_shift_ini.map((o) => `${jamDari(o.waktu_jadwal)} ${o.nama_obat} ${o.dosis ?? ''}`).join('; ')}.`);
  if (ob.jatuh_tempo_berikut?.length) {
    R.push(`Obat jatuh tempo shift berikutnya: ${ob.jatuh_tempo_berikut.map((o) => `${jamDari(o.waktu_jadwal)} ${o.nama_obat} ${o.dosis ?? ''}${o.rute ? ` ${o.rute}` : ''}${o.is_high_alert ? ' [HIGH-ALERT]' : ''}`).join('; ')}.`);
  } else R.push('Tidak ada obat terjadwal pada shift berikutnya.');
  if (d.penunjang_tertunda?.length) R.push(`Pantau order penunjang: ${d.penunjang_tertunda.map((o) => `${o.jenis} ${o.no_order} (${o.status.toLowerCase()}${o.prioritas === 'CITO' ? ', CITO' : ''})`).join('; ')}.`);
  if (d.konsul_tertunda?.length) R.push(`Konsul belum dijawab: ${d.konsul_tertunda.map((k) => `${k.tujuan} (${k.status.toLowerCase()})`).join('; ')}.`);
  if (d.tugas_tertunda?.length) R.push(`Intervensi keperawatan belum dilaksanakan pada shift ini: ${d.tugas_tertunda.map((t) => t.diagnosa).join('; ')}.`);
  if (rj?.level === 'TINGGI') R.push('Lanjutkan pencegahan risiko jatuh tinggi (penanda, pagar tempat tidur, bel dalam jangkauan).');
  if (d.ttv?.news2?.risiko && ['TINGGI', 'SEDANG'].includes(d.ttv.news2.risiko)) R.push('NEWS2 sedang/tinggi: tingkatkan frekuensi observasi & laporkan ke DPJP/RRT sesuai protokol.');
  const gabung = (arr) => arr.filter(Boolean).join('\n');
  return { situation: gabung(S), background: gabung(B), assessment: gabung(A), recommendation: gabung(R) };
}
