/**
 * URUTAN PENJAMIN PER KUNJUNGAN (MULTI-PENJAMIN / COB BERJENJANG) — N2-03.
 *
 *   GET /kunjungan/:id/multi-penjamin   → { urutan, kunci, alasan_kunci, plafon_bawaan }
 *   PUT /kunjungan/:id/multi-penjamin   { penjamin: [...], alasan }  (kosong = kembali satu penjamin)
 *
 * Aturan:
 *  1. Minimal 2, maksimal 4 penjamin; penjamin tidak boleh ganda; urutan = posisi dalam daftar.
 *  2. Penjamin utama kunjungan (kunjungan.penjamin_id) WAJIB termasuk daftar. Bila ada penjamin
 *     BPJS Kesehatan, ia HARUS penjamin utama kunjungan (SEP, klaim INA-CBG & piutang klaim mengikuti
 *     penjamin utama).
 *  3. Kasus KLL/KK yang ditautkan harus milik pasien yang sama & tidak dibatalkan.
 *  4. Plafon tidak dikirim (undefined) → plafon bawaan penjamin_plafon_cob sesuai jenis kasus;
 *     null = tanpa plafon (dibatasi kontrak/sisa saja).
 *  5. Tagihan FINAL/LUNAS → ditolak (buka kembali di kasir). Tagihan TERBUKA: invoice/pembayaran
 *     online menunggu → ditolak; porsi lama dihapus & ditanggung dinolkan (dihitung ulang saat final).
 *  6. Setiap perubahan dicatat di kunjungan_penjamin_riwayat (append-only) + audit.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { assertNilaiBolehBerubah } from '../billing/billing.service.js';
import { daftarCob, hapusPorsi } from '../billing/porsi-penjamin.js';

export const MAKS_PENJAMIN = 4;
const KASUS_KE_PLAFON = { KLL: 'KLL', KK: 'KK', KLL_KK: null };

const ringkas = (rows) =>
  rows.map((r) => ({
    urutan: r.urutan,
    penjamin_id: Number(r.penjamin_id),
    kasus_id: r.kasus_id ?? null,
    plafon: r.plafon == null ? null : Number(r.plafon),
    kecuali_selisih_kelas: Boolean(r.kecuali_selisih_kelas),
    no_jaminan: r.no_jaminan ?? null,
  }));

/** Status kunci (boleh diubah?) berdasarkan tagihan kunjungan. */
async function statusKunci(conn, kunjunganId) {
  const t = await queryOne('SELECT id, no_tagihan, status FROM tagihan WHERE kunjungan_id = ?', [kunjunganId], conn);
  if (t && ['FINAL', 'LUNAS'].includes(t.status)) return { kunci: true, alasan: `Tagihan ${t.no_tagihan} sudah ${t.status === 'LUNAS' ? 'lunas' : 'difinalkan'} — buka kembali di kasir untuk mengubah urutan penjamin`, tagihan: t };
  return { kunci: false, alasan: null, tagihan: t };
}

