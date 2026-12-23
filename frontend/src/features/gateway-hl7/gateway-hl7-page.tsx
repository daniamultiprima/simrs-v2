"use client";

/**
 * GATEWAY HL7 v2 / ASTM — log pesan order (ORM^O01) ke LIS & broker Modality Worklist/RIS
 * dan hasil masuk (ORU^R01, ASTM E1394) dari alat. Payload yang tampil SUDAH TERSAMAR
 * (nama, tanggal lahir, alamat, telepon, NIK); No. RM tetap untuk penelusuran.
 * Host/port diatur Super Admin di Konsol Sistem → Integrasi → "Gateway HL7 v2 / ASTM".
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowDownLeft, ArrowUpRight, RefreshCw, Send } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Drawer } from "@/components/ui/modal";
import { STATUS_PESAN, useDetailPesan, useKirimUlang, usePesanHl7, useStatusGateway, type PesanHl7 } from "./api";

const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));
const opsi = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

function StatusBar() {
  const { data, error } = useStatusGateway();
  const { can } = useAuth();
  if (error) return <Alert tone="danger">{errorMessage(error)}</Alert>;
  if (!data) return null;
  const p = data.pendengar;
  const n = (arah: string, status: string) => data.ringkas_24_jam.filter((r) => r.arah === arah && r.status === status).reduce((s, r) => s + r.n, 0);
  return (
    <div className="space-y-4">
      {!data.aktif && (
        <Alert tone="warning" title="Gateway HL7 belum aktif">
          Order lab/radiologi belum dikirim ke LIS/RIS dan hasil alat belum diterima lewat HL7/ASTM.{" "}
          {can("sistem.integrasi") && (
            <Link href="/sistem?tab=integrasi" className="font-semibold underline">
              Buka Konsol Sistem → Integrasi
            </Link>
          )}
        </Alert>
      )}
      {data.aktif && p.diminta && !p.berjalan && <Alert tone="danger" title="Pendengar hasil tidak berjalan">{p.galat ?? "Menunggu supervisor (± 1 menit)."}</Alert>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Order terkirim (24 jam)" value={angka(n("KELUAR", "TERKIRIM"))} hint={`LIS ${data.lis.terisi ? `:${data.lis.port}` : "belum diatur"} · RIS/MWL ${data.ris.terisi ? `:${data.ris.port}` : "belum diatur"}`} />
        <StatCard label="Ditolak / gagal (24 jam)" value={angka(n("KELUAR", "DITOLAK") + n("KELUAR", "GAGAL"))} tone={n("KELUAR", "DITOLAK") + n("KELUAR", "GAGAL") ? "danger" : undefined} />
        <StatCard label="Hasil diterima (24 jam)" value={angka(n("MASUK", "DITERIMA"))} hint={`HL7 v${data.versi}`} />
        <StatCard
          label="Pendengar hasil"
          value={p.berjalan ? "Aktif" : "Nonaktif"}
          hint={p.berjalan ? `MLLP :${p.port_mllp}${p.port_astm ? ` · ASTM :${p.port_astm}` : ""}` : p.diminta ? "Diminta, belum berjalan" : "Tidak diaktifkan"}
          tone={p.berjalan ? "success" : undefined}
        />
      </div>
    </div>
  );
}

function DetailPesan({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { data, isLoading, error } = useDetailPesan(id);
  const { can } = useAuth();
  const ulang = useKirimUlang();
  const bisaUlang = data?.arah === "KELUAR" && ["PENDING", "GAGAL", "DITOLAK", "TERKIRIM"].includes(data.status) && can("hl7.kelola", "sistem.integrasi");
  return (
    <Drawer
      open={id !== null}
      onOpenChange={(o) => !o && onClose()}
      title={data ? `${data.tipe}${data.kontrol ? ` ${data.kontrol}` : ""} — ${data.no_order ?? data.control_id ?? `#${data.id}`}` : "Detail pesan"}
      description="Payload ditampilkan tersamar (identitas pasien disembunyikan)."
      footer={
        bisaUlang && data ? (
          <Button
            icon={<Send className="size-4" />}
            onClick={() =>
              ulang.mutateAsync(data.id).then(
                (r) => toast.success(`Dikirim ulang: ${STATUS_PESAN[r.status]?.label ?? r.status}`),
                (e) => toastGagal(e, { judul: "Kirim ulang gagal" }),
              )
            }
          >
            Kirim ulang
          </Button>
        ) : undefined
      }
    >
      {isLoading && <Spinner />}
      {error && <ErrorState message={errorMessage(error)} />}
      {data && (
        <div className="space-y-4">
          <DescList
            items={[
              { label: "Arah", value: data.arah === "KELUAR" ? `Keluar ke ${data.tujuan ?? "-"}` : `Masuk${data.tujuan ? ` (${data.tujuan})` : ""}` },
              { label: "Status", value: <Badge tone={STATUS_PESAN[data.status]?.tone ?? "neutral"}>{STATUS_PESAN[data.status]?.label ?? data.status}</Badge> },
              { label: "Protokol / tipe", value: `${data.protokol} · ${data.tipe}` },
              { label: "Control ID (MSH-10)", value: data.control_id ?? "-" },
              { label: "ACK", value: data.ack_code ? `${data.ack_code}${data.ack_pesan ? ` — ${data.ack_pesan}` : ""}` : "-" },
              { label: "Percobaan", value: angka(data.attempts) },
              { label: "Pengirim / remote", value: [data.pengirim, data.remote].filter(Boolean).join(" · ") || "-" },
              { label: "Hasil tersimpan", value: data.jumlah_hasil != null ? angka(data.jumlah_hasil) : "-" },
              { label: "Dibuat", value: tanggalJam(data.created_at) },
              { label: "Terkirim", value: tanggalJam(data.terkirim_at) },
            ]}
          />
          {data.error && (
            <Alert tone="danger" title="Keterangan galat">
              {data.error}
            </Alert>
          )}
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-subtle">Payload (tersamar)</p>
            <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-surface-2 p-3 font-mono text-xs leading-relaxed">
              {(data.payload ?? "-").replace(/\r/g, "\n")}
            </pre>
          </div>
        </div>
      )}
    </Drawer>
  );
}

export function GatewayHl7Page() {
  const [f, set] = useUrlState({ arah: "", status: "", tujuan: "", protokol: "", jenis_pesan: "", q: "", dari: hariLalu(6), sampai: toInputDate(), page: "1" });
  const { data, isLoading, error, refetch, isFetching } = usePesanHl7(f);
  const [pilih, setPilih] = useState<number | null>(null);

  const columns: Column<PesanHl7>[] = [
    { key: "waktu", header: "Waktu", cell: (r) => <span className="whitespace-nowrap">{tanggalJam(r.created_at)}</span> },
    {
      key: "arah",
      header: "Arah",
      cell: (r) =>
        r.arah === "KELUAR" ? (
          <span className="inline-flex items-center gap-1 text-primary-700 dark:text-primary-300">
            <ArrowUpRight className="size-4" /> {r.tujuan ?? "-"}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-success">
            <ArrowDownLeft className="size-4" /> {r.protokol}
          </span>
        ),
    },
    { key: "tipe", header: "Tipe", cell: (r) => <span className="font-mono text-xs">{r.tipe}{r.kontrol ? ` ${r.kontrol}` : ""}</span> },
    // ADT (N2-37) tidak terkait order → tampilkan kunjungan/pasien subjeknya.
    { key: "no_order", header: "No. Order / subjek", cell: (r) => r.no_order ?? (r.kunjungan_id ? `Kunjungan #${r.kunjungan_id}` : r.pasien_id ? `Pasien #${r.pasien_id}` : "-") },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_PESAN[r.status]?.tone ?? "neutral"}>{STATUS_PESAN[r.status]?.label ?? r.status}</Badge> },
    { key: "ack", header: "ACK", hideOnMobile: true, cell: (r) => r.ack_code ?? "-" },
    { key: "ket", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="line-clamp-2 text-xs text-muted">{r.error ?? r.ack_pesan ?? (r.jumlah_hasil != null ? `${r.jumlah_hasil} hasil` : "")}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Gateway HL7 / ASTM"
        description="Order lab & radiologi ke LIS / Modality Worklist (ORM^O01, ACSN di OBR-18) dan hasil alat (ORU^R01, ASTM). Hasil masuk tetap wajib divalidasi."
        actions={
          <Button variant="outline" size="sm" icon={<RefreshCw className="size-4" />} loading={isFetching} onClick={() => refetch()}>
            Muat ulang
          </Button>
        }
      />
      <div className="space-y-5">
        <StatusBar />
        <Card>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="Dari">
              <Input type="date" value={f.dari} max={f.sampai} onChange={(e) => set({ dari: e.target.value, page: "1" })} />
            </Field>
            <Field label="Sampai">
              <Input type="date" value={f.sampai} min={f.dari} onChange={(e) => set({ sampai: e.target.value, page: "1" })} />
            </Field>
            <Field label="Arah">
              <Select value={f.arah} placeholder="Semua" options={opsi({ KELUAR: "Keluar (order)", MASUK: "Masuk (hasil)" })} onChange={(e) => set({ arah: e.target.value, page: "1" })} />
            </Field>
            <Field label="Tujuan">
              <Select value={f.tujuan} placeholder="Semua" options={opsi({ LIS: "LIS (lab)", RIS: "RIS / MWL" })} onChange={(e) => set({ tujuan: e.target.value, page: "1" })} />
            </Field>
            <Field label="Status">
              <Select value={f.status} placeholder="Semua" options={Object.entries(STATUS_PESAN).map(([value, s]) => ({ value, label: s.label }))} onChange={(e) => set({ status: e.target.value, page: "1" })} />
            </Field>
            <Field label="Jenis pesan">
              <Select value={f.jenis_pesan} placeholder="Semua" options={opsi({ ORM: "ORM (order)", ORU: "ORU (hasil)", ADT: "ADT (pasien/kunjungan)" })} onChange={(e) => set({ jenis_pesan: e.target.value, page: "1" })} />
            </Field>
            <Field label="Protokol">
              <Select value={f.protokol} placeholder="Semua" options={opsi({ HL7: "HL7 v2", ASTM: "ASTM" })} onChange={(e) => set({ protokol: e.target.value, page: "1" })} />
            </Field>
            <SearchInput value={f.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. order / control id…" className="min-w-56 flex-1" />
          </div>
          {error ? (
            <ErrorState message={errorMessage(error)} onRetry={refetch} />
          ) : (
            <>
              <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} onRowClick={(r) => setPilih(r.id)} empty="Belum ada pesan HL7/ASTM pada periode ini" />
              <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="mt-3" />
            </>
          )}
        </Card>
      </div>
      <DetailPesan id={pilih} onClose={() => setPilih(null)} />
    </>
  );
}
