"use client";

/**
 * PENGATURAN CDSS OBAT (Komite Farmasi & Terapi)
 *   Interaksi    : pasangan zat aktif + tingkat keparahan (CRUD, cari, filter level, paginasi)
 *   Dosis        : batas dosis sekali / harian / anak per kg
 *   Atribut obat : kelas terapi (deteksi duplikasi) & penanda high-alert
 *   Log override : peringatan yang dilewati dokter beserta alasannya
 */
import { Suspense, useState } from "react";
import { toast } from "sonner";
import { FlaskConical, History, Pencil, Pill, Plus, Scale, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { PenandaAlatBantu } from "@/components/samd/penanda-alat-bantu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Switch } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { HelpButton } from "@/components/shared/help-button";
import { LEVEL_INTERAKSI, LEVEL_TONE, useCdssList, useCdssMutation, useDosis, type Dosis, type Interaksi, type ObatAtribut, type Override } from "./api";
import { CdssAlerts } from "./cdss-alerts";

export function CdssPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const [s, setS] = useUrlState({ tab: "interaksi", q: "", level: "", page: "1" });
  const set = (p: Partial<typeof s>) => setS(p);
  return (
    <div className="space-y-6">
      <PageHeader title="Aturan Keamanan Obat (CDSS)" description="Basis pengetahuan pemeriksaan resep otomatis: interaksi, dosis maksimum, duplikasi terapi, dan obat high-alert." actions={<HelpButton topic="cdss" />} />
      <PenandaAlatBantu fitur="CDSS" varian="kotak" className="mb-4" />
      <Alert tone="warning">Isi aturan bawaan adalah ringkasan referensi umum dan WAJIB diverifikasi apoteker klinis / Komite Farmasi & Terapi sebelum dipakai sebagai dasar keputusan.</Alert>
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab, q: "", level: "", page: "1" })}
        items={[
          { value: "interaksi", label: "Interaksi", icon: <FlaskConical /> },
          { value: "dosis", label: "Dosis maksimum", icon: <Scale /> },
          { value: "obat", label: "Atribut obat", icon: <Pill /> },
          { value: "override", label: "Log override", icon: <History /> },
        ]}
      >
        <TabPanel value="interaksi"><InteraksiTab s={s} set={set} /></TabPanel>
        <TabPanel value="dosis"><DosisTab q={s.q} setQ={(q) => set({ q })} /></TabPanel>
        <TabPanel value="obat"><ObatTab s={s} set={set} /></TabPanel>
        <TabPanel value="override"><OverrideTab page={s.page} setPage={(page) => set({ page })} /></TabPanel>
      </Tabs>
    </div>
  );
}

type S = { q: string; level: string; page: string };

