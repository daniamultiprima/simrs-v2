"use client";

/**
 * UNIT HEMODIALISA — empat tab:
 *   Sesi   : papan sesi per tanggal & shift (generate dari jadwal rutin, sesi tambahan)
 *   Jadwal : jadwal rutin mingguan per mesin × hari × shift
 *   Mesin  : master mesin HD & statusnya
 *   Rekap  : jumlah sesi, komplikasi, utilisasi mesin per periode (Excel)
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, CalendarDays, Download, HardDrive, Pencil, Plus, RefreshCw, Trash2, Wand2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { SesiDrawer } from "./sesi-drawer";
import { HARI, LABEL_SHIFT, SHIFTS, STATUS_MESIN, STATUS_SESI, useHdAction, useJadwal, useMesinList, useSesiList, type Jadwal, type Mesin, type RekapHD, type Shift, type StatusMesin } from "./api";

// =============================================================================
// SESI
// =============================================================================
function SesiTab({ boleh }: { boleh: boolean }) {
  const [f, setF] = useUrlState({ tanggal: toInputDate(), shift: "", status: "", q: "" });
  const { data = [], isLoading, error, refetch } = useSesiList(f);
  const action = useHdAction();
  const [sesiId, setSesiId] = useState<number | null>(null);
  const [baru, setBaru] = useState(false);
  const [form, setForm] = useState<{ pasien_id: number | null; shift: Shift; mesin_id: number | null }>({ pasien_id: null, shift: "PAGI", mesin_id: null });

  const generate = async () => {
    try {
      const r = (await action.mutateAsync({ path: "/hemodialisa/sesi/generate", body: { tanggal: f.tanggal } })) as { dibuat: number; dilewati: number; gagal: { pesan: string }[] };
      toast.success(`${r.dibuat} sesi dibuat dari jadwal · ${r.dilewati} sudah ada`);
      if (r.gagal.length) toast.error(`${r.gagal.length} gagal: ${r.gagal.map((g) => g.pesan).join("; ")}`, { duration: 10000 });
    } catch (e) {
      toastGagal(e);
    }
  };
  const buat = async () => {
    if (!form.pasien_id) return toast.error("Pilih pasien");
    try {
      const r = (await action.mutateAsync({ path: "/hemodialisa/sesi", body: { pasien_id: form.pasien_id, tanggal: f.tanggal, shift: form.shift, mesin_id: form.mesin_id } })) as { id: number };
      toast.success("Sesi dibuat");
      setBaru(false);
      setForm({ pasien_id: null, shift: "PAGI", mesin_id: null });
      setSesiId(r.id);
    } catch (e) {
      toastGagal(e);
    }
  };

  const perShift = useMemo(() => SHIFTS.map((sh) => ({ shift: sh, rows: data.filter((d) => d.shift === sh) })).filter((g) => g.rows.length || !f.shift || f.shift === g.shift), [data, f.shift]);
  const hitung = (st: string) => data.filter((d) => d.status === st).length;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Tanggal" className="w-44">
            <Input type="date" value={f.tanggal} onChange={(e) => setF({ tanggal: e.target.value })} />
          </Field>
          <Field label="Shift" className="w-36">
            <Select value={f.shift} onChange={(e) => setF({ shift: e.target.value })} placeholder="Semua" options={SHIFTS.map((s) => ({ value: s, label: LABEL_SHIFT[s] }))} />
          </Field>
          <Field label="Status" className="w-44">
            <Select value={f.status} onChange={(e) => setF({ status: e.target.value })} placeholder="Semua" options={Object.entries(STATUS_SESI).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Cari nama / No. RM" className="w-full sm:w-64" />
          {boleh && (
            <div className="ml-auto flex gap-2">
              <Button variant="outline" icon={<Wand2 />} loading={action.isPending} onClick={generate}>
                Buat dari Jadwal
              </Button>
              <Button icon={<Plus />} onClick={() => setBaru(true)}>
                Sesi Tambahan
              </Button>
            </div>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          {Object.entries(STATUS_SESI).map(([k, v]) => (
            <Badge key={k} tone={v.tone}>
              {v.label}: {hitung(k)}
            </Badge>
          ))}
        </div>
      </Card>

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : !data.length ? (
        <Card>
          <EmptyState icon={<Activity />} title={`Belum ada sesi HD pada ${tanggal(f.tanggal)}`} description={boleh ? "Klik “Buat dari Jadwal” untuk membuat sesi pasien rutin hari ini." : undefined} />
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {perShift.map((g) => (
            <Card key={g.shift}>
              <CardHeader title={`Shift ${LABEL_SHIFT[g.shift]}`} description={`${g.rows.length} pasien`} />
              {!g.rows.length ? (
                <p className="py-4 text-center text-sm text-muted">Tidak ada sesi</p>
              ) : (
                <ul className="divide-y divide-border">
                  {g.rows.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => setSesiId(r.id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none">
                        <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl text-xs font-bold", r.mesin_kode ? "bg-primary-soft text-primary-700 dark:text-primary-300" : "bg-surface-3 text-subtle")}>{r.mesin_kode ?? "—"}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{r.pasien_nama}</span>
                          <span className="block text-xs text-muted">
                            RM {r.no_rm} · {r.penjamin_nama}
                            {r.td_pre && ` · TD ${r.td_pre}`}
                          </span>
                        </span>
                        {r.alergi && <Badge tone="danger">Alergi</Badge>}
                        <StatusBadge status={r.status} map={STATUS_SESI} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={baru}
        onOpenChange={setBaru}
        title="Sesi HD Tambahan"
        description={`Tanggal ${tanggal(f.tanggal)} — kunjungan HD dibuat otomatis.`}
        onSubmit={buat}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBaru(false)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Buat Sesi
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Pasien" required>
            <Combobox<number> endpoint="/pasien/options" minChars={2} value={form.pasien_id} onChange={(v) => setForm({ ...form, pasien_id: v })} placeholder="Cari nama / No. RM" />
          </Field>
          <FormGrid cols={2}>
            <Field label="Shift" required>
              <Select value={form.shift} onChange={(e) => setForm({ ...form, shift: e.target.value as Shift })} options={SHIFTS.map((s) => ({ value: s, label: LABEL_SHIFT[s] }))} />
            </Field>
            <Field label="Mesin" hint="Bisa dipilih nanti">
              <Combobox<number> endpoint="/hemodialisa/mesin/options" value={form.mesin_id} onChange={(v) => setForm({ ...form, mesin_id: v })} placeholder="Pilih mesin" />
            </Field>
          </FormGrid>
        </div>
      </Modal>
      <SesiDrawer sesiId={sesiId} onOpenChange={(o) => !o && setSesiId(null)} />
    </div>
  );
}

// =============================================================================
// JADWAL RUTIN
// =============================================================================
function JadwalTab({ boleh }: { boleh: boolean }) {
  const { data = [], isLoading, error, refetch } = useJadwal();
  const mesin = useMesinList({ aktif: "true" });
  const action = useHdAction();
  const confirm = useConfirm();
  const [shift, setShift] = useState<Shift>("PAGI");
  const [slot, setSlot] = useState<{ id?: number; hari: number; mesin_id: number; pasien_id: number | null; pasien_label?: string; catatan: string } | null>(null);

  const cari = (hari: number, mesinId: number) => data.find((j) => j.hari === hari && j.mesin_id === mesinId && j.shift === shift);
  const simpan = async () => {
    if (!slot?.pasien_id) return toast.error("Pilih pasien");
    try {
      const body = { pasien_id: slot.pasien_id, mesin_id: slot.mesin_id, hari: slot.hari, shift, catatan: slot.catatan || null };
      await action.mutateAsync(slot.id ? { method: "patch", path: `/hemodialisa/jadwal/${slot.id}`, body } : { path: "/hemodialisa/jadwal", body });
      toast.success("Jadwal tersimpan");
      setSlot(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const hapus = async (j: Jadwal) => {
    if (!(await confirm({ title: `Hapus jadwal ${j.pasien_nama}?`, description: `${HARI[j.hari]} · ${LABEL_SHIFT[j.shift]} · ${j.mesin_kode}`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await action.mutateAsync({ method: "delete", path: `/hemodialisa/jadwal/${j.id}` });
      toast.success("Jadwal dihapus");
      setSlot(null);
    } catch (e) {
      toastGagal(e);
    }
  };

  const mesinRows = mesin.data?.data ?? [];
  return (
    <Card>
      <CardHeader
        title="Jadwal Rutin Mingguan"
        description="Klik sel untuk mengisi / mengubah. Satu mesin per shift hanya untuk satu pasien."
        actions={<Tabs variant="pill" value={shift} onValueChange={(v) => setShift(v as Shift)} items={SHIFTS.map((s) => ({ value: s, label: LABEL_SHIFT[s] }))} />}
      />
      {isLoading || mesin.isLoading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : !mesinRows.length ? (
        <EmptyState icon={<HardDrive />} title="Belum ada mesin HD aktif" description="Tambahkan mesin di tab Mesin." />
      ) : (
        <div className="scrollbar-thin overflow-x-auto">
          <table className="w-full min-w-190 border-separate border-spacing-1 text-sm">
            <thead>
              <tr>
                <th className="w-28 text-left text-xs font-semibold text-muted">Mesin</th>
                {HARI.slice(1).map((h) => (
                  <th key={h} className="text-center text-xs font-semibold text-muted">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {mesinRows.map((m) => (
                <tr key={m.id}>
                  <td className="py-1 text-xs">
                    <b>{m.kode}</b>
                    {m.khusus && <span className="block text-warning">{m.khusus}</span>}
                  </td>
                  {[1, 2, 3, 4, 5, 6, 7].map((h) => {
                    const j = cari(h, m.id);
                    return (
                      <td key={h}>
                        <button
                          type="button"
                          disabled={!boleh}
                          onClick={() => setSlot(j ? { id: j.id, hari: h, mesin_id: m.id, pasien_id: j.pasien_id, pasien_label: `${j.no_rm} — ${j.pasien_nama}`, catatan: j.catatan ?? "" } : { hari: h, mesin_id: m.id, pasien_id: null, catatan: "" })}
                          className={cn(
                            "h-14 w-full rounded-lg border px-2 text-left text-xs transition-colors disabled:cursor-default",
                            j ? "border-primary-600/30 bg-primary-soft hover:border-primary-600" : "border-dashed border-border-strong text-subtle hover:bg-surface-2",
                          )}
                        >
                          {j ? (
                            <>
                              <span className="block truncate font-semibold text-fg">{j.pasien_nama}</span>
                              <span className="text-muted">{j.no_rm}</span>
                            </>
                          ) : (
                            boleh && <Plus className="mx-auto size-4" />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal
        open={slot !== null}
        onOpenChange={(o) => !o && setSlot(null)}
        title={slot?.id ? "Ubah Jadwal" : "Tambah Jadwal"}
        description={slot ? `${HARI[slot.hari]} · Shift ${LABEL_SHIFT[shift]} · ${mesinRows.find((m) => m.id === slot.mesin_id)?.kode ?? ""}` : undefined}
        onSubmit={simpan}
        footer={
          <div className="flex w-full justify-between gap-2">
            <div>
              {slot?.id && (
                <Button variant="danger-ghost" icon={<Trash2 />} onClick={() => hapus(data.find((j) => j.id === slot.id)!)}>
                  Hapus
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setSlot(null)}>
                Batal
              </Button>
              <Button type="submit" loading={action.isPending}>
                Simpan
              </Button>
            </div>
          </div>
        }
      >
        {slot && (
          <div className="space-y-4">
            <Field label="Pasien" required>
              <Combobox<number> endpoint="/pasien/options" minChars={2} value={slot.pasien_id} initialLabel={slot.pasien_label} onChange={(v) => setSlot({ ...slot, pasien_id: v })} placeholder="Cari nama / No. RM" />
            </Field>
            <Field label="Catatan">
              <Input value={slot.catatan} onChange={(e) => setSlot({ ...slot, catatan: e.target.value })} maxLength={255} placeholder="mis. HBsAg (+), akses CDL" />
            </Field>
          </div>
        )}
      </Modal>
    </Card>
  );
}

// =============================================================================
// MESIN
// =============================================================================
type MesinForm = { id?: number; unit_id: number | null; kode: string; nama: string; merk: string; no_seri: string; status: StatusMesin; khusus: string; aktif: boolean };
const MESIN_KOSONG: MesinForm = { unit_id: null, kode: "", nama: "", merk: "", no_seri: "", status: "SIAP", khusus: "", aktif: true };

function MesinTab({ boleh }: { boleh: boolean }) {
  const [q, setQ] = useState("");
  const { data, isLoading, error, refetch } = useMesinList({ q });
  const action = useHdAction();
  const confirm = useConfirm();
  const [form, setForm] = useState<MesinForm | null>(null);
  const units = useQuery({ queryKey: ["unit-options", "HD"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: "HD" }), staleTime: 10 * 60_000 });

  const simpan = async () => {
    if (!form) return;
    if (!form.unit_id || !form.kode.trim() || !form.nama.trim()) return toast.error("Unit, kode & nama wajib diisi");
    const body = { unit_id: form.unit_id, kode: form.kode.trim(), nama: form.nama.trim(), merk: form.merk || null, no_seri: form.no_seri || null, status: form.status, khusus: form.khusus || null, aktif: form.aktif };
    try {
      await action.mutateAsync(form.id ? { method: "patch", path: `/hemodialisa/mesin/${form.id}`, body } : { path: "/hemodialisa/mesin", body });
      toast.success("Mesin tersimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const hapus = async (m: Mesin) => {
    if (!(await confirm({ title: `Hapus mesin ${m.kode}?`, description: "Mesin yang pernah dipakai sebaiknya dinonaktifkan saja.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await action.mutateAsync({ method: "delete", path: `/hemodialisa/mesin/${m.id}` });
      toast.success("Mesin dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<Mesin>[] = [
    { key: "kode", header: "Kode", className: "w-28", cell: (r) => <b>{r.kode}</b> },
    { key: "nama", header: "Nama / merk", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{[r.merk, r.no_seri && `SN ${r.no_seri}`].filter(Boolean).join(" · ")}</p></div> },
    { key: "unit", header: "Unit", cell: (r) => r.unit_nama, hideOnMobile: true },
    { key: "khusus", header: "Khusus", cell: (r) => (r.khusus ? <Badge tone="warning">{r.khusus}</Badge> : <span className="text-subtle">—</span>) },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_MESIN} /> },
    { key: "aktif", header: "Aktif", cell: (r) => (r.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge>Nonaktif</Badge>) },
    ...(boleh
      ? [
          {
            key: "aksi",
            header: "",
            className: "w-24",
            cell: (r: Mesin) => (
              <div className="flex justify-end gap-1">
                <Button size="icon" variant="ghost" aria-label={`Ubah ${r.kode}`} onClick={() => setForm({ id: r.id, unit_id: r.unit_id, kode: r.kode, nama: r.nama, merk: r.merk ?? "", no_seri: r.no_seri ?? "", status: r.status, khusus: r.khusus ?? "", aktif: Boolean(r.aktif) })}>
                  <Pencil />
                </Button>
                <Button size="icon" variant="danger-ghost" aria-label={`Hapus ${r.kode}`} onClick={() => hapus(r)}>
                  <Trash2 />
                </Button>
              </div>
            ),
          } satisfies Column<Mesin>,
        ]
      : []),
  ];

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={q} onChange={setQ} placeholder="Cari kode / nama / merk" className="w-full sm:w-72" shortcut={false} />
        {boleh && (
          <Button className="ml-auto" icon={<Plus />} onClick={() => setForm({ ...MESIN_KOSONG, unit_id: units.data?.[0]?.value ?? null })}>
            Mesin Baru
          </Button>
        )}
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<HardDrive />} title="Belum ada mesin HD" />} />
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? `Ubah Mesin ${form.kode}` : "Mesin Baru"}
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {form && (
          <FormGrid cols={2}>
            <Field label="Unit HD" required>
              <Select value={form.unit_id ?? ""} onChange={(e) => setForm({ ...form, unit_id: e.target.value ? Number(e.target.value) : null })} options={units.data ?? []} placeholder="— Pilih —" />
            </Field>
            <Field label="Kode" required>
              <Input value={form.kode} onChange={(e) => setForm({ ...form, kode: e.target.value.toUpperCase() })} maxLength={20} placeholder="HD-04" />
            </Field>
            <Field label="Nama" required>
              <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} maxLength={80} />
            </Field>
            <Field label="Merk">
              <Input value={form.merk} onChange={(e) => setForm({ ...form, merk: e.target.value })} maxLength={80} />
            </Field>
            <Field label="No. seri">
              <Input value={form.no_seri} onChange={(e) => setForm({ ...form, no_seri: e.target.value })} maxLength={60} />
            </Field>
            <Field label="Khusus" hint="mis. Hepatitis B / C">
              <Input value={form.khusus} onChange={(e) => setForm({ ...form, khusus: e.target.value })} maxLength={40} />
            </Field>
            <Field label="Status">
              <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as StatusMesin })} options={Object.entries(STATUS_MESIN).map(([value, v]) => ({ value, label: v.label }))} />
            </Field>
            <Field label="Aktif">
              <div className="flex h-10 items-center">
                <Switch checked={form.aktif} onChange={(v) => setForm({ ...form, aktif: v })} label={form.aktif ? "Aktif" : "Nonaktif"} />
              </div>
            </Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}

// =============================================================================
// REKAP
// =============================================================================
function RekapTab() {
  const d = new Date();
  const [dari, setDari] = useState(toInputDate(new Date(d.getFullYear(), d.getMonth(), 1)));
  const [sampai, setSampai] = useState(toInputDate(d));
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["hd", "rekap", dari, sampai], queryFn: () => api.get<RekapHD>("/hemodialisa/rekap", { dari, sampai }), enabled: Boolean(dari && sampai && sampai >= dari) });

  const unduh = () =>
    data &&
    exportExcel({
      filename: `rekap-hd-${dari}-${sampai}`,
      sheets: [
        {
          name: "Ringkasan",
          title: "REKAP HEMODIALISA",
          subtitle: `Periode ${tanggal(dari)} – ${tanggal(sampai)}`,
          columns: [{ header: "Indikator", key: "k", width: 32 }, { header: "Nilai", key: "v", width: 14, format: "number" }],
          rows: [
            { k: "Total sesi", v: Number(data.sesi) },
            { k: "Sesi selesai", v: Number(data.selesai ?? 0) },
            { k: "Sesi batal", v: Number(data.batal ?? 0) },
            { k: "Sesi dengan komplikasi", v: Number(data.dengan_komplikasi ?? 0) },
            { k: "Jumlah pasien", v: Number(data.pasien) },
            { k: "Rata-rata UF tercapai (mL)", v: Number(data.rata_uf ?? 0) },
          ],
        },
        { name: "Per Mesin", title: "UTILISASI MESIN (SESI SELESAI)", columns: [{ header: "Kode", key: "kode", width: 12 }, { header: "Nama", key: "nama", width: 30 }, { header: "Sesi", key: "sesi", width: 10, format: "number" }], rows: data.per_mesin },
      ],
    }).catch((e) => toastGagal(e));

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-44">
            <Input type="date" value={dari} max={sampai} onChange={(e) => setDari(e.target.value)} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={sampai} min={dari} onChange={(e) => setSampai(e.target.value)} />
          </Field>
          <Button variant="ghost" size="icon" aria-label="Muat ulang" onClick={() => refetch()} loading={isFetching}>
            <RefreshCw />
          </Button>
          <Button className="ml-auto" variant="outline" icon={<Download />} disabled={!data} onClick={unduh}>
            Unduh Excel
          </Button>
        </div>
      </Card>
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : (
        data && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Total sesi" value={angka(data.sesi)} hint={`${angka(data.selesai)} selesai · ${angka(data.batal)} batal`} icon={<Activity />} />
              <StatCard label="Pasien" value={angka(data.pasien)} icon={<CalendarDays />} tone="info" />
              <StatCard label="Dengan komplikasi" value={angka(data.dengan_komplikasi)} icon={<Activity />} tone="warning" />
              <StatCard label="Rata-rata UF" value={data.rata_uf != null ? `${angka(data.rata_uf)} mL` : "-"} icon={<Activity />} tone="success" />
            </div>
            <Card>
              <CardHeader title="Utilisasi mesin" description="Jumlah sesi selesai per mesin" />
              <div className="space-y-2">
                {data.per_mesin.map((m) => {
                  const max = Math.max(1, ...data.per_mesin.map((x) => x.sesi));
                  return (
                    <div key={m.kode} className="flex items-center gap-3 text-sm">
                      <span className="w-20 font-semibold">{m.kode}</span>
                      <div className="h-3 flex-1 overflow-hidden rounded-full bg-surface-3">
                        <div className="h-full rounded-full bg-primary-600" style={{ width: `${(m.sesi / max) * 100}%` }} />
                      </div>
                      <span className="tabular w-12 text-right">{m.sesi}</span>
                    </div>
                  );
                })}
              </div>
            </Card>
          </>
        )
      )}
    </div>
  );
}

export function HemodialisaPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "sesi" });
  return (
    <div className="space-y-6">
      <PageHeader title="Hemodialisis" description="Jadwal rutin, sesi pre / intra / post HD, observasi per jam, dan penagihan otomatis." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "sesi", label: "Sesi", icon: <Activity /> },
          { value: "jadwal", label: "Jadwal Rutin", icon: <CalendarDays /> },
          { value: "mesin", label: "Mesin", icon: <HardDrive /> },
          { value: "rekap", label: "Rekap", icon: <Download /> },
        ]}
      >
        <TabPanel value="sesi" className="pt-5">
          <SesiTab boleh={can("hd.layani")} />
        </TabPanel>
        <TabPanel value="jadwal" className="pt-5">
          <JadwalTab boleh={can("hd.kelola", "hd.layani")} />
        </TabPanel>
        <TabPanel value="mesin" className="pt-5">
          <MesinTab boleh={can("hd.kelola")} />
        </TabPanel>
        <TabPanel value="rekap" className="pt-5">
          <RekapTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
