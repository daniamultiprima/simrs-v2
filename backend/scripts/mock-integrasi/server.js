#!/usr/bin/env node
/**
 * SERVER TIRUAN INTEGRASI (perekam) — HANYA UNTUK PENGEMBANGAN / QA. JANGAN dipakai di produksi.
 *
 * Meniru API eksternal secukupnya agar alur SIMRS berjalan, MEREKAM setiap permintaan
 * (method, path, header, body terdekode) dan MEMVALIDASI formatnya terhadap spesifikasi
 * (validasi.js). Kredensial di bawah PALSU — isi kredensial yang sama di Konsol Sistem →
 * Integrasi (mode Development) dengan URL mengarah ke server ini.
 *
 *   node scripts/mock-integrasi/server.js [--port 4990] [--smtp 2525] [--app http://127.0.0.1:4000] [--log rekaman.jsonl] [--peserta peserta-demo.json]
 *
 * URL yang diisi di Konsol (contoh port 4990):
 *   BPJS_VCLAIM    base_url http://127.0.0.1:4990/vclaim-rest   icare_url http://127.0.0.1:4990/wsihs/api/rs/validate
 *   BPJS_ANTREAN   http://127.0.0.1:4990/antreanrs       BPJS_APLICARES http://127.0.0.1:4990/aplicaresws
 *   BPJS_APOTEK    http://127.0.0.1:4990/apotek-rest
 *   SATUSEHAT      auth http://127.0.0.1:4990/oauth2/v1  base http://127.0.0.1:4990/fhir-r4/v1
 *   EKLAIM         http://127.0.0.1:4990/E-Klaim/ws.php  SIRANAP http://127.0.0.1:4990/fo/index.php
 *   WHATSAPP       http://127.0.0.1:4990/wa/kirim        SMTP host 127.0.0.1 port 2525 (tanpa TLS)
 *   SITB/SIHA/SKDR/MPDN  http://127.0.0.1:4990 + path /sitb/kasus, /siha/kasus, /skdr/w2, /mpdn/notifikasi
 *   HL7_GATEWAY    lis_host/ris_host 127.0.0.1 port 2575 (MLLP; --mllp <port>, 0 = acak) → ACK AA/AE + rekaman HL7_LIS/HL7_RIS
 *   TTE (BSRE)     http://127.0.0.1:4990/tte            DUKCAPIL http://127.0.0.1:4990 path /dukcapil/get_json/RS/CALL_NIK
 *   Payment gateway: jalankan backend dengan INTEGRASI_IZINKAN_LOKAL=true INTEGRASI_TIRUAN_URL=http://127.0.0.1:4990
 *
 * Kendali:
 *   GET  /__log?dari=<no>&layanan=<X>   rekaman (+ daftar masalah format per permintaan)
 *   GET  /__ringkas                      jumlah permintaan & masalah per layanan
 *   POST /__reset                        kosongkan rekaman
 *   POST /__atur  { dukcapil:{<nik>:{NAMA_LGKP,TGL_LHR,JENIS_KLMIN}}, gagal:[{pola,status,kali}], biometrik:{<noka>:'1'}, eklaimUploadGagal:N }
 *   POST /__bayar { provider:'midtrans'|'xendit'|'stripe', order_id }  → tandai lunas & kirim webhook bertanda tangan ke --app
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import crypto from 'node:crypto';
import LZString from 'lz-string';
import * as V from './validasi.js';

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : process.env[`MOCK_${n.toUpperCase()}`] ?? d;
};
const PORT = Number(arg('port', 4990));
const SMTP_PORT = Number(arg('smtp', 2525));
const MLLP_PORT = Number(arg('mllp', 2575));
const APP_URL = String(arg('app', 'http://127.0.0.1:4000')).replace(/\/$/, '');
const LOG_FILE = arg('log', null);

/** Kredensial PALSU (boleh ditimpa lewat env MOCK_KRED berisi JSON). */
export const KRED = {
  bpjs: { consId: '90001', secret: 'tiruan-rahasia-bpjs', userKey: 'tiruan-uk-vclaim', userKeyAntrean: 'tiruan-uk-antrean', userKeyApotek: 'tiruan-uk-apotek', ppk: '0301R001', kodeApotek: '0301A001' },
  satusehat: { clientId: 'tiruan-client', clientSecret: 'tiruan-ss-secret', org: '10000001' },
  eklaim: { keyHex: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90' },
  siranap: { kodeRs: '3171999', password: 'tiruan-siranap' },
  wa: { token: 'tiruan-wa-token' },
  smtp: { user: 'tiruan', password: 'tiruan-smtp' },
  program: { token: 'tiruan-program' },
  tte: { user: 'esign', password: 'tiruan-tte' },
  dukcapil: { userId: 'tiruan', password: 'tiruan-dukcapil' },
  midtrans: { serverKey: 'SB-Mid-server-TIRUAN' },
  xendit: { secret: 'xnd_development_TIRUAN', webhookToken: 'tiruan-xendit-cb' },
  stripe: { secret: 'sk_test_TIRUAN', whsec: 'whsec_TIRUAN' },
  ...(process.env.MOCK_KRED ? JSON.parse(process.env.MOCK_KRED) : {}),
};

// ---- Rekaman -----------------------------------------------------------------
const rekaman = [];
let nomor = 0;
const aturan = { dukcapil: {}, gagal: [], hakKelas: '3', biometrik: {}, eklaimUploadGagal: 0, eklaimSpecialCmg: false };
function catat(r) {
  r.no = ++nomor;
  r.waktu = new Date().toISOString();
  rekaman.push(r);
  if (rekaman.length > 3000) rekaman.splice(0, rekaman.length - 3000); // proses jangka panjang (simulator demo): batasi memori
  if (LOG_FILE) fs.appendFileSync(LOG_FILE, `${JSON.stringify(r)}\n`);
  const tanda = r.masalah?.length ? `  ⚠ ${r.masalah.length} masalah: ${r.masalah.slice(0, 3).join(' | ')}` : '';
  console.log(`#${r.no} ${r.layanan} ${r.method} ${r.path} → ${r.status}${tanda}`);
}

// ---- Kripto BPJS (implementasi mandiri, untuk cek silang dengan aplikasi) -------
function bpjsEnkripsi(data, timestamp) {
  const key = crypto.createHash('sha256').update(`${KRED.bpjs.consId}${KRED.bpjs.secret}${timestamp}`).digest();
  const c = crypto.createCipheriv('aes-256-cbc', key, key.subarray(0, 16));
  return Buffer.concat([c.update(LZString.compressToEncodedURIComponent(JSON.stringify(data)), 'utf8'), c.final()]).toString('base64');
}
const ekKey = () => Buffer.from(KRED.eklaim.keyHex, 'hex');
function eklaimEnkripsi(obj) {
  const key = ekKey();
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-cbc', key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  const sig = crypto.createHmac('sha256', key).update(enc).digest().subarray(0, 10);
  return `----BEGIN ENCRYPTED DATA----\n${Buffer.concat([sig, iv, enc]).toString('base64')}\n----END ENCRYPTED DATA----`;
}
function eklaimDekripsi(text) {
  const raw = Buffer.from(String(text).replace(/\s+/g, ''), 'base64');
  const key = ekKey();
  const sig = raw.subarray(0, 10);
  const iv = raw.subarray(10, 26);
  const enc = raw.subarray(26);
  const calc = crypto.createHmac('sha256', key).update(enc).digest().subarray(0, 10);
  if (!crypto.timingSafeEqual(sig, calc)) throw new Error('signature E-Klaim permintaan tidak cocok');
  const d = crypto.createDecipheriv('aes-256-cbc', key, iv);
  return JSON.parse(Buffer.concat([d.update(enc), d.final()]).toString('utf8'));
}

// ---- Utilitas ------------------------------------------------------------------
const hariIni = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const tglLalu = (n) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
// Mulai acak per proses agar nomor dokumen tiruan tidak bentrok dengan data uji sebelumnya.
const acak = () => Math.floor(Math.random() * 400_000);
const seq = { sep: acak(), kontrol: acak(), spri: acak(), srb: acak(), sjp: acak(), rujukan: acak(), prog: 0 };
const pad = (n, l) => String(n).padStart(l, '0');
const json = (res, status, obj, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(obj));
};
function parseJson(s) {
  try {
    return s ? JSON.parse(s) : undefined;
  } catch {
    return { __bukan_json: String(s).slice(0, 500) };
  }
}
const gagalTerjadwal = (layanan, path) => {
  const a = aturan.gagal.find((g) => g.kali > 0 && new RegExp(g.pola).test(`${layanan} ${path}`));
  if (!a) return null;
  a.kali -= 1;
  return a;
};

