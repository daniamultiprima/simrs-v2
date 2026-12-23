"use client";

/**
 * PPRA — PROGRAM PENGENDALIAN RESISTENSI ANTIMIKROBA (Permenkes 28/2021; WHO AWaRe) — tab:
 *   Permintaan : persetujuan antibiotik Reserve (+Watch sesuai kebijakan). Tim PPRA memutuskan
 *                (pemisahan tugas: pengaju tidak boleh memutuskan permintaannya sendiri); pengaju /
 *                pengelola dapat membatalkan permintaan yang masih menunggu.
 *   Evaluasi   : evaluasi kualitatif alur Gyssens per antibiotik per kunjungan
 *   Laporan    : kuantitas DDD per 100 hari rawat (WHO ATC/DDD), proporsi AWaRe (target Access ≥ 60%),
 *                rekap permintaan & Gyssens — bahan laporan PROGNAS PPRA.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BarChart3, CheckCircle2, ClipboardCheck, FlaskConical, Plus, ShieldQuestion, Siren, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jenisKelamin, tanggal, tanggalJam, toInputDate, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useSocketEvent } from "@/hooks/use-socket";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import {
  AWARE,
  GYSSENS,
  JENIS_TERAPI,
  KULTUR,
  STATUS_PPRA,
  fkKeys,
  useEvaluasiPpra,
  useFkMutation,
  useLaporanPpra,
  usePpraKunjungan,
  usePpraList,
  type Aware,
  type EvaluasiPpra,
  type GyssensKode,
  type PermintaanPpra,
  type StatusPpra,
} from "./api";
import { AwareBadge, useRuangRawat } from "./shared";

const hariIni = () => toInputDate();
const awalBulan = () => `${toInputDate().slice(0, 7)}-01`;
const tigaPuluhHariLalu = () => toInputDate(new Date(Date.now() - 30 * 86_400_000));

// =============================================================================
// EVALUASI GYSSENS (modal)
// =============================================================================
type PresetEvaluasi = { kunjungan_id: number; barang_id: number; permintaan_id?: number | null; label: string };

function EvaluasiModal({ open, onOpenChange, preset }: { open: boolean; onOpenChange: (o: boolean) => void; preset: PresetEvaluasi | null }) {
  const simpan = useFkMutation((body: object) => api.post<EvaluasiPpra>("/farmasi-klinis/ppra/evaluasi", body));
  const [pasienId, setPasienId] = useState<number | null>(null);
  const [kunjunganId, setKunjunganId] = useState<number | null>(null);
  const [barangId, setBarangId] = useState<number | null>(null);
  const [kategori, setKategori] = useState<GyssensKode | "">("");
  const [catatan, setCatatan] = useState("");
  const [tgl, setTgl] = useState(hariIni());
  const [err, setErr] = useState<Record<string, string>>({});
  const riwayat = useQuery({
    queryKey: ["pasien", pasienId, "riwayat"],
    queryFn: () => api.get<{ id: number; no_registrasi: string; jenis: string; waktu_daftar: string; unit_nama: string }[]>(`/pasien/${pasienId}/riwayat`),
    enabled: !preset && pasienId != null,
  });
  const reset = () => {
    setPasienId(null);
    setKunjunganId(null);
    setBarangId(null);
    setKategori("");
    setCatatan("");
    setTgl(hariIni());
    setErr({});
  };
  const kirim = async () => {
    const kid = preset?.kunjungan_id ?? kunjunganId;
    const bid = preset?.barang_id ?? barangId;
    const e: Record<string, string> = {};
    if (!kid) e.kunjungan_id = "Kunjungan wajib dipilih";
    if (!bid) e.barang_id = "Antibiotik wajib dipilih";
    if (!kategori) e.kategori = "Kategori Gyssens wajib dipilih";
    if (!tgl) e.tanggal = "Tanggal evaluasi wajib diisi";
    else if (tgl > hariIni()) e.tanggal = "Tanggal tidak boleh di masa depan";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await simpan.mutateAsync({ kunjungan_id: kid, barang_id: bid, permintaan_id: preset?.permintaan_id ?? null, kategori, catatan: catatan.trim() || null, tanggal: tgl });
      toast.success(`Evaluasi Gyssens kategori ${kategori} tersimpan`);
      reset();
      onOpenChange(false);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
      size="lg"
      title="Evaluasi Kualitatif Antibiotik (Gyssens)"
      description={preset?.label ?? "Pilih pasien, kunjungan, dan antibiotik yang diresepkan pada kunjungan tersebut."}
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<ClipboardCheck />} loading={simpan.isPending}>
            Simpan evaluasi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!preset && (
          <FormGrid cols={2}>
            <Field label="Pasien" required>
              <Combobox<number> endpoint="/pasien/options" value={pasienId} onChange={(v) => { setPasienId(v); setKunjunganId(null); }} placeholder="Cari nama / No. RM" />
            </Field>
            <Field label="Kunjungan" required error={err.kunjungan_id}>
              <Select
                value={kunjunganId ?? ""}
                onChange={(e) => setKunjunganId(e.target.value ? Number(e.target.value) : null)}
                disabled={!pasienId || riwayat.isLoading}
                placeholder={riwayat.isLoading ? "Memuat…" : "— Pilih kunjungan —"}
                options={(riwayat.data ?? []).map((k) => ({ value: k.id, label: `${k.no_registrasi} · ${k.jenis} · ${tanggal(k.waktu_daftar)} · ${k.unit_nama}` }))}
              />
            </Field>
            <Field label="Antibiotik" required error={err.barang_id} className="sm:col-span-2" hint="Harus pernah diresepkan pada kunjungan tersebut.">
              <Combobox<number> endpoint="/master/barang/options" params={{ jenis: "OBAT" }} value={barangId} onChange={(v) => setBarangId(v)} placeholder="Cari antibiotik" />
            </Field>
          </FormGrid>
        )}
        {preset && (err.kunjungan_id || err.barang_id) && <Alert tone="danger">{err.kunjungan_id ?? err.barang_id}</Alert>}
        <Field label="Kategori Gyssens" required error={err.kategori}>
          <Select value={kategori} onChange={(e) => setKategori(e.target.value as GyssensKode)} placeholder="— Pilih kategori —" options={(Object.keys(GYSSENS) as GyssensKode[]).map((k) => ({ value: k, label: `${k} — ${GYSSENS[k]}` }))} />
        </Field>
        <FormGrid cols={2}>
          <Field label="Tanggal evaluasi" required error={err.tanggal}>
            <TanggalInput value={tgl} onChange={setTgl} max={hariIni()} />
          </Field>
          <Field label="Catatan" error={err.catatan}>
            <Input value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

// =============================================================================
// DETAIL & KEPUTUSAN PERMINTAAN
// =============================================================================
function PermintaanDrawer({ p, onClose }: { p: PermintaanPpra | null; onClose: () => void }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const kunj = usePpraKunjungan(p?.kunjungan_id ?? null);
  // Data terbaru (setelah diputuskan) dari daftar per kunjungan; fallback baris yang diklik.
  const row = kunj.data?.permintaan.find((x) => x.id === p?.id) ?? p;
  const putuskan = useFkMutation((v: { setuju: boolean; catatan: string | null; alternatif: string | null; durasi_hari: number | null }) => api.post<PermintaanPpra>(`/farmasi-klinis/ppra/permintaan/${p!.id}/putuskan`, v));
  const batal = useFkMutation((alasan: string) => api.post(`/farmasi-klinis/ppra/permintaan/${p!.id}/batal`, { alasan }));
  const [catatan, setCatatan] = useState("");
  const [alternatif, setAlternatif] = useState("");
  const [durasi, setDurasi] = useState<number | "">("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [evaluasi, setEvaluasi] = useState(false);
  if (!row) return null;

  const milikSaya = Number(row.diminta_oleh) === Number(user?.id);
  const bolehPutus = row.status === "MENUNGGU" && can("ppra.setujui") && !milikSaya;
  const bolehBatal = row.status === "MENUNGGU" && ((milikSaya && can("ppra.ajukan")) || can("ppra.kelola"));

  const putus = async (setuju: boolean) => {
    const e: Record<string, string> = {};
    if (!setuju && !catatan.trim()) e.catatan = "Alasan penolakan wajib diisi";
    if (durasi !== "" && (Number.isNaN(durasi) || durasi < 1 || durasi > 60)) e.durasi_hari = "Lama persetujuan 1–60 hari";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = await putuskan.mutateAsync({ setuju, catatan: catatan.trim() || null, alternatif: setuju ? null : alternatif.trim() || null, durasi_hari: setuju && durasi !== "" ? durasi : null });
      toast.success(setuju ? `Disetujui — berlaku sampai ${tanggalJam(r.berlaku_sampai)}` : "Permintaan ditolak");
      setCatatan("");
      setAlternatif("");
      setDurasi("");
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const batalkan = async () => {
    const r = await confirm({ title: `Batalkan permintaan ${row.no_permintaan}?`, tone: "danger", reason: true, reasonLabel: "Alasan pembatalan", confirmText: "Batalkan permintaan" });
    if (!r || r === true) return;
    try {
      await batal.mutateAsync(r.reason);
      toast.success("Permintaan dibatalkan");
    } catch (x) {
      toastGagal(x);
    }
  };

  const evalKunjungan = (kunj.data?.evaluasi ?? []).filter((e) => e.barang_id === row.barang_id);
  return (
    <Drawer open={p !== null} onOpenChange={(o) => !o && onClose()} width="max-w-3xl" title={`${row.no_permintaan} — ${row.barang_nama}${row.kekuatan ? ` ${row.kekuatan}` : ""}`} description={`${row.pasien_nama} · RM ${row.no_rm} · ${row.no_registrasi} (${row.unit_nama})`}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={row.status} map={STATUS_PPRA} />
          <Badge tone={AWARE[row.aware].tone}>AWaRe {AWARE[row.aware].label}</Badge>
          {row.darurat ? <Badge tone="danger"><Siren className="size-3" /> Darurat (dosis awal)</Badge> : null}
          {row.atc_kode && <Badge>{row.atc_kode}</Badge>}
        </div>
        {row.alergi && <Alert tone="danger" title="Alergi pasien">{row.alergi}</Alert>}
        <DescList
          items={[
            { label: "Pasien", value: `${row.pasien_nama} (${jenisKelamin(row.jenis_kelamin)}, ${umur(row.tanggal_lahir)})` },
            { label: "Dokter peminta", value: row.dokter_nama || row.diminta_nama || "-" },
            { label: "Diagnosis infeksi", value: `${row.diagnosis_infeksi}${row.icd10_kode ? ` (${row.icd10_kode})` : ""}` },
            { label: "Jenis terapi", value: JENIS_TERAPI[row.jenis_terapi] },
            { label: "Kultur", value: KULTUR[row.kultur] },
            { label: "Hasil kultur", value: row.hasil_kultur || "-" },
            { label: "Dosis / rute", value: `${row.dosis}${row.rute ? ` · ${row.rute}` : ""}` },
            { label: "Lama terapi", value: `${row.durasi_hari} hari` },
            { label: "Diajukan", value: `${tanggalJam(row.created_at)} — ${row.diminta_nama ?? "-"}` },
            { label: "Diputuskan", value: row.diputuskan_at ? `${tanggalJam(row.diputuskan_at)} — ${row.diputuskan_nama ?? "-"}` : "-" },
            { label: "Berlaku sampai", value: row.berlaku_sampai ? tanggalJam(row.berlaku_sampai) : "-" },
            { label: "Resep terkait", value: row.resep_id ? `Resep #${row.resep_id}` : "-" },
          ]}
        />
        <Card>
          <p className="text-sm font-semibold">Alasan klinis</p>
          <p className="mt-1 whitespace-pre-line text-sm">{row.alasan}</p>
          {row.catatan_keputusan && (
            <>
              <p className="mt-3 text-sm font-semibold">Catatan keputusan</p>
              <p className="mt-1 whitespace-pre-line text-sm">{row.catatan_keputusan}</p>
            </>
          )}
          {row.alternatif && <p className="mt-2 text-sm font-semibold text-warning">Alternatif disarankan: {row.alternatif}</p>}
        </Card>

        {row.status === "MENUNGGU" && can("ppra.setujui") && milikSaya && <Alert tone="info">Permintaan ini Anda ajukan sendiri — keputusan harus diberikan anggota Tim PPRA lain (pemisahan tugas).</Alert>}
        {bolehPutus && (
          <Card>
            <CardHeader title="Keputusan Tim PPRA" icon={<ShieldQuestion />} />
            <div className="space-y-4">
              <Field label="Catatan / rekomendasi" required={false} error={err.catatan} hint="Wajib diisi bila menolak.">
                <Textarea rows={3} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} placeholder="mis. Setuju 5 hari, evaluasi ulang/de-eskalasi setelah hasil kultur" />
              </Field>
              <FormGrid cols={2}>
                <Field label="Lama persetujuan" error={err.durasi_hari} hint={`Kosong = sesuai permintaan (${row.durasi_hari} hari)`}>
                  <AngkaInput bulat value={durasi} onChange={setDurasi} trailing="hari" />
                </Field>
                <Field label="Antibiotik alternatif (bila ditolak)" error={err.alternatif}>
                  <Input value={alternatif} onChange={(e) => setAlternatif(e.target.value)} maxLength={255} />
                </Field>
              </FormGrid>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="danger" icon={<XCircle />} loading={putuskan.isPending} onClick={() => putus(false)}>
                  Tolak
                </Button>
                <Button variant="success" icon={<CheckCircle2 />} loading={putuskan.isPending} onClick={() => putus(true)}>
                  Setujui
                </Button>
              </div>
            </div>
          </Card>
        )}

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold">Evaluasi Gyssens antibiotik ini</h3>
            {can("ppra.evaluasi") && row.status !== "DIBATALKAN" && (
              <Button size="sm" variant="outline" icon={<ClipboardCheck />} onClick={() => setEvaluasi(true)}>
                Evaluasi
              </Button>
            )}
          </div>
          {kunj.isLoading ? (
            <Spinner />
          ) : !evalKunjungan.length ? (
            <p className="text-sm text-muted">Belum dievaluasi.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {evalKunjungan.map((e) => (
                <li key={e.id}>
                  <Badge tone={e.kategori === "0" ? "success" : "warning"}>{e.kategori}</Badge> {GYSSENS[e.kategori]} <span className="text-muted">· {tanggal(e.tanggal)} · {e.evaluator_nama ?? "-"}{e.catatan ? ` — ${e.catatan}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {bolehBatal && (
          <div className="flex justify-end border-t border-border pt-4">
            <Button variant="danger-ghost" icon={<XCircle />} loading={batal.isPending} onClick={batalkan}>
              Batalkan permintaan
            </Button>
          </div>
        )}
      </div>
      <EvaluasiModal
        open={evaluasi}
        onOpenChange={setEvaluasi}
        preset={{ kunjungan_id: row.kunjungan_id, barang_id: row.barang_id, permintaan_id: row.id, label: `${row.barang_nama} · ${row.pasien_nama} · ${row.no_registrasi}` }}
      />
    </Drawer>
  );
}

// =============================================================================
// TAB PERMINTAAN
// =============================================================================
const FILTER_STATUS: { value: StatusPpra | ""; label: string }[] = [
  { value: "MENUNGGU", label: "Menunggu" },
  { value: "DISETUJUI", label: "Disetujui" },
  { value: "DITOLAK", label: "Ditolak" },
  { value: "DIBATALKAN", label: "Dibatalkan" },
  { value: "", label: "Semua" },
];

function PermintaanTab() {
  const qc = useQueryClient();
  const [f, setF] = useUrlState({ status: "MENUNGGU", q: "", page: "1" });
  const { data, isLoading, error, refetch } = usePpraList({ status: f.status, q: f.q, page: Number(f.page) || 1 });
  const [pilih, setPilih] = useState<PermintaanPpra | null>(null);
  // Permintaan baru / diputuskan di tempat lain → daftar langsung diperbarui.
  useSocketEvent("unit:PPRA", "ppra:update", () => qc.invalidateQueries({ queryKey: fkKeys.ppra }));
  const columns: Column<PermintaanPpra>[] = [
    { key: "no", header: "Permintaan", cell: (p) => <div><p className="font-mono text-[13px] font-semibold">{p.no_permintaan}</p><p className="text-xs text-muted">{tanggalJam(p.created_at)}</p></div> },
    { key: "pasien", header: "Pasien", cell: (p) => <div><p className="font-semibold">{p.pasien_nama}</p><p className="text-xs text-muted">RM {p.no_rm} · {p.unit_nama}</p></div> },
    {
      key: "ab",
      header: "Antibiotik",
      cell: (p) => (
        <div>
          <p className="font-semibold">{p.barang_nama}{p.kekuatan ? ` ${p.kekuatan}` : ""}</p>
          <p className="flex flex-wrap items-center gap-1 text-xs text-muted"><AwareBadge aware={p.aware} /> {p.dosis} · {p.durasi_hari} hari</p>
        </div>
      ),
    },
    { key: "dx", header: "Indikasi", hideOnMobile: true, cell: (p) => <div className="max-w-xs text-sm"><p>{p.diagnosis_infeksi}</p><p className="text-xs text-muted">{JENIS_TERAPI[p.jenis_terapi]} · {p.dokter_nama || p.diminta_nama}</p></div> },
    {
      key: "status",
      header: "Status",
      cell: (p) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={p.status} map={STATUS_PPRA} />
          {p.darurat ? <Badge tone="danger">Darurat</Badge> : null}
          {p.status === "DISETUJUI" && p.berlaku_sampai && <span className="text-xs text-muted">s.d. {tanggalJam(p.berlaku_sampai)}</span>}
        </div>
      ),
    },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
        {FILTER_STATUS.map((s) => (
          <Button key={s.value || "semua"} size="sm" variant={f.status === s.value ? "primary" : "outline"} onClick={() => setF({ status: s.value, page: "1" })}>
            {s.label}
          </Button>
        ))}
        <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="No. permintaan / pasien / RM / obat" className="w-full sm:ml-auto sm:w-72" shortcut={false} />
      </div>
      <DataTable
        columns={columns}
        rows={data?.data}
        rowKey={(p) => p.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        onRowClick={setPilih}
        rowClassName={(p) => (p.status === "MENUNGGU" && p.darurat ? "bg-danger-soft/30" : undefined)}
        empty={<EmptyState icon={<ShieldQuestion />} title={f.status === "MENUNGGU" ? "Tidak ada permintaan yang menunggu keputusan" : "Tidak ada permintaan"} />}
      />
      <Pagination meta={data?.meta} onPageChange={(pg) => setF({ page: String(pg) })} className="border-t border-border p-4" />
      <PermintaanDrawer p={pilih} onClose={() => setPilih(null)} />
    </Card>
  );
}

// =============================================================================
// TAB EVALUASI GYSSENS
// =============================================================================
function EvaluasiTab() {
  const { can } = useAuth();
  const [f, setF] = useUrlState({ dari: tigaPuluhHariLalu(), sampai: hariIni() });
  const { data = [], isLoading, error, refetch } = useEvaluasiPpra({ dari: f.dari, sampai: f.sampai });
  const [baru, setBaru] = useState(false);
  const columns: Column<EvaluasiPpra>[] = [
    { key: "tgl", header: "Tanggal", cell: (e) => tanggal(e.tanggal) },
    { key: "pasien", header: "Pasien", cell: (e) => <div><p className="font-semibold">{e.pasien_nama}</p><p className="text-xs text-muted">RM {e.no_rm} · {e.no_registrasi}</p></div> },
    { key: "ab", header: "Antibiotik", cell: (e) => <div className="flex flex-wrap items-center gap-1.5">{e.barang_nama} <AwareBadge aware={e.aware ?? null} /></div> },
    { key: "kat", header: "Kategori Gyssens", cell: (e) => <div className="max-w-sm"><Badge tone={e.kategori === "0" ? "success" : "warning"}>{e.kategori}</Badge> <span className="text-sm">{GYSSENS[e.kategori]}</span></div> },
    { key: "cat", header: "Catatan", hideOnMobile: true, cell: (e) => e.catatan ?? "—" },
    { key: "ev", header: "Evaluator", hideOnMobile: true, cell: (e) => e.evaluator_nama ?? "—" },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <Field label="Dari">
          <TanggalInput value={f.dari} onChange={(v) => v && setF({ dari: v })} max={f.sampai} />
        </Field>
        <Field label="Sampai">
          <TanggalInput value={f.sampai} onChange={(v) => v && setF({ sampai: v })} min={f.dari} max={hariIni()} />
        </Field>
        {can("ppra.evaluasi") && (
          <Button className="sm:ml-auto" icon={<Plus />} onClick={() => setBaru(true)}>
            Evaluasi baru
          </Button>
        )}
      </div>
      <DataTable columns={columns} rows={data} rowKey={(e) => e.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<ClipboardCheck />} title="Belum ada evaluasi pada periode ini" />} />
      <EvaluasiModal open={baru} onOpenChange={setBaru} preset={null} />
    </Card>
  );
}

// =============================================================================
// TAB LAPORAN (DDD/100 hari rawat, AWaRe, Gyssens)
// =============================================================================
function BarPersen({ label, persen, tone, sub }: { label: string; persen: number | null; tone: string; sub: string }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="font-semibold">{label}</span>
        <span className="tabular text-muted">{persen == null ? "—" : `${angka(persen, 1)}%`} · {sub}</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-surface-2">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, persen ?? 0)}%` }} />
      </div>
    </div>
  );
}

function LaporanTab() {
  const ruang = useRuangRawat();
  const [f, setF] = useUrlState({ dari: awalBulan(), sampai: hariIni(), unit: "" });
  const salah = f.sampai < f.dari;
  const { data, isLoading, error, refetch } = useLaporanPpra({ dari: f.dari, sampai: f.sampai, unit_id: f.unit }, !salah);
  const urutGyssens = useMemo(() => (Object.keys(GYSSENS) as GyssensKode[]).filter((k) => data?.gyssens.per_kategori[k]), [data]);
  const AWARE_BAR: Record<Aware, string> = { ACCESS: "bg-success", WATCH: "bg-warning", RESERVE: "bg-danger" };

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari">
            <TanggalInput value={f.dari} onChange={(v) => v && setF({ dari: v })} max={f.sampai} />
          </Field>
          <Field label="Sampai" error={salah ? "Sebelum tanggal awal" : undefined}>
            <TanggalInput value={f.sampai} onChange={(v) => v && setF({ sampai: v })} min={f.dari} />
          </Field>
          <Field label="Ruangan rawat inap">
            <Select className="w-full sm:w-64" value={f.unit} onChange={(e) => setF({ unit: e.target.value })} placeholder="Semua ruangan" options={ruang.data ?? []} />
          </Field>
        </div>
      </Card>
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
      ) : !data ? null : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="DDD / 100 hari rawat" value={data.ddd_per_100 == null ? "—" : angka(data.ddd_per_100, 2)} hint={`${angka(data.total_ddd, 2)} DDD total`} icon={<BarChart3 />} />
            <StatCard label="Hari rawat (sensus)" value={data.hari_rawat} hint="Jumlah malam pasien rawat inap" icon={<FlaskConical />} tone="info" />
            <StatCard label="Pasien mendapat antibiotik" value={data.pasien_antibiotik} hint="Resep rawat inap diserahkan" icon={<ShieldQuestion />} tone="accent" />
            <StatCard
              label="Gyssens kategori 0 (tepat)"
              value={data.gyssens.persen_tepat == null ? "—" : `${angka(data.gyssens.persen_tepat, 1)}%`}
              hint={`${angka(data.gyssens.total)} evaluasi`}
              icon={<ClipboardCheck />}
              tone={data.gyssens.persen_tepat != null && data.gyssens.persen_tepat < 50 ? "warning" : "success"}
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Proporsi AWaRe (berdasar DDD)" description={`Target WHO: kelompok Access ≥ ${data.target_access_persen}% dari total konsumsi antibiotik.`} />
              <div className="space-y-3">
                {(Object.keys(AWARE) as Aware[]).map((k) => (
                  <BarPersen key={k} label={AWARE[k].label} persen={data.aware[k].persen} tone={AWARE_BAR[k]} sub={`${angka(data.aware[k].ddd, 2)} DDD`} />
                ))}
                {data.aware.TANPA_KATEGORI.ddd > 0 && <BarPersen label="Belum dikategorikan" persen={data.aware.TANPA_KATEGORI.persen} tone="bg-subtle" sub={`${angka(data.aware.TANPA_KATEGORI.ddd, 2)} DDD`} />}
              </div>
              {data.aware.ACCESS.persen != null && data.aware.ACCESS.persen < data.target_access_persen && (
                <Alert tone="warning" className="mt-4">Proporsi Access {angka(data.aware.ACCESS.persen, 1)}% di bawah target {data.target_access_persen}%.</Alert>
              )}
            </Card>
            <Card>
              <CardHeader title="Permintaan persetujuan & evaluasi" />
              <DescList
                items={[
                  { label: "Menunggu", value: angka(data.permintaan.MENUNGGU) },
                  { label: "Disetujui", value: angka(data.permintaan.DISETUJUI) },
                  { label: "Ditolak", value: angka(data.permintaan.DITOLAK) },
                  { label: "Dibatalkan", value: angka(data.permintaan.DIBATALKAN) },
                  { label: "Dosis awal darurat", value: angka(data.permintaan.darurat) },
                  { label: "Total evaluasi Gyssens", value: angka(data.gyssens.total) },
                ]}
              />
              {urutGyssens.length > 0 && (
                <ul className="mt-4 space-y-1 text-sm">
                  {urutGyssens.map((k) => (
                    <li key={k} className="flex justify-between gap-2">
                      <span><Badge tone={k === "0" ? "success" : "warning"}>{k}</Badge> {GYSSENS[k]}</span>
                      <span className="tabular font-semibold">{angka(data.gyssens.per_kategori[k])}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {data.tidak_lengkap.length > 0 && (
            <Alert tone="warning" title="Data obat belum lengkap — DDD tidak dapat dihitung / kategori kosong">
              <ul className="mt-1 list-disc pl-5">
                {data.tidak_lengkap.map((t) => (
                  <li key={t.barang_id}>{t.nama}: lengkapi {t.kurang.join(" & ")}</li>
                ))}
              </ul>
              <a href="/farmasi/formularium?antibiotik=1" className="mt-2 inline-block font-semibold underline">Lengkapi di Formularium & Keselamatan Obat</a>
            </Alert>
          )}

          <Card padded={false}>
            <CardHeader className="p-4" title="Konsumsi antibiotik rawat inap" description={`Periode ${tanggal(data.periode.dari)} – ${tanggal(data.periode.sampai)} · dibuat ${tanggalJam(data.dibuat)}`} />
            <DataTable
              columns={[
                { key: "nama", header: "Antibiotik", cell: (i) => <div><p className="font-semibold">{i.nama}{i.kekuatan ? ` ${i.kekuatan}` : ""}</p><p className="font-mono text-xs text-muted">{i.atc_kode ?? "ATC —"}</p></div> },
                { key: "aware", header: "AWaRe", cell: (i) => <AwareBadge aware={i.aware} /> },
                { key: "ddd", header: "DDD WHO", hideOnMobile: true, cell: (i) => i.ddd_who ?? "—" },
                { key: "qty", header: "Jumlah diserahkan", align: "right", cell: (i) => `${angka(i.qty, 2)} ${i.satuan}` },
                { key: "pasien", header: "Pasien", align: "right", hideOnMobile: true, cell: (i) => angka(i.pasien) },
                { key: "jml", header: "Jumlah DDD", align: "right", cell: (i) => (i.jumlah_ddd == null ? "—" : angka(i.jumlah_ddd, 2)) },
                { key: "per100", header: "DDD/100 HR", align: "right", cell: (i) => (i.ddd_per_100 == null ? "—" : <b>{angka(i.ddd_per_100, 2)}</b>) },
              ]}
              rows={data.items}
              rowKey={(i) => i.barang_id}
              empty={<EmptyState icon={<BarChart3 />} title="Tidak ada antibiotik rawat inap yang diserahkan pada periode ini" />}
            />
          </Card>
        </>
      )}
    </div>
  );
}

// =============================================================================
// HALAMAN
// =============================================================================
export function PpraPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "permintaan" });
  return (
    <div className="space-y-6">
      <PageHeader
        title="PPRA — Pengendalian Resistensi Antimikroba"
        description="Persetujuan antibiotik Reserve, evaluasi kualitatif Gyssens, dan konsumsi DDD/100 hari rawat (Permenkes 28/2021)."
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "permintaan", label: "Permintaan persetujuan", icon: <ShieldQuestion /> },
          { value: "evaluasi", label: "Evaluasi Gyssens", icon: <ClipboardCheck />, hidden: !can("ppra.lihat", "ppra.evaluasi", "ppra.kelola", "prognas.lihat") },
          { value: "laporan", label: "Laporan DDD & AWaRe", icon: <BarChart3 />, hidden: !can("ppra.lihat", "ppra.kelola", "prognas.lihat") },
        ]}
      >
        <TabPanel value="permintaan" className="pt-5">
          <PermintaanTab />
        </TabPanel>
        <TabPanel value="evaluasi" className="pt-5">
          <EvaluasiTab />
        </TabPanel>
        <TabPanel value="laporan" className="pt-5">
          <LaporanTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
