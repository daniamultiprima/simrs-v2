"use client";

/**
 * KAMAR OPERASI — papan jadwal harian per ruang OK (+ status checklist pra-operasi & WHO),
 * tautan ke laporan utilisasi, dan telusur paket steril CSSD → pasien.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarPlus, ChartColumn, ChevronLeft, ChevronRight, PackageSearch, ShieldCheck } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggalHari, toInputDate, parseDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { SearchInput } from "@/components/ui/search-input";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { STATUS_OK, STATUS_PRA_OP, statusPraOp, useJadwalList, useRuangOk, type JadwalOperasi } from "./api";
import { JadwalForm } from "./jadwal-form";
import { JadwalDrawer } from "./jadwal-drawer";
import { TelusurPaketDialog } from "./telusur-paket";

function geserHari(tgl: string, n: number) {
  const d = parseDate(tgl) ?? new Date();
  d.setDate(d.getDate() + n);
  return toInputDate(d);
}

function KartuOperasi({ j, onClick }: { j: JadwalOperasi; onClick: () => void }) {
  const s = STATUS_OK[j.status];
  const ceklist = (["sign_in", "time_out", "sign_out"] as const).filter((f) => j.checklist_status[f]).length;
  return (
    <button onClick={onClick} className={cn("w-full rounded-xl border bg-surface p-3 text-left shadow-soft transition hover:border-primary-300", j.prioritas === "CITO" ? "border-danger/50" : "border-border", j.status === "BATAL" && "opacity-60")}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="tabular text-sm font-extrabold">{j.jam_mulai?.slice(0, 5) ?? "--:--"}</span>
        <Badge tone={s.tone} dot>
          {s.label}
        </Badge>
      </div>
      <p className="line-clamp-2 text-sm font-semibold">{j.jenis_tindakan}</p>
      <p className="truncate text-xs text-muted">
        {j.pasien_nama} · RM {j.no_rm}
      </p>
      <p className="truncate text-xs text-muted">{j.operator_nama}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {j.prioritas === "CITO" && <Badge tone="danger">CITO</Badge>}
        {j.is_sc_emergensi ? <Badge tone="danger">SC</Badge> : null}
        {j.alergi && <Badge tone="danger">Alergi</Badge>}
        <Badge tone={ceklist === 3 ? "success" : "neutral"}>
          <ShieldCheck className="size-3" /> {ceklist}/3
        </Badge>
        {!["SELESAI", "BATAL"].includes(j.status) && <Badge tone={STATUS_PRA_OP[statusPraOp(j.pra_operasi)].tone}>{STATUS_PRA_OP[statusPraOp(j.pra_operasi)].label}</Badge>}
      </div>
    </button>
  );
}

export function OkPage() {
  const { can } = useAuth();
  const [tgl, setTgl] = useState(toInputDate());
  const [ruangId, setRuangId] = useState("");
  const [q, setQ] = useState("");
  const [form, setForm] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const [telusur, setTelusur] = useState(false);
  const ruang = useRuangOk();
  const { data, isLoading, error, refetch } = useJadwalList({ tanggal: tgl, ruang_ok: ruangId || undefined, q: q || undefined });

  const perRuang = useMemo(() => {
    const list = ruang.data?.filter((r) => !ruangId || String(r.id) === ruangId) ?? [];
    return list.map((r) => ({ ...r, jadwal: (data ?? []).filter((j) => j.ruang_ok === r.id) }));
  }, [ruang.data, data, ruangId]);

  const hitung = (s: string[]) => (data ?? []).filter((j) => s.includes(j.status)).length;

  return (
    <>
      <PageHeader
        title="Kamar Operasi"
        description="Jadwal operasi, checklist keselamatan bedah WHO, laporan operasi & anestesi."
        actions={
          <>
            <Button variant="outline" icon={<PackageSearch />} onClick={() => setTelusur(true)}>
              Telusur paket steril
            </Button>
            <Link href="/kamar-operasi/utilisasi" className="inline-flex h-10 items-center gap-2 rounded-lg border border-border-strong bg-surface px-4 text-sm font-semibold text-fg hover:bg-surface-2 [&_svg]:size-4">
              <ChartColumn /> Utilisasi
            </Link>
            {can("ok.jadwal") && (
              <Button icon={<CalendarPlus />} onClick={() => setForm(true)}>
                Jadwalkan Operasi
              </Button>
            )}
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Terjadwal" value={hitung(["DIJADWALKAN", "PERSIAPAN"])} tone="info" />
        <StatCard label="Berlangsung" value={hitung(["BERLANGSUNG"])} tone="primary" />
        <StatCard label="Selesai" value={hitung(["SELESAI"])} tone="success" />
        <StatCard label="Ditunda / batal" value={hitung(["DITUNDA", "BATAL"])} tone="warning" />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" aria-label="Hari sebelumnya" onClick={() => setTgl(geserHari(tgl, -1))}>
              <ChevronLeft />
            </Button>
            <Input type="date" value={tgl} onChange={(e) => setTgl(e.target.value || toInputDate())} className="w-44" />
            <Button variant="ghost" size="icon" aria-label="Hari berikutnya" onClick={() => setTgl(geserHari(tgl, 1))}>
              <ChevronRight />
            </Button>
          </div>
          <span className="text-sm font-semibold text-muted">{tanggalHari(tgl)}</span>
          <Select value={ruangId} onChange={(e) => setRuangId(e.target.value)} className="w-48" options={[{ value: "", label: "Semua ruang" }, ...(ruang.data ?? []).map((r) => ({ value: r.id, label: r.nama }))]} />
          <SearchInput value={q} onChange={setQ} placeholder="Cari pasien / tindakan / kode booking" className="sm:ml-auto" />
        </div>
        <div className="p-4">
          {isLoading || ruang.isLoading ? (
            <Spinner />
          ) : error ? (
            <ErrorState message={errorMessage(error)} onRetry={refetch} />
          ) : !perRuang.length ? (
            <EmptyState title="Belum ada ruang operasi" description="Tambahkan unit berjenis OK di Master Data → Unit." />
          ) : (
            <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(260px, 1fr))` }}>
              {perRuang.map((r) => (
                <section key={r.id} className="rounded-2xl bg-surface-2/60 p-3">
                  <header className="mb-3 flex items-center justify-between">
                    <p className="font-bold">{r.nama}</p>
                    <Badge>{r.jadwal.length} operasi</Badge>
                  </header>
                  <div className="space-y-2">
                    {r.jadwal.length ? r.jadwal.map((j) => <KartuOperasi key={j.id} j={j} onClick={() => setDetail(j.id)} />) : <p className="py-6 text-center text-sm text-subtle">Kosong</p>}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </Card>
      <JadwalForm open={form} onOpenChange={setForm} onSaved={(j) => { setTgl(j.tanggal_operasi); setDetail(j.id); }} />
      <JadwalDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
      <TelusurPaketDialog
        open={telusur}
        onOpenChange={setTelusur}
        onBukaJadwal={(id) => {
          setTelusur(false);
          setDetail(id);
        }}
      />
    </>
  );
}
