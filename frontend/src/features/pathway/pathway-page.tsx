"use client";

/**
 * CLINICAL PATHWAY — master alur klinis per diagnosis & laporan kepatuhan (INM 10).
 *   Tab Daftar  : cari, tambah, ubah, aktif/nonaktif; editor aktivitas per hari rawat
 *   Tab Laporan : kepatuhan aktivitas wajib & LOS rata-rata vs target, varian terbanyak
 */
import { Suspense, useState } from "react";
import { toast } from "sonner";
import { BarChart3, ListTree, Plus, Route, Save, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { exportExcel } from "@/lib/export-excel";
import { HelpButton } from "@/components/shared/help-button";
import { KATEGORI_PW, labelKategori, pathwayApi, useLaporanPathway, usePathway, usePathwayList, usePathwayMutation, type Aktivitas, type KategoriPw, type Pathway } from "./api";


/** Ekspor baris sederhana (kunci objek = judul kolom) ke Excel. */
function eksporRingkas(filename: string, judul: string, rows: Record<string, unknown>[]) {
  const columns = Object.keys(rows[0] ?? {}).map((k) => ({ header: k, key: k }));
  void exportExcel({ filename, sheets: [{ name: judul.slice(0, 30), title: judul, columns, rows }] });
}

export function PathwayPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const [s, setS] = useUrlState({ tab: "daftar", q: "" });
  const { can } = useAuth();
  // Laporan kepatuhan (INM 10) butuh izin yang sama dengan backend; tanpa izin tab disembunyikan
  // (sebelumnya tampil lalu "Gagal memuat data" 403).
  const bolehLaporan = can("pathway.kelola", "mutu.lihat", "laporan.klinis");
  return (
    <div className="space-y-6">
      <PageHeader title="Clinical pathway" description="Alur pelayanan terstandar per diagnosis dengan checklist harian dan pencatatan varian." actions={<HelpButton topic="pathway" />} />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "daftar", label: "Daftar pathway", icon: <ListTree /> }, ...(bolehLaporan ? [{ value: "laporan", label: "Kepatuhan (INM 10)", icon: <BarChart3 /> }] : [])]}>
        <TabPanel value="daftar"><DaftarTab q={s.q} setQ={(q) => setS({ q })} /></TabPanel>
        {bolehLaporan && <TabPanel value="laporan"><LaporanTab /></TabPanel>}
      </Tabs>
    </div>
  );
}

function DaftarTab({ q, setQ }: { q: string; setQ: (q: string) => void }) {
  const { can } = useAuth();
  const list = usePathwayList(q);
  const [edit, setEdit] = useState<number | "baru" | null>(null);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={q} onChange={setQ} placeholder="Cari nama / kode / ICD-10" className="min-w-60 flex-1" />
        {can("pathway.kelola") && <Button icon={<Plus />} onClick={() => setEdit("baru")}>Pathway baru</Button>}
      </div>
      <DataTable
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        onRetry={list.refetch}
        rows={list.data}
        rowKey={(r) => r.id}
        onRowClick={(r) => setEdit(r.id)}
        empty={<EmptyState title="Belum ada clinical pathway" icon={<Route />} />}
        columns={[
          { key: "kode", header: "Kode", cell: (r) => <span className="font-mono text-xs">{r.kode}</span> },
          { key: "nama", header: "Nama", cell: (r) => <div><p className="font-semibold">{r.nama}</p>{r.icd10_kode && <p className="text-xs text-muted">{r.icd10_kode} {r.icd10_nama}</p>}</div> },
          { key: "los", header: "Target LOS", align: "center", cell: (r) => `${r.los_target_hari} hari` },
          { key: "akt", header: "Aktivitas", align: "right", hideOnMobile: true, cell: (r) => r.jumlah_aktivitas },
          { key: "pas", header: "Pasien", align: "right", hideOnMobile: true, cell: (r) => r.jumlah_pasien },
          { key: "versi", header: "Versi", align: "center", hideOnMobile: true, cell: (r) => `v${r.versi}` },
          { key: "aktif", header: "Status", cell: (r) => <Badge tone={r.aktif ? "success" : "neutral"}>{r.aktif ? "Aktif" : "Nonaktif"}</Badge> },
        ]}
      />
      <Drawer open={edit !== null} onOpenChange={(o) => !o && setEdit(null)} title={edit === "baru" ? "Pathway baru" : "Ubah clinical pathway"} width="max-w-4xl" dismissable={false}>
        {edit !== null && <PathwayEditor key={String(edit)} id={edit === "baru" ? null : edit} onSaved={(id) => setEdit(id)} readOnly={!can("pathway.kelola")} />}
      </Drawer>
    </Card>
  );
}

type Row = Aktivitas & { key: string };

function PathwayEditor({ id, onSaved, readOnly }: { id: number | null; onSaved: (id: number) => void; readOnly: boolean }) {
  const detail = usePathway(id);
  if (id && detail.isLoading) return <Spinner />;
  return <EditorForm key={detail.dataUpdatedAt || "baru"} p={detail.data ?? null} onSaved={onSaved} readOnly={readOnly} />;
}

