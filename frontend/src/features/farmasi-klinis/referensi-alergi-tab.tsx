"use client";

/**
 * REFERENSI ALERGEN & REAKSI SILANG (tab di Formularium RS) — backend /alergi/alergen & /alergi/reaksi-silang.
 *
 *  - Alergen berkode: zat/golongan alergen dengan kode KFA (obat), WHO ATC (golongan), SNOMED CT
 *    (makanan/lingkungan) atau istilah Kemkes — dipakai saat petugas mencatat alergi pasien
 *    (SATUSEHAT AllergyIntolerance wajib berkode) dan untuk mencocokkan teks alergi lama.
 *  - Kelas reaksi silang: pasangan kelas (mis. PENISILIN ↔ SEFALOSPORIN) yang memicu peringatan CDSS
 *    saat resep obat dari kelas yang bereaksi silang dengan alergi pasien.
 * Ubah: izin formularium.kelola. Alergen yang sudah dipakai data pasien tidak bisa dihapus (nonaktifkan).
 */
import { useState } from "react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import { useFkMutation } from "./api";

type Kategori = "OBAT" | "MAKANAN" | "LINGKUNGAN" | "BIOLOGIS";
type Sistem = "KFA" | "ATC" | "SNOMED" | "KEMKES";
type Alergen = { id: number; kategori: Kategori; sistem: Sistem; kode: string; display: string; nama: string; sinonim: string | null; kelas_silang: string | null; aktif: number | boolean };
type ReaksiSilang = { id: number; kelas_a: string; kelas_b: string; level: "INFO" | "PERINGATAN" | "MAYOR"; keterangan: string; aktif: number | boolean };

const KATEGORI: Record<Kategori, string> = { OBAT: "Obat", MAKANAN: "Makanan", LINGKUNGAN: "Lingkungan", BIOLOGIS: "Biologis / vaksin" };
const SISTEM: Record<Sistem, string> = { KFA: "KFA (obat)", ATC: "WHO ATC (golongan obat)", SNOMED: "SNOMED CT", KEMKES: "Istilah klinis Kemkes" };
const LEVEL: Record<ReaksiSilang["level"], { label: string; tone: "info" | "warning" | "danger" }> = {
  INFO: { label: "Info", tone: "info" },
  PERINGATAN: { label: "Peringatan", tone: "warning" },
  MAYOR: { label: "Mayor", tone: "danger" },
};
const kunci = ["farmasi-klinis", "referensi-alergi"] as const;
const kosongNull = (s: string) => (s.trim() === "" ? null : s.trim());

