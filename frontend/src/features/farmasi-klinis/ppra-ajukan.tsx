"use client";

/**
 * PPRA DI SISI PERESEP (Permenkes 28/2021):
 *  - PpraAjukanModal  : dokter mengajukan persetujuan antibiotik (Reserve; Watch bila kebijakan RS mewajibkan)
 *                       ke Tim PPRA — opsi "darurat" untuk dosis awal sebelum keputusan (bila diizinkan kebijakan)
 *  - PpraKunjunganCard: status permintaan PPRA kunjungan ini di panel resep RME (+ batal oleh pengaju)
 *
 * Resep berisi antibiotik yang wajib persetujuan ditolak server (409 PPRA) sampai permintaan DISETUJUI
 * (atau darurat & masih menunggu ≤ 24 jam) — lihat keselamatan.service.js & resep.service.js#createResep.
 */
import { useState } from "react";
import { toast } from "sonner";
import { ShieldQuestion, Siren, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { AWARE, JENIS_TERAPI, KULTUR, STATUS_PPRA, useFkMutation, useKebijakan, usePpraKunjungan, type Aware, type JenisTerapi, type Kultur, type PermintaanPpra } from "./api";

export type ObatPpra = { barang_id: number; nama: string; aware?: Aware | null };

type Form = {
  barang_id: number | null;
  barang_label: string;
  diagnosis_infeksi: string;
  icd10_kode: string | null;
  jenis_terapi: JenisTerapi | "";
  kultur: Kultur;
  hasil_kultur: string;
  dosis: string;
  rute: string;
  durasi_hari: number | "";
  alasan: string;
  darurat: boolean;
};

const RUTE = ["IV", "IM", "Oral", "SC", "Inhalasi", "Topikal"];

export function PpraAjukanModal({
  open,
  onOpenChange,
  kunjunganId,
  obat,
  awal,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kunjunganId: number;
  /** Antibiotik yang memicu (dari resep) — dikunci di form. Kosong = dokter memilih. */
  obat?: ObatPpra | null;
  /** Isian awal dari resep (dosis/rute). */
  awal?: { dosis?: string; rute?: string };
  onDone?: (p: PermintaanPpra) => void;
}) {
  const kbj = useKebijakan(open);
  const ajukan = useFkMutation((body: object) => api.post<PermintaanPpra>("/farmasi-klinis/ppra/permintaan", body));
  const kosong = (): Form => ({
    barang_id: obat?.barang_id ?? null,
    barang_label: obat?.nama ?? "",
    diagnosis_infeksi: "",
    icd10_kode: null,
    jenis_terapi: "",
    kultur: "BELUM_DIAMBIL",
    hasil_kultur: "",
    dosis: awal?.dosis ?? "",
    rute: awal?.rute && RUTE.includes(awal.rute) ? awal.rute : "IV",
    durasi_hari: "",
    alasan: "",
    darurat: false,
  });
  const [f, setF] = useState<Form>(kosong);
  const [kunci, setKunci] = useState(`${kunjunganId}-${obat?.barang_id ?? ""}`);
  // Modal dipakai ulang untuk antibiotik lain → isi ulang form.
  if (kunci !== `${kunjunganId}-${obat?.barang_id ?? ""}`) {
    setKunci(`${kunjunganId}-${obat?.barang_id ?? ""}`);
    setF(kosong());
  }
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));

  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!f.barang_id) e.barang_id = "Antibiotik wajib dipilih";
    if (!f.diagnosis_infeksi.trim()) e.diagnosis_infeksi = "Diagnosis infeksi wajib diisi";
    if (!f.jenis_terapi) e.jenis_terapi = "Jenis terapi wajib dipilih";
    if (!f.dosis.trim()) e.dosis = "Dosis & frekuensi wajib diisi";
    if (f.durasi_hari === "" || Number.isNaN(f.durasi_hari) || f.durasi_hari < 1 || f.durasi_hari > 60) e.durasi_hari = "Lama terapi 1–60 hari";
    if (!f.alasan.trim()) e.alasan = "Alasan klinis wajib diisi";
    if (f.jenis_terapi === "DEFINITIF" && (f.kultur !== "ADA_HASIL" || !f.hasil_kultur.trim())) e.hasil_kultur = "Terapi definitif wajib mencantumkan hasil kultur & kepekaan";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const p = await ajukan.mutateAsync({
        kunjungan_id: kunjunganId,
        barang_id: f.barang_id,
        diagnosis_infeksi: f.diagnosis_infeksi.trim(),
        icd10_kode: f.icd10_kode,
        jenis_terapi: f.jenis_terapi,
        kultur: f.kultur,
        hasil_kultur: f.hasil_kultur.trim() || null,
        dosis: f.dosis.trim(),
        rute: f.rute || null,
        durasi_hari: f.durasi_hari,
        alasan: f.alasan.trim(),
        darurat: f.darurat,
      });
      toast.success(`Permintaan ${p.no_permintaan} terkirim ke Tim PPRA${p.darurat ? " — dosis awal darurat dapat diresepkan" : ""}`);
      onOpenChange(false);
      setF(kosong());
      onDone?.(p);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  const bolehDarurat = kbj.data?.ppra_darurat_izinkan ?? false;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Permintaan Persetujuan Antibiotik (PPRA)"
      description="Antibiotik kelompok Reserve (dan Watch bila diwajibkan kebijakan RS) memerlukan persetujuan Tim PPRA sebelum diresepkan."
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={f.darurat ? <Siren /> : <ShieldQuestion />} variant={f.darurat ? "danger" : "primary"} loading={ajukan.isPending}>
            {f.darurat ? "Ajukan (darurat)" : "Ajukan ke Tim PPRA"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Antibiotik" required error={err.barang_id}>
          {obat ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm font-semibold">
              {obat.nama}
              {obat.aware && <Badge tone={AWARE[obat.aware].tone}>AWaRe {AWARE[obat.aware].label}</Badge>}
            </div>
          ) : (
            <Combobox<number> endpoint="/master/barang/options" params={{ jenis: "OBAT" }} value={f.barang_id} initialLabel={f.barang_label || undefined} onChange={(v, o) => set({ barang_id: v, barang_label: o?.label ?? "" })} placeholder="Cari antibiotik" />
          )}
        </Field>
        <FormGrid cols={2}>
          <Field label="Diagnosis infeksi" required error={err.diagnosis_infeksi}>
            <Input value={f.diagnosis_infeksi} onChange={(e) => set({ diagnosis_infeksi: e.target.value })} maxLength={255} placeholder="mis. Sepsis ec. pneumonia nosokomial" />
          </Field>
          <Field label="Kode ICD-10" error={err.icd10_kode}>
            <Combobox<string> endpoint="/lookup/icd10" minChars={2} value={f.icd10_kode} initialLabel={f.icd10_kode ?? undefined} onChange={(v) => set({ icd10_kode: v ? String(v) : null })} placeholder="Cari kode / nama (opsional)" />
          </Field>
          <Field label="Jenis terapi" required error={err.jenis_terapi}>
            <Select value={f.jenis_terapi} onChange={(e) => set({ jenis_terapi: e.target.value as JenisTerapi })} placeholder="— Pilih —" options={(Object.keys(JENIS_TERAPI) as JenisTerapi[]).map((k) => ({ value: k, label: JENIS_TERAPI[k] }))} />
          </Field>
          <Field label="Kultur" error={err.kultur}>
            <Select value={f.kultur} onChange={(e) => set({ kultur: e.target.value as Kultur })} options={(Object.keys(KULTUR) as Kultur[]).map((k) => ({ value: k, label: KULTUR[k] }))} />
          </Field>
        </FormGrid>
        {(f.kultur === "ADA_HASIL" || f.jenis_terapi === "DEFINITIF") && (
          <Field label="Hasil kultur & kepekaan" required={f.jenis_terapi === "DEFINITIF"} error={err.hasil_kultur}>
            <Textarea rows={2} value={f.hasil_kultur} onChange={(e) => set({ hasil_kultur: e.target.value })} maxLength={500} placeholder="Organisme, spesimen, pola kepekaan (S/I/R)" />
          </Field>
        )}
        <FormGrid cols={3}>
          <Field label="Dosis & frekuensi" required error={err.dosis}>
            <Input value={f.dosis} onChange={(e) => set({ dosis: e.target.value })} maxLength={100} placeholder="mis. 1 g / 8 jam" />
          </Field>
          <Field label="Rute" error={err.rute}>
            <Select value={f.rute} onChange={(e) => set({ rute: e.target.value })} options={RUTE.map((r) => ({ value: r, label: r }))} />
          </Field>
          <Field label="Lama terapi" required error={err.durasi_hari}>
            <AngkaInput bulat value={f.durasi_hari} onChange={(v) => set({ durasi_hari: v })} trailing="hari" />
          </Field>
        </FormGrid>
        <Field label="Alasan klinis memilih antibiotik ini" required error={err.alasan}>
          <Textarea rows={3} value={f.alasan} onChange={(e) => set({ alasan: e.target.value })} maxLength={500} placeholder="Tingkat keparahan, kegagalan terapi sebelumnya, pola resistensi lokal, alergi, dsb." />
        </Field>
        {bolehDarurat ? (
          <div className="rounded-xl border border-danger/30 bg-danger-soft/40 p-3">
            <Checkbox checked={f.darurat} onChange={(e) => set({ darurat: e.target.checked })} label="Darurat — berikan dosis awal sebelum keputusan Tim PPRA (berlaku ≤ 24 jam selama permintaan menunggu)" />
            {err.darurat && <p className="mt-1 text-xs font-medium text-danger">{err.darurat}</p>}
          </div>
        ) : (
          kbj.data && <Alert tone="info">Kebijakan RS tidak mengizinkan pemberian dosis awal sebelum persetujuan Tim PPRA.</Alert>
        )}
      </div>
    </Modal>
  );
}

