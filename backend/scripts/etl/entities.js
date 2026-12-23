/**
 * PEMETAAN ENTITAS v1 → v2.
 *
 * Setiap fungsi menerima `ctx` (lihat context.js). Urutan eksekusi penting
 * karena entitas belakangan bergantung pada pemetaan entitas sebelumnya
 * (mis. kunjungan butuh pasien, unit, nakes). Urutan ada di ENTITIES (bawah).
 *
 * Kunci pemetaan (_etl_map.sumber) memakai nama tabel v1, sedangkan
 * kode_lama = kolom `code` v1 (kunci asing acak yang dipakai v1 di mana-mana),
 * kecuali disebut lain (mis. kunjungan memakai no_reg).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { bungkusMd5 } from '../../src/modules/auth/auth.service.js';
import { clean, upper, json, dateTime, date, num, norm, slug, digits, jenisKelamin, splitGelar, nowSql } from './parse.js';

const BATCH_READ = 1000;

/** Baca tabel v1 bertahap (hemat memori untuk tabel besar seperti pasien). */
async function* readAll(ctx, table, where = '1=1') {
  const exists = await ctx.v1('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [table]);
  if (!exists[0].n) {
    ctx.warn(table, '', `Tabel v1 "${table}" tidak ada — dilewati`);
    return;
  }
  let lastId = 0;
  for (;;) {
    const rows = await ctx.v1(`SELECT * FROM \`${table}\` WHERE id > ? AND (${where}) ORDER BY id LIMIT ?`, [lastId, BATCH_READ]);
    if (!rows.length) return;
    yield rows;
    lastId = rows[rows.length - 1].id;
  }
}

/** Jalankan handler untuk seluruh baris tabel v1. */
async function migrateTable(ctx, entitas, table, handler, { where, key = (r) => r.code } = {}) {
  for await (const rows of readAll(ctx, table, where)) {
    await ctx.eachRow(entitas, rows, key, handler);
  }
  ctx.stat(entitas); // pastikan entitas muncul di ringkasan walau kosong
}

/** INSERT objek → id baru. */
async function insert(ctx, table, data) {
  const cols = Object.keys(data);
  const r = await ctx.q(`INSERT INTO ${table} (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => toSql(data[c])));
  return r.insertId;
}
async function updateById(ctx, table, id, data, idCol = 'id') {
  const cols = Object.keys(data);
  if (!cols.length) return;
  await ctx.q(`UPDATE ${table} SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE \`${idCol}\` = ?`, [...cols.map((c) => toSql(data[c])), id]);
}
const toSql = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v === undefined ? null : v);

/**
 * Simpan data master: jika sudah dipetakan → (update jika --update) / lewati;
 * jika ada baris v2 dengan kode unik sama → petakan ke baris itu (tidak dobel);
 * selain itu → INSERT.
 */
async function saveMaster(ctx, { sumber, kodeLama, table, uniqueCol, uniqueVal, data, reuseExisting = true }) {
  const mapped = await ctx.lookup(sumber, kodeLama);
  if (mapped) {
    if (!ctx.update) return 'skip';
    const { [uniqueCol]: _ignored, ...rest } = data; // kode unik tidak diubah saat update
    await updateById(ctx, table, mapped, rest);
    return 'update';
  }
  if (uniqueCol && uniqueVal != null && reuseExisting) {
    const existing = await ctx.one(`SELECT id FROM ${table} WHERE \`${uniqueCol}\` = ? LIMIT 1`, [uniqueVal]);
    if (existing) {
      await ctx.setMap(sumber, kodeLama, existing.id);
      ctx.warn(sumber, kodeLama, `Dipetakan ke data v2 yang sudah ada (${uniqueCol} = ${uniqueVal})`);
      return 'skip';
    }
  }
  const id = await insert(ctx, table, data);
  await ctx.setMap(sumber, kodeLama, id);
  return 'insert';
}

/** Cari kode unik bebas: KODE, KODE-2, KODE-3, ... */
async function uniqueKode(ctx, table, col, base, max) {
  let kode = base.slice(0, max);
  for (let i = 2; await ctx.one(`SELECT 1 AS x FROM ${table} WHERE \`${col}\` = ?`, [kode]); i++) {
    const suffix = `-${i}`;
    kode = base.slice(0, max - suffix.length) + suffix;
  }
  return kode;
}

async function idByKode(ctx, table, kode) {
  return (await ctx.one(`SELECT id FROM ${table} WHERE kode = ?`, [kode]))?.id ?? null;
}

/** Unit penampung untuk data v1 yang unitnya tidak diketahui. */
async function placeholderUnit(ctx, kode, nama, jenis) {
  const id = await idByKode(ctx, 'unit', kode);
  if (id) return id;
  return insert(ctx, 'unit', { kode, nama, jenis, aktif: 0 });
}

async function getSistemSetting(ctx) {
  const row = await ctx.one("SELECT nilai FROM pengaturan WHERE kunci = 'sistem'");
  const v = row?.nilai;
  return (typeof v === 'string' ? json(v) : v) ?? {};
}

// =============================================================================
// 1. WILAYAH — dari file JSON frontend v1 (kode Kemendagri) & CSV opsional
// =============================================================================
export async function wilayah(ctx, opts) {
  const s = ctx.stat('wilayah');
  const rows = [];

  // a) Provinsi.json & Region.json milik frontend v1 (kode resmi Kemendagri)
  const dir = opts.v1FrontendDir;
  try {
    const prov = JSON.parse(await fs.readFile(path.join(dir, 'Provinsi.json'), 'utf8'));
    for (const p of prov) rows.push([String(p.id), upper(p.nama, 120), 1, null]);
    const reg = JSON.parse(await fs.readFile(path.join(dir, 'Region.json'), 'utf8'));
    for (const r of reg) rows.push([String(r.id), upper(r.name, 120), 2, String(r.province_id)]);
  } catch (err) {
    ctx.warn('wilayah', dir, `File Provinsi.json/Region.json tidak terbaca (${err.message})`);
  }

  // b) Opsional: CSV lengkap s/d kelurahan (format emsifa/api-wilayah-indonesia:
  //    provinces.csv, regencies.csv, districts.csv, villages.csv → id,parent?,name)
  if (opts.wilayahDir) {
    for (const [file, level] of [['provinces.csv', 1], ['regencies.csv', 2], ['districts.csv', 3], ['villages.csv', 4]]) {
      let text;
      try {
        text = await fs.readFile(path.join(opts.wilayahDir, file), 'utf8');
      } catch {
        ctx.warn('wilayah', file, 'File CSV tidak ditemukan — dilewati');
        continue;
      }
      for (const line of text.split(/\r?\n/)) {
        const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        if (!/^\d+$/.test(cols[0] ?? '')) continue; // lewati header/baris kosong
        const kode = cols[0];
        const nama = cols[cols.length - 1];
        const induk = level === 1 ? null : cols.length >= 3 ? cols[1] : kode.slice(0, { 2: 2, 3: 4, 4: 7 }[level]);
        rows.push([kode, upper(nama, 120), level, induk]);
      }
    }
  }

  // INSERT massal per 1000 baris (data wilayah bisa ±90 ribu baris).
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000);
    s.dibaca += chunk.length;
    const verb = ctx.update ? 'INSERT INTO' : 'INSERT IGNORE INTO';
    const tail = ctx.update ? ' ON DUPLICATE KEY UPDATE nama = VALUES(nama), level = VALUES(level), induk_kode = VALUES(induk_kode)' : '';
    const r = await ctx.q(`${verb} wilayah (kode, nama, level, induk_kode) VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(', ')}${tail}`, chunk.flat());
    s.ditambah += ctx.update ? 0 : r.affectedRows;
    s.diperbarui += ctx.update ? r.affectedRows : 0;
    s.dilewati += ctx.update ? 0 : chunk.length - r.affectedRows;
    await ctx.endBatch();
  }
  ctx.warn('wilayah', '', 'Tabel wilayah v1 (provinsi/kabupaten_kota/kecamatan/kelurahan) berisi kode buatan, bukan kode Kemendagri — tidak dimigrasi. Pakai --wilayah-dir untuk data kecamatan & kelurahan lengkap.');
}

