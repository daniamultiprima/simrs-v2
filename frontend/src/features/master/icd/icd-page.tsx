"use client";

/**
 * MASTER ICD-10 & ICD-9-CM — /master/icd
 * Daftar kode + flag aturan koding, ubah nama lokal (Indonesia), impor berkas resmi
 * (E-Klaim/iDRG, WHO/Kemenkes CSV, CMS), data bawaan ICD-9-CM, dan sinkron BPJS VClaim.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, FileUp, Plus, RefreshCw } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { useIcdList, useIcdSave, useIcdStatus, type IcdRow, type JenisIcd } from "./api";
import { FlagBadges, IcdImportDialog } from "./icd-import-dialog";
import { IcdSyncDialog } from "./icd-sync-dialog";

const FLAG_OPTS: Record<JenisIcd, { value: string; label: string }[]> = {
  icd10: [
    { value: "asterisk", label: "Asterisk (*)" },
    { value: "bukan_utama", label: "Tidak boleh diagnosis utama" },
    { value: "tidak_valid", label: "Kode kategori (tidak valid)" },
    { value: "jk", label: "Khusus jenis kelamin" },
    { value: "im", label: "Kode ICD-10-IM" },
    { value: "nama_manual", label: "Nama diubah RS" },
  ],
  icd9cm: [
    { value: "tidak_valid", label: "Kode kategori (tidak valid)" },
    { value: "im", label: "Kode ICD-9-CM-IM" },
    { value: "nama_manual", label: "Nama diubah RS" },
  ],
};

export function IcdPage() {
  const { can } = useAuth();
  const canEdit = can("master.kelola");
  const [state, setState] = useUrlState({ jenis: "icd10", q: "", page: "1", flag: "", aktif: "" });
  const jenis = (state.jenis === "icd9cm" ? "icd9cm" : "icd10") as JenisIcd;
  const params = useMemo(
    () => ({ q: state.q || undefined, page: Number(state.page) || 1, limit: 25, flag: state.flag || undefined, aktif: state.aktif || undefined }),
    [state.q, state.page, state.flag, state.aktif],
  );
  const status = useIcdStatus();
  const list = useIcdList(jenis, params);
  const [impor, setImpor] = useState(false);
  const [sync, setSync] = useState(false);
  const [edit, setEdit] = useState<IcdRow | "baru" | null>(null);
  const s = status.data?.[jenis];

  const columns: Column<IcdRow>[] = [
    { key: "kode", header: "Kode", className: "w-24 font-semibold tabular", cell: (r) => r.kode },
    {
      key: "nama",
      header: "Nama",
      cell: (r) => (
        <div className="min-w-0">
          <p>
            {r.nama} {Number(r.nama_manual) ? <Badge tone="accent">lokal</Badge> : null}
          </p>
          {r.nama_en && r.nama_en !== r.nama && <p className="text-xs text-muted">{r.nama_en}</p>}
        </div>
      ),
    },
    { key: "flag", header: "Flag koding", hideOnMobile: true, cell: (r) => <FlagBadges r={r} /> },
    { key: "sumber", header: "Sumber", hideOnMobile: true, className: "w-28", cell: (r) => <span className="text-xs text-muted">{r.sumber ?? "SEED"}</span> },
    { key: "aktif", header: "Aktif", className: "w-20", cell: (r) => (Number(r.aktif) ? <Badge tone="success">Ya</Badge> : <Badge>Tidak</Badge>) },
  ];

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/master" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Master Data
          </Link>
        }
        title="ICD-10 & ICD-9-CM"
        description="Kode diagnosis & prosedur untuk RME, koding klaim INA-CBG/iDRG, dan laporan. Nama yang diubah RS tidak ditimpa impor."
        actions={
          canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" icon={<Plus />} onClick={() => setEdit("baru")}>
                Tambah kode
              </Button>
              {jenis === "icd10" && (
                <Button variant="outline" icon={<RefreshCw />} onClick={() => setSync(true)}>
                  Sinkron BPJS
                </Button>
              )}
              <Button icon={<FileUp />} onClick={() => setImpor(true)}>
                Impor ICD
              </Button>
            </div>
          )
        }
      />

      {s && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card>
            <p className="text-xs text-muted">Total kode {jenis === "icd10" ? "ICD-10" : "ICD-9-CM"}</p>
            <p className="tabular text-2xl font-extrabold">{angka(s.total)}</p>
            <p className="text-xs text-subtle">{angka(s.aktif)} aktif</p>
          </Card>
          <Card>
            <p className="text-xs text-muted">Ber-flag dari berkas resmi</p>
            <p className="tabular text-2xl font-extrabold">{angka(s.berflag)}</p>
            <p className="text-xs text-subtle">sisanya dihitung dari kode</p>
          </Card>
          <Card>
            <p className="text-xs text-muted">Nama diubah RS</p>
            <p className="tabular text-2xl font-extrabold">{angka(s.nama_manual)}</p>
            <p className="text-xs text-subtle">aman dari penimpaan impor</p>
          </Card>
          <Card>
            <p className="text-xs text-muted">Sumber</p>
            <p className="mt-1 text-xs">{s.per_sumber.map((p) => `${p.sumber}: ${angka(p.jumlah)}`).join(" · ")}</p>
            {s.total < (jenis === "icd10" ? 10_000 : 3_000) && <p className="mt-1 text-xs text-warning">Data belum lengkap — gunakan Impor ICD.</p>}
          </Card>
        </div>
      )}

      <Card padded={false}>
        <div className="border-b border-border px-4 pt-3">
          <Tabs value={jenis} onValueChange={(v) => setState({ jenis: v, page: "1", flag: "" })} items={[{ value: "icd10", label: "ICD-10 (diagnosis)" }, { value: "icd9cm", label: "ICD-9-CM (prosedur)" }]} />
        </div>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Cari kode atau nama (Indonesia/Inggris)..." />
          <Select value={state.flag} onChange={(e) => setState({ flag: e.target.value, page: "1" })} className="w-56" placeholder="Semua flag" options={FLAG_OPTS[jenis]} />
          <Select
            value={state.aktif}
            onChange={(e) => setState({ aktif: e.target.value, page: "1" })}
            className="w-40"
            options={[
              { value: "", label: "Semua status" },
              { value: "true", label: "Aktif" },
              { value: "false", label: "Nonaktif" },
            ]}
          />
        </div>
        <DataTable
          columns={columns}
          rows={list.data?.data}
          rowKey={(r) => r.kode}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={list.refetch}
          onRowClick={canEdit ? (r) => setEdit(r) : undefined}
          rowClassName={(r) => (!Number(r.aktif) ? "opacity-60" : undefined)}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      {status.data?.impor_terakhir.length ? (
        <Card className="mt-4">
          <p className="mb-2 text-sm font-bold">Riwayat impor & sinkron</p>
          <ul className="divide-y divide-border text-xs">
            {status.data.impor_terakhir.map((i) => (
              <li key={i.id} className="flex flex-wrap gap-x-3 py-1.5">
                <span className="tabular text-muted">{tanggalJam(i.created_at)}</span>
                <Badge>{i.jenis === "icd10" ? "ICD-10" : "ICD-9-CM"}</Badge>
                <span>{i.nama_file ?? i.format}</span>
                <span className="text-muted">
                  {i.sumber}
                  {i.versi ? ` ${i.versi}` : ""} · baru {angka(i.baru)} · diperbarui {angka(i.diperbarui)} · galat {angka(i.galat)}
                </span>
                <span className="text-subtle">{i.pengguna_nama ?? ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {impor && <IcdImportDialog key={jenis} open={impor} onOpenChange={setImpor} jenis={jenis} bawaanTersedia={Boolean(status.data?.bawaan.icd9cm)} />}
      {sync && <IcdSyncDialog open={sync} onOpenChange={setSync} bpjsAktif={Boolean(status.data?.bpjs_aktif)} />}
      {edit && <IcdForm key={edit === "baru" ? "baru" : edit.kode} jenis={jenis} row={edit === "baru" ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** Form tambah / ubah satu kode. Mengubah nama → ditandai "lokal" (tidak ditimpa impor). */
