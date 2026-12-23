// BERKAS HASIL SINKRON dari frontend/src/lib/standar/uang.ts — JANGAN DIEDIT LANGSUNG.
// Ubah sumbernya lalu jalankan: node scripts/sinkron-standar.mjs
/**
 * STANDAR UANG — ISO 4217: IDR (kode numerik 360).
 *
 *  - ISO 4217 mencantumkan 2 angka desimal untuk IDR, tetapi transaksi rupiah dalam praktik
 *    tidak memakai sen. SIMRS: TARIF & TAGIHAN = rupiah BULAT; harga satuan barang boleh
 *    2 desimal (agar HPP per tablet akurat). Disimpan DECIMAL(14,2) — tidak pernah float.
 *  - Input menerima format Indonesia: "Rp 1.250.000", "1.250.000,50", "1250000".
 *  - Pembulatan: setengah menjauhi nol (0,5 → 1), dihitung dalam satuan sen agar bebas galat float.
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */
export const MATA_UANG = { kode: "IDR", numerik: "360", desimal_iso: 2, desimal_tampil: 0, simbol: "Rp" };
export const UANG_MAKS = 999_999_999_999;
/**
 * Parse nilai uang dari angka/teks. Tidak valid → null.
 *  - Ada koma → format Indonesia (titik = ribuan, koma = desimal).
 *  - Hanya titik dengan pola ribuan ("1.250.000") → ribuan.
 *  - Selain itu titik = desimal ("1250000.5", hasil Number→String).
 */
export function parseRupiah(v) {
    if (typeof v === "number")
        return Number.isFinite(v) ? v : null;
    if (typeof v !== "string")
        return null;
    let s = v.trim().replace(/^rp\.?\s*/i, "").replace(/\s/g, "");
    if (!s)
        return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) {
        neg = true;
        s = s.slice(1, -1);
    }
    if (s.startsWith("-")) {
        neg = !neg;
        s = s.slice(1);
    }
    // Kelompok ribuan pertama tidak boleh diawali 0: "0.014" adalah desimal (bukan 14), "1.030" ribuan.
    if (s.includes(",")) {
        if (!/^[1-9]\d{0,2}(\.\d{3})*(,\d+)?$|^\d+(,\d+)?$/.test(s))
            return null;
        s = s.replace(/\./g, "").replace(",", ".");
    }
    else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(s)) {
        s = s.replace(/\./g, "");
    }
    else if (!/^\d+(\.\d+)?$/.test(s))
        return null;
    const n = Number(s);
    if (!Number.isFinite(n))
        return null;
    return neg ? -n : n;
}
/**
 * Angka KLINIS (hasil lab, dosis radiasi, tanda vital) dari teks Indonesia — beda dengan uang:
 *  - Pembanding batas deteksi alat di depan dibuang ("<0,5", ">1000", "≤ 5").
 *  - "12,5" / "1.250,5" / "0.015" / "4.5" → desimal sesuai parseRupiah.
 *  - Bentuk AMBIGU "d.ddd" (mis. "1.025", "10.500") bisa ribuan ATAU desimal 3 angka. Dipilih tafsiran
 *    yang paling dekat (skala log) dengan nilai `acuan` (rentang rujukan/kritis parameter): berat jenis
 *    urine 1.005–1.030 → 1,025; leukosit 4.000–11.000 → 10.500. Tanpa acuan → ribuan (kebiasaan tulis
 *    Indonesia "150.000"). Nilai dari alat (HL7/LIS, titik = desimal) dinormalkan dulu oleh pemanggil.
 * @param acuan angka pembanding (rujukan_min/max, kritis_min/max); nol/negatif/null diabaikan
 */
export function parseAngkaKlinis(v, acuan = []) {
    if (typeof v === "number")
        return Number.isFinite(v) ? v : null;
    const s = String(v ?? "").trim().replace(/^(?:[<>]=?|[≤≥])\s*/, "").replace(/\s/g, "");
    const m = /^(-?)([1-9]\d{0,2}(?:\.\d{3})+)$/.exec(s);
    if (m) {
        const ribuan = Number(`${m[1]}${m[2].replace(/\./g, "")}`);
        const desimal = m[2].split(".").length === 2 ? Number(`${m[1]}${m[2]}`) : null;
        const ref = acuan.map(Number).filter((a) => Number.isFinite(a) && a > 0);
        if (desimal === null || !ref.length)
            return ribuan;
        const jarak = (x) => (x <= 0 ? Infinity : Math.min(...ref.map((a) => Math.abs(Math.log10(x) - Math.log10(a)))));
        return jarak(desimal) < jarak(ribuan) ? desimal : ribuan;
    }
    return parseRupiah(s);
}
/**
 * Nilai angka dari ALAT (HL7 ORU, ASTM, LIS JSON) memakai titik sebagai desimal ("1.025", "<0.5").
 * Dinormalkan ke tulisan Indonesia ("1,025", "<0,5") sebelum disimpan agar semua pembaca angka Indonesia
 * (flag, cetak, SATUSEHAT) menafsirkannya benar. Teks selain angka dikembalikan apa adanya.
 */
export function angkaMesinKeIndonesia(v) {
    const s = String(v ?? "").trim();
    const m = /^((?:[<>]=?|[≤≥])\s*)?(-?\d+)\.(\d+)$/.exec(s);
    return m ? `${m[1] ?? ""}${m[2]},${m[3]}` : s;
}
/** Bulatkan ke `desimal` angka (0 = rupiah bulat), setengah menjauhi nol, bebas galat float. */
export function bulatRupiah(n, desimal = 0) {
    if (!Number.isFinite(n))
        return 0;
    const f = 10 ** desimal;
    // toPrecision(15) membuang derau float (mis. 1.005*100 = 100.49999…).
    const x = Number((Math.abs(n) * f).toPrecision(15));
    const r = Math.round(x) / f;
    return n < 0 && r !== 0 ? -r : r;
}
/** Parse + bulatkan; null bila tidak valid / di luar batas. */
export function normalRupiah(v, opsi = {}) {
    const { desimal = 0, min = 0, maks = UANG_MAKS } = opsi;
    const n = parseRupiah(v);
    if (n === null)
        return null;
    const r = bulatRupiah(n, desimal);
    return r < min || r > maks ? null : r;
}
const fmt0 = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const fmt2 = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
/** "Rp 1.250.000" — desimal hanya bila ada (maks 2). */
export function formatRupiah(v, simbol = true) {
    const n = parseRupiah(v) ?? 0;
    const teks = (Number.isInteger(n) ? fmt0 : fmt2).format(Math.abs(n));
    return `${n < 0 ? "-" : ""}${simbol ? "Rp " : ""}${teks}`;
}
/** Ribuan tanpa simbol untuk isi kolom input: 1250000 → "1.250.000". */
export function formatAngkaRupiah(v) {
    if (v === null || v === undefined || v === "")
        return "";
    const n = parseRupiah(v);
    return n === null ? String(v) : formatRupiah(n, false);
}