// =============================================================================
// BPJS — VClaim / Antrean / Aplicares / Apotek / iCare
// =============================================================================
const sepTersimpan = new Map();
const rujukanKhusus = new Map(); // idrujukan → rujukan khusus (VClaim)
const rujukanKeluar = new Map(); // noRujukan → t_rujukan + tglBerlakuKunjungan (Rujukan/2.0/insert)
// Referensi faskes tiruan (jenis 1 FKTP, 2 FKRTL) + spesialistik & sarana per PPK tujuan.
const FASKES_TIRUAN = {
  1: [{ kode: '0101R001', nama: 'PUSKESMAS TIRUAN' }, { kode: '01010102', nama: 'KLINIK PRATAMA TIRUAN' }, { kode: '01010103', nama: 'DR. PRAKTIK MANDIRI TIRUAN' }],
  2: [{ kode: '0101R002', nama: 'RSUD TIRUAN KOTA' }, { kode: '0101R003', nama: 'RS JANTUNG TIRUAN' }, { kode: '0101R004', nama: 'RSUP TIRUAN PUSAT' }],
};
const namaFaskes = (kode) => [...FASKES_TIRUAN[1], ...FASKES_TIRUAN[2]].find((f) => f.kode === kode)?.nama ?? `FASKES ${kode}`;
const SPESIALISTIK_TIRUAN = [['INT', 'PENYAKIT DALAM', 20, 12], ['JAN', 'JANTUNG DAN PEMBULUH DARAH', 10, 9], ['BED', 'BEDAH', 15, 4], ['ANA', 'ANAK', 12, 6], ['OBG', 'OBSTETRI & GINEKOLOGI', 12, 3], ['SAR', 'SARAF', 8, 8], ['BSY', 'BEDAH SARAF', 4, 1], ['MAT', 'MATA', 10, 2]];
const SARANA_TIRUAN = [['1', 'HEMODIALISA'], ['2', 'CT SCAN'], ['3', 'MRI'], ['4', 'KATETERISASI JANTUNG (CATHLAB)'], ['5', 'RADIOTERAPI'], ['6', 'ICU'], ['7', 'NICU']];
const tambahHari = (tgl, n) => new Date(new Date(`${tgl}T00:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);
/** FKTP tiruan (tanpa spesialistik/sarana). */
const ppkFktp = (kode) => FASKES_TIRUAN[1].some((f) => f.kode === kode);
const antrean = new Map(); // kodebooking → { tasks: Map(taskid → waktu), batal }

/**
 * Data peserta untuk lingkungan DEMO (opsional): --peserta berkas.json berisi larik
 * [{ noKartu, nik, nama, sex, tglLahir, noMR, noTelepon, jenisPeserta, hakKelas, faskes: { kode, nama },
 *    rujukan: { poli: { kode, nama }, diagnosa: { kode, nama }, keluhan } }].
 * Tanpa berkas → peserta generik "PESERTA TIRUAN" (perilaku lama, dipakai pengujian).
 */
const PESERTA_FILE = arg('peserta', null);
const pesertaDemo = new Map();
if (PESERTA_FILE) {
  for (const p of JSON.parse(fs.readFileSync(PESERTA_FILE, 'utf8'))) {
    if (p.noKartu) pesertaDemo.set(String(p.noKartu), p);
    if (p.nik) pesertaDemo.set(String(p.nik), p);
  }
}
const umurTahun = (tgl) => Math.max(0, Math.floor((Date.now() - new Date(tgl).getTime()) / (365.25 * 86400_000)));

function pesertaTiruan({ nik, noka }) {
  const d = pesertaDemo.get(String(noka ?? '')) ?? pesertaDemo.get(String(nik ?? ''));
  const n = d?.nik ?? nik ?? `3171${pad(Number(String(noka).slice(-10)) % 1e12, 12)}`;
  const k = d?.noKartu ?? noka ?? `000${String(nik).slice(-10)}`;
  const kelas = String(d?.hakKelas ?? aturan.hakKelas);
  const tglLahir = d?.tglLahir ?? '1980-05-17';
  return {
    noKartu: k, nik: n, nama: d?.nama ?? 'PESERTA TIRUAN', pisa: '1', sex: d?.sex ?? 'L', mr: { noMR: d?.noMR ?? null, noTelepon: d?.noTelepon ?? '081234567890' }, tglLahir,
    tglCetakKartu: '2020-01-01', tglTAT: '2030-12-31', tglTMT: '2014-01-01', statusPeserta: { kode: '0', keterangan: 'AKTIF' },
    provUmum: { kdProvider: d?.faskes?.kode ?? '0101R001', nmProvider: d?.faskes?.nama ?? 'PUSKESMAS TIRUAN' }, jenisPeserta: d?.jenisPeserta ?? (kelas === '3' ? { kode: '14', keterangan: 'PBI (APBN)' } : { kode: '1', keterangan: 'PEKERJA PENERIMA UPAH' }),
    hakKelas: { kode: kelas, keterangan: `KELAS ${'I'.repeat(Number(kelas) || 3)}` },
    umur: { umurSekarang: `${d ? umurTahun(tglLahir) : 45} tahun`, umurSaatPelayanan: `${d ? umurTahun(tglLahir) : 45} tahun` },
    informasi: { dinsos: null, prolanisPRB: null, noSKTM: null, eSEP: null }, cob: { noAsuransi: null, nmAsuransi: null, tglTAT: null, tglTMT: null },
  };
}
const rujukanTiruan = (noka, i = 1) => {
  const d = pesertaDemo.get(String(noka ?? ''));
  return {
    noKunjungan: `${d?.faskes?.kode ?? '0101R001'}10${pad(i, 2)}P0000${pad(i, 2)}`, tglKunjungan: tglLalu(5 + i),
    provPerujuk: { kode: d?.faskes?.kode ?? '0101R001', nama: d?.faskes?.nama ?? 'PUSKESMAS TIRUAN' },
    peserta: pesertaTiruan({ noka }), poliRujukan: d?.rujukan?.poli ?? { kode: 'INT', nama: 'PENYAKIT DALAM' },
    diagnosa: d?.rujukan?.diagnosa ?? { kode: 'I10', nama: 'Essential (primary) hypertension' },
    keluhan: d?.rujukan?.keluhan ?? 'pusing', pelayanan: { kode: '2', nama: 'Rawat Jalan' },
  };
};

/** Balas permintaan VClaim: { code, message, response }. */
function vclaimRespons(method, path, body) {
  const t = body?.request?.t_sep ?? body?.request?.t_prb ?? body?.request?.t_lpk ?? body?.request ?? {};
  let r;
  if ((r = /^\/Peserta\/(nik|nokartu)\/([^/]+)\/tglSEP\//.exec(path))) return { code: '200', message: 'OK', response: { peserta: pesertaTiruan(r[1] === 'nik' ? { nik: r[2] } : { noka: r[2] }) } };
  if ((r = /^\/Rujukan\/(?:RS\/)?List\/Peserta\/(\d+)$/.exec(path))) return { code: '200', message: 'OK', response: { rujukan: [rujukanTiruan(r[1], 1), rujukanTiruan(r[1], 2)] } };
  if ((r = /^\/Rujukan\/(?:RS\/)?Peserta\/(\d+)$/.exec(path))) return { code: '200', message: 'OK', response: { rujukan: rujukanTiruan(r[1], 1) } };
  if ((r = /^\/Rujukan\/(?:RS\/)?([0-9A-Z]{19})$/.exec(path))) return { code: '200', message: 'OK', response: { rujukan: rujukanTiruan('0001234567890', 1) } };
  if (method === 'POST' && path === '/SEP/2.0/insert') {
    const noSep = `${KRED.bpjs.ppk}${new Date().toISOString().slice(5, 7)}${new Date().toISOString().slice(2, 4)}V${pad(++seq.sep, 6)}`;
    const sep = {
      noSep, tglSep: t.tglSep, jnsPelayanan: t.jnsPelayanan === '1' ? 'Rawat Inap' : 'Rawat Jalan', kelasRawat: t.klsRawat?.klsRawatHak, diagnosa: `${t.diagAwal} - Diagnosa tiruan`,
      noRujukan: t.rujukan?.noRujukan, poli: t.poli?.tujuan || '-', poliEksekutif: '0', catatan: t.catatan, penjamin: null,
      peserta: (() => {
        const p = pesertaTiruan({ noka: t.noKartu });
        // Hak kelas mengikuti klsRawatHak SEP; PBI selalu kelas 3 → peserta tiruan kelas 1/2 = PPU.
        const hak = /^[123]$/.test(String(t.klsRawat?.klsRawatHak ?? '')) ? String(t.klsRawat.klsRawatHak) : p.hakKelas.kode;
        const jns = hak !== '3' && /PBI/.test(p.jenisPeserta.keterangan) ? 'PEKERJA PENERIMA UPAH' : p.jenisPeserta.keterangan;
        return { noKartu: t.noKartu, nama: p.nama, tglLahir: p.tglLahir, kelamin: p.sex, jnsPeserta: jns, hakKelas: `Kelas ${hak}`, noMr: t.noMR, asuransi: '-' };
      })(),
      informasi: { Dinsos: null, prolanisPRB: null, noSKTM: null, eSEP: null }, dpjp: { kdDPJP: t.dpjpLayan || t.skdp?.kodeDPJP, nmDPJP: 'dr. Tiruan' },
    };
    sepTersimpan.set(noSep, sep);
    return { code: '200', message: 'Sukses', response: { sep } };
  }
  if ((r = /^\/SEP\/([0-9A-Z]{19})$/.exec(path))) {
    const s = sepTersimpan.get(r[1]);
    return s ? { code: '200', message: 'OK', response: s } : { code: '201', message: 'Data SEP tidak ditemukan' };
  }
  if (['/SEP/2.0/update', '/SEP/2.0/delete', '/SEP/2.0/updtglplg'].includes(path)) {
    if (!sepTersimpan.has(t.noSep)) return { code: '201', message: 'No.SEP Tidak Ditemukan' };
    if (path === '/SEP/2.0/delete') sepTersimpan.delete(t.noSep);
    return { code: '200', message: 'Sukses', response: t.noSep };
  }
  if (path === '/RencanaKontrol/InsertSPRI') return { code: '200', message: 'Ok', response: { noSPRI: `${KRED.bpjs.ppk}1125K${pad(++seq.spri, 6)}`, tglRencanaKontrol: t.tglRencanaKontrol, namaDokter: 'dr. Tiruan', noKartu: t.noKartu, nama: 'PESERTA TIRUAN', kelamin: 'Laki-laki', tglLahir: '1980-05-17', namaDiagnosa: null } };
  if (/^\/RencanaKontrol\/(v2\/)?[Ii]nsert$/.test(path)) return { code: '200', message: 'Ok', response: { noSuratKontrol: `${KRED.bpjs.ppk}1125K${pad(++seq.kontrol + 500, 6)}`, tglRencanaKontrol: t.tglRencanaKontrol, namaDokter: 'dr. Tiruan', noKartu: '0001234567890', nama: 'PESERTA TIRUAN', kelamin: 'Laki-laki', tglLahir: '1980-05-17', namaDiagnosa: 'I10 - Essential hypertension' } };
  if (/^\/RencanaKontrol\/(v2\/)?Update(SPRI)?$|^\/RencanaKontrol\/Delete$/.test(path)) return { code: '200', message: 'Ok', response: t.noSuratKontrol ?? t.noSPRI ?? 'OK' };
  if (path === '/PRB/insert') return { code: '200', message: 'Sukses', response: { noSRB: pad(++seq.srb, 7), tglSRB: hariIni(), DPJP: { kode: t.kodeDPJP, nama: 'dr. Tiruan' }, keterangan: t.keterangan, saran: t.saran, programPRB: t.programPRB } };
  if (/^\/LPK\/(insert|update|delete)$/.test(path)) return { code: '200', message: 'Sukses', response: t.noSep ?? 'OK' };
  // Rujukan khusus: disimpan per proses (idrujukan unik), daftar per bulan/tahun.
  if (method === 'POST' && path === '/Rujukan/Khusus/insert') {
    const noRuj = String(body?.noRujukan ?? '');
    if ([...rujukanKhusus.values()].some((r) => r.norujukan === noRuj)) return { code: '201', message: 'Rujukan khusus untuk nomor rujukan ini sudah ada' };
    const p = pesertaTiruan({ noka: '0002214477002' });
    const rec = { idrujukan: String(++seq.rujukan), norujukan: noRuj, nokapst: p.noKartu, nmpst: p.nama, diagppk: (body?.diagnosa ?? []).map((d) => String(d.kode).split(';')[1]).join(', '), tglrujukan_awal: hariIni(), tglrujukan_berakhir: tglLalu(-90) };
    rujukanKhusus.set(rec.idrujukan, rec);
    const { idrujukan, ...tanpaId } = rec;
    return { code: '200', message: 'Sukses', response: { rujukan: tanpaId } };
  }
  if (method === 'POST' && path === '/Rujukan/Khusus/delete') {
    const t2 = body?.request?.t_rujukan ?? {};
    const r = rujukanKhusus.get(String(t2.idRujukan));
    if (!r || r.norujukan !== String(t2.noRujukan)) return { code: '201', message: 'Data rujukan khusus tidak ditemukan' };
    rujukanKhusus.delete(String(t2.idRujukan));
    return { code: '200', message: 'Sukses', response: String(t2.noRujukan) };
  }
  if ((r = /^\/Rujukan\/Khusus\/List\/Bulan\/(\d{1,2})\/Tahun\/(\d{4})$/.exec(path)) && method === 'GET') {
    const awal = `${r[2]}-${String(r[1]).padStart(2, '0')}`;
    return { code: '200', message: 'OK', response: { rujukan: [...rujukanKhusus.values()].filter((x) => x.tglrujukan_awal.startsWith(awal)) } };
  }
  if (path === '/Rujukan/2.0/insert') {
    const tr = body?.request?.t_rujukan ?? {};
    if (tr.ppkDirujuk === KRED.bpjs.ppk) return { code: '201', message: 'PPK dirujuk tidak boleh sama dengan PPK perujuk' };
    const noRujukan = `${KRED.bpjs.ppk}1125B${pad(++seq.rujukan, 6)}`;
    const sep = sepTersimpan.get(tr.noSep);
    const simpan = { ...tr, noRujukan, tglBerlakuKunjungan: tambahHari(tr.tglRujukan || hariIni(), 90), noKartu: sep?.peserta?.noKartu ?? '0001234567890', nama: sep?.peserta?.nama ?? 'PESERTA TIRUAN' };
    rujukanKeluar.set(noRujukan, simpan);
    const poli = SPESIALISTIK_TIRUAN.find((x) => x[0] === tr.poliRujukan);
    return {
      code: '200', message: 'Sukses',
      response: { rujukan: {
        AsalRujukan: { kode: KRED.bpjs.ppk, nama: 'RS PENGUJI' }, diagnosa: { kode: tr.diagRujukan, nama: `${tr.diagRujukan} - Diagnosa tiruan` }, noRujukan,
        peserta: { noKartu: simpan.noKartu, nama: simpan.nama, kelamin: 'L', tglLahir: '1980-05-17', jnsPeserta: 'PEKERJA PENERIMA UPAH', hakKelas: 'Kelas 1', noMr: '-', asuransi: '-' },
        poliTujuan: { kode: tr.poliRujukan ?? '', nama: poli?.[1] ?? '' }, tglBerlakuKunjungan: simpan.tglBerlakuKunjungan, tglRencanaKunjungan: tr.tglRencanaKunjungan, tglRujukan: tr.tglRujukan,
        tujuanRujukan: { kode: tr.ppkDirujuk, nama: namaFaskes(tr.ppkDirujuk) },
      } },
    };
  }
  if (path === '/Rujukan/2.0/Update' && method === 'PUT') {
    const tr = body?.request?.t_rujukan ?? {};
    if ((aturan.jumlahSep?.[tr.noRujukan] ?? 0) > 0) return { code: '201', message: 'Rujukan sudah digunakan untuk penerbitan SEP' };
    const lama = rujukanKeluar.get(tr.noRujukan);
    if (lama) rujukanKeluar.set(tr.noRujukan, { ...lama, ...tr });
    return { code: '200', message: 'Sukses', response: tr.noRujukan };
  }
  if (path === '/Rujukan/delete' && method === 'DELETE') {
    const no = body?.request?.t_rujukan?.noRujukan;
    if ((aturan.jumlahSep?.[no] ?? 0) > 0) return { code: '201', message: 'Rujukan sudah digunakan untuk penerbitan SEP' };
    rujukanKeluar.delete(no);
    return { code: '200', message: 'Sukses', response: no };
  }
  if ((r = /^\/Rujukan\/Keluar\/List\/tglMulai\/(\d{4}-\d{2}-\d{2})\/tglAkhir\/(\d{4}-\d{2}-\d{2})$/.exec(path)) && method === 'GET') {
    const list = [...rujukanKeluar.values()].filter((x) => x.tglRujukan >= r[1] && x.tglRujukan <= r[2]).map((x) => ({
      noRujukan: x.noRujukan, tglRujukan: x.tglRujukan, jnsPelayanan: x.jnsPelayanan, noSep: x.noSep, noKartu: x.noKartu, nama: x.nama, ppkDirujuk: x.ppkDirujuk, namaPpkDirujuk: namaFaskes(x.ppkDirujuk),
    }));
    return { code: '200', message: 'OK', response: { list } };
  }
  if ((r = /^\/Rujukan\/Keluar\/([0-9A-Z]{19})$/.exec(path)) && method === 'GET') {
    const x = rujukanKeluar.get(r[1]);
    return x
      ? { code: '200', message: 'OK', response: { rujukan: { ...x, namaPpkDirujuk: namaFaskes(x.ppkDirujuk), namaPoliRujukan: SPESIALISTIK_TIRUAN.find((p) => p[0] === x.poliRujukan)?.[1] ?? '', namaDiagRujukan: `${x.diagRujukan} - Diagnosa tiruan` } } }
      : { code: '201', message: 'Data rujukan tidak ditemukan' };
  }
  if ((r = /^\/Rujukan\/ListSpesialistik\/PPKRujukan\/([^/]+)\/TglRujukan\/([^/]+)$/.exec(path)) && method === 'GET') {
    if (!/^[0-9A-Z]{8}$/.test(r[1]) || !/^\d{4}-\d{2}-\d{2}$/.test(r[2])) return { code: '201', message: 'Format kode PPK / tanggal rujukan tidak sesuai' };
    // FKTP tidak punya spesialistik; RS jantung hanya JAN & INT.
    const daftar = ppkFktp(r[1]) ? [] : r[1] === '0101R003' ? SPESIALISTIK_TIRUAN.filter((x) => ['JAN', 'INT'].includes(x[0])) : SPESIALISTIK_TIRUAN;
    return { code: '200', message: 'OK', response: { list: daftar.map(([k, n, kap, jml]) => ({ kodeSpesialis: k, namaSpesialis: n, kapasitas: String(kap), jumlahRujukan: String(jml), persentase: ((jml / kap) * 100).toFixed(2) })) } };
  }
  if ((r = /^\/Rujukan\/ListSarana\/PPKRujukan\/([^/]+)$/.exec(path)) && method === 'GET') {
    if (!/^[0-9A-Z]{8}$/.test(r[1])) return { code: '201', message: 'Format kode PPK tidak sesuai' };
    const daftar = ppkFktp(r[1]) ? [] : r[1] === '0101R003' ? SARANA_TIRUAN.filter((x) => ['4', '6'].includes(x[0])) : SARANA_TIRUAN;
    return { code: '200', message: 'OK', response: { list: daftar.map(([k, n]) => ({ kodeSarana: k, namaSarana: n })) } };
  }
  if ((r = /^\/referensi\/diagnosa\/(.+)$/.exec(path))) return { code: '200', message: 'OK', response: { diagnosa: [{ kode: 'I10', nama: 'I10 - Essential (primary) hypertension' }, { kode: 'A09', nama: 'A09 - Diarrhoea and gastroenteritis of presumed infectious origin' }] } };
  if (/^\/referensi\/poli\//.test(path)) return { code: '200', message: 'OK', response: { poli: [{ kode: 'INT', nama: 'PENYAKIT DALAM' }] } };
  if (/^\/referensi\/dokter\//.test(path)) return { code: '200', message: 'OK', response: { list: [{ kode: '12345', nama: 'dr. Tiruan, Sp.PD' }] } };
  if ((r = /^\/referensi\/faskes\/([^/]+)\/([12])$/.exec(path))) {
    const q = decodeURIComponent(r[1]).toUpperCase();
    const cocok = FASKES_TIRUAN[r[2]].filter((f) => f.kode.includes(q) || f.nama.includes(q));
    return { code: '200', message: 'OK', response: { faskes: cocok.length ? cocok : FASKES_TIRUAN[r[2]] } };
  }
  if (/^\/referensi\/faskes\//.test(path)) return { code: '200', message: 'OK', response: { faskes: [{ kode: '0101R001', nama: 'PUSKESMAS TIRUAN' }] } };
  // [N2-29 APM] Detail surat kontrol (tanggal rencana = hari ini) & jumlah SEP per rujukan (atur: POST /__atur { jumlahSep: { <noRujukan>: 1 } }).
  if ((r = /^\/RencanaKontrol\/noSuratKontrol\/([0-9A-Z]{19})$/.exec(path)) && method === 'GET') {
    return { code: '200', message: 'OK', response: {
      noSuratKontrol: r[1], tglRencanaKontrol: hariIni(), tglTerbit: tglLalu(14), jnsKontrol: '2', poliTujuan: 'INT', namaPoliTujuan: 'PENYAKIT DALAM', kodeDokter: '12345', namaDokter: 'dr. Tiruan, Sp.PD',
      sep: { noSep: `${KRED.bpjs.ppk}1125V000001`, tglSep: tglLalu(14), jnsPelayanan: 'Rawat Jalan', poli: 'PENYAKIT DALAM', diagnosa: 'I10 - Essential (primary) hypertension',
        peserta: { noKartu: '0001234567890', nama: 'PESERTA TIRUAN', tglLahir: '1980-05-17', kelamin: 'L', hakKelas: 'Kelas 3' },
        provPerujuk: { kdProviderPerujuk: '0101R001', nmProviderPerujuk: 'PUSKESMAS TIRUAN', asalRujukan: '1', noRujukan: '0101R0011001P000001', tglRujukan: tglLalu(20) } },
    } };
  }
  if ((r = /^\/Rujukan\/JumlahSEP\/([12])\/([0-9A-Z]{19})$/.exec(path)) && method === 'GET') return { code: '200', message: 'OK', response: { jumlahSEP: String(aturan.jumlahSep?.[r[2]] ?? 0) } };
  // [P1-12] Status validasi biometrik peserta (sidik jari / FRISTA) — atur lewat POST /__atur { biometrik: { <noka>: '1' } }.
  if ((r = /^\/SEP\/FingerPrint\/Peserta\/([^/]+)\/TglPelayanan\/([^/]+)$/.exec(path)) && method === 'GET') {
    if (!/^\d{13}$/.test(r[1]) || !/^\d{4}-\d{2}-\d{2}$/.test(r[2])) return { code: '201', message: 'Format No. kartu / tanggal pelayanan tidak sesuai' };
    const sudah = aturan.biometrik[r[1]] === '1';
    return { code: '200', message: 'OK', response: { kode: sudah ? '1' : '0', status: sudah ? 'Peserta telah melakukan validasi Finger Print' : `Peserta belum melakukan validasi Finger Print di tanggal ${r[2]}` } };
  }
  if (/^\/RencanaKontrol\/|^\/Rujukan\/|^\/Monitoring\/|^\/monitoring\/|^\/referensi\/|^\/SEP\/FingerPrint\/|^\/prb|^\/Sep\/|^\/sep\//.test(path) && method === 'GET') return { code: '200', message: 'OK', response: { list: [] } };
  return null;
}

function tanganiBpjs(layanan, req, res, path, raw) {
  const kred = KRED.bpjs;
  const body = req.method === 'GET' ? undefined : parseJson(raw);
  const masalah = [];
  const kunci = { VCLAIM: kred.userKey, ANTREAN: kred.userKeyAntrean, APOTEK: kred.userKeyApotek, APLICARES: kred.userKey, ICARE: kred.userKey }[layanan];
  const opsi = {
    VCLAIM: { userKey: 'wajib', contentType: 'form' },
    APOTEK: { userKey: 'wajib', contentType: 'form' },
    ANTREAN: { userKey: 'wajib', contentType: 'json' },
    APLICARES: { userKey: 'opsional', contentType: 'json' },
    ICARE: { userKey: 'wajib', contentType: 'json' },
  }[layanan];
  masalah.push(...V.cekHeaderBpjs(req.headers, { ...kred, userKey: kunci }, { ...opsi, method: req.method }));
  if (body?.__bukan_json) masalah.push('body bukan JSON');
  const ts = req.headers['x-timestamp'];
  const kunciEndpoint = `${req.method} ${path}`;
  let out = null; // { code, message, response, enkripsi }

  if (layanan === 'VCLAIM') {
    masalah.push(...V.cekPathVclaim(req.method, path));
    const spek = V.SPEK_VCLAIM[kunciEndpoint] ?? (/^\/RencanaKontrol\/v2\/(Insert|Update)$/.test(path) ? null : undefined);
    if (spek) masalah.push(...V.cocokBentuk(body, spek), ...V.semuaString(body), ...V.cekRujukanKeluar(kunciEndpoint, body));
    else if (req.method !== 'GET' && spek === undefined) masalah.push(`endpoint ${kunciEndpoint} belum punya spesifikasi di validator`);
    if (req.method === 'GET' && raw) masalah.push('GET tidak boleh membawa body');
    const r = vclaimRespons(req.method, path, body);
    out = r ? { ...r, enkripsi: true } : { code: '201', message: `Endpoint tiruan belum dikenal: ${kunciEndpoint}` };
    if (!r) masalah.push(`endpoint tidak dikenal server tiruan: ${kunciEndpoint}`);
  } else if (layanan === 'ICARE') {
    masalah.push(...V.cocokBentuk(body, { param: /^\d{13}$/, kodedokter: 'int' }));
    out = { code: '200', message: 'Ok', response: { url: `https://dvlp.bpjs-kesehatan.go.id/ihs/history?token=${crypto.randomUUID()}` }, enkripsi: true };
  } else if (layanan === 'APOTEK') {
    const spek = V.SPEK_APOTEK[kunciEndpoint];
    if (spek) masalah.push(...V.cocokBentuk(body, spek));
    if (path === '/referensi/dpho') out = { code: '200', message: 'OK', response: { list: [{ kodeobat: '12345678', namaobat: 'Amlodipine 10 mg', prb: 'True', kronis: 'True', kemo: 'False', harga: '500', restriksi: '', generik: 'amlodipine', aktif: 'True' }] }, enkripsi: true };
    else if (path === '/sjpresep/v3/insert') out = { code: '200', message: 'Sukses', response: { noApotik: `${KRED.bpjs.kodeApotek}11250${pad(++seq.sjp, 6)}`, noResep: body?.NORESEP, noSep_Kunjungan: body?.REFASALSJP, tglEntry: hariIni() }, enkripsi: true };
    else if (/^\/obat(non)?racikan\/v3\/insert$/.test(path)) out = { code: '200', message: 'Sukses', response: { noSjp: body?.NOSJP, kdObat: body?.KDOBT }, enkripsi: true };
    else if (/^\/hapusresep|^\/pelayanan\/obat\/hapus|^\/daftarresep|^\/sep\//.test(path)) out = { code: '200', message: 'Sukses', response: { list: [] }, enkripsi: true };
    else {
      out = { code: '201', message: `Endpoint tiruan belum dikenal: ${kunciEndpoint}` };
      masalah.push(`endpoint tidak dikenal server tiruan: ${kunciEndpoint}`);
    }
  } else if (layanan === 'ANTREAN') {
    const spek = V.SPEK_ANTREAN[kunciEndpoint];
    if (spek) masalah.push(...V.cocokBentuk(body, spek), ...V.cekAngkaAntrean(path, body));
    out = { code: 200, message: 'Ok.' };
    if (path === '/antrean/add') {
      if (antrean.has(body?.kodebooking)) out = { code: 208, message: 'Terdapat duplikasi Kode Booking' };
      else antrean.set(body?.kodebooking, { tasks: new Map(), batal: false, add: body });
      if (body?.tanggalperiksa && body.tanggalperiksa < hariIni()) masalah.push('tanggalperiksa sudah lewat');
    } else if (path === '/antrean/updatewaktu') {
      // Booking Mobile JKN (WS RS /ambilantrean) sudah dikenal BPJS tanpa /antrean/add dari RS.
      if (!antrean.has(body?.kodebooking) && /^JKN/.test(String(body?.kodebooking ?? ''))) antrean.set(body.kodebooking, { tasks: new Map(), batal: false, mobileJkn: true });
      const a = antrean.get(body?.kodebooking);
      const tid = Number(body?.taskid);
      if (!a) {
        out = { code: 201, message: 'Antrean Tidak Ditemukan.' };
        masalah.push(`TaskID ${tid} dikirim untuk kodebooking yang belum di-add (${body?.kodebooking})`);
      } else if (a.tasks.has(tid)) {
        out = { code: 208, message: `TaskId=${tid} sudah ada` };
        masalah.push(`TaskID ${tid} dikirim ganda untuk ${body?.kodebooking}`);
      } else {
        const sebelum = [...a.tasks.entries()].filter(([k]) => k < tid && k !== 99);
        const maks = Math.max(0, ...sebelum.map(([, w]) => w));
        if (tid !== 99 && tid > 3 && !a.tasks.has(tid - 1) && !(tid === 6 && a.tasks.has(5)) ) masalah.push(`TaskID ${tid} dikirim sebelum TaskID ${tid - 1}`);
        if (tid !== 99 && Number(body?.waktu) <= maks) {
          out = { code: 201, message: 'waktu tidak boleh kurang dari atau sama dengan taskid sebelumnya' };
          masalah.push(`waktu TaskID ${tid} tidak lebih besar dari task sebelumnya`);
        } else a.tasks.set(tid, Number(body?.waktu));
        if (Number(body?.waktu) > Date.now() + 60_000) masalah.push(`waktu TaskID ${tid} di masa depan`);
        if (tid === 5 && a.tasks.size && body?.jenisresep === undefined) masalah.push('info: task 5 tanpa jenisresep (wajib bila RS memakai antrean farmasi)');
      }
    } else if (path === '/antrean/batal') {
      const a = antrean.get(body?.kodebooking);
      if (!a) out = { code: 201, message: 'Antrean Tidak Ditemukan' };
      else if (a.batal) out = { code: 201, message: 'Antrean Sudah Dibatalkan' };
      else a.batal = true;
    } else if (path === '/antrean/farmasi/add') {
      out = { code: 200, message: 'Ok.', response: { jenisresep: body?.jenisresep, nomorantrean: body?.nomorantrean, keterangan: '' }, enkripsi: true };
    } else if (path === '/antrean/getlisttask') {
      const a = antrean.get(body?.kodebooking);
      out = { code: 200, message: 'Ok.', response: a ? [...a.tasks.entries()].map(([taskid, w]) => ({ wakturs: new Date(w).toISOString(), waktu: new Date(w).toISOString(), taskname: `task ${taskid}`, taskid, kodebooking: body?.kodebooking })) : [], enkripsi: true };
    } else if (path === '/ref/poli') out = { code: 200, message: 'Ok', response: [{ nmpoli: 'PENYAKIT DALAM', nmsubspesialis: 'PENYAKIT DALAM', kdsubspesialis: 'INT', kdpoli: 'INT' }], enkripsi: true };
    else if (path === '/ref/dokter') out = { code: 200, message: 'Ok', response: [{ namadokter: 'dr. Tiruan, Sp.PD', kodedokter: 12345 }], enkripsi: true };
    else if (/^\/jadwaldokter\/kodepoli\//.test(path)) out = { code: 200, message: 'Ok', response: [{ kodesubspesialis: 'INT', hari: 1, kapasitaspasien: 30, libur: 0, namahari: 'SENIN', jadwal: '08:00-12:00', namasubspesialis: 'PENYAKIT DALAM', namadokter: 'dr. Tiruan', kodepoli: 'INT', namapoli: 'Penyakit Dalam', kodedokter: 12345 }], enkripsi: true };
    else if (/^\/dashboard\//.test(path)) out = { code: 200, message: 'Ok', response: { list: [] }, enkripsi: false };
    else if (path === '/jadwaldokter/updatejadwaldokter') out = { code: 200, message: 'Ok' };
    else if (/^\/antrean\/pendaftaran\//.test(path)) out = { code: 200, message: 'Ok', response: [], enkripsi: true };
    else if (!spek) masalah.push(`endpoint tidak dikenal server tiruan: ${kunciEndpoint}`);
  } else if (layanan === 'APLICARES') {
    let r;
    if (req.method === 'POST' && (r = /^\/rest\/bed\/(create|update|delete)\/([^/]+)$/.exec(path))) {
      if (r[2] !== KRED.bpjs.ppk) masalah.push(`kode PPK di path (${r[2]}) ≠ ${KRED.bpjs.ppk}`);
      if (r[1] === 'delete') masalah.push(...V.cocokBentuk(body, { kodekelas: 'str+', koderuang: 'str+' }));
      else masalah.push(...V.cocokBentuk(body, V.SPEK_APLICARES));
      if (r[1] !== 'delete' && Number(body?.tersedia) > Number(body?.kapasitas)) masalah.push('tersedia > kapasitas');
      out = { code: 1, message: 'OK', plain: true };
    } else if (path === '/rest/ref/kelas') out = { code: 1, message: 'OK', response: { list: [{ kodekelas: 'KL1', namakelas: 'KELAS I' }, { kodekelas: 'KL3', namakelas: 'KELAS III' }] }, plain: true };
    else if (/^\/rest\/bed\/read\//.test(path)) out = { code: 1, message: 'OK', response: { list: [] }, plain: true, extra: { totalitems: 0 } };
    else {
      out = { code: 0, message: 'Endpoint tiruan belum dikenal', plain: true };
      masalah.push(`endpoint tidak dikenal server tiruan: ${kunciEndpoint}`);
    }
  }

  const paksa = gagalTerjadwal(layanan, path);
  let status = 200;
  let kirim;
  if (paksa) {
    status = paksa.status ?? 500;
    kirim = paksa.body ?? { metaData: { code: String(status), message: 'Gangguan tiruan' } };
  } else if (layanan === 'APLICARES') {
    kirim = { metadata: { code: out.code, message: out.message, ...(out.extra ?? {}) }, ...(out.response ? { response: out.response } : {}) };
  } else {
    const metaKey = layanan === 'ANTREAN' ? 'metadata' : 'metaData';
    const respons = out.response === undefined ? undefined : out.enkripsi && ts ? bpjsEnkripsi(out.response, ts) : out.response;
    kirim = { [metaKey]: { code: out.code, message: out.message }, ...(respons === undefined ? {} : { response: respons }) };
  }
  catat({ layanan: `BPJS_${layanan}`, method: req.method, path, headers: req.headers, body, status, respons: out, masalah });
  json(res, status, kirim);
}

// =============================================================================
// SATUSEHAT
// =============================================================================
const tokenSs = new Set();
const fhirStore = new Map(); // `${type}/${id}` → resource
const encByIdent = new Map();
function tanganiSatusehat(req, res, path, raw, query) {
  if (path === '/oauth2/v1/accesstoken') {
    const f = new URLSearchParams(raw);
    const masalah = [];
    if (query.get('grant_type') !== 'client_credentials') masalah.push('grant_type=client_credentials wajib di query');
    if (!/^application\/x-www-form-urlencoded/i.test(req.headers['content-type'] ?? '')) masalah.push('Content-Type token harus x-www-form-urlencoded');
    const okCred = f.get('client_id') === KRED.satusehat.clientId && f.get('client_secret') === KRED.satusehat.clientSecret;
    if (!okCred) masalah.push('client_id/client_secret salah');
    const tok = crypto.randomBytes(16).toString('hex');
    if (okCred) tokenSs.add(tok);
    catat({ layanan: 'SATUSEHAT', method: req.method, path, headers: req.headers, body: { client_id: f.get('client_id') }, status: okCred ? 200 : 401, masalah });
    return okCred ? json(res, 200, { access_token: tok, expires_in: '14399', token_type: 'BearerToken', issued_at: String(Date.now()), organization_name: 'RS TIRUAN' }) : json(res, 401, { error: 'invalid_client' });
  }
  const auth = String(req.headers.authorization ?? '');
  const masalah = [];
  if (!tokenSs.has(auth.replace(/^Bearer /, ''))) {
    catat({ layanan: 'SATUSEHAT', method: req.method, path, headers: req.headers, status: 401, masalah: ['token Bearer tidak valid'] });
    return json(res, 401, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'login', details: { text: 'Invalid access token' } }] });
  }
  const body = raw ? parseJson(raw) : undefined;
  const qs = query.toString();
  if (path.startsWith('/kfa-v2/')) {
    catat({ layanan: 'SATUSEHAT_KFA', method: req.method, path: `${path}?${qs}`, headers: req.headers, status: 200, masalah });
    if (path === '/kfa-v2/products/all') return json(res, 200, { total: 1, page: 1, size: 20, items: { data: [{ kfa_code: '93000001', name: 'Amlodipine Besilate 10 mg Tablet (TIRUAN)', active: true, dosage_form: { code: 'BS066', name: 'Tablet' }, uom: { name: 'Tablet' } }] } });
    return json(res, 200, { result: { kfa_code: query.get('code'), name: 'Obat tiruan', active: true, dosage_form: { code: 'BS066', name: 'Tablet' } } });
  }
  const p = path.replace(/^\/fhir-r4\/v1/, '');
  const org = KRED.satusehat.org;
  if (req.method !== 'GET') {
    if (!/^application\/(fhir\+)?json/i.test(req.headers['content-type'] ?? '')) masalah.push('Content-Type harus application/json');
    masalah.push(...V.cekFhir(req.method, p, body, org));
  }
  const fullPath = `${p}${qs ? `?${decodeURIComponent(qs)}` : ''}`;
  const kirim = (status, obj) => {
    catat({ layanan: 'SATUSEHAT', method: req.method, path: fullPath, headers: req.headers, body, status, respons: obj?.resourceType === 'Bundle' ? { total: obj.total, entry: (obj.entry ?? []).length } : { id: obj?.id }, masalah });
    json(res, status, obj);
  };
  const paksa = gagalTerjadwal('SATUSEHAT', fullPath);
  if (paksa) return kirim(paksa.status ?? 500, paksa.body ?? { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'exception', details: { text: 'Gangguan tiruan' } }] });
  const ident = query.get('identifier') ?? '';
  if (req.method === 'GET' && (p === '/Patient' || p === '/Practitioner')) {
    const [sys, nik] = ident.split('|');
    if (!/^https:\/\/fhir\.kemkes\.go\.id\/id\/(nik|nik-ibu)$/.test(sys)) masalah.push(`identifier system tidak valid: ${sys}`);
    if (!/^\d{16}$/.test(nik ?? '')) masalah.push('NIK harus 16 digit');
    if (sys?.endsWith('nik-ibu') || String(nik).startsWith('9999')) return kirim(200, { resourceType: 'Bundle', type: 'searchset', total: 0, entry: [] });
    const id = p === '/Patient' ? `P${String(nik).slice(-10)}` : `N${String(nik).slice(-10)}`;
    return kirim(200, { resourceType: 'Bundle', type: 'searchset', total: 1, entry: [{ fullUrl: `${p}/${id}`, resource: { resourceType: p.slice(1), id, name: [{ text: 'TIRUAN' }] } }] });
  }
  if (req.method === 'GET' && p === '/Encounter') {
    const e = encByIdent.get(ident);
    return kirim(200, { resourceType: 'Bundle', type: 'searchset', total: e ? 1 : 0, entry: e ? [{ resource: e }] : [] });
  }
  if (req.method === 'GET' && /^\/(Organization|Location|Encounter|Patient|Practitioner)\/[^/]+$/.test(p)) {
    const r = fhirStore.get(p.slice(1));
    if (p === `/Organization/${org}`) return kirim(200, { resourceType: 'Organization', id: org, name: 'RS TIRUAN', active: true });
    return r ? kirim(200, r) : kirim(404, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found', details: { text: 'Resource tidak ditemukan' } }] });
  }
  if (req.method === 'GET') return kirim(200, { resourceType: 'Bundle', type: 'searchset', total: 0, entry: [] });
  const simpan = (rsc, id = crypto.randomUUID()) => {
    const out = { ...rsc, id, meta: { versionId: '1', lastUpdated: new Date().toISOString() } };
    fhirStore.set(`${rsc.resourceType}/${id}`, out);
    if (rsc.resourceType === 'Encounter') for (const i of rsc.identifier ?? []) encByIdent.set(`${i.system}|${i.value}`, out);
    return out;
  };
  if (req.method === 'POST' && (p === '' || p === '/')) {
    const entry = (body?.entry ?? []).map((e) => {
      if (e.request?.method === 'PUT') {
        const id = String(e.request.url).split('/')[1];
        simpan(e.resource, id);
        return { response: { status: '200 OK', location: `${e.request.url}/_history/2`, etag: 'W/"2"' } };
      }
      const s = simpan(e.resource);
      return { response: { status: '201 Created', location: `${s.resourceType}/${s.id}/_history/1`, etag: 'W/"1"', lastModified: s.meta.lastUpdated } };
    });
    return kirim(200, { resourceType: 'Bundle', type: 'transaction-response', entry });
  }
  if (req.method === 'POST' && p === '/Patient') {
    const s = simpan(body, `P${Date.now().toString().slice(-10)}`);
    return kirim(201, { create_patient: 'success', data: { patient_id: s.id } });
  }
  if (req.method === 'POST' && /^\/[A-Z][A-Za-z]+$/.test(p)) {
    if (masalah.some((m) => /wajib|harus/.test(m)) && p === '/Encounter' && !body?.subject) return kirim(400, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'required', details: { text: 'subject wajib' } }] });
    return kirim(201, simpan(body));
  }
  if (req.method === 'PUT' && /^\/[A-Z][A-Za-z]+\/[^/]+$/.test(p)) {
    if (!fhirStore.has(p.slice(1))) {
      masalah.push(`PUT ke resource yang tidak pernah dibuat (${p})`);
      return kirim(404, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-found', details: { text: 'not found' } }] });
    }
    return kirim(200, simpan(body, p.split('/')[2]));
  }
  masalah.push('endpoint FHIR tidak dikenal server tiruan');
  return kirim(404, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'not-supported' }] });
}

