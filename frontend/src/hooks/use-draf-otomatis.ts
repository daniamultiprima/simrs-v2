"use client";

/**
 * DRAF OTOMATIS formulir klinis (N2-35) — isian tidak hilang saat listrik padam, tab/peramban
 * tertutup, sesi habis, atau berpindah tab RME.
 *
 *   const draf = useDrafOtomatis({ form: "cppt", kunjunganId, entriId: editId, nilai: form, aktif: writable });
 *   <DrafOtomatisBanner draf={draf} onPulihkan={(v) => setForm(v)} />      // components/forms/draf-otomatis
 *   <DrafOtomatisIndikator draf={draf} />                                  // "Draf tersimpan otomatis 10:42"
 *   await mutasi.mutateAsync(...); draf.hapusSetelahSimpan();              // setelah simpan SUKSES ke server
 *
 * Perilaku:
 *  - Kunci per pengguna (`useAuth`) + kunjungan + formulir (+ id entri bila mengubah entri lama);
 *    draf pengguna lain di peramban yang sama tidak terlihat.
 *  - Simpan 1,5 dtk setelah berhenti mengetik, dan segera saat tab disembunyikan (`visibilitychange`),
 *    `pagehide`, ganti kunci (mis. pindah dari "baru" ke "ubah entri"), atau komponen dilepas.
 *    Listrik padam tidak memicu event apa pun — yang terlindungi adalah isian s.d. ±1,5 dtk terakhir.
 *  - Tidak menyimpan bila isian kosong atau sama dengan nilai awal (data tersimpan). Nilai awal =
 *    `nilaiAwal` bila diberikan, selain itu `nilai` pada render pertama untuk kunci tersebut.
 *  - Saat dibuka & ada draf yang berbeda dari nilai awal: TIDAK menimpa otomatis — `adaDraf` true,
 *    autosave dijeda sampai pengguna memilih `pulihkan()` atau `buang()` (lihat DrafOtomatisBanner).
 *  - `drafUsang`: data asal (nilai awal) atau `versi` (mis. versi template) berubah sejak draf dibuat.
 *  - Enkripsi AES-GCM + kedaluwarsa 7 hari + batas ukuran/jumlah: lihat `lib/draf-otomatis.ts`
 *    (termasuk BATASAN enkripsi ringan). Tanpa WebCrypto (HTTP non-localhost) autosave nonaktif,
 *    status "tidak-didukung" (indikator memberi tahu secara halus) — tidak pernah disimpan polos.
 *  - Tidak menulis bila penanda sesi (`simrs_session`) sudah hilang: setelah logout, tab lain yang
 *    masih terbuka tidak menuliskan ulang draf yang baru dihapus.
 *
 * KEPUTUSAN LOGOUT: keluar SENGAJA (menu Keluar di topbar) menghapus semua draf pengguna itu di
 * peramban ini setelah konfirmasi bila ada draf (PC bersama di nurse station). Logout otomatis
 * karena idle, sesi kedaluwarsa, tab tertutup, atau listrik padam TIDAK menghapus draf — itulah
 * kejadian yang ingin dilindungi; draf hanya bisa dipulihkan oleh pengguna yang sama dan dibuang
 * otomatis setelah 7 hari.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/hooks/use-auth";
import {
  BATAS_UKURAN,
  ambilAtauBuatGaram,
  bacaAmplop,
  bersihkanKedaluwarsa,
  dekripsiDraf,
  enkripsiDraf,
  enkripsiTersedia,
  hapusDrafPengguna,
  hapusKunci,
  jumlahDrafPengguna,
  keBase64,
  kunciDraf,
  nilaiKosong,
  sidikJari,
  stabilJson,
  tulisAmplop,
  turunkanKunci,
  type PenyimpananDraf,
} from "@/lib/draf-otomatis";

export type StatusDraf =
  | "nonaktif" // tidak aktif (aktif=false / belum login / tanpa kunjungan)
  | "tidak-didukung" // tanpa WebCrypto atau localStorage — autosave mati
  | "memuat" // memeriksa draf lama
  | "tertunda" // ada draf lama menunggu keputusan pulihkan/buang — autosave dijeda
  | "siap" // tidak ada perubahan yang perlu disimpan
  | "menyimpan" // ada perubahan, menunggu jeda ketik / enkripsi
  | "tersimpan"
  | "terlalu-besar"
  | "gagal"; // penyimpanan peramban penuh/diblokir

export type OpsiDrafOtomatis<T> = {
  /** Nama formulir: huruf/angka/`-`/`_` (mis. "cppt", "asesmen-t12"). */
  form: string;
  kunjunganId: number | null | undefined;
  /** Id entri yang sedang diubah; kosong untuk entri baru. */
  entriId?: number | string | null;
  /** Nilai formulir saat ini (harus bisa di-JSON-kan). */
  nilai: T;
  /** Autosave aktif? (mis. `writable` & formulir sedang terbuka). Bawaan true. */
  aktif?: boolean;
  /** Versi data asal (mis. versi template). Berbeda dari saat draf dibuat → `drafUsang`. */
  versi?: string | number | null;
  /** Nilai data tersimpan sebagai pembanding. Bawaan: `nilai` saat kunci pertama aktif. */
  nilaiAwal?: T;
  /** Jeda setelah berhenti mengetik sebelum disimpan (ms). Bawaan 1500. */
  tundaMs?: number;
};

