/**
 * Uji logika murni draf otomatis (N2-35) — frontend belum punya kerangka uji unit.
 *   cd v2/frontend && node scripts/uji-draf-otomatis.mjs
 * Node ≥ 22.18 / 24 memuat berkas .ts langsung (type stripping) — tanpa dependensi tambahan.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BATAS_JUMLAH_PER_PENGGUNA,
  DRAF_PREFIKS,
  KUNCI_GARAM,
  MASA_BERLAKU_MS,
  ambilAtauBuatGaram,
  bacaAmplop,
  bersihkanKedaluwarsa,
  daftarKunciDraf,
  dekripsiDraf,
  enkripsiDraf,
  enkripsiTersedia,
  hapusDrafPengguna,
  jumlahDrafPengguna,
  kunciDraf,
  nilaiKosong,
  pangkasDraf,
  samaNilai,
  sidikJari,
  stabilJson,
  tulisAmplop,
  turunkanKunci,
} from "../src/lib/draf-otomatis.ts";

/** localStorage tiruan (opsi: kuota karakter untuk menguji "penuh"). */
function penyimpananTiruan(kuota = Infinity) {
  const m = new Map();
  const ukuran = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      const lama = m.get(k);
      m.set(k, String(v));
      if (ukuran() > kuota) {
        if (lama === undefined) m.delete(k);
        else m.set(k, lama);
        const e = new Error("QuotaExceededError");
        e.name = "QuotaExceededError";
        throw e;
      }
    },
    removeItem: (k) => void m.delete(k),
    _peta: m,
  };
}

const c = globalThis.crypto;

test("kunci draf per pengguna + kunjungan + form (+ entri) & validasi", () => {
  assert.equal(kunciDraf({ userId: 7, kunjunganId: 12, form: "cppt" }), `${DRAF_PREFIKS}u7:k12:cppt`);
  assert.equal(kunciDraf({ userId: 7, kunjunganId: 12, form: "asesmen-t3", entriId: 99 }), `${DRAF_PREFIKS}u7:k12:asesmen-t3:e99`);
  assert.equal(kunciDraf({ userId: 7, kunjunganId: 12, form: "cppt", entriId: null }), kunciDraf({ userId: 7, kunjunganId: 12, form: "cppt" }));
  assert.notEqual(kunciDraf({ userId: 7, kunjunganId: 12, form: "cppt" }), kunciDraf({ userId: 8, kunjunganId: 12, form: "cppt" }));
  assert.throws(() => kunciDraf({ userId: 0, kunjunganId: 1, form: "cppt" }));
  assert.throws(() => kunciDraf({ userId: 1, kunjunganId: -1, form: "cppt" }));
  assert.throws(() => kunciDraf({ userId: 1, kunjunganId: 1, form: "a:b" }));
  assert.throws(() => kunciDraf({ userId: 1, kunjunganId: 1, form: "cppt", entriId: "x:y" }));
});

test("stabilJson/samaNilai tidak peka urutan kunci; nilaiKosong", () => {
  assert.equal(stabilJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } }), '{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}');
  assert.ok(samaNilai({ a: 1, b: "x" }, { b: "x", a: 1 }));
  assert.ok(!samaNilai({ a: 1 }, { a: 2 }));
  assert.ok(nilaiKosong({ subjective: "  ", plan: "", x: null, y: [], z: {} }));
  assert.ok(nilaiKosong({}));
  assert.ok(!nilaiKosong({ skor: 0 }));
  assert.ok(!nilaiKosong({ s: " a " }));
  assert.ok(!nilaiKosong({ arr: ["x"] }));
  assert.equal(sidikJari("abc"), sidikJari("abc"));
  assert.notEqual(sidikJari('{"a":1}'), sidikJari('{"a":2}'));
});

test("enkripsi → dekripsi round-trip; isi tidak terbaca polos; terikat ke kunci & pengguna", async () => {
  assert.ok(enkripsiTersedia(c));
  assert.ok(!enkripsiTersedia(undefined));
  assert.ok(!enkripsiTersedia({ getRandomValues: () => null }));
  const s = penyimpananTiruan();
  const garam = ambilAtauBuatGaram(s, c);
  assert.equal(garam.length, 16);
  assert.deepEqual(ambilAtauBuatGaram(s, c), garam, "garam dipakai ulang");
  const k7 = await turunkanKunci(c, 7, garam);
  const kunci = kunciDraf({ userId: 7, kunjunganId: 12, form: "cppt" });
  const isi = { nilai: { subjective: "Nyeri dada kiri sejak 2 jam", plan: "EKG" }, versi: "1#abc" };
  const a = await enkripsiDraf(c, k7, kunci, isi, 1_000);
  assert.equal(a.t, 1_000);
  assert.equal(a.exp, 1_000 + MASA_BERLAKU_MS);
  assert.ok(!JSON.stringify(a).includes("Nyeri"), "isi klinis tidak boleh polos");
  assert.deepEqual(await dekripsiDraf(c, k7, kunci, a), isi);
  // Dipindah ke kunci lain (AAD berbeda) → gagal.
  assert.equal(await dekripsiDraf(c, k7, kunciDraf({ userId: 7, kunjunganId: 13, form: "cppt" }), a), null);
  // Pengguna lain (kunci turunan berbeda) → gagal.
  const k8 = await turunkanKunci(c, 8, garam);
  assert.equal(await dekripsiDraf(c, k8, kunci, a), null);
  // Garam peramban lain → gagal.
  const kLain = await turunkanKunci(c, 7, c.getRandomValues(new Uint8Array(16)));
  assert.equal(await dekripsiDraf(c, kLain, kunci, a), null);
  // Data rusak → null, bukan lempar galat.
  assert.equal(await dekripsiDraf(c, k7, kunci, { ...a, ct: a.ct.slice(0, -4) + "AAAA" }), null);
  assert.equal(await dekripsiDraf(c, k7, kunci, { ...a, iv: "!!" }), null);
});

