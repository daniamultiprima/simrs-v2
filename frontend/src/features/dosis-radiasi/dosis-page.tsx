"use client";

/**
 * DOSIS RADIASI PASIEN & DRL (N1-12; Perba BAPETEN 4/2020) — rekam dosis per pemeriksaan (manual atau dari
 * gateway DICOM RDSR/HL7), peringatan melebihi DRL, kumulatif per pasien, rekap median/P75 vs DRL per jenis
 * pemeriksaan (bahan DRL lokal/Si-INTAN), konfigurasi DRL & ekspor Si-INTAN.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Gauge, Pencil, Plus, Settings2, TriangleAlert, UserRound } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, toInputDate } from "@/lib/format";
import { downloadFromApi } from "@/lib/download";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { angkaMesinKeIndonesia, parseAngkaKlinis } from "@/lib/standar";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { FilterPeriode, awalBulan, useAksi } from "@/features/mutu-klinis/shared";

const K = "dosis-radiasi";
type Besaran = Record<string, { kolom: string; label: string; satuan: string }>;
type Baris = { order_item_id: number; acsn: string | null; no_order: string; waktu_order: string; layanan_nama: string; dicom_modalitas: string | null; no_rm: string; pasien_nama: string; no_registrasi: string; dosis_id: number | null; modalitas: string | null; ctdivol_mgy: number | null; dlp_mgycm: number | null; dap_gycm2: number | null; waktu_fluoro_detik: number | null; kvp: number | null; mas: number | null; sumber: string | null; melebihi_drl: number | null; catatan: string | null };
type Drl = { id: number; nama: string; modalitas: string; layanan_id: number | null; layanan_nama?: string | null; kelompok_usia: string; besaran: string; nilai: number; sumber: string; aktif: number };
type Item = { item: { order_item_id: number; no_order: string; acsn: string | null; layanan_nama: string; dicom_modalitas: string | null; waktu_order: string; waktu_selesai: string | null; kelompok_usia: string; jenis_kelamin: string }; dosis: Record<string, number | string | null> | null; drl: Drl[]; besaran: Besaran };
type Rekap = { jumlah_pemeriksaan: number; pemeriksaan: { layanan_id: number; layanan_nama: string; modalitas: string; kelompok_usia: string; jumlah: number; melebihi_drl: number; besaran: Record<string, { n: number; median: number | null; p75: number | null; rerata: number | null; satuan: string; drl: number | null; median_melebihi_drl: boolean }> }[] };
type Melebihi = { id: number; order_item_id: number; waktu_pemeriksaan: string; modalitas: string; layanan_nama: string; no_order: string; no_rm: string; pasien_nama: string; sumber: string; catatan: string | null; peringatan: { label: string; nilai: number; drl: number; satuan: string; persen: number }[] | string };
type Kumulatif = { pemeriksaan: (Record<string, string | number | null> & { id: number; layanan_nama: string; no_order: string })[]; kumulatif: Record<string, number>; kumulatif_12_bulan: Record<string, number>; catatan: string };

const KOLOM_FORM: [string, string, string][] = [
  ["ctdivol_mgy", "CTDIvol", "mGy"], ["dlp_mgycm", "DLP", "mGy·cm"], ["dap_gycm2", "DAP / KAP", "Gy·cm²"], ["kerma_ref_mgy", "Kerma titik referensi", "mGy"],
  ["waktu_fluoro_detik", "Waktu fluoroskopi", "detik"], ["kvp", "kVp", "kV"], ["mas", "mAs", "mAs"], ["jumlah_eksposur", "Jumlah eksposur", "kali"], ["berat_badan_kg", "Berat badan", "kg"],
];
const num = (v: unknown) => (v == null || v === "" ? "-" : angka(Number(v), 2));

function InputModal({ itemId, onClose, bolehCatat }: { itemId: number | null; onClose: () => void; bolehCatat: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "item", itemId], queryFn: () => api.get<Item>(`/dosis-radiasi/item/${itemId}`), enabled: Boolean(itemId) });
  const aksi = useAksi(K);
  const [f, setF] = useState<Record<string, string> | null>(null);
  const [siap, setSiap] = useState<number | null>(null);
  if (data && siap !== data.item.order_item_id) {
    setSiap(data.item.order_item_id);
    const d = data.dosis ?? {};
    setF({
      modalitas: String(d.modalitas ?? data.item.dicom_modalitas ?? ""),
      waktu_pemeriksaan: String(d.waktu_pemeriksaan ?? data.item.waktu_selesai ?? data.item.waktu_order).slice(0, 16).replace(" ", "T"),
      catatan: String(d.catatan ?? ""),
      // Nilai server memakai titik desimal ("1.025") → tulis Indonesia ("1,025") agar tidak terbaca ribuan.
      ...Object.fromEntries(KOLOM_FORM.map(([k]) => [k, d[k] == null ? "" : angkaMesinKeIndonesia(String(d[k]))])),
    });
  }
  // Angka format Indonesia ("1.250" = 1250, "12,5" = 12,5). Bentuk ambigu "d.ddd" ditafsirkan paling dekat
  // dengan nilai DRL besaran tsb (parseAngkaKlinis). Kosong → null; teks tidak valid → NaN.
  const nilaiKolom = (k: string): number | null => {
    const t = (f?.[k] ?? "").trim();
    if (!t) return null;
    const acuan = data ? data.drl.filter((r) => data.besaran[r.besaran]?.kolom === k).map((r) => Number(r.nilai)) : [];
    return parseAngkaKlinis(t, acuan) ?? NaN;
  };
  const kolomGalat = f ? KOLOM_FORM.filter(([k]) => { const n = nilaiKolom(k); return n !== null && (!Number.isFinite(n) || n < 0); }).map(([k]) => k) : [];
  // Peringatan DRL langsung di formulir (server memeriksa ulang saat simpan).
  const lewat = data && f ? data.drl.filter((r) => r.modalitas === (f.modalitas || "").toUpperCase()).filter((r) => {
    const kol = data.besaran[r.besaran]?.kolom;
    const n = kol ? nilaiKolom(kol) : null;
    return n !== null && Number.isFinite(n) && n > Number(r.nilai);
  }) : [];
  const simpan = async () => {
    if (!f) return;
    if (!/^[A-Za-z]{2,4}$/.test(f.modalitas)) return toast.error("Isi kode modalitas DICOM (mis. CT, DX, XA)");
    if (kolomGalat.length) return toast.error(`Angka tidak valid: ${KOLOM_FORM.filter(([k]) => kolomGalat.includes(k)).map(([, l]) => l).join(", ")} (contoh 1.250 atau 12,5)`);
    if (!KOLOM_FORM.slice(0, 7).some(([k]) => f[k].trim() !== "")) return toast.error("Isi minimal satu besaran dosis");
    if (lewat.length && f.catatan.trim().length < 5) return toast.error("Melebihi DRL — isi justifikasi klinis/teknis (min. 5 karakter)");
    const body: Record<string, unknown> = { modalitas: f.modalitas.toUpperCase(), waktu_pemeriksaan: f.waktu_pemeriksaan ? f.waktu_pemeriksaan.replace("T", " ") : undefined, catatan: f.catatan || null };
    for (const [k] of KOLOM_FORM) body[k] = nilaiKolom(k);
    try {
      const r = (await aksi.mutateAsync({ method: "put", path: `/dosis-radiasi/item/${itemId}`, body })) as { peringatan: unknown[] };
      toast[r.peringatan?.length ? "warning" : "success"](r.peringatan?.length ? "Tersimpan — MELEBIHI DRL, tercatat untuk tinjauan PPR" : "Dosis tersimpan");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal open={itemId !== null} onOpenChange={(o) => !o && onClose()} size="xl" title="Rekam dosis radiasi" onSubmit={bolehCatat ? simpan : undefined} footer={<><Button variant="ghost" onClick={onClose}>Tutup</Button>{bolehCatat && <Button type="submit" loading={aksi.isPending}>Simpan</Button>}</>}>
      {isLoading ? <Skeleton className="h-48" /> : error || !data || !f ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-4">
          <DescList cols={3} items={[
            { label: "Pemeriksaan", value: data.item.layanan_nama },
            { label: "Order / ACSN", value: `${data.item.no_order} · ${data.item.acsn ?? "-"}` },
            { label: "Kelompok usia", value: data.item.kelompok_usia === "ANAK" ? "Anak (< 18 th)" : "Dewasa" },
            ...(data.dosis ? [{ label: "Sumber data", value: String(data.dosis.sumber) }] : []),
          ]} />
          {data.drl.length > 0 ? (
            <p className="text-sm text-muted">DRL berlaku: {data.drl.map((d) => `${data.besaran[d.besaran]?.label} ${d.nilai} ${data.besaran[d.besaran]?.satuan} (${d.modalitas}${d.layanan_id ? "" : ", umum"})`).join(" · ")}</p>
          ) : <p className="text-sm text-muted">Belum ada DRL yang dikonfigurasi untuk pemeriksaan/modalitas ini.</p>}
          {lewat.length > 0 && <Alert tone="danger" title="Melebihi DRL">{lewat.map((d) => `${data.besaran[d.besaran]?.label} > ${d.nilai} ${data.besaran[d.besaran]?.satuan}`).join(" · ")}. Isi justifikasi klinis/teknis.</Alert>}
          <FormGrid cols={3}>
            <Field label="Modalitas (DICOM)" required><Input value={f.modalitas} maxLength={4} disabled={!bolehCatat} onChange={(e) => setF({ ...f, modalitas: e.target.value.toUpperCase() })} placeholder="CT / DX / XA" /></Field>
            <Field label="Waktu pemeriksaan"><Input type="datetime-local" value={f.waktu_pemeriksaan} disabled={!bolehCatat} max={toInputDate() + "T23:59"} onChange={(e) => setF({ ...f, waktu_pemeriksaan: e.target.value })} /></Field>
            {KOLOM_FORM.map(([k, l, s]) => <Field key={k} label={`${l} (${s})`} error={kolomGalat.includes(k) ? "Angka tidak valid (contoh 1.250 atau 12,5)" : undefined}><Input inputMode="decimal" autoComplete="off" className="tabular-nums" disabled={!bolehCatat} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/[^\d.,]/g, "") })} /></Field>)}
            <Field label="Catatan / justifikasi" className="sm:col-span-3" required={lewat.length > 0}><Textarea rows={2} maxLength={500} disabled={!bolehCatat} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
          </FormGrid>
        </div>
      )}
    </Modal>
  );
}

function WorklistTab({ bolehCatat }: { bolehCatat: boolean }) {
  const [p, setP] = useUrlState({ dari: awalBulan(), sampai: toInputDate(), status: "BELUM", modalitas: "", q: "", page: "1" });
  const [item, setItem] = useState<number | null>(null);
  const list = useQuery({
    queryKey: [K, "worklist", p],
    queryFn: ({ signal }) => api.list<Baris>("/dosis-radiasi/worklist", { dari: p.dari, sampai: p.sampai, status: p.status, modalitas: p.modalitas || undefined, q: p.q || undefined, page: Number(p.page) || 1 }, signal),
    placeholderData: keepPreviousData,
    enabled: p.dari <= p.sampai,
  });
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <FilterPeriode dari={p.dari} sampai={p.sampai} onChange={(v) => setP({ ...v, page: "1" })} />
          <Field label="Status" className="w-40"><Select value={p.status} onChange={(e) => setP({ status: e.target.value, page: "1" })} options={[{ value: "BELUM", label: "Belum direkam" }, { value: "SUDAH", label: "Sudah direkam" }, { value: "SEMUA", label: "Semua" }]} /></Field>
          <Field label="Modalitas" className="w-28"><Input value={p.modalitas} maxLength={4} placeholder="CT" onChange={(e) => setP({ modalitas: e.target.value.toUpperCase(), page: "1" })} /></Field>
          <SearchInput value={p.q} onChange={(v) => setP({ q: v, page: "1" })} placeholder="No. order / ACSN / RM" className="w-64" />
        </div>
        <DataTable
          columns={[
            { key: "w", header: "Waktu", hideOnMobile: true, cell: (r: Baris) => tanggalJam(r.waktu_order) },
            { key: "p", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.no_order}</p></div> },
            { key: "l", header: "Pemeriksaan", cell: (r) => <div><p>{r.layanan_nama}</p><p className="text-xs text-muted">{r.modalitas ?? r.dicom_modalitas ?? "modalitas ?"} · ACSN {r.acsn ?? "-"}</p></div> },
            { key: "d", header: "Dosis", hideOnMobile: true, cell: (r) => (r.dosis_id ? [r.ctdivol_mgy != null && `CTDIvol ${num(r.ctdivol_mgy)}`, r.dlp_mgycm != null && `DLP ${num(r.dlp_mgycm)}`, r.dap_gycm2 != null && `DAP ${num(r.dap_gycm2)}`, r.waktu_fluoro_detik != null && `Fluoro ${num(r.waktu_fluoro_detik)} dtk`, r.kvp != null && `${num(r.kvp)} kV`].filter(Boolean).join(" · ") || "-" : "-") },
            { key: "s", header: "Status", cell: (r) => (r.dosis_id ? <div className="flex flex-wrap gap-1"><Badge tone="success">{r.sumber}</Badge>{Number(r.melebihi_drl) === 1 && <Badge tone="danger">&gt; DRL</Badge>}</div> : <Badge tone="warning">Belum</Badge>) },
          ]}
          rows={list.data?.data}
          rowKey={(r) => r.order_item_id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(r) => setItem(r.order_item_id)}
          empty={<EmptyState icon={<Gauge />} title="Tidak ada pemeriksaan" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(pg) => setP({ page: String(pg) })} className="p-4" />
      </Card>
      <InputModal itemId={item} onClose={() => setItem(null)} bolehCatat={bolehCatat} />
    </div>
  );
}

function RekapTab({ kelola }: { kelola: boolean }) {
  const [p, setP] = useState({ dari: `${new Date().getFullYear()}-01-01`, sampai: toInputDate(), usia: "" });
  const q = { dari: p.dari, sampai: p.sampai, kelompok_usia: p.usia || undefined };
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "rekap", q], queryFn: ({ signal }) => api.get<Rekap>("/dosis-radiasi/rekap", q, signal), enabled: p.dari <= p.sampai });
  const lebih = useQuery({ queryKey: [K, "melebihi", p.dari, p.sampai], queryFn: ({ signal }) => api.get<Melebihi[]>("/dosis-radiasi/melebihi", { dari: p.dari, sampai: p.sampai }, signal), enabled: p.dari <= p.sampai });
  const ekspor = async () => {
    try {
      await downloadFromApi("/dosis-radiasi/ekspor-si-intan", { dari: p.dari, sampai: p.sampai }, "dosis-si-intan.csv");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <FilterPeriode dari={p.dari} sampai={p.sampai} onChange={(v) => setP({ ...p, ...v })} />
          <Field label="Kelompok usia" className="w-36"><Select value={p.usia} onChange={(e) => setP({ ...p, usia: e.target.value })} placeholder="Semua" options={[{ value: "DEWASA", label: "Dewasa" }, { value: "ANAK", label: "Anak" }]} /></Field>
          {kelola && <Button className="ml-auto" variant="outline" icon={<Download />} onClick={ekspor}>Ekspor Si-INTAN (CSV)</Button>}
        </div>
      </Card>
      {kelola && <Alert tone="info">Format ekspor Si-INTAN berupa CSV kolom umum survei DRL (spesifikasi impor resmi BAPETEN belum dipublikasikan) — sesuaikan saat diunggah/disalin.</Alert>}
      {error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : isLoading || !data ? <Skeleton className="h-48" /> : (
        <Card padded={false}>
          <CardHeader className="p-4 pb-0" title={`Rekap per jenis pemeriksaan (${angka(data.jumlah_pemeriksaan)} pemeriksaan)`} description="ICRP 135: nilai median lokal dibandingkan DRL. Median melebihi DRL = perlu optimisasi protokol." />
          <DataTable
            columns={[
              { key: "l", header: "Pemeriksaan", cell: (r: Rekap["pemeriksaan"][number]) => <div><p className="font-semibold">{r.layanan_nama}</p><p className="text-xs text-muted">{r.modalitas} · {r.kelompok_usia === "ANAK" ? "anak" : "dewasa"} · n={r.jumlah}</p></div> },
              { key: "b", header: "Median / P75 vs DRL", cell: (r) => <div className="space-y-0.5 text-sm">{Object.entries(r.besaran).map(([k, b]) => <p key={k}>{k}: {num(b.median)} / {num(b.p75)} {b.satuan}{b.drl != null ? ` · DRL ${num(b.drl)}` : ""} {b.median_melebihi_drl && <Badge tone="danger">median &gt; DRL</Badge>}</p>)}</div> },
              { key: "m", header: "> DRL", align: "right", cell: (r) => (r.melebihi_drl ? <Badge tone="danger">{r.melebihi_drl}</Badge> : "0") },
            ]}
            rows={data.pemeriksaan}
            rowKey={(r) => `${r.layanan_id}-${r.modalitas}-${r.kelompok_usia}`}
            empty={<EmptyState title="Belum ada rekam dosis pada periode ini" />}
          />
        </Card>
      )}
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Pemeriksaan melebihi DRL" description="Untuk tinjauan Petugas Proteksi Radiasi (PPR). Rekaman dari gateway tanpa justifikasi perlu dilengkapi." />
        <DataTable
          columns={[
            { key: "w", header: "Waktu", cell: (r: Melebihi) => tanggalJam(r.waktu_pemeriksaan) },
            { key: "p", header: "Pasien / pemeriksaan", cell: (r) => <div><p className="font-semibold">{r.pasien_nama} · RM {r.no_rm}</p><p className="text-xs text-muted">{r.layanan_nama} ({r.modalitas}) · {r.no_order}</p></div> },
            { key: "d", header: "Melebihi", cell: (r) => (typeof r.peringatan === "string" ? (JSON.parse(r.peringatan) as Exclude<Melebihi["peringatan"], string>) : r.peringatan ?? []).map((x) => `${x.label} ${num(x.nilai)} > ${num(x.drl)} ${x.satuan}`).join(" · ") },
            { key: "c", header: "Justifikasi", cell: (r) => r.catatan || <Badge tone="warning">Belum ada</Badge> },
          ]}
          rows={lebih.data}
          rowKey={(r) => r.id}
          loading={lebih.isLoading}
          error={lebih.error ? errorMessage(lebih.error) : null}
          onRetry={() => lebih.refetch()}
          empty={<EmptyState icon={<TriangleAlert />} title="Tidak ada pemeriksaan melebihi DRL" />}
        />
      </Card>
    </div>
  );
}

function PasienTab() {
  const [pid, setPid] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "pasien", pid], queryFn: () => api.get<Kumulatif>(`/dosis-radiasi/pasien/${pid}`), enabled: Boolean(pid) });
  return (
    <div className="space-y-4 pt-4">
      <Card><Field label="Pasien" className="max-w-md"><Combobox<number> endpoint="/pasien/options" minChars={2} value={pid} onChange={(v) => setPid(v)} placeholder="Cari nama / No. RM" /></Field></Card>
      {!pid ? <EmptyState icon={<UserRound />} title="Pilih pasien untuk melihat dosis kumulatif" /> : error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : isLoading || !data ? <Skeleton className="h-48" /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Pemeriksaan tercatat" value={angka(data.kumulatif.jumlah_pemeriksaan)} hint={`${data.kumulatif.jumlah_ct} CT · 12 bln: ${data.kumulatif_12_bulan.jumlah_pemeriksaan}`} icon={<Gauge />} />
            <StatCard label="DLP total (mGy·cm)" value={num(data.kumulatif.dlp_total_mgycm)} hint={`12 bln: ${num(data.kumulatif_12_bulan.dlp_total_mgycm)}`} icon={<Gauge />} tone="info" />
            <StatCard label="DAP total (Gy·cm²)" value={num(data.kumulatif.dap_total_gycm2)} hint={`12 bln: ${num(data.kumulatif_12_bulan.dap_total_gycm2)}`} icon={<Gauge />} tone="accent" />
            <StatCard label="Fluoroskopi total (detik)" value={num(data.kumulatif.waktu_fluoro_total_detik)} hint={`${data.kumulatif.melebihi_drl} pemeriksaan > DRL`} icon={<Gauge />} tone="warning" />
          </div>
          <Alert tone="info">{data.catatan}</Alert>
          <Card padded={false}>
            <DataTable
              columns={[
                { key: "w", header: "Waktu", cell: (r: Kumulatif["pemeriksaan"][number]) => tanggalJam(String(r.waktu_pemeriksaan)) },
                { key: "l", header: "Pemeriksaan", cell: (r) => `${r.layanan_nama} (${r.modalitas})` },
                { key: "d", header: "Dosis", cell: (r) => [r.ctdivol_mgy != null && `CTDIvol ${num(r.ctdivol_mgy)} mGy`, r.dlp_mgycm != null && `DLP ${num(r.dlp_mgycm)}`, r.dap_gycm2 != null && `DAP ${num(r.dap_gycm2)}`, r.waktu_fluoro_detik != null && `${num(r.waktu_fluoro_detik)} dtk`].filter(Boolean).join(" · ") || "-" },
                { key: "s", header: "", cell: (r) => (Number(r.melebihi_drl) === 1 ? <Badge tone="danger">&gt; DRL</Badge> : null) },
              ]}
              rows={data.pemeriksaan}
              rowKey={(r) => r.id}
              empty={<EmptyState title="Belum ada rekam dosis untuk pasien ini" />}
            />
          </Card>
        </>
      )}
    </div>
  );
}

const DRL_KOSONG = { id: 0, nama: "", modalitas: "CT", layanan_id: null as number | null, kelompok_usia: "DEWASA", besaran: "CTDIVOL", nilai: "" as number | "", sumber: "", aktif: true };
function DrlTab() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "drl"], queryFn: () => api.get<Drl[]>("/dosis-radiasi/drl") });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [f, setF] = useState<typeof DRL_KOSONG | null>(null);
  const simpan = async () => {
    if (!f) return;
    if (!f.nama.trim() || !f.sumber.trim() || f.nilai === "" || !Number.isFinite(f.nilai) || f.nilai <= 0) return toast.error("Lengkapi nama, nilai (> 0, contoh 1.000 atau 12,5) & sumber DRL");
    const body = { nama: f.nama, modalitas: f.modalitas, layanan_id: f.layanan_id, kelompok_usia: f.kelompok_usia, besaran: f.besaran, nilai: f.nilai, sumber: f.sumber, aktif: f.aktif };
    try {
      await aksi.mutateAsync(f.id ? { method: "patch", path: `/dosis-radiasi/drl/${f.id}`, body } : { path: "/dosis-radiasi/drl", body });
      toast.success("DRL disimpan");
      setF(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-4 pt-4">
      <Alert tone="info">Isi DRL dari publikasi DRL nasional BAPETEN (Si-INTAN) atau DRL lokal RS. Tidak ada nilai bawaan. DRL khusus pemeriksaan didahulukan dari DRL umum modalitas.</Alert>
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Konfigurasi DRL" actions={<Button icon={<Plus />} onClick={() => setF({ ...DRL_KOSONG })}>DRL</Button>} />
        {error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
          <DataTable
            columns={[
              { key: "n", header: "Nama", cell: (d: Drl) => <div><p className="font-semibold">{d.nama}</p><p className="text-xs text-muted">{d.layanan_nama ?? "Semua pemeriksaan modalitas ini"}</p></div> },
              { key: "m", header: "Modalitas / usia", cell: (d) => `${d.modalitas} · ${d.kelompok_usia.toLowerCase()}` },
              { key: "b", header: "Besaran", cell: (d) => `${d.besaran} ${angka(Number(d.nilai), 3)}` },
              { key: "s", header: "Sumber", hideOnMobile: true, cell: (d) => d.sumber },
              { key: "a", header: "", cell: (d) => <div className="flex gap-1">{!d.aktif && <Badge>nonaktif</Badge>}<Button size="icon-sm" variant="ghost" aria-label="Ubah" icon={<Pencil />} onClick={() => setF({ id: d.id, nama: d.nama, modalitas: d.modalitas, layanan_id: d.layanan_id, kelompok_usia: d.kelompok_usia, besaran: d.besaran, nilai: Number(d.nilai), sumber: d.sumber, aktif: Boolean(d.aktif) })} /><Button size="sm" variant="danger-ghost" onClick={async () => { if (await confirm({ title: `Hapus DRL ${d.nama}?`, tone: "danger" })) { try { await aksi.mutateAsync({ method: "delete", path: `/dosis-radiasi/drl/${d.id}` }); toast.success("DRL dihapus"); } catch (e) { toastGagal(e); } } }}>Hapus</Button></div> },
            ]}
            rows={data}
            rowKey={(d) => d.id}
            loading={isLoading}
            empty={<EmptyState icon={<Settings2 />} title="Belum ada DRL" />}
          />
        )}
      </Card>
      <Modal open={Boolean(f)} onOpenChange={(o) => !o && setF(null)} title={f?.id ? "Ubah DRL" : "DRL baru"} onSubmit={simpan} footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {f && (
          <FormGrid cols={2}>
            <Field label="Nama" required className="sm:col-span-2"><Input value={f.nama} maxLength={150} placeholder="mis. CT kepala non-kontras dewasa" onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
            <Field label="Modalitas (DICOM)" required><Input value={f.modalitas} maxLength={4} onChange={(e) => setF({ ...f, modalitas: e.target.value.toUpperCase() })} /></Field>
            <Field label="Jenis pemeriksaan (opsional)"><Combobox<number> endpoint="/master/layanan/options" params={{ kategori: "RADIOLOGI" }} value={f.layanan_id} onChange={(v) => setF({ ...f, layanan_id: v })} placeholder="Semua pemeriksaan" /></Field>
            <Field label="Kelompok usia" required><Select value={f.kelompok_usia} onChange={(e) => setF({ ...f, kelompok_usia: e.target.value })} options={[{ value: "DEWASA", label: "Dewasa" }, { value: "ANAK", label: "Anak" }, { value: "SEMUA", label: "Semua" }]} /></Field>
            <Field label="Besaran" required><Select value={f.besaran} onChange={(e) => setF({ ...f, besaran: e.target.value })} options={[{ value: "CTDIVOL", label: "CTDIvol (mGy)" }, { value: "DLP", label: "DLP (mGy·cm)" }, { value: "DAP", label: "DAP (Gy·cm²)" }, { value: "KERMA_REF", label: "Kerma ref. (mGy)" }, { value: "WAKTU_FLUORO", label: "Waktu fluoroskopi (detik)" }]} /></Field>
            <Field label="Nilai DRL" required hint="Format Indonesia: 1.000 = seribu, 12,5 = dua belas koma lima"><AngkaInput value={f.nilai} onChange={(v) => setF({ ...f, nilai: v })} /></Field>
            <Field label="Sumber" required><Input value={f.sumber} maxLength={150} placeholder="DRL nasional BAPETEN 20xx / DRL lokal" onChange={(e) => setF({ ...f, sumber: e.target.value })} /></Field>
            <div className="flex items-end pb-2"><Checkbox label="Aktif" checked={f.aktif} onChange={(e) => setF({ ...f, aktif: e.target.checked })} /></div>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

export function DosisRadiasiPage() {
  const { can } = useAuth();
  const [t, setT] = useUrlState({ tab: "worklist" });
  const kelola = can("dosis_radiasi.kelola");
  return (
    <div className="space-y-4">
      <PageHeader title="Dosis Radiasi & DRL" description={`Rekam dosis pasien per pemeriksaan (CTDIvol, DLP, DAP, kVp, mAs, fluoroskopi), peringatan DRL, kumulatif pasien & rekap untuk Si-INTAN (Perba BAPETEN 4/2020). Data dari DICOM RDSR/HL7 masuk otomatis lewat gateway.`} />
      <Tabs
        value={t.tab}
        onValueChange={(tab) => setT({ tab })}
        items={[
          { value: "worklist", label: "Rekam dosis" },
          { value: "rekap", label: "Rekap & DRL" },
          { value: "pasien", label: "Kumulatif pasien" },
          { value: "drl", label: "Konfigurasi DRL", hidden: !kelola },
        ]}
      >
        <TabPanel value="worklist"><WorklistTab bolehCatat={can("dosis_radiasi.catat", "dosis_radiasi.kelola")} /></TabPanel>
        <TabPanel value="rekap"><RekapTab kelola={kelola} /></TabPanel>
        <TabPanel value="pasien"><PasienTab /></TabPanel>
        <TabPanel value="drl">{kelola ? <DrlTab /> : null}</TabPanel>
      </Tabs>
    </div>
  );
}
