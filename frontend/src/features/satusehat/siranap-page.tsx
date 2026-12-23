"use client";

/**
 * SIRANAP — ketersediaan tempat tidur yang dilaporkan ke Kemenkes.
 * Data dihitung langsung dari bed board (otomatis terkirim saat status bed berubah).
 * Petugas cukup memetakan setiap ruang × kelas ke kode tipe tempat tidur SIRANAP.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { BedDouble, RefreshCw, Save } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable } from "@/components/ui/data-table";
import type { Option } from "@/lib/types";
import { useKetersediaan, useSsMutation, type KetersediaanRow } from "./api";

type Draft = { id_tt: string; ruang: string };

export function SiranapPage() {
  const { can } = useAuth();
  const kelola = can("satusehat.mapping", "rawat_inap.kelola_bed");
  const { data, isLoading, error, refetch } = useKetersediaan();
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const referensi = useQuery({
    queryKey: ["siranap", "referensi"],
    queryFn: () => api.get<Option<string>[]>("/siranap/referensi"),
    enabled: Boolean(data?.aktif && kelola),
    retry: false,
    staleTime: 60 * 60_000,
  });
  const simpan = useSsMutation((b: Record<string, unknown>) => api.put("/siranap/mapping", b));
  const sinkron = useSsMutation(() => api.post<{ dikirim: number; dilewati: number; galat?: string[]; pesan?: string }>("/siranap/sinkron", {}));

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const tot = data.rows.reduce((a, r) => ({ jumlah: a.jumlah + r.jumlah, terpakai: a.terpakai + r.terpakai, kosong: a.kosong + r.kosong }), { jumlah: 0, terpakai: 0, kosong: 0 });
  const k = (r: KetersediaanRow) => `${r.unit_id}-${r.kelas_id}`;
  // Nilai form = perubahan yang diketik pengguna, atau nilai tersimpan di server.
  const val = (r: KetersediaanRow): Draft => ({
    id_tt: draft[k(r)]?.id_tt ?? r.id_tt ?? "",
    ruang: draft[k(r)]?.ruang ?? r.ruang ?? `${r.unit_nama} ${r.kelas_nama}`,
  });
  const edit = (r: KetersediaanRow, patch: Partial<Draft>) => setDraft((d) => ({ ...d, [k(r)]: { ...val(r), ...patch } }));

  return (
    <>
      <PageHeader
        title="SIRANAP — Ketersediaan Tempat Tidur"
        description="Dilaporkan otomatis ke Kemenkes setiap kali status tempat tidur berubah."
        actions={
          kelola && (
            <Button
              icon={<RefreshCw />}
              loading={sinkron.isPending}
              onClick={async () => {
                try {
                  const r = await sinkron.mutateAsync(undefined);
                  const ringkas = `${r.dikirim} ruang terkirim, ${r.dilewati} belum dipetakan`;
                  if (r.pesan) toast.warning(r.pesan);
                  // Sebagian ruang gagal → jangan tampil sebagai sukses.
                  else if (r.galat?.length) toast.warning(`${ringkas}, ${r.galat.length} gagal — ${r.galat[0]}`);
                  else toast.success(ringkas);
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Kirim sekarang
            </Button>
          )
        }
      />
      {!data.aktif && (
        <Alert tone="warning" className="mb-5" title="Integrasi SIRANAP belum aktif">
          Super Admin mengisi URL, Kode RS & password di Konsol Sistem → Integrasi. Pemetaan tetap bisa disiapkan sekarang.
        </Alert>
      )}
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard label="Total tempat tidur" value={angka(tot.jumlah)} icon={<BedDouble />} />
        <StatCard label="Terisi" value={angka(tot.terpakai)} tone="warning" />
        <StatCard label="Kosong" value={angka(tot.kosong)} tone="success" />
      </div>
      <Card padded={false}>
        <DataTable
          rows={data.rows}
          rowKey={k}
          columns={[
            { key: "ruang", header: "Ruang / kelas", cell: (r) => (<div><p className="font-semibold">{r.unit_nama}</p><p className="text-xs text-muted">{r.kelas_nama} · {r.jumlah_ruang} kamar</p></div>) },
            { key: "jumlah", header: "TT", align: "right", cell: (r) => angka(r.jumlah) },
            { key: "terpakai", header: "Terisi (L/P)", align: "right", cell: (r) => `${r.terpakai} (${r.terpakai_l}/${r.terpakai_p})` },
            { key: "kosong", header: "Kosong", align: "right", cell: (r) => angka(r.kosong) },
            { key: "prepare", header: "Disiapkan", align: "right", cell: (r) => angka(r.prepare) },
            {
              key: "map",
              header: "Kode tipe TT SIRANAP",
              cell: (r) =>
                kelola ? (
                  referensi.data?.length ? (
                    <Select value={val(r).id_tt} onChange={(e) => edit(r, { id_tt: e.target.value })} className="h-8 w-44 text-xs" placeholder="— Pilih —" options={referensi.data} />
                  ) : (
                    <Input value={val(r).id_tt} onChange={(e) => edit(r, { id_tt: e.target.value })} placeholder="kode TT" className="h-8 w-24 text-xs" />
                  )
                ) : (
                  r.id_tt ?? "-"
                ),
            },
            {
              key: "ruangSiranap",
              header: "Nama ruang dilaporkan",
              cell: (r) =>
                kelola ? <Input value={val(r).ruang} onChange={(e) => edit(r, { ruang: e.target.value })} className="h-8 w-48 text-xs" /> : (r.ruang ?? "-"),
            },
            {
              key: "status",
              header: "Terakhir kirim",
              cell: (r) => {
                // last_status "OK" atau "GAGAL: <pesan>" — kegagalan pertama (belum pernah terkirim) juga ditampilkan.
                const gagal = Boolean(r.last_status && r.last_status !== "OK");
                return r.last_sent_at || gagal ? (
                  <span className="text-xs" title={gagal ? (r.last_status ?? undefined) : undefined}>
                    {r.last_sent_at ? `${tanggalJam(r.last_sent_at)} ` : ""}
                    <Badge tone={gagal ? "danger" : "success"}>{gagal ? "Gagal" : "OK"}</Badge>
                    {gagal && <span className="mt-0.5 block max-w-56 truncate text-[11px] text-danger">{r.last_status?.replace(/^GAGAL:\s*/, "")}</span>}
                  </span>
                ) : r.mapping_id ? (
                  <Badge>Belum terkirim</Badge>
                ) : (
                  <Badge tone="warning">Belum dipetakan</Badge>
                );
              },
            },
            {
              key: "aksi",
              header: "",
              cell: (r) =>
                kelola && (
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="Simpan pemetaan"
                    disabled={!val(r).id_tt.trim() || !val(r).ruang.trim() || simpan.isPending}
                    loading={simpan.isPending && simpan.variables?.unit_id === r.unit_id && simpan.variables?.kelas_id === r.kelas_id}
                    onClick={async () => {
                      try {
                        const v = val(r);
                        await simpan.mutateAsync({ unit_id: r.unit_id, kelas_id: r.kelas_id, id_tt: v.id_tt.trim(), ruang: v.ruang.trim() });
                        setDraft((d) => {
                          const next = { ...d };
                          delete next[k(r)];
                          return next;
                        });
                        toast.success("Pemetaan disimpan");
                      } catch (e) {
                        toastGagal(e);
                      }
                    }}
                  >
                    <Save />
                  </Button>
                ),
            },
          ]}
        />
      </Card>
    </>
  );
}
