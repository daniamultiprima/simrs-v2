/**
 * PUSTAKA BERSAMA SEEDER DATA DEMO
 *
 * Isi:
 *   - opsi baris perintah (--pasien=2, --obat=15, --paksa, ...)
 *   - koneksi database "langsung" (hanya untuk membaca, cek keamanan & tabel penanda)
 *   - tabel penanda `_demo_data`: mencatat setiap data yang dibuat seeder demo →
 *     dasar idempotensi (dijalankan dua kali tidak menggandakan data)
 *   - JAM DEMO: agar kunjungan "minggu lalu" benar-benar tercatat minggu lalu,
 *     backend dijalankan di dalam proses ini dengan jam yang bisa dimundurkan
 *     (Date di Node + SET TIMESTAMP di sesi MySQL). Semua tetap lewat API.
 *   - klien HTTP API dengan sesi per pengguna (login sebagai dokter, perawat, kasir, ...)
 */
import mysql from 'mysql2/promise';

// -----------------------------------------------------------------------------
// Opsi baris perintah
// -----------------------------------------------------------------------------
export const DEFAULT_JUMLAH = { pasien: 2, obat: 15, bmhp: 8, barang: 10, pemasok: 3 };

export function bacaOpsi(argv = process.argv.slice(2)) {
  const opsi = { ...DEFAULT_JUMLAH, paksa: false, hapus: false, bantuan: false };
  for (const arg of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!m) throw new Error(`Opsi tidak dikenal: ${arg}`);
    const [, nama, nilai] = m;
    if (nama === 'paksa') opsi.paksa = true;
    else if (nama === 'hapus') opsi.hapus = true;
    else if (nama === 'help' || nama === 'bantuan') opsi.bantuan = true;
    else {
      const kunci = nama === 'barang-umum' ? 'barang' : nama;
      if (!(kunci in DEFAULT_JUMLAH)) throw new Error(`Opsi tidak dikenal: --${nama}`);
      const n = Number(nilai);
      if (!Number.isInteger(n) || n < 0) throw new Error(`--${nama} harus bilangan bulat ≥ 0`);
      opsi[kunci] = n;
    }
  }
  return opsi;
}

// -----------------------------------------------------------------------------
// Tampilan konsol
// -----------------------------------------------------------------------------
export const log = {
  judul: (s) => console.log(`\n━━ ${s} ${'━'.repeat(Math.max(3, 66 - s.length))}`),
  ok: (s) => console.log(`  ✔ ${s}`),
  lewat: (s) => console.log(`  · ${s} (sudah ada)`),
  info: (s) => console.log(`  ℹ ${s}`),
  peringatan: (s) => console.log(`  ⚠ ${s}`),
};

export function tabel(baris, kolom) {
  const lebar = kolom.map((k) => Math.max(k.label.length, ...baris.map((b) => String(b[k.key] ?? '').length)));
  const garis = `+${lebar.map((w) => '-'.repeat(w + 2)).join('+')}+`;
  const fmt = (vals) => `| ${vals.map((v, i) => (kolom[i].kanan ? String(v).padStart(lebar[i]) : String(v).padEnd(lebar[i]))).join(' | ')} |`;
  console.log(garis);
  console.log(fmt(kolom.map((k) => k.label)));
  console.log(garis);
  for (const b of baris) console.log(fmt(kolom.map((k) => b[k.key] ?? '')));
  console.log(garis);
}

