"use client";

/**
 * ANJUNGAN SEP MANDIRI (N2-29) — halaman petugas:
 *   Perangkat : daftarkan anjungan, token perangkat (tampil SEKALI), aktif/nonaktif, layanan SEP mandiri.
 *   Transaksi : jejak SEP mandiri per hari (berhasil / gagal + alasan) untuk tindak lanjut di loket.
 * Pemasangan token di perangkat: buka http://<server>/kiosk?pasang-apm=1 di anjungan lalu tempel token.
 */
import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { KeyRound, Plus, RefreshCw } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch } from "@/components/ui/input";
import { TanggalInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { Badge, type Tone } from "@/components/ui/badge";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";

type Perangkat = { id: number; kode: string; nama: string; lokasi: string | null; token_awal: string; fitur_sep: boolean; aktif: boolean; terakhir_aktif_at: string | null; terakhir_ip: string | null; sep_hari_ini: number };
type Sesi = {
  id: number;
  created_at: string;
  jenis_referensi: "RUJUKAN" | "KONTROL" | "KARTU";
  nomor_referensi: string;
  no_kartu: string | null;
  status: "DICEK" | "BIOMETRIK_OK" | "SELESAI" | "GAGAL";
  status_biometrik: string | null;
  no_sep: string | null;
  pesan: string | null;
  perangkat_kode: string;
  unit_nama: string | null;
  no_registrasi: string | null;
  antrean_kode: string | null;
};
const STATUS_SESI: Record<Sesi["status"], { label: string; tone: Tone }> = {
  DICEK: { label: "Dicek (tidak dilanjutkan)", tone: "neutral" },
  BIOMETRIK_OK: { label: "Biometrik OK (tidak dilanjutkan)", tone: "info" },
  SELESAI: { label: "SEP terbit", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
};
const LABEL_REF = { RUJUKAN: "Rujukan", KONTROL: "Surat kontrol", KARTU: "Kartu JKN" };

function TokenModal({ token, onClose }: { token: string | null; onClose: () => void }) {
  return (
    <Modal open={Boolean(token)} onOpenChange={(o) => !o && onClose()} title="Token perangkat" footer={<Button onClick={onClose}>Sudah disalin</Button>}>
      <Alert tone="warning" title="Tampil sekali">Salin token ini dan pasang di anjungan (buka /kiosk?pasang-apm=1). Token tidak dapat ditampilkan lagi; ganti token bila hilang.</Alert>
      <div className="mt-3 flex gap-2">
        <Input readOnly value={token ?? ""} className="font-mono" onFocus={(e) => e.currentTarget.select()} aria-label="Token perangkat" />
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(token ?? "");
              toast.success("Token disalin");
            } catch {
              toast.error("Salin manual: pilih teks token");
            }
          }}
        >
          Salin
        </Button>
      </div>
    </Modal>
  );
}

