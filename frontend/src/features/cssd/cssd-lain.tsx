"use client";

/**
 * CSSD — Distribusi (pindai No. paket), Recall, Master (set & isi, mesin, kemasan), Laporan.
 */
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, AlertTriangle, Download, Pencil, Plus, Printer, RefreshCw, ScanLine, Trash2, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { Card, CardHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import {
  LABEL_METODE,
  STATUS_PAKET,
  bukaCetak,
  useCssdAction,
  useKemasan,
  useRecall,
  useRecallList,
  type Distribusi,
  type LaporanCssd,
  type MesinSteril,
  type Metode,
  type Paket,
  type Recall,
  type SetInstrumen,
  type SetItem,
} from "./api";
import { MasaBadge, useUnitOptions } from "./shared";

const OPSI_METODE = (Object.keys(LABEL_METODE) as Metode[]).map((m) => ({ value: m, label: LABEL_METODE[m] }));
const periodeAwal = () => ({ dari: toInputDate(new Date(Date.now() - 6 * 86_400_000)), sampai: toInputDate() });

// =============================================================================
// DISTRIBUSI
// =============================================================================
export function DistribusiTab({ boleh }: { boleh: boolean }) {
  const units = useUnitOptions();
  const action = useCssdAction();
  const [unitId, setUnitId] = useState<number | null>(null);
  const [penerima, setPenerima] = useState("");
  const [scan, setScan] = useState("");
  const [daftar, setDaftar] = useState<Paket[]>([]);
  const [p, setP] = useState(periodeAwal);
  const scanRef = useRef<HTMLInputElement>(null);
  const riwayat = useQuery({ queryKey: ["cssd", "distribusi", p], queryFn: () => api.get<Distribusi[]>("/cssd/distribusi", p) });

  /** Pindai / ketik No. paket lalu Enter — dicek ke server agar paket tidak layak langsung terlihat. */
  const tambah = async () => {
    const no = scan.trim().toUpperCase();
    if (!no) return;
    setScan("");
    if (daftar.some((d) => d.no_paket === no)) return toast.info(`${no} sudah ada di daftar`);
    try {
      const pk = await api.get<Paket>(`/cssd/paket/no/${encodeURIComponent(no)}`);
      if (pk.status !== "STERIL") return toast.error(`${no}: berstatus ${STATUS_PAKET[pk.status]?.label ?? pk.status}`);
      if (pk.status_masa === "KEDALUWARSA") return toast.error(`${no}: sudah kedaluwarsa — proses ulang`);
      setDaftar((d) => [...d, pk]);
    } catch (e) {
      toast.error(`${no}: ${errorMessage(e)}`);
    } finally {
      scanRef.current?.focus();
    }
  };
  const kirim = async () => {
    if (!unitId) return toast.error("Pilih unit tujuan");
    if (!daftar.length) return toast.error("Pindai minimal satu paket");
    try {
      const r = (await action.mutateAsync({ path: "/cssd/distribusi", body: { unit_id: unitId, penerima_nama: penerima || null, no_paket: daftar.map((d) => d.no_paket) } })) as { id: number; no_distribusi: string };
      toast.success(`Distribusi ${r.no_distribusi} tersimpan`);
      setDaftar([]);
      setPenerima("");
      riwayat.refetch();
      bukaCetak(`/cetak/cssd-distribusi/${r.id}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  const kolom: Column<Distribusi>[] = [
    { key: "no", header: "No. distribusi", cell: (r) => <span className="font-mono text-[13px] font-semibold">{r.no_distribusi}</span> },
    { key: "waktu", header: "Waktu", cell: (r) => tanggalJam(r.waktu) },
    { key: "unit", header: "Unit", cell: (r) => r.unit_nama },
    { key: "n", header: "Paket", align: "right", cell: (r) => r.jumlah ?? 0 },
    { key: "penerima", header: "Penerima", cell: (r) => r.penerima_nama ?? "-", hideOnMobile: true },
    { key: "cetak", header: "", className: "w-12", cell: (r) => <Button size="icon" variant="ghost" aria-label="Cetak bukti" onClick={() => bukaCetak(`/cetak/cssd-distribusi/${r.id}`)}><Printer /></Button> },
  ];

  return (
    <div className="space-y-5">
      {boleh && (
        <Card>
          <CardHeader title="Distribusi paket steril" description="Pindai barcode/QR label atau ketik No. paket lalu tekan Enter. Paket kedaluwarsa, dari load belum dirilis, atau sedang recall ditolak." />
          <FormGrid cols={3}>
            <Field label="Unit tujuan" required>
              <Select value={unitId ?? ""} onChange={(e) => setUnitId(e.target.value ? Number(e.target.value) : null)} options={units.data ?? []} placeholder="— Pilih unit —" />
            </Field>
            <Field label="Diterima oleh">
              <Input value={penerima} onChange={(e) => setPenerima(e.target.value)} maxLength={100} />
            </Field>
            <Field label="No. paket">
              <Input
                ref={scanRef}
                value={scan}
                onChange={(e) => setScan(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void tambah();
                  }
                }}
                leading={<ScanLine className="size-4" />}
                placeholder="CS-20261104-0001"
                maxLength={30}
              />
            </Field>
          </FormGrid>
          {daftar.length > 0 && (
            <ul className="mt-4 divide-y divide-border rounded-lg border border-border text-sm">
              {daftar.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="font-mono text-[13px] font-semibold">{d.no_paket}</span>
                  <span className="flex-1 truncate">{d.set_nama}</span>
                  <MasaBadge p={d} />
                  <Button size="icon-sm" variant="ghost" aria-label={`Hapus ${d.no_paket}`} onClick={() => setDaftar(daftar.filter((x) => x.id !== d.id))}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex justify-end">
            <Button icon={<Printer />} loading={action.isPending} disabled={!daftar.length} onClick={kirim}>
              Simpan & cetak bukti ({daftar.length})
            </Button>
          </div>
        </Card>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Dari" className="w-44">
            <Input type="date" value={p.dari} max={p.sampai} onChange={(e) => setP({ ...p, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={p.sampai} min={p.dari} onChange={(e) => setP({ ...p, sampai: e.target.value })} />
          </Field>
        </div>
        <DataTable columns={kolom} rows={riwayat.data} rowKey={(r) => r.id} loading={riwayat.isLoading} error={riwayat.error ? errorMessage(riwayat.error) : null} onRetry={() => riwayat.refetch()} empty={<EmptyState title="Belum ada distribusi" />} />
      </Card>
    </div>
  );
}

// =============================================================================
// RECALL
// =============================================================================
function RecallDrawer({ id, onClose, boleh, kelola }: { id: number | null; onClose: () => void; boleh: boolean; kelola: boolean }) {
  const { data: r } = useRecall(id);
  const action = useCssdAction();
  const [tl, setTl] = useState("");
  const tangani = async (itemId: number, status_kembali: "DIKEMBALIKAN" | "SUDAH_DIPAKAI") => {
    try {
      const out = (await action.mutateAsync({ path: `/cssd/recall-item/${itemId}`, body: { status_kembali } })) as { paket_baru: { no_paket: string } | null };
      toast.success(out.paket_baru ? `Diterima kembali → paket baru ${out.paket_baru.no_paket} untuk diproses ulang` : "Dicatat sudah dipakai — teruskan ke Komite PPI");
    } catch (e) {
      toastGagal(e);
    }
  };
  const tutup = async () => {
    if (!tl.trim()) return toast.error("Isi tindak lanjut");
    try {
      await action.mutateAsync({ path: `/cssd/recall/${id}/tutup`, body: { tindak_lanjut: tl } });
      toast.success("Recall ditutup");
      setTl("");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-3xl" title={r ? `Recall ${r.no_recall}` : "Recall"} description={r ? `Load ${r.no_load} — ${r.alasan}` : undefined}>
      {!r ? (
        <p className="text-sm text-muted">Memuat…</p>
      ) : (
        <div className="space-y-5">
          {r.item?.some((i) => i.status_kembali === "SUDAH_DIPAKAI") && (
            <Alert tone="warning" title="Ada paket yang sudah dipakai">
              Laporkan ke Komite PPI untuk penelusuran & pemantauan pasien terkait.
            </Alert>
          )}
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {r.item?.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <span className="font-mono text-[13px] font-semibold">{i.no_paket}</span>
                <span className="min-w-0 flex-1 truncate">
                  {i.set_nama} · {i.lokasi === "UNIT" ? `di ${i.unit_nama} (${i.no_distribusi})` : "di gudang CSSD"}
                </span>
                {i.status_kembali === "BELUM" ? (
                  boleh && r.status === "TERBUKA" ? (
                    <span className="flex gap-1">
                      <Button size="xs" variant="outline" onClick={() => tangani(i.id, "DIKEMBALIKAN")}>
                        Diterima kembali
                      </Button>
                      <Button size="xs" variant="danger-ghost" onClick={() => tangani(i.id, "SUDAH_DIPAKAI")}>
                        Sudah dipakai
                      </Button>
                    </span>
                  ) : (
                    <Badge tone="warning">Belum kembali</Badge>
                  )
                ) : (
                  <Badge tone={i.status_kembali === "DIKEMBALIKAN" ? "success" : "danger"}>{i.status_kembali === "DIKEMBALIKAN" ? "Kembali" : "Sudah dipakai"}</Badge>
                )}
              </li>
            ))}
          </ul>
          {r.status === "SELESAI" ? (
            <Alert tone="success" title={`Ditutup ${tanggalJam(r.selesai_at)}`}>
              {r.tindak_lanjut}
            </Alert>
          ) : (
            kelola && (
              <Card>
                <Field label="Tindak lanjut (wajib untuk menutup)">
                  <Textarea value={tl} onChange={(e) => setTl(e.target.value)} rows={3} maxLength={1000} />
                </Field>
                <div className="mt-3 flex justify-end">
                  <Button loading={action.isPending} onClick={tutup}>
                    Tutup recall
                  </Button>
                </div>
              </Card>
            )
          )}
        </div>
      )}
    </Drawer>
  );
}

export function RecallTab({ boleh, kelola }: { boleh: boolean; kelola: boolean }) {
  const { data, isLoading, error, refetch } = useRecallList();
  const [detail, setDetail] = useState<number | null>(null);
  const kolom: Column<Recall>[] = [
    { key: "no", header: "No. recall", cell: (r) => <span className="font-mono text-[13px] font-semibold">{r.no_recall}</span> },
    { key: "load", header: "Load", cell: (r) => r.no_load },
    { key: "alasan", header: "Alasan", cell: (r) => r.alasan, hideOnMobile: true },
    { key: "n", header: "Paket", cell: (r) => `${(r.jumlah ?? 0) - (r.belum ?? 0)} / ${r.jumlah ?? 0} ditangani` },
    { key: "tgl", header: "Dibuat", cell: (r) => tanggalJam(r.created_at), hideOnMobile: true },
    { key: "st", header: "Status", cell: (r) => <Badge tone={r.status === "TERBUKA" ? "danger" : "success"}>{r.status === "TERBUKA" ? "Terbuka" : "Selesai"}</Badge> },
  ];
  return (
    <Card padded={false}>
      <DataTable columns={kolom} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={(r) => setDetail(r.id)} empty={<EmptyState icon={<AlertTriangle />} title="Tidak ada recall" />} />
      <RecallDrawer id={detail} onClose={() => setDetail(null)} boleh={boleh} kelola={kelola} />
    </Card>
  );
}

// =============================================================================
// MASTER
// =============================================================================
type SetForm = { id?: number; kode: string; nama: string; kategori: string; metode_default: Metode; kemasan_default: string; unit_pemilik_id: number | null; aktif: boolean; isi: (Omit<SetItem, "jumlah"> & { jumlah: number | "" })[] };
/** Jumlah isi set wajib bilangan bulat ≥ 1 (AngkaInput: "" kosong, NaN teks tidak valid). */
const jumlahIsiSalah = (v: number | "") => !(Number.isInteger(v) && Number(v) >= 1);
const SET_KOSONG: SetForm = { kode: "", nama: "", kategori: "INSTRUMEN_SET", metode_default: "UAP", kemasan_default: "", unit_pemilik_id: null, aktif: true, isi: [] };
type MesinForm = { id?: number; kode: string; nama: string; metode: Metode; pra_vakum: boolean; merk: string; no_seri: string; alat_id: number | null; status: MesinSteril["status"]; aktif: boolean };
const MESIN_KOSONG: MesinForm = { kode: "", nama: "", metode: "UAP", pra_vakum: true, merk: "", no_seri: "", alat_id: null, status: "SIAP", aktif: true };

function SetMaster() {
  const qSet = useQuery({ queryKey: ["cssd", "set"], queryFn: () => api.list<SetInstrumen>("/cssd/set", { limit: 100 }) });
  const kemasan = useKemasan();
  const units = useUnitOptions();
  const action = useCssdAction();
  const [form, setForm] = useState<SetForm | null>(null);
  const buka = async (s?: SetInstrumen) => {
    if (!s) return setForm({ ...SET_KOSONG });
    try {
      const isi = await api.get<SetItem[]>(`/cssd/set/${s.id}/isi`);
      setForm({ id: s.id, kode: s.kode, nama: s.nama, kategori: s.kategori, metode_default: s.metode_default, kemasan_default: s.kemasan_default ?? "", unit_pemilik_id: s.unit_pemilik_id, aktif: Boolean(s.aktif), isi });
    } catch (e) {
      toastGagal(e);
    }
  };
  const simpan = async () => {
    if (!form) return;
    if (!form.kode.trim() || !form.nama.trim()) return toast.error("Kode & nama wajib diisi");
    if (form.isi.some((i) => i.nama_item.trim() && jumlahIsiSalah(i.jumlah))) return toast.error("Jumlah setiap item isi set harus bilangan bulat ≥ 1");
    const body = { kode: form.kode.trim(), nama: form.nama.trim(), kategori: form.kategori, metode_default: form.metode_default, kemasan_default: form.kemasan_default || null, unit_pemilik_id: form.unit_pemilik_id, aktif: form.aktif };
    try {
      const s = (await action.mutateAsync(form.id ? { method: "patch", path: `/cssd/set/${form.id}`, body } : { path: "/cssd/set", body })) as { id: number };
      // Set baru sudah tersimpan: bila simpan isi gagal, simpan ulang harus mengubah (bukan membuat duplikat).
      if (!form.id) setForm((f) => (f ? { ...f, id: s.id } : f));
      await action.mutateAsync({ method: "put", path: `/cssd/set/${s.id}/isi`, body: { items: form.isi.filter((i) => i.nama_item.trim()).map((i) => ({ nama_item: i.nama_item.trim(), jumlah: i.jumlah, keterangan: i.keterangan || null })) } });
      toast.success("Set tersimpan");
      setForm(null);
      qSet.refetch();
    } catch (e) {
      toastGagal(e);
    }
  };
  const kolom: Column<SetInstrumen>[] = [
    { key: "kode", header: "Kode", className: "w-32", cell: (r) => <b>{r.kode}</b> },
    { key: "nama", header: "Nama", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.jumlah_jenis_item ?? 0} jenis item · {r.unit_pemilik_nama ?? "semua unit"}</p></div> },
    { key: "metode", header: "Metode", cell: (r) => LABEL_METODE[r.metode_default] },
    { key: "kemasan", header: "Kemasan", cell: (r) => r.kemasan_default ?? "-", hideOnMobile: true },
    { key: "aktif", header: "Aktif", cell: (r) => (r.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge>Nonaktif</Badge>) },
    { key: "aksi", header: "", className: "w-12", cell: (r) => <Button size="icon" variant="ghost" aria-label={`Ubah ${r.kode}`} onClick={() => buka(r)}><Pencil /></Button> },
  ];
  return (
    <Card padded={false}>
      <div className="flex items-center justify-between border-b border-border p-4">
        <p className="font-semibold">Set / paket instrumen</p>
        <Button size="sm" icon={<Plus />} onClick={() => buka()}>
          Set baru
        </Button>
      </div>
      <DataTable columns={kolom} rows={qSet.data?.data} rowKey={(r) => r.id} loading={qSet.isLoading} error={qSet.error ? errorMessage(qSet.error) : null} onRetry={() => qSet.refetch()} empty={<EmptyState title="Belum ada set instrumen" />} />
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        size="lg"
        title={form?.id ? `Ubah Set ${form.kode}` : "Set Instrumen Baru"}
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
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="Kode" required>
                <Input value={form.kode} onChange={(e) => setForm({ ...form, kode: e.target.value.toUpperCase() })} maxLength={30} />
              </Field>
              <Field label="Nama" required>
                <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} maxLength={150} />
              </Field>
              <Field label="Kategori">
                <Select value={form.kategori} onChange={(e) => setForm({ ...form, kategori: e.target.value })} options={[{ value: "INSTRUMEN_SET", label: "Set instrumen" }, { value: "INSTRUMEN_SATUAN", label: "Instrumen satuan" }, { value: "LINEN", label: "Linen" }, { value: "LAINNYA", label: "Lainnya" }]} />
              </Field>
              <Field label="Metode sterilisasi">
                <Select value={form.metode_default} onChange={(e) => setForm({ ...form, metode_default: e.target.value as Metode })} options={OPSI_METODE} />
              </Field>
              <Field label="Kemasan bawaan">
                <Select value={form.kemasan_default} onChange={(e) => setForm({ ...form, kemasan_default: e.target.value })} placeholder="— Tentukan saat kemas —" options={(kemasan.data ?? []).map((k) => ({ value: k.kode, label: `${k.nama} (${k.masa_hari} hari)` }))} />
              </Field>
              <Field label="Unit pemilik">
                <Select value={form.unit_pemilik_id ?? ""} onChange={(e) => setForm({ ...form, unit_pemilik_id: e.target.value ? Number(e.target.value) : null })} placeholder="— Semua unit —" options={units.data ?? []} />
              </Field>
              <Field label="Aktif">
                <div className="flex h-10 items-center">
                  <Switch checked={form.aktif} onChange={(v) => setForm({ ...form, aktif: v })} label={form.aktif ? "Aktif" : "Nonaktif"} />
                </div>
              </Field>
            </FormGrid>
            <div>
              <p className="mb-2 text-sm font-semibold">Isi set</p>
              <div className="space-y-2">
                {form.isi.map((it, i) => (
                  <div key={i} className="grid grid-cols-[1fr_80px_1fr_auto] gap-2">
                    <Input value={it.nama_item} onChange={(e) => setForm({ ...form, isi: form.isi.map((x, n) => (n === i ? { ...x, nama_item: e.target.value } : x)) })} placeholder="Nama instrumen" maxLength={150} />
                    <AngkaInput bulat aria-label="Jumlah" value={it.jumlah} onChange={(v) => setForm({ ...form, isi: form.isi.map((x, n) => (n === i ? { ...x, jumlah: v } : x)) })} invalid={jumlahIsiSalah(it.jumlah)} />
                    <Input value={it.keterangan ?? ""} onChange={(e) => setForm({ ...form, isi: form.isi.map((x, n) => (n === i ? { ...x, keterangan: e.target.value } : x)) })} placeholder="Keterangan" maxLength={255} />
                    <Button size="icon" variant="danger-ghost" aria-label="Hapus item" onClick={() => setForm({ ...form, isi: form.isi.filter((_, n) => n !== i) })}>
                      <Trash2 />
                    </Button>
                  </div>
                ))}
                <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setForm({ ...form, isi: [...form.isi, { nama_item: "", jumlah: 1, keterangan: null }] })}>
                  Tambah item
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function MesinMaster() {
  const qMesin = useQuery({ queryKey: ["cssd", "mesin"], queryFn: () => api.list<MesinSteril>("/cssd/mesin", { limit: 100 }) });
  const action = useCssdAction();
  const [form, setForm] = useState<MesinForm | null>(null);
  const simpan = async () => {
    if (!form) return;
    if (!form.kode.trim() || !form.nama.trim()) return toast.error("Kode & nama wajib diisi");
    const { id, ...rest } = form;
    const body = { ...rest, kode: rest.kode.trim(), nama: rest.nama.trim(), merk: rest.merk || null, no_seri: rest.no_seri || null };
    try {
      await action.mutateAsync(id ? { method: "patch", path: `/cssd/mesin/${id}`, body } : { path: "/cssd/mesin", body });
      toast.success("Mesin tersimpan");
      setForm(null);
      qMesin.refetch();
    } catch (e) {
      toastGagal(e);
    }
  };
  const kolom: Column<MesinSteril>[] = [
    { key: "kode", header: "Kode", className: "w-28", cell: (r) => <b>{r.kode}</b> },
    { key: "nama", header: "Nama", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{[r.merk, r.no_seri && `SN ${r.no_seri}`, r.alat_kode && `Inventaris ${r.alat_kode}`].filter(Boolean).join(" · ")}</p></div> },
    { key: "metode", header: "Metode", cell: (r) => `${LABEL_METODE[r.metode]}${r.metode === "UAP" && r.pra_vakum ? " · pra-vakum" : ""}` },
    { key: "status", header: "Status", cell: (r) => <Badge tone={r.status === "SIAP" ? "success" : r.status === "DIPAKAI" ? "info" : "warning"}>{r.status}</Badge> },
    {
      key: "aksi",
      header: "",
      className: "w-12",
      cell: (r) => (
        <Button size="icon" variant="ghost" aria-label={`Ubah ${r.kode}`} onClick={() => setForm({ id: r.id, kode: r.kode, nama: r.nama, metode: r.metode, pra_vakum: Boolean(r.pra_vakum), merk: r.merk ?? "", no_seri: r.no_seri ?? "", alat_id: r.alat_id, status: r.status, aktif: Boolean(r.aktif) })}>
          <Pencil />
        </Button>
      ),
    },
  ];
  return (
    <Card padded={false}>
      <div className="flex items-center justify-between border-b border-border p-4">
        <p className="font-semibold">Mesin sterilisator</p>
        <Button size="sm" icon={<Plus />} onClick={() => setForm({ ...MESIN_KOSONG })}>
          Mesin baru
        </Button>
      </div>
      <DataTable columns={kolom} rows={qMesin.data?.data} rowKey={(r) => r.id} loading={qMesin.isLoading} error={qMesin.error ? errorMessage(qMesin.error) : null} onRetry={() => qMesin.refetch()} empty={<EmptyState title="Belum ada mesin sterilisator" />} />
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? `Ubah Mesin ${form.kode}` : "Mesin Sterilisator Baru"}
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
            <Field label="Kode" required hint="Dipakai sebagai awalan No. load">
              <Input value={form.kode} onChange={(e) => setForm({ ...form, kode: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })} maxLength={20} placeholder="AC1" />
            </Field>
            <Field label="Nama" required>
              <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} maxLength={80} />
            </Field>
            <Field label="Metode">
              <Select value={form.metode} onChange={(e) => setForm({ ...form, metode: e.target.value as Metode })} options={OPSI_METODE} />
            </Field>
            <Field label="Pra-vakum (wajib uji Bowie-Dick)">
              <div className="flex h-10 items-center">
                <Switch checked={form.pra_vakum} disabled={form.metode !== "UAP"} onChange={(v) => setForm({ ...form, pra_vakum: v })} label={form.pra_vakum ? "Ya" : "Tidak"} />
              </div>
            </Field>
            <Field label="Merk">
              <Input value={form.merk} onChange={(e) => setForm({ ...form, merk: e.target.value })} maxLength={80} />
            </Field>
            <Field label="No. seri">
              <Input value={form.no_seri} onChange={(e) => setForm({ ...form, no_seri: e.target.value })} maxLength={60} />
            </Field>
            <Field label="Inventaris alat" hint="Pemeliharaan & kalibrasi dicatat di menu Alat">
              <Combobox<number> endpoint="/alat/options" value={form.alat_id} onChange={(v) => setForm({ ...form, alat_id: v })} placeholder="Opsional" />
            </Field>
            <Field label="Status">
              <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as MesinForm["status"] })} options={["SIAP", "DIPAKAI", "PERAWATAN", "RUSAK"].map((s) => ({ value: s, label: s }))} />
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

/** Masa simpan (hari) — format Indonesia ("1.095" = 1095, input type=number membacanya 1,095); simpan saat keluar kolom. */
function MasaHariInput({ awal, onSimpan, "aria-label": label }: { awal: number; onSimpan: (v: number) => void; "aria-label": string }) {
  const [v, setV] = useState<number | "">(Number(awal));
  const salah = !(Number.isInteger(v) && Number(v) >= 1);
  return <AngkaInput bulat className="w-24" value={v} onChange={setV} invalid={salah} aria-label={label} onBlur={() => !salah && v !== Number(awal) && onSimpan(Number(v))} />;
}

function KemasanMaster() {
  const { data } = useKemasan();
  const action = useCssdAction();
  const ubah = async (kode: string, masa_hari: number) => {
    try {
      await action.mutateAsync({ method: "patch", path: `/cssd/kemasan/${kode}`, body: { masa_hari } });
      toast.success("Masa simpan diperbarui");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card>
      <CardHeader title="Jenis kemasan & masa simpan" description="Kedaluwarsa paket = tanggal steril + masa simpan. Sesuaikan dengan kebijakan RS / hasil validasi (event-related sterility)." />
      <div className="grid gap-3 sm:grid-cols-2">
        {data?.map((k) => (
          <div key={k.kode} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
            <span className="flex-1 text-sm font-semibold">{k.nama}</span>
            <MasaHariInput awal={k.masa_hari} onSimpan={(v) => ubah(k.kode, v)} aria-label={`Masa simpan ${k.nama}`} />
            <span className="text-sm text-muted">hari</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function MasterTab() {
  return (
    <div className="space-y-5">
      <SetMaster />
      <MesinMaster />
      <KemasanMaster />
    </div>
  );
}

// =============================================================================
// LAPORAN
// =============================================================================
export function LaporanTab() {
  const [p, setP] = useState(() => {
    const d = new Date();
    return { dari: toInputDate(new Date(d.getFullYear(), d.getMonth(), 1)), sampai: toInputDate(d) };
  });
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["cssd", "laporan", p], queryFn: () => api.get<LaporanCssd>("/cssd/laporan", p), enabled: p.sampai >= p.dari });
  const unduh = () =>
    data &&
    exportExcel({
      filename: `laporan-cssd-${p.dari}-${p.sampai}`,
      sheets: [
        {
          name: "Ringkasan",
          title: "LAPORAN CSSD",
          subtitle: `Periode ${tanggal(p.dari)} – ${tanggal(p.sampai)}`,
          columns: [{ header: "Indikator", key: "k", width: 40 }, { header: "Nilai", key: "v", width: 14, format: "number" }],
          rows: [
            { k: "Jumlah load", v: data.load.total },
            { k: "Load dirilis", v: data.load.dirilis },
            { k: "Load gagal (indikator)", v: data.load.gagal },
            { k: "Indikator kimia gagal", v: data.load.ik_gagal },
            { k: "Indikator biologis diuji", v: data.load.ib_diuji },
            { k: "Indikator biologis gagal", v: data.load.ib_gagal },
            { k: "Load di-recall", v: data.load.recall },
            { k: "Uji Bowie-Dick", v: data.bowie_dick.total },
            { k: "Uji Bowie-Dick gagal", v: data.bowie_dick.gagal },
          ],
        },
        { name: "Per Unit", title: "VOLUME PER UNIT", columns: [{ header: "Unit", key: "nama", width: 34 }, { header: "Paket diterima (kotor)", key: "diterima", width: 20, format: "number" }, { header: "Paket didistribusikan", key: "didistribusikan", width: 20, format: "number" }], rows: data.per_unit },
        { name: "Kedaluwarsa", title: "PAKET KEDALUWARSA (BELUM DIPROSES ULANG)", columns: [{ header: "No. paket", key: "no_paket", width: 20 }, { header: "Set", key: "set_nama", width: 30 }, { header: "Status", key: "status", width: 18 }, { header: "Lokasi", key: "unit_nama", width: 24 }, { header: "Kedaluwarsa", key: "kedaluwarsa", width: 14, format: "date" }], rows: data.kedaluwarsa },
      ],
    }).catch((e) => toastGagal(e));

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-44">
            <Input type="date" value={p.dari} max={p.sampai} onChange={(e) => setP({ ...p, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={p.sampai} min={p.dari} onChange={(e) => setP({ ...p, sampai: e.target.value })} />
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
              <StatCard label="Load" value={angka(data.load.total)} hint={`${angka(data.load.dirilis)} dirilis · ${angka(data.load.gagal)} gagal`} icon={<Activity />} />
              <StatCard label="Indikator biologis gagal" value={angka(data.load.ib_gagal)} hint={`dari ${angka(data.load.ib_diuji)} diuji`} icon={<AlertTriangle />} tone="danger" />
              <StatCard label="Bowie-Dick gagal" value={angka(data.bowie_dick.gagal)} hint={`dari ${angka(data.bowie_dick.total)} uji`} icon={<AlertTriangle />} tone="warning" />
              <StatCard label="Paket kedaluwarsa" value={angka(data.kedaluwarsa.length)} icon={<AlertTriangle />} tone="info" />
            </div>
            <Card padded={false}>
              <div className="border-b border-border p-4 font-semibold">Volume per unit</div>
              <DataTable
                columns={[
                  { key: "u", header: "Unit", cell: (r) => r.nama },
                  { key: "t", header: "Diterima (kotor)", align: "right", cell: (r) => angka(r.diterima) },
                  { key: "d", header: "Didistribusikan", align: "right", cell: (r) => angka(r.didistribusikan) },
                ]}
                rows={data.per_unit}
                rowKey={(r) => r.id}
                empty={<EmptyState title="Tidak ada aktivitas" />}
              />
            </Card>
            {data.kedaluwarsa.length > 0 && (
              <Card padded={false}>
                <div className="border-b border-border p-4 font-semibold">Paket kedaluwarsa yang belum diproses ulang</div>
                <DataTable
                  columns={[
                    { key: "n", header: "No. paket", cell: (r) => <span className="font-mono text-[13px]">{r.no_paket}</span> },
                    { key: "s", header: "Set", cell: (r) => r.set_nama },
                    { key: "l", header: "Lokasi", cell: (r) => r.unit_nama ?? "Gudang CSSD" },
                    { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PAKET} /> },
                    { key: "e", header: "Kedaluwarsa", cell: (r) => <Badge tone="danger">{tanggal(r.kedaluwarsa)}</Badge> },
                  ]}
                  rows={data.kedaluwarsa}
                  rowKey={(r) => r.id}
                />
              </Card>
            )}
          </>
        )
      )}
    </div>
  );
}