// -----------------------------------------------------------------------------
// Database langsung (baca + tabel penanda)
// -----------------------------------------------------------------------------
export async function bukaDb() {
  const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'root', DB_PASSWORD = '', DB_NAME = 'simrs_v2', DB_TIMEZONE = '+07:00' } = process.env;
  const conn = await mysql.createConnection({
    host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD, database: DB_NAME,
    charset: 'utf8mb4', dateStrings: true, decimalNumbers: true, timezone: DB_TIMEZONE,
  });
  await conn.query(`SET time_zone = '${DB_TIMEZONE}'`);
  const q = async (sql, params = []) => (await conn.query(sql, params))[0];
  const db = {
    conn,
    nama: DB_NAME,
    q,
    satu: async (sql, params) => (await q(sql, params))[0] ?? null,
    nilai: async (sql, params) => {
      const r = (await q(sql, params))[0];
      return r ? Object.values(r)[0] : null;
    },
    idDari: async (tabel, kolom, nilai) => (await q(`SELECT id FROM \`${tabel}\` WHERE \`${kolom}\` = ? ORDER BY id LIMIT 1`, [nilai]))[0]?.id ?? null,
  };
  return db;
}

/**
 * Tabel penanda data demo. Sengaja dibuat oleh seeder (bukan migrasi) agar
 * database produksi tidak pernah memiliki tabel ini.
 */
export async function siapkanPenanda(db) {
  await db.q(`CREATE TABLE IF NOT EXISTS _demo_data (
    kunci       VARCHAR(150) NOT NULL PRIMARY KEY COMMENT 'Kunci langkah seeder demo, mis. pasien:P1',
    entitas     VARCHAR(60)  NOT NULL COMMENT 'Nama tabel / jenis data',
    entitas_id  BIGINT UNSIGNED NULL,
    data        JSON NULL,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Penanda data DEMO (npm run db:demo)'`);
}

/**
 * Jalankan satu langkah hanya sekali. Hasil (id + data) disimpan di _demo_data.
 * fn() mengembalikan { id, ...data } atau angka id.
 */
export function buatLangkah(db) {
  return async function langkah(kunci, entitas, fn) {
    const ada = await db.satu('SELECT entitas_id, data FROM _demo_data WHERE kunci = ?', [kunci]);
    if (ada) {
      const data = typeof ada.data === 'string' ? JSON.parse(ada.data) : ada.data;
      return { ...(data ?? {}), id: ada.entitas_id, baru: false };
    }
    const hasil = await fn();
    const obj = typeof hasil === 'object' && hasil !== null ? hasil : { id: hasil };
    await db.q('INSERT INTO _demo_data (kunci, entitas, entitas_id, data) VALUES (?, ?, ?, ?)', [kunci, entitas, obj.id ?? null, JSON.stringify(obj)]);
    return { ...obj, baru: true };
  };
}

// -----------------------------------------------------------------------------
// JAM DEMO (mundur ke masa lalu)
// -----------------------------------------------------------------------------
const DateAsli = Date;
export const jam = { aktif: false, offset: 0 };

/** Pasang Date palsu (harus dipanggil SEBELUM backend diimpor). */
export function pasangJamDemo() {
  class DateDemo extends DateAsli {
    constructor(...args) {
      if (args.length === 0) super(DateAsli.now() + jam.offset);
      else super(...args);
    }
    static now() {
      return DateAsli.now() + jam.offset;
    }
  }
  globalThis.Date = DateDemo;
  jam.aktif = true;
}

/** Waktu nyata (bukan jam demo). */
export const sekarangNyata = () => new DateAsli(DateAsli.now());

/**
 * Setel jam demo ke waktu tertentu & kembalikan objek Date-nya.
 * Tanpa jam demo (mode API_URL eksternal) → waktu nyata dipakai apa adanya.
 */
export async function setJam(target) {
  if (!jam.aktif) return new DateAsli(DateAsli.now());
  jam.offset = target === null ? 0 : target.getTime() - DateAsli.now();
  await new Promise((r) => setTimeout(r, 25)); // beri waktu listener event sebelumnya selesai
  return new Date();
}

/** Tanggal lokal "n hari lalu" pukul hh:mm. */
export function hariLalu(n, hhmm = '08:00') {
  const d = sekarangNyata();
  d.setDate(d.getDate() - n);
  const [h, m] = hhmm.split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d;
}

