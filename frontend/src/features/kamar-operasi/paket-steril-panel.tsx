"use client";

/**
 * PAKET STERIL CSSD yang dipakai pada operasi — dasar ketertelusuran (recall) alat steril ke pasien.
 * Pindai label paket (barcode/QR) atau ketik No. paket lalu Enter. Server menolak paket yang belum
 * dirilis, kedaluwarsa, sedang recall, atau sudah dipakai operasi lain (satu paket = satu pasien).
 * Pindaian dapat dibatalkan (beralasan) sebelum operasi selesai/batal.
 */
import { useState } from "react";
import { toast } from "sonner";
import { PackageCheck, ScanLine, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { HASIL_TONE, STATUS_LOAD, type StatusLoad } from "@/features/cssd/api";
import { useOkAksi, usePaketSteril, type JadwalOperasi, type PaketDipakai } from "./api";

export function PaketSterilPanel({ j }: { j: JadwalOperasi }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = usePaketSteril(j.id);
  const [no, setNo] = useState("");
  const [catatan, setCatatan] = useState("");
  const pindai = useOkAksi((b: { no_paket: string; catatan?: string }) => api.post<PaketDipakai>(`/kamar-operasi/jadwal/${j.id}/paket-steril`, b));
  const hapus = useOkAksi((v: { id: number; alasan: string }) => api.delete(`/kamar-operasi/paket-steril/${v.id}`, { alasan: v.alasan }));
  const layani = can("ok.layani");
  const bolehPindai = layani && ["DIJADWALKAN", "PERSIAPAN", "BERLANGSUNG"].includes(j.status);
  const bolehHapus = layani && !["SELESAI", "BATAL"].includes(j.status);

  const kirim = async () => {
    const n = no.trim().toUpperCase();
    if (n.length < 3) return toast.error("No. paket minimal 3 karakter");
    try {
      const p = await pindai.mutateAsync({ no_paket: n, catatan: catatan.trim() || undefined });
      toast.success(`Paket ${p.no_paket} (${p.set_nama}) tercatat dipakai`);
      setNo("");
      setCatatan("");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Set / paket instrumen steril yang dibuka untuk pasien ini. Bila load sterilisasi ditarik (recall), pasien yang terpapar dapat ditelusuri.</p>
      {bolehPindai && (
        <div className="flex flex-wrap gap-2 rounded-2xl border border-border p-3">
          <Input
            className="min-w-48 flex-1"
            leading={<ScanLine />}
            value={no}
            maxLength={30}
            autoComplete="off"
            onChange={(e) => setNo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void kirim();
              }
            }}
            placeholder="Pindai / ketik No. paket lalu Enter"
            aria-label="No. paket steril"
          />
          <Input className="min-w-40 flex-1" value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} placeholder="Catatan (opsional)" />
          <Button icon={<PackageCheck />} loading={pindai.isPending} onClick={kirim}>
            Catat
          </Button>
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : !data?.length ? (
        <EmptyState title="Belum ada paket steril tercatat" />
      ) : (
        <div className="scrollbar-thin overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-1.5">No. paket</th>
                <th>Set</th>
                <th>Load</th>
                <th>Steril / kedaluwarsa</th>
                <th>Dipindai</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className="border-t border-border align-top">
                  <td className="py-1.5 font-semibold tabular">{p.no_paket}</td>
                  <td>
                    {p.set_nama}
                    <span className="block text-xs text-muted">{p.set_kode}</span>
                  </td>
                  <td>
                    {p.no_load ?? "-"}
                    {p.load_status && (
                      <Badge tone={STATUS_LOAD[p.load_status as StatusLoad]?.tone ?? "neutral"} className="ml-1">
                        {STATUS_LOAD[p.load_status as StatusLoad]?.label ?? p.load_status}
                      </Badge>
                    )}
                    {p.indikator_biologis && (
                      <Badge tone={HASIL_TONE[p.indikator_biologis] ?? "neutral"} className="ml-1">
                        IB {p.indikator_biologis.replace(/_/g, " ").toLowerCase()}
                      </Badge>
                    )}
                  </td>
                  <td className="text-xs">
                    {tanggal(p.tgl_steril)} / {tanggal(p.kedaluwarsa)}
                  </td>
                  <td className="text-xs text-muted">
                    {tanggalJam(p.dipindai_at)}
                    {p.dipindai_nama ? ` · ${p.dipindai_nama}` : ""}
                    {p.catatan ? <span className="block">{p.catatan}</span> : null}
                  </td>
                  <td className="text-right">
                    {bolehHapus && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Batalkan pindaian ${p.no_paket}`}
                        onClick={async () => {
                          const r = await confirm({ title: `Batalkan pindaian ${p.no_paket}?`, description: "Mis. salah pindai atau paket tidak jadi dibuka.", tone: "danger", reason: true, reasonLabel: "Alasan" });
                          if (!r || r === true) return;
                          try {
                            await hapus.mutateAsync({ id: p.id, alasan: r.reason });
                            toast.success("Pindaian dibatalkan");
                          } catch (e) {
                            toastGagal(e);
                          }
                        }}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!bolehHapus && Boolean(data?.length) && <p className="text-xs text-muted">Operasi sudah selesai/batal — catatan pemakaian paket terkunci sebagai dasar ketertelusuran recall.</p>}
    </div>
  );
}
