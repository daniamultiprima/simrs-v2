/**
 * PEMBENTUK PAYLOAD BRIDGING BPJS & E-KLAIM (fungsi murni, tanpa DB / jaringan).
 *
 * Semua body yang dikirim ke BPJS (VClaim 2.0, Antrean RS, Aplicares, Apotek
 * Online) dan E-Klaim dibentuk di sini sehingga:
 *  - nama field, nesting & format nilai persis mengikuti katalog resmi,
 *  - aturan "isi kosong bila …" diterapkan di satu tempat,
 *  - bentuknya bisa diuji unit (tests/bpjs-payload.test.js) tanpa kredensial.
 *
 * Sumber format (diverifikasi Nov 2026, lihat docs/BPJS.md → "Rujukan dokumentasi"):
 *  - Katalog trust-mark BPJS (dvlp.bpjs-kesehatan.go.id:8888/trust-mark): VClaim 2.0,
 *    Antrean RS, Aplicares, Apotek Online, iCare.
 *  - Manual Web Service E-Klaim 5.8 (inacbg.kemkes.go.id) + alur iDRG E-Klaim 5.10.
 */

import { teleponLokal } from '../../core/standar/telepon.js';
import { validNik } from '../../core/standar/identitas.js';
import { AppError } from '../../core/errors.js';

/**
 * Kode dokter DPJP BPJS (HFIS) untuk field numerik `kodedokter` (Antrean RS, iCare).
 * Dulu `Number(x) || 0` → kode kosong/berhuruf terkirim diam-diam sebagai 0 (ditolak BPJS / salah dokter).
 * Sekarang: bukan angka → AppError 422 yang jelas (mapping dokter perlu diperbaiki).
 */
export function kodeDokterBpjs(v) {
  const t = s(v);
  if (!/^\d{1,10}$/.test(t) || Number(t) <= 0) {
    throw new AppError(422, 'KODE_DOKTER_BPJS_TIDAK_VALID', `Kode dokter DPJP BPJS ${t ? `"${t}" ` : ''}tidak valid — harus angka (isi di Bridging BPJS → Mapping Dokter)`, { kode_dokter: 'Harus angka (kode HFIS)' });
  }
  return Number(t);
}

const TGL = /^\d{4}-\d{2}-\d{2}$/;
const pad2 = (n) => String(n).padStart(2, '0');
const s = (v) => (v === null || v === undefined ? '' : String(v).trim());
/** Tanggal 'YYYY-MM-DD' (atau '' bila tidak valid). Menerima 'YYYY-MM-DD HH:mm:ss'. */
export const tglBpjs = (v) => {
  const t = s(v).slice(0, 10);
  return TGL.test(t) ? t : '';
};
/** 'YYYY-MM-DD HH:mm:ss' untuk E-Klaim / Apotek Online. */
export const tglJam = (v, jamDefault = '00:00:00') => {
  const t = s(v).replace('T', ' ');
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(t)) return t.slice(0, 19);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t)) return `${t}:00`;
  if (TGL.test(t.slice(0, 10))) return `${t.slice(0, 10)} ${jamDefault}`;
  return '';
};
/** Nama petugas untuk field "user" BPJS (maks 30 karakter). */
export const userBpjs = (u) => s(u?.nama || u?.username || u).slice(0, 30) || 'SIMRS';
/** No. telepon format lokal BPJS "08…" (data tersimpan E.164 "+62…" dikonversi), HANYA angka (katalog), maks 15. */
export const telpBpjs = (v) => teleponLokal(s(v)).replace(/[^0-9]/g, '').slice(0, 15);

// =============================================================================
// VCLAIM 2.0
// =============================================================================

/**
 * Body POST /SEP/2.0/insert. Menerapkan aturan katalog:
 *  - rawat inap (jnsPelayanan "1"): poli.tujuan & dpjpLayan dikosongkan
 *  - tujuanKunj "0": flagProcedure & kdPenunjang dikosongkan
 *  - tidak naik kelas: pembiayaan & penanggungJawab dikosongkan
 *  - lakaLantas "0": data kejadian dikosongkan
 */
export function sepInsertBody(d, user) {
  const ri = s(d.jnsPelayanan) === '1';
  const tujuanKunj = ri ? '0' : s(d.tujuanKunj) || '0';
  const naik = ri ? s(d.klsRawat?.klsRawatNaik) : '';
  const laka = s(d.jaminan?.lakaLantas) || '0';
  const pj = d.jaminan?.penjamin ?? {};
  const sup = pj.suplesi ?? {};
  const lok = sup.lokasiLaka ?? {};
  return {
    request: {
      t_sep: {
        noKartu: s(d.noKartu),
        tglSep: tglBpjs(d.tglSep),
        ppkPelayanan: s(d.ppkPelayanan),
        jnsPelayanan: ri ? '1' : '2',
        klsRawat: {
          klsRawatHak: s(d.klsRawat?.klsRawatHak) || '3',
          klsRawatNaik: naik,
          pembiayaan: naik ? s(d.klsRawat?.pembiayaan) : '',
          penanggungJawab: naik ? s(d.klsRawat?.penanggungJawab) : '',
        },
        noMR: s(d.noMR),
        rujukan: {
          asalRujukan: s(d.rujukan?.asalRujukan) === '2' ? '2' : '1',
          tglRujukan: tglBpjs(d.rujukan?.tglRujukan),
          noRujukan: s(d.rujukan?.noRujukan),
          ppkRujukan: s(d.rujukan?.ppkRujukan),
        },
        catatan: s(d.catatan),
        diagAwal: s(d.diagAwal).toUpperCase(),
        poli: { tujuan: ri ? '' : s(d.poli?.tujuan).toUpperCase(), eksekutif: s(d.poli?.eksekutif) === '1' ? '1' : '0' },
        cob: { cob: s(d.cob?.cob) === '1' ? '1' : '0' },
        katarak: { katarak: s(d.katarak?.katarak) === '1' ? '1' : '0' },
        jaminan: {
          lakaLantas: laka,
          noLP: laka === '0' ? '' : s(d.jaminan?.noLP),
          penjamin: {
            tglKejadian: laka === '0' ? '' : tglBpjs(pj.tglKejadian),
            keterangan: laka === '0' ? '' : s(pj.keterangan),
            suplesi: {
              suplesi: laka !== '0' && s(sup.suplesi) === '1' ? '1' : '0',
              noSepSuplesi: laka !== '0' && s(sup.suplesi) === '1' ? s(sup.noSepSuplesi) : '',
              lokasiLaka: {
                kdPropinsi: laka === '0' ? '' : s(lok.kdPropinsi),
                kdKabupaten: laka === '0' ? '' : s(lok.kdKabupaten),
                kdKecamatan: laka === '0' ? '' : s(lok.kdKecamatan),
              },
            },
          },
        },
        tujuanKunj,
        flagProcedure: tujuanKunj === '0' ? '' : s(d.flagProcedure),
        kdPenunjang: tujuanKunj === '0' ? '' : s(d.kdPenunjang),
        assesmentPel: ri ? '' : s(d.assesmentPel),
        skdp: { noSurat: s(d.skdp?.noSurat), kodeDPJP: s(d.skdp?.kodeDPJP) },
        dpjpLayan: ri ? '' : s(d.dpjpLayan),
        noTelp: telpBpjs(d.noTelp),
        user: userBpjs(user),
      },
    },
  };
}

