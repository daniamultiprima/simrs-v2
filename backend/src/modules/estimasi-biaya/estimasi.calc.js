/**
 * PERHITUNGAN ESTIMASI BIAYA (N2-27) — fungsi MURNI (tanpa database) agar mudah diuji.
 *
 * Masukan: item yang SUDAH berharga (tarif aktual dibaca service dari tarif_layanan / kamar / paket)
 * dengan rentang jumlah & harga (min–maks), plus konteks penjamin. Keluaran: dua skenario (MIN & MAKS)
 * dengan invarian yang sama seperti tagihan: diskon + ditanggung + bagian_pasien === total.
 *
 * Mode penjamin:
 *   UMUM          → seluruhnya dibayar pasien.
 *   KONTRAK       → aturan kontrak penjamin dihitung dengan fungsi yang SAMA dengan kasir
 *                   (modules/kontrak/kontrak.calc.js#hitungKontrak: eksklusi, selisih hak kelas kamar,
 *                   diskon per kategori, plafon kunjungan & sisa plafon tahunan, risk sharing POJK 36/2025).
 *                   Item yang ditandai petugas "tidak dijamin" dikeluarkan lebih dulu → bagian pasien.
 *   TANPA_KONTRAK → penjamin berkontrak tetapi kontrak tidak aktif / pasien bukan peserta: jaminan belum
 *                   dapat dipastikan → seluruhnya dihitung sebagai bagian pasien + peringatan.
 *   JKN           → pelayanan sesuai hak kelas dijamin paket INA-CBG (tidak ada iur biaya), kecuali item
 *                   yang ditandai tidak dijamin; naik kelas rawat inap: selisih PMK 3/2023 Ps. 48
 *                   (modules/klaim-elektronik/naik-kelas.js#hitungSelisihRi) dengan perkiraan tarif INA-CBG.
 */
import { hitungKontrak } from '../kontrak/kontrak.calc.js';
import { hitungSelisihRi } from '../klaim-elektronik/naik-kelas.js';

const rp = (n) => Math.round(Number(n ?? 0));

/** Kategori layanan master → kategori (sumber) tagihan, selaras dengan modul RME/penunjang. */
export function sumberDariKategori(kategori) {
  if (['LAB', 'PA', 'MIKRO'].includes(kategori)) return 'LAB';
  if (kategori === 'RADIOLOGI') return 'RADIOLOGI';
  if (kategori === 'ADMINISTRASI') return 'ADMINISTRASI';
  if (kategori === 'KAMAR') return 'KAMAR';
  return 'TINDAKAN';
}

/** Aturan eksklusi kontrak berlaku untuk item? (logika sama dengan kontrak.calc.js). */
function cocokEksklusi(eksklusi, it) {
  return (eksklusi ?? []).some(
    (e) =>
      (e.jenis === 'LAYANAN' && e.layanan_id && Number(e.layanan_id) === Number(it.layanan_id)) ||
      (e.jenis === 'BARANG' && e.barang_id && Number(e.barang_id) === Number(it.barang_id)) ||
      (e.jenis === 'SUMBER' && e.sumber && e.sumber === it.sumber),
  );
}

const subtotal = (it, s) => rp(Number(s === 'min' ? it.qty_min : it.qty_maks) * Number(s === 'min' ? it.harga_min : it.harga_maks));

/**
 * @param {Array<{ key:string|number, deskripsi:string, sumber:string, layanan_id?:number|null, barang_id?:number|null,
 *                 qty_min:number, qty_maks:number, harga_min:number, harga_maks:number, tidak_dijamin?:boolean }>} items
 * @param {{ mode:'UMUM'|'KONTRAK'|'TANPA_KONTRAK'|'JKN', alasan?:string|null,
 *           kontrak?: { diskon?:any[], eksklusi?:any[], plafonKunjungan?:number|null, sisaPlafonTahunan?:number|null,
 *                       tarifHakKamar?:number|null, riskSharing?:object|null }|null,
 *           jkn?: { rawatInap:boolean, hak?:string|null, naik?:string|null, tarif?:{kelas_1?:number|null, kelas_2?:number|null}|null, pct?:number }|null }} ctx
 * @returns {{ min:object, maks:object, items:Array<object>, peringatan:string[], error?:string }}
 */
