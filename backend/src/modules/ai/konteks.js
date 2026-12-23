/**
 * KONTEKS KLINIS KUNJUNGAN UNTUK PROMPT AI — dibangun HANYA dari kolom klinis (lihat pseudonim.js).
 *
 * Sumber: dataResume() (rme/resume.js — diagnosis, prosedur, tindakan, penunjang tervalidasi, obat,
 * resume, asesmen awal, TTV) + CPPT. Waktu ditulis relatif ("hari ke-2 08:30"), bukan tanggal kalender.
 * Identitas (nama, NIK, No. RM, No. BPJS, alamat, telepon, tanggal lahir) & nama nakes dikembalikan
 * terpisah sebagai `identitas` untuk penyamaran teks bebas & pemeriksaan kebocoran.
 */
import { query } from '../../db/pool.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { dataResume } from '../rme/resume.js';
import { samarkanTeks, umurRingkas } from './pseudonim.js';

const MAKS_CPPT = 30;
const parse = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);

/** "hari ke-N HH:MM" relatif terhadap awal kunjungan. */
export function waktuRelatif(waktu, awal) {
  const w = parse(waktu);
  const a = parse(awal);
  if (!w || !a || Number.isNaN(w.getTime()) || Number.isNaN(a.getTime())) return '';
  const hariAwal = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
  const hariW = new Date(w.getFullYear(), w.getMonth(), w.getDate()).getTime();
  const ke = Math.round((hariW - hariAwal) / 86_400_000) + 1;
  return `hari ke-${ke} ${String(w.getHours()).padStart(2, '0')}:${String(w.getMinutes()).padStart(2, '0')}`;
}

const teksResume = (data) =>
  data && typeof data === 'object'
    ? Object.entries(data)
        .filter(([k, v]) => !k.startsWith('_') && typeof v === 'string' && v.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(v))
        .map(([k, v]) => `- ${k.replace(/_/g, ' ')}: ${v.trim()}`)
        .join('\n')
    : '';

/**
 * @param {number} kid
 * @param {{ sertakanKode?: boolean, sertakanCppt?: boolean }} [o]
 * @returns {Promise<{ teks:string, identitas:object, pasien:{ jenis_kelamin:string|null, tanggal_lahir:string|null }, kunjungan:object }>}
 */
