"use client";

/**
 * UNIT DOSE DISPENSING (UDD) RAWAT INAP — satu dosis siap pakai per jadwal eMAR.
 *
 *   Farmasi: Siapkan (dari jadwal eMAR ruangan & tanggal) → cetak label → Kirim ke ruangan
 *   Perawat: Terima → beri obat di eMAR. Dosis yang tidak diberikan (eMAR tidak diberikan / ditolak /
 *            dihentikan) → Kembalikan ke farmasi → farmasi menerima retur (stok & tagihan dikoreksi).
 * Status pemberian dibaca langsung dari eMAR; data diperbarui seketika lewat socket ruangan.
 */
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BedDouble, PackageCheck, PackageOpen, Printer, RotateCcw, Send, Undo2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jam, tanggal as fmtTanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { STATUS_EMAR, STATUS_UDD, fkKeys, useFkMutation, useUdd, useUddRetur, type DosisUdd } from "./api";
import { NamaObat, ObatBadges, useRuangRawat } from "./shared";

const TIDAK_DIBERIKAN = ["TIDAK_DIBERIKAN", "DITOLAK_PASIEN", "DIHENTIKAN"];
const bisaKembali = (r: DosisUdd) => (r.udd_status === "DIKIRIM" || r.udd_status === "DITERIMA") && TIDAK_DIBERIKAN.includes(r.emar_status);

type Aksi = { path: string; body: unknown };

