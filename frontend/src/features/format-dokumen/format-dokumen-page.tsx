"use client";

/**
 * FORMAT DOKUMEN & EKSPOR (Super Admin / Admin RS — izin pengaturan.format_dokumen).
 *
 * Setiap dokumen cetak (resume, kuitansi, hasil lab, kartu, gelang, label, ...) & setiap ekspor
 * data (Excel/CSV/PDF) dapat diatur per rumah sakit tanpa mengubah kode:
 *   tab Dokumen Cetak  → kertas, orientasi, margin, font, kop, judul, watermark, tanda tangan, bagian
 *   tab Ekspor Data    → nama berkas, baris identitas, kolom, format angka/tanggal, pemisah CSV
 *   tab Profil         → unduh / impor seluruh format sebagai JSON (salin antar-RS)
 */
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronRight, FileJson, FileSpreadsheet, Printer, Search, Upload } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/lib/api";
import { saveBlob } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { useQueryClient } from "@tanstack/react-query";
import { hapusCacheFormatEkspor } from "@/lib/format-dokumen";
import { PageHeader, Card, CardHeader } from "@/components/ui/card";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useDaftarFormat, useRegistri, type Daftar } from "./api";
import { EditorDokumen } from "./editor-dokumen";
import { EditorEkspor } from "./editor-ekspor";

export function FormatDokumenPage() {
  const { can } = useAuth();
  const boleh = can("pengaturan.format_dokumen");
  const [s, setS] = useUrlState({ tab: "dokumen", dok: "resume", eks: "_semua" });
  const registri = useRegistri();
  const daftar = useDaftarFormat();

  if (!boleh) return <EmptyState title="Tidak ada akses" description='Halaman ini memerlukan izin "Pengaturan · Format Dokumen & Ekspor".' />;

  return (
    <>
      <PageHeader
        title="Format Dokumen & Ekspor"
        description="Atur format setiap dokumen cetak & ekspor data agar sesuai standar rumah sakit ini. Kop, logo, & font global tetap di Identitas & Dokumen RS; pengaturan di sini menang per dokumen."
        actions={
          <Link href="/pengaturan?tab=dokumen" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
            Kop & dokumen global <ChevronRight className="size-3.5" />
          </Link>
        }
      />
      {registri.isLoading || daftar.isLoading ? (
        <Spinner />
      ) : registri.error || daftar.error || !registri.data || !daftar.data ? (
        <ErrorState message="Gagal memuat registri format" error={registri.error ?? daftar.error} onRetry={() => void Promise.all([registri.refetch(), daftar.refetch()])} />
      ) : (
        <Tabs
          value={s.tab}
          onValueChange={(tab) => setS({ tab })}
          items={[
            { value: "dokumen", label: "Dokumen Cetak", icon: <Printer />, badge: <Badge>{daftar.data.dokumen.length}</Badge> },
            { value: "ekspor", label: "Ekspor Data", icon: <FileSpreadsheet />, badge: <Badge>{daftar.data.ekspor.length}</Badge> },
            { value: "profil", label: "Profil (JSON)", icon: <FileJson /> },
          ]}
        >
          <TabPanel value="dokumen">
            <Tata daftar={daftar.data.dokumen} pilih={s.dok} onPilih={(dok) => setS({ dok })} sub={(x) => (x.komponen === "NarrowPrint" ? "struk/label" : x.komponen === "Layar" ? "halaman" : "")}>
              <EditorDokumen kode={s.dok} registri={registri.data} />
            </Tata>
          </TabPanel>
          <TabPanel value="ekspor">
            <Tata daftar={daftar.data.ekspor} pilih={s.eks} onPilih={(eks) => setS({ eks })} sub={(x) => ({ server: "server", laporan: "laporan", klien: "browser", semua: "" })[x.sumber]}>
              <EditorEkspor kode={s.eks} registri={registri.data} />
            </Tata>
          </TabPanel>
          <TabPanel value="profil">
            <ProfilTab daftar={daftar.data} />
          </TabPanel>
        </Tabs>
      )}
    </>
  );
}

type Item = { kode: string; nama: string; kategori: string; diubah: boolean };

