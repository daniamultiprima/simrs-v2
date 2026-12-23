"use client";

/**
 * TAMPILAN (khusus Super Admin) — logo, warna, font, sudut, gaya sidebar, tema default.
 * Dipindahkan dari halaman Pengaturan RS ke Konsol Super Admin agar identitas
 * visual hanya diubah oleh pemilik sistem.
 *
 * PRATINJAU LANGSUNG: setiap perubahan langsung diterapkan ke seluruh aplikasi
 * (applyBranding). Jika pengguna membatalkan atau meninggalkan halaman tanpa
 * menyimpan, tampilan dikembalikan ke branding yang tersimpan.
 */
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, FileText, Hospital, ImageIcon, LayoutDashboard, Paintbrush, Stethoscope, Type, Users } from "lucide-react";
import type { Branding } from "@/lib/types";
import { useBranding } from "@/components/providers/branding";
import { Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import { angka } from "@/lib/format";
import { ACCENT_PRESETS, COLOR_PRESETS, contrastRatio, isHex } from "@/features/pengaturan/color";
import { ImageUpload } from "@/features/pengaturan/image-upload";
import { SaveBar, SettingCard } from "@/features/pengaturan/setting-card";
import { useSettingGroup } from "@/features/pengaturan/use-setting-group";

const FONTS: Branding["font"][] = ["Plus Jakarta Sans", "Inter", "Poppins", "Nunito", "Manrope"];
const FONT_VAR: Record<Branding["font"], string> = { "Plus Jakarta Sans": "--font-jakarta", Inter: "--font-inter", Poppins: "--font-poppins", Nunito: "--font-nunito", Manrope: "--font-manrope" };

/** Tombol pilihan bergaya "segmented". */
function Choice<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; hint?: string }[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-xl border p-3 text-left text-sm transition-colors",
            value === o.value ? "border-primary-600 bg-primary-soft ring-2 ring-primary-600/20" : "border-border-strong hover:bg-surface-2",
          )}
        >
          <p className="font-semibold">{o.label}</p>
          {o.hint && <p className="text-xs text-muted">{o.hint}</p>}
        </button>
      ))}
    </div>
  );
}

