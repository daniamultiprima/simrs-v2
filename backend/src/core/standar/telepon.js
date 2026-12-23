// BERKAS HASIL SINKRON dari frontend/src/lib/standar/telepon.ts — JANGAN DIEDIT LANGSUNG.
// Ubah sumbernya lalu jalankan: node scripts/sinkron-standar.mjs
/**
 * STANDAR NOMOR TELEPON — ITU-T E.164.
 *
 *  - DISIMPAN dalam bentuk E.164: "+" + kode negara + nomor nasional tanpa awalan 0,
 *    mis. "+6281234567890" (maks 15 digit). Indonesia = +62.
 *  - DITAMPILKAN format lokal: "0812-3456-7890" (WNI) / "+60 123456789" (luar negeri).
 *  - Integrasi yang menuntut format lain memakai konversi: BPJS (0812…), gateway WA (62812…).
 *
 * Aturan nomor Indonesia (nomor nasional/NSN setelah +62):
 *  - Seluler   : diawali 8 (811–899), panjang 9–13 digit (Permenkominfo 14/2018: NSN maks 13).
 *  - Bebas pulsa: diawali 80 (0800/0807…), panjang 9–11 digit.
 *  - Tetap/PSTN: diawali 2–7 atau 9 (kode area), panjang 7–11 digit.
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */
/** Ambil digit (dan "+" di depan) dari input bebas: spasi, tanda hubung, titik, kurung dibuang. */
function bersihkan(v) {
    const s = String(v ?? "").trim();
    const plus = s.startsWith("+") || s.startsWith("00");
    const d = s.replace(/\D/g, "");
    return plus ? `+${s.startsWith("00") ? d.slice(2) : d}` : d;
}
/** Periksa & normalisasi nomor telepon ke E.164. */
export function cekTelepon(v) {
    const raw = String(v ?? "").trim();
    if (!raw)
        return { ok: false, pesan: "Nomor telepon kosong" };
    if (/[*•]/.test(raw))
        return { ok: false, pesan: "Nomor telepon tersamar (tidak bisa diproses)" };
    if (/[A-Za-z]/.test(raw.replace(/\b(ext|ekst|psw)\b.*$/i, "")))
        return { ok: false, pesan: "Nomor telepon hanya boleh angka" };
    const s = bersihkan(raw.replace(/\b(ext|ekst|psw)\b.*$/i, ""));
    let nsn;
    if (s.startsWith("+")) {
        if (!s.startsWith("+62")) {
            const d = s.slice(1);
            if (d.length < 8 || d.length > 15 || d.startsWith("0"))
                return { ok: false, pesan: "Nomor internasional harus 8–15 digit setelah tanda +" };
            return { ok: true, e164: `+${d}`, jenis: "LUAR_NEGERI" };
        }
        nsn = s.slice(3);
    }
    else if (s.startsWith("62") && s.length >= 10)
        nsn = s.slice(2);
    else if (s.startsWith("0"))
        nsn = s.slice(1);
    else if (s.startsWith("8"))
        nsn = s;
    else
        return { ok: false, pesan: "Nomor harus diawali 0, 8, 62, atau +kode negara" };
    nsn = nsn.replace(/^0+/, "");
    if (/^8[1-9]/.test(nsn)) {
        // Permenkominfo 14/2018 (Rencana Dasar Teknis): NSN maks 13 digit; panjang nomor pelanggan seluler
        // ditetapkan operator → 9–13 digit setelah +62 (10–14 digit dengan awalan 0).
        if (nsn.length < 9 || nsn.length > 13)
            return { ok: false, pesan: "Nomor HP harus 10–14 digit (contoh 0812-3456-7890)" };
        return { ok: true, e164: `+62${nsn}`, jenis: "SELULER" };
    }
    if (/^80/.test(nsn)) {
        if (nsn.length < 9 || nsn.length > 11)
            return { ok: false, pesan: "Nomor bebas pulsa tidak valid" };
        return { ok: true, e164: `+62${nsn}`, jenis: "BEBAS_PULSA" };
    }
    if (/^[2-79]/.test(nsn)) {
        if (nsn.length < 7 || nsn.length > 11)
            return { ok: false, pesan: "Nomor telepon tetap harus kode area + nomor (contoh 021-5551234)" };
        return { ok: true, e164: `+62${nsn}`, jenis: "TETAP" };
    }
    return { ok: false, pesan: "Nomor telepon tidak valid" };
}
/** E.164 ("+6281234567890") atau null bila tidak valid. */
export function normalTelepon(v) {
    const h = cekTelepon(v);
    return h.ok ? h.e164 : null;
}
export function validTelepon(v) {
    return cekTelepon(v).ok;
}
/** Nomor seluler Indonesia yang valid (untuk WA/SMS). */
export function validSeluler(v) {
    const h = cekTelepon(v);
    return h.ok && h.jenis === "SELULER";
}
/** Format nasional tanpa pemisah: "081234567890" (mis. untuk BPJS). Nomor tak dikenal → digit apa adanya. */
export function teleponLokal(v) {
    const h = cekTelepon(v);
    if (!h.ok)
        return String(v ?? "").replace(/[^\d+]/g, "");
    return h.e164.startsWith("+62") ? `0${h.e164.slice(3)}` : h.e164;
}
/** Format gateway WhatsApp: "6281234567890" (tanpa +). */
export function teleponWa(v) {
    const e = normalTelepon(v);
    return e ? e.slice(1) : null;
}
/** Kode area 2 digit (selain itu 3 digit) untuk pemformatan nomor tetap. */
const AREA_2 = ["21", "22", "24", "31", "61"];
/**
 * Tampilan: "0812-3456-7890", "021-5551234", "+60 123456789".
 * gaya "internasional" → "+62 812-3456-7890". Nilai tidak valid dikembalikan apa adanya.
 */
export function formatTelepon(v, gaya = "lokal") {
    if (v === null || v === undefined || v === "")
        return "";
    const h = cekTelepon(v);
    if (!h.ok)
        return String(v);
    if (h.jenis === "LUAR_NEGERI")
        return h.e164;
    const nsn = h.e164.slice(3);
    let isi;
    if (h.jenis === "SELULER" || h.jenis === "BEBAS_PULSA")
        isi = [nsn.slice(0, 3), nsn.slice(3, 7), nsn.slice(7)].filter(Boolean).join("-");
    else {
        const n = AREA_2.includes(nsn.slice(0, 2)) ? 2 : 3;
        isi = `${nsn.slice(0, n)}-${nsn.slice(n)}`;
    }
    return gaya === "internasional" ? `+62 ${isi}` : `0${isi}`;
}
