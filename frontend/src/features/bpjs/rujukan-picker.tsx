"use client";

/**
 * Pilih rujukan aktif peserta dari VClaim (FKTP / RS, banyak rujukan sekaligus).
 * Dipakai di pendaftaran & form SEP.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSearch } from "lucide-react";
import { api } from "@/lib/api";
import { tanggalSingkat } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import type { RujukanBpjs } from "./api";
import { BpjsErrorState } from "./components";

export type RujukanTerpilih = RujukanBpjs & { asal: "FKTP" | "RS" };

/** Rujukan berlaku 90 hari sejak tanggal kunjungan rujukan. */
function sisaHari(tgl: string) {
  const d = new Date(`${tgl}T00:00:00`);
  return Math.ceil((d.getTime() + 90 * 86_400_000 - Date.now()) / 86_400_000);
}

export function RujukanPicker({ noKartu, onPilih, disabled }: { noKartu?: string | null; onPilih: (r: RujukanTerpilih) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [asal, setAsal] = useState<"FKTP" | "RS">("FKTP");
  const valid = Boolean(noKartu && /^\d{13}$/.test(noKartu));
  const { data, isFetching, error } = useQuery({
    queryKey: ["bpjs", "rujukan", noKartu, asal],
    queryFn: () => api.get<RujukanBpjs[]>("/bpjs/rujukan", { noka: noKartu!, asal, multi: 1 }),
    enabled: open && valid,
    retry: false,
  });

  return (
    <>
      <Button variant="outline" size="sm" icon={<FileSearch />} disabled={disabled || !valid} onClick={() => setOpen(true)}>
        Pilih rujukan
      </Button>
      <Modal open={open} onOpenChange={setOpen} title="Rujukan peserta" description={`No. kartu ${noKartu ?? "-"}`} size="lg" dismissable>
        <div className="mb-4 flex gap-2">
          {(["FKTP", "RS"] as const).map((a) => (
            <button
              type="button"
              key={a}
              onClick={() => setAsal(a)}
              className={cn("rounded-lg border px-3 py-1.5 text-sm font-semibold", asal === a ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong")}
            >
              {a === "FKTP" ? "Dari FKTP / Puskesmas" : "Dari Rumah Sakit"}
            </button>
          ))}
        </div>
        {isFetching && <Spinner />}
        {error && <BpjsErrorState error={error} />}
        {data && !data.length && <p className="text-sm text-muted">Tidak ada rujukan aktif.</p>}
        <div className="space-y-2">
          {data?.map((r) => {
            const sisa = sisaHari(r.tglKunjungan);
            return (
              <button
                type="button"
                key={r.noKunjungan}
                onClick={() => {
                  onPilih({ ...r, asal });
                  setOpen(false);
                }}
                disabled={sisa < 0}
                className="w-full rounded-xl border border-border p-3 text-left transition-colors hover:border-primary-400 hover:bg-primary-50/50 disabled:opacity-50 dark:hover:bg-primary-900/10"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular font-bold">{r.noKunjungan}</span>
                  <Badge tone={sisa < 0 ? "danger" : sisa <= 14 ? "warning" : "success"}>{sisa < 0 ? "Kedaluwarsa" : `Berlaku ${sisa} hari lagi`}</Badge>
                </div>
                <p className="mt-1 text-sm">
                  {r.provPerujuk?.nama} → <b>{r.poliRujukan?.nama}</b>
                </p>
                <p className="text-xs text-muted">
                  {tanggalSingkat(r.tglKunjungan)} · {r.diagnosa?.kode} {r.diagnosa?.nama}
                </p>
              </button>
            );
          })}
        </div>
      </Modal>
    </>
  );
}