/**
 * Body PUT /SEP/2.0/update. Katalog TIDAK memuat jaminan.noLP, tujuanKunj,
 * flagProcedure, kdPenunjang, assesmentPel & skdp pada update → tidak dikirim.
 */
export function sepUpdateBody(noSep, d, user) {
  // Dipakai hanya untuk normalisasi nilai (jaminan, cob, telp); poli & DPJP diambil apa adanya.
  const ins = sepInsertBody({ ...d, jnsPelayanan: '2' }, user).request.t_sep;
  const { noLP: _noLP, ...jaminan } = ins.jaminan;
  void _noLP;
  return {
    request: {
      t_sep: {
        noSep: s(noSep),
        klsRawat: { klsRawatHak: s(d.klsRawat?.klsRawatHak) || '3', klsRawatNaik: s(d.klsRawat?.klsRawatNaik), pembiayaan: s(d.klsRawat?.klsRawatNaik) ? s(d.klsRawat?.pembiayaan) : '', penanggungJawab: s(d.klsRawat?.klsRawatNaik) ? s(d.klsRawat?.penanggungJawab) : '' },
        noMR: ins.noMR,
        catatan: ins.catatan,
        diagAwal: ins.diagAwal,
        poli: { tujuan: s(d.poli?.tujuan).toUpperCase(), eksekutif: ins.poli.eksekutif },
        cob: ins.cob,
        katarak: ins.katarak,
        jaminan,
        dpjpLayan: s(d.dpjpLayan),
        noTelp: ins.noTelp,
        user: ins.user,
      },
    },
  };
}

/** Body DELETE /SEP/2.0/delete. */
export const sepDeleteBody = (noSep, user) => ({ request: { t_sep: { noSep: s(noSep), user: userBpjs(user) } } });

/**
 * Body PUT /SEP/2.0/updtglplg. statusPulang 1 (atas persetujuan dokter), 3 (APS),
 * 4 (meninggal), 5 (lain-lain). noSuratMeninggal & tglMeninggal HANYA bila 4.
 */
export function sepTglPulangBody(noSep, d, user) {
  const meninggal = s(d.statusPulang) === '4';
  return {
    request: {
      t_sep: {
        noSep: s(noSep),
        statusPulang: s(d.statusPulang),
        noSuratMeninggal: meninggal ? s(d.noSuratMeninggal) : '',
        tglMeninggal: meninggal ? tglBpjs(d.tglMeninggal) : '',
        tglPulang: tglBpjs(d.tglPulang),
        noLPManual: s(d.noLPManual),
        user: userBpjs(user),
      },
    },
  };
}

/** Peta cara pulang lokal → statusPulang SEP. */
export const statusPulangSep = (caraPulang) => ({ MENINGGAL: '4', APS: '3', ATAS_PERMINTAAN_SENDIRI: '3', DIRUJUK: '5', MELARIKAN_DIRI: '5', LAIN: '5' })[s(caraPulang).toUpperCase()] ?? '1';

/**
 * Body Rencana Kontrol. Tanpa formPRB → /RencanaKontrol/insert|Update (v1).
 * Dengan formPRB (pasien potensi PRB) → /RencanaKontrol/v2/Insert|Update.
 * @returns {{ path:string, body:object }}
 */
export function rencanaKontrolReq(d, user, noSuratKontrol = null) {
  const req = {
    ...(noSuratKontrol ? { noSuratKontrol: s(noSuratKontrol) } : {}),
    noSEP: s(d.noSEP),
    kodeDokter: s(d.kodeDokter),
    poliKontrol: s(d.poliKontrol).toUpperCase(),
    tglRencanaKontrol: tglBpjs(d.tglRencanaKontrol),
    user: userBpjs(user),
  };
  const v2 = Boolean(d.formPRB && d.formPRB.kdStatusPRB);
  if (v2) req.formPRB = { kdStatusPRB: s(d.formPRB.kdStatusPRB), data: d.formPRB.data ?? {} };
  const path = noSuratKontrol ? (v2 ? '/RencanaKontrol/v2/Update' : '/RencanaKontrol/Update') : v2 ? '/RencanaKontrol/v2/Insert' : '/RencanaKontrol/insert';
  return { path, body: { request: req } };
}

/** Body POST /RencanaKontrol/InsertSPRI (atau PUT UpdateSPRI bila noSPRI diisi). */
export function spriBody(d, user, noSPRI = null) {
  return {
    request: {
      ...(noSPRI ? { noSPRI: s(noSPRI) } : { noKartu: s(d.noKartu) }),
      kodeDokter: s(d.kodeDokter),
      poliKontrol: s(d.poliKontrol).toUpperCase(),
      tglRencanaKontrol: tglBpjs(d.tglRencanaKontrol),
      user: userBpjs(user),
    },
  };
}

/** Body DELETE /RencanaKontrol/Delete. */
export const kontrolDeleteBody = (no, user) => ({ request: { t_suratkontrol: { noSuratKontrol: s(no), user: userBpjs(user) } } });

/** Body POST /Rujukan/2.0/insert (atau PUT /Rujukan/2.0/Update bila noRujukan diisi). */
export function rujukanKeluarBody(d, user, noRujukan = null) {
  return {
    request: {
      t_rujukan: {
        ...(noRujukan ? { noRujukan: s(noRujukan) } : { noSep: s(d.noSep) }),
        tglRujukan: tglBpjs(d.tglRujukan),
        tglRencanaKunjungan: tglBpjs(d.tglRencanaKunjungan),
        ppkDirujuk: s(d.ppkDirujuk),
        jnsPelayanan: s(d.jnsPelayanan) === '1' ? '1' : '2',
        catatan: s(d.catatan),
        diagRujukan: s(d.diagRujukan).toUpperCase(),
        tipeRujukan: s(d.tipeRujukan) || '0',
        // Rujuk balik (tipe 2) tidak memakai poli tujuan.
        poliRujukan: s(d.tipeRujukan) === '2' ? '' : s(d.poliRujukan).toUpperCase(),
        user: userBpjs(user),
      },
    },
  };
}

