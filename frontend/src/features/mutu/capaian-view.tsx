"use client";

/**
 * Tampilan capaian indikator mutu (dipakai INM & indikator RS/unit):
 *  - tab "Capaian bulanan": tabel + input numerator/denominator + analisis (PDSA)
 *  - tab "Tren tahunan": run chart 12 bulan per indikator dengan garis target
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Calculator, CheckCircle2, Download, Pencil, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { angka, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";

/** Numerator/denominator: angka ≥ 0 (format Indonesia "1.500", "12,5"). */
const galatNd = (v: number | "") => (v === "" ? undefined : Number.isNaN(v) ? "Isi angka yang valid, mis. 1.500 atau 12,5" : v < 0 ? "Tidak boleh negatif" : undefined);
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { formatNilai, formatTarget, useMutuMutation, type Capaian, type DashboardIndikator } from "./api";
import { RunChart } from "./run-chart";

const periodeIni = () => toInputDate().slice(0, 7); // tanggal lokal (WIB), bukan UTC

function StatusTarget({ v }: { v: boolean | null }) {
  if (v == null) return <span className="text-xs text-subtle">Belum ada data</span>;
  return v ? (
    <Badge tone="success"><CheckCircle2 className="size-3" /> Tercapai</Badge>
  ) : (
    <Badge tone="danger"><XCircle className="size-3" /> Belum tercapai</Badge>
  );
}

