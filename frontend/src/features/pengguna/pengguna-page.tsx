"use client";

/**
 * PENGGUNA & AKSES — tab Pengguna dan tab Peran (dengan tangga/hierarki).
 *
 * Baris/kartu yang tingkatnya setara atau lebih tinggi dari Anda hanya bisa
 * dilihat (server juga menolak perubahan — lihat pengguna.routes.js).
 */
import { useState } from "react";
import { toast } from "sonner";
import { ChevronRight, Eye, KeyRound, Lock, Pencil, Plus, ShieldCheck, Trash2, UserRound, Users } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { relatif } from "@/lib/format";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { LEVELS, levelLabel, levelTone, useAksesMutation, usePenggunaList, usePeranList, type Pengguna, type Peran } from "./api";
import { cn } from "@/lib/cn";
import { PenggunaForm } from "./pengguna-form";
import { PeranForm } from "./peran-form";
import { ResetPasswordModal } from "./reset-password-modal";

function PenggunaTab() {
  const { user, can } = useAuth();
  const canEdit = can("pengguna.kelola");
  const confirm = useConfirm();
  const [state, setState] = useUrlState({ tab: "pengguna", q: "", page: "1", peran: "" });
  const { data, isLoading, error, refetch } = usePenggunaList({ q: state.q || undefined, page: Number(state.page), peran_id: state.peran || undefined });
  const { data: peran } = usePeranList();
  const [form, setForm] = useState<{ open: boolean; row: Pengguna | null }>({ open: false, row: null });
  const [resetFor, setResetFor] = useState<Pengguna | null>(null);
  const del = useAksesMutation((id: number) => api.delete(`/pengguna/${id}`));

  const onDelete = async (p: Pengguna) => {
    if (!(await confirm({ title: "Hapus pengguna?", description: <>Akun <b>@{p.username}</b> dinonaktifkan & tidak bisa login. Jejak audit tetap tersimpan.</>, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await del.mutateAsync(p.id);
      toast.success("Pengguna dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Cari nama atau username..." />
        <Select value={state.peran} onChange={(e) => setState({ peran: e.target.value, page: "1" })} className="w-52" placeholder="Semua peran" options={(peran ?? []).map((p) => ({ value: String(p.id), label: p.nama }))} />
        {canEdit && (
          <Button className="ml-auto" icon={<Plus />} onClick={() => setForm({ open: true, row: null })}>
            Tambah pengguna
          </Button>
        )}
      </div>
      <DataTable<Pengguna>
        rows={data?.data}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        onRowClick={canEdit ? (r) => setForm({ open: true, row: r }) : undefined}
        rowClassName={(r) => (r.aktif ? undefined : "opacity-60")}
        columns={[
          {
            key: "nama",
            header: "Pengguna",
            cell: (r) => (
              <div className="flex items-center gap-3">
                <div className="grid size-9 place-items-center rounded-full bg-primary-soft text-primary-700 dark:text-primary-300">
                  <UserRound className="size-4" />
                </div>
                <div>
                  <p className="font-semibold">
                    {r.nama} {r.id === user?.id && <Badge tone="info">Anda</Badge>}
                  </p>
                  <p className="text-xs text-muted">@{r.username}</p>
                </div>
              </div>
            ),
          },
          {
            key: "peran",
            header: "Peran",
            cell: (r) => (
              <div className="flex flex-col items-start gap-1">
                <Badge tone={levelTone(r.peran_level)}>{r.peran_nama}</Badge>
                <span className="text-[11px] text-subtle">
                  {levelLabel(r.peran_level)} · L{r.peran_level}
                  {(r.izin_tambah?.length || r.izin_kurang?.length || r.menu_sembunyi?.length) ? " · disesuaikan" : ""}
                </span>
              </div>
            ),
          },
          { key: "atasan", header: "Atasan", hideOnMobile: true, cell: (r) => r.atasan_nama ?? <span className="text-subtle">-</span> },
          { key: "nakes", header: "Tenaga kesehatan", hideOnMobile: true, cell: (r) => r.nakes_nama ?? <span className="text-subtle">-</span> },
          { key: "unit", header: "Akses unit", hideOnMobile: true, cell: (r) => (r.unit_ids?.length ? `${r.unit_ids.length} unit` : "Semua") },
          { key: "login", header: "Login terakhir", hideOnMobile: true, cell: (r) => (r.login_terakhir ? relatif(r.login_terakhir) : <span className="text-subtle">Belum pernah</span>) },
          { key: "aktif", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge dot>Nonaktif</Badge>) },
          ...(canEdit
            ? [
                {
                  key: "_aksi",
                  header: "",
                  align: "right" as const,
                  className: "w-32",
                  cell: (r: Pengguna) => (
                    <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      {!r.bisa_dikelola && r.id !== user?.id ? (
                        <>
                          <span title="Tingkat setara/lebih tinggi — hanya bisa dilihat" className="grid size-8 place-items-center text-subtle">
                            <Lock className="size-4" />
                          </span>
                          <Button variant="ghost" size="icon-sm" onClick={() => setForm({ open: true, row: r })} aria-label="Lihat">
                            <Eye />
                          </Button>
                        </>
                      ) : (
                        <>
                      <Button variant="ghost" size="icon-sm" onClick={() => setForm({ open: true, row: r })} aria-label="Ubah">
                        <Pencil />
                      </Button>
                      {/* Password sendiri: menu Akun → Ganti Password (wajib password lama). */}
                      {r.id !== user?.id && (
                        <Button variant="ghost" size="icon-sm" onClick={() => setResetFor(r)} aria-label="Reset password">
                          <KeyRound />
                        </Button>
                      )}
                        </>
                      )}
                      {r.id !== user?.id && r.bisa_dikelola && (
                        <Button variant="danger-ghost" size="icon-sm" onClick={() => onDelete(r)} aria-label="Hapus">
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                  ),
                },
              ]
            : []),
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      <PenggunaForm open={form.open} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} pengguna={form.row} />
      <ResetPasswordModal pengguna={resetFor} onClose={() => setResetFor(null)} />
    </Card>
  );
}

function PeranTab() {
  const { can, user } = useAuth();
  const canEdit = can("pengguna.kelola");
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = usePeranList();
  const [form, setForm] = useState<{ open: boolean; row: Peran | null }>({ open: false, row: null });
  const del = useAksesMutation((id: number) => api.delete(`/peran/${id}`));

  if (isLoading) return <Spinner />;
  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const onDelete = async (p: Peran) => {
    if (!(await confirm({ title: `Hapus peran "${p.nama}"?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await del.mutateAsync(p.id);
      toast.success("Peran dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const myLevel = user?.peran.level ?? 0;
  return (
    <>
      {/* Tangga peran: dari tingkat tertinggi ke terendah */}
      <Card className="mb-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-bold">Tangga hak akses</p>
            <p className="text-xs text-muted">Anda hanya dapat mengelola peran & pengguna di bawah tingkat Anda ({levelLabel(myLevel)} · L{myLevel}).</p>
          </div>
          {canEdit && (
            <Button icon={<Plus />} onClick={() => setForm({ open: true, row: null })}>
              Tambah peran
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-stretch gap-1.5">
          {LEVELS.map((l, i) => {
            const roles = (data ?? []).filter((p) => (i === 0 ? p.level >= l.level : p.level >= l.level && p.level < LEVELS[i - 1].level));
            const mine = myLevel >= l.level && (i === 0 || myLevel < LEVELS[i - 1].level);
            return (
              <div key={l.level} className="flex flex-1 items-center gap-1.5">
                <div className={cn("min-w-36 flex-1 rounded-xl border p-3", mine ? "border-primary-600 bg-primary-soft" : "border-border")}>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-subtle">Level {l.level}</p>
                  <p className="text-sm font-bold">{l.label}</p>
                  <p className="mt-0.5 text-xs text-muted">{l.hint}</p>
                  <p className="mt-2 text-xs font-semibold">{roles.length ? roles.map((r) => r.nama).join(", ") : "—"}</p>
                </div>
                {i < LEVELS.length - 1 && <ChevronRight className="hidden size-4 shrink-0 text-subtle lg:block" />}
              </div>
            );
          })}
        </div>
      </Card>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data?.map((p) => (
          <Card key={p.id} className="flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-bold">
                  {p.nama} {p.is_sistem ? <Badge>Bawaan</Badge> : null}
                </p>
                <p className="text-xs font-semibold tracking-wide text-subtle">{p.kode}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={levelTone(p.level)}>L{p.level}</Badge>
                <Badge>
                  <Users className="size-3" /> {p.jumlah_pengguna}
                </Badge>
              </div>
            </div>
            {p.deskripsi && <p className="mt-2 text-sm text-muted">{p.deskripsi}</p>}
            <p className="mt-3 text-xs text-muted">
              {p.izin.includes("*") ? <Badge tone="warning">Semua akses</Badge> : `${p.izin.length} izin`} · {Array.isArray(p.menu) ? `${p.menu.length} menu dipilih` : "menu otomatis"}
            </p>
            {canEdit && (
              <div className="mt-4 flex gap-2 border-t border-border pt-3">
                <Button size="sm" variant="outline" icon={p.bisa_dikelola ? <Pencil /> : <Eye />} onClick={() => setForm({ open: true, row: p })}>
                  {p.bisa_dikelola ? "Atur izin & menu" : "Lihat"}
                </Button>
                {!p.is_sistem && p.bisa_dikelola && (
                  <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => onDelete(p)} disabled={p.jumlah_pengguna > 0} title={p.jumlah_pengguna > 0 ? "Masih dipakai pengguna" : undefined}>
                    Hapus
                  </Button>
                )}
              </div>
            )}
          </Card>
        ))}
      </div>
      <PeranForm open={form.open} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} peran={form.row} />
    </>
  );
}

export function PenggunaPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ tab: "pengguna" });
  // Dibuka lewat URL tanpa izin → pesan jelas, bukan tabel "Gagal memuat data".
  if (!can("pengguna.lihat", "pengguna.kelola")) {
    return (
      <>
        <PageHeader title="Pengguna & Akses" description="Kelola akun petugas dan peran (hak akses) — setiap perubahan tercatat di audit log." />
        <Card>
          <EmptyState icon={<Lock />} title="Tidak ada akses" description="Halaman ini memerlukan izin Pengguna & Peran. Hubungi admin bila Anda memerlukannya." />
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Pengguna & Akses" description="Kelola akun petugas dan peran (hak akses) — setiap perubahan tercatat di audit log." />
      <Tabs
        value={state.tab}
        onValueChange={(tab) => setState({ tab })}
        items={[
          { value: "pengguna", label: "Pengguna", icon: <UserRound /> },
          { value: "peran", label: "Peran & Izin", icon: <ShieldCheck /> },
        ]}
      >
        <TabPanel value="pengguna">
          <PenggunaTab />
        </TabPanel>
        <TabPanel value="peran">
          <PeranTab />
        </TabPanel>
      </Tabs>
    </>
  );
}
