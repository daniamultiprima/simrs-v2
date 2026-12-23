"use client";

/**
 * PORTAL ORANG TUA — grafik pertumbuhan & hasil skrining perkembangan anak (baca saja).
 * Data dari backend router tumbuh-kembang/portal.js yang dipasang modul portal di /api/v1/portal/tumbuh-kembang
 * (sesi portal; untuk anak lain lewat akses keluarga dengan hak RIWAYAT).
 *
 *   <PortalTumbuhKembang />
 */
import { useMemo, useState } from "react";
import { usePortalQuery } from "@/features/portal/portal-api";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs } from "@/components/ui/tabs";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { errorMessage } from "@/lib/api";
import { angka, tanggal as fmtTanggal } from "@/lib/format";
import { LineChart } from "lucide-react";
import { BadgeZ, GrafikKurva, sampaiBulanKurva, titikAnak, type SumberTitik } from "./grafik-pertumbuhan";
import { LABEL_INDIKATOR, teksUmur, type Indikator, type Kurva } from "./api";
import type { Tone } from "@/components/ui/badge";

type DataPortal = {
  pasien: { nama: string; jenis_kelamin: "L" | "P" | null; tanggal_lahir: string | null };
  umur_hari: number | null;
  umur_bulan: number | null;
  pengukuran: (SumberTitik & { cara_ukur: string | null; standar: string | null })[];
  skrining: { id: number; tanggal: string; jenis: string; jenis_label: string; umur_bulan: number; hasil: string; hasil_label: string; hasil_tone: Tone; rujuk: boolean; tindak_lanjut: string | null }[];
};

const TAB: Indikator[] = ["bb_u", "tb_u", "bb_tb", "imt_u", "lk_u"];

export function PortalTumbuhKembang() {
  const q = usePortalQuery<DataPortal>(["tumbuh-kembang"], "/tumbuh-kembang");
  const [tab, setTab] = useState<Indikator>("bb_u");
  const d = q.data;
  const rows = useMemo(() => d?.pengukuran ?? [], [d]);
  const akhir = rows[rows.length - 1];
  const ukur: "PB" | "TB" = (akhir?.umur_hari ?? d?.umur_hari ?? 0) < 731 ? "PB" : "TB";
  const sampai = sampaiBulanKurva(tab, Math.max(d?.umur_bulan ?? 0, ...rows.map((r) => r.umur_bulan)));
  const jk = d?.pasien.jenis_kelamin ?? null;
  const k = usePortalQuery<Kurva>(["tumbuh-kembang", "kurva", tab, jk ?? "-", ukur, sampai], `/tumbuh-kembang/kurva?${new URLSearchParams({ indikator: tab, jk: jk ?? "L", ukur, sampai_bulan: String(sampai) }).toString()}`, { enabled: Boolean(jk) });
  const titik = useMemo(() => titikAnak(rows, tab, ukur), [rows, tab, ukur]);

  if (q.isLoading) return <Card><Spinner /></Card>;
  if (q.error || !d) return <Card><ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader icon={<LineChart />} title="Grafik Pertumbuhan" description={`${d.pasien.nama} · umur ${teksUmur(d.umur_bulan)} · standar WHO (Permenkes 2/2020)`} />
        {!jk ? (
          <Alert tone="warning">Data jenis kelamin belum lengkap — hubungi pendaftaran rumah sakit.</Alert>
        ) : rows.length === 0 ? (
          <EmptyState title="Belum ada pengukuran" description="Hasil penimbangan & pengukuran anak di rumah sakit akan tampil di sini." />
        ) : (
          <div className="space-y-3">
            {akhir && (
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="text-muted">
                  Terakhir {fmtTanggal(akhir.tanggal)}: {akhir.bb_kg !== null ? `${angka(akhir.bb_kg, 2)} kg` : ""} {akhir.pb_tb_cm !== null ? `· ${angka(akhir.pb_tb_cm, 1)} cm` : ""}
                </span>
                {(["bb_u", "tb_u", "bb_tb", "imt_u"] as Indikator[]).map((i) => <BadgeZ key={i} label={LABEL_INDIKATOR[i]} h={akhir.indikator[i]} />)}
              </div>
            )}
            <Tabs value={tab} onValueChange={(v) => setTab(v as Indikator)} items={TAB.map((t) => ({ value: t, label: LABEL_INDIKATOR[t] }))} variant="pill" />
            {k.isLoading ? <Spinner /> : k.data ? <GrafikKurva kurva={k.data} titik={titik} indikator={tab} /> : <ErrorState message={errorMessage(k.error)} onRetry={() => k.refetch()} />}
            <p className="text-xs text-muted">Garis hijau = median (rata-rata anak sehat); oranye = batas −2/+2 SD; merah = −3/+3 SD. Konsultasikan hasil dengan dokter/bidan.</p>
          </div>
        )}
      </Card>
      <Card>
        <CardHeader title="Skrining Perkembangan" description="Hasil pemeriksaan perkembangan (Permenkes 66/2014)" />
        {d.skrining.length ? (
          <ul className="space-y-2">
            {d.skrining.map((s) => (
              <li key={s.id} className="rounded-xl border border-border p-3 text-sm">
                <p className="font-semibold">{s.jenis_label} · {fmtTanggal(s.tanggal)} · umur {teksUmur(s.umur_bulan)}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <Badge tone={s.hasil_tone}>{s.hasil_label}</Badge>
                  {s.rujuk && <Badge tone="danger">Perlu rujukan</Badge>}
                </div>
                {s.tindak_lanjut && <p className="mt-1 text-xs text-muted">{s.tindak_lanjut}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Belum ada skrining perkembangan" />
        )}
      </Card>
    </div>
  );
}