export function CapaianView({ kategori }: { kategori: "INM" | "RS" | "UNIT" }) {
  const { can } = useAuth();
  const [tab, setTab] = useState("bulanan");
  const [periode, setPeriode] = useState(periodeIni());
  const [unitId, setUnitId] = useState("0");
  const [edit, setEdit] = useState<Capaian | null>(null);
  const [form, setForm] = useState<{ numerator: number | ""; denominator: number | ""; analisis: string }>({ numerator: "", denominator: "", analisis: "" });
  const [errNd, setErrNd] = useState<Record<string, string>>({});
  const tahun = periode.slice(0, 4);

  const units = useQuery({ queryKey: ["unit", "options", "all"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000 });
  const capaian = useQuery({ queryKey: ["mutu", "capaian", kategori, periode, unitId], queryFn: () => api.get<Capaian[]>("/mutu/capaian", { periode, kategori, unit_id: unitId }) });
  const dash = useQuery({ queryKey: ["mutu", "dashboard", kategori, tahun, unitId], queryFn: () => api.get<DashboardIndikator[]>("/mutu/dashboard", { tahun, kategori, unit_id: unitId }), enabled: tab === "tren" });

  const hitung = useMutuMutation(() => api.post<{ kode: string; nilai?: number; dilewati?: string }[]>("/mutu/capaian/hitung-otomatis", { periode, unit_id: Number(unitId) }));
  const simpan = useMutuMutation((b: Record<string, unknown>) => api.put("/mutu/capaian", b));

  const buka = (c: Capaian) => {
    setEdit(c);
    setErrNd({});
    setForm({ numerator: c.c_num != null ? Number(c.c_num) : "", denominator: c.c_den != null ? Number(c.c_den) : "", analisis: c.analisis ?? "" });
  };

  const unduh = () =>
    exportExcel({
      filename: `capaian-${kategori.toLowerCase()}-${periode}`,
      sheets: [
        {
          name: `Capaian ${periode}`,
          title: `Capaian indikator mutu ${kategori} — ${periode}`,
          columns: [
            { header: "Kode", key: "kode", width: 10 },
            { header: "Indikator", key: "nama", width: 48 },
            { header: "Numerator", key: "c_num", format: "number" },
            { header: "Denominator", key: "c_den", format: "number" },
            { header: "Capaian", key: "nilai_teks", width: 12 },
            { header: "Target", key: "target_teks", width: 12 },
            { header: "Status", key: "status", width: 16 },
            { header: "Sumber", key: "sumber", width: 12 },
            { header: "Analisis & RTL", key: "analisis", width: 48 },
          ],
          rows: (capaian.data ?? []).map((c) => ({ ...c, nilai_teks: formatNilai(c.nilai, c.satuan), target_teks: formatTarget(c), status: c.tercapai == null ? "-" : c.tercapai ? "Tercapai" : "Belum tercapai" })),
        },
      ],
    }).catch((e) => toast.error(errorMessage(e)));

  const ada = capaian.data?.filter((c) => c.nilai != null) ?? [];

  const simpanCapaian = () => {
    // Pesan di bawah kolom (bukan hanya toast): wajib, format, dan N ≤ D untuk indikator persentase.
    const salah: Record<string, string> = {};
    if (form.numerator === "") salah.numerator = "Numerator wajib diisi";
    if (form.denominator === "") salah.denominator = "Denominator wajib diisi";
    if (!salah.numerator && !salah.denominator && !galatNd(form.numerator) && !galatNd(form.denominator) && edit?.satuan === "PERSEN" && Number(form.numerator) > Number(form.denominator))
      salah.numerator = "Numerator tidak boleh melebihi denominator (indikator persentase)";
    setErrNd(salah);
    if (Object.keys(salah).length || galatNd(form.numerator) || galatNd(form.denominator)) return void toast.error("Periksa isian numerator/denominator");
    return simpan
      .mutateAsync({ indikator_id: edit!.id, unit_id: Number(unitId), periode, numerator: form.numerator, denominator: form.denominator, analisis: form.analisis || null })
      .then(() => {
        toast.success("Capaian disimpan");
        setEdit(null);
      })
      .catch((e) => toastGagal(e, { setFields: setErrNd }));
  };

  return (
    <>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Input type="month" value={periode} onChange={(e) => setPeriode(e.target.value || periodeIni())} className="w-44" />
          <Select value={unitId} onChange={(e) => setUnitId(e.target.value)} className="w-56" options={[{ value: "0", label: "Tingkat rumah sakit" }, ...(units.data ?? [])]} />
          <span className="text-sm text-muted">
            {ada.filter((c) => c.tercapai).length}/{ada.length} indikator tercapai
          </span>
          <div className="ml-auto flex gap-2">
            {can("mutu.input") && (
              <Button variant="outline" size="sm" icon={<Calculator />} loading={hitung.isPending} onClick={() => hitung.mutateAsync(undefined).then((r) => toast.success(`${r.filter((x) => x.nilai !== undefined).length} indikator dihitung otomatis dari data pelayanan`)).catch((e) => toast.error(errorMessage(e)))}>
                Hitung otomatis
              </Button>
            )}
            <Button variant="outline" size="sm" icon={<Download />} onClick={unduh} disabled={!capaian.data?.length}>
              Excel
            </Button>
          </div>
        </div>
        <Tabs value={tab} onValueChange={setTab} items={[{ value: "bulanan", label: "Capaian bulanan" }, { value: "tren", label: `Tren ${tahun}` }]} className="px-4">
          <TabPanel value="bulanan" className="-mx-4 pt-0">
            <DataTable<Capaian>
              rows={capaian.data}
              loading={capaian.isLoading}
              error={capaian.error ? errorMessage(capaian.error) : null}
              onRetry={() => capaian.refetch()}
              rowKey={(c) => c.id}
              empty={<EmptyState title="Belum ada indikator" />}
              columns={[
                { key: "kode", header: "Kode", className: "w-24 font-bold" },
                { key: "nama", header: "Indikator", cell: (c) => (<div><p className="font-semibold">{c.nama}</p><p className="line-clamp-1 text-xs text-muted">N: {c.numerator}</p></div>) },
                { key: "nd", header: "N / D", cell: (c) => (c.c_den != null ? <span className="tabular">{angka(c.c_num, 2)} / {angka(c.c_den, 2)}</span> : "—"), hideOnMobile: true },
                { key: "nilai", header: "Capaian", align: "right", cell: (c) => <span className="tabular text-base font-extrabold">{formatNilai(c.nilai, c.satuan)}</span> },
                { key: "target", header: "Target", align: "right", cell: (c) => <span className="tabular whitespace-nowrap text-muted">{formatTarget(c)}</span> },
                { key: "status", header: "Status", cell: (c) => <StatusTarget v={c.tercapai} /> },
                { key: "sumber", header: "Sumber", hideOnMobile: true, cell: (c) => (c.sumber ? <Badge tone={c.sumber === "OTOMATIS" ? "info" : "neutral"}>{c.sumber === "OTOMATIS" ? "Otomatis" : "Manual"}</Badge> : <span className="text-xs text-subtle">{c.sumber_data === "MANUAL" ? "Input manual" : "Otomatis"}</span>) },
                { key: "aksi", header: "", align: "right", cell: (c) => can("mutu.input") && <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => buka(c)} aria-label="Input capaian" /> },
              ]}
            />
          </TabPanel>
          <TabPanel value="tren">
            {dash.error ? (
              <ErrorState message={errorMessage(dash.error)} onRetry={() => dash.refetch()} />
            ) : dash.isLoading ? (
              <Spinner />
            ) : !dash.data?.length ? (
              <EmptyState title="Belum ada indikator" />
            ) : (
              <div className="grid gap-4 pb-4 md:grid-cols-2 xl:grid-cols-3">
                {dash.data.map((d) => (
                  <div key={d.id} className="rounded-2xl border border-border p-4">
                    <div className="mb-1 flex items-start justify-between gap-2">
                      <p className="text-sm font-bold leading-snug">
                        <span className="text-muted">{d.kode} · </span>
                        {d.nama}
                      </p>
                      <span className="shrink-0 text-xs text-muted">{d.bulan_tercapai}/{d.bulan_terisi} bln</span>
                    </div>
                    <RunChart ind={d} />
                  </div>
                ))}
              </div>
            )}
          </TabPanel>
        </Tabs>
      </Card>

      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit ? `${edit.kode} — ${edit.nama}` : ""}
        description={`Periode ${periode}${unitId !== "0" ? ` · ${units.data?.find((u) => String(u.value) === unitId)?.label ?? ""}` : " · tingkat RS"}`}
        onSubmit={simpanCapaian}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Batal
            </Button>
            <Button type="submit" loading={simpan.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {edit && (
          <div className="space-y-4">
            <div className="rounded-xl bg-surface-2 p-3 text-sm">
              <p><b>Numerator:</b> {edit.numerator}</p>
              <p><b>Denominator:</b> {edit.denominator}</p>
              <p><b>Target:</b> {formatTarget(edit)}</p>
            </div>
            <FormGrid cols={2}>
              <Field label="Numerator" required error={galatNd(form.numerator) ?? errNd.numerator}>
                <AngkaInput value={form.numerator} onChange={(v) => setForm((p) => ({ ...p, numerator: v }))} invalid={!!galatNd(form.numerator) || !!errNd.numerator} />
              </Field>
              <Field label="Denominator" required error={galatNd(form.denominator) ?? errNd.denominator}>
                <AngkaInput value={form.denominator} onChange={(v) => setForm((p) => ({ ...p, denominator: v }))} invalid={!!galatNd(form.denominator) || !!errNd.denominator} />
              </Field>
            </FormGrid>
            <Field label="Analisis & rencana tindak lanjut (PDSA)">
              <Textarea rows={4} value={form.analisis} onChange={(e) => setForm((p) => ({ ...p, analisis: e.target.value }))} />
            </Field>
            {edit.sumber_data !== "MANUAL" && <p className="text-xs text-subtle">Indikator ini juga dapat dihitung otomatis. Input manual tidak akan ditimpa oleh &ldquo;Hitung otomatis&rdquo;.</p>}
          </div>
        )}
      </Modal>
    </>
  );
}
