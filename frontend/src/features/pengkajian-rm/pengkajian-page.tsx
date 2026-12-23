"use client";

/**
 * PENGKAJIAN REKAM MEDIS (STARKES MRMIK 12) — dua tab:
 *   Putaran : buat putaran (kerangka sampel + metode sampling ber-seed) → kaji tiap RM sampel
 *             (instrumen kuantitatif ya/tidak/NA dengan saran otomatis + kualitatif skor 1–4) → tutup
 *             dengan kesimpulan & RTL → laporan (per unit/DPJP/butir), cetak & Excel.
 *   Tren    : skor kelengkapan & mutu isi antar putaran.
 * Membuka RM sampel tercatat di log akses RM; daftar sampel hanya menampilkan inisial pasien.
 */
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ClipboardCheck, Download, ExternalLink, Lock, Plus, Printer, RefreshCw, Save, Search, Sparkles, Trash2, TrendingUp, X } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import {
  LABEL_JENIS,
  LABEL_METODE,
  LABEL_SKOR,
  persen,
  useDaftarPengkajian,
  useLaporan,
  usePengkajian,
  usePrmAction,
  useSampel,
  useTren,
  type JenisKunjungan,
  type Laporan,
  type Metode,
  type NilaiKuan,
  type Pengkajian,
  type Populasi,
  type Sampel,
} from "./api";
import { api } from "@/lib/api";

const NILAI: { v: NilaiKuan; label: string; tone: string }[] = [
  { v: "YA", label: "Ya", tone: "bg-success text-white" },
  { v: "TIDAK", label: "Tidak", tone: "bg-danger text-white" },
  { v: "NA", label: "NA", tone: "bg-slate-500 text-white" },
];

function SkorBadge({ v }: { v: number | null }) {
  if (v == null) return <span className="text-xs text-subtle">-</span>;
  return <Badge tone={v >= 90 ? "success" : v >= 75 ? "warning" : "danger"}>{persen(v)}</Badge>;
}

// =============================================================================
// BUAT PUTARAN
// =============================================================================
const tahunLalu = () => {
  const y = new Date().getFullYear() - 1;
  return { dari: `${y}-01-01`, sampai: `${y}-12-31` };
};

