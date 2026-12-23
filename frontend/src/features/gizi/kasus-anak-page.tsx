"use client";

/**
 * REGISTER GIZI BURUK & STUNTING ANAK (PROGNAS Gizi / SIGIZI — P1-16).
 * Daftar pengukuran antropometri anak 0–72 bulan dengan status gizi (Permenkes 2/2020), kriteria gizi
 * buruk (Kemenkes 2019), tatalaksana & keluaran. Rekap & ekspor SIGIZI ada di menu Laporan PROGNAS.
 */
import { Suspense, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { FileSpreadsheet, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal } from "@/lib/format";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { KELUARAN_GIZI, LABEL_STATUS_GIZI, TATALAKSANA_GIZI, useHapusKasusAnak, useKasusAnakList, type KasusAnak } from "./api";
import { KasusAnakForm } from "./kasus-anak-form";

const TONE_KELUARAN: Record<string, Tone> = { DALAM_PERAWATAN: "info", PERBAIKAN: "primary", SEMBUH: "success", DIRUJUK: "accent", PULANG_APS: "warning", MENINGGAL: "danger" };
const fmtZ = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Number(v).toLocaleString("id-ID", { maximumFractionDigits: 2 })}`);
const fmtN = (v: number | null, s: string) => (v == null ? null : `${Number(v).toLocaleString("id-ID", { maximumFractionDigits: 2 })} ${s}`);

export function KasusAnakPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Isi />
    </Suspense>
  );
}

function Isi() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [f, setF] = useUrlState({ q: "", dari: "", sampai: "", kategori: "", tatalaksana: "", keluaran: "", page: "1" });
  const [form, setForm] = useState<{ kasus: KasusAnak | null } | null>(null);
  const list = useKasusAnakList({ q: f.q || undefined, dari: f.dari || undefined, sampai: f.sampai || undefined, kategori: f.kategori || undefined, tatalaksana: f.tatalaksana || undefined, keluaran: f.keluaran || undefined, page: Number(f.page) || 1, limit: 20 });
  const hapus = useHapusKasusAnak();
  const kelola = can("gizi.kelola");

  const onHapus = async (k: KasusAnak) => {
    const r = await confirm({ title: `Hapus pengukuran ${k.pasien_nama} (${tanggal(k.tanggal_ukur)})?`, description: "Hanya untuk salah input. Data tetap tercatat di jejak audit.", tone: "danger", confirmText: "Hapus", reason: true, reasonLabel: "Alasan hapus" });
    if (!r || r === true) return;
    try {
      await hapus.mutateAsync({ id: k.id, alasan: r.reason });
      toast.success("Pengukuran dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div>
      <PageHeader
        title="Register Gizi Buruk & Stunting Anak"
        description="Pengukuran antropometri anak 0–72 bulan, status gizi (z-skor WHO, Permenkes 2/2020), tatalaksana & tindak lanjut — sumber laporan SIGIZI."
        actions={
          <>
            {can("prognas.lihat", "prognas.ekspor") && (
              <Link href="/prognas?tab=sigizi">
                <Button variant="outline" icon={<FileSpreadsheet />}>
                  Rekap SIGIZI
                </Button>
              </Link>
            )}
            {kelola && (
              <Button icon={<Plus />} onClick={() => setForm({ kasus: null })}>
                Catat pengukuran
              </Button>
            )}
          </>
        }
      />

      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:flex-wrap lg:items-center">
          <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="Cari nama anak / No. RM / nama ibu" className="lg:w-72" />
          <Select
            value={f.kategori}
            onChange={(e) => setF({ kategori: e.target.value, page: "1" })}
            className="lg:w-48"
            aria-label="Kategori"
            options={[{ value: "", label: "Semua kategori" }, { value: "GIZI_BURUK", label: "Gizi buruk" }, { value: "GIZI_KURANG", label: "Gizi kurang" }, { value: "STUNTING", label: "Stunting" }]}
          />
          <Select value={f.tatalaksana} onChange={(e) => setF({ tatalaksana: e.target.value, page: "1" })} className="lg:w-48" aria-label="Tatalaksana" options={[{ value: "", label: "Semua tatalaksana" }, ...TATALAKSANA_GIZI]} />
          <Select value={f.keluaran} onChange={(e) => setF({ keluaran: e.target.value, page: "1" })} className="lg:w-44" aria-label="Keluaran" options={[{ value: "", label: "Semua keluaran" }, ...KELUARAN_GIZI]} />
          <div className="flex items-center gap-2">
            <Input type="date" value={f.dari} max={f.sampai || undefined} onChange={(e) => setF({ dari: e.target.value, page: "1" })} className="lg:w-40" aria-label="Dari tanggal ukur" />
            <span className="text-sm text-muted">s.d.</span>
            <Input type="date" value={f.sampai} min={f.dari || undefined} onChange={(e) => setF({ sampai: e.target.value, page: "1" })} className="lg:w-40" aria-label="Sampai tanggal ukur" />
          </div>
        </div>

        <DataTable<KasusAnak>
          rows={list.data?.data}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={list.refetch}
          rowKey={(r) => r.id}
          onRowClick={kelola ? (r) => setForm({ kasus: r }) : undefined}
          empty={<EmptyState title="Belum ada pengukuran" description={kelola ? "Klik “Catat pengukuran” untuk menambah data anak gizi buruk/kurang atau stunting." : "Tidak ada data pada filter ini."} />}
          columns={[
            { key: "tgl", header: "Tanggal ukur", cell: (r) => tanggal(r.tanggal_ukur), className: "whitespace-nowrap" },
            {
              key: "anak",
              header: "Anak",
              cell: (r) => (
                <div className="min-w-0">
                  <p className="font-semibold">{r.pasien_nama}</p>
                  <p className="text-xs text-muted">
                    RM {r.no_rm} · {jenisKelamin(r.jenis_kelamin)} · {r.umur_bulan} bln
                  </p>
                  {r.nama_ibu && <p className="text-xs text-subtle">Ibu: {r.nama_ibu}</p>}
                </div>
              ),
            },
            {
              key: "antro",
              header: "Antropometri",
              hideOnMobile: true,
              cell: (r) => (
                <div className="text-xs">
                  <p>{[fmtN(r.berat_kg, "kg"), fmtN(r.tinggi_cm, r.cara_ukur === "TERLENTANG" ? "cm (PB)" : "cm (TB)")].filter(Boolean).join(" · ")}</p>
                  <p className="text-muted">{[r.lila_cm != null && `LiLA ${fmtN(r.lila_cm, "cm")}`, r.edema !== "TIDAK" && `Edema ${r.edema}`].filter(Boolean).join(" · ") || "—"}</p>
                </div>
              ),
            },
            {
              key: "z",
              header: "Z BB/U · TB/U · BB/TB",
              hideOnMobile: true,
              cell: (r) => <span className="tabular whitespace-nowrap text-xs">{fmtZ(r.zs_bb_u)} · {fmtZ(r.zs_tb_u)} · {fmtZ(r.zs_bb_tb)}</span>,
            },
            {
              key: "status",
              header: "Status gizi",
              cell: (r) => (
                <div className="flex max-w-60 flex-wrap gap-1">
                  {r.gizi_buruk ? (
                    <Badge tone="danger" dot>
                      Gizi buruk
                    </Badge>
                  ) : r.status_bb_tb ? (
                    <Badge tone={r.status_bb_tb === "GIZI_BAIK" ? "success" : "warning"}>{LABEL_STATUS_GIZI[r.status_bb_tb]}</Badge>
                  ) : null}
                  {r.stunting ? <Badge tone="warning">{r.status_tb_u === "SANGAT_PENDEK" ? "Sangat pendek" : "Stunting"}</Badge> : null}
                  {r.komplikasi ? <Badge tone="danger">Komplikasi</Badge> : null}
                  {r.kriteria_gizi_buruk.length > 0 && <span className="w-full text-[11px] text-muted">{r.kriteria_gizi_buruk.join(", ")}</span>}
                </div>
              ),
            },
            { key: "tl", header: "Tatalaksana", hideOnMobile: true, cell: (r) => (r.tatalaksana === "RAWAT_INAP" ? "Rawat inap" : "Rawat jalan") },
            {
              key: "keluaran",
              header: "Keluaran",
              cell: (r) => (
                <div>
                  <Badge tone={TONE_KELUARAN[r.keluaran] ?? "neutral"}>{KELUARAN_GIZI.find((k) => k.value === r.keluaran)?.label ?? r.keluaran}</Badge>
                  {r.tanggal_keluar && <p className="mt-0.5 text-[11px] text-muted">{tanggal(r.tanggal_keluar)}</p>}
                  {r.dirujuk_ke && <p className="text-[11px] text-muted">→ {r.dirujuk_ke}</p>}
                </div>
              ),
            },
            ...(kelola
              ? [
                  {
                    key: "aksi",
                    header: "",
                    align: "right" as const,
                    cell: (r: KasusAnak) => (
                      <Button
                        size="icon-sm"
                        variant="danger-ghost"
                        aria-label={`Hapus pengukuran ${r.pasien_nama}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          return onHapus(r);
                        }}
                      >
                        <Trash2 />
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
        <Pagination meta={list.data?.meta} onPageChange={(page) => setF({ page: String(page) })} className="border-t border-border" />
      </Card>

      {form && <KasusAnakForm open onOpenChange={(o) => !o && setForm(null)} kasus={form.kasus} />}
    </div>
  );
}
