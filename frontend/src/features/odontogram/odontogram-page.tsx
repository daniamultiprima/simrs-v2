"use client";

/**
 * Halaman ODONTOGRAM — riwayat odontogram per pasien (snapshot tiap kunjungan,
 * terbaru di atas) dengan bagan baca-saja & cetak. Pengisian dilakukan di ruang
 * kerja RME kunjungan (tab "Gigi").
 */
import Link from "next/link";
import { History, Printer, Smile, SquareArrowOutUpRight } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggalJam } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import { usePemeriksaan, useRiwayatOdonto } from "./api";
import { LegendaOdonto, OdontogramChart } from "./odontogram-chart";

export function OdontogramPage() {
  const [s, setS] = useUrlState({ pasien: "", id: "" });
  const pasienId = s.pasien ? Number(s.pasien) : null;
  const riwayat = useRiwayatOdonto(pasienId);
  const pilihId = s.id ? Number(s.id) : (riwayat.data?.[0]?.id ?? null);
  const detail = usePemeriksaan(pilihId);

  return (
    <div className="space-y-5">
      <PageHeader title="Odontogram" description="Riwayat odontogram pasien per kunjungan. Pengisian dari ruang kerja RME (tab Gigi)." />
      <Card>
        <Field label="Pasien" className="max-w-md">
          <Combobox<number> endpoint="/pasien/options" minChars={2} value={pasienId} onChange={(v) => setS({ pasien: v ? String(v) : "", id: "" })} placeholder="Cari nama / No. RM" />
        </Field>
      </Card>

      {!pasienId ? (
        <Card>
          <EmptyState icon={<Smile />} title="Pilih pasien" description="Riwayat odontogram pasien akan tampil di sini." />
        </Card>
      ) : riwayat.isLoading ? (
        <Spinner />
      ) : riwayat.error ? (
        <ErrorState message={errorMessage(riwayat.error)} onRetry={riwayat.refetch} />
      ) : !riwayat.data?.length ? (
        <Card>
          <EmptyState icon={<History />} title="Belum ada odontogram" description="Odontogram diisi dari tab Gigi pada kunjungan poli gigi." />
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          <Card padded={false}>
            <ul className="divide-y divide-border">
              {riwayat.data.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setS({ id: String(r.id) })} className={cn("w-full px-4 py-3 text-left hover:bg-surface-2", pilihId === r.id && "bg-primary-soft/60")}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{tanggalJam(r.tanggal)}</span>
                      <Badge tone={r.status === "FINAL" ? "success" : "neutral"}>{r.status === "FINAL" ? "Final" : "Draf"}</Badge>
                    </span>
                    <span className="block text-xs text-muted">
                      {r.no_registrasi} · {r.unit_nama}
                    </span>
                    <span className="block text-xs text-subtle">
                      DMF-T {r.d_tetap + r.m_tetap + r.f_tetap} · def-t {r.d_sulung + r.e_sulung + r.f_sulung} · {r.jumlah_tindakan} tindakan
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            {detail.isLoading || !detail.data ? (
              <Spinner />
            ) : (
              <>
                <CardHeader
                  title={`Odontogram ${tanggalJam(detail.data.tanggal)}`}
                  description={`${detail.data.no_registrasi}${detail.data.dokter_nama ? ` · ${detail.data.dokter_nama}` : ""}`}
                  actions={
                    <div className="flex gap-2">
                      <Link href={`/kunjungan/${detail.data.kunjungan_id}?tab=gigi`}>
                        <Button size="sm" variant="outline" icon={<SquareArrowOutUpRight />}>
                          Buka kunjungan
                        </Button>
                      </Link>
                      <Button size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/odontogram/${detail.data!.id}`, "_blank", "noopener")}>
                        Cetak
                      </Button>
                    </div>
                  }
                />
                <div className="overflow-x-auto rounded-xl border border-border bg-white p-2 text-slate-800">
                  <OdontogramChart data={detail.data.gigi} readOnly className="min-w-[640px]" />
                </div>
                <div className="mt-3">
                  <LegendaOdonto />
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
