/**
 * ATURAN VERIFIKASI TRANSFUSI DI SAMPING PASIEN (closed-loop) — fungsi MURNI (tanpa database),
 * diuji di tests/transfusi-asi-g2.test.js. Dipakai modules/bank-darah/bedside.js.
 *
 * FORMAT PINDAI
 *  - Gelang pasien SIMRS (app/cetak/gelang): Code128/QR berisi No. RM (atau No. registrasi bila No. RM
 *    kosong). Dicocokkan seperti eMAR: No. RM dibandingkan angka saja tanpa nol di depan; No.
 *    registrasi dibandingkan utuh (huruf besar).
 *  - Label kantong: (a) nomor kantong internal BDRS/UTD persis seperti `darah_kantong.no_kantong`
 *    (pembanding tanpa spasi, huruf besar); atau (b) Donation Identification Number ISBT 128
 *    (ICCBBA, ST-001): data identifier "=" + 13 karakter (5 karakter kode fasilitas FIN, 2 digit tahun,
 *    6 digit nomor urut) + 2 karakter flag opsional. Hanya DIN yang dipakai untuk mencocokkan (bukan
 *    kode produk/golongan/kedaluwarsa ISBT — data itu diambil dari stok BDRS yang sudah diverifikasi
 *    saat penerimaan). ASUMSI: UTD PMI umumnya mencetak nomor kantong internal; bila UTD memakai ISBT 128,
 *    `no_kantong` saat penerimaan diisi DIN 13 karakter (dengan/tanpa "=" dan flag).
 */
import { cekKompatibel, GOLONGAN, RHESUS } from './darah.rules.js';

const normRm = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');
const normKode = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();

/**
 * Urai DIN ISBT 128 dari hasil pindai. Mengembalikan 13 karakter DIN atau null bila bukan DIN.
 * Menerima "=A99992612345600" (dengan data identifier & flag), "A999926123456", "A9999 26 123456".
 */
export function dinIsbt128(scan) {
  const s = normKode(scan).replace(/^=/, '');
  const m = /^([A-Z0-9]{5})(\d{2})(\d{6})([A-Z0-9]{2})?$/.exec(s);
  if (!m) return null;
  // FIN ISBT 128 diawali huruf/angka (kode negara/fasilitas) — DIN murni angka 13 digit tetap sah.
  return `${m[1]}${m[2]}${m[3]}`;
}

/**
 * Bentuk simpan nomor kantong saat PENERIMAAN (MURNI): spasi dibuang & huruf besar seperti pembanding
 * bedside ("A9999 26 123456" → "A999926123456"). Hasil pindai ISBT 128 yang diawali data identifier "="
 * ("=A99992612345600") disimpan sebagai DIN 13 karakter (tanpa "=" & flag). Tanpa "=" nomor TIDAK dipotong —
 * nomor internal UTD 15 karakter bisa kebetulan berpola DIN+flag (bedside tetap mencocokkan lewat DIN).
 */
export function normalNoKantong(v) {
  const s = normKode(v);
  return s.startsWith('=') ? (dinIsbt128(s) ?? s) : s;
}

/** Gelang yang dipindai milik pasien ini? */
export function cocokGelang(scan, { no_rm, no_registrasi }) {
  const s = String(scan ?? '').trim();
  if (!s) return false;
  if (no_rm && normKode(s) === normKode(no_rm)) return true;
  // No. RM angka: "00012345" = "12345" (gelang lama / pemindai yang membuang nol di depan).
  if (no_rm && /^\d+$/.test(String(no_rm).trim()) && /^\d+$/.test(s.replace(/\s/g, '')) && normRm(s) !== '' && normRm(s) === normRm(no_rm)) return true;
  if (no_registrasi && normKode(s) === normKode(no_registrasi)) return true;
  return false;
}

/** Label kantong yang dipindai sama dengan kantong transfusi ini? (nomor internal atau DIN ISBT 128) */
export function cocokKantong(scan, noKantong) {
  const s = normKode(scan);
  const n = normKode(noKantong);
  if (!s || !n) return false;
  if (s === n) return true;
  const dinScan = dinIsbt128(s);
  const dinKantong = dinIsbt128(n);
  return Boolean(dinScan && dinKantong && dinScan === dinKantong);
}

