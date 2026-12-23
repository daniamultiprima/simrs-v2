"use client";

/**
 * MASTER TERMINOLOGI KLINIS (SATUSEHAT → tab Terminologi).
 * Subset SNOMED CT / LOINC / Kemkes yang dipakai Playbook SATUSEHAT: keluhan
 * (temuan klinis), prognosis, kondisi pulang, edukasi, tindak lanjut, diet,
 * kategori triase, sarana transportasi. Bawaan diisi migrasi 230 (kode diverifikasi
 * aktif di server terminologi HL7); RS dapat menambah kode, label Bahasa Indonesia,
 * sinonim pencarian, dan pemetaan ke kode lokal (mis. referensi DIET).
 */
import { useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Pencil, Plus, Tags } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { SUBSET_LABEL, useSubsetTerminologi, useTerminologi, useTerminologiMutation, type SistemKode, type Subset, type Terminologi } from "./terminologi-api";

const SUBSETS = Object.keys(SUBSET_LABEL) as Subset[];
const SISTEM: { value: SistemKode; label: string }[] = [
  { value: "SNOMED", label: "SNOMED CT" },
  { value: "LOINC", label: "LOINC" },
  { value: "KEMKES", label: "Terminologi Kemkes" },
  { value: "KPTL", label: "KPTL" },
];

type FormState = { id?: number; subset: Subset; sistem: SistemKode; kode: string; display: string; nama: string; sinonim: string; kode_lokal: string; urutan: number | ""; aktif: boolean };
const kosong = (subset: Subset): FormState => ({ subset, sistem: "SNOMED", kode: "", display: "", nama: "", sinonim: "", kode_lokal: "", urutan: 0, aktif: true });