/** Ringkasan permintaan PPRA kunjungan ini (panel resep RME). Tidak tampil bila belum ada permintaan. */
export function PpraKunjunganCard({ kunjunganId, bolehAjukan }: { kunjunganId: number; bolehAjukan: boolean }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading, error } = usePpraKunjungan(kunjunganId);
  const batal = useFkMutation((v: { id: number; alasan: string }) => api.post(`/farmasi-klinis/ppra/permintaan/${v.id}/batal`, { alasan: v.alasan }));
  const [ajukan, setAjukan] = useState(false);
  if (isLoading) return <Spinner />;
  if (error) return <Alert tone="warning">Status PPRA tidak dapat dimuat: {errorMessage(error)}</Alert>;
  const list = data?.permintaan ?? [];
  if (!list.length && !bolehAjukan) return null;

  const batalkan = async (p: PermintaanPpra) => {
    const r = await confirm({ title: `Batalkan permintaan ${p.no_permintaan}?`, tone: "danger", reason: true, reasonLabel: "Alasan pembatalan", confirmText: "Batalkan permintaan" });
    if (!r || r === true) return;
    try {
      await batal.mutateAsync({ id: p.id, alasan: r.reason });
      toast.success("Permintaan PPRA dibatalkan");
    } catch (x) {
      toastGagal(x);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Persetujuan Antibiotik (PPRA)"
        description="Permintaan ke Tim PPRA untuk kunjungan ini."
        icon={<ShieldQuestion />}
        actions={
          bolehAjukan && (
            <Button size="sm" variant="outline" icon={<ShieldQuestion />} onClick={() => setAjukan(true)}>
              Ajukan permintaan
            </Button>
          )
        }
      />
      {!list.length ? (
        <p className="text-sm text-muted">Belum ada permintaan. Antibiotik Reserve{data?.kebijakan.ppra_watch_wajib_setuju ? " & Watch" : ""} memerlukan persetujuan Tim PPRA.</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.map((p) => {
            const milikSaya = Number(p.diminta_oleh) === Number(user?.id);
            return (
              <li key={p.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <b>{p.barang_nama}{p.kekuatan ? ` ${p.kekuatan}` : ""}</b>
                    <Badge tone={AWARE[p.aware].tone}>{AWARE[p.aware].label}</Badge>
                    <StatusBadge status={p.status} map={STATUS_PPRA} />
                    {p.darurat ? <Badge tone="danger">Darurat</Badge> : null}
                  </p>
                  <p className="text-xs text-muted">
                    {p.no_permintaan} · {tanggalJam(p.created_at)} · {p.diagnosis_infeksi} · {p.dosis} · {p.durasi_hari} hari
                  </p>
                  {p.status === "DISETUJUI" && p.berlaku_sampai && <p className="text-xs text-success">Berlaku sampai {tanggalJam(p.berlaku_sampai)}{p.diputuskan_nama ? ` · ${p.diputuskan_nama}` : ""}</p>}
                  {p.catatan_keputusan && <p className="text-xs text-muted">Catatan: {p.catatan_keputusan}</p>}
                  {p.alternatif && <p className="text-xs font-semibold text-warning">Alternatif disarankan: {p.alternatif}</p>}
                </div>
                {p.status === "MENUNGGU" && ((milikSaya && can("ppra.ajukan")) || can("ppra.kelola")) && (
                  <Button size="xs" variant="danger-ghost" icon={<XCircle />} onClick={() => batalkan(p)}>
                    Batalkan
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <PpraAjukanModal open={ajukan} onOpenChange={setAjukan} kunjunganId={kunjunganId} />
    </Card>
  );
}
