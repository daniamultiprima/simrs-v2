"use client";

/**
 * KAMAR & PENILAIAN KRIS — daftar kamar unit rawat dengan atribut KRIS, jumlah TT/JKN dan
 * peringatan data; detail kamar: atribut, alokasi TT JKN per bed, riwayat penilaian 12 kriteria
 * (cetak + bukti foto).
 */
import { useState } from "react";
import { toast } from "sonner";
import { BedDouble, ChevronDown, ClipboardCheck, Printer, Settings2, ShieldCheck, TriangleAlert } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Select, Switch } from "@/components/ui/input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { LABEL_ISOLASI, LABEL_JK, LABEL_USIA, STATUS_KRIS, useKamarKris, useKamarKrisDetail, useKriteria, useKrisAction, useUnitRawat, type KamarKris, type KamarKrisDetail, type Penilaian } from "./api";
import { AtributDialog } from "./atribut-dialog";
import { PenilaianDialog, cetakPenilaian } from "./penilaian-dialog";

const STATUS_BED: Record<string, string> = { KOSONG: "Kosong", TERISI: "Terisi", DIBERSIHKAN: "Dibersihkan", DIPESAN: "Dipesan", RUSAK: "Rusak" };

function pembagian(k: Pick<KamarKris, "peruntukan_jk" | "peruntukan_usia" | "is_isolasi" | "jenis_isolasi">) {
  return [LABEL_JK[k.peruntukan_jk], LABEL_USIA[k.peruntukan_usia], k.is_isolasi ? `Isolasi${k.jenis_isolasi ? ` ${LABEL_ISOLASI[k.jenis_isolasi].toLowerCase()}` : ""}` : null].filter(Boolean).join(" · ");
}

function SkorKris({ k }: { k: Pick<KamarKris, "kris_status_efektif" | "kris_skor" | "kris_dinilai_at"> }) {
  return (
    <div>
      <StatusBadge status={k.kris_status_efektif} map={STATUS_KRIS} />
      {k.kris_status_efektif !== "DIKECUALIKAN" && k.kris_skor != null && (
        <p className="mt-1 text-xs text-muted">
          Skor {k.kris_skor}/12{k.kris_dinilai_at ? ` · ${tanggal(k.kris_dinilai_at)}` : ""}
        </p>
      )}
    </div>
  );
}