/** Body POST /PRB/insert (atau PUT /PRB/Update bila noSrb diisi). */
export function prbBody(d, user, noSrb = null) {
  const obat = (d.obat ?? []).map((o) => ({ kdObat: s(o.kdObat), signa1: s(o.signa1), signa2: s(o.signa2), jmlObat: s(o.jmlObat) }));
  const t = noSrb
    ? { noSrb: s(noSrb), noSep: s(d.noSep), alamat: s(d.alamat), email: s(d.email), kodeDPJP: s(d.kodeDPJP), keterangan: s(d.keterangan), saran: s(d.saran), user: userBpjs(user), obat }
    : { noSep: s(d.noSep), noKartu: s(d.noKartu), alamat: s(d.alamat), email: s(d.email), programPRB: s(d.programPRB), kodeDPJP: s(d.kodeDPJP), keterangan: s(d.keterangan), saran: s(d.saran), user: userBpjs(user), obat };
  return { request: { t_prb: t } };
}

/** Body POST/PUT /LPK. */
export function lpkBody(d, user) {
  const rtl = d.rencanaTL ?? {};
  return {
    request: {
      t_lpk: {
        noSep: s(d.noSep),
        tglMasuk: tglBpjs(d.tglMasuk),
        tglKeluar: tglBpjs(d.tglKeluar),
        jaminan: s(d.jaminan) || '1',
        poli: { poli: s(d.poli?.poli).toUpperCase() },
        perawatan: {
          ruangRawat: s(d.perawatan?.ruangRawat),
          kelasRawat: s(d.perawatan?.kelasRawat),
          spesialistik: s(d.perawatan?.spesialistik),
          caraKeluar: s(d.perawatan?.caraKeluar),
          kondisiPulang: s(d.perawatan?.kondisiPulang),
        },
        diagnosa: (d.diagnosa ?? []).map((x) => ({ kode: s(x.kode).toUpperCase(), level: s(x.level) === '1' ? '1' : '2' })),
        procedure: (d.procedure ?? []).map((x) => ({ kode: s(x.kode) })),
        rencanaTL: {
          tindakLanjut: s(rtl.tindakLanjut) || '1',
          dirujukKe: { kodePPK: s(rtl.dirujukKe?.kodePPK) },
          kontrolKembali: { tglKontrol: tglBpjs(rtl.kontrolKembali?.tglKontrol), poli: s(rtl.kontrolKembali?.poli).toUpperCase() },
        },
        DPJP: s(d.DPJP),
        user: userBpjs(user),
      },
    },
  };
}

/** Body POST /SEP/FingerPrint/randomanswer (validasi alternatif bila sidik jari/FRISTA gagal). */
export function randomAnswerBody(d, user) {
  return {
    request: {
      t_sep: {
        noKartu: s(d.noKartu),
        tglSep: tglBpjs(d.tglSep),
        jenPel: s(d.jenPel) === '1' ? '1' : '2',
        ppkPelSep: s(d.ppkPelSep),
        tglLahir: tglBpjs(d.tglLahir),
        ppkPst: s(d.ppkPst),
        user: userBpjs(user),
      },
    },
  };
}

/** Body iCare FKRTL (POST {base}/api/rs/validate, Content-Type application/json). */
export const icareBody = (noKartu, kodeDokter) => ({ param: s(noKartu), kodedokter: kodeDokterBpjs(kodeDokter) });

/** Nomor surat kontrol / SPRI VClaim: <kode PPK 8><MMYY>K<6 digit>, mis. 0301R0110321K000002. */
export const SURAT_KONTROL_RE = /^[0-9A-Z]{8}\d{4}K\d{6}$/;

/**
 * Draf SEP dari data kunjungan (murni). `k` = baris kunjunganUntukBpjs().
 * @param {object} o { kodePpk, tanggal, spri?:{nomor,kodeDokter,tanggal}, suratKontrol?:{nomor,kodeDokter}, diagAwal? }
 */
export function sepDraftDariKunjungan(k, { kodePpk = '', tanggal, spri = null, suratKontrol = null, diagAwal = '' } = {}) {
  const ri = k.jenis === 'RI';
  const igd = k.jenis === 'IGD';
  let rujukan = { asalRujukan: k.cara_masuk === 'RUJUKAN_FKRTL' ? '2' : '1', tglRujukan: '', noRujukan: s(k.no_rujukan), ppkRujukan: '' };
  let skdp = { noSurat: '', kodeDPJP: '' };
  let assesmentPel = '';
  if (ri) {
    // SEP rawat inap memakai SPRI: rujukan = SPRI dari RS sendiri.
    if (spri?.nomor) {
      rujukan = { asalRujukan: '2', tglRujukan: tglBpjs(spri.tanggal) || tanggal, noRujukan: spri.nomor, ppkRujukan: kodePpk };
      skdp = { noSurat: spri.nomor, kodeDPJP: s(spri.kodeDokter) || s(k.dpjp_bpjs) };
    } else skdp = { noSurat: '', kodeDPJP: s(k.dpjp_bpjs) };
  } else if (igd) {
    // Gawat darurat tidak memerlukan rujukan; faskes perujuk = RS sendiri.
    rujukan = { asalRujukan: '2', tglRujukan: tanggal, noRujukan: '', ppkRujukan: kodePpk };
  } else {
    // Kunjungan kontrol: No. surat kontrol bisa berasal dari SIMRS (bpjs_dokumen) atau diketik di
    // pendaftaran sebagai "no. rujukan" (format <PPK 8><MMYY>K<6 digit>).
    const sk = suratKontrol?.nomor ? suratKontrol : k.cara_masuk === 'KONTROL' && SURAT_KONTROL_RE.test(s(k.no_rujukan)) ? { nomor: s(k.no_rujukan) } : null;
    if (sk) {
      skdp = { noSurat: sk.nomor, kodeDPJP: s(sk.kodeDokter) || s(k.dpjp_bpjs) };
      assesmentPel = '5'; // Tujuan kontrol
      // Rujukan asal diisi dari detail surat kontrol (form SEP memanggil /surat-kontrol/:no).
      if (rujukan.noRujukan === sk.nomor) rujukan = { asalRujukan: '1', tglRujukan: '', noRujukan: '', ppkRujukan: '' };
    }
  }
  return {
    kunjungan_id: k.id,
    noKartu: s(k.no_kartu) || s(k.no_bpjs),
    tglSep: tanggal,
    ppkPelayanan: kodePpk,
    jnsPelayanan: ri ? '1' : '2',
    klsRawat: { klsRawatHak: s(k.kelas_hak_bpjs) || s(k.kelas_bpjs) || '3', klsRawatNaik: '', pembiayaan: '', penanggungJawab: '' },
    noMR: s(k.no_rm),
    rujukan,
    catatan: '',
    diagAwal: s(diagAwal),
    poli: { tujuan: ri ? '' : igd ? 'IGD' : s(k.poli_bpjs), eksekutif: '0' },
    tujuanKunj: '0',
    flagProcedure: '',
    kdPenunjang: '',
    assesmentPel,
    dpjpLayan: ri ? '' : s(k.dpjp_bpjs),
    skdp,
    noTelp: telpBpjs(k.no_hp),
  };
}

