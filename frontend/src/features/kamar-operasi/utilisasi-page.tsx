"use client";

/**
 * UTILISASI KAMAR OPERASI — pemakaian ruang dalam jam operasional, ketepatan mulai kasus pertama,
 * turnover antar-kasus, pembatalan & penundaan, lembur, akurasi estimasi durasi.
 *   Utilisasi    = menit pasien di ruang (masuk → keluar OK) dalam jam buka–tutup ÷ menit tersedia
 *                  (hari operasional × jam blok × jumlah ruang).
 *   Kasus pertama tepat waktu = kasus elektif paling awal per ruang/hari masuk ≤ toleransi dari jadwal.
 *   Turnover     = jeda keluar kasus sebelumnya → masuk kasus berikutnya (ruang & hari sama, ≤ 180 menit).
 * Waktu masuk/keluar OK dari serah terima pra-operasi & tombol "Pasien keluar OK" (fallback mulai/selesai operasi).
 */
import { useState } from "react";
import Link from "next/link";
import { CalendarClock, CircleSlash, Clock, DoorOpen, Filter, Gauge, Printer, Timer } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka, jam, tanggal, toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field } from "@/components/ui/field";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { DataTable, type Column } from "@/components/ui/data-table";
import { ExportMenu } from "@/components/shared/export-menu";
import { GayaKertas } from "@/components/print/format-dokumen";
import { STATUS_OK, useRuangOk, useUtilisasi, type KasusUtilisasi, type RingkasUtilisasi, type Utilisasi } from "./api";
import { JadwalDrawer } from "./jadwal-drawer";

const DEFAULT = { dari: "", sampai: "", ruang_ok: "", jam_buka: "07:00", jam_tutup: "15:00", hari_kerja: "1-6", toleransi: "15" };
const HARI_KERJA = [
  { value: "1-5", label: "Senin–Jumat" },
  { value: "1-6", label: "Senin–Sabtu" },
  { value: "0-6", label: "Setiap hari" },
];
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "-" : `${angka(v, 1)}%`);
const mnt = (v: number | null | undefined) => (v === null || v === undefined ? "-" : `${angka(v, 0)} mnt`);
const jamMenit = (m: number) => (m >= 60 ? `${angka(m / 60, 1)} jam` : `${angka(m, 0)} mnt`);

