"use client";

/**
 * Tab KONSUL di ruang kerja RME — daftar konsultasi kunjungan ini dan form
 * permintaan konsul / rawat bersama / alih rawat ke dokter atau poli lain.
 */
import { useState } from "react";
import { toast } from "sonner";
import { MessagesSquare, Plus, Send } from "lucide-react";
import { ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { relatif } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Radio, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import type { KunjunganDetail } from "@/features/rme/types";
import { JENIS_KONSUL, konsulApi, STATUS_KONSUL, useKonsulKunjungan, useKonsulMutation, type Konsul, type KonsulInput } from "./api";
import { KonsulDetail } from "./konsul-detail";

export function KonsulPanel({ kunjungan, writable }: { kunjungan: KunjunganDetail; writable: boolean }) {
  const { can } = useAuth();
  const { data, isLoading } = useKonsulKunjungan(kunjungan.id);
  const [pilih, setPilih] = useState<number | null>(null);
  const [form, setForm] = useState(false);
  const rows = data ?? [];
  const aktif = rows.find((r) => r.id === pilih) ?? rows[0] ?? null;

  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="p-5 pb-0">
          <CardHeader
            title="Konsultasi antar dokter"
            description="Konsul, rawat bersama, atau alih rawat. Dokter tujuan menerima notifikasi seketika."
            icon={<MessagesSquare />}
            actions={writable && can("konsul.minta") ? <Button size="sm" icon={<Plus />} onClick={() => setForm(true)}>Minta konsultasi</Button> : null}
          />
        </div>
        {isLoading ? (
          <Spinner />
        ) : !rows.length ? (
          <EmptyState title="Belum ada konsultasi" description="Permintaan konsul untuk kunjungan ini akan tampil di sini." icon={<MessagesSquare />} />
        ) : (
          <div className="grid gap-0 border-t border-border md:grid-cols-[300px_1fr]">
            <ul className="divide-y divide-border border-b border-border md:border-b-0 md:border-r">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setPilih(r.id)}
                    className={cn("w-full px-4 py-3 text-left transition hover:bg-surface-2", aktif?.id === r.id && "bg-primary-soft/60")}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{r.ke_nama ?? r.ke_unit_nama}</span>
                      <StatusBadge status={r.status} map={STATUS_KONSUL} />
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted">{r.pertanyaan}</p>
                    <p className="mt-1 flex items-center gap-2 text-[11px] text-subtle">
                      {r.urgensi === "CITO" && <Badge tone="danger">CITO</Badge>}
                      {relatif(r.created_at)}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
            <div className="p-5">{aktif && <KonsulDetail k={aktif} />}</div>
          </div>
        )}
      </Card>
      <KonsulForm open={form} onOpenChange={setForm} kunjungan={kunjungan} onCreated={(k) => setPilih(k.id)} />
    </div>
  );
}

