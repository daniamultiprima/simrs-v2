"use client";

/**
 * CSSD / INSTALASI STERILISASI SENTRAL — tab:
 *   Proses     : papan kerja paket per tahap (terima → cuci → kemas → load) + penerimaan alat kotor
 *   Sterilisasi: uji Bowie-Dick harian, load per mesin, indikator kimia & biologis
 *   Distribusi : pindai No. paket → bukti distribusi ke unit
 *   Recall     : penarikan paket dari load yang indikator biologisnya gagal
 *   Master     : set instrumen (isi), mesin sterilisator, masa simpan kemasan
 *   Laporan    : volume per unit, kinerja indikator, paket kedaluwarsa (Excel)
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Boxes, Droplets, FlaskConical, Inbox, PackageCheck, Plus, Printer, RotateCcw, Settings2, ShieldAlert, Trash2, Truck, Download } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { STATUS_PAKET, bukaCetak, useCssdAction, useKemasan, usePaket, usePaketList, useRingkasanCssd, type Paket, type StatusPaket } from "./api";
import { SterilisasiTab, BowieDickStrip } from "./cssd-steril";
import { DistribusiTab, LaporanTab, MasterTab, RecallTab } from "./cssd-lain";
import { MasaBadge, useUnitOptions } from "./shared";

// =============================================================================
// DETAIL PAKET
// =============================================================================
export function PaketDrawer({ id, onClose, boleh }: { id: number | null; onClose: () => void; boleh: boolean }) {
  const { data: p, isLoading } = usePaket(id);
  const action = useCssdAction();
  const [alasan, setAlasan] = useState("");
  const prosesUlang = async () => {
    if (alasan.trim().length < 3) return toast.error("Isi alasan proses ulang");
    try {
      const r = (await action.mutateAsync({ path: `/cssd/paket/${id}/proses-ulang`, body: { alasan } })) as { no_paket: string };
      toast.success(`Paket baru ${r.no_paket} dibuat untuk diproses ulang`);
      setAlasan("");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} title={p ? `Paket ${p.no_paket}` : "Paket"} description={p?.set_nama}>
      {isLoading || !p ? (
        <p className="text-sm text-muted">Memuat…</p>
      ) : (
        <div className="space-y-5">
          <DescList
            items={[
              { label: "Status", value: <StatusBadge status={p.status} map={STATUS_PAKET} /> },
              { label: "Unit asal", value: p.unit_asal_nama ?? "-" },
              { label: "Kemasan", value: p.kemasan_nama ?? "-" },
              { label: "No. load / lot", value: p.no_load ?? "-" },
              { label: "Tanggal steril", value: tanggalJam(p.tgl_steril) },
              { label: "Kedaluwarsa", value: <MasaBadge p={p} /> },
              { label: "Distribusi", value: p.no_distribusi ? `${p.no_distribusi} → ${p.distribusi_unit_nama}` : "-" },
              { label: "Indikator biologis load", value: p.indikator_biologis ?? (p.load_status === "DIRILIS" ? "Menunggu" : "-") },
            ]}
          />
          {!!p.isi?.length && (
            <div>
              <p className="mb-2 text-sm font-semibold">Isi set (cek kelengkapan)</p>
              <ul className="divide-y divide-border rounded-lg border border-border text-sm">
                {p.isi.map((i, n) => (
                  <li key={n} className="flex justify-between px-3 py-1.5">
                    <span>{i.nama_item}</span>
                    <span className="tabular font-semibold">× {i.jumlah}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="mb-2 text-sm font-semibold">Riwayat (ketertelusuran)</p>
            <ol className="space-y-2 border-l-2 border-border pl-4 text-sm">
              {p.riwayat?.map((r) => (
                <li key={r.id}>
                  <p className="font-semibold">
                    {STATUS_PAKET[r.status as StatusPaket]?.label ?? r.status} <span className="font-normal text-muted">· {tanggalJam(r.waktu)}</span>
                  </p>
                  <p className="text-muted">{[r.keterangan, r.pengguna_nama].filter(Boolean).join(" — ")}</p>
                </li>
              ))}
            </ol>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={<Printer />} onClick={() => bukaCetak(`/cetak/cssd-label?ids=${p.id}`)}>
              Cetak label
            </Button>
          </div>
          {boleh && (p.status === "STERIL" || p.status === "DIDISTRIBUSIKAN") && (
            <Card>
              <p className="mb-2 text-sm font-semibold">Proses ulang (kedaluwarsa / kemasan rusak / basah)</p>
              <div className="flex gap-2">
                <Input value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="Alasan" maxLength={255} />
                <Button variant="outline" icon={<RotateCcw />} loading={action.isPending} onClick={prosesUlang}>
                  Proses ulang
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}
    </Drawer>
  );
}

// =============================================================================
// PENERIMAAN ALAT KOTOR
// =============================================================================
type BarisTerima = { set_id: number | null; jumlah: number | ""; kondisi: "LENGKAP" | "TIDAK_LENGKAP" | "RUSAK"; infeksius: boolean };
const BARIS_KOSONG: BarisTerima = { set_id: null, jumlah: 1, kondisi: "LENGKAP", infeksius: false };
/** Jumlah kemasan per baris: bilangan bulat 1–50 (divalidasi saat simpan, bukan dijepit per ketukan). */
const jumlahSalah = (v: number | "") => !(Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 50);

function PenerimaanModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const units = useUnitOptions();
  const action = useCssdAction();
  const [unitId, setUnitId] = useState<number | null>(null);
  const [penyerah, setPenyerah] = useState("");
  const [baris, setBaris] = useState<BarisTerima[]>([{ ...BARIS_KOSONG }]);
  const ubah = (i: number, v: Partial<BarisTerima>) => setBaris(baris.map((b, n) => (n === i ? { ...b, ...v } : b)));
  const simpan = async () => {
    if (!unitId) return toast.error("Pilih unit asal");
    const items = baris.filter((b) => b.set_id);
    if (!items.length) return toast.error("Isi minimal satu set");
    if (items.some((b) => jumlahSalah(b.jumlah))) return toast.error("Jumlah tiap set harus bilangan bulat 1–50");
    try {
      const r = (await action.mutateAsync({ path: "/cssd/penerimaan", body: { unit_id: unitId, penyerah_nama: penyerah || null, items } })) as { no_terima: string; paket: unknown[] };
      toast.success(`Penerimaan ${r.no_terima}: ${r.paket.length} paket masuk antrean dekontaminasi`);
      onOpenChange(false);
      setBaris([{ ...BARIS_KOSONG }]);
      setPenyerah("");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Penerimaan Alat Kotor"
      description="Catat set yang diserahkan unit. Setiap kemasan mendapat No. paket untuk ketertelusuran."
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Simpan Penerimaan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Unit asal" required>
            <Select value={unitId ?? ""} onChange={(e) => setUnitId(e.target.value ? Number(e.target.value) : null)} options={units.data ?? []} placeholder="— Pilih unit —" />
          </Field>
          <Field label="Diserahkan oleh">
            <Input value={penyerah} onChange={(e) => setPenyerah(e.target.value)} maxLength={100} />
          </Field>
        </FormGrid>
        <div className="space-y-3">
          {baris.map((b, i) => (
            <div key={i} className="grid items-end gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_90px_160px_auto_auto]">
              <Field label="Set / instrumen">
                <Combobox<number> endpoint="/cssd/set/options" value={b.set_id} onChange={(v) => ubah(i, { set_id: v })} placeholder="Cari set" />
              </Field>
              <Field label="Jumlah">
                <AngkaInput bulat value={b.jumlah} onChange={(v) => ubah(i, { jumlah: v })} invalid={jumlahSalah(b.jumlah)} />
              </Field>
              <Field label="Kondisi">
                <Select value={b.kondisi} onChange={(e) => ubah(i, { kondisi: e.target.value as BarisTerima["kondisi"] })} options={[{ value: "LENGKAP", label: "Lengkap" }, { value: "TIDAK_LENGKAP", label: "Tidak lengkap" }, { value: "RUSAK", label: "Ada yang rusak" }]} />
              </Field>
              <Checkbox className="h-10" checked={b.infeksius} onChange={(e) => ubah(i, { infeksius: e.target.checked })} label="Infeksius" />
              <Button size="icon" variant="danger-ghost" aria-label="Hapus baris" disabled={baris.length === 1} onClick={() => setBaris(baris.filter((_, n) => n !== i))}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setBaris([...baris, { ...BARIS_KOSONG }])}>
            Tambah baris
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// =============================================================================
// PROSES (papan kerja)
// =============================================================================
const TAHAP: { status: StatusPaket; label: string }[] = [
  { status: "DITERIMA", label: "Menunggu dekontaminasi" },
  { status: "DICUCI", label: "Menunggu pengemasan" },
  { status: "DIKEMAS", label: "Siap disterilkan" },
  { status: "STERIL", label: "Steril di gudang" },
  { status: "RECALL", label: "Recall" },
];

function ProsesTab({ boleh }: { boleh: boolean }) {
  const [f, setF] = useUrlState({ status: "DITERIMA", q: "" });
  const { data: ring } = useRingkasanCssd();
  const { data = [], isLoading, error, refetch } = usePaketList({ status: f.status, q: f.q });
  const kemasan = useKemasan();
  const action = useCssdAction();
  const [pilih, setPilih] = useState<number[]>([]);
  const [detail, setDetail] = useState<number | null>(null);
  const [terima, setTerima] = useState(false);
  const [dlg, setDlg] = useState<null | "cuci" | "kemas" | "load">(null);
  const [metodeCuci, setMetodeCuci] = useState("WASHER_DISINFECTOR");
  const [kemasKode, setKemasKode] = useState("");
  const [mesinId, setMesinId] = useState<number | null>(null);

  const terpilih = useMemo(() => data.filter((p) => pilih.includes(p.id)), [data, pilih]);
  const semua = data.length > 0 && terpilih.length === data.length;
  const gantiStatus = (status: string) => {
    setPilih([]);
    setF({ status });
  };

  const jalankan = async () => {
    // Hanya paket yang tampil & tercentang (pilihan lama yang tersaring pencarian tidak ikut terkirim).
    const ids = terpilih.map((p) => p.id);
    if (!ids.length) return toast.error("Pilih minimal satu paket");
    try {
      if (dlg === "cuci") await action.mutateAsync({ path: "/cssd/paket/cuci", body: { paket_ids: ids, metode_cuci: metodeCuci } });
      if (dlg === "kemas") await action.mutateAsync({ path: "/cssd/paket/kemas", body: { paket_ids: ids, kemasan: kemasKode || null } });
      if (dlg === "load") {
        if (!mesinId) return toast.error("Pilih mesin sterilisator");
        const r = (await action.mutateAsync({ path: "/cssd/load", body: { mesin_id: mesinId, paket_ids: ids } })) as { no_load: string };
        toast.success(`Load ${r.no_load} dimulai`);
      } else toast.success(`${ids.length} paket diproses`);
      setDlg(null);
      setPilih([]);
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<Paket>[] = [
    {
      key: "pilih",
      header: <Checkbox aria-label="Pilih semua" checked={semua} onChange={(e) => setPilih(e.target.checked ? data.map((p) => p.id) : [])} />,
      className: "w-10",
      cell: (r) => <Checkbox aria-label={`Pilih ${r.no_paket}`} checked={pilih.includes(r.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setPilih(e.target.checked ? [...pilih, r.id] : pilih.filter((x) => x !== r.id))} />,
    },
    { key: "no", header: "No. paket", cell: (r) => <span className="font-mono text-[13px] font-semibold">{r.no_paket}</span> },
    { key: "set", header: "Set", cell: (r) => <div><p className="font-semibold">{r.set_nama}</p><p className="text-xs text-muted">{r.set_kode} · {r.metode_default}</p></div> },
    { key: "asal", header: "Unit asal", cell: (r) => r.unit_asal_nama ?? "-", hideOnMobile: true },
    { key: "kemasan", header: "Kemasan / load", cell: (r) => [r.kemasan_nama, r.no_load].filter(Boolean).join(" · ") || "-", hideOnMobile: true },
    { key: "exp", header: "Kedaluwarsa", cell: (r) => <MasaBadge p={r} /> },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PAKET} /> },
  ];

  const ps = ring?.per_status ?? {};
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Antrean dekontaminasi & kemas" value={(ps.DITERIMA ?? 0) + (ps.DICUCI ?? 0)} icon={<Droplets />} tone="warning" />
        <StatCard label="Steril di gudang" value={ps.STERIL ?? 0} hint={ring ? `${ring.segera_kedaluwarsa} segera kedaluwarsa` : undefined} icon={<PackageCheck />} tone="success" />
        <StatCard label="Load menunggu indikator biologis" value={ring?.load_menunggu_ib ?? 0} icon={<FlaskConical />} tone="info" />
        <StatCard label="Recall terbuka / kedaluwarsa gudang" value={`${ring?.recall_terbuka ?? 0} / ${ring?.kedaluwarsa_gudang ?? 0}`} icon={<ShieldAlert />} tone="danger" />
      </div>
      <BowieDickStrip mesin={ring?.mesin ?? []} boleh={boleh} />

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
          {TAHAP.map((t) => (
            <Button key={t.status} size="sm" variant={f.status === t.status ? "primary" : "outline"} onClick={() => gantiStatus(t.status)}>
              {t.label} <Badge className="ml-1">{ps[t.status] ?? 0}</Badge>
            </Button>
          ))}
          <SearchInput value={f.q} onChange={(q) => { setPilih([]); setF({ q }); }} placeholder="No. paket / set / load" className="w-full sm:ml-auto sm:w-64" shortcut={false} />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <span className="text-sm text-muted">{terpilih.length} dipilih</span>
          {boleh && (
            <Button size="sm" variant="outline" icon={<Inbox />} onClick={() => setTerima(true)}>
              Penerimaan alat kotor
            </Button>
          )}
          {boleh && f.status === "DITERIMA" && (
            <Button size="sm" icon={<Droplets />} disabled={!pilih.length} onClick={() => setDlg("cuci")}>
              Selesai dekontaminasi
            </Button>
          )}
          {boleh && f.status === "DICUCI" && (
            <Button size="sm" icon={<Boxes />} disabled={!pilih.length} onClick={() => setDlg("kemas")}>
              Kemas
            </Button>
          )}
          {boleh && f.status === "DIKEMAS" && (
            <Button size="sm" icon={<FlaskConical />} disabled={!pilih.length} onClick={() => setDlg("load")}>
              Masukkan ke load
            </Button>
          )}
          <Button size="sm" variant="outline" icon={<Printer />} disabled={!terpilih.length} onClick={() => bukaCetak(`/cetak/cssd-label?ids=${terpilih.map((p) => p.id).join(",")}`)}>
            Cetak label
          </Button>
        </div>
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => setDetail(r.id)}
          empty={<EmptyState icon={<PackageCheck />} title="Tidak ada paket pada tahap ini" />}
        />
      </Card>

      <PenerimaanModal open={terima} onOpenChange={setTerima} />
      <PaketDrawer id={detail} onClose={() => setDetail(null)} boleh={boleh} />
      <Modal
        open={dlg !== null}
        onOpenChange={(o) => !o && setDlg(null)}
        title={dlg === "cuci" ? "Selesai Dekontaminasi" : dlg === "kemas" ? "Pengemasan" : "Mulai Load Sterilisasi"}
        description={`${terpilih.length} paket: ${[...new Set(terpilih.map((p) => p.set_nama))].join(", ")}`}
        onSubmit={jalankan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDlg(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {dlg === "cuci" && (
          <Field label="Metode pencucian">
            <Select value={metodeCuci} onChange={(e) => setMetodeCuci(e.target.value)} options={[{ value: "WASHER_DISINFECTOR", label: "Washer disinfector" }, { value: "ULTRASONIK", label: "Ultrasonik" }, { value: "MANUAL", label: "Manual" }]} />
          </Field>
        )}
        {dlg === "kemas" && (
          <Field label="Jenis kemasan" hint="Kosongkan untuk memakai kemasan bawaan setiap set. Masa simpan dihitung dari jenis kemasan.">
            <Select value={kemasKode} onChange={(e) => setKemasKode(e.target.value)} placeholder="— Bawaan set —" options={(kemasan.data ?? []).filter((k) => k.aktif).map((k) => ({ value: k.kode, label: `${k.nama} (${k.masa_hari} hari)` }))} />
          </Field>
        )}
        {dlg === "load" && (
          <div className="space-y-3">
            <Field label="Mesin sterilisator" required hint="Metode mesin harus sama dengan metode set. Sterilisator uap pra-vakum wajib lulus uji Bowie-Dick hari ini.">
              <Combobox<number> endpoint="/cssd/mesin/options" params={{ status: "SIAP" }} value={mesinId} onChange={(v) => setMesinId(v)} placeholder="Pilih mesin" />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function CssdPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "proses" });
  const boleh = can("cssd.proses");
  return (
    <div className="space-y-6">
      <PageHeader title="CSSD — Sterilisasi Sentral" description="Penerimaan alat kotor, dekontaminasi, pengemasan, sterilisasi ber-indikator, distribusi, dan recall yang tertelusur per paket." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "proses", label: "Proses", icon: <Droplets /> },
          { value: "steril", label: "Sterilisasi", icon: <FlaskConical /> },
          { value: "distribusi", label: "Distribusi", icon: <Truck /> },
          { value: "recall", label: "Recall", icon: <AlertTriangle /> },
          { value: "master", label: "Master", icon: <Settings2 />, hidden: !can("cssd.kelola") },
          { value: "laporan", label: "Laporan", icon: <Download /> },
        ]}
      >
        <TabPanel value="proses" className="pt-5">
          <ProsesTab boleh={boleh} />
        </TabPanel>
        <TabPanel value="steril" className="pt-5">
          <SterilisasiTab boleh={boleh} kelola={can("cssd.kelola")} />
        </TabPanel>
        <TabPanel value="distribusi" className="pt-5">
          <DistribusiTab boleh={boleh} />
        </TabPanel>
        <TabPanel value="recall" className="pt-5">
          <RecallTab boleh={boleh} kelola={can("cssd.kelola")} />
        </TabPanel>
        <TabPanel value="master" className="pt-5">
          <MasterTab />
        </TabPanel>
        <TabPanel value="laporan" className="pt-5">
          <LaporanTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
