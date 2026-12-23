/**
 * KATALOG JENIS IMPOR DATA MASSAL.
 *
 * Setiap jenis:
 *   nama, keterangan, izin (SEMUA wajib dimiliki, selain `impor.proses`)
 *   kolom      : [{ key, label, tipe: teks|angka|tanggal|bool, wajib?, ket?, contoh?, identitas?, nolDepan? }]
 *                → dipakai untuk templat Excel/CSV & pemetaan header berkas
 *                identitas: kode berupa deret angka (NIK, No. KK, NIP, NPWP, No. BPJS, rekening, HP) — sel ANGKA
 *                Excel ≥ 15 digit ditolak ("format kolom sebagai Teks"); nolDepan: sel angka selalu ditolak
 *                (nol di depan pasti hilang). Kolom jumlah/tarif TIDAK diberi flag ini.
 *   kunci(row) : kunci unik baris (deteksi duplikat di dalam berkas)
 *   siapkan    : (conn) → konteks lookup (peta kode → id) dimuat sekali
 *   validasi   : (row, ctx) → { data, errors }  — memakai SKEMA ZOD YANG SAMA dengan form
 *   simpan     : (conn, data, ctx) → { status: 'TAMBAH'|'UBAH'|'LEWATI', pesan?, ref? }
 *   validasiBerkas? : (rows valid, ctx) → errors tingkat berkas (mis. saldo tidak seimbang)
 *   simpanBerkas?   : (conn, rows, ctx) → menyimpan semua baris sekaligus (saldo awal)
 *
 * mode impor: 'tambah' (data yang sudah ada dilewati) | 'tambah_ubah' (data yang ada diperbarui).
 */
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { zx } from '../../core/crud.js';
import { formatIssues } from '../../middlewares/validate.js';
import { hasPermission } from '../../config/permissions.js';
import { MASTER_RESOURCES } from '../master/master.routes.js';
import { pasienSchema } from '../pasien/pasien.schema.js';
import * as pasienService from '../pasien/pasien.service.js';
import { pegawaiSchema } from '../sdm/pegawai.js';
import { akunSchema } from '../akuntansi/coa.js';
import { pemasokSchema } from '../logistik/logistik.routes.js';
import { masukBatch } from '../farmasi/stok.service.js';
import { createJurnal } from '../akuntansi/jurnal.service.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { hitungUmur } from '../../utils/date.js';

const zodCek = (schema, obj) => {
  const r = schema.safeParse(obj);
  return r.success ? { data: r.data, errors: {} } : { data: null, errors: formatIssues(r.error.issues) };
};
const b01 = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);

/** Muat peta kode → baris dari tabel kecil (unit, kelas, jabatan, ...). */
async function peta(conn, sql) {
  const rows = await query(sql, [], conn);
  return new Map(rows.map((r) => [String(r.kode).toUpperCase(), r]));
}

/**
 * INSERT (data baru) atau UPDATE (mode tambah_ubah) berdasarkan kolom kunci.
 * Saat UPDATE, hanya kolom yang ADA di berkas (plus kolom turunan) yang ditimpa —
 * nilai default skema (mis. aktif = true) tidak menimpa data lama.
 * Nama tabel/kolom berasal dari kode (skema Zod), bukan dari isi berkas.
 */
