"use client";

/**
 * DASHBOARD — ringkasan pelayanan hari ini. Diperbarui otomatis tiap 60 detik.
 * Kartu & aksi cepat menyesuaikan izin pengguna.
 */
import Link from "next/link";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Ambulance, BedDouble, CalendarPlus, Clock, ListOrdered, Stethoscope, Table2, UserPlus, Users, Wallet } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggalHari } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, StatCard } from "@/components/ui/card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { MenuIcon } from "@/components/layout/menu-icon";
import type { MenuGroup } from "@/lib/types";
import { Meter, useSeriesColors } from "./charts-dasar";
import { HBarChart, preloadCharts, TrendChart } from "./charts-lazy";

type Ringkasan = {
  tanggal: string;
  kunjungan: Record<"RJ" | "IGD" | "RI", { total: number; menunggu: number; dilayani: number; selesai: number; baru: number }>;
  total_hari_ini: number;
  menunggu: number;
  dilayani: number;
  antrean_aktif: number;
  ri_aktif: number;
  bed: { total: number; terisi: number; kosong: number; dibersihkan: number };
  tren_14_hari: { tanggal: string; RJ: number; IGD: number; RI: number }[];
  top_diagnosa: { kode: string; nama: string; n: number }[];
  penjamin: { nama: string; jenis: string; n: number }[];
  pendapatan: { diterima: number; transaksi: number } | null;
};

function sapaan() {
  const h = new Date().getHours();
  return h < 11 ? "Selamat pagi" : h < 15 ? "Selamat siang" : h < 18 ? "Selamat sore" : "Selamat malam";
}

/** Nama panggilan untuk sapaan: lewati gelar depan ("dr. Budi" → "Budi", "apt. Fajar" → "Fajar"). */
function namaPanggilan(nama?: string | null) {
  const kata = (nama ?? "").split(/\s+/).filter(Boolean);
  const depan = kata.find((k) => !/\.$/.test(k) && !/^(ns|bd|apt|dr|drg|hj?|prof)\.?$/i.test(k));
  return (depan ?? kata[0] ?? "").replace(/,$/, "");
}

const tglPendek = (s: string) => {
  const [, m, d] = s.split("-");
  return `${Number(d)}/${Number(m)}`;
};

/**
 * Pengguna TANPA izin dashboard.lihat tetap mendarat di /dashboard setelah login.
 * Alih-alih galat "tidak memiliki akses", tampilkan pintasan ke menu miliknya.
 */