/**
 * Kode program PRB (referensi /referensi/diagnosaprb) dari diagnosis ICD-10.
 * Hanya SARAN untuk dokter; keputusan & data klinis tetap di tangan DPJP.
 */
const PRB_ICD = [
  ['01', 'Diabetes Mellitus', /^E1[0-4]/],
  ['02', 'Hipertensi', /^I1[0-5]/],
  ['03', 'Asma', /^J4[56]/],
  ['04', 'Penyakit Jantung', /^I(2[0-5]|50)/],
  ['05', 'PPOK', /^J44/],
  ['06', 'Skizofrenia', /^F20/],
  ['07', 'Stroke', /^I6[0-9]/],
  ['08', 'Epilepsi', /^G4[01]/],
  ['09', 'SLE (Lupus)', /^M32/],
];
export function programPrbDariDiagnosa(kodeIcd) {
  const k = s(kodeIcd).toUpperCase();
  const hit = PRB_ICD.find(([, , re]) => re.test(k));
  return hit ? { kode: hit[0], nama: hit[1] } : null;
}

// =============================================================================
// ANTREAN RS
// =============================================================================

/** jenis kunjungan Antrean: 1 rujukan FKTP, 2 rujukan internal, 3 kontrol, 4 rujukan antar RS. */
export const jenisKunjunganAntrean = (caraMasuk) => ({ KONTROL: 3, RUJUKAN_FKRTL: 4, RUJUKAN_INTERNAL: 2 })[caraMasuk] ?? 1;

/**
 * Body POST /antrean/add dari kunjungan RJ yang didaftarkan di loket RS.
 * @param {object} k  { tanggal, kode_poli, nama_poli, kode_dokter, nama_dokter, no_kartu, nik, no_hp, no_rm, is_pasien_baru,
 *                      cara_masuk, no_rujukan, kode (nomor antrean "P-001"), nomor, penjamin_jenis }
 * @param {object} j  { jam_mulai, jam_selesai, kuota, kuota_jkn } | null
 * @param {{ jkn:number, non:number }} terpakai  jumlah antrean terpakai per jenis (termasuk pasien ini)
 */