function KonsulForm({ open, onOpenChange, kunjungan, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; kunjungan: KunjunganDetail; onCreated: (k: Konsul) => void }) {
  const { user } = useAuth();
  // Akun yang tidak tertaut data nakes (mis. admin) wajib memilih dokter peminta — server menolak bila kosong.
  const pilihPeminta = !user?.nakesId;
  const kosong = { tujuan: "DOKTER" as "DOKTER" | "UNIT", dari_nakes_id: (kunjungan.dokter_id ?? null) as number | null, ke_nakes_id: null as number | null, ke_unit_id: null as number | null, jenis: "KONSUL", urgensi: "BIASA", pertanyaan: "", ringkasan_klinis: "" };
  const [f, setF] = useState(kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  const buat = useKonsulMutation((d: KonsulInput) => konsulApi.buat(d));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (pilihPeminta && !f.dari_nakes_id) e.dari_nakes_id = "Pilih dokter peminta";
    if (f.tujuan === "DOKTER" && !f.ke_nakes_id) e.ke_nakes_id = "Pilih dokter tujuan";
    if (f.tujuan === "UNIT" && !f.ke_unit_id) e.ke_unit_id = "Pilih poli/unit tujuan";
    if (!f.pertanyaan.trim()) e.pertanyaan = "Tuliskan pertanyaan / alasan konsul";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const k = await buat.mutateAsync({
        kunjungan_id: kunjungan.id,
        dari_nakes_id: pilihPeminta ? f.dari_nakes_id : null,
        ke_nakes_id: f.tujuan === "DOKTER" ? f.ke_nakes_id : null,
        ke_unit_id: f.ke_unit_id,
        jenis: f.jenis,
        urgensi: f.urgensi,
        pertanyaan: f.pertanyaan,
        ringkasan_klinis: f.ringkasan_klinis || null,
      });
      toast.success(`Konsul ${k.no_konsul} terkirim`);
      onCreated(k);
      setF(kosong);
      onOpenChange(false);
    } catch (x) {
      if (x instanceof ApiError && x.fields) {
        const fe = { ...(x.fields as Record<string, string>) };
        if (fe.petugas_id) fe.dari_nakes_id = fe.petugas_id;
        setErr(fe);
      }
      toastGagal(x);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Minta konsultasi"
      description={`${kunjungan.pasien_nama} · ${kunjungan.no_registrasi}`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button type="submit" icon={<Send />} loading={buat.isPending}>Kirim konsul</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-5">
          <Radio name="tujuan" checked={f.tujuan === "DOKTER"} onChange={() => setF({ ...f, tujuan: "DOKTER" })} label="Ke dokter tertentu" />
          <Radio name="tujuan" checked={f.tujuan === "UNIT"} onChange={() => setF({ ...f, tujuan: "UNIT", ke_nakes_id: null })} label="Ke poli/unit (dokter siapa pun yang bertugas)" />
        </div>
        <FormGrid>
          {pilihPeminta && (
            <Field label="Dokter peminta" required error={err.dari_nakes_id} hint="Akun Anda belum ditautkan ke data tenaga kesehatan.">
              <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={f.dari_nakes_id} initialLabel={f.dari_nakes_id === kunjungan.dokter_id ? kunjungan.dokter_nama ?? undefined : undefined} onChange={(v) => setF({ ...f, dari_nakes_id: v })} placeholder="Pilih dokter peminta" invalid={!!err.dari_nakes_id} />
            </Field>
          )}
          {f.tujuan === "DOKTER" && (
            <Field label="Dokter tujuan" required error={err.ke_nakes_id}>
              <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={f.ke_nakes_id} onChange={(v) => setF({ ...f, ke_nakes_id: v })} placeholder="Cari nama / spesialisasi" invalid={!!err.ke_nakes_id} />
            </Field>
          )}
          <Field label={f.tujuan === "UNIT" ? "Poli / unit tujuan" : "Poli / unit (opsional)"} required={f.tujuan === "UNIT"} error={err.ke_unit_id}>
            <Combobox<number> endpoint="/master/unit/options" params={{ jenis: ["POLI", "IGD", "RAWAT_INAP", "ICU", "OK"] }} value={f.ke_unit_id} onChange={(v) => setF({ ...f, ke_unit_id: v })} placeholder="Pilih poli" invalid={!!err.ke_unit_id} />
          </Field>
          <Field label="Jenis">
            <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={JENIS_KONSUL} />
          </Field>
          <Field label="Urgensi">
            <Select value={f.urgensi} onChange={(e) => setF({ ...f, urgensi: e.target.value })} options={[{ value: "BIASA", label: "Biasa (≤ 24 jam)" }, { value: "CITO", label: "CITO — segera" }]} />
          </Field>
        </FormGrid>
        <Field label="Pertanyaan / alasan konsul" required error={err.pertanyaan}>
          <Textarea rows={4} value={f.pertanyaan} onChange={(e) => setF({ ...f, pertanyaan: e.target.value })} placeholder="Mohon advis tata laksana ..." invalid={!!err.pertanyaan} />
        </Field>
        <Field label="Ringkasan klinis" hint="Anamnesis singkat, temuan penting, terapi saat ini, hasil penunjang relevan.">
          <Textarea rows={4} value={f.ringkasan_klinis} onChange={(e) => setF({ ...f, ringkasan_klinis: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}