// =============================================================================
// E-KLAIM
// =============================================================================
const SPEK_EKLAIM = {
  new_claim: { nomor_kartu: /^\d{13}$/, nomor_sep: 'str+', nomor_rm: 'str+', nama_pasien: 'str+', tgl_lahir: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, gender: 'enum:1|2' },
};
const klaimTiruan = new Map(); // nomor_sep → { baru, final, naik }
const berkasTiruan = new Map(); // nomor_sep → { seq, files: Map(file_id → file) }
function tanganiEklaim(req, res, raw) {
  const masalah = [];
  if (!/^application\/x-www-form-urlencoded/i.test(req.headers['content-type'] ?? '')) masalah.push('Content-Type harus application/x-www-form-urlencoded');
  let p;
  try {
    p = eklaimDekripsi(raw);
  } catch (e) {
    masalah.push(`tidak bisa didekripsi: ${e.message}`);
    catat({ layanan: 'EKLAIM', method: 'POST', path: 'ws.php', headers: req.headers, status: 200, masalah });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ metadata: { code: 400, message: 'Decryption failed', error_no: 'E2001' } }));
  }
  const method = p?.metadata?.method;
  const d = p?.data ?? {};
  if (SPEK_EKLAIM[method]) masalah.push(...V.cocokBentuk(d, SPEK_EKLAIM[method]));
  if (method === 'set_claim_data') {
    if (p.metadata.nomor_sep !== d.nomor_sep) masalah.push('metadata.nomor_sep ≠ data.nomor_sep');
    for (const k of ['nomor_sep', 'nomor_kartu', 'tgl_masuk', 'tgl_pulang', 'jenis_rawat', 'kelas_rawat', 'discharge_status', 'diagnosa', 'tarif_rs', 'kode_tarif', 'payor_id', 'payor_cd', 'coder_nik']) if (d[k] == null || d[k] === '') masalah.push(`set_claim_data.${k} wajib`);
    for (const k of ['tgl_masuk', 'tgl_pulang']) if (d[k] && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(d[k])) masalah.push(`${k} harus YYYY-MM-DD HH:mm:ss`);
    if (d.diagnosa && !/^[A-Z]\d{2}(\.\d{1,2})?(#[A-Z]\d{2}(\.\d{1,2})?)*$/.test(d.diagnosa)) masalah.push(`diagnosa harus "KODE#KODE" (dapat ${d.diagnosa})`);
    if (d.procedure && !/^(\d{2}(\.\d{1,2})?(\+\d+)?)(#\d{2}(\.\d{1,2})?(\+\d+)?)*$|^#$/.test(d.procedure)) masalah.push(`procedure harus "KODE#KODE" (dapat ${d.procedure})`);
    if (d.tarif_rs && typeof d.tarif_rs === 'object') {
      const kat = ['prosedur_non_bedah', 'prosedur_bedah', 'konsultasi', 'tenaga_ahli', 'keperawatan', 'penunjang', 'radiologi', 'laboratorium', 'pelayanan_darah', 'rehabilitasi', 'kamar', 'rawat_intensif', 'obat', 'obat_kronis', 'obat_kemoterapi', 'alkes', 'bmhp', 'sewa_alat'];
      for (const k of kat) if (!(k in d.tarif_rs)) masalah.push(`tarif_rs.${k} tidak ada`);
    }
  }
  if (['grouper', 'claim_final', 'send_claim_individual', 'reedit_claim', 'get_claim_data', 'idrg_grouper_final', 'inacbg_grouper_final'].includes(method) && !d.nomor_sep) masalah.push(`${method}: data.nomor_sep wajib`);
  // [klaim-elektronik] berkas pendukung (file_upload/file_delete/file_get), status & cetak klaim, naik kelas.
  masalah.push(...V.cekEklaim(method, p.metadata ?? {}, d));
  if (method === 'set_claim_data' && d.nomor_sep) klaimTiruan.set(d.nomor_sep, { ...(klaimTiruan.get(d.nomor_sep) ?? {}), tb: /(^|#)A1[5-9]/.test(String(d.diagnosa ?? '')), diagnosa: String(d.diagnosa ?? ''), prosedur: String(d.procedure ?? ''), jenisRawat: String(d.jenis_rawat ?? ''), naik: d.upgrade_class_ind === '1' ? { kelas: d.upgrade_class_class, pct: Number(d.add_payment_pct) || 0, hak: String(d.kelas_rawat) } : null });
  if (['new_claim', 'set_claim_data', 'grouper'].includes(method) && d.nomor_sep && klaimTiruan.get(d.nomor_sep)?.final) masalah.push(`${method}: klaim sudah final (panggil reedit_claim dulu)`);
  if (method === 'new_claim' && d.nomor_sep) klaimTiruan.set(d.nomor_sep, { ...(klaimTiruan.get(d.nomor_sep) ?? {}), baru: true, final: false });
  if (method === 'claim_final' && d.nomor_sep) klaimTiruan.set(d.nomor_sep, { ...(klaimTiruan.get(d.nomor_sep) ?? {}), final: true });
  if (method === 'reedit_claim' && d.nomor_sep) klaimTiruan.set(d.nomor_sep, { ...(klaimTiruan.get(d.nomor_sep) ?? {}), final: false });
  const berkasEklaim = (sep) => {
    if (!berkasTiruan.has(sep)) berkasTiruan.set(sep, { seq: 0, files: new Map() });
    return berkasTiruan.get(sep);
  };
  if (['file_upload', 'file_delete'].includes(method)) {
    const sep = method === 'file_upload' ? p.metadata?.nomor_sep : d.nomor_sep;
    const kt = klaimTiruan.get(sep);
    if (!kt?.baru) masalah.push(`${method}: dipanggil sebelum new_claim (Manual 5.8: setelah new_claim & sebelum claim_final)`);
    if (kt?.final) masalah.push(`${method}: dipanggil setelah claim_final`);
  }
  let khusus = null;
  if (method === 'file_upload') {
    const b = berkasEklaim(p.metadata?.nomor_sep);
    const f = { file_id: String(++b.seq), file_name: p.metadata?.file_name, file_type: 'application/pdf', file_size: Math.floor((String(d).length * 3) / 4), file_class: p.metadata?.file_class };
    if (aturan.eklaimUploadGagal > 0) {
      aturan.eklaimUploadGagal -= 1;
      b.files.set(f.file_id, { ...f, upload_dc_bpjs: '0' });
      khusus = { metadata: { code: 400, message: 'Gagal upload.', error_no: 'E2037', response: f, upload_dc_bpjs_response: { metaData: { code: '401', message: 'Berkas tidak dapat dikirim (tiruan)' }, response: null } } };
    } else {
      b.files.set(f.file_id, { ...f, upload_dc_bpjs: '1' });
      khusus = { metadata: { code: 200, message: 'Ok' }, response: { ...f, upload_dc_bpjs: 1 } };
    }
  } else if (method === 'file_delete') {
    const b = berkasEklaim(d.nomor_sep);
    khusus = b.files.delete(String(d.file_id)) ? { metadata: { code: 200, message: 'Ok' } } : { metadata: { code: 400, message: 'Gagal hapus file, berkas sudah dihapus', error_no: 'E2039' } };
  } else if (method === 'file_get') {
    const b = berkasEklaim(d.nomor_sep);
    const data = [...b.files.values()].map((f) => ({ ...f, file_size: String(f.file_size), upload_dc_bpjs_response: f.upload_dc_bpjs === '1' ? { metaData: { code: '200', message: 'Sukses' }, response: { keterangan: 'Sukses' } } : null }));
    khusus = { metadata: { code: 200, message: 'Ok' }, response: { count: data.length, data } };
  } else if (method === 'sitb_validate') {
    // [klaim-lanjut] manual 5.10 §33: response.status VALID|INVALID (+ validation.data bila valid). Register 8 digit = valid.
    if (!d.nomor_sep || !d.nomor_register_sitb) masalah.push('sitb_validate: data.nomor_sep & data.nomor_register_sitb wajib');
    if (!klaimTiruan.get(d.nomor_sep)?.baru) masalah.push('sitb_validate: dipanggil sebelum new_claim');
    const valid = /^\d{8}$/.test(String(d.nomor_register_sitb ?? ''));
    if (valid) klaimTiruan.set(d.nomor_sep, { ...(klaimTiruan.get(d.nomor_sep) ?? {}), sitb: d.nomor_register_sitb });
    khusus = valid
      ? { metadata: { code: 200, message: 'Ok' }, response: { status: 'VALID', detail: 'Nomor register valid (dan masuk dalam data klaim)' }, validation: { data: [{ id: d.nomor_register_sitb, nama: 'PASIEN TB TIRUAN', nik: '3579999999990005', jenis_kelamin_id: '2' }], success: true } }
      : { metadata: { code: 200, message: 'Ok' }, response: { status: 'INVALID', detail: 'Nomor register tidak ditemukan' } };
  } else if (method === 'sitb_invalidate') {
    if (!d.nomor_sep) masalah.push('sitb_invalidate: data.nomor_sep wajib');
    klaimTiruan.set(d.nomor_sep, { ...(klaimTiruan.get(d.nomor_sep) ?? {}), sitb: null });
    khusus = { metadata: { code: 200, message: 'Ok' } };
  } else if (method === 'generate_claim_number') {
    // manual 5.10 §32: tanpa data (payor_id tidak lagi dikirim).
    if (d && Object.keys(d).length) masalah.push('generate_claim_number: data harus kosong (payor_id sudah tidak dipakai)');
    berkasTiruan.nomorKlaim = (berkasTiruan.nomorKlaim ?? 0) + 1;
    khusus = { metadata: { code: 200, message: 'Ok' }, response: { claim_number: `0000000ICC26${String(berkasTiruan.nomorKlaim).padStart(6, '0')}` } };
  } else if (method === 'grouper' && String(p.metadata?.stage) === '2') {
    // manual 5.10 §17: special_cmg "KODE#KODE" dari special_cmg_option stage 1.
    const opsi = { RR04Hip: { code: 'RR-04-III-Hip', description: 'HIP IMPLANT', tariff: 18000000, type: 'Special Prosthesis' }, YY01: { code: 'YY-01-II', description: 'HIP REPLACEMENT / KNEE REPLACEMENT', tariff: 13099000, type: 'Special Procedure' } };
    const kode = String(d.special_cmg ?? '').split('#').filter(Boolean);
    if (!kode.length) masalah.push('grouper stage 2: data.special_cmg wajib');
    for (const k of kode) if (!opsi[k]) masalah.push(`grouper stage 2: special_cmg ${k} tidak ada di special_cmg_option`);
    const sp = kode.map((k) => opsi[k]).filter(Boolean);
    khusus = {
      metadata: { code: 200, message: 'Ok' },
      response_inacbg: { cbg: { code: 'M-1-04-I', description: 'PROSEDUR PADA SENDI TUNGKAI BAWAH (RINGAN)' }, base_tariff: '31713400', tariff: String(31713400 + sp.reduce((a, x) => a + x.tariff, 0)), special_cmg: sp, kelas: 'kelas_3', status_cd: 'normal' },
      special_cmg_option: [{ code: 'RR04Hip', description: 'Hip Implant', type: 'Special Prosthesis' }, { code: 'RR04Knee', description: 'Knee Implant', type: 'Special Prosthesis' }, { code: 'YY01', description: 'Hip Replacement / Knee Replacement', type: 'Special Procedure' }],
    };
  } else if (method === 'grouper' && aturan.eklaimSpecialCmg) {
    khusus = {
      metadata: { code: 200, message: 'Ok' },
      response_inacbg: { cbg: { code: 'M-1-04-I', description: 'PROSEDUR PADA SENDI TUNGKAI BAWAH (RINGAN)' }, base_tariff: '31713400', tariff: '31713400', kelas: 'kelas_3', status_cd: 'normal' },
      special_cmg_option: [{ code: 'RR04Hip', description: 'Hip Implant', type: 'Special Prosthesis' }, { code: 'RR04Knee', description: 'Knee Implant', type: 'Special Prosthesis' }, { code: 'YY01', description: 'Hip Replacement / Knee Replacement', type: 'Special Procedure' }],
      tarif_alt: [{ kelas: 'kelas_1', tarif_inacbg: '44398760' }, { kelas: 'kelas_2', tarif_inacbg: '38056080' }, { kelas: 'kelas_3', tarif_inacbg: '31713400' }],
    };
  } else if (method === 'claim_final' && klaimTiruan.get(d.nomor_sep)?.tb && !klaimTiruan.get(d.nomor_sep)?.sitb) {
    klaimTiruan.set(d.nomor_sep, { ...klaimTiruan.get(d.nomor_sep), final: false });
    khusus = { metadata: { code: 400, message: 'Gagal final. Pasien dengan TB belum ada validasi SITB.', error_no: 'E2066' } };
  } else if (method === 'claim_print') {
    khusus = { metadata: { code: 200, message: 'Ok' }, data: Buffer.from(`%PDF-1.4\n% klaim individual tiruan ${d.nomor_sep}\n%%EOF\n`).toString('base64') };
  }
  if (khusus) {
    catat({ layanan: 'EKLAIM', method: 'POST', path: `ws.php#${method}`, headers: req.headers, body: method === 'file_upload' ? { metadata: p.metadata, data: `<base64 ${String(d).length} karakter>` } : p, status: 200, respons: method === 'claim_print' ? { metadata: khusus.metadata, data: '<pdf base64>' } : khusus, masalah });
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end(eklaimEnkripsi(khusus));
  }
  if (method === 'grouper' && !['1', '2', 1, 2].includes(p.metadata.stage) && !d.grouper && !p.metadata.grouper) masalah.push('grouper: metadata.stage wajib');
  const r = {
    new_claim: { patient_id: 1001, admission_id: 2001, hospital_admission_id: 3001 },
    grouper: (() => {
      // Tarif per kelas tiruan (Manual 5.8: tarif_alt) & add_payment_amt bila set_claim_data naik kelas.
      const naik = klaimTiruan.get(d.nomor_sep)?.naik;
      const dariK2 = naik?.hak === '2' ? 4_731_300 - 4_055_400 : 0; // PMK 3/2023: selisih kelas 1 − kelas 2 (+ % VIP)
      const add = !naik ? 0 : naik.kelas === 'kelas_1' ? dariK2 : ['vip', 'vvip'].includes(naik.kelas) ? dariK2 + Math.round((naik.pct / 100) * 4_731_300) : 0;
      // Kelompok tiruan untuk demo RSIA: bedah sesar (ICD-9-CM 74.x). Tarif = ILUSTRASI simulator, bukan tarif INA-CBG resmi.
      const k = klaimTiruan.get(d.nomor_sep) ?? {};
      if (/(^|#)74\./.test(k.prosedur ?? '')) return { cbg: { code: 'O-6-10-I', description: 'PROSEDUR BEDAH SESAR RINGAN', tariff: '6855600' }, sub_acute: {}, chronic: {}, kelas: 'kelas_3', add_payment_amt: add, inacbg_version: '5.8' };
      return { cbg: { code: 'Q-5-44-0', description: 'PENYAKIT KRONIS KECIL LAIN-LAIN', tariff: '215600' }, sub_acute: {}, chronic: {}, kelas: 'kelas_3', add_payment_amt: add, inacbg_version: '5.8' };
    })(),
    send_claim_individual: { data: [{ SEP: d.nomor_sep, tgl_pulang: hariIni(), kemkes_dc_Status: 'sent', bpjs_dc_Status: 'sent' }] },
    get_claim_status: { kdStatusSep: '40', nmStatusSep: '40_Proses_Cabang' },
  }[method] ?? {};
  const out = {
    metadata: { code: 200, message: 'Ok' },
    response: r,
    ...(method === 'grouper' ? { special_cmg_option: [], tarif_alt: [{ kelas: 'kelas_1', tarif_inacbg: '4731300' }, { kelas: 'kelas_2', tarif_inacbg: '4055400' }, { kelas: 'kelas_3', tarif_inacbg: '3379500' }] } : {}),
  };
  catat({ layanan: 'EKLAIM', method: 'POST', path: `ws.php#${method}`, headers: req.headers, body: p, status: 200, respons: out, masalah });
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end(eklaimEnkripsi(out));
}

// =============================================================================
// SIRANAP / RS Online v3
// =============================================================================
const siranapRows = [];
function tanganiSiranap(req, res, path, raw) {
  const masalah = [];
  const h = req.headers;
  if (h['x-rs-id'] !== KRED.siranap.kodeRs) masalah.push('X-rs-id salah');
  if (h['x-pass'] !== KRED.siranap.password) masalah.push('X-pass harus password apa adanya (bukan MD5)');
  if (!/^\d{10}$/.test(h['x-timestamp'] ?? '')) masalah.push('X-Timestamp harus detik UNIX 10 digit');
  if (!/^application\/json/i.test(h['content-type'] ?? '')) masalah.push('Content-Type harus application/json');
  const body = raw ? parseJson(raw) : undefined;
  let out;
  if (path === '/Referensi/tempat_tidur') out = { tempat_tidur: [{ kode_tt: '1', nama_tt: 'VVIP' }, { kode_tt: '2', nama_tt: 'VIP' }, { kode_tt: '3', nama_tt: 'Kelas I' }, { kode_tt: '4', nama_tt: 'Kelas II' }, { kode_tt: '5', nama_tt: 'Kelas III' }, { kode_tt: '6', nama_tt: 'ICU Tanpa Ventilator' }] };
  else if (path === '/Fasyankes' && req.method === 'GET') out = { fasyankes: siranapRows };
  else if (path === '/Fasyankes' && (req.method === 'POST' || req.method === 'PUT')) {
    masalah.push(...V.cocokBentuk(body, req.method === 'PUT' ? { ...V.SPEK_SIRANAP, id_t_tt: 'str+' } : V.SPEK_SIRANAP));
    if (Number(body?.terpakai) > Number(body?.jumlah)) masalah.push('terpakai > jumlah');
    if (req.method === 'POST') {
      if (siranapRows.some((r) => r.id_tt === body?.id_tt && r.ruang === body?.ruang)) masalah.push('POST ganda untuk id_tt+ruang yang sama (harus PUT)');
      siranapRows.push({ ...body, id_t_tt: String(siranapRows.length + 101) });
    } else {
      const i = siranapRows.findIndex((r) => r.id_t_tt === body?.id_t_tt);
      if (i < 0) masalah.push('PUT id_t_tt tidak dikenal');
      else siranapRows[i] = { ...siranapRows[i], ...body };
    }
    out = { fasyankes: [{ status: '200', message: req.method === 'POST' ? 'Berhasil menambahkan data' : 'Berhasil memperbarui data' }] };
  } else {
    masalah.push('endpoint SIRANAP tidak dikenal');
    out = { fasyankes: [{ status: '200', message: 'Lengkapi parameter pada header' }] };
  }
  catat({ layanan: 'SIRANAP', method: req.method, path, headers: h, body, status: 200, respons: out, masalah });
  json(res, 200, out);
}

// =============================================================================
// WhatsApp, program surveilans, TTE, Dukcapil
// =============================================================================
function tanganiWa(req, res, raw) {
  const masalah = [];
  const body = parseJson(raw);
  if (req.headers.authorization !== `Bearer ${KRED.wa.token}`) masalah.push('Authorization Bearer token salah');
  if (!/^application\/json/i.test(req.headers['content-type'] ?? '')) masalah.push('Content-Type harus application/json');
  masalah.push(...V.cocokBentuk(body, { to: /^62\d{8,13}$/, 'from?': 'str', message: 'str+' }));
  catat({ layanan: 'WHATSAPP', method: req.method, path: '/wa/kirim', headers: req.headers, body, status: 200, masalah });
  json(res, 200, { status: true, id: crypto.randomUUID() });
}

function tanganiProgram(req, res, path, raw) {
  const prog = path.split('/')[1].toUpperCase();
  const masalah = [];
  const body = parseJson(raw);
  const a = req.headers.authorization ?? '';
  const okAuth = a === `Bearer ${KRED.program.token}` || (req.headers['x-token'] === KRED.program.token) || /^Basic /.test(a);
  if (!okAuth) masalah.push('autentikasi salah/kosong');
  if (!/^application\/json/i.test(req.headers['content-type'] ?? '')) masalah.push('Content-Type harus application/json');
  if (body == null || typeof body !== 'object') masalah.push('body bukan objek JSON');
  // Data pribadi wajib ada di payload program (dikirim ke Kemenkes), tetapi tidak boleh nilai kosong/null.
  const kosong = [];
  const cari = (v, j) => {
    if (v === null || v === '') kosong.push(j);
    else if (Array.isArray(v)) v.forEach((x, i) => cari(x, `${j}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) cari(x, `${j}.${k}`);
  };
  cari(body, '$');
  if (kosong.length) masalah.push(`info: field kosong/null: ${kosong.slice(0, 8).join(', ')}`);
  const id = `${prog}-${pad(++seq.prog, 5)}`;
  catat({ layanan: prog, method: req.method, path, headers: req.headers, body, status: 201, masalah });
  json(res, 201, { status: 'ok', message: 'Data diterima', data: { id } });
}

function multipartFields(raw, ct) {
  const b = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(ct ?? '');
  if (!b) return {};
  const boundary = `--${b[1] ?? b[2]}`;
  const out = {};
  const s = raw.toString('latin1');
  for (const part of s.split(boundary)) {
    const m = /name="([^"]+)"(?:; filename="([^"]*)")?[\s\S]*?\r\n\r\n([\s\S]*)\r\n$/.exec(part);
    if (m) out[m[1]] = m[2] != null ? { filename: m[2], ukuran: m[3].length, pdf: m[3].startsWith('%PDF'), isi: Buffer.from(m[3], 'latin1') } : m[3];
  }
  return out;
}
function tanganiTte(req, res, path, rawBuf) {
  const masalah = [];
  const basic = `Basic ${Buffer.from(`${KRED.tte.user}:${KRED.tte.password}`).toString('base64')}`;
  if (req.headers.authorization !== basic) masalah.push('HTTP Basic auth salah');
  const f = req.method === 'POST' ? multipartFields(rawBuf, req.headers['content-type']) : {};
  const ringkas = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === 'passphrase' ? '***' : v]));
  if (path === '/tte/api/sign/pdf') {
    if (!/^multipart\/form-data/i.test(req.headers['content-type'] ?? '')) masalah.push('Content-Type harus multipart/form-data');
    for (const k of ['file', 'nik', 'passphrase', 'tampilan']) if (!f[k]) masalah.push(`field ${k} wajib`);
    if (f.file && !f.file.pdf) masalah.push('file bukan PDF');
    if (f.nik && !/^\d{16}$/.test(f.nik)) masalah.push('nik harus 16 digit');
    if (f.tampilan && !['invisible', 'visible'].includes(f.tampilan)) masalah.push('tampilan harus invisible/visible');
    if (f.tampilan === 'visible') for (const k of ['linkQR', 'page', 'xAxis', 'yAxis', 'width', 'height']) if (!f[k]) masalah.push(`visible: field ${k} wajib`);
    const salah = f.passphrase === 'salah';
    catat({ layanan: 'TTE', method: req.method, path, headers: { ...req.headers, authorization: '[basic]' }, body: ringkas, status: salah ? 400 : 200, masalah });
    if (salah) return json(res, 400, { error: 'Passphrase anda salah', status_code: 2031 });
    // PDF asli + penanda (komentar setelah %%EOF) agar isi dokumen tetap terbaca saat demo.
    const pdf = f.file?.pdf ? Buffer.concat([f.file.isi, Buffer.from(`\n% ditandatangani tiruan ${Date.now()}\n`)]) : Buffer.from(`%PDF-1.4\n% ditandatangani tiruan ${Date.now()}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
    res.writeHead(200, { 'Content-Type': 'application/pdf', id_dokumen: crypto.randomUUID() });
    return res.end(pdf);
  }
  if (path === '/tte/api/sign/verify') {
    if (!f.signed_file) masalah.push('field signed_file wajib');
    catat({ layanan: 'TTE', method: req.method, path, headers: { ...req.headers, authorization: '[basic]' }, body: ringkas, status: 200, masalah });
    return json(res, 200, { nama_dokumen: 'dokumen.pdf', jumlah_signature: 1, notes: 'Dokumen valid', details: [{ info_signer: { signer_name: 'TIRUAN', signer_dn: 'CN=TIRUAN' }, signature_document: { signed_using_tsa: true, document_integrity: true, signature_value: 'tiruan' } }] });
  }
  if (/^\/tte\/api\/user\/status\/\d{16}$/.test(path)) {
    catat({ layanan: 'TTE', method: req.method, path: path.replace(/\d{12}(\d{4})$/, '************$1'), headers: { authorization: '[basic]' }, status: 200, masalah });
    return json(res, 200, { status_code: 1111, message: 'ISSUE', status: 'ISSUE' });
  }
  masalah.push('endpoint TTE tidak dikenal');
  catat({ layanan: 'TTE', method: req.method, path, status: 404, masalah });
  json(res, 404, { error: 'not found' });
}

function tanganiDukcapil(req, res, path, raw) {
  const body = parseJson(raw);
  const masalah = V.cocokBentuk(body, { nik: /^\d{16}$/, user_id: 'str+', password: 'str+', ip_user: 'str+' });
  if (body?.user_id !== KRED.dukcapil.userId || body?.password !== KRED.dukcapil.password) masalah.push('user_id/password salah');
  const d = aturan.dukcapil[body?.nik];
  const out = d ? { content: [{ NIK: body.nik, ...d }], lastPage: true, numberOfElements: 1 } : { content: [{ RESPON: 'Data Tidak Ditemukan' }] };
  catat({ layanan: 'DUKCAPIL', method: req.method, path, headers: req.headers, body: { ...body, password: '***' }, status: 200, masalah });
  json(res, 200, out);
}

// =============================================================================
// PAYMENT GATEWAY (dialihkan backend lewat INTEGRASI_IZINKAN_LOKAL)
// =============================================================================
const pg = new Map(); // order_id / ref → transaksi
const basicDari = (k) => `Basic ${Buffer.from(`${k}:`).toString('base64')}`;
function tanganiPg(req, res, host, path, raw) {
  const masalah = [];
  const ct = req.headers['content-type'] ?? '';
  let body;
  let out;
  let status = 200;
  if (host.includes('midtrans')) {
    if (req.headers.authorization !== basicDari(KRED.midtrans.serverKey)) masalah.push('Authorization Basic base64(ServerKey:) salah');
    body = raw ? parseJson(raw) : undefined;
    if (req.method === 'POST' && path === '/v2/charge') {
      if (!/^application\/json/.test(ct)) masalah.push('Content-Type harus application/json');
      masalah.push(...V.cocokBentuk(body?.transaction_details, { order_id: /^[A-Za-z0-9\-_.~]{1,50}$/, gross_amount: 'int' }, '$.transaction_details'));
      const sum = (body?.item_details ?? []).reduce((a, i) => a + i.price * i.quantity, 0);
      if (sum !== body?.transaction_details?.gross_amount) masalah.push('jumlah item_details ≠ gross_amount');
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}$/.test(body?.custom_expiry?.order_time ?? '')) masalah.push('custom_expiry.order_time harus "YYYY-MM-DD HH:mm:ss +0700"');
      if (!req.headers['idempotency-key']) masalah.push('Idempotency-Key tidak dikirim');
      const oid = body?.transaction_details?.order_id;
      const id = crypto.randomUUID();
      if (pg.has(oid)) {
        out = { status_code: '406', status_message: 'The request could not be completed due to a conflict with the current state of the target resource, duplicate order ID' };
        masalah.push('order_id ganda (charge dua kali)');
      } else {
        pg.set(oid, { provider: 'midtrans', order_id: oid, id, jumlah: body.transaction_details.gross_amount, status: 'pending' });
        out = { status_code: '201', status_message: 'QRIS transaction is created', transaction_id: id, order_id: oid, gross_amount: `${body.transaction_details.gross_amount}.00`, payment_type: 'qris', transaction_time: new Date().toISOString(), transaction_status: 'pending', fraud_status: 'accept', currency: 'IDR', acquirer: 'gopay', qr_string: `00020101021226620014COM.GO-JEK.WWW011993600914${id.slice(0, 8)}5204599953033605802ID5910RS TIRUAN6007JAKARTA6304ABCD`, actions: [{ name: 'generate-qr-code', method: 'GET', url: `https://api.sandbox.midtrans.com/v2/qris/${id}/qr-code` }] };
      }
    } else if (req.method === 'POST' && path === '/snap/v1/transactions') {
      const oid = body?.transaction_details?.order_id;
      pg.set(oid, { provider: 'midtrans', order_id: oid, id: null, jumlah: body?.transaction_details?.gross_amount, status: 'belum' });
      const tok = crypto.randomUUID();
      status = 201;
      out = { token: tok, redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${tok}` };
    } else if (req.method === 'GET' && /^\/v2\/[^/]+\/status$/.test(path)) {
      const t = pg.get(decodeURIComponent(path.split('/')[2]));
      if (!t || t.status === 'belum') out = { status_code: '404', status_message: "Transaction doesn't exist." };
      else out = { status_code: t.status === 'settlement' ? '200' : '201', transaction_id: t.id, order_id: t.order_id, gross_amount: `${t.jumlah}.00`, currency: 'IDR', payment_type: 'qris', transaction_status: t.status, fraud_status: 'accept', transaction_time: new Date().toISOString(), ...(t.status === 'settlement' ? { settlement_time: new Date().toISOString() } : {}) };
    } else if (req.method === 'POST' && /^\/v2\/[^/]+\/expire$/.test(path)) {
      const t = pg.get(decodeURIComponent(path.split('/')[2]));
      if (t) t.status = 'expire';
      out = { status_code: t ? '407' : '404', status_message: 'Success, transaction is expired' };
    } else if (req.method === 'GET' && /\/qr-code$/.test(path)) {
      catat({ layanan: 'PG_MIDTRANS', method: req.method, path, headers: req.headers, status: 200, masalah });
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8FFFF3F0005FE02FEA7D6A4520000000049454E44AE426082', 'hex'));
    } else out = { status_code: '404', status_message: 'tiruan: endpoint tidak dikenal' };
    catat({ layanan: 'PG_MIDTRANS', method: req.method, path, headers: { ...req.headers, authorization: '[basic]' }, body, status, respons: out, masalah });
    return json(res, status, out);
  }
  if (host.includes('xendit')) {
    if (req.headers.authorization !== basicDari(KRED.xendit.secret)) masalah.push('Authorization Basic base64(secret:) salah');
    body = raw ? parseJson(raw) : undefined;
    if (req.method === 'POST' && path === '/v3/payment_requests') {
      if (req.headers['api-version'] !== '2024-11-11') masalah.push('header api-version 2024-11-11 wajib untuk v3');
      if (!req.headers['idempotency-key']) masalah.push('idempotency-key tidak dikirim');
      masalah.push(...V.cocokBentuk(body, { reference_id: 'str+', type: 'enum:PAY', country: 'enum:ID', currency: 'enum:IDR', request_amount: 'int', capture_method: 'enum:AUTOMATIC', channel_code: 'enum:QRIS', channel_properties: { expires_at: /Z$/ }, 'description?': 'str', 'metadata?': 'any' }));
      const id = `pr-${crypto.randomUUID()}`;
      pg.set(body?.reference_id, { provider: 'xendit', order_id: body?.reference_id, id, jumlah: body?.request_amount, status: 'REQUIRES_ACTION' });
      pg.set(id, pg.get(body?.reference_id));
      out = { payment_request_id: id, reference_id: body?.reference_id, status: 'REQUIRES_ACTION', request_amount: body?.request_amount, currency: 'IDR', channel_code: 'QRIS', actions: [{ type: 'PRESENT_TO_CUSTOMER', descriptor: 'QR_STRING', value: `00020101021226660014ID.CO.QRIS.WWW${id.slice(3, 15)}5303360540${body?.request_amount}5802ID6304ABCD` }] };
      status = 201;
    } else if (req.method === 'POST' && path === '/sessions') {
      const id = `ps-${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
      pg.set(body?.reference_id, { provider: 'xendit', order_id: body?.reference_id, id, jumlah: body?.amount, status: 'ACTIVE', sesi: true });
      pg.set(id, pg.get(body?.reference_id));
      out = { payment_session_id: id, reference_id: body?.reference_id, status: 'ACTIVE', amount: body?.amount, currency: 'IDR', payment_link_url: `https://dev.xen.to/${id.slice(3, 11)}` };
      status = 201;
    } else if (req.method === 'GET' && /^\/(v3\/payment_requests|sessions)\/[^/]+$/.test(path)) {
      const t = pg.get(decodeURIComponent(path.split('/').pop()));
      if (!t) {
        status = 404;
        out = { error_code: 'DATA_NOT_FOUND', message: 'not found' };
      } else if (t.sesi) out = { payment_session_id: t.id, reference_id: t.order_id, status: t.status, amount: t.jumlah, currency: 'IDR', updated: new Date().toISOString() };
      else out = { payment_request_id: t.id, reference_id: t.order_id, status: t.status, request_amount: t.jumlah, currency: 'IDR', channel_code: 'QRIS', updated: new Date().toISOString(), ...(t.status === 'SUCCEEDED' ? { captures: [{ capture_id: 'cpt-1', capture_amount: t.jumlah, capture_timestamp: new Date().toISOString() }] } : {}) };
    } else if (req.method === 'POST' && /\/cancel$/.test(path)) {
      const t = pg.get(decodeURIComponent(path.split('/').slice(-2)[0]));
      if (t) t.status = t.sesi ? 'CANCELED' : 'CANCELED';
      out = { status: 'CANCELED' };
    } else {
      status = 404;
      out = { error_code: 'NOT_FOUND', message: 'tiruan: endpoint tidak dikenal' };
    }
    catat({ layanan: 'PG_XENDIT', method: req.method, path, headers: { ...req.headers, authorization: '[basic]' }, body, status, respons: out, masalah });
    return json(res, status, out);
  }
  // Stripe
  if (req.headers.authorization !== `Bearer ${KRED.stripe.secret}`) masalah.push('Authorization Bearer secret salah');
  if (!req.headers['stripe-version']) masalah.push('Stripe-Version tidak dikirim');
  body = raw ? Object.fromEntries(new URLSearchParams(raw)) : undefined;
  if (req.method === 'POST' && path === '/v1/checkout/sessions') {
    if (!/^application\/x-www-form-urlencoded/.test(ct)) masalah.push('Content-Type harus x-www-form-urlencoded');
    for (const k of ['mode', 'client_reference_id', 'line_items[0][price_data][currency]', 'line_items[0][price_data][unit_amount]', 'success_url', 'expires_at']) if (!body?.[k]) masalah.push(`${k} wajib`);
    const ua = Number(body?.['line_items[0][price_data][unit_amount]']);
    if (!Number.isInteger(ua) || ua % 100 !== 0) masalah.push('unit_amount IDR harus kelipatan 100 (2 desimal)');
    const exp = Number(body?.expires_at);
    if (!(exp >= Date.now() / 1000 + 30 * 60 - 5 && exp <= Date.now() / 1000 + 24 * 3600)) masalah.push('expires_at harus 30 menit–24 jam dari sekarang');
    const id = `cs_test_${crypto.randomBytes(12).toString('hex')}`;
    pg.set(body?.client_reference_id, { provider: 'stripe', order_id: body?.client_reference_id, id, jumlah: ua / 100, status: 'open' });
    pg.set(id, pg.get(body?.client_reference_id));
    out = { id, object: 'checkout.session', url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', payment_status: 'unpaid', amount_total: ua, currency: 'idr', client_reference_id: body?.client_reference_id };
  } else if (req.method === 'GET' && /^\/v1\/checkout\/sessions\/[^/]+$/.test(path)) {
    const t = pg.get(path.split('/').pop());
    if (!t) {
      status = 404;
      out = { error: { message: 'No such checkout.session' } };
    } else out = { id: t.id, object: 'checkout.session', status: t.status === 'paid' ? 'complete' : t.status, payment_status: t.status === 'paid' ? 'paid' : 'unpaid', amount_total: t.jumlah * 100, currency: 'idr', client_reference_id: t.order_id, payment_intent: 'pi_tiruan', payment_method_types: ['card'] };
  } else if (req.method === 'POST' && /\/expire$/.test(path)) {
    const t = pg.get(path.split('/').slice(-2)[0]);
    if (t) t.status = 'expired';
    out = { id: t?.id, status: 'expired' };
  } else if (req.method === 'GET' && path === '/v1/balance') out = { object: 'balance', available: [{ amount: 0, currency: 'idr' }], pending: [] };
  else {
    status = 404;
    out = { error: { message: 'tiruan: endpoint tidak dikenal' } };
  }
  catat({ layanan: 'PG_STRIPE', method: req.method, path, headers: { ...req.headers, authorization: '[bearer]' }, body, status, respons: out, masalah });
  json(res, status, out);
}

/** Tandai transaksi lunas lalu kirim webhook bertanda tangan ke SIMRS. */
async function bayar({ provider, order_id: oid, app = APP_URL, palsu = false }) {
  const t = pg.get(oid);
  if (!t) return { ok: false, pesan: `transaksi ${oid} tidak dikenal server tiruan` };
  let body;
  let headers = { 'Content-Type': 'application/json' };
  let url;
  if (provider === 'midtrans') {
    t.status = 'settlement';
    if (!t.id) t.id = crypto.randomUUID();
    const gross = `${t.jumlah}.00`;
    const sig = crypto.createHash('sha512').update(`${oid}200${gross}${palsu ? 'kunci-salah' : KRED.midtrans.serverKey}`).digest('hex');
    body = JSON.stringify({ transaction_time: new Date().toISOString(), transaction_status: 'settlement', transaction_id: t.id, status_message: 'midtrans payment notification', status_code: '200', signature_key: sig, settlement_time: new Date().toISOString(), payment_type: 'qris', order_id: oid, merchant_id: 'G000TIRUAN', gross_amount: gross, fraud_status: 'accept', currency: 'IDR' });
    url = `${app}/api/v1/payment-gateway/webhook/midtrans`;
  } else if (provider === 'xendit') {
    t.status = t.sesi ? 'COMPLETED' : 'SUCCEEDED';
    headers['x-callback-token'] = palsu ? 'salah' : KRED.xendit.webhookToken;
    body = JSON.stringify(t.sesi
      ? { event: 'payment_session.completed', business_id: 'biz-tiruan', created: new Date().toISOString(), data: { payment_session_id: t.id, reference_id: oid, status: 'COMPLETED', amount: t.jumlah, currency: 'IDR' } }
      : { event: 'payment.capture', business_id: 'biz-tiruan', created: new Date().toISOString(), data: { payment_id: `py-${crypto.randomUUID()}`, payment_request_id: t.id, reference_id: oid, status: 'SUCCEEDED', request_amount: t.jumlah, currency: 'IDR', channel_code: 'QRIS', captures: [{ capture_id: 'cpt-1', capture_amount: t.jumlah, capture_timestamp: new Date().toISOString() }] } });
    url = `${app}/api/v1/payment-gateway/webhook/xendit`;
  } else {
    t.status = 'paid';
    body = JSON.stringify({ id: `evt_${crypto.randomBytes(8).toString('hex')}`, object: 'event', type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000), data: { object: { id: t.id, object: 'checkout.session', client_reference_id: oid, status: 'complete', payment_status: 'paid', amount_total: t.jumlah * 100, currency: 'idr' } } });
    const ts = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac('sha256', palsu ? 'whsec_salah' : KRED.stripe.whsec).update(`${ts}.${body}`).digest('hex');
    headers['Stripe-Signature'] = `t=${ts},v1=${v1}`;
    url = `${app}/api/v1/payment-gateway/webhook/stripe`;
  }
  const r = await fetch(url, { method: 'POST', headers, body });
  const teks = await r.text();
  catat({ layanan: `WEBHOOK_${provider.toUpperCase()}`, method: 'POST', path: url, body: JSON.parse(body), status: r.status, respons: teks.slice(0, 300), masalah: [] });
  return { ok: r.ok, status: r.status, respons: teks.slice(0, 300) };
}

// =============================================================================
// SMTP sink (tanpa TLS, AUTH LOGIN)
// =============================================================================
function smtpSink() {
  return net.createServer((sock) => {
    let buf = '';
    let tahap = 'cmd';
    let authStep = 0;
    const mail = { from: null, to: [], auth: { user: null, ok: false }, data: '' };
    sock.write('220 smtp.tiruan.local ESMTP siap\r\n');
    sock.on('data', (ch) => {
      buf += ch.toString('utf8');
      if (tahap === 'data') {
        const i = buf.indexOf('\r\n.\r\n');
        if (i < 0) return;
        mail.data = buf.slice(0, i);
        buf = buf.slice(i + 5);
        tahap = 'cmd';
        const [kepala, ...isi] = mail.data.split('\r\n\r\n');
        const hdr = Object.fromEntries(kepala.split('\r\n').map((l) => [l.split(':')[0].toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
        const masalah = [];
        for (const k of ['from', 'to', 'subject', 'date', 'message-id', 'mime-version', 'content-type']) if (!hdr[k]) masalah.push(`header ${k} tidak ada`);
        if (!/charset="?utf-8/i.test(hdr['content-type'] ?? '')) masalah.push('Content-Type tanpa charset=utf-8');
        let teks = isi.join('\r\n\r\n');
        if (/base64/i.test(hdr['content-transfer-encoding'] ?? '')) teks = Buffer.from(teks.replace(/\s+/g, ''), 'base64').toString('utf8');
        const subj = String(hdr.subject ?? '').replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_m, b) => Buffer.from(b, 'base64').toString('utf8'));
        if (!mail.auth.ok) masalah.push('mengirim tanpa AUTH yang berhasil');
        catat({ layanan: 'SMTP', method: 'SMTP', path: `MAIL ${mail.from} → ${mail.to.join(',')}`, body: { subjek: subj, isi: teks.slice(0, 2000), header: hdr }, status: 250, masalah });
        sock.write('250 2.0.0 OK diterima\r\n');
        mail.to = [];
      }
      let idx;
      while (tahap === 'cmd' && (idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (authStep === 1) {
          mail.auth.user = Buffer.from(line, 'base64').toString();
          authStep = 2;
          sock.write('334 UGFzc3dvcmQ6\r\n');
          continue;
        }
        if (authStep === 2) {
          authStep = 0;
          mail.auth.ok = mail.auth.user === KRED.smtp.user && Buffer.from(line, 'base64').toString() === KRED.smtp.password;
          sock.write(mail.auth.ok ? '235 2.7.0 Authentication successful\r\n' : '535 5.7.8 Authentication failed\r\n');
          if (!mail.auth.ok) catat({ layanan: 'SMTP', method: 'AUTH', path: 'AUTH LOGIN', status: 535, masalah: ['login SMTP gagal'] });
          continue;
        }
        const cmd = line.split(' ')[0].toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-smtp.tiruan.local\r\n250-AUTH LOGIN PLAIN\r\n250-8BITMIME\r\n250 SIZE 10485760\r\n');
        else if (cmd === 'AUTH') {
          authStep = 1;
          sock.write('334 VXNlcm5hbWU6\r\n');
        } else if (cmd === 'MAIL') {
          mail.from = line.slice(10).trim();
          sock.write('250 OK\r\n');
        } else if (cmd === 'RCPT') {
          mail.to.push(line.slice(8).trim());
          sock.write('250 OK\r\n');
        } else if (cmd === 'DATA') {
          tahap = 'data';
          sock.write('354 Mulai input; akhiri dengan <CRLF>.<CRLF>\r\n');
        } else if (cmd === 'QUIT') {
          sock.end('221 Bye\r\n');
        } else if (cmd === 'RSET' || cmd === 'NOOP') sock.write('250 OK\r\n');
        else sock.write('502 Perintah tidak dikenal\r\n');
      }
    });
    sock.on('error', () => {});
  });
}

// =============================================================================
// HL7 v2 MLLP (gateway LIS / broker Modality Worklist) — ORM^O01 & NMD^N02
// =============================================================================
function mllpSink() {
  return net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const awal = buf.indexOf(0x0b);
        if (awal < 0) {
          buf = Buffer.alloc(0);
          return;
        }
        const akhir = buf.indexOf(0x1c, awal);
        if (akhir < 0 || buf.length < akhir + 2) return;
        const masalahBingkai = [];
        if (awal > 0) masalahBingkai.push('ada byte di luar bingkai MLLP sebelum 0x0B');
        if (buf[akhir + 1] !== 0x0d) masalahBingkai.push('bingkai MLLP harus diakhiri 0x1C 0x0D');
        const teks = buf.subarray(awal + 1, akhir).toString('utf8');
        buf = buf.subarray(akhir + 2);
        const { masalah, info } = V.cekPesanHl7(teks);
        masalah.unshift(...masalahBingkai);
        const layanan = info.tipe === 'NMD^N02' ? 'HL7' : info.radiologi ? 'HL7_RIS' : 'HL7_LIS';
        const paksa = gagalTerjadwal(layanan, info.tipe);
        const kode = paksa ? paksa.kode ?? 'AE' : masalah.length ? 'AE' : 'AA';
        catat({ layanan, method: 'MLLP', path: `${info.tipe} ${info.kontrol.join(',')}`.trim(), body: { control_id: info.controlId, versi: info.versi, kontrol: info.kontrol, acsn: info.acsn, pesan: teks.replace(/\r/g, '\n').slice(0, 4000) }, status: kode, masalah });
        sock.write(Buffer.concat([Buffer.from([0x0b]), Buffer.from(V.ackHl7(teks, kode, masalah[0] ?? (paksa ? 'Gangguan tiruan' : 'OK')), 'utf8'), Buffer.from([0x1c, 0x0d])]));
      }
    });
    sock.on('error', () => {});
  });
}

// =============================================================================
// HTTP utama
// =============================================================================
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const rawBuf = Buffer.concat(chunks);
    const raw = rawBuf.toString('utf8');
    const u = new URL(req.url, 'http://tiruan');
    const path = decodeURIComponent(u.pathname);
    try {
      if (path === '/__log') {
        const dari = Number(u.searchParams.get('dari') ?? 0);
        const lay = u.searchParams.get('layanan');
        return json(res, 200, rekaman.filter((r) => r.no > dari && (!lay || r.layanan.startsWith(lay))));
      }
      if (path === '/__ringkas') {
        const rk = {};
        for (const r of rekaman) {
          rk[r.layanan] ??= { permintaan: 0, bermasalah: 0 };
          rk[r.layanan].permintaan++;
          if (r.masalah?.length) rk[r.layanan].bermasalah++;
        }
        return json(res, 200, rk);
      }
      if (path === '/__reset') {
        rekaman.length = 0;
        return json(res, 200, { ok: true });
      }
      if (path === '/__atur') {
        const b = parseJson(raw) ?? {};
        Object.assign(aturan.dukcapil, b.dukcapil ?? {});
        if (b.gagal) aturan.gagal.push(...b.gagal);
        if (b.hakKelas) aturan.hakKelas = String(b.hakKelas);
        // [klaim-elektronik] biometrik: { <noKartu>: '1'|'0' } · eklaimUploadGagal: jumlah file_upload berikutnya yang gagal (E2037)
        Object.assign(aturan.biometrik, b.biometrik ?? {});
        // [N2-29 APM] jumlahSep: { <noRujukan>: n } → GET /Rujukan/JumlahSEP mengembalikan n (rujukan sudah dipakai)
        if (b.jumlahSep) aturan.jumlahSep = { ...(aturan.jumlahSep ?? {}), ...b.jumlahSep };
        if (b.eklaimUploadGagal != null) aturan.eklaimUploadGagal = Number(b.eklaimUploadGagal) || 0;
        // [klaim-lanjut] eklaimSpecialCmg: true → grouper stage 1 mengembalikan special_cmg_option (manual 5.10 §16–17)
        if (b.eklaimSpecialCmg != null) aturan.eklaimSpecialCmg = Boolean(b.eklaimSpecialCmg);
        return json(res, 200, { ok: true, aturan });
      }
      if (path === '/__bayar') return json(res, 200, await bayar(parseJson(raw) ?? {}));
      if (path === '/__nomor') return json(res, 200, { nomor });

      let m;
      if ((m = /^\/__host\/([^/]+)(\/.*)$/.exec(path))) return tanganiPg(req, res, m[1], m[2], raw);
      if (path.startsWith('/vclaim-rest')) return tanganiBpjs('VCLAIM', req, res, path.slice('/vclaim-rest'.length), raw);
      if (path.startsWith('/antreanrs')) return tanganiBpjs('ANTREAN', req, res, path.slice('/antreanrs'.length), raw);
      if (path.startsWith('/aplicaresws')) return tanganiBpjs('APLICARES', req, res, path.slice('/aplicaresws'.length), raw);
      if (path.startsWith('/apotek-rest')) return tanganiBpjs('APOTEK', req, res, path.slice('/apotek-rest'.length), raw);
      if (path === '/wsihs/api/rs/validate') return tanganiBpjs('ICARE', req, res, path, raw);
      if (path.startsWith('/oauth2/v1') || path.startsWith('/fhir-r4/v1') || path.startsWith('/kfa-v2')) return tanganiSatusehat(req, res, path, raw, u.searchParams);
      if (path === '/E-Klaim/ws.php') return tanganiEklaim(req, res, raw);
      if (path.startsWith('/fo/index.php')) return tanganiSiranap(req, res, path.slice('/fo/index.php'.length), raw);
      if (path === '/wa/kirim') return tanganiWa(req, res, raw);
      if (/^\/(sitb|siha|skdr|mpdn)\//.test(path)) return tanganiProgram(req, res, path, raw);
      if (path.startsWith('/tte/')) return tanganiTte(req, res, path, rawBuf);
      if (path.startsWith('/dukcapil/')) return tanganiDukcapil(req, res, path, raw);
      catat({ layanan: 'TIDAK_DIKENAL', method: req.method, path, headers: req.headers, body: raw.slice(0, 500), status: 404, masalah: ['path tidak dikenal server tiruan'] });
      json(res, 404, { message: 'tiruan: path tidak dikenal' });
    } catch (e) {
      console.error('[tiruan] galat', e);
      json(res, 500, { message: `galat server tiruan: ${e.message}` });
    }
  });
});

// Port 0 = acak (dipakai tests/integrasi-kirim.test.js); baris "SIAP http=<port> smtp=<port> mllp=<port>" dibaca pengujian.
const smtp = smtpSink();
const mllp = mllpSink();
// Port MLLP bawaan (2575) dipakai proses lain → pakai port acak agar server tiruan tetap jalan.
const dengarMllp = (cb) => {
  mllp.once('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    mllp.listen(0, '127.0.0.1', cb);
  });
  mllp.listen(MLLP_PORT, '127.0.0.1', cb);
};
server.listen(PORT, '127.0.0.1', () => {
  smtp.listen(SMTP_PORT, '127.0.0.1', () => {
    dengarMllp(() => {
      console.log(`Server tiruan integrasi di http://127.0.0.1:${server.address().port} (webhook → ${APP_URL}); SMTP 127.0.0.1:${smtp.address().port}; MLLP 127.0.0.1:${mllp.address().port}`);
      console.log(`SIAP http=${server.address().port} smtp=${smtp.address().port} mllp=${mllp.address().port}`);
    });
  });
});