test("garam: localStorage diblokir → null (autosave nonaktif)", () => {
  const rusak = { length: 0, key: () => null, getItem: () => { throw new Error("SecurityError"); }, setItem: () => {}, removeItem: () => {} };
  assert.equal(ambilAtauBuatGaram(rusak, c), null);
  const tidakMenetap = { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} };
  assert.equal(ambilAtauBuatGaram(tidakMenetap, c), null);
  const s = penyimpananTiruan();
  s.setItem(KUNCI_GARAM, "bukan-base64-valid!!");
  assert.equal(ambilAtauBuatGaram(s, c).length, 16, "garam rusak diganti");
});

test("bacaAmplop, kedaluwarsa, hapus per pengguna, pangkas & penuh", async () => {
  const s = penyimpananTiruan();
  const garam = ambilAtauBuatGaram(s, c);
  const k = await turunkanKunci(c, 7, garam);
  const now = 10 * MASA_BERLAKU_MS;
  const buat = async (userId, kunjunganId, t) => {
    const kunci = kunciDraf({ userId, kunjunganId, form: "cppt" });
    assert.ok(tulisAmplop(s, kunci, await enkripsiDraf(c, k, kunci, { nilai: { s: "x" }, versi: null }, t), userId, now));
    return kunci;
  };
  const baru = await buat(7, 1, now - 1_000);
  const lama = await buat(7, 2, now - MASA_BERLAKU_MS - 1);
  const masaDepan = await buat(7, 3, now + 2 * 3_600_000);
  const lain = await buat(8, 1, now - 5_000);
  s.setItem(`${DRAF_PREFIKS}u7:k4:cppt`, "{rusak");
  s.setItem(`${DRAF_PREFIKS}u7:k5:cppt`, JSON.stringify({ v: 2 }));
  s.setItem("kunci-lain-aplikasi", "biarkan");

  assert.equal(bacaAmplop(s, `${DRAF_PREFIKS}u7:k4:cppt`), null);
  assert.equal(s.getItem(`${DRAF_PREFIKS}u7:k4:cppt`), null, "amplop rusak dibuang");
  assert.equal(jumlahDrafPengguna(s, 7, now), 2, "baru + masaDepan (lama kedaluwarsa, rusak dibuang)");

  assert.equal(s.getItem(`${DRAF_PREFIKS}u7:k5:cppt`), null, "amplop versi tak dikenal dibuang saat dihitung");
  assert.equal(bersihkanKedaluwarsa(s, now), 2); // lama (kedaluwarsa) + masaDepan (jam perangkat salah)
  assert.ok(s.getItem(baru) && s.getItem(lain));
  assert.equal(s.getItem(lama), null);
  assert.equal(s.getItem(masaDepan), null);
  assert.equal(s.getItem("kunci-lain-aplikasi"), "biarkan");

  assert.equal(hapusDrafPengguna(s, 7), 1);
  assert.deepEqual(daftarKunciDraf(s), [lain], "draf pengguna lain tidak tersentuh");
  assert.ok(s.getItem(KUNCI_GARAM), "garam tetap");

  // Pangkas: sisakan BATAS terbaru + yang dijaga.
  const N = BATAS_JUMLAH_PER_PENGGUNA + 5;
  for (let i = 1; i <= N; i++) await buat(9, i, now - (N - i) * 1_000); // i besar = lebih baru
  assert.equal(daftarKunciDraf(s, 9).length, BATAS_JUMLAH_PER_PENGGUNA);
  assert.ok(s.getItem(kunciDraf({ userId: 9, kunjunganId: N, form: "cppt" })), "terbaru disimpan");
  for (let i = 1; i <= 5; i++) assert.equal(s.getItem(kunciDraf({ userId: 9, kunjunganId: i, form: "cppt" })), null, "tertua dipangkas");
  assert.equal(pangkasDraf(s, 9, 1, kunciDraf({ userId: 9, kunjunganId: 30, form: "cppt" })), BATAS_JUMLAH_PER_PENGGUNA - 1);
  assert.deepEqual(daftarKunciDraf(s, 9), [kunciDraf({ userId: 9, kunjunganId: 30, form: "cppt" })]);
});

test("penyimpanan penuh: pangkas lalu coba lagi; tetap penuh → false tanpa lempar", async () => {
  const s = penyimpananTiruan(6_000);
  const garam = ambilAtauBuatGaram(s, c);
  const k = await turunkanKunci(c, 7, garam);
  const now = 5 * MASA_BERLAKU_MS;
  let ok = 0;
  for (let i = 1; i <= 40; i++) {
    const kunci = kunciDraf({ userId: 7, kunjunganId: i, form: "cppt" });
    if (tulisAmplop(s, kunci, await enkripsiDraf(c, k, kunci, { nilai: { s: "x".repeat(50) }, versi: null }, now - (40 - i)), 7, now)) ok++;
  }
  assert.equal(ok, 40, "draf lama dipangkas agar draf terbaru muat");
  assert.ok(s.getItem(kunciDraf({ userId: 7, kunjunganId: 40, form: "cppt" })));
  const besar = kunciDraf({ userId: 7, kunjunganId: 99, form: "cppt" });
  const a = await enkripsiDraf(c, k, besar, { nilai: { s: "y".repeat(10_000) }, versi: null }, now);
  assert.equal(tulisAmplop(s, besar, a, 7, now), false);
  assert.equal(s.getItem(besar), null);
});
