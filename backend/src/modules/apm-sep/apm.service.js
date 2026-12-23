/**
 * APM / ANJUNGAN SEP MANDIRI (N2-29).
 *
 * Alur (semua langkah di SERVER; perangkat hanya memegang token sesi):
 *   1. cek       : No. rujukan (FKTP/FKRTL) / No. surat kontrol / No. kartu → VClaim:
 *                    GET /Rujukan/{no} · /Rujukan/RS/{no} · /Rujukan/List/Peserta/{noka} · /Rujukan/RS/List/Peserta/{noka}
 *                    GET /RencanaKontrol/noSuratKontrol/{no} · GET /Rujukan/JumlahSEP/{1|2}/{noRujukan}
 *                    GET /Peserta/nokartu/{noka}/tglSEP/{tgl}
 *                  + pasien lokal (pasien.no_bpjs), poli lokal (unit.kode_bpjs), jadwal dokter hari ini, kuota.
 *                  Data referensi terverifikasi disimpan di sesi (apm_sesi_sep.data), BUKAN dipercaya dari klien.
 *   2. biometrik : status validasi sidik jari / FRISTA (sep-biometrik → statusVclaim). Anjungan MEWAJIBKAN
 *                  status VALID (tidak ada petugas yang dapat memverifikasi identitas / mengisi alasan
 *                  pengecualian) — aturan gerbang RS di modul sep-biometrik tidak diubah dan tetap dijalankan.
 *   3. terbitkan : tiket antrean poli (sumber APM, kuota dokter dicek) → pendaftaran RJ (kunjungan.service#daftar)
 *                  → gerbang biometrik (biometrik.service#gerbang, dicatat untuk laporan kepatuhan) → SEP
 *                  (bpjs.payload#sepDraftDariKunjungan + sepInsertBody, POST /SEP/2.0/insert) → simpan salinan
 *                  SEP (bpjs.dokumen#simpanDokumen). SEP gagal → pendaftaran & antrean DIBATALKAN (tidak ada
 *                  kunjungan tanpa SEP) dan pasien diarahkan ke loket.
 *
 * ASUMSI (dicatat juga di laporan): bentuk respons GET /RencanaKontrol/noSuratKontrol/{no} mengikuti katalog
 * VClaim 2.0 yang beredar (noSuratKontrol, tglRencanaKontrol, poliTujuan, kodeDokter, sep{ diagnosa,
 * peserta{noKartu}, provPerujuk{kdProviderPerujuk, asalRujukan, noRujukan, tglRujukan} }); masa berlaku
 * rujukan FKTP 90 hari sejak tglKunjungan; respons JumlahSEP { jumlahSEP }. Sesuaikan bila katalog berubah.
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { audit } from '../../core/audit.js';
import { formatDate, hitungUmur } from '../../utils/date.js';
import { vclaim, loadConfig, seg, sekaliJalan } from '../bpjs/bpjs.client.js';
import * as PL from '../bpjs/bpjs.payload.js';
import { simpanDokumen, kunjunganUntukBpjs } from '../bpjs/bpjs.dokumen.js';
import * as BIO from '../sep-biometrik/biometrik.service.js';
import * as kunjunganService from '../kunjungan/kunjungan.service.js';
import { buatAntrean, broadcast, getAntrean, layananHariIni } from '../antrean/antrean.service.js';

export const SESI_MENIT = 10;
export const BATAS_PER_KARTU = 6; // sesi per No. kartu per 15 menit
const MASA_RUJUKAN_HARI = 90;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const hashToken = sha;
/** Token acak base64url (prefix menandai jenis). */
export const buatToken = (prefix) => `${prefix}_${crypto.randomBytes(32).toString('base64url')}`;

/** Galat yang ditampilkan di anjungan (pasien diarahkan ke loket). */
const keLoket = (pesan, code = 'APM_KE_LOKET', status = 422) => new AppError(status, code, `${pesan} Silakan ke loket pendaftaran.`);

/** "TIGOR HASUDUNGAN SITOMPUL" → "TI*** HA*** SI***" (cukup untuk dikenali pemiliknya). */
export function samarNama(nama) {
  return String(nama ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length <= 2 ? `${w[0]}*` : `${w.slice(0, 2)}***`))
    .join(' ');
}
export const samarKartu = (s) => (s ? `${String(s).slice(0, 4)}*****${String(s).slice(-4)}` : null);

