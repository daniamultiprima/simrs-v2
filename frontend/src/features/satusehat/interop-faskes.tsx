"use client";

/**
 * MASTER FASKES TUJUAN — Organization SATUSEHAT dari Master Sarana Index (MSI), rekomendasi SATUSEHAT
 * Rujukan, atau isian manual. Dipakai sebagai ServiceRequest.performer / Task.owner rujukan.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Download, Pencil, Plus, Search } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { JENIS_SARANA, useFaskes, useInteropMutation, type Faskes, type FaskesMsi } from "./interop-api";

const ORG_RE = /^[A-Za-z0-9\-.]{1,64}$/;
const STRATA = ["", "dasar", "madya", "utama", "paripurna"];

function CariMsiModal({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ nama: "", jenis: "104,103,102", kode_kabkota: "", page: 1 });
  const [hasil, setHasil] = useState<{ page: number; total_page: number; data: FaskesMsi[] } | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const simpan = useInteropMutation((b: FaskesMsi) => api.post<Faskes>("/satusehat-interop/faskes", { ...b, sumber: "MSI" }));
  const cari = async (page = 1) => {
    if (!f.nama.trim() && !/^\d{4}$/.test(f.kode_kabkota)) return setGalat("Isi nama faskes atau kode kabupaten/kota (4 digit)");
    setGalat(null);
    setMemuat(true);
    try {
      setHasil(await api.get("/satusehat-interop/faskes/msi", { nama: f.nama.trim() || undefined, jenis: f.jenis, kode_kabkota: f.kode_kabkota || undefined, page }));
      setF((x) => ({ ...x, page }));
    } catch (e) {
      setGalat(errorMessage(e));
    } finally {
      setMemuat(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title="Cari di Master Sarana Index" description="Data fasyankes resmi SATUSEHAT (kode_satusehat = Organization ID).">
      <div className="space-y-3">
        <FormGrid cols={3}>
          <Field label="Nama faskes">
            <Input value={f.nama} maxLength={100} onChange={(e) => setF({ ...f, nama: e.target.value })} onKeyDown={(e) => e.key === "Enter" && cari(1)} />
          </Field>
          <Field label="Jenis sarana">
            <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={[{ value: "104,103,102", label: "RS, klinik, puskesmas" }, { value: "104", label: "Rumah sakit" }, { value: "103", label: "Klinik" }, { value: "102", label: "Puskesmas" }, { value: "101", label: "Praktik mandiri" }]} />
          </Field>
          <Field label="Kode kab/kota (Kemendagri)">
            <Input value={f.kode_kabkota} maxLength={4} inputMode="numeric" onChange={(e) => setF({ ...f, kode_kabkota: e.target.value.replace(/\D/g, "") })} placeholder="3471" />
          </Field>
        </FormGrid>
        <Button icon={<Search />} loading={memuat} onClick={() => cari(1)}>Cari</Button>
        {galat && <Alert tone="danger">{galat}</Alert>}
        {hasil && (
          <div className="space-y-2">
            {hasil.data.map((d) => (
              <div key={d.org_id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border p-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold">{d.nama}</p>
                  <p className="text-xs text-muted">{d.jenis_nama ?? JENIS_SARANA[d.jenis_sarana ?? ""] ?? "-"}{d.subjenis_nama ? ` · ${d.subjenis_nama}` : ""} · {d.kabkota ?? "-"}</p>
                  <p className="font-mono text-xs">ID {d.org_id}{d.kode_sarana ? ` · kode sarana ${d.kode_sarana}` : ""}</p>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  icon={<Download />}
                  loading={simpan.isPending && simpan.variables?.org_id === d.org_id}
                  onClick={async () => {
                    try {
                      await simpan.mutateAsync(d);
                      toast.success(`${d.nama} disimpan ke master faskes`);
                    } catch (e) {
                      toastGagal(e);
                    }
                  }}
                >
                  Simpan
                </Button>
              </div>
            ))}
            {!hasil.data.length && <p className="text-sm text-muted">Tidak ada hasil.</p>}
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Halaman {hasil.page} dari {hasil.total_page}</span>
              <div className="flex gap-2">
                <Button size="xs" variant="outline" disabled={hasil.page <= 1 || memuat} onClick={() => cari(hasil.page - 1)}>Sebelumnya</Button>
                <Button size="xs" variant="outline" disabled={hasil.page >= hasil.total_page || memuat} onClick={() => cari(hasil.page + 1)}>Berikutnya</Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function FaskesManualModal({ row, onClose }: { row: Faskes | null; onClose: () => void }) {
  const [v, setV] = useState({ org_id: row?.org_id ?? "", nama: row?.nama ?? "", kode_bpjs: row?.kode_bpjs ?? "", strata: row?.strata ?? "", telp: row?.telp ?? "", aktif: row ? Boolean(row.aktif) : true });
  const [err, setErr] = useState<Record<string, string>>({});
  const simpanBaru = useInteropMutation((b: Record<string, unknown>) => api.post<Faskes>("/satusehat-interop/faskes", b));
  const ubah = useInteropMutation((b: Record<string, unknown>) => api.patch<Faskes>(`/satusehat-interop/faskes/${row?.id}`, b));
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!row && !ORG_RE.test(v.org_id.trim())) e.org_id = "Organization ID tidak valid";
    if (!row && !v.nama.trim()) e.nama = "Wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      if (row) await ubah.mutateAsync({ kode_bpjs: v.kode_bpjs || null, strata: v.strata || null, telp: v.telp || null, aktif: v.aktif });
      else await simpanBaru.mutateAsync({ org_id: v.org_id.trim(), nama: v.nama.trim(), kode_bpjs: v.kode_bpjs || null, strata: v.strata || null, telp: v.telp || null, sumber: "MANUAL" });
      toast.success("Faskes tersimpan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      onSubmit={submit}
      open
      onOpenChange={(o) => !o && onClose()}
      title={row ? `Ubah ${row.nama}` : "Faskes manual"}
      description={row ? undefined : "Gunakan bila Organization ID diperoleh dari kanal resmi SATUSEHAT tetapi belum tersedia di MSI."}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpanBaru.isPending || ubah.isPending}>Simpan</Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Organization ID SATUSEHAT" required={!row} error={err.org_id}>
          <Input value={v.org_id} disabled={Boolean(row)} maxLength={64} onChange={(e) => setV({ ...v, org_id: e.target.value })} />
        </Field>
        <Field label="Nama faskes" required={!row} error={err.nama}>
          <Input value={v.nama} disabled={Boolean(row)} maxLength={200} onChange={(e) => setV({ ...v, nama: e.target.value })} />
        </Field>
        <Field label="Kode faskes BPJS" error={err.kode_bpjs}>
          <Input value={v.kode_bpjs} maxLength={20} onChange={(e) => setV({ ...v, kode_bpjs: e.target.value })} />
        </Field>
        <Field label="Strata kompetensi">
          <Select value={v.strata} onChange={(e) => setV({ ...v, strata: e.target.value })} options={STRATA.map((s) => ({ value: s, label: s || "—" }))} />
        </Field>
        <Field label="Telepon" error={err.telp}>
          <Input value={v.telp} maxLength={60} onChange={(e) => setV({ ...v, telp: e.target.value })} />
        </Field>
      </FormGrid>
      {row && <Checkbox className="mt-3" label="Aktif (dapat dipilih sebagai tujuan rujukan)" checked={v.aktif} onChange={(e) => setV({ ...v, aktif: e.target.checked })} />}
    </Modal>
  );
}

export function FaskesPanel() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [msi, setMsi] = useState(false);
  const [edit, setEdit] = useState<{ open: boolean; row: Faskes | null }>({ open: false, row: null });
  const { data, isLoading, error, refetch } = useFaskes({ q: q || undefined, page });
  const kelola = can("satusehat_interop.kirim", "rujukan.kelola");
  const columns: Column<Faskes>[] = [
    { key: "nama", header: "Faskes", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.jenis_nama ?? JENIS_SARANA[r.jenis_sarana ?? ""] ?? "-"}{r.kabkota ? ` · ${r.kabkota}` : ""}</p></div>) },
    { key: "org", header: "Organization ID", cell: (r) => <span className="font-mono text-xs">{r.org_id}</span> },
    { key: "bpjs", header: "Kode BPJS / strata", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.kode_bpjs ?? "-"} · {r.strata ?? "-"}</span> },
    { key: "sumber", header: "Sumber", hideOnMobile: true, cell: (r) => (<div className="flex gap-1"><Badge tone={r.sumber === "MSI" ? "success" : r.sumber === "REKOMENDASI" ? "info" : "neutral"}>{r.sumber}</Badge>{!r.aktif && <Badge>nonaktif</Badge>}</div>) },
    { key: "aksi", header: "", align: "right", cell: (r) => (kelola ? <Button size="xs" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => setEdit({ open: true, row: r })} /> : null) },
  ];
  return (
    <div className="space-y-4">
      {kelola && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" icon={<Plus />} onClick={() => setEdit({ open: true, row: null })}>Faskes manual</Button>
          <Button icon={<Search />} onClick={() => setMsi(true)}>Cari Master Sarana Index</Button>
        </div>
      )}
      <Card padded={false}>
        <div className="border-b border-border p-4">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Nama, Organization ID, kode BPJS, kab/kota" />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState title="Belum ada faskes" description="Cari di Master Sarana Index atau dari rekomendasi SATUSEHAT Rujukan." />} />
        <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
      </Card>
      {msi && <CariMsiModal onClose={() => setMsi(false)} />}
      {edit.open && <FaskesManualModal row={edit.row} onClose={() => setEdit({ open: false, row: null })} />}
    </div>
  );
}
