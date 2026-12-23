/**
 * PROXY (pengganti "middleware" sejak Next.js 16).
 *
 * Pemeriksaan cepat (optimistic): jika tidak ada cookie penanda sesi, langsung
 * arahkan ke /login sebelum halaman dirender. Ini hanya untuk kenyamanan;
 * verifikasi sesi yang sesungguhnya dilakukan backend di setiap request API.
 */
import { NextResponse, type NextRequest } from "next/server";

/** Halaman yang boleh dibuka tanpa login. */
// /verifikasi: halaman publik cek keaslian dokumen lewat QR (lihat modules/verifikasi).
// /survei: survei kepuasan pasien lewat QR (tanpa login).
// /portal: portal pasien (punya login OTP sendiri, terpisah dari login petugas).
const PUBLIC_PREFIXES = ["/login", "/kiosk", "/display", "/verifikasi", "/survei", "/portal"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isPublic = PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const hasSession = request.cookies.has("simrs_session");

  if (!isPublic && !hasSession) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  // CATATAN: /login TIDAK lagi dialihkan ke /dashboard hanya karena cookie penanda
  // ada. Cookie itu bisa tertinggal setelah sesi habis di server (mis. ditinggal
  // berjam-jam / sesi dicabut) → dashboard melempar ke login, login melempar ke
  // dashboard, berputar tanpa henti. Halaman login memeriksa sesi SUNGGUHAN ke
  // server lalu mengarahkan sendiri bila masih login.
  return NextResponse.next();
}

export const config = {
  // Lewati file statis, API (diteruskan ke backend), dan aset Next.js.
  matcher: ["/((?!api|files|socket.io|_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:png|jpg|jpeg|svg|webp|ico|mp3|wav|mjs)$).*)"],
};