function TerminologiForm({ awal, onClose }: { awal: FormState; onClose: () => void }) {
  const [f, setF] = useState<FormState>(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useTerminologiMutation();
  const edit = Boolean(f.id);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));

  const submit = async () => {
    if (simpan.isPending) return;
    const e: Record<string, string> = {};
    if (!edit && !f.kode.trim()) e.kode = "Kode wajib diisi";
    if (!edit && f.sistem === "SNOMED" && f.kode.trim() && !/^[1-9]\d{5,17}$/.test(f.kode.trim())) e.kode = "SCTID SNOMED berupa 6–18 digit angka";
    if (!f.display.trim()) e.display = "Display resmi wajib diisi";
    if (!f.nama.trim()) e.nama = "Label Bahasa Indonesia wajib diisi";
    const urutan = f.urutan === "" ? 0 : f.urutan;
    if (!Number.isInteger(urutan) || urutan < 0 || urutan > 9999) e.urutan = "Urutan 0–9999";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = edit
      ? { display: f.display.trim(), nama: f.nama.trim(), sinonim: f.sinonim.trim() || null, kode_lokal: f.kode_lokal.trim() || null, urutan, aktif: f.aktif }
      : { subset: f.subset, sistem: f.sistem, kode: f.kode.trim(), display: f.display.trim(), nama: f.nama.trim(), sinonim: f.sinonim.trim() || null, kode_lokal: f.kode_lokal.trim() || null, urutan, aktif: f.aktif };
    try {
      await simpan.mutateAsync({ id: f.id, body });
      toast.success(edit ? "Kode diperbarui" : "Kode ditambahkan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal
      onSubmit={submit}
      open
      onOpenChange={(o) => !o && onClose()}
      title={edit ? `Ubah kode ${f.kode}` : "Tambah kode terminologi"}
      description={SUBSET_LABEL[f.subset].bantuan}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={simpan.isPending}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Subset" required>
          <Select value={f.subset} disabled={edit} onChange={(e) => set("subset", e.target.value as Subset)} options={SUBSETS.map((s) => ({ value: s, label: SUBSET_LABEL[s].label }))} />
        </Field>
        <Field label="Sistem kode" required>
          <Select value={f.sistem} disabled={edit} onChange={(e) => set("sistem", e.target.value as SistemKode)} options={SISTEM} />
        </Field>
        <Field label="Kode" required error={err.kode} hint={f.sistem === "SNOMED" ? "SCTID (digit cek diverifikasi server)" : f.sistem === "LOINC" ? "mis. 75910-0 atau LA6112-2" : undefined}>
          <Input value={f.kode} disabled={edit} maxLength={30} onChange={(e) => set("kode", e.target.value)} invalid={!!err.kode} />
        </Field>
        <Field label="Urutan" error={err.urutan}>
          <AngkaInput bulat value={f.urutan} onChange={(v) => set("urutan", v)} invalid={!!err.urutan} />
        </Field>
        <Field label="Display resmi (Inggris)" required error={err.display} hint="Salin persis dari browser SNOMED CT / LOINC — inilah yang dikirim ke SATUSEHAT" className="sm:col-span-2">
          <Input value={f.display} maxLength={255} onChange={(e) => set("display", e.target.value)} invalid={!!err.display} />
        </Field>
        <Field label="Label Bahasa Indonesia" required error={err.nama} className="sm:col-span-2">
          <Input value={f.nama} maxLength={255} onChange={(e) => set("nama", e.target.value)} invalid={!!err.nama} />
        </Field>
        <Field label="Sinonim / kata kunci" hint="Dipisah koma — istilah awam yang biasa diketik klinisi" error={err.sinonim}>
          <Input value={f.sinonim} maxLength={500} onChange={(e) => set("sinonim", e.target.value)} />
        </Field>
        <Field label="Kode lokal" hint={f.subset === "DIET" ? "Kode referensi DIET (mis. DM, RG)" : f.subset === "TRIASE" ? "Level 1–5 / DOA" : "Opsional"} error={err.kode_lokal}>
          <Input value={f.kode_lokal} maxLength={40} onChange={(e) => set("kode_lokal", e.target.value)} />
        </Field>
        <Field>
          <Checkbox checked={f.aktif} onChange={(e) => set("aktif", e.target.checked)} label="Aktif (muncul di pilihan klinisi)" />
        </Field>
      </FormGrid>
    </Modal>
  );
}

export function TerminologiPanel() {
  const [subset, setSubset] = useState<Subset | "">("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [semua, setSemua] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const daftar = useTerminologi({ subset: subset || undefined, q: q || undefined, page, aktif: semua ? "semua" : undefined });
  const ringkas = useSubsetTerminologi();

  const columns: Column<Terminologi>[] = [
    {
      key: "nama",
      header: "Konsep",
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-semibold">{r.nama}</p>
          <p className="text-xs text-muted">{r.display}</p>
        </div>
      ),
    },
    { key: "kode", header: "Kode", cell: (r) => (<div><code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">{r.kode}</code><p className="mt-0.5 text-[11px] text-subtle">{r.sistem}</p></div>) },
    { key: "subset", header: "Subset", hideOnMobile: true, cell: (r) => SUBSET_LABEL[r.subset]?.label ?? r.subset },
    { key: "lokal", header: "Kode lokal", hideOnMobile: true, cell: (r) => r.kode_lokal || <span className="text-subtle">-</span> },
    { key: "aktif", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Ubah"
          onClick={() => setForm({ id: r.id, subset: r.subset, sistem: r.sistem, kode: r.kode, display: r.display, nama: r.nama, sinonim: r.sinonim ?? "", kode_lokal: r.kode_lokal ?? "", urutan: Number(r.urutan), aktif: Boolean(r.aktif) })}
        >
          <Pencil />
        </Button>
      ),
    },
  ];

  return (
    <Card>
      <Alert tone="info" title="Terminologi untuk SATUSEHAT" className="mb-4">
        Kode di sini dipakai klinisi (keluhan utama, prognosis, kondisi pulang, edukasi, triase) dan dikirim apa adanya ke SATUSEHAT. Indonesia adalah anggota SNOMED International, sehingga fasyankes
        dapat memakai SNOMED CT tanpa biaya lisensi tambahan. Cari kode resmi di{" "}
        <a className="inline-flex items-center gap-0.5 font-semibold underline" href="https://browser.ihtsdotools.org/" target="_blank" rel="noreferrer">
          SNOMED CT Browser <ExternalLink className="size-3" />
        </a>{" "}
        dan salin display-nya persis.
      </Alert>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Select
          aria-label="Subset"
          className="sm:w-64"
          value={subset}
          onChange={(e) => {
            setSubset(e.target.value as Subset | "");
            setPage(1);
          }}
          placeholder="Semua subset"
          options={SUBSETS.map((s) => {
            const n = ringkas.data?.find((x) => x.subset === s);
            return { value: s, label: `${SUBSET_LABEL[s].label}${n ? ` (${n.aktif}/${n.jumlah})` : ""}` };
          })}
        />
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setPage(1);
          }}
          placeholder="Cari nama, display, sinonim, kode…"
          className="sm:w-72"
        />
        <Checkbox checked={semua} onChange={(e) => {
            setSemua(e.target.checked);
            setPage(1);
          }} label="Tampilkan nonaktif" />
        <div className="sm:ml-auto">
          <Button icon={<Plus />} onClick={() => setForm(kosong(subset || "KELUHAN"))}>
            Tambah kode
          </Button>
        </div>
      </div>
      {subset && <p className="mb-3 text-xs text-muted">{SUBSET_LABEL[subset].bantuan}</p>}
      <DataTable
        columns={columns}
        rows={daftar.data?.data}
        rowKey={(r) => r.id}
        loading={daftar.isLoading}
        error={daftar.isError ? errorMessage(daftar.error) : null}
        onRetry={() => void daftar.refetch()}
        empty={<EmptyState icon={<Tags />} title="Tidak ada kode" description="Ubah filter atau tambah kode baru." />}
      />
      <Pagination meta={daftar.data?.meta} onPageChange={setPage} className="mt-3" />
      {form && <TerminologiForm awal={form} onClose={() => setForm(null)} />}
    </Card>
  );
}
