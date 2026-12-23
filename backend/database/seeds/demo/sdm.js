/**
 * AKUN PENGGUNA DEMO + DATA SDM (pegawai, kredensial STR/SIP, jadwal dinas perawat).
 */
import * as D from './data.js';
import { log, tambahHari, hariIniNyata, sekarangNyata, fmtTgl } from './lib.js';

const namaLengkap = (n) => `${n.gd ? `${n.gd} ` : ''}${n.nama}${n.gb ? `, ${n.gb}` : ''}`;

/** Daftar akun demo (dipakai juga untuk tabel ringkasan di akhir). */
export function daftarAkun() {
  return [
    ...D.NAKES.map((n) => ({ username: n.user, nama: namaLengkap(n), peran: n.peran, nakes: n.kode, unit: n.unit, n })),
    ...D.PEGAWAI_LAIN.map((p) => ({ username: p.user, nama: p.gb ? `${p.nama}, ${p.gb}` : p.nama, peran: p.peran, nakes: null, unit: p.unit, p })),
  ];
}

export async function seedAkunDanSdm(ctx) {
  const { db, admin, langkah, api } = ctx;

  log.judul('Akun pengguna demo');
  const akun = daftarAkun();
  for (const [i, a] of akun.entries()) {
    const r = await langkah(`pengguna:${a.username}`, 'pengguna', async () => {
      const ada = await db.idDari('pengguna', 'username', a.username);
      if (ada) return ada;
      const peranId = await db.idDari('peran', 'kode', a.peran);
      if (!peranId) throw new Error(`Peran ${a.peran} tidak ditemukan — jalankan npm run db:seed terlebih dahulu`);
      return (await admin.post('/pengguna', {
        username: a.username,
        nama: a.nama,
        email: `${a.username.replace(/\./g, '_')}@demo.rs-contoh.id`,
        no_hp: `08120000${String(3001 + i).padStart(4, '0')}`,
        peran_id: peranId,
        nakes_id: a.nakes ? await ctx.nakesId(a.nakes) : null,
        password: api.password,
        aktif: true,
      })).id;
    });
    (r.baru ? log.ok : log.lewat)(`${a.username.padEnd(14)} ${a.peran}`);
  }

  // Penugasan depo farmasi (farmasi/akses-depo.js): petugas farmasi hanya mengolah depo unit kerjanya
  // (apt.fajar → Depo RJ, apt.meilani → Depo RI & IGD, ttk.dimas → Gudang Farmasi).
  for (const a of akun.filter((x) => ['APOTEKER', 'KEPALA_FARMASI'].includes(x.peran) && x.unit)) {
    const r = await langkah(`penugasan-depo:${a.username}`, 'penugasan_depo', async () => {
      const uid = await db.idDari('pengguna', 'username', a.username);
      const unit = await ctx.unitId(a.unit);
      await admin.patch(`/pengguna/${uid}`, { unit_ids: [unit] });
      return { id: null, pengguna_id: uid, unit_id: unit };
    });
    (r.baru ? log.ok : log.lewat)(`Penugasan depo ${a.username} → ${a.unit}`);
  }

  log.judul('Data pegawai (SDM) & kredensial STR/SIP');
  const sdm = api.sebagai('sdm.andreas');
  const jabatan = Object.fromEntries((await db.q('SELECT kode, id FROM sdm_jabatan')).map((r) => [r.kode, r.id]));
  for (const j of D.JABATAN_TAMBAHAN) {
    if (!jabatan[j.kode]) {
      const r = await langkah(`sdm-jabatan:${j.kode}`, 'sdm_jabatan', async () => (await sdm.post('/sdm/master/jabatan', { ...j, aktif: true })).id);
      jabatan[j.kode] = r.id;
    }
  }
  const hariIni = hariIniNyata();
  for (const [i, a] of akun.entries()) {
    const src = a.n ?? a.p;
    const nip = a.n ? `DEMO-${String(i + 1).padStart(3, '0')}` : src.nip;
    const masukTahun = 2012 + (i % 12);
    const r = await langkah(`pegawai:${nip}`, 'sdm_pegawai', async () => {
      const ada = await db.satu('SELECT id FROM sdm_pegawai WHERE nip = ? AND deleted_at IS NULL', [nip]);
      if (ada) return ada.id;
      return (await sdm.post('/sdm/pegawai', {
        nip,
        nama: src.nama,
        gelar_depan: src.gd ?? null,
        gelar_belakang: src.gb ?? null,
        jenis_kelamin: src.jk,
        tempat_lahir: ['Medan', 'Pematangsiantar', 'Binjai', 'Padang', 'Yogyakarta', 'Denpasar', 'Makassar'][i % 7],
        tanggal_lahir: src.lahir,
        agama: ['ISLAM', 'KRISTEN_PROTESTAN', 'KATOLIK', 'ISLAM', 'HINDU', 'BUDDHA'][i % 6],
        status_kawin: i % 3 === 0 ? 'BELUM_KAWIN' : 'KAWIN',
        ptkp: i % 3 === 0 ? 'TK/0' : 'K/1',
        no_hp: `08120000${String(3001 + i).padStart(4, '0')}`,
        email: `${a.username.replace(/\./g, '_')}@demo.rs-contoh.id`,
        alamat: `Jl. Contoh Pegawai No. ${10 + i}, Kota Medan`,
        status_kepegawaian: a.n?.profesi === 'DOKTER_SPESIALIS' ? 'MITRA' : i % 4 === 0 ? 'KONTRAK' : 'TETAP',
        tanggal_masuk: `${masukTahun}-${String((i % 12) + 1).padStart(2, '0')}-01`,
        unit_id: src.unit ? await ctx.unitId(src.unit) : null,
        jabatan_id: jabatan[src.jabatan] ?? null,
        nakes_id: a.nakes ? await ctx.nakesId(a.nakes) : null,
        pengguna_id: await db.idDari('pengguna', 'username', a.username),
        aktif: true,
      })).id;
    });
    if (!a.n) continue;
    // Kredensial: STR (berlaku seumur hidup, UU 17/2023) + SIP dengan masa berlaku.
    const nakes = await db.satu('SELECT no_str, no_sip, sip_berlaku FROM nakes WHERE kode = ?', [a.nakes]);
    await langkah(`kredensial:${nip}:STR`, 'sdm_kredensial', async () =>
      (await sdm.post('/sdm/kredensial', { pegawai_id: r.id, jenis: 'STR', nomor: nakes.no_str, instansi: 'Konsil Kesehatan Indonesia', tanggal_terbit: `${masukTahun - 1}-06-15`, berlaku_sampai: null, keterangan: 'STR berlaku seumur hidup' })).id,
    );
    await langkah(`kredensial:${nip}:SIP`, 'sdm_kredensial', async () =>
      (await sdm.post('/sdm/kredensial', { pegawai_id: r.id, jenis: 'SIP', nomor: nakes.no_sip, instansi: 'Dinas Kesehatan Kota Medan', tempat_praktik: 'RS Sehat Sejahtera', tanggal_terbit: tambahHari(nakes.sip_berlaku, -1825), berlaku_sampai: nakes.sip_berlaku })).id,
    );
  }
  const segera = await db.nilai('SELECT COUNT(*) FROM sdm_kredensial WHERE berlaku_sampai IS NOT NULL AND berlaku_sampai <= DATE_ADD(CURDATE(), INTERVAL 90 DAY) AND deleted_at IS NULL').catch(() => null);
  log.ok(`${akun.length} pegawai; kredensial STR + SIP untuk ${D.NAKES.length} nakes${segera ? ` (${segera} SIP segera habis ≤ 90 hari)` : ''}`);

  // ---------------------------------------------------------------------------
  log.judul('Jadwal dinas perawat (1 minggu berjalan)');
  const shift = Object.fromEntries((await sdm.get('/sdm/master/shift?limit=100')).map((s) => [s.kode, s.id]));
  const now = sekarangNyata();
  const senin = new Date(now);
  senin.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const tanggalMinggu = Array.from({ length: 7 }, (_, k) => {
    const d = new Date(senin);
    d.setDate(senin.getDate() + k);
    return fmtTgl(d);
  });
  const terbit = new Set();
  let sel = 0;
  for (const [kodeNakes, pola] of Object.entries(D.POLA_DINAS)) {
    const n = D.NAKES.find((x) => x.kode === kodeNakes);
    const pegawaiId = await db.nilai('SELECT id FROM sdm_pegawai WHERE nakes_id = ? AND deleted_at IS NULL', [await ctx.nakesId(kodeNakes)]);
    const unitId = await ctx.unitId(n.unit);
    for (const [k, kodeShift] of pola.entries()) {
      const tanggal = tanggalMinggu[k];
      const r = await langkah(`jadwal-dinas:${kodeNakes}:${tanggal}`, 'sdm_jadwal', async () => {
        await sdm.put('/sdm/jadwal/sel', { pegawai_id: pegawaiId, tanggal, unit_id: unitId, shift_ids: [shift[kodeShift]] });
        return { id: null, shift: kodeShift };
      });
      if (r.baru) sel++;
      terbit.add(`${unitId}|${tanggal.slice(0, 7)}`);
    }
  }
  for (const kunci of terbit) {
    const [unitId, bulan] = kunci.split('|');
    await sdm.post('/sdm/jadwal/terbit', { unit_id: Number(unitId), bulan }).catch((e) => log.peringatan(`Terbit jadwal ${bulan}: ${e.message}`));
  }
  log.ok(`${sel || 'Semua'} sel jadwal ${tanggalMinggu[0]} s.d. ${tanggalMinggu[6]} (Melati & IGD), status TERBIT`);
  void hariIni;
}
