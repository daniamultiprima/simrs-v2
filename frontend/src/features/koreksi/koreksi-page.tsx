"use client";

/**
 * KOREKSI DATA — perbaikan waktu registrasi/pelayanan/tindakan yang salah input.
 * Setiap koreksi wajib beralasan; nilai lama & baru tersimpan permanen
 * (koreksi_data + audit log). Data terkunci bila tagihan LUNAS / klaim JKN final.
 */
import { Suspense, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Clock, FileClock, History, Lock, Pencil, Search } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { HelpButton } from "@/components/shared/help-button";

type HasilCari = { id: number; no_registrasi: string; jenis: string; status: string; waktu_daftar: string; waktu_selesai: string | null; no_rm: string; pasien_nama: string; unit_nama: string };
type Detail = {
  kunjungan: { id: number; no_registrasi: string; jenis: string; status: string; waktu_daftar: string; waktu_mulai: string | null; waktu_selesai: string | null; no_rm: string; pasien_nama: string };
  tindakan: { id: number; waktu: string; qty: number; tarif: number; layanan_nama: string }[];
  kunci: { terkunci: boolean; alasan: string[]; tagihan: string | null; klaim: string | null };
  riwayat: { id: number; entitas: string; entitas_id: number; field: string; nilai_lama: string | null; nilai_baru: string; alasan: string; pengguna_nama: string; created_at: string }[];
};
type Target = { entitas: "kunjungan" | "tindakan"; entitas_id: number; field: string; label: string; nilai: string | null };

const LABEL_FIELD: Record<string, string> = { waktu_daftar: "Waktu daftar", waktu_mulai: "Waktu mulai dilayani", waktu_selesai: "Waktu selesai / pulang", waktu: "Waktu tindakan" };
/** "2026-11-04 10:15:00" → "2026-11-04T10:15" untuk input datetime-local. */
const keInput = (v: string | null) => (v ? v.replace(" ", "T").slice(0, 16) : "");

export function KoreksiPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const [s, setS] = useUrlState({ q: "", id: "" });
  const cari = useQuery({ queryKey: ["koreksi", "cari", s.q], queryFn: ({ signal }) => api.get<HasilCari[]>("/koreksi/cari", { q: s.q }, signal), enabled: s.q.trim().length >= 2 });
  const id = Number(s.id) || null;
  return (
    <div className="space-y-6">
      <PageHeader title="Koreksi data" description="Perbaikan waktu registrasi, pelayanan, dan tindakan dengan jejak audit lengkap." actions={<HelpButton topic="koreksi" />} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
        <Card padded={false}>
          <div className="border-b border-border p-4">
            <SearchInput value={s.q} onChange={(q) => setS({ q })} placeholder="No. registrasi / No. RM / nama pasien" autoFocus />
          </div>
          {s.q.trim().length < 2 ? (
            <EmptyState title="Cari kunjungan" description="Ketik minimal 2 karakter." icon={<Search />} />
          ) : cari.isLoading ? (
            <Spinner />
          ) : !cari.data?.length ? (
            <EmptyState title="Tidak ditemukan" />
          ) : (
            <ul className="max-h-[65vh] divide-y divide-border overflow-y-auto">
              {cari.data.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setS({ id: String(r.id) })} className={cn("w-full px-4 py-3 text-left transition hover:bg-surface-2", id === r.id && "bg-primary-soft/60")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{r.pasien_nama}</span>
                      <StatusBadge status={r.status} />
                    </div>
                    <p className="text-xs text-muted">{r.no_registrasi} · RM {r.no_rm} · {r.unit_nama}</p>
                    <p className="text-xs text-subtle">{tanggalJam(r.waktu_daftar)}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {id ? <DetailKoreksi id={id} /> : <Card><EmptyState title="Pilih kunjungan" description="Data yang dapat dikoreksi akan tampil di sini." icon={<FileClock />} /></Card>}
      </div>
    </div>
  );
}

function DetailKoreksi({ id }: { id: number }) {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ["koreksi", "detail", id], queryFn: ({ signal }) => api.get<Detail>(`/koreksi/kunjungan/${id}`, undefined, signal) });
  const [target, setTarget] = useState<Target | null>(null);
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />;
  const d = q.data;
  const superAdmin = can("*");
  const kunci = d.kunci.terkunci && !superAdmin;

  const baris = (field: "waktu_daftar" | "waktu_mulai" | "waktu_selesai") => ({ field, label: LABEL_FIELD[field], nilai: d.kunjungan[field] });

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title={`${d.kunjungan.pasien_nama} · ${d.kunjungan.no_registrasi}`} description={`RM ${d.kunjungan.no_rm} · ${d.kunjungan.jenis} · ${d.kunjungan.status}`} icon={<Clock />} />
        {d.kunci.terkunci && (
          <Alert tone={superAdmin ? "warning" : "danger"} title={superAdmin ? "Data terkunci — Anda Super Admin" : "Data terkunci"} className="mb-4">
            Karena {d.kunci.alasan.join(" dan ")}. {superAdmin ? "Koreksi tetap dapat dilakukan dan akan ditandai sebagai override." : "Hubungi Super Admin bila koreksi benar-benar diperlukan."}
          </Alert>
        )}
        <div className="divide-y divide-border rounded-xl border border-border">
          {[baris("waktu_daftar"), baris("waktu_mulai"), baris("waktu_selesai")].map((b) => (
            <div key={b.field} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="text-sm text-muted">{b.label}</p>
                <p className="font-semibold tabular">{b.nilai ? tanggalJam(b.nilai) : "—"}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                icon={kunci ? <Lock /> : <Pencil />}
                disabled={kunci || (b.field === "waktu_selesai" && !b.nilai) || (b.field === "waktu_mulai" && !b.nilai)}
                onClick={() => setTarget({ entitas: "kunjungan", entitas_id: d.kunjungan.id, ...b })}
              >
                Koreksi
              </Button>
            </div>
          ))}
        </div>
      </Card>

      <Card padded={false}>
        <div className="p-5 pb-3"><h3 className="font-bold">Waktu tindakan</h3></div>
        <DataTable
          rows={d.tindakan}
          rowKey={(r) => r.id}
          empty={<EmptyState title="Tidak ada tindakan" />}
          columns={[
            { key: "l", header: "Tindakan", cell: (r) => <span className="font-semibold">{r.layanan_nama}</span> },
            { key: "w", header: "Waktu", cell: (r) => <span className="tabular">{tanggalJam(r.waktu)}</span> },
            { key: "a", header: "", align: "right", cell: (r) => <Button variant="ghost" size="sm" icon={kunci ? <Lock /> : <Pencil />} disabled={kunci} onClick={() => setTarget({ entitas: "tindakan", entitas_id: r.id, field: "waktu", label: `Waktu tindakan ${r.layanan_nama}`, nilai: r.waktu })}>Koreksi</Button> },
          ]}
        />
      </Card>

      <Card padded={false}>
        <div className="flex items-center gap-2 p-5 pb-3"><History className="size-4 text-muted" /><h3 className="font-bold">Riwayat koreksi</h3></div>
        <DataTable
          rows={d.riwayat}
          rowKey={(r) => r.id}
          empty={<EmptyState title="Belum pernah dikoreksi" />}
          columns={[
            { key: "w", header: "Waktu", cell: (r) => <span className="tabular text-sm">{tanggalJam(r.created_at)}</span> },
            { key: "f", header: "Data", cell: (r) => <div className="text-sm"><Badge tone="neutral">{r.entitas}</Badge> {LABEL_FIELD[r.field] ?? r.field}</div> },
            { key: "n", header: "Lama → baru", cell: (r) => <span className="tabular text-sm"><span className="text-muted line-through">{r.nilai_lama ? tanggalJam(r.nilai_lama) : "—"}</span> → <b>{tanggalJam(r.nilai_baru)}</b></span> },
            { key: "a", header: "Alasan / oleh", cell: (r) => <div className="max-w-xs text-sm"><p>{r.alasan}</p><p className="text-xs text-muted">{r.pengguna_nama}</p></div> },
          ]}
        />
      </Card>
      {target && <KoreksiDialog t={target} kunjunganId={d.kunjungan.id} onClose={() => setTarget(null)} />}
    </div>
  );
}