export type DrafOtomatis<T> = {
  /** Peramban mendukung (WebCrypto + localStorage). */
  didukung: boolean;
  status: StatusDraf;
  /** Ada draf lama yang berbeda dari data tersimpan — tampilkan pilihan pulihkan/buang. */
  adaDraf: boolean;
  /** Waktu (epoch ms) draf lama terakhir disimpan. */
  drafPada: number | null;
  /** Data asal/versi berubah sejak draf dibuat — minta pengguna memeriksa ulang. */
  drafUsang: boolean;
  /** Waktu (epoch ms) autosave terakhir untuk isian saat ini. */
  simpanPada: number | null;
  /** Isian saat ini berbeda dari nilai awal. */
  isianBerubah: boolean;
  /** Ambil nilai draf lama (lalu autosave berlanjut). Pemanggil yang memasang ke state formulir. */
  pulihkan: () => T | null;
  /** Hapus draf (lama maupun yang sedang berjalan) untuk formulir ini. */
  buang: () => void;
  /** Panggil setelah simpan ke server SUKSES. */
  hapusSetelahSimpan: () => void;
};

type DrafMuat = { nilai: unknown; t: number; versi: string | null };
type Menunggu = { kunci: string; userId: number; json: string; nilai: unknown; versi: string; mulai: number };

const TUNDA_BAWAAN = 1_500;
/** Mengetik tanpa jeda lama (mis. dikte panjang) tetap disimpan paling lambat tiap 10 dtk. */
const TUNDA_MAKS = 10_000;

function penyimpanan(): PenyimpananDraf | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // akses localStorage diblokir (pengaturan privasi)
  }
}

function sesiAktif() {
  try {
    return /(?:^|;\s*)simrs_session=[^;]/.test(document.cookie);
  } catch {
    return false;
  }
}

let sudahDibersihkan = false;
/** Buang draf kedaluwarsa (semua pengguna) sekali per muat halaman. */
function bersihkanSekali(s: PenyimpananDraf) {
  if (sudahDibersihkan) return;
  sudahDibersihkan = true;
  bersihkanKedaluwarsa(s, Date.now());
}

const cacheKunci = new Map<string, Promise<CryptoKey | null>>();
/** Kunci AES pengguna (diturunkan sekali per pengguna+garam per muat halaman). null bila tidak bisa. */
function kunciPengguna(userId: number): Promise<CryptoKey | null> {
  const s = penyimpanan();
  const c = globalThis.crypto;
  if (!s || !enkripsiTersedia(c)) return Promise.resolve(null);
  const garam = ambilAtauBuatGaram(s, c);
  if (!garam) return Promise.resolve(null);
  const id = `${userId}|${keBase64(garam)}`;
  let p = cacheKunci.get(id);
  if (!p) {
    p = turunkanKunci(c, userId, garam).catch(() => {
      cacheKunci.delete(id);
      return null;
    });
    cacheKunci.set(id, p);
  }
  return p;
}

const tanpaLangganan = () => () => {};
const dukunganKlien = () => enkripsiTersedia(globalThis.crypto) && penyimpanan() !== null;
const dukunganServer = () => true; // anggap didukung saat SSR (tidak ada UI peringatan yang berkedip)

/** Jumlah draf (belum kedaluwarsa) milik pengguna di peramban ini — untuk konfirmasi keluar. */
export function jumlahDrafTersimpan(userId: number): number {
  const s = penyimpanan();
  return s ? jumlahDrafPengguna(s, userId, Date.now()) : 0;
}

/** Hapus semua draf milik pengguna di peramban ini (keluar sengaja). */
export function hapusSemuaDraf(userId: number): number {
  const s = penyimpanan();
  return s ? hapusDrafPengguna(s, userId) : 0;
}