function MenuPintasan({ groups }: { groups: MenuGroup[] }) {
  const items = groups.flatMap((g) => g.items).filter((i) => i.href !== "/dashboard");
  if (!items.length) {
    return (
      <Card>
        <EmptyState title="Belum ada menu untuk akun Anda" description="Hubungi admin agar peran / izin akun Anda diatur." />
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader title="Menu Anda" description="Pilih modul untuk mulai bekerja." />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {items.map((i) => (
          <Link
            key={i.kode}
            href={i.href}
            target={i.eksternal ? "_blank" : undefined}
            rel={i.eksternal ? "noopener noreferrer" : undefined}
            className="flex items-center gap-3 rounded-xl border border-border px-4 py-3 text-sm font-semibold transition-colors hover:border-primary-300 hover:bg-surface-2"
          >
            <MenuIcon name={i.ikon} className="size-4.5 shrink-0 text-primary-600 dark:text-primary-300" />
            <span className="min-w-0 truncate">{i.label}</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}

export function DashboardPage() {
  const { user, can } = useAuth();
  const colors = useSeriesColors();
  const bolehLihat = can("dashboard.lihat");
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["dashboard", "ringkasan"],
    queryFn: () => api.get<Ringkasan>("/dashboard/ringkasan"),
    refetchInterval: 60_000,
    enabled: bolehLihat,
  });
  // Unduh modul grafik (recharts) paralel dengan request ringkasan — bukan setelahnya.
  useEffect(() => {
    if (bolehLihat) preloadCharts();
  }, [bolehLihat]);

  const quick = [
    { href: "/pendaftaran/baru", label: "Daftarkan pasien", icon: CalendarPlus, izin: "pendaftaran.tambah" },
    { href: "/antrean", label: "Antrean", icon: ListOrdered, izin: "antrean.lihat" },
    { href: "/rawat-jalan", label: "Rawat jalan", icon: Stethoscope, izin: "rawat_jalan.lihat" },
    { href: "/igd", label: "Gawat darurat", icon: Ambulance, izin: "igd.lihat" },
    { href: "/rawat-inap", label: "Rawat inap", icon: BedDouble, izin: "rawat_inap.lihat" },
    { href: "/kasir", label: "Kasir", icon: Wallet, izin: "kasir.lihat" },
  ].filter((q) => can(q.izin));

  const totalPenjamin = data?.penjamin.reduce((a, p) => a + p.n, 0) ?? 0;
  const bor = data?.bed.total ? data.bed.terisi / data.bed.total : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted">{tanggalHari(new Date())}</p>
          <h1 className="text-2xl font-extrabold tracking-tight">
            {sapaan()}, {namaPanggilan(user?.nama)} 👋
          </h1>
        </div>
        {quick.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {quick.map((q) => (
              <Link key={q.href} href={q.href} className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold shadow-soft transition-colors hover:border-primary-300 hover:text-primary-700 dark:hover:text-primary-300">
                <q.icon className="size-4" /> {q.label}
              </Link>
            ))}
          </div>
        )}
      </div>

      {!bolehLihat ? (
        <MenuPintasan groups={user?.menu ?? []} />
      ) : error ? (
        <Card>
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {isLoading || !data ? (
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[104px] rounded-2xl" />)
            ) : (
              <>
                <StatCard label="Kunjungan hari ini" value={angka(data.total_hari_ini)} hint={`RJ ${angka(data.kunjungan.RJ.total)} · IGD ${angka(data.kunjungan.IGD.total)} · RI ${angka(data.kunjungan.RI.total)}`} icon={<Users />} />
                <StatCard label="Menunggu dilayani" value={angka(data.menunggu)} hint={`${angka(data.dilayani)} sedang dilayani · ${angka(data.antrean_aktif)} di antrean`} icon={<Clock />} tone="warning" />
                <StatCard label="Pasien rawat inap" value={angka(data.ri_aktif)} hint={`${angka(data.bed.kosong)} tempat tidur kosong dari ${angka(data.bed.total)}`} icon={<BedDouble />} tone="info" />
                {data.pendapatan ? (
                  <StatCard label="Penerimaan kas hari ini" value={rupiah(data.pendapatan.diterima)} hint={`${angka(data.pendapatan.transaksi)} transaksi`} icon={<Wallet />} tone="success" />
                ) : (
                  <StatCard label="Pasien baru hari ini" value={angka(data.kunjungan.RJ.baru + data.kunjungan.IGD.baru + data.kunjungan.RI.baru)} icon={<UserPlus />} tone="success" />
                )}
              </>
            )}
          </div>

          <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
            <Card>
              <CardHeader title="Tren kunjungan 14 hari" description="Jumlah kunjungan per hari menurut jenis pelayanan" />
              {data ? (
                <TrendChart
                  data={data.tren_14_hari}
                  x="tanggal"
                  xFormat={tglPendek}
                  series={[
                    { key: "RJ", label: "Rawat jalan" },
                    { key: "IGD", label: "Gawat darurat" },
                    { key: "RI", label: "Rawat inap" },
                  ]}
                />
              ) : (
                <Skeleton className="h-[280px]" />
              )}
              {/* Tampilan tabel (aksesibilitas & kontras) */}
              {data && (
                <details className="mt-3 text-sm">
                  <summary className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted hover:text-fg">
                    <Table2 className="size-3.5" /> Lihat sebagai tabel
                  </summary>
                  <div className="scrollbar-thin mt-2 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-muted">
                          <th className="py-1 text-left">Tanggal</th>
                          <th className="py-1 text-right">RJ</th>
                          <th className="py-1 text-right">IGD</th>
                          <th className="py-1 text-right">RI</th>
                        </tr>
                      </thead>
                      <tbody className="tabular">
                        {data.tren_14_hari.map((d) => (
                          <tr key={d.tanggal} className="border-t border-border">
                            <td className="py-1">{tglPendek(d.tanggal)}</td>
                            <td className="py-1 text-right">{d.RJ}</td>
                            <td className="py-1 text-right">{d.IGD}</td>
                            <td className="py-1 text-right">{d.RI}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </Card>

            <Card>
              <CardHeader title="Tempat tidur" description="Keterisian rawat inap & ICU saat ini" />
              {data ? (
                <div className="space-y-5">
                  <div className="flex items-end gap-2">
                    <span className="tabular text-4xl font-extrabold tracking-tight">{Math.round(bor * 100)}%</span>
                    <span className="pb-1 text-sm text-muted">terisi</span>
                  </div>
                  <Meter value={data.bed.terisi} max={data.bed.total} tone={bor > 0.9 ? "danger" : bor > 0.8 ? "warning" : "primary"} />
                  <dl className="grid grid-cols-3 gap-2 text-center">
                    {[
                      ["Terisi", data.bed.terisi],
                      ["Kosong", data.bed.kosong],
                      ["Dibersihkan", data.bed.dibersihkan],
                    ].map(([k, n]) => (
                      <div key={k} className="flex flex-col-reverse rounded-xl bg-surface-2 py-2">
                        {/* <dt> sebelum <dd> (urutan semantik untuk pembaca layar); tampilan dibalik CSS. */}
                        <dt className="text-xs text-muted">{k}</dt>
                        <dd className="tabular text-lg font-extrabold">{n}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : (
                <Skeleton className="h-40" />
              )}
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader title="5 diagnosis terbanyak" description="Diagnosis utama bulan ini" />
              {data?.top_diagnosa.length ? (
                <HBarChart data={data.top_diagnosa.map((d) => ({ ...d, label: `${d.kode} ${d.nama}` }))} label="label" value="n" labelWidth={200} />
              ) : (
                <p className="py-8 text-center text-sm text-muted">{data ? "Belum ada diagnosis bulan ini" : "Memuat..."}</p>
              )}
            </Card>
            <Card>
              <CardHeader title="Penjamin hari ini" description="Proporsi kunjungan menurut cara bayar" />
              {data?.penjamin.length ? (
                <ul className="space-y-3">
                  {data.penjamin.map((p) => {
                    const pct = totalPenjamin ? Math.round((p.n / totalPenjamin) * 100) : 0;
                    return (
                      <li key={p.nama}>
                        <div className="mb-1 flex justify-between gap-3 text-sm">
                          <span className="truncate font-medium">{p.nama}</span>
                          <span className="tabular shrink-0 text-muted">
                            <b className="text-fg">{p.n}</b> · {pct}%
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-surface-3">
                          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: colors[0] }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="py-8 text-center text-sm text-muted">{data ? "Belum ada kunjungan hari ini" : "Memuat..."}</p>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
