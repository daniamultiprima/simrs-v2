"use client";

/**
 * Tab ASESMEN — formulir dinamis dari template (Pengaturan → Formulir Asesmen).
 * Kiri: daftar formulir yang sudah diisi. Kanan: isi baru / lihat / ubah.
 */
import { useState } from "react";
import { toast } from "sonner";
import { ClipboardList, Eye, Pencil, Plus, Printer, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { DynamicForm, DynamicFormSummary, validateDynamicForm, type FormData } from "@/components/forms/dynamic-form";
import { DrafOtomatisBanner, DrafOtomatisIndikator } from "@/components/forms/draf-otomatis";
import { useDrafOtomatis } from "@/hooks/use-draf-otomatis";
import { useAsesmen, useAsesmenList, useAsesmenMutations, useFormTemplates } from "../api";
import type { KunjunganDetail } from "../types";
import { useNow } from "../components";
import { TombolAiRingkasan } from "@/features/ai/ringkasan-pulang-tombol";

type Mode = { type: "idle" } | { type: "new"; templateId: number } | { type: "view"; id: number } | { type: "edit"; id: number };

const EDIT_HOURS = 24;
const canEdit = (createdAt: string, createdBy: number, userId: number | undefined, now: number) =>
  createdBy === userId && now - new Date(createdAt.replace(" ", "T")).getTime() <= EDIT_HOURS * 3_600_000;

export function AsesmenTab({ kunjungan, writable, userId }: { kunjungan: KunjunganDetail; writable: boolean; userId?: number }) {
  const templates = useFormTemplates(kunjungan.jenis);
  const list = useAsesmenList(kunjungan.id);
  const { create, update, remove } = useAsesmenMutations(kunjungan.id);
  const confirm = useConfirm();
  const now = useNow(60_000);
  const [mode, setMode] = useState<Mode>({ type: "idle" });
  const [pick, setPick] = useState("");
  const [data, setData] = useState<FormData>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const detailId = mode.type === "view" || mode.type === "edit" ? mode.id : null;
  const detail = useAsesmen(detailId);
  const template = mode.type === "new" ? templates.data?.find((t) => t.id === mode.templateId) : null;
  const skema = mode.type === "new" ? template?.skema : detail.data?.skema;
  // N2-35: draf otomatis untuk SEMUA template (termasuk Resume Medis) — kunci per template & entri yang diubah.
  const mengisi = mode.type === "new" || (mode.type === "edit" && detail.data?.id === mode.id);
  const draf = useDrafOtomatis({
    form: `asesmen-t${mode.type === "new" ? mode.templateId : (detail.data?.template_id ?? 0)}`,
    kunjunganId: kunjungan.id,
    entriId: mode.type === "edit" ? mode.id : null,
    nilai: data,
    aktif: writable && mengisi && Boolean(skema),
    versi: mode.type === "new" ? template?.versi : detail.data?.template_versi,
  });

  const batalIsi = async () => {
    if (draf.isianBerubah && !(await confirm({ title: "Batalkan pengisian?", description: "Isian yang belum disimpan pada formulir ini akan dibuang.", tone: "danger", confirmText: "Buang isian" }))) return;
    draf.buang();
    setMode(mode.type === "edit" ? { type: "view", id: mode.id } : { type: "idle" });
  };

  const start = () => {
    if (!pick) return;
    setData({});
    setErrors({});
    setMode({ type: "new", templateId: Number(pick) });
  };

  const save = async () => {
    if (!skema) return;
    const errs = validateDynamicForm(skema, data);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error("Masih ada isian wajib yang kosong");
      return;
    }
    const terisi = Object.entries(data).some(([k, v]) => !k.startsWith("_skor_") && v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0));
    if (!terisi) {
      toast.error("Formulir masih kosong — isi minimal satu isian");
      return;
    }
    try {
      if (mode.type === "new") {
        const r = await create.mutateAsync({ template_id: mode.templateId, data });
        draf.hapusSetelahSimpan();
        toast.success("Asesmen tersimpan");
        setMode({ type: "view", id: r.id });
      } else if (mode.type === "edit") {
        await update.mutateAsync({ id: mode.id, data });
        draf.hapusSetelahSimpan();
        toast.success("Asesmen diperbarui");
        setMode({ type: "view", id: mode.id });
      }
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  const onDelete = async (id: number) => {
    const r = await confirm({ title: "Hapus asesmen?", description: "Data tetap tersimpan di jejak audit.", tone: "danger", reason: true, confirmText: "Hapus" });
    if (!r || r === true) return;
    try {
      await remove.mutateAsync({ id, alasan: r.reason });
      toast.success("Asesmen dihapus");
      setMode({ type: "idle" });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
      <div className="space-y-4">
        {writable && (
          <Card>
            <p className="mb-2 text-[13px] font-semibold">Isi formulir baru</p>
            <div className="flex gap-2">
              <Select value={pick} onChange={(e) => setPick(e.target.value)} placeholder={templates.isLoading ? "Memuat..." : "— Pilih formulir —"} options={(templates.data ?? []).map((t) => ({ value: t.id, label: t.nama }))} />
              <Button size="icon" onClick={start} disabled={!pick} aria-label="Mulai isi">
                <Plus />
              </Button>
            </div>
          </Card>
        )}
        <Card padded={false}>
          <p className="border-b border-border px-4 py-3 text-[13px] font-semibold">Asesmen terisi ({list.data?.length ?? 0})</p>
          {!list.data?.length ? (
            <EmptyState icon={<ClipboardList />} title="Belum ada asesmen" className="py-8" />
          ) : (
            <ul className="divide-y divide-border">
              {list.data.map((a) => (
                <li key={a.id}>
                  <button
                    onClick={() => setMode({ type: "view", id: a.id })}
                    className={cn("w-full px-4 py-3 text-left transition-colors hover:bg-surface-2", detailId === a.id && "bg-primary-soft")}
                  >
                    <p className="text-sm font-semibold">{a.template_nama}</p>
                    <p className="text-xs text-muted">
                      {tanggalJam(a.waktu)} · {a.petugas_nama ?? "-"}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div>
        {mode.type === "idle" && (
          <Card>
            <EmptyState icon={<ClipboardList />} title="Pilih asesmen" description={writable ? "Pilih formulir untuk diisi, atau buka asesmen yang sudah ada di sebelah kiri." : "Buka asesmen di sebelah kiri untuk melihat isinya."} />
          </Card>
        )}

        {(mode.type === "new" || mode.type === "edit") && (
          <div className="space-y-4">
            {!skema ? (
              <Spinner />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">{mode.type === "new" ? template?.nama : detail.data?.template_nama}</h2>
                  <span className="flex flex-wrap items-center gap-2">
                    {/* N3-02b: draf ringkasan pulang AI → isian form Resume Medis (ditinjau, disimpan manual). */}
                    {(mode.type === "new" ? template?.kode : detail.data?.template_kode) === "RESUME_MEDIS" && (
                      <TombolAiRingkasan kunjunganId={kunjungan.id} nilai={data} onTerapkan={(isian) => setData((d) => ({ ...d, ...isian }))} />
                    )}
                    <Badge tone="primary">{mode.type === "new" ? "Baru" : "Mengubah"}</Badge>
                  </span>
                </div>
                <DrafOtomatisBanner draf={draf} onPulihkan={(v) => setData(v && typeof v === "object" && !Array.isArray(v) ? v : {})} />
                <DynamicForm schema={skema} value={data} onChange={setData} errors={errors} />
                <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-border bg-surface/95 p-3 backdrop-blur">
                  <DrafOtomatisIndikator draf={draf} className="mr-auto" />
                  <Button variant="ghost" onClick={batalIsi}>
                    Batal
                  </Button>
                  <Button onClick={save} loading={create.isPending || update.isPending}>
                    Simpan Asesmen
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {mode.type === "view" && (
          <Card>
            {!detail.data || !detail.data.skema ? (
              <Spinner />
            ) : (
              <>
                <CardHeader
                  title={detail.data.template_nama}
                  description={`${tanggalJam(detail.data.waktu)} · ${detail.data.petugas_nama ?? "-"}`}
                  icon={<Eye />}
                  actions={
                    <>
                      <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/asesmen/${detail.data!.id}`, "_blank", "noopener")}>
                        Cetak
                      </Button>
                      {writable && canEdit(detail.data.created_at, detail.data.created_by, userId, now) && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            icon={<Pencil />}
                            onClick={() => {
                              setData(detail.data!.data);
                              setErrors({});
                              setMode({ type: "edit", id: detail.data!.id });
                            }}
                          >
                            Ubah
                          </Button>
                          <Button variant="danger-ghost" size="sm" icon={<Trash2 />} onClick={() => onDelete(detail.data!.id)}>
                            Hapus
                          </Button>
                        </>
                      )}
                    </>
                  }
                />
                <DynamicFormSummary schema={detail.data.skema} value={detail.data.data} />
              </>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
