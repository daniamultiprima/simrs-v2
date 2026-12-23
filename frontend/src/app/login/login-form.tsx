"use client";

/**
 * HALAMAN LOGIN PETUGAS.
 *
 * UX:
 *  - Memeriksa sesi SUNGGUHAN ke server saat dibuka (bukan sekadar cookie penanda):
 *    masih login → langsung ke halaman tujuan; sesi habis → tetap di sini.
 *    (Mencegah putaran dashboard ⇄ login setelah tab ditinggal berjam-jam.)
 *  - Sapaan sesuai waktu, peringatan Caps Lock, opsi "ingat username" (password
 *    TIDAK pernah disimpan), animasi getar saat gagal, langkah 2FA terpisah.
 *  - Logo, nama RS, slogan, gambar latar, & warna mengikuti pengaturan branding.
 */
import { useEffect, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, BadgeCheck, CloudCog, Eye, EyeOff, Hospital, KeyRound, Loader2, Lock, ShieldCheck, Stethoscope, TriangleAlert, User } from "lucide-react";
import { api, ApiError, clearSessionMarker } from "@/lib/api";
import { useBranding } from "@/components/providers/branding";
import { ME_KEY } from "@/hooks/use-auth";
import { dengarSesi, siarkanSesi } from "@/lib/sesi-tab";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import type { CurrentUser } from "@/lib/types";

const schema = z.object({
  username: z.string().trim().min(1, "Username wajib diisi"),
  password: z.string().min(1, "Password wajib diisi"),
});
type Values = z.infer<typeof schema>;

const INGAT_KEY = "simrs-ingat-username";

/**
 * Hanya izinkan redirect ke path internal (cegah open-redirect ke situs lain).
 * KEAMANAN: "/\\evil.com" & "//evil.com" ditafsirkan browser sebagai domain lain → ditolak.
 */
function safeNext(next: string | null) {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\") || /[\u0000-\u001f]/.test(next)) return "/dashboard";
  if (next.startsWith("/login")) return "/dashboard";
  return next;
}

/**
 * PERFORMA: parameter URL (?next, ?expired) dibaca dari window.location saat dibutuhkan,
 * BUKAN lewat useSearchParams(). useSearchParams membuat seluruh halaman login dirender
 * di klien saja (layar kosong sampai JS selesai dimuat); tanpanya kerangka halaman
 * (panel brand + "Memeriksa sesi…") ikut di-prerender dan tampil seketika.
 */
function paramUrl(nama: string) {
  return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(nama);
}

function sapaan() {
  const j = new Date().getHours();
  return j < 11 ? "Selamat pagi" : j < 15 ? "Selamat siang" : j < 18 ? "Selamat sore" : "Selamat malam";
}

type LoginResult = (CurrentUser & { perlu_2fa?: false; wajib_2fa?: boolean; mfa_aktif?: boolean }) | { perlu_2fa: true; tantangan: string };

const SOROTAN = [
  { icon: Stethoscope, judul: "Rekam medis terintegrasi", teks: "RJ, IGD, rawat inap, penunjang & farmasi dalam satu alur." },
  { icon: CloudCog, judul: "BPJS & SATUSEHAT", teks: "Bridging VClaim, antrean online, dan interoperabilitas Kemenkes." },
  { icon: ShieldCheck, judul: "Aman & teraudit", teks: "Akses berbasis peran, 2FA, dan jejak audit anti-manipulasi." },
];

/** Logo RS dari pengaturan branding, atau ikon bawaan. */
function Logo({ url, besar }: { url?: string; besar?: boolean }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className={cn("rounded-2xl bg-white object-contain p-1.5 shadow-soft", besar ? "size-14" : "size-12")} />
  ) : (
    <div className={cn("grid place-items-center rounded-2xl bg-gradient-to-br from-primary-500 to-primary-700 text-white shadow-soft", besar ? "size-14" : "size-12")}>
      <Hospital className={besar ? "size-7" : "size-6"} />
    </div>
  );
}