export async function getCob(kunjunganId) {
  const k = await queryOne('SELECT id, pasien_id, penjamin_id, status FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) throw NotFound('Kunjungan');
  const [urutan, kunci, plafon] = await Promise.all([
    daftarCob(undefined, kunjunganId),
    statusKunci(undefined, kunjunganId),
    query('SELECT c.penjamin_id, c.jenis_kasus, c.plafon, c.keterangan, pj.nama AS penjamin_nama FROM penjamin_plafon_cob c JOIN penjamin pj ON pj.id = c.penjamin_id'),
  ]);
  return { kunjungan_id: k.id, penjamin_utama_id: k.penjamin_id, urutan, kunci: kunci.kunci || k.status === 'BATAL', alasan_kunci: k.status === 'BATAL' ? 'Kunjungan dibatalkan' : kunci.alasan, plafon_bawaan: plafon };
}

/**
 * Simpan urutan penjamin.
 * @param {number} kunjunganId
 * @param {{ penjamin: Array<{penjamin_id:number, kasus_id?:number|null, plafon?:number|null, kecuali_selisih_kelas?:boolean,
 *           no_jaminan?:string|null, tanggal_jaminan?:string|null, keterangan?:string|null}>, alasan:string }} b
 */
export async function simpanCob(kunjunganId, b, userId) {
  return transaction(async (conn) => {
    const k = await queryOne('SELECT id, pasien_id, penjamin_id, status FROM kunjungan WHERE id = ? FOR UPDATE', [kunjunganId], conn);
    if (!k) throw NotFound('Kunjungan');
    if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
    const daftar = b.penjamin;
    if (daftar.length === 1) throw ValidationError({ penjamin: 'Multi-penjamin minimal 2 penjamin — untuk satu penjamin kosongkan daftar (gunakan Ubah Penjamin)' });
    if (daftar.length > MAKS_PENJAMIN) throw ValidationError({ penjamin: `Maksimal ${MAKS_PENJAMIN} penjamin` });
    const ids = daftar.map((d) => Number(d.penjamin_id));
    if (new Set(ids).size !== ids.length) throw ValidationError({ penjamin: 'Penjamin tidak boleh ganda' });

    if (daftar.length) {
      const pj = await query('SELECT id, nama, jenis, aktif, deleted_at FROM penjamin WHERE id IN (?)', [ids], conn);
      for (const [i, id] of ids.entries()) {
        const p = pj.find((x) => Number(x.id) === id);
        if (!p || !p.aktif || p.deleted_at) throw ValidationError({ [`penjamin.${i}.penjamin_id`]: 'Penjamin tidak ditemukan / tidak aktif' });
        if (p.jenis === 'UMUM') throw ValidationError({ [`penjamin.${i}.penjamin_id`]: 'Pasien umum/pribadi bukan penjamin — sisa tagihan otomatis menjadi bagian pasien' });
      }
      if (!ids.includes(Number(k.penjamin_id))) throw ValidationError({ penjamin: 'Penjamin utama kunjungan wajib termasuk dalam urutan (ubah penjamin utama lebih dulu bila perlu)' });
      const bpjs = pj.filter((p) => p.jenis === 'BPJS');
      if (bpjs.length > 1) throw ValidationError({ penjamin: 'Hanya boleh satu penjamin BPJS Kesehatan' });
      if (bpjs.length && Number(bpjs[0].id) !== Number(k.penjamin_id)) {
        throw ValidationError({ penjamin: 'BPJS Kesehatan dalam urutan harus menjadi penjamin utama kunjungan (SEP & klaim INA-CBG mengikuti penjamin utama)' });
      }
      for (const [i, d] of daftar.entries()) {
        if (d.kecuali_selisih_kelas && pj.find((p) => Number(p.id) === Number(d.penjamin_id))?.jenis !== 'BPJS') {
          throw ValidationError({ [`penjamin.${i}.kecuali_selisih_kelas`]: 'Pengecualian selisih naik kelas hanya untuk penjamin BPJS Kesehatan' });
        }
        if (d.kasus_id) {
          const ks = await queryOne('SELECT id, pasien_id, jenis, status FROM penjaminan_kasus WHERE id = ?', [d.kasus_id], conn);
          if (!ks || Number(ks.pasien_id) !== Number(k.pasien_id)) throw ValidationError({ [`penjamin.${i}.kasus_id`]: 'Kasus tidak ditemukan untuk pasien ini' });
          if (ks.status === 'BATAL') throw ValidationError({ [`penjamin.${i}.kasus_id`]: 'Kasus sudah dibatalkan' });
          d._jenisKasus = ks.jenis;
        }
      }
    }

    const kunci = await statusKunci(conn, kunjunganId);
    if (kunci.kunci) throw new AppError(409, 'TAGIHAN_FINAL', kunci.alasan, { tagihan_id: kunci.tagihan.id, status: kunci.tagihan.status });

    const sebelum = ringkas(await daftarCob(conn, kunjunganId));
    // Plafon bawaan bila tidak dikirim.
    for (const d of daftar) {
      if (d.plafon !== undefined) continue;
      // Preferensi: jenis kasus yang ditautkan → LAINNYA; tanpa kasus: LAINNYA → KLL → KK.
      const jenis = d._jenisKasus ? KASUS_KE_PLAFON[d._jenisKasus] : null;
      const urutanPilih = jenis ? [jenis, 'LAINNYA'] : d._jenisKasus === 'KLL_KK' ? ['KLL', 'KK', 'LAINNYA'] : ['LAINNYA', 'KLL', 'KK'];
      const opsi = await query('SELECT jenis_kasus, plafon FROM penjamin_plafon_cob WHERE penjamin_id = ?', [d.penjamin_id], conn);
      const def = urutanPilih.map((j) => opsi.find((o) => o.jenis_kasus === j)).find(Boolean);
      d.plafon = def ? Number(def.plafon) : null;
    }
    const sesudah = daftar.map((d, i) => ({
      urutan: i + 1,
      penjamin_id: Number(d.penjamin_id),
      kasus_id: d.kasus_id ?? null,
      plafon: d.plafon ?? null,
      kecuali_selisih_kelas: Boolean(d.kecuali_selisih_kelas),
      no_jaminan: d.no_jaminan ?? null,
    }));
    const berubahNilai = JSON.stringify(sebelum) !== JSON.stringify(sesudah);
    const berubahInfo = daftar.length > 0; // tanggal/keterangan jaminan selalu disimpan ulang
    if (!berubahNilai && !berubahInfo) return { berubah: false, urutan: await daftarCob(conn, kunjunganId) };

    if (berubahNilai && kunci.tagihan) await assertNilaiBolehBerubah(conn, kunci.tagihan.id);
    await query('DELETE FROM kunjungan_penjamin_cob WHERE kunjungan_id = ?', [kunjunganId], conn);
    for (const [i, d] of daftar.entries()) {
      await query(
        `INSERT INTO kunjungan_penjamin_cob (kunjungan_id, urutan, penjamin_id, kasus_id, plafon, kecuali_selisih_kelas, no_jaminan, tanggal_jaminan, keterangan, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [kunjunganId, i + 1, d.penjamin_id, d.kasus_id ?? null, d.plafon ?? null, d.kecuali_selisih_kelas ? 1 : 0, d.no_jaminan ?? null, d.tanggal_jaminan ?? null, d.keterangan ?? null, userId],
        conn,
      );
    }
    // Tagihan TERBUKA: porsi lama tidak berlaku lagi → dihitung ulang saat finalisasi / "Hitung ulang porsi".
    if (berubahNilai && kunci.tagihan?.status === 'TERBUKA') {
      await hapusPorsi(conn, kunci.tagihan.id);
      await query('UPDATE tagihan SET ditanggung = 0 WHERE id = ?', [kunci.tagihan.id], conn);
    }
    let riwayatId = null;
    if (berubahNilai) {
      const r = await query(
        'INSERT INTO kunjungan_penjamin_riwayat (kunjungan_id, sebelum, sesudah, alasan, tagihan_id, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        [kunjunganId, JSON.stringify({ multi_penjamin: sebelum }), JSON.stringify({ multi_penjamin: sesudah }), String(b.alasan).trim().slice(0, 255), kunci.tagihan?.id ?? null, userId ?? null],
        conn,
      );
      riwayatId = r.insertId;
    }
    return { berubah: berubahNilai, riwayat_id: riwayatId, sebelum, sesudah, urutan: await daftarCob(conn, kunjunganId) };
  });
}

/**
 * Dipanggil kunjungan.penjamin.js saat penjamin utama diubah: bila kunjungan memakai multi-penjamin,
 * penjamin utama baru wajib ada di urutan (ubah urutan dulu) — mencegah porsi/piutang salah penjamin.
 */
export async function assertPenjaminUtamaDalamCob(conn, kunjunganId, penjaminBaruId) {
  const rows = await query('SELECT penjamin_id FROM kunjungan_penjamin_cob WHERE kunjungan_id = ?', [kunjunganId], conn);
  if (rows.length && !rows.some((r) => Number(r.penjamin_id) === Number(penjaminBaruId))) {
    throw ValidationError({ penjamin_id: 'Kunjungan memakai multi-penjamin — tambahkan penjamin ini ke urutan multi-penjamin terlebih dahulu (atau kosongkan multi-penjamin)' });
  }
}
