"use client";

/**
 * RENCANA PULANG — estimasi tanggal pulang (EDD), order pulang DPJP, waktu keluar ruangan.
 * Estimasi dari MPP (Formulir A) ikut tampil di sini (sumber "MPP"). Data ini mengisi
 * papan okupansi (pulang hari ini/besok) & metrik discharge before noon.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { CalendarClock, CalendarX2, ClipboardCheck, DoorOpen, ExternalLink, MoreVertical, Undo2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDate, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { TanggalInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_SUMBER_ESTIMASI, useBedAction, useRencanaPulang, type FilterPulang, type RencanaPulang, type UnitOkupansi } from "./api";
import { FilterBar, PasienCell, UnitSelect } from "./shared";

const LABEL_MPP: Record<string, string> = { SKRINING: "Skrining", ASESMEN: "Asesmen", PERENCANAAN: "Perencanaan", MONITORING: "Monitoring", TERMINASI: "Terminasi", TIDAK_PERLU: "Tidak perlu" };

type Aksi = { jenis: "estimasi" | "order" | "keluar"; r: RencanaPulang };

function AksiDialog({ aksi, onClose }: { aksi: Aksi; onClose: () => void }) {
  const action = useBedAction();
  const { r, jenis } = aksi;
  const [kemarin] = useState(() => toInputDate(new Date(Date.now() - 86_400_000)));
  const [estimasi, setEstimasi] = useState(r.estimasi_pulang ? String(r.estimasi_pulang).slice(0, 10) : "");
  const [catatan, setCatatan] = useState(r.catatan ?? "");
  const [waktu, setWaktu] = useState(() => toInputDateTime());
  const [err, setErr] = useState<Record<string, string>>({});

  const simpan = async () => {
    try {
      if (jenis === "estimasi") {
        if (estimasi && !/^\d{4}-\d{2}-\d{2}$/.test(estimasi)) return setErr({ estimasi_pulang: "Tanggal tidak lengkap (HH/BB/TTTT)" });
        await action.mutateAsync({ method: "put", path: `/bed/rencana-pulang/${r.kunjungan_id}`, body: { estimasi_pulang: estimasi || null, catatan: catatan.trim() || null } });
        toast.success(estimasi ? `Estimasi pulang ${tanggal(estimasi)} disimpan` : "Estimasi pulang dikosongkan");
      } else if (jenis === "order") {
        await action.mutateAsync({ path: `/bed/rencana-pulang/${r.kunjungan_id}/order`, body: { waktu } });
        toast.success("Order pulang dicatat");
      } else {
        await action.mutateAsync({ path: `/bed/rencana-pulang/${r.kunjungan_id}/keluar`, body: { waktu } });
        toast.success("Waktu keluar ruangan dicatat");
      }
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  const judul = { estimasi: "Estimasi Tanggal Pulang", order: "Order Pulang (DPJP)", keluar: "Pasien Keluar Ruangan" }[jenis];
  // Kirim dengan Enter hanya untuk estimasi; order pulang & keluar ruangan tetap harus diklik.
  const enter = jenis === "estimasi";
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={judul}
      description={`${r.pasien_nama} · ${r.no_registrasi} · ${r.bed_nama ?? r.unit_nama}`}
      onSubmit={enter ? simpan : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type={enter ? "submit" : "button"} loading={action.isPending} onClick={enter ? undefined : simpan}>
            Simpan
          </Button>
        </>
      }
    >
      {jenis === "estimasi" ? (
        <div className="space-y-4">
          <Field label="Estimasi tanggal pulang" error={err.estimasi_pulang} hint="Kosongkan untuk menghapus estimasi. Tidak boleh sebelum tanggal masuk.">
            <TanggalInput value={estimasi} onChange={setEstimasi} min={kemarin} invalid={!!err.estimasi_pulang} />
          </Field>
          <Field label="Catatan" error={err.catatan}>
            <Textarea rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Mis. menunggu hasil lab, rencana kontrol" />
          </Field>
        </div>
      ) : (
        <Field
          label={jenis === "order" ? "Waktu order pulang" : "Waktu keluar ruangan"}
          error={err.waktu}
          hint={jenis === "order" ? "Waktu DPJP menyatakan pasien boleh pulang." : "Waktu pasien benar-benar meninggalkan ruangan (bed lalu dibersihkan)."}
        >
          <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} invalid={!!err.waktu} />
        </Field>
      )}
    </Modal>
  );
}

const FILTER: { value: FilterPulang; label: string }[] = [
  { value: "SEMUA", label: "Semua pasien" },
  { value: "HARI_INI", label: "Pulang hari ini" },
  { value: "ORDER", label: "Sudah order pulang" },
  { value: "TANPA_ESTIMASI", label: "Belum ada estimasi" },
];

export function RencanaPulangTab({ units, unit, onUnit }: { units: UnitOkupansi[] | undefined; unit: string; onUnit: (u: string) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useBedAction();
  const boleh = can("bed.pulang", "rawat_inap.layani");
  const bukaRme = can("rme.lihat", "rme.tulis");
  const [filter, setFilter] = useState<FilterPulang>("SEMUA");
  const [aksi, setAksi] = useState<Aksi | null>(null);
  const { data, isLoading, error, refetch } = useRencanaPulang({ filter, unit_id: unit });

  const batalOrder = async (r: RencanaPulang) => {
    if (!(await confirm({ title: "Batalkan order pulang?", description: `${r.pasien_nama} kembali berstatus dirawat tanpa order pulang.`, confirmText: "Batalkan order" }))) return;
    try {
      await action.mutateAsync({ path: `/bed/rencana-pulang/${r.kunjungan_id}/batal-order` });
      toast.success("Order pulang dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  const item = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-surface-2 [&_svg]:size-4";
  const kolom: Column<RencanaPulang>[] = [
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div className="flex items-start gap-1.5">
          <PasienCell nama={r.pasien_nama} noRm={r.no_rm} jk={r.jenis_kelamin} lahir={r.tanggal_lahir} rahasia={r.rahasia} />
          {bukaRme && !r.rahasia && (
            <Link href={`/kunjungan/${r.kunjungan_id}`} onClick={(e) => e.stopPropagation()} className="mt-0.5 shrink-0 text-subtle hover:text-primary-600" aria-label="Buka rekam medis">
              <ExternalLink className="size-3.5" />
            </Link>
          )}
        </div>
      ),
    },
    { key: "bed", header: "Ruang / Bed", cell: (r) => <div><p className="font-semibold">{r.bed_nama ?? "-"}</p><p className="text-xs text-muted">{r.unit_nama}</p></div> },
    { key: "dpjp", header: "DPJP / Penjamin", hideOnMobile: true, cell: (r) => <div><p>{r.dokter_nama || "-"}</p><p className="text-xs text-muted">{r.penjamin_nama}</p></div> },
    {
      key: "los",
      header: "Lama rawat",
      align: "right",
      cell: (r) => (
        <div className="tabular text-right">
          <p className="font-semibold">{r.los_hari} hari</p>
          {r.estimasi_los_total != null && <p className="text-xs text-muted">estimasi {r.estimasi_los_total} hari</p>}
        </div>
      ),
    },
    {
      key: "estimasi",
      header: "Estimasi pulang",
      cell: (r) =>
        r.estimasi_pulang ? (
          <div>
            <p className={r.lewat_estimasi ? "font-semibold text-danger" : "font-semibold"}>{tanggal(r.estimasi_pulang)}</p>
            <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
              {r.estimasi_sumber ? `oleh ${LABEL_SUMBER_ESTIMASI[r.estimasi_sumber]}` : ""}
              {r.lewat_estimasi && <Badge tone="danger">Lewat estimasi</Badge>}
            </p>
          </div>
        ) : (
          <span className="text-subtle">Belum ada</span>
        ),
    },
    {
      key: "order",
      header: "Order / keluar",
      cell: (r) => (
        <div className="text-sm">
          {r.order_pulang_at ? <Badge tone="info">Order {tanggalJam(r.order_pulang_at)}</Badge> : <span className="text-subtle">Belum order</span>}
          {r.keluar_ruang_at && <p className="mt-1 text-xs text-success">Keluar {tanggalJam(r.keluar_ruang_at)}</p>}
        </div>
      ),
    },
    { key: "mpp", header: "MPP", hideOnMobile: true, cell: (r) => (r.mpp_status ? <Badge tone={r.mpp_status === "MONITORING" ? "primary" : "neutral"}>{LABEL_MPP[r.mpp_status] ?? r.mpp_status}</Badge> : <span className="text-subtle">—</span>) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) =>
        boleh ? (
          <Dropdown.Root>
            <Dropdown.Trigger className="grid size-8 place-items-center rounded-md text-subtle hover:bg-surface-2 hover:text-fg" aria-label={`Aksi rencana pulang ${r.pasien_nama}`}>
              <MoreVertical className="size-4" />
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <Dropdown.Content align="end" className="z-50 min-w-52 rounded-xl border border-border bg-surface p-1 text-sm shadow-pop">
                <Dropdown.Item className={item} onSelect={() => setAksi({ jenis: "estimasi", r })}>
                  <CalendarClock /> {r.estimasi_pulang ? "Ubah estimasi pulang" : "Isi estimasi pulang"}
                </Dropdown.Item>
                {r.order_pulang_at ? (
                  <Dropdown.Item className={item} onSelect={() => batalOrder(r)}>
                    <Undo2 /> Batalkan order pulang
                  </Dropdown.Item>
                ) : (
                  <Dropdown.Item className={item} onSelect={() => setAksi({ jenis: "order", r })}>
                    <ClipboardCheck /> Catat order pulang
                  </Dropdown.Item>
                )}
                <Dropdown.Item className={item} onSelect={() => setAksi({ jenis: "keluar", r })}>
                  <DoorOpen /> {r.keluar_ruang_at ? "Ubah waktu keluar ruangan" : "Catat keluar ruangan"}
                </Dropdown.Item>
              </Dropdown.Content>
            </Dropdown.Portal>
          </Dropdown.Root>
        ) : null,
    },
  ];

  return (
    <Card padded={false}>
      <FilterBar>
        <Tabs variant="pill" value={filter} onValueChange={(v) => setFilter(v as FilterPulang)} items={FILTER.map((f) => ({ value: f.value, label: f.label }))} />
        <UnitSelect units={units} value={unit} onChange={onUnit} className="sm:w-60" />
      </FilterBar>
      <DataTable
        columns={kolom}
        rows={data}
        rowKey={(r) => r.kunjungan_id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        rowClassName={(r) => (r.lewat_estimasi ? "bg-danger-soft/30" : undefined)}
        empty={<EmptyState icon={filter === "TANPA_ESTIMASI" ? <CalendarX2 /> : <DoorOpen />} title={filter === "SEMUA" ? "Tidak ada pasien dirawat" : "Tidak ada pasien pada filter ini"} />}
      />
      {aksi && <AksiDialog aksi={aksi} onClose={() => setAksi(null)} />}
    </Card>
  );
}