function PenilaianItem({ p, kriteria, kelola }: { p: Penilaian; kriteria: { kode: string; label: string }[]; kelola: boolean }) {
  const [buka, setBuka] = useState(false);
  const belum = kriteria.filter((k) => !p.hasil[k.kode]?.memenuhi);
  return (
    <li className="rounded-xl border border-border">
      <button type="button" className="flex w-full items-center gap-3 p-3 text-left" aria-expanded={buka} onClick={() => setBuka(!buka)}>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {tanggal(p.tanggal)} · skor {p.skor}/12
          </p>
          <p className="truncate text-xs text-muted">
            {p.penilai}
            {p.dibuat_oleh ? ` · dicatat ${p.dibuat_oleh}` : ""}
          </p>
        </div>
        <Badge tone={p.memenuhi ? "success" : "warning"}>{p.memenuhi ? "Memenuhi" : `${belum.length} belum`}</Badge>
        <ChevronDown className={cn("size-4 shrink-0 text-subtle transition-transform", buka && "rotate-180")} />
      </button>
      {buka && (
        <div className="space-y-3 border-t border-border p-3">
          <ul className="grid gap-1 text-sm">
            {kriteria.map((k) => {
              const h = p.hasil[k.kode];
              return (
                <li key={k.kode} className="flex gap-2">
                  <span className={cn("w-10 shrink-0 font-semibold", h?.memenuhi ? "text-success" : "text-danger")}>{k.kode}</span>
                  <span className="min-w-0">
                    {k.label}
                    {!h?.memenuhi && <span className="font-semibold text-danger"> — belum</span>}
                    {h?.catatan && <span className="block text-xs text-muted">{h.catatan}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {p.catatan && <p className="text-sm text-muted">Catatan: {p.catatan}</p>}
          <Button size="sm" variant="outline" icon={<Printer />} onClick={() => cetakPenilaian(p.id)}>
            Cetak
          </Button>
          <LampiranPanel entitas="kamar_kris_penilaian" entitasId={p.id} canUpload={kelola} canDelete={kelola} title="Bukti foto / dokumen" jenisOptions={kriteria.map((k) => `${k.kode} — ${k.label}`)} />
        </div>
      )}
    </li>
  );
}

function AlokasiJkn({ k, kelola }: { k: KamarKrisDetail; kelola: boolean }) {
  const action = useKrisAction();
  const ubah = async (alokasi_jkn: boolean, bed_ids?: number[]) => {
    try {
      const r = (await action.mutateAsync({ method: "put", path: `/kris/kamar/${k.id}/alokasi-jkn`, body: { alokasi_jkn, bed_ids } })) as { diubah: number };
      toast.success(`${r.diubah} TT ${alokasi_jkn ? "dialokasikan untuk JKN" : "dikeluarkan dari alokasi JKN"}`);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold">Alokasi TT JKN</h3>
          <p className="text-xs text-muted">
            {k.tt_jkn} dari {k.jumlah_tt} TT untuk peserta JKN · dibaca Aplicares & skor sarana TT
          </p>
        </div>
        {kelola && k.beds.length > 0 && (
          <div className="flex gap-2">
            <Button size="xs" variant="outline" disabled={action.isPending || k.tt_jkn === k.jumlah_tt} onClick={() => ubah(true)}>
              Semua JKN
            </Button>
            <Button size="xs" variant="ghost" disabled={action.isPending || k.tt_jkn === 0} onClick={() => ubah(false)}>
              Semua non-JKN
            </Button>
          </div>
        )}
      </div>
      {!k.beds.length ? (
        <p className="text-sm text-muted">Kamar belum memiliki TT aktif.</p>
      ) : (
        <ul className="divide-y divide-border">
          {k.beds.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 py-2">
              <span className="flex items-center gap-2 text-sm">
                <BedDouble className="size-4 text-subtle" />
                <b>{b.kode}</b>
                <span className="text-xs text-muted">{STATUS_BED[b.status] ?? b.status}</span>
              </span>
              <Switch checked={Boolean(b.alokasi_jkn)} disabled={!kelola || action.isPending} onChange={(v) => ubah(v, [b.id])} label={<span className="text-xs">{b.alokasi_jkn ? "JKN" : "Non-JKN"}</span>} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function KamarDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const kelola = can("kris.kelola");
  const kriteria = useKriteria();
  const { data: k, isLoading, error, refetch } = useKamarKrisDetail(id);
  const [atribut, setAtribut] = useState(false);
  const [nilai, setNilai] = useState(false);
  const daftarKriteria = kriteria.data?.kriteria ?? [];

  return (
    <>
      <Drawer
        open={id != null}
        onOpenChange={(o) => !o && onClose()}
        title={k ? `${k.nama} (${k.kode})` : "Kamar"}
        description={k ? `${k.unit_nama} · ${k.unit_jenis_label} · ${k.kelas_nama}` : undefined}
        footer={
          k && kelola ? (
            <>
              <Button variant="outline" icon={<Settings2 />} onClick={() => setAtribut(true)}>
                Ubah atribut
              </Button>
              {k.kris_status_efektif !== "DIKECUALIKAN" && (
                <Button icon={<ClipboardCheck />} onClick={() => setNilai(true)}>
                  Penilaian 12 kriteria
                </Button>
              )}
            </>
          ) : null
        }
      >
        {error ? (
          <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
        ) : isLoading || !k ? (
          <Spinner />
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={k.kris_status_efektif} map={STATUS_KRIS} />
              {k.kris_peruntukan ? <Badge tone="primary">Ruang KRIS</Badge> : <Badge>Bukan ruang KRIS</Badge>}
              {k.kris_skor != null && k.kris_status_efektif !== "DIKECUALIKAN" && <Badge tone="neutral">Skor {k.kris_skor}/12</Badge>}
            </div>
            {k.peringatan.length > 0 && (
              <Alert tone="warning" title="Perlu ditindaklanjuti">
                <ul className="list-disc pl-4">
                  {k.peringatan.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {k.kris_status_efektif === "DIKECUALIKAN" && k.alasan_kecuali && <Alert tone="info">{k.alasan_kecuali}</Alert>}
            <Card>
              <DescList
                items={[
                  { label: "TT aktif / kapasitas", value: `${k.jumlah_tt} TT${k.kapasitas_maks ? ` / maks ${k.kapasitas_maks}` : ""} · ${k.tt_terisi} terisi` },
                  { label: "Pembagian ruang", value: pembagian(k) },
                  { label: "Tekanan negatif", value: k.tekanan_negatif ? "Ya" : "Tidak" },
                  { label: "Penilaian terakhir", value: k.kris_dinilai_at ? tanggal(k.kris_dinilai_at) : "Belum pernah" },
                ]}
              />
            </Card>
            <AlokasiJkn k={k} kelola={kelola} />
            <section>
              <h3 className="mb-2 text-sm font-bold">Riwayat penilaian 12 kriteria</h3>
              {!k.penilaian.length ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted">Belum ada penilaian.</p>
              ) : (
                <ul className="space-y-2">
                  {k.penilaian.map((p) => (
                    <PenilaianItem key={p.id} p={p} kriteria={daftarKriteria} kelola={kelola} />
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </Drawer>
      {k && atribut && <AtributDialog kamar={k} onClose={() => setAtribut(false)} />}
      {k && nilai && <PenilaianDialog kamar={k} onClose={() => setNilai(false)} />}
    </>
  );
}

export function KamarTab({ status, onStatus, unit, onUnit, onBuka }: { status: string; onStatus: (s: string) => void; unit: string; onUnit: (u: string) => void; onBuka: (id: number) => void }) {
  const [q, setQ] = useState("");
  const units = useUnitRawat();
  const { data, isLoading, error, refetch } = useKamarKris({ unit_id: unit, status, q });

  const kolom: Column<KamarKris>[] = [
    { key: "kamar", header: "Kamar", cell: (k) => <div><p className="font-semibold">{k.nama}</p><p className="text-xs text-muted">{k.kode} · {k.kelas_nama}</p></div> },
    { key: "unit", header: "Ruang", hideOnMobile: true, cell: (k) => <div><p>{k.unit_nama}</p><p className="text-xs text-muted">{k.unit_jenis_label}</p></div> },
    {
      key: "tt",
      header: "TT",
      align: "right",
      cell: (k) => (
        <div className="tabular text-right">
          <p className="font-semibold">
            {k.jumlah_tt}
            {k.kapasitas_maks ? <span className="text-xs font-normal text-muted"> / {k.kapasitas_maks}</span> : null}
          </p>
          <p className="text-xs text-muted">JKN {k.tt_jkn}</p>
        </div>
      ),
    },
    { key: "pembagian", header: "Pembagian ruang", hideOnMobile: true, cell: (k) => <span className="text-sm">{pembagian(k)}</span> },
    { key: "kris", header: "KRIS", cell: (k) => <div className="flex flex-col items-start gap-1">{k.kris_peruntukan ? <Badge tone="primary">Ruang KRIS</Badge> : null}<SkorKris k={k} /></div> },
    {
      key: "peringatan",
      header: "",
      align: "right",
      cell: (k) =>
        k.peringatan.length ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-warning" title={k.peringatan.join("\n")}>
            <TriangleAlert className="size-4" /> {k.peringatan.length}
          </span>
        ) : null,
    },
  ];

  return (
    <Card padded={false}>
      <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:flex-wrap sm:items-center">
        <Select aria-label="Ruang" className="sm:w-60" value={unit} onChange={(e) => onUnit(e.target.value)} placeholder="Semua ruang" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
        <Select aria-label="Status KRIS" className="sm:w-52" value={status} onChange={(e) => onStatus(e.target.value)} placeholder="Semua status" options={Object.entries(STATUS_KRIS).map(([value, v]) => ({ value, label: v.label }))} />
        <SearchInput value={q} onChange={setQ} placeholder="Nama / kode kamar / ruang" className="sm:w-72" />
      </div>
      <DataTable
        columns={kolom}
        rows={data}
        rowKey={(k) => k.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        onRowClick={(k) => onBuka(k.id)}
        empty={<EmptyState icon={<ShieldCheck />} title="Tidak ada kamar" description={status || q || unit ? "Ubah filter untuk melihat kamar lain." : "Tambahkan kamar unit rawat di Master Data."} />}
      />
    </Card>
  );
}
