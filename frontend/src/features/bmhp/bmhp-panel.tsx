"use client";

/**
 * Tab BMHP di RME — pemakaian bahan medis habis pakai & alkes per kunjungan.
 * Simpan → stok unit berkurang (FEFO) & item masuk tagihan. Salah input →
 * Retur (beralasan) mengembalikan stok ke batch asal & menyesuaikan tagihan.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PackageMinus, Plus, Trash2, Undo2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import type { KunjunganDetail } from "@/features/rme/types";

type Pemakaian = {
  id: number;
  barang_id: number;
  barang_kode: string;
  barang_nama: string;
  satuan: string;
  unit_nama: string;
  qty: number;
  qty_retur: number;
  qty_bersih: number;
  harga: number;
  waktu: string;
  catatan: string | null;
  petugas_nama: string | null;
};
/** qty dari AngkaInput (format Indonesia "1,5" / "1.000"): number, "" kosong, NaN tidak valid. */
type Baris = { key: number; barang_id: number | null; label?: string; stok?: number; satuan?: string; qty: number | "" };

const key = (kid: number) => ["rme", kid, "bmhp"] as const;

/** Unit asal stok yang relevan untuk kunjungan (backend GET /bmhp/kunjungan/:kid/unit-stok). */
type UnitStok = {
  default_unit_id: number;
  depo_default_id: number | null;
  units: { id: number; nama: string; jenis: string; jumlah_item: number; peran: "UNIT_LAYANAN" | "DEPO_DEFAULT" | "UNIT_SAYA" | "DEPO_LAIN" }[];
};
const PERAN_UNIT: Record<UnitStok["units"][number]["peran"], string> = {
  UNIT_LAYANAN: "unit pelayanan",
  DEPO_DEFAULT: "depo default",
  UNIT_SAYA: "unit kerja saya",
  DEPO_LAIN: "depo farmasi",
};
const UNIT_LAIN = "lain";

