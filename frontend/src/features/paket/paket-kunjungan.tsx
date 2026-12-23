"use client";

/**
 * PAKET PADA KUNJUNGAN — ditanam di panel order penunjang RME.
 * Dokter memilih paket (mis. "Lab Rutin", "MCU Dasar") → semua order penunjang &
 * tindakan di dalamnya dibuat sekaligus. Penerapan bisa dibatalkan selama belum
 * ada hasil yang divalidasi.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Package, Undo2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_MODE, usePaket, usePaketAction, usePenerapanKunjungan, type PaketOption } from "./api";

/** "Paket Lab Rutin" → apa adanya; "MCU Dasar" → "Paket MCU Dasar" (hindari "paket Paket ..."). */
const labelPaket = (nama: string) => (/^paket\b/i.test(nama.trim()) ? nama.trim() : `paket ${nama}`);

export function PaketKunjunganCard({ kunjunganId, bolehTerapkan }: { kunjunganId: number; bolehTerapkan: boolean }) {
  const confirm = useConfirm();
  const action = usePaketAction();
  const [paketId, setPaketId] = useState<number | null>(null);
  const [cito, setCito] = useState(false);
  const detail = usePaket(paketId);
  const { data: riwayat = [], isLoading } = usePenerapanKunjungan(kunjunganId);

  const terapkan = async () => {
    if (!paketId || !detail.data) return;
    if (!(await confirm({ title: `Terapkan ${labelPaket(detail.data.nama)}?`, description: `${detail.data.items?.length ?? 0} layanan akan diorder/dicatat sekaligus untuk kunjungan ini.`, confirmText: "Terapkan" }))) return;
    try {
      await action.mutateAsync({ path: `/paket/${paketId}/terapkan`, body: { kunjungan_id: kunjunganId, prioritas: cito ? "CITO" : "RUTIN" } });
      toast.success(`${labelPaket(detail.data.nama)} diterapkan`);
      setPaketId(null);
      setCito(false);
    } catch (e) {
      toastGagal(e);
    }
  };

  const batal = async (id: number, nama: string) => {
    const r = await confirm({ title: `Batalkan ${labelPaket(nama)}?`, description: "Order yang belum selesai dibatalkan & tagihannya dihapus.", tone: "danger", reason: true, confirmText: "Batalkan paket" });
    if (!r || r === true) return;
    try {
      await action.mutateAsync({ path: `/paket/penerapan/${id}/batal`, body: { alasan: r.reason } });
      toast.success("Penerapan paket dibatalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const aktif = riwayat.filter((r) => !r.batal_at);
  if (!bolehTerapkan && !aktif.length) return null;

  return (
    <Card>
      <CardHeader title="Paket Layanan" description="Order beberapa pemeriksaan & tindakan sekaligus dengan satu klik." icon={<Package />} />
      <div className="space-y-4">
        {bolehTerapkan && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <Combobox<number>
                className="min-w-72 flex-1"
                endpoint="/paket/options"
                value={paketId}
                onChange={(v) => setPaketId(v)}
                placeholder="Pilih paket..."
                renderOption={(o) => {
                  const p = o as unknown as PaketOption;
                  return (
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="truncate">{p.label}</span>
                      <span className="shrink-0 text-xs text-subtle">{p.mode_tagih === "PAKET" ? rupiah(p.harga_paket) : "per item"}</span>
                    </span>
                  );
                }}
              />
              <label className="inline-flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" className="size-4 accent-[var(--color-danger)]" checked={cito} onChange={(e) => setCito(e.target.checked)} /> CITO
              </label>
              <Button icon={<Package />} disabled={!detail.data} loading={action.isPending} onClick={terapkan}>
                Terapkan
              </Button>
            </div>
            {paketId && detail.isLoading && <Spinner className="py-2" />}
            {detail.data && (
              <div className="rounded-xl border border-border bg-surface-2/40 p-3 text-sm">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Badge tone="info">{LABEL_MODE[detail.data.mode_tagih]}</Badge>
                  <span className="text-muted">
                    {detail.data.mode_tagih === "PAKET" ? `Harga paket ${rupiah(detail.data.harga_paket)} · ` : ""}Total tarif item {rupiah(detail.data.total_item)}
                  </span>
                </div>
                <ul className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
                  {detail.data.items?.map((i) => (
                    <li key={i.layanan_id} className="flex justify-between gap-2">
                      <span className="truncate">
                        {i.nama} {i.qty > 1 && <span className="text-muted">×{i.qty}</span>}
                      </span>
                      <span className="text-xs text-subtle">{i.kategori}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {isLoading ? (
          <Spinner />
        ) : (
          riwayat.length > 0 && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {riwayat.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div>
                    <p className="font-semibold">
                      {r.nama} <span className="text-xs font-normal text-muted">({r.kode})</span>
                    </p>
                    <p className="text-xs text-muted">
                      {tanggalJam(r.created_at)} · {r.jumlah_order} order · {r.jumlah_tindakan} tindakan · {r.mode_tagih === "PAKET" ? rupiah(r.harga) : "tarif per item"}
                    </p>
                  </div>
                  {r.batal_at ? (
                    <Badge tone="danger">Dibatalkan</Badge>
                  ) : (
                    bolehTerapkan && (
                      <Button size="xs" variant="danger-ghost" icon={<Undo2 />} onClick={() => batal(r.id, r.nama)}>
                        Batalkan
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          )
        )}
      </div>
    </Card>
  );
}