// =============================================================================
// 2. REFERENSI — agama (tabel v1), lainnya dipetakan saat migrasi pasien
// =============================================================================
const AGAMA_RULES = [
  [/islam/, 'ISLAM'],
  [/katol|kathol/, 'KATOLIK'],
  [/kristen|protestan/, 'KRISTEN_PROTESTAN'],
  [/hindu/, 'HINDU'],
  [/budha|buddha|budhis/, 'BUDDHA'],
  [/kong ?h?u?c?h?u|khonghucu|konghuchu/, 'KONGHUCU'],
  [/kepercayaan|aliran/, 'KEPERCAYAAN_LAIN'],
];

/** Pastikan referensi (kategori, kode) ada; buat jika belum. */
async function ensureRef(ctx, kategori, kode, nama) {
  const row = await ctx.one('SELECT id FROM referensi WHERE kategori = ? AND kode = ?', [kategori, kode]);
  if (row) return row.id;
  return insert(ctx, 'referensi', { kategori, kode, nama: nama.slice(0, 150), urutan: 99 });
}

export async function referensi(ctx) {
  await migrateTable(ctx, 'referensi_agama', 'agama', async (r) => {
    if (await ctx.lookup('agama', r.code)) return 'skip';
    const n = norm(r.nama);
    const kode = AGAMA_RULES.find(([re]) => re.test(n))?.[1] ?? slug(r.nama);
    const nama = clean(r.nama, 150) ?? kode;
    await ensureRef(ctx, 'AGAMA', kode, nama.charAt(0).toUpperCase() + nama.slice(1).toLowerCase());
    await ctx.setMap('agama', r.code, kode);
    return 'insert';
  });
}

// =============================================================================
// 3. KELAS PERAWATAN
// =============================================================================
const KELAS_RULES = [
  [/^vvip/, 'VVIP'],
  [/^vip/, 'VIP'],
  [/kelas (3|iii)$/, 'KELAS3'],
  [/kelas (2|ii)$/, 'KELAS2'],
  [/kelas (1|i)$/, 'KELAS1'],
  [/kris|standar/, 'KRIS'],
  [/icu|iccu|picu|nicu|hcu|intensif/, 'ICU'],
];

export async function kelas(ctx) {
  await migrateTable(ctx, 'kelas', 'kelas_kamar', async (r) => {
    const n = norm(r.nama);
    const known = KELAS_RULES.find(([re]) => re.test(n))?.[1];
    const kode = known ?? slug(r.nama, 20);
    return saveMaster(ctx, { sumber: 'kelas_kamar', kodeLama: r.code, table: 'kelas', uniqueCol: 'kode', uniqueVal: kode, data: { kode, nama: (clean(r.nama, 60) ?? kode).toUpperCase(), urutan: 50 } });
  });
}

// =============================================================================
// 4. UNIT LAYANAN — poliklinik & ruangan rawat inap
// =============================================================================
function jenisUnit(r) {
  const n = norm(`${r.nama} ${r.tipe_poli}`);
  if (/gawat darurat|\bugd\b|\bigd\b/.test(n)) return 'IGD';
  if (/radiolog/.test(n)) return 'RADIOLOGI';
  if (/laborat|patologi/.test(n)) return 'LAB';
  if (/gizi/.test(n)) return 'GIZI';
  if (/apotik|apotek|farmasi|depo/.test(n)) return 'FARMASI';
  if (/kasir/.test(n)) return 'KASIR';
  if (/operasi|\bok\b|\bibs\b/.test(n)) return 'OK';
  if (/^non medis/.test(norm(r.jenis_layanan))) return 'LAINNYA';
  return 'POLI';
}

export async function unit(ctx) {
  await migrateTable(ctx, 'unit_poliklinik', 'poliklinik', async (r) => {
    const kode = upper(r.kode, 20) ?? `POLI${r.id}`;
    return saveMaster(ctx, {
      sumber: 'poliklinik',
      kodeLama: r.code,
      table: 'unit',
      uniqueCol: 'kode',
      uniqueVal: kode,
      data: { kode, nama: titleCase(clean(r.nama, 120) ?? kode), jenis: jenisUnit(r), aktif: norm(r.status) === 'aktif' ? 1 : 0 },
    });
  });
  await migrateTable(ctx, 'unit_ruangan', 'ruangan', async (r) => {
    const kode = `RI-${upper(r.kode, 17) ?? r.id}`;
    return saveMaster(ctx, {
      sumber: 'ruangan',
      kodeLama: r.code,
      table: 'unit',
      uniqueCol: 'kode',
      uniqueVal: kode,
      data: { kode, nama: `Ruang ${titleCase(clean(r.ruangan, 110) ?? kode)}`, jenis: 'RAWAT_INAP', aktif: 1 },
    });
  });
}

