"use client";

/**
 * METODE MASUK PORTAL PASIEN (Super Admin) — aktif/nonaktifkan masuk dengan password, kode WhatsApp, dan
 * kode email, mis. saat gateway WhatsApp/SMTP bermasalah. Pasien hanya melihat cara yang aktif.
 * Kode WA/email hanya sampai ke pasien bila kanal pengirimnya aktif (Konsol → Integrasi & Kredensial) — diperingatkan di sini.
 */
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { MonitorSmartphone } from "lucide-react";
import { Switch } from "@/components/ui/input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { SaveBar, SettingCard } from "@/features/pengaturan/setting-card";
import { useSettingGroup } from "@/features/pengaturan/use-setting-group";

type Efektif = { password: boolean; wa: boolean; email: boolean; pengirim: { wa: boolean; email: boolean } };

async function ambilEfektif(): Promise<Efektif> {
  const r = await fetch("/api/v1/portal/metode-login", { credentials: "omit", cache: "no-store" });
  const j = await r.json();
  return j.data as Efektif;
}

export function PortalLoginCard() {
  const g = useSettingGroup("portal_login");
  const efektif = useQuery({ queryKey: ["portal-metode-efektif", g.saving], queryFn: ambilEfektif });
  if (g.isLoading) return <Spinner />;
  const d = g.draft ?? { password: true, wa: true, email: true };
  const set = (k: keyof typeof d, v: boolean) => (g.draft ? g.set(k, v) : undefined);
  const semuaMati = !d.password && !d.wa && !d.email;
  const e = efektif.data;

  return (
    <SettingCard
      title="Metode masuk portal pasien"
      description="Pilih cara pasien masuk ke portal. Matikan sementara metode yang bermasalah (mis. gateway WhatsApp error) — pasien otomatis memakai cara lain."
      icon={<MonitorSmartphone />}
    >
      <div className="space-y-4">
        <div><Switch checked={d.wa} onChange={(v) => set("wa", v)} label="Kode WhatsApp (kode 6 angka ke nomor HP pasien)" /></div>
        <div><Switch checked={d.email} onChange={(v) => set("email", v)} label="Kode email (kode 6 angka ke email pasien)" /></div>
        <div><Switch checked={d.password} onChange={(v) => set("password", v)} label="Password (dibuat pasien sendiri di menu Akun portal, setelah masuk dengan kode)" /></div>
      </div>
      {semuaMati && <Alert tone="danger" className="mt-4">Semua metode dimatikan — pasien tidak bisa masuk portal sama sekali.</Alert>}
      {!semuaMati && !d.wa && !d.email && (
        <Alert tone="warning" className="mt-4">Kode WhatsApp & email dimatikan: pasien yang belum punya password (atau lupa) tidak bisa masuk.</Alert>
      )}
      {e && !g.dirty && (
        <div className="mt-4 space-y-2">
          {d.wa && !e.pengirim.wa && <Alert tone="warning">Kode WhatsApp diizinkan, tetapi belum ada pengirim WhatsApp yang aktif — kode tidak akan terkirim. Atur di Integrasi &amp; Kredensial (WhatsApp Cloud API / scan QR / gateway) atau matikan metode ini.</Alert>}
          {d.email && !e.pengirim.email && <Alert tone="warning">Kode email diizinkan, tetapi Email (SMTP) belum aktif — kode tidak akan terkirim. Atur di Integrasi &amp; Kredensial atau matikan metode ini.</Alert>}
          <p className="text-xs text-muted">
            Tampil di layar masuk saat ini: {[e.wa && "Kode WhatsApp", e.email && "Kode email", e.password && "Password"].filter(Boolean).join(", ") || "tidak ada"}.
          </p>
        </div>
      )}
      <div className="mt-4">
        <SaveBar
          dirty={g.dirty}
          saving={g.saving}
          onSave={() => (semuaMati ? toast.error("Aktifkan minimal satu metode masuk") : void g.save())}
          onReset={g.reset}
        />
      </div>
    </SettingCard>
  );
}