function TabPerangkat() {
  const { can } = useAuth();
  const kelola = can("apm.kelola");
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["apm", "perangkat"], queryFn: () => api.get<Perangkat[]>("/apm/perangkat") });
  const aksi = useMutation({
    mutationFn: ({ method, path, body }: { method: "post" | "patch"; path: string; body?: unknown }) => (method === "post" ? api.post<{ id: number; token?: string }>(path, body) : api.patch<Perangkat>(path, body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["apm"] }),
  });
  const [baru, setBaru] = useState(false);
  const [f, setF] = useState({ kode: "", nama: "", lokasi: "", fitur_sep: true });
  const [err, setErr] = useState<Record<string, string>>({});
  const [token, setToken] = useState<string | null>(null);

  const simpan = async () => {
    try {
      const r = (await aksi.mutateAsync({ method: "post", path: "/apm/perangkat", body: f })) as { id: number; token: string };
      setBaru(false);
      setF({ kode: "", nama: "", lokasi: "", fitur_sep: true });
      setErr({});
      setToken(r.token);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const ubah = async (p: Perangkat, body: Partial<Perangkat>, pesan: string) => {
    try {
      await aksi.mutateAsync({ method: "patch", path: `/apm/perangkat/${p.id}`, body });
      toast.success(pesan);
    } catch (e) {
      toastGagal(e);
    }
  };
  const gantiToken = async (p: Perangkat) => {
    if (!(await confirm({ title: `Ganti token ${p.nama}?`, description: "Token lama langsung tidak berlaku — anjungan harus dipasang ulang dengan token baru.", confirmText: "Ganti token", tone: "danger" }))) return;
    try {
      const r = (await aksi.mutateAsync({ method: "post", path: `/apm/perangkat/${p.id}/token` })) as { token: string };
      setToken(r.token);
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<Perangkat>[] = [
    { key: "kode", header: "Perangkat", cell: (p) => (<div><p className="font-semibold">{p.nama}</p><p className="text-xs text-muted">{p.kode}{p.lokasi ? ` · ${p.lokasi}` : ""}</p></div>) },
    { key: "token", header: "Token", hideOnMobile: true, cell: (p) => <span className="font-mono text-xs">{p.token_awal}…</span> },
    { key: "aktif_at", header: "Terakhir aktif", hideOnMobile: true, cell: (p) => <span className="text-sm">{p.terakhir_aktif_at ? tanggalJam(p.terakhir_aktif_at) : "Belum pernah"}</span> },
    { key: "sep", header: "SEP hari ini", align: "right", cell: (p) => p.sep_hari_ini },
    {
      key: "fitur",
      header: "SEP mandiri",
      cell: (p) => (kelola ? <Switch checked={p.fitur_sep} onChange={(v) => ubah(p, { fitur_sep: v }, v ? "SEP mandiri diaktifkan" : "SEP mandiri dinonaktifkan")} /> : <Badge tone={p.fitur_sep ? "success" : "neutral"}>{p.fitur_sep ? "Aktif" : "Nonaktif"}</Badge>),
    },
    {
      key: "aktif",
      header: "Perangkat",
      cell: (p) => (kelola ? <Switch checked={p.aktif} onChange={(v) => ubah(p, { aktif: v }, v ? "Perangkat diaktifkan" : "Perangkat dinonaktifkan")} /> : <Badge tone={p.aktif ? "success" : "danger"}>{p.aktif ? "Aktif" : "Nonaktif"}</Badge>),
    },
    ...(kelola
      ? [{ key: "aksi", header: "", cell: (p: Perangkat) => <Button size="sm" variant="outline" icon={<KeyRound className="size-4" />} onClick={() => gantiToken(p)}>Ganti token</Button> }]
      : []),
  ];

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">Hanya perangkat terdaftar yang dapat memakai layanan SEP mandiri. Pasang token di anjungan: buka <code>/kiosk?pasang-apm=1</code>.</p>
        {kelola && (
          <Button icon={<Plus className="size-4" />} onClick={() => setBaru(true)}>
            Daftarkan perangkat
          </Button>
        )}
      </div>
      <DataTable columns={columns} rows={q.data ?? []} rowKey={(p) => p.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : undefined} onRetry={() => q.refetch()} empty="Belum ada perangkat anjungan terdaftar" />
      <Modal
        open={baru}
        onOpenChange={setBaru}
        title="Daftarkan perangkat anjungan"
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBaru(false)}>Batal</Button>
            <Button type="submit" loading={aksi.isPending}>Simpan & tampilkan token</Button>
          </>
        }
      >
        <FormGrid cols={2}>
          <Field label="Kode" required error={err.kode} hint="Huruf/angka, mis. APM-LOBI-1">
            <Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} maxLength={30} />
          </Field>
          <Field label="Nama" required error={err.nama}>
            <Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} maxLength={100} />
          </Field>
          <Field label="Lokasi" error={err.lokasi}>
            <Input value={f.lokasi} onChange={(e) => setF({ ...f, lokasi: e.target.value })} maxLength={150} />
          </Field>
          <Field label=" ">
            <Checkbox checked={f.fitur_sep} onChange={(e) => setF({ ...f, fitur_sep: e.target.checked })} label="Aktifkan layanan SEP mandiri" />
          </Field>
        </FormGrid>
      </Modal>
      <TokenModal token={token} onClose={() => setToken(null)} />
    </Card>
  );
}

