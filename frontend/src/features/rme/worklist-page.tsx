"use client";

/**
 * WORKLIST RAWAT JALAN / IGD — daftar pasien yang harus dilayani.
 *
 * - Filter unit (diingat per perangkat), dokter, status, tanggal (default hari ini)
 * - IGD diurutkan berdasarkan level triase (paling gawat di atas), lalu waktu datang
 * - Lama tunggu dihitung live; data ter-refresh otomatis tiap 30 detik +
 *   realtime via socket saat ada perubahan di unit
 * - Ringkasan jumlah pasien per status di bagian bawah
 */
import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight, Clock, Play, RefreshCw, TriangleAlert, Users } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { errorMessage } from "@/lib/api";
import { jam, toInputDate, umur } from "@/lib/format";
import type { Kunjungan } from "@/lib/types";
import { cn } from "@/lib/cn";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { Badge, StatusBadge, TriaseBadge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useKunjunganAction, useKunjunganList } from "./kunjungan-hooks";
import { durasi, TRIASE_STRIPE, useNow, useRemembered } from "./components";

const STATUS_FILTER = [
  { value: "aktif", label: "Belum selesai" },
  { value: "MENUNGGU", label: "Menunggu" },
  { value: "TRIASE", label: "Sudah triase" },
  { value: "DILAYANI", label: "Sedang dilayani" },
  { value: "SELESAI", label: "Selesai" },
  { value: "semua", label: "Semua status" },
];
const STATUS_PARAM: Record<string, string | undefined> = { aktif: "TERDAFTAR,MENUNGGU,TRIASE,DILAYANI", semua: undefined };

