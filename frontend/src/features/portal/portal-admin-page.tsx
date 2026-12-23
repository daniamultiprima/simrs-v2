"use client";

/**
 * PORTAL PASIEN (sisi petugas) — booking online per tanggal + check-in di loket,
 * dan rilis hasil penunjang / surat ke portal (hasil hanya tampil setelah
 * divalidasi DAN dirilis petugas).
 */
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck2, Globe, LogIn } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { jam, tanggalJam, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";

type Booking = { id: number; kode_booking: string; tanggal: string; nomor_urut: number; status: "DIPESAN" | "CHECKIN" | "BATAL" | "TIDAK_DATANG"; keluhan: string | null; checkin_at: string | null; created_at: string; no_rm: string; pasien_nama: string; unit_nama: string; penjamin_nama: string; no_registrasi: string | null };
type Rilis = { id: number; nomor: string; jenis: string; waktu: string; rilis_portal: number; rilis_at: string | null; no_rm: string; pasien_nama: string };

export const STATUS_BOOKING: Record<Booking["status"], { label: string; tone: Tone }> = {
  DIPESAN: { label: "Dipesan", tone: "info" },
  CHECKIN: { label: "Sudah check-in", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
  TIDAK_DATANG: { label: "Tidak datang", tone: "warning" },
};

export function PortalAdminPage() {
  const [s, set] = useUrlState({ tab: "booking" });
  return (
    <>
      <PageHeader
        title="Portal Pasien"
        description="Booking online pasien non-JKN, check-in loket, dan rilis hasil & surat ke portal."
        actions={<a href="/portal" target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-600 hover:underline"><Globe className="size-4" /> Buka portal</a>}
      />
      <Tabs value={s.tab} onValueChange={(tab) => set({ tab })} items={[{ value: "booking", label: "Booking Online" }, { value: "rilis", label: "Rilis Hasil & Surat" }]} className="mb-5" />
      {s.tab === "booking" ? <BookingTab /> : <RilisTab />}
    </>
  );
}

function BookingTab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [s, set] = useUrlState({ tanggal: toInputDate(), status: "", q: "" });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["portal-admin", "booking", s],
    queryFn: ({ signal }) => api.get<Booking[]>("/portal/admin/booking", { tanggal: s.tanggal || undefined, status: s.status || undefined, q: s.q || undefined }, signal),
    refetchInterval: 30_000,
  });
  const rows = data ?? [];
  const today = s.tanggal === toInputDate();

  const checkin = async (b: Booking) => {
    try {
      const r = await api.post<{ no_registrasi: string; antrean: string | null }>(`/portal/admin/booking/${b.id}/checkin`);
      toast.success(`Check-in berhasil · ${r.no_registrasi}${r.antrean ? ` · antrean ${r.antrean}` : ""}`);
      qc.invalidateQueries({ queryKey: ["portal-admin", "booking"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <>
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard label="Total booking" value={rows.length} icon={<CalendarCheck2 />} />
        <StatCard label="Belum check-in" value={rows.filter((r) => r.status === "DIPESAN").length} tone="warning" />
        <StatCard label="Sudah check-in" value={rows.filter((r) => r.status === "CHECKIN").length} tone="success" />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Input type="date" value={s.tanggal} onChange={(e) => set({ tanggal: e.target.value })} className="w-40" aria-label="Tanggal" />
          <Select value={s.status} onChange={(e) => set({ status: e.target.value })} className="w-44" placeholder="Semua status" options={Object.entries(STATUS_BOOKING).map(([value, v]) => ({ value, label: v.label }))} />
          <SearchInput value={s.q} onChange={(q) => set({ q })} placeholder="Kode booking, No. RM, atau nama" />
        </div>
        <DataTable
          rows={rows}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={<CalendarCheck2 />} title="Tidak ada booking" />}
          columns={[
            { key: "kode", header: "Kode", className: "tabular font-semibold", cell: (r) => r.kode_booking },
            { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}</p></div>) },
            { key: "poli", header: "Poli", cell: (r) => (<div><p>{r.unit_nama}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)} · no. {r.nomor_urut}</p></div>) },
            { key: "pj", header: "Cara bayar", hideOnMobile: true, cell: (r) => r.penjamin_nama },
            { key: "keluhan", header: "Keluhan", hideOnMobile: true, cell: (r) => <span className="line-clamp-2 max-w-xs text-xs text-muted">{r.keluhan ?? "-"}</span> },
            { key: "status", header: "Status", cell: (r) => (<div><Badge tone={STATUS_BOOKING[r.status].tone}>{STATUS_BOOKING[r.status].label}</Badge>{r.checkin_at && <p className="mt-1 text-[11px] text-muted">{jam(r.checkin_at)} · {r.no_registrasi}</p>}</div>) },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (r) => r.status === "DIPESAN" && today && (can("pendaftaran.tambah") || can("portal.kelola")) && <Button size="sm" icon={<LogIn />} onClick={() => checkin(r)}>Check-in</Button>,
            },
          ]}
        />
      </Card>
    </>
  );
}

function RilisTab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [s, set] = useUrlState({ tipe: "PENUNJANG", q: "" });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["portal-admin", "rilis", s],
    queryFn: ({ signal }) => api.get<Rilis[]>("/portal/admin/rilis", { tipe: s.tipe, q: s.q || undefined }, signal),
  });
  const boleh = can("portal.kelola") || (s.tipe === "SURAT" ? can("surat.tambah") : can("lab.validasi") || can("radiologi.validasi"));

  const ubah = async (r: Rilis, rilis: boolean) => {
    try {
      await api.post("/portal/admin/rilis", { tipe: s.tipe, id: r.id, rilis });
      toast.success(rilis ? "Dirilis ke portal pasien" : "Ditarik dari portal");
      qc.invalidateQueries({ queryKey: ["portal-admin", "rilis"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select value={s.tipe} onChange={(e) => set({ tipe: e.target.value })} className="w-52" options={[{ value: "PENUNJANG", label: "Hasil lab & radiologi" }, { value: "SURAT", label: "Surat keterangan" }]} />
        <SearchInput value={s.q} onChange={(q) => set({ q })} placeholder="Nama, No. RM, atau nomor" />
        <p className="text-xs text-subtle">Hanya hasil yang sudah divalidasi yang bisa dirilis.</p>
      </div>
      <DataTable
        rows={data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={<Globe />} title="Tidak ada data" />}
        columns={[
          { key: "nomor", header: "Nomor", className: "tabular font-semibold", cell: (r) => r.nomor },
          { key: "jenis", header: "Jenis", cell: (r) => <Badge tone="primary">{r.jenis}</Badge> },
          { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}</p></div>) },
          { key: "waktu", header: "Selesai", hideOnMobile: true, cell: (r) => tanggalJam(r.waktu) },
          { key: "rilis", header: "Di portal", cell: (r) => (<div className="flex items-center gap-2"><Switch checked={Boolean(r.rilis_portal)} disabled={!boleh} onChange={(v) => ubah(r, v)} label={r.rilis_portal ? "Tampil" : "Tidak"} />{r.rilis_at && <span className="text-[11px] text-muted">{tanggalJam(r.rilis_at)}</span>}</div>) },
        ]}
      />
    </Card>
  );
}