export async function konteksKunjungan(kid, { sertakanKode = true, sertakanCppt = true } = {}) {
  const d = await dataResume(kid);
  const k = d.kunjungan;
  const cppt = sertakanCppt
    ? await query(
        `SELECT c.waktu, c.profesi, c.subjective, c.objective, c.assessment, c.plan, c.instruksi, ${NAMA_NAKES_SQL('n')} AS penulis
           FROM cppt c JOIN nakes n ON n.id = c.penulis_id WHERE c.kunjungan_id = ? AND c.deleted_at IS NULL ORDER BY c.waktu DESC LIMIT ?`,
        [kid, MAKS_CPPT],
      )
    : [];
  const identitas = {
    nama: k.pasien_nama, nik: k.nik, no_rm: k.no_rm, no_bpjs: k.no_bpjs, no_hp: k.no_hp, alamat: k.alamat, tanggal_lahir: k.tanggal_lahir ? String(k.tanggal_lahir).slice(0, 10) : null,
    nama_lain: [k.dokter_nama, ...cppt.map((c) => c.penulis)].filter(Boolean),
  };
  const awal = k.waktu_mulai ?? k.waktu_daftar;
  const s = (t) => samarkanTeks(t, identitas);
  const bag = [];
  bag.push(`Pasien: ${k.jenis_kelamin === 'L' ? 'laki-laki' : k.jenis_kelamin === 'P' ? 'perempuan' : 'jenis kelamin tidak tercatat'}, umur ${umurRingkas(k.umur)}.`);
  bag.push(`Jenis kunjungan: ${k.jenis === 'RI' ? 'rawat inap' : k.jenis === 'IGD' ? 'gawat darurat' : 'rawat jalan'}${k.unit_nama ? ` (${k.unit_nama})` : ''}${d.lama_rawat ? `, lama rawat ${d.lama_rawat} hari` : ''}.`);
  if (k.keluhan_utama) bag.push(`Keluhan utama: ${s(k.keluhan_utama)}`);
  if (d.triase?.keluhan) bag.push(`Triase: P${d.triase.level}, keluhan ${s(d.triase.keluhan)}`);
  if (k.alergi) bag.push(`Alergi tercatat: ${s(k.alergi)}`);
  if (d.asesmen_awal?.data) bag.push(`Asesmen awal medis:\n${s(teksResume(d.asesmen_awal.data))}`);
  const ttv = (t, label) => t && bag.push(`${label}: ${[t.sistolik && `TD ${t.sistolik}/${t.diastolik ?? '-'} mmHg`, t.nadi && `nadi ${t.nadi}x/mnt`, t.respirasi && `napas ${t.respirasi}x/mnt`, t.suhu && `suhu ${t.suhu}°C`, t.spo2 && `SpO2 ${t.spo2}%`, t.kesadaran && `kesadaran ${t.kesadaran}`].filter(Boolean).join(', ')}`);
  ttv(d.ttv_awal, 'Tanda vital awal');
  ttv(d.ttv_akhir, 'Tanda vital terakhir');
  if (d.diagnosa.length) {
    bag.push(`Diagnosis tercatat dokter:\n${d.diagnosa.map((x) => `- ${x.tipe.toLowerCase()}: ${sertakanKode ? `${x.icd10_kode} ` : ''}${x.icd10_nama}${x.keterangan ? ` (${s(x.keterangan)})` : ''}`).join('\n')}`);
  }
  if (d.prosedur.length) bag.push(`Prosedur tercatat:\n${d.prosedur.map((x) => `- ${sertakanKode ? `${x.icd9_kode} ` : ''}${x.icd9_nama}`).join('\n')}`);
  if (d.tindakan.length) bag.push(`Tindakan/layanan:\n${[...new Set(d.tindakan.map((x) => x.layanan_nama))].slice(0, 40).map((n) => `- ${n}`).join('\n')}`);
  const pen = d.penunjang.filter((p) => p.status === 'SELESAI');
  if (pen.length) {
    bag.push(
      `Hasil penunjang (tervalidasi):\n${pen
        .slice(0, 40)
        .map((p) => {
          const lab = (p.hasil_lab ?? []).map((h) => `${h.parameter} ${h.nilai}${h.satuan ? ` ${h.satuan}` : ''}${h.flag && h.flag !== 'N' ? ` (${h.flag})` : ''}`).join('; ');
          return `- ${p.jenis === 'LAB' ? 'Lab' : 'Radiologi'} ${p.layanan_nama}: ${s([lab, p.hasil_teks, p.kesan && `kesan: ${p.kesan}`].filter(Boolean).join(' | ')) || '-'}`;
        })
        .join('\n')}`,
    );
  }
  if (d.obat_selama_dirawat.length) bag.push(`Obat selama perawatan: ${[...new Set(d.obat_selama_dirawat.map((o) => `${o.obat}${o.kekuatan ? ` ${o.kekuatan}` : ''}`))].slice(0, 40).join(', ')}`);
  if (d.obat_pulang.length) bag.push(`Obat pulang: ${d.obat_pulang.map((o) => `${o.obat}${o.kekuatan ? ` ${o.kekuatan}` : ''} ${o.signa ?? ''}`.trim()).join('; ')}`);
  if (d.resume?.data) bag.push(`Resume medis dokter:\n${s(teksResume(d.resume.data))}`);
  if (cppt.length) {
    bag.push(
      `CPPT (terbaru di atas):\n${cppt
        .map((c) => `[${waktuRelatif(c.waktu, awal)} · ${String(c.profesi).toLowerCase()}] ${s(['subjective', 'objective', 'assessment', 'plan', 'instruksi'].filter((f) => c[f]).map((f) => `${f[0].toUpperCase()}: ${c[f]}`).join(' | '))}`)
        .join('\n')}`,
    );
  }
  if (k.keadaan_pulang_nama || k.cara_pulang_nama) bag.push(`Status pulang: ${[k.keadaan_pulang_nama, k.cara_pulang_nama].filter(Boolean).join(', ')}`);
  return {
    teks: bag.join('\n\n'),
    identitas,
    pasien: { jenis_kelamin: k.jenis_kelamin ?? null, tanggal_lahir: identitas.tanggal_lahir },
    kunjungan: { id: k.id, jenis: k.jenis, waktu_daftar: k.waktu_daftar, pasien_id: k.pasien_id, status: k.status },
  };
}