function ColorPicker({ label, value, onChange, presets, error }: { label: string; value: string; onChange: (v: string) => void; presets: string[]; error?: string }) {
  return (
    <Field label={label} error={error}>
      <div className="flex items-center gap-2">
        <input type="color" value={isHex(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-10 w-14 cursor-pointer rounded-lg border border-border-strong bg-surface p-1" aria-label={label} />
        <Input value={value} onChange={(e) => onChange(e.target.value.trim())} maxLength={7} className="w-32 font-mono uppercase" invalid={!isHex(value)} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {presets.map((hex) => (
          <button
            key={hex}
            type="button"
            title={hex}
            onClick={() => onChange(hex)}
            className={cn("size-7 rounded-full border-2 transition-transform hover:scale-110", value.toUpperCase() === hex.toUpperCase() ? "border-fg" : "border-transparent")}
            style={{ background: hex }}
          />
        ))}
      </div>
    </Field>
  );
}

export function TampilanTab() {
  const g = useSettingGroup("branding");
  const { applyBranding } = useBranding();

  // Simpan branding tersimpan terbaru di ref untuk dikembalikan saat keluar halaman.
  const savedRef = useRef(g.saved);
  const dirtyRef = useRef(g.dirty);
  useEffect(() => {
    savedRef.current = g.saved;
    dirtyRef.current = g.dirty;
  });

  // Pratinjau langsung: terapkan draf ke seluruh aplikasi (hanya jika valid).
  useEffect(() => {
    if (g.draft && isHex(g.draft.warna_utama) && isHex(g.draft.warna_aksen)) applyBranding({ branding: g.draft });
  }, [g.draft, applyBranding]);

  // Saat komponen ditutup (pindah tab/halaman) tanpa menyimpan → kembalikan.
  useEffect(
    () => () => {
      if (dirtyRef.current && savedRef.current) applyBranding({ branding: savedRef.current });
    },
    [applyBranding],
  );

  if (g.isLoading || !g.draft) return <Spinner />;
  const d = g.draft;
  const ratio = isHex(d.warna_utama) ? contrastRatio(d.warna_utama, "#FFFFFF") : 0;
  const passAA = ratio >= 4.5;

  const save = async () => {
    // Jangan diam saja: beri tahu kolom warna mana yang salah format.
    if (!isHex(d.warna_utama) || !isHex(d.warna_aksen)) {
      toast.error(`${!isHex(d.warna_utama) ? "Warna utama" : "Warna aksen"} harus kode hex 6 digit, mis. #0E7C86`);
      return;
    }
    await g.save();
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <SettingCard title="Logo & Gambar" description="PNG/SVG transparan disarankan. Maks. 2 MB." icon={<ImageIcon />}>
            <div className="grid gap-6 sm:grid-cols-2">
              <ImageUpload label="Logo utama" value={d.logo_url} onChange={(v) => g.set("logo_url", v)} hint="Sidebar, kop surat, favicon" />
              <ImageUpload label="Logo untuk latar gelap" value={d.logo_dark_url} onChange={(v) => g.set("logo_dark_url", v)} dark hint="Opsional — sidebar gelap / mode gelap" />
              <ImageUpload label="Gambar halaman login" value={d.gambar_login_url} onChange={(v) => g.set("gambar_login_url", v)} wide hint="Foto gedung RS, rasio lebar" />
            </div>
          </SettingCard>

          <SettingCard title="Warna" description="Perubahan langsung terlihat di seluruh aplikasi sebagai pratinjau." icon={<Paintbrush />}>
            <FormGrid cols={2}>
              <ColorPicker label="Warna utama" value={d.warna_utama} onChange={(v) => g.set("warna_utama", v)} presets={COLOR_PRESETS.map((p) => p.hex)} error={g.errors.warna_utama} />
              <ColorPicker label="Warna aksen" value={d.warna_aksen} onChange={(v) => g.set("warna_aksen", v)} presets={ACCENT_PRESETS} error={g.errors.warna_aksen} />
            </FormGrid>
            {isHex(d.warna_utama) && (
              <div className={cn("mt-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", passAA ? "border-success/25 bg-success-soft" : "border-warning/25 bg-warning-soft")}>
                {passAA ? <CheckCircle2 className="mt-0.5 size-4 text-success" /> : <AlertTriangle className="mt-0.5 size-4 text-warning" />}
                <div>
                  <p className="font-semibold">
                    Kontras teks putih: {angka(ratio, 2)} : 1 {passAA ? <Badge tone="success">Lolos WCAG AA</Badge> : <Badge tone="warning">Di bawah 4,5 : 1</Badge>}
                  </p>
                  {!passAA && <p className="text-muted">Teks di tombol utama akan sulit dibaca. Pilih warna yang lebih gelap.</p>}
                </div>
              </div>
            )}
          </SettingCard>

          <SettingCard title="Tipografi & Bentuk" icon={<Type />}>
            <div className="space-y-5">
              <Field label="Font aplikasi">
                <div className="grid gap-2 sm:grid-cols-3">
                  {FONTS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => g.set("font", f)}
                      style={{ fontFamily: `var(${FONT_VAR[f]})` }}
                      className={cn("rounded-xl border p-3 text-left transition-colors", d.font === f ? "border-primary-600 bg-primary-soft ring-2 ring-primary-600/20" : "border-border-strong hover:bg-surface-2")}
                    >
                      <p className="text-lg font-bold">Aa Bb 123</p>
                      <p className="text-xs text-muted">{f}</p>
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Sudut elemen">
                <Choice value={d.radius} onChange={(v) => g.set("radius", v)} options={[{ value: "kecil", label: "Tegas", hint: "Sudut kecil" }, { value: "sedang", label: "Seimbang", hint: "Default" }, { value: "besar", label: "Lembut", hint: "Sudut bulat" }]} />
              </Field>
              <Field label="Gaya sidebar">
                <Choice value={d.warna_sidebar} onChange={(v) => g.set("warna_sidebar", v)} options={[{ value: "terang", label: "Terang" }, { value: "gelap", label: "Gelap" }, { value: "warna", label: "Warna brand" }]} />
              </Field>
              <Field label="Tema default" hint="Pengguna tetap bisa memilih tema sendiri dari topbar.">
                <Choice value={d.tema_default} onChange={(v) => g.set("tema_default", v)} options={[{ value: "terang", label: "Terang" }, { value: "gelap", label: "Gelap" }, { value: "sistem", label: "Ikuti perangkat" }]} />
              </Field>
              <Field label="Slogan" hint="Tampil di halaman login.">
                <Input value={d.slogan} onChange={(e) => g.set("slogan", e.target.value)} maxLength={150} />
              </Field>
            </div>
          </SettingCard>
        </div>

        {/* Pratinjau komponen */}
        <div className="xl:sticky xl:top-20 xl:self-start">
          <SettingCard title="Pratinjau">
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Button size="sm">Tombol utama</Button>
                <Button size="sm" variant="secondary">
                  Sekunder
                </Button>
                <Button size="sm" variant="outline">
                  Outline
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge tone="primary">Dilayani</Badge>
                <Badge tone="accent">Prioritas</Badge>
                <Badge tone="success">Lunas</Badge>
                <Badge tone="danger">Alergi</Badge>
              </div>
              <div className="rounded-xl border border-border p-4">
                <p className="text-xs text-muted">Pasien hari ini</p>
                <p className="text-3xl font-extrabold text-primary-700 dark:text-primary-300">128</p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary-100">
                  <div className="h-full w-2/3 rounded-full bg-primary-600" />
                </div>
              </div>
              <Input placeholder="Contoh kolom isian" />
              <SidebarPreview gaya={d.warna_sidebar} logo={d.logo_url} />
              <KopPreview logo={d.logo_url} />
            </div>
          </SettingCard>
        </div>
      </div>

      <SaveBar dirty={g.dirty} saving={g.saving} onSave={save} onReset={g.reset} note="Pratinjau aktif — simpan agar berlaku untuk semua pengguna." />
    </div>
  );
}

/** Miniatur sidebar sesuai gaya yang dipilih. */
function SidebarPreview({ gaya, logo }: { gaya: Branding["warna_sidebar"]; logo: string }) {
  const { rumah_sakit } = useBranding();
  const p = {
    terang: { root: "bg-surface border border-border", text: "text-muted", active: "bg-primary-soft text-primary-700 dark:text-primary-300" },
    gelap: { root: "bg-slate-950 text-slate-300", text: "text-slate-400", active: "bg-white/10 text-white" },
    warna: { root: "bg-primary-800 text-white", text: "text-white/70", active: "bg-white/15 text-white" },
  }[gaya];
  const items = [
    { icon: LayoutDashboard, label: "Dashboard", active: false },
    { icon: Stethoscope, label: "Rawat Jalan", active: true },
    { icon: Users, label: "Data Pasien", active: false },
  ];
  return (
    <div className={cn("rounded-xl p-3", p.root)}>
      <div className="mb-3 flex items-center gap-2">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} alt="" className="size-7 rounded-md object-contain" />
        ) : (
          <div className="grid size-7 place-items-center rounded-md bg-primary-600 text-white">
            <Hospital className="size-4" />
          </div>
        )}
        <p className="truncate text-xs font-extrabold">{rumah_sakit.nama_singkat || rumah_sakit.nama}</p>
      </div>
      <div className="space-y-0.5">
        {items.map((it) => (
          <div key={it.label} className={cn("flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold", it.active ? p.active : p.text)}>
            <it.icon className="size-3.5" /> {it.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Miniatur kop dokumen (warna kop diatur di Pengaturan RS → Dokumen). */
function KopPreview({ logo }: { logo: string }) {
  const { rumah_sakit } = useBranding();
  return (
    <div className="rounded-xl border border-border bg-white p-3 text-black">
      <div className="flex items-center gap-2 border-b-2 pb-2" style={{ borderColor: "var(--brand)" }}>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} alt="" className="size-8 object-contain" />
        ) : (
          <FileText className="size-6" style={{ color: "var(--brand)" }} />
        )}
        <div className="min-w-0 flex-1 text-center leading-tight">
          <p className="truncate text-[11px] font-extrabold uppercase" style={{ color: "var(--brand)" }}>
            {rumah_sakit.nama}
          </p>
          <p className="truncate text-[9px]">{rumah_sakit.alamat || "Alamat rumah sakit"}</p>
        </div>
      </div>
      <p className="mt-2 text-center text-[10px] font-bold underline">CONTOH DOKUMEN</p>
    </div>
  );
}
