/**
 * IKON PWA PORTAL PASIEN (PNG) — /portal/ikon/192, /portal/ikon/512, /portal/ikon/180 (Apple), /portal/ikon/maskable-512.
 * Android/Chrome mensyaratkan ikon PNG 192 & 512 agar portal bisa "dipasang". Bila RS belum mengunggah ikon
 * aplikasi, ikon dibangkitkan dari warna utama & inisial RS (bukan favicon .ico yang ditolak Chrome).
 * Versi "maskable" memberi ruang aman 20% agar tidak terpotong bentuk ikon launcher Android.
 */
import { ImageResponse } from "next/og";
import { getPublicSettings } from "@/lib/settings-server";

const UKURAN: Record<string, { px: number; maskable: boolean }> = {
  "180": { px: 180, maskable: false },
  "192": { px: 192, maskable: false },
  "512": { px: 512, maskable: false },
  "maskable-512": { px: 512, maskable: true },
};

const inisial = (nama: string) =>
  nama
    .replace(/^(RS|RSU|RSIA|RSUD|RSAB|RUMAH SAKIT)\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((k) => k[0]!.toUpperCase())
    .join("") || "RS";

export async function GET(_req: Request, ctx: { params: Promise<{ ukuran: string }> }) {
  const { ukuran } = await ctx.params;
  const u = UKURAN[ukuran];
  if (!u) return new Response("Tidak ditemukan", { status: 404 });
  const { rumah_sakit, branding } = await getPublicSettings();
  const warna = /^#[0-9a-f]{6}$/i.test(branding.warna_utama) ? branding.warna_utama : "#0E7C86";
  const teks = inisial(rumah_sakit.nama_singkat || rumah_sakit.nama || "RS");
  const isi = u.maskable ? u.px * 0.6 : u.px * 0.78; // maskable: zona aman ±80% → konten 60%
  const sudut = u.maskable ? 0 : Math.round(u.px * 0.22);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: u.maskable ? warna : "transparent" }}>
        <div
          style={{
            width: u.maskable ? isi : u.px,
            height: u.maskable ? isi : u.px,
            borderRadius: sudut,
            background: warna,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            color: "#ffffff",
          }}
        >
          {/* Tanda tambah (layanan kesehatan) + inisial RS */}
          <div style={{ display: "flex", position: "relative", width: isi * 0.42, height: isi * 0.42, marginBottom: isi * 0.04 }}>
            <div style={{ position: "absolute", left: "36%", top: 0, width: "28%", height: "100%", background: "#ffffff", borderRadius: isi * 0.03 }} />
            <div style={{ position: "absolute", top: "36%", left: 0, height: "28%", width: "100%", background: "#ffffff", borderRadius: isi * 0.03 }} />
          </div>
          <div style={{ fontSize: isi * 0.2, fontWeight: 800, letterSpacing: isi * 0.01, display: "flex" }}>{teks}</div>
        </div>
      </div>
    ),
    { width: u.px, height: u.px, headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