export function antreanAddBody(k, j, terpakai, kodeBooking, menitPerPasien = 10, nowMs = Date.now()) {
  const jkn = k.penjamin_jenis === 'BPJS';
  const jam = j ? `${s(j.jam_mulai).slice(0, 5)}-${s(j.jam_selesai).slice(0, 5)}` : '08:00-14:00';
  const kuotaJkn = Number(j?.kuota_jkn ?? 0);
  const kuotaNon = Math.max(0, Number(j?.kuota ?? 0) - kuotaJkn);
  const mulai = new Date(`${tglBpjs(k.tanggal)}T${jam.slice(0, 5)}:00`).getTime();
  // Pendaftaran di hari yang sama setelah jam mulai praktik: estimasi tidak boleh sebelum pasien
  // didaftarkan (TaskID 3) — pasien tidak mungkin dilayani sebelum datang.
  const estimasi = mulai + (Number(k.nomor) - 1) * menitPerPasien * 60_000;
  const hariSama = tglBpjs(k.tanggal) === new Date(nowMs - new Date(nowMs).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  return {
    kodebooking: kodeBooking,
    jenispasien: jkn ? 'JKN' : 'NON JKN',
    // Katalog Antrean RS: NON JKN → nomorkartu & nomorreferensi WAJIB kosong. JKN → kartu kunjungan,
    // jatuh ke no. BPJS pasien (seperti sepDraftDariKunjungan) bila kunjungan tidak menyimpan no_kartu.
    nomorkartu: jkn ? s(k.no_kartu) || s(k.no_bpjs) : '',
    nik: s(k.nik),
    nohp: telpBpjs(k.no_hp),
    kodepoli: s(k.kode_poli),
    namapoli: s(k.nama_poli),
    pasienbaru: k.is_pasien_baru ? 1 : 0,
    norm: s(k.no_rm),
    tanggalperiksa: tglBpjs(k.tanggal),
    kodedokter: kodeDokterBpjs(k.kode_dokter),
    namadokter: s(k.nama_dokter),
    jampraktek: jam,
    jeniskunjungan: jenisKunjunganAntrean(k.cara_masuk),
    nomorreferensi: jkn ? s(k.no_rujukan) : '',
    nomorantrean: s(k.kode),
    angkaantrean: Number(k.nomor),
    estimasidilayani: hariSama ? Math.max(estimasi, Math.ceil(nowMs / 60_000) * 60_000) : estimasi,
    sisakuotajkn: Math.max(0, kuotaJkn - Number(terpakai?.jkn ?? 0)),
    kuotajkn: kuotaJkn,
    sisakuotanonjkn: Math.max(0, kuotaNon - Number(terpakai?.non ?? 0)),
    kuotanonjkn: kuotaNon,
    keterangan: 'Peserta harap 30 menit lebih awal guna pencatatan administrasi.',
  };
}

/** jenisresep Antrean: "Tidak ada" / "Racikan" / "Non racikan" dari daftar item resep. */
export function jenisResepAntrean(items) {
  if (!items?.length) return 'Tidak ada';
  return items.some((i) => i.racikan_grup) ? 'Racikan' : 'Non racikan';
}

/**
 * Body POST /antrean/updatewaktu. `waktu` epoch MILIDETIK. jenisresep opsional
 * (hanya bila RS memakai antrean farmasi; katalog: "dapat dihilangkan").
 */
export function updateWaktuBody({ kodeBooking, taskId, waktu, jenisResep = null }) {
  const ms = waktu instanceof Date ? waktu.getTime() : Number(waktu);
  const body = { kodebooking: s(kodeBooking), taskid: Number(taskId), waktu: Math.round(ms) };
  if (jenisResep) body.jenisresep = jenisResep;
  return body;
}

/**
 * Katalog: waktu task kecil harus lebih dulu dari task besar. Bila jam pencatatan
 * lokal sama/mundur (mis. dua klik di detik yang sama), geser 1 detik setelah task
 * sebelumnya agar tidak ditolak BPJS.
 */
export const waktuTaskBerurutan = (waktuMs, sebelumnyaMs) => (sebelumnyaMs && waktuMs <= sebelumnyaMs ? sebelumnyaMs + 1000 : waktuMs);

/** Body POST /antrean/farmasi/add. jenisresep "racikan" / "non racikan" (huruf kecil sesuai katalog). */
export const antreanFarmasiBody = ({ kodeBooking, jenisResep, nomorAntrean, keterangan = '' }) => ({
  kodebooking: s(kodeBooking),
  jenisresep: s(jenisResep).toLowerCase() === 'racikan' ? 'racikan' : 'non racikan',
  nomorantrean: Number(nomorAntrean) || 0,
  keterangan: s(keterangan),
});

/** Body POST /jadwaldokter/updatejadwaldokter. hari 1=Senin … 7=Minggu, 8=libur nasional. */
export function jadwalDokterBody({ kodePoli, kodeSubspesialis, kodeDokter, jadwal }) {
  return {
    kodepoli: s(kodePoli),
    kodesubspesialis: s(kodeSubspesialis) || s(kodePoli),
    kodedokter: kodeDokterBpjs(kodeDokter),
    jadwal: (jadwal ?? []).map((j) => ({ hari: String(j.hari), buka: s(j.jam_mulai ?? j.buka).slice(0, 5), tutup: s(j.jam_selesai ?? j.tutup).slice(0, 5) })),
  };
}

// =============================================================================
// APLICARES
// =============================================================================

/** Body POST /rest/bed/create|update/{ppk}. Nilai angka dikirim sebagai string (sesuai katalog). */
export const aplicaresBedBody = (r) => ({
  kodekelas: s(r.kode_kelas),
  koderuang: s(r.kode_ruang),
  namaruang: s(r.nama_ruang),
  kapasitas: String(Number(r.kapasitas) || 0),
  tersedia: String(Number(r.tersedia) || 0),
  // SIMRS tidak membedakan bed per jenis kelamin → semua masuk "pria/wanita".
  tersediapria: '0',
  tersediawanita: '0',
  tersediapriawanita: String(Number(r.tersedia) || 0),
});

// =============================================================================
// APOTEK ONLINE (resep obat PRB / kronis belum stabil / kemoterapi)
// =============================================================================

/** KDJNSOBAT: 1 obat PRB, 2 obat kronis belum stabil, 3 obat kemoterapi. */
export const JENIS_OBAT_APOTEK = { PRB: '1', KRONIS: '2', KEMOTERAPI: '3' };

/** Body POST /sjpresep/v3/insert. */
export function apotekResepBody({ tglSjp, noSep, poliBpjs, jenisObat, noResep, user, tglResep, tglPelayanan, kodeDokter, iterasi = false }) {
  return {
    TGLSJP: tglJam(tglSjp),
    REFASALSJP: s(noSep),
    POLIRSP: s(poliBpjs).toUpperCase(),
    KDJNSOBAT: s(jenisObat) || '2',
    // Katalog: nomor resep maks 5 digit & unik dalam 1 bulan klaim.
    NORESEP: s(noResep).slice(-5),
    IDUSERSJP: userBpjs(user),
    TGLRSP: tglJam(tglResep),
    TGLPELRSP: tglJam(tglPelayanan),
    KdDokter: s(kodeDokter) || '0',
    iterasi: iterasi ? '1' : '0',
  };
}

/**
 * Body POST /obatnonracikan/v3/insert atau /obatracikan/v3/insert (bila `racikan`).
 * SIGNA1OBT × SIGNA2OBT = aturan pakai (mis. 3 × 1), JHO = jumlah hari obat.
 */
export function apotekObatBody({ noSjp, noResep, kodeObat, namaObat, signa1, signa2, jumlah, hari, catatan = '', racikan = null }) {
  const base = {
    NOSJP: s(noSjp),
    NORESEP: s(noResep).slice(-5),
    KDOBT: s(kodeObat),
    NMOBAT: s(namaObat).slice(0, 100),
    SIGNA1OBT: Number(signa1) || 1,
    SIGNA2OBT: Number(signa2) || 1,
    JMLOBT: Number(jumlah) || 0,
    JHO: Number(hari) || 0,
    CatKhsObt: s(catatan).slice(0, 100),
  };
  if (!racikan) return base;
  return { NOSJP: base.NOSJP, NORESEP: base.NORESEP, JNSROBT: s(racikan.jenis) || 'R.01', KDOBT: base.KDOBT, NMOBAT: base.NMOBAT, SIGNA1OBT: base.SIGNA1OBT, SIGNA2OBT: base.SIGNA2OBT, PERMINTAAN: Number(racikan.permintaan) || 1, JMLOBT: base.JMLOBT, JHO: base.JHO, CatKhsObt: base.CatKhsObt };
}

/** Pecah signa lokal "3x1 sesudah makan" → { signa1: 3, signa2: 1 }. */
export function pecahSigna(signa) {
  const m = s(signa).match(/(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return { signa1: 1, signa2: 1 };
  return { signa1: Number(m[1].replace(',', '.')), signa2: Number(m[2].replace(',', '.')) };
}

/** Jumlah hari obat (JHO) = jumlah ÷ (signa1 × signa2), dibulatkan ke atas. */
export const hariObat = (jumlah, signa1, signa2) => {
  const perHari = (Number(signa1) || 1) * (Number(signa2) || 1);
  return Math.max(1, Math.ceil((Number(jumlah) || 0) / perHari));
};

/** Body DELETE /hapusresep. */
export const apotekHapusResepBody = ({ noSjp, noSep, noResep }) => ({ nosjp: s(noSjp), refasalsjp: s(noSep), noresep: s(noResep) });

/** Body POST /daftarresep. */
export const apotekDaftarResepBody = ({ kodeApotek, jenisObat = '0', jenisTanggal = 'TGLPELSJP', dari, sampai }) => ({
  kdppk: s(kodeApotek),
  KdJnsObat: s(jenisObat) || '0',
  JnsTgl: jenisTanggal === 'TGLRSP' ? 'TGLRSP' : 'TGLPELSJP',
  TglMulai: tglJam(dari, '00:00:00'),
  TglAkhir: tglJam(sampai, '23:59:59'),
});

// =============================================================================
// E-KLAIM (INA-CBG / iDRG)
// =============================================================================

/** Data new_claim. gender: 1 laki-laki, 2 perempuan. tgl_lahir 'YYYY-MM-DD HH:mm:ss'. */
export const eklaimNewClaimData = (k) => ({
  nomor_kartu: s(k.no_kartu) || s(k.no_bpjs),
  nomor_sep: s(k.no_sep),
  nomor_rm: s(k.no_rm),
  nama_pasien: s(k.nama),
  tgl_lahir: tglJam(k.tanggal_lahir),
  gender: k.jenis_kelamin === 'L' ? '1' : '2',
});

/**
 * cara_masuk E-Klaim: gp (rujukan FKTP), hosp-trans (rujukan FKRTL), mp (rujukan spesialis),
 * outp (dari rawat jalan), inp (dari rawat inap), emd (dari IGD), born (lahir di RS), other.
 * Rawat inap mengikuti jenis kunjungan asal (IGD → emd, poli → outp).
 */
export function caraMasukEklaim(caraMasuk, jenis, asalJenis = null) {
  if (jenis === 'RI' && asalJenis) return asalJenis === 'IGD' ? 'emd' : asalJenis === 'RI' ? 'inp' : 'outp';
  const m = { RUJUKAN_FKTP: 'gp', RUJUKAN_FKRTL: 'hosp-trans', RUJUKAN_INTERNAL: 'mp', KONTROL: 'outp', LAHIR: 'born', LAHIR_DI_RS: 'born' }[s(caraMasuk).toUpperCase()];
  return m ?? (jenis === 'IGD' ? 'emd' : 'other');
}

/** discharge_status E-Klaim: 1 persetujuan dokter, 2 dirujuk, 3 APS, 4 meninggal, 5 lain-lain. */
export const dischargeEklaim = (caraPulang) => ({ ATAS_PERSETUJUAN: '1', KONTROL: '1', DIRAWAT: '1', DIRUJUK: '2', APS: '3', ATAS_PERMINTAAN_SENDIRI: '3', MENINGGAL: '4' })[s(caraPulang).toUpperCase()] ?? '5';

/** jenis_rawat E-Klaim: 1 rawat inap, 2 rawat jalan, 3 rawat IGD. */
export const jenisRawatEklaim = (jenis) => (jenis === 'RI' ? '1' : jenis === 'IGD' ? '3' : '2');

export const TARIF_RS_KEYS = [
  'prosedur_non_bedah', 'prosedur_bedah', 'konsultasi', 'tenaga_ahli', 'keperawatan', 'penunjang', 'radiologi', 'laboratorium',
  'pelayanan_darah', 'rehabilitasi', 'kamar', 'rawat_intensif', 'obat', 'obat_kronis', 'obat_kemoterapi', 'alkes', 'bmhp', 'sewa_alat',
];

/**
 * Kelompokkan item tagihan ke 18 kategori tarif_rs E-Klaim. Nilai string bulat (rupiah).
 * Item: { sumber, subtotal, kategori_layanan, jenis_barang, kelas_kode, kronis, kemoterapi }
 */
export function kelompokTarifRs(items) {
  const t = Object.fromEntries(TARIF_RS_KEYS.map((k) => [k, 0]));
  for (const it of items ?? []) {
    const v = Number(it.subtotal) || 0;
    const kat = s(it.kategori_layanan).toUpperCase();
    switch (it.sumber) {
      case 'LAB': t.laboratorium += v; break;
      case 'RADIOLOGI': t.radiologi += v; break;
      case 'BANK_DARAH': case 'DARAH': t.pelayanan_darah += v; break;
      case 'KAMAR': (['ICU', 'ICCU', 'NICU', 'PICU', 'HCU'].includes(s(it.kelas_kode).toUpperCase()) ? (t.rawat_intensif += v) : (t.kamar += v)); break;
      case 'OBAT':
        if (it.jenis_barang === 'ALKES') t.alkes += v;
        else if (it.jenis_barang === 'BMHP') t.bmhp += v;
        else if (it.kemoterapi) t.obat_kemoterapi += v;
        else if (it.kronis) t.obat_kronis += v;
        else t.obat += v;
        break;
      case 'TINDAKAN':
        if (kat === 'OPERASI') t.prosedur_bedah += v;
        else if (['KONSULTASI', 'VISITE'].includes(kat)) t.konsultasi += v;
        else if (['ANESTESI', 'TENAGA_AHLI'].includes(kat)) t.tenaga_ahli += v;
        else if (['KEPERAWATAN', 'ASKEP'].includes(kat)) t.keperawatan += v;
        else if (['REHABILITASI', 'FISIOTERAPI', 'REHAB_MEDIK'].includes(kat)) t.rehabilitasi += v;
        else if (['SEWA_ALAT', 'ALAT'].includes(kat)) t.sewa_alat += v;
        else if (['GIZI', 'PENUNJANG'].includes(kat)) t.penunjang += v;
        else t.prosedur_non_bedah += v;
        break;
      default: t.penunjang += v; // administrasi & lain-lain
    }
  }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(Math.round(v))]));
}

