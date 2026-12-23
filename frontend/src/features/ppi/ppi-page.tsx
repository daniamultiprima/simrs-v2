"use client";

/**
 * PPI — surveilans HAIs (sensus harian hari-alat & kejadian infeksi) dan audit
 * kepatuhan kebersihan tangan / APD (sumber INM 1 & 2).
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, Bug, ClipboardList, Hand } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card, CardHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";

type Laju = { kasus: number; penyebut: number; nilai: number | null; satuan: string };
type Kepatuhan = { peluang: number; patuh: number; persen: number | null; per_profesi: { profesi: string; peluang: number; patuh: number; persen: number | null }[] };
type Rekap = { laju: Record<"ISK" | "IADP" | "VAP" | "PHLEBITIS" | "IDO", Laju>; kebersihan_tangan: Kepatuhan; apd: Kepatuhan; hari_alat: Record<string, number> };

const JENIS_HAIS = ["ISK", "IADP", "VAP", "IDO", "PHLEBITIS", "HAP", "DEKUBITUS"];
const PROFESI = ["DOKTER", "PERAWAT", "BIDAN", "ANALIS", "RADIOGRAFER", "FARMASI", "GIZI", "CLEANING", "LAINNYA"];
const ALAT: { key: string; label: string }[] = [
  { key: "kateter_urin", label: "Kateter urin" },
  { key: "cvl", label: "CVL" },
  { key: "ventilator", label: "Ventilator" },
  { key: "infus_perifer", label: "Infus perifer" },
  { key: "pasca_operasi", label: "Pasca operasi" },
];

function useUnitRawat() {
  return useQuery({ queryKey: ["unit", "rawat"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: ["RAWAT_INAP", "ICU"] }), staleTime: 10 * 60_000 });
}
const fmt = (v: number | null) => (v == null ? "—" : v.toLocaleString("id-ID", { maximumFractionDigits: 2 }));

export function PpiPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const units = useUnitRawat();
  const [tab, setTab] = useState("rekap");
  const [unitId, setUnitId] = useState("");
  const [dari, setDari] = useState(`${toInputDate().slice(0, 7)}-01`);
  const [sampai, setSampai] = useState(toInputDate());
  const params = { dari, sampai, unit_id: unitId || undefined };
  const rekap = useQuery({ queryKey: ["ppi", "rekap", params], queryFn: () => api.get<Rekap>("/ppi/rekap", params) });
  const sensus = useQuery({ queryKey: ["ppi", "sensus", params], queryFn: () => api.get<Record<string, unknown>[]>("/ppi/sensus", params), enabled: tab === "sensus" });
  const kejadian = useQuery({ queryKey: ["ppi", "kejadian", params], queryFn: () => api.get<Record<string, unknown>[]>("/ppi/kejadian", params), enabled: tab === "kejadian" });
  const audit = useQuery({ queryKey: ["ppi", "audit", params], queryFn: () => api.get<Record<string, unknown>[]>("/ppi/audit", params), enabled: tab === "audit" });
  const mut = useMutation({ mutationFn: (v: { method: "put" | "post"; path: string; body: unknown }) => (v.method === "put" ? api.put(v.path, v.body) : api.post(v.path, v.body)), onSuccess: () => qc.invalidateQueries({ queryKey: ["ppi"] }) });
  const kirim = (method: "put" | "post", path: string, body: unknown, pesan: string, reset?: () => void) =>
    mut.mutateAsync({ method, path, body }).then(() => { toast.success(pesan); reset?.(); }).catch((e) => toastGagal(e));

  const [s, setS] = useState<{ tanggal: string; unit_id: string } & Record<"jumlah_pasien" | "kateter_urin" | "cvl" | "ventilator" | "infus_perifer" | "pasca_operasi", number | "">>({ tanggal: toInputDate(), unit_id: "", jumlah_pasien: "", kateter_urin: 0, cvl: 0, ventilator: 0, infus_perifer: 0, pasca_operasi: 0 });
  const [k, setK] = useState({ tanggal: toInputDate(), unit_id: "", jenis: "ISK", pasien_id: null as number | null, hasil_kultur: "", keterangan: "" });
  const [a, setA] = useState({ tanggal: toInputDate(), unit_id: "", jenis: "KEBERSIHAN_TANGAN", profesi: "PERAWAT", peluang: "" as number | "", patuh: "" as number | "" });
  // Hitungan (pasien, peluang) = bilangan bulat ≥ 0; "" boleh (dicek terpisah bila wajib).
  const bulatSah = (v: number | "") => v === "" || (Number.isInteger(v) && v >= 0);
  const galatAudit = a.peluang !== "" && !(bulatSah(a.peluang) && a.peluang >= 1) ? "peluang" : a.patuh !== "" && !(bulatSah(a.patuh) && (a.peluang === "" || a.patuh <= a.peluang)) ? "patuh" : null;

  const saran = async () => {
    if (!s.unit_id) return toast.error("Pilih ruangan dulu");
    try {
      const r = await api.get<{ jumlah_pasien: number }>("/ppi/sensus/saran", { unit_id: s.unit_id, tanggal: s.tanggal });
      setS((p) => ({ ...p, jumlah_pasien: Number(r.jumlah_pasien) }));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const r = rekap.data;
  const tile = (key: keyof Rekap["laju"], label: string) => (
    <StatCard key={key} label={`${label} (${r?.laju[key].satuan ?? ""})`} value={fmt(r?.laju[key].nilai ?? null)} hint={r ? `${angka(r.laju[key].kasus)} kasus / ${angka(r.laju[key].penyebut)} ${key === "IDO" ? "pasien" : "hari-alat"}` : undefined} tone="info" />
  );
  const unitOpts = [{ value: "", label: "— Pilih —" }, ...(units.data ?? [])];

  return (
    <>
      <PageHeader title="Pencegahan & Pengendalian Infeksi" description="Surveilans HAIs, sensus hari-alat, dan audit kepatuhan kebersihan tangan & APD." />
      <Card padded={false} className="mb-4">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <Select value={unitId} onChange={(e) => setUnitId(e.target.value)} className="w-56" options={[{ value: "", label: "Semua ruangan" }, ...(units.data ?? [])]} />
          <Input type="date" value={dari} onChange={(e) => setDari(e.target.value)} className="w-40" />
          <Input type="date" value={sampai} onChange={(e) => setSampai(e.target.value)} className="w-40" />
        </div>
      </Card>
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "rekap", label: "Rekap", icon: <Activity /> },
          { value: "sensus", label: "Sensus harian", icon: <ClipboardList /> },
          { value: "kejadian", label: "Kejadian HAIs", icon: <Bug /> },
          { value: "audit", label: "Audit kepatuhan", icon: <Hand /> },
        ]}
      >
        <TabPanel value="rekap">
          {rekap.error ? (
            <ErrorState message={errorMessage(rekap.error)} onRetry={() => rekap.refetch()} />
          ) : rekap.isLoading || !r ? (
            <Spinner />
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{(["ISK", "IADP", "VAP", "PHLEBITIS", "IDO"] as const).map((x) => tile(x, x === "PHLEBITIS" ? "Phlebitis" : x))}</div>
              <div className="grid gap-4 lg:grid-cols-2">
                {([["kebersihan_tangan", "Kepatuhan kebersihan tangan (target ≥ 85%)"], ["apd", "Kepatuhan APD (target 100%)"]] as const).map(([key, label]) => (
                  <Card key={key}>
                    <CardHeader title={label} description={`${angka(r[key].patuh)} patuh dari ${angka(r[key].peluang)} peluang`} actions={<span className="tabular text-2xl font-extrabold">{r[key].persen == null ? "—" : `${fmt(r[key].persen)}%`}</span>} />
                    <DataTable
                      rows={r[key].per_profesi}
                      rowKey={(x) => x.profesi}
                      empty={<EmptyState title="Belum ada audit" />}
                      columns={[
                        { key: "profesi", header: "Profesi" },
                        { key: "pp", header: "Patuh / peluang", align: "right", cell: (x) => <span className="tabular">{angka(x.patuh)} / {angka(x.peluang)}</span> },
                        { key: "persen", header: "%", align: "right", cell: (x) => <span className="tabular font-semibold">{fmt(x.persen)}%</span> },
                      ]}
                    />
                  </Card>
                ))}
              </div>
            </div>
          )}
        </TabPanel>

        <TabPanel value="sensus">
          {can("ppi.input") && (
            <Card className="mb-4">
              <CardHeader title="Input sensus harian" description="Jumlah pasien terpasang alat pada hari tersebut (penyebut laju HAIs)." />
              <FormGrid cols={4}>
                <Field label="Tanggal"><Input type="date" max={toInputDate()} value={s.tanggal} onChange={(e) => setS((p) => ({ ...p, tanggal: e.target.value }))} /></Field>
                <Field label="Ruangan"><Select value={s.unit_id} onChange={(e) => setS((p) => ({ ...p, unit_id: e.target.value }))} options={unitOpts} /></Field>
                <Field label="Jumlah pasien" hint={<button type="button" onClick={saran} className="font-semibold text-primary-600 hover:underline">Isi otomatis dari data rawat inap</button>}>
                  <AngkaInput bulat value={s.jumlah_pasien} onChange={(v) => setS((p) => ({ ...p, jumlah_pasien: v }))} invalid={!bulatSah(s.jumlah_pasien)} />
                </Field>
                {ALAT.map((x) => {
                  const v = (s as unknown as Record<string, number | "">)[x.key];
                  return (
                    <Field key={x.key} label={x.label} error={bulatSah(v) ? undefined : "Bilangan bulat ≥ 0"}>
                      <AngkaInput bulat value={v} onChange={(n) => setS((p) => ({ ...p, [x.key]: n }))} invalid={!bulatSah(v)} />
                    </Field>
                  );
                })}
              </FormGrid>
              <div className="mt-4 flex justify-end">
                <Button loading={mut.isPending} onClick={() => (s.jumlah_pasien === "" ? toast.error("Isi jumlah pasien") : Object.entries(s).some(([kk, v]) => kk !== "tanggal" && kk !== "unit_id" && !bulatSah(v as number | "")) ? toast.error("Jumlah harus bilangan bulat ≥ 0") : kirim("put", "/ppi/sensus", Object.fromEntries(Object.entries(s).map(([kk, v]) => [kk, kk === "tanggal" ? v : v === "" ? 0 : Number(v)])), "Sensus disimpan"))}>Simpan sensus</Button>
              </div>
            </Card>
          )}
          <Card padded={false}>
            <DataTable
              rows={sensus.data}
              loading={sensus.isLoading}
              error={sensus.error ? errorMessage(sensus.error) : null}
              onRetry={() => sensus.refetch()}
              rowKey={(x) => String(x.id)}
              empty={<EmptyState title="Belum ada sensus" />}
              columns={[
                { key: "tanggal", header: "Tanggal", cell: (x) => tanggal(String(x.tanggal)) },
                { key: "unit_nama", header: "Ruangan" },
                { key: "jumlah_pasien", header: "Pasien", align: "right" },
                ...ALAT.map((al) => ({ key: al.key, header: al.label, align: "right" as const })),
              ]}
            />
          </Card>
        </TabPanel>

        <TabPanel value="kejadian">
          {can("ppi.input") && (
            <Card className="mb-4">
              <CardHeader title="Catat kejadian infeksi" />
              <FormGrid cols={3}>
                <Field label="Tanggal"><Input type="date" max={toInputDate()} value={k.tanggal} onChange={(e) => setK((p) => ({ ...p, tanggal: e.target.value }))} /></Field>
                <Field label="Ruangan"><Select value={k.unit_id} onChange={(e) => setK((p) => ({ ...p, unit_id: e.target.value }))} options={unitOpts} /></Field>
                <Field label="Jenis HAIs"><Select value={k.jenis} onChange={(e) => setK((p) => ({ ...p, jenis: e.target.value }))} options={JENIS_HAIS.map((j) => ({ value: j, label: j }))} /></Field>
                <Field label="Pasien"><Combobox endpoint="/pasien/options" minChars={2} value={k.pasien_id} onChange={(v) => setK((p) => ({ ...p, pasien_id: v as number | null }))} placeholder="Cari pasien" /></Field>
                <Field label="Hasil kultur"><Input value={k.hasil_kultur} onChange={(e) => setK((p) => ({ ...p, hasil_kultur: e.target.value }))} /></Field>
                <Field label="Keterangan"><Input value={k.keterangan} onChange={(e) => setK((p) => ({ ...p, keterangan: e.target.value }))} /></Field>
              </FormGrid>
              <div className="mt-4 flex justify-end">
                <Button loading={mut.isPending} onClick={() => kirim("post", "/ppi/kejadian", { ...k, unit_id: Number(k.unit_id) || undefined, hasil_kultur: k.hasil_kultur || null, keterangan: k.keterangan || null }, "Kejadian dicatat", () => setK((p) => ({ ...p, pasien_id: null, hasil_kultur: "", keterangan: "" })))}>Simpan</Button>
              </div>
            </Card>
          )}
          <Card padded={false}>
            <DataTable
              rows={kejadian.data}
              loading={kejadian.isLoading}
              error={kejadian.error ? errorMessage(kejadian.error) : null}
              onRetry={() => kejadian.refetch()}
              rowKey={(x) => String(x.id)}
              empty={<EmptyState title="Belum ada kejadian HAIs" />}
              columns={[
                { key: "tanggal", header: "Tanggal", cell: (x) => tanggal(String(x.tanggal)) },
                { key: "unit_nama", header: "Ruangan" },
                { key: "jenis", header: "Jenis", cell: (x) => <Badge tone="danger">{String(x.jenis)}</Badge> },
                { key: "pasien_nama", header: "Pasien", cell: (x) => (x.pasien_nama ? `${x.pasien_nama} (RM ${x.no_rm})` : "-") },
                { key: "hasil_kultur", header: "Kultur", cell: (x) => String(x.hasil_kultur ?? "-") },
              ]}
            />
          </Card>
        </TabPanel>

        <TabPanel value="audit">
          {can("ppi.input") && (
            <Card className="mb-4">
              <CardHeader title="Input hasil audit" description="Kebersihan tangan: jumlah peluang (5 momen) yang diamati vs dilakukan. APD: jumlah petugas diamati vs patuh." />
              <FormGrid cols={3}>
                <Field label="Tanggal"><Input type="date" max={toInputDate()} value={a.tanggal} onChange={(e) => setA((p) => ({ ...p, tanggal: e.target.value }))} /></Field>
                <Field label="Ruangan"><Select value={a.unit_id} onChange={(e) => setA((p) => ({ ...p, unit_id: e.target.value }))} options={unitOpts} /></Field>
                <Field label="Jenis audit"><Select value={a.jenis} onChange={(e) => setA((p) => ({ ...p, jenis: e.target.value }))} options={[{ value: "KEBERSIHAN_TANGAN", label: "Kebersihan tangan" }, { value: "APD", label: "Alat pelindung diri" }]} /></Field>
                <Field label="Profesi"><Select value={a.profesi} onChange={(e) => setA((p) => ({ ...p, profesi: e.target.value }))} options={PROFESI.map((x) => ({ value: x, label: x }))} /></Field>
                <Field label="Peluang / diamati" error={galatAudit === "peluang" ? "Bilangan bulat ≥ 1" : undefined}><AngkaInput bulat value={a.peluang} onChange={(v) => setA((p) => ({ ...p, peluang: v }))} invalid={galatAudit === "peluang"} /></Field>
                <Field label="Patuh" error={galatAudit === "patuh" ? "Bilangan bulat 0 s.d. jumlah peluang" : undefined}><AngkaInput bulat value={a.patuh} onChange={(v) => setA((p) => ({ ...p, patuh: v }))} invalid={galatAudit === "patuh"} /></Field>
              </FormGrid>
              <div className="mt-4 flex justify-end">
                <Button loading={mut.isPending} onClick={() => (a.peluang === "" || a.patuh === "" ? toast.error("Isi jumlah peluang & patuh") : galatAudit ? toast.error("Periksa jumlah peluang & patuh") : kirim("post", "/ppi/audit", { ...a, unit_id: Number(a.unit_id) || undefined, peluang: a.peluang, patuh: a.patuh },"Audit disimpan", () => setA((p) => ({ ...p, peluang: "", patuh: "" }))))}>Simpan</Button>
              </div>
            </Card>
          )}
          <Card padded={false}>
            <DataTable
              rows={audit.data}
              loading={audit.isLoading}
              error={audit.error ? errorMessage(audit.error) : null}
              onRetry={() => audit.refetch()}
              rowKey={(x) => String(x.id)}
              empty={<EmptyState title="Belum ada audit" />}
              columns={[
                { key: "tanggal", header: "Tanggal", cell: (x) => tanggal(String(x.tanggal)) },
                { key: "unit_nama", header: "Ruangan" },
                { key: "jenis", header: "Jenis", cell: (x) => (x.jenis === "APD" ? "APD" : "Kebersihan tangan") },
                { key: "profesi", header: "Profesi" },
                { key: "hasil", header: "Patuh / peluang", align: "right", cell: (x) => <span className="tabular">{angka(x.patuh as number)} / {angka(x.peluang as number)} ({fmt((Number(x.patuh) / Number(x.peluang)) * 100)}%)</span> },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>
    </>
  );
}
