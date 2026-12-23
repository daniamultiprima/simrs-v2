"use client";

/**
 * AUDIT LOG — jejak siapa melakukan apa & kapan (wajib untuk RME, PMK 24/2022).
 * Filter: rentang tanggal (maks. 92 hari), aksi, entitas, ID data, pengguna.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { api, errorMessage } from "@/lib/api";
import { tanggalJam, toInputDate } from "@/lib/format";
import { PageHeader, Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Badge, type Tone } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import type { ApiMeta } from "@/lib/api";

type Log = {
  id: number;
  pengguna_id: number | null;
  pengguna_nama: string | null;
  pengguna_username: string | null;
  aksi: string;
  entitas: string;
  entitas_id: string | null;
  data: unknown;
  ip: string | null;
  created_at: string;
};

const AKSI_TONE: Record<string, Tone> = { CREATE: "success", UPDATE: "info", DELETE: "danger", LOGIN: "primary", LOGIN_GAGAL: "warning", PRINT: "neutral" };
const AKSI = ["CREATE", "UPDATE", "DELETE", "LOGIN", "LOGIN_GAGAL", "PRINT"];

/** Tampilkan data perubahan sebagai daftar kunci → nilai (lebih mudah dibaca daripada JSON mentah). */
function DataView({ data }: { data: unknown }) {
  if (data === null || data === undefined) return <p className="text-sm text-muted">Tidak ada detail data.</p>;
  if (typeof data !== "object") return <pre className="text-xs">{String(data)}</pre>;
  const entries = Object.entries(data as Record<string, unknown>);
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <table className="w-full text-sm">
        <tbody>
          {entries.map(([k, v]) => (
            <tr key={k} className="border-b border-border align-top last:border-0">
              <td className="w-1/3 bg-surface-2 px-3 py-2 font-mono text-xs text-muted">{k}</td>
              <td className="px-3 py-2">
                {v === null ? (
                  <span className="text-subtle">null</span>
                ) : typeof v === "object" ? (
                  <pre className="scrollbar-thin max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(v, null, 2)}</pre>
                ) : (
                  <span className={v === "***" ? "text-subtle" : "break-words"}>{String(v)}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditPage() {
  // Default rentang 7 hari terakhir, dihitung sekali saat halaman dibuka.
  const [{ today, weekAgo }] = useState(() => ({ today: toInputDate(), weekAgo: toInputDate(new Date(Date.now() - 6 * 86_400_000)) }));
  const [state, setState] = useUrlState({ dari: weekAgo, sampai: today, aksi: "", entitas: "", entitas_id: "", pengguna: "", page: "1" });
  const [selected, setSelected] = useState<Log | null>(null);

  const { data: entitasList } = useQuery({ queryKey: ["audit", "entitas"], queryFn: () => api.get<string[]>("/audit/entitas"), staleTime: 5 * 60_000 });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["audit", state],
    queryFn: ({ signal }) =>
      api.list<Log>(
        "/audit",
        { dari: state.dari, sampai: state.sampai, aksi: state.aksi || undefined, entitas: state.entitas || undefined, entitas_id: state.entitas_id || undefined, pengguna_id: state.pengguna || undefined, page: Number(state.page), limit: 30 },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Jejak Audit"
        description="Seluruh aksi penting tercatat otomatis: tambah, ubah, hapus, login, cetak, ekspor, impor. Data sensitif (password/token) disensor."
        actions={<ExportMenu dataset="audit" params={{ dari: state.dari, sampai: state.sampai, aksi: state.aksi, entitas: state.entitas, pengguna_id: state.pengguna }} size="md" />}
      />
      <Card padded={false}>
        <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-3 xl:grid-cols-6">
          <Field label="Dari">
            <Input type="date" value={state.dari} max={state.sampai} onChange={(e) => e.target.value && setState({ dari: e.target.value > state.sampai ? state.sampai : e.target.value, page: "1" })} />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={state.sampai} min={state.dari} max={today} onChange={(e) => e.target.value && setState({ sampai: e.target.value > today ? today : e.target.value, ...(e.target.value < state.dari ? { dari: e.target.value } : {}), page: "1" })} />
          </Field>
          <Field label="Aksi">
            <Select value={state.aksi} onChange={(e) => setState({ aksi: e.target.value, page: "1" })} placeholder="Semua aksi" options={AKSI.map((a) => ({ value: a, label: a.replace("_", " ") }))} />
          </Field>
          <Field label="Entitas">
            <Select value={state.entitas} onChange={(e) => setState({ entitas: e.target.value, page: "1" })} placeholder="Semua entitas" options={(entitasList ?? []).map((e) => ({ value: e, label: e }))} />
          </Field>
          <Field label="ID data">
            <Input value={state.entitas_id} onChange={(e) => setState({ entitas_id: e.target.value.trim(), page: "1" })} placeholder="mis. 125" />
          </Field>
          <Field label="Pengguna">
            <Combobox endpoint="/audit/pengguna/options" value={state.pengguna ? Number(state.pengguna) : null} onChange={(v) => setState({ pengguna: v ? String(v) : "", page: "1" })} placeholder="Semua pengguna" />
          </Field>
        </div>
        <DataTable<Log>
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={setSelected}
          columns={[
            { key: "waktu", header: "Waktu", className: "whitespace-nowrap tabular", cell: (r) => tanggalJam(r.created_at) },
            { key: "aksi", header: "Aksi", cell: (r) => <Badge tone={AKSI_TONE[r.aksi] ?? "neutral"}>{r.aksi.replace("_", " ")}</Badge> },
            { key: "entitas", header: "Data", cell: (r) => (<span><b>{r.entitas}</b>{r.entitas_id ? <span className="text-muted"> #{r.entitas_id}</span> : null}</span>) },
            { key: "user", header: "Pengguna", cell: (r) => (r.pengguna_nama ? <span>{r.pengguna_nama} <span className="text-xs text-subtle">@{r.pengguna_username}</span></span> : <span className="text-subtle">—</span>) },
            { key: "ip", header: "IP", hideOnMobile: true, className: "font-mono text-xs text-muted", cell: (r) => r.ip ?? "-" },
            { key: "_", header: "", className: "w-8", cell: () => <ChevronRight className="size-4 text-subtle" /> },
          ]}
        />
        <Pagination meta={data?.meta as ApiMeta | undefined} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      <Drawer open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)} title="Detail Audit" description={selected ? `${selected.aksi} · ${selected.entitas}${selected.entitas_id ? ` #${selected.entitas_id}` : ""}` : undefined}>
        {selected && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs text-subtle">Waktu</p>
                <p className="font-semibold">{tanggalJam(selected.created_at)}</p>
              </div>
              <div>
                <p className="text-xs text-subtle">Pengguna</p>
                <p className="font-semibold">{selected.pengguna_nama ?? "—"}</p>
              </div>
              <div>
                <p className="text-xs text-subtle">Alamat IP</p>
                <p className="font-mono">{selected.ip ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs text-subtle">ID log</p>
                <p className="font-mono">{selected.id}</p>
              </div>
            </div>
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-sm font-bold">
                <ShieldCheck className="size-4" /> Data yang dicatat
              </p>
              <DataView data={selected.data} />
            </div>
            {selected.entitas_id && (
              <Button size="sm" variant="outline" onClick={() => { setState({ entitas: selected.entitas, entitas_id: selected.entitas_id ?? "", aksi: "", page: "1" }); setSelected(null); }}>
                Lihat semua riwayat data ini
              </Button>
            )}
          </div>
        )}
      </Drawer>
    </>
  );
}
