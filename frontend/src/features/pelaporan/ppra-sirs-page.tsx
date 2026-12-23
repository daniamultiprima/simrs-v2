"use client";

/**
 * LAPORAN PPRA FORMAT SIRS "RL 3.19.x" (Juknis SIRS Rev.7) — N1-11.
 * Tab: laporan agregat 3.19.2–3.19.8 · penilaian kepatuhan antibiotik empiris (3.19.8) · line list isolat
 * tanpa identitas untuk NCC surveilans AMR / WHONET.
 * CATATAN: berbeda dengan "RL 3.19 Cara Bayar" pada menu Pelaporan RL (Juknis SIRS 6.3).
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ClipboardCheck, Download, FileSpreadsheet, FlaskConical, Info } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { downloadFromApi } from "@/lib/download";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { FilterPeriode, awalBulan, useAksi } from "@/features/mutu-klinis/shared";

const K = "ppra-sirs";
type Katalog = { sumber: string; laporan: { kode: string; judul: string; periode: string }[]; catatan_3191: string };
type Col = { key: string; label: string; type: "text" | "number" | "percent" };
type Laporan = { kode: string; judul: string; sumber: string; periode: { dari: string; sampai: string; label: string }; tables: { judul: string; columns: Col[]; rows: Record<string, unknown>[] }[]; catatan: string[] };
type Kandidat = { kunjungan_id: number; no_registrasi: string; no_rm: string; pasien_nama: string; unit_nama: string; waktu_masuk: string; waktu_selesai: string | null; diagnosis: string[] };
type Entri = { diagnosis: string; antibiotik: string; tepat_jenis: boolean; tepat_dosis: boolean; tepat_interval: boolean; tepat_rute: boolean; catatan?: string | null };
type Penilaian = { id: number; kunjungan_id: number; no_rm: string; pasien_nama: string; no_registrasi: string; unit_nama: string; tanggal_mulai_terapi: string; ruang: string; kelompok_usia: string; patuh: number; penilaian: Entri[]; evaluator_nama: string | null };
type Konteks = {
  info: { id: number; no_registrasi: string; waktu_masuk: string; waktu_selesai: string | null; umur: number | null; no_rm: string; pasien_nama: string; pernah_icu: number };
  diagnosa: { icd10_kode: string; nama: string; tipe: string }[]; antibiotik: { nama: string; aware: string | null; signa: string | null; rute: string | null; waktu_resep: string; waktu_serah: string | null }[];
  diagnosis_kandidat: string[]; penilaian: (Omit<Penilaian, "penilaian"> & { penilaian: Entri[] | string; acuan: string; catatan: string | null }) | null;
};
const DX: Record<string, string> = { PNEUMONIA: "Pneumonia", SEPSIS: "Sepsis", ISK: "Infeksi saluran kemih" };
const KRITERIA: [keyof Entri, string][] = [["tepat_jenis", "Tepat jenis"], ["tepat_dosis", "Tepat dosis"], ["tepat_interval", "Tepat interval"], ["tepat_rute", "Tepat rute"]];

function fmt(v: unknown, type: Col["type"]) {
  if (v === null || v === undefined || v === "") return "-";
  if (type === "number") return angka(Number(v), 2);
  if (type === "percent") return `${angka(Number(v), 2)}%`;
  return String(v);
}

function LaporanTab({ katalog, bolehEkspor }: { katalog: Katalog; bolehEkspor: boolean }) {
  const now = new Date();
  const [s, set] = useUrlState({ kode: "PPRA-3.19.2", tahun: String(now.getFullYear()), mode: "triwulan", triwulan: String(Math.floor(now.getMonth() / 3) + 1), bulan: String(now.getMonth() + 1) });
  const q = { tahun: s.tahun, triwulan: s.mode === "triwulan" ? s.triwulan : undefined, bulan: s.mode === "bulan" ? s.bulan : undefined };
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "laporan", s.kode, q], queryFn: ({ signal }) => api.get<Laporan>(`/pelaporan/ppra-sirs/${s.kode}`, q, signal), placeholderData: keepPreviousData });
  const unduh = async () => {
    try {
      await downloadFromApi(`/pelaporan/ppra-sirs/${s.kode}`, { ...q, format: "csv" }, `${s.kode}.csv`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const tahun = Array.from({ length: 6 }, (_, i) => String(now.getFullYear() - i));
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <Field label="Laporan" className="min-w-72 flex-1"><Select value={s.kode} onChange={(e) => set({ kode: e.target.value })} options={katalog.laporan.map((l) => ({ value: l.kode, label: l.judul }))} /></Field>
          <Field label="Tahun" className="w-28"><Select value={s.tahun} onChange={(e) => set({ tahun: e.target.value })} options={tahun.map((t) => ({ value: t, label: t }))} /></Field>
          <Field label="Periode" className="w-36"><Select value={s.mode} onChange={(e) => set({ mode: e.target.value })} options={[{ value: "triwulan", label: "Triwulan" }, { value: "bulan", label: "Bulan" }, { value: "tahun", label: "Setahun" }]} /></Field>
          {s.mode === "triwulan" && <Field label="Triwulan" className="w-28"><Select value={s.triwulan} onChange={(e) => set({ triwulan: e.target.value })} options={["1", "2", "3", "4"].map((t) => ({ value: t, label: ["I", "II", "III", "IV"][Number(t) - 1] }))} /></Field>}
          {s.mode === "bulan" && <Field label="Bulan" className="w-28"><Select value={s.bulan} onChange={(e) => set({ bulan: e.target.value })} options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} /></Field>}
          {bolehEkspor && <Button variant="outline" icon={<Download />} onClick={unduh}>CSV</Button>}
        </div>
      </Card>
      {error ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : isLoading || !data ? <Skeleton className="h-64" /> : (
        <>
          <p className="text-sm text-muted">{data.judul} · {data.periode.label} ({tanggal(data.periode.dari)} – {tanggal(data.periode.sampai)})</p>
          {data.tables.map((t) => (
            <Card key={t.judul} padded={false}>
              <CardHeader className="p-4 pb-0" title={t.judul} />
              <DataTable
                columns={t.columns.map((c) => ({ key: c.key, header: c.label, align: c.type === "text" ? ("left" as const) : ("right" as const), cell: (r: Record<string, unknown>) => fmt(r[c.key], c.type) }))}
                rows={t.rows}
                rowKey={(r) => JSON.stringify(r)}
                empty={<EmptyState title="Tidak ada data pada periode ini" />}
              />
            </Card>
          ))}
          <Alert tone="info" title="Catatan"><ul className="list-disc space-y-1 pl-5">{data.catatan.map((c) => <li key={c}>{c}</li>)}</ul></Alert>
        </>
      )}
    </div>
  );
}

function PenilaianModal({ kid, onClose }: { kid: number | null; onClose: () => void }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "konteks", kid], queryFn: () => api.get<Konteks>(`/farmasi-klinis/ppra-empiris/kunjungan/${kid}`), enabled: Boolean(kid) });
  const aksi = useAksi(K);
  const [f, setF] = useState<{ tanggal_mulai_terapi: string; ruang: string; acuan: string; catatan: string; penilaian: Entri[] } | null>(null);
  const [siap, setSiap] = useState<number | null>(null);
  if (data && siap !== data.info.id) {
    setSiap(data.info.id);
    const p = data.penilaian;
    const pen = p ? (typeof p.penilaian === "string" ? (JSON.parse(p.penilaian) as Entri[]) : p.penilaian) : null;
    setF({
      tanggal_mulai_terapi: p?.tanggal_mulai_terapi?.slice(0, 10) ?? String(data.antibiotik[0]?.waktu_serah ?? data.antibiotik[0]?.waktu_resep ?? data.info.waktu_masuk).slice(0, 10),
      ruang: p?.ruang ?? (data.info.pernah_icu ? "ICU" : "NON_ICU"),
      acuan: p?.acuan ?? "PPAB",
      catatan: p?.catatan ?? "",
      penilaian: pen ?? data.diagnosis_kandidat.map((dx) => ({ diagnosis: dx, antibiotik: data.antibiotik[0]?.nama ?? "", tepat_jenis: false, tepat_dosis: false, tepat_interval: false, tepat_rute: false, catatan: "" })),
    });
  }
  const simpan = async () => {
    if (!f) return;
    if (!f.penilaian.length) return toast.error("Tambahkan minimal satu diagnosis");
    if (f.penilaian.some((e) => !e.antibiotik.trim())) return toast.error("Isi antibiotik empiris setiap diagnosis");
    try {
      await aksi.mutateAsync({ method: "put", path: `/farmasi-klinis/ppra-empiris/kunjungan/${kid}`, body: { ...f, catatan: f.catatan || null, penilaian: f.penilaian.map((e) => ({ ...e, catatan: e.catatan || null })) } });
      toast.success("Penilaian kepatuhan tersimpan");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  const setEntri = (i: number, v: Partial<Entri>) => f && setF({ ...f, penilaian: f.penilaian.map((e, j) => (j === i ? { ...e, ...v } : e)) });
  const belum = f ? Object.keys(DX).filter((d) => !f.penilaian.some((e) => e.diagnosis === d)) : [];
  return (
    <Modal open={kid !== null} onOpenChange={(o) => !o && onClose()} size="xl" title="Kepatuhan antibiotik empiris (RL 3.19.8)" description="Tepat jenis · dosis · interval · rute terhadap PPK/PPAB RS. Durasi tidak dinilai. Satu diagnosis tidak patuh = pasien tidak patuh." onSubmit={simpan} footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
      {isLoading ? <Skeleton className="h-48" /> : error || !data || !f ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-4">
          <DescList cols={3} items={[
            { label: "Pasien", value: `${data.info.pasien_nama} · RM ${data.info.no_rm}` },
            { label: "Rawat inap", value: `${tanggal(data.info.waktu_masuk)} – ${data.info.waktu_selesai ? tanggal(data.info.waktu_selesai) : "dirawat"}` },
            { label: "Umur saat masuk", value: data.info.umur == null ? "-" : `${data.info.umur} th (${Number(data.info.umur) < 18 ? "anak" : "dewasa"})` },
          ]} />
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div><p className="font-semibold">Diagnosis</p><p className="text-muted">{data.diagnosa.map((d) => `${d.icd10_kode} ${d.nama}`).join("; ") || "-"}</p></div>
            <div><p className="font-semibold">Antibiotik diserahkan</p><p className="text-muted">{data.antibiotik.map((a) => `${a.nama}${a.signa ? ` (${a.signa}${a.rute ? `, ${a.rute}` : ""})` : ""}`).join("; ") || "-"}</p></div>
          </div>
          <FormGrid cols={3}>
            <Field label="Mulai terapi empiris" required><Input type="date" value={f.tanggal_mulai_terapi} min={data.info.waktu_masuk.slice(0, 10)} max={(data.info.waktu_selesai ?? toInputDate()).slice(0, 10)} onChange={(e) => setF({ ...f, tanggal_mulai_terapi: e.target.value })} /></Field>
            <Field label="Ruang saat terapi" required><Select value={f.ruang} onChange={(e) => setF({ ...f, ruang: e.target.value })} options={[{ value: "ICU", label: "ICU" }, { value: "NON_ICU", label: "Non-ICU" }]} /></Field>
            <Field label="Acuan" required><Select value={f.acuan} onChange={(e) => setF({ ...f, acuan: e.target.value })} options={[{ value: "PPAB", label: "Panduan Penggunaan Antibiotik (PPAB)" }, { value: "PPK", label: "Panduan Praktik Klinis (PPK)" }]} /></Field>
          </FormGrid>
          {f.penilaian.map((e, i) => (
            <Card key={e.diagnosis}>
              <CardHeader title={DX[e.diagnosis]} actions={<Button size="sm" variant="danger-ghost" onClick={() => setF({ ...f, penilaian: f.penilaian.filter((_, j) => j !== i) })}>Hapus</Button>} />
              <FormGrid cols={2}>
                <Field label="Antibiotik empiris" required><Input value={e.antibiotik} maxLength={255} onChange={(ev) => setEntri(i, { antibiotik: ev.target.value })} /></Field>
                <div className="flex flex-wrap items-end gap-4 pb-2">{KRITERIA.map(([k, l]) => <Checkbox key={k} label={l} checked={Boolean(e[k])} onChange={(ev) => setEntri(i, { [k]: ev.target.checked } as Partial<Entri>)} />)}</div>
                <Field label="Catatan" className="sm:col-span-2"><Input value={e.catatan ?? ""} maxLength={500} onChange={(ev) => setEntri(i, { catatan: ev.target.value })} /></Field>
              </FormGrid>
            </Card>
          ))}
          {belum.length > 0 && <div className="flex flex-wrap gap-2">{belum.map((d) => <Button key={d} size="sm" variant="outline" onClick={() => setF({ ...f, penilaian: [...f.penilaian, { diagnosis: d, antibiotik: data.antibiotik[0]?.nama ?? "", tepat_jenis: false, tepat_dosis: false, tepat_interval: false, tepat_rute: false, catatan: "" }] })}>+ {DX[d]}</Button>)}</div>}
          <Field label="Catatan umum"><Textarea rows={2} maxLength={1000} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
        </div>
      )}
    </Modal>
  );
}

function EmpirisTab({ bolehTulis }: { bolehTulis: boolean }) {
  const [p, setP] = useUrlState({ e_dari: awalBulan(), e_sampai: toInputDate(), e_page: "1" });
  const [kid, setKid] = useState<number | null>(null);
  const q = { dari: p.e_dari, sampai: p.e_sampai };
  const kandidat = useQuery({ queryKey: [K, "kandidat", q], queryFn: ({ signal }) => api.get<Kandidat[]>("/farmasi-klinis/ppra-empiris/kandidat", q, signal), enabled: bolehTulis && p.e_dari <= p.e_sampai });
  const list = useQuery({ queryKey: [K, "empiris", q, p.e_page], queryFn: ({ signal }) => api.list<Penilaian>("/farmasi-klinis/ppra-empiris", { ...q, page: Number(p.e_page) || 1 }, signal), placeholderData: keepPreviousData, enabled: p.e_dari <= p.e_sampai });
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}><div className="flex flex-wrap items-end gap-3 p-4"><FilterPeriode dari={p.e_dari} sampai={p.e_sampai} onChange={(v) => setP({ e_dari: v.dari, e_sampai: v.sampai, e_page: "1" })} /></div></Card>
      {bolehTulis && (
        <Card padded={false}>
          <CardHeader className="p-4 pb-0" title="Kandidat belum dinilai" description="Pasien RI masuk pada periode, mendapat antibiotik, dengan diagnosis pneumonia (J12–J18), sepsis (A40, A41, P36, O85) atau ISK (N39.0, N30, N10, N12, O23, P39.3)." />
          <DataTable
            columns={[
              { key: "p", header: "Pasien", cell: (k: Kandidat) => <div><p className="font-semibold">{k.pasien_nama}</p><p className="text-xs text-muted">RM {k.no_rm} · {k.no_registrasi}</p></div> },
              { key: "u", header: "Ruang", hideOnMobile: true, cell: (k) => k.unit_nama },
              { key: "m", header: "Masuk", hideOnMobile: true, cell: (k) => tanggal(k.waktu_masuk) },
              { key: "d", header: "Diagnosis", cell: (k) => <div className="flex flex-wrap gap-1">{k.diagnosis.map((d) => <Badge key={d} tone="info">{DX[d]}</Badge>)}</div> },
              { key: "a", header: "", cell: (k) => <Button size="sm" onClick={() => setKid(k.kunjungan_id)}>Nilai</Button> },
            ]}
            rows={kandidat.data}
            rowKey={(k) => k.kunjungan_id}
            loading={kandidat.isLoading}
            error={kandidat.error ? errorMessage(kandidat.error) : null}
            onRetry={() => kandidat.refetch()}
            empty={<EmptyState icon={<ClipboardCheck />} title="Tidak ada kandidat" />}
          />
        </Card>
      )}
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title={`Penilaian (${angka(list.data?.meta.total ?? 0)})`} description={list.data ? `Patuh: ${angka((list.data.meta as unknown as { patuh: number }).patuh ?? 0)} pasien` : undefined} />
        <DataTable
          columns={[
            { key: "p", header: "Pasien", cell: (x: Penilaian) => <div><p className="font-semibold">{x.pasien_nama}</p><p className="text-xs text-muted">RM {x.no_rm} · {x.no_registrasi}</p></div> },
            { key: "t", header: "Mulai terapi", hideOnMobile: true, cell: (x) => tanggal(x.tanggal_mulai_terapi) },
            { key: "r", header: "Ruang / usia", hideOnMobile: true, cell: (x) => `${x.ruang === "ICU" ? "ICU" : "Non-ICU"} · ${x.kelompok_usia === "ANAK" ? "anak" : "dewasa"}` },
            { key: "d", header: "Diagnosis", cell: (x) => (x.penilaian ?? []).map((e) => DX[e.diagnosis]).join(", ") },
            { key: "s", header: "Hasil", cell: (x) => <Badge tone={x.patuh ? "success" : "danger"}>{x.patuh ? "Patuh" : "Tidak patuh"}</Badge> },
          ]}
          rows={list.data?.data}
          rowKey={(x) => x.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(x) => (bolehTulis ? setKid(x.kunjungan_id) : undefined)}
          empty={<EmptyState title="Belum ada penilaian pada periode ini" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(pg) => setP({ e_page: String(pg) })} className="p-4" />
      </Card>
      <PenilaianModal kid={kid} onClose={() => setKid(null)} />
    </div>
  );
}

function LineListTab() {
  const tahunLalu = new Date().getFullYear() - 1;
  const [f, setF] = useState({ dari: `${tahunLalu}-01-01`, sampai: `${tahunLalu}-12-31`, format: "NCC", dedup: true });
  const [busy, setBusy] = useState(false);
  const unduh = async () => {
    if (f.dari > f.sampai) return toast.error("Periode tidak valid");
    setBusy(true);
    try {
      const nama = await downloadFromApi("/pelaporan/ppra-sirs/line-list", { dari: f.dari, sampai: f.sampai, format: f.format, dedup: f.dedup ? "1" : "0" }, "amr.csv");
      toast.success(`Diunduh: ${nama}`);
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4 pt-4">
      <Alert tone="info" title="Line list surveilans AMR (Kepdirjen HK.02.02/D/1476/2026)">
        Data berbasis spesimen (termasuk biakan negatif) dengan kode pasien & spesimen PSEUDONIM — nama, tanggal lahir, alamat, NIK & No. RM tidak dikeluarkan. Periode surveilans 1 Jan–31 Des; kirim ke NCC paling lambat 30 April tahun berikutnya. Format WHONET memakai nama kolom gaya WHONET untuk impor via BacLink (peta kolom perlu dikonfigurasi lab).
      </Alert>
      <Card>
        <FormGrid cols={4}>
          <Field label="Dari"><Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} /></Field>
          <Field label="Sampai"><Input type="date" min={f.dari} value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} /></Field>
          <Field label="Format"><Select value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })} options={[{ value: "NCC", label: "NCC (kolom data minimal pedoman)" }, { value: "WHONET", label: "WHONET / BacLink" }]} /></Field>
          <div className="flex items-end pb-2"><Checkbox label="Deduplikasi (isolat pertama)" checked={f.dedup} onChange={(e) => setF({ ...f, dedup: e.target.checked })} /></div>
        </FormGrid>
        <div className="mt-4"><Button icon={<Download />} loading={busy} onClick={unduh}>Unduh CSV</Button></div>
      </Card>
    </div>
  );
}

export function PpraSirsPage() {
  const { can } = useAuth();
  const [t, setT] = useUrlState({ tab: "laporan" });
  const katalog = useQuery({ queryKey: [K, "katalog"], queryFn: () => api.get<Katalog>("/pelaporan/ppra-sirs"), staleTime: Infinity });
  const ekspor = can("ppra_sirs.ekspor", "pelaporan.ekspor");
  const tulis = can("ppra.evaluasi", "ppra.kelola");
  return (
    <div className="space-y-4">
      <PageHeader title="Laporan PPRA (SIRS RL 3.19.x)" description="Pelaporan Program Pengendalian Resistansi Antimikroba format Juknis SIRS Online Rev.7 + line list isolat untuk NCC/WHONET." />
      <Alert tone="warning" title="Penomoran berbeda dengan RL 3.19 Cara Bayar">
        <span className="inline-flex items-start gap-1"><Info className="mt-0.5 size-4 shrink-0" />{katalog.data?.sumber ?? "Juknis SIRS Rev.7"}. Naskah resmi Rev.7 belum dipublikasikan — cocokkan kolom dengan formulir di SIRS sebelum input. {katalog.data?.catatan_3191}</span>
      </Alert>
      {katalog.error ? <ErrorState message={errorMessage(katalog.error)} onRetry={() => katalog.refetch()} /> : !katalog.data ? <Skeleton className="h-40" /> : (
        <Tabs
          value={t.tab}
          onValueChange={(tab) => setT({ tab })}
          items={[
            { value: "laporan", label: "Laporan RL 3.19.x", icon: <FileSpreadsheet /> },
            { value: "empiris", label: "Kepatuhan empiris (3.19.8)", icon: <ClipboardCheck />, hidden: !can("ppra.lihat", "ppra.evaluasi", "ppra.kelola", "ppra_sirs.lihat") },
            { value: "linelist", label: "Line list NCC/WHONET", icon: <FlaskConical />, hidden: !can("ppra_sirs.ekspor") },
          ]}
        >
          <TabPanel value="laporan"><LaporanTab katalog={katalog.data} bolehEkspor={ekspor} /></TabPanel>
          <TabPanel value="empiris">{can("ppra.lihat", "ppra.evaluasi", "ppra.kelola", "ppra_sirs.lihat") ? <EmpirisTab bolehTulis={tulis} /> : null}</TabPanel>
          <TabPanel value="linelist">{can("ppra_sirs.ekspor") ? <LineListTab /> : null}</TabPanel>
        </Tabs>
      )}
    </div>
  );
}