/**
 * Data set_claim_data (Manual WS E-Klaim 5.8 / 5.10). Tanggal 'YYYY-MM-DD HH:mm:ss'.
 * @param {object} k   kunjungan + pasien (no_sep, no_kartu, waktu_daftar, waktu_selesai, jenis, cara_masuk, cara_pulang, kelas_bpjs, dokter_nama, berat_lahir?, sistole?, diastole?)
 * @param {{ diagnosa:{kode,tipe}[], prosedur:{kode}[] }} koding
 * @param {object} tarifRs hasil kelompokTarifRs()
 * @param {{ kode_tarif?:string, coder_nik?:string }} cfg
 */
export function eklaimClaimData(k, koding, tarifRs, cfg = {}) {
  const diag = [...(koding?.diagnosa ?? [])].sort((a, b) => (a.tipe === 'PRIMER' ? -1 : b.tipe === 'PRIMER' ? 1 : 0)).map((d) => s(d.kode).toUpperCase()).filter(Boolean);
  const proc = (koding?.prosedur ?? []).map((p) => s(p.kode)).filter(Boolean);
  const ri = k.jenis === 'RI';
  return {
    nomor_sep: s(k.no_sep),
    nomor_kartu: s(k.no_kartu) || s(k.no_bpjs),
    tgl_masuk: tglJam(k.waktu_daftar),
    tgl_pulang: tglJam(k.waktu_selesai || k.waktu_daftar),
    cara_masuk: caraMasukEklaim(k.cara_masuk, k.jenis, k.asal_jenis),
    jenis_rawat: jenisRawatEklaim(k.jenis),
    // Rawat jalan/IGD memakai kelas 3 (tarif RJ tidak berkelas).
    kelas_rawat: ri ? s(k.kelas_bpjs) || '3' : '3',
    adl_sub_acute: '',
    adl_chronic: '',
    icu_indikator: k.icu_los ? '1' : '0',
    icu_los: String(Number(k.icu_los) || 0),
    ventilator_hour: String(Number(k.ventilator_hour) || 0),
    upgrade_class_ind: k.naik_kelas ? '1' : '0',
    upgrade_class_class: k.naik_kelas ? s(k.naik_kelas) : '',
    upgrade_class_los: k.naik_kelas ? String(Number(k.naik_kelas_los) || 0) : '',
    // Manual 5.8: kelima parameter naik kelas dikirim bersamaan (tanpa payor → galat E2064).
    // add_payment_pct hanya bermakna untuk naik ke VIP/VVIP (di atas kelas 1; PMK 3/2023 maks 75%).
    upgrade_class_payor: k.naik_kelas ? s(k.naik_kelas_payor) || 'peserta' : '',
    add_payment_pct: k.naik_kelas ? (['vip', 'vvip'].includes(s(k.naik_kelas)) ? String(Math.min(75, Math.max(0, Number(k.naik_kelas_pct) || 0))) : '0') : '',
    birth_weight: String(Number(k.berat_lahir) || 0),
    sistole: Number(k.sistole) || 0,
    diastole: Number(k.diastole) || 0,
    discharge_status: dischargeEklaim(k.cara_pulang),
    diagnosa: diag.join('#') || '#',
    procedure: proc.join('#') || '#',
    tarif_rs: tarifRs,
    tarif_poli_eks: '0',
    nama_dokter: s(k.dokter_nama),
    kode_tarif: s(cfg.kode_tarif) || 'CS',
    payor_id: '3',
    payor_cd: 'JKN',
    cob_cd: '#',
    coder_nik: s(cfg.coder_nik),
  };
}

