"use client";

/**
 * Tampilan detail satu konsultasi + aksi sesuai peran:
 *  - dokter tujuan : tandai dibaca otomatis saat dibuka, lalu Jawab
 *  - peminta       : Batalkan (selama belum dijawab)
 *  - semua         : Cetak lembar konsul
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Ban, ExternalLink, Printer, Reply, Send } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { konsulApi, labelJenis, labelRekomendasi, REKOMENDASI, STATUS_KONSUL, useKonsulMutation, type Konsul } from "./api";

function Blok({ label, children }: { label: string; children?: string | null }) {
  if (!children) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-subtle">{label}</p>
      <p className="whitespace-pre-wrap text-sm leading-relaxed">{children}</p>
    </div>
  );
}

export function KonsulDetail({ k, autoBaca = false }: { k: Konsul; autoBaca?: boolean }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const [jawabOpen, setJawabOpen] = useState(false);
  const baca = useKonsulMutation((id: number) => konsulApi.baca(id));
  const batal = useKonsulMutation((v: { id: number; alasan: string }) => konsulApi.batal(v.id, v.alasan));

  const sayaTujuan = can("konsul.jawab") && (k.ke_nakes_id ? k.ke_nakes_id === user?.nakesId : true);
  const sayaPeminta = k.created_by === user?.id;
  const aktif = k.status === "DIMINTA" || k.status === "DIBACA";

  // Buka oleh dokter tujuan → status "Dibaca" (peminta tahu konsul sudah diterima).
  const sudahBaca = useRef<number | null>(null);
  const tandaiBaca = baca.mutate;
  useEffect(() => {
    if (autoBaca && sayaTujuan && k.status === "DIMINTA" && sudahBaca.current !== k.id) {
      sudahBaca.current = k.id;
      tandaiBaca(k.id, { onError: () => undefined }); // gagal (bukan tujuan) tidak perlu mengganggu
    }
  }, [autoBaca, sayaTujuan, k.status, k.id, tandaiBaca]);

  const onBatal = async () => {
    const r = await confirm({ title: `Batalkan konsul ${k.no_konsul}?`, tone: "danger", reason: true, confirmText: "Batalkan konsul" });
    if (!r || r === true) return;
    // mutateAsync (bukan mutate + callback): konsul yang dibatalkan langsung hilang dari daftar
    // "Belum dijawab" (socket konsul:update) → panel ini unmount & callback mutate tidak pernah
    // dipanggil, sehingga petugas tidak mendapat konfirmasi apa pun.
    try {
      await batal.mutateAsync({ id: k.id, alasan: r.reason });
      toast.success("Konsultasi dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted">{k.no_konsul}</span>
            <StatusBadge status={k.status} map={STATUS_KONSUL} />
            {k.urgensi === "CITO" && <Badge tone="danger" dot>CITO</Badge>}
            <Badge tone="primary">{labelJenis(k.jenis)}</Badge>
          </div>
          <p className="text-base font-bold">{k.pasien_nama} <span className="font-normal text-muted">· RM {k.no_rm} · {umur(k.tanggal_lahir)}</span></p>
          <p className="text-sm text-muted">
            {k.dari_nama} ({k.dari_unit_nama}) → <b className="text-fg">{k.ke_nama ?? k.ke_unit_nama ?? "-"}</b>{k.ke_nama && k.ke_unit_nama ? ` · ${k.ke_unit_nama}` : ""}
          </p>
          <p className="text-xs text-subtle">Diminta {tanggalJam(k.created_at)}{k.dibaca_at ? ` · dibaca ${tanggalJam(k.dibaca_at)}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("rme.lihat") && (
            <Link href={`/kunjungan/${k.kunjungan_id}?tab=konsul`} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-fg">
              <ExternalLink className="size-4" /> Buka RME
            </Link>
          )}
          <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/konsul/${k.id}`, "_blank")}>Cetak</Button>
          {/* N3-03b: teruskan ke RS pengampu (tele-ekspertise antar-RS) dengan kunjungan & konsul tertaut. */}
          {can("telekonsultasi.ekspertise") && k.status !== "BATAL" && (
            <Link href={`/tele-ekspertise?baru=1&kunjungan_id=${k.kunjungan_id}&konsul_id=${k.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
              <Send className="size-4" /> Ke RS pengampu
            </Link>
          )}
          {aktif && sayaPeminta && <Button variant="danger-ghost" size="sm" icon={<Ban />} loading={batal.isPending} onClick={onBatal}>Batalkan</Button>}
          {aktif && sayaTujuan && <Button size="sm" icon={<Reply />} onClick={() => setJawabOpen(true)}>Jawab</Button>}
        </div>
      </div>

      <div className="space-y-4 rounded-xl border border-border bg-surface-2/50 p-4">
        <Blok label="Pertanyaan / alasan konsul">{k.pertanyaan}</Blok>
        <Blok label="Ringkasan klinis">{k.ringkasan_klinis}</Blok>
      </div>

      {k.status === "DIJAWAB" && (
        <div className="space-y-4 rounded-xl border border-success/25 bg-success-soft/40 p-4">
          <p className="text-sm font-semibold text-success">Jawaban {k.penjawab_nama} · {tanggalJam(k.dijawab_at)}</p>
          <Blok label="Temuan / hasil pemeriksaan">{k.jawaban_temuan}</Blok>
          <Blok label="Saran / rekomendasi terapi">{k.jawaban_saran}</Blok>
          <p className="text-sm"><span className="text-muted">Tindak lanjut:</span> <b>{labelRekomendasi(k.rekomendasi)}</b></p>
        </div>
      )}
      {k.status === "BATAL" && <p className="text-sm text-muted">Dibatalkan: {k.alasan_batal}</p>}

      <JawabDialog open={jawabOpen} onOpenChange={setJawabOpen} k={k} />
    </div>
  );
}

function JawabDialog({ open, onOpenChange, k }: { open: boolean; onOpenChange: (o: boolean) => void; k: Konsul }) {
  const [f, setF] = useState({ jawaban_temuan: "", jawaban_saran: "", rekomendasi: "TIDAK_ADA" });
  const [err, setErr] = useState<Record<string, string>>({});
  const jawab = useKonsulMutation((d: typeof f) => konsulApi.jawab(k.id, d));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!f.jawaban_temuan.trim()) e.jawaban_temuan = "Wajib diisi";
    if (!f.jawaban_saran.trim()) e.jawaban_saran = "Wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await jawab.mutateAsync(f);
      toast.success("Jawaban konsul terkirim ke dokter peminta");
      onOpenChange(false);
    } catch (x) {
      toastGagal(x);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`Jawab konsul ${k.no_konsul}`}
      description={`${k.pasien_nama} · dari ${k.dari_nama}`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button type="submit" icon={<Reply />} loading={jawab.isPending}>Kirim jawaban</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-lg bg-surface-2 p-3 text-sm whitespace-pre-wrap">{k.pertanyaan}</p>
        <Field label="Temuan / hasil pemeriksaan" required error={err.jawaban_temuan}>
          <Textarea rows={5} value={f.jawaban_temuan} onChange={(e) => setF({ ...f, jawaban_temuan: e.target.value })} invalid={!!err.jawaban_temuan} />
        </Field>
        <Field label="Saran / rekomendasi terapi" required error={err.jawaban_saran}>
          <Textarea rows={5} value={f.jawaban_saran} onChange={(e) => setF({ ...f, jawaban_saran: e.target.value })} invalid={!!err.jawaban_saran} />
        </Field>
        <Field label="Tindak lanjut">
          <Select value={f.rekomendasi} onChange={(e) => setF({ ...f, rekomendasi: e.target.value })} options={REKOMENDASI} />
        </Field>
      </div>
    </Modal>
  );
}