function EditorForm({ p, onSaved, readOnly }: { p: Pathway | null; onSaved: (id: number) => void; readOnly: boolean }) {
  const [f, setF] = useState({ kode: p?.kode ?? "", nama: p?.nama ?? "", icd10_kode: p?.icd10_kode ?? null, los_target_hari: Number(p?.los_target_hari ?? 3) as number | "", aktif: p ? !!p.aktif : true });
  const [rows, setRows] = useState<Row[]>((p?.aktivitas ?? []).map((a) => ({ ...a, wajib: !!a.wajib, key: `a${a.id}` })));
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = usePathwayMutation(async () => {
    const head = { kode: f.kode, nama: f.nama, icd10_kode: f.icd10_kode, los_target_hari: Number(f.los_target_hari), aktif: f.aktif };
    const saved = p ? await pathwayApi.ubah(p.id, head) : await pathwayApi.buat(head);
    const akt = rows.filter((r) => r.uraian.trim()).map((r, i) => ({ id: r.id, hari_ke: Number(r.hari_ke), kategori: r.kategori, uraian: r.uraian.trim(), wajib: !!r.wajib, urutan: i }));
    return akt.length ? pathwayApi.simpanAktivitas(saved.id, akt) : saved;
  });
  const set = (key: string, patch: Partial<Row>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const tambah = (hari: number) => setRows((l) => [...l, { key: `n${Date.now()}${Math.random()}`, hari_ke: hari, kategori: "TINDAKAN", uraian: "", wajib: true, urutan: l.length }]);
  const maxHari = Math.max(Number(f.los_target_hari) || 1, ...rows.map((r) => Number(r.hari_ke)));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!/^[A-Z0-9_.-]{2,30}$/i.test(f.kode)) e.kode = "2–30 karakter: huruf, angka, _ . -";
    if (!f.nama.trim()) e.nama = "Wajib diisi";
    if (!(Number.isInteger(f.los_target_hari) && Number(f.los_target_hari) >= 1 && Number(f.los_target_hari) <= 60)) e.los_target_hari = "Bilangan bulat 1–60 hari";
    // Aktivitas kosong tidak dikirim ke server (min. 1) — tanpa cek ini aktivitas lama diam-diam tetap aktif.
    if (p?.aktivitas?.length && !rows.some((r) => r.uraian.trim())) e.aktivitas = "Minimal satu aktivitas — nonaktifkan pathway bila tidak dipakai lagi";
    if (rows.some((r) => Number(r.hari_ke) > 60)) e.aktivitas = "Hari aktivitas maksimal H60";
    setErr(e);
    if (e.aktivitas) toast.error(e.aktivitas);
    if (Object.keys(e).length) return;
    try {
      const r = await simpan.mutateAsync(undefined);
      toast.success(p && p.jumlah_pasien ? "Tersimpan — versi baru dibuat (pathway sudah dipakai pasien)" : "Clinical pathway tersimpan");
      onSaved(r.id);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <div className="space-y-6">
      <FormGrid cols={4}>
        <Field label="Kode" required error={err.kode}><Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} disabled={readOnly} invalid={!!err.kode} /></Field>
        <Field label="Nama" required error={err.nama} className="md:col-span-2"><Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} disabled={readOnly} invalid={!!err.nama} /></Field>
        <Field label="Target LOS (hari)" required error={err.los_target_hari}><AngkaInput bulat value={f.los_target_hari} onChange={(v) => setF({ ...f, los_target_hari: v })} trailing="hari" invalid={!!err.los_target_hari} disabled={readOnly} /></Field>
        <Field label="Diagnosis ICD-10" className="md:col-span-2" error={err.icd10_kode}>
          <Combobox endpoint="/lookup/icd10" minChars={2} value={f.icd10_kode} initialLabel={f.icd10_kode ? `${f.icd10_kode} ${p?.icd10_nama ?? ""}` : undefined} onChange={(v) => setF({ ...f, icd10_kode: v ? String(v) : null })} disabled={readOnly} placeholder="Pathway disarankan otomatis bila diagnosis cocok" />
        </Field>
        <div className="flex items-end pb-2"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" disabled={readOnly} /></div>
      </FormGrid>

      <div className="space-y-4">
        {Array.from({ length: maxHari }, (_, i) => i + 1).map((hari) => {
          const items = rows.filter((r) => Number(r.hari_ke) === hari);
          return (
            <section key={hari} className="rounded-xl border border-border">
              <div className="flex items-center justify-between border-b border-border bg-surface-2/60 px-4 py-2">
                <p className="text-sm font-bold">Hari ke-{hari}</p>
                {!readOnly && <Button variant="ghost" size="sm" icon={<Plus />} onClick={() => tambah(hari)}>Aktivitas</Button>}
              </div>
              <div className="space-y-2 p-3">
                {items.map((r) => (
                  <div key={r.key} className="grid gap-2 md:grid-cols-[150px_1fr_80px_90px_auto] md:items-center">
                    <Select aria-label="Kategori" value={r.kategori} onChange={(e) => set(r.key, { kategori: e.target.value as KategoriPw })} disabled={readOnly} options={KATEGORI_PW.map((k) => ({ value: k, label: labelKategori(k) }))} />
                    <Input aria-label="Uraian" value={r.uraian} onChange={(e) => set(r.key, { uraian: e.target.value })} disabled={readOnly} placeholder="mis. Periksa trombosit & hematokrit" maxLength={255} />
                    <Select aria-label="Hari" value={r.hari_ke} onChange={(e) => set(r.key, { hari_ke: Number(e.target.value) })} disabled={readOnly} options={Array.from({ length: Math.max(maxHari, 1) + 1 }, (_, j) => ({ value: j + 1, label: `H${j + 1}` }))} />
                    <Checkbox checked={!!r.wajib} onChange={(e) => set(r.key, { wajib: e.target.checked })} disabled={readOnly} label="Wajib" />
                    {!readOnly && <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus aktivitas" onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}><Trash2 /></Button>}
                  </div>
                ))}
                {!items.length && <p className="px-1 py-2 text-xs text-subtle">Belum ada aktivitas.</p>}
              </div>
            </section>
          );
        })}
      </div>
      {!readOnly && (
        <div className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-surface py-3">
          <Button icon={<Save />} loading={simpan.isPending} onClick={submit}>Simpan pathway</Button>
        </div>
      )}
    </div>
  );
}