/** Kode koding untuk iDRG: diagnosa & prosedur dipisah "#" (primer di depan). */
export function kodingIdrg(koding) {
  const d = eklaimClaimData({ jenis: 'RJ' }, koding, {}, {});
  return { diagnosa: d.diagnosa, procedure: d.procedure };
}

/**
 * Ambil hasil grouper INA-CBG dari respons E-Klaim (format 5.8 `response.cbg` maupun
 * iDRG 5.10 `response_inacbg`), stage 1 & stage 2.
 * Tarif = `tariff` (5.10: sudah termasuk top-up special CMG); bila tidak ada (5.8) = tarif CBG + Σ special CMG.
 * Kode grup berawalan "X" = hasil grouping ERROR (manual 5.10 §16) → stage 2 tidak boleh dijalankan.
 */
export function hasilGrouperInacbg(json) {
  const r = json?.response_inacbg ?? json?.response ?? json ?? {};
  const cbg = r.cbg ?? {};
  const kode = cbg.code ?? r.kode ?? null;
  const specialCmg = (Array.isArray(r.special_cmg) ? r.special_cmg : [])
    .filter((x) => x && x.code)
    .map((x) => ({ code: s(x.code), description: s(x.description), tariff: Number(x.tariff) || 0, type: s(x.type) }));
  const totalSpecial = specialCmg.reduce((a, x) => a + x.tariff, 0);
  const dasarCbg = Number(cbg.tariff ?? r.tarif ?? json?.tarif ?? 0) || 0;
  const tarif = r.tariff != null && r.tariff !== '' ? Number(r.tariff) || 0 : dasarCbg + totalSpecial;
  const tarifDasar = r.base_tariff != null && r.base_tariff !== '' ? Number(r.base_tariff) || 0 : tarif - totalSpecial;
  const opsiMentah = Array.isArray(json?.special_cmg_option) ? json.special_cmg_option : Array.isArray(r.special_cmg_option) ? r.special_cmg_option : [];
  const specialCmgOption = opsiMentah.filter((x) => x && x.code).map((x) => ({ code: s(x.code), description: s(x.description), type: s(x.type) }));
  return {
    kode,
    tarif,
    tarifDasar,
    tarifSpecialCmg: totalSpecial,
    deskripsi: cbg.description ?? null,
    severity: kode ? String(kode).split('-').pop() : null,
    specialCmgOption,
    specialCmg,
    error: Boolean(kode && /^X/i.test(String(kode))),
  };
}

/**
 * Validasi pilihan special CMG untuk grouper stage 2 (manual 5.10 §17): kode harus berasal dari
 * `special_cmg_option` stage 1; lebih dari satu kode hanya boleh bila TYPE-nya berbeda.
 * @returns {{ ok: true, nilai: string } | { ok: false, pesan: string }}  nilai = "KODE#KODE"
 */
export function validasiSpecialCmg(pilihan, opsi) {
  const daftar = (pilihan ?? []).map((x) => s(x)).filter(Boolean);
  const kode = [...new Set(daftar)];
  if (!kode.length) return { ok: false, pesan: 'Pilih minimal satu special CMG' };
  if (kode.length !== daftar.length) return { ok: false, pesan: 'Kode special CMG tidak boleh ganda' };
  const peta = new Map((opsi ?? []).map((o) => [s(o.code), s(o.type).toLowerCase()]));
  const asing = kode.filter((k) => !peta.has(k));
  if (asing.length) return { ok: false, pesan: `Kode special CMG tidak ada di opsi hasil grouping stage 1: ${asing.join(', ')}` };
  const tipe = kode.map((k) => peta.get(k));
  if (new Set(tipe).size !== tipe.length) return { ok: false, pesan: 'Hanya satu special CMG per jenis (Special Procedure / Prosthesis / Drug / Investigation)' };
  return { ok: true, nilai: kode.join('#') };
}

/** Jam PENUH pemakaian ventilator (dibulatkan ke bawah — tidak pernah menambah jam; lihat Permenkes 16/2019). */
export function jamVentilator(mulai, selesai) {
  if (!mulai || !selesai) return 0;
  const a = new Date(String(mulai).replace(' ', 'T')).getTime();
  const b = new Date(String(selesai).replace(' ', 'T')).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.floor((b - a) / 3_600_000);
}

const benarNilai = (v) => v === true || v === 1 || v === '1' || v === 'true';
const angkaStr = (v) => (v === null || v === undefined || v === '' ? '' : String(Math.trunc(Number(v))));
const bit = (v) => (benarNilai(v) ? '1' : '0');

