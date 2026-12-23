/**
 * /display — daftar layar TV publik (pilih layar untuk dibuka di monitor).
 * Opsi per TV (filter unit, tema, interval, panel) diatur admin di
 * Pengaturan → Layar Informasi lalu dibuka dengan ?profil=<kode>.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { MenuIcon } from "@/components/layout/menu-icon";
import { LAYAR } from "@/features/display/meta";

export const metadata: Metadata = { title: "Pilih Layar" };

const CONTOH: Record<string, string> = {
  antrean: "?jenis=ADMISI · ?unit=3,4",
  farmasi: "?unit=<id depo>",
  "jadwal-dokter": "?rentang=minggu",
  kamar: "?unit=<id ruang>",
  informasi: "?tema=terang",
  igd: "",
  gabungan: "?panel=antrean,kamar,jadwal",
};

export default function Page() {
  return (
    <div
      className="min-h-screen px-6 py-12 text-white"
      style={{
        background:
          "radial-gradient(60vw 50vh at 0% 0%, color-mix(in oklab, var(--brand) 28%, transparent), transparent 70%), radial-gradient(50vw 45vh at 100% 100%, color-mix(in oklab, var(--brand) 16%, transparent), transparent 70%), #060a14",
      }}
    >
      <div className="mx-auto max-w-6xl">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary-300">Layar Informasi</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight">Pilih layar TV</h1>
        <p className="mt-3 max-w-3xl leading-relaxed text-slate-300">
          Pilih layar untuk ditampilkan di TV / monitor. Data diperbarui otomatis secara realtime dan tidak memuat identitas pasien. Tekan dua kali pada layar untuk mode layar penuh. Untuk TV
          tanpa mouse, jalankan Chrome dengan <code className="rounded bg-white/10 px-1.5 py-0.5 text-[0.85em]">--kiosk --autoplay-policy=no-user-gesture-required</code> agar suara panggilan
          langsung aktif.
        </p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {LAYAR.map((l) => (
            <Link
              key={l.jenis}
              href={`/display/${l.jenis}`}
              className="group flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition hover:-translate-y-0.5 hover:border-white/25 hover:bg-white/[0.07]"
            >
              <span className="grid size-12 place-items-center rounded-xl bg-gradient-to-br from-primary-500 to-primary-800 text-white shadow-lg shadow-black/30">
                <MenuIcon name={l.ikon} className="size-6" />
              </span>
              <span className="text-lg font-bold">{l.label}</span>
              <span className="text-sm leading-relaxed text-slate-300">{l.deskripsi}</span>
              <span className="mt-auto border-t border-white/10 pt-3 font-mono text-xs text-slate-400">
                /display/{l.jenis}
                {CONTOH[l.jenis] ? <span className="block text-slate-500">contoh: {CONTOH[l.jenis]}</span> : null}
              </span>
            </Link>
          ))}
        </div>
        <p className="mt-10 text-sm text-slate-400">Profil layar, slide pengumuman, teks berjalan, dan tautan + kode QR per TV dikelola di menu Pengaturan RS → Layar Informasi (TV).</p>
      </div>
    </div>
  );
}
