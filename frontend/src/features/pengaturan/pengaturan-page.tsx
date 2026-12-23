"use client";

/**
 * PENGATURAN RS (Admin RS) — identitas rumah sakit, kop dokumen, & aturan layanan.
 *
 * Tampilan aplikasi (logo, warna, font), kredensial integrasi, dan menu kini
 * diatur Super Admin di Konsol Sistem (/sistem) agar identitas visual & rahasia
 * integrasi hanya dikelola pemilik sistem.
 */
import Link from "next/link";
import { Building2, ChevronRight, Cog, FileText, FormInput, History, Landmark, MonitorPlay, Printer, Settings2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { IdentitasTab } from "./identitas-tab";
import { DokumenTab } from "./dokumen-tab";
import { SistemTab } from "./sistem-tab";
import { KlasifikasiTab } from "./klasifikasi-tab";

export function PengaturanPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ tab: "identitas" });
  const readOnly = !can("pengaturan.ubah");

  return (
    <>
      <PageHeader
        title="Identitas & Dokumen RS"
        description="Identitas rumah sakit, kop & format dokumen, serta aturan layanan."
        actions={
          <div className="flex flex-wrap gap-2">
            {can("sistem.kelola") && (
              <Link href="/sistem?tab=tampilan" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
                <Settings2 className="size-4" /> Logo & warna <ChevronRight className="size-3.5" />
              </Link>
            )}
            {can("pengaturan.format_dokumen") && (
              <Link href="/pengaturan/format-dokumen" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
                <Printer className="size-4" /> Format Dokumen & Ekspor <ChevronRight className="size-3.5" />
              </Link>
            )}
            {can("pengaturan.ubah") && (
              <Link href="/pengaturan/formulir" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
                <FormInput className="size-4" /> Formulir <ChevronRight className="size-3.5" />
              </Link>
            )}
            {(can("pengaturan.ubah") || can("layar_informasi.kelola")) && (
              <Link href="/pengaturan/layar-informasi" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
                <MonitorPlay className="size-4" /> Layar TV <ChevronRight className="size-3.5" />
              </Link>
            )}
            {can("audit.lihat") && (
              <Link href="/pengaturan/audit" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
                <History className="size-4" /> Audit <ChevronRight className="size-3.5" />
              </Link>
            )}
          </div>
        }
      />
      {readOnly && (
        <Alert tone="info" className="mb-4">
          Anda hanya dapat melihat pengaturan. Perubahan memerlukan izin &quot;Pengaturan · Ubah&quot;.
        </Alert>
      )}
      <fieldset disabled={readOnly} className="min-w-0">
        <Tabs
          value={state.tab}
          onValueChange={(tab) => setState({ tab })}
          items={[
            { value: "identitas", label: "Identitas RS", icon: <Building2 /> },
            { value: "klasifikasi", label: "Klasifikasi RS", icon: <Landmark /> },
            { value: "dokumen", label: "Dokumen & Kop", icon: <FileText /> },
            { value: "sistem", label: "Aturan Layanan", icon: <Cog /> },
          ]}
        >
          <TabPanel value="identitas">
            <IdentitasTab />
          </TabPanel>
          <TabPanel value="klasifikasi">
            <KlasifikasiTab />
          </TabPanel>
          <TabPanel value="dokumen">
            <DokumenTab />
          </TabPanel>
          <TabPanel value="sistem">
            <SistemTab />
          </TabPanel>
        </Tabs>
      </fieldset>
    </>
  );
}