/** Waktu DB ('YYYY-MM-DD HH:mm:ss', zona RS) / Date / ISO → milidetik. */
const ms = (d) => (d instanceof Date ? d.getTime() : new Date(String(d).replace(' ', 'T')).getTime());
const selisihMenit = (a, b) => (ms(b) - ms(a)) / 60_000;
const tanggalLokal = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/**
 * Jalankan seluruh pemeriksaan "benar pasien – benar darah – benar waktu".
 * @param {{
 *   scanGelang:string, scanKantong:string,
 *   pasien:{ no_rm:string|null, golongan_darah?:string|null, rhesus?:string|null },
 *   kunjungan:{ no_registrasi:string },
 *   permintaan:{ golongan_pasien:string|null, rhesus_pasien:string|null, komponen_jenis:string, perlu_crossmatch:number|boolean },
 *   transfusi:{ status:string, diserahkan_at:string|Date, persetujuan_dpjp:number|boolean, permintaan_id:number },
 *   kantong:{ no_kantong:string, golongan:string, rhesus:string, tgl_kedaluwarsa:string|Date, status:string, permintaan_id:number|null, lolos_imltd:number|boolean },
 *   crossmatch: null | { hasil:string, diperiksa_at:string|Date },
 *   adaTtvPra:boolean, tahap:'CEK'|'MULAI',
 *   aturan:{ batas_mulai_menit:number|null, batas_crossmatch_jam:number|null },
 *   sekarang?: Date,
 * }} d
 * @returns {{ lolos:boolean, pemeriksaan:Array<{kode:string,label:string,ok:boolean,pesan:string}>, peringatan:string[], alasan:string|null }}
 */
