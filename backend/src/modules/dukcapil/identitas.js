/**
 * NORMALISASI DATA IDENTITAS (KTP-el dari agen pembaca & QR IKD) → isian form pasien.
 *
 * Fungsi MURNI (diuji di tests/dukcapil-g2.test.js) + dua pencarian ke database
 * (kode kelurahan dari nama wilayah, kode referensi agama/pekerjaan/status kawin).
 *
 * Nama field sumber berbeda-beda antarpenyedia (mis. NAMA_LGKP, nama_lengkap, "Nama") → kunci
 * dinormalisasi (huruf kecil, hanya a–z0–9) lalu dicocokkan dengan daftar alias di bawah.
 * Hasil SELALU melewati validasi yang sama dengan form pasien (struktur NIK, tanggal lahir, RT/RW);
 * nilai yang tidak dikenali tidak diisikan & dilaporkan sebagai peringatan — petugas tetap memeriksa
 * sebelum menyimpan.
 *
 * ASUMSI QR IKD (format tidak terdokumentasi publik — lihat konfigurasi.js):
 *   - JSON (objek datar, atau bersarang di "data"/"content"/"penduduk") dengan nama field seperti KTP-el;
 *   - teks pasangan kunci-nilai per baris / dipisah ";" atau "|" dengan ":" atau "=";
 *   - selain itu (mis. token/JWT/base64 terenkripsi) dianggap TOKEN yang hanya bisa dibuka layanan
 *     verifikasi Dukcapil (mode LAYANAN).
 */
import crypto from 'node:crypto';
import { query } from '../../db/pool.js';
import { parseNik, normalRtRw } from '../../core/standar/index.js';
import { formatDate } from '../../utils/date.js';

const kunci = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Alias nama field sumber → nama kanonik. */
const ALIAS = {
  nik: ['nik', 'nomorindukkependudukan', 'nomornik', 'idnumber'],
  nama: ['nama', 'namalgkp', 'namalengkap', 'name', 'fullname'],
  tempat_lahir: ['tempatlahir', 'tmptlhr', 'tmplhr', 'tempatlhr', 'placeofbirth'],
  tanggal_lahir: ['tanggallahir', 'tgllhr', 'tgllahir', 'tanggallhr', 'dateofbirth', 'dob'],
  jenis_kelamin: ['jeniskelamin', 'jenisklmin', 'jk', 'kelamin', 'gender', 'sex'],
  golongan_darah: ['golongandarah', 'goldarah', 'goldrh', 'golda', 'bloodtype'],
  alamat: ['alamat', 'address', 'jalan'],
  rt: ['rt', 'nort'],
  rw: ['rw', 'norw'],
  kelurahan: ['kelurahan', 'keldesa', 'kelurahandesa', 'desa', 'namakel', 'kelname', 'kel'],
  kecamatan: ['kecamatan', 'namakec', 'kecname', 'kec'],
  kabupaten: ['kabupaten', 'kabkota', 'kabupatenkota', 'kota', 'namakab', 'kabname', 'kab'],
  provinsi: ['provinsi', 'namaprop', 'namaprov', 'prov', 'propinsi', 'propname', 'provname', 'namaprovinsi'],
  agama: ['agama', 'religion'],
  status_kawin: ['statusperkawinan', 'statuskawin', 'statkwn', 'perkawinan', 'maritalstatus'],
  pekerjaan: ['pekerjaan', 'jenispkrjn', 'occupation'],
  kewarganegaraan: ['kewarganegaraan', 'kwn', 'nationality'],
};
const PETA_ALIAS = new Map(Object.entries(ALIAS).flatMap(([kanon, al]) => al.map((a) => [a, kanon])));

const teks = (v, maks) => {
  if (v == null || typeof v === 'object') return null;
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, maks) : null;
};

/** Petakan objek sumber (nama field apa pun) → objek kanonik berisi teks. */
export function kanonik(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const kanon = PETA_ALIAS.get(kunci(k));
    if (kanon && out[kanon] == null) {
      const t = teks(v, kanon === 'alamat' ? 255 : 120);
      if (t) out[kanon] = t;
    }
  }
  return out;
}

/** "31-12-1990" / "31/12/1990" / "1990-12-31" → "1990-12-31" (tanggal nyata, tidak di masa depan). */
export function tanggalIso(s) {
  const t = String(s ?? '').trim();
  let y;
  let m;
  let d;
  let r = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (r) [, d, m, y] = r;
  else {
    r = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (!r) return null;
    [, y, m, d] = r;
  }
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== iso) return null;
  if (iso > formatDate() || Number(y) < 1870) return null;
  return iso;
}

