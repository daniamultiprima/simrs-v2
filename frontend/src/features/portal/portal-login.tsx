"use client";

/**
 * MASUK PORTAL PASIEN — No. RM / No. kartu BPJS / NIK + tanggal lahir, lalu salah satu dari 3 cara:
 *   - Password  : dibuat pasien sendiri di menu Akun (opsional)
 *   - Kode WhatsApp / Kode email : kode sekali pakai 6 angka
 * Cara yang tampil mengikuti saklar Super Admin (GET /portal/metode-login).
 * KEAMANAN: pesan respons selalu sama walau data tidak cocok (tidak membocorkan apakah pasien terdaftar);
 * kode berlaku 5 menit & dibatasi percobaan; password salah 5x -> dikunci 15 menit.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Lock, Mail, MessageCircle, ShieldCheck } from "lucide-react";
import { hariIni } from "@/lib/standar";
import { useBranding } from "@/components/providers/branding";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { portalApi, type Profil } from "./portal-api";
import { PemilihBahasa, terjemahPesanServer, usePortalI18n } from "./i18n";

/** Penanda galat "sesi habis" (dari ?habis=1) agar teksnya ikut bahasa aktif. */
const SESI_HABIS = Symbol("sesi-habis");

type Minta = { request_id: string; kanal: "WA" | "EMAIL"; tujuan: string; pesan: string; kode_debug?: string };
type Cara = "PASSWORD" | "WA" | "EMAIL";
type MetodeLogin = { password: boolean; wa: boolean; email: boolean; pengirim?: { wa: boolean; email: boolean } };
const KUNCI_CARA = "portal-cara-masuk";
const bacaCara = (): Cara | null => {
  try {
    const v = localStorage.getItem(KUNCI_CARA);
    return v === "PASSWORD" || v === "WA" || v === "EMAIL" ? v : null;
  } catch {
    return null;
  }
};

