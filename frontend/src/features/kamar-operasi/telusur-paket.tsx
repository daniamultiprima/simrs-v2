"use client";

/**
 * TELUSUR PAKET STERIL → PASIEN (recall): pasien/operasi yang memakai satu paket CSSD.
 * GET /kamar-operasi/paket-steril/telusur?no_paket= (izin ok.lihat / cssd.lihat / cssd.kelola; tercatat di jejak audit).
 */
import { useState } from "react";
import { Search } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { STATUS_OK, useTelusurPaket } from "./api";

export function TelusurPaketDialog({ open, onOpenChange, onBukaJadwal }: { open: boolean; onOpenChange: (o: boolean) => void; onBukaJadwal?: (id: number) => void }) {
  const [input, setInput] = useState("");
  const [no, setNo] = useState("");
  const { data, isFetching, error, refetch } = useTelusurPaket({ no_paket: no || undefined });
  const cari = () => setNo(input.trim().toUpperCase());

  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Telusur paket steril" description="Cari pasien yang memakai paket steril tertentu — dasar tindak lanjut bila paket / load sterilisasi ditarik (recall).">
      <div className="mb-4 flex gap-2">
        <Input
          className="flex-1"
          leading={<Search />}
          value={input}
          maxLength={30}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              cari();
            }
          }}
          placeholder="Pindai / ketik No. paket"
          aria-label="No. paket"
        />
        <Button onClick={cari} disabled={input.trim().length < 3} loading={isFetching}>
          Telusur
        </Button>
      </div>
      {!no ? (
        <p className="text-sm text-muted">Masukkan No. paket dari label CSSD.</p>
      ) : isFetching && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : !data?.length ? (
        <EmptyState title={`Paket ${no} belum tercatat dipakai pada operasi mana pun`} />
      ) : (
        <ul className="divide-y divide-border">
          {data.map((r) => (
            <li key={`${r.paket_id}-${r.jadwal_id}`} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="font-semibold">
                  {r.pasien_nama} <span className="text-sm font-normal text-muted">· RM {r.no_rm}</span>
                </p>
                <p className="text-xs text-muted">
                  {r.kodebooking} · {tanggal(r.tanggal_operasi)} · {r.ruang_nama} · {r.jenis_tindakan} · paket {r.no_paket} dipindai {tanggalJam(r.dipindai_at)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={STATUS_OK[r.operasi_status]?.tone ?? "neutral"}>{STATUS_OK[r.operasi_status]?.label ?? r.operasi_status}</Badge>
                {onBukaJadwal && (
                  <Button size="xs" variant="outline" onClick={() => onBukaJadwal(r.jadwal_id)}>
                    Buka operasi
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
