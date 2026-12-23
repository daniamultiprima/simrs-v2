"use client";

/**
 * LOG INTEGRASI — setiap panggilan ke BPJS / SATUSEHAT / E-Klaim / dsb.
 * Dipakai untuk menelusuri masalah bridging & sebagai bukti ke penyedia.
 */
import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { tanggalJam } from "@/lib/format";
import { Card, DescList } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { useIntegrasi, useIntegrasiLog, type IntegrasiLog } from "./api";

const sukses = (l: IntegrasiLog) => (l.status_http == null || l.status_http < 400) && ["200", "OK", "1", null].includes(l.kode_respon);

/** Tampilkan JSON rapi bila bisa di-parse, selain itu teks apa adanya. */
function Pretty({ text }: { text: string | null }) {
  if (!text) return <p className="text-sm text-subtle">—</p>;
  let out = text;
  try {
    out = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    /* bukan JSON */
  }
  return <pre className="scrollbar-thin max-h-80 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-xs leading-relaxed">{out}</pre>;
}

export function LogTab() {
  const [s, setS] = useUrlState({ tab: "log", kode: "", gagal: "", tanggal: "", page: "1" });
  const { data: integrasi } = useIntegrasi();
  const { data, isLoading, error, refetch } = useIntegrasiLog({ kode: s.kode || undefined, gagal: s.gagal || undefined, tanggal: s.tanggal || undefined, page: Number(s.page) });
  const [detail, setDetail] = useState<IntegrasiLog | null>(null);

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select value={s.kode} onChange={(e) => setS({ kode: e.target.value, page: "1" })} className="w-64" placeholder="Semua integrasi" options={(integrasi ?? []).map((i) => ({ value: i.kode, label: i.nama }))} />
        <Input type="date" value={s.tanggal} onChange={(e) => setS({ tanggal: e.target.value, page: "1" })} className="w-44" />
        <Checkbox checked={s.gagal === "true"} onChange={(e) => setS({ gagal: e.target.checked ? "true" : "", page: "1" })} label="Hanya yang gagal" />
      </div>
      <DataTable<IntegrasiLog>
        rows={data?.data}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        onRowClick={setDetail}
        empty={<p className="py-10 text-center text-sm text-muted">Belum ada log untuk filter ini.</p>}
        columns={[
          { key: "waktu", header: "Waktu", className: "whitespace-nowrap", cell: (r) => tanggalJam(r.created_at) },
          { key: "kode", header: "Integrasi", cell: (r) => <Badge tone="primary">{r.kode}</Badge> },
          {
            key: "endpoint",
            header: "Endpoint",
            cell: (r) => (
              <span className="flex items-center gap-1.5 font-mono text-xs">
                {r.arah === "MASUK" ? <ArrowDownLeft className="size-3.5 text-info" /> : <ArrowUpRight className="size-3.5 text-muted" />}
                <b>{r.method}</b> <span className="line-clamp-1 max-w-80">{r.endpoint}</span>
              </span>
            ),
          },
          { key: "status", header: "Hasil", cell: (r) => (sukses(r) ? <Badge tone="success">{r.kode_respon ?? r.status_http ?? "OK"}</Badge> : <Badge tone="danger">{r.kode_respon ?? r.status_http}</Badge>) },
          { key: "pesan", header: "Pesan", hideOnMobile: true, cell: (r) => <span className="line-clamp-1 max-w-72 text-muted">{r.pesan ?? "-"}</span> },
          { key: "durasi", header: "Durasi", align: "right", className: "tabular", cell: (r) => (r.durasi_ms != null ? `${r.durasi_ms} ms` : "-") },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />

      <Drawer open={Boolean(detail)} onOpenChange={(o) => !o && setDetail(null)} title={`Log #${detail?.id ?? ""}`} description={detail ? `${detail.kode} · ${tanggalJam(detail.created_at)}` : undefined}>
        {detail && (
          <div className="space-y-5">
            <DescList
              items={[
                { label: "Arah", value: detail.arah === "MASUK" ? "Masuk (dipanggil pihak luar)" : "Keluar (RS memanggil)" },
                { label: "Endpoint", value: <span className="font-mono text-xs">{`${detail.method ?? ""} ${detail.endpoint ?? ""}`}</span> },
                { label: "Status HTTP", value: detail.status_http ?? "-" },
                { label: "Kode respon", value: detail.kode_respon ?? "-" },
                { label: "Durasi", value: detail.durasi_ms != null ? `${detail.durasi_ms} ms` : "-" },
                { label: "Pengguna", value: detail.pengguna_nama ?? "Sistem" },
                { label: "Pesan", value: detail.pesan ?? "-" },
              ]}
            />
            <div>
              <p className="mb-1.5 text-sm font-bold">Request</p>
              <Pretty text={detail.request} />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-bold">Response</p>
              <Pretty text={detail.response} />
            </div>
          </div>
        )}
      </Drawer>
    </Card>
  );
}
