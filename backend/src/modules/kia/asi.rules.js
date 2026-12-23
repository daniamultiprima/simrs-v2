/**
 * ATURAN ASI PERAH (fungsi MURNI — diuji di tests/transfusi-asi-g2.test.js). Dipakai kia/asi-perah.js.
 *
 * Kondisi simpan & batas bawaan (tabel asi_aturan_simpan, dapat diubah per RS — migrasi 748):
 *   SUHU_RUANG            ≤ 25 °C, 4 jam sejak diperah
 *   KULKAS                ± 4 °C, 4 hari (96 jam) sejak diperah
 *   FREEZER               ≤ −18 °C, 6 bulan sejak diperah
 *   DICAIRKAN             dicairkan & disimpan di kulkas, 24 jam sejak cair sepenuhnya
 *   DICAIRKAN_SUHU_RUANG  dicairkan & berada di suhu ruang, 2 jam sejak dipindah
 * Sumber: CDC "Breast Milk Storage and Preparation" (2024); ABM Clinical Protocol #8 (2017).
 *
 * Perpindahan yang diizinkan (ASI yang pernah dicairkan TIDAK boleh dibekukan ulang; ASI segar yang
 * sudah didinginkan/dibekukan tidak dikembalikan ke suhu ruang untuk disimpan — hangatkan saat diberi):
 *   SUHU_RUANG → KULKAS | FREEZER
 *   KULKAS     → FREEZER
 *   FREEZER    → DICAIRKAN | DICAIRKAN_SUHU_RUANG
 *   DICAIRKAN  → DICAIRKAN_SUHU_RUANG
 * Kedaluwarsa tidak pernah DIPERPANJANG saat berpindah ke kondisi yang lebih pendek (diambil yang
 * paling awal), kecuali pembekuan ASI segar yang masih layak (dihitung ulang dari waktu perah).
 */

export const KONDISI = ['SUHU_RUANG', 'KULKAS', 'FREEZER', 'DICAIRKAN', 'DICAIRKAN_SUHU_RUANG'];
export const KONDISI_AWAL = ['SUHU_RUANG', 'KULKAS', 'FREEZER'];

export const TRANSISI = {
  SUHU_RUANG: ['KULKAS', 'FREEZER'],
  KULKAS: ['FREEZER'],
  FREEZER: ['DICAIRKAN', 'DICAIRKAN_SUHU_RUANG'],
  DICAIRKAN: ['DICAIRKAN_SUHU_RUANG'],
  DICAIRKAN_SUHU_RUANG: [],
};

export const LABEL_KONDISI = {
  SUHU_RUANG: 'Suhu ruang',
  KULKAS: 'Kulkas',
  FREEZER: 'Freezer',
  DICAIRKAN: 'Dicairkan (kulkas)',
  DICAIRKAN_SUHU_RUANG: 'Dicairkan (suhu ruang)',
};

const ms = (d) => (d instanceof Date ? d.getTime() : new Date(String(d).replace(' ', 'T')).getTime());
const tambahJam = (d, jam) => new Date(ms(d) + Number(jam) * 3_600_000);

/**
 * Kedaluwarsa saat kantong DIBUAT (kondisi awal).
 * @param {{ kondisi:string, waktuPerah:Date|string, aturan:Record<string,{batas_jam:number}> }} d
 * @returns {{ ok:true, kedaluwarsa:Date } | { ok:false, pesan:string }}
 */
export function kedaluwarsaAwal({ kondisi, waktuPerah, aturan }) {
  if (!KONDISI_AWAL.includes(kondisi)) return { ok: false, pesan: 'Kondisi awal ASI perah: suhu ruang, kulkas, atau freezer' };
  const a = aturan[kondisi];
  if (!a) return { ok: false, pesan: `Aturan batas simpan ${LABEL_KONDISI[kondisi]} belum diatur` };
  return { ok: true, kedaluwarsa: tambahJam(waktuPerah, a.batas_jam) };
}

/**
 * Hitung perpindahan kondisi simpan.
 * @param {{ dari:string, ke:string, waktu:Date|string, waktuPerah:Date|string, kedaluwarsaLama:Date|string,
 *           pernahBeku:boolean, aturan:Record<string,{batas_jam:number}> }} d
 * @returns {{ ok:true, kedaluwarsa:Date, waktuCair:Date|null, pernahBeku:boolean } | { ok:false, pesan:string }}
 */