export function UddPage() {
  const qc = useQueryClient();
  const [s, setS] = useUrlState({ unit: "", tgl: toInputDate(), tab: "jadwal" });
  const ruang = useRuangRawat();
  // Perubahan eMAR/UDD di ruangan ini (perawat memberi obat, farmasi mengirim) → muat ulang.
  useSocketEvent(s.unit ? `unit:${s.unit}` : null, "emar:update", () => qc.invalidateQueries({ queryKey: fkKeys.udd }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Unit Dose Dispensing (UDD)"
        description="Dosis siap pakai per jadwal eMAR: farmasi menyiapkan & mengirim, perawat menerima; dosis yang tidak diberikan dikembalikan dan diretur (stok & tagihan dikoreksi)."
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select value={s.unit} onChange={(e) => setS({ unit: e.target.value })} className="w-full sm:w-64" placeholder="Pilih ruangan…" options={ruang.data ?? []} aria-label="Ruangan" />
          {s.tab === "jadwal" && <Input type="date" value={s.tgl} onChange={(e) => setS({ tgl: e.target.value || toInputDate() })} className="w-44" aria-label="Tanggal jadwal" />}
        </div>
        {!s.unit ? (
          <EmptyState title="Pilih ruangan" description="Pilih ruangan rawat inap untuk melihat jadwal dosis dari eMAR." icon={<BedDouble />} />
        ) : (
          <div className="p-4">
            <Tabs
              value={s.tab}
              onValueChange={(tab) => setS({ tab })}
              items={[
                { value: "jadwal", label: "Jadwal & distribusi", icon: <PackageCheck /> },
                { value: "retur", label: "Retur", icon: <RotateCcw /> },
              ]}
            >
              <TabPanel value="jadwal" className="pt-5">
                <JadwalTab key={`${s.unit}-${s.tgl}`} unit={s.unit} tgl={s.tgl} />
              </TabPanel>
              <TabPanel value="retur" className="pt-5">
                <ReturTab key={s.unit} unit={s.unit} />
              </TabPanel>
            </Tabs>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Kolom bersama tabel jadwal & retur. */
function kolomDosis(pilih: number[], setPilih: (v: number[]) => void, rows: DosisUdd[], idOf: (r: DosisUdd) => number | null): Column<DosisUdd>[] {
  const bisa = rows.filter((r) => idOf(r) != null);
  const semua = bisa.length > 0 && bisa.every((r) => pilih.includes(idOf(r)!));
  return [
    {
      key: "pilih",
      header: <Checkbox aria-label="Pilih semua" checked={semua} disabled={!bisa.length} onChange={(e) => setPilih(e.target.checked ? bisa.map((r) => idOf(r)!) : [])} />,
      className: "w-10",
      cell: (r) => {
        const id = idOf(r);
        return id == null ? null : <Checkbox aria-label={`Pilih ${r.nama_obat} ${jam(r.waktu_jadwal)}`} checked={pilih.includes(id)} onChange={(e) => setPilih(e.target.checked ? [...pilih, id] : pilih.filter((x) => x !== id))} />;
      },
    },
    { key: "jam", header: "Jadwal", cell: (r) => <div><p className="tabular font-bold">{jam(r.waktu_jadwal)}</p><p className="text-xs text-muted">{fmtTanggal(r.waktu_jadwal)}</p></div> },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div>
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">
            {r.bed_nama ?? "-"} · RM {r.no_rm}
          </p>
          {r.alergi && <p className="text-xs font-semibold text-danger">Alergi: {r.alergi}</p>}
        </div>
      ),
    },
    {
      key: "obat",
      header: "Obat",
      cell: (r) => (
        <div>
          <p className="font-semibold">
            <NamaObat o={{ nama: r.nama_obat, nama_tallman: r.nama_tallman }} />
          </p>
          <p className="text-xs text-muted">{[r.dosis, r.signa ?? r.resep_signa, r.rute].filter(Boolean).join(" · ")}</p>
          <ObatBadges o={{ is_high_alert: r.is_high_alert, lasa: r.lasa }} className="mt-1" />
        </div>
      ),
    },
    { key: "qty", header: "Jml/dosis", align: "right", hideOnMobile: true, cell: (r) => (r.udd_qty != null ? <span className="tabular">{angka(r.udd_qty, 2)} {r.satuan}</span> : <span className="text-subtle">—</span>) },
    { key: "emar", header: "eMAR", cell: (r) => <StatusBadge status={r.emar_status} map={STATUS_EMAR} /> },
    {
      key: "udd",
      header: "UDD",
      cell: (r) =>
        r.udd_status ? (
          <div>
            <StatusBadge status={r.udd_status} map={STATUS_UDD} />
            <p className="mt-0.5 text-[11px] text-subtle">{tanggalJam(r.diterima_at ?? r.dikirim_at ?? r.disiapkan_at)}</p>
          </div>
        ) : (
          <Badge>Belum disiapkan</Badge>
        ),
    },
  ];
}

function useAksi() {
  const m = useFkMutation((a: Aksi) => api.post<Record<string, number>>(a.path, a.body));
  const jalan = async (a: Aksi, pesan: (r: Record<string, number>) => string) => {
    try {
      const r = await m.mutateAsync(a);
      toast.success(pesan(r));
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  return { jalan, pending: m.isPending };
}

function JadwalTab({ unit, tgl }: { unit: string; tgl: string }) {
  const { can } = useAuth();
  const q = useUdd(unit, tgl);
  const { jalan, pending } = useAksi();
  // Pilihan per baris jadwal (emar_id) — mencakup dosis yang belum punya UDD.
  const [pilih, setPilih] = useState<number[]>([]);
  const rows = useMemo(() => q.data?.data ?? [], [q.data]);
  const r = q.data?.meta.ringkas;
  const terpilih = rows.filter((x) => pilih.includes(x.emar_id));
  const siapkan = terpilih.filter((x) => !x.udd_id && x.emar_status === "DIJADWALKAN");
  const kirim = terpilih.filter((x) => x.udd_status === "DISIAPKAN");
  const terima = terpilih.filter((x) => x.udd_status === "DIKIRIM");
  const kembali = terpilih.filter(bisaKembali);
  const belum = rows.filter((x) => !x.udd_id && x.emar_status === "DIJADWALKAN").length;
  const adaLabel = rows.some((x) => x.udd_status === "DISIAPKAN" || x.udd_status === "DIKIRIM");
  const unitId = Number(unit);
  const selesai = (ok: boolean) => ok && setPilih([]);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Total jadwal" value={r?.total ?? 0} icon={<PackageOpen />} tone="primary" />
        <StatCard label="Belum disiapkan" value={r?.belum ?? 0} tone="warning" />
        <StatCard label="Disiapkan / dikirim" value={`${r?.DISIAPKAN ?? 0} / ${r?.DIKIRIM ?? 0}`} tone="info" />
        <StatCard label="Diterima ruangan" value={r?.DITERIMA ?? 0} tone="success" />
        <StatCard label="Dikembalikan / diretur" value={`${r?.DIKEMBALIKAN ?? 0} / ${r?.DIRETUR ?? 0}`} tone="danger" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">{terpilih.length} dipilih</span>
        {can("udd.siapkan") && (
          <>
            <Button size="sm" icon={<PackageCheck />} disabled={!siapkan.length} loading={pending} onClick={async () => selesai(await jalan({ path: "/farmasi-klinis/udd/siapkan", body: { unit_id: unitId, tanggal: tgl, emar_ids: siapkan.map((x) => x.emar_id) } }, (x) => `${x.dibuat} dosis disiapkan`))}>
              Siapkan ({siapkan.length})
            </Button>
            <Button size="sm" variant="outline" disabled={!belum} loading={pending} onClick={async () => selesai(await jalan({ path: "/farmasi-klinis/udd/siapkan", body: { unit_id: unitId, tanggal: tgl } }, (x) => `${x.dibuat} dosis disiapkan`))}>
              Siapkan semua jadwal ({belum})
            </Button>
            <Button size="sm" icon={<Send />} disabled={!kirim.length} loading={pending} onClick={async () => selesai(await jalan({ path: "/farmasi-klinis/udd/kirim", body: { ids: kirim.map((x) => x.udd_id) } }, (x) => `${x.diubah} dosis dikirim ke ruangan`))}>
              Kirim ke ruangan ({kirim.length})
            </Button>
          </>
        )}
        {can("udd.terima") && (
          <Button size="sm" variant="success" disabled={!terima.length} loading={pending} onClick={async () => selesai(await jalan({ path: "/farmasi-klinis/udd/terima", body: { ids: terima.map((x) => x.udd_id) } }, (x) => `${x.diubah} dosis diterima`))}>
            Terima ({terima.length})
          </Button>
        )}
        {can("udd.terima", "udd.siapkan") && (
          <Button size="sm" variant="outline" icon={<Undo2 />} disabled={!kembali.length} loading={pending} onClick={async () => selesai(await jalan({ path: "/farmasi-klinis/udd/kembalikan", body: { ids: kembali.map((x) => x.udd_id) } }, (x) => `${x.diubah} dosis dikembalikan ke farmasi`))}>
            Kembalikan ({kembali.length})
          </Button>
        )}
        <Button size="sm" variant="outline" className="sm:ml-auto" icon={<Printer />} disabled={!adaLabel} onClick={() => window.open(`/cetak/udd-label?unit_id=${unit}&tanggal=${tgl}`, "_blank", "noopener")}>
          Cetak label
        </Button>
      </div>
      <p className="text-xs text-muted">Kembalikan hanya untuk dosis yang dicatat eMAR tidak diberikan / ditolak pasien / dihentikan. Label memuat dosis berstatus disiapkan & dikirim.</p>
      <DataTable
        columns={kolomDosis(pilih, setPilih, rows, (x) => x.emar_id)}
        rows={rows}
        rowKey={(x) => x.emar_id}
        loading={q.isLoading}
        error={q.error ? errorMessage(q.error) : null}
        onRetry={() => q.refetch()}
        rowClassName={(x) => (x.is_high_alert ? "bg-danger-soft/30" : undefined)}
        empty={<EmptyState title="Tidak ada jadwal obat terjadwal" description="Jadwal UDD berasal dari eMAR (bukan PRN) pasien rawat inap pada tanggal ini." icon={<PackageOpen />} />}
      />
    </div>
  );
}

function ReturTab({ unit }: { unit: string }) {
  const { can } = useAuth();
  const q = useUddRetur(unit);
  const { jalan, pending } = useAksi();
  const [pilih, setPilih] = useState<number[]>([]);
  const rows = q.data ?? [];
  const terpilih = rows.filter((x) => x.udd_id != null && pilih.includes(x.udd_id));
  const kembali = terpilih.filter(bisaKembali);
  const retur = terpilih.filter((x) => x.udd_status === "DIKEMBALIKAN");
  const selesai = (ok: boolean) => ok && setPilih([]);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Dosis yang tidak diberikan menurut eMAR (belum dikembalikan) dan dosis yang sudah dikembalikan ruangan menunggu diterima farmasi.</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">{terpilih.length} dipilih</span>
        {can("udd.terima", "udd.siapkan") && (
          <Button size="sm" variant="outline" icon={<Undo2 />} disabled={!kembali.length} loading={pending} onClick={async () => selesai(await jalan({ path: "/farmasi-klinis/udd/kembalikan", body: { ids: kembali.map((x) => x.udd_id) } }, (x) => `${x.diubah} dosis dikembalikan ke farmasi`))}>
            Kembalikan ke farmasi ({kembali.length})
          </Button>
        )}
        {can("udd.siapkan") && (
          <Button size="sm" icon={<RotateCcw />} disabled={!retur.length} loading={pending} onClick={async () => selesai(await jalan({ path: "/farmasi-klinis/udd/retur", body: { ids: retur.map((x) => x.udd_id) } }, (x) => `${x.diretur} dosis diretur (${x.resep} resep dikoreksi: stok & tagihan)`))}>
            Terima retur — stok & tagihan dikoreksi ({retur.length})
          </Button>
        )}
      </div>
      <DataTable
        columns={kolomDosis(pilih, setPilih, rows, (x) => x.udd_id)}
        rows={rows}
        rowKey={(x) => x.emar_id}
        loading={q.isLoading}
        error={q.error ? errorMessage(q.error) : null}
        onRetry={() => q.refetch()}
        empty={<EmptyState title="Tidak ada dosis untuk diretur" icon={<RotateCcw />} />}
      />
    </div>
  );
}
