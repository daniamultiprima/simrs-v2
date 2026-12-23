"use client";

/**
 * AKUN → KEAMANAN: verifikasi 2 langkah (TOTP) & perangkat yang sedang login.
 *
 * Pendaftaran 2FA:
 *  1. Tekan "Aktifkan" → pindai QR dengan Google Authenticator / Microsoft Authenticator.
 *  2. Masukkan kode 6 digit → aktif, 10 kode pemulihan ditampilkan SEKALI (simpan baik-baik).
 */
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Copy, KeyRound, Laptop, LogOut, Printer, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { relatif, tanggalJam } from "@/lib/format";
import { useQueryClient } from "@tanstack/react-query";
import { ME_KEY } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { QrCode } from "@/components/media/qr-code";
import { ringkasPerangkat, useKeamananAction, useSesiSaya, useStatus2fa } from "./api";

function KodePemulihan({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  const teks = codes.join("\n");
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Simpan kode pemulihan Anda"
      description="Kode ini hanya ditampilkan sekali. Pakai bila HP Anda hilang. Setiap kode berlaku satu kali."
      footer={
        <>
          <Button variant="outline" icon={<Copy />} onClick={() => navigator.clipboard.writeText(teks).then(() => toast.success("Disalin"))}>
            Salin
          </Button>
          <Button variant="outline" icon={<Printer />} onClick={() => window.print()}>
            Cetak
          </Button>
          <Button onClick={onClose}>Sudah saya simpan</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        {codes.map((c) => (
          <code key={c} className="tabular rounded-lg border border-border bg-surface-2 px-3 py-2 text-center text-sm font-bold tracking-wider">
            {c}
          </code>
        ))}
      </div>
      <Alert tone="warning" className="mt-4">
        Simpan di tempat aman (mis. dicetak & disimpan di lemari terkunci). Jangan disimpan di HP yang sama dengan aplikasi authenticator.
      </Alert>
    </Modal>
  );
}

function Panel2fa() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: st, isLoading } = useStatus2fa();
  const [daftar, setDaftar] = useState<{ secret: string; otpauth: string } | null>(null);
  const [kode, setKode] = useState("");
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [nonaktifOpen, setNonaktifOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [kodeOff, setKodeOff] = useState("");

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["keamanan"] });
    qc.invalidateQueries({ queryKey: ME_KEY });
  };

  const mulai = async () => {
    setBusy(true);
    try {
      setDaftar(await api.post<{ secret: string; otpauth: string }>("/auth/2fa/mulai"));
      setKode("");
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const aktifkan = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ kode_pemulihan: string[] }>("/auth/2fa/aktifkan", { kode });
      setDaftar(null);
      setCodes(r.kode_pemulihan);
      toast.success("Verifikasi 2 langkah aktif");
      refresh();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const nonaktifkan = async () => {
    setBusy(true);
    try {
      await api.post("/auth/2fa/nonaktifkan", { password: pw, kode: kodeOff });
      toast.success("Verifikasi 2 langkah dinonaktifkan");
      setNonaktifOpen(false);
      refresh();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const buatUlang = async () => {
    const r = await confirm({ title: "Buat ulang kode pemulihan?", description: "Kode pemulihan lama tidak berlaku lagi.", confirmText: "Lanjut", reason: true, reasonSecret: true, reasonMinLength: 1, reasonLabel: "Masukkan password Anda untuk konfirmasi" });
    if (!r || r === true) return;
    try {
      const res = await api.post<{ kode_pemulihan: string[] }>("/auth/2fa/kode-pemulihan", { password: r.reason });
      setCodes(res.kode_pemulihan);
      refresh();
    } catch (e) {
      toastGagal(e);
    }
  };

  if (isLoading || !st) return <Spinner />;

  return (
    <Card>
      <CardHeader
        icon={<ShieldCheck />}
        title="Verifikasi 2 langkah (2FA)"
        description="Selain password, login memerlukan kode 6 digit dari aplikasi authenticator di HP Anda."
        actions={st.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge tone={st.wajib_2fa ? "danger" : "neutral"} dot>{st.wajib_2fa ? "Wajib — belum aktif" : "Belum aktif"}</Badge>}
      />

      {!st.aktif && !daftar && (
        <div className="space-y-4">
          {st.wajib_2fa && (
            <Alert tone="danger" title="Kebijakan keamanan RS">
              Akun dengan tingkat akses Anda wajib memakai verifikasi 2 langkah. Aktifkan sekarang untuk melanjutkan bekerja.
            </Alert>
          )}
          <p className="text-sm text-muted">
            Pasang aplikasi <b>Google Authenticator</b>, <b>Microsoft Authenticator</b>, atau <b>Authy</b> di HP Anda (gratis), lalu tekan tombol di bawah.
          </p>
          <Button icon={<Smartphone />} loading={busy} onClick={mulai}>
            Aktifkan verifikasi 2 langkah
          </Button>
        </div>
      )}

      {!st.aktif && daftar && (
        <div className="grid gap-6 md:grid-cols-[auto_1fr]">
          <div className="rounded-2xl border border-border bg-white p-3">
            <QrCode value={daftar.otpauth} size={180} />
          </div>
          <div className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
              <li>Buka aplikasi authenticator → tambah akun → pindai QR.</li>
              <li>
                Tidak bisa memindai? Masukkan kunci manual:
                <code className="tabular ml-1 break-all rounded bg-surface-2 px-1.5 py-0.5 text-xs font-bold text-fg">{daftar.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
              </li>
              <li>Masukkan kode 6 digit yang muncul.</li>
            </ol>
            <Field label="Kode 6 digit">
              <Input
                value={kode}
                onChange={(e) => setKode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                className="tabular w-44 text-center text-lg tracking-[0.4em]"
                onKeyDown={(e) => e.key === "Enter" && kode.length === 6 && aktifkan()}
              />
            </Field>
            <div className="flex gap-2">
              <Button loading={busy} disabled={kode.length !== 6} onClick={aktifkan}>
                Konfirmasi & aktifkan
              </Button>
              <Button variant="ghost" onClick={() => setDaftar(null)}>
                Batal
              </Button>
            </div>
          </div>
        </div>
      )}

      {st.aktif && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            Aktif sejak {tanggalJam(st.diaktifkan_at)} · sisa kode pemulihan <b className="text-fg">{st.sisa_kode_pemulihan}</b> dari 10
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" icon={<KeyRound />} onClick={buatUlang}>
              Buat ulang kode pemulihan
            </Button>
            {!st.wajib_2fa && (
              <Button variant="danger-ghost" size="sm" icon={<ShieldOff />} onClick={() => { setPw(""); setKodeOff(""); setNonaktifOpen(true); }}>
                Nonaktifkan
              </Button>
            )}
          </div>
        </div>
      )}

      {codes && <KodePemulihan codes={codes} onClose={() => setCodes(null)} />}

      <Modal
        open={nonaktifOpen}
        onOpenChange={setNonaktifOpen}
        size="sm"
        title="Nonaktifkan verifikasi 2 langkah?"
        description="Akun Anda akan kurang terlindungi. Masukkan password & kode saat ini."
        footer={
          <>
            <Button variant="ghost" onClick={() => setNonaktifOpen(false)}>
              Batal
            </Button>
            <Button variant="danger" loading={busy} disabled={!pw || kodeOff.length < 6} onClick={nonaktifkan}>
              Nonaktifkan
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Password">
            <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="Kode 6 digit / kode pemulihan">
            <Input value={kodeOff} onChange={(e) => setKodeOff(e.target.value.toUpperCase())} autoComplete="one-time-code" />
          </Field>
        </div>
      </Modal>
    </Card>
  );
}

function PanelSesi() {
  const confirm = useConfirm();
  const { data, isLoading } = useSesiSaya();
  const act = useKeamananAction();

  const cabut = async (keluarga: number) => {
    if (!(await confirm({ title: "Keluarkan perangkat ini?", description: "Perangkat tersebut harus login ulang.", tone: "danger", confirmText: "Keluarkan" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/auth/sesi/${keluarga}` });
      toast.success("Perangkat dikeluarkan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const cabutLain = async () => {
    if (!(await confirm({ title: "Keluar dari semua perangkat lain?", tone: "danger", confirmText: "Keluar dari semua" }))) return;
    try {
      await act.mutateAsync({ method: "post", path: "/auth/sesi/cabut-lainnya" });
      toast.success("Semua perangkat lain dikeluarkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader
        icon={<Laptop />}
        title="Perangkat yang sedang login"
        description="Jika ada perangkat yang tidak Anda kenal, keluarkan lalu segera ganti password."
        actions={(data?.length ?? 0) > 1 && <Button variant="outline" size="sm" icon={<LogOut />} onClick={cabutLain}>Keluar dari perangkat lain</Button>}
      />
      {isLoading ? (
        <Spinner />
      ) : (
        <ul className="divide-y divide-border">
          {data?.map((s) => (
            <li key={s.keluarga} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-semibold">
                  {ringkasPerangkat(s.user_agent)}
                  {s.saat_ini && <Badge tone="primary">Perangkat ini</Badge>}
                  {s.is_2fa ? <Badge tone="success">2FA</Badge> : null}
                </p>
                <p className="text-xs text-muted">
                  IP {s.ip ?? "-"} · login {tanggalJam(s.login_at)} · aktif {relatif(s.last_used_at)}
                </p>
              </div>
              {!s.saat_ini && (
                <Button variant="danger-ghost" size="sm" icon={<LogOut />} onClick={() => cabut(s.keluarga)}>
                  Keluarkan
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function AkunKeamananPage() {
  const params = useSearchParams();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Keamanan Akun" description="Lindungi akun Anda — rekam medis pasien adalah data yang sangat rahasia." breadcrumb="Akun saya" />
      {params.get("wajib") && (
        <Alert tone="warning" title="Verifikasi 2 langkah diperlukan">
          Kebijakan keamanan rumah sakit mewajibkan akun Anda memakai verifikasi 2 langkah sebelum dapat membuka menu lain.
        </Alert>
      )}
      <Panel2fa />
      <PanelSesi />
    </div>
  );
}