export function UtilisasiOkPage() {
  const [url, setUrl] = useUrlState(DEFAULT);
  const [bawaan] = useState(() => ({ dari: toInputDate(new Date(Date.now() - 29 * 86_400_000)), sampai: toInputDate() }));
  const param = { ...url, dari: url.dari || bawaan.dari, sampai: url.sampai || bawaan.sampai };
  const { data, isLoading, error, refetch, isFetching } = useUtilisasi(param);
  const ruang = useRuangOk();
  const [detail, setDetail] = useState<number | null>(null);

  const kolom: Column<KasusUtilisasi>[] = [
    {
      key: "jadwal",
      header: "Jadwal",
      cell: (k) => (
        <div className="whitespace-nowrap">
          <p className="tabular font-semibold">
            {tanggal(k.tanggal_operasi)} {k.jam_mulai?.slice(0, 5) ?? ""}
          </p>
          <p className="text-xs text-muted">
            {k.kodebooking} · {k.ruang_nama}
          </p>
        </div>
      ),
    },
    {
      key: "tindakan",
      header: "Tindakan",
      cell: (k) => (
        <div className="min-w-0">
          <p className="font-semibold">{k.jenis_tindakan}</p>
          <p className="text-xs text-muted">{k.operator_nama}</p>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (k) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={STATUS_OK[k.status].tone}>{STATUS_OK[k.status].label}</Badge>
          {k.prioritas === "CITO" && <Badge tone="danger">CITO</Badge>}
          {Number(k.pernah_ditunda) === 1 && k.status !== "DITUNDA" && <Badge tone="warning">pernah ditunda</Badge>}
        </div>
      ),
    },
    {
      key: "ruang",
      header: "Masuk → keluar OK",
      hideOnMobile: true,
      cell: (k) => (
        <span className="tabular text-xs whitespace-nowrap">
          {jam(k.masuk_ok_at ?? k.mulai_at)} → {jam(k.keluar_ok_at ?? k.selesai_at)}
          {!k.keluar_ok_at && k.selesai_at && <span className="block text-warning">keluar OK belum dicatat</span>}
        </span>
      ),
    },
    { key: "rencana", header: "Rencana", align: "right", hideOnMobile: true, cell: (k) => mnt(k.durasi_rencana) },
    {
      key: "aktual",
      header: "Di ruang",
      align: "right",
      cell: (k) => (
        <span className={cn("tabular", k.durasi_ruang !== null && k.durasi_rencana && k.durasi_ruang > k.durasi_rencana * 1.25 && "font-semibold text-warning")}>{mnt(k.durasi_ruang)}</span>
      ),
    },
    {
      key: "telat",
      header: "Terlambat mulai",
      align: "right",
      hideOnMobile: true,
      cell: (k) => (k.terlambat_mulai === null ? "-" : <span className={cn("tabular", k.terlambat_mulai > (data?.periode.toleransi_menit ?? 15) && "font-semibold text-danger")}>{mnt(k.terlambat_mulai)}</span>),
    },
    { key: "lembur", header: "Luar jam", align: "right", hideOnMobile: true, cell: (k) => (k.menit_luar_jam ? mnt(k.menit_luar_jam) : "-") },
  ];

  const sheets = () => {
    if (!data) return [];
    const sub = `Periode ${tanggal(data.periode.dari)} – ${tanggal(data.periode.sampai)} · jam ${data.periode.jam_buka}–${data.periode.jam_tutup} · ${data.periode.hari_operasional} hari operasional`;
    const kolRuang = [
      { key: "ruang_nama", header: "Ruang" },
      { key: "dijadwalkan", header: "Dijadwalkan", format: "number" as const },
      { key: "terlaksana", header: "Terlaksana", format: "number" as const },
      { key: "batal", header: "Batal", format: "number" as const },
      { key: "persen_batal", header: "% batal", format: "number" as const },
      { key: "ditunda", header: "Ditunda", format: "number" as const },
      { key: "cito", header: "CITO", format: "number" as const },
      { key: "menit_tersedia", header: "Menit tersedia", format: "number" as const },
      { key: "menit_terpakai", header: "Menit terpakai", format: "number" as const },
      { key: "persen_utilisasi", header: "% utilisasi", format: "number" as const },
      { key: "menit_lembur", header: "Menit luar jam", format: "number" as const },
      { key: "persen_kasus_pertama_tepat", header: "% kasus pertama tepat waktu", format: "number" as const },
      { key: "turnover_median", header: "Turnover median (mnt)", format: "number" as const },
      { key: "durasi_rencana_rata", header: "Rata durasi rencana (mnt)", format: "number" as const },
      { key: "durasi_ruang_rata", header: "Rata durasi di ruang (mnt)", format: "number" as const },
    ];
    return [
      { name: "Per ruang", title: "Utilisasi Kamar Operasi", subtitle: sub, tanpaTotal: true, columns: kolRuang, rows: [{ ...data.ringkasan, ruang_nama: "SEMUA RUANG" }, ...data.per_ruang] },
      {
        name: "Pembatalan",
        title: "Pembatalan & Penundaan Operasi",
        subtitle: sub,
        tanpaTotal: true,
        columns: [
          { key: "kodebooking", header: "Kode booking" },
          { key: "tanggal_operasi", header: "Tanggal", format: "date" as const },
          { key: "ruang_nama", header: "Ruang" },
          { key: "jenis_tindakan", header: "Tindakan" },
          { key: "prioritas", header: "Prioritas" },
          { key: "status", header: "Status" },
          { key: "alasan", header: "Alasan" },
        ],
        rows: data.pembatalan,
      },
      {
        name: "Kasus",
        title: "Daftar Kasus Operasi",
        subtitle: sub,
        tanpaTotal: true,
        columns: [
          { key: "kodebooking", header: "Kode booking" },
          { key: "tanggal_operasi", header: "Tanggal", format: "date" as const },
          { key: "jam_mulai", header: "Jam rencana" },
          { key: "ruang_nama", header: "Ruang" },
          { key: "jenis_tindakan", header: "Tindakan" },
          { key: "operator_nama", header: "Operator" },
          { key: "prioritas", header: "Prioritas" },
          { key: "status", header: "Status" },
          { key: "masuk_ok_at", header: "Masuk OK" },
          { key: "mulai_at", header: "Mulai operasi" },
          { key: "selesai_at", header: "Selesai operasi" },
          { key: "keluar_ok_at", header: "Keluar OK" },
          { key: "durasi_rencana", header: "Durasi rencana (mnt)", format: "number" as const },
          { key: "durasi_ruang", header: "Durasi di ruang (mnt)", format: "number" as const },
          { key: "durasi_operasi", header: "Durasi operasi (mnt)", format: "number" as const },
          { key: "terlambat_mulai", header: "Terlambat mulai (mnt)", format: "number" as const },
          { key: "menit_luar_jam", header: "Menit luar jam", format: "number" as const },
        ],
        rows: data.daftar,
      },
    ];
  };

  return (
    <>
      <GayaKertas kode="ok-utilisasi" />
      <PageHeader
        breadcrumb={
          <Link href="/kamar-operasi" className="hover:text-fg print:hidden">
            Kamar Operasi
          </Link>
        }
        title="Utilisasi Kamar Operasi"
        description="Pemakaian ruang, ketepatan mulai kasus pertama, turnover, pembatalan & penundaan."
        actions={
          <div className="flex gap-2 print:hidden">
            <ExportMenu modul="ok-utilisasi" sheets={sheets} disabled={!data} />
            <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.print()} disabled={!data}>
              Cetak
            </Button>
          </div>
        }
      />
      <FilterUtilisasi key={JSON.stringify(url)} awal={{ ...url, dari: param.dari, sampai: param.sampai }} ruang={ruang.data ?? []} memuat={isFetching} onTerapkan={setUrl} />
      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : data ? (
        <>
          <p className="mb-3 text-sm text-muted">
            {tanggal(data.periode.dari)} – {tanggal(data.periode.sampai)} · {data.periode.hari_operasional} hari operasional · jam {data.periode.jam_buka}–{data.periode.jam_tutup} · toleransi kasus pertama {data.periode.toleransi_menit} menit
          </p>
          <Ringkasan r={data.ringkasan} />
          <Card padded={false} className="avoid-break mb-5">
            <CardHeader className="p-4 pb-0" title="Per ruang operasi" />
            <TabelRuang data={data} />
          </Card>
          {data.pembatalan.length > 0 && (
            <Card padded={false} className="avoid-break mb-5">
              <CardHeader className="p-4 pb-0" title={`Pembatalan & penundaan (${data.pembatalan.length})`} description="Penundaan elektif > 1 jam & pembatalan dihitung pada indikator mutu penundaan operasi elektif." />
              <div className="scrollbar-thin overflow-x-auto p-4">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th className="py-1.5">Tanggal</th>
                      <th>Ruang</th>
                      <th>Tindakan</th>
                      <th>Status</th>
                      <th>Alasan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pembatalan.map((b) => (
                      <tr key={b.id} className="cursor-pointer border-t border-border hover:bg-surface-2/50" onClick={() => setDetail(b.id)}>
                        <td className="py-1.5 whitespace-nowrap">
                          {tanggal(b.tanggal_operasi)}
                          <span className="block text-xs text-muted">{b.kodebooking}</span>
                        </td>
                        <td>{b.ruang_nama}</td>
                        <td>
                          {b.jenis_tindakan}
                          {b.prioritas === "CITO" && (
                            <Badge tone="danger" className="ml-1">
                              CITO
                            </Badge>
                          )}
                        </td>
                        <td>
                          <Badge tone={STATUS_OK[b.status].tone}>{b.status === "BATAL" || b.status === "DITUNDA" ? STATUS_OK[b.status].label : "Pernah ditunda"}</Badge>
                        </td>
                        <td className="text-muted">{b.alasan ?? "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          <Card padded={false}>
            <CardHeader className="p-4 pb-0" title={`Daftar kasus (${data.daftar.length})`} description="Klik baris untuk membuka detail operasi." />
            <DataTable columns={kolom} rows={data.daftar} rowKey={(k) => k.id} onRowClick={(k) => setDetail(k.id)} empty="Tidak ada jadwal operasi pada periode ini" />
          </Card>
        </>
      ) : null}
      <JadwalDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}

function FilterUtilisasi({
  awal,
  ruang,
  memuat,
  onTerapkan,
}: {
  awal: typeof DEFAULT;
  ruang: { id: number; nama: string }[];
  memuat: boolean;
  onTerapkan: (p: Partial<typeof DEFAULT>) => void;
}) {
  const [f, setF] = useState({ ...awal, toleransi: Number(awal.toleransi) as number | "" });
  const [salah, setSalah] = useState<string | null>(null);
  const terapkan = () => {
    if (!f.dari || !f.sampai) return setSalah("Isi rentang tanggal");
    if (f.sampai < f.dari) return setSalah("Tanggal akhir sebelum tanggal awal");
    if ((new Date(f.sampai).getTime() - new Date(f.dari).getTime()) / 86_400_000 > 92) return setSalah("Rentang maksimal 92 hari");
    if (!/^\d{2}:\d{2}$/.test(f.jam_buka) || !/^\d{2}:\d{2}$/.test(f.jam_tutup)) return setSalah("Format jam HH:mm");
    if (f.jam_tutup <= f.jam_buka) return setSalah("Jam tutup harus setelah jam buka");
    if (f.toleransi === "" || Number.isNaN(f.toleransi) || f.toleransi < 0 || f.toleransi > 120) return setSalah("Toleransi 0–120 menit");
    setSalah(null);
    onTerapkan({ ...f, toleransi: String(f.toleransi) });
  };
  return (
    <Card className="mb-5 print:hidden">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Field label="Dari">
          <Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} />
        </Field>
        <Field label="Sampai">
          <Input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />
        </Field>
        <Field label="Ruang">
          <Select value={f.ruang_ok} onChange={(e) => setF({ ...f, ruang_ok: e.target.value })} options={[{ value: "", label: "Semua ruang" }, ...ruang.map((r) => ({ value: String(r.id), label: r.nama }))]} />
        </Field>
        <Field label="Jam buka">
          <Input type="time" value={f.jam_buka} onChange={(e) => setF({ ...f, jam_buka: e.target.value })} />
        </Field>
        <Field label="Jam tutup">
          <Input type="time" value={f.jam_tutup} onChange={(e) => setF({ ...f, jam_tutup: e.target.value })} />
        </Field>
        <Field label="Hari operasional">
          <Select value={f.hari_kerja} onChange={(e) => setF({ ...f, hari_kerja: e.target.value })} options={HARI_KERJA} />
        </Field>
        <Field label="Toleransi mulai">
          <AngkaInput bulat value={f.toleransi} onChange={(v) => setF({ ...f, toleransi: v })} trailing="mnt" />
        </Field>
        <div className="flex items-end">
          <Button className="w-full" icon={<Filter />} loading={memuat} onClick={terapkan}>
            Tampilkan
          </Button>
        </div>
      </div>
      {salah && (
        <Alert tone="warning" className="mt-3">
          {salah}
        </Alert>
      )}
    </Card>
  );
}

function Ringkasan({ r }: { r: RingkasUtilisasi }) {
  const u = r.persen_utilisasi;
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard
        label="Utilisasi ruang"
        value={pct(u)}
        icon={<Gauge />}
        tone={u === null ? "primary" : u > 90 ? "danger" : u >= 60 ? "success" : "warning"}
        hint={`${jamMenit(r.menit_terpakai)} dari ${jamMenit(r.menit_tersedia)} tersedia`}
      />
      <StatCard label="Terlaksana / dijadwalkan" value={`${r.terlaksana} / ${r.dijadwalkan}`} icon={<CalendarClock />} hint={`${r.cito} CITO · ${r.berlangsung} berlangsung`} />
      <StatCard label="Pembatalan" value={pct(r.persen_batal)} icon={<CircleSlash />} tone="danger" hint={`${r.batal} batal · ${r.ditunda} ditunda`} />
      <StatCard
        label="Kasus pertama tepat waktu"
        value={pct(r.persen_kasus_pertama_tepat)}
        icon={<Clock />}
        tone={r.persen_kasus_pertama_tepat === null ? "primary" : r.persen_kasus_pertama_tepat >= 80 ? "success" : "warning"}
        hint={`${r.kasus_pertama_tepat} dari ${r.kasus_pertama} kasus pertama elektif`}
      />
      <StatCard label="Turnover (median)" value={mnt(r.turnover_median)} icon={<DoorOpen />} tone="info" hint={`Rata-rata ${mnt(r.turnover_rata)} · n=${r.turnover_n}`} />
      <StatCard label="Di luar jam operasional" value={jamMenit(r.menit_lembur)} icon={<Timer />} tone="accent" />
      <StatCard label="Rata durasi di ruang" value={mnt(r.durasi_ruang_rata)} hint={`Rencana ${mnt(r.durasi_rencana_rata)}`} />
      <StatCard
        label="Selisih durasi vs rencana"
        value={r.selisih_durasi_rata === null ? "-" : `${r.selisih_durasi_rata > 0 ? "+" : ""}${angka(r.selisih_durasi_rata, 1)} mnt`}
        tone={r.selisih_durasi_rata !== null && r.selisih_durasi_rata > 15 ? "warning" : "primary"}
        hint="Positif = estimasi durasi terlalu pendek"
      />
    </div>
  );
}

function TabelRuang({ data }: { data: Utilisasi }) {
  return (
    <div className="scrollbar-thin overflow-x-auto p-4">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="py-1.5">Ruang</th>
            <th className="w-48">Utilisasi</th>
            <th className="text-right">Terlaksana / jadwal</th>
            <th className="text-right">Batal</th>
            <th className="text-right">Ditunda</th>
            <th className="text-right">Kasus pertama tepat</th>
            <th className="text-right">Turnover median</th>
            <th className="text-right">Luar jam</th>
          </tr>
        </thead>
        <tbody>
          {data.per_ruang.map((r) => {
            const u = r.persen_utilisasi ?? 0;
            return (
              <tr key={r.ruang_ok} className="border-t border-border">
                <td className="py-2 font-semibold">{r.ruang_nama}</td>
                <td>
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                      <div className={cn("h-full rounded-full", u > 90 ? "bg-danger" : u >= 60 ? "bg-success" : "bg-warning")} style={{ width: `${Math.min(100, u)}%` }} />
                    </div>
                    <span className="tabular w-14 text-right text-xs font-semibold">{pct(r.persen_utilisasi)}</span>
                  </div>
                </td>
                <td className="tabular text-right">
                  {r.terlaksana} / {r.dijadwalkan}
                </td>
                <td className="tabular text-right">
                  {r.batal} <span className="text-xs text-muted">({pct(r.persen_batal)})</span>
                </td>
                <td className="tabular text-right">{r.ditunda}</td>
                <td className="tabular text-right">
                  {pct(r.persen_kasus_pertama_tepat)} <span className="text-xs text-muted">({r.kasus_pertama_tepat}/{r.kasus_pertama})</span>
                </td>
                <td className="tabular text-right">{mnt(r.turnover_median)}</td>
                <td className="tabular text-right">{jamMenit(r.menit_lembur)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