export function periksaBedside(d) {
  const now = d.sekarang ?? new Date();
  const out = [];
  const peringatan = [];
  const cek = (kode, label, ok, pesan) => out.push({ kode, label, ok: Boolean(ok), pesan });

  // 1. Benar pasien
  const gelangOk = cocokGelang(d.scanGelang, { no_rm: d.pasien.no_rm, no_registrasi: d.kunjungan.no_registrasi });
  cek('PASIEN', 'Identitas pasien (gelang)', gelangOk, gelangOk
    ? `Gelang cocok: No. RM ${d.pasien.no_rm ?? d.kunjungan.no_registrasi}`
    : String(d.scanGelang ?? '').trim()
      ? `Gelang yang dipindai BUKAN milik pasien penerima darah ini (No. RM ${d.pasien.no_rm ?? '-'}). HENTIKAN & periksa ulang identitas.`
      : 'Pindai gelang identitas pasien');

  // 2. Benar kantong
  const kantongOk = cocokKantong(d.scanKantong, d.kantong.no_kantong);
  cek('KANTONG', 'Label kantong', kantongOk, kantongOk
    ? `Kantong cocok: ${d.kantong.no_kantong}`
    : String(d.scanKantong ?? '').trim()
      ? `Kantong yang dipindai BUKAN kantong yang diserahkan BDRS untuk transfusi ini (seharusnya ${d.kantong.no_kantong}).`
      : 'Pindai label kantong darah');

  // 3. Status penyerahan
  const statusOk = d.transfusi.status === 'DISERAHKAN' && d.kantong.status === 'TERPAKAI' && Number(d.kantong.permintaan_id) === Number(d.transfusi.permintaan_id);
  cek('PENYERAHAN', 'Kantong diserahkan BDRS untuk permintaan ini', statusOk, statusOk
    ? 'Kantong tercatat diserahkan ke ruangan untuk permintaan pasien ini'
    : d.transfusi.status !== 'DISERAHKAN'
      ? `Transfusi berstatus ${d.transfusi.status} — tidak dapat dimulai`
      : `Status kantong di BDRS ${d.kantong.status} — bukan kantong yang diserahkan untuk permintaan ini`);

  // 4. Benar darah: golongan ABO/Rh
  let golOk = false;
  let golPesan;
  if (!d.permintaan.golongan_pasien || !d.permintaan.rhesus_pasien) {
    golPesan = 'Golongan darah pasien belum diperiksa BDRS';
  } else if (GOLONGAN.includes(d.pasien.golongan_darah) && RHESUS.includes(d.pasien.rhesus) && (d.pasien.golongan_darah !== d.permintaan.golongan_pasien || d.pasien.rhesus !== d.permintaan.rhesus_pasien)) {
    golPesan = `Golongan darah di data pasien (${d.pasien.golongan_darah}${d.pasien.rhesus}) BERBEDA dengan hasil periksa BDRS (${d.permintaan.golongan_pasien}${d.permintaan.rhesus_pasien}) — risiko salah identifikasi, hubungi BDRS`;
  } else {
    const c = cekKompatibel(d.permintaan.komponen_jenis, { golongan: d.permintaan.golongan_pasien, rhesus: d.permintaan.rhesus_pasien }, d.kantong);
    golOk = c.ok;
    golPesan = c.ok
      ? `Pasien ${d.permintaan.golongan_pasien}${d.permintaan.rhesus_pasien} · kantong ${d.kantong.golongan}${d.kantong.rhesus}${c.identik ? ' (identik)' : ' (kompatibel)'}`
      : c.alasan;
    peringatan.push(...c.peringatan);
  }
  cek('GOLONGAN', 'Golongan darah ABO/Rh', golOk, golPesan);

  // 5. Kedaluwarsa (tanggal kedaluwarsa masih berlaku hari ini)
  const exp = String(d.kantong.tgl_kedaluwarsa instanceof Date ? tanggalLokal(d.kantong.tgl_kedaluwarsa) : d.kantong.tgl_kedaluwarsa).slice(0, 10);
  const expOk = exp >= tanggalLokal(now);
  cek('KEDALUWARSA', 'Masa berlaku kantong', expOk, expOk ? `Berlaku s.d. ${exp}` : `KANTONG KEDALUWARSA (${exp}) — JANGAN ditransfusikan, kembalikan ke BDRS`);

  // 6. Uji saring IMLTD
  const imltdOk = Boolean(Number(d.kantong.lolos_imltd));
  cek('IMLTD', 'Uji saring IMLTD', imltdOk, imltdOk ? 'Non-reaktif' : 'Kantong tidak lolos uji saring IMLTD — JANGAN ditransfusikan');

  // 7. Uji silang serasi
  if (Number(d.permintaan.perlu_crossmatch)) {
    let ok = false;
    let pesan;
    const xm = d.crossmatch;
    if (!xm) pesan = 'Hasil uji silang serasi kantong ini tidak ditemukan';
    else if (xm.hasil === 'INKOMPATIBEL') pesan = 'Uji silang serasi INKOMPATIBEL — JANGAN ditransfusikan';
    else if (xm.hasil === 'BERSYARAT' && !Number(d.transfusi.persetujuan_dpjp)) pesan = 'Hasil uji silang BERSYARAT tanpa persetujuan DPJP';
    else if (d.aturan.batas_crossmatch_jam != null && selisihMenit(xm.diperiksa_at, now) > Number(d.aturan.batas_crossmatch_jam) * 60) {
      pesan = `Hasil uji silang serasi sudah lebih dari ${d.aturan.batas_crossmatch_jam} jam — minta BDRS mengulang uji silang`;
    } else {
      ok = true;
      pesan = xm.hasil === 'BERSYARAT' ? 'BERSYARAT (autokontrol positif) dengan persetujuan DPJP' : 'KOMPATIBEL';
      if (xm.hasil === 'BERSYARAT') peringatan.push('Uji silang BERSYARAT — pantau ketat tanda reaksi transfusi');
    }
    cek('CROSSMATCH', 'Uji silang serasi', ok, pesan);
  } else {
    cek('CROSSMATCH', 'Uji silang serasi', true, 'Komponen ini tidak memerlukan uji silang serasi');
  }

  // 8. Batas waktu sejak dikeluarkan BDRS
  if (d.aturan.batas_mulai_menit != null) {
    const menit = selisihMenit(d.transfusi.diserahkan_at, now);
    const ok = menit <= Number(d.aturan.batas_mulai_menit);
    cek('WAKTU_SERAH', 'Waktu sejak diserahkan BDRS', ok, ok
      ? `${Math.max(0, Math.floor(menit))} menit sejak diserahkan (batas ${d.aturan.batas_mulai_menit} menit)`
      : `Sudah ${Math.floor(menit)} menit sejak kantong dikeluarkan BDRS (batas ${d.aturan.batas_mulai_menit} menit) — kembalikan ke BDRS untuk dinilai kelayakannya`);
  }

  // 9. TTV pra-transfusi (wajib sebelum mulai; pada tahap CEK hanya informasi)
  if (d.tahap === 'MULAI' || d.adaTtvPra) {
    cek('TTV_PRA', 'Tanda vital pra-transfusi', d.adaTtvPra, d.adaTtvPra ? 'Sudah dicatat' : 'Catat tanda vital PRA-transfusi terlebih dahulu');
  }

  const gagal = out.filter((c) => !c.ok);
  return { lolos: gagal.length === 0, pemeriksaan: out, peringatan, alasan: gagal.length ? gagal.map((c) => c.pesan).join(' · ').slice(0, 500) : null };
}

