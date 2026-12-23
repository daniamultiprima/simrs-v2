"use client";

/**
 * MASTER SDM — jabatan, grade gaji, shift, hari libur nasional, jenis cuti.
 * Satu komponen generik yang dibangkitkan dari definisi kolom di bawah.
 */
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { rupiah, tanggal } from "@/lib/format";
import { ApiError } from "@/lib/api";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { useSdmList, useSdmMutation } from "./api";

type Def = {
  key: string;
  label: string;
  idKey?: string;
  fields: { key: string; label: string; type?: "text" | "money" | "time" | "date" | "bool" | "number" | "color" | "select"; options?: { value: string; label: string }[]; hint?: string }[];
  tampil: (r: Row) => { label: string; value: React.ReactNode }[];
};
type Row = Record<string, unknown>;

const yn = (v: unknown) => (v ? <Badge tone="success">Ya</Badge> : <Badge>Tidak</Badge>);

const DEFS: Def[] = [
  {
    key: "jabatan",
    label: "Jabatan",
    fields: [{ key: "kode", label: "Kode" }, { key: "nama", label: "Nama" }, { key: "jenis", label: "Jenis", type: "select", options: ["STRUKTURAL", "FUNGSIONAL", "PELAKSANA"].map((v) => ({ value: v, label: v })) }, { key: "aktif", label: "Aktif", type: "bool" }],
    tampil: (r) => [{ label: "Kode", value: <b>{String(r.kode)}</b> }, { label: "Nama", value: String(r.nama) }, { label: "Jenis", value: String(r.jenis) }, { label: "Aktif", value: yn(r.aktif) }],
  },
  {
    key: "grade",
    label: "Grade gaji",
    fields: [{ key: "kode", label: "Kode" }, { key: "nama", label: "Nama" }, { key: "gaji_pokok_min", label: "Gaji pokok min", type: "money" }, { key: "gaji_pokok_max", label: "Gaji pokok maks", type: "money" }, { key: "aktif", label: "Aktif", type: "bool" }],
    tampil: (r) => [{ label: "Kode", value: <b>{String(r.kode)}</b> }, { label: "Nama", value: String(r.nama) }, { label: "Rentang gaji pokok", value: `${rupiah(r.gaji_pokok_min as number)} – ${rupiah(r.gaji_pokok_max as number)}` }, { label: "Aktif", value: yn(r.aktif) }],
  },
  {
    key: "shift",
    label: "Shift",
    fields: [{ key: "kode", label: "Kode", hint: "Huruf pertama dipakai sebagai pintasan keyboard di jadwal" }, { key: "nama", label: "Nama" }, { key: "jam_mulai", label: "Jam mulai", type: "time" }, { key: "jam_selesai", label: "Jam selesai", type: "time", hint: "Lebih kecil dari mulai = lewat tengah malam" }, { key: "is_libur", label: "Shift libur (OFF)", type: "bool" }, { key: "warna", label: "Warna", type: "color" }, { key: "aktif", label: "Aktif", type: "bool" }],
    tampil: (r) => [{ label: "Kode", value: <span className="rounded px-2 py-0.5 font-bold text-white" style={{ background: String(r.warna) }}>{String(r.kode)}</span> }, { label: "Nama", value: String(r.nama) }, { label: "Jam", value: r.is_libur ? "Libur" : `${String(r.jam_mulai).slice(0, 5)} – ${String(r.jam_selesai).slice(0, 5)}` }, { label: "Aktif", value: yn(r.aktif) }],
  },
  {
    key: "hari-libur",
    label: "Hari libur",
    idKey: "tanggal",
    fields: [{ key: "tanggal", label: "Tanggal", type: "date" }, { key: "nama", label: "Nama" }, { key: "jenis", label: "Jenis", type: "select", options: [{ value: "NASIONAL", label: "Libur nasional" }, { value: "CUTI_BERSAMA", label: "Cuti bersama" }, { value: "INTERNAL", label: "Libur internal RS" }] }],
    tampil: (r) => [{ label: "Tanggal", value: tanggal(String(r.tanggal)) }, { label: "Nama", value: String(r.nama) }, { label: "Jenis", value: <Badge tone={r.jenis === "NASIONAL" ? "danger" : "warning"}>{String(r.jenis).replace("_", " ")}</Badge> }],
  },
  {
    key: "jenis-cuti",
    label: "Jenis cuti",
    fields: [{ key: "kode", label: "Kode" }, { key: "nama", label: "Nama" }, { key: "kuota_tahunan", label: "Kuota per tahun (hari)", type: "number", hint: "Kosong = tidak memakai saldo" }, { key: "maks_hari", label: "Maks hari per pengajuan", type: "number" }, { key: "hitung_kalender", label: "Hitung hari kalender", type: "bool" }, { key: "butuh_lampiran", label: "Wajib lampiran", type: "bool" }, { key: "dibayar", label: "Tetap dibayar", type: "bool" }, { key: "aktif", label: "Aktif", type: "bool" }],
    tampil: (r) => [{ label: "Kode", value: <b>{String(r.kode)}</b> }, { label: "Nama", value: String(r.nama) }, { label: "Kuota", value: r.kuota_tahunan != null ? `${r.kuota_tahunan} hari/th` : "-" }, { label: "Maks", value: r.maks_hari != null ? `${r.maks_hari} hari` : "-" }, { label: "Dibayar", value: yn(r.dibayar) }],
  },
];

type FormProps = { def: Def; row: Row | null; open: boolean; onOpenChange: (o: boolean) => void };

