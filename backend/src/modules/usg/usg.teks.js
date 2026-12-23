/**
 * Ringkasan teks laporan USG (fungsi MURNI) — dipakai untuk:
 *   - order_penunjang_item.hasil_teks / kesan (layanan USG radiologi),
 *   - kia_anc.usg_hasil (maks 1000 karakter),
 *   - tampilan ringkas di riwayat.
 */
import { LABEL_ANATOMI, ORGAN_ABDOMEN, teksUk } from './usg.rumus.js';

export const LABEL_JENIS = { OBSTETRI: 'USG Obstetri', GINEKOLOGI: 'USG Ginekologi', ABDOMEN: 'USG Abdomen', LAINNYA: 'USG' };
export const LABEL_PRESENTASI = { KEPALA: 'presentasi kepala', BOKONG: 'presentasi bokong', LINTANG: 'letak lintang', OBLIK: 'letak oblik', BELUM_DINILAI: 'presentasi belum dapat dinilai' };
export const LABEL_PLASENTA = { ANTERIOR: 'anterior', POSTERIOR: 'posterior', FUNDUS: 'fundus', LATERAL_KANAN: 'lateral kanan', LATERAL_KIRI: 'lateral kiri' };
const koma = (v, d = 1) => (v === null || v === undefined || v === '' ? null : Number(v).toFixed(d).replace('.', ','));
const tgl = (s) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '-');
const kalimat = (arr) => arr.filter(Boolean).join('. ').replace(/\.\./g, '.');
const p = (c) => (c ? ` (p${c.p})` : '');

