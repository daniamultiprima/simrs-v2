"use client";

/**
 * APLIKASI — identitas aplikasi (nama, judul tab, favicon, ikon PWA), footer,
 * pengumuman untuk semua pengguna, dan mode pemeliharaan.
 */
import { AppWindow, Construction, Megaphone } from "lucide-react";
import { useBranding } from "@/components/providers/branding";
import { Input, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import type { Aplikasi } from "@/lib/types";
import { ImageUpload, imageSize } from "@/features/pengaturan/image-upload";
import { SaveBar, SettingCard } from "@/features/pengaturan/setting-card";
import { useSettingGroup } from "@/features/pengaturan/use-setting-group";

/** Ikon PWA wajib PNG persegi minimal 512×512 agar tajam di layar beranda HP. */
async function validasiIkonPwa(file: File) {
  try {
    const { w, h } = await imageSize(file);
    if (w !== h) return `Ikon harus persegi (sekarang ${w}×${h})`;
    if (w < 512) return `Ikon minimal 512×512 piksel (sekarang ${w}×${h})`;
    return null;
  } catch {
    return "Gambar tidak bisa dibaca";
  }
}

export function AplikasiTab() {
  const g = useSettingGroup("aplikasi");
  const confirm = useConfirm();
  const { applyBranding, rumah_sakit } = useBranding();
  if (g.isLoading || !g.draft) return <Spinner />;
  const d = g.draft;

  const toggleMaintenance = async (on: boolean) => {
    if (on) {
      const ok = await confirm({
        title: "Aktifkan mode pemeliharaan?",
        tone: "danger",
        description: (
          <>
            Setelah disimpan, <b>semua pengguna selain Super Admin</b> tidak bisa memakai aplikasi (termasuk pendaftaran & RME). Gunakan hanya saat pembaruan sistem
            di luar jam sibuk.
          </>
        ),
        confirmText: "Ya, aktifkan",
      });
      if (!ok) return;
    }
    g.set("mode_pemeliharaan", on);
  };

  const save = async () => {
    const res = await g.save();
    // Pengumuman & nama aplikasi langsung tampil tanpa reload.
    if (res) applyBranding({ aplikasi: res as Aplikasi });
  };

  return (
    <div className="space-y-6">
      <SettingCard title="Identitas Aplikasi" description="Nama & ikon yang tampil di tab browser, sidebar, dan saat dipasang di layar beranda HP." icon={<AppWindow />}>
        <FormGrid cols={2}>
          <Field label="Nama aplikasi" hint='Kosong = "SIMRS"' error={g.errors.nama_aplikasi}>
            <Input value={d.nama_aplikasi} onChange={(e) => g.set("nama_aplikasi", e.target.value)} maxLength={60} placeholder="SIMRS" />
          </Field>
          <Field label="Judul tab browser" hint={`Kosong = memakai nama RS ("${rumah_sakit.nama}")`} error={g.errors.judul_tab}>
            <Input value={d.judul_tab} onChange={(e) => g.set("judul_tab", e.target.value)} maxLength={80} />
          </Field>
        </FormGrid>
        <div className="mt-5 grid gap-6 sm:grid-cols-2">
          <ImageUpload label="Favicon" value={d.favicon_url} onChange={(v) => g.set("favicon_url", v)} hint="PNG/SVG persegi, mis. 64×64. Kosong = logo RS." />
          <ImageUpload label="Ikon aplikasi (PWA)" value={d.ikon_aplikasi_url} onChange={(v) => g.set("ikon_aplikasi_url", v)} accept={["image/png"]} validate={validasiIkonPwa} hint="PNG persegi ≥ 512×512 untuk layar beranda HP/tablet." />
        </div>
        <div className="mt-5">
          <Field label="Teks footer" hint="Tampil di bawah setiap halaman, mis. hak cipta / nomor layanan IT.">
            <Input value={d.teks_footer} onChange={(e) => g.set("teks_footer", e.target.value)} maxLength={150} />
          </Field>
        </div>
        <p className="mt-3 text-xs text-subtle">Judul tab & favicon diperbarui di server paling lambat ±1 menit setelah disimpan.</p>
      </SettingCard>

      <SettingCard title="Pengumuman" description="Banner informasi di bagian atas aplikasi untuk semua pengguna. Kosongkan untuk menyembunyikan." icon={<Megaphone />}>
        <Textarea rows={2} value={d.pengumuman} onChange={(e) => g.set("pengumuman", e.target.value)} maxLength={300} placeholder="mis. Pemeliharaan server Sabtu 22.00–23.00 WIB" />
        {d.pengumuman && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-accent-soft px-4 py-2 text-sm font-medium">
            <Megaphone className="size-4 shrink-0 text-accent-500" />
            {d.pengumuman}
          </div>
        )}
      </SettingCard>

      <SettingCard title="Mode Pemeliharaan" description="Kunci aplikasi sementara saat pembaruan sistem atau migrasi data." icon={<Construction />}>
        <Switch checked={d.mode_pemeliharaan} onChange={toggleMaintenance} label={d.mode_pemeliharaan ? "Aktif — hanya Super Admin yang bisa bekerja" : "Nonaktif"} />
        {d.mode_pemeliharaan && (
          <>
            <Alert tone="warning" className="mt-4" title="Pelayanan terhenti selama mode ini aktif">
              Pastikan seluruh unit sudah diberi tahu & siapkan prosedur manual (formulir kertas) selama pemeliharaan.
            </Alert>
            <Field label="Pesan untuk pengguna" className="mt-4">
              <Input value={d.pesan_pemeliharaan} onChange={(e) => g.set("pesan_pemeliharaan", e.target.value)} maxLength={255} />
            </Field>
          </>
        )}
      </SettingCard>

      <SaveBar dirty={g.dirty} saving={g.saving} onSave={save} onReset={g.reset} />
    </div>
  );
}