function LaporanTab() {
  const [dari, setDari] = useState(() => toInputDate(new Date(Date.now() - 30 * 86_400_000)));
  const [sampai, setSampai] = useState(toInputDate());
  const { data, isLoading, error } = useLaporanPathway(dari, sampai);
  const total = data?.kepatuhan_total;
  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Input type="date" value={dari} onChange={(e) => setDari(e.target.value)} className="w-44" aria-label="Dari" />
          <span className="text-muted">s.d.</span>
          <Input type="date" value={sampai} onChange={(e) => setSampai(e.target.value)} className="w-44" aria-label="Sampai" />
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={!data?.items.length}
            onClick={() => eksporRingkas(`Kepatuhan_CP_${dari}_${sampai}`, "Kepatuhan Clinical Pathway", (data?.items ?? []).map((r) => ({ Kode: r.kode, Pathway: r.nama, Pasien: r.pasien, "Aktivitas YA": r.ya, "Varian": r.tidak, "Kepatuhan %": r.kepatuhan, "LOS rata-rata": r.los_rata, "Target LOS": r.los_target_hari })))}
          >
            Ekspor Excel
          </Button>
        </div>
        <div className="grid gap-4 border-b border-border p-4 sm:grid-cols-3">
          <StatCard label="Kepatuhan keseluruhan" value={total == null ? "-" : `${angka(total, 1)}%`} hint="Target INM ≥ 80%" tone={total == null ? "info" : total >= 80 ? "success" : "danger"} />
          <StatCard label="Pasien dengan pathway" value={angka((data?.items ?? []).reduce((s, r) => s + Number(r.pasien), 0))} tone="primary" />
          <StatCard label="Jumlah varian" value={angka((data?.items ?? []).reduce((s, r) => s + Number(r.tidak), 0))} tone="warning" />
        </div>
        <DataTable
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          rows={data?.items}
          rowKey={(r) => r.id}
          empty={<EmptyState title="Belum ada pasien yang mengikuti pathway pada periode ini" />}
          columns={[
            { key: "nama", header: "Pathway", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="font-mono text-xs text-muted">{r.kode}</p></div> },
            { key: "pasien", header: "Pasien", align: "right", cell: (r) => angka(r.pasien) },
            { key: "kep", header: "Kepatuhan", align: "right", cell: (r) => (r.kepatuhan == null ? "-" : <Badge tone={r.kepatuhan >= 80 ? "success" : "danger"}>{angka(r.kepatuhan, 1)}%</Badge>) },
            { key: "los", header: "LOS rata-rata", align: "right", cell: (r) => <span className={r.los_rata != null && r.los_rata > r.los_target_hari ? "font-semibold text-danger" : ""}>{r.los_rata == null ? "-" : angka(r.los_rata, 1)} / {r.los_target_hari} hr</span> },
          ]}
        />
      </Card>
      <Card>
        <h3 className="mb-3 font-bold">Varian terbanyak</h3>
        <DataTable
          rows={data?.varian}
          rowKey={(r) => `${r.uraian}|${r.varian_alasan}`}
          empty={<EmptyState title="Tidak ada varian" />}
          columns={[
            { key: "u", header: "Aktivitas", cell: (r) => r.uraian },
            { key: "a", header: "Alasan varian", cell: (r) => <span className="text-muted">{r.varian_alasan ?? "-"}</span> },
            { key: "j", header: "Jumlah", align: "right", cell: (r) => angka(r.jumlah) },
          ]}
        />
      </Card>
    </div>
  );
}