/** Daftar (kiri, dikelompokkan per kategori) + editor (kanan). */
function Tata<T extends Item>({ daftar, pilih, onPilih, sub, children }: { daftar: T[]; pilih: string; onPilih: (k: string) => void; sub: (x: T) => string | undefined; children: React.ReactNode }) {
  const [q, setQ] = useState("");
  const [hanyaDiubah, setHanyaDiubah] = useState(false);
  const grup = useMemo(() => {
    const t = q.trim().toLowerCase();
    const f = daftar.filter((x) => (!t || x.nama.toLowerCase().includes(t) || x.kode.includes(t)) && (!hanyaDiubah || x.diubah));
    const m = new Map<string, T[]>();
    for (const x of f) m.set(x.kategori, [...(m.get(x.kategori) ?? []), x]);
    return [...m.entries()];
  }, [daftar, q, hanyaDiubah]);
  const ada = daftar.some((x) => x.kode === pilih);
  return (
    <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <Card className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto" padded={false}>
        <div className="space-y-2 border-b border-border p-3">
          <Input aria-label="Cari" leading={<Search className="size-4" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari…" />
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={hanyaDiubah} onChange={(e) => setHanyaDiubah(e.target.checked)} /> Hanya yang diubah ({daftar.filter((x) => x.diubah).length})
          </label>
        </div>
        <nav className="p-2" aria-label="Daftar format">
          {grup.map(([kat, xs]) => (
            <div key={kat} className="mb-2">
              <p className="px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-subtle">{kat}</p>
              {xs.map((x) => (
                <button
                  key={x.kode}
                  type="button"
                  onClick={() => onPilih(x.kode)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${x.kode === pilih ? "bg-primary-soft font-semibold text-primary-700 dark:text-primary-300" : "hover:bg-surface-2"}`}
                >
                  <span className="min-w-0 flex-1 truncate">{x.nama}</span>
                  {sub(x) && <span className="shrink-0 text-[10px] text-subtle">{sub(x)}</span>}
                  {x.diubah && <span className="size-2 shrink-0 rounded-full bg-warning" title="Diubah" />}
                </button>
              ))}
            </div>
          ))}
          {!grup.length && <p className="p-3 text-sm text-muted">Tidak ditemukan.</p>}
        </nav>
      </Card>
      <div className="min-w-0">{ada ? children : <EmptyState title="Pilih item di daftar" />}</div>
    </div>
  );
}

function ProfilTab({ daftar }: { daftar: Daftar }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const berkas = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"gabung" | "ganti">("gabung");
  const [sibuk, setSibuk] = useState(false);
  const nDok = daftar.dokumen.filter((x) => x.diubah).length;
  const nEks = daftar.ekspor.filter((x) => x.diubah).length;

  const unduh = async () => {
    try {
      const p = await api.get<object>("/format-dokumen/profil");
      const d = new Date();
      saveBlob(new Blob([JSON.stringify(p, null, 2)], { type: "application/json" }), `format-dokumen-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.json`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const impor = async (f: File) => {
    let profil: unknown;
    try {
      profil = JSON.parse(await f.text());
    } catch {
      toast.error("Berkas bukan JSON yang valid");
      return;
    }
    const ok = await confirm({
      title: mode === "ganti" ? "Ganti SELURUH format?" : "Gabungkan profil format?",
      description: mode === "ganti" ? "Semua format yang sudah diatur di RS ini dihapus lalu diganti isi berkas." : "Format di berkas menimpa dokumen/ekspor yang sama; yang lain tidak berubah.",
      tone: mode === "ganti" ? "danger" : "primary",
      confirmText: "Impor",
    });
    if (!ok) return;
    setSibuk(true);
    try {
      const r = await api.post<{ diterapkan: number; dilewati: string[] }>("/format-dokumen/profil", { profil, mode });
      hapusCacheFormatEkspor();
      await qc.invalidateQueries({ queryKey: ["format-dokumen"] });
      toast.success(`${r.diterapkan} format diterapkan${r.dilewati.length ? ` · ${r.dilewati.length} dilewati (tidak dikenal versi ini)` : ""}`);
    } catch (e) {
      toastGagal(e, { judul: "Impor gagal" });
    } finally {
      setSibuk(false);
      if (berkas.current) berkas.current.value = "";
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Unduh profil format" icon={<FileJson />} description="Seluruh format dokumen & ekspor RS ini dalam satu berkas JSON — untuk cadangan atau disalin ke RS lain." />
        <p className="mb-3 text-sm text-muted">
          Saat ini: <b>{nDok}</b> dokumen & <b>{nEks}</b> ekspor memakai format khusus.
        </p>
        <Button icon={<FileJson />} onClick={() => void unduh()}>
          Unduh JSON
        </Button>
      </Card>
      <Card>
        <CardHeader title="Impor profil format" icon={<Upload />} description="Terapkan profil JSON dari RS lain. Kode dokumen yang tidak dikenal versi aplikasi ini dilewati; isian tidak valid ditolak seluruhnya." />
        <Field label="Mode impor">
          <Select value={mode} onChange={(e) => setMode(e.target.value as "gabung" | "ganti")} options={[{ value: "gabung", label: "Gabung — timpa yang ada di berkas saja" }, { value: "ganti", label: "Ganti — hapus semua format lalu terapkan berkas" }]} />
        </Field>
        <input ref={berkas} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && void impor(e.target.files[0])} />
        <Button className="mt-3" variant="outline" icon={<Upload />} loading={sibuk} onClick={() => berkas.current?.click()}>
          Pilih berkas JSON…
        </Button>
        <Alert tone="info" className="mt-4">
          Semua perubahan (simpan, kembalikan default, impor, unduh profil) tercatat di Jejak Audit.
        </Alert>
      </Card>
    </div>
  );
}
