"use client";

/**
 * DASHBOARD KEPATUHAN 5 MODUL SATUSEHAT (N1-05) — Encounter, Condition, Medication, Specimen (lab),
 * ImagingStudy per periode & unit, alarm, dan daftar kekurangan per kunjungan (apa yang belum
 * terkirim & alasannya). Backend: GET /satusehat/kepatuhan & /satusehat/kepatuhan/kekurangan.
 */
import Link from "next/link";
import { AlertTriangle, BellRing, CheckCircle2, ExternalLink, Info, ShieldCheck, Users } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka, tanggalJam, tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Meter } from "@/features/dashboard/charts-dasar";
import { MODUL_LABEL, useKekurangan, useKepatuhan, type KekuranganRow, type Modul, type RingkasModul } from "./b1-api";

const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));
const MODUL: Modul[] = ["ENCOUNTER", "CONDITION", "MEDICATION", "SPECIMEN", "IMAGINGSTUDY"];
const JENIS = [
  { value: "", label: "Semua jenis" },
  { value: "RJ", label: "Rawat jalan" },
  { value: "IGD", label: "IGD" },
  { value: "RI", label: "Rawat inap" },
];
const persenTeks = (p: number | null) => (p === null ? "-" : `${angka(p, 1)}%`);
const toneModul = (r: RingkasModul) => (r.persen === null ? "primary" : r.persen < 80 ? "danger" : r.persen < 95 ? "warning" : "success");

function KartuModul({ r }: { r: RingkasModul }) {
  return (
    <StatCard
      label={MODUL_LABEL[r.modul]}
      value={persenTeks(r.persen)}
      hint={r.wajib ? `${angka(r.terpenuhi)} dari ${angka(r.wajib)} kunjungan wajib` : "Tidak ada kunjungan wajib"}
      icon={r.persen !== null && r.persen >= 95 ? <CheckCircle2 /> : <AlertTriangle />}
      tone={toneModul(r)}
    />
  );
}