export function useDrafOtomatis<T>({ form, kunjunganId, entriId, nilai, aktif = true, versi, nilaiAwal, tundaMs = TUNDA_BAWAAN }: OpsiDrafOtomatis<T>): DrafOtomatis<T> {
  const { user } = useAuth();
  const userId = user?.id;
  const didukung = useSyncExternalStore(tanpaLangganan, dukunganKlien, dukunganServer);

  const kunci = useMemo(() => {
    if (!aktif || !didukung || !userId || !kunjunganId) return null;
    try {
      return kunciDraf({ userId, kunjunganId, form, entriId });
    } catch (e) {
      // Salah pakai (nama formulir tidak sah) — autosave mati, formulir tetap berfungsi.
      if (process.env.NODE_ENV !== "production") console.error(e);
      return null;
    }
  }, [aktif, didukung, userId, kunjunganId, form, entriId]);

  const nilaiJson = useMemo(() => stabilJson(nilai), [nilai]);
  const kosong = useMemo(() => nilaiKosong(nilai), [nilai]);

  // Nilai awal per kunci (pola "simpan informasi dari render sebelumnya" — bukan efek).
  const [dasar, setDasar] = useState({ kunci, json: nilaiJson });
  let dasarJson = dasar.json;
  if (dasar.kunci !== kunci) {
    setDasar({ kunci, json: nilaiJson });
    dasarJson = nilaiJson;
  }
  const nilaiAwalJson = useMemo(() => (nilaiAwal === undefined ? null : stabilJson(nilaiAwal)), [nilaiAwal]);
  if (nilaiAwalJson !== null) dasarJson = nilaiAwalJson;
  const versiEfektif = `${versi ?? ""}#${sidikJari(dasarJson)}`;

  const [muat, setMuat] = useState<{ kunci: string | null; draf: DrafMuat | null }>({ kunci: null, draf: null });
  const [tersimpan, setTersimpan] = useState<{ kunci: string; json: string; t: number } | null>(null);
  const [galat, setGalat] = useState<{ kunci: string; json: string; jenis: "terlalu-besar" | "gagal" } | null>(null);

  const dimuat = kunci !== null && muat.kunci === kunci;
  const drafLama = dimuat ? muat.draf : null;
  const adaDraf = drafLama !== null;
  const berubah = nilaiJson !== dasarJson;

  // ── ref nilai terbaru (dibaca oleh handler async / event) ──
  const dasarRef = useRef(dasarJson);
  const menunggu = useRef<Menunggu | null>(null);
  const urutan = useRef(new Map<string, number>()); // nomor tulis/hapus terakhir per kunci
  const ditulis = useRef(new Set<string>()); // kunci yang pernah ditulis oleh instans ini
  useEffect(() => {
    dasarRef.current = dasarJson;
  }, [dasarJson]);

  const naikkan = useCallback((k: string) => {
    const n = (urutan.current.get(k) ?? 0) + 1;
    urutan.current.set(k, n);
    return n;
  }, []);

  const tulis = useCallback(
    async (p: Menunggu) => {
      const seq = naikkan(p.kunci);
      const s = penyimpanan();
      const c = globalThis.crypto;
      if (!s || !enkripsiTersedia(c) || !sesiAktif()) return;
      const isi = { nilai: p.nilai, versi: p.versi };
      if (JSON.stringify(isi).length > BATAS_UKURAN) {
        setGalat({ kunci: p.kunci, json: p.json, jenis: "terlalu-besar" });
        return;
      }
      const sekarang = Date.now();
      const k = await kunciPengguna(p.userId);
      const amplop = k ? await enkripsiDraf(c, k, p.kunci, isi, sekarang).catch(() => null) : null;
      if (!amplop) {
        if (urutan.current.get(p.kunci) === seq) setGalat({ kunci: p.kunci, json: p.json, jenis: "gagal" });
        return;
      }
      // Ada tulis/hapus yang lebih baru untuk kunci ini, atau sesi berakhir selama enkripsi → batalkan.
      if (urutan.current.get(p.kunci) !== seq || !sesiAktif()) return;
      if (tulisAmplop(s, p.kunci, amplop, p.userId, sekarang)) {
        ditulis.current.add(p.kunci);
        setTersimpan({ kunci: p.kunci, json: p.json, t: sekarang });
        setGalat(null);
      } else {
        setGalat({ kunci: p.kunci, json: p.json, jenis: "gagal" });
      }
    },
    [naikkan],
  );

  /** Tulis segera perubahan yang masih menunggu jeda ketik. */
  const flush = useCallback(() => {
    const p = menunggu.current;
    if (!p) return;
    menunggu.current = null;
    void tulis(p);
  }, [tulis]);

  const hapus = useCallback(
    (k: string) => {
      if (menunggu.current?.kunci === k) menunggu.current = null;
      naikkan(k); // batalkan tulis yang sedang berjalan untuk kunci ini
      ditulis.current.delete(k);
      const s = penyimpanan();
      if (s) hapusKunci(s, k);
    },
    [naikkan],
  );

  // 1) Muat draf lama untuk kunci ini (sekali per kunci).
  useEffect(() => {
    if (!kunci || !userId) return;
    let batal = false;
    void (async () => {
      const s = penyimpanan();
      const c = globalThis.crypto;
      let draf: DrafMuat | null = null;
      if (s && enkripsiTersedia(c)) {
        bersihkanSekali(s);
        const a = bacaAmplop(s, kunci);
        if (a && a.exp > Date.now()) {
          const k = await kunciPengguna(userId);
          const isi = k ? await dekripsiDraf(c, k, kunci, a) : null;
          if (batal) return;
          if (!isi) {
            // Tidak bisa didekripsi (garam peramban berganti / data rusak) → tak berguna, buang.
            if (k) hapusKunci(s, kunci);
          } else if (nilaiKosong(isi.nilai) || stabilJson(isi.nilai) === dasarRef.current) {
            hapusKunci(s, kunci); // tidak ada bedanya dengan data tersimpan
          } else {
            draf = { nilai: isi.nilai, t: a.t, versi: isi.versi };
          }
        } else if (a) {
          hapusKunci(s, kunci); // kedaluwarsa
        }
      }
      if (!batal) setMuat({ kunci, draf });
    })();
    return () => {
      batal = true;
    };
  }, [kunci, userId]);

  // 2) Jadwalkan simpan setelah jeda ketik.
  useEffect(() => {
    if (!kunci || !userId || !dimuat || adaDraf) return; // belum dimuat / menunggu keputusan → jeda
    if (!berubah || kosong) {
      // Kembali ke data tersimpan / dikosongkan → draf yang pernah ditulis tidak diperlukan lagi.
      if (menunggu.current?.kunci === kunci) menunggu.current = null;
      if (ditulis.current.has(kunci)) hapus(kunci);
      return;
    }
    const mulai = menunggu.current?.kunci === kunci ? menunggu.current.mulai : Date.now();
    menunggu.current = { kunci, userId, json: nilaiJson, nilai, versi: versiEfektif, mulai };
    const t = setTimeout(flush, Math.max(0, Math.min(tundaMs, mulai + TUNDA_MAKS - Date.now())));
    return () => clearTimeout(t);
  }, [kunci, userId, dimuat, adaDraf, berubah, kosong, nilaiJson, nilai, versiEfektif, tundaMs, flush, hapus]);

  // 3) Ganti kunci / komponen dilepas → tulis perubahan yang masih menunggu (tidak dibuang).
  useEffect(() => () => flush(), [kunci, flush]);

  // 4) Tab disembunyikan / halaman ditutup → tulis segera.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flush);
    };
  }, [flush]);

  const pulihkan = useCallback((): T | null => {
    if (!kunci || muat.kunci !== kunci || !muat.draf) return null;
    const v = muat.draf.nilai as T;
    ditulis.current.add(kunci); // draf ini kini "milik" formulir: dihapus bila isian kembali ke data tersimpan
    setMuat({ kunci, draf: null }); // autosave berlanjut; draf lama tetap di penyimpanan sampai tertimpa
    return v;
  }, [kunci, muat]);

  const buang = useCallback(() => {
    if (!kunci) return;
    hapus(kunci);
    setMuat({ kunci, draf: null });
    setTersimpan(null);
  }, [kunci, hapus]);

  const hapusSetelahSimpan = useCallback(() => {
    if (!kunci) return;
    hapus(kunci);
    setTersimpan(null);
  }, [kunci, hapus]);

  let status: StatusDraf;
  if (!didukung) status = aktif ? "tidak-didukung" : "nonaktif";
  else if (!kunci) status = "nonaktif";
  else if (!dimuat) status = "memuat";
  else if (adaDraf) status = "tertunda";
  else if (!berubah || kosong) status = "siap";
  else if (galat?.kunci === kunci && galat.json === nilaiJson) status = galat.jenis;
  else if (tersimpan?.kunci === kunci && tersimpan.json === nilaiJson) status = "tersimpan";
  else status = "menyimpan";

  return {
    didukung,
    status,
    adaDraf,
    drafPada: drafLama?.t ?? null,
    drafUsang: drafLama !== null && drafLama.versi !== versiEfektif,
    simpanPada: tersimpan?.kunci === kunci ? tersimpan.t : null,
    isianBerubah: berubah && !kosong,
    pulihkan,
    buang,
    hapusSetelahSimpan,
  };
}
