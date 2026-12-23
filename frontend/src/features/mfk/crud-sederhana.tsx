"use client";

/**
 * CRUD MASTER SEDERHANA (paket MFK/limbah) — tabel berpaginasi + pencarian + modal tambah/ubah
 * untuk endpoint backend `createCrudRouter` (GET/POST/PATCH/DELETE). Konfigurasi kolom & isian
 * dideklarasikan pemakai; validasi wajib/angka di form, validasi lengkap tetap di server (zod).
 */
import { useState, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";

export type IsianCrud = {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "select" | "multi" | "switch" | "textarea";
  options?: { value: string; label: string }[];
  required?: boolean;
  hint?: string;
  maxLength?: number;
  /** Lebar penuh pada grid 2 kolom. */
  lebar?: boolean;
  bawaan?: unknown;
};

type Baris = Record<string, unknown> & { id: number };

/** Nilai awal form dari baris (SET MySQL "A,B" → array). */
function nilaiAwal(isian: IsianCrud[], row?: Baris) {
  const v: Record<string, unknown> = {};
  for (const f of isian) {
    const x = row?.[f.key];
    if (f.type === "multi") v[f.key] = Array.isArray(x) ? x : x ? String(x).split(",").filter(Boolean) : ((f.bawaan as string[]) ?? []);
    else if (f.type === "switch") v[f.key] = row ? Boolean(Number(x)) : ((f.bawaan as boolean) ?? true);
    else if (f.type === "date") v[f.key] = x ? String(x).slice(0, 10) : "";
    else if (f.type === "number") v[f.key] = x == null || x === "" ? (f.bawaan ?? "") : Number(x);
    else v[f.key] = x ?? f.bawaan ?? "";
  }
  return v;
}

export function CrudSederhana<T extends Baris>({
  endpoint,
  judul,
  kolom,
  isian,
  bolehUbah,
  bolehHapus = false,
  queryKey,
  catatan,
}: {
  endpoint: string;
  judul: string;
  kolom: Column<T>[];
  isian: IsianCrud[];
  bolehUbah: boolean;
  bolehHapus?: boolean;
  queryKey: string;
  catatan?: ReactNode;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<{ id: number | null; v: Record<string, unknown> } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const list = useQuery({
    // `endpoint` wajib ada di kunci: beberapa CRUD dalam satu halaman boleh berbagi `queryKey` (untuk invalidasi
    // bersama) — tanpa endpoint, cache tabel satu master terbaca oleh tabel master lain (baris salah bentuk → crash).
    queryKey: [queryKey, "crud", endpoint, q, page],
    queryFn: ({ signal }) => api.list<T>(endpoint, { q: q || undefined, page, limit: 20 }, signal),
    placeholderData: keepPreviousData,
  });
  const simpan = useMutation({
    mutationFn: ({ id, body }: { id: number | null; body: unknown }) => (id ? api.patch(`${endpoint}/${id}`, body) : api.post(endpoint, body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: [queryKey] }),
  });

  const kirim = async () => {
    if (!edit) return;
    const salah: Record<string, string> = {};
    const body: Record<string, unknown> = {};
    for (const f of isian) {
      const x = edit.v[f.key];
      const kosong = x === "" || x == null || (Array.isArray(x) && !x.length);
      if (f.required && kosong) salah[f.key] = "Wajib diisi";
      if (f.type === "number" && !kosong && !Number.isFinite(Number(x))) salah[f.key] = "Harus angka";
      body[f.key] = kosong && f.type !== "multi" && f.type !== "switch" ? null : x;
    }
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await simpan.mutateAsync({ id: edit.id, body });
      toast.success("Tersimpan");
      setEdit(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const hapus = async (row: T) => {
    if (!(await confirm({ title: `Hapus data ini?`, description: "Data yang sudah dipakai transaksi tidak dapat dihapus — nonaktifkan saja.", tone: "danger" }))) return;
    try {
      await api.delete(`${endpoint}/${row.id}`);
      toast.success("Dihapus");
      qc.invalidateQueries({ queryKey: [queryKey] });
    } catch (e) {
      toastGagal(e);
    }
  };

  const kolomAksi: Column<T>[] = bolehUbah
    ? [
        {
          key: "_aksi",
          header: "",
          align: "right",
          cell: (r) => (
            <div className="flex justify-end gap-1">
              <Button size="icon" variant="ghost" aria-label="Ubah" onClick={() => { setErr({}); setEdit({ id: r.id, v: nilaiAwal(isian, r) }); }}>
                <Pencil />
              </Button>
              {bolehHapus && (
                <Button size="icon" variant="ghost" aria-label="Hapus" onClick={() => hapus(r)}>
                  <Trash2 />
                </Button>
              )}
            </div>
          ),
        },
      ]
    : [];

  const set = (k: string, x: unknown) => edit && setEdit({ ...edit, v: { ...edit.v, [k]: x } });

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <h3 className="font-semibold">{judul}</h3>
        <SearchInput value={q} onChange={(x) => { setQ(x); setPage(1); }} placeholder="Cari…" className="w-full sm:w-56" shortcut={false} />
        {bolehUbah && (
          <Button className="ml-auto" icon={<Plus />} onClick={() => { setErr({}); setEdit({ id: null, v: nilaiAwal(isian) }); }}>
            Tambah
          </Button>
        )}
      </div>
      {catatan && <div className="border-b border-border px-4 py-2 text-xs text-muted">{catatan}</div>}
      <DataTable columns={[...kolom, ...kolomAksi]} rows={list.data?.data} rowKey={(r) => r.id} loading={list.isLoading} error={list.error ? errorMessage(list.error) : null} onRetry={() => list.refetch()} />
      <Pagination meta={list.data?.meta as ApiMeta | undefined} onPageChange={setPage} className="p-4" />
      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        size="lg"
        title={`${edit?.id ? "Ubah" : "Tambah"} ${judul.toLowerCase()}`}
        onSubmit={kirim}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Batal
            </Button>
            <Button type="submit" loading={simpan.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {edit && (
          <FormGrid cols={2}>
            {isian.map((f) => (
              <Field key={f.key} label={f.type === "switch" ? undefined : f.label} required={f.required} error={err[f.key]} hint={f.hint} className={f.lebar || f.type === "multi" || f.type === "textarea" ? "sm:col-span-2" : undefined}>
                {f.type === "select" ? (
                  <Select value={String(edit.v[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} placeholder={f.required ? undefined : "—"} options={f.options} />
                ) : f.type === "multi" ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {f.options?.map((o) => {
                      const arr = (edit.v[f.key] as string[]) ?? [];
                      return <Checkbox key={o.value} label={o.label} checked={arr.includes(o.value)} onChange={(e) => set(f.key, e.target.checked ? [...arr, o.value] : arr.filter((x) => x !== o.value))} />;
                    })}
                  </div>
                ) : f.type === "switch" ? (
                  <Switch checked={Boolean(edit.v[f.key])} onChange={(x) => set(f.key, x)} label={f.label} />
                ) : f.type === "number" ? (
                  <AngkaInput value={edit.v[f.key] as number | ""} onChange={(x) => set(f.key, x)} invalid={Boolean(err[f.key])} />
                ) : f.type === "textarea" ? (
                  <Textarea value={String(edit.v[f.key] ?? "")} rows={3} maxLength={f.maxLength ?? 5000} onChange={(e) => set(f.key, e.target.value)} />
                ) : (
                  <Input type={f.type === "date" ? "date" : "text"} value={String(edit.v[f.key] ?? "")} maxLength={f.maxLength ?? 255} onChange={(e) => set(f.key, e.target.value)} />
                )}
              </Field>
            ))}
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}