function teksObstetri(d, h) {
  const janin = d.janin ?? [];
  const bag = [];
  const jml = janin.length;
  const lokasi = d.lokasi === 'EKTOPIK' ? 'ekstrauterin (ektopik)' : d.lokasi === 'BELUM_TERLIHAT' ? 'lokasi belum terlihat' : 'intrauterin';
  bag.push(`Kehamilan ${jml > 1 ? `${jml === 2 ? 'gemelli' : `kembar ${jml}`}${d.korionisitas ? ` ${d.korionisitas}` : ''}` : 'tunggal'} ${lokasi}`);
  janin.forEach((j, i) => {
    const hj = h?.janin?.[i] ?? {};
    const pre = jml > 1 ? `Janin ${hj.label ?? j.label ?? i + 1}: ` : '';
    const hidup = j.aktivitas_jantung === 'TIDAK_ADA' ? 'aktivitas jantung tidak tampak' : j.aktivitas_jantung === 'ADA' || j.djj ? `hidup${j.djj ? `, DJJ ${j.djj}/menit` : ''}` : null;
    const ukur = [
      j.msd_mm != null && `GS (MSD) ${koma(j.msd_mm)} mm`,
      j.crl_mm != null && `CRL ${koma(j.crl_mm)} mm ~ ${teksUk(hj.uk_crl_hari)} mg`,
      j.nt_mm != null && `NT ${koma(j.nt_mm)} mm`,
      j.bpd_mm != null && `BPD ${koma(j.bpd_mm)} mm${p(hj.centil?.bpd)}`,
      j.hc_mm != null && `HC ${koma(j.hc_mm)} mm${p(hj.centil?.hc)}`,
      j.ac_mm != null && `AC ${koma(j.ac_mm)} mm${p(hj.centil?.ac)}`,
      j.fl_mm != null && `FL ${koma(j.fl_mm)} mm${p(hj.centil?.fl)}`,
    ].filter(Boolean);
    const tbj = hj.tbj ? `TBJ ${hj.tbj.gram} g${p(hj.centil?.tbj)}` : null;
    const kelainan = Object.entries(j.anatomi ?? {}).filter(([, v]) => v === 'KELAINAN').map(([k]) => LABEL_ANATOMI[k] ?? k);
    const dinilai = Object.values(j.anatomi ?? {}).filter((v) => v === 'NORMAL').length;
    bag.push(`${pre}${[hidup, j.presentasi ? LABEL_PRESENTASI[j.presentasi] : null].filter(Boolean).join(', ') || 'janin'}${ukur.length ? `; ${ukur.join(', ')}` : ''}${hj.uk_komposit_hari && hj.uk_crl_hari == null ? ` (UK biometri ${teksUk(hj.uk_komposit_hari)} mg)` : ''}${tbj ? `; ${tbj}` : ''}${j.sdp_cm != null && jml > 1 ? `; SDP ${koma(j.sdp_cm)} cm` : ''}${j.jenis_kelamin === 'L' ? '; jenis kelamin laki-laki' : j.jenis_kelamin === 'P' ? '; jenis kelamin perempuan' : ''}`);
    if (kelainan.length) bag.push(`${pre}kelainan: ${kelainan.join(', ')}${j.anomali_catatan ? ` — ${j.anomali_catatan}` : ''}`);
    else if (dinilai) bag.push(`${pre}survei anatomi ${dinilai} struktur dalam batas normal${j.anomali_catatan ? ` (${j.anomali_catatan})` : ''}`);
    if (j.ua_pi != null || j.ua_edf) bag.push(`${pre}Doppler a. umbilikalis${j.ua_pi != null ? ` PI ${koma(j.ua_pi, 2)}` : ''}${j.ua_edf ? `, EDF ${j.ua_edf === 'NORMAL' ? 'positif' : j.ua_edf.toLowerCase()}` : ''}${j.mca_pi != null ? `; MCA PI ${koma(j.mca_pi, 2)}` : ''}`);
  });
  const pl = d.plasenta ?? {};
  if (pl.lokasi || pl.grade != null || pl.menutupi_ostium || pl.jarak_ostium_mm != null) {
    bag.push(`Plasenta ${[pl.lokasi ? LABEL_PLASENTA[pl.lokasi] : null, pl.grade != null ? `grade ${['0', 'I', 'II', 'III'][pl.grade]}` : null].filter(Boolean).join(' ')}${pl.menutupi_ostium ? ', menutupi OUI' : pl.jarak_ostium_mm != null ? `, tepi bawah ${pl.jarak_ostium_mm} mm dari OUI` : ''}${pl.kelainan ? `, ${pl.kelainan}` : ''}`);
  }
  const c = d.cairan ?? {};
  if (h?.afi_cm != null || c.sdp_cm != null || c.kualitatif) {
    bag.push(`Ketuban ${c.kualitatif ? { CUKUP: 'cukup', KURANG: 'kurang', BERLEBIH: 'berlebih' }[c.kualitatif] : ''}${h?.afi_cm != null ? ` (AFI ${koma(h.afi_cm)} cm)` : c.sdp_cm != null ? ` (SDP ${koma(c.sdp_cm)} cm)` : ''}`.replace('Ketuban  (', 'Ketuban ('));
  }
  if (d.serviks?.panjang_mm != null) bag.push(`Panjang serviks ${koma(d.serviks.panjang_mm)} mm`);
  if (h?.uk_usg_hari != null) bag.push(`UK USG ${teksUk(h.uk_usg_hari)} minggu${h.uk_hpht_hari != null ? ` (UK HPHT ${teksUk(h.uk_hpht_hari)})` : ''}; HPL USG ${tgl(h.hpl_usg)}`);
  if (h?.diskordansi_persen != null) bag.push(`Diskordansi TBJ ${koma(h.diskordansi_persen)}%`);
  return bag;
}