function titleCase(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/(^|[\s(/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
}

// =============================================================================
// 5. TENAGA KESEHATAN — dokter & petugas
// =============================================================================
export async function nakes(ctx) {
  const bidang = new Map((await ctx.v1('SELECT code, nama FROM bidang_keahlian').catch(() => [])).map((b) => [b.code, b.nama]));

  await migrateTable(ctx, 'nakes_dokter', 'dokter', async (r) => {
    if (await ctx.lookup('dokter', r.code)) {
      if (!ctx.update) return 'skip';
    }
    const g = splitGelar(r.nama);
    const spes = clean(bidang.get(r.bidang), 100);
    const profesi = /\bdrg\b/i.test(g.depan ?? '') ? 'DOKTER_GIGI' : /sp\.?/i.test(g.belakang ?? '') || /spesialis/i.test(spes ?? '') ? 'DOKTER_SPESIALIS' : 'DOKTER';
    const nik = digits(r.nik).length === 16 ? digits(r.nik) : null;
    const data = {
      nik,
      nama: g.nama || clean(r.nama, 150) || 'TANPA NAMA',
      gelar_depan: g.depan,
      gelar_belakang: clean(g.belakang, 60),
      profesi,
      spesialisasi: spes && !/^dokter( umum)?$/i.test(spes) ? spes : null,
      no_sip: clean(r.sip, 50),
      kode_bpjs: clean(r.kode_bpjs, 20)?.replace(/^-+|-+$/g, '') || null,
      no_hp: clean(digits(r.hp), 20),
      aktif: norm(r.status) === 'ya' && String(r.deleted) !== '1' ? 1 : 0,
    };
    const mapped = await ctx.lookup('dokter', r.code);
    if (mapped) {
      await updateById(ctx, 'nakes', mapped, data);
      return 'update';
    }
    // Kode dokter bisa bentrok dengan data v2 (mis. hasil seed) → buat kode unik.
    const kode = await uniqueKode(ctx, 'nakes', 'kode', upper(r.kode, 20) ?? `DR${r.id}`, 20);
    const id = await insert(ctx, 'nakes', { kode, ...data });
    await ctx.setMap('dokter', r.code, id);
    if (r.ttd) ctx.warn('dokter', r.code, `File tanda tangan v1 (${String(r.ttd).slice(0, 60)}…) tidak disalin — unggah ulang di master nakes`);
    return 'insert';
  });

  await migrateTable(ctx, 'nakes_petugas', 'petugas', async (r) => {
    if (await ctx.lookup('petugas', r.code)) return 'skip';
    const kode = await uniqueKode(ctx, 'nakes', 'kode', `PTG${r.id}`, 20);
    const id = await insert(ctx, 'nakes', { kode, nama: upper(r.nama, 150) ?? 'TANPA NAMA', profesi: 'LAINNYA', aktif: 1 });
    await ctx.setMap('petugas', r.code, id);
    return 'insert';
  });
}

// =============================================================================
// 6. KAMAR & TEMPAT TIDUR
// =============================================================================
export async function kamar(ctx) {
  await migrateTable(ctx, 'kamar', 'kamar', async (r) => {
    let unitId = await ctx.lookup('ruangan', r.ruang);
    if (!unitId) {
      unitId = await placeholderUnit(ctx, 'RI-MIGRASI', 'Ruang Rawat (Migrasi v1 — belum dipetakan)', 'RAWAT_INAP');
      ctx.warn('kamar', r.code, `Ruangan v1 tidak ditemukan → dimasukkan ke unit RI-MIGRASI`);
    }
    let kelasId = await ctx.lookup('kelas_kamar', r.kelas);
    if (!kelasId) {
      kelasId = await idByKode(ctx, 'kelas', 'NONKELAS');
      ctx.warn('kamar', r.code, 'Kelas kamar v1 tidak ditemukan → NONKELAS (periksa & ubah di master kamar)');
    }
    const kode = upper(r.kode, 20) ?? `KMR${r.id}`;
    return saveMaster(ctx, {
      sumber: 'kamar',
      kodeLama: r.code,
      table: 'kamar',
      uniqueCol: 'kode',
      uniqueVal: kode,
      data: { unit_id: unitId, kelas_id: kelasId, kode, nama: titleCase(clean(r.nama, 80) ?? kode), tarif_harian: Math.max(0, num(r.tarif)), is_isolasi: clean(r.kategori_covid) ? 1 : 0, aktif: norm(r.status) === 'aktif' ? 1 : 0 },
    });
  });

  await migrateTable(ctx, 'tempat_tidur', 'tempat_tidur', async (r) => {
    if (await ctx.lookup('tempat_tidur', r.code)) return 'skip';
    const kamarId = await ctx.lookup('kamar', r.kode_kamar);
    if (!kamarId) throw new Error('Kamar v1 untuk tempat tidur ini tidak ditemukan');
    const base = `TT-${upper(r.tempat_tidur, 16) ?? r.id}`;
    const existing = await ctx.one('SELECT id FROM tempat_tidur WHERE kamar_id = ? AND kode = ?', [kamarId, base]);
    if (existing) {
      await ctx.setMap('tempat_tidur', r.code, existing.id);
      return 'skip';
    }
    // Status terisi/kosong ditentukan ulang saat migrasi rawat inap aktif.
    const id = await insert(ctx, 'tempat_tidur', { kamar_id: kamarId, kode: base, status: 'KOSONG', aktif: String(r.deleted) === '1' ? 0 : 1 });
    await ctx.setMap('tempat_tidur', r.code, id);
    return 'insert';
  });
}

// =============================================================================
// 7. ICD-10
// =============================================================================
export async function icd10(ctx) {
  // Rantai kategori → group → bab untuk mengisi kolom `bab`.
  const kategori = new Map((await ctx.v1('SELECT code, nama_group FROM icd_kategori').catch(() => [])).map((k) => [k.code, k.nama_group]));
  const group = new Map((await ctx.v1('SELECT code, nama_bab FROM icd_group').catch(() => [])).map((g) => [g.code, g.nama_bab]));
  const bab = new Map((await ctx.v1('SELECT code, kode FROM icd_bab').catch(() => [])).map((b) => [b.code, b.kode]));

  await migrateTable(ctx, 'icd10', 'icd', async (r) => {
    if ((await ctx.lookup('icd', r.code)) && !ctx.update) return 'skip';
    const kode = upper(r.kode, 40)?.replace(/\s+/g, '');
    if (!kode) throw new Error('Kode ICD kosong');
    if (kode.length > 10) throw new Error(`Kode ICD "${kode}" lebih dari 10 karakter`);
    const nama = clean(r.nama, 255) ?? kode;
    const babKode = upper(bab.get(group.get(kategori.get(r.kategori))), 10);
    const exists = await ctx.one('SELECT kode FROM icd10 WHERE kode = ?', [kode]);
    if (exists) {
      if (ctx.update) await ctx.q('UPDATE icd10 SET nama = ?, bab = COALESCE(?, bab) WHERE kode = ?', [nama, babKode, kode]);
      await ctx.setMap('icd', r.code, kode);
      return ctx.update ? 'update' : 'skip';
    }
    await ctx.q('INSERT INTO icd10 (kode, nama, bab) VALUES (?, ?, ?)', [kode, nama, babKode ?? kode[0]]);
    await ctx.setMap('icd', r.code, kode);
    return 'insert';
  });
}

// =============================================================================
// 8. LAYANAN / MASTER TINDAKAN + TARIF
// =============================================================================
function kategoriLayanan(r) {
  const j = norm(r.jenis);
  const d = norm(r.deskripsi);
  if (/radiolog/.test(j)) return 'RADIOLOGI';
  if (/laborat/.test(j)) return 'LAB';
  if (/visite/.test(d)) return 'VISITE';
  if (/kamar|akomodasi/.test(j)) return 'KAMAR';
  if (/konsul/.test(d) || /konsul/.test(j)) return 'KONSULTASI';
  if (/operasi|bedah/.test(j)) return 'OPERASI';
  if (/administrasi|admin/.test(`${j} ${d}`)) return 'ADMINISTRASI';
  if (/gizi/.test(j)) return 'GIZI';
  return 'TINDAKAN';
}

export async function layanan(ctx) {
  await migrateTable(ctx, 'layanan', 'master_tindakan', async (r) => {
    const kode = upper(r.kode, 30) ?? `TIN${r.id}`;
    const res = await saveMaster(ctx, {
      sumber: 'master_tindakan',
      kodeLama: r.code,
      table: 'layanan',
      uniqueCol: 'kode',
      uniqueVal: kode,
      data: { kode, nama: clean(r.deskripsi, 200) ?? kode, kategori: kategoriLayanan(r), aktif: norm(r.status) === 'aktif' ? 1 : 0 },
    });
    const layananId = await ctx.lookup('master_tindakan', r.code);

    // Tarif: komponen v1 → jasa sarana / jasa pelayanan / bahan.
    let js = Math.max(0, num(r.tarif_jasa_prasarana));
    const jp = Math.max(0, num(r.tarif_jasa_pelayanan));
    const bhn = Math.max(0, num(r.tarif_bahan_alat));
    const total = Math.max(0, num(r.tarif_total));
    if (js + jp + bhn === 0 && total > 0) js = total;
    else if (total > 0 && Math.abs(js + jp + bhn - total) > 1) ctx.warn('master_tindakan', r.code, `Jumlah komponen tarif (${js + jp + bhn}) ≠ tarif_total v1 (${total}); dipakai jumlah komponen`);
    // Berlaku sejak 2000-01-01 agar dipakai untuk semua tanggal sampai tarif baru dibuat.
    await ctx.q(
      `INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai) VALUES (?, NULL, ?, ?, ?, '2000-01-01')
       ON DUPLICATE KEY UPDATE ${ctx.update ? 'jasa_sarana = VALUES(jasa_sarana), jasa_pelayanan = VALUES(jasa_pelayanan), bahan = VALUES(bahan)' : 'layanan_id = layanan_id'}`,
      [layananId, js, jp, bhn],
    );
    return res;
  });
}

// =============================================================================
// 9. OBAT / BARANG + STOK AWAL
// =============================================================================
function golonganObat(r) {
  const t = norm(`${r.golongan} ${r.kategori}`);
  if (/narkotik/.test(t)) return 'NARKOTIKA';
  if (/psikotropik/.test(t)) return 'PSIKOTROPIKA';
  if (/bebas terbatas/.test(t)) return 'BEBAS_TERBATAS';
  if (/keras/.test(t)) return 'KERAS';
  if (/bebas/.test(t)) return 'BEBAS';
  return 'LAINNYA';
}

function jenisBarang(r) {
  const t = norm(`${r.group_barang} ${r.jenis_pembiayaan} ${r.kode}`);
  if (/bmhp|habis pakai/.test(t)) return 'BMHP';
  if (/alkes|akhp|^ak/.test(t)) return 'ALKES';
  return 'OBAT';
}

export async function barang(ctx, opts) {
  const sistem = await getSistemSetting(ctx);
  const depo = {
    stok_ri_rj: (opts.depoRjri && (await idByKode(ctx, 'unit', opts.depoRjri))) || sistem.depo_rj_id || null,
    stok_igd: (opts.depoIgd && (await idByKode(ctx, 'unit', opts.depoIgd))) || sistem.depo_igd_id || null,
    stok_gudang: (await idByKode(ctx, 'unit', opts.gudang ?? 'GDF')) || null,
  };
  for (const [k, v] of Object.entries(depo)) if (!v) ctx.warn('daftar_barang', k, `Depo tujuan untuk kolom ${k} tidak ditemukan — stok kolom ini tidak dimigrasi`);

  await migrateTable(ctx, 'barang', 'daftar_barang', async (r) => {
    const kode = upper(r.kode, 30) ?? `BRG${r.id}`;
    const hargaBeli = Math.max(0, num(r.harga_netto) || num(r.harga_beli));
    const hargaJual = Math.max(0, num(r.harga)) || hargaBeli;
    if (hargaBeli > 0 && hargaJual < hargaBeli) ctx.warn('daftar_barang', r.code, `Harga jual v1 (${hargaJual}) < harga beli (${hargaBeli}) — periksa ${kode}`);
    const margin = hargaBeli > 0 ? Math.min(500, Math.max(0, Math.round((hargaJual / hargaBeli - 1) * 10000) / 100)) : 0;
    const satuan = clean(String(r.satuan ?? '').replace(/\s*\(.*\)\s*$/, ''), 20) ?? 'PCS';

    const res = await saveMaster(ctx, {
      sumber: 'daftar_barang',
      kodeLama: r.code,
      table: 'barang',
      uniqueCol: 'kode',
      uniqueVal: kode,
      data: {
        kode,
        nama: clean(r.nama, 200) ?? kode,
        jenis: jenisBarang(r),
        satuan,
        golongan: golonganObat(r),
        is_kronis: norm(r.obat_kronis) === 'ya' ? 1 : 0,
        harga_beli: hargaBeli,
        margin_persen: margin,
        harga_jual: hargaJual,
        stok_minimum: Math.max(0, Math.round(num(r.stok_minimum))),
        aktif: String(r.deleted) !== '1' && !/tidak/i.test(r.status ?? '') ? 1 : 0,
      },
    });

    // Stok awal hanya diisi saat barang pertama kali dimigrasi (atau --update).
    if (res === 'insert' || ctx.update) {
      const barangId = await ctx.lookup('daftar_barang', r.code);
      const expired = date(r.expired);
      for (const [kolom, unitId] of Object.entries(depo)) {
        if (!unitId) continue;
        let qty = num(r[kolom]);
        if (qty < 0) {
          ctx.warn('daftar_barang', r.code, `Stok negatif di ${kolom} (${qty}) → 0`);
          qty = 0;
        }
        if (qty === 0) continue;
        const ex = await ctx.one("SELECT id, qty FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = 'MIGRASI'", [barangId, unitId]);
        if (ex && !ctx.update) continue;
        if (ex) await ctx.q('UPDATE stok SET qty = ?, expired_at = ?, harga_beli = ? WHERE id = ?', [qty, expired, hargaBeli, ex.id]);
        else await ctx.q("INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty, harga_beli) VALUES (?, ?, 'MIGRASI', ?, ?, ?)", [barangId, unitId, expired, qty, hargaBeli]);
        await ctx.q(
          "INSERT INTO stok_mutasi (barang_id, unit_id, no_batch, jenis, qty, saldo_akhir, ref_tipe, keterangan) VALUES (?, ?, 'MIGRASI', ?, ?, ?, 'MIGRASI_V1', ?)",
          [barangId, unitId, ex ? 'PENYESUAIAN' : 'MASUK', ex ? qty - Number(ex.qty) : qty, qty, `Saldo dari v1 kolom ${kolom}`],
        );
      }
    }
    return res;
  });
}

// =============================================================================
// 10. PASIEN + KELUARGA
// =============================================================================
const STATUS_KAWIN = [
  [/belum|lajang|single/, 'BELUM_KAWIN'],
  [/cerai mati|janda mati|duda mati/, 'CERAI_MATI'],
  [/cerai|janda|duda/, 'CERAI_HIDUP'],
  [/kawin|menikah|nikah/, 'KAWIN'],
];
const PENDIDIKAN = [
  [/tidak|belum sekolah/, 'TIDAK_SEKOLAH'],
  [/^(sd|mi)\b/, 'SD'],
  [/^(smp|mts|sltp)\b/, 'SMP'],
  [/^(sma|smu|smk|ma|slta)\b/, 'SMA_SMK'],
  [/^d ?1\b|^d i$/, 'D1'],
  [/^d ?3\b|^d iii$/, 'D3'],
  [/^d ?4\b|^d iv$/, 'D4'],
  [/^s ?1\b|^s i$|sarjana/, 'S1'],
  [/^s ?2\b|^s ii$|magister/, 'S2'],
  [/^s ?3\b|^s iii$|doktor/, 'S3'],
];
const HUBUNGAN = [
  [/sendiri|pribadi|ybs/, 'DIRI_SENDIRI'],
  [/suami/, 'SUAMI'],
  [/istri/, 'ISTRI'],
  [/anak/, 'ANAK'],
  [/ayah|bapak/, 'AYAH'],
  [/ibu/, 'IBU'],
  [/saudara|kakak|adik|abang/, 'SAUDARA'],
  [/kerabat|keluarga|paman|bibi|nenek|kakek|cucu/, 'KERABAT'],
];
const match = (rules, v) => {
  const n = norm(v);
  return n ? rules.find(([re]) => re.test(n))?.[1] ?? null : null;
};

async function pekerjaanKode(ctx, cache, teks) {
  const n = norm(teks);
  if (!n) return null;
  if (cache.has(n)) return cache.get(n);
  const rows = await ctx.q("SELECT kode, nama FROM referensi WHERE kategori = 'PEKERJAAN'");
  const found = rows.find((r) => norm(r.nama) === n || norm(r.kode) === n);
  const kode = found?.kode ?? 'LAINNYA';
  cache.set(n, kode);
  return kode;
}

export async function pasien(ctx) {
  const sistem = await getSistemSetting(ctx);
  const panjangRM = Number(sistem.panjang_no_rm) || 8;
  const penjaminBpjs = await idByKode(ctx, 'penjamin', 'BPJS');
  const pekerjaanCache = new Map();
  const wilayahCache = new Map();
  const wilayahExists = async (kode) => {
    if (!kode) return false;
    if (!wilayahCache.has(kode)) wilayahCache.set(kode, Boolean(await ctx.one('SELECT 1 AS x FROM wilayah WHERE kode = ?', [kode])));
    return wilayahCache.get(kode);
  };

  await migrateTable(ctx, 'pasien', 'pasien', async (r) => {
    const mapped = await ctx.lookup('pasien', r.code);
    if (mapped && !ctx.update) return 'skip';

    const d = json(r.detail_data);
    const catatan = [];

    // No. RM: angka → dipadatkan dengan nol sesuai pengaturan (nilainya tetap sama).
    const rmRaw = clean(r.no_mr, 12);
    if (!rmRaw) throw new Error('No. RM kosong');
    const noRm = /^\d+$/.test(rmRaw) && rmRaw.length < panjangRM ? rmRaw.padStart(panjangRM, '0') : rmRaw;

    // NIK: hanya jika 16 digit & belum dipakai pasien lain.
    let nik = digits(r.nik);
    if (nik.length !== 16) {
      if (clean(r.nik)) catatan.push(`NIK v1 tidak valid: ${clean(r.nik, 30)}`);
      nik = null;
    } else {
      const dup = await ctx.one('SELECT no_rm FROM pasien WHERE nik = ? AND id <> ?', [nik, mapped ?? 0]);
      if (dup) {
        catatan.push(`NIK ${nik} duplikat dengan No. RM ${dup.no_rm}`);
        ctx.warn('pasien', rmRaw, `NIK ${nik} duplikat dengan No. RM ${dup.no_rm} — NIK dikosongkan`);
        nik = null;
      }
    }

    let noBpjs = digits(d.noBpjs);
    if (noBpjs && noBpjs.length !== 13) {
      if (!/^0+$/.test(noBpjs)) catatan.push(`No. BPJS v1 tidak valid: ${noBpjs}`);
      noBpjs = null;
    }
    noBpjs ||= null;

    let jk = jenisKelamin(d.jk);
    if (!jk) {
      jk = 'L';
      catatan.push('Jenis kelamin tidak tercatat di v1 (sementara diisi L — WAJIB diperiksa)');
      ctx.warn('pasien', rmRaw, 'Jenis kelamin kosong → diisi L sementara');
    }
    let tglLahir = date(d.tglLahir);
    if (!tglLahir || tglLahir > new Date().toISOString().slice(0, 10)) {
      catatan.push(`Tanggal lahir v1 tidak valid: ${clean(d.tglLahir, 20) ?? '(kosong)'} (sementara 1900-01-01 — WAJIB diperiksa)`);
      ctx.warn('pasien', rmRaw, 'Tanggal lahir tidak valid → 1900-01-01 sementara');
      tglLahir = '1900-01-01';
    }

    const kel = digits(d.namaKelurahan);
    let kelurahanKode = null;
    if (kel) {
      if (await wilayahExists(kel)) kelurahanKode = kel;
      else catatan.push(`Kode kelurahan v1: ${kel} (belum ada di master wilayah)`);
    }

    const gol = upper(d.golDarah, 2);
    const pekerjaanTeks = clean(d.pekerjaan, 80);
    const pekerjaan = await pekerjaanKode(ctx, pekerjaanCache, pekerjaanTeks);
    if (pekerjaan === 'LAINNYA' && pekerjaanTeks && norm(pekerjaanTeks) !== 'lainnya') catatan.push(`Pekerjaan: ${pekerjaanTeks}`);
    const tglWafat = date(d.tglWafat);
    const email = clean(d.email, 150)?.toLowerCase();
    const telp = digits(d.noTelp);

    const data = {
      no_rm: noRm,
      nik,
      no_bpjs: noBpjs,
      nama: upper(r.nama, 150) ?? 'TANPA NAMA',
      jenis_kelamin: jk,
      tempat_lahir: upper(d.tempatLahir, 80),
      tanggal_lahir: tglLahir,
      golongan_darah: ['A', 'B', 'AB', 'O'].includes(gol) ? gol : '-',
      rhesus: d.rhesus === '+' || d.rhesus === '-' ? d.rhesus : '?',
      agama: (await ctx.lookup('agama', d.agama)) ?? null,
      pendidikan: match(PENDIDIKAN, d.pendidikan),
      pekerjaan,
      status_kawin: match(STATUS_KAWIN, d.status),
      suku: clean(d.suku, 60),
      kewarganegaraan: clean(d.wargaNegara, 60) ?? 'Indonesia',
      no_hp: telp.length >= 8 ? telp.slice(0, 20) : null,
      email: email?.includes('@') ? email : null,
      alamat: clean(d.alamat, 255),
      rt: clean(d.rt, 4),
      rw: clean(d.rw, 4),
      kelurahan_kode: kelurahanKode,
      kode_pos: clean(digits(d.kodePos), 6),
      penjamin_id: /bpjs/i.test(d.asuransi ?? '') ? penjaminBpjs : null,
      is_meninggal: tglWafat ? 1 : 0,
      tanggal_meninggal: tglWafat ? `${tglWafat} 00:00:00` : null,
      catatan: catatan.length ? `[MIGRASI v1] ${catatan.join('; ')}`.slice(0, 2000) : null,
      created_at: dateTime(r.tanggal_upload) ?? dateTime(r.tanggal_masuk) ?? undefined,
      deleted_at: String(r.deleted) === '1' ? nowSql() : null,
    };
    if (data.created_at === undefined) delete data.created_at;

    let id = mapped;
    if (mapped) {
      const { no_rm: _rm, created_at: _c, ...rest } = data;
      await updateById(ctx, 'pasien', mapped, rest);
    } else {
      const dup = await ctx.one('SELECT id, nama FROM pasien WHERE no_rm = ?', [noRm]);
      if (dup) throw new Error(`No. RM ${noRm} sudah dipakai pasien v2 "${dup.nama}"`);
      id = await insert(ctx, 'pasien', data);
      await ctx.setMap('pasien', r.code, id);
    }

    // Penanggung jawab → pasien_kontak (diganti seluruhnya agar tidak dobel).
    const pj = json(r.penanggung);
    const namaPj = clean(pj.namaPenanggung, 150);
    await ctx.q('DELETE FROM pasien_kontak WHERE pasien_id = ?', [id]);
    if (namaPj) {
      const nikPj = digits(pj.nikPenanggung);
      await insert(ctx, 'pasien_kontak', {
        pasien_id: id,
        nama: namaPj.toUpperCase(),
        hubungan: pj.isSama ? 'DIRI_SENDIRI' : match(HUBUNGAN, pj.hubunganPenanggung) ?? 'LAINNYA',
        nik: nikPj.length === 16 ? nikPj : null,
        no_hp: clean(digits(pj.noTelpPenanggung), 20),
        alamat: clean(pj.alamatPenanggung, 255),
        is_penanggung: 1,
      });
    }
    if (clean(d.namaIstriSuami) && norm(d.namaIstriSuami) !== norm(namaPj)) {
      await insert(ctx, 'pasien_kontak', {
        pasien_id: id,
        nama: upper(d.namaIstriSuami, 150),
        hubungan: jk === 'L' ? 'ISTRI' : 'SUAMI',
        is_penanggung: 0,
      });
    }
    if (clean(r.file_ktp)) ctx.warn('pasien', rmRaw, 'File KTP v1 tidak disalin otomatis (path: data/images/ktp/...)');
    return mapped ? 'update' : 'insert';
  });

  // Lanjutkan penomoran RM setelah No. RM numerik terbesar.
  const max = await ctx.one("SELECT MAX(CAST(no_rm AS UNSIGNED)) AS m FROM pasien WHERE no_rm REGEXP '^[0-9]+$'");
  if (max?.m) {
    await ctx.q('INSERT INTO nomor_urut (kunci, nilai) VALUES (\'RM\', ?) ON DUPLICATE KEY UPDATE nilai = GREATEST(nilai, VALUES(nilai))', [max.m]);
    ctx.warn('pasien', 'RM', `Penomoran No. RM dilanjutkan dari ${max.m}`);
  }
  await ctx.endBatch();
}

// =============================================================================
// 11. PENGGUNA
// =============================================================================
export async function pengguna(ctx) {
  const peran = Object.fromEntries((await ctx.q('SELECT id, kode FROM peran')).map((p) => [p.kode, p.id]));
  const dokterCodes = new Set((await ctx.v1('SELECT code FROM dokter').catch(() => [])).map((d) => d.code));

  await migrateTable(ctx, 'pengguna', 'users', async (r) => {
    if (await ctx.lookup('users', r.code)) return 'skip';
    let username = clean(r.username, 50)?.toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!username) throw new Error('Username kosong');
    if (await ctx.one('SELECT id FROM pengguna WHERE username = ?', [username])) {
      const alt = `${username.slice(0, 46)}_v1`;
      ctx.warn('users', r.username, `Username "${username}" sudah ada di v2 → dimigrasi sebagai "${alt}"`);
      username = alt;
      if (await ctx.one('SELECT id FROM pengguna WHERE username = ?', [username])) throw new Error(`Username ${username} juga sudah dipakai`);
    }

    const md5 = String(r.password ?? '').trim().toLowerCase();
    const validHash = /^[a-f0-9]{32}$/.test(md5);
    if (!validHash) ctx.warn('users', r.username, 'Password v1 bukan hash MD5 — akun dinonaktifkan, reset password dari menu Pengguna');

    const isDokter = dokterCodes.has(r.login_as);
    const listUrl = String(r.list_url ?? '');
    const kodePeran = username.startsWith('admin') || listUrl.includes('"/users"') ? 'ADMIN' : isDokter ? 'DOKTER' : 'PENDAFTARAN';
    const unitId = await ctx.lookup('poliklinik', r.poliklinik);

    const id = await insert(ctx, 'pengguna', {
      username,
      nama: clean(r.nama, 150) ?? username,
      email: clean(r.email, 150)?.includes('@') ? clean(r.email, 150).toLowerCase() : null,
      no_hp: clean(digits(r.kontak), 20),
      // MD5 v1 DIBUNGKUS bcrypt ("bmd5:") — tidak ada MD5 polos di database; backend meng-upgrade ke
      // bcrypt murni atas password asli saat login pertama (lihat auth.service.js verifyPassword).
      password_hash: validHash ? await bungkusMd5(md5) : `disabled:${Date.now()}`,
      peran_id: peran[kodePeran],
      nakes_id: isDokter ? await ctx.lookup('dokter', r.login_as) : null,
      unit_ids: unitId ? [Number(unitId)] : null,
      aktif: validHash && String(r.deleted) !== '1' ? 1 : 0,
      deleted_at: String(r.deleted) === '1' ? nowSql() : null,
    });
    await ctx.setMap('users', r.code, id);
    return 'insert';
  });
}

// =============================================================================
// 12. KUNJUNGAN — registrasi_pasien (RJ/IGD/penunjang) & rawat_inap (RI)
// =============================================================================
function penjaminKode(dk) {
  const s = `${dk.statusPasien ?? ''} ${dk.cr ?? ''}`;
  if (/bpjs\s*tk|ketenagakerjaan/i.test(s)) return 'BPJSTK';
  if (/bpjs/i.test(s)) return 'BPJS';
  if (/jasa raharja/i.test(s)) return 'JASARAHARJA';
  return 'UMUM';
}
const CARA_PULANG = [
  [/meninggal/, 'MENINGGAL'],
  [/rawat inap|dirawat/, 'DIRAWAT'],
  [/permintaan sendiri|aps/, 'APS'],
  [/rujuk/, 'DIRUJUK'],
  [/kabur|melarikan/, 'MELARIKAN_DIRI'],
  [/kontrol/, 'KONTROL'],
  [/persetujuan|pbj|sembuh|izin dokter/, 'ATAS_PERSETUJUAN'],
];

export async function kunjungan(ctx) {
  const penjaminIds = Object.fromEntries((await ctx.q('SELECT id, kode FROM penjamin')).map((p) => [p.kode, p.id]));
  const perujuk = new Map((await ctx.v1('SELECT code, nama FROM rujukan_luar').catch(() => [])).map((p) => [p.code, p.nama]));
  const today = new Date().toISOString().slice(0, 10);

  const common = (dk) => {
    const caraMasuk = /rujuk/i.test(dk.caraMasuk ?? '') ? 'RUJUKAN_FKRTL' : 'DATANG_SENDIRI';
    return {
      penjamin_id: penjaminIds[penjaminKode(dk)] ?? penjaminIds.UMUM,
      cara_masuk: caraMasuk,
      perujuk: clean(perujuk.get(dk.namaPerujuk) ?? null, 150),
    };
  };

  // ---- a) registrasi_pasien ----
  await migrateTable(
    ctx,
    'kunjungan_rj_igd',
    'registrasi_pasien',
    async (r) => {
      const noReg = clean(r.no_reg, 30);
      if (!noReg) throw new Error('No. registrasi kosong');
      if (await ctx.lookup('kunjungan', noReg)) return 'skip';
      const pasienId = await ctx.lookup('pasien', r.nama_pasien);
      if (!pasienId) throw new Error('Pasien v1 tidak ditemukan / gagal dimigrasi');

      const dk = json(r.data_kunjungan);
      const p1 = json(r.poliklinik_1);
      const jenis = /gawat darurat|igd/i.test(r.pendaftaran) ? 'IGD' : 'RJ';
      let unitId = await ctx.lookup('poliklinik', p1.poliklinik);
      if (!unitId) {
        unitId = jenis === 'IGD' ? (await idByKode(ctx, 'unit', 'IGD')) ?? (await placeholderUnit(ctx, 'MIG-IGD', 'IGD (Migrasi v1)', 'IGD')) : await placeholderUnit(ctx, 'MIG-POLI', 'Poli (Migrasi v1 — tidak diketahui)', 'POLI');
        ctx.warn('registrasi_pasien', noReg, 'Poliklinik v1 tidak ditemukan → unit penampung');
      }

      const waktuDaftar = dateTime(r.tanggal) ?? dateTime(r.tanggal_upload);
      if (!waktuDaftar) throw new Error(`Tanggal registrasi tidak valid: ${r.tanggal}`);
      let waktuSelesai = dateTime(r.tanggal_pulang);
      if (waktuSelesai && waktuSelesai < waktuDaftar) {
        ctx.warn('registrasi_pasien', noReg, `Tanggal pulang (${waktuSelesai}) sebelum tanggal daftar — diabaikan`);
        waktuSelesai = null;
      }

      // Status: data lama yang tidak pernah ditutup di v1 ditandai SELESAI agar
      // tidak menumpuk di worklist v2; kunjungan hari ini tetap MENUNGGU.
      let status;
      const sr = norm(r.status_rawat);
      if (String(r.deleted) === '1') status = 'BATAL';
      else if (/sudah/.test(sr)) status = 'SELESAI';
      else status = waktuDaftar.slice(0, 10) >= today ? 'MENUNGGU' : 'SELESAI';
      const catatan = [clean(r.keterangan, 200), status === 'SELESAI' && !/sudah/.test(sr) ? `[MIGRASI] status v1: ${clean(r.status_rawat, 40)}` : null].filter(Boolean).join(' · ') || null;

      const bpjs = json(r.data_bpjs);
      const id = await insert(ctx, 'kunjungan', {
        no_registrasi: noReg,
        pasien_id: pasienId,
        jenis,
        unit_id: unitId,
        dokter_id: await ctx.lookup('dokter', p1.dokter),
        ...common(dk),
        no_kartu: clean(bpjs?.data?.noKartu ?? null, 30),
        no_sep: clean(r.no_sep, 30),
        status,
        keluhan_utama: clean(r.diagnosa_awal, 500),
        waktu_daftar: waktuDaftar,
        waktu_mulai: status === 'SELESAI' ? waktuDaftar : null,
        waktu_selesai: status === 'SELESAI' ? (waktuSelesai ?? waktuDaftar) : null,
        cara_pulang: match(CARA_PULANG, r.status_pulang),
        keadaan_pulang: /meninggal/i.test(r.status_pulang ?? '') ? 'MENINGGAL_KURANG_48' : null,
        status_bayar: /sudah/i.test(r.status_billing ?? '') ? 'LUNAS' : 'BELUM',
        catatan,
        alasan_batal: status === 'BATAL' ? 'Dihapus di SIMRS v1' : null,
      });
      await ctx.setMap('kunjungan', noReg, id);
      return 'insert';
    },
    { key: (r) => r.no_reg },
  );

  // ---- b) rawat_inap ----
  await migrateTable(
    ctx,
    'kunjungan_ri',
    'rawat_inap',
    async (r) => {
      const noReg = clean(r.no_reg, 30);
      if (!noReg) throw new Error('No. registrasi kosong');
      if (await ctx.lookup('kunjungan', noReg)) return 'skip';
      const pasienId = await ctx.lookup('pasien', r.pasien);
      if (!pasienId) throw new Error('Pasien v1 tidak ditemukan / gagal dimigrasi');

      const kamarId = await ctx.lookup('kamar', r.kamar);
      const ttId = await ctx.lookup('tempat_tidur', r.tempat_tidur);
      const km = kamarId ? await ctx.one('SELECT unit_id, kelas_id, tarif_harian FROM kamar WHERE id = ?', [kamarId]) : null;
      const unitId = km?.unit_id ?? (await placeholderUnit(ctx, 'RI-MIGRASI', 'Ruang Rawat (Migrasi v1 — belum dipetakan)', 'RAWAT_INAP'));

      const masuk = dateTime(r.tanggal);
      if (!masuk) throw new Error(`Tanggal masuk tidak valid: ${r.tanggal}`);
      let keluar = dateTime(r.tanggal_pulang);
      if (keluar && keluar < masuk) {
        ctx.warn('rawat_inap', noReg, 'Tanggal pulang sebelum tanggal masuk — diabaikan');
        keluar = null;
      }
      const aktif = norm(r.status) === 'belum pulang' && String(r.deleted ?? '0') !== '1';
      const dk = json(r.data_kunjungan);
      const asalId = clean(r.no_reg_dari) ? await ctx.lookup('kunjungan', clean(r.no_reg_dari, 30)) : null;

      // Bed hanya ditempati jika rawat inap masih aktif & bed sedang kosong.
      let bedId = null;
      if (aktif && ttId) {
        const tt = await ctx.one('SELECT status, kunjungan_id FROM tempat_tidur WHERE id = ? FOR UPDATE', [ttId]);
        if (tt && tt.status !== 'TERISI') bedId = ttId;
        else ctx.warn('rawat_inap', noReg, 'Tempat tidur sudah ditempati pasien lain — bed tidak dipasang, atur manual di bed board');
      }

      const id = await insert(ctx, 'kunjungan', {
        no_registrasi: noReg,
        pasien_id: pasienId,
        jenis: 'RI',
        unit_id: unitId,
        dokter_id: await ctx.lookup('dokter', r.dpjp),
        ...common(dk),
        kelas_id: km?.kelas_id ?? null,
        tempat_tidur_id: bedId,
        kunjungan_asal_id: asalId,
        no_sep: clean(r.no_sep, 30),
        status: aktif ? 'DILAYANI' : 'SELESAI',
        waktu_daftar: masuk,
        waktu_mulai: masuk,
        waktu_selesai: aktif ? null : (keluar ?? masuk),
        cara_pulang: aktif ? null : match(CARA_PULANG, r.status_pulang),
        keadaan_pulang: /meninggal/i.test(r.status_pulang ?? '') ? 'MENINGGAL_KURANG_48' : null,
        status_bayar: /sudah/i.test(r.status_billing ?? '') ? 'LUNAS' : 'BELUM',
      });
      await ctx.setMap('kunjungan', noReg, id);

      // Riwayat penempatan bed (dasar laporan LOS/BOR).
      if (ttId && km) {
        await insert(ctx, 'kunjungan_bed', {
          kunjungan_id: id,
          tempat_tidur_id: ttId,
          kelas_id: km.kelas_id,
          tarif_harian: km.tarif_harian,
          masuk_at: masuk,
          keluar_at: aktif ? null : (keluar ?? masuk),
          alasan_pindah: 'Migrasi v1',
        });
      }
      if (bedId) await ctx.q("UPDATE tempat_tidur SET status = 'TERISI', kunjungan_id = ? WHERE id = ?", [id, bedId]);
      return 'insert';
    },
    { key: (r) => r.no_reg },
  );
  ctx.warn('kunjungan', '', 'Billing, CPPT, asesmen, resep & hasil penunjang v1 belum dimigrasi (struktur v1 per-unit, perlu pemetaan khusus). Data v1 tetap tersimpan di database lama untuk dirujuk.');
}

// =============================================================================
// 13. DIAGNOSA
// =============================================================================
export async function diagnosa(ctx) {
  for (const table of ['diagnosa_rawat_jalan', 'diagnosa_rawat_darurat', 'diagnosa_rawat_inap']) {
    await migrateTable(ctx, 'diagnosa', table, async (r) => {
      const key = `${table}:${r.code}`;
      if (await ctx.lookup('diagnosa', key)) return 'skip';
      const kunjunganId = await ctx.lookup('kunjungan', clean(r.no_reg, 30));
      if (!kunjunganId) throw new Error(`Kunjungan ${r.no_reg} tidak ditemukan`);
      const icd = await ctx.lookup('icd', r.diagnosa);
      if (!icd) throw new Error('Kode ICD v1 tidak ditemukan / tidak valid');
      const res = await ctx.q(
        'INSERT IGNORE INTO diagnosa (kunjungan_id, icd10_kode, tipe, kasus, dokter_id, created_at) VALUES (?, ?, ?, ?, ?, COALESCE(?, NOW()))',
        [kunjunganId, icd, /utama/i.test(r.status ?? '') ? 'PRIMER' : 'SEKUNDER', /baru/i.test(r.kasus ?? '') ? 'BARU' : 'LAMA', r.dokter ? await ctx.lookup('dokter', r.dokter) : null, dateTime(r.tanggal)],
      );
      if (!res.affectedRows) {
        ctx.warn(table, r.code, 'Diagnosa ganda pada kunjungan yang sama — dilewati');
        return 'skip';
      }
      await ctx.setMap('diagnosa', key, res.insertId);
      return 'insert';
    });
  }
}

/** Urutan migrasi (jangan diubah — ada ketergantungan antar entitas). */
export const ENTITIES = [
  ['wilayah', wilayah],
  ['referensi', referensi],
  ['kelas', kelas],
  ['unit', unit],
  ['nakes', nakes],
  ['kamar', kamar],
  ['icd10', icd10],
  ['layanan', layanan],
  ['barang', barang],
  ['pasien', pasien],
  ['pengguna', pengguna],
  ['kunjungan', kunjungan],
  ['diagnosa', diagnosa],
];