export function PortalLogin() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const { rumah_sakit } = useBranding();
  const { t, galat, bahasa } = usePortalI18n();
  const [identitas, setIdentitas] = useState("");
  const [tglLahir, setTglLahir] = useState("");
  const [otp, setOtp] = useState<Minta | null>(null);
  const [kode, setKode] = useState("");
  // Galat disimpan sebagai nilai mentah lalu diterjemahkan saat render → ikut berganti bila bahasa diubah.
  const [err, setErr] = useState<unknown>(params.get("habis") ? SESI_HABIS : null);
  const [loading, setLoading] = useState(false);
  const [jeda, setJeda] = useState(0);
  const [password, setPassword] = useState("");
  const [caraPilih, setCaraPilih] = useState<Cara | null>(() => bacaCara());
  const kodeRef = useRef<HTMLInputElement>(null);

  // Cara masuk yang diaktifkan rumah sakit (saklar Super Admin).
  const metode = useQuery({ queryKey: ["portal", "metode-login"], queryFn: () => portalApi.get<MetodeLogin>("/metode-login"), staleTime: 60_000 });
  const tersedia: Cara[] = metode.data ? ([metode.data.wa && "WA", metode.data.email && "EMAIL", metode.data.password && "PASSWORD"].filter(Boolean) as Cara[]) : [];
  const cara: Cara | null = caraPilih && tersedia.includes(caraPilih) ? caraPilih : (tersedia[0] ?? null);
  const pilihCara = (c: Cara) => {
    setCaraPilih(c);
    setErr(null);
    try {
      localStorage.setItem(KUNCI_CARA, c);
    } catch {
      /* penyimpanan lokal tidak tersedia */
    }
  };

  // Bila sudah punya sesi portal aktif → langsung ke beranda.
  useEffect(() => {
    let batal = false;
    portalApi.get<Profil>("/me").then(() => !batal && router.replace("/portal/beranda")).catch(() => undefined);
    return () => {
      batal = true;
    };
  }, [router]);

  useEffect(() => {
    if (jeda <= 0) return;
    const t = setTimeout(() => setJeda((j) => j - 1), 1000);
    return () => clearTimeout(t);
  }, [jeda]);

  const minta = async () => {
    setErr(null);
    setLoading(true);
    try {
      const r = await portalApi.post<Minta>("/otp/minta", { identitas: identitas.trim(), tanggal_lahir: tglLahir, kanal: cara === "EMAIL" ? "EMAIL" : "WA" });
      setOtp(r);
      setKode(r.kode_debug ?? "");
      setJeda(60);
      setTimeout(() => kodeRef.current?.focus(), 50);
    } catch (e) {
      setErr(e);
    } finally {
      setLoading(false);
    }
  };

  const masukPassword = async () => {
    setErr(null);
    setLoading(true);
    try {
      const me = await portalApi.post<Profil & { wajib_ganti_password?: boolean }>("/login", { identitas: identitas.trim(), tanggal_lahir: tglLahir, password });
      qc.setQueryData(["portal", "me"], me);
      // Password sementara dari rumah sakit (reset Super Admin) → langsung diminta membuat password sendiri.
      router.replace(me.wajib_ganti_password ? "/portal/akun?ganti=1" : "/portal/beranda");
    } catch (e) {
      setErr(e);
      setPassword("");
    } finally {
      setLoading(false);
    }
  };

  const verifikasi = async () => {
    if (!otp) return;
    setErr(null);
    setLoading(true);
    try {
      const me = await portalApi.post<Profil>("/otp/verifikasi", { request_id: otp.request_id, kode });
      qc.setQueryData(["portal", "me"], me);
      router.replace("/portal/beranda");
    } catch (e) {
      setErr(e);
      setKode("");
    } finally {
      setLoading(false);
    }
  };

  // No. RM (≤ 10 digit), No. kartu BPJS (13 digit), atau NIK (16 digit) — sama dengan server.
  const identitasValid = /^(\d{1,10}|\d{13}|\d{16})$/.test(identitas.trim());
  const identitasGalat =
    identitas && !identitasValid
      ? t("Isi No. RM, No. kartu BPJS (13 digit), atau NIK (16 digit)", "Enter your medical record number, BPJS card number (13 digits), or NIK (16 digits)")
      : undefined;
  const teksGalat = err === SESI_HABIS ? t("Sesi Anda berakhir. Silakan masuk kembali.", "Your session has ended. Please sign in again.") : err ? galat(err) : null;
  // Pesan generik OTP berasal dari server (Bahasa Indonesia) → diterjemahkan bila dikenal kamus.
  const pesanOtp = otp ? (bahasa === "en" ? (terjemahPesanServer(otp.pesan) ?? otp.pesan) : otp.pesan) : "";

  return (
    <div className="flex min-h-dvh flex-col bg-gradient-to-b from-primary-soft via-surface to-surface">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-10">
        <div className="mb-4 flex justify-end">
          <PemilihBahasa />
        </div>
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-primary-600 text-white shadow-soft">
            <ShieldCheck className="size-8" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">{t("Portal Pasien", "Patient Portal")}</h1>
          <p className="mt-1 text-sm text-muted">{rumah_sakit.nama}</p>
        </div>

        <div className="rounded-3xl border border-border bg-surface p-6 shadow-soft">
          {teksGalat && <Alert tone="danger" className="mb-4">{teksGalat}</Alert>}
          {!otp ? (
            metode.isLoading ? (
              <div className="grid place-items-center py-10"><Spinner /></div>
            ) : !cara ? (
              <Alert tone="warning">
                {t("Masuk portal sedang tidak tersedia. Silakan hubungi bagian pendaftaran rumah sakit.", "Sign-in is currently unavailable. Please contact the hospital registration desk.")}
              </Alert>
            ) : (
              <form
                className="space-y-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!identitasValid || !tglLahir) return;
                  if (cara === "PASSWORD") {
                    if (password) masukPassword();
                  } else minta();
                }}
              >
                {tersedia.length > 1 && (
                  // Pilihan cara masuk: tombol sama lebar (muat di layar ponsel 320px), ikon di atas label.
                  <div role="tablist" aria-label={t("Cara masuk", "Sign-in method")} className={`grid gap-1 rounded-xl bg-surface-2 p-1 ${tersedia.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
                    {(
                      [
                        ["WA", t("WhatsApp", "WhatsApp"), <MessageCircle key="wa" className="size-4" />],
                        ["EMAIL", t("Email", "Email"), <Mail key="em" className="size-4" />],
                        ["PASSWORD", t("Password", "Password"), <Lock key="pw" className="size-4" />],
                      ] as const
                    )
                      .filter(([v]) => tersedia.includes(v))
                      .map(([v, label, ikon]) => (
                        <button
                          key={v}
                          type="button"
                          role="tab"
                          aria-selected={cara === v}
                          onClick={() => pilihCara(v)}
                          className={`flex min-w-0 flex-col items-center gap-0.5 rounded-lg px-1 py-2 text-xs font-semibold transition-colors ${cara === v ? "bg-surface text-fg shadow-soft" : "text-muted hover:text-fg"}`}
                        >
                          {ikon}
                          <span className="truncate">{label}</span>
                        </button>
                      ))}
                  </div>
                )}
                <Field
                  label={t("No. Rekam Medis, No. Kartu BPJS, atau NIK", "Medical record no., BPJS card no., or NIK (national ID)")}
                  hint={t("Tertera di kartu berobat / kartu JKN / KTP", "Printed on your patient card / JKN card / ID card")}
                  error={identitasGalat}
                >
                  <Input inputMode="numeric" autoComplete="username" value={identitas} onChange={(e) => setIdentitas(e.target.value.replace(/\D/g, "").slice(0, 16))} placeholder={t("mis. 00012345", "e.g. 00012345")} className="h-12 text-base" />
                </Field>
                <Field label={t("Tanggal lahir", "Date of birth")}>
                  <Input type="date" value={tglLahir} max={hariIni()} onChange={(e) => setTglLahir(e.target.value)} className="h-12 text-base" />
                </Field>
                {cara === "PASSWORD" ? (
                  <>
                    <Field label={t("Password", "Password")}>
                      <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12 text-base" />
                    </Field>
                    <Button type="submit" size="lg" className="w-full" icon={<Lock />} loading={loading} disabled={!identitasValid || !tglLahir || !password}>
                      {t("Masuk", "Sign in")}
                    </Button>
                    {(tersedia.includes("WA") || tersedia.includes("EMAIL")) && (
                      <p className="text-center text-sm text-muted">
                        {t("Lupa password atau belum punya?", "Forgot or no password yet?")}{" "}
                        <button type="button" className="font-semibold text-primary-600" onClick={() => pilihCara(tersedia.includes("WA") ? "WA" : "EMAIL")}>
                          {t("Masuk dengan kode", "Sign in with a code")}
                        </button>
                        {t(", lalu buat password di menu Akun.", ", then set a password in the Account menu.")}
                      </p>
                    )}
                  </>
                ) : (
                  <Button type="submit" size="lg" className="w-full" icon={cara === "EMAIL" ? <Mail /> : <KeyRound />} loading={loading} disabled={!identitasValid || !tglLahir}>
                    {cara === "EMAIL" ? t("Kirim Kode ke Email", "Send Code to Email") : t("Kirim Kode ke WhatsApp", "Send Code to WhatsApp")}
                  </Button>
                )}
              </form>
            )
          ) : (
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (kode.length === 6) verifikasi();
              }}
            >
              <Alert tone="info">{pesanOtp} {t("Kode dikirim via {kanal} ke", "The code is sent via {kanal} to", { kanal: otp.kanal === "WA" ? "WhatsApp" : "email" })} <b className="tabular">{otp.tujuan}</b>.</Alert>
              {otp.kode_debug && <p className="text-center text-xs text-warning">{t("Mode uji: kode {kode}", "Test mode: code {kode}", { kode: otp.kode_debug })}</p>}
              <Field label={t("Kode 6 angka", "6-digit code")}>
                <Input
                  ref={kodeRef}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={kode}
                  onChange={(e) => setKode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="tabular h-14 text-center text-2xl font-bold tracking-[0.5em]"
                  aria-label={t("Kode OTP", "One-time code")}
                />
              </Field>
              <Button type="submit" size="lg" className="w-full" icon={<Lock />} loading={loading} disabled={kode.length !== 6}>
                {t("Masuk", "Sign in")}
              </Button>
              <div className="flex items-center justify-between text-sm">
                <button type="button" className="font-semibold text-muted hover:text-fg" onClick={() => { setOtp(null); setKode(""); setErr(null); }}>
                  {t("Ganti data", "Change details")}
                </button>
                <button type="button" className="font-semibold text-primary-600 disabled:text-subtle" disabled={jeda > 0 || loading} onClick={minta}>
                  {jeda > 0 ? t("Kirim ulang ({detik})", "Resend ({detik})", { detik: jeda }) : t("Kirim ulang kode", "Resend code")}
                </button>
              </div>
            </form>
          )}
        </div>

        <p className="mt-6 text-center text-xs leading-relaxed text-subtle">
          {t(
            "Petugas rumah sakit tidak akan pernah meminta kode masuk Anda. Data Anda dilindungi sesuai ketentuan kerahasiaan rekam medis.",
            "Hospital staff will never ask for your sign-in code. Your data is protected under medical record confidentiality rules.",
          )}{" "}
          <Link href="/portal/kebijakan-privasi" className="font-semibold text-primary-600 underline">{t("Kebijakan privasi", "Privacy policy")}</Link>
        </p>
      </main>
    </div>
  );
}