function InteraksiTab({ s, set }: { s: S; set: (p: Partial<S>) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const bisa = can("cdss.kelola");
  const list = useCdssList<Interaksi>("/cdss/interaksi", { q: s.q || undefined, level: s.level || undefined, page: s.page, limit: 20 });
  const [edit, setEdit] = useState<Interaksi | "baru" | null>(null);
  const hapus = useCdssMutation((id: number) => api.delete(`/cdss/interaksi/${id}`));
  const onHapus = async (r: Interaksi) => {
    if (!(await confirm({ title: `Hapus aturan ${r.zat_a} + ${r.zat_b}?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await hapus.mutateAsync(r.id);
      toast.success("Aturan dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Cari zat aktif / keterangan" className="min-w-60 flex-1" />
        <Select value={s.level} onChange={(e) => set({ level: e.target.value, page: "1" })} className="w-48" options={[{ value: "", label: "Semua level" }, ...LEVEL_INTERAKSI.map((l) => ({ value: l, label: l }))]} aria-label="Level" />
        {bisa && <Button icon={<Plus />} onClick={() => setEdit("baru")}>Tambah aturan</Button>}
      </div>
      <DataTable
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        onRetry={list.refetch}
        rows={list.data?.data}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Tidak ada aturan interaksi" icon={<FlaskConical />} />}
        columns={[
          { key: "zat", header: "Pasangan zat", cell: (r) => <span className="font-semibold">{r.zat_a} <span className="text-muted">+</span> {r.zat_b}</span> },
          { key: "level", header: "Level", cell: (r) => <Badge tone={LEVEL_TONE[r.level]}>{r.level}</Badge> },
          { key: "ket", header: "Keterangan", cell: (r) => <div className="max-w-md text-sm"><p>{r.keterangan}</p>{r.rekomendasi && <p className="text-xs text-muted">Saran: {r.rekomendasi}</p>}</div> },
          { key: "aktif", header: "Status", hideOnMobile: true, cell: (r) => <Badge tone={r.aktif ? "success" : "neutral"}>{r.aktif ? "Aktif" : "Nonaktif"}</Badge> },
          {
            key: "aksi",
            header: "",
            align: "right",
            cell: (r) =>
              bisa ? (
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setEdit(r)}><Pencil /></Button>
                  <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={() => onHapus(r)}><Trash2 /></Button>
                </div>
              ) : null,
          },
        ]}
      />
      <Pagination meta={list.data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border p-4" />
      {edit && <InteraksiDialog row={edit === "baru" ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function InteraksiDialog({ row, onClose }: { row: Interaksi | null; onClose: () => void }) {
  const [f, setF] = useState({ zat_a: row?.zat_a ?? "", zat_b: row?.zat_b ?? "", level: row?.level ?? "MAYOR", keterangan: row?.keterangan ?? "", rekomendasi: row?.rekomendasi ?? "", aktif: row ? !!row.aktif : true });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useCdssMutation(() => (row ? api.patch(`/cdss/interaksi/${row.id}`, { ...f, rekomendasi: f.rekomendasi || null }) : api.post("/cdss/interaksi", { ...f, rekomendasi: f.rekomendasi || null })));
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!f.zat_a.trim()) e.zat_a = "Wajib";
    if (!f.zat_b.trim()) e.zat_b = "Wajib";
    if (f.zat_a.trim() && f.zat_a.trim().toLowerCase() === f.zat_b.trim().toLowerCase()) e.zat_b = "Tidak boleh sama dengan zat A";
    if (!f.keterangan.trim()) e.keterangan = "Wajib";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await m.mutateAsync(undefined);
      toast.success("Aturan interaksi disimpan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={row ? "Ubah aturan interaksi" : "Aturan interaksi baru"} description="Nama zat dinormalisasi otomatis (sinonim & garam dihapus)." onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan</Button></>}>
      <div className="space-y-4">
        <FormGrid>
          <Field label="Zat aktif A" required error={err.zat_a}><Input value={f.zat_a} onChange={(e) => setF({ ...f, zat_a: e.target.value })} placeholder="mis. warfarin" invalid={!!err.zat_a} /></Field>
          <Field label="Zat aktif B" required error={err.zat_b}><Input value={f.zat_b} onChange={(e) => setF({ ...f, zat_b: e.target.value })} placeholder="mis. aspirin" invalid={!!err.zat_b} /></Field>
          <Field label="Level"><Select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value as Interaksi["level"] })} options={LEVEL_INTERAKSI.map((l) => ({ value: l, label: l }))} /></Field>
          <div className="flex items-end pb-2"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" /></div>
        </FormGrid>
        <Field label="Keterangan efek" required error={err.keterangan}><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} maxLength={255} invalid={!!err.keterangan} /></Field>
        <Field label="Rekomendasi tata laksana"><Input value={f.rekomendasi} onChange={(e) => setF({ ...f, rekomendasi: e.target.value })} maxLength={255} /></Field>
        {f.level === "KONTRAINDIKASI" && <Alert tone="danger">Level KONTRAINDIKASI menahan resep; dokter wajib menulis alasan klinis untuk melanjutkan.</Alert>}
      </div>
    </Modal>
  );
}

function DosisTab({ q, setQ }: { q: string; setQ: (q: string) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const bisa = can("cdss.kelola");
  const list = useDosis(q);
  const [edit, setEdit] = useState<Dosis | "baru" | null>(null);
  const hapus = useCdssMutation((id: number) => api.delete(`/cdss/dosis/${id}`));
  const mg = (v: number | null) => (v == null ? "-" : `${angka(v, 2)} mg`);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={q} onChange={setQ} placeholder="Cari zat aktif" className="min-w-60 flex-1" />
        {bisa && <Button icon={<Plus />} onClick={() => setEdit("baru")}>Tambah batas dosis</Button>}
      </div>
      <DataTable
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        rows={list.data}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Belum ada aturan dosis" icon={<Scale />} />}
        columns={[
          { key: "zat", header: "Zat aktif", cell: (r) => <span className="font-semibold">{r.zat}</span> },
          { key: "s", header: "Maks sekali", align: "right", cell: (r) => mg(r.maks_sekali_mg) },
          { key: "h", header: "Maks harian", align: "right", cell: (r) => mg(r.maks_harian_mg) },
          { key: "a", header: "Anak (mg/kg/hari)", align: "right", cell: (r) => (r.anak_maks_mg_kg_hari == null ? "-" : angka(r.anak_maks_mg_kg_hari, 2)) },
          { key: "k", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="text-sm text-muted">{r.keterangan ?? ""}</span> },
          {
            key: "aksi",
            header: "",
            align: "right",
            cell: (r) =>
              bisa ? (
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setEdit(r)}><Pencil /></Button>
                  <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={async () => { if (!(await confirm({ title: `Hapus batas dosis ${r.zat}?`, tone: "danger" }))) return; try { await hapus.mutateAsync(r.id); toast.success("Batas dosis dihapus"); } catch (e) { toastGagal(e); } }}><Trash2 /></Button>
                </div>
              ) : null,
          },
        ]}
      />
      {edit && <DosisDialog row={edit === "baru" ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function DosisDialog({ row, onClose }: { row: Dosis | null; onClose: () => void }) {
  const s = (v: number | string | null | undefined): number | "" => (v == null || v === "" ? "" : Number(v));
  const [f, setF] = useState<{ zat: string; maks_sekali_mg: number | ""; maks_harian_mg: number | ""; anak_maks_mg_kg_hari: number | ""; keterangan: string; aktif: boolean }>({ zat: row?.zat ?? "", maks_sekali_mg: s(row?.maks_sekali_mg), maks_harian_mg: s(row?.maks_harian_mg), anak_maks_mg_kg_hari: s(row?.anak_maks_mg_kg_hari), keterangan: row?.keterangan ?? "", aktif: row ? !!row.aktif : true });
  const [err, setErr] = useState<Record<string, string>>({});
  const n = (v: number | "") => (v === "" ? null : v);
  const body = () => ({ zat: f.zat, maks_sekali_mg: n(f.maks_sekali_mg), maks_harian_mg: n(f.maks_harian_mg), anak_maks_mg_kg_hari: n(f.anak_maks_mg_kg_hari), keterangan: f.keterangan || null, aktif: f.aktif });
  const m = useCdssMutation(() => (row ? api.patch(`/cdss/dosis/${row.id}`, body()) : api.post("/cdss/dosis", body())));
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!f.zat.trim()) e.zat = "Wajib";
    for (const k of ["maks_sekali_mg", "maks_harian_mg", "anak_maks_mg_kg_hari"] as const) if (f[k] !== "" && !(f[k] > 0)) e[k] = Number.isNaN(f[k]) ? "Isi angka yang valid, mis. 4.000 atau 12,5" : "Harus > 0";
    if (f.maks_sekali_mg === "" && f.maks_harian_mg === "" && f.anak_maks_mg_kg_hari === "") e.maks_harian_mg = "Isi minimal satu batas";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await m.mutateAsync(undefined);
      toast.success("Batas dosis disimpan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={row ? `Ubah batas dosis ${row.zat}` : "Batas dosis baru"} onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan</Button></>}>
      <FormGrid>
        <Field label="Zat aktif" required error={err.zat} className="md:col-span-2"><Input value={f.zat} onChange={(e) => setF({ ...f, zat: e.target.value })} invalid={!!err.zat} /></Field>
        <Field label="Maks sekali (mg)" error={err.maks_sekali_mg}><AngkaInput trailing="mg" value={f.maks_sekali_mg} onChange={(v) => setF({ ...f, maks_sekali_mg: v })} invalid={!!err.maks_sekali_mg} /></Field>
        <Field label="Maks harian (mg)" error={err.maks_harian_mg}><AngkaInput trailing="mg" placeholder="mis. 4.000" value={f.maks_harian_mg} onChange={(v) => setF({ ...f, maks_harian_mg: v })} invalid={!!err.maks_harian_mg} /></Field>
        <Field label="Anak — maks mg/kg/hari" error={err.anak_maks_mg_kg_hari} hint="Dipakai bila pasien < 12 th & berat badan tercatat di TTV (sama dengan aturan pemeriksaan server)."><AngkaInput trailing="mg/kg" value={f.anak_maks_mg_kg_hari} onChange={(v) => setF({ ...f, anak_maks_mg_kg_hari: v })} invalid={!!err.anak_maks_mg_kg_hari} /></Field>
        <div className="flex items-end pb-2"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" /></div>
        <Field label="Keterangan" className="md:col-span-2"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} maxLength={255} /></Field>
      </FormGrid>
    </Modal>
  );
}

function ObatTab({ s, set }: { s: S; set: (p: Partial<S>) => void }) {
  const { can } = useAuth();
  const bisa = can("cdss.kelola");
  const [filter, setFilter] = useState("");
  const list = useCdssList<ObatAtribut>("/cdss/barang", { q: s.q || undefined, page: s.page, limit: 20, tanpa_kelas: filter === "tanpa" ? "true" : undefined, high_alert: filter === "ha" ? "true" : undefined }, bisa);
  const ubah = useCdssMutation((v: { id: number; kelas_terapi?: string | null; high_alert?: boolean }) => api.patch(`/cdss/barang/${v.id}`, { kelas_terapi: v.kelas_terapi, high_alert: v.high_alert }));
  const simpan = (v: { id: number; kelas_terapi?: string | null; high_alert?: boolean }) => ubah.mutateAsync(v).then(() => { toast.success("Atribut obat diperbarui"); }, (e) => toastGagal(e));
  if (!bisa) return <EmptyState title="Perlu izin cdss.kelola" />;
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Cari nama / generik / kelas terapi" className="min-w-60 flex-1" />
        <Select value={filter} onChange={(e) => { setFilter(e.target.value); set({ page: "1" }); }} className="w-52" options={[{ value: "", label: "Semua obat" }, { value: "tanpa", label: "Belum ada kelas terapi" }, { value: "ha", label: "High-alert saja" }]} aria-label="Filter" />
      </div>
      <DataTable
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        rows={list.data?.data}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Tidak ada obat" icon={<Pill />} />}
        columns={[
          { key: "nama", header: "Obat", cell: (r) => <div><p className="font-semibold">{r.nama} {r.kekuatan}</p><p className="text-xs text-muted">{r.kode}{r.nama_generik ? ` · ${r.nama_generik}` : ""}{r.golongan ? ` · ${r.golongan}` : ""}</p></div> },
          {
            key: "kelas",
            header: "Kelas terapi",
            cell: (r) => (
              <Input
                key={`${r.id}-${r.kelas_terapi}`}
                defaultValue={r.kelas_terapi ?? ""}
                placeholder="mis. NSAID, PPI, ACE inhibitor"
                aria-label={`Kelas terapi ${r.nama}`}
                className="h-9 min-w-48"
                maxLength={80}
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== (r.kelas_terapi ?? "")) simpan({ id: r.id, kelas_terapi: v || null }); }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
              />
            ),
          },
          { key: "ha", header: "High-alert", align: "center", cell: (r) => <Switch checked={!!r.high_alert} onChange={(v) => simpan({ id: r.id, high_alert: v })} label={<span className="sr-only">High-alert {r.nama}</span>} /> },
        ]}
      />
      <Pagination meta={list.data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border p-4" />
    </Card>
  );
}

function OverrideTab({ page, setPage }: { page: string; setPage: (p: string) => void }) {
  const { can } = useAuth();
  const list = useCdssList<Override>("/cdss/override", { page, limit: 20 }, can("cdss.kelola"));
  const [lihat, setLihat] = useState<Override | null>(null);
  if (!can("cdss.kelola")) return <EmptyState title="Perlu izin cdss.kelola" />;
  return (
    <Card padded={false}>
      <DataTable
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        rows={list.data?.data}
        rowKey={(r) => r.id}
        onRowClick={setLihat}
        empty={<EmptyState title="Belum ada override" description="Peringatan berat yang dilanjutkan dokter akan tercatat di sini." icon={<History />} />}
        columns={[
          { key: "w", header: "Waktu", cell: (r) => <span className="tabular text-sm">{tanggalJam(r.created_at)}</span> },
          { key: "u", header: "Dokter / pengguna", cell: (r) => r.pengguna_nama },
          { key: "p", header: "Pasien", cell: (r) => (r.pasien_nama ? <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.no_resep ?? "-"}</p></div> : "-") },
          { key: "o", header: "Obat", cell: (r) => <span className="text-sm">{[...new Set((r.peringatan ?? []).flatMap((p) => p.barang ?? []))].join(", ") || "-"}</span> },
          { key: "j", header: "Peringatan", cell: (r) => <div className="flex flex-wrap gap-1">{(r.peringatan ?? []).map((p, i) => <Badge key={i} tone={LEVEL_TONE[p.level]}>{p.kode?.startsWith("DOSIS_MAKS_") ? "DOSIS MAKS" : p.jenis}</Badge>)}</div> },
          { key: "a", header: "Alasan", cell: (r) => <span className="line-clamp-2 max-w-xs text-sm">{r.alasan}</span> },
        ]}
      />
      <Pagination meta={list.data?.meta} onPageChange={(p) => setPage(String(p))} className="border-t border-border p-4" />
      {lihat && (
        <Modal open onOpenChange={(o) => !o && setLihat(null)} size="lg" title="Detail override CDSS" description={`${lihat.pengguna_nama} · ${tanggalJam(lihat.created_at)}`}>
          <div className="space-y-4">
            <CdssAlerts items={lihat.peringatan ?? []} />
            <p className="rounded-lg bg-surface-2 p-3 text-sm"><b>Alasan klinis:</b> {lihat.alasan}</p>
          </div>
        </Modal>
      )}
    </Card>
  );
}