function IcdForm({ jenis, row, onClose }: { jenis: JenisIcd; row: IcdRow | null; onClose: () => void }) {
  const save = useIcdSave(jenis);
  // Komponen di-remount per kode (prop key) → nilai awal cukup dihitung sekali.
  const [f, setF] = useState<Record<string, string | boolean | number>>(() => ({
      kode: row?.kode ?? "",
      nama: row?.nama ?? "",
      nama_en: row?.nama_en ?? "",
      aktif: row ? Boolean(Number(row.aktif)) : true,
      accpdx: row?.accpdx ?? "",
      validcode: row?.validcode === null || row?.validcode === undefined ? "" : String(row.validcode),
      jenis_kelamin: row?.jenis_kelamin ?? "",
      umur_min_tahun: row?.umur_min_tahun == null ? "" : Number(row.umur_min_tahun),
      umur_maks_tahun: row?.umur_maks_tahun == null ? "" : Number(row.umur_maks_tahun),
  }));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (k: string, v: string | boolean | number) => {
    setF((p) => ({ ...p, [k]: v }));
    setErr((e) => (k in e ? Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)) : e));
  };

  const simpan = async () => {
    // Galat per kolom (sebelumnya hanya toast "Data yang diisi belum benar" tanpa penunjuk kolom).
    const e: Record<string, string> = {};
    if (!row && !String(f.kode ?? "").trim()) e.kode = "Kode wajib diisi";
    if (!String(f.nama ?? "").trim()) e.nama = "Nama wajib diisi";
    for (const k of ["umur_min_tahun", "umur_maks_tahun"] as const) {
      const n = f[k];
      if (typeof n === "number" && (!Number.isInteger(n) || n < 0)) e[k] = "Umur harus bilangan bulat ≥ 0";
    }
    if (!e.umur_min_tahun && !e.umur_maks_tahun && typeof f.umur_min_tahun === "number" && typeof f.umur_maks_tahun === "number" && f.umur_min_tahun > f.umur_maks_tahun) e.umur_maks_tahun = "Umur maks harus ≥ umur min";
    setErr(e);
    if (Object.keys(e).length) return;
    const data: Record<string, unknown> = { nama: f.nama, nama_en: f.nama_en, aktif: f.aktif, validcode: f.validcode === "" ? null : f.validcode };
    if (!row) data.kode = f.kode;
    if (jenis === "icd10") Object.assign(data, { accpdx: f.accpdx || null, jenis_kelamin: f.jenis_kelamin || null, umur_min_tahun: f.umur_min_tahun === "" ? null : f.umur_min_tahun, umur_maks_tahun: f.umur_maks_tahun === "" ? null : f.umur_maks_tahun });
    try {
      await save.mutateAsync({ kode: row?.kode, data });
      toast.success(row ? "Kode diperbarui" : "Kode ditambahkan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={row ? `Ubah ${row.kode}` : `Tambah kode ${jenis === "icd10" ? "ICD-10" : "ICD-9-CM"}`}
      description="Nama yang diubah di sini ditandai lokal dan tidak akan ditimpa oleh impor berikutnya."
      onSubmit={simpan}
      footer={
        <Button type="submit" loading={save.isPending}>
          Simpan
        </Button>
      }
    >
      <FormGrid>
        {!row && (
          <Field label="Kode" required error={err.kode} hint={jenis === "icd10" ? "mis. A09, J18.9" : "mis. 89.52"}>
            <Input invalid={Boolean(err.kode)} value={String(f.kode ?? "")} onChange={(e) => set("kode", e.target.value.toUpperCase())} maxLength={10} />
          </Field>
        )}
        <Field label="Nama tampil (Indonesia)" required error={err.nama} className="sm:col-span-2">
          <Input invalid={Boolean(err.nama)} value={String(f.nama ?? "")} onChange={(e) => set("nama", e.target.value)} maxLength={255} />
        </Field>
        <Field label="Judul resmi (Inggris)" className="sm:col-span-2">
          <Input value={String(f.nama_en ?? "")} onChange={(e) => set("nama_en", e.target.value)} maxLength={255} />
        </Field>
        <Field label="Valid untuk koding">
          <Select value={String(f.validcode ?? "")} onChange={(e) => set("validcode", e.target.value)} options={[{ value: "", label: "Belum diketahui" }, { value: "1", label: "Ya (paling rinci)" }, { value: "0", label: "Tidak (kategori)" }]} />
        </Field>
        {jenis === "icd10" && (
          <>
            <Field label="Boleh diagnosis utama (accpdx)">
              <Select value={String(f.accpdx ?? "")} onChange={(e) => set("accpdx", e.target.value)} options={[{ value: "", label: "Hitung dari kode" }, { value: "Y", label: "Ya" }, { value: "N", label: "Tidak" }]} />
            </Field>
            <Field label="Khusus jenis kelamin">
              <Select value={String(f.jenis_kelamin ?? "")} onChange={(e) => set("jenis_kelamin", e.target.value)} options={[{ value: "", label: "Semua / hitung dari kode" }, { value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }]} />
            </Field>
            <Field label="Umur (tahun) min – maks" error={err.umur_min_tahun ?? err.umur_maks_tahun}>
              <div className="flex gap-2">
                <AngkaInput bulat aria-label="Umur minimal (tahun)" value={f.umur_min_tahun as number | ""} onChange={(v) => set("umur_min_tahun", v)} invalid={!!err.umur_min_tahun} />
                <AngkaInput bulat aria-label="Umur maksimal (tahun)" value={f.umur_maks_tahun as number | ""} onChange={(v) => set("umur_maks_tahun", v)} invalid={!!err.umur_maks_tahun} />
              </div>
            </Field>
          </>
        )}
        <Field label="Status">
          <Switch checked={Boolean(f.aktif)} onChange={(v) => set("aktif", v)} label={f.aktif ? "Aktif" : "Nonaktif"} />
        </Field>
      </FormGrid>
    </Modal>
  );
}