export function jenisKelamin(s) {
  const t = kunci(s);
  if (['l', 'lakilaki', 'laki', 'pria', 'male', 'm'].includes(t)) return 'L';
  if (['p', 'perempuan', 'wanita', 'female', 'f'].includes(t)) return 'P';
  return null;
}

/** "A", "AB+", "O-", "B RH+" → { golongan_darah, rhesus }. "-" / "TIDAK TAHU" → null. */
export function golonganDarah(s) {
  const t = String(s ?? '').toUpperCase().replace(/\s+|RH/g, '');
  const r = /^(AB|A|B|O)([+-])?$/.exec(t);
  return r ? { golongan_darah: r[1], rhesus: r[2] ?? '?' } : null;
}

const AGAMA = [
  [/^ISLAM/, 'ISLAM'],
  [/KATOLIK|KATHOLIK/, 'KATOLIK'],
  [/KRISTEN|PROTESTAN/, 'KRISTEN_PROTESTAN'],
  [/^HINDU/, 'HINDU'],
  [/^BUD+HA|^BUDHA/, 'BUDDHA'],
  [/K[H]?ONG\s*H?U\s*CU/, 'KONGHUCU'],
  [/KEPERCAYAAN|PENGHAYAT/, 'KEPERCAYAAN_LAIN'],
];
const KAWIN = [
  [/^BELUM/, 'BELUM_KAWIN'],
  [/CERAI\s*HIDUP/, 'CERAI_HIDUP'],
  [/CERAI\s*MATI/, 'CERAI_MATI'],
  [/^KAWIN/, 'KAWIN'],
];
const PEKERJAAN = [
  [/BELUM|TIDAK\s*BEKERJA/, 'TIDAK_BEKERJA'],
  [/PELAJAR|MAHASISWA/, 'PELAJAR_MAHASISWA'],
  [/PENSIUN/, 'PENSIUNAN'],
  [/PEGAWAI\s*NEGERI|\bPNS\b|\bASN\b/, 'PNS'],
  [/TENTARA|\bTNI\b|KEPOLISIAN|\bPOLRI\b/, 'TNI_POLRI'],
  [/\bBUMN\b|\bBUMD\b/, 'BUMN_BUMD'],
  [/KARYAWAN\s*SWASTA|PEGAWAI\s*SWASTA/, 'PEGAWAI_SWASTA'],
  [/WIRASWASTA|PEDAGANG|WIRAUSAHA/, 'WIRASWASTA'],
  [/PETANI|PEKEBUN|PETERNAK/, 'PETANI'],
  [/NELAYAN|PERIKANAN/, 'NELAYAN'],
  [/BURUH/, 'BURUH'],
  [/MENGURUS\s*RUMAH\s*TANGGA|IBU\s*RUMAH\s*TANGGA/, 'IBU_RUMAH_TANGGA'],
  [/DOKTER|BIDAN|PERAWAT|APOTEKER|TENAGA\s*KESEHATAN/, 'TENAGA_KESEHATAN'],
];
const peta = (aturan, s) => {
  const t = String(s ?? '').toUpperCase().trim();
  if (!t) return null;
  return aturan.find(([re]) => re.test(t))?.[1] ?? null;
};

/**
 * Objek kanonik → isian form pasien (tanpa kode wilayah & tanpa cek referensi DB).
 * @returns {{ data: Record<string, any>, wilayah: { kelurahan:string|null, kecamatan:string|null, kabupaten:string|null, provinsi:string|null },
 *             galat: Record<string,string>, peringatan: string[] }}
 */
