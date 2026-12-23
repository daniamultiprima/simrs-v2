"use client";

/**
 * BANK DARAH RUMAH SAKIT (BDRS) — empat tab:
 *   Permintaan : worklist permintaan darah ruangan (CITO di atas) + permintaan baru
 *   Stok       : matriks stok komponen × golongan, daftar kantong, penerimaan dari UTD, pemusnahan
 *   Komponen   : master komponen darah & layanan BPPD
 *   Laporan    : pemakaian per periode, rasio crossmatch/transfusi (C/T), reaksi (Excel)
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ClipboardList, Download, Droplet, Layers, PackagePlus, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate, toInputDateTime } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { PermintaanDrawer } from "./permintaan-drawer";
import {
  GOLONGAN,
  LABEL_JENIS,
  LABEL_URGENSI,
  STATUS_KANTONG,
  STATUS_PERMINTAAN,
  golRh,
  useBdAction,
  useKantongList,
  useKomponen,
  usePermintaanList,
  useStok,
  type Golongan,
  type JenisKomponen,
  type Kantong,
  type Komponen,
  type Pemakaian,
  type Permintaan,
  type Rhesus,
  type Urgensi,
} from "./api";

const RH_OPTIONS = [
  { value: "+", label: "Rh(+)" },
  { value: "-", label: "Rh(−)" },
];

// =============================================================================
// PERMINTAAN
// =============================================================================
type FormPermintaan = {
  pasien_id: number | null;
  kunjungan_id: number | null;
  komponen_id: string;
  jumlah_kantong: number | "";
  urgensi: Urgensi;
  diperlukan_at: string;
  indikasi: string;
  diagnosa: string;
  hb: number | "";
  trombosit: number | "";
  dokter_id: number | null;
  riwayat_transfusi: boolean;
  riwayat_reaksi: boolean;
  riwayat_hamil: boolean;
};
const FORM_KOSONG: FormPermintaan = { pasien_id: null, kunjungan_id: null, komponen_id: "", jumlah_kantong: 1, urgensi: "BIASA", diperlukan_at: "", indikasi: "", diagnosa: "", hb: "", trombosit: "", dokter_id: null, riwayat_transfusi: false, riwayat_reaksi: false, riwayat_hamil: false };

function PermintaanBaru({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: number) => void }) {
  const action = useBdAction();
  const komponen = useKomponen();
  const [f, setF] = useState<FormPermintaan>(FORM_KOSONG);
  const kunjungan = useQuery({
    queryKey: ["bank-darah", "kunjungan-aktif", f.pasien_id],
    queryFn: () => api.get<{ id: number; no_registrasi: string; jenis: string; unit_nama: string; waktu_daftar: string }[]>("/bank-darah/kunjungan-aktif", { pasien_id: f.pasien_id! }),
    enabled: Boolean(f.pasien_id),
  });
  // Format Indonesia: trombosit "150.000" = 150 ribu (dulu Number → 150), Hb "12,5".
  const errAngka = {
    jumlah_kantong: f.jumlah_kantong === "" ? "Wajib diisi" : !(Number.isInteger(f.jumlah_kantong) && f.jumlah_kantong >= 1 && f.jumlah_kantong <= 20) ? "Bilangan bulat 1–20" : undefined,
    hb: f.hb !== "" && !(f.hb >= 0 && f.hb <= 30) ? "Isi angka 0–30, mis. 12,5" : undefined,
    trombosit: f.trombosit !== "" && !(f.trombosit >= 0) ? "Isi angka yang valid, mis. 150" : undefined,
  };
  const simpan = async () => {
    if (!f.kunjungan_id) return toast.error("Pilih pasien & kunjungan aktif");
    if (!f.komponen_id) return toast.error("Pilih komponen darah");
    if (!f.indikasi.trim()) return toast.error("Indikasi transfusi wajib diisi");
    if (errAngka.jumlah_kantong || errAngka.hb || errAngka.trombosit) return toast.error("Periksa isian angka yang ditandai");
    const num = (v: number | "") => (v === "" ? null : v);
    try {
      const r = (await action.mutateAsync({
        path: "/bank-darah/permintaan",
        body: {
          kunjungan_id: f.kunjungan_id,
          komponen_id: Number(f.komponen_id),
          jumlah_kantong: f.jumlah_kantong,
          urgensi: f.urgensi,
          diperlukan_at: f.diperlukan_at || undefined,
          indikasi: f.indikasi.trim(),
          diagnosa: f.diagnosa || null,
          hb: num(f.hb),
          trombosit: num(f.trombosit),
          dokter_id: f.dokter_id,
          riwayat_transfusi: f.riwayat_transfusi,
          riwayat_reaksi: f.riwayat_reaksi,
          riwayat_hamil: f.riwayat_hamil,
        },
      })) as { id: number };
      toast.success("Permintaan darah dikirim ke BDRS");
      setF(FORM_KOSONG);
      onOpenChange(false);
      onCreated(r.id);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Permintaan Darah Baru"
      description="Sampel darah pasien (EDTA, berlabel identitas lengkap) dikirim ke BDRS bersama formulir ini."
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Kirim Permintaan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Pasien" required>
            <Combobox<number> endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(v) => setF({ ...f, pasien_id: v, kunjungan_id: null })} placeholder="Cari nama / No. RM" />
          </Field>
          <Field label="Kunjungan aktif" required hint={f.pasien_id && kunjungan.data && !kunjungan.data.length ? "Pasien tidak memiliki kunjungan aktif" : undefined}>
            <Select
              value={f.kunjungan_id ?? ""}
              onChange={(e) => setF({ ...f, kunjungan_id: e.target.value ? Number(e.target.value) : null })}
              placeholder={f.pasien_id ? "— Pilih kunjungan —" : "Pilih pasien dulu"}
              disabled={!f.pasien_id}
              options={(kunjungan.data ?? []).map((k) => ({ value: k.id, label: `${k.no_registrasi} · ${k.unit_nama}` }))}
            />
          </Field>
          <Field label="Komponen darah" required>
            <Select value={f.komponen_id} onChange={(e) => setF({ ...f, komponen_id: e.target.value })} placeholder="— Pilih —" options={(komponen.data?.data ?? []).filter((k) => k.aktif).map((k) => ({ value: String(k.id), label: `${k.kode} — ${k.nama}` }))} />
          </Field>
          <FormGrid cols={2}>
            <Field label="Jumlah kantong" required error={errAngka.jumlah_kantong}>
              <AngkaInput bulat value={f.jumlah_kantong} onChange={(v) => setF({ ...f, jumlah_kantong: v })} invalid={!!errAngka.jumlah_kantong} trailing="kantong" />
            </Field>
            <Field label="Urgensi" required>
              <Select value={f.urgensi} onChange={(e) => setF({ ...f, urgensi: e.target.value as Urgensi })} options={Object.entries(LABEL_URGENSI).map(([value, label]) => ({ value, label }))} />
            </Field>
          </FormGrid>
          <Field label="Indikasi transfusi" required className="sm:col-span-2">
            <Textarea rows={2} value={f.indikasi} onChange={(e) => setF({ ...f, indikasi: e.target.value })} maxLength={500} placeholder="mis. Anemia berat dengan gejala, perdarahan aktif, persiapan operasi" />
          </Field>
          <Field label="Diagnosis">
            <Input value={f.diagnosa} onChange={(e) => setF({ ...f, diagnosa: e.target.value })} maxLength={255} />
          </Field>
          <Field label="Diperlukan pada" hint="Kosong = segera">
            <Input type="datetime-local" value={f.diperlukan_at} min={toInputDateTime()} onChange={(e) => setF({ ...f, diperlukan_at: e.target.value })} />
          </Field>
          <FormGrid cols={2}>
            <Field label="Hb (g/dL)" error={errAngka.hb}>
              <AngkaInput value={f.hb} onChange={(v) => setF({ ...f, hb: v })} invalid={!!errAngka.hb} placeholder="mis. 12,5" />
            </Field>
            <Field label="Trombosit (rb/µL)" error={errAngka.trombosit}>
              <AngkaInput value={f.trombosit} onChange={(v) => setF({ ...f, trombosit: v })} invalid={!!errAngka.trombosit} />
            </Field>
          </FormGrid>
          <Field label="Dokter peminta" hint="Kosong = DPJP / dokter yang login">
            <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: "DOKTER" }} value={f.dokter_id} onChange={(v) => setF({ ...f, dokter_id: v })} placeholder="Cari dokter" />
          </Field>
        </FormGrid>
        <div className="flex flex-wrap gap-4">
          <Checkbox checked={f.riwayat_transfusi} onChange={(e) => setF({ ...f, riwayat_transfusi: e.target.checked })} label="Pernah transfusi" />
          <Checkbox checked={f.riwayat_reaksi} onChange={(e) => setF({ ...f, riwayat_reaksi: e.target.checked })} label="Pernah reaksi transfusi" />
          <Checkbox checked={f.riwayat_hamil} onChange={(e) => setF({ ...f, riwayat_hamil: e.target.checked })} label="Pernah hamil / abortus" />
        </div>
      </div>
    </Modal>
  );
}

function PermintaanTab({ bolehMinta }: { bolehMinta: boolean }) {
  const [f, setF] = useUrlState({ status: "AKTIF", q: "", dari: "", sampai: "" });
  const { data = [], isLoading, error, refetch } = usePermintaanList(f);
  const [detail, setDetail] = useState<number | null>(null);
  const [baru, setBaru] = useState(false);
  const columns: Column<Permintaan>[] = [
    {
      key: "no",
      header: "No. / waktu",
      cell: (r) => (
        <div>
          <p className="font-mono text-xs font-semibold">{r.no_permintaan}</p>
          <p className="text-xs text-muted">{tanggalJam(r.created_at)}</p>
        </div>
      ),
    },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div>
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">
            RM {r.no_rm} · {r.unit_nama}
          </p>
        </div>
      ),
    },
    {
      key: "komponen",
      header: "Komponen",
      cell: (r) => (
        <span>
          <b>{r.komponen_kode}</b> × {r.jumlah_kantong}
        </span>
      ),
    },
    { key: "gol", header: "Golongan", cell: (r) => golRh(r.golongan_pasien, r.rhesus_pasien), hideOnMobile: true },
    { key: "urgensi", header: "Urgensi", cell: (r) => (r.urgensi === "BIASA" ? <span className="text-muted">Biasa</span> : <Badge tone={r.urgensi === "CITO" ? "danger" : "warning"}>{LABEL_URGENSI[r.urgensi]}</Badge>) },
    {
      key: "prog",
      header: "Diserahkan",
      cell: (r) => (
        <span className="tabular">
          {r.jumlah_diserahkan}/{r.jumlah_kantong}
          {Number(r.jumlah_reaksi) > 0 && (
            <Badge tone="danger" className="ml-2">
              Reaksi
            </Badge>
          )}
        </span>
      ),
    },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PERMINTAAN} /> },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <Field label="Status" className="w-52">
          <Select
            value={f.status}
            onChange={(e) => setF({ status: e.target.value })}
            options={[
              { value: "AKTIF", label: "Aktif (diproses / transfusi berjalan)" },
              { value: "", label: "Semua" },
              ...Object.entries(STATUS_PERMINTAAN).map(([value, v]) => ({ value, label: v.label })),
            ]}
          />
        </Field>
        <Field label="Dari" className="w-40">
          <Input type="date" value={f.dari} onChange={(e) => setF({ dari: e.target.value })} />
        </Field>
        <Field label="Sampai" className="w-40">
          <Input type="date" value={f.sampai} onChange={(e) => setF({ sampai: e.target.value })} />
        </Field>
        <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Cari nama / No. RM / No. permintaan" className="w-full sm:w-72" />
        {bolehMinta && (
          <Button className="ml-auto" icon={<Plus />} onClick={() => setBaru(true)}>
            Permintaan Baru
          </Button>
        )}
      </div>
      <DataTable
        columns={columns}
        rows={data}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        onRowClick={(r) => setDetail(r.id)}
        rowClassName={(r) => (r.urgensi === "CITO" && ["DIMINTA", "DIPROSES", "SIAP"].includes(r.status) ? "bg-danger-soft/40" : undefined)}
        empty={<EmptyState icon={<Droplet />} title="Tidak ada permintaan darah" />}
      />
      <PermintaanBaru open={baru} onOpenChange={setBaru} onCreated={setDetail} />
      <PermintaanDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </Card>
  );
}

// =============================================================================
// STOK KANTONG
// =============================================================================
type BarisTerima = { no_kantong: string; komponen_id: string; golongan: Golongan | ""; rhesus: Rhesus | ""; volume_ml: number | ""; tgl_aftap: string; tgl_kedaluwarsa: string; lolos_imltd: boolean };
const BARIS_KOSONG: BarisTerima = { no_kantong: "", komponen_id: "", golongan: "", rhesus: "", volume_ml: "", tgl_aftap: "", tgl_kedaluwarsa: "", lolos_imltd: true };

function TerimaKantong({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const action = useBdAction();
  const komponen = useKomponen();
  const [head, setHead] = useState({ sumber: "", no_dokumen: "" });
  const [rows, setRows] = useState<BarisTerima[]>([{ ...BARIS_KOSONG }]);
  const set = (i: number, patch: Partial<BarisTerima>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const simpan = async () => {
    if (!head.sumber.trim()) return toast.error("Isi UTD asal");
    const bad = rows.findIndex((r) => !r.no_kantong.trim() || !r.komponen_id || !r.golongan || !r.rhesus || !r.tgl_kedaluwarsa);
    if (bad >= 0) return toast.error(`Baris ${bad + 1}: lengkapi no. kantong, komponen, golongan, rhesus & kedaluwarsa`);
    const volSalah = rows.findIndex((r) => r.volume_ml !== "" && !(r.volume_ml > 0));
    if (volSalah >= 0) return toast.error(`Baris ${volSalah + 1}: volume (mL) tidak valid`);
    try {
      const r = (await action.mutateAsync({
        path: "/bank-darah/kantong/terima",
        body: {
          sumber: head.sumber.trim(),
          no_dokumen: head.no_dokumen || null,
          kantong: rows.map((x) => ({ no_kantong: x.no_kantong.trim(), komponen_id: Number(x.komponen_id), golongan: x.golongan, rhesus: x.rhesus, volume_ml: x.volume_ml === "" ? null : x.volume_ml, tgl_aftap: x.tgl_aftap || null, tgl_kedaluwarsa: x.tgl_kedaluwarsa, lolos_imltd: x.lolos_imltd })),
        },
      })) as { jumlah: number };
      toast.success(`${r.jumlah} kantong diterima`);
      setRows([{ ...BARIS_KOSONG }]);
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };
  const komponenOpt = (komponen.data?.data ?? []).filter((k) => k.aktif).map((k) => ({ value: String(k.id), label: k.kode }));
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="Penerimaan Kantong dari UTD"
      description="Hanya kantong yang lolos uji saring IMLTD (non-reaktif) dari UTD yang boleh diterima. Pindai barcode kantong ke kolom No. kantong."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button loading={action.isPending} onClick={simpan}>
            Simpan {rows.length} Kantong
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="UTD asal" required>
            <Input value={head.sumber} onChange={(e) => setHead({ ...head, sumber: e.target.value })} maxLength={120} placeholder="UTD PMI Kota ..." />
          </Field>
          <Field label="No. surat jalan / serah terima">
            <Input value={head.no_dokumen} onChange={(e) => setHead({ ...head, no_dokumen: e.target.value })} maxLength={60} />
          </Field>
        </FormGrid>
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-xl border border-border p-2 sm:grid-cols-9">
              <Field label="No. kantong" className="col-span-2">
                <Input value={r.no_kantong} onChange={(e) => set(i, { no_kantong: e.target.value.toUpperCase() })} maxLength={40} />
              </Field>
              <Field label="Komponen">
                <Select value={r.komponen_id} onChange={(e) => set(i, { komponen_id: e.target.value })} placeholder="—" options={komponenOpt} />
              </Field>
              <Field label="Gol.">
                <Select value={r.golongan} onChange={(e) => set(i, { golongan: e.target.value as Golongan })} placeholder="—" options={GOLONGAN.map((g) => ({ value: g, label: g }))} />
              </Field>
              <Field label="Rh">
                <Select value={r.rhesus} onChange={(e) => set(i, { rhesus: e.target.value as Rhesus })} placeholder="—" options={RH_OPTIONS} />
              </Field>
              <Field label="mL">
                <AngkaInput bulat value={r.volume_ml} onChange={(v) => set(i, { volume_ml: v })} invalid={r.volume_ml !== "" && !(r.volume_ml > 0)} />
              </Field>
              <Field label="Aftap">
                <Input type="date" value={r.tgl_aftap} max={toInputDate()} onChange={(e) => set(i, { tgl_aftap: e.target.value })} />
              </Field>
              <Field label="Kedaluwarsa">
                <Input type="date" value={r.tgl_kedaluwarsa} onChange={(e) => set(i, { tgl_kedaluwarsa: e.target.value })} />
              </Field>
              <div className="flex h-10 items-center justify-between gap-1">
                <Checkbox checked={r.lolos_imltd} onChange={(e) => set(i, { lolos_imltd: e.target.checked })} label="IMLTD (−)" />
                <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus baris" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setRows([...rows, { ...BARIS_KOSONG, komponen_id: rows.at(-1)?.komponen_id ?? "", tgl_kedaluwarsa: rows.at(-1)?.tgl_kedaluwarsa ?? "" }])}>
            Tambah Baris
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function StokTab({ bolehKelola }: { bolehKelola: boolean }) {
  const stok = useStok();
  const komponen = useKomponen();
  const action = useBdAction();
  const [f, setF] = useUrlState({ kstatus: "TERSEDIA,DICADANGKAN,KEDALUWARSA", komponen_id: "", golongan: "", kq: "", kpage: "1" });
  const { data, isLoading, error, refetch } = useKantongList({ status: f.kstatus, komponen_id: f.komponen_id, golongan: f.golongan, q: f.kq, page: Number(f.kpage) || 1 });
  const [terima, setTerima] = useState(false);
  const [keluar, setKeluar] = useState<{ kantong: Kantong; aksi: "MUSNAHKAN" | "KEMBALIKAN"; alasan: string; no_berita_acara: string } | null>(null);

  const matriks = (stok.data ?? []).reduce<Record<string, { nama: string; sel: Record<string, number>; segera: number; total: number }>>((acc, r) => {
    const k = (acc[r.komponen_kode] ??= { nama: r.komponen_nama, sel: {}, segera: 0, total: 0 });
    const key = `${r.golongan}${r.rhesus}`;
    k.sel[key] = (k.sel[key] ?? 0) + Number(r.tersedia);
    k.segera += Number(r.segera_kedaluwarsa);
    k.total += Number(r.tersedia);
    return acc;
  }, {});
  const kolom = GOLONGAN.flatMap((g) => [`${g}+`, `${g}-`]);
  const totalKedaluwarsa = (stok.data ?? []).reduce((s, r) => s + Number(r.kedaluwarsa), 0);

  const columns: Column<Kantong>[] = [
    { key: "no", header: "No. kantong", cell: (r) => <span className="font-mono font-semibold">{r.no_kantong}</span> },
    { key: "komp", header: "Komponen", cell: (r) => r.komponen_kode },
    { key: "gol", header: "Golongan", cell: (r) => golRh(r.golongan, r.rhesus) },
    { key: "vol", header: "Volume", cell: (r) => (r.volume_ml ? `${r.volume_ml} mL` : "-"), hideOnMobile: true },
    {
      key: "ed",
      header: "Kedaluwarsa",
      cell: (r) => (
        <span className={r.sisa_hari <= 3 && ["TERSEDIA", "DICADANGKAN"].includes(r.status) ? "font-semibold text-danger" : undefined}>
          {tanggal(r.tgl_kedaluwarsa)}
          {["TERSEDIA", "DICADANGKAN"].includes(r.status) && <span className="ml-1 text-xs text-muted">({r.sisa_hari} hr)</span>}
        </span>
      ),
    },
    { key: "sumber", header: "Sumber", cell: (r) => <span className="text-xs">{r.sumber}{r.no_dokumen ? ` · ${r.no_dokumen}` : ""}</span>, hideOnMobile: true },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <div>
          <StatusBadge status={r.status} map={STATUS_KANTONG} />
          {r.no_permintaan && <p className="mt-0.5 font-mono text-[11px] text-muted">{r.no_permintaan}</p>}
        </div>
      ),
    },
    ...(bolehKelola
      ? [
          {
            key: "aksi",
            header: "",
            className: "w-24",
            cell: (r: Kantong) =>
              ["TERSEDIA", "KEDALUWARSA"].includes(r.status) ? (
                <div className="flex justify-end gap-1">
                  <Button size="icon-sm" variant="ghost" aria-label={`Kembalikan ${r.no_kantong} ke UTD`} title="Kembalikan ke UTD" onClick={() => setKeluar({ kantong: r, aksi: "KEMBALIKAN", alasan: "", no_berita_acara: "" })}>
                    <Undo2 />
                  </Button>
                  <Button size="icon-sm" variant="danger-ghost" aria-label={`Musnahkan ${r.no_kantong}`} title="Musnahkan" onClick={() => setKeluar({ kantong: r, aksi: "MUSNAHKAN", alasan: r.status === "KEDALUWARSA" ? "Kedaluwarsa" : "", no_berita_acara: "" })}>
                    <Trash2 />
                  </Button>
                </div>
              ) : null,
          } satisfies Column<Kantong>,
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="Stok tersedia per golongan"
          description="Kantong TERSEDIA (belum dicadangkan). Merah = ada kantong kedaluwarsa ≤ 3 hari."
          actions={
            bolehKelola && (
              <Button icon={<PackagePlus />} onClick={() => setTerima(true)}>
                Terima dari UTD
              </Button>
            )
          }
        />
        {stok.isLoading ? (
          <Skeleton className="h-32" />
        ) : !Object.keys(matriks).length ? (
          <EmptyState icon={<Droplet />} title="Stok kosong" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="py-1 text-left">Komponen</th>
                  {kolom.map((k) => (
                    <th key={k} className="px-2 text-center">
                      {k.replace("-", "−")}
                    </th>
                  ))}
                  <th className="px-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {Object.entries(matriks).map(([kode, m]) => (
                  <tr key={kode}>
                    <td className="py-1.5">
                      <b>{kode}</b> <span className="text-xs text-muted">{m.nama}</span>
                      {m.segera > 0 && (
                        <Badge tone="danger" className="ml-2">
                          {m.segera} segera ED
                        </Badge>
                      )}
                    </td>
                    {kolom.map((k) => (
                      <td key={k} className={`tabular px-2 text-center ${m.sel[k] ? "font-semibold" : "text-subtle"}`}>
                        {m.sel[k] ?? 0}
                      </td>
                    ))}
                    <td className="tabular px-2 text-right font-bold">{m.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {totalKedaluwarsa > 0 && (
          <p className="mt-3 flex items-center gap-2 text-sm text-danger">
            <AlertTriangle className="size-4" /> {totalKedaluwarsa} kantong kedaluwarsa menunggu pemusnahan / pengembalian ke UTD.
          </p>
        )}
      </Card>

      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-56">
            <Select
              value={f.kstatus}
              onChange={(e) => setF({ kstatus: e.target.value, kpage: "1" })}
              options={[{ value: "TERSEDIA,DICADANGKAN,KEDALUWARSA", label: "Di penyimpanan" }, { value: "", label: "Semua" }, ...Object.entries(STATUS_KANTONG).map(([value, v]) => ({ value, label: v.label }))]}
            />
          </Field>
          <Field label="Komponen" className="w-40">
            <Select value={f.komponen_id} onChange={(e) => setF({ komponen_id: e.target.value, kpage: "1" })} placeholder="Semua" options={(komponen.data?.data ?? []).map((k) => ({ value: String(k.id), label: k.kode }))} />
          </Field>
          <Field label="Golongan" className="w-28">
            <Select value={f.golongan} onChange={(e) => setF({ golongan: e.target.value, kpage: "1" })} placeholder="Semua" options={GOLONGAN.map((g) => ({ value: g, label: g }))} />
          </Field>
          <SearchInput value={f.kq} onChange={(kq) => setF({ kq, kpage: "1" })} placeholder="No. kantong / dokumen / UTD" className="w-full sm:w-64" shortcut={false} />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<Droplet />} title="Tidak ada kantong" />} />
        <Pagination meta={data?.meta} onPageChange={(p) => setF({ kpage: String(p) })} className="p-4" />
      </Card>

      <TerimaKantong open={terima} onOpenChange={setTerima} />
      <Modal
        open={keluar !== null}
        onOpenChange={(o) => !o && setKeluar(null)}
        title={keluar ? `${keluar.aksi === "MUSNAHKAN" ? "Musnahkan" : "Kembalikan ke UTD"} — ${keluar.kantong.no_kantong}` : ""}
        description={keluar?.aksi === "MUSNAHKAN" ? "Pemusnahan kantong darah dicatat dengan berita acara (limbah infeksius)." : "Kantong dikembalikan ke UTD asal."}
        footer={
          <>
            <Button variant="ghost" onClick={() => setKeluar(null)}>
              Batal
            </Button>
            <Button
              variant={keluar?.aksi === "MUSNAHKAN" ? "danger" : "primary"}
              loading={action.isPending}
              onClick={async () => {
                if (!keluar || keluar.alasan.trim().length < 3) return toast.error("Isi alasan");
                try {
                  await action.mutateAsync({ path: `/bank-darah/kantong/${keluar.kantong.id}/keluarkan`, body: { aksi: keluar.aksi, alasan: keluar.alasan.trim(), no_berita_acara: keluar.no_berita_acara || null } });
                  toast.success("Status kantong diperbarui");
                  setKeluar(null);
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Simpan
            </Button>
          </>
        }
      >
        {keluar && (
          <FormGrid cols={2}>
            <Field label="Alasan" required>
              <Input value={keluar.alasan} onChange={(e) => setKeluar({ ...keluar, alasan: e.target.value })} maxLength={255} />
            </Field>
            <Field label="No. berita acara">
              <Input value={keluar.no_berita_acara} onChange={(e) => setKeluar({ ...keluar, no_berita_acara: e.target.value })} maxLength={60} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

// =============================================================================
// KOMPONEN
// =============================================================================
type FormKomponen = { id?: number; kode: string; nama: string; jenis: JenisKomponen; perlu_crossmatch: boolean; suhu_simpan: string; masa_simpan_hari: number | ""; layanan_id: number | null; layanan_nama?: string; aktif: boolean };

function KomponenTab({ boleh }: { boleh: boolean }) {
  const { data, isLoading, error, refetch } = useKomponen();
  const action = useBdAction();
  const [form, setForm] = useState<FormKomponen | null>(null);
  const simpan = async () => {
    if (!form || !form.kode.trim() || !form.nama.trim()) return toast.error("Kode & nama wajib diisi");
    if (form.masa_simpan_hari !== "" && !(Number.isInteger(form.masa_simpan_hari) && form.masa_simpan_hari >= 0)) return toast.error("Masa simpan harus bilangan bulat (hari)");
    const body = { kode: form.kode.trim(), nama: form.nama.trim(), jenis: form.jenis, perlu_crossmatch: form.perlu_crossmatch, suhu_simpan: form.suhu_simpan || null, masa_simpan_hari: form.masa_simpan_hari === "" ? null : form.masa_simpan_hari, layanan_id: form.layanan_id, aktif: form.aktif };
    try {
      await action.mutateAsync(form.id ? { method: "patch", path: `/bank-darah/komponen/${form.id}`, body } : { path: "/bank-darah/komponen", body });
      toast.success("Komponen tersimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const columns: Column<Komponen>[] = [
    { key: "kode", header: "Kode", className: "w-24", cell: (r) => <b>{r.kode}</b> },
    { key: "nama", header: "Nama", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{LABEL_JENIS[r.jenis]}</p></div> },
    { key: "xm", header: "Crossmatch", cell: (r) => (r.perlu_crossmatch ? <Badge tone="info">Wajib</Badge> : <span className="text-muted">Tidak</span>) },
    { key: "simpan", header: "Penyimpanan", cell: (r) => [r.suhu_simpan, r.masa_simpan_hari != null && `${r.masa_simpan_hari} hari`].filter(Boolean).join(" · ") || "-", hideOnMobile: true },
    { key: "lay", header: "Layanan BPPD", cell: (r) => r.layanan_nama ?? <span className="text-subtle">— tidak ditagihkan —</span>, hideOnMobile: true },
    { key: "aktif", header: "Aktif", cell: (r) => (r.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge>Nonaktif</Badge>) },
    ...(boleh
      ? [
          {
            key: "aksi",
            header: "",
            className: "w-14",
            cell: (r: Komponen) => (
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Ubah ${r.kode}`}
                onClick={() => setForm({ id: r.id, kode: r.kode, nama: r.nama, jenis: r.jenis, perlu_crossmatch: Boolean(r.perlu_crossmatch), suhu_simpan: r.suhu_simpan ?? "", masa_simpan_hari: r.masa_simpan_hari == null ? "" : Number(r.masa_simpan_hari), layanan_id: r.layanan_id, layanan_nama: r.layanan_nama ?? undefined, aktif: Boolean(r.aktif) })}
              >
                <Pencil />
              </Button>
            ),
          } satisfies Column<Komponen>,
        ]
      : []),
  ];
  return (
    <Card padded={false}>
      {boleh && (
        <div className="flex border-b border-border p-4">
          <Button className="ml-auto" icon={<Plus />} onClick={() => setForm({ kode: "", nama: "", jenis: "SEL_DARAH_MERAH", perlu_crossmatch: true, suhu_simpan: "", masa_simpan_hari: "", layanan_id: null, aktif: true })}>
            Komponen Baru
          </Button>
        </div>
      )}
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<Layers />} title="Belum ada komponen" />} />
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? `Ubah Komponen ${form.kode}` : "Komponen Baru"}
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
            <Field label="Kode" required>
              <Input value={form.kode} onChange={(e) => setForm({ ...form, kode: e.target.value.toUpperCase() })} maxLength={20} />
            </Field>
            <Field label="Nama" required>
              <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} maxLength={100} />
            </Field>
            <Field label="Jenis (aturan kecocokan)" required>
              <Select value={form.jenis} onChange={(e) => setForm({ ...form, jenis: e.target.value as JenisKomponen })} options={Object.entries(LABEL_JENIS).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Uji silang serasi">
              <div className="flex h-10 items-center">
                <Switch checked={form.perlu_crossmatch} onChange={(v) => setForm({ ...form, perlu_crossmatch: v })} label={form.perlu_crossmatch ? "Wajib" : "Tidak perlu"} />
              </div>
            </Field>
            <Field label="Suhu simpan">
              <Input value={form.suhu_simpan} onChange={(e) => setForm({ ...form, suhu_simpan: e.target.value })} maxLength={40} placeholder="2–6 °C" />
            </Field>
            <Field label="Masa simpan (hari)" error={form.masa_simpan_hari !== "" && !(Number.isInteger(form.masa_simpan_hari) && form.masa_simpan_hari >= 0) ? "Bilangan bulat ≥ 0" : undefined}>
              <AngkaInput bulat value={form.masa_simpan_hari} onChange={(v) => setForm({ ...form, masa_simpan_hari: v })} invalid={form.masa_simpan_hari !== "" && !(Number.isInteger(form.masa_simpan_hari) && form.masa_simpan_hari >= 0)} trailing="hari" />
            </Field>
            <Field label="Layanan BPPD (tarif)" hint="Ditagihkan saat kantong diserahkan">
              <Combobox<number> endpoint="/master/layanan/options" value={form.layanan_id} initialLabel={form.layanan_nama} onChange={(v) => setForm({ ...form, layanan_id: v })} placeholder="Cari layanan" />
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
// LAPORAN
// =============================================================================
function LaporanTab() {
  const d = new Date();
  const [p, setP] = useState({ dari: toInputDate(new Date(d.getFullYear(), d.getMonth(), 1)), sampai: toInputDate(d) });
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["bank-darah", "pemakaian", p], queryFn: () => api.get<Pemakaian>("/bank-darah/laporan/pemakaian", p) });
  const total = (k: keyof Pemakaian["komponen"][number]) => (data?.komponen ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const unduh = () =>
    data &&
    exportExcel({
      filename: `bank-darah-${p.dari}-${p.sampai}`,
      sheets: [
        {
          name: "Per komponen",
          title: "Laporan Pemakaian Darah",
          subtitle: `${tanggal(p.dari)} – ${tanggal(p.sampai)}`,
          columns: [
            { header: "Kode", key: "kode", width: 8 },
            { header: "Komponen", key: "nama", width: 30 },
            { header: "Permintaan", key: "permintaan", format: "number" },
            { header: "Kantong diminta", key: "kantong_diminta", format: "number" },
            { header: "Diterima dari UTD", key: "diterima", format: "number" },
            { header: "Ditransfusikan", key: "diserahkan", format: "number" },
            { header: "Crossmatch", key: "crossmatch", format: "number" },
            { header: "Rasio C/T", key: "rasio_ct", format: "number" },
            { header: "Reaksi", key: "reaksi", format: "number" },
            { header: "Dimusnahkan", key: "dimusnahkan", format: "number" },
            { header: "Dikembalikan ke UTD", key: "dikembalikan_utd", format: "number" },
          ],
          rows: data.komponen,
        },
        {
          name: "Rincian transfusi",
          columns: [
            { header: "Waktu serah", key: "diserahkan_at", width: 18, format: "date" },
            { header: "No. permintaan", key: "no_permintaan", width: 18 },
            { header: "No. RM", key: "no_rm", width: 12 },
            { header: "Pasien", key: "pasien_nama", width: 26 },
            { header: "Ruang", key: "unit_nama", width: 20 },
            { header: "Komponen", key: "komponen_kode", width: 9 },
            { header: "No. kantong", key: "no_kantong", width: 18 },
            { header: "Gol.", key: "gol", width: 6 },
            { header: "Status", key: "status", width: 13 },
            { header: "Reaksi", key: "reaksi_jenis", width: 24 },
          ],
          rows: data.rinci.map((r) => ({ ...r, gol: `${r.golongan}${r.rhesus}` })),
        },
      ],
    });
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-44">
            <Input type="date" value={p.dari} onChange={(e) => setP({ ...p, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={p.sampai} onChange={(e) => setP({ ...p, sampai: e.target.value })} />
          </Field>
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
              <StatCard label="Kantong ditransfusikan" value={angka(total("diserahkan"))} icon={<Droplet />} />
              <StatCard label="Uji silang serasi" value={angka(total("crossmatch"))} icon={<ClipboardList />} tone="info" />
              <StatCard label="Reaksi transfusi" value={angka(total("reaksi"))} icon={<AlertTriangle />} tone="danger" />
              <StatCard label="Dimusnahkan" value={angka(total("dimusnahkan"))} icon={<Trash2 />} tone="warning" hint="Termasuk kedaluwarsa & tidak layak" />
            </div>
            <Card padded={false}>
              <DataTable
                columns={[
                  { key: "kode", header: "Komponen", cell: (r) => <span><b>{r.kode}</b> <span className="text-xs text-muted">{r.nama}</span></span> },
                  { key: "permintaan", header: "Permintaan", align: "right", cell: (r) => angka(r.permintaan) },
                  { key: "diterima", header: "Diterima", align: "right", cell: (r) => angka(r.diterima) },
                  { key: "diserahkan", header: "Ditransfusikan", align: "right", cell: (r) => angka(r.diserahkan) },
                  { key: "crossmatch", header: "Crossmatch", align: "right", cell: (r) => angka(r.crossmatch) },
                  { key: "ct", header: "Rasio C/T", align: "right", cell: (r) => (r.rasio_ct == null ? "-" : <span className={r.rasio_ct > 2 ? "font-semibold text-warning" : undefined}>{angka(r.rasio_ct, 2)}</span>) },
                  { key: "reaksi", header: "Reaksi", align: "right", cell: (r) => angka(r.reaksi) },
                  { key: "musnah", header: "Dimusnahkan", align: "right", cell: (r) => angka(r.dimusnahkan) },
                ]}
                rows={data.komponen}
                rowKey={(r) => r.id}
              />
              <p className="border-t border-border p-3 text-xs text-muted">Rasio C/T (crossmatch ÷ kantong ditransfusikan) ideal ≤ 2,0 — rasio tinggi menandakan permintaan cadangan berlebih.</p>
            </Card>
          </>
        )
      )}
    </div>
  );
}

export function BankDarahPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "permintaan" });
  return (
    <div className="space-y-6">
      <PageHeader title="Bank Darah" description="Permintaan darah, uji silang serasi, stok kantong dari UTD, serah ke ruangan, dan pemantauan reaksi transfusi (Permenkes 91/2015)." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "permintaan", label: "Permintaan", icon: <ClipboardList /> },
          { value: "stok", label: "Stok Kantong", icon: <Droplet /> },
          { value: "komponen", label: "Komponen", icon: <Layers />, hidden: !can("darah.kelola", "darah.proses") },
          { value: "laporan", label: "Laporan", icon: <Download />, hidden: !can("darah.proses", "darah.kelola") },
        ]}
      >
        <TabPanel value="permintaan" className="pt-5">
          <PermintaanTab bolehMinta={can("darah.minta")} />
        </TabPanel>
        <TabPanel value="stok" className="pt-5">
          <StokTab bolehKelola={can("darah.kelola")} />
        </TabPanel>
        <TabPanel value="komponen" className="pt-5">
          <KomponenTab boleh={can("darah.kelola")} />
        </TabPanel>
        <TabPanel value="laporan" className="pt-5">
          <LaporanTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
