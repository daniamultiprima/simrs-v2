"use client";

/**
 * PEMETAAN KODE SATUSEHAT:
 *  - Lokasi     : unit & kamar RS → resource Location (dibuat otomatis atau isi ID manual)
 *  - Obat (KFA) : Kamus Farmasi & Alat Kesehatan — wajib untuk Medication
 *  - Alkes/BMHP (KFA ALKES) : kode KFA alat kesehatan & BMHP (pencarian product_type=alkes)
 *  - Lab/Layanan (LOINC) : kode pemeriksaan untuk Observation / ServiceRequest / DiagnosticReport
 */
import { useState } from "react";
import { toast } from "sonner";
import { Check, MapPin, Plus, Save, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useUrlState } from "@/hooks/use-url-state";
import { Card } from "@/components/ui/card";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { useLocations, useMapping, useSsMutation, useSsStatus, type LocationRow, type MappingJenis, type MappingRow } from "./api";

function LokasiTable({ rows, kind }: { rows: LocationRow[]; kind: "unit" | "kamar" }) {
  const [manual, setManual] = useState<Record<number, string>>({});
  const confirm = useConfirm();
  const simpan = useSsMutation((body: Record<string, unknown>) => api.put("/satusehat/location", body));
  const hapus = useSsMutation((id: number) => api.delete(`/satusehat/location/${id}`));

  // Baris yang sedang diproses (tombol baris lain tidak ikut berputar, klik ganda dicegah).
  const sibuk = simpan.isPending || hapus.isPending;
  const barisSibuk = (id: number) => (simpan.isPending && simpan.variables?.[kind === "unit" ? "unit_id" : "kamar_id"] === id) || (hapus.isPending && hapus.variables === id);

  const run = async (row: LocationRow, locationId?: string) => {
    if (sibuk) return;
    try {
      await simpan.mutateAsync({ [kind === "unit" ? "unit_id" : "kamar_id"]: row.id, location_id: locationId || undefined });
      toast.success(locationId ? "ID Location disimpan" : "Location dibuat di SATUSEHAT");
      setManual((m) => ({ ...m, [row.id]: "" }));
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<LocationRow>[] = [
    { key: "nama", header: kind === "unit" ? "Unit" : "Kamar", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode}{r.jenis ? ` · ${r.jenis}` : r.unit_nama ? ` · ${r.unit_nama}` : ""}</p></div>) },
    { key: "location", header: "Location ID", cell: (r) => (r.location_id ? <code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">{r.location_id}</code> : <Badge tone="warning">Belum dipetakan</Badge>) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-2">
          <Input
            value={manual[r.id] ?? ""}
            onChange={(e) => setManual((m) => ({ ...m, [r.id]: e.target.value }))}
            placeholder="ID manual (opsional)"
            className="h-8 w-48 text-xs"
          />
          {manual[r.id] ? (
            <Button size="xs" variant="outline" icon={<Save />} loading={barisSibuk(r.id)} disabled={sibuk} onClick={() => run(r, manual[r.id])}>
              Simpan
            </Button>
          ) : (
            !r.location_id && (
              <Button size="xs" icon={<Plus />} loading={barisSibuk(r.id)} disabled={sibuk} onClick={() => run(r)}>
                Buat di SATUSEHAT
              </Button>
            )
          )}
          {r.mapping_id && (
            <Button
              size="icon-sm"
              variant="danger-ghost"
              aria-label="Hapus pemetaan"
              disabled={sibuk}
              onClick={async () => {
                if (!(await confirm({ title: "Hapus pemetaan Location?", description: "Location di SATUSEHAT tidak dihapus; hanya hubungannya di SIMRS.", tone: "danger" }))) return;
                try {
                  await hapus.mutateAsync(r.mapping_id!);
                  toast.success("Pemetaan Location dihapus");
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      ),
    },
  ];
  return <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} />;
}

function LokasiTab() {
  const { data, isLoading, error, refetch } = useLocations();
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  return (
    <div className="space-y-5">
      <Card padded={false}>
        <p className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm font-bold">
          <MapPin className="size-4" /> Unit layanan
        </p>
        <LokasiTable rows={data.units} kind="unit" />
      </Card>
      <Card padded={false}>
        <p className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm font-bold">
          <MapPin className="size-4" /> Kamar rawat inap
        </p>
        <LokasiTable rows={data.kamar} kind="kamar" />
      </Card>
    </div>
  );
}

const MAP_CFG: Record<MappingJenis, { label: string; placeholder: string; hint: string }> = {
  barang: { label: "Kode KFA", placeholder: "mis. 93001019", hint: "Cari langsung ke KFA (tampil bila integrasi SATUSEHAT aktif) atau ketik kode manual." },
  "barang-alkes": { label: "Kode KFA Alkes", placeholder: "kode KFA alkes", hint: "Alat kesehatan & BMHP — pencarian KFA kategori alkes (rilis SATUSEHAT 7.16) atau ketik kode manual." },
  "lab-parameter": { label: "Kode LOINC", placeholder: "mis. 718-7", hint: "Kode LOINC per parameter hasil (Hemoglobin = 718-7)." },
  layanan: { label: "Kode LOINC", placeholder: "mis. 58410-2", hint: "Kode LOINC panel/pemeriksaan (Darah lengkap = 58410-2; Foto thorax = 36643-5)." },
};

function KodeTab({ jenis }: { jenis: MappingJenis }) {
  const [s, set] = useUrlState({ mq: "", mbelum: "1", mpage: "1" });
  const { data, isLoading, error, refetch } = useMapping(jenis, { q: s.mq || undefined, belum: s.mbelum === "1", page: Number(s.mpage) });
  const [edit, setEdit] = useState<Record<number, string>>({});
  const simpan = useSsMutation(({ id, kode }: { id: number; kode: string | null }) => api.put(`/satusehat/mapping/${jenis}/${id}`, { kode }));
  // Pencarian KFA memanggil API SATUSEHAT — hanya ditampilkan bila integrasi aktif.
  const ssAktif = useSsStatus().data?.aktif ?? false;
  const cfg = MAP_CFG[jenis];

  const save = async (r: MappingRow, kode: string | null) => {
    if (simpan.isPending) return;
    try {
      await simpan.mutateAsync({ id: r.id, kode });
      toast.success(`${cfg.label} ${r.nama} disimpan`);
      setEdit((e) => ({ ...e, [r.id]: "" }));
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<MappingRow>[] = [
    { key: "nama", header: "Nama", cell: (r) => (<div><p className="font-semibold">{r.nama}{r.kekuatan ? ` ${r.kekuatan}` : ""}</p><p className="text-xs text-muted">{r.kode}{r.induk ? ` · ${r.induk}` : ""}{r.satuan ? ` · ${r.satuan}` : ""}</p></div>) },
    { key: "kode_map", header: cfg.label, cell: (r) => (r.kode_map ? <Badge tone="success">{r.kode_map}</Badge> : <Badge tone="warning">Belum</Badge>) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-2">
          {(jenis === "barang" || jenis === "barang-alkes") && ssAktif ? (
            <div className="w-72">
              <Combobox
                endpoint="/satusehat/kfa"
                params={{ jenis: jenis === "barang" ? "farmasi" : "alkes" }}
                minChars={3}
                value={edit[r.id] || null}
                onChange={(v) => v && save(r, String(v))}
                placeholder="Cari di KFA..."
              />
            </div>
          ) : null}
          <Input value={edit[r.id] ?? ""} onChange={(e) => setEdit((x) => ({ ...x, [r.id]: e.target.value.trim() }))} placeholder={cfg.placeholder} className="h-8 w-32 text-xs" />
          <Button size="icon-sm" variant="outline" aria-label="Simpan" disabled={!edit[r.id] || simpan.isPending} onClick={() => save(r, edit[r.id])}>
            <Check />
          </Button>
          {r.kode_map && (
            <Button size="icon-sm" variant="danger-ghost" aria-label="Kosongkan" disabled={simpan.isPending} onClick={() => save(r, null)}>
              <Trash2 />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-4 border-b border-border p-4">
        <SearchInput value={s.mq} onChange={(mq) => set({ mq, mpage: "1" })} placeholder="Cari nama / kode" shortcut={false} />
        <Checkbox label="Hanya yang belum dipetakan" checked={s.mbelum === "1"} onChange={(e) => set({ mbelum: e.target.checked ? "1" : "0", mpage: "1" })} />
        <p className="text-xs text-muted">{cfg.hint}</p>
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} />
      <Pagination meta={data?.meta} onPageChange={(p) => set({ mpage: String(p) })} className="border-t border-border" />
    </Card>
  );
}

export function MappingPanel() {
  // mpage ikut direset saat pindah sub-tab (state paginasi KodeTab dipakai bersama ketiga jenis).
  const [s, set] = useUrlState({ map: "lokasi", mpage: "1" });
  return (
    <Tabs
      variant="pill"
      value={s.map}
      onValueChange={(map) => set({ map, mpage: "1" })}
      items={[
        { value: "lokasi", label: "Lokasi" },
        { value: "barang", label: "Obat (KFA)" },
        { value: "barang-alkes", label: "Alkes & BMHP (KFA)" },
        { value: "lab-parameter", label: "Parameter Lab (LOINC)" },
        { value: "layanan", label: "Layanan Lab/Radiologi (LOINC)" },
      ]}
    >
      <TabPanel value="lokasi">
        <LokasiTab />
      </TabPanel>
      <TabPanel value="barang">
        <KodeTab jenis="barang" />
      </TabPanel>
      <TabPanel value="barang-alkes">
        <KodeTab jenis="barang-alkes" />
      </TabPanel>
      <TabPanel value="lab-parameter">
        <KodeTab jenis="lab-parameter" />
      </TabPanel>
      <TabPanel value="layanan">
        <KodeTab jenis="layanan" />
      </TabPanel>
    </Tabs>
  );
}
