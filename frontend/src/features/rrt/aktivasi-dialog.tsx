"use client";

/**
 * AKTIVASI MANUAL RRT / CODE BLUE.
 *   - Pasien terdaftar (kunjungan aktif) → lokasi & DPJP diambil dari kunjungan; aktivasi CODE BLUE
 *     untuk pasien yang masih punya aktivasi RRT berjalan = eskalasi (aktivasi sama, jenis berubah).
 *   - Bukan pasien terdaftar (pengunjung/karyawan) → unit dan/atau lokasi kejadian.
 * `kunjungan` opsional: dipakai bila dibuka dari ruang kerja pasien (RME/ICU) — pasien sudah terpilih.
 */
import { useState } from "react";
import { toast } from "sonner";
import { HeartPulse, Siren } from "lucide-react";
import type { Kunjungan } from "@/lib/types";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Radio, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert } from "@/components/ui/feedback";
import { KunjunganPicker } from "@/features/kamar-operasi/kunjungan-picker";
import { LABEL_JENIS, useRrtAksi, type JenisRrt } from "./api";

type KunjunganTetap = { id: number; pasien_nama?: string | null; no_rm?: string | null; unit_nama?: string | null };

export function AktivasiRrtDialog({
  open,
  onOpenChange,
  kunjungan,
  onDibuat,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kunjungan?: KunjunganTetap | null;
  onDibuat?: (id: number) => void;
}) {
  const aksi = useRrtAksi();
  const [jenis, setJenis] = useState<JenisRrt>("RRT");
  const [mode, setMode] = useState<"pasien" | "lokasi">("pasien");
  const [pilih, setPilih] = useState<Kunjungan | null>(null);
  const [unitId, setUnitId] = useState<number | null>(null);
  const [lokasi, setLokasi] = useState("");
  const [ket, setKet] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [terbuka, setTerbuka] = useState(open);
  if (terbuka !== open) {
    setTerbuka(open);
    if (open) {
      setJenis("RRT");
      setMode("pasien");
      setPilih(null);
      setUnitId(null);
      setLokasi("");
      setKet("");
      setErr({});
    }
  }

  const kid = kunjungan?.id ?? (mode === "pasien" ? pilih?.id : undefined) ?? null;

  const kirim = async () => {
    if (!kid && !unitId && !lokasi.trim()) return setErr({ lokasi: mode === "pasien" ? "Pilih pasien" : "Pilih unit atau isi lokasi kejadian" });
    const body = kid ? { jenis, kunjungan_id: kid, keterangan: ket.trim() || undefined } : { jenis, unit_id: unitId ?? undefined, lokasi: lokasi.trim() || undefined, keterangan: ket.trim() || undefined };
    try {
      const a = await aksi.mutateAsync({ path: "/rrt", body });
      toast.success(a.jenis === "CODE_BLUE" && jenis === "CODE_BLUE" && a.keterangan?.includes("Eskalasi") ? `Eskalasi Code Blue pada ${a.no_aktivasi} — tim dipanggil` : `${LABEL_JENIS[a.jenis]} ${a.no_aktivasi} diaktifkan — tim dipanggil`);
      onOpenChange(false);
      onDibuat?.(a.id);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Aktifkan Tim Reaksi Cepat"
      description="Panggilan langsung diteruskan secara realtime ke tim RRT, ruangan, dan DPJP."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button variant="danger" icon={<Siren />} loading={aksi.isPending} onClick={kirim}>
            Aktifkan {LABEL_JENIS[jenis]}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              { v: "RRT", judul: "RRT", ket: "Pasien memburuk (NEWS2 tinggi, sesak, penurunan kesadaran) — butuh tim perawatan kritis.", ikon: <HeartPulse /> },
              { v: "CODE_BLUE", judul: "Code Blue", ket: "Henti jantung / henti napas — resusitasi segera.", ikon: <Siren /> },
            ] as const
          ).map((o) => (
            <button
              key={o.v}
              type="button"
              onClick={() => setJenis(o.v)}
              className={cn(
                "flex gap-3 rounded-xl border-2 p-3 text-left transition",
                jenis === o.v ? (o.v === "CODE_BLUE" ? "border-danger bg-danger-soft" : "border-warning bg-warning-soft") : "border-border hover:border-border-strong",
              )}
              aria-pressed={jenis === o.v}
            >
              <span className={cn("mt-0.5 [&_svg]:size-5", o.v === "CODE_BLUE" ? "text-danger" : "text-warning")}>{o.ikon}</span>
              <span>
                <span className="block font-bold">{o.judul}</span>
                <span className="text-xs text-muted">{o.ket}</span>
              </span>
            </button>
          ))}
        </div>

        {kunjungan ? (
          <div className="rounded-xl border border-primary-300 bg-primary-soft px-3 py-2">
            <p className="text-sm font-bold">{kunjungan.pasien_nama ?? `Kunjungan #${kunjungan.id}`}</p>
            <p className="text-xs text-muted">{[kunjungan.no_rm ? `RM ${kunjungan.no_rm}` : null, kunjungan.unit_nama].filter(Boolean).join(" · ")}</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-4">
              <Radio name="mode-rrt" checked={mode === "pasien"} onChange={() => setMode("pasien")} label="Pasien terdaftar (kunjungan aktif)" />
              <Radio name="mode-rrt" checked={mode === "lokasi"} onChange={() => setMode("lokasi")} label="Bukan pasien terdaftar (pengunjung / karyawan)" />
            </div>
            {mode === "pasien" ? (
              <Field label="Pasien" required error={err.kunjungan_id || err.lokasi}>
                <KunjunganPicker value={pilih} onChange={setPilih} />
              </Field>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Unit / area" error={err.unit_id}>
                  <Combobox<number> endpoint="/master/unit/options" value={unitId} onChange={(v) => setUnitId(v)} placeholder="Cari unit (opsional)" />
                </Field>
                <Field label="Lokasi kejadian" error={err.lokasi} hint="Wajib bila unit tidak dipilih">
                  <Input value={lokasi} maxLength={150} onChange={(e) => setLokasi(e.target.value)} placeholder="mis. Lobi utama, parkir basement" />
                </Field>
              </div>
            )}
          </>
        )}

        <Field label="Keterangan singkat" error={err.keterangan}>
          <Textarea rows={2} maxLength={500} value={ket} onChange={(e) => setKet(e.target.value)} placeholder="mis. tidak sadar, tidak bernapas, nadi karotis tidak teraba" />
        </Field>
        {jenis === "CODE_BLUE" && (
          <Alert tone="danger">Mulai RJP berkualitas tinggi sambil menunggu tim. Aktivasi tidak menggantikan panggilan darurat telepon sesuai prosedur RS.</Alert>
        )}
      </div>
    </Modal>
  );
}
