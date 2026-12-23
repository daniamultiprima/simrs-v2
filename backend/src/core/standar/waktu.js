// BERKAS HASIL SINKRON dari frontend/src/lib/standar/waktu.ts — JANGAN DIEDIT LANGSUNG.
// Ubah sumbernya lalu jalankan: node scripts/sinkron-standar.mjs
/**
 * STANDAR TANGGAL & WAKTU — ISO 8601.
 *
 *  - Disimpan/dipertukarkan sebagai ISO 8601: tanggal "YYYY-MM-DD", waktu
 *    "YYYY-MM-DD HH:mm:ss" (jam dinding zona RS, default Asia/Jakarta = WIB, UTC+07:00).
 *    Untuk SATUSEHAT/FHIR dikirim lengkap dengan offset: "2026-11-04T08:15:00+07:00".
 *  - Ditampilkan DD/MM/YYYY (KMK 1423/2022: format tanggal DD/MM/YYYY, jam 24 jam hh:mm:ss).
 *  - Input dengan offset/UTC ("...Z", "+08:00") dikonversi ke jam dinding zona RS,
 *    sehingga tidak ada pergeseran tanggal.
 *
 * FILE SUMBER BERSAMA: berkas ini adalah sumber tunggal aturan standar data.
 * Salinan backend (backend/src/core/standar/*.js) DIBANGKITKAN otomatis —
 * jalankan `node scripts/sinkron-standar.mjs` di folder backend setelah mengubahnya.
 */
export const ZONA_WAKTU_RS = "Asia/Jakarta";
const pad = (n, w = 2) => String(n).padStart(w, "0");
/** Jumlah hari dalam bulan (bulan 1–12). */
export function jumlahHari(tahun, bulan) {
    return new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();
}
/** Tanggal kalender nyata? (2026-02-30 → false). */
export function tanggalAda(tahun, bulan, hari) {
    return Number.isInteger(tahun) && Number.isInteger(bulan) && Number.isInteger(hari) && tahun >= 1 && bulan >= 1 && bulan <= 12 && hari >= 1 && hari <= jumlahHari(tahun, bulan);
}
/** "YYYY-MM-DD" valid secara format DAN kalender. */
export function validTanggal(v) {
    if (typeof v !== "string")
        return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    return Boolean(m) && tanggalAda(+m[1], +m[2], +m[3]);
}
/** "HH:mm" atau "HH:mm:ss" 24 jam. */
export function validJam(v) {
    return typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v);
}
/** Pecah Date ke komponen jam dinding pada zona tertentu (default WIB). */
export function komponenZona(d, zona = ZONA_WAKTU_RS) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: zona,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
    }).formatToParts(d);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return { tahun: get("year"), bulan: get("month"), hari: get("day"), jam: get("hour"), menit: get("minute"), detik: get("second") };
}
/** Tanggal hari ini di zona RS ("YYYY-MM-DD") — bukan zona perangkat/server. */
export function hariIni(zona = ZONA_WAKTU_RS, sekarang = new Date()) {
    const k = komponenZona(sekarang, zona);
    return `${k.tahun}-${pad(k.bulan)}-${pad(k.hari)}`;
}
/**
 * Normalisasi tanggal ke ISO 8601 "YYYY-MM-DD".
 * Menerima: "YYYY-MM-DD", "DD/MM/YYYY", "DD-MM-YYYY", "DD.MM.YYYY", "YYYYMMDD", Date,
 * atau datetime ISO (diambil bagian tanggal pada zona RS). Tidak valid → null.
 */
export function normalTanggal(v, zona = ZONA_WAKTU_RS) {
    if (v instanceof Date)
        return Number.isNaN(v.getTime()) ? null : hariIni(zona, v);
    if (typeof v !== "string")
        return null;
    const s = v.trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (m)
        return tanggalAda(+m[1], +m[2], +m[3]) ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : null;
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (m)
        return tanggalAda(+m[3], +m[2], +m[1]) ? `${m[3]}-${pad(+m[2])}-${pad(+m[1])}` : null;
    m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (m)
        return tanggalAda(+m[1], +m[2], +m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : null;
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
        const w = normalWaktu(s, zona);
        return w ? w.slice(0, 10) : null;
    }
    return null;
}
/**
 * Normalisasi waktu ke "YYYY-MM-DD HH:mm:ss" (jam dinding zona RS).
 *  - Tanpa offset ("2026-11-04 08:15", "2026-11-04T08:15") → dianggap SUDAH waktu RS.
 *  - Dengan offset/UTC ("2026-11-04T01:15:00Z") → dikonversi ke zona RS.
 *  - Date / epoch ms → dikonversi ke zona RS.
 */