function KoreksiDialog({ t, kunjunganId, onClose }: { t: Target; kunjunganId: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [nilai, setNilai] = useState(keInput(t.nilai));
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  /** Klik ganda "Simpan koreksi" sempat mengirim dua kali (yang kedua galat "sama dengan nilai lama"). */
  const kirim = useRef(false);
  const m = useMutation({
    mutationFn: () => api.post("/koreksi", { entitas: t.entitas, entitas_id: t.entitas_id, field: t.field, nilai_baru: nilai, alasan }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["koreksi"] });
      qc.invalidateQueries({ queryKey: ["rme", kunjunganId] });
    },
  });
  const submit = async () => {
    if (kirim.current) return;
    const e: Record<string, string> = {};
    if (!nilai) e.nilai_baru = "Isi waktu baru";
    else if (new Date(nilai).getTime() > Date.now() + 5 * 60_000) e.nilai_baru = "Tidak boleh di masa depan";
    else if (nilai === keInput(t.nilai)) e.nilai_baru = "Sama dengan nilai lama";
    if (alasan.trim().length < 10) e.alasan = "Minimal 10 karakter — jelaskan kesalahan & dasar koreksi";
    setErr(e);
    if (Object.keys(e).length) return;
    kirim.current = true;
    try {
      await m.mutateAsync();
      toast.success(`${t.label} dikoreksi`);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    } finally {
      kirim.current = false;
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Koreksi ${t.label.toLowerCase()}`} description={`Nilai saat ini: ${t.nilai ? tanggalJam(t.nilai) : "—"}`} onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan koreksi</Button></>}>
      <div className="space-y-4">
        <Field label="Waktu yang benar" required error={err.nilai_baru}>
          <Input type="datetime-local" value={nilai} max={toInputDateTime()} onChange={(e) => setNilai(e.target.value)} invalid={!!err.nilai_baru} />
        </Field>
        <Field label="Alasan koreksi" required error={err.alasan} hint="Tersimpan permanen di jejak audit rekam medis.">
          <Textarea rows={3} value={alasan} onChange={(e) => setAlasan(e.target.value)} maxLength={255} invalid={!!err.alasan} />
        </Field>
      </div>
    </Modal>
  );
}