export function BmhpPanel({ kunjungan, writable }: { kunjungan: KunjunganDetail; writable: boolean }) {
  const { can, user } = useAuth();
  const qc = useQueryClient();
  // Poli umumnya tidak menyimpan stok BMHP (stok ada di depo farmasi) → unit bawaan ditentukan server:
  // unit pelayanan bila punya stok, selain itu depo default jenis kunjungan (Pengaturan → Sistem).
  const unitStok = useQuery({ queryKey: ["bmhp", "unit-stok", kunjungan.id], queryFn: ({ signal }) => api.get<UnitStok>(`/bmhp/kunjungan/${kunjungan.id}/unit-stok`, undefined, signal), staleTime: 60_000 });
  const [unitPilihan, setUnitPilihan] = useState<number | null>(null);
  const [unitLain, setUnitLain] = useState(false);
  const unitId = unitPilihan ?? unitStok.data?.default_unit_id ?? (unitStok.isError ? kunjungan.unit_id : null);
  const unitAktif = unitStok.data?.units.find((u) => u.id === unitId);
  // Akun yang tidak tertaut data nakes wajib memilih petugas pelaksana (server: nakesPelaku).
  const perluPetugas = !user?.nakesId;
  const [petugasId, setPetugasId] = useState<number | null>(null);
  const [rows, setRows] = useState<Baris[]>([{ key: 1, barang_id: null, qty: 1 }]);
  const [retur, setRetur] = useState<Pemakaian | null>(null);
  const data = useQuery({ queryKey: key(kunjungan.id), queryFn: ({ signal }) => api.get<{ items: Pemakaian[]; total: number }>(`/bmhp/kunjungan/${kunjungan.id}`, undefined, signal) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: key(kunjungan.id) });
    qc.invalidateQueries({ queryKey: ["billing"] });
  };
  const pakai = useMutation({ mutationFn: (d: { unit_id: number | null; petugas_id?: number; items: { barang_id: number; qty: number }[] }) => api.post(`/bmhp/kunjungan/${kunjungan.id}`, d), onSuccess: refresh });
  const bisaTulis = writable && can("bmhp.pakai");

  const set = (k: number, p: Partial<Baris>) => setRows((l) => l.map((r) => (r.key === k ? { ...r, ...p } : r)));
  const submit = async () => {
    const items = rows.filter((r) => r.barang_id).map((r) => ({ barang_id: r.barang_id!, qty: Number(r.qty) }));
    if (!items.length) return toast.error("Pilih minimal satu barang");
    const salah = rows.find((r) => r.barang_id && (!(Number(r.qty) > 0) || (r.stok !== undefined && Number(r.qty) > r.stok)));
    if (salah) return toast.error(`Jumlah ${salah.label ?? "barang"} tidak valid / melebihi stok`);
    if (perluPetugas && !petugasId) return toast.error("Pilih petugas pelaksana");
    try {
      await pakai.mutateAsync({ unit_id: unitId, ...(perluPetugas && petugasId ? { petugas_id: petugasId } : {}), items });
      toast.success(`${items.length} item BMHP dicatat & masuk tagihan`);
      setRows([{ key: Date.now(), barang_id: null, qty: 1 }]);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-5">
      {bisaTulis && (
        <Card>
          <CardHeader title="Catat pemakaian BMHP / alkes" description="Stok diambil dari unit terpilih (kedaluwarsa terdekat lebih dulu) dan otomatis masuk tagihan." icon={<PackageMinus />} />
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <Field
                label="Unit asal stok"
                className="w-full max-w-sm"
                hint={
                  unitAktif?.peran === "DEPO_DEFAULT" && unitStok.data?.units.some((u) => u.peran === "UNIT_LAYANAN" && u.jumlah_item === 0)
                    ? `${kunjungan.unit_nama} tidak menyimpan stok BMHP — diambil dari ${unitAktif.nama}.`
                    : "Stok BMHP/alkes yang tersedia (tidak kedaluwarsa) di unit terpilih."
                }
              >
                <Select
                  value={unitLain ? UNIT_LAIN : unitId ?? ""}
                  disabled={unitStok.isLoading}
                  onChange={(e) => {
                    const v = e.target.value;
                    setRows([{ key: Date.now(), barang_id: null, qty: 1 }]);
                    if (v === UNIT_LAIN) return setUnitLain(true);
                    setUnitLain(false);
                    setUnitPilihan(v ? Number(v) : null);
                  }}
                  options={[
                    ...(unitStok.data?.units ?? (unitId ? [{ id: unitId, nama: kunjungan.unit_nama, jumlah_item: 0, peran: "UNIT_LAYANAN" as const }] : [])).map((u) => ({
                      value: u.id,
                      label: `${u.nama} (${PERAN_UNIT[u.peran]}) — ${u.jumlah_item ? `${angka(u.jumlah_item)} jenis barang` : "stok kosong"}`,
                    })),
                    { value: UNIT_LAIN, label: "Unit lain…" },
                  ]}
                />
              </Field>
              {unitLain && (
                <Field label="Pilih unit lain" className="w-full max-w-sm">
                  <Combobox<number> endpoint="/master/unit/options" value={unitPilihan} onChange={(v) => { setUnitPilihan(v); setRows([{ key: Date.now(), barang_id: null, qty: 1 }]); }} placeholder="Cari unit / depo" />
                </Field>
              )}
            </div>
            {perluPetugas && (
              <Field label="Petugas pelaksana" required className="max-w-sm" hint="Akun Anda belum ditautkan ke data tenaga kesehatan.">
                <Combobox<number> endpoint="/master/nakes/options" value={petugasId} onChange={(v) => setPetugasId(v)} placeholder="Cari nama perawat / dokter" />
              </Field>
            )}
            {rows.map((r) => (
              <div key={r.key} className="grid gap-3 md:grid-cols-[1fr_140px_auto] md:items-end">
                <Field label="Barang">
                  <Combobox<number>
                    endpoint={unitId ? "/bmhp/stok" : undefined}
                    params={{ unit_id: unitId ?? undefined }}
                    value={r.barang_id}
                    initialLabel={r.label}
                    onChange={(v, o) => set(r.key, { barang_id: v, label: o?.label, stok: o ? Number(o.stok) : undefined, satuan: o?.satuan as string | undefined })}
                    placeholder="Cari kasa, spuit, kateter, infus set…"
                    disabled={!unitId}
                  />
                </Field>
                <Field label={`Jumlah${r.satuan ? ` (${r.satuan})` : ""}`} error={r.stok !== undefined && Number(r.qty) > r.stok ? `Stok ${angka(r.stok)}` : undefined}>
                  <AngkaInput value={r.qty} onChange={(v) => set(r.key, { qty: v })} invalid={r.barang_id !== null && !(Number(r.qty) > 0)} />
                </Field>
                <Button variant="ghost" size="icon" aria-label="Hapus baris" disabled={rows.length === 1} onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}><Trash2 /></Button>
              </div>
            ))}
            <div className="flex flex-wrap justify-between gap-2 pt-1">
              <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setRows((l) => [...l, { key: Date.now(), barang_id: null, qty: 1 }])} disabled={rows.length >= 30}>Tambah baris</Button>
              <Button icon={<PackageMinus />} loading={pakai.isPending} onClick={submit}>Simpan pemakaian</Button>
            </div>
          </div>
        </Card>
      )}
      <Card padded={false}>
        <div className="flex items-center justify-between p-5 pb-3">
          <h3 className="font-bold">Riwayat pemakaian</h3>
          <span className="text-sm text-muted">Total: <b className="tabular text-fg">{rupiah(data.data?.total ?? 0)}</b></span>
        </div>
        <DataTable
          loading={data.isLoading}
          rows={data.data?.items}
          rowKey={(r) => r.id}
          empty={<EmptyState title="Belum ada pemakaian BMHP" icon={<PackageMinus />} />}
          columns={[
            { key: "waktu", header: "Waktu", cell: (r) => <span className="text-sm tabular">{tanggalJam(r.waktu)}</span> },
            { key: "barang", header: "Barang", cell: (r) => <div><p className="font-semibold">{r.barang_nama}</p><p className="text-xs text-muted">{r.barang_kode} · {r.unit_nama}{r.petugas_nama ? ` · ${r.petugas_nama}` : ""}</p></div> },
            { key: "qty", header: "Jumlah", align: "right", cell: (r) => <div className="tabular">{angka(r.qty_bersih, 2)} {r.satuan}{Number(r.qty_retur) > 0 && <div><Badge tone="warning">retur {angka(r.qty_retur, 2)}</Badge></div>}</div> },
            { key: "sub", header: "Subtotal", align: "right", cell: (r) => <span className="tabular">{rupiah(Number(r.qty_bersih) * Number(r.harga))}</span> },
            { key: "aksi", header: "", align: "right", cell: (r) => (bisaTulis && Number(r.qty_bersih) > 0 ? <Button variant="ghost" size="sm" icon={<Undo2 />} onClick={() => setRetur(r)}>Retur</Button> : null) },
          ]}
        />
      </Card>
      {retur && <ReturDialog row={retur} onClose={() => setRetur(null)} onDone={refresh} />}
    </div>
  );
}

