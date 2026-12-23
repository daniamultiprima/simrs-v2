/**
 * DAFTAR IZIN ALAMAT IP (allowlist) — dipakai pembatasan akses akun ber-hak tinggi
 * (Konsol Super Admin → Keamanan → "Pembatasan IP akun admin"; SATUSEHAT Security Assessment kontrol
 * "Aplikasi mendukung pembatasan akses berbasis IP").
 *
 * Entri: alamat IPv4/IPv6 tunggal atau CIDR (10.10.0.0/16, fd00::/8). Alamat IPv4-mapped IPv6
 * ("::ffff:10.1.2.3") dinormalkan ke IPv4. Pencocokan memakai net.BlockList bawaan Node.
 *
 * PENTING — alamat yang dicocokkan adalah `req.ip` (Express, `trust proxy` = 1): alamat klien
 * yang ditulis SATU proxy tepercaya terdekat (Next.js / reverse proxy RS). Port backend tidak boleh
 * dapat dijangkau langsung dari jaringan pengguna (lihat docs/keamanan-satusehat/ARSITEKTUR-JARINGAN.md),
 * agar header X-Forwarded-For tidak bisa dipalsukan.
 */
import net from 'node:net';

/** "::ffff:10.1.2.3" → "10.1.2.3"; selain itu dikembalikan apa adanya (dipangkas). */
export function normalIp(ip) {
  const s = String(ip ?? '').trim();
  const m = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  return m ? m[1] : s;
}

/** Validasi satu entri IP / CIDR (untuk skema pengaturan). */
export function ipCidrValid(entri) {
  const [base, bits, ...lebih] = String(entri ?? '').trim().split('/');
  if (lebih.length) return false;
  const ip = normalIp(base);
  if (net.isIPv4(ip)) return bits === undefined || (/^\d{1,2}$/.test(bits) && Number(bits) <= 32);
  if (net.isIPv6(ip)) return bits === undefined || (/^\d{1,3}$/.test(bits) && Number(bits) <= 128);
  return false;
}

/** Alamat loopback (127.0.0.0/8, ::1) — tanda request tidak melewati reverse proxy yang meneruskan IP klien. */
export function ipLoopback(ip) {
  const s = normalIp(ip);
  return s === '::1' || (net.isIPv4(s) && s.startsWith('127.'));
}

/**
 * Entri daftar mencakup alamat loopback? Entri seperti ini DITOLAK: tanpa reverse proxy, semua request
 * yang diteruskan Next.js tampak berasal dari loopback, sehingga entri loopback = mengizinkan semua orang.
 */
export function mencakupLoopback(entri) {
  if (!ipCidrValid(entri)) return false;
  const [base, bits] = String(entri).trim().split('/');
  const ip = normalIp(base);
  const blok = new net.BlockList();
  if (net.isIPv4(ip)) {
    if (bits === undefined) blok.addAddress(ip, 'ipv4');
    else blok.addSubnet(ip, Number(bits), 'ipv4');
    return blok.check('127.0.0.1', 'ipv4');
  }
  if (bits === undefined) blok.addAddress(ip, 'ipv6');
  else blok.addSubnet(ip, Number(bits), 'ipv6');
  return blok.check('::1', 'ipv6') || blok.check('::ffff:127.0.0.1', 'ipv6');
}

const cache = new Map();

/**
 * Susun daftar izin dari array entri (entri tidak valid diabaikan — skema sudah menolaknya saat
 * disimpan). Hasil di-cache per isi daftar.
 * @param {string[]} daftar
 * @returns {{ kosong: boolean, blok: net.BlockList, entri: string[] }}
 */
export function susunDaftarIp(daftar) {
  const entri = (Array.isArray(daftar) ? daftar : []).map((s) => String(s).trim()).filter(ipCidrValid);
  const kunci = entri.join(',');
  const ada = cache.get(kunci);
  if (ada) return ada;
  const blok = new net.BlockList();
  for (const e of entri) {
    const [base, bits] = e.split('/');
    const ip = normalIp(base);
    const tipe = net.isIPv4(ip) ? 'ipv4' : 'ipv6';
    if (bits === undefined) blok.addAddress(ip, tipe);
    else blok.addSubnet(ip, Number(bits), tipe);
  }
  const hasil = { kosong: entri.length === 0, blok, entri };
  if (cache.size > 50) cache.clear();
  cache.set(kunci, hasil);
  return hasil;
}

/**
 * Apakah alamat termasuk daftar? Daftar KOSONG = tidak ada pembatasan (true).
 * Alamat kosong/tidak valid saat daftar terisi → false (gagal tertutup).
 */
export function ipDiizinkanDaftar(daftar, alamat) {
  const d = susunDaftarIp(daftar);
  if (d.kosong) return true;
  const ip = normalIp(alamat);
  if (net.isIPv4(ip)) return d.blok.check(ip, 'ipv4');
  if (net.isIPv6(ip)) return d.blok.check(ip, 'ipv6');
  return false;
}

/**
 * Pembatasan IP akun ber-hak tinggi berlaku untuk pengguna ini? (fungsi murni)
 * @param {{ admin_ip_izin?: string[], admin_ip_level?: number }} kebijakan
 * @param {number} levelPeran
 * @param {string} ip
 * @returns {boolean} true = DITOLAK
 */
export function ditolakIpAdmin(kebijakan, levelPeran, ip) {
  if (process.env.ADMIN_IP_IZIN_ABAIKAN === 'true') return false; // pemulihan darurat (akses server)
  const daftar = kebijakan?.admin_ip_izin ?? [];
  if (!Array.isArray(daftar) || !daftar.length) return false;
  const level = Number(kebijakan?.admin_ip_level ?? 80);
  if (!(Number(levelPeran) >= level)) return false;
  return !ipDiizinkanDaftar(daftar, ip);
}