export function keFormPasien(k) {
  const data = {};
  const galat = {};
  const peringatan = [];
  if (k.nik) {
    const info = parseNik(k.nik);
    if (info.valid) data.nik = info.nik;
    else galat.nik = info.pesan;
  } else galat.nik = 'NIK tidak ada pada data yang dibaca';
  if (k.nama) data.nama = k.nama.slice(0, 150);
  if (k.tempat_lahir) data.tempat_lahir = k.tempat_lahir.slice(0, 80);
  if (k.tanggal_lahir) {
    const iso = tanggalIso(k.tanggal_lahir);
    if (iso) data.tanggal_lahir = iso;
    else peringatan.push('Tanggal lahir tidak dikenali — isi manual');
  }
  if (k.jenis_kelamin) {
    const jk = jenisKelamin(k.jenis_kelamin);
    if (jk) data.jenis_kelamin = jk;
    else peringatan.push('Jenis kelamin tidak dikenali — pilih manual');
  }
  const gd = golonganDarah(k.golongan_darah);
  if (gd) Object.assign(data, gd);
  if (k.alamat) data.alamat = k.alamat;
  for (const f of ['rt', 'rw']) {
    if (!k[f]) continue;
    const n = normalRtRw(k[f]);
    if (n) data[f] = n;
    else peringatan.push(`${f.toUpperCase()} tidak dikenali — isi manual`);
  }
  for (const [f, aturan, label] of [['agama', AGAMA, 'Agama'], ['status_kawin', KAWIN, 'Status perkawinan'], ['pekerjaan', PEKERJAAN, 'Pekerjaan']]) {
    if (!k[f]) continue;
    const kode = peta(aturan, k[f]);
    if (kode) data[f] = kode;
    else if (f === 'pekerjaan') data[f] = 'LAINNYA';
    else peringatan.push(`${label} "${k[f]}" tidak dikenali — pilih manual`);
  }
  if (k.kewarganegaraan && /^(WNA|ASING)/i.test(k.kewarganegaraan)) peringatan.push('Kartu menyatakan WNA — periksa kewarganegaraan & dokumen identitas');
  // Konsistensi NIK ↔ tanggal lahir / jenis kelamin (peringatan, bukan galat — seperti form pasien).
  if (data.nik) {
    const info = parseNik(data.nik);
    if (data.jenis_kelamin && info.jenis_kelamin && data.jenis_kelamin !== info.jenis_kelamin) peringatan.push('Jenis kelamin tidak sesuai struktur NIK');
    if (data.tanggal_lahir && info.tanggal_lahir && data.tanggal_lahir.slice(5) !== info.tanggal_lahir.slice(5)) peringatan.push('Tanggal lahir tidak sesuai struktur NIK');
  }
  return {
    data,
    wilayah: { kelurahan: k.kelurahan ?? null, kecamatan: k.kecamatan ?? null, kabupaten: k.kabupaten ?? null, provinsi: k.provinsi ?? null },
    galat,
    peringatan,
  };
}

// =============================================================================
// QR IKD
// =============================================================================
const MAKS_QR = 4096;

/**
 * Urai isi QR IKD (lihat ASUMSI di kepala berkas).
 * @returns {{ jenis:'DATA', kanonik:Record<string,string> } | { jenis:'TOKEN' } | { jenis:'TIDAK_DIKENALI', pesan:string }}
 */
export function uraiQrIkd(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { jenis: 'TIDAK_DIKENALI', pesan: 'Isi QR kosong' };
  if (s.length > MAKS_QR) return { jenis: 'TIDAK_DIKENALI', pesan: 'Isi QR terlalu panjang' };
  if (s.startsWith('{')) {
    let j;
    try {
      j = JSON.parse(s);
    } catch {
      return { jenis: 'TIDAK_DIKENALI', pesan: 'QR berisi JSON yang rusak' };
    }
    const isi = [j, j?.data, j?.content, j?.penduduk, Array.isArray(j?.content) ? j.content[0] : null].find((o) => o && typeof o === 'object' && !Array.isArray(o) && kanonik(o).nik);
    if (isi) return { jenis: 'DATA', kanonik: kanonik(isi) };
    return { jenis: 'TIDAK_DIKENALI', pesan: 'QR JSON tidak memuat NIK' };
  }
  if (/[:=]/.test(s) && /[\n;|]/.test(s)) {
    const obj = {};
    for (const bagian of s.split(/\r?\n|;|\|/)) {
      const m = /^\s*([^:=]{1,40})\s*[:=]\s*(.*)$/.exec(bagian);
      if (m) obj[m[1]] = m[2];
    }
    const k = kanonik(obj);
    if (k.nik) return { jenis: 'DATA', kanonik: k };
    return { jenis: 'TIDAK_DIKENALI', pesan: 'QR kunci-nilai tidak memuat NIK' };
  }
  // Token terenkripsi / bertanda tangan (base64, base64url, JWT, heksa) — hanya bisa dibuka layanan.
  if (/^[A-Za-z0-9+/=_.\-~]{16,}$/.test(s)) return { jenis: 'TOKEN' };
  return { jenis: 'TIDAK_DIKENALI', pesan: 'Format QR tidak dikenali sebagai IKD' };
}