function teksGinekologi(d, h) {
  const u = d.uterus ?? {};
  const bag = [];
  const ukUt = [u.panjang_mm, u.lebar_mm, u.ap_mm].every((v) => v != null) ? `${u.panjang_mm} × ${u.lebar_mm} × ${u.ap_mm} mm${h?.volume_uterus_ml != null ? ` (vol ${koma(h.volume_uterus_ml)} mL)` : ''}` : null;
  bag.push(`Uterus ${[u.posisi ? u.posisi.toLowerCase() : null, ukUt, u.miometrium && u.miometrium !== 'HOMOGEN' ? `miometrium: ${u.miometrium.toLowerCase()}` : u.miometrium ? 'miometrium homogen' : null].filter(Boolean).join(', ') || 'dinilai'}`);
  if (u.mioma?.length) bag.push(`Mioma: ${u.mioma.map((m) => `${m.lokasi ?? ''} ${m.ukuran_mm ? `${m.ukuran_mm} mm` : ''}`.trim()).join('; ')}`);
  if (u.endometrium_mm != null) bag.push(`Endometrium ${koma(u.endometrium_mm)} mm${u.endometrium_pola ? ` (${u.endometrium_pola.toLowerCase().replace(/_/g, ' ')})` : ''}`);
  if (u.iud && u.iud !== 'TIDAK_ADA') bag.push(`AKDR ${u.iud === 'INTRAKAVUM' ? 'intrakavum (posisi baik)' : 'malposisi'}`);
  for (const sisi of ['kanan', 'kiri']) {
    const o = d[`ovarium_${sisi}`];
    if (!o) continue;
    if (o.tervisualisasi === false) {
      bag.push(`Ovarium ${sisi} tidak tervisualisasi`);
      continue;
    }
    const uk = [o.panjang_mm, o.lebar_mm, o.ap_mm].every((v) => v != null) ? `${o.panjang_mm} × ${o.lebar_mm} × ${o.ap_mm} mm${h?.volume_ovarium_ml?.[sisi] != null ? ` (vol ${koma(h.volume_ovarium_ml[sisi])} mL)` : ''}` : null;
    const lesi = o.lesi && o.lesi !== 'TIDAK_ADA' ? `${o.lesi.toLowerCase().replace(/_/g, ' ')}${o.lesi_ukuran_mm ? ` ${o.lesi_ukuran_mm} mm` : ''}${o.orads != null ? `, O-RADS ${o.orads}` : ''}` : null;
    bag.push(`Ovarium ${sisi}${uk ? ` ${uk}` : ''}${o.folikel != null ? `, ${o.folikel} folikel` : ''}${lesi ? `; ${lesi}` : ', tidak tampak massa'}`);
  }
  if (d.cairan_bebas) bag.push(d.cairan_bebas === 'TIDAK_ADA' ? 'Tidak tampak cairan bebas' : `Cairan bebas ${d.cairan_bebas.toLowerCase()}`);
  return bag;
}

function teksAbdomen(d, h) {
  const bag = [];
  for (const [k, label] of Object.entries(ORGAN_ABDOMEN)) {
    const o = d.organ?.[k];
    if (!o || !o.status) continue;
    const ukur = [
      o.ukuran_mm != null && `${o.ukuran_mm} mm`,
      o.dinding_mm != null && `dinding ${koma(o.dinding_mm)} mm`,
      k === 'PROSTAT' && h?.volume_prostat_ml != null && `vol ${koma(h.volume_prostat_ml)} mL`,
      o.residu_ml != null && `residu ${o.residu_ml} mL`,
      o.hidronefrosis && o.hidronefrosis !== 'TIDAK' && `hidronefrosis ${o.hidronefrosis.toLowerCase()}`,
      o.batu && 'batu (+)',
    ].filter(Boolean);
    const st = o.status === 'NORMAL' ? 'normal' : o.status === 'TIDAK_TERVISUALISASI' ? 'tidak tervisualisasi' : 'abnormal';
    bag.push(`${label}: ${st}${ukur.length ? ` (${ukur.join(', ')})` : ''}${o.catatan ? ` — ${o.catatan}` : ''}`);
  }
  return bag;
}

/** Uraian hasil (multi-baris) + kesan. */
export function ringkasanUsg(row, hitung) {
  const d = row.detail ?? {};
  const bag = row.jenis === 'OBSTETRI' ? teksObstetri(d, hitung) : row.jenis === 'GINEKOLOGI' ? teksGinekologi(d, hitung) : row.jenis === 'ABDOMEN' ? teksAbdomen(d, hitung) : [];
  const uraian = [
    `${LABEL_JENIS[row.jenis] ?? 'USG'}${row.cara ? ` ${row.cara.toLowerCase()}` : ''}${row.trimester ? ` trimester ${row.trimester}` : ''}`,
    kalimat(bag),
    row.temuan ?? null,
  ].filter(Boolean).join('\n');
  const temuanPenting = (hitung?.flags ?? []).map((f) => f.pesan);
  const kesan = [row.kesimpulan, !row.kesimpulan && temuanPenting.length ? temuanPenting.join('; ') : null, row.saran ? `Saran: ${row.saran}` : null].filter(Boolean).join('\n');
  return { uraian: uraian.slice(0, 20000), kesan: kesan.slice(0, 5000) };
}

/** Ringkasan pendek ≤ maks karakter (kia_anc.usg_hasil). */
export function ringkasanPendek(row, hitung, maks = 1000) {
  const { uraian, kesan } = ringkasanUsg(row, hitung);
  const t = `${uraian.split('\n').slice(1).join(' ')}${kesan ? ` Kesan: ${kesan.replace(/\n/g, ' ')}` : ''}`.trim();
  return t.length > maks ? `${t.slice(0, maks - 1)}…` : t;
}