function BuatModal({ open, onOpenChange, onDibuat }: { open: boolean; onOpenChange: (o: boolean) => void; onDibuat: (id: number) => void }) {
  const awal = tahunLalu();
  const [f, setF] = useState({
    judul: `Pengkajian Rekam Medis Tahun ${awal.dari.slice(0, 4)}`,
    periode_dari: awal.dari,
    periode_sampai: awal.sampai,
    jenis: ["RJ", "IGD", "RI"] as JenisKunjungan[],
    units: [] as { value: number; label: string }[],
    metode: "STRATA_UNIT" as Metode,
    besar_sampel: 100 as number | "",
    seed: "" as number | "",
    sertakan_rahasia: false,
    catatan: "",
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const [pop, setPop] = useState<Populasi | null>(null);
  const [cek, setCek] = useState(false);
  const action = usePrmAction();
  const set = (p: Partial<typeof f>) => {
    setF({ ...f, ...p });
    if ("periode_dari" in p || "periode_sampai" in p || "jenis" in p || "units" in p || "sertakan_rahasia" in p) setPop(null);
  };
  const kerangka = () => ({ periode_dari: f.periode_dari, periode_sampai: f.periode_sampai, jenis_kunjungan: f.jenis, unit_ids: f.units.length ? f.units.map((u) => u.value) : null, sertakan_rahasia: f.sertakan_rahasia });

  const cekPopulasi = async () => {
    setCek(true);
    try {
      const k = kerangka();
      setPop(await api.get<Populasi>("/pengkajian-rm/populasi", { periode_dari: k.periode_dari, periode_sampai: k.periode_sampai, jenis_kunjungan: k.jenis_kunjungan.join(","), unit_ids: k.unit_ids?.join(",") || undefined, sertakan_rahasia: k.sertakan_rahasia }));
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setCek(false);
    }
  };
  const simpan = async () => {
    setErr({});
    try {
      const r = (await action.mutateAsync({
        path: "/pengkajian-rm",
        body: { judul: f.judul, ...kerangka(), metode: f.metode, besar_sampel: f.besar_sampel === "" ? undefined : f.besar_sampel, seed: f.seed === "" ? undefined : f.seed, catatan: f.catatan || undefined },
      })) as { id: number; no_pengkajian: string; populasi: number; sampel: number };
      toast.success(`${r.no_pengkajian}: ${angka(r.sampel)} rekam medis terpilih dari ${angka(r.populasi)}`);
      onOpenChange(false);
      onDibuat(r.id);
    } catch (e) {
      toastGagal(e, { setFields: setErr, label: { besar_sampel: "Besar sampel", jenis_kunjungan: "Jenis kunjungan", periode_dari: "Periode", judul: "Judul" } });
    }
  };

  return (
    <Modal
      onSubmit={simpan}
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Putaran Pengkajian Baru"
      description="Kerangka sampel = kunjungan yang sudah selesai (pulang) dalam periode. Sampel diambil acak dengan seed tersimpan sehingga dapat diulang/diaudit."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<Plus />} loading={action.isPending}>
            Buat & ambil sampel
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Judul" required error={err.judul}>
          <Input value={f.judul} maxLength={150} onChange={(e) => set({ judul: e.target.value })} />
        </Field>
        <FormGrid cols={2}>
          <Field label="Periode pulang dari" required error={err.periode_dari}>
            <TanggalInput value={f.periode_dari} onChange={(v) => set({ periode_dari: v })} />
          </Field>
          <Field label="Sampai" required error={err.periode_sampai}>
            <TanggalInput value={f.periode_sampai} onChange={(v) => set({ periode_sampai: v })} />
          </Field>
        </FormGrid>
        <Field label="Jenis kunjungan" required error={err.jenis_kunjungan}>
          <div className="flex flex-wrap gap-4 pt-1">
            {(Object.keys(LABEL_JENIS) as JenisKunjungan[]).map((j) => (
              <Checkbox key={j} label={LABEL_JENIS[j]} checked={f.jenis.includes(j)} onChange={(e) => set({ jenis: e.target.checked ? [...f.jenis, j] : f.jenis.filter((x) => x !== j) })} />
            ))}
          </div>
        </Field>
        <Field label="Batasi unit (opsional)" hint="Kosongkan untuk semua unit">
          <Combobox<number>
            endpoint="/master/unit/options"
            value={null}
            placeholder="Tambah unit..."
            onChange={(v, o) => v && o && !f.units.some((u) => u.value === v) && set({ units: [...f.units, { value: v, label: o.label }] })}
          />
          {f.units.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {f.units.map((u) => (
                <Badge key={u.value} tone="info">
                  {u.label}
                  <button type="button" aria-label={`Hapus ${u.label}`} className="ml-1" onClick={() => set({ units: f.units.filter((x) => x.value !== u.value) })}>
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </Field>
        <FormGrid cols={3}>
          <Field label="Metode sampling">
            <Select value={f.metode} onChange={(e) => set({ metode: e.target.value as Metode })} options={Object.entries(LABEL_METODE).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Besar sampel" required error={err.besar_sampel}>
            <AngkaInput bulat value={f.besar_sampel} onChange={(v) => set({ besar_sampel: v })} />
          </Field>
          <Field label="Seed (opsional)" hint="Kosong = dibuat acak & disimpan">
            <AngkaInput bulat value={f.seed} onChange={(v) => set({ seed: v })} />
          </Field>
        </FormGrid>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" icon={<Search />} loading={cek} onClick={cekPopulasi}>
            Cek populasi & saran sampel
          </Button>
          {pop && (
            <span className="text-sm text-muted">
              Populasi <b className="text-fg">{angka(pop.populasi)}</b> RM · Slovin e=10%:{" "}
              <button type="button" className="font-semibold text-brand underline" onClick={() => set({ besar_sampel: pop.saran_slovin_10 })}>
                {angka(pop.saran_slovin_10)}
              </button>{" "}
              · e=5%:{" "}
              <button type="button" className="font-semibold text-brand underline" onClick={() => set({ besar_sampel: pop.saran_slovin_5 })}>
                {angka(pop.saran_slovin_5)}
              </button>
            </span>
          )}
        </div>
        <Switch checked={f.sertakan_rahasia} onChange={(v) => set({ sertakan_rahasia: v })} label="Sertakan pasien rahasia (pengkaji perlu izin akses rahasia / akses darurat)" />
        <Field label="Catatan">
          <Textarea rows={2} maxLength={1000} value={f.catatan} onChange={(e) => set({ catatan: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// KAJI SATU RM
// =============================================================================
function KajiModal({ sid, onClose, instrumen, terkunci }: { sid: number | null; onClose: () => void; instrumen: Pengkajian["instrumen"]; terkunci: boolean }) {
  const { data: s, isLoading, error } = useSampel(sid);
  const action = usePrmAction();
  const [form, setForm] = useState<{ id: number; kuan: Record<string, NilaiKuan>; kual: Record<string, number | null>; catatan: string } | null>(null);
  // Isi awal dari data tersimpan (sekali per sampel).
  if (s && form?.id !== s.id) setForm({ id: s.id, kuan: s.kuantitatif ?? {}, kual: s.kualitatif ?? {}, catatan: s.catatan ?? "" });
  const butir = s ? instrumen.kuantitatif.filter((b) => b.berlaku.includes(s.jenis)) : [];

  const simpan = async (selesai: boolean) => {
    if (!form || !s) return;
    try {
      const r = (await action.mutateAsync({ method: "put", path: `/pengkajian-rm/sampel/${s.id}`, body: { kuantitatif: form.kuan, kualitatif: form.kual, catatan: form.catatan || undefined, selesai } })) as { skor_kuantitatif: number | null };
      toast.success(selesai ? `Selesai dikaji · kelengkapan ${persen(r.skor_kuantitatif)}` : "Draf disimpan");
      if (selesai) onClose();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={sid !== null}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title={s ? `Kaji RM ${s.no_rm} · ${s.no_registrasi}` : "Kaji rekam medis"}
      description="Saran otomatis berasal dari data RME — periksa isi RM dan putuskan sendiri tiap butir."
      footer={
        !terkunci && s ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Tutup
            </Button>
            <Button variant="outline" icon={<Save />} loading={action.isPending} onClick={() => simpan(false)}>
              Simpan draf
            </Button>
            <Button icon={<CheckCircle2 />} loading={action.isPending} onClick={() => simpan(true)}>
              Simpan & selesai
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            Tutup
          </Button>
        )
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} />
      ) : s && form ? (
        <div className="space-y-5">
          <Card>
            <DescList
              cols={3}
              items={[
                { label: "Pasien", value: `${s.pasien_nama} (${s.no_rm})` },
                { label: "Jenis · unit", value: `${LABEL_JENIS[s.jenis]} · ${s.unit_nama ?? "-"}` },
                { label: "DPJP", value: s.dokter_nama ?? "-" },
                { label: "Masuk", value: tanggalJam(s.waktu_daftar) },
                { label: "Pulang", value: tanggalJam(s.waktu_selesai) },
                {
                  label: "Rekam medis",
                  value: (
                    <a href={`/kunjungan/${s.kunjungan_id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 font-semibold text-brand underline">
                      Buka RME <ExternalLink className="size-3.5" />
                    </a>
                  ),
                },
              ]}
            />
          </Card>
          <Card padded={false}>
            <CardHeader
              className="px-4 pt-4"
              title="A. Kuantitatif — kelengkapan"
              description="Ya / Tidak / NA (tidak berlaku). Skor = Ya ÷ (Ya + Tidak)."
              actions={
                !terkunci && (
                  <Button size="sm" variant="outline" icon={<Sparkles />} onClick={() => setForm({ ...form, kuan: { ...s.saran, ...Object.fromEntries(Object.entries(form.kuan).filter(([k]) => !(k in s.saran))) } })}>
                    Terapkan saran otomatis
                  </Button>
                )
              }
            />
            <ul className="divide-y divide-border">
              {butir.map((b) => (
                <li key={b.kode} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    {b.label}
                    {s.saran[b.kode] && (
                      <span className="block text-xs text-muted">
                        Saran: <b>{s.saran[b.kode]}</b>
                        {s.bukti[b.kode] ? ` · ${s.bukti[b.kode]}` : ""}
                      </span>
                    )}
                  </span>
                  <div className="flex gap-1" role="radiogroup" aria-label={b.label}>
                    {NILAI.map((n) => (
                      <button
                        key={n.v}
                        type="button"
                        role="radio"
                        aria-checked={form.kuan[b.kode] === n.v}
                        disabled={terkunci}
                        onClick={() => setForm({ ...form, kuan: { ...form.kuan, [b.kode]: n.v } })}
                        className={`min-w-14 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold ${form.kuan[b.kode] === n.v ? n.tone : "bg-surface text-muted hover:bg-surface-2"}`}
                      >
                        {n.label}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <Card padded={false}>
            <CardHeader className="px-4 pt-4" title="B. Kualitatif — mutu isi" description="Skor 1–4 per butir; kosongkan bila tidak dapat dinilai (NA)." />
            <ul className="divide-y divide-border">
              {instrumen.kualitatif.map((b) => (
                <li key={b.kode} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">{b.label}</span>
                  <Select
                    className="w-44"
                    aria-label={b.label}
                    disabled={terkunci}
                    value={form.kual[b.kode] == null ? "" : String(form.kual[b.kode])}
                    onChange={(e) => setForm({ ...form, kual: { ...form.kual, [b.kode]: e.target.value ? Number(e.target.value) : null } })}
                    placeholder="NA (tidak dinilai)"
                    options={[1, 2, 3, 4].map((v) => ({ value: String(v), label: LABEL_SKOR[v] }))}
                  />
                </li>
              ))}
            </ul>
          </Card>
          <Field label="Catatan temuan & saran perbaikan">
            <Textarea rows={3} maxLength={2000} disabled={terkunci} value={form.catatan} onChange={(e) => setForm({ ...form, catatan: e.target.value })} />
          </Field>
          {s.status === "SELESAI" && (
            <p className="text-xs text-muted">
              Dikaji {s.pengkaji_nama} · {tanggalJam(s.dikaji_at)} · kelengkapan {persen(s.skor_kuantitatif)} · mutu isi {persen(s.skor_kualitatif)}
            </p>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

// =============================================================================
// HASIL / LAPORAN
// =============================================================================
export function unduhExcel(l: Laporan, sampel: Sampel[]) {
  const p = l.pengkajian;
  const rekapKol = (key: string, header: string) => [
    { header, key, width: 36 },
    { header: "Jumlah RM", key: "jumlah", format: "number" as const },
    { header: "Kelengkapan (%)", key: "rata_kuantitatif", format: "number" as const },
    { header: "Mutu isi (%)", key: "rata_kualitatif", format: "number" as const },
    { header: "RM lengkap (%)", key: "persen_lengkap", format: "number" as const },
  ];
  return exportExcel({
    filename: `pengkajian-rm-${p.no_pengkajian}`,
    sheets: [
      {
        name: "Butir kuantitatif",
        title: `${p.judul} (${tanggal(p.periode_dari)} – ${tanggal(p.periode_sampai)}) — kelengkapan per butir`,
        columns: [
          { header: "Butir", key: "label", width: 60 },
          { header: "Ya", key: "ya", format: "number" },
          { header: "Tidak", key: "tidak", format: "number" },
          { header: "NA", key: "na", format: "number" },
          { header: "% Ya", key: "persen_ya", format: "number" },
          { header: "Kesesuaian saran otomatis (%)", key: "kesesuaian_otomatis", format: "number" },
        ],
        rows: l.per_butir_kuantitatif,
      },
      {
        name: "Butir kualitatif",
        title: "Mutu isi per butir (skor 1–4)",
        columns: [
          { header: "Butir", key: "label", width: 60 },
          { header: "Dinilai", key: "dinilai", format: "number" },
          { header: "Rata-rata skor", key: "rata_skor", format: "number" },
          { header: "Persen", key: "persen", format: "number" },
        ],
        rows: l.per_butir_kualitatif,
      },
      { name: "Per unit", title: "Rekap per unit", columns: rekapKol("unit_nama", "Unit"), rows: l.per_unit },
      { name: "Per DPJP", title: "Rekap per DPJP", columns: rekapKol("dokter_nama", "DPJP"), rows: l.per_dpjp },
      {
        name: "Sampel",
        title: "Daftar rekam medis sampel",
        columns: [
          { header: "No", key: "urutan", format: "number" },
          { header: "No. RM", key: "no_rm" },
          { header: "Pasien (inisial)", key: "pasien_nama" },
          { header: "No. registrasi", key: "no_registrasi" },
          { header: "Jenis", key: "jenis" },
          { header: "Unit", key: "unit_nama", width: 24 },
          { header: "DPJP", key: "dokter_nama", width: 28 },
          { header: "Status", key: "status" },
          { header: "Kelengkapan (%)", key: "skor_kuantitatif", format: "number" },
          { header: "Mutu isi (%)", key: "skor_kualitatif", format: "number" },
          { header: "Pengkaji", key: "pengkaji_nama", width: 24 },
        ],
        rows: sampel,
      },
    ],
  });
}

export function TabelRekap({ l }: { l: Laporan }) {
  const rekap = <K extends string>(rows: (Record<K, string> & { jumlah: number; rata_kuantitatif: number | null; rata_kualitatif: number | null; persen_lengkap: number | null })[], key: K, judul: string) => (
    <Card padded={false}>
      <CardHeader className="px-4 pt-4" title={judul} description="Urut dari kelengkapan terendah" />
      <DataTable
        rows={rows}
        rowKey={(r) => r[key]}
        columns={[
          { key, header: judul.replace("Per ", ""), cell: (r) => r[key] },
          { key: "jumlah", header: "RM", align: "right", cell: (r) => angka(r.jumlah) },
          { key: "kuan", header: "Kelengkapan", align: "right", cell: (r) => <SkorBadge v={r.rata_kuantitatif} /> },
          { key: "kual", header: "Mutu isi", align: "right", cell: (r) => <SkorBadge v={r.rata_kualitatif} /> },
          { key: "lengkap", header: "RM lengkap", align: "right", cell: (r) => persen(r.persen_lengkap) },
        ]}
      />
    </Card>
  );
  return (
    <div className="space-y-4">
      <Card padded={false}>
        <CardHeader className="px-4 pt-4" title="Kelengkapan per butir (kuantitatif)" />
        <DataTable
          rows={l.per_butir_kuantitatif}
          rowKey={(r) => r.kode}
          columns={[
            { key: "label", header: "Butir" },
            { key: "ya", header: "Ya", align: "right" },
            { key: "tidak", header: "Tidak", align: "right" },
            { key: "na", header: "NA", align: "right", hideOnMobile: true },
            { key: "persen_ya", header: "% Ya", align: "right", cell: (r) => <SkorBadge v={r.persen_ya} /> },
            { key: "kesesuaian_otomatis", header: "Sesuai saran", align: "right", hideOnMobile: true, cell: (r) => persen(r.kesesuaian_otomatis) },
          ]}
        />
      </Card>
      <Card padded={false}>
        <CardHeader className="px-4 pt-4" title="Mutu isi per butir (kualitatif)" description="Sebaran skor 1 / 2 / 3 / 4" />
        <DataTable
          rows={l.per_butir_kualitatif}
          rowKey={(r) => r.kode}
          columns={[
            { key: "label", header: "Butir" },
            { key: "dinilai", header: "Dinilai", align: "right" },
            { key: "rata_skor", header: "Rata-rata", align: "right", cell: (r) => (r.rata_skor == null ? "-" : angka(r.rata_skor, 2)) },
            { key: "persen", header: "%", align: "right", cell: (r) => <SkorBadge v={r.persen} /> },
            { key: "sebaran", header: "Sebaran", align: "right", hideOnMobile: true, cell: (r) => r.sebaran.join(" / ") },
          ]}
        />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        {rekap(l.per_unit, "unit_nama", "Per unit")}
        {rekap(l.per_dpjp, "dokter_nama", "Per DPJP")}
      </div>
    </div>
  );
}

// =============================================================================
// DETAIL PUTARAN
// =============================================================================
function DetailDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const { data: p, isLoading, error } = usePengkajian(id);
  const [tab, setTab] = useState("sampel");
  const lap = useLaporan(tab === "hasil" ? id : null);
  const [kaji, setKaji] = useState<number | null>(null);
  const [tutup, setTutup] = useState<string | null>(null);
  const action = usePrmAction();
  const confirm = useConfirm();
  const kelola = can("pengkajian_rm.kelola");
  const bolehKaji = can("pengkajian_rm.kaji");
  const terkunci = p?.status !== "BERJALAN";

  const run = async (path: string, body: unknown, pesan: string, method: "post" | "delete" = "post") => {
    try {
      await action.mutateAsync({ method, path, body });
      toast.success(pesan);
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  const ambilUlang = async () => {
    if (!p) return;
    const ok = await confirm({ title: "Ambil ulang sampel?", description: "Sampel lama diganti dengan sampel baru (seed baru). Hanya bisa sebelum ada RM yang dikaji.", confirmText: "Ambil ulang" });
    if (ok) await run(`/pengkajian-rm/${p.id}/ambil-ulang`, {}, "Sampel diambil ulang");
  };
  const hapus = async () => {
    if (!p) return;
    const ok = await confirm({ title: `Hapus ${p.no_pengkajian}?`, description: "Putaran tanpa hasil kaji dihapus.", confirmText: "Hapus", tone: "danger" });
    if (ok && (await run(`/pengkajian-rm/${p.id}`, undefined, "Putaran dihapus", "delete"))) onOpenChange(false);
  };
  const unduh = async () => {
    if (!p) return;
    try {
      const l = lap.data ?? (await api.get<Laporan>(`/pengkajian-rm/${p.id}/laporan`));
      await unduhExcel(l, p.sampel);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const cols: Column<Sampel>[] = [
    { key: "urutan", header: "No", className: "w-12" },
    { key: "no_rm", header: "No. RM", cell: (s) => <span className="font-semibold">{s.no_rm}</span> },
    { key: "pasien_nama", header: "Pasien" },
    { key: "jenis", header: "Jenis", cell: (s) => s.jenis },
    { key: "unit_nama", header: "Unit", hideOnMobile: true },
    { key: "dokter_nama", header: "DPJP", hideOnMobile: true },
    { key: "waktu_selesai", header: "Pulang", hideOnMobile: true, cell: (s) => tanggal(s.waktu_selesai) },
    { key: "skor", header: "Lengkap · isi", align: "right", cell: (s) => (s.status === "SELESAI" ? <span className="inline-flex gap-1"><SkorBadge v={s.skor_kuantitatif} /><SkorBadge v={s.skor_kualitatif} /></span> : s.kuantitatif ? <Badge tone="warning">Draf</Badge> : <Badge tone="neutral">Belum</Badge>) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (s) =>
        bolehKaji && (
          <Button size="sm" variant={s.status === "SELESAI" || terkunci ? "ghost" : "outline"} icon={<ClipboardCheck />} onClick={() => setKaji(s.id)}>
            {s.status === "SELESAI" || terkunci ? "Lihat" : "Kaji"}
          </Button>
        ),
    },
  ];

  return (
    <Drawer
      open={id !== null}
      onOpenChange={onOpenChange}
      width="max-w-6xl"
      title={p ? `${p.no_pengkajian} · ${p.judul}` : "Pengkajian rekam medis"}
      description={p ? `Periode pulang ${tanggal(p.periode_dari)} – ${tanggal(p.periode_sampai)} · ${LABEL_METODE[p.metode]} · seed ${p.seed}` : undefined}
      footer={
        p && (
          <div className="flex w-full flex-wrap justify-end gap-2">
            {kelola && p.status === "BERJALAN" && p.jumlah_dikaji === 0 && (
              <>
                <Button variant="danger-ghost" icon={<Trash2 />} onClick={hapus}>
                  Hapus
                </Button>
                <Button variant="outline" icon={<RefreshCw />} onClick={ambilUlang}>
                  Ambil ulang sampel
                </Button>
              </>
            )}
            <Button variant="outline" icon={<Download />} onClick={unduh}>
              Excel
            </Button>
            <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/laporan-pengkajian-rm/${p.id}`, "_blank")}>
              Cetak laporan
            </Button>
            {kelola && p.status === "BERJALAN" && (
              <Button icon={<Lock />} disabled={p.jumlah_dikaji < p.jumlah_sampel} onClick={() => setTutup(p.kesimpulan ?? "")}>
                Tutup putaran
              </Button>
            )}
          </div>
        )
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} />
      ) : p ? (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-4">
            <StatCard label="Dikaji" value={`${angka(p.jumlah_dikaji)}/${angka(p.jumlah_sampel)}`} hint={`dari populasi ${angka(p.populasi)} RM`} icon={<ClipboardCheck />} tone="info" />
            <StatCard label="Kelengkapan" value={persen(p.rata_kuantitatif)} icon={<CheckCircle2 />} tone="success" />
            <StatCard label="Mutu isi" value={persen(p.rata_kualitatif)} icon={<Sparkles />} tone="warning" />
            <StatCard label="RM lengkap 100%" value={persen(p.persen_lengkap)} icon={<Lock />} tone="accent" />
          </div>
          {p.status === "SELESAI" && (
            <Alert tone="success" title={`Ditutup ${p.selesai_nama ?? ""} · ${tanggalJam(p.selesai_at)}`}>
              <span className="whitespace-pre-line">{p.kesimpulan}</span>
            </Alert>
          )}
          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "sampel", label: `Sampel (${p.jumlah_sampel})` },
              { value: "hasil", label: "Hasil & rekap" },
            ]}
          >
            <TabPanel value="sampel" className="pt-4">
              <Card padded={false}>
                <DataTable rows={p.sampel} rowKey={(s) => s.id} columns={cols} empty={<EmptyState title="Belum ada sampel" />} />
              </Card>
            </TabPanel>
            <TabPanel value="hasil" className="pt-4">
              {lap.isLoading ? <Spinner /> : lap.error ? <ErrorState message={errorMessage(lap.error)} /> : lap.data && (lap.data.ringkasan.jumlah_dikaji ? <TabelRekap l={lap.data} /> : <EmptyState title="Belum ada RM yang selesai dikaji" />)}
            </TabPanel>
          </Tabs>
        </div>
      ) : null}
      {p && <KajiModal sid={kaji} onClose={() => setKaji(null)} instrumen={p.instrumen} terkunci={terkunci} />}
      <Modal
        open={tutup !== null}
        onOpenChange={(o) => !o && setTutup(null)}
        title="Tutup putaran pengkajian"
        description="Setelah ditutup hasil kaji terkunci. Tuliskan kesimpulan dan rencana tindak lanjut (umpan balik ke unit/DPJP, pelatihan, perbaikan formulir)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setTutup(null)}>
              Batal
            </Button>
            <Button icon={<Lock />} loading={action.isPending} onClick={async () => p && (await run(`/pengkajian-rm/${p.id}/selesai`, { kesimpulan: tutup }, "Putaran ditutup")) && setTutup(null)}>
              Tutup putaran
            </Button>
          </>
        }
      >
        <Field label="Kesimpulan & rencana tindak lanjut" required>
          <Textarea rows={6} maxLength={5000} value={tutup ?? ""} onChange={(e) => setTutup(e.target.value)} />
        </Field>
      </Modal>
    </Drawer>
  );
}

// =============================================================================
// TREN
// =============================================================================
function Bar({ v, tone }: { v: number | null; tone: string }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-28 overflow-hidden rounded-full bg-surface-2">
        <div className={`h-full ${tone}`} style={{ width: `${Math.max(0, Math.min(100, v ?? 0))}%` }} />
      </div>
      <span className="w-14 text-right text-xs tabular-nums">{persen(v)}</span>
    </div>
  );
}

function TrenTab({ onBuka }: { onBuka: (id: number) => void }) {
  const { data, isLoading, error, refetch } = useTren();
  return (
    <Card padded={false}>
      <CardHeader className="px-4 pt-4" title="Tren antar putaran" description="Dasar evaluasi perbaikan dokumentasi dari periode ke periode" icon={<TrendingUp />} />
      <DataTable
        rows={data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => onBuka(r.id)}
        empty={<EmptyState title="Belum ada putaran dengan hasil kaji" />}
        columns={[
          { key: "no_pengkajian", header: "No.", cell: (r) => <span className="font-semibold">{r.no_pengkajian}</span> },
          { key: "periode", header: "Periode", cell: (r) => `${tanggal(r.periode_dari)} – ${tanggal(r.periode_sampai)}` },
          { key: "jumlah_dikaji", header: "RM dikaji", align: "right", hideOnMobile: true },
          { key: "kuan", header: "Kelengkapan", cell: (r) => <Bar v={r.rata_kuantitatif} tone="bg-success" /> },
          { key: "kual", header: "Mutu isi", cell: (r) => <Bar v={r.rata_kualitatif} tone="bg-warning" /> },
          { key: "lengkap", header: "RM lengkap", hideOnMobile: true, cell: (r) => <Bar v={r.persen_lengkap} tone="bg-brand" /> },
        ]}
      />
    </Card>
  );
}

// =============================================================================
// HALAMAN
// =============================================================================
export function PengkajianRmPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "putaran", status: "", id: "" });
  const [buat, setBuat] = useState(false);
  const { data, isLoading, error, refetch } = useDaftarPengkajian(s.status);
  const buka = (id: number) => setS({ id: String(id) });

  const cols: Column<Pengkajian>[] = [
    { key: "no_pengkajian", header: "No.", cell: (r) => <span className="font-semibold">{r.no_pengkajian}</span> },
    { key: "judul", header: "Judul" },
    { key: "periode", header: "Periode pulang", hideOnMobile: true, cell: (r) => `${tanggal(r.periode_dari)} – ${tanggal(r.periode_sampai)}` },
    { key: "metode", header: "Metode", hideOnMobile: true, cell: (r) => LABEL_METODE[r.metode] },
    { key: "progres", header: "Dikaji", align: "right", cell: (r) => `${angka(r.jumlah_dikaji)}/${angka(r.jumlah_sampel)}` },
    { key: "kuan", header: "Kelengkapan", align: "right", cell: (r) => <SkorBadge v={r.rata_kuantitatif} /> },
    { key: "kual", header: "Mutu isi", align: "right", hideOnMobile: true, cell: (r) => <SkorBadge v={r.rata_kualitatif} /> },
    { key: "status", header: "Status", cell: (r) => <Badge tone={r.status === "SELESAI" ? "success" : "warning"}>{r.status === "SELESAI" ? "Selesai" : "Berjalan"}</Badge> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pengkajian Rekam Medis"
        description="Audit sampel rekam medis berkala (STARKES MRMIK 12): kelengkapan (kuantitatif), mutu isi (kualitatif), skor per unit & DPJP, dan tren tahunan."
        actions={
          can("pengkajian_rm.kelola") && (
            <Button icon={<Plus />} onClick={() => setBuat(true)}>
              Putaran baru
            </Button>
          )
        }
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "putaran", label: "Putaran", icon: <ClipboardCheck /> },
          { value: "tren", label: "Tren", icon: <TrendingUp /> },
        ]}
      >
        <TabPanel value="putaran" className="pt-5">
          <Card padded={false}>
            <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
              <Field label="Status" className="w-48">
                <Select value={s.status} onChange={(e) => setS({ status: e.target.value })} placeholder="Semua" options={[{ value: "BERJALAN", label: "Berjalan" }, { value: "SELESAI", label: "Selesai" }]} />
              </Field>
            </div>
            <DataTable
              rows={data}
              loading={isLoading}
              error={error ? errorMessage(error) : null}
              onRetry={() => refetch()}
              rowKey={(r) => r.id}
              onRowClick={(r) => buka(r.id)}
              columns={cols}
              empty={<EmptyState title="Belum ada putaran pengkajian" description="Buat putaran untuk mengambil sampel rekam medis periode tertentu." />}
            />
          </Card>
        </TabPanel>
        <TabPanel value="tren" className="pt-5">
          <TrenTab onBuka={buka} />
        </TabPanel>
      </Tabs>
      {buat && <BuatModal open={buat} onOpenChange={setBuat} onDibuat={buka} />}
      <DetailDrawer id={s.id ? Number(s.id) : null} onOpenChange={(o) => !o && setS({ id: "" })} />
    </div>
  );
}
