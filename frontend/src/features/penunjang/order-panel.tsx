"use client";

/**
 * PANEL ORDER PENUNJANG — ditanam di ruang kerja RME (/kunjungan/[id]).
 *
 * Dokter/perawat:
 *  1. pilih jenis (Lab / Radiologi / Patologi Anatomi / Mikrobiologi / Endoskopi) & unit tujuan
 *  2. centang pemeriksaan (bisa dicari), tandai CITO bila perlu
 *  3. kirim → order langsung muncul di worklist unit penunjang (realtime)
 * Hasil tampil di sini begitu divalidasi; nilai kritis memunculkan peringatan.
 */
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, FlaskConical, Printer, Search, Send, Siren, XCircle } from "lucide-react";
import { api, errorMessage, newIdempotencyKey } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { rupiah, tanggalJam } from "@/lib/format";
import type { Kunjungan, Option } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { useSocketEvent } from "@/hooks/use-socket";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { HasilView } from "./hasil-view";
import { penunjangKeys, STATUS_ORDER, useOrderAction, useOrdersKunjungan, type JenisOrder, type OrderPenunjang } from "./api";
import { JENIS_PENUNJANG, SEMUA_JENIS } from "./jenis";
import { DicomViewerButton } from "./dicom-viewer";
import { PaketKunjunganCard } from "@/features/paket/paket-kunjungan";
import { useDiagnosa } from "@/features/rme/api";

/** Kunjungan terkunci untuk order baru: batal, atau selesai > 48 jam (sama dengan aturan server). */
export function kunjunganTerkunci(k: Pick<Kunjungan, "status" | "waktu_selesai">) {
  if (k.status === "BATAL") return true;
  if (k.status !== "SELESAI" || !k.waktu_selesai) return false;
  return Date.now() - new Date(k.waktu_selesai.replace(" ", "T")).getTime() > 48 * 3_600_000;
}

/** Umur dalam tahun penuh (untuk skrining status kehamilan sebelum pemeriksaan radiologi). */
function umurTahun(tgl?: string | null) {
  if (!tgl) return null;
  const d = new Date(tgl.slice(0, 10));
  const n = new Date();
  return n.getFullYear() - d.getFullYear() - (n < new Date(n.getFullYear(), d.getMonth(), d.getDate()) ? 1 : 0);
}

const STATUS_HAMIL = [
  { value: "Tidak hamil", label: "Tidak hamil" },
  { value: "Mungkin hamil", label: "Mungkin hamil / belum pasti" },
  { value: "Hamil", label: "Hamil" },
];

const STEPS = ["DIMINTA", "DITERIMA", "DIPROSES", "SELESAI"] as const;

/** Garis waktu status order. */
function Timeline({ order }: { order: OrderPenunjang }) {
  if (order.status === "BATAL") return <Badge tone="danger">Dibatalkan</Badge>;
  const idx = order.status === "SAMPEL_DIAMBIL" ? 1 : STEPS.indexOf(order.status as (typeof STEPS)[number]);
  return (
    <ol className="flex items-center gap-1 text-[11px] font-semibold">
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          <span className={cn("grid size-5 place-items-center rounded-full", i <= idx ? "bg-primary-600 text-white" : "bg-surface-3 text-subtle")}>
            {i < idx ? <Check className="size-3" /> : i + 1}
          </span>
          <span className={cn("hidden sm:inline", i <= idx ? "text-fg" : "text-subtle")}>{STATUS_ORDER[s].label}</span>
          {i < STEPS.length - 1 && <span className={cn("mx-1 h-px w-4", i < idx ? "bg-primary-600" : "bg-border-strong")} />}
        </li>
      ))}
    </ol>
  );
}

