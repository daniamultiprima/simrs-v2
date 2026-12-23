"use client";

/**
 * VERIFIKASI CPPT MASSAL — DPJP membaca & memverifikasi catatan terintegrasi
 * yang ditulis profesi lain (perawat, gizi, farmasi, dll) untuk pasiennya.
 * API: GET /rme/cppt/belum-verifikasi · POST /rme/cppt/verifikasi-massal
 */
import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCheck, ExternalLink, NotebookPen } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { HelpButton } from "@/components/shared/help-button";
import type { Cppt } from "@/features/rme/types";

export function VerifikasiCppt() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const [s, setS] = useUrlState({ tanggal: "", unit: "", dokter: "" });
  const [pilih, setPilih] = useState<Set<number>>(new Set());
  // Akun tertaut dokter SELALU memverifikasi atas nama dirinya sendiri (backend mengabaikan dokter_id).
  // Hanya Super Admin tanpa tautan nakes yang boleh memilih dokter.
  const superAdmin = can("*");
  const tanpaNakes = !user?.nakesId;
  const perluPilihDokter = tanpaNakes && superAdmin;
  const dokterId = user?.nakesId ? String(user.nakesId) : perluPilihDokter ? s.dokter : "";
  const q = useQuery({
    queryKey: ["cppt", "belum-verifikasi", dokterId, s.tanggal, s.unit],
    queryFn: ({ signal }) => api.list<Cppt>("/rme/cppt/belum-verifikasi", { dokter_id: dokterId || undefined, tanggal: s.tanggal || undefined, unit_id: s.unit || undefined }, signal),
    enabled: !tanpaNakes || superAdmin,
  });
  const verif = useMutation({
    mutationFn: (ids: number[]) => api.post<{ jumlah: number }>("/rme/cppt/verifikasi-massal", { ids, dokter_id: dokterId ? Number(dokterId) : undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cppt"] });
      qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === "rme" && x.queryKey[2] === "cppt" });
    },
  });
  const rows = useMemo(() => q.data?.data ?? [], [q.data]);
  const total = q.data?.meta?.total ?? rows.length;
  const terpilih = useMemo(() => rows.filter((r) => pilih.has(r.id)).length, [rows, pilih]);
  const semua = rows.length > 0 && rows.every((r) => pilih.has(r.id));

  // Kelompokkan per pasien agar DPJP membaca konteks utuh.
  const grup = useMemo(() => {
    const m = new Map<string, Cppt[]>();
    for (const r of rows) m.set(`${r.kunjungan_id}`, [...(m.get(`${r.kunjungan_id}`) ?? []), r]);
    return [...m.values()];
  }, [rows]);

  const toggle = (id: number) => setPilih((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const submit = async () => {
    if (verif.isPending) return;
    const ids = [...pilih].filter((id) => rows.some((r) => r.id === id));
    if (!ids.length) return toast.error("Pilih catatan yang akan diverifikasi");
    try {
      const r = await verif.mutateAsync(ids);
      toast.success(`${angka(r.jumlah)} catatan CPPT terverifikasi`);
      setPilih(new Set());
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Verifikasi CPPT" description="Baca dan verifikasi catatan profesi lain untuk pasien yang Anda tangani sebagai DPJP." actions={<HelpButton topic="cppt" />} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          {perluPilihDokter && (
            <div className="w-full sm:w-72">
              <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={s.dokter ? Number(s.dokter) : null} onChange={(v) => setS({ dokter: v ? String(v) : "" })} placeholder="Pilih DPJP" />
            </div>
          )}
          <Input type="date" value={s.tanggal} onChange={(e) => setS({ tanggal: e.target.value })} className="w-full sm:w-44" aria-label="Tanggal" />
          <div className="w-full sm:w-60">
            <Combobox<number> endpoint="/master/unit/options" value={s.unit ? Number(s.unit) : null} onChange={(v) => setS({ unit: v ? String(v) : "" })} placeholder="Semua ruangan" />
          </div>
          <div className="flex w-full flex-wrap items-center gap-3 sm:ml-auto sm:w-auto">
            <Checkbox checked={semua} disabled={!rows.length || verif.isPending} onChange={(e) => setPilih(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} label={`Pilih semua (${rows.length})`} />
            <Button icon={<CheckCheck />} loading={verif.isPending} disabled={!terpilih} onClick={submit}>Verifikasi terpilih{terpilih ? ` (${terpilih})` : ""}</Button>
          </div>
        </div>
        {total > rows.length && (
          <Alert tone="info" className="m-4">Menampilkan {angka(rows.length)} dari {angka(total)} catatan terlama. Verifikasi bertahap — daftar berikutnya muncul setelah ini selesai, atau persempit dengan filter tanggal/ruangan.</Alert>
        )}
        {tanpaNakes && !superAdmin ? (
          <EmptyState title="Akun belum tertaut ke data dokter" description="Verifikasi CPPT hanya dapat dilakukan oleh DPJP / dokter pemberi instruksi dengan akunnya sendiri. Hubungi admin untuk menautkan akun ke data tenaga kesehatan." icon={<NotebookPen />} />
        ) : q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />
        ) : !rows.length ? (
          <EmptyState title="Semua CPPT sudah terverifikasi" description="Tidak ada catatan yang menunggu verifikasi." icon={<CheckCheck />} />
        ) : (
          <div className="divide-y divide-border">
            {grup.map((g) => (
              <section key={g[0].kunjungan_id} className="p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">{g[0].pasien_nama} <span className="text-sm font-normal text-muted">· RM {g[0].no_rm} · {g[0].no_registrasi} · {g[0].unit_nama}</span></p>
                  <Link href={`/kunjungan/${g[0].kunjungan_id}?tab=cppt`} className="inline-flex items-center gap-1 text-sm font-semibold text-primary-700 hover:underline"><ExternalLink className="size-3.5" /> Buka RME</Link>
                </div>
                <div className="space-y-2">
                  {g.map((c) => (
                    <label key={c.id} className={cn("flex cursor-pointer gap-3 rounded-xl border p-3 transition", pilih.has(c.id) ? "border-primary-400 bg-primary-soft/50" : "border-border hover:bg-surface-2")}>
                      <input type="checkbox" className="mt-1 size-4 shrink-0 accent-primary-600" checked={pilih.has(c.id)} disabled={verif.isPending} onChange={() => toggle(c.id)} aria-label={`Pilih CPPT ${c.id}`} />
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                          <Badge tone="info">{c.profesi}</Badge> {c.penulis_nama} · {tanggalJam(c.waktu)}
                        </p>
                        <dl className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[24px_1fr]">
                          {([["S", c.subjective], ["O", c.objective], ["A", c.assessment], ["P", c.plan], ["I", c.instruksi]] as const).map(([k, v]) =>
                            v ? (
                              <div key={k} className="contents">
                                <dt className="font-bold text-muted">{k}</dt>
                                <dd className="whitespace-pre-wrap break-words">{v}</dd>
                              </div>
                            ) : null,
                          )}
                        </dl>
                      </div>
                    </label>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