/** Mundur ke hari kerja (Senin–Jumat) terdekat sebelum/sama dengan n hari lalu. */
export function hariKerjaLalu(n) {
  let k = n;
  for (;;) {
    const d = hariLalu(k);
    if (d.getDay() >= 1 && d.getDay() <= 5) return k;
    k += 1;
  }
}

/** Apakah waktu ini sudah lewat (boleh dicatat sebagai kejadian)? */
export const sudahLewat = (d, menit = 3) => d.getTime() <= DateAsli.now() - menit * 60_000;

const p2 = (n) => String(n).padStart(2, '0');
export const fmtTgl = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const fmtWaktu = (d) => `${fmtTgl(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
export const tambahHari = (tgl, n) => {
  const d = new DateAsli(`${tgl}T12:00:00`);
  d.setDate(d.getDate() + n);
  return fmtTgl(d);
};
export const tambahMenit = (d, m) => new DateAsli(d.getTime() + m * 60_000);
export const hariIniNyata = () => fmtTgl(sekarangNyata());

// -----------------------------------------------------------------------------
// Klien API
// -----------------------------------------------------------------------------
export class GagalApi extends Error {
  constructor(method, path, status, body) {
    const e = body?.error ?? {};
    super(`${method} ${path} → ${status} ${e.code ?? ''}: ${e.message ?? JSON.stringify(body).slice(0, 300)}${e.details ? `\n     detail: ${JSON.stringify(e.details)}` : ''}`);
    this.status = status;
    this.code = e.code;
    this.details = e.details;
  }
}

export class KlienApi {
  /** @param {string} baseUrl mis. http://127.0.0.1:4000 */
  constructor(baseUrl, password) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.password = password;
    this.sesi = new Map(); // username → { token, waktuLogin }
    this.resetPassword = null; // fn(username) dipasang demo.js bila login gagal
  }

  async mentah(method, path, { body, token, headers = {} } = {}) {
    const res = await fetch(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'simrs',
        'user-agent': 'simrs-demo-seeder',
        ...(token ? { cookie: `simrs_at=${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { error: { message: text.slice(0, 300) } };
    }
    return { res, json };
  }

  async login(username) {
    const coba = () => this.mentah('POST', '/auth/login', { body: { username, password: this.password } });
    let { res, json } = await coba();
    if (res.status === 401 && this.resetPassword) {
      await this.resetPassword(username);
      ({ res, json } = await coba());
    }
    if (!res.ok || !json.success) throw new GagalApi('POST', `/auth/login (${username})`, res.status, json);
    if (json.data?.perlu_2fa) throw new Error(`Akun ${username} memakai 2FA — tidak bisa dipakai seeder demo.`);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('simrs_at='));
    const token = cookie.split(';')[0].slice('simrs_at='.length);
    const s = { token, waktuLogin: Date.now(), user: json.data };
    this.sesi.set(username, s);
    return s;
  }

  async token(username) {
    const s = this.sesi.get(username);
    // Token akses berumur 15 menit (dihitung dengan jam demo) → login ulang bila jam bergeser.
    if (!s || Math.abs(Date.now() - s.waktuLogin) > 8 * 60_000) return (await this.login(username)).token;
    return s.token;
  }

  /** Klien kecil yang bertindak sebagai pengguna tertentu. */
  sebagai(username) {
    const panggil = async (method, path, body, headers) => {
      const token = await this.token(username);
      const { res, json } = await this.mentah(method, path, { body, token, headers });
      if (!res.ok || json.success === false) throw new GagalApi(method, `${path} [${username}]`, res.status, json);
      return json.data;
    };
    return {
      username,
      get: (path) => panggil('GET', path),
      post: (path, body = {}, headers) => panggil('POST', path, body, headers),
      put: (path, body = {}) => panggil('PUT', path, body),
      patch: (path, body = {}) => panggil('PATCH', path, body),
      del: (path, body) => panggil('DELETE', path, body),
      userInfo: () => this.sesi.get(username)?.user,
    };
  }
}
