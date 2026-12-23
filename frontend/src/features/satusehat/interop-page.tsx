"use client";

/**
 * SATUSEHAT LANJUTAN (paket B3) — status fase playbook SANDBOX + Kefarmasian (N2-15), Klaim BPJS via
 * SATUSEHAT (N2-16b), master faskes (Master Sarana Index) & mapping KPTL. Rujukan (N1-10) dijalankan
 * dari menu Rujukan; TTE (N2-16a) dari menu Tanda Tangan Elektronik.
 */
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Building2, FileSignature, Pill, Receipt, Send, Settings2, Tags } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useStatusInterop, type KodeFase } from "./interop-api";
import { KefarmasianPanel } from "./interop-kefarmasian";
import { KlaimPanel } from "./interop-klaim";
import { FaskesPanel } from "./interop-faskes";
import { KptlPanel } from "./interop-kptl";

const TAUTAN_FASE: Record<KodeFase, { href: string; label: string; icon: ReactNode }> = {
  rujukan: { href: "/rujukan", label: "Buka menu Rujukan", icon: <Send className="size-4" /> },
  kefarmasian: { href: "/satusehat/interop?tab=kefarmasian", label: "Lihat dokumen resep", icon: <Pill className="size-4" /> },
  tte: { href: "/tte?tab=satusehat", label: "Buka TTE → SATUSEHAT", icon: <FileSignature className="size-4" /> },
  klaim: { href: "/satusehat/interop?tab=klaim", label: "Lihat klaim BPJS", icon: <Receipt className="size-4" /> },
};

/** Label status fase (dipakai juga halaman rujukan/TTE). */
export function LabelFase({ kode }: { kode: KodeFase }) {
  const { data } = useStatusInterop();
  const f = data?.fase[kode];
  if (!f) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {f.sandbox && <Badge tone="warning">SANDBOX</Badge>}
      <Badge tone={f.aktif ? "success" : "neutral"} dot>
        {f.aktif ? "Aktif" : "Nonaktif"}
      </Badge>
    </span>
  );
}

function StatusFasePanel() {
  const { data, isLoading, error, refetch } = useStatusInterop();
  if (isLoading) return <Skeleton className="h-48" />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  return (
    <div className="space-y-4">
      {!data.satusehat_aktif && <Alert tone="warning">Integrasi SATUSEHAT inti belum aktif. Super Admin mengisinya di Konsol Sistem → Integrasi → SATUSEHAT.</Alert>}
      {!data.lanjut_aktif && (
        <Alert tone="info" title="Semua fase lanjutan nonaktif (bawaan)">
          Keempat playbook di bawah masih berstatus <b>sandbox</b> di SATUSEHAT. Aktifkan per fase di Konsol Sistem → Integrasi → <b>SATUSEHAT Lanjutan</b> setelah diuji di
          lingkungan sandbox.
        </Alert>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {(Object.entries(data.fase) as [KodeFase, (typeof data.fase)[KodeFase]][]).map(([kode, f]) => (
          <Card key={kode}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{f.label}</p>
                <p className="text-xs text-muted">
                  Playbook {f.playbook} {f.versi} · {f.gap}
                </p>
              </div>
              <LabelFase kode={kode} />
            </div>
            <Link href={TAUTAN_FASE[kode].href} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300">
              {TAUTAN_FASE[kode].icon} {TAUTAN_FASE[kode].label}
            </Link>
          </Card>
        ))}
      </div>
      <Card>
        <p className="mb-2 font-semibold">Konfigurasi</p>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Mode</dt>
            <dd>{data.mode === "PROD" ? "Produksi" : "Pengembangan (sandbox)"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Organization ID RS</dt>
            <dd className="font-mono">{data.organization_id ?? "-"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Organization ID BPJS-K</dt>
            <dd className="font-mono">{data.org_bpjs ?? <span className="text-danger">belum diisi</span>}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Pengiriman otomatis</dt>
            <dd>
              Dokumen resep: {data.kefarmasian_otomatis ? "ya" : "tidak"} · Klaim: {data.klaim_otomatis ? "ya" : "tidak"}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted">Tautan kop resep (DF000001–DF000003)</dt>
            <dd className="break-all">
              {[data.tautan_resep.homepage, data.tautan_resep.emergensi, data.tautan_resep.konfirmasi].map((t, i) => (
                <span key={i} className="mr-3">
                  {["Homepage", "Emergensi", "Konfirmasi"][i]}: {t ?? <span className="text-danger">belum diisi</span>}
                </span>
              ))}
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}

function Isi() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "status" });
  const lihat = can("satusehat_interop.lihat", "satusehat_interop.kirim", "satusehat.lihat");
  const klaim = can("satusehat_interop.klaim", "satusehat_interop.lihat");
  const faskes = can("satusehat_interop.lihat", "satusehat_interop.kirim", "rujukan.lihat", "rujukan.kelola");
  const kptl = can("satusehat_interop.lihat", "satusehat_interop.kirim", "satusehat_interop.klaim", "master.kelola");
  return (
    <>
      <PageHeader
        title="SATUSEHAT Lanjutan"
        description="Rujukan nasional, Kefarmasian (dokumen resep & Nomor Resep Nasional), Tanda Tangan Elektronik, dan Klaim BPJS via SATUSEHAT — playbook sandbox, aktif per fase."
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => set({ tab })}
        items={[
          { value: "status", label: "Status fase", icon: <Settings2 /> },
          { value: "kefarmasian", label: "Kefarmasian", icon: <Pill />, hidden: !lihat },
          { value: "klaim", label: "Klaim BPJS", icon: <Receipt />, hidden: !klaim },
          { value: "faskes", label: "Master faskes", icon: <Building2 />, hidden: !faskes },
          { value: "kptl", label: "Mapping KPTL", icon: <Tags />, hidden: !kptl },
        ]}
      >
        <TabPanel value="status">
          <StatusFasePanel />
        </TabPanel>
        {lihat && (
          <TabPanel value="kefarmasian">
            <KefarmasianPanel />
          </TabPanel>
        )}
        {klaim && (
          <TabPanel value="klaim">
            <KlaimPanel />
          </TabPanel>
        )}
        {faskes && (
          <TabPanel value="faskes">
            <FaskesPanel />
          </TabPanel>
        )}
        {kptl && (
          <TabPanel value="kptl">
            <KptlPanel />
          </TabPanel>
        )}
      </Tabs>
    </>
  );
}

export function InteropPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <Isi />
    </Suspense>
  );
}