export function hitungEstimasi(items, ctx) {
  const peringatan = [];
  const rows = items.map((it) => ({ ...it, subtotal_min: subtotal(it, 'min'), subtotal_maks: subtotal(it, 'maks') }));
  const jumlah = (arr, s) => arr.reduce((a, it) => a + (s === 'min' ? it.subtotal_min : it.subtotal_maks), 0);
  const manualTak = rows.filter((it) => it.tidak_dijamin);
  const dijaminKandidat = rows.filter((it) => !it.tidak_dijamin);

  const statusItem = (it, status, keterangan) => ({ ...it, status_jaminan: status, keterangan_jaminan: keterangan ?? null });
  const skenarioPasienSemua = (s) => {
    const total = jumlah(rows, s);
    return { total, diskon: 0, ditanggung: 0, bagian_pasien: total, rincian: null };
  };

  if (ctx.mode === 'UMUM') {
    return { min: skenarioPasienSemua('min'), maks: skenarioPasienSemua('maks'), items: rows.map((it) => statusItem(it, 'BAYAR_SENDIRI', 'Pasien umum (bayar sendiri)')), peringatan };
  }

  if (ctx.mode === 'TANPA_KONTRAK') {
    const alasan = ctx.alasan ?? 'Jaminan belum dapat dipastikan';
    peringatan.push(`${alasan}. Seluruh biaya dihitung sebagai bagian pasien sampai penjamin menerbitkan surat jaminan.`);
    return { min: skenarioPasienSemua('min'), maks: skenarioPasienSemua('maks'), items: rows.map((it) => statusItem(it, 'BELUM_DIPASTIKAN', alasan)), peringatan };
  }

  if (ctx.mode === 'KONTRAK') {
    const k = ctx.kontrak ?? {};
    const skenario = (s) => {
      const tak = jumlah(manualTak, s);
      const hk = hitungKontrak(
        dijaminKandidat.map((it) => ({
          id: it.key,
          sumber: it.sumber,
          qty: s === 'min' ? it.qty_min : it.qty_maks,
          harga: s === 'min' ? it.harga_min : it.harga_maks,
          subtotal: s === 'min' ? it.subtotal_min : it.subtotal_maks,
          layanan_id: it.layanan_id ?? null,
          barang_id: it.barang_id ?? null,
          deskripsi: it.deskripsi,
        })),
        k,
      );
      return { total: hk.total + tak, diskon: hk.diskon, ditanggung: hk.ditanggung, bagian_pasien: hk.bagian_pasien + tak, rincian: { ...hk.rincian, tidak_dijamin_petugas: tak } };
    };
    const min = skenario('min');
    const maks = skenario('maks');
    if (maks.rincian.kelebihan_plafon > 0) peringatan.push('Perkiraan biaya dapat melebihi plafon penjamin — kelebihan menjadi bagian pasien.');
    if (maks.rincian.risk_sharing?.nominal > 0) peringatan.push('Polis menerapkan risk sharing (POJK 36/2025): sebagian klaim menjadi bagian pasien.');
    const out = rows.map((it) => {
      if (it.tidak_dijamin) return statusItem(it, 'TIDAK_DITANGGUNG', 'Tidak dijamin (ditandai petugas)');
      if (cocokEksklusi(k.eksklusi, it)) return statusItem(it, 'TIDAK_DITANGGUNG', 'Dikecualikan kontrak penjamin');
      if (it.sumber === 'KAMAR' && k.tarifHakKamar != null && Number(it.harga_maks) > Number(k.tarifHakKamar)) {
        return statusItem(it, 'SEBAGIAN', `Tarif kamar di atas hak kelas (hak Rp ${rp(k.tarifHakKamar).toLocaleString('id-ID')}/hari) — selisih dibayar pasien`);
      }
      return statusItem(it, 'DITANGGUNG', 'Dijamin kontrak (dapat dibatasi plafon)');
    });
    return { min, maks, items: out, peringatan };
  }

  if (ctx.mode === 'JKN') {
    const j = ctx.jkn ?? { rawatInap: false };
    let selisih = 0;
    let rumus = null;
    if (j.naik) {
      if (!j.rawatInap) return { error: 'Naik kelas JKN hanya untuk rawat inap', min: null, maks: null, items: [], peringatan };
      const r = hitungSelisihRi({ hak: j.hak, naik: j.naik, tarif: j.tarif ?? null, pct: j.pct });
      if (!r.boleh) return { error: r.alasan ?? 'Naik kelas tidak diperbolehkan', min: null, maks: null, items: [], peringatan };
      if (r.selisih == null) return { error: 'Isi perkiraan tarif INA-CBG kelas 1 (dan kelas 2 bila hak kelas 2) untuk menghitung selisih naik kelas', min: null, maks: null, items: [], peringatan };
      selisih = rp(r.selisih);
      rumus = r.rumus;
      peringatan.push('Selisih naik kelas memakai PERKIRAAN tarif INA-CBG; nilai resmi ditetapkan setelah grouping klaim (E-Klaim).');
    }
    let dibatasi = false;
    const skenario = (s) => {
      const total = jumlah(rows, s);
      const tak = jumlah(manualTak, s);
      // Selisih naik kelas tidak melebihi bagian yang dijamin (tarif RS yang tersisa) — invarian
      // diskon + ditanggung + bagian_pasien = total tetap terjaga.
      const naik = Math.min(selisih, total - tak);
      if (naik < selisih) dibatasi = true;
      return { total, diskon: 0, ditanggung: total - tak - naik, bagian_pasien: tak + naik, rincian: { tidak_dijamin_petugas: tak, selisih_naik_kelas: naik, selisih_naik_kelas_rumus: selisih, rumus_naik_kelas: rumus } };
    };
    const min = skenario('min');
    const maks = skenario('maks');
    if (dibatasi) peringatan.push(`Selisih naik kelas (Rp ${selisih.toLocaleString('id-ID')}) melebihi total tarif RS pada sebagian skenario sehingga dibatasi — periksa kembali perkiraan tarif INA-CBG.`);
    peringatan.push('Peserta JKN: biaya pelayanan sesuai hak kelas dibayar BPJS Kesehatan melalui paket INA-CBG; angka "ditanggung" adalah tarif RS sebagai pembanding, bukan nilai klaim.');
    const out = rows.map((it) => (it.tidak_dijamin ? statusItem(it, 'TIDAK_DITANGGUNG', 'Tidak dijamin JKN (ditandai petugas)') : statusItem(it, 'DITANGGUNG', 'Dijamin JKN sesuai hak kelas')));
    return { min, maks, items: out, peringatan };
  }
  return { error: `Mode penjamin tidak dikenal: ${ctx.mode}`, min: null, maks: null, items: [], peringatan };
}

/**
 * Bandingkan biaya berjalan (tagihan kunjungan) dengan rentang estimasi.
 * Level: DI_BAWAH (belum mencapai min), DALAM_RENTANG, MENDEKATI (≥ 90% maks), MELEWATI (> maks).
 */
export function bandingkan(biayaBerjalan, totalMin, totalMaks) {
  const b = rp(biayaBerjalan);
  const mn = rp(totalMin);
  const mk = rp(totalMaks);
  const persen = mk > 0 ? Math.round((b / mk) * 1000) / 10 : null;
  let level = 'DALAM_RENTANG';
  if (b > mk) level = 'MELEWATI';
  else if (mk > 0 && b >= mk * 0.9) level = 'MENDEKATI';
  else if (b < mn) level = 'DI_BAWAH';
  return { biaya: b, persen_maks: persen, level, selisih_maks: b - mk };
}
