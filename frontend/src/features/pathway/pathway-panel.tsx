"use client";

/**
 * Tab PATHWAY di RME rawat inap — saran pathway dari diagnosis, terapkan,
 * checklist harian (Ya / Tidak = varian beralasan / NA), dan penutupan.
 */
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, LogOut, Route, Sparkles } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { labelKategori, pathwayApi, usePathwayMutation, usePathwayPasien, usePathwaySaran, type AktivitasPasien, type PathwayPasien } from "./api";

export function PathwayPanel({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const { can } = useAuth();
  const list = usePathwayPasien(kunjunganId);
  const rows = list.data ?? [];
  const adaAktif = rows.some((r) => r.status === "AKTIF");
  const saran = usePathwaySaran(kunjunganId, !adaAktif);
  const [pilih, setPilih] = useState<number | null>(null);
  const terapkan = usePathwayMutation((id: number) => pathwayApi.terapkan(kunjunganId, id));
  const bisa = writable && can("rme.tulis", "pathway.kelola");

  const apply = async (id: number) => {
    try {
      await terapkan.mutateAsync(id);
      toast.success("Clinical pathway diterapkan");
      setPilih(null);
    } catch (e) {
      toastGagal(e);
    }
  };

  if (list.isLoading) return <Spinner />;
  return (
    <div className="space-y-5">
      {bisa && !adaAktif && (
        <Card>
          <CardHeader title="Terapkan clinical pathway" description="Saran berdasarkan diagnosis (ICD-10) yang sudah ditegakkan." icon={<Sparkles />} />
          {saran.data?.length ? (
            <div className="mb-4 flex flex-wrap gap-2">
              {saran.data.map((p) => (
                <Button key={p.id} variant="secondary" size="sm" loading={terapkan.isPending && terapkan.variables === p.id} onClick={() => apply(p.id)}>
                  {p.nama} · {p.icd10_kode} · LOS {p.los_target_hari} hr
                </Button>
              ))}
            </div>
          ) : (
            <p className="mb-3 text-sm text-muted">Belum ada pathway yang cocok dengan diagnosis pasien. Anda tetap dapat memilih manual.</p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Pilih pathway lain" className="min-w-72 flex-1">
              <Combobox<number> endpoint="/pathway" params={{ aktif: "true" }} value={pilih} onChange={(v) => setPilih(v)} placeholder="Cari pathway" />
            </Field>
            <Button disabled={!pilih} loading={terapkan.isPending && terapkan.variables === pilih} onClick={() => pilih && apply(pilih)}>Terapkan</Button>
          </div>
        </Card>
      )}
      {!rows.length && !bisa && <EmptyState title="Pasien tidak mengikuti clinical pathway" icon={<Route />} />}
      {rows.map((pp) => <PathwayCard key={pp.id} pp={pp} bisa={bisa} />)}
    </div>
  );
}

function PathwayCard({ pp, bisa }: { pp: PathwayPasien; bisa: boolean }) {
  const confirm = useConfirm();
  const [varian, setVarian] = useState<AktivitasPasien | null>(null);
  const ceklis = usePathwayMutation((d: { aktivitas_id: number; status: "YA" | "TIDAK" | "NA"; varian_alasan?: string | null }) => pathwayApi.checklist(pp.id, d));
  const status = usePathwayMutation((d: { status: "SELESAI" | "KELUAR_PATHWAY"; alasan_keluar?: string | null }) => pathwayApi.status(pp.id, d));
  const aktif = pp.status === "AKTIF" && bisa;
  const hariMax = Math.max(pp.los_target_hari, ...pp.aktivitas.map((a) => a.hari_ke));
  const [hari, setHari] = useState(Math.min(pp.hari_ke_sekarang, hariMax));
  const items = pp.aktivitas.filter((a) => a.hari_ke === hari);
  const k = pp.kepatuhan;

  const set = async (a: AktivitasPasien, st: "YA" | "TIDAK" | "NA") => {
    if (st === "TIDAK") return setVarian(a);
    try {
      await ceklis.mutateAsync({ aktivitas_id: a.id, status: st });
    } catch (e) {
      toastGagal(e);
    }
  };
  const tutup = async (st: "SELESAI" | "KELUAR_PATHWAY") => {
    const r = await confirm(st === "SELESAI" ? { title: "Selesaikan pathway?", description: "Pasien menyelesaikan alur klinis sesuai rencana." } : { title: "Keluarkan dari pathway?", description: "Mis. komplikasi / diagnosis berubah.", tone: "danger", reason: true });
    if (!r) return;
    try {
      await status.mutateAsync({ status: st, alasan_keluar: r === true ? null : r.reason });
      toast.success("Status pathway diperbarui");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex flex-wrap items-center gap-2 text-base font-bold">
            {pp.nama}
            <Badge tone={pp.status === "AKTIF" ? "primary" : pp.status === "SELESAI" ? "success" : "warning"}>{pp.status === "AKTIF" ? "Aktif" : pp.status === "SELESAI" ? "Selesai" : "Keluar pathway"}</Badge>
          </p>
          <p className="text-sm text-muted">{pp.kode} · ICD-10 {pp.icd10_kode ?? "-"} · mulai {tanggal(pp.mulai_tanggal)} · hari rawat ke-{pp.hari_ke_sekarang} dari target {pp.los_target_hari}</p>
          {pp.alasan_keluar && <p className="text-sm text-warning">Alasan keluar: {pp.alasan_keluar}</p>}
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-xs text-muted">Kepatuhan s.d. hari ini</p>
            <p className={cn("text-xl font-extrabold tabular", k.persen == null ? "text-muted" : k.persen >= 80 ? "text-success" : "text-danger")}>{k.persen == null ? "-" : `${angka(k.persen, 1)}%`}</p>
            <p className="text-[11px] text-subtle">{k.ya} ya · {k.tidak} varian · {k.belum} belum</p>
          </div>
          {aktif && (
            <div className="flex flex-col gap-1">
              <Button size="sm" variant="outline" icon={<CheckCircle2 />} loading={status.isPending && status.variables?.status === "SELESAI"} disabled={status.isPending} onClick={() => tutup("SELESAI")}>Selesai</Button>
              <Button size="sm" variant="ghost" icon={<LogOut />} loading={status.isPending && status.variables?.status === "KELUAR_PATHWAY"} disabled={status.isPending} onClick={() => tutup("KELUAR_PATHWAY")}>Keluar</Button>
            </div>
          )}
        </div>
      </div>
      {pp.hari_ke_sekarang > pp.los_target_hari && pp.status === "AKTIF" && <Alert tone="warning" className="mt-3">Lama rawat melebihi target LOS {pp.los_target_hari} hari — catat varian bila ada.</Alert>}

      <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Hari rawat">
        {Array.from({ length: hariMax }, (_, i) => i + 1).map((h) => {
          const akt = pp.aktivitas.filter((a) => a.hari_ke === h);
          const lengkap = akt.length > 0 && akt.every((a) => a.status);
          return (
            <button key={h} type="button" role="tab" aria-selected={hari === h} onClick={() => setHari(h)} className={cn("rounded-lg px-3 py-1.5 text-sm font-semibold ring-1 transition", hari === h ? "bg-primary-600 text-white ring-primary-600" : lengkap ? "bg-success-soft text-success ring-success/30" : h <= pp.hari_ke_sekarang ? "bg-warning-soft text-warning ring-warning/30" : "bg-surface text-muted ring-border")}>
              H{h}
            </button>
          );
        })}
      </div>

      <div className="mt-3 divide-y divide-border rounded-xl border border-border">
        {items.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <Badge tone="neutral">{labelKategori(a.kategori)}</Badge>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm", !a.aktif && "line-through text-subtle")}>{a.uraian}{!a.wajib && <span className="ml-1 text-xs text-subtle">(opsional)</span>}</p>
              {a.status === "TIDAK" && a.varian_alasan && <p className="text-xs text-warning">Varian: {a.varian_alasan}</p>}
            </div>
            <div className="flex gap-1" role="group" aria-label={`Status ${a.uraian}`}>
              {(["YA", "TIDAK", "NA"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  disabled={!aktif || ceklis.isPending}
                  onClick={() => set(a, st)}
                  aria-pressed={a.status === st}
                  className={cn(
                    "h-8 min-w-12 rounded-lg px-2 text-xs font-bold ring-1 transition disabled:cursor-not-allowed disabled:opacity-60",
                    a.status === st ? (st === "YA" ? "bg-success text-white ring-success" : st === "TIDAK" ? "bg-danger text-white ring-danger" : "bg-border-strong text-white ring-border-strong") : "bg-surface text-muted ring-border hover:bg-surface-2",
                  )}
                >
                  {st === "YA" ? "Ya" : st === "TIDAK" ? "Tidak" : "NA"}
                </button>
              ))}
            </div>
          </div>
        ))}
        {!items.length && <p className="px-4 py-6 text-center text-sm text-subtle">Tidak ada aktivitas untuk hari ini.</p>}
      </div>
      {varian && <VarianDialog a={varian} onClose={() => setVarian(null)} onSave={(alasan) => ceklis.mutateAsync({ aktivitas_id: varian.id, status: "TIDAK", varian_alasan: alasan })} />}
    </Card>
  );
}

function VarianDialog({ a, onClose, onSave }: { a: AktivitasPasien; onClose: () => void; onSave: (alasan: string) => Promise<unknown> }) {
  const [alasan, setAlasan] = useState(a.varian_alasan ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (alasan.trim().length < 3) return setErr("Alasan varian wajib diisi");
    setBusy(true);
    try {
      await onSave(alasan.trim());
      toast.success("Varian dicatat");
      onClose();
    } catch (x) {
      setErr(x instanceof ApiError && x.fields?.varian_alasan ? x.fields.varian_alasan : errorMessage(x));
      toastGagal(x);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="sm" title="Catat varian" description={a.uraian} onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={busy}>Simpan varian</Button></>}>
      <Field label="Alasan aktivitas tidak dilakukan" required error={err}>
        <Input value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. pasien menolak, alat rusak, kondisi klinis" maxLength={255} invalid={!!err} />
      </Field>
    </Modal>
  );
}