function ReturDialog({ row, onClose, onDone }: { row: Pemakaian; onClose: () => void; onDone: () => void }) {
  const [qty, setQty] = useState<number | "">(Number(row.qty_bersih));
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useMutation({ mutationFn: () => api.post(`/bmhp/${row.id}/retur`, { qty: Number(qty), alasan }), onSuccess: onDone });
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!(Number(qty) > 0) || Number(qty) > Number(row.qty_bersih)) e.qty = `Jumlah 0 – ${angka(row.qty_bersih, 2)}`;
    if (!alasan.trim()) e.alasan = "Alasan wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await m.mutateAsync();
      toast.success("Retur BMHP tersimpan — stok & tagihan disesuaikan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="sm" title={`Retur ${row.barang_nama}`} description="Barang yang tidak jadi dipakai dikembalikan ke stok unit." onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan retur</Button></>}>
      <div className="space-y-4">
        <Field label={`Jumlah retur (${row.satuan})`} required error={err.qty}><AngkaInput value={qty} onChange={setQty} invalid={!!err.qty} /></Field>
        <Field label="Alasan" required error={err.alasan}><Input value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="Mis. salah input jumlah, kemasan tidak dibuka" invalid={!!err.alasan} /></Field>
      </div>
    </Modal>
  );
}