// =============================================================================
// TANDA TANGAN AGEN e-KTP (protokol simrs-ektp/1, lihat ektp-agen.js)
// =============================================================================
/** JSON kanonik (kunci terurut) — sama persis dengan yang ditandatangani agen. */
export function jsonKanonik(v) {
  if (Array.isArray(v)) return `[${v.map(jsonKanonik).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${jsonKanonik(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
/** HMAC-SHA256 heksa atas "<waktu>.<verifikasi_chip>.<jsonKanonik(data)>". */
export function tandaTanganAgen(kunciAgen, { waktu, verifikasi_chip, data }) {
  return crypto.createHmac('sha256', String(kunciAgen)).update(`${waktu}.${verifikasi_chip ? 1 : 0}.${jsonKanonik(data)}`).digest('hex');
}
/** Periksa tanda tangan + kesegaran (±120 detik). @returns {string|null} pesan galat */
export function periksaTandaTangan(kunciAgen, { waktu, verifikasi_chip, data, tanda_tangan }, sekarang = Date.now()) {
  if (!tanda_tangan || !/^[a-f0-9]{64}$/i.test(tanda_tangan)) return 'Hasil baca tidak bertanda tangan agen';
  if (!Number.isFinite(waktu) || Math.abs(sekarang - waktu) > 120_000) return 'Hasil baca kedaluwarsa (lebih dari 2 menit) — baca ulang kartu';
  const harap = Buffer.from(tandaTanganAgen(kunciAgen, { waktu, verifikasi_chip, data }), 'hex');
  const dapat = Buffer.from(tanda_tangan.toLowerCase(), 'hex');
  return harap.length === dapat.length && crypto.timingSafeEqual(harap, dapat) ? null : 'Tanda tangan agen tidak cocok';
}

// =============================================================================
// PENCARIAN DATABASE: kode kelurahan & referensi
// =============================================================================
/** Nama wilayah dinormalisasi: tanpa awalan administratif, huruf besar, spasi tunggal. */
export function normWilayah(s) {
  return String(s ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(KABUPATEN|KAB|KOTA ADMINISTRASI|KOTA ADM|KOTA|PROVINSI|PROV|KECAMATAN|KEC|KELURAHAN|KEL|DESA)\s+/, '')
    .replace(/^(DAERAH KHUSUS IBUKOTA|DAERAH KHUSUS|DKI|DAERAH ISTIMEWA|DI)\s+/, '');
}

/**
 * Cari kode kelurahan (level 4) dari nama kelurahan + kecamatan (+ kabupaten untuk membedakan
 * nama kembar). Tidak diisikan bila tidak ditemukan / lebih dari satu kandidat.
 * @returns {Promise<{ kode:string|null, pesan?:string }>}
 */
export async function cariKelurahan(w, conn) {
  if (!w.kelurahan || !w.kecamatan) return { kode: null, pesan: w.kelurahan ? 'Kecamatan tidak terbaca — pilih wilayah manual' : null };
  const nama = String(w.kelurahan).replace(/\s+/g, ' ').trim().slice(0, 120);
  const rows = await query(
    `SELECT w4.kode, w3.nama AS kec, w2.nama AS kab FROM wilayah w4
       JOIN wilayah w3 ON w3.kode = w4.induk_kode JOIN wilayah w2 ON w2.kode = w3.induk_kode
      WHERE w4.level = 4 AND w4.nama = ? LIMIT 100`,
    [nama],
    conn,
  );
  let kandidat = rows.filter((r) => normWilayah(r.kec) === normWilayah(w.kecamatan));
  if (w.kabupaten && kandidat.length > 1) {
    kandidat = kandidat.filter((r) => normWilayah(r.kab) === normWilayah(w.kabupaten));
    if (kandidat.length > 1) {
      // Kab. X vs Kota X: pakai awalan asli pada kartu.
      const kota = /^\s*KOTA/i.test(w.kabupaten);
      kandidat = kandidat.filter((r) => /^\s*KOTA/i.test(r.kab) === kota);
    }
  }
  if (kandidat.length === 1) return { kode: kandidat[0].kode };
  return { kode: null, pesan: kandidat.length ? 'Nama kelurahan ditemukan lebih dari satu — pilih wilayah manual' : 'Kelurahan/desa tidak ditemukan di master wilayah — pilih manual' };
}

const KATEGORI_REF = { agama: 'AGAMA', status_kawin: 'STATUS_KAWIN', pekerjaan: 'PEKERJAAN' };

/** Lengkapi hasil keFormPasien: kode kelurahan & pastikan kode referensi aktif di RS ini. */
export async function lengkapiDariDb(hasil, conn) {
  const data = { ...hasil.data };
  const peringatan = [...hasil.peringatan];
  for (const [f, kategori] of Object.entries(KATEGORI_REF)) {
    if (!data[f]) continue;
    const ada = await query('SELECT 1 FROM referensi WHERE kategori = ? AND kode = ? AND aktif = 1 LIMIT 1', [kategori, data[f]], conn);
    if (!ada.length) {
      delete data[f];
      peringatan.push(`Kode ${kategori.toLowerCase().replace('_', ' ')} tidak tersedia di master referensi — pilih manual`);
    }
  }
  const kel = await cariKelurahan(hasil.wilayah, conn);
  if (kel.kode) data.kelurahan_kode = kel.kode;
  else if (kel.pesan) peringatan.push(kel.pesan);
  return { ...hasil, data, peringatan };
}
