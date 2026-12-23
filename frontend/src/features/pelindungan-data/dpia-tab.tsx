"use client";

/**
 * DPIA — Penilaian Dampak Pelindungan Data Pribadi (UU 27/2022 Ps. 34; PP 33/2026).
 * Matriks risiko 5×5 (kemungkinan × dampak) bawaan & residu setelah mitigasi. Keputusan oleh DPO
 * (izin pdp.dpo, bukan penyusun) dengan saran tercatat. Revisi = versi baru; versi lama menjadi "Diganti".
 */
import { useState } from "react";
import { toast } from "sonner";
import { ClipboardList, Copy, Plus, Printer, Send, ShieldCheck, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { TanggalInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { STATUS_DPIA, TINGKAT, useDpia, useDpiaList, useOpsiPdp, usePdpAction, useRopaList, type Dpia, type Risiko } from "./api";

const SKALA = [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }));
const tingkatDari = (skor: number) => (skor >= 16 ? "SANGAT_TINGGI" : skor >= 10 ? "TINGGI" : skor >= 5 ? "SEDANG" : "RENDAH");

type Form = { judul: string; ropa_id: string; pemicu: string[]; deskripsi: string; kebutuhan: string; risiko: Risiko[]; tinjau_berikut: string };

function DpiaDrawer({ id, onClose }: { id: number | "baru"; onClose: () => void }) {
  const { can, user } = useAuth();
  const baru = id === "baru";
  const { data: d, isLoading } = useDpia(baru ? null : id);
  const { data: opsi } = useOpsiPdp();
  const { data: ropa } = useRopaList();
  const act = usePdpAction();
  const [f, setF] = useState<Form | null>(baru ? { judul: "", ropa_id: "", pemicu: [], deskripsi: "", kebutuhan: "", risiko: [], tinjau_berikut: "" } : null);
  const [err, setErr] = useState<Record<string, string>>({});
  const [keputusan, setKeputusan] = useState({ setuju: true, saran_dpo: "" });
  if (!baru && d && !f) setF({ judul: d.judul, ropa_id: d.ropa_id ? String(d.ropa_id) : "", pemicu: d.pemicu ?? [], deskripsi: d.deskripsi, kebutuhan: d.kebutuhan ?? "", risiko: d.risiko ?? [], tinjau_berikut: d.tinjau_berikut ?? "" });
  const bisaUbah = can("pdp.kelola") && (baru || (d && ["DRAF", "PERLU_REVISI"].includes(d.status)));
  const set = (p: Partial<Form>) => setF((x) => (x ? { ...x, ...p } : x));
  const setRisiko = (i: number, p: Partial<Risiko>) => f && set({ risiko: f.risiko.map((r, j) => (j === i ? { ...r, ...p } : r)) });

  const run = async (path: string, body: unknown, pesan: string, method: "post" | "patch" = "post") => {
    setErr({});
    try {
      const out = (await act.mutateAsync({ method, path, body })) as Dpia;
      toast.success(pesan);
      return out;
    } catch (e) {
      toastGagal(e, { setFields: setErr });
      return null;
    }
  };
  const simpan = async () => {
    if (!f) return;
    const body = { ...f, ropa_id: f.ropa_id ? Number(f.ropa_id) : null };
    const out = await run(baru ? "/pelindungan-data/dpia" : `/pelindungan-data/dpia/${id}`, body, "DPIA disimpan", baru ? "post" : "patch");
    if (out && baru) onClose();
  };
  if (!baru && (isLoading || !d || !f)) return <Drawer open onOpenChange={(o) => !o && onClose()} title="DPIA"><Spinner className="py-16" /></Drawer>;
  if (!f) return null;
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="max-w-4xl"
      title={baru ? "DPIA baru" : `${d!.no_dpia} · versi ${d!.versi}`}
      description={d ? <span className="inline-flex items-center gap-2"><StatusBadge status={d.status} map={STATUS_DPIA} />{d.tingkat && <StatusBadge status={d.tingkat} map={TINGKAT} />}</span> : undefined}
      onSubmit={bisaUbah ? simpan : undefined}
      footer={
        <>
          {d && <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/dpia/${d.id}`, "_blank", "noopener")}>Cetak</Button>}
          {d?.status === "DISETUJUI" && can("pdp.kelola") && <Button variant="outline" icon={<Copy />} loading={act.isPending} onClick={async () => { const v = await run(`/pelindungan-data/dpia/${d.id}/revisi`, {}, "Versi revisi dibuat"); if (v) onClose(); }}>Buat revisi</Button>}
          {bisaUbah && <Button type="submit" variant="outline" loading={act.isPending}>Simpan draf</Button>}
          {bisaUbah && d && (
            <Button
              icon={<Send />}
              loading={act.isPending}
              onClick={async () => {
                // Simpan perubahan yang belum disimpan dahulu agar yang diajukan = yang tampil di layar.
                const tersimpan = await run(`/pelindungan-data/dpia/${d.id}`, { ...f, ropa_id: f.ropa_id ? Number(f.ropa_id) : null }, "Draf DPIA disimpan", "patch");
                if (tersimpan) await run(`/pelindungan-data/dpia/${d.id}/ajukan`, {}, "DPIA diajukan ke DPO");
              }}
            >
              Ajukan ke DPO
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-6">
        {d?.saran_dpo && <Alert tone={d.status === "PERLU_REVISI" ? "warning" : "success"} title={`Pendapat DPO — ${d.diputus_nama ?? ""} (${tanggalJam(d.diputus_at)})`}>{d.saran_dpo}</Alert>}
        <FormSection title="Pemrosesan yang dinilai">
          <FormGrid>
            <Field label="Judul" required error={err.judul} className="sm:col-span-2"><Input value={f.judul} disabled={!bisaUbah} onChange={(e) => set({ judul: e.target.value })} /></Field>
            <Field label="Kegiatan pemrosesan (ROPA)" error={err.ropa_id}><Select value={f.ropa_id} disabled={!bisaUbah} placeholder="— tidak tertaut —" onChange={(e) => set({ ropa_id: e.target.value })} options={(ropa ?? []).map((r) => ({ value: String(r.id), label: `${r.kode} — ${r.nama}` }))} /></Field>
            <Field label="Tinjau berikutnya" error={err.tinjau_berikut}><TanggalInput value={f.tinjau_berikut} disabled={!bisaUbah} onChange={(v) => set({ tinjau_berikut: v })} /></Field>
            <Field label="Pemicu DPIA" className="sm:col-span-2">
              <div className="grid gap-2 sm:grid-cols-2">
                {Object.entries(opsi?.pemicu_dpia ?? {}).map(([k, label]) => (
                  <Checkbox key={k} checked={f.pemicu.includes(k)} disabled={!bisaUbah} onChange={(e) => set({ pemicu: e.target.checked ? [...f.pemicu, k] : f.pemicu.filter((x) => x !== k) })} label={label} />
                ))}
              </div>
            </Field>
            <Field label="Deskripsi pemrosesan (sifat, lingkup, konteks, tujuan)" required error={err.deskripsi} className="sm:col-span-2"><Textarea rows={4} value={f.deskripsi} disabled={!bisaUbah} onChange={(e) => set({ deskripsi: e.target.value })} /></Field>
            <Field label="Kebutuhan & proporsionalitas" error={err.kebutuhan} className="sm:col-span-2"><Textarea rows={3} value={f.kebutuhan} disabled={!bisaUbah} onChange={(e) => set({ kebutuhan: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Risiko terhadap subjek data & mitigasi" description="Skala 1–5. Skor = kemungkinan × dampak: 1–4 rendah, 5–9 sedang, 10–15 tinggi, ≥ 16 sangat tinggi.">
          <div className="space-y-3">
            {f.risiko.map((r, i) => {
              const bawaan = r.kemungkinan * r.dampak;
              const residu = (r.kemungkinan_residu ?? r.kemungkinan) * (r.dampak_residu ?? r.dampak);
              return (
                <div key={i} className="rounded-xl border border-border p-3">
                  <FormGrid cols={4}>
                    <Field label={`Risiko ${i + 1}`} error={err[`risiko.${i}.risiko`]} className="sm:col-span-4"><Input value={r.risiko} disabled={!bisaUbah} onChange={(e) => setRisiko(i, { risiko: e.target.value })} /></Field>
                    <Field label="Kemungkinan"><Select value={String(r.kemungkinan)} disabled={!bisaUbah} onChange={(e) => setRisiko(i, { kemungkinan: Number(e.target.value) })} options={SKALA} /></Field>
                    <Field label="Dampak"><Select value={String(r.dampak)} disabled={!bisaUbah} onChange={(e) => setRisiko(i, { dampak: Number(e.target.value) })} options={SKALA} /></Field>
                    <Field label="Kemungkinan residu"><Select value={r.kemungkinan_residu ? String(r.kemungkinan_residu) : ""} placeholder="—" disabled={!bisaUbah} onChange={(e) => setRisiko(i, { kemungkinan_residu: e.target.value ? Number(e.target.value) : null })} options={SKALA} /></Field>
                    <Field label="Dampak residu"><Select value={r.dampak_residu ? String(r.dampak_residu) : ""} placeholder="—" disabled={!bisaUbah} onChange={(e) => setRisiko(i, { dampak_residu: e.target.value ? Number(e.target.value) : null })} options={SKALA} /></Field>
                    <Field label="Mitigasi" error={err[`risiko.${i}.mitigasi`]} className="sm:col-span-3"><Input value={r.mitigasi ?? ""} disabled={!bisaUbah} onChange={(e) => setRisiko(i, { mitigasi: e.target.value })} /></Field>
                    <div className="flex items-end justify-between gap-2">
                      <div className="flex flex-wrap gap-1 text-xs"><Badge tone={TINGKAT[tingkatDari(bawaan)].tone}>Bawaan {bawaan}</Badge><Badge tone={TINGKAT[tingkatDari(residu)].tone}>Residu {residu}</Badge></div>
                      {bisaUbah && <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus risiko" onClick={() => set({ risiko: f.risiko.filter((_, j) => j !== i) })}><Trash2 /></Button>}
                    </div>
                  </FormGrid>
                </div>
              );
            })}
            {bisaUbah && <Button variant="outline" size="sm" icon={<Plus />} onClick={() => set({ risiko: [...f.risiko, { risiko: "", kemungkinan: 3, dampak: 3, mitigasi: "" }] })}>Tambah risiko</Button>}
          </div>
        </FormSection>
        {d?.status === "DIAJUKAN" && can("pdp.dpo") && d.created_by !== user?.id && (
          <FormSection title="Keputusan DPO">
            <div className="space-y-3 rounded-xl border border-border p-4">
              <Switch checked={keputusan.setuju} onChange={(v) => setKeputusan({ ...keputusan, setuju: v })} label={keputusan.setuju ? "Setujui — risiko residu dapat diterima" : "Minta revisi"} />
              <Field label="Saran / pendapat DPO" required error={err.saran_dpo}><Textarea rows={3} value={keputusan.saran_dpo} onChange={(e) => setKeputusan({ ...keputusan, saran_dpo: e.target.value })} /></Field>
              <div className="flex justify-end"><Button icon={<ShieldCheck />} variant={keputusan.setuju ? "success" : "danger"} loading={act.isPending} onClick={() => run(`/pelindungan-data/dpia/${d.id}/putuskan`, keputusan, keputusan.setuju ? "DPIA disetujui" : "DPIA dikembalikan untuk revisi")}>Simpan keputusan</Button></div>
            </div>
          </FormSection>
        )}
        {d?.riwayat && d.riwayat.length > 1 && (
          <FormSection title="Riwayat versi">
            <ul className="space-y-1 text-sm">{d.riwayat.map((v) => (<li key={v.id} className="flex items-center gap-2"><span className="font-mono text-xs">{v.no_dpia}</span> v{v.versi} <StatusBadge status={v.status} map={STATUS_DPIA} /> <span className="text-muted">{tanggal(v.created_at)}</span></li>))}</ul>
          </FormSection>
        )}
      </div>
    </Drawer>
  );
}

export function DpiaTab() {
  const { can } = useAuth();
  const [semua, setSemua] = useState(false);
  const { data, isLoading, error, refetch } = useDpiaList(semua);
  const [buka, setBuka] = useState<number | "baru" | null>(null);
  const cols: Column<Dpia>[] = [
    { key: "no", header: "No.", cell: (d) => (<div><p className="font-mono text-xs">{d.no_dpia}</p><p className="text-xs text-muted">versi {d.versi}</p></div>) },
    { key: "judul", header: "Judul", cell: (d) => (<div><p className="font-semibold">{d.judul}</p><p className="text-xs text-muted">{d.ropa_kode ? `${d.ropa_kode} — ${d.ropa_nama}` : "Tidak tertaut ROPA"}</p></div>) },
    { key: "tingkat", header: "Risiko residu", cell: (d) => (d.tingkat ? <StatusBadge status={d.tingkat} map={TINGKAT} /> : "-") },
    { key: "status", header: "Status", cell: (d) => <StatusBadge status={d.status} map={STATUS_DPIA} /> },
    { key: "tinjau", header: "Tinjau berikut", cell: (d) => tanggal(d.tinjau_berikut), hideOnMobile: true },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Checkbox checked={semua} onChange={(e) => setSemua(e.target.checked)} label="Tampilkan versi yang sudah diganti" />
        {can("pdp.kelola") && <Button icon={<Plus />} onClick={() => setBuka("baru")}>DPIA baru</Button>}
      </div>
      <Card padded={false}>
        <DataTable columns={cols} rows={data} rowKey={(d) => d.id} loading={isLoading} error={error ? String(error) : null} onRetry={() => refetch()} onRowClick={(d) => setBuka(d.id)} empty={<EmptyState icon={<ClipboardList />} title="Belum ada DPIA" description="Wajib untuk pemrosesan berisiko tinggi: data kesehatan skala besar, AI/teknologi baru, pemantauan sistematis." />} />
      </Card>
      {buka !== null && <DpiaDrawer key={String(buka)} id={buka} onClose={() => setBuka(null)} />}
    </div>
  );
}