function TabTransaksi() {
  const hariIni = toInputDate();
  const [dari, setDari] = useState(hariIni);
  const [sampai, setSampai] = useState(hariIni);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["apm", "sesi", dari, sampai, status, page],
    queryFn: () => api.list<never>("/apm/sesi", { dari, sampai, status: status || undefined, page, limit: 50 }),
    placeholderData: keepPreviousData,
  });
  const data = q.data?.data as unknown as { rows: Sesi[]; ringkas: { total: number; selesai: number; gagal: number } } | undefined;
  const columns: Column<Sesi>[] = [
    { key: "waktu", header: "Waktu", cell: (r) => (<div><p>{tanggalJam(r.created_at)}</p><p className="text-xs text-muted">{r.perangkat_kode}</p></div>) },
    { key: "ref", header: "Dokumen", cell: (r) => (<div><p>{LABEL_REF[r.jenis_referensi]}</p><p className="font-mono text-xs text-muted">{r.nomor_referensi}</p></div>) },
    { key: "kartu", header: "No. kartu", hideOnMobile: true, cell: (r) => <span className="font-mono text-xs">{r.no_kartu ?? "-"}</span> },
    { key: "status", header: "Status", cell: (r) => (<div><Badge tone={STATUS_SESI[r.status].tone}>{STATUS_SESI[r.status].label}</Badge>{r.pesan && <p className="mt-0.5 max-w-xs text-xs text-muted">{r.pesan}</p>}</div>) },
    { key: "hasil", header: "SEP / antrean", cell: (r) => (r.no_sep ? <div><p className="font-mono text-xs">{r.no_sep}</p><p className="text-xs text-muted">{[r.antrean_kode, r.unit_nama, r.no_registrasi].filter(Boolean).join(" · ")}</p></div> : "-") },
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Transaksi" value={data?.ringkas.total ?? 0} />
        <StatCard label="SEP terbit" value={data?.ringkas.selesai ?? 0} />
        <StatCard label="Gagal (arahkan ke loket)" value={data?.ringkas.gagal ?? 0} />
      </div>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-4">
          <TanggalInput value={dari} onChange={(v) => { setDari(v); setPage(1); }} aria-label="Dari tanggal" />
          <TanggalInput value={sampai} onChange={(v) => { setSampai(v); setPage(1); }} aria-label="Sampai tanggal" />
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder="Semua status" options={Object.entries(STATUS_SESI).map(([value, v]) => ({ value, label: v.label }))} />
          <Button variant="outline" icon={<RefreshCw className="size-4" />} onClick={() => q.refetch()}>Muat ulang</Button>
        </div>
        <DataTable columns={columns} rows={data?.rows ?? []} rowKey={(r) => r.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : undefined} onRetry={() => q.refetch()} empty="Belum ada transaksi anjungan pada periode ini" />
        <Pagination meta={q.data?.meta} onPageChange={setPage} className="mt-3" />
      </Card>
    </div>
  );
}

export function ApmPage() {
  const [tab, setTab] = useState("perangkat");
  return (
    <div className="space-y-4">
      <PageHeader title="Anjungan SEP Mandiri" description="Perangkat anjungan terdaftar & jejak penerbitan SEP mandiri (rujukan / surat kontrol → biometrik → SEP → antrean poli)." />
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "perangkat", label: "Perangkat" }, { value: "transaksi", label: "Transaksi" }]}>
        <TabPanel value="perangkat">
          <TabPerangkat />
        </TabPanel>
        <TabPanel value="transaksi">
          <TabTransaksi />
        </TabPanel>
      </Tabs>
    </div>
  );
}