export function WorklistPage({ jenis }: { jenis: "RJ" | "IGD" }) {
  const router = useRouter();
  const { can, user } = useAuth();
  const isIgd = jenis === "IGD";
  const remember = useRemembered(`simrs-unit-${jenis}`);
  // "Pasien saya": akun dokter yang tertaut data nakes otomatis melihat pasien yang DPJP-nya dirinya
  // (kunjungan.dokter_id) tanpa memilih nama sendiri. Bawaan aktif di rawat jalan; di IGD bawaan nonaktif
  // karena pasien IGD sering belum ber-DPJP saat datang (dokter jaga melihat semua pasien).
  const akunDokter = Boolean(user?.nakesId) && /^DOKTER/.test(user?.nakesProfesi ?? "");
  const [state, setState] = useUrlState({ unit: "", dokter: "", status: "aktif", tanggal: toInputDate(), q: "", saya: akunDokter && !isIgd ? "1" : "0" });
  const hanyaSaya = akunDokter && state.saya === "1";
  const now = useNow(30_000);
  const { mulai } = useKunjunganAction();
  const izinLayani = can(isIgd ? "igd.layani" : "rawat_jalan.layani");

  // Pulihkan unit terakhir yang dipilih di perangkat ini.
  useEffect(() => {
    if (!state.unit) {
      const saved = remember.read();
      if (saved) setState({ unit: saved });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // IGD buka 24 jam: pasien yang datang sebelum tengah malam & masih ditangani tidak boleh
  // "hilang" dari worklist setelah pergantian tanggal → "Belum selesai" di IGD tanpa batas tanggal.
  const igdAktif = isIgd && state.status === "aktif";
  const params = {
    jenis,
    unit_id: state.unit || undefined,
    dokter_id: hanyaSaya ? user!.nakesId! : state.dokter || undefined,
    status: state.status in STATUS_PARAM ? STATUS_PARAM[state.status] : state.status,
    aktif: igdAktif || undefined,
    tanggal: igdAktif ? undefined : state.tanggal || undefined,
    q: state.q || undefined,
    limit: 100,
  };
  const { data, isLoading, error, refetch, isFetching } = useKunjunganList(params, { refetchInterval: 30_000 });
  useSocketEvent(state.unit ? `unit:${state.unit}` : null, "kunjungan:update", () => refetch());

  const rows = useMemo(() => {
    const list = [...(data?.data ?? [])];
    if (isIgd) {
      list.sort((a, b) => (a.triase_level ?? 9) - (b.triase_level ?? 9) || a.waktu_daftar.localeCompare(b.waktu_daftar));
    }
    return list;
  }, [data, isIgd]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  const onMulai = async (k: Kunjungan) => {
    try {
      await mulai.mutateAsync(k.id);
      toast.success(`${k.pasien_nama} mulai dilayani`);
      router.push(`/kunjungan/${k.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <>
      <PageHeader
        title={isIgd ? "Instalasi Gawat Darurat" : "Rawat Jalan"}
        description={isIgd ? "Pasien diurutkan berdasarkan tingkat kegawatan (triase), lalu waktu datang." : "Daftar pasien poliklinik yang menunggu & sedang dilayani."}
        actions={
          <Button variant="outline" size="sm" icon={<RefreshCw className={cn(isFetching && "animate-spin")} />} onClick={() => refetch()}>
            Muat ulang
          </Button>
        }
      />

      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <div className="w-full sm:w-60">
            <Combobox
              endpoint="/master/unit/options"
              params={{ jenis: isIgd ? "IGD" : "POLI" }}
              value={state.unit ? Number(state.unit) : null}
              onChange={(v) => {
                remember.write(v ? String(v) : "");
                setState({ unit: v ? String(v) : "" });
              }}
              placeholder={isIgd ? "Semua IGD" : "Semua poli"}
            />
          </div>
          <div className="w-full sm:w-60">
            <Combobox
              endpoint="/master/nakes/options"
              params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }}
              value={hanyaSaya ? Number(user!.nakesId) : state.dokter ? Number(state.dokter) : null}
              initialLabel={hanyaSaya ? user?.nama : undefined}
              onChange={(v) => setState({ dokter: v ? String(v) : "" })}
              placeholder="Semua dokter"
              disabled={hanyaSaya}
            />
          </div>
          {akunDokter && <Switch checked={hanyaSaya} onChange={(v) => setState({ saya: v ? "1" : "0" })} label="Pasien saya" />}
          <Select value={state.status} onChange={(e) => setState({ status: e.target.value })} options={STATUS_FILTER} className="w-44" />
          <Input type="date" value={state.tanggal} onChange={(e) => setState({ tanggal: e.target.value })} className="w-40" aria-label="Tanggal" disabled={igdAktif} title={igdAktif ? "IGD: semua pasien yang belum selesai ditampilkan tanpa batas tanggal" : undefined} />
          <SearchInput value={state.q} onChange={(q) => setState({ q })} placeholder="Cari nama / No. RM" className="sm:w-64" />
        </div>

        {error ? (
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        ) : isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full rounded-xl" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Users />} title="Tidak ada pasien" description="Belum ada pasien sesuai filter. Ubah tanggal atau status untuk melihat data lain." />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((k) => {
              const menunggu = k.status === "MENUNGGU" || k.status === "TRIASE" || k.status === "TERDAFTAR";
              // TERDAFTAR (booking belum check-in) belum bisa langsung dilayani — transisi backend TERDAFTAR → MENUNGGU dulu.
              const bisaMulai = k.status === "MENUNGGU" || k.status === "TRIASE";
              const tunggu = durasi(k.waktu_daftar, now);
              const lamaTunggu = menunggu && /j|hari/.test(tunggu);
              return (
                <li
                  key={k.id}
                  className="group relative flex flex-wrap items-center gap-4 px-4 py-3 transition-colors hover:bg-surface-2/60"
                  // Niat membuka (kursor/fokus) → siapkan kode & kerangka ruang kerja RME lebih dulu.
                  // Hanya rute (tanpa data pasien) — akses rekam medis tetap tercatat saat benar-benar dibuka.
                  onPointerEnter={() => router.prefetch(`/kunjungan/${k.id}`)}
                  onFocus={() => router.prefetch(`/kunjungan/${k.id}`)}
                >
                  {isIgd && <span className={cn("absolute inset-y-0 left-0 w-1.5", k.triase_level ? TRIASE_STRIPE[k.triase_level] : "bg-surface-3")} />}
                  <div className="w-16 shrink-0 text-center">
                    <p className="tabular text-lg font-extrabold text-primary-700 dark:text-primary-300">{k.antrean_kode ?? "—"}</p>
                    <p className="text-[11px] text-subtle">{jam(k.waktu_daftar)}</p>
                  </div>
                  <button onClick={() => router.push(`/kunjungan/${k.id}`)} className="min-w-0 flex-1 text-left">
                    <p className="flex flex-wrap items-center gap-2 font-bold text-fg">
                      {k.pasien_nama}
                      {k.alergi && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-danger" title={`Alergi: ${k.alergi}`}>
                          <TriangleAlert className="size-3.5" /> Alergi
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted">
                      <span className="tabular">RM {k.no_rm}</span> · {k.jenis_kelamin === "L" ? "L" : "P"} · {umur(k.tanggal_lahir)} · {k.unit_nama}
                      {k.dokter_nama ? ` · ${k.dokter_nama}` : ""}
                    </p>
                    {k.keluhan_utama && <p className="mt-0.5 line-clamp-1 text-xs text-subtle">Keluhan: {k.keluhan_utama}</p>}
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    {isIgd && <TriaseBadge level={k.triase_level} />}
                    <Badge tone={k.penjamin_jenis === "BPJS" ? "success" : k.penjamin_jenis === "UMUM" ? "neutral" : "info"}>{k.penjamin_nama}</Badge>
                    <StatusBadge status={k.status} />
                    {menunggu && (
                      <span className={cn("inline-flex items-center gap-1 text-xs font-semibold", lamaTunggu ? "text-danger" : "text-muted")} title="Lama menunggu">
                        <Clock className="size-3.5" /> {tunggu}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {bisaMulai && izinLayani && (
                      <Button size="sm" icon={<Play />} onClick={() => onMulai(k)} loading={mulai.isPending && mulai.variables === k.id}>
                        Layani
                      </Button>
                    )}
                    <Button variant="ghost" size="icon-sm" onClick={() => router.push(`/kunjungan/${k.id}`)} aria-label="Buka rekam medis">
                      <ChevronRight />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* Ringkasan jumlah pasien */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border bg-surface-2/50 px-4 py-3 text-[13px] text-muted">
          <span>
            Total: <b className="tabular text-fg">{data?.meta?.total ?? rows.length}</b> pasien
          </span>
          {Object.entries(counts).map(([s, n]) => (
            <span key={s} className="inline-flex items-center gap-1.5">
              <StatusBadge status={s} /> <b className="tabular text-fg">{n}</b>
            </span>
          ))}
          {data?.meta && data.meta.total > rows.length && <span className="text-warning">Menampilkan {rows.length} teratas — persempit filter.</span>}
        </div>
      </Card>
    </>
  );
}