/**
 * Jadwal observasi selama transfusi: PRA (sebelum mulai), 15 MENIT, tiap `interval` menit (SELAMA),
 * PASCA (setelah selesai) + batas durasi.
 * @param {{ status:string, mulai_at:string|Date|null, selesai_at:string|Date|null }} t
 * @param {Array<{ fase:string, waktu:string|Date }>} obs
 * @param {{ interval_obs_menit:number, maks_durasi_jam:number }} aturan
 * @param {Date} [sekarang]
 * @returns {{ jadwal:Array<{fase:string, label:string, jatuh_tempo:string|null, status:'SELESAI'|'BELUM'|'TERLAMBAT'}>, melewati_durasi:boolean, batas_selesai:string|null }}
 */
export function jadwalObservasi(t, obs, aturan, sekarang = new Date()) {
  const iso = (n) => new Date(n).toISOString();
  const ada = (fase, sejak = 0) => obs.some((o) => o.fase === fase && ms(o.waktu) >= sejak);
  const now = sekarang.getTime();
  const jadwal = [];
  jadwal.push({ fase: 'PRA', label: 'Pra-transfusi', jatuh_tempo: null, status: ada('PRA') ? 'SELESAI' : 'BELUM' });
  if (!t.mulai_at) return { jadwal, melewati_durasi: false, batas_selesai: null };

  const mulai = ms(t.mulai_at);
  const akhir = t.selesai_at ? ms(t.selesai_at) : now;
  const status = (tempo, sudah) => (sudah ? 'SELESAI' : now > tempo + 5 * 60_000 ? 'TERLAMBAT' : 'BELUM');
  const t15 = mulai + 15 * 60_000;
  // Transfusi yang dihentikan sebelum 15 menit tidak punya kewajiban observasi 15 menit.
  if (!(t.selesai_at && t15 > akhir)) {
    jadwal.push({ fase: '15_MENIT', label: '15 menit pertama', jatuh_tempo: iso(t15), status: status(t15, ada('15_MENIT')) });
  }
  const step = Math.max(15, Number(aturan.interval_obs_menit) || 60) * 60_000;
  const batasAkhir = t.selesai_at ? akhir : now + step; // tampilkan satu jadwal berikutnya saat berlangsung
  const obsSelama = obs.filter((o) => o.fase === 'SELAMA').map((o) => ms(o.waktu));
  for (let k = 1, tempo = mulai + step; tempo <= batasAkhir && k <= 24; k += 1, tempo += step) {
    const awalJendela = tempo - step / 2;
    const sudah = obsSelama.some((w) => w >= awalJendela && w <= tempo + step / 2);
    if (t.selesai_at && tempo > akhir) break;
    jadwal.push({ fase: 'SELAMA', label: `Jam ke-${k}`, jatuh_tempo: iso(tempo), status: status(tempo, sudah) });
  }
  const batasSelesai = mulai + Number(aturan.maks_durasi_jam || 4) * 3_600_000;
  if (t.selesai_at) {
    jadwal.push({ fase: 'PASCA', label: 'Pasca-transfusi', jatuh_tempo: iso(akhir), status: status(akhir + 60 * 60_000, ada('PASCA')) });
  }
  return { jadwal, melewati_durasi: (t.selesai_at ? akhir : now) > batasSelesai, batas_selesai: iso(batasSelesai) };
}

/**
 * Tanda kemungkinan reaksi transfusi dari observasi dibanding TTV PRA (bantuan, bukan diagnosis):
 * suhu ≥ 38 °C dan naik ≥ 1 °C, sistolik turun ≥ 30 mmHg atau < 90, nadi naik ≥ 30/menit, napas ≥ 30/menit.
 * @returns {string[]}
 */
export function tandaReaksi(pra, o) {
  const out = [];
  if (!o) return out;
  const n = (v) => (v == null ? null : Number(v));
  if (n(o.suhu) != null && n(o.suhu) >= 38 && (n(pra?.suhu) == null || n(o.suhu) - n(pra.suhu) >= 1)) out.push(`Demam ${n(o.suhu)} °C`);
  if (n(o.sistolik) != null && (n(o.sistolik) < 90 || (n(pra?.sistolik) != null && n(pra.sistolik) - n(o.sistolik) >= 30))) out.push(`Hipotensi (sistolik ${n(o.sistolik)} mmHg)`);
  if (n(o.nadi) != null && n(pra?.nadi) != null && n(o.nadi) - n(pra.nadi) >= 30) out.push(`Takikardia (nadi ${n(o.nadi)}/menit)`);
  if (n(o.respirasi) != null && n(o.respirasi) >= 30) out.push(`Takipnea (${n(o.respirasi)}/menit)`);
  return out;
}