/** Form di-mount ulang setiap dibuka agar selalu berisi data baris terbaru. */
function MasterForm(props: FormProps) {
  if (!props.open) return null;
  return <MasterFormIsi key={`${props.def.key}-${String(props.row?.[props.def.idKey ?? "id"] ?? "baru")}`} {...props} />;
}

function MasterFormIsi({ def, row, open, onOpenChange }: FormProps) {
  const m = useSdmMutation();
  const [v, setV] = useState<Row>(() => {
    if (!row) return { aktif: true, dibayar: true };
    // Angka dari API (numeric Postgres bisa berupa string "5000000.00") → number dulu agar tidak dibaca sebagai format Indonesia.
    const isi: Row = { ...row };
    for (const f of def.fields) if ((f.type === "money" || f.type === "number") && isi[f.key] != null && isi[f.key] !== "") isi[f.key] = Number(isi[f.key]);
    return isi;
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const idKey = def.idKey ?? "id";
  const simpan = () => {
    const e: Record<string, string> = {};
    for (const f of def.fields) {
      const x = v[f.key];
      if ((f.type === "money" || f.type === "number") && typeof x === "number" && (Number.isNaN(x) || x < 0)) e[f.key] = Number.isNaN(x) ? "Isi angka yang valid, mis. 1.500" : "Tidak boleh negatif";
    }
    setErr(e);
    if (Object.keys(e).length) return;
    const body = Object.fromEntries(def.fields.map((f) => [f.key, v[f.key] === "" ? null : v[f.key]]));
    // Toast sukses/galat dari hook; galat per kolom ikut ditandai di form (bila modal masih terbuka).
    m.mutate({ method: row ? "patch" : "post", path: row ? `/sdm/master/${def.key}/${row[idKey]}` : `/sdm/master/${def.key}`, body, pesan: "Tersimpan" }, { onSuccess: () => onOpenChange(false), onError: (x) => x instanceof ApiError && x.fields && setErr(x.fields) });
  };
  return (
    <Modal onSubmit={simpan} open={open} onOpenChange={onOpenChange} title={`${row ? "Ubah" : "Tambah"} ${def.label.toLowerCase()}`} footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        {def.fields.map((f) => {
          const val = v[f.key];
          if (f.type === "bool") return <div key={f.key} className="flex items-end"><Switch checked={Boolean(val)} onChange={(x) => setV((s) => ({ ...s, [f.key]: x }))} label={f.label} /></div>;
          if (f.type === "select") return <Field key={f.key} label={f.label}><Select value={String(val ?? "")} onChange={(e) => setV((s) => ({ ...s, [f.key]: e.target.value }))} placeholder="— Pilih —" options={f.options} /></Field>;
          if (f.type === "money")
            return <Field key={f.key} label={f.label} hint={f.hint} error={err[f.key]}><UangInput value={val as number | string | null} onChange={(x) => setV((s) => ({ ...s, [f.key]: x }))} invalid={!!err[f.key]} /></Field>;
          if (f.type === "number")
            return <Field key={f.key} label={f.label} hint={f.hint} error={err[f.key]}><AngkaInput bulat value={val as number | string | null} onChange={(x) => setV((s) => ({ ...s, [f.key]: x }))} invalid={!!err[f.key]} /></Field>;
          return (
            <Field key={f.key} label={f.label} hint={f.hint}>
              <Input
                type={f.type === "time" ? "time" : f.type === "date" ? "date" : f.type === "color" ? "color" : "text"}
                disabled={Boolean(row) && f.key === idKey}
                value={f.type === "time" ? String(val ?? "").slice(0, 5) : String(val ?? "")}
                onChange={(e) => setV((s) => ({ ...s, [f.key]: e.target.value }))}
              />
            </Field>
          );
        })}
      </FormGrid>
    </Modal>
  );
}

export function SdmMasterPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const m = useSdmMutation();
  const [s, setS] = useUrlState({ tab: "jabatan", page: "1" });
  const def = DEFS.find((d) => d.key === s.tab) ?? DEFS[0];
  const list = useSdmList<Row>(`/sdm/master/${def.key}`, { page: Number(s.page), limit: 50 });
  const [edit, setEdit] = useState<Row | null>(null);
  const [open, setOpen] = useState(false);
  const idKey = def.idKey ?? "id";

  return (
    <>
      <PageHeader title="Master SDM" description="Data acuan kepegawaian. Hari libur diperbarui setiap tahun mengikuti SKB 3 Menteri." actions={can("sdm.kelola") && <Button icon={<Plus />} onClick={() => { setEdit(null); setOpen(true); }}>Tambah</Button>} />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab, page: "1" })} items={DEFS.map((d) => ({ value: d.key, label: d.label }))} />
      <Card padded={false} className="mt-4">
        <DataTable
          rows={list.data?.data}
          loading={list.isLoading}
          rowKey={(r) => String(r[idKey])}
          columns={[
            ...(list.data?.data[0] ? def.tampil(list.data.data[0]) : def.tampil({})).map((c, i) => ({ key: `c${i}`, header: c.label, cell: (r: Row) => def.tampil(r)[i].value })),
            {
              key: "aksi",
              header: "",
              cell: (r: Row) =>
                can("sdm.kelola") && (
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => { setEdit(r); setOpen(true); }}><Pencil /></Button>
                    <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" disabled={m.isPending} onClick={async () => { if (await confirm({ title: "Hapus data ini?", description: "Data yang sudah dipakai tidak bisa dihapus — nonaktifkan saja.", tone: "danger" })) m.mutate({ method: "delete", path: `/sdm/master/${def.key}/${r[idKey]}`, pesan: "Dihapus" }); }}><Trash2 /></Button>
                  </div>
                ),
            },
          ]}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <MasterForm def={def} row={edit} open={open} onOpenChange={setOpen} />
    </>
  );
}
