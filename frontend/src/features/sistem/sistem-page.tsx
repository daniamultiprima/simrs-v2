"use client";

/**
 * KONSOL SUPER ADMIN — satu tempat untuk seluruh pengaturan sistem:
 * identitas aplikasi, tampilan (logo & warna), integrasi & kredensial,
 * menu, keamanan, log integrasi, dan info server.
 *
 * Tab disembunyikan sesuai izin: sistem.kelola (aplikasi, tampilan, keamanan, info),
 * sistem.integrasi (integrasi, log), sistem.menu (menu). Server tetap memeriksa ulang.
 */
import Link from "next/link";
import { Activity, AppWindow, Info, LayoutList, Palette, PlugZap, Printer, ScrollText, ShieldAlert, ShieldCheck } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { Tabs, TabPanel, type TabItem } from "@/components/ui/tabs";
import { AplikasiTab } from "./aplikasi-tab";
import { TampilanTab } from "./tampilan-tab";
import { IntegrasiTab } from "./integrasi-tab";
import { MenuTab } from "./menu-tab";
import { KeamananTab } from "./keamanan-tab";
import { LogTab } from "./log-tab";
import { InfoTab } from "./info-tab";
import { ObservabilitasTab } from "./observabilitas-tab";

export function SistemPage() {
  const { can, user } = useAuth();
  const kelola = can("sistem.kelola");
  const integrasi = can("sistem.integrasi");
  const menu = can("sistem.menu");

  const items: TabItem[] = [
    { value: "aplikasi", label: "Aplikasi", icon: <AppWindow />, hidden: !kelola },
    { value: "tampilan", label: "Tampilan", icon: <Palette />, hidden: !kelola },
    { value: "integrasi", label: "Integrasi & Kredensial", icon: <PlugZap />, hidden: !integrasi },
    { value: "menu", label: "Menu", icon: <LayoutList />, hidden: !menu },
    { value: "keamanan", label: "Keamanan", icon: <ShieldCheck />, hidden: !kelola },
    { value: "log", label: "Log Integrasi", icon: <ScrollText />, hidden: !integrasi },
    { value: "info", label: "Info Sistem", icon: <Info />, hidden: !kelola },
    { value: "kesehatan", label: "Kesehatan Sistem", icon: <Activity />, hidden: !kelola },
  ];
  const visible = items.filter((i) => !i.hidden);
  const [state, setState] = useUrlState({ tab: visible[0]?.value ?? "aplikasi" });
  const tab = visible.some((i) => i.value === state.tab) ? state.tab : visible[0]?.value;

  if (!visible.length) {
    return <EmptyState icon={<ShieldAlert />} title="Khusus Super Admin" description="Anda tidak memiliki akses ke Konsol Sistem." />;
  }

  return (
    <>
      <PageHeader
        title="Konsol Super Admin"
        description="Pengaturan tingkat sistem: tampilan, kredensial integrasi, menu, & keamanan. Semua perubahan tercatat di audit log."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can("pengaturan.format_dokumen") && (
              <Link href="/pengaturan/format-dokumen" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
                <Printer className="size-4" /> Format Dokumen & Ekspor
              </Link>
            )}
            <Badge tone="warning">{user?.peran.nama} · level {user?.peran.level}</Badge>
          </div>
        }
      />
      <Tabs value={tab ?? ""} onValueChange={(t) => setState({ tab: t })} items={items}>
        {kelola && (
          <TabPanel value="aplikasi">
            <AplikasiTab />
          </TabPanel>
        )}
        {kelola && (
          <TabPanel value="tampilan">
            <TampilanTab />
          </TabPanel>
        )}
        {integrasi && (
          <TabPanel value="integrasi">
            <IntegrasiTab />
          </TabPanel>
        )}
        {menu && (
          <TabPanel value="menu">
            <MenuTab />
          </TabPanel>
        )}
        {kelola && (
          <TabPanel value="keamanan">
            <KeamananTab />
          </TabPanel>
        )}
        {integrasi && (
          <TabPanel value="log">
            <LogTab />
          </TabPanel>
        )}
        {kelola && (
          <TabPanel value="info">
            <InfoTab />
          </TabPanel>
        )}
        {kelola && (
          <TabPanel value="kesehatan">
            <ObservabilitasTab />
          </TabPanel>
        )}
      </Tabs>
    </>
  );
}