export function ReferensiAlergiTab() {
  return (
    <div className="space-y-5">
      <AlergenCard />
      <ReaksiSilangCard />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Alergen berkode
// ---------------------------------------------------------------------------
type FormAlergen = { kategori: Kategori; sistem: Sistem; kode: string; display: string; nama: string; sinonim: string; kelas_silang: string; aktif: boolean };
const ALERGEN_KOSONG: FormAlergen = { kategori: "OBAT", sistem: "KFA", kode: "", display: "", nama: "", sinonim: "", kelas_silang: "", aktif: true };

function AlergenCard() {
  const { can } = useAuth();
  const boleh = can("formularium.kelola");
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [kategori, setKategori] = useState("");
  const [page, setPage] = useState(1);
  const params = { q: q || undefined, kategori: kategori || undefined, page, limit: 20 };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [...kunci, "alergen", params],
    queryFn: ({ signal }) => api.list<Alergen>("/alergi/alergen", params, signal),
  });
  const [edit, setEdit] = useState<{ id: number | null; f: FormAlergen } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpanM = useFkMutation((v: { id: number | null; body: object }) => (v.id ? api.patch(`/alergi/alergen/${v.id}`, v.body) : api.post("/alergi/alergen", v.body)));
  const hapusM = useFkMutation((id: number) => api.delete(`/alergi/alergen/${id}`));

  const buka = (a?: Alergen) => {
    setErr({});
    setEdit(
      a
        ? { id: a.id, f: { kategori: a.kategori, sistem: a.sistem, kode: a.kode, display: a.display, nama: a.nama, sinonim: a.sinonim ?? "", kelas_silang: a.kelas_silang ?? "", aktif: Boolean(a.aktif) } }
        : { id: null, f: { ...ALERGEN_KOSONG } },
    );
  };
  const set = (p: Partial<FormAlergen>) => setEdit((e) => (e ? { ...e, f: { ...e.f, ...p } } : e));
  const simpan = async () => {
    if (!edit) return;
    const f = edit.f;
    const e: Record<string, string> = {};
    if (!f.kode.trim()) e.kode = "Kode wajib diisi";
    if (!f.display.trim()) e.display = "Display resmi wajib diisi";
    if (!f.nama.trim()) e.nama = "Nama wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await simpanM.mutateAsync({
        id: edit.id,
        body: { kategori: f.kategori, sistem: f.sistem, kode: f.kode.trim(), display: f.display.trim(), nama: f.nama.trim(), sinonim: kosongNull(f.sinonim), kelas_silang: kosongNull(f.kelas_silang.toUpperCase()), aktif: f.aktif },
      });
      toast.success(edit.id ? "Alergen diperbarui" : "Alergen ditambahkan");
      setEdit(null);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  const columns: Column<Alergen>[] = [
    { key: "nama", header: "Alergen", cell: (a) => <div><p className="font-semibold">{a.nama}</p><p className="text-xs text-muted">{a.display}</p></div> },
    { key: "kategori", header: "Kategori", cell: (a) => KATEGORI[a.kategori] ?? a.kategori },
    { key: "kode", header: "Kode", cell: (a) => <span className="font-mono text-xs">{a.sistem} {a.kode}</span> },
    { key: "kelas", header: "Kelas reaksi silang", hideOnMobile: true, cell: (a) => (a.kelas_silang ? <Badge tone="warning">{a.kelas_silang}</Badge> : "—") },
    { key: "sinonim", header: "Sinonim", hideOnMobile: true, cell: (a) => <span className="line-clamp-2 text-xs text-muted">{a.sinonim ?? "—"}</span> },
    { key: "aktif", header: "Status", cell: (a) => (a.aktif ? <Badge tone="success">Aktif</Badge> : <Badge tone="neutral">Nonaktif</Badge>) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (a) =>
        boleh ? (
          <div className="flex justify-end gap-1">
            <Button size="icon-sm" variant="ghost" aria-label="Ubah alergen" onClick={() => buka(a)}><Pencil /></Button>
            <Button
              size="icon-sm"
              variant="danger-ghost"
              aria-label="Hapus alergen"
              onClick={async () => {
                if (!(await confirm({ title: `Hapus alergen ${a.nama}?`, description: "Alergen yang sudah dipakai pada data alergi pasien tidak bisa dihapus — nonaktifkan saja.", tone: "danger", confirmText: "Hapus" }))) return;
                try {
                  await hapusM.mutateAsync(a.id);
                  toast.success("Alergen dihapus");
                } catch (x) {
                  toastGagal(x);
                }
              }}
            >
              <Trash2 />
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <Card padded={false}>
      <CardHeader
        className="p-4"
        title="Referensi alergen berkode"
        description="Pilihan zat alergen saat mencatat alergi pasien. Kode wajib untuk pengiriman AllergyIntolerance ke SATUSEHAT; sinonim dipakai mencocokkan teks alergi lama."
        icon={<ShieldAlert />}
        actions={boleh && <Button size="sm" icon={<Plus />} onClick={() => buka()}>Tambah alergen</Button>}
      />
      <div className="flex flex-wrap gap-2 border-t border-border p-4">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari nama, kode, sinonim..." className="min-w-56 flex-1" shortcut={false} />
        <Select value={kategori} onChange={(e) => { setKategori(e.target.value); setPage(1); }} className="w-48">
          <option value="">Semua kategori</option>
          {Object.entries(KATEGORI).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </div>
      <DataTable columns={columns} rows={data?.data ?? []} rowKey={(a) => a.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<ShieldAlert />} title="Belum ada alergen" />} />
      <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border p-4" />

      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit?.id ? "Ubah alergen" : "Tambah alergen"}
        size="lg"
        onSubmit={simpan}
        footer={
          <>
            <Button variant="outline" onClick={() => setEdit(null)}>Batal</Button>
            <Button type="submit" loading={simpanM.isPending}>Simpan</Button>
          </>
        }
      >
        {edit && (
          <FormGrid>
            <Field label="Kategori" required error={err.kategori}>
              <Select value={edit.f.kategori} onChange={(e) => set({ kategori: e.target.value as Kategori })}>
                {Object.entries(KATEGORI).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Sistem kode" required error={err.sistem} hint="Obat: KFA · golongan obat: ATC · makanan/lingkungan: SNOMED CT">
              <Select value={edit.f.sistem} onChange={(e) => set({ sistem: e.target.value as Sistem })}>
                {Object.entries(SISTEM).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Kode" required error={err.kode}>
              <Input value={edit.f.kode} maxLength={30} className="font-mono" onChange={(e) => set({ kode: e.target.value })} />
            </Field>
            <Field label="Nama (Bahasa Indonesia)" required error={err.nama}>
              <Input value={edit.f.nama} maxLength={150} onChange={(e) => set({ nama: e.target.value })} />
            </Field>
            <Field label="Display resmi sistem kode" required error={err.display} className="sm:col-span-2" hint="Persis seperti pada KFA/ATC/SNOMED — dikirim ke SATUSEHAT">
              <Input value={edit.f.display} maxLength={255} onChange={(e) => set({ display: e.target.value })} />
            </Field>
            <Field label="Sinonim / kata kunci" error={err.sinonim} className="sm:col-span-2" hint="Dipisah koma, mis. amoksilin, amoxil">
              <Input value={edit.f.sinonim} maxLength={500} onChange={(e) => set({ sinonim: e.target.value })} />
            </Field>
            <Field label="Kelas reaksi silang" error={err.kelas_silang} hint="Huruf kapital, mis. PENISILIN, NSAID (opsional)">
              <Input value={edit.f.kelas_silang} maxLength={40} className="font-mono uppercase" onChange={(e) => set({ kelas_silang: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Status">
              <Switch checked={edit.f.aktif} onChange={(v) => set({ aktif: v })} label={edit.f.aktif ? "Aktif" : "Nonaktif"} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Pasangan kelas reaksi silang
// ---------------------------------------------------------------------------
type FormSilang = { kelas_a: string; kelas_b: string; level: ReaksiSilang["level"]; keterangan: string; aktif: boolean };

function ReaksiSilangCard() {
  const { can } = useAuth();
  const boleh = can("formularium.kelola");
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const params = { q: q || undefined, page, limit: 20 };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [...kunci, "silang", params],
    queryFn: ({ signal }) => api.list<ReaksiSilang>("/alergi/reaksi-silang", params, signal),
  });
  const [edit, setEdit] = useState<{ id: number | null; f: FormSilang } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpanM = useFkMutation((v: { id: number | null; body: object }) => (v.id ? api.patch(`/alergi/reaksi-silang/${v.id}`, v.body) : api.post("/alergi/reaksi-silang", v.body)));
  const hapusM = useFkMutation((id: number) => api.delete(`/alergi/reaksi-silang/${id}`));
  const set = (p: Partial<FormSilang>) => setEdit((e) => (e ? { ...e, f: { ...e.f, ...p } } : e));

  const simpan = async () => {
    if (!edit) return;
    const f = edit.f;
    const e: Record<string, string> = {};
    const pola = /^[A-Z0-9_]{2,40}$/;
    if (!pola.test(f.kelas_a)) e.kelas_a = "Huruf kapital/angka/garis bawah, 2–40 karakter";
    if (!pola.test(f.kelas_b)) e.kelas_b = "Huruf kapital/angka/garis bawah, 2–40 karakter";
    if (f.kelas_a && f.kelas_a === f.kelas_b) e.kelas_b = "Kelas A dan B tidak boleh sama";
    if (!f.keterangan.trim()) e.keterangan = "Keterangan wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await simpanM.mutateAsync({ id: edit.id, body: { ...f, keterangan: f.keterangan.trim() } });
      toast.success(edit.id ? "Pasangan reaksi silang diperbarui" : "Pasangan reaksi silang ditambahkan");
      setEdit(null);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  const columns: Column<ReaksiSilang>[] = [
    { key: "pasangan", header: "Pasangan kelas", cell: (r) => <span className="font-mono text-xs font-semibold">{r.kelas_a} ↔ {r.kelas_b}</span> },
    { key: "level", header: "Level", cell: (r) => <Badge tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Badge> },
    { key: "ket", header: "Keterangan", cell: (r) => r.keterangan },
    { key: "aktif", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success">Aktif</Badge> : <Badge tone="neutral">Nonaktif</Badge>) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) =>
        boleh ? (
          <div className="flex justify-end gap-1">
            <Button size="icon-sm" variant="ghost" aria-label="Ubah pasangan" onClick={() => { setErr({}); setEdit({ id: r.id, f: { kelas_a: r.kelas_a, kelas_b: r.kelas_b, level: r.level, keterangan: r.keterangan, aktif: Boolean(r.aktif) } }); }}><Pencil /></Button>
            <Button
              size="icon-sm"
              variant="danger-ghost"
              aria-label="Hapus pasangan"
              onClick={async () => {
                if (!(await confirm({ title: `Hapus pasangan ${r.kelas_a} ↔ ${r.kelas_b}?`, tone: "danger", confirmText: "Hapus" }))) return;
                try {
                  await hapusM.mutateAsync(r.id);
                  toast.success("Pasangan reaksi silang dihapus");
                } catch (x) {
                  toastGagal(x);
                }
              }}
            >
              <Trash2 />
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <Card padded={false}>
      <CardHeader
        className="p-4"
        title="Kelas reaksi silang"
        description="Pasangan kelas alergen yang berpotensi reaksi silang. Dokter mendapat peringatan saat meresepkan obat dari kelas yang bereaksi silang dengan alergi pasien."
        icon={<ArrowLeftRight />}
        actions={boleh && <Button size="sm" icon={<Plus />} onClick={() => { setErr({}); setEdit({ id: null, f: { kelas_a: "", kelas_b: "", level: "PERINGATAN", keterangan: "", aktif: true } }); }}>Tambah pasangan</Button>}
      />
      <div className="border-t border-border p-4">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari kelas atau keterangan..." shortcut={false} />
      </div>
      <DataTable columns={columns} rows={data?.data ?? []} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<ArrowLeftRight />} title="Belum ada pasangan reaksi silang" />} />
      <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border p-4" />

      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit?.id ? "Ubah pasangan reaksi silang" : "Tambah pasangan reaksi silang"}
        onSubmit={simpan}
        footer={
          <>
            <Button variant="outline" onClick={() => setEdit(null)}>Batal</Button>
            <Button type="submit" loading={simpanM.isPending}>Simpan</Button>
          </>
        }
      >
        {edit && (
          <FormGrid>
            <Field label="Kelas A" required error={err.kelas_a}>
              <Input value={edit.f.kelas_a} maxLength={40} className="font-mono uppercase" placeholder="PENISILIN" onChange={(e) => set({ kelas_a: e.target.value.toUpperCase().trim() })} />
            </Field>
            <Field label="Kelas B" required error={err.kelas_b}>
              <Input value={edit.f.kelas_b} maxLength={40} className="font-mono uppercase" placeholder="SEFALOSPORIN" onChange={(e) => set({ kelas_b: e.target.value.toUpperCase().trim() })} />
            </Field>
            <Field label="Level peringatan" required error={err.level}>
              <Select value={edit.f.level} onChange={(e) => set({ level: e.target.value as FormSilang["level"] })}>
                {Object.entries(LEVEL).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
            </Field>
            <Field label="Status">
              <Switch checked={edit.f.aktif} onChange={(v) => set({ aktif: v })} label={edit.f.aktif ? "Aktif" : "Nonaktif"} />
            </Field>
            <Field label="Keterangan" required error={err.keterangan} className="sm:col-span-2">
              <Input value={edit.f.keterangan} maxLength={255} placeholder="mis. Risiko reaksi silang beta-laktam ±1–2%" onChange={(e) => set({ keterangan: e.target.value })} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}