async function upsertByKode(conn, { table, kodeCol = 'kode', data, ctx, softDelete = true, turunan = [] }) {
  const ada = await queryOne(`SELECT id FROM ${table} WHERE ${kodeCol} = ?${softDelete ? ' AND deleted_at IS NULL' : ''}`, [data[kodeCol]], conn);
  const cols = Object.keys(data).filter((c) => data[c] !== undefined && !c.startsWith('_'));
  if (ada) {
    if (ctx.mode !== 'tambah_ubah') return { status: 'LEWATI', pesan: `${data[kodeCol]} sudah ada (mode tambah saja)`, id: ada.id };
    // Hanya sel yang TERISI di baris ini yang menimpa data lama. Sel kosong → nilai default
    // skema (mis. harga_beli 0, golongan LAINNYA, aktif true) TIDAK boleh menimpa data yang ada.
    const terisi = (k) => (ctx.terisi ? ctx.terisi.has(k) : k in ctx.kolomBerkas);
    const diBerkas = (c) => terisi(c) || terisi(c.replace(/_id$/, '_kode')) || turunan.includes(c);
    const set = cols.filter((c) => c !== kodeCol && diBerkas(c));
    if (set.length) await query(`UPDATE ${table} SET ${set.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...set.map((c) => b01(data[c])), ada.id], conn);
    return { status: 'UBAH', id: ada.id };
  }
  const r = await query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => b01(data[c])), conn);
  return { status: 'TAMBAH', id: r.insertId };
}

const AGAMA = 'Islam, Kristen, Katolik, Hindu, Buddha, Konghucu, Lainnya';

// =============================================================================
export const JENIS_IMPOR = {
  pasien: {
    nama: 'Pasien (Master Patient Index)',
    keterangan:
      'Data induk pasien dari sistem lama. No. RM dibuat otomatis. Pasien dengan NIK yang sudah terdaftar dilewati (atau diperbarui pada mode tambah & ubah); pasien tanpa NIK dengan nama + tanggal lahir + jenis kelamin sama dianggap duplikat.',
    izin: ['pasien.tambah'],
    maksBaris: 20_000,
    kolom: [
      { key: 'nik', label: 'NIK', ket: '16 digit; kosongkan untuk bayi / tanpa identitas', contoh: '3271010101900001', identitas: true },
      { key: 'no_bpjs', label: 'No. BPJS', ket: '13 digit', contoh: '0001234567890', identitas: true, nolDepan: true },
      { key: 'nama', label: 'Nama', wajib: true, contoh: 'BUDI SANTOSO' },
      { key: 'jenis_kelamin', label: 'Jenis kelamin', wajib: true, ket: 'L / P', contoh: 'L' },
      { key: 'tempat_lahir', label: 'Tempat lahir', contoh: 'Bogor' },
      { key: 'tanggal_lahir', label: 'Tanggal lahir', tipe: 'tanggal', wajib: true, ket: 'YYYY-MM-DD atau DD/MM/YYYY', contoh: '1990-01-01' },
      { key: 'golongan_darah', label: 'Golongan darah', ket: 'A / B / AB / O / -' },
      { key: 'agama', label: 'Agama', ket: AGAMA },
      { key: 'pendidikan', label: 'Pendidikan' },
      { key: 'pekerjaan', label: 'Pekerjaan' },
      { key: 'status_kawin', label: 'Status kawin' },
      { key: 'nama_ibu', label: 'Nama ibu kandung' },
      { key: 'no_hp', label: 'No. HP', ket: '08xx / +62xx', contoh: '081234567890', identitas: true },
      { key: 'email', label: 'Email' },
      { key: 'alamat', label: 'Alamat' },
      { key: 'rt', label: 'RT' },
      { key: 'rw', label: 'RW' },
      { key: 'kelurahan_kode', label: 'Kode kelurahan/desa', ket: 'Kode wilayah Kemendagri 10 digit (lihat menu Wilayah)' },
      { key: 'kode_pos', label: 'Kode pos' },
      { key: 'kewarganegaraan', label: 'Kewarganegaraan', ket: 'default Indonesia' },
      { key: 'alergi', label: 'Alergi' },
      { key: 'catatan', label: 'Catatan (mis. No. RM lama)' },
    ],
    kunci: (r) => (r.nik ? `NIK:${r.nik}` : `${String(r.nama ?? '').toUpperCase()}|${r.tanggal_lahir}|${r.jenis_kelamin}`),
    async siapkan() {
      return { sistem: (await getSetting('sistem').catch(() => null)) ?? {} };
    },
    validasi(row, ctx) {
      const jk = String(row.jenis_kelamin ?? '').toUpperCase();
      const obj = { ...row, jenis_kelamin: jk.startsWith('L') ? 'L' : jk.startsWith('P') ? 'P' : row.jenis_kelamin };
      if (obj.golongan_darah) obj.golongan_darah = String(obj.golongan_darah).toUpperCase();
      const out = zodCek(pasienSchema, obj);
      // Aturan wajib NIK (pengaturan RS) yang sama dengan pasienService.create → ketahuan saat "Periksa",
      // bukan baru gagal saat proses. Bayi < 1 tahun & WNA dikecualikan.
      if (out.data && ctx?.sistem?.wajib_nik && !out.data.nik && /^(indonesia|wni)?$/i.test(String(out.data.kewarganegaraan ?? '').trim()) && hitungUmur(out.data.tanggal_lahir).tahun >= 1) {
        return { data: null, errors: { nik: 'NIK wajib diisi untuk WNI berusia ≥ 1 tahun (sesuai pengaturan RS)' } };
      }
      return out;
    },
    validasiBerkas(_rows, ctx) {
      // Mode "tambah & perbarui" mengubah data pasien yang sudah ada → butuh izin ubah pasien.
      if (ctx.mode === 'tambah_ubah' && !hasPermission(ctx.user.izin, 'pasien.ubah')) return ['Mode "tambah & perbarui" butuh izin pasien.ubah'];
      return [];
    },
    async simpan(conn, data, ctx) {
      if (data.nik) {
        const ada = await queryOne('SELECT id, no_rm FROM pasien WHERE nik = ? AND deleted_at IS NULL', [data.nik], conn);
        if (ada) {
          if (ctx.mode !== 'tambah_ubah') return { status: 'LEWATI', pesan: `NIK sudah terdaftar (No. RM ${ada.no_rm})`, ref: ada.no_rm };
          // Hanya sel yang DIISI di baris ini yang diperbarui (nilai default skema tidak menimpa
          // data lama, mis. golongan darah "-"); NIK & No. RM tidak berubah.
          const terisi = (k) => (ctx.terisi ? ctx.terisi.has(k) : k in ctx.kolomBerkas);
          const upd = {};
          for (const k of Object.keys(ctx.kolomBerkas)) {
            if (k !== 'nik' && k !== 'kontak' && terisi(k) && data[k] !== undefined && data[k] !== null && k in pasienSchema.shape) upd[k] = data[k];
          }
          // Standar data sama dengan form ubah pasien: kewarganegaraan ↔ kode ISO, No. BPJS unik.
          pasienService.lengkapiKodeStandar(upd);
          if (upd.no_bpjs) {
            const dup = await queryOne('SELECT no_rm FROM pasien WHERE no_bpjs = ? AND id <> ? AND deleted_at IS NULL', [upd.no_bpjs, ada.id], conn);
            if (dup) throw new Error(`No. BPJS ${upd.no_bpjs} sudah terdaftar atas No. RM ${dup.no_rm}`);
          }
          const kolom = Object.keys(upd);
          if (kolom.length) await query(`UPDATE pasien SET ${kolom.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kolom.map((k) => b01(upd[k])), ada.id], conn);
          return { status: 'UBAH', ref: ada.no_rm };
        }
      } else {
        const mirip = await queryOne(
          'SELECT no_rm FROM pasien WHERE nama = ? AND tanggal_lahir = ? AND jenis_kelamin = ? AND deleted_at IS NULL LIMIT 1',
          [data.nama, data.tanggal_lahir, data.jenis_kelamin],
          conn,
        );
        if (mirip) return { status: 'LEWATI', pesan: `Kemungkinan duplikat dengan No. RM ${mirip.no_rm} (nama, tgl lahir & JK sama)`, ref: mirip.no_rm };
      }
      const r = await pasienService.create(data, ctx.userId, conn);
      return { status: 'TAMBAH', ref: r.no_rm };
    },
  },

  // ---------------------------------------------------------------------------
  obat: {
    nama: 'Obat / Alkes / BMHP + Stok Awal',
    keterangan:
      'Master barang farmasi. Isi kolom stok awal (depo, qty, batch, kedaluwarsa) untuk saldo awal persediaan — tercatat di kartu stok sebagai PENYESUAIAN "Stok awal (impor)". Stok awal batch yang sama tidak dicatat dua kali.',
    izin: ['master.kelola'],
    maksBaris: 20_000,
    kolom: [
      { key: 'kode', label: 'Kode', wajib: true, contoh: 'OBT0001' },
      { key: 'nama', label: 'Nama dagang', wajib: true, contoh: 'Paracetamol 500 mg' },
      { key: 'nama_generik', label: 'Nama generik', contoh: 'Paracetamol' },
      { key: 'jenis', label: 'Jenis', ket: 'OBAT / ALKES / BMHP / NON_MEDIS / LINEN / GIZI', contoh: 'OBAT' },
      { key: 'bentuk', label: 'Bentuk sediaan', contoh: 'Tablet' },
      { key: 'kekuatan', label: 'Kekuatan', contoh: '500 mg' },
      { key: 'satuan', label: 'Satuan', wajib: true, contoh: 'TAB' },
      { key: 'golongan', label: 'Golongan', ket: 'BEBAS / BEBAS_TERBATAS / KERAS / PSIKOTROPIKA / NARKOTIKA / LAINNYA' },
      { key: 'is_fornas', label: 'Fornas', tipe: 'bool', ket: 'Ya / Tidak' },
      { key: 'kategori_generik', label: 'Kategori generik', ket: 'GENERIK / GENERIK_BERMEREK / PATEN (kosong = belum diklasifikasikan)' },
      { key: 'is_kronis', label: 'Obat kronis (PRB)', tipe: 'bool' },
      { key: 'kfa_kode', label: 'Kode KFA', ket: 'Kamus Farmasi & Alkes SATUSEHAT' },
      { key: 'harga_beli', label: 'Harga beli', tipe: 'angka', contoh: '350' },
      { key: 'margin_persen', label: 'Margin %', tipe: 'angka', contoh: '20' },
      { key: 'harga_jual', label: 'Harga jual', tipe: 'angka', ket: 'kosong = harga beli + margin' },
      { key: 'stok_minimum', label: 'Stok minimum', tipe: 'angka' },
      { key: 'aktif', label: 'Aktif', tipe: 'bool' },
      { key: 'depo_kode', label: 'Kode depo/gudang (stok awal)', ket: 'kode unit FARMASI/GUDANG' },
      { key: 'stok_awal', label: 'Qty stok awal', tipe: 'angka' },
      { key: 'no_batch', label: 'No. batch' },
      { key: 'expired_at', label: 'Tgl kedaluwarsa', tipe: 'tanggal' },
    ],
    kunci: (r) => `${String(r.kode ?? '').toUpperCase()}|${r.depo_kode ?? ''}|${r.no_batch ?? ''}`,
    async siapkan(conn) {
      return { depo: await peta(conn, "SELECT id, kode, nama, jenis FROM unit WHERE jenis IN ('FARMASI','GUDANG') AND deleted_at IS NULL") };
    },
    validasi(row, ctx) {
      const { depo_kode, stok_awal, no_batch, expired_at, ...brg } = row;
      const out = zodCek(MASTER_RESOURCES.barang.schema, { ...brg, jenis: brg.jenis?.toUpperCase(), golongan: brg.golongan?.toUpperCase(), kategori_generik: typeof brg.kategori_generik === 'string' ? brg.kategori_generik.trim().toUpperCase().replace(/[\s-]+/g, '_') : brg.kategori_generik });
      if (stok_awal !== undefined && Number(stok_awal) !== 0) {
        if (!hasPermission(ctx.user.izin, 'farmasi.stok')) out.errors.stok_awal = 'Butuh izin farmasi.stok untuk mengimpor stok awal';
        const st = zodCek(
          z.object({
            depo_kode: zx.str(20, 'Kode depo wajib bila stok awal diisi'),
            stok_awal: zx.num(z.number().positive('Qty stok awal harus > 0').max(10_000_000)),
            no_batch: z.string().trim().max(40).regex(/^[A-Za-z0-9._\-/]*$/, 'No. batch hanya huruf, angka, . _ - /').optional(),
            expired_at: zx.optDate(),
          }),
          { depo_kode, stok_awal, no_batch, expired_at },
        );
        Object.assign(out.errors, st.errors);
        if (st.data && !ctx.depo.has(String(st.data.depo_kode).toUpperCase())) out.errors.depo_kode = `Depo/gudang "${depo_kode}" tidak ditemukan`;
        if (out.data && st.data) out.data._stok = st.data;
      }
      if (Object.keys(out.errors).length) return { data: null, errors: out.errors };
      return out;
    },
    async simpan(conn, data, ctx) {
      const { _stok, ...brg } = data;
      const terisi = (k) => (ctx.terisi ? ctx.terisi.has(k) : k in ctx.kolomBerkas);
      // Barang yang sudah ada: harga beli / margin yang TIDAK diisi di baris memakai nilai di database
      // (bukan default skema 0) — agar harga jual tidak dihitung ulang dengan margin 0 % dan stok awal
      // tidak bernilai Rp 0.
      const lama = await queryOne('SELECT harga_beli, margin_persen FROM barang WHERE kode = ? AND deleted_at IS NULL', [brg.kode], conn);
      if (lama) {
        if (!terisi('harga_beli')) brg.harga_beli = Number(lama.harga_beli);
        if (!terisi('margin_persen')) brg.margin_persen = Number(lama.margin_persen);
      }
      const before = MASTER_RESOURCES.barang.beforeSave;
      const r = await upsertByKode(conn, { table: 'barang', data: before ? before({ ...brg }) : brg, ctx, turunan: !terisi('harga_jual') && (terisi('harga_beli') || terisi('margin_persen')) ? ['harga_jual'] : [] });
      if (!_stok) return r;
      const depo = ctx.depo.get(String(_stok.depo_kode).toUpperCase());
      const batch = _stok.no_batch || '-';
      const pernah = await queryOne(
        "SELECT id FROM stok_mutasi WHERE barang_id = ? AND unit_id = ? AND no_batch = ? AND ref_tipe = 'IMPOR_STOK_AWAL' LIMIT 1",
        [r.id, depo.id, batch],
        conn,
      );
      if (pernah) return { ...r, pesan: `${r.pesan ? `${r.pesan}; ` : ''}stok awal batch ${batch} di ${depo.nama} sudah pernah diimpor (tidak dicatat ulang)` };
      const s = await masukBatch(conn, {
        barangId: r.id, unitId: depo.id, noBatch: batch, expiredAt: _stok.expired_at ?? null, qty: _stok.stok_awal,
        hargaBeli: brg.harga_beli ?? 0, jenis: 'PENYESUAIAN', refTipe: 'IMPOR_STOK_AWAL', refId: null, keterangan: 'Stok awal (impor)', userId: ctx.userId,
      });
      return { status: r.status === 'LEWATI' ? 'UBAH' : r.status, pesan: `stok awal ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(_stok.stok_awal))} → saldo ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(s.saldo))} (${depo.nama})${r.status === 'LEWATI' ? '; data barang tidak diubah' : ''}`, id: r.id };
    },
  },

  // ---------------------------------------------------------------------------
  layanan: {
    nama: 'Layanan / Tindakan + Tarif',
    keterangan:
      'Master layanan beserta tarif per kelas. Satu layanan boleh muncul di beberapa baris (satu baris per kelas/tanggal berlaku). Kosongkan kode kelas untuk tarif "semua kelas".',
    izin: ['master.kelola'],
    maksBaris: 20_000,
    kolom: [
      { key: 'kode', label: 'Kode layanan', wajib: true, contoh: 'TND001' },
      { key: 'nama', label: 'Nama layanan', wajib: true, contoh: 'Pemasangan infus' },
      { key: 'kategori', label: 'Kategori', wajib: true, ket: 'ADMINISTRASI / KONSULTASI / TINDAKAN / OPERASI / LAB / RADIOLOGI / KAMAR / VISITE / GIZI / LAINNYA / ...', contoh: 'TINDAKAN' },
      { key: 'icd9_kode', label: 'ICD-9-CM' },
      { key: 'unit_kode', label: 'Kode unit pelaksana' },
      { key: 'aktif', label: 'Aktif', tipe: 'bool' },
      { key: 'kelas_kode', label: 'Kode kelas tarif', ket: 'kosong = semua kelas' },
      { key: 'jasa_sarana', label: 'Jasa sarana', tipe: 'angka', contoh: '50000' },
      { key: 'jasa_pelayanan', label: 'Jasa pelayanan', tipe: 'angka', contoh: '35000' },
      { key: 'bahan', label: 'Bahan / BHP', tipe: 'angka', contoh: '15000' },
      { key: 'berlaku_mulai', label: 'Berlaku mulai', tipe: 'tanggal', ket: 'wajib bila tarif diisi', contoh: '2026-01-01' },
    ],
    kunci: (r) => `${String(r.kode ?? '').toUpperCase()}|${r.kelas_kode ?? ''}|${r.berlaku_mulai ?? ''}`,
    async siapkan(conn) {
      return {
        unit: await peta(conn, 'SELECT id, kode FROM unit WHERE deleted_at IS NULL'),
        kelas: await peta(conn, 'SELECT id, kode FROM kelas'),
      };
    },
    validasi(row, ctx) {
      const errors = {};
      let unit_id = null;
      if (row.unit_kode) {
        unit_id = ctx.unit.get(String(row.unit_kode).toUpperCase())?.id ?? null;
        if (!unit_id) errors.unit_kode = `Unit "${row.unit_kode}" tidak ditemukan`;
      }
      const lay = zodCek(MASTER_RESOURCES.layanan.schema, { kode: row.kode, nama: row.nama, kategori: row.kategori?.toUpperCase(), icd9_kode: row.icd9_kode, unit_id, aktif: row.aktif });
      Object.assign(errors, lay.errors);
      let tarif = null;
      if ([row.jasa_sarana, row.jasa_pelayanan, row.bahan].some((v) => v !== undefined)) {
        let kelas_id = null;
        if (row.kelas_kode) {
          kelas_id = ctx.kelas.get(String(row.kelas_kode).toUpperCase())?.id ?? null;
          if (!kelas_id) errors.kelas_kode = `Kelas "${row.kelas_kode}" tidak ditemukan`;
        }
        const t = zodCek(MASTER_RESOURCES.tarif.schema, { layanan_id: 1, kelas_id, jasa_sarana: row.jasa_sarana, jasa_pelayanan: row.jasa_pelayanan, bahan: row.bahan, berlaku_mulai: row.berlaku_mulai });
        Object.assign(errors, t.errors);
        tarif = t.data;
      }
      if (Object.keys(errors).length) return { data: null, errors };
      return { data: { ...lay.data, _tarif: tarif }, errors };
    },
    async simpan(conn, data, ctx) {
      const { _tarif, ...lay } = data;
      // Baris berikutnya untuk layanan yang sama (kelas lain) tidak "melewati" layanannya.
      const r = await upsertByKode(conn, { table: 'layanan', data: lay, ctx: ctx.dibuat.has(`layanan:${lay.kode}`) ? { ...ctx, mode: 'tambah_ubah' } : ctx });
      if (r.status === 'TAMBAH') ctx.dibuat.add(`layanan:${lay.kode}`);
      if (!_tarif) return r;
      const ada = await queryOne('SELECT id FROM tarif_layanan WHERE layanan_id = ? AND kelas_id <=> ? AND berlaku_mulai = ?', [r.id, _tarif.kelas_id ?? null, _tarif.berlaku_mulai], conn);
      if (ada) {
        if (ctx.mode !== 'tambah_ubah' && !ctx.dibuat.has(`layanan:${lay.kode}`)) return { status: 'LEWATI', pesan: 'Tarif untuk kelas & tanggal berlaku ini sudah ada' };
        await query('UPDATE tarif_layanan SET jasa_sarana = ?, jasa_pelayanan = ?, bahan = ? WHERE id = ?', [_tarif.jasa_sarana, _tarif.jasa_pelayanan, _tarif.bahan, ada.id], conn);
        return { status: 'UBAH', pesan: 'tarif diperbarui', id: r.id };
      }
      await query('INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai) VALUES (?, ?, ?, ?, ?, ?)', [r.id, _tarif.kelas_id ?? null, _tarif.jasa_sarana, _tarif.jasa_pelayanan, _tarif.bahan, _tarif.berlaku_mulai], conn);
      return { status: r.status === 'LEWATI' ? 'UBAH' : r.status, pesan: r.status === 'LEWATI' ? 'layanan sudah ada; tarif baru ditambahkan' : undefined, id: r.id };
    },
  },

  // ---------------------------------------------------------------------------
  // ICD-10 & ICD-9-CM: validasi, flag (asterisk/dagger, Permenkes klaim), & penyimpanan
  // DIDELEGASIKAN ke modul master ICD (master/icd.import.js) — satu sumber kebenaran.
  // Impor generik hanya menyediakan unggah CSV/XLSX, templat, pratinjau & laporan.
  icd10: {
    nama: 'Master ICD-10',
    keterangan:
      'Kode diagnosis ICD-10 (versi INA-CBG/E-Klaim). Diproses oleh modul Master ICD: flag klaim dihitung otomatis, nama yang diubah manual tidak ditimpa. Untuk berkas resmi E-Klaim/WHO berformat khusus gunakan menu Master → ICD.',
    izin: ['master.kelola'],
    maksBaris: 20_000,
    delegasiIcd: 'icd10',
    kolom: [
      { key: 'kode', label: 'Kode', wajib: true, contoh: 'J18.9' },
      { key: 'nama', label: 'Nama', wajib: true, contoh: 'Pneumonia, unspecified' },
      { key: 'nama_en', label: 'Nama (Inggris)' },
    ],
    kunci: (r) => String(r.kode ?? '').toUpperCase(),
  },

  icd9cm: {
    nama: 'Master ICD-9-CM',
    keterangan: 'Kode prosedur ICD-9-CM. Diproses oleh modul Master ICD (lihat keterangan ICD-10).',
    izin: ['master.kelola'],
    maksBaris: 20_000,
    delegasiIcd: 'icd9cm',
    kolom: [
      { key: 'kode', label: 'Kode', wajib: true, contoh: '47.01' },
      { key: 'nama', label: 'Nama prosedur', wajib: true, contoh: 'Laparoscopic appendectomy' },
    ],
    kunci: (r) => String(r.kode ?? ''),
  },

  // ---------------------------------------------------------------------------
  nakes: {
    nama: 'Tenaga Kesehatan (dokter, perawat, bidan, ...)',
    keterangan: 'Master nakes untuk DPJP, jadwal, & tanda tangan dokumen. Simpan No. STR & SIP agar tercetak di dokumen.',
    izin: ['master.kelola'],
    maksBaris: 5_000,
    kolom: [
      { key: 'kode', label: 'Kode', wajib: true, contoh: 'DR001' },
      { key: 'nik', label: 'NIK', identitas: true },
      { key: 'nama', label: 'Nama (tanpa gelar)', wajib: true, contoh: 'Andi Wijaya' },
      { key: 'gelar_depan', label: 'Gelar depan', contoh: 'dr.' },
      { key: 'gelar_belakang', label: 'Gelar belakang', contoh: 'Sp.PD' },
      { key: 'jenis_kelamin', label: 'Jenis kelamin', ket: 'L / P' },
      { key: 'profesi', label: 'Profesi', wajib: true, ket: 'DOKTER / DOKTER_SPESIALIS / DOKTER_GIGI / PERAWAT / BIDAN / APOTEKER / TTK / ANALIS / RADIOGRAFER / NUTRISIONIS / FISIOTERAPIS / LAINNYA', contoh: 'DOKTER_SPESIALIS' },
      { key: 'spesialisasi', label: 'Spesialisasi', contoh: 'Penyakit Dalam' },
      { key: 'no_str', label: 'No. STR' },
      { key: 'no_sip', label: 'No. SIP' },
      { key: 'sip_berlaku', label: 'SIP berlaku s.d.', tipe: 'tanggal' },
      { key: 'kode_bpjs', label: 'Kode DPJP BPJS' },
      { key: 'ihs_id', label: 'IHS SATUSEHAT', identitas: true },
      { key: 'no_hp', label: 'No. HP', identitas: true },
      { key: 'aktif', label: 'Aktif', tipe: 'bool' },
    ],
    kunci: (r) => String(r.kode ?? '').toUpperCase(),
    validasi: (row) => zodCek(MASTER_RESOURCES.nakes.schema, { ...row, profesi: row.profesi?.toUpperCase(), jenis_kelamin: row.jenis_kelamin?.toUpperCase().slice(0, 1) }),
    simpan: (conn, data, ctx) => upsertByKode(conn, { table: 'nakes', data, ctx }),
  },

  pegawai: {
    nama: 'Pegawai (SDM)',
    keterangan: 'Data kepegawaian. Unit, jabatan, & nakes dihubungkan lewat KODE. NIP menjadi kunci (data dengan NIP sama dilewati / diperbarui).',
    izin: ['sdm.kelola'],
    maksBaris: 10_000,
    kolom: [
      { key: 'nip', label: 'NIP', wajib: true, contoh: 'P-0001', identitas: true },
      { key: 'nik', label: 'NIK', identitas: true },
      { key: 'nama', label: 'Nama', wajib: true, contoh: 'Siti Aminah' },
      { key: 'gelar_depan', label: 'Gelar depan' },
      { key: 'gelar_belakang', label: 'Gelar belakang' },
      { key: 'jenis_kelamin', label: 'Jenis kelamin', wajib: true, ket: 'L / P', contoh: 'P' },
      { key: 'tempat_lahir', label: 'Tempat lahir' },
      { key: 'tanggal_lahir', label: 'Tanggal lahir', tipe: 'tanggal' },
      { key: 'agama', label: 'Agama' },
      { key: 'status_kawin', label: 'Status kawin' },
      { key: 'ptkp', label: 'PTKP', ket: 'TK/0 … K/3' },
      { key: 'npwp', label: 'NPWP', identitas: true, nolDepan: true },
      { key: 'no_hp', label: 'No. HP', identitas: true },
      { key: 'email', label: 'Email' },
      { key: 'alamat', label: 'Alamat' },
      { key: 'bank_nama', label: 'Bank' },
      { key: 'bank_rekening', label: 'No. rekening', identitas: true, nolDepan: true },
      { key: 'bank_atas_nama', label: 'Atas nama rekening' },
      { key: 'no_bpjs_kes', label: 'No. BPJS Kesehatan', identitas: true, nolDepan: true },
      { key: 'no_bpjs_tk', label: 'No. BPJS Ketenagakerjaan', identitas: true },
      { key: 'status_kepegawaian', label: 'Status kepegawaian', ket: 'TETAP / KONTRAK / MITRA / MAGANG / PARUH_WAKTU' },
      { key: 'tanggal_masuk', label: 'Tanggal masuk', tipe: 'tanggal', wajib: true, contoh: '2024-01-02' },
      { key: 'unit_kode', label: 'Kode unit' },
      { key: 'jabatan_kode', label: 'Kode jabatan' },
      { key: 'nakes_kode', label: 'Kode nakes (bila tenaga kesehatan)' },
      { key: 'aktif', label: 'Aktif', tipe: 'bool' },
    ],
    // NIP disimpan huruf besar tanpa spasi (sama dengan form & pencocokan presensi) → "p 001" = "P001" = duplikat.
    kunci: (r) => String(r.nip ?? '').toUpperCase().replace(/\s+/g, ''),
    async siapkan(conn) {
      return {
        unit: await peta(conn, 'SELECT id, kode FROM unit WHERE deleted_at IS NULL'),
        jabatan: await peta(conn, 'SELECT id, kode FROM sdm_jabatan'),
        nakes: await peta(conn, 'SELECT id, kode FROM nakes WHERE deleted_at IS NULL'),
      };
    },
    validasi(row, ctx) {
      const errors = {};
      const ref = (key, map, label) => {
        if (!row[key]) return null;
        const id = ctx[map].get(String(row[key]).toUpperCase())?.id;
        if (!id) errors[key] = `${label} "${row[key]}" tidak ditemukan`;
        return id ?? null;
      };
      const { unit_kode: _u, jabatan_kode: _j, nakes_kode: _n, ...rest } = row;
      const out = zodCek(pegawaiSchema, {
        ...rest,
        nip: row.nip == null ? row.nip : String(row.nip).toUpperCase().replace(/\s+/g, ''),
        jenis_kelamin: row.jenis_kelamin?.toUpperCase().slice(0, 1),
        status_kepegawaian: row.status_kepegawaian?.toUpperCase(),
        ptkp: row.ptkp?.toUpperCase(),
        unit_id: ref('unit_kode', 'unit', 'Unit'),
        jabatan_id: ref('jabatan_kode', 'jabatan', 'Jabatan'),
        nakes_id: ref('nakes_kode', 'nakes', 'Nakes'),
      });
      Object.assign(errors, out.errors);
      return Object.keys(errors).length ? { data: null, errors } : out;
    },
    simpan: (conn, data, ctx) => upsertByKode(conn, { table: 'sdm_pegawai', kodeCol: 'nip', data, ctx }),
  },

  pemasok: {
    nama: 'Pemasok / PBF',
    keterangan: 'Distributor obat (PBF), alkes, & pemasok umum. Simpan no. izin & masa berlakunya untuk peringatan izin kedaluwarsa.',
    izin: ['logistik.pemasok'],
    maksBaris: 5_000,
    kolom: [
      { key: 'kode', label: 'Kode', wajib: true, contoh: 'PBF001' },
      { key: 'nama', label: 'Nama', wajib: true, contoh: 'PT Kimia Farma Trading & Distribution' },
      { key: 'kategori', label: 'Kategori', ket: 'PBF_OBAT / PBF_ALKES / UMUM / JASA' },
      { key: 'npwp', label: 'NPWP', identitas: true, nolDepan: true },
      { key: 'alamat', label: 'Alamat' },
      { key: 'kota', label: 'Kota' },
      { key: 'telepon', label: 'Telepon', identitas: true },
      { key: 'email', label: 'Email' },
      { key: 'kontak_nama', label: 'Nama kontak' },
      { key: 'bank_nama', label: 'Bank' },
      { key: 'bank_rekening', label: 'No. rekening', identitas: true, nolDepan: true },
      { key: 'bank_atas_nama', label: 'Atas nama rekening' },
      { key: 'termin_hari', label: 'Termin (hari)', tipe: 'angka' },
      { key: 'no_izin', label: 'No. izin PBF' },
      { key: 'izin_berlaku', label: 'Izin berlaku s.d.', tipe: 'tanggal' },
      { key: 'aktif', label: 'Aktif', tipe: 'bool' },
    ],
    kunci: (r) => String(r.kode ?? '').toUpperCase(),
    validasi: (row) => zodCek(pemasokSchema, { ...row, kategori: row.kategori?.toUpperCase() }),
    simpan: (conn, data, ctx) => upsertByKode(conn, { table: 'pemasok', data, ctx }),
  },

  // ---------------------------------------------------------------------------
  coa: {
    nama: 'Bagan Akun (COA)',
    keterangan:
      'Akun buku besar SAK EP. Akun induk ditulis dengan KODE (harus ada di database atau di baris sebelumnya). Akun yang sudah ada hanya diperbarui nama, kategori, arus kas, status, & keterangan.',
    izin: ['akuntansi.master'],
    maksBaris: 5_000,
    kolom: [
      { key: 'kode', label: 'Kode akun', wajib: true, ket: 'format 1-1101', contoh: '1-1101' },
      { key: 'nama', label: 'Nama akun', wajib: true, contoh: 'Kas Besar' },
      { key: 'induk_kode', label: 'Kode akun induk', contoh: '1-11' },
      { key: 'tipe', label: 'Tipe', wajib: true, ket: 'ASET / LIABILITAS / EKUITAS / PENDAPATAN / BEBAN', contoh: 'ASET' },
      { key: 'saldo_normal', label: 'Saldo normal', wajib: true, ket: 'D / K', contoh: 'D' },
      { key: 'kategori', label: 'Kategori', wajib: true, ket: 'ASET_LANCAR / ASET_TIDAK_LANCAR / LIABILITAS_PENDEK / LIABILITAS_PANJANG / EKUITAS / PKL / PENDAPATAN_USAHA / PENDAPATAN_LAIN / BEBAN_POKOK / BEBAN_USAHA / BEBAN_LAIN', contoh: 'ASET_LANCAR' },
      { key: 'fungsi_beban', label: 'Fungsi beban', ket: 'POKOK_PELAYANAN / ADMINISTRASI_UMUM / LAIN (khusus beban)' },
      { key: 'arus_kas', label: 'Arus kas', ket: 'KAS / OPERASI / NONKAS / INVESTASI / PENDANAAN / LABA', contoh: 'KAS' },
      { key: 'is_header', label: 'Akun induk (header)', tipe: 'bool' },
      { key: 'aktif', label: 'Aktif', tipe: 'bool' },
      { key: 'keterangan', label: 'Keterangan' },
    ],
    kunci: (r) => String(r.kode ?? ''),
    async siapkan(conn) {
      return { akun: await peta(conn, 'SELECT id, kode FROM akun') };
    },
    validasi(row, ctx) {
      const up = (v) => (typeof v === 'string' ? v.toUpperCase() : v);
      const out = zodCek(akunSchema, { ...row, induk_id: null, tipe: up(row.tipe), saldo_normal: up(row.saldo_normal), kategori: up(row.kategori), fungsi_beban: row.fungsi_beban ? up(row.fungsi_beban) : null, arus_kas: up(row.arus_kas) });
      if (row.induk_kode && !ctx.akun.has(String(row.induk_kode)) && !ctx.kodeBerkas.has(String(row.induk_kode))) {
        out.errors.induk_kode = `Akun induk "${row.induk_kode}" tidak ada di database maupun di berkas`;
      }
      if (Object.keys(out.errors).length) return { data: null, errors: out.errors };
      out.data._induk_kode = row.induk_kode ?? null;
      return out;
    },
    async simpan(conn, data, ctx) {
      const { _induk_kode, ...akun } = data;
      if (_induk_kode) {
        const induk = await queryOne('SELECT id FROM akun WHERE kode = ?', [_induk_kode], conn);
        if (!induk) throw new Error(`Akun induk ${_induk_kode} belum ada — letakkan baris induk di atas baris anak`);
        akun.induk_id = induk.id;
      }
      const ada = await queryOne('SELECT id FROM akun WHERE kode = ?', [akun.kode], conn);
      if (ada) {
        if (ctx.mode !== 'tambah_ubah') return { status: 'LEWATI', pesan: `Akun ${akun.kode} sudah ada` };
        const set = ['nama', 'kategori', 'fungsi_beban', 'arus_kas', 'aktif', 'keterangan'].filter((c) => akun[c] !== undefined);
        await query(`UPDATE akun SET ${set.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...set.map((c) => b01(akun[c])), ada.id], conn);
        return { status: 'UBAH', id: ada.id };
      }
      return upsertByKode(conn, { table: 'akun', data: akun, ctx, softDelete: false });
    },
  },

  'saldo-awal': {
    nama: 'Saldo Awal Akuntansi',
    keterangan:
      'Neraca saldo awal per tanggal migrasi. Total debit harus sama dengan total kredit; seluruh baris dibuat menjadi SATU jurnal SALDO_AWAL berstatus POSTED. Isi tanggal saldo awal di formulir impor.',
    izin: ['akuntansi.jurnal'],
    perluTanggal: true,
    maksBaris: 5_000,
    kolom: [
      { key: 'akun_kode', label: 'Kode akun', wajib: true, contoh: '1-1101' },
      { key: 'debit', label: 'Debit', tipe: 'angka', contoh: '25000000' },
      { key: 'kredit', label: 'Kredit', tipe: 'angka', contoh: '0' },
      { key: 'unit_kode', label: 'Kode unit (opsional)' },
      { key: 'keterangan', label: 'Keterangan' },
    ],
    kunci: (r) => `${r.akun_kode}|${r.unit_kode ?? ''}`,
    async siapkan(conn) {
      return {
        akun: await peta(conn, 'SELECT id, kode, nama, is_header, aktif FROM akun'),
        unit: await peta(conn, 'SELECT id, kode FROM unit WHERE deleted_at IS NULL'),
      };
    },
    validasi(row, ctx) {
      const out = zodCek(
        z.object({
          akun_kode: zx.str(20, 'Kode akun wajib diisi'),
          debit: zx.numOr(0, z.number().min(0, 'Tidak boleh negatif').max(999_999_999_999)), // sel kosong = 0
          kredit: zx.numOr(0, z.number().min(0, 'Tidak boleh negatif').max(999_999_999_999)),
          unit_kode: zx.optStr(20),
          keterangan: zx.optStr(255),
        }),
        row,
      );
      if (!out.data) return out;
      const a = ctx.akun.get(String(out.data.akun_kode).toUpperCase());
      if (!a) out.errors.akun_kode = `Akun "${out.data.akun_kode}" tidak ditemukan`;
      else if (a.is_header) out.errors.akun_kode = `Akun ${a.kode} adalah akun induk (header) — pakai akun rinci`;
      else if (!a.aktif) out.errors.akun_kode = `Akun ${a.kode} tidak aktif`;
      if ((out.data.debit > 0) === (out.data.kredit > 0)) out.errors.debit = 'Isi salah satu: debit ATAU kredit (lebih dari 0)';
      if (out.data.unit_kode && !ctx.unit.has(String(out.data.unit_kode).toUpperCase())) out.errors.unit_kode = `Unit "${out.data.unit_kode}" tidak ditemukan`;
      if (Object.keys(out.errors).length) return { data: null, errors: out.errors };
      return { data: { ...out.data, akunId: a.id, unitId: out.data.unit_kode ? ctx.unit.get(String(out.data.unit_kode).toUpperCase()).id : null }, errors: {} };
    },
    validasiBerkas(rows) {
      const sen = (n) => Math.round(Number(n) * 100);
      const d = rows.reduce((s, r) => s + sen(r.debit), 0);
      const k = rows.reduce((s, r) => s + sen(r.kredit), 0);
      if (d !== k) return [`Saldo awal tidak seimbang: total debit ${(d / 100).toLocaleString('id-ID')} ≠ total kredit ${(k / 100).toLocaleString('id-ID')}`];
      return [];
    },
    async simpanBerkas(conn, rows, ctx) {
      const ada = await queryOne("SELECT no_jurnal FROM jurnal WHERE jenis = 'SALDO_AWAL' AND ref_tipe = 'IMPOR_SALDO_AWAL' AND tanggal = ? AND status = 'POSTED' LIMIT 1", [ctx.tanggal], conn);
      if (ada) throw new Error(`Sudah ada jurnal saldo awal hasil impor per ${ctx.tanggal} (${ada.no_jurnal}). Batalkan jurnal tersebut sebelum mengimpor ulang.`);
      const j = await createJurnal(conn, {
        tanggal: ctx.tanggal,
        jenis: 'SALDO_AWAL',
        sumber: 'IMPOR',
        refTipe: 'IMPOR_SALDO_AWAL',
        refId: null,
        keterangan: `Saldo awal (impor ${ctx.namaBerkas})`,
        status: 'POSTED',
        userId: ctx.userId,
        linesInRupiah: true,
        lines: rows.map((r) => ({ akunId: r.data.akunId, unitId: r.data.unitId, debit: r.data.debit, kredit: r.data.kredit, keterangan: r.data.keterangan ?? 'Saldo awal' })),
      });
      return rows.map((r) => ({ baris: r.baris, status: 'TAMBAH', pesan: `jurnal ${j.no_jurnal}`, ref: r.data.akun_kode }));
    },
  },
};

/** Item tautan (bukan impor berkas) — ditampilkan di halaman Impor Data. */
export const TAUTAN_IMPOR = [
  {
    kode: 'wilayah',
    nama: 'Wilayah Administrasi (Kemendagri)',
    keterangan: 'Provinsi s.d. kelurahan/desa diperbarui lewat sinkronisasi dataset resmi, bukan unggah berkas.',
    href: '/sistem?tab=info',
    izin: ['sistem.kelola'],
  },
];
