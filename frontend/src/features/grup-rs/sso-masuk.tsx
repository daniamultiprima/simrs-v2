"use client";

/**
 * HALAMAN MASUK SSO GRUP RS (/login/grup — publik, di RS ANGGOTA).
 * Token dibawa di fragmen URL (#token=…) sehingga tidak terkirim ke server sebagai bagian URL/Referer;
 * token langsung dihapus dari bilah alamat lalu ditukar dengan sesi lokal (POST /grup-rs/sso/masuk).
 * Token sekali pakai & berumur 60 detik. Bila akun lokal ber-2FA dan RS ini tidak mempercayai 2FA hub,
 * pengguna diminta kode TOTP lokal (alur /auth/login/2fa biasa).
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, KeyRound } from "lucide-react";
import { siarkanSesi } from "@/lib/sesi-tab";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert, Spinner } from "@/components/ui/feedback";

type Hasil = { perlu_2fa: true; tantangan: string } | { perlu_2fa?: false; id: number; username: string; nama: string };

async function kirim<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/v1${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-Requested-With": "simrs" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.success) throw new Error(j?.error?.message ?? `Permintaan gagal (${r.status})`);
  return j.data as T;
}

/** Sesi lokal terbentuk → kabari tab lain & muat ulang aplikasi dengan identitas baru. */
function selesai(id?: number) {
  siarkanSesi("masuk", id ?? null);
  window.location.replace("/dashboard");
}

export function SsoMasuk() {
  const [tahap, setTahap] = useState<"proses" | "2fa" | "galat">("proses");
  const [pesan, setPesan] = useState<string | null>(null);
  const [tantangan, setTantangan] = useState<string | null>(null);
  const [kode, setKode] = useState("");
  const [memverifikasi, setMemverifikasi] = useState(false);
  const sekali = useRef(false);

  useEffect(() => {
    // Token sekali pakai: efek ganda (StrictMode) tidak boleh mengirimnya dua kali.
    if (sekali.current) return;
    sekali.current = true;
    const m = /(?:^#|&)token=([^&]+)/.exec(window.location.hash);
    const token = m ? decodeURIComponent(m[1]) : null;
    window.history.replaceState(null, "", window.location.pathname);
    const proses = token
      ? kirim<Hasil>("/grup-rs/sso/masuk", { token })
      : Promise.reject(new Error("Tautan SSO tidak lengkap atau sudah dipakai. Buka kembali RS ini dari dashboard hub grup."));
    proses
      .then((d) => {
        if (d.perlu_2fa) {
          setTantangan(d.tantangan);
          setTahap("2fa");
        } else selesai(d.id);
      })
      .catch((e: Error) => {
        setTahap("galat");
        setPesan(e.message);
      });
  }, []);

  const verifikasi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tantangan || memverifikasi) return;
    if (kode.trim().length < 6) {
      setPesan("Masukkan 6 digit kode dari aplikasi authenticator (atau kode pemulihan).");
      return;
    }
    setMemverifikasi(true);
    setPesan(null);
    try {
      const u = await kirim<{ id: number }>("/auth/login/2fa", { tantangan, kode: kode.trim() });
      selesai(u.id);
    } catch (err) {
      setPesan((err as Error).message);
      setKode("");
    } finally {
      setMemverifikasi(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center bg-bg p-4">
      <Card className="w-full max-w-md space-y-4">
        <div className="flex items-center gap-3">
          <div className="grid size-11 place-items-center rounded-xl bg-primary-soft text-primary-700 [&_svg]:size-5">
            <Building2 />
          </div>
          <div>
            <h1 className="text-lg font-bold">Masuk lewat grup RS</h1>
            <p className="text-sm text-muted">Single sign-on dari hub grup</p>
          </div>
        </div>
        {tahap === "proses" && <Spinner label="Memverifikasi tautan SSO…" />}
        {tahap === "2fa" && (
          <form onSubmit={verifikasi} className="space-y-3">
            <Alert tone="info" title="Verifikasi 2 langkah RS ini">
              Akun Anda di RS ini memakai verifikasi 2 langkah. Masukkan kode dari aplikasi authenticator.
            </Alert>
            <Field label="Kode verifikasi" required error={pesan ?? undefined}>
              {/* inputMode text: kolom ini juga menerima kode pemulihan berhuruf (ABCD-EFGH) — keyboard angka menghalanginya di ponsel. */}
              <Input value={kode} onChange={(e) => setKode(e.target.value)} inputMode="text" autoCapitalize="characters" autoComplete="one-time-code" maxLength={20} autoFocus leading={<KeyRound className="size-4" />} />
            </Field>
            <Button type="submit" className="w-full" loading={memverifikasi}>
              Verifikasi
            </Button>
          </form>
        )}
        {tahap === "galat" && (
          <>
            <Alert tone="danger" title="SSO tidak berhasil">
              {pesan}
            </Alert>
            <Link href="/login">
              <Button variant="outline" className="w-full">
                Login dengan akun RS ini
              </Button>
            </Link>
          </>
        )}
      </Card>
    </div>
  );
}