function DaftarKekurangan({ f, set }: { f: Record<string, string>; set: (p: Record<string, string>) => void }) {
  const { data, isLoading, error, refetch } = useKekurangan({ dari: f.dari, sampai: f.sampai, unit_id: f.unit, jenis: f.jenis, modul: f.modul, q: f.q, page: Number(f.page) });
  const columns: Column<KekuranganRow>[] = [
    {
      key: "kunjungan",
      header: "Kunjungan",
      cell: (r) => (
        <Link href={`/satusehat/kunjungan/${r.kunjungan_id}`} className="block hover:underline">
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">
            {r.no_registrasi} · RM {r.no_rm} · {r.jenis} · {r.unit_nama}
          </p>
          <p className="text-xs text-subtle">Pulang {tanggalJam(r.waktu_selesai)}</p>
        </Link>
      ),
    },
    {
      key: "modul",
      header: "Modul",
      hideOnMobile: true,
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          {MODUL.filter((m) => r.modul[m].wajib).map((m) => (
            <Badge key={m} tone={r.modul[m].ok ? "success" : "danger"} dot>
              {m === "IMAGINGSTUDY" ? "Imaging" : m.charAt(0) + m.slice(1).toLowerCase()}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      key: "alasan",
      header: "Yang belum terkirim & alasannya",
      cell: (r) => (
        <ul className="max-w-xl space-y-1.5 text-xs">
          {r.kekurangan.map((k) => (
            <li key={k.modul}>
              <p className="font-semibold text-danger">{MODUL_LABEL[k.modul]}</p>
              {k.alasan.map((a) => (
                <p key={a} className="text-muted">
                  • {a}
                </p>
              ))}
            </li>
          ))}
        </ul>
      ),
    },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={f.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. registrasi / RM / nama" />
        <Select value={f.modul} onChange={(e) => set({ modul: e.target.value, page: "1" })} className="w-56" aria-label="Modul">
          <option value="">Semua modul yang kurang</option>
          {MODUL.map((m) => (
            <option key={m} value={m}>
              {MODUL_LABEL[m]}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted">Buka kunjungan untuk melihat bundle, respons SATUSEHAT & tombol kirim ulang.</p>
      </div>
      <DataTable
        columns={columns}
        rows={data?.data}
        rowKey={(r) => r.kunjungan_id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        empty={<EmptyState icon={<CheckCircle2 />} title="Tidak ada kekurangan" description="Semua kunjungan pada filter ini sudah memenuhi 5 modul wajib." />}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
    </Card>
  );
}

export function KepatuhanPage() {
  const today = toInputDate();
  const [f, set] = useUrlState({ dari: hariLalu(29), sampai: today, unit: "", jenis: "", modul: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useKepatuhan({ dari: f.dari, sampai: f.sampai, unit_id: f.unit, jenis: f.jenis });

  return (
    <>
      <PageHeader
        title="Kepatuhan SATUSEHAT"
        description="Lima modul wajib RME terintegrasi SATUSEHAT: Encounter, Condition, Medication, Specimen, ImagingStudy."
        actions={
          <Link href="/satusehat" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-600 hover:underline">
            Antrean kirim <ExternalLink className="size-3.5" />
          </Link>
        }
      />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="Pulang dari">
          <Input type="date" value={f.dari} max={f.sampai} onChange={(e) => set({ dari: e.target.value, page: "1" })} />
        </Field>
        <Field label="Sampai">
          <Input type="date" value={f.sampai} min={f.dari} max={today} onChange={(e) => set({ sampai: e.target.value, page: "1" })} />
        </Field>
        <Field label="Jenis kunjungan">
          <Select value={f.jenis} options={JENIS} onChange={(e) => set({ jenis: e.target.value, page: "1" })} className="w-40" />
        </Field>
        <Field label="Unit" className="w-64">
          <Combobox<number> endpoint="/master/unit/options" value={f.unit ? Number(f.unit) : null} onChange={(v) => set({ unit: v ? String(v) : "", page: "1" })} placeholder="Semua unit" />
        </Field>
      </div>

      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="space-y-5">
          {data.alarm.length > 0 ? (
            <Card>
              <CardHeader title="Alarm" description="Butuh tindak lanjut agar data RME tidak tertinggal di SATUSEHAT." icon={<BellRing />} />
              <div className="space-y-2">
                {data.alarm.map((a) => (
                  <Alert key={a.kode} tone={a.tingkat === "KRITIS" ? "danger" : a.tingkat === "PERINGATAN" ? "warning" : "info"}>
                    {a.pesan}
                    {a.kode === "PASIEN_TANPA_NIK" && (
                      <>
                        {" "}
                        <Link href="/satusehat/pasien-tanpa-nik" className="font-semibold underline">
                          Lihat daftar
                        </Link>
                      </>
                    )}
                    {a.kode === "IMAGING_TERLAMBAT" && (
                      <>
                        {" "}
                        <Link href="/satusehat/imaging?is_status=MENUNGGU" className="font-semibold underline">
                          Pantau ImagingStudy
                        </Link>
                      </>
                    )}
                  </Alert>
                ))}
              </div>
            </Card>
          ) : (
            <Alert tone="success" title="Tidak ada alarm">
              Semua modul memenuhi target ≥ 95% pada periode ini.
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard label="Kunjungan pulang" value={angka(data.total_kunjungan)} icon={<Users />} />
            {data.ringkasan.map((r) => (
              <KartuModul key={r.modul} r={r} />
            ))}
          </div>

          <Card>
            <CardHeader title="Per unit layanan" description="Persentase kunjungan yang memenuhi tiap modul (hanya kunjungan yang wajib modul tersebut)." icon={<ShieldCheck />} />
            {data.per_unit.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th className="py-2 pr-3">Unit</th>
                      <th className="py-2 pr-3 text-right">Kunjungan</th>
                      {MODUL.map((m) => (
                        <th key={m} className="py-2 pr-3 text-right">
                          {MODUL_LABEL[m].split(" ")[0]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.per_unit.map((u) => (
                      <tr key={u.unit_id}>
                        <td className="py-2 pr-3 font-semibold">
                          <button type="button" className="text-left hover:underline" onClick={() => set({ unit: String(u.unit_id), page: "1" })}>
                            {u.unit}
                          </button>
                        </td>
                        <td className="tabular py-2 pr-3 text-right">{angka(u.total)}</td>
                        {u.modul.map((r) => (
                          <td key={r.modul} className={`tabular py-2 pr-3 text-right ${r.persen !== null && r.persen < 80 ? "font-semibold text-danger" : r.persen !== null && r.persen < 95 ? "text-warning" : ""}`}>
                            {persenTeks(r.persen)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-muted">Belum ada kunjungan pulang pada periode ini.</p>
            )}
          </Card>

          {data.per_hari.length > 0 && (
            <Card>
              <CardHeader title="Kelengkapan harian" description="Kunjungan yang memenuhi semua modul wajibnya." icon={<Info />} />
              <div className="space-y-3">
                {data.per_hari.map((h) => (
                  <Meter key={h.tanggal} value={h.lengkap} max={h.total} label={`${tanggalSingkat(h.tanggal)} — ${angka(h.lengkap)}/${angka(h.total)} (${persenTeks(h.persen)})`} tone={(h.persen ?? 0) < 80 ? "warning" : "primary"} />
                ))}
              </div>
            </Card>
          )}

          <div>
            <h2 className="mb-3 text-base font-bold">Daftar kekurangan per kunjungan</h2>
            <DaftarKekurangan f={f} set={set} />
          </div>
        </div>
      )}
    </>
  );
}