export function hitungPindah({ dari, ke, waktu, waktuPerah, kedaluwarsaLama, pernahBeku, aturan }) {
  if (!KONDISI.includes(ke)) return { ok: false, pesan: 'Kondisi simpan tidak dikenal' };
  if (dari === ke) return { ok: false, pesan: `ASI sudah dalam kondisi ${LABEL_KONDISI[ke]}` };
  if (ke === 'FREEZER' && (pernahBeku || dari.startsWith('DICAIRKAN'))) return { ok: false, pesan: 'ASI yang sudah dicairkan TIDAK boleh dibekukan ulang' };
  if (!(TRANSISI[dari] ?? []).includes(ke)) return { ok: false, pesan: `Perpindahan ${LABEL_KONDISI[dari]} → ${LABEL_KONDISI[ke]} tidak diizinkan` };
  if (ms(waktu) > ms(kedaluwarsaLama)) return { ok: false, pesan: 'ASI sudah kedaluwarsa — musnahkan, jangan dipindahkan' };
  const a = aturan[ke];
  if (!a) return { ok: false, pesan: `Aturan batas simpan ${LABEL_KONDISI[ke]} belum diatur` };
  const lama = new Date(ms(kedaluwarsaLama));
  if (ke === 'FREEZER') {
    // Pembekuan ASI segar yang masih layak: masa simpan freezer dihitung dari waktu perah.
    return { ok: true, kedaluwarsa: tambahJam(waktuPerah, a.batas_jam), waktuCair: null, pernahBeku: true };
  }
  if (ke === 'DICAIRKAN') {
    // Selesai dicairkan: 24 jam sejak cair, tidak melebihi kedaluwarsa beku.
    const k = tambahJam(waktu, a.batas_jam);
    return { ok: true, kedaluwarsa: k < lama ? k : lama, waktuCair: new Date(ms(waktu)), pernahBeku: true };
  }
  if (ke === 'DICAIRKAN_SUHU_RUANG') {
    const k = tambahJam(waktu, a.batas_jam);
    return { ok: true, kedaluwarsa: k < lama ? k : lama, waktuCair: dari === 'FREEZER' ? new Date(ms(waktu)) : null, pernahBeku: true };
  }
  // SUHU_RUANG → KULKAS: masa simpan kulkas sejak diperah.
  const k = tambahJam(waktuPerah, a.batas_jam);
  return { ok: true, kedaluwarsa: k, waktuCair: null, pernahBeku: Boolean(pernahBeku) };
}

const normKode = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();
const normRm = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');

/** Gelang bayi yang dipindai milik bayi ini? (No. RM; No. registrasi kunjungan bila gelang tanpa No. RM) */
export function cocokGelangBayi(scan, { no_rm, no_registrasi }) {
  const s = String(scan ?? '').trim();
  if (!s) return false;
  if (no_rm && normKode(s) === normKode(no_rm)) return true;
  if (no_rm && /^\d+$/.test(String(no_rm).trim()) && /^\d+$/.test(s.replace(/\s/g, '')) && normRm(s) !== '' && normRm(s) === normRm(no_rm)) return true;
  return Boolean(no_registrasi && normKode(s) === normKode(no_registrasi));
}

/**
 * Pemeriksaan sebelum ASI diberikan.
 * @param {{ scanGelang:string, bayi:{ id:number, no_rm:string|null }, kunjunganBayi:{ no_registrasi:string }|null,
 *           kantong:{ bayi_pasien_id:number, status:string, sisa_ml:number, kondisi:string, kedaluwarsa_at:Date|string },
 *           volume:number, waktu:Date|string }} d
 * @returns {{ ok:boolean, pesan:string|null }}
 */
export function periksaPemberian({ scanGelang, bayi, kunjunganBayi, kantong, volume, waktu }) {
  if (!cocokGelangBayi(scanGelang, { no_rm: bayi.no_rm, no_registrasi: kunjunganBayi?.no_registrasi })) {
    return { ok: false, pesan: 'Gelang yang dipindai bukan milik bayi yang dituju' };
  }
  if (Number(kantong.bayi_pasien_id) !== Number(bayi.id)) {
    return { ok: false, pesan: 'ASI ini BUKAN milik ibu dari bayi ini — JANGAN diberikan (ASI donor tidak dilayani lewat sistem ini)' };
  }
  if (kantong.status !== 'TERSIMPAN') return { ok: false, pesan: `ASI berstatus ${kantong.status} — tidak dapat diberikan` };
  if (ms(waktu) > ms(kantong.kedaluwarsa_at)) return { ok: false, pesan: 'ASI KEDALUWARSA — JANGAN diberikan, musnahkan' };
  if (kantong.kondisi === 'FREEZER') return { ok: false, pesan: 'ASI masih beku — cairkan terlebih dahulu' };
  if (!(Number(volume) > 0)) return { ok: false, pesan: 'Volume pemberian harus lebih dari 0 mL' };
  if (Number(volume) > Number(kantong.sisa_ml)) return { ok: false, pesan: `Volume pemberian melebihi sisa ASI (${kantong.sisa_ml} mL)` };
  return { ok: true, pesan: null };
}