/**
 * Elemen tambahan set_claim_data E-Klaim 5.10.6 dari data klinis EFEKTIF (otomatis dari RME, lalu
 * dikoreksi koder). Parameter yang tidak disertakan = tidak diubah di E-Klaim, jadi elemen hanya
 * dikirim bila datanya ada. Nama & bentuk field mengikuti manual 5.10 §4 (set_claim_data).
 * @param {object} d  { ventilator?, persalinan?, apgar?, dializer_single_use?, kantong_darah?, alteplase_ind? }
 * @param {{ payor_id?:string, payor_cd?:string, bayi?:boolean, nomor_klaim_ibu?:string, bayi_lahir_status_cd?:number|string }|null} [payor]
 * @param {{ no_kartu?:string, no_bpjs?:string, nik?:string, jenis_identitas_lain?:string, no_identitas_lain?:string }|null} [pasien]
 *        opsional — bila diberikan & payor non-JKN (payor_id ≠ 3, bukan bayi), pasien tanpa kartu JKN dikirim
 *        dengan NIK/paspor/KITAS + nomor_kartu_t (lihat nomorKartuEklaim). Tanpa argumen ini perilaku lama.
 */
export function eklaimClaimDataTambahan(d = {}, payor = null, pasien = null) {
  const out = {};
  const v = d.ventilator;
  if (v && benarNilai(v.use_ind) && v.start_dttm && v.stop_dttm) {
    out.ventilator = { use_ind: '1', start_dttm: tglJam(v.start_dttm), stop_dttm: tglJam(v.stop_dttm) };
    // Beberapa episode (disapih lalu dipasang lagi): `jam` = Σ jam penuh tiap episode ≤ rentang mulai–selesai.
    const rentang = jamVentilator(v.start_dttm, v.stop_dttm);
    out.ventilator_hour = String(v.jam != null && v.jam !== '' && Number.isFinite(Number(v.jam)) ? Math.min(Math.max(0, Math.trunc(Number(v.jam))), rentang) : rentang);
  }
  const p = d.persalinan;
  if (p && (p.delivery?.length || (p.usia_kehamilan != null && p.usia_kehamilan !== ''))) {
    out.persalinan = {
      usia_kehamilan: angkaStr(p.usia_kehamilan),
      gravida: angkaStr(p.gravida),
      partus: angkaStr(p.partus),
      abortus: angkaStr(p.abortus),
      onset_kontraksi: s(p.onset_kontraksi),
      delivery: (p.delivery ?? []).map((x, i) => {
        const shk = s(x.shk_spesimen_ambil);
        return {
          delivery_sequence: String(Number(x.delivery_sequence) || i + 1),
          delivery_method: s(x.delivery_method),
          delivery_dttm: tglJam(x.delivery_dttm),
          letak_janin: s(x.letak_janin),
          kondisi: s(x.kondisi),
          use_manual: bit(x.use_manual),
          use_forcep: bit(x.use_forcep),
          use_vacuum: bit(x.use_vacuum),
          ...(shk ? { shk_spesimen_ambil: shk } : {}),
          ...(shk === 'ya' ? { shk_lokasi: s(x.shk_lokasi), shk_spesimen_dttm: tglJam(x.shk_spesimen_dttm) } : {}),
          ...(shk === 'tidak' ? { shk_alasan: s(x.shk_alasan) } : {}),
        };
      }),
    };
  }
  const a = d.apgar;
  const komponen = (m) => ({ appearance: Number(m.appearance), pulse: Number(m.pulse), grimace: Number(m.grimace), activity: Number(m.activity), respiration: Number(m.respiration) });
  if (a?.menit_1 && a?.menit_5) out.apgar = { menit_1: komponen(a.menit_1), menit_5: komponen(a.menit_5) };
  if (d.dializer_single_use != null && d.dializer_single_use !== '') out.dializer_single_use = Number(bit(d.dializer_single_use));
  if (d.kantong_darah != null && d.kantong_darah !== '' && Number(d.kantong_darah) > 0) out.kantong_darah = Math.trunc(Number(d.kantong_darah));
  if (d.alteplase_ind != null && d.alteplase_ind !== '') out.alteplase_ind = Number(bit(d.alteplase_ind));
  if (payor) {
    if (payor.payor_id) out.payor_id = s(payor.payor_id);
    if (payor.payor_cd) out.payor_cd = s(payor.payor_cd);
    if (payor.bayi) {
      // Jaminan Bayi Baru Lahir (payor_id 73): nomor_kartu = nomor klaim (SEP) ibu dengan nomor_kartu_t
      // "klaim_ibu" (E2052/E2053); bayi_lahir_status_cd 1 = tanpa kelainan, 2 = dengan kelainan (E2054).
      out.nomor_kartu = s(payor.nomor_klaim_ibu);
      out.nomor_kartu_t = 'klaim_ibu';
      out.bayi_lahir_status_cd = Number(payor.bayi_lahir_status_cd) === 2 ? 2 : 1;
    } else if (pasien && s(payor.payor_id) !== '3') {
      // Payor non-JKN: pasien tanpa kartu JKN 13 digit → identitas lain dengan nomor_kartu_t sesuai manual.
      const idt = nomorKartuEklaim(pasien);
      if (idt && idt.nomor_kartu_t !== 'kartu_jkn') Object.assign(out, idt);
    }
  }
  return out;
}

/**
 * Identitas peserta untuk `nomor_kartu` + `nomor_kartu_t` set_claim_data E-Klaim.
 * Nilai nomor_kartu_t (Manual WS E-Klaim 5.10.7): nik, kitas, paspor, kartu_jkn, kk, unhcr, kelurahan,
 * dinsos, dinkes, sjp, klaim_ibu, lainnya. Urutan: kartu JKN 13 digit → NIK (struktur valid) →
 * paspor/KITAS (KITAP dicatat sebagai kitas). Tidak ada identitas → null (biarkan nomor_kartu apa adanya).
 * @param {{ no_kartu?:string, no_bpjs?:string, nik?:string, jenis_identitas_lain?:string, no_identitas_lain?:string }} p
 * @returns {{ nomor_kartu:string, nomor_kartu_t:string } | null}
 */
export function nomorKartuEklaim(p = {}) {
  const kartu = [s(p.no_kartu), s(p.no_bpjs)].map((v) => v.replace(/\D/g, '')).find((v) => /^\d{13}$/.test(v) && !/^0{13}$/.test(v));
  if (kartu) return { nomor_kartu: kartu, nomor_kartu_t: 'kartu_jkn' };
  const nik = s(p.nik).replace(/\D/g, '');
  if (validNik(nik)) return { nomor_kartu: nik, nomor_kartu_t: 'nik' };
  const lain = s(p.no_identitas_lain).toUpperCase().replace(/[\s-]/g, '');
  const jenis = { PASPOR: 'paspor', KITAS: 'kitas', KITAP: 'kitas' }[s(p.jenis_identitas_lain).toUpperCase()];
  if (lain && jenis) return { nomor_kartu: lain, nomor_kartu_t: jenis };
  return null;
}

/** Bulan/tanggal helper untuk filter BPJS (MM 2 digit). */
export const bulan2 = (m) => pad2(Number(m) || 1);