export function LoginForm({ tahun }: { tahun: number }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { rumah_sakit, branding, aplikasi } = useBranding();

  const [memeriksa, setMemeriksa] = useState(true);
  const [showPass, setShowPass] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [ingat, setIngat] = useState(false);
  const [getar, setGetar] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const { register, handleSubmit, formState, setValue, setFocus } = useForm<Values>({ resolver: zodResolver(schema) });
  // Langkah ke-2 (verifikasi 2 langkah): tantangan dari server + kode dari aplikasi authenticator.
  const [tantangan, setTantangan] = useState<string | null>(null);
  const [kode, setKode] = useState("");
  const [pakaiPemulihan, setPakaiPemulihan] = useState(false);
  const [verifying, setVerifying] = useState(false);

  // Periksa sesi sungguhan sekali saat halaman dibuka.
  useEffect(() => {
    let batal = false;
    api
      .get<CurrentUser>("/auth/me")
      .then((u) => {
        if (batal) return;
        qc.setQueryData(ME_KEY, u);
        // Sesi masih berlaku tetapi penanda bisa hilang (mis. sempat dihapus saat server
        // mati). Tanpa penanda, proxy melempar halaman tujuan kembali ke /login →
        // login ⇄ tujuan berputar tanpa henti. Pasang lagi sebelum berpindah.
        if (!/(?:^|;\s*)simrs_session=/.test(document.cookie)) document.cookie = "simrs_session=1; path=/; SameSite=Lax";
        router.replace(safeNext(paramUrl("next")));
      })
      .catch((e: unknown) => {
        if (batal) return;
        // Hanya buang penanda bila sesi MEMANG tidak berlaku (401/403) — bukan saat
        // server/jaringan sedang gangguan (sesi bisa masih sah).
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) clearSessionMarker();
        if (paramUrl("expired")) setError("Sesi Anda telah berakhir. Silakan masuk kembali.");
        setMemeriksa(false);
        try {
          const u = localStorage.getItem(INGAT_KEY);
          if (u) {
            setValue("username", u);
            setIngat(true);
            setTimeout(() => setFocus("password"), 0);
          } else setTimeout(() => setFocus("username"), 0);
        } catch {
          /* localStorage diblokir — abaikan */
        }
      });
    return () => {
      batal = true;
    };
  }, [qc, router, setValue, setFocus]);

  // Login berhasil di tab lain (cookie sesi sama) → tab login ini ikut ke halaman tujuan.
  useEffect(() => dengarSesi((e) => e.jenis === "masuk" && window.location.replace(safeNext(paramUrl("next")))), []);

  const gagal = (msg: string) => {
    setError(msg);
    setGetar((g) => g + 1);
  };

  const selesai = (user: CurrentUser & { wajib_2fa?: boolean; mfa_aktif?: boolean }) => {
    // Sisa cache pengguna sebelumnya (mis. sesi habis tanpa muat ulang) tidak boleh terbawa.
    qc.clear();
    qc.setQueryData(ME_KEY, user);
    siarkanSesi("masuk", user.id); // tab lain yang masih atas nama pengguna lain → dimuat ulang
    // KEAMANAN: akun yang wajib 2FA tetapi belum mendaftar → langsung ke halaman pendaftaran.
    if (user.wajib_2fa && !user.mfa_aktif) router.replace("/akun/keamanan?wajib=1");
    else router.replace(safeNext(paramUrl("next")));
  };

  const onSubmit = async (values: Values) => {
    setError(null);
    try {
      if (ingat) localStorage.setItem(INGAT_KEY, values.username.trim());
      else localStorage.removeItem(INGAT_KEY);
    } catch {
      /* abaikan */
    }
    try {
      const res = await api.post<LoginResult>("/auth/login", values);
      if (res.perlu_2fa) {
        setTantangan(res.tantangan);
        setKode("");
        return;
      }
      selesai(res);
    } catch (e) {
      gagal(e instanceof ApiError ? e.message : "Tidak dapat terhubung ke server. Periksa jaringan Anda.");
    }
  };

  const onVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tantangan || verifying) return;
    setError(null);
    setVerifying(true);
    try {
      const user = await api.post<CurrentUser & { wajib_2fa?: boolean; mfa_aktif?: boolean }>("/auth/login/2fa", { tantangan, kode: kode.trim() });
      selesai(user);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Tidak dapat terhubung ke server";
      gagal(msg);
      // Tantangan habis / terlalu banyak salah → kembali ke langkah password.
      if (err instanceof ApiError && /login ulang/i.test(msg)) setTantangan(null);
      setKode("");
    } finally {
      setVerifying(false);
    }
  };

  const cekCaps = (e: KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState?.("CapsLock") ?? false);
  const namaRs = rumah_sakit.nama || "Rumah Sakit";
  const namaApp = aplikasi?.nama_aplikasi || "Sistem Informasi Manajemen Rumah Sakit";


  return (
    <div className="grid min-h-screen bg-bg lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      {/* ================= PANEL BRAND (desktop) ================= */}
      <aside className="relative hidden overflow-hidden bg-primary-900 text-white lg:block">
        {branding.gambar_login_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={branding.gambar_login_url} alt="" className="absolute inset-0 size-full object-cover opacity-30 mix-blend-luminosity" />
        ) : null}
        {/* Gradien & pola lembut */}
        <div className="absolute inset-0 bg-[radial-gradient(60%_50%_at_15%_10%,color-mix(in_oklab,var(--brand)_70%,white)_0%,transparent_60%),radial-gradient(50%_45%_at_90%_90%,color-mix(in_oklab,var(--accent)_55%,transparent)_0%,transparent_65%)] opacity-70" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgb(255_255_255/0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/0.06)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-white/10 blur-3xl" />

        <div className="relative flex h-full flex-col justify-between gap-10 p-12 xl:p-16">
          <div className="flex items-center gap-4">
            <Logo url={branding.logo_url} besar />
            <div className="min-w-0">
              <p className="truncate text-lg font-extrabold tracking-tight">{namaRs}</p>
              <p className="truncate text-sm text-white/65">{[rumah_sakit.kota, rumah_sakit.provinsi].filter(Boolean).join(", ") || namaApp}</p>
            </div>
          </div>

          <div className="max-w-xl">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/85 ring-1 ring-white/15 backdrop-blur">
              <BadgeCheck className="size-3.5" /> {namaApp}
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-[1.15] tracking-tight xl:text-5xl">
              {branding.slogan || "Pelayanan kesehatan yang cepat, tepat, dan terintegrasi."}
            </h1>
            <div className="mt-10 grid gap-3">
              {SOROTAN.map(({ icon: Icon, judul, teks }) => (
                <div key={judul} className="flex items-start gap-4 rounded-2xl bg-white/[0.07] p-4 ring-1 ring-white/10 backdrop-blur-sm">
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/15">
                    <Icon className="size-5" />
                  </div>
                  <div>
                    <p className="font-bold">{judul}</p>
                    <p className="text-sm leading-relaxed text-white/70">{teks}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <p className="flex items-center gap-2 text-xs text-white/55">
            <Lock className="size-3.5" /> Koneksi terenkripsi · setiap akses rekam medis tercatat sesuai Permenkes 24/2022.
          </p>
        </div>
      </aside>

      {/* ================= PANEL FORM ================= */}
      <main className="relative flex min-h-screen flex-col">
        {/* Pita brand (HP/tablet) */}
        <div className="relative overflow-hidden bg-primary-800 px-6 pb-16 pt-10 text-white lg:hidden">
          <div className="absolute inset-0 bg-[radial-gradient(70%_80%_at_10%_0%,color-mix(in_oklab,var(--brand)_70%,white)_0%,transparent_60%)] opacity-60" />
          <div className="relative flex items-center gap-3">
            <Logo url={branding.logo_url} />
            <div className="min-w-0">
              <p className="truncate font-extrabold">{namaRs}</p>
              <p className="truncate text-xs text-white/70">{namaApp}</p>
            </div>
          </div>
        </div>

        <div className="relative -mt-10 flex flex-1 items-start justify-center px-5 pb-10 lg:mt-0 lg:items-center lg:px-10">
          <div
            key={getar}
            className={cn(
              "w-full max-w-[420px] rounded-3xl border border-border bg-surface p-7 shadow-pop sm:p-9 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none",
              getar > 0 && "animate-[login-getar_380ms_ease-in-out]",
            )}
          >
            {memeriksa ? (
              <div className="flex flex-col items-center gap-3 py-16 text-sm text-muted" role="status">
                <Loader2 className="size-6 animate-spin text-primary-600" />
                Memeriksa sesi…
              </div>
            ) : (
              <>
                <p className="text-sm font-semibold text-primary-700 dark:text-primary-300">{sapaan()} 👋</p>
                <h2 className="mt-1 text-[26px] font-extrabold leading-tight tracking-tight text-fg">
                  {tantangan ? "Verifikasi 2 langkah" : "Masuk ke akun Anda"}
                </h2>
                <p className="mt-1.5 text-sm text-muted">
                  {tantangan ? "Satu langkah lagi untuk melindungi data pasien." : "Gunakan akun yang diberikan admin rumah sakit."}
                </p>

                {error && (
                  <div role="alert" className="mt-6 flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-3 text-sm font-medium text-danger">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {tantangan ? (
                  <form onSubmit={onVerify} className="mt-6 space-y-5" noValidate>
                    <div className="flex items-start gap-3 rounded-2xl bg-primary-soft p-4 text-sm">
                      <KeyRound className="mt-0.5 size-5 shrink-0 text-primary-700 dark:text-primary-300" />
                      <p className="text-fg/80">
                        {pakaiPemulihan
                          ? "Masukkan salah satu kode pemulihan (format ABCD-EFGH). Setiap kode hanya bisa dipakai sekali."
                          : "Buka aplikasi authenticator di HP Anda, lalu masukkan kode 6 digit untuk akun ini."}
                      </p>
                    </div>
                    <Field label={pakaiPemulihan ? "Kode pemulihan" : "Kode verifikasi"}>
                      <Input
                        value={kode}
                        // Tanpa maxLength: kode tempelan "123 456" / " ABCD-EFGH " dipotong SETELAH spasi dibuang
                        // (dulu maxLength={6} memotong "123 456" menjadi "123 45" sebelum onChange).
                        onChange={(e) => setKode(pakaiPemulihan ? e.target.value.toUpperCase().replace(/\s/g, "").slice(0, 9) : e.target.value.replace(/\D/g, "").slice(0, 6))}
                        inputMode={pakaiPemulihan ? "text" : "numeric"}
                        autoComplete="one-time-code"
                        autoFocus
                        placeholder={pakaiPemulihan ? "ABCD-EFGH" : "• • • • • •"}
                        className="tabular h-14 text-center text-2xl font-bold tracking-[0.5em]"
                      />
                    </Field>
                    <Button type="submit" size="lg" className="h-12 w-full text-[15px]" loading={verifying} disabled={pakaiPemulihan ? kode.length < 8 : kode.length !== 6} iconRight={<ArrowRight />}>
                      Verifikasi & masuk
                    </Button>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <button type="button" className="font-semibold text-primary-700 hover:underline dark:text-primary-300" onClick={() => { setPakaiPemulihan((v) => !v); setKode(""); }}>
                        {pakaiPemulihan ? "Pakai kode dari aplikasi" : "HP tidak tersedia? Pakai kode pemulihan"}
                      </button>
                      <button type="button" className="text-muted hover:text-fg" onClick={() => { setTantangan(null); setError(null); }}>
                        ← Kembali
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleSubmit(onSubmit)} className="mt-7 space-y-5" noValidate>
                    <Field label="Username" error={formState.errors.username?.message}>
                      <Input
                        {...register("username")}
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        leading={<User />}
                        placeholder="mis. budi.santoso"
                        className="h-12"
                        invalid={!!formState.errors.username}
                      />
                    </Field>
                    <Field
                      label="Password"
                      error={formState.errors.password?.message}
                      hint={capsLock ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-warning">
                          <TriangleAlert className="size-3.5" /> Caps Lock aktif
                        </span>
                      ) : undefined}
                    >
                      <div className="relative">
                        <Input
                          {...register("password")}
                          type={showPass ? "text" : "password"}
                          autoComplete="current-password"
                          leading={<Lock />}
                          placeholder="Masukkan password"
                          className="h-12 pr-11"
                          onKeyUp={cekCaps}
                          onKeyDown={cekCaps}
                          invalid={!!formState.errors.password}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass((s) => !s)}
                          className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
                          aria-label={showPass ? "Sembunyikan password" : "Tampilkan password"}
                        >
                          {showPass ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                    </Field>

                    <label className="flex cursor-pointer select-none items-center gap-2.5 text-sm text-muted">
                      <input type="checkbox" checked={ingat} onChange={(e) => setIngat(e.target.checked)} className="size-4 rounded accent-[var(--brand)]" />
                      Ingat username di perangkat ini
                    </label>

                    <Button type="submit" size="lg" className="h-12 w-full text-[15px]" loading={formState.isSubmitting} iconRight={<ArrowRight />}>
                      Masuk
                    </Button>

                    <p className="text-center text-xs leading-relaxed text-subtle">
                      Lupa password atau akun terkunci? Hubungi admin / unit IT rumah sakit.
                    </p>
                  </form>
                )}
              </>
            )}
          </div>
        </div>

        <footer className="px-6 pb-6 text-center text-xs text-subtle">
          © {tahun} {namaRs}
          {rumah_sakit.telepon ? ` · ${rumah_sakit.telepon}` : ""}
        </footer>
      </main>
    </div>
  );
}