export function normalWaktu(v, zona = ZONA_WAKTU_RS) {
    let d = null;
    if (v instanceof Date)
        d = v;
    else if (typeof v === "number" && Number.isFinite(v))
        d = new Date(v);
    else if (typeof v === "string") {
        const s = v.trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
        if (!m)
            return null;
        const [, th, bl, hr, jm, mn, dt = "00", tz] = m;
        if (!tanggalAda(+th, +bl, +hr) || +jm > 23 || +mn > 59 || +dt > 59)
            return null;
        if (!tz)
            return `${th}-${bl}-${hr} ${jm}:${mn}:${dt}`;
        d = new Date(`${th}-${bl}-${hr}T${jm}:${mn}:${dt}${tz.length === 5 ? `${tz.slice(0, 3)}:${tz.slice(3)}` : tz}`);
    }
    if (!d || Number.isNaN(d.getTime()))
        return null;
    const k = komponenZona(d, zona);
    return `${k.tahun}-${pad(k.bulan)}-${pad(k.hari)} ${pad(k.jam)}:${pad(k.menit)}:${pad(k.detik)}`;
}
/** Offset zona (mis. "+07:00") pada saat tertentu. */
export function offsetZona(zona = ZONA_WAKTU_RS, pada = new Date()) {
    const k = komponenZona(pada, zona);
    const lokal = Date.UTC(k.tahun, k.bulan - 1, k.hari, k.jam, k.menit, k.detik);
    const menit = Math.round((lokal - Math.floor(pada.getTime() / 1000) * 1000) / 60000);
    const tanda = menit < 0 ? "-" : "+";
    const a = Math.abs(menit);
    return `${tanda}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
/** Waktu RS "YYYY-MM-DD HH:mm:ss" → ISO 8601 lengkap dengan offset (untuk FHIR/API). */
export function keIso8601(v, zona = ZONA_WAKTU_RS) {
    const w = normalWaktu(v, zona);
    if (!w)
        return null;
    // Offset dihitung pada instan yang bersangkutan (aman bila zona punya DST).
    const kira = new Date(`${w.replace(" ", "T")}Z`);
    return `${w.replace(" ", "T")}${offsetZona(zona, kira)}`;
}
/** "YYYY-MM-DD" → "DD/MM/YYYY" (tampilan). Nilai tidak valid dikembalikan apa adanya. */
export function formatTanggal(v, kosong = "-") {
    if (v === null || v === undefined || v === "")
        return kosong;
    const s = typeof v === "string" ? v.slice(0, 10) : normalTanggal(v);
    const m = s ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v);
}
/** "YYYY-MM-DD HH:mm:ss" → "DD/MM/YYYY HH:mm" (tampilan 24 jam). */
export function formatWaktu(v, kosong = "-", detik = false) {
    const w = normalWaktu(v);
    if (!w)
        return v === null || v === undefined || v === "" ? kosong : String(v);
    return `${formatTanggal(w.slice(0, 10))} ${w.slice(11, detik ? 19 : 16)}`;
}
/**
 * Validasi tanggal lahir: kalender valid, tidak di masa depan (zona RS),
 * dan tidak lebih dari 150 tahun lalu. Mengembalikan pesan galat atau null.
 */
export function cekTanggalLahir(v, zona = ZONA_WAKTU_RS) {
    const t = normalTanggal(v, zona);
    if (!t)
        return "Tanggal lahir tidak valid";
    const kini = hariIni(zona);
    if (t > kini)
        return "Tanggal lahir tidak boleh di masa depan";
    if (+t.slice(0, 4) < +kini.slice(0, 4) - 150)
        return "Tanggal lahir lebih dari 150 tahun lalu";
    return null;
}
