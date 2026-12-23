/**
 * Pengumpul data fase KLINIS_LANJUT (Playbook Rawat Inap v6.0 lanjutan, N2-09) untuk satu kunjungan.
 * Hasil objek polos untuk builders/klinis-lanjut.js:
 *   riwayatKeluarga[] / tujuan[] / risiko[]  kunjungan_terkode RIWAYAT_KELUARGA / TUJUAN_PERAWATAN / PENILAIAN_RISIKO
 *   obatRumah[]       rekonsiliasi obat ADMISI bersumber OBAT_RUMAH / RUJUKAN (+ KFA barang tertaut)
 *   pemberian[]       eMAR berstatus DIBERIKAN (+ KFA)
 *   asesmenMedis      asesmen awal medis terakhir (rps, thorax, abdomen, kesadaran)
 *   asesmenKeperawatan asesmen awal keperawatan terakhir (status psikologis)
 *   rencanaPulang     form RENCANA_PULANG terakhir
 *   mpp               kasus MPP (rencana pulang, estimasi pulang, rencana)
 */
import { query, queryOne } from '../../db/pool.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { RENCANA_PULANG_MPP } from '../mpp/mpp.konstanta.js';

const orang = (ihs, nama) => ({ ihs: ihs ?? null, nama: nama ?? null });
const json = (v) => {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
/** Batas wajar baris per kunjungan (rawat inap panjang) agar bundle tidak membengkak. */
const MAKS_EMAR = 1500;

async function asesmenTerakhir(kunjunganId, kode) {
  const a = await queryOne(
    `SELECT a.id, a.waktu, a.data, n.ihs_id AS penulis_ihs, ${NAMA_NAKES_SQL('n')} AS penulis_nama
       FROM asesmen a JOIN form_template ft ON ft.id = a.template_id LEFT JOIN nakes n ON n.id = a.petugas_id
      WHERE a.kunjungan_id = ? AND ft.kode = ? AND a.deleted_at IS NULL ORDER BY a.waktu DESC, a.id DESC LIMIT 1`,
    [kunjunganId, kode],
  );
  if (!a) return null;
  const data = json(a.data);
  return data ? { id: a.id, waktu: a.waktu, data, penulis: orang(a.penulis_ihs, a.penulis_nama) } : null;
}

/** @param {{ id:number, jenis:string }} k */
export async function loadKlinisLanjut(k) {
  const [terkode, obatRumah, pemberian, asesmenMedis, asesmenKeperawatan, rencanaPulang, mpp] = await Promise.all([
    query(
      `SELECT t.id, t.jenis, t.sistem, t.kode, t.display, t.teks, t.waktu, t.luaran_kode, t.luaran_display, t.kualitatif,
              n.ihs_id AS nakes_ihs, ${NAMA_NAKES_SQL('n')} AS nakes_nama
         FROM kunjungan_terkode t LEFT JOIN nakes n ON n.id = t.nakes_id
        WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL AND t.jenis IN ('RIWAYAT_KELUARGA','TUJUAN_PERAWATAN','PENILAIAN_RISIKO')
        ORDER BY t.waktu, t.id`,
      [k.id],
    ),
    query(
      `SELECT r.id, r.nama_obat, r.dosis, r.frekuensi, r.rute, r.sumber, r.keputusan, r.catatan, r.created_at AS waktu,
              b.kfa_kode AS kfa, b.nama AS barang_nama
         FROM rekonsiliasi_obat r LEFT JOIN barang b ON b.id = r.barang_id
        WHERE r.kunjungan_id = ? AND r.tahap = 'ADMISI' AND r.sumber IN ('OBAT_RUMAH','RUJUKAN') AND r.deleted_at IS NULL
        ORDER BY r.id`,
      [k.id],
    ),
    query(
      `SELECT e.id, e.resep_item_id, e.nama_obat, e.dosis, e.rute, e.waktu_beri,
              b.kfa_kode AS kfa, b.nama AS barang_nama, b.bentuk, n.ihs_id AS petugas_ihs, ${NAMA_NAKES_SQL('n')} AS petugas_nama
         FROM emar e JOIN barang b ON b.id = e.barang_id LEFT JOIN nakes n ON n.id = e.petugas_id
        WHERE e.kunjungan_id = ? AND e.status = 'DIBERIKAN' AND e.waktu_beri IS NOT NULL
        ORDER BY e.waktu_beri, e.id LIMIT ${MAKS_EMAR}`,
      [k.id],
    ),
    asesmenTerakhir(k.id, 'ASESMEN_AWAL_MEDIS'),
    asesmenTerakhir(k.id, 'ASESMEN_AWAL_KEPERAWATAN'),
    asesmenTerakhir(k.id, 'RENCANA_PULANG'),
    queryOne(
      `SELECT m.id, m.rencana, m.rencana_pulang, m.estimasi_pulang, m.updated_at AS waktu, n.ihs_id AS penulis_ihs, ${NAMA_NAKES_SQL('n')} AS penulis_nama
         FROM mpp_kasus m LEFT JOIN pengguna pg ON pg.id = m.mpp_pengguna_id LEFT JOIN nakes n ON n.id = pg.nakes_id
        WHERE m.kunjungan_id = ? AND m.status <> 'TIDAK_PERLU'`,
      [k.id],
    ),
  ]);
  const label = new Map(RENCANA_PULANG_MPP.map((x) => [x.kode, x.label]));
  const nakes = (t) => ({ ...t, nakes: orang(t.nakes_ihs, t.nakes_nama) });
  return {
    riwayatKeluarga: terkode.filter((t) => t.jenis === 'RIWAYAT_KELUARGA').map(nakes),
    tujuan: terkode.filter((t) => t.jenis === 'TUJUAN_PERAWATAN').map(nakes),
    risiko: terkode.filter((t) => t.jenis === 'PENILAIAN_RISIKO').map(nakes),
    obatRumah,
    pemberian: pemberian.map((e) => ({ ...e, petugas: orang(e.petugas_ihs, e.petugas_nama) })),
    asesmenMedis,
    asesmenKeperawatan,
    rencanaPulang,
    mpp: mpp
      ? {
          id: mpp.id,
          rencana: mpp.rencana,
          estimasi_pulang: mpp.estimasi_pulang ? String(mpp.estimasi_pulang).slice(0, 10) : null, // pool: dateStrings
          rencana_pulang: (json(mpp.rencana_pulang) ?? []).map((kd) => label.get(kd) ?? String(kd)),
          waktu: mpp.waktu,
          penulis: orang(mpp.penulis_ihs, mpp.penulis_nama),
        }
      : null,
  };
}
