"use client";

/**
 * DAFTAR KUNJUNGAN (hari ini / tanggal terpilih) — layar kerja petugas pendaftaran.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { useState } from "react";
import { AlertTriangle, Ambulance, BedDouble, Ban, FileText, IdCard, MoreHorizontal, Pencil, Plus, ShieldCheck, Stethoscope, Tag, Users } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { jam, toInputDate, umur } from "@/lib/format";
import type { JenisKunjungan, Kunjungan } from "@/lib/types";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Badge, StatusBadge, TriaseBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { JENIS_KUNJUNGAN_LABEL, useBatalKunjungan, useKunjunganList, useRingkasanHariIni } from "@/features/kunjungan/api";
import { UbahKunjunganDialog } from "./ubah-kunjungan-dialog";
import { UbahPenjaminDialog } from "@/features/kunjungan/ubah-penjamin-dialog";

const JENIS_TONE = { RJ: "primary", IGD: "danger", RI: "info" } as const;

export function PendaftaranListPage() {
  const router = useRouter();
  const { can } = useAuth();
  const confirm = useConfirm();
  const batal = useBatalKunjungan();
  /** Koreksi pendaftaran (salah poli / dokter / penjamin / rujukan). */
  const [ubah, setUbah] = useState<Kunjungan | null>(null);
  const [ubahPenjamin, setUbahPenjamin] = useState<Kunjungan | null>(null);
  const today = toInputDate();
  // Petugas pendaftaran tanpa izin RME: layar rekam medis hanya berisi galat 403 → klik baris
  // membuka data pasien (riwayat kunjungan, dokumen) dan menu "Buka rekam medis" disembunyikan.
  const bolehRme = can("rme.lihat", "rme.tulis");
  const [s, set] = useUrlState({ q: "", page: "1", jenis: "", unit: "", status: "", penjamin: "", tanggal: today });

  const { data, isLoading, error, refetch } = useKunjunganList(
    {
      q: s.q || undefined,
      page: Number(s.page),
      jenis: (s.jenis || undefined) as JenisKunjungan | undefined,
      unit_id: s.unit ? Number(s.unit) : undefined,
      status: s.status || undefined,
      penjamin_id: s.penjamin ? Number(s.penjamin) : undefined,
      tanggal: s.tanggal || today,
    },
    { refetchInterval: s.tanggal === today ? 30_000 : undefined },
  );
  // Chip jumlah mengikuti tanggal yang sedang dilihat (sebelumnya selalu angka hari ini).
  const ringkasan = useRingkasanHariIni(60_000, s.tanggal && s.tanggal !== today ? s.tanggal : undefined);

  const onBatal = async (k: Kunjungan) => {
    const res = await confirm({
      title: `Batalkan kunjungan ${k.no_registrasi}?`,
      description: `${k.pasien_nama} — ${k.unit_nama}. Hanya bisa jika belum ada tindakan, resep, atau order penunjang.`,
      tone: "danger",
      reason: true,
      reasonLabel: "Alasan pembatalan",
      confirmText: "Batalkan kunjungan",
    });
    if (!res || res === true) return;
    try {
      await batal.mutateAsync({ id: k.id, alasan: res.reason });
      toast.success("Kunjungan dibatalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const itemCls = "flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2";
  const open = (url: string) => window.open(url, "_blank");

  const columns: Column<Kunjungan>[] = [
    {
      key: "reg",
      header: "Registrasi",
      className: "w-44",
      cell: (k) => (
        <div>
          <p className="tabular text-[13px] font-bold">{k.no_registrasi}</p>
          <p className="text-xs text-muted">
            {jam(k.waktu_daftar)}
            {k.antrean_kode ? ` · Antrean ${k.antrean_kode}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "pasien",
      header: "Pasien",
      cell: (k) => (
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 truncate font-semibold">
            {k.pasien_nama}
            {k.alergi && (
              <span title={`Alergi: ${k.alergi}`}>
                <AlertTriangle className="size-3.5 text-danger" />
              </span>
            )}
            {k.is_pasien_baru ? <Badge tone="accent">Baru</Badge> : null}
          </p>
          <p className="tabular text-xs text-muted">
            RM {k.no_rm} · {k.jenis_kelamin} · {umur(k.tanggal_lahir)}
          </p>
        </div>
      ),
    },
    {
      key: "jenis",
      header: "Layanan",
      cell: (k) => (
        <div>
          <div className="flex items-center gap-2">
            <Badge tone={JENIS_TONE[k.jenis]}>{k.jenis}</Badge>
            <span className="truncate font-medium">{k.unit_nama}</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted">{k.dokter_nama ?? (k.bed_nama ? `Bed ${k.bed_nama}` : "-")}</p>
        </div>
      ),
    },
    { key: "penjamin", header: "Penjamin", hideOnMobile: true, cell: (k) => <span className="text-muted">{k.penjamin_nama}</span> },
    {
      key: "status",
      header: "Status",
      cell: (k) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={k.status} />
          {k.jenis === "IGD" && k.triase_level ? <TriaseBadge level={k.triase_level} /> : null}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      className: "w-12",
      cell: (k) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Dropdown.Root>
            <Dropdown.Trigger className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2" aria-label="Aksi">
              <MoreHorizontal className="size-4" />
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-52 rounded-xl border border-border bg-surface p-1 shadow-pop">
                {bolehRme && (
                  <Dropdown.Item className={itemCls} onSelect={() => router.push(`/kunjungan/${k.id}`)}>
                    <Stethoscope className="size-4" /> Buka rekam medis
                  </Dropdown.Item>
                )}
                {can("pendaftaran.ubah") && !["BATAL", "SELESAI"].includes(k.status) && (
                  <Dropdown.Item className={itemCls} onSelect={() => setUbah(k)}>
                    <Pencil className="size-4" /> Ubah data kunjungan
                  </Dropdown.Item>
                )}
                {can("pendaftaran.ubah") && k.status !== "BATAL" && (
                  <Dropdown.Item className={itemCls} onSelect={() => setUbahPenjamin(k)}>
                    <ShieldCheck className="size-4" /> Ubah penjamin / SEP
                  </Dropdown.Item>
                )}
                <Dropdown.Item className={itemCls} onSelect={() => open(`/cetak/bukti-daftar/${k.id}`)}>
                  <FileText className="size-4" /> Cetak bukti pendaftaran
                </Dropdown.Item>
                <Dropdown.Item className={itemCls} onSelect={() => open(`/cetak/kartu-pasien/${k.pasien_id}`)}>
                  <IdCard className="size-4" /> Cetak kartu / label pasien
                </Dropdown.Item>
                <Dropdown.Item className={itemCls} onSelect={() => open(`/cetak/gelang/${k.id}`)}>
                  <Tag className="size-4" /> Cetak gelang pasien
                </Dropdown.Item>
                {can("pendaftaran.batal") && ["TERDAFTAR", "MENUNGGU", "TRIASE"].includes(k.status) && (
                  <>
                    <Dropdown.Separator className="my-1 h-px bg-border" />
                    <Dropdown.Item className={cn(itemCls, "text-danger")} onSelect={() => onBatal(k)}>
                      <Ban className="size-4" /> Batalkan kunjungan
                    </Dropdown.Item>
                  </>
                )}
              </Dropdown.Content>
            </Dropdown.Portal>
          </Dropdown.Root>
        </div>
      ),
    },
  ];

  const chips: { label: string; value: string; n?: number; icon: typeof Users }[] = [
    { label: "Semua", value: "", n: ringkasan.data?.total, icon: Users },
    { label: "Rawat Jalan", value: "RJ", n: ringkasan.data?.per_jenis.RJ, icon: Stethoscope },
    { label: "IGD", value: "IGD", n: ringkasan.data?.per_jenis.IGD, icon: Ambulance },
    { label: "Rawat Inap", value: "RI", n: ringkasan.data?.per_jenis.RI, icon: BedDouble },
  ];

  return (
    <>
      <PageHeader
        title="Pendaftaran Kunjungan"
        description="Daftar pasien yang berkunjung. Data diperbarui otomatis setiap 30 detik."
        actions={
          <>
            <ExportMenu
              dataset="kunjungan"
              params={{ q: s.q, jenis: s.jenis, unit_id: s.unit, status: s.status, penjamin_id: s.penjamin, dari: s.tanggal || today, sampai: s.tanggal || today }}
              size="md"
            />
            {can("pendaftaran.tambah") && (
              <Link href="/pendaftaran/baru" className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white shadow-soft hover:bg-primary-700">
                <Plus className="size-4" /> Daftar Kunjungan
              </Link>
            )}
          </>
        }
      />

      {/* Ringkasan hari ini (klik untuk menyaring) */}
      <div className="mb-4 flex flex-wrap gap-2">
        {chips.map((c) => (
          <button
            key={c.label}
            onClick={() => set({ jenis: c.value, page: "1" })}
            className={cn(
              "flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold transition-colors",
              s.jenis === c.value ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border bg-surface text-muted hover:text-fg",
            )}
          >
            <c.icon className="size-4" /> {c.label}
            <span className="tabular rounded-md bg-surface-2 px-1.5 text-xs text-fg">{c.n ?? "–"}</span>
          </button>
        ))}
        {ringkasan.data?.per_status.MENUNGGU ? (
          <span className="flex items-center gap-2 rounded-xl bg-warning-soft px-3.5 py-2 text-sm font-semibold text-warning">{ringkasan.data.per_status.MENUNGGU} menunggu dilayani</span>
        ) : null}
      </div>

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Nama, No. RM, NIK, atau No. registrasi" />
          <Input type="date" value={s.tanggal} onChange={(e) => set({ tanggal: e.target.value || today, page: "1" })} className="w-40" max={today} />
          <div className="w-56">
            <Combobox endpoint="/master/unit/options" value={s.unit ? Number(s.unit) : null} onChange={(v) => set({ unit: v ? String(v) : "", page: "1" })} placeholder="Semua unit" />
          </div>
          <Select
            value={s.status}
            onChange={(e) => set({ status: e.target.value, page: "1" })}
            className="w-44"
            options={[
              { value: "", label: "Semua status" },
              { value: "MENUNGGU,TRIASE", label: "Menunggu" },
              { value: "DILAYANI", label: "Dilayani" },
              { value: "SELESAI", label: "Selesai" },
              { value: "BATAL", label: "Batal" },
            ]}
          />
          <div className="w-48">
            <Combobox endpoint="/master/penjamin/options" value={s.penjamin ? Number(s.penjamin) : null} onChange={(v) => set({ penjamin: v ? String(v) : "", page: "1" })} placeholder="Semua penjamin" />
          </div>
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(k) => k.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={(k) => router.push(bolehRme ? `/kunjungan/${k.id}` : `/pasien/${k.pasien_id}`)}
          onRowIntent={(k) => router.prefetch(bolehRme ? `/kunjungan/${k.id}` : `/pasien/${k.pasien_id}`)}
          rowClassName={(k) => (k.status === "BATAL" ? "opacity-60" : undefined)}
          empty={
            <EmptyState
              title="Belum ada kunjungan"
              description={s.q ? "Tidak ada yang cocok dengan pencarian." : `Belum ada pasien ${s.jenis ? JENIS_KUNJUNGAN_LABEL[s.jenis as JenisKunjungan].toLowerCase() : ""} pada tanggal ini.`}
              action={can("pendaftaran.tambah") && <Button icon={<Plus />} onClick={() => router.push("/pendaftaran/baru")}>Daftar Kunjungan</Button>}
            />
          }
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      <UbahKunjunganDialog kunjungan={ubah} onOpenChange={(o) => !o && setUbah(null)} />
      {ubahPenjamin ? <UbahPenjaminDialog kunjunganId={ubahPenjamin.id} open onOpenChange={(o) => !o && setUbahPenjamin(null)} /> : null}
    </>
  );
}
