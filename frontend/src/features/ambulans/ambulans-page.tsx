"use client";

/**
 * AMBULANS / TRANSPORTASI PASIEN — tab:
 *   Order   : papan armada + daftar permintaan; detail → tugaskan armada & kru → berangkat → tiba → selesai (tagihan)
 *   Master  : armada, kru (sopir/perawat/dokter), aturan tarif (flat / per km)
 *   Laporan : pemakaian armada (perjalanan, km, BBM, pendapatan), waktu respon
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ambulance, CircleCheck, Download, MapPin, Navigation, Plus, Printer, RefreshCw, Settings2, Truck, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput, TeleponInput, UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { exportExcel } from "@/lib/export-excel";
import { useUnitOptions } from "@/features/cssd/shared";
import { AmbulansMaster } from "./ambulans-master";
import { LABEL_JENIS_ARMADA, LABEL_JENIS_ORDER, STATUS_ARMADA, STATUS_ORDER, useAmbulansAction, useOrder, useOrderList, usePapan, type JenisOrder, type LaporanAmbulans, type Order } from "./api";
import { formatTelepon } from "@/lib/standar";

const penumpang = (o: Pick<Order, "pasien_nama" | "no_rm" | "nama_penumpang">) => (o.pasien_nama ? `${o.pasien_nama} (RM ${o.no_rm})` : (o.nama_penumpang ?? "-"));
const cetakTugas = (id: number) => window.open(`/cetak/ambulans-tugas/${id}`, "_blank", "noopener");

// =============================================================================
// PERMINTAAN BARU
// =============================================================================
type OrderForm = {
  jenis: JenisOrder;
  prioritas: "BIASA" | "GAWAT_DARURAT";
  pasien_id: number | null;
  kunjungan_id: string;
  nama_penumpang: string;
  no_hp: string;
  alamat_jemput: string;
  alamat_tujuan: string;
  tujuan_faskes: string;
  jarak_km: number | "";
  pemohon_unit_id: string;
  pemohon_nama: string;
  tarif_id: number | null;
  catatan: string;
};
const ORDER_KOSONG: OrderForm = { jenis: "RUJUKAN", prioritas: "BIASA", pasien_id: null, kunjungan_id: "", nama_penumpang: "", no_hp: "", alamat_jemput: "", alamat_tujuan: "", tujuan_faskes: "", jarak_km: "", pemohon_unit_id: "", pemohon_nama: "", tarif_id: null, catatan: "" };

function OrderBaru({ open, onOpenChange, onDibuat }: { open: boolean; onOpenChange: (o: boolean) => void; onDibuat: (id: number) => void }) {
  const [f, setF] = useState<OrderForm>(ORDER_KOSONG);
  const units = useUnitOptions();
  const action = useAmbulansAction();
  const kunj = useQuery({
    queryKey: ["ambulans", "kunjungan-pasien", f.pasien_id],
    queryFn: () => api.get<{ id: number; no_registrasi: string; jenis: string; status: string; unit_nama: string; tagihan_status: string | null }[]>(`/ambulans/kunjungan-pasien/${f.pasien_id}`),
    enabled: Boolean(f.pasien_id),
  });
  const simpan = async () => {
    if (!f.pasien_id && !f.nama_penumpang.trim()) return toast.error("Pilih pasien atau isi nama penumpang");
    if (!f.alamat_jemput.trim() || !f.alamat_tujuan.trim()) return toast.error("Alamat jemput & tujuan wajib diisi");
    if (f.jarak_km !== "" && !(f.jarak_km >= 0)) return toast.error("Perkiraan jarak harus angka, mis. 12,5");
    const body = { ...f, jarak_km: f.jarak_km === "" ? null : f.jarak_km, kunjungan_id: f.kunjungan_id ? Number(f.kunjungan_id) : null, pemohon_unit_id: f.pemohon_unit_id ? Number(f.pemohon_unit_id) : null };
    try {
      const o = (await action.mutateAsync({ path: "/ambulans/order", body })) as Order;
      toast.success(`Permintaan ${o.no_order} dibuat`);
      setF(ORDER_KOSONG);
      onOpenChange(false);
      onDibuat(o.id);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Permintaan Ambulans"
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Jenis" required>
            <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisOrder })} options={Object.entries(LABEL_JENIS_ORDER).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Prioritas">
            <Select value={f.prioritas} onChange={(e) => setF({ ...f, prioritas: e.target.value as OrderForm["prioritas"] })} options={[{ value: "BIASA", label: "Biasa" }, { value: "GAWAT_DARURAT", label: "Gawat darurat" }]} />
          </Field>
          <Field label="Pasien terdaftar" hint="Kosongkan bila penumpang bukan pasien terdaftar">
            <Combobox<number> endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(v) => setF({ ...f, pasien_id: v, kunjungan_id: "" })} placeholder="Cari nama / No. RM" />
          </Field>
          {f.pasien_id ? (
            <Field label="Tagihkan ke kunjungan" hint="Biaya ambulans masuk tagihan kunjungan ini saat order selesai">
              <Select
                value={f.kunjungan_id}
                onChange={(e) => setF({ ...f, kunjungan_id: e.target.value })}
                placeholder="— Tidak ditagihkan ke kunjungan —"
                options={(kunj.data ?? []).map((k) => ({ value: String(k.id), label: `${k.no_registrasi} · ${k.unit_nama}${k.tagihan_status && k.tagihan_status !== "TERBUKA" ? ` (tagihan ${k.tagihan_status})` : ""}` }))}
              />
            </Field>
          ) : (
            <Field label="Nama penumpang">
              <Input value={f.nama_penumpang} onChange={(e) => setF({ ...f, nama_penumpang: e.target.value })} maxLength={120} />
            </Field>
          )}
          <Field label="Alamat jemput" required>
            <Input value={f.alamat_jemput} onChange={(e) => setF({ ...f, alamat_jemput: e.target.value })} maxLength={255} />
          </Field>
          <Field label="Alamat tujuan" required>
            <Input value={f.alamat_tujuan} onChange={(e) => setF({ ...f, alamat_tujuan: e.target.value })} maxLength={255} />
          </Field>
          <Field label="Faskes tujuan">
            <Input value={f.tujuan_faskes} onChange={(e) => setF({ ...f, tujuan_faskes: e.target.value })} maxLength={150} />
          </Field>
          <Field label="Perkiraan jarak (km)" error={f.jarak_km !== "" && !(f.jarak_km >= 0) ? "Isi angka, mis. 12,5" : undefined}>
            <AngkaInput value={f.jarak_km} onChange={(v) => setF({ ...f, jarak_km: v })} invalid={f.jarak_km !== "" && !(f.jarak_km >= 0)} trailing="km" />
          </Field>
          <Field label="No. HP kontak">
            <TeleponInput value={f.no_hp} onChange={(v) => setF({ ...f, no_hp: v })} />
          </Field>
          <Field label="Aturan tarif">
            <Combobox<number> endpoint="/ambulans/tarif/options" value={f.tarif_id} onChange={(v) => setF({ ...f, tarif_id: v })} placeholder="Bisa ditentukan saat penugasan" />
          </Field>
          <Field label="Unit pemohon">
            <Select value={f.pemohon_unit_id} onChange={(e) => setF({ ...f, pemohon_unit_id: e.target.value })} placeholder="—" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
          </Field>
          <Field label="Nama pemohon">
            <Input value={f.pemohon_nama} onChange={(e) => setF({ ...f, pemohon_nama: e.target.value })} maxLength={100} />
          </Field>
        </FormGrid>
        <Field label="Catatan (kondisi pasien, alat yang dibutuhkan)">
          <Textarea value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} rows={2} maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// DETAIL ORDER & ALUR
// =============================================================================
function OrderDrawer({ id, onClose, boleh }: { id: number | null; onClose: () => void; boleh: boolean }) {
  const { data: o } = useOrder(id);
  const action = useAmbulansAction();
  const [armadaId, setArmadaId] = useState<number | null>(null);
  const [kru, setKru] = useState<{ id: number; label: string }[]>([]);
  const [tarifId, setTarifId] = useState<number | null>(null);
  // Odometer "125.000" km: input type=number membacanya 125 → AngkaInput format Indonesia.
  const [km, setKm] = useState<number | "">("");
  const [bbm, setBbm] = useState<{ liter: number | ""; biaya: number | "" }>({ liter: "", biaya: "" });
  const kmSalah = km !== "" && !(km >= 0);
  const literSalah = bbm.liter !== "" && !(bbm.liter >= 0);
  const [alasan, setAlasan] = useState("");
  // Ganti order → kosongkan isian (armada/kru/km order sebelumnya tidak boleh terbawa).
  const [prevId, setPrevId] = useState(id);
  if (prevId !== id) {
    setPrevId(id);
    setArmadaId(null);
    setKru([]);
    setTarifId(null);
    setKm("");
    setBbm({ liter: "", biaya: "" });
    setAlasan("");
  }

  const jalankan = async (aksi: string, body: unknown, pesan: string) => {
    try {
      await action.mutateAsync({ path: `/ambulans/order/${id}/${aksi}`, body });
      toast.success(pesan);
      setKm("");
    } catch (e) {
      toastGagal(e);
    }
  };
  const tugaskan = () => {
    if (!armadaId) return toast.error("Pilih armada");
    if (!kru.length) return toast.error("Pilih kru (minimal satu sopir)");
    void jalankan("tugaskan", { armada_id: armadaId, kru_ids: kru.map((k) => k.id), tarif_id: tarifId ?? o?.tarif_id ?? null }, "Armada & kru ditugaskan");
  };

  return (
    <Drawer open={id !== null} onOpenChange={(v) => !v && onClose()} width="max-w-3xl" title={o ? `Order ${o.no_order}` : "Order ambulans"} description={o ? LABEL_JENIS_ORDER[o.jenis] : undefined}>
      {!o ? (
        <p className="text-sm text-muted">Memuat…</p>
      ) : (
        <div className="space-y-5">
          {o.prioritas === "GAWAT_DARURAT" && o.status !== "SELESAI" && o.status !== "BATAL" && (
            <Alert tone="danger" title="Prioritas gawat darurat">
              Segera tugaskan ambulans gawat darurat dengan kru medis.
            </Alert>
          )}
          <DescList
            items={[
              { label: "Status", value: <StatusBadge status={o.status} map={STATUS_ORDER} /> },
              { label: "Penumpang", value: penumpang(o) },
              { label: "Kunjungan", value: o.no_registrasi ?? "Tidak ditagihkan ke kunjungan" },
              { label: "Kontak", value: o.no_hp ? formatTelepon(o.no_hp) || o.no_hp : "-" },
              { label: "Jemput", value: o.alamat_jemput },
              { label: "Tujuan", value: [o.tujuan_faskes, o.alamat_tujuan].filter(Boolean).join(" — ") },
              { label: "Diminta", value: `${tanggalJam(o.waktu_diminta)}${o.pemohon_unit_nama ? ` · ${o.pemohon_unit_nama}` : ""}` },
              { label: "Armada", value: o.armada_nama ? `${o.no_polisi} — ${o.armada_nama}` : "-" },
              { label: "Kru", value: o.kru?.length ? o.kru.map((k) => `${k.nama} (${k.peran.toLowerCase()})`).join(", ") : "-" },
              { label: "Tarif", value: o.tarif_nama ?? "-" },
              { label: "Perjalanan", value: [o.berangkat_at && `berangkat ${tanggalJam(o.berangkat_at)}`, o.tiba_at && `tiba ${tanggalJam(o.tiba_at)}`, o.kembali_at && `kembali ${tanggalJam(o.kembali_at)}`].filter(Boolean).join(" · ") || "-" },
              { label: "Km (awal → akhir)", value: o.km_awal != null ? `${angka(o.km_awal)} → ${o.km_akhir != null ? angka(o.km_akhir) : "…"}` : `perkiraan ${o.jarak_km != null ? angka(o.jarak_km, 2) : "-"} km` },
              ...(o.status === "SELESAI" ? [{ label: "Biaya", value: `${rupiah(o.total_tarif)} (${angka(o.km_tagih, 2)} km)${o.ditagihkan ? " · masuk tagihan" : ""}` }] : []),
              ...(o.catatan ? [{ label: "Catatan", value: o.catatan }] : []),
              ...(o.alasan_batal ? [{ label: "Alasan batal", value: o.alasan_batal }] : []),
            ]}
          />
          {o.armada_id && (
            <Button variant="outline" icon={<Printer />} onClick={() => cetakTugas(o.id)}>
              Cetak surat tugas / SPJ
            </Button>
          )}

          {boleh && (o.status === "MENUNGGU" || o.status === "DITUGASKAN") && (
            <Card>
              <CardHeader title={o.status === "MENUNGGU" ? "Tugaskan armada & kru" : "Ganti penugasan"} description="Armada harus siap & sesuai jenis (mobil jenazah hanya untuk jenazah). Minimal satu sopir dengan SIM berlaku." />
              <FormGrid cols={2}>
                <Field label="Armada" required>
                  <Combobox<number> endpoint="/ambulans/armada/options" params={{ status: "SIAP" }} value={armadaId} onChange={(v) => setArmadaId(v)} placeholder="Pilih armada siap" />
                </Field>
                <Field label="Aturan tarif">
                  <Combobox<number> endpoint="/ambulans/tarif/options" value={tarifId} onChange={(v) => setTarifId(v)} placeholder={o.tarif_nama ?? "Pilih tarif"} />
                </Field>
                <Field label="Tambah kru">
                  <Combobox<number> endpoint="/ambulans/kru/options" value={null} onChange={(v, opt) => v && !kru.some((k) => k.id === v) && setKru([...kru, { id: v, label: opt?.label ?? String(v) }])} placeholder="Cari sopir / perawat" />
                </Field>
                <div className="flex flex-wrap items-end gap-1.5">
                  {kru.map((k) => (
                    <Badge key={k.id} tone="primary">
                      {k.label}
                      <button type="button" aria-label={`Hapus ${k.label}`} onClick={() => setKru(kru.filter((x) => x.id !== k.id))}>
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              </FormGrid>
              <div className="mt-4 flex justify-end">
                <Button icon={<Truck />} loading={action.isPending} onClick={tugaskan}>
                  Tugaskan
                </Button>
              </div>
            </Card>
          )}

          {boleh && o.status === "DITUGASKAN" && (
            <Card>
              <CardHeader title="Berangkat" description="Isi odometer saat berangkat." />
              <div className="flex gap-2">
                <AngkaInput value={km} onChange={setKm} invalid={kmSalah} trailing="km" placeholder="Km awal (odometer)" aria-label="Km awal (odometer)" />
                <Button icon={<Navigation />} loading={action.isPending} onClick={() => (km === "" ? toast.error("Isi km awal") : kmSalah ? toast.error("Km awal harus angka, mis. 125.000") : jalankan("berangkat", { km_awal: km }, "Ambulans berangkat"))}>
                  Berangkat
                </Button>
              </div>
            </Card>
          )}
          {boleh && o.status === "BERANGKAT" && (
            <Button icon={<MapPin />} loading={action.isPending} onClick={() => jalankan("tiba", {}, "Tiba di tujuan")}>
              Tandai tiba di tujuan
            </Button>
          )}
          {boleh && o.status === "TIBA" && (
            <Card>
              <CardHeader title="Kembali & selesai" description={o.kunjungan_id ? "Biaya dihitung otomatis dan dimasukkan ke tagihan kunjungan." : "Biaya dihitung otomatis (tidak tertaut kunjungan — tagih manual di kasir bila perlu)."} />
              <FormGrid cols={3}>
                <Field label="Km akhir" required error={kmSalah || (km !== "" && o.km_awal != null && km < Number(o.km_awal)) ? `Angka ≥ ${angka(o.km_awal ?? 0)}` : undefined}>
                  <AngkaInput value={km} onChange={setKm} invalid={kmSalah || (km !== "" && o.km_awal != null && km < Number(o.km_awal))} trailing="km" />
                </Field>
                <Field label="BBM (liter)">
                  <AngkaInput value={bbm.liter} onChange={(v) => setBbm({ ...bbm, liter: v })} invalid={literSalah} trailing="L" />
                </Field>
                <Field label="Biaya BBM">
                  <UangInput value={bbm.biaya} onChange={(v) => setBbm({ ...bbm, biaya: v })} />
                </Field>
              </FormGrid>
              <div className="mt-4 flex justify-end">
                <Button
                  icon={<CircleCheck />}
                  loading={action.isPending}
                  onClick={() =>
                    km === ""
                      ? toast.error("Isi km akhir")
                      : kmSalah || literSalah
                        ? toast.error("Isi angka yang valid, mis. 125.300 atau 12,5")
                        : jalankan("selesai", { km_akhir: km, bbm_liter: bbm.liter === "" ? null : bbm.liter, bbm_biaya: bbm.biaya === "" ? null : bbm.biaya }, "Perjalanan selesai")
                  }
                >
                  Selesai
                </Button>
              </div>
            </Card>
          )}
          {boleh && (o.status === "MENUNGGU" || o.status === "DITUGASKAN") && (
            <Card>
              <div className="flex gap-2">
                <Input value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="Alasan pembatalan" maxLength={255} />
                <Button variant="danger-ghost" loading={action.isPending} onClick={() => (alasan.trim().length < 3 ? toast.error("Isi alasan") : jalankan("batal", { alasan }, "Order dibatalkan"))}>
                  Batalkan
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
// ORDER (papan)
// =============================================================================
function OrderTab({ boleh, pesan }: { boleh: boolean; pesan: boolean }) {
  const [f, setF] = useUrlState({ dari: toInputDate(), sampai: toInputDate(), status: "", q: "" });
  const { data, isLoading, error, refetch } = useOrderList(f);
  const papan = usePapan();
  const [baru, setBaru] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const kolom: Column<Order>[] = [
    { key: "no", header: "No. order", cell: (r) => <div><p className="font-mono text-[13px] font-semibold">{r.no_order}</p>{r.prioritas === "GAWAT_DARURAT" && <Badge tone="danger">Gawat darurat</Badge>}</div> },
    { key: "jenis", header: "Jenis", cell: (r) => LABEL_JENIS_ORDER[r.jenis] },
    { key: "pnp", header: "Penumpang", cell: (r) => penumpang(r) },
    { key: "tujuan", header: "Tujuan", cell: (r) => r.tujuan_faskes ?? r.alamat_tujuan, hideOnMobile: true },
    { key: "armada", header: "Armada", cell: (r) => r.no_polisi ?? "-", hideOnMobile: true },
    { key: "waktu", header: "Diminta", cell: (r) => tanggalJam(r.waktu_diminta), hideOnMobile: true },
    { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_ORDER} /> },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Armada" />
        <div className="flex flex-wrap gap-3">
          {papan.data?.armada.map((a) => (
            <div key={a.id} className="rounded-xl border border-border px-3 py-2 text-sm">
              <p className="font-semibold">
                {a.no_polisi} <span className="font-normal text-muted">· {LABEL_JENIS_ARMADA[a.jenis]}</span>
              </p>
              <div className="mt-1 flex items-center gap-2">
                <StatusBadge status={a.status} map={STATUS_ARMADA} />
                {a.order_aktif && <span className="font-mono text-xs text-muted">{a.order_aktif}</span>}
              </div>
            </div>
          ))}
          {!papan.data?.armada.length && <p className="text-sm text-muted">Belum ada armada aktif.</p>}
        </div>
      </Card>
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Dari" className="w-40">
            <Input type="date" value={f.dari} max={f.sampai} onChange={(e) => setF({ dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={f.sampai} min={f.dari} onChange={(e) => setF({ sampai: e.target.value })} />
          </Field>
          <Field label="Status" className="w-40">
            <Select value={f.status} onChange={(e) => setF({ status: e.target.value })} placeholder="Aktif + periode" options={Object.entries(STATUS_ORDER).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="No. order / pasien / tujuan" className="w-full sm:w-60" shortcut={false} />
          {pesan && (
            <Button className="ml-auto" icon={<Plus />} onClick={() => setBaru(true)}>
              Permintaan baru
            </Button>
          )}
        </div>
        <DataTable columns={kolom} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={(r) => setDetail(r.id)} empty={<EmptyState icon={<Ambulance />} title="Tidak ada order ambulans" />} />
      </Card>
      <OrderBaru open={baru} onOpenChange={setBaru} onDibuat={setDetail} />
      <OrderDrawer id={detail} onClose={() => setDetail(null)} boleh={boleh} />
    </div>
  );
}

// =============================================================================
// LAPORAN
// =============================================================================
function LaporanTab() {
  const [p, setP] = useState(() => {
    const d = new Date();
    return { dari: toInputDate(new Date(d.getFullYear(), d.getMonth(), 1)), sampai: toInputDate(d) };
  });
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["ambulans", "laporan", p], queryFn: () => api.get<LaporanAmbulans>("/ambulans/laporan", p), enabled: p.sampai >= p.dari });
  const unduh = () =>
    data &&
    exportExcel({
      filename: `laporan-ambulans-${p.dari}-${p.sampai}`,
      sheets: [
        {
          name: "Per Armada",
          title: "PEMAKAIAN ARMADA AMBULANS",
          subtitle: `Periode ${tanggal(p.dari)} s.d. ${tanggal(p.sampai)}`,
          columns: [
            { header: "No. polisi", key: "no_polisi", width: 14 },
            { header: "Nama", key: "nama", width: 26 },
            { header: "Jenis", key: "jenis", width: 16 },
            { header: "Perjalanan", key: "perjalanan", width: 12, format: "number" },
            { header: "Km tempuh", key: "km_tempuh", width: 12, format: "number" },
            { header: "BBM (liter)", key: "bbm_liter", width: 12, format: "number" },
            { header: "Biaya BBM", key: "bbm_biaya", width: 16, format: "rupiah" },
            { header: "Pendapatan", key: "pendapatan", width: 16, format: "rupiah" },
            { header: "Menit bertugas", key: "menit_bertugas", width: 14, format: "number" },
          ],
          rows: data.per_armada.map((r) => ({ ...r, jenis: LABEL_JENIS_ARMADA[r.jenis as keyof typeof LABEL_JENIS_ARMADA] ?? r.jenis })),
        },
        { name: "Per Jenis", title: "ORDER PER JENIS", columns: [{ header: "Jenis", key: "jenis", width: 18 }, { header: "Order", key: "jumlah", width: 10, format: "number" }, { header: "Selesai", key: "selesai", width: 10, format: "number" }, { header: "Batal", key: "batal", width: 10, format: "number" }, { header: "Respon gawat darurat (menit)", key: "respon_gd_menit", width: 26, format: "number" }], rows: data.per_jenis.map((r) => ({ ...r, jenis: LABEL_JENIS_ORDER[r.jenis as keyof typeof LABEL_JENIS_ORDER] ?? r.jenis })) },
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
              <StatCard label="Order" value={angka(data.total.order_total)} hint={`${angka(data.total.selesai)} selesai · ${angka(data.total.batal)} batal`} icon={<Ambulance />} />
              <StatCard label="Rata-rata waktu respon" value={data.total.rata_respon_menit != null ? `${angka(data.total.rata_respon_menit, 1)} mnt` : "-"} hint="diminta → berangkat" icon={<Navigation />} tone="info" />
              <StatCard label="Km tempuh" value={angka(data.per_armada.reduce((n, a) => n + a.km_tempuh, 0))} icon={<MapPin />} tone="accent" />
              <StatCard label="Pendapatan" value={rupiah(data.per_armada.reduce((n, a) => n + a.pendapatan, 0))} icon={<CircleCheck />} tone="success" />
            </div>
            <Card padded={false}>
              <DataTable
                columns={[
                  { key: "a", header: "Armada", cell: (r) => <div><p className="font-semibold">{r.no_polisi}</p><p className="text-xs text-muted">{r.nama}</p></div> },
                  { key: "p", header: "Perjalanan", align: "right", cell: (r) => angka(r.perjalanan) },
                  { key: "k", header: "Km", align: "right", cell: (r) => angka(r.km_tempuh) },
                  { key: "b", header: "BBM", align: "right", cell: (r) => `${angka(r.bbm_liter, 1)} L · ${rupiah(r.bbm_biaya)}` },
                  { key: "r", header: "Pendapatan", align: "right", cell: (r) => rupiah(r.pendapatan) },
                ]}
                rows={data.per_armada}
                rowKey={(r) => r.id}
                empty={<EmptyState title="Belum ada armada" />}
              />
            </Card>
          </>
        )
      )}
    </div>
  );
}

export function AmbulansPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "order" });
  return (
    <div className="space-y-6">
      <PageHeader title="Ambulans & Transportasi Pasien" description="Permintaan, penugasan armada & kru, catatan perjalanan, penagihan otomatis, dan laporan pemakaian armada." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "order", label: "Order", icon: <Ambulance /> },
          { value: "master", label: "Master", icon: <Settings2 />, hidden: !can("ambulans.kelola") },
          { value: "laporan", label: "Laporan", icon: <Download /> },
        ]}
      >
        <TabPanel value="order" className="pt-5">
          <OrderTab boleh={can("ambulans.tugaskan")} pesan={can("ambulans.pesan", "ambulans.tugaskan")} />
        </TabPanel>
        <TabPanel value="master" className="pt-5">
          <AmbulansMaster />
        </TabPanel>
        <TabPanel value="laporan" className="pt-5">
          <LaporanTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
