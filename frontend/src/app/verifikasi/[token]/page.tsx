/**
 * HALAMAN PUBLIK VERIFIKASI DOKUMEN — /verifikasi/<token>
 *
 * Dibuka saat seseorang memindai QR di dokumen cetak RS (resume, hasil lab,
 * surat, kwitansi). Menampilkan status keaslian & ringkasan non-sensitif.
 * Tidak memerlukan login. Data selalu terbaru (tidak di-cache).
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { BadgeCheck, CircleAlert, Hospital, ShieldX } from "lucide-react";
import { getPublicSettings } from "@/lib/settings-server";

export const metadata: Metadata = { title: "Verifikasi Dokumen", robots: { index: false, follow: false } };

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4000";

type Hasil = {
  valid: boolean;
  status?: string;
  alasan?: string;
  jenis_label?: string;
  diterbitkan_at?: string;
  data?: Record<string, string>;
  rumah_sakit?: { nama: string; alamat: string; kota: string; telepon: string };
};

const PESAN: Record<string, string> = {
  TIDAK_DITEMUKAN: "Kode verifikasi tidak dikenal. Dokumen kemungkinan bukan dokumen resmi rumah sakit ini.",
  DICABUT: "Verifikasi dokumen ini telah dicabut oleh rumah sakit.",
  KADALUARSA: "Masa berlaku verifikasi dokumen ini telah habis.",
  SUMBER_DIHAPUS: "Dokumen sumber sudah tidak berlaku.",
  DIBATALKAN: "Dokumen ini telah DIBATALKAN oleh rumah sakit.",
};

/** "2026-11-18 12:40:05" → "18/11/2026 12:40 WIB" (waktu server = WIB). */
function waktuTerbit(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]} WIB` : v.slice(0, 16);
}

async function Content({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const settings = await getPublicSettings();
  let hasil: Hasil = { valid: false, alasan: "TIDAK_DITEMUKAN" };
  let gagal = false;
  if (/^[A-Za-z0-9_-]{24}$/.test(token)) {
    // Teruskan IP pemindai: permintaan ini dikirim oleh SERVER Next.js, sehingga tanpa
    // X-Forwarded-For semua pemindai di seluruh dunia berbagi satu kuota batas laju
    // (30/menit) milik IP server → verifikasi QR gagal massal saat ramai.
    const xff = (await headers()).get("x-forwarded-for") ?? "";
    const ipPemindai = xff.split(",").map((s) => s.trim()).filter(Boolean).pop();
    try {
      const res = await fetch(`${BACKEND_URL}/api/v1/verifikasi/${token}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
        headers: ipPemindai ? { "X-Forwarded-For": ipPemindai } : undefined,
      });
      const json = await res.json();
      if (res.status === 429) gagal = true;
      else if (json?.data) hasil = json.data;
    } catch {
      gagal = true;
    }
  }

  const rs = hasil.rumah_sakit ?? settings.rumah_sakit;
  const ok = hasil.valid && hasil.status !== "BELUM_FINAL";
  const pending = hasil.valid && hasil.status === "BELUM_FINAL";
  const pesan = PESAN[hasil.status ?? ""] ?? PESAN[hasil.alasan ?? ""] ?? PESAN.TIDAK_DITEMUKAN;

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-5 py-10">
      <div className="mb-6 flex items-center gap-3">
        {settings.branding.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={settings.branding.logo_url} alt="" className="size-12 rounded-xl object-contain" />
        ) : (
          <div className="grid size-12 place-items-center rounded-xl bg-primary-600 text-white">
            <Hospital className="size-6" />
          </div>
        )}
        <div>
          <p className="font-extrabold leading-tight">{rs.nama}</p>
          <p className="text-xs text-muted">{[rs.alamat, rs.kota].filter(Boolean).join(", ")}</p>
        </div>
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
        <div className={`flex items-center gap-3 px-5 py-4 ${gagal ? "bg-warning-soft text-warning" : ok ? "bg-success-soft text-success" : pending ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger"}`}>
          {gagal ? <CircleAlert className="size-8 shrink-0" /> : ok ? <BadgeCheck className="size-8 shrink-0" /> : pending ? <CircleAlert className="size-8 shrink-0" /> : <ShieldX className="size-8 shrink-0" />}
          <div>
            <h1 className="text-lg font-extrabold">{gagal ? "Tidak dapat memeriksa saat ini" : ok ? "Dokumen asli ✔" : pending ? "Dokumen belum final" : "Dokumen tidak terverifikasi"}</h1>
            <p className="text-sm opacity-90">
              {gagal ? "Coba lagi beberapa saat." : ok ? `${hasil.jenis_label} ini diterbitkan resmi oleh ${rs.nama}.` : pending ? "Hasil masih dalam proses validasi." : pesan}
            </p>
          </div>
        </div>
        {hasil.data && Object.keys(hasil.data).length > 0 && (
          <dl className="divide-y divide-border px-5">
            <div className="flex justify-between gap-4 py-2.5 text-sm">
              <dt className="text-muted">Jenis dokumen</dt>
              <dd className="text-right font-semibold">{hasil.jenis_label}</dd>
            </div>
            {Object.entries(hasil.data).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 py-2.5 text-sm">
                <dt className="text-muted">{k}</dt>
                <dd className="text-right font-semibold">{v || "-"}</dd>
              </div>
            ))}
            {hasil.diterbitkan_at && (
              <div className="flex justify-between gap-4 py-2.5 text-sm">
                <dt className="text-muted">QR diterbitkan</dt>
                <dd className="text-right font-semibold">{waktuTerbit(hasil.diterbitkan_at)}</dd>
              </div>
            )}
          </dl>
        )}
      </section>

      <p className="mt-5 text-center text-xs text-subtle">
        Demi privasi pasien (UU 27/2022), hanya ringkasan non-sensitif yang ditampilkan.
        {rs.telepon ? ` Konfirmasi: ${rs.telepon}.` : ""}
      </p>
    </main>
  );
}

export default function Page({ params }: PageProps<"/verifikasi/[token]">) {
  return (
    <Suspense fallback={<main className="grid min-h-screen place-items-center text-sm text-muted">Memeriksa keaslian dokumen…</main>}>
      <Content params={params} />
    </Suspense>
  );
}