const tambahHari = (tgl, n) => {
  const d = new Date(`${String(tgl).slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() + n);
  return formatDate(d);
};
/** Kode ICD dari teks "I10 - Essential ..." / "I10". */
export const kodeDiagnosa = (v) => String(v ?? '').split(' - ')[0].trim().toUpperCase().slice(0, 10);

/** Rujukan masih berlaku pada `hari` (90 hari sejak tanggal kunjungan rujukan, inklusif)? */
export function rujukanBerlaku(tglKunjungan, hari = formatDate()) {
  const t = String(tglKunjungan ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  return t <= hari && tambahHari(t, MASA_RUJUKAN_HARI) >= hari;
}

/** Pengguna sistem untuk jejak (sep_biometrik.pengguna_id = NULL, field "user" BPJS = nama perangkat). */
const penggunaApm = (perangkat) => ({ id: null, nama: `APM ${perangkat.kode}`.slice(0, 30), izin: [] });

// =============================================================================
// PERANGKAT
// =============================================================================
/** Middleware: wajib perangkat anjungan terdaftar (header X-APM-Token). */
export async function autentikasiPerangkat(req, _res, next) {
  const token = String(req.get('X-APM-Token') ?? '').trim();
  if (!/^apm_[A-Za-z0-9_-]{40,60}$/.test(token)) return next(new AppError(401, 'APM_TIDAK_TERDAFTAR', 'Perangkat anjungan belum terdaftar. Hubungi petugas.'));
  const p = await queryOne('SELECT id, kode, nama, lokasi, fitur_sep, aktif, terakhir_aktif_at FROM apm_perangkat WHERE token_hash = ?', [sha(token)]);
  if (!p || !p.aktif) return next(new AppError(401, 'APM_TIDAK_TERDAFTAR', 'Perangkat anjungan tidak terdaftar / dinonaktifkan. Hubungi petugas.'));
  req.apm = p;
  // Penanda terakhir aktif (maks. tiap 1 menit agar tidak membebani DB).
  const lalu = p.terakhir_aktif_at ? new Date(String(p.terakhir_aktif_at).replace(' ', 'T')).getTime() : 0;
  if (Date.now() - lalu > 60_000) await query('UPDATE apm_perangkat SET terakhir_aktif_at = NOW(), terakhir_ip = ? WHERE id = ?', [String(req.ip ?? '').slice(0, 45), p.id]);
  return next();
}

export async function statusPerangkat(perangkat) {
  const v = await getIntegrasi('BPJS_VCLAIM').catch(() => null);
  const aktif = Boolean(perangkat.fitur_sep) && Boolean(v?.aktif);
  return {
    perangkat: { kode: perangkat.kode, nama: perangkat.nama, lokasi: perangkat.lokasi },
    sep_mandiri: { aktif, alasan: aktif ? null : !perangkat.fitur_sep ? 'Layanan SEP mandiri tidak diaktifkan di perangkat ini' : 'Bridging BPJS VClaim belum aktif' },
  };
}

// =============================================================================
// LANGKAH 1 — CEK
// =============================================================================
async function ambilRujukan(no, penggunaId) {
  for (const [asal, path] of [['1', `/Rujukan/${seg(no)}`], ['2', `/Rujukan/RS/${seg(no)}`]]) {
    try {
      const { response } = await vclaim('GET', path, undefined, penggunaId);
      const r = Array.isArray(response?.rujukan) ? response.rujukan[0] : response?.rujukan;
      if (r?.noKunjungan || r?.peserta?.noKartu) return { asal, r };
    } catch (err) {
      // 422 = BPJS menjawab "tidak ditemukan" → coba asal lain; galat koneksi/konfigurasi diteruskan.
      if (err?.status !== 422) throw err;
    }
  }
  return null;
}

async function jumlahSep(asal, noRujukan, penggunaId) {
  try {
    const { response } = await vclaim('GET', `/Rujukan/JumlahSEP/${asal}/${seg(noRujukan)}`, undefined, penggunaId);
    const n = Number(response?.jumlahSEP);
    return Number.isFinite(n) ? n : 0;
  } catch (err) {
    if (err?.status === 422) return 0;
    throw err;
  }
}

/** Referensi dari No. rujukan → bentuk seragam. */
async function referensiRujukan(no, penggunaId) {
  const hasil = await ambilRujukan(no, penggunaId);
  if (!hasil) throw keLoket('Nomor rujukan tidak ditemukan di BPJS.', 'APM_REFERENSI_TIDAK_ADA');
  const { asal, r } = hasil;
  const hari = formatDate();
  if (!rujukanBerlaku(r.tglKunjungan, hari)) throw keLoket(`Rujukan tanggal ${String(r.tglKunjungan ?? '-').slice(0, 10)} sudah tidak berlaku (lebih dari ${MASA_RUJUKAN_HARI} hari).`, 'APM_RUJUKAN_KEDALUWARSA');
  if (r.pelayanan?.kode && String(r.pelayanan.kode) !== '2') throw keLoket('Rujukan ini bukan untuk rawat jalan.');
  const noRujukan = String(r.noKunjungan ?? no);
  if ((await jumlahSep(asal, noRujukan, penggunaId)) > 0) throw keLoket('Rujukan ini sudah pernah dipakai — kunjungan berikutnya memerlukan surat kontrol dari dokter.', 'APM_RUJUKAN_TERPAKAI');
  return {
    jenis: 'RUJUKAN',
    nomor: noRujukan,
    noKartu: String(r.peserta?.noKartu ?? ''),
    poli: String(r.poliRujukan?.kode ?? '').toUpperCase(),
    poliNama: r.poliRujukan?.nama ?? null,
    diagAwal: kodeDiagnosa(r.diagnosa?.kode),
    kodeDokter: null,
    caraMasuk: asal === '2' ? 'RUJUKAN_FKRTL' : 'RUJUKAN_FKTP',
    rujukan: { asalRujukan: asal, tglRujukan: String(r.tglKunjungan).slice(0, 10), noRujukan, ppkRujukan: String(r.provPerujuk?.kode ?? '') },
    perujuk: r.provPerujuk?.nama ?? null,
    tanggal: String(r.tglKunjungan).slice(0, 10),
  };
}

/** Referensi dari No. surat kontrol (diterbitkan RS ini) → bentuk seragam. */
async function referensiKontrol(no, penggunaId) {
  let sk = null;
  try {
    ({ response: sk } = await vclaim('GET', `/RencanaKontrol/noSuratKontrol/${seg(no)}`, undefined, penggunaId));
  } catch (err) {
    if (err?.status !== 422) throw err;
  }
  if (!sk?.noSuratKontrol) throw keLoket('Nomor surat kontrol tidak ditemukan di BPJS.', 'APM_REFERENSI_TIDAK_ADA');
  const hari = formatDate();
  const tgl = String(sk.tglRencanaKontrol ?? '').slice(0, 10);
  if (tgl !== hari) throw keLoket(`Surat kontrol berlaku untuk tanggal ${tgl || '-'}, bukan hari ini.`, 'APM_KONTROL_BUKAN_HARI_INI');
  if (sk.jnsKontrol && String(sk.jnsKontrol) !== '2') throw keLoket('Dokumen ini adalah SPRI (rawat inap), bukan surat kontrol rawat jalan.');
  const pr = sk.sep?.provPerujuk ?? {};
  const noKartu = String(sk.sep?.peserta?.noKartu ?? '');
  if (!/^\d{13}$/.test(noKartu)) throw keLoket('Data peserta pada surat kontrol tidak lengkap.');
  return {
    jenis: 'KONTROL',
    nomor: String(sk.noSuratKontrol),
    noKartu,
    poli: String(sk.poliTujuan ?? '').toUpperCase(),
    poliNama: sk.namaPoliTujuan ?? null,
    diagAwal: kodeDiagnosa(sk.sep?.diagnosa),
    kodeDokter: sk.kodeDokter ? String(sk.kodeDokter) : null,
    caraMasuk: 'KONTROL',
    rujukan: { asalRujukan: String(pr.asalRujukan ?? '1') === '2' ? '2' : '1', tglRujukan: String(pr.tglRujukan ?? '').slice(0, 10), noRujukan: String(pr.noRujukan ?? ''), ppkRujukan: String(pr.kdProviderPerujuk ?? '') },
    perujuk: pr.nmProviderPerujuk ?? null,
    tanggal: tgl,
  };
}

/** No. kartu → surat kontrol hari ini (diterbitkan SIMRS) atau rujukan aktif; >1 rujukan → pilihan. */
async function referensiKartu(noka, penggunaId) {
  const hari = formatDate();
  const sk = await queryOne(
    "SELECT nomor FROM bpjs_dokumen WHERE jenis = 'SURAT_KONTROL' AND status <> 'DIHAPUS' AND no_kartu = ? AND tanggal = ? ORDER BY id DESC LIMIT 1",
    [noka, hari],
  );
  if (sk) return { ref: await referensiKontrol(sk.nomor, penggunaId) };
  const semua = [];
  for (const [asal, path] of [['1', `/Rujukan/List/Peserta/${seg(noka)}`], ['2', `/Rujukan/RS/List/Peserta/${seg(noka)}`]]) {
    try {
      const { response } = await vclaim('GET', path, undefined, penggunaId);
      const list = Array.isArray(response?.rujukan) ? response.rujukan : response?.rujukan ? [response.rujukan] : [];
      for (const r of list) semua.push({ asal, r });
    } catch (err) {
      if (err?.status !== 422) throw err;
    }
  }
  const aktif = semua.filter(({ r }) => rujukanBerlaku(r.tglKunjungan, hari) && (!r.pelayanan?.kode || String(r.pelayanan.kode) === '2'));
  if (!aktif.length) throw keLoket('Tidak ditemukan rujukan aktif untuk nomor kartu ini.', 'APM_REFERENSI_TIDAK_ADA');
  if (aktif.length > 1) {
    return {
      pilihan: aktif.slice(0, 10).map(({ r }) => ({ nomor: String(r.noKunjungan), poli: r.poliRujukan?.nama ?? r.poliRujukan?.kode ?? '-', perujuk: r.provPerujuk?.nama ?? '-', tanggal: String(r.tglKunjungan).slice(0, 10) })),
    };
  }
  return { ref: await referensiRujukan(String(aktif[0].r.noKunjungan), penggunaId) };
}

/**
 * Langkah 1. @returns {Promise<object>} data minimal untuk layar anjungan + token sesi
 */
export async function cek(perangkat, { jenis, nomor }, ip) {
  if (!perangkat.fitur_sep) throw new AppError(403, 'APM_FITUR_NONAKTIF', 'Layanan SEP mandiri tidak diaktifkan di perangkat ini.');
  const cfg = await loadConfig('BPJS_VCLAIM'); // 503 INTEGRASI_NONAKTIF bila bridging belum aktif
  if (!cfg.kodePpk) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Kode PPK RS belum diisi di Konsol Sistem → Integrasi BPJS VClaim.');
  const hari = formatDate();

  // KARTU boleh berisi NIK (16 digit): peserta JKN cukup menunjukkan KTP → No. kartu diambil dari VClaim Peserta/nik.
  let noKartuMasuk = nomor;
  if (jenis === 'KARTU' && /^\d{16}$/.test(nomor)) {
    await batasKartu(nomor);
    let resp;
    try {
      ({ response: resp } = await vclaim('GET', `/Peserta/nik/${seg(nomor)}/tglSEP/${seg(hari)}`, undefined, null));
    } catch (err) {
      if (err?.status === 422) throw keLoket('NIK tidak ditemukan sebagai peserta JKN.', 'APM_PESERTA_TIDAK_ADA');
      throw err;
    }
    noKartuMasuk = String(resp?.peserta?.noKartu ?? '');
    if (!/^\d{13}$/.test(noKartuMasuk)) throw keLoket('NIK tidak ditemukan sebagai peserta JKN.', 'APM_PESERTA_TIDAK_ADA');
  }

  // Pembatas per No. kartu (mencegah tebak-tebakan nomor kartu orang lain dari satu anjungan).
  if (jenis === 'KARTU') await batasKartu(noKartuMasuk);

  let ref;
  if (jenis === 'RUJUKAN') ref = await referensiRujukan(nomor, null);
  else if (jenis === 'KONTROL') ref = await referensiKontrol(nomor, null);
  else {
    const r = await referensiKartu(noKartuMasuk, null);
    if (r.pilihan) return { pilihan_rujukan: r.pilihan };
    ref = r.ref;
  }
  if (!/^\d{13}$/.test(ref.noKartu)) throw keLoket('Data peserta pada rujukan tidak lengkap.');
  if (jenis !== 'KARTU') await batasKartu(ref.noKartu);

  // Kepesertaan JKN.
  const { response: pr } = await vclaim('GET', `/Peserta/nokartu/${seg(ref.noKartu)}/tglSEP/${seg(hari)}`, undefined, null);
  const peserta = pr?.peserta;
  if (!peserta) throw keLoket('Data peserta tidak ditemukan di BPJS.');
  if (String(peserta.statusPeserta?.kode) !== '0') throw keLoket(`Status kepesertaan JKN: ${peserta.statusPeserta?.keterangan ?? 'tidak aktif'}.`, 'APM_PESERTA_TIDAK_AKTIF');
  const hakKelas = /^[123]$/.test(String(peserta.hakKelas?.kode ?? '')) ? String(peserta.hakKelas.kode) : null;

  // Pasien lokal (No. RM) — pasien baru / data ganda diselesaikan di loket.
  // Dicari dengan No. kartu; bila No. kartu belum tercatat di rekam medis, dengan NIK peserta (No. kartu masih kosong).
  const nikPeserta = /^\d{16}$/.test(String(peserta.nik ?? '')) ? String(peserta.nik) : null;
  const pasien = await query(
    `SELECT id, no_rm, nama, no_hp, tanggal_lahir, is_meninggal FROM pasien
      WHERE (no_bpjs = ? OR (? IS NOT NULL AND nik = ? AND (no_bpjs IS NULL OR no_bpjs = '')))
        AND deleted_at IS NULL AND digabung_ke_id IS NULL LIMIT 2`,
    [ref.noKartu, nikPeserta, nikPeserta],
  );
  if (!pasien.length) throw keLoket('Data rekam medis Anda belum terdaftar di rumah sakit ini.', 'APM_PASIEN_BARU');
  if (pasien.length > 1) throw keLoket('Nomor kartu tercatat pada lebih dari satu rekam medis.');
  const p = pasien[0];
  if (p.is_meninggal) throw keLoket('Data pasien perlu diverifikasi petugas.');
  const noTelp = PL.telpBpjs(p.no_hp) || PL.telpBpjs(peserta.mr?.noTelepon);
  if (!/^[0-9+]{6,15}$/.test(noTelp)) throw keLoket('Nomor telepon Anda belum tercatat.', 'APM_DATA_KURANG');
  if (!ref.diagAwal) throw keLoket('Diagnosis pada rujukan tidak tersedia.', 'APM_DATA_KURANG');

  // Poli tujuan & dokter praktik hari ini (dengan kode DPJP BPJS, kuota tersisa, sesi belum tutup).
  const units = await query("SELECT id, nama FROM unit WHERE kode_bpjs = ? AND jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL", [ref.poli]);
  if (!units.length) throw keLoket(`Poli tujuan (${ref.poliNama ?? ref.poli}) belum dapat dilayani anjungan.`);
  const unitIds = units.map((u) => Number(u.id));
  const dup = await queryOne(
    `SELECT k.no_registrasi, u.nama FROM kunjungan k JOIN unit u ON u.id = k.unit_id WHERE k.pasien_id = ? AND k.jenis = 'RJ' AND k.unit_id IN (?)
        AND k.waktu_daftar >= ? AND k.status <> 'BATAL' LIMIT 1`,
    [p.id, unitIds, `${hari} 00:00:00`],
  );
  if (dup) throw new AppError(409, 'APM_SUDAH_TERDAFTAR', `Anda sudah terdaftar hari ini di ${dup.nama}. Silakan menunggu panggilan atau tanyakan ke loket.`);

  const jadwal = (await layananHariIni()).filter((u) => unitIds.includes(Number(u.unit_id)));
  const kodeBpjs = new Map(
    (await query("SELECT id, kode_bpjs FROM nakes WHERE id IN (?) AND kode_bpjs IS NOT NULL AND kode_bpjs <> ''", [[0, ...jadwal.flatMap((u) => u.dokter.map((d) => d.nakes_id))]])).map((n) => [Number(n.id), String(n.kode_bpjs)]),
  );
  const dokter = [];
  const sudah = new Set();
  for (const u of jadwal) {
    for (const d of u.dokter) {
      const key = `${u.unit_id}:${d.nakes_id}`;
      if (sudah.has(key) || !kodeBpjs.has(Number(d.nakes_id)) || d.sisa <= 0 || d.sudah_tutup) continue;
      sudah.add(key);
      dokter.push({ unit_id: Number(u.unit_id), unit_nama: u.unit_nama, nakes_id: Number(d.nakes_id), nama: d.nama, jam: `${d.jam_mulai}–${d.jam_selesai}`, sisa: d.sisa, sesuai_surat: Boolean(ref.kodeDokter && kodeBpjs.get(Number(d.nakes_id)) === ref.kodeDokter) });
    }
  }
  if (!dokter.length) throw keLoket(`Tidak ada jadwal dokter ${ref.poliNama ?? 'poli tujuan'} yang masih tersedia hari ini.`, 'APM_JADWAL_PENUH');
  dokter.sort((a, b) => Number(b.sesuai_surat) - Number(a.sesuai_surat));

  // Status biometrik awal (wajib VALID di anjungan).
  const bio = await BIO.statusVclaim(ref.noKartu, hari, null);
  const umur = p.tanggal_lahir ? hitungUmur(String(p.tanggal_lahir).slice(0, 10)).tahun : null;
  const pg = await BIO.getPengaturan();
  if (umur != null && umur < Number(pg.umur_min ?? 17) && bio.status !== 'VALID') {
    throw keLoket('Peserta di bawah usia wajib validasi biometrik dilayani di loket.');
  }

  const token = buatToken('ses');
  await query(
    `INSERT INTO apm_sesi_sep (token_hash, perangkat_id, jenis_referensi, nomor_referensi, no_kartu, pasien_id, data, status, status_biometrik, ip, kedaluwarsa_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
    [sha(token), perangkat.id, ref.jenis, ref.nomor.slice(0, 40), ref.noKartu, p.id,
      JSON.stringify({ ref, hakKelas, noTelp, unitIds, dokter: dokter.map((d) => ({ unit_id: d.unit_id, nakes_id: d.nakes_id })), jenisAwal: jenis, nomorAwal: nomor }),
      bio.status === 'VALID' ? 'BIOMETRIK_OK' : 'DICEK', bio.status, String(ip ?? '').slice(0, 45), SESI_MENIT],
  );
  return {
    sesi: token,
    kedaluwarsa_menit: SESI_MENIT,
    peserta: { nama: samarNama(peserta.nama ?? p.nama), no_kartu: samarKartu(ref.noKartu), hak_kelas: peserta.hakKelas?.keterangan ?? null },
    referensi: { jenis: ref.jenis, nomor: ref.nomor, perujuk: ref.perujuk, tanggal: ref.tanggal, poli: ref.poliNama ?? units[0].nama },
    dokter,
    biometrik: { status: bio.status, valid: bio.status === 'VALID' },
  };
}

async function batasKartu(noKartu) {
  const r = await queryOne('SELECT COUNT(*) AS n FROM apm_sesi_sep WHERE no_kartu = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 15 MINUTE)', [noKartu]);
  if (Number(r.n) >= BATAS_PER_KARTU) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak percobaan untuk nomor ini. Silakan ke loket pendaftaran.');
}

// =============================================================================
// LANGKAH 2 & 3
// =============================================================================
async function ambilSesi(perangkat, token, conn) {
  if (!/^ses_[A-Za-z0-9_-]{40,60}$/.test(String(token ?? ''))) throw ValidationError({ sesi: 'Sesi tidak valid' });
  const s = await queryOne(`SELECT *, kedaluwarsa_at < NOW() AS lewat FROM apm_sesi_sep WHERE token_hash = ?${conn ? ' FOR UPDATE' : ''}`, [sha(token)], conn);
  if (!s || Number(s.perangkat_id) !== Number(perangkat.id)) throw NotFound('Sesi anjungan');
  if (s.status === 'SELESAI') throw Conflict('SEP untuk sesi ini sudah diterbitkan.');
  if (s.status === 'GAGAL') throw Conflict('Sesi ini sudah berakhir. Silakan mulai lagi.');
  if (Number(s.lewat)) throw new AppError(410, 'APM_SESI_KEDALUWARSA', 'Waktu sesi habis. Silakan mulai lagi.');
  return { ...s, data: typeof s.data === 'string' ? JSON.parse(s.data) : s.data };
}

export async function cekBiometrik(perangkat, token) {
  const s = await ambilSesi(perangkat, token);
  const bio = await BIO.statusVclaim(s.no_kartu, formatDate(), null);
  await query('UPDATE apm_sesi_sep SET status_biometrik = ?, status = ? WHERE id = ?', [bio.status, bio.status === 'VALID' ? 'BIOMETRIK_OK' : 'DICEK', s.id]);
  return {
    status: bio.status,
    valid: bio.status === 'VALID',
    pesan: bio.status === 'VALID' ? 'Validasi biometrik berhasil.' : bio.status === 'BELUM' ? 'Anda belum melakukan validasi sidik jari / pengenalan wajah (FRISTA) hari ini.' : 'Status biometrik tidak dapat diperiksa saat ini.',
  };
}

async function gagalSesi(id, pesan) {
  await query("UPDATE apm_sesi_sep SET status = 'GAGAL', pesan = ? WHERE id = ?", [String(pesan).slice(0, 255), id]).catch(() => {});
}

/**
 * Langkah 3. @returns {Promise<{ antrean:object, sep:object, no_registrasi:string }>}
 */
export async function terbitkan(perangkat, { sesi: token, unit_id: unitId, nakes_id: nakesId }, reqInfo = {}) {
  const s0 = await ambilSesi(perangkat, token);
  return sekaliJalan(`apm:sesi:${s0.id}`, async () => {
    const s = await ambilSesi(perangkat, token);
    const d = s.data;
    if (!d.dokter.some((x) => Number(x.unit_id) === Number(unitId) && Number(x.nakes_id) === Number(nakesId))) throw ValidationError({ nakes_id: 'Pilih dokter dari daftar yang tersedia' });
    const user = penggunaApm(perangkat);
    const hari = formatDate();
    const cfg = await loadConfig('BPJS_VCLAIM');

    // Biometrik WAJIB VALID di anjungan (dicek ulang saat terbit).
    const bio = await BIO.statusVclaim(s.no_kartu, hari, null);
    await query('UPDATE apm_sesi_sep SET status_biometrik = ? WHERE id = ?', [bio.status, s.id]);
    if (bio.status !== 'VALID') throw new AppError(409, 'BIOMETRIK_BELUM', 'Validasi biometrik (sidik jari / FRISTA) belum berhasil. Lakukan validasi di alat yang tersedia, lalu coba lagi.');

    const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
    if (!pj) throw keLoket('Penjamin BPJS belum diatur.');

    // a) Tiket antrean poli dari anjungan (kuota dokter dicek di buatAntrean).
    let antrean;
    try {
      antrean = await transaction((conn) => buatAntrean(conn, { jenis: 'POLI', unitId: Number(unitId), nakesId: Number(nakesId), sumber: 'APM', pasienId: s.pasien_id }));
    } catch (err) {
      await gagalSesi(s.id, err.message);
      throw err;
    }

    // b) Pendaftaran rawat jalan BPJS.
    let k;
    try {
      k = await kunjunganService.daftar(
        {
          pasien_id: s.pasien_id, jenis: 'RJ', unit_id: Number(unitId), dokter_id: Number(nakesId), penjamin_id: pj.id, cara_masuk: d.ref.caraMasuk,
          no_rujukan: d.ref.nomor, no_kartu: s.no_kartu, antrean_id: antrean.id, is_prioritas: false, abaikan_kuota: true,
          perujuk: d.ref.perujuk ? String(d.ref.perujuk).slice(0, 150) : null, catatan: `SEP mandiri anjungan ${perangkat.kode}`,
        },
        user,
      );
    } catch (err) {
      await query("UPDATE antrean SET status = 'BATAL' WHERE id = ? AND kunjungan_id IS NULL", [antrean.id]).catch(() => {});
      broadcast(await getAntrean(antrean.id).catch(() => antrean));
      await gagalSesi(s.id, err.message);
      throw err;
    }

    // c) SEP (gerbang biometrik modul sep-biometrik dijalankan & dicatat; kunjungan dibatalkan bila gagal).
    let response;
    let logBio = null;
    let body;
    try {
      const kb = await kunjunganUntukBpjs(k.id);
      const draft = PL.sepDraftDariKunjungan(d.hakKelas ? { ...kb, kelas_hak_bpjs: d.hakKelas } : kb, {
        kodePpk: cfg.kodePpk,
        tanggal: hari,
        suratKontrol: d.ref.jenis === 'KONTROL' ? { nomor: d.ref.nomor, kodeDokter: d.ref.kodeDokter } : null,
        diagAwal: d.ref.diagAwal,
      });
      draft.rujukan = { ...d.ref.rujukan };
      draft.noTelp = draft.noTelp || d.noTelp;
      draft.catatan = 'SEP mandiri anjungan';
      if (!draft.poli.tujuan || !draft.dpjpLayan || !draft.noMR) throw keLoket('Data poli / dokter / rekam medis untuk SEP belum lengkap.');
      body = PL.sepInsertBody(draft, user);
      ({ response } = await sekaliJalan(`sep:k${k.id}`, async () => {
        logBio = await BIO.gerbang({ kunjunganId: k.id, noKartu: s.no_kartu, tglSep: hari, jnsPelayanan: '2', poliTujuan: draft.poli.tujuan, pengecualian: null }, user);
        return vclaim('POST', '/SEP/2.0/insert', body, null);
      }));
      if (!response?.sep?.noSep) throw new AppError(502, 'BPJS_BAD_RESPONSE', 'BPJS tidak mengembalikan nomor SEP');
    } catch (err) {
      await kunjunganService.batal(k.id, `SEP anjungan gagal: ${String(err.message).slice(0, 200)}`).catch((e) => console.error('[apm] batal kunjungan gagal:', e.message));
      await gagalSesi(s.id, err.message);
      throw err instanceof AppError && err.code !== 'APM_KE_LOKET'
        ? new AppError(err.status, err.code, `SEP gagal diterbitkan (${err.message}). Silakan ke loket pendaftaran.`, err.details)
        : err;
    }

    const noSep = response.sep.noSep;
    let dok = null;
    try {
      dok = await transaction(async (conn) => {
        await query('UPDATE kunjungan SET no_sep = ?, no_kartu = ? WHERE id = ?', [noSep, s.no_kartu, k.id], conn);
        await query("UPDATE apm_sesi_sep SET status = 'SELESAI', unit_id = ?, dokter_id = ?, kunjungan_id = ?, antrean_id = ?, no_sep = ?, pesan = NULL WHERE id = ?", [unitId, nakesId, k.id, antrean.id, noSep, s.id], conn);
        return simpanDokumen({ jenis: 'SEP', nomor: noSep, kunjunganId: k.id, pasienId: s.pasien_id, noKartu: s.no_kartu, tanggal: hari, payload: body.request.t_sep, respons: response, userId: null }, conn);
      });
    } catch (err) {
      // SEP SUDAH terbit di BPJS — jangan dibatalkan; catat agar petugas melengkapi.
      console.error('[apm] SEP terbit tetapi gagal disimpan lokal:', err.message);
      await query("UPDATE apm_sesi_sep SET status = 'SELESAI', kunjungan_id = ?, antrean_id = ?, no_sep = ?, pesan = ? WHERE id = ?", [k.id, antrean.id, noSep, 'SEP terbit tetapi gagal disimpan ke kunjungan — lengkapi di loket', s.id]).catch(() => {});
    }
    await BIO.catatNoSep(logBio?.logId, noSep).catch(() => {});
    await audit({ user: null, ip: reqInfo.ip ?? null, id: reqInfo.id ?? null }, { aksi: 'CREATE', entitas: 'sep', entitasId: noSep, data: { sumber: 'APM', perangkat: perangkat.kode, kunjungan_id: k.id, biometrik: logBio?.keputusan ?? null, tersimpan_lokal: Boolean(dok) } });

    const a = await getAntrean(antrean.id);
    const menunggu = await queryOne(
      "SELECT COUNT(*) AS n FROM antrean x WHERE x.tanggal = ? AND x.jenis = 'POLI' AND x.unit_id <=> ? AND x.status = 'MENUNGGU' AND x.nomor < ?",
      [a.tanggal, a.unit_id, a.nomor],
    );
    const sep = response.sep;
    return {
      no_registrasi: k.no_registrasi,
      antrean: { kode: a.kode, tujuan: a.unit_nama, dokter_nama: a.dokter_nama, created_at: a.created_at, menunggu_sebelum: Number(menunggu.n), is_prioritas: Boolean(a.is_prioritas) },
      sep: {
        noSep,
        tglSep: sep.tglSep ?? hari,
        jnsPelayanan: sep.jnsPelayanan ?? 'Rawat Jalan',
        poli: sep.poli ?? a.unit_nama,
        diagnosa: sep.diagnosa ?? d.ref.diagAwal,
        kelasRawat: sep.kelasRawat ?? null,
        catatan: sep.catatan ?? null,
        dpjp: sep.dpjp?.nmDPJP ?? a.dokter_nama,
        noRujukan: body.request.t_sep.rujukan?.noRujukan || null,
        perujuk: d.ref.perujuk,
        peserta: {
          noKartu: sep.peserta?.noKartu ?? s.no_kartu,
          nama: sep.peserta?.nama ?? null,
          noMr: sep.peserta?.noMr ?? null,
          tglLahir: sep.peserta?.tglLahir ?? null,
          kelamin: sep.peserta?.kelamin ?? null,
          jnsPeserta: sep.peserta?.jnsPeserta ?? null,
          hakKelas: sep.peserta?.hakKelas ?? null,
        },
      },
      peringatan: dok ? null : 'SEP sudah terbit tetapi belum tersimpan di sistem RS — tunjukkan lembar ini ke loket.',
    };
  }, 'Permintaan sedang diproses, tunggu sebentar');
}

// =============================================================================
// PETUGAS — perangkat & log
// =============================================================================
export async function daftarPerangkat() {
  const rows = await query(
    `SELECT p.id, p.kode, p.nama, p.lokasi, p.token_awal, p.fitur_sep, p.aktif, p.terakhir_aktif_at, p.terakhir_ip, p.token_diganti_at, p.created_at,
            (SELECT COUNT(*) FROM apm_sesi_sep s WHERE s.perangkat_id = p.id AND s.status = 'SELESAI' AND s.created_at >= CURDATE()) AS sep_hari_ini
       FROM apm_perangkat p ORDER BY p.kode`,
  );
  return rows.map((r) => ({ ...r, fitur_sep: Boolean(r.fitur_sep), aktif: Boolean(r.aktif), sep_hari_ini: Number(r.sep_hari_ini) }));
}

export async function buatPerangkat({ kode, nama, lokasi, fitur_sep: fitur }, userId) {
  const ada = await queryOne('SELECT id FROM apm_perangkat WHERE kode = ?', [kode]);
  if (ada) throw ValidationError({ kode: 'Kode perangkat sudah dipakai' });
  const token = buatToken('apm');
  const r = await query('INSERT INTO apm_perangkat (kode, nama, lokasi, token_hash, token_awal, fitur_sep, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [kode, nama, lokasi ?? null, sha(token), token.slice(0, 10), fitur ? 1 : 0, userId]);
  return { id: r.insertId, token };
}

export async function ubahPerangkat(id, patch) {
  const p = await queryOne('SELECT id FROM apm_perangkat WHERE id = ?', [id]);
  if (!p) throw NotFound('Perangkat anjungan');
  const sets = [];
  const params = [];
  for (const k of ['nama', 'lokasi', 'fitur_sep', 'aktif']) {
    if (patch[k] === undefined) continue;
    sets.push(`${k} = ?`);
    params.push(typeof patch[k] === 'boolean' ? (patch[k] ? 1 : 0) : patch[k]);
  }
  if (sets.length) await query(`UPDATE apm_perangkat SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  return (await daftarPerangkat()).find((x) => x.id === id);
}

export async function gantiToken(id) {
  const p = await queryOne('SELECT id FROM apm_perangkat WHERE id = ?', [id]);
  if (!p) throw NotFound('Perangkat anjungan');
  const token = buatToken('apm');
  await query('UPDATE apm_perangkat SET token_hash = ?, token_awal = ?, token_diganti_at = NOW() WHERE id = ?', [sha(token), token.slice(0, 10), id]);
  return { id, token };
}

export async function daftarSesi({ dari, sampai, status, page, limit }) {
  const where = ['s.created_at >= ?', 's.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [dari, sampai];
  if (status) {
    where.push('s.status = ?');
    params.push(status);
  }
  const w = where.join(' AND ');
  const [rows, total, ringkas] = await Promise.all([
    query(
      `SELECT s.id, s.created_at, s.jenis_referensi, s.nomor_referensi, s.no_kartu, s.status, s.status_biometrik, s.no_sep, s.pesan,
              pr.kode AS perangkat_kode, pr.nama AS perangkat_nama, u.nama AS unit_nama, k.no_registrasi, a.kode AS antrean_kode
         FROM apm_sesi_sep s JOIN apm_perangkat pr ON pr.id = s.perangkat_id LEFT JOIN unit u ON u.id = s.unit_id
         LEFT JOIN kunjungan k ON k.id = s.kunjungan_id LEFT JOIN antrean a ON a.id = s.antrean_id
        WHERE ${w} ORDER BY s.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM apm_sesi_sep s WHERE ${w}`, params),
    queryOne(`SELECT COUNT(*) AS total, SUM(s.status = 'SELESAI') AS selesai, SUM(s.status = 'GAGAL') AS gagal FROM apm_sesi_sep s WHERE ${w}`, params),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, no_kartu: samarKartu(r.no_kartu) })),
    total: Number(total.n),
    ringkas: { total: Number(ringkas.total) || 0, selesai: Number(ringkas.selesai) || 0, gagal: Number(ringkas.gagal) || 0 },
  };
}
