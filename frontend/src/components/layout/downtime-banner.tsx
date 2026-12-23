"use client";

/**
 * BANNER DOWNTIME (semua petugas yang login) + MODE INPUT SUSULAN.
 *
 *  - Merah: ada kejadian downtime BERLANGSUNG (GET /downtime/status, tiap 60 detik) → petugas
 *    tahu harus memakai prosedur kertas & snapshot luring.
 *  - Kuning: mode input susulan aktif di tab ini → setiap simpan ditandai sebagai data susulan
 *    (header X-Input-Susulan, lib/input-susulan.ts) beserta waktu pelayanan asli & alasannya.
 *  - Tombol "Input susulan" muncul selama ada kejadian yang masih menerima input susulan
 *    (berlangsung / ditutup ≤ 7 hari).
 */
import { useState, useSyncExternalStore } from "react";
import { AlertOctagon, ClipboardPen, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { jam, parseDate, tanggalJam, toInputDate } from "@/lib/format";
import { ambilSesiSusulan, aturSesiSusulan, langgananSesiSusulan, type SesiSusulan } from "@/lib/input-susulan";
import { useStatusDowntime } from "@/features/downtime/api";

/** "YYYY-MM-DDTHH:mm" waktu lokal sekarang (nilai bawaan & batas atas input datetime-local). */
function sekarangLokal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

/** Jam saja bila mulai hari ini; tanggal + jam bila sudah sejak hari sebelumnya (mis. "17 Nov 2026, 07:00"). */
function sejak(w: string) {
  const d = parseDate(w);
  return d && toInputDate(d) === toInputDate() ? jam(d) : tanggalJam(w);
}

export function DowntimeBanner() {
  const { data } = useStatusDowntime();
  const sesi = useSyncExternalStore(langgananSesiSusulan, ambilSesiSusulan, () => null);
  const [buka, setBuka] = useState(false);
  const berlangsung = data?.berlangsung ?? [];
  const susulan = data?.susulan ?? [];
  if (!berlangsung.length && !sesi && !susulan.length) return null;

  return (
    <div className="print:hidden">
      {berlangsung.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-red-700 bg-red-600 px-4 py-2 text-sm font-medium text-white sm:px-6">
          <AlertOctagon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            Downtime berlangsung {berlangsung.map((k) => `${k.no_kejadian} (sejak ${sejak(k.mulai_at)})`).join(", ")} — gunakan formulir kertas & snapshot luring sesuai prosedur; input ke sistem dilakukan susulan setelah pulih.
          </span>
        </div>
      )}
      {sesi ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-300 bg-amber-100 px-4 py-2 text-sm text-amber-950 sm:px-6 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          <ClipboardPen className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <b>Mode input susulan aktif</b> ({sesi.noKejadian}{sesi.waktuAsli ? `, waktu pelayanan ${tanggalJam(sesi.waktuAsli)}` : ""}) — setiap data yang disimpan dari tab ini ditandai sebagai input susulan.
          </span>
          <Button size="sm" variant="outline" onClick={() => setBuka(true)}>Ubah</Button>
          <Button size="sm" variant="outline" icon={<X />} onClick={() => aturSesiSusulan(null)}>Akhiri</Button>
        </div>
      ) : (
        susulan.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-b border-border bg-surface-2 px-4 py-1.5 text-xs text-subtle sm:px-6">
            <span>Memasukkan data dari formulir kertas saat downtime?</span>
            <Button size="sm" variant="outline" icon={<ClipboardPen />} onClick={() => setBuka(true)}>Mulai input susulan</Button>
          </div>
        )
      )}
      {buka && <SusulanDialog kejadian={susulan} awal={sesi} onClose={() => setBuka(false)} />}
    </div>
  );
}

function SusulanDialog({ kejadian, awal, onClose }: { kejadian: { id: number; no_kejadian: string; mulai_at: string }[]; awal: SesiSusulan | null; onClose: () => void }) {
  const [kejadianId, setKejadianId] = useState(String(awal?.kejadianId ?? kejadian[0]?.id ?? ""));
  const [waktu, setWaktu] = useState(awal?.waktuAsli ?? "");
  const [alasan, setAlasan] = useState(awal?.alasan ?? "");
  const [err, setErr] = useState<Record<string, string>>({});
  const batas = sekarangLokal();

  const simpan = () => {
    const e: Record<string, string> = {};
    const k = kejadian.find((x) => String(x.id) === kejadianId);
    if (!k) e.kejadian = "Pilih kejadian downtime";
    if (waktu && waktu > batas) e.waktu = "Waktu pelayanan asli tidak boleh di masa depan";
    const a = alasan.trim();
    if (a.length < 5) e.alasan = "Alasan minimal 5 karakter";
    setErr(e);
    if (Object.keys(e).length || !k) return;
    aturSesiSusulan({ kejadianId: k.id, noKejadian: k.no_kejadian, waktuAsli: waktu, alasan: a.slice(0, 255) });
    onClose();
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Mode input susulan"
      description="Untuk memasukkan data pelayanan yang dicatat di formulir kertas selama downtime (STARKES MRMIK 13.1). Hanya berlaku di tab ini."
      onSubmit={simpan}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button type="submit">{awal ? "Simpan" : "Mulai"}</Button>
        </>
      }
    >
      <FormGrid cols={1}>
        <Field label="Kejadian downtime" required error={err.kejadian}>
          <Select value={kejadianId} onChange={(ev) => setKejadianId(ev.target.value)}>
            {kejadian.map((k) => (
              <option key={k.id} value={k.id}>{k.no_kejadian} — mulai {tanggalJam(k.mulai_at)}</option>
            ))}
          </Select>
        </Field>
        <Field label="Waktu pelayanan asli" error={err.waktu} hint="Sesuai formulir kertas. Ubah setiap berganti formulir; kosongkan bila tidak diketahui.">
          <Input type="datetime-local" value={waktu} max={batas} onChange={(ev) => setWaktu(ev.target.value)} />
        </Field>
        <Field label="Alasan / keterangan" required error={err.alasan}>
          <Textarea rows={2} maxLength={255} value={alasan} placeholder="mis. Input ulang formulir RJ saat server mati" onChange={(ev) => setAlasan(ev.target.value)} />
        </Field>
      </FormGrid>
    </Modal>
  );
}