function OrderForm({ kunjungan, jenisBoleh, onDone }: { kunjungan: Kunjungan; jenisBoleh: JenisOrder[]; onDone: () => void }) {
  const action = useOrderAction();
  const [jenis, setJenis] = useState<JenisOrder>(jenisBoleh[0] ?? "LAB");
  const [unitPilih, setUnitId] = useState<number | "">("");
  const [cito, setCito] = useState(false);
  const [diagnosaInput, setDiagnosa] = useState<string | null>(null); // null = belum diubah → pakai isian otomatis
  const [hamil, setHamil] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const dx = useDiagnosa(kunjungan.id);
  // Isian otomatis: diagnosis primer kunjungan (ICD-10), jika belum ada → keluhan utama.
  const primer = dx.data?.find((d) => d.tipe === "PRIMER") ?? dx.data?.[0];
  const diagnosaOtomatis = primer ? `${primer.icd10_kode} ${primer.icd10_nama}`.slice(0, 255) : (kunjungan.keluhan_utama ?? "").slice(0, 255);
  const diagnosa = diagnosaInput ?? diagnosaOtomatis;
  const u = umurTahun(kunjungan.tanggal_lahir);
  // Proteksi radiasi (justifikasi paparan): perempuan usia subur wajib ditanya status kehamilan.
  const tanyaHamil = jenis === "RADIOLOGI" && kunjungan.jenis_kelamin === "P" && u !== null && u >= 10 && u <= 55;
  const [catatan, setCatatan] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Map<number, Option<number>>>(new Map());
  const q = useDebounce(search, 250);

  const units = useQuery({
    queryKey: ["unit-options", jenis],
    queryFn: () => api.get<Option<number>[]>("/master/unit/options", { jenis }),
    staleTime: 10 * 60_000,
  });
  // Unit efektif: pilihan petugas bila masih valid, jika tidak unit pertama
  // (umumnya RS hanya punya 1 unit per jenis penunjang).
  const unitId: number | "" = units.data?.some((u) => u.value === unitPilih) ? unitPilih : (units.data?.[0]?.value ?? "");

  const layanan = useQuery({
    queryKey: ["layanan-options", jenis, q],
    queryFn: ({ signal }) => api.get<Option<number>[]>("/master/layanan/options", { kategori: jenis, q }, signal),
    staleTime: 5 * 60_000,
  });

  const toggle = (o: Option<number>) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(o.value)) next.delete(o.value);
      else next.set(o.value, o);
      return next;
    });

  const switchJenis = (j: JenisOrder) => {
    setJenis(j);
    setSelected(new Map());
    setSearch("");
  };

  // Klik ganda dikirim dalam satu tick sebelum tombol menjadi "loading" → kunci ref + kunci idempotensi per niat kirim.
  const mengirim = useRef(false);
  const submit = async () => {
    if (mengirim.current) return;
    const e: Record<string, string> = {};
    if (!unitId) e.unit = "Unit tujuan belum dipilih";
    if (!diagnosa.trim()) e.diagnosa_klinis = "Diagnosis klinis / indikasi wajib diisi";
    if (tanyaHamil && !hamil) e.hamil = "Pilih status kehamilan pasien";
    setErrors(e);
    if (Object.keys(e).length) return toast.error(Object.values(e)[0]);
    if (!selected.size) return toast.error("Pilih minimal satu pemeriksaan");
    const catatanKirim = [tanyaHamil ? `[Status kehamilan: ${hamil}]` : "", catatan.trim()].filter(Boolean).join(" ").slice(0, 500);
    mengirim.current = true;
    try {
      const o = await action.mutateAsync({
        idempotencyKey: newIdempotencyKey(),
        path: "/penunjang/order",
        body: { kunjungan_id: kunjungan.id, jenis, unit_tujuan_id: unitId, prioritas: cito ? "CITO" : "RUTIN", diagnosa_klinis: diagnosa.trim(), catatan: catatanKirim || null, items: [...selected.keys()] },
      });
      toast.success(`Order ${o.no_order} terkirim`);
      setSelected(new Map());
      setCatatan("");
      setHamil("");
      setCito(false);
      onDone();
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      mengirim.current = false;
    }
  };

  return (
    <Card>
      <CardHeader title="Order Pemeriksaan Penunjang" description="Order masuk langsung ke worklist unit penunjang tujuan." icon={<Send />} />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {jenisBoleh.map((j) => {
            const Icon = JENIS_PENUNJANG[j].icon;
            return (
              <button
                key={j}
                type="button"
                onClick={() => switchJenis(j)}
                aria-pressed={jenis === j}
                className={cn(
                  "inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-colors",
                  jenis === j ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2",
                )}
              >
                <Icon className="size-4" />
                {JENIS_PENUNJANG[j].label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setCito((c) => !c)}
            aria-pressed={cito}
            className={cn("ml-auto inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-bold", cito ? "border-danger bg-danger text-white" : "border-border-strong text-muted hover:bg-surface-2")}
          >
            <Siren className="size-4" /> CITO
          </button>
        </div>

        <FormGrid cols={2}>
          <Field
            label="Unit tujuan"
            required
            error={errors.unit ?? (units.data && !units.data.length ? `Belum ada unit ${JENIS_PENUNJANG[jenis].label.toLowerCase()} aktif. Tambahkan di Master → Unit.` : undefined)}
          >
            <Select value={unitId} onChange={(e) => setUnitId(e.target.value ? Number(e.target.value) : "")} options={units.data ?? []} placeholder={units.isLoading ? "Memuat..." : "— Pilih —"} invalid={!!errors.unit} />
          </Field>
          <Field label="Diagnosis klinis / indikasi" required error={errors.diagnosa_klinis} hint={diagnosaInput === null && diagnosaOtomatis ? "Terisi otomatis dari diagnosis/keluhan kunjungan — ubah bila perlu." : undefined}>
            <Input value={diagnosa} onChange={(e) => setDiagnosa(e.target.value)} maxLength={255} placeholder="mis. Suspek DHF" invalid={!!errors.diagnosa_klinis} />
          </Field>
          {tanyaHamil && (
            <Field label="Status kehamilan" required error={errors.hamil} hint="Wajib ditanyakan pada perempuan usia subur sebelum paparan radiasi.">
              <Select value={hamil} onChange={(e) => setHamil(e.target.value)} options={STATUS_HAMIL} placeholder="— Pilih —" invalid={!!errors.hamil} />
            </Field>
          )}
        </FormGrid>

        <div className="rounded-xl border border-border">
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 text-subtle" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari pemeriksaan..." className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-subtle" />
          </div>
          <div className="scrollbar-thin grid max-h-64 grid-cols-1 gap-1 overflow-y-auto p-2 sm:grid-cols-2">
            {layanan.isLoading && <Spinner className="col-span-full py-4" />}
            {layanan.data?.map((o) => {
              const on = selected.has(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => toggle(o)}
                  aria-pressed={on}
                  className={cn("flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors", on ? "bg-primary-soft font-semibold text-primary-700 dark:text-primary-300" : "hover:bg-surface-2")}
                >
                  <span className={cn("grid size-4 shrink-0 place-items-center rounded border", on ? "border-primary-600 bg-primary-600 text-white" : "border-border-strong")}>{on && <Check className="size-3" />}</span>
                  <span className="min-w-0 flex-1 truncate">{String(o.nama ?? o.label)}</span>
                  {o.tarif != null && <span className="tabular shrink-0 text-xs text-subtle">{rupiah(o.tarif as number)}</span>}
                </button>
              );
            })}
            {layanan.data?.length === 0 && <p className="col-span-full py-4 text-center text-sm text-muted">Pemeriksaan tidak ditemukan</p>}
          </div>
        </div>

        {selected.size > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {[...selected.values()].map((o) => (
              <button key={o.value} type="button" onClick={() => toggle(o)} className="inline-flex items-center gap-1 rounded-full bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white">
                {String(o.nama ?? o.label)} <XCircle className="size-3.5 opacity-80" />
              </button>
            ))}
          </div>
        )}

        <Field label="Catatan untuk petugas">
          <Input value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} placeholder="mis. puasa sejak jam 22.00" />
        </Field>

        <div className="flex justify-end">
          <Button icon={<Send />} loading={action.isPending} onClick={submit} variant={cito ? "danger" : "primary"}>
            Kirim Order{selected.size ? ` (${selected.size})` : ""}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function OrderPanel({ kunjungan }: { kunjungan: Kunjungan }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const action = useOrderAction();
  const { data: orders, isLoading, refetch } = useOrdersKunjungan(kunjungan.id);
  const jenisBoleh = useMemo(() => SEMUA_JENIS.filter((j) => can(`${JENIS_PENUNJANG[j].izin}.order`)), [can]);
  const bolehOrder = jenisBoleh.length > 0 && !kunjunganTerkunci(kunjungan);
  const bolehPaket = can("paket.terapkan", "rme.tulis") && kunjungan.status !== "BATAL" && kunjungan.status !== "SELESAI";

  // Realtime: hasil selesai / nilai kritis langsung tampil tanpa refresh.
  useSocketEvent(`kunjungan:${kunjungan.id}`, "order:update", () => qc.invalidateQueries({ queryKey: penunjangKeys.kunjungan(kunjungan.id) }));
  useSocketEvent<{ no_order: string }>(`kunjungan:${kunjungan.id}`, "hasil:selesai", (p) => {
    toast.success(`Hasil ${p.no_order} sudah tersedia`);
    qc.invalidateQueries({ queryKey: penunjangKeys.kunjungan(kunjungan.id) });
  });
  useSocketEvent<{ no_order: string; kritis: { parameter: string; nilai: string }[] }>(`kunjungan:${kunjungan.id}`, "hasil:kritis", (p) => {
    toast.error(`NILAI KRITIS ${p.no_order}: ${p.kritis.map((k) => `${k.parameter} ${k.nilai}`).join(", ")}`, { duration: 15000 });
  });

  const batal = async (o: OrderPenunjang) => {
    const res = await confirm({ title: `Batalkan order ${o.no_order}?`, tone: "danger", reason: true, confirmText: "Batalkan order" });
    if (!res || res === true) return;
    try {
      await action.mutateAsync({ path: `/penunjang/order/${o.id}/batal`, body: { alasan: res.reason } });
      toast.success("Order dibatalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const sorted = useMemo(() => orders ?? [], [orders]);

  return (
    <div className="space-y-5">
      {bolehOrder && <OrderForm kunjungan={kunjungan} jenisBoleh={jenisBoleh} onDone={() => refetch()} />}
      <PaketKunjunganCard kunjunganId={kunjungan.id} bolehTerapkan={bolehPaket} />

      <Card>
        <CardHeader title="Riwayat Order & Hasil" description="Hasil tampil otomatis setelah divalidasi." icon={<FlaskConical />} />
        {isLoading ? (
          <Spinner />
        ) : !sorted.length ? (
          <EmptyState title="Belum ada order penunjang" />
        ) : (
          <div className="space-y-4">
            {sorted.map((o) => (
              <div key={o.id} className={cn("rounded-2xl border p-4", o.prioritas === "CITO" && o.status !== "SELESAI" ? "border-danger/40" : "border-border")}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const Icon = (JENIS_PENUNJANG[o.jenis] ?? JENIS_PENUNJANG.LAB).icon;
                      return <Icon className="size-4 text-primary-600" />;
                    })()}
                    <span className="text-xs font-semibold text-muted">{JENIS_PENUNJANG[o.jenis]?.label}</span>
                    <span className="font-bold">{o.no_order}</span>
                    {o.prioritas === "CITO" && <Badge tone="danger">CITO</Badge>}
                    <span className="text-xs text-muted">
                      {tanggalJam(o.waktu_order)} · {o.unit_tujuan_nama}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Timeline order={o} />
                    {/* Citra radiologi dari PACS (DICOMweb lewat proxy berizin, N2-39). */}
                    {o.jenis === "RADIOLOGI" && ["DIPROSES", "SELESAI"].includes(o.status) && <DicomViewerButton orderId={o.id} size="xs" />}
                    {o.status === "SELESAI" && (
                      <Button size="xs" variant="outline" icon={<Printer />} onClick={() => window.open(`${(JENIS_PENUNJANG[o.jenis] ?? JENIS_PENUNJANG.LAB).cetak}/${o.id}`, "_blank")}>
                        Cetak
                      </Button>
                    )}
                    {o.status === "DIMINTA" && !kunjunganTerkunci(kunjungan) && can(`${(JENIS_PENUNJANG[o.jenis] ?? JENIS_PENUNJANG.LAB).izin}.order`, `${(JENIS_PENUNJANG[o.jenis] ?? JENIS_PENUNJANG.LAB).izin}.proses`) && (
                      <Button size="xs" variant="danger-ghost" onClick={() => batal(o)}>
                        Batal
                      </Button>
                    )}
                  </div>
                </div>
                {o.status === "SELESAI" ? (
                  <HasilView order={o} />
                ) : (
                  <p className="text-sm text-muted">
                    {o.ringkasan_item ?? "-"} <StatusBadge status={o.status} map={STATUS_ORDER} />
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
