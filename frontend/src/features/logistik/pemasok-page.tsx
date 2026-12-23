"use client";

/**
 * MASTER PEMASOK (PBF / vendor) & BARANG UMUM (non-medis: ATK, linen, bahan gizi).
 * Izin PBF yang kedaluwarsa / segera berakhir ditandai — penting untuk
 * memastikan obat & alkes hanya dibeli dari distributor resmi.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, telepon } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { useLogList, useLogMutation, type BarangUmum, type Pemasok } from "./api";
import { AngkaInput, NpwpInput, TeleponInput, UangInput } from "@/components/ui/standar-input";

const KATEGORI_PEMASOK = [
  { value: "PBF_OBAT", label: "PBF Obat" },
  { value: "PBF_ALKES", label: "Distributor Alkes" },
  { value: "UMUM", label: "Barang umum" },
  { value: "JASA", label: "Jasa" },
];

type FormVals = Record<string, string | number | boolean | null>;

/** Form generik sederhana: daftar field -> input. (Form dipasang ulang tiap dibuka.) */
function useForm(initial: FormVals) {
  const [v, setV] = useState<FormVals>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const bind = (k: string) => ({ value: (v[k] ?? "") as string, onChange: (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value })) });
  return { v, setV, errors, setErrors, bind };
}

type FormProps<T> = { open: boolean; onOpenChange: (o: boolean) => void; row: T | null };

/** Validasi angka dari AngkaInput/UangInput ("" = kosong boleh, NaN = teks tidak valid). → pesan galat | null. */
function cekAngka(v: FormVals[string], min: number, maks?: number): string | null {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  if (Number.isNaN(n)) return "Isi angka yang valid, mis. 1.500 atau 12,5";
  if (n < min) return `Minimal ${min}`;
  if (maks !== undefined && n > maks) return `Maksimal ${maks}`;
  return null;
}

/** Nilai numerik dari API (bisa string "1.500" = 1,5 dari Postgres numeric) → number agar AngkaInput tidak membacanya 1500. */
const keAngka = (v: unknown) => (v === null || v === undefined || v === "" ? "" : Number(v));

function PemasokForm(props: FormProps<Pemasok>) {
  return props.open ? <PemasokFormBody key={props.row?.id ?? "baru"} {...props} /> : null;
}

function PemasokFormBody({ open, onOpenChange, row }: FormProps<Pemasok>) {
  const f = useForm(row ? { ...row, aktif: Boolean(row.aktif) } : { kategori: "UMUM", termin_hari: 30, aktif: true });
  const save = useLogMutation<void>(row ? "patch" : "post", () => (row ? `/logistik/pemasok/${row.id}` : "/logistik/pemasok"), () => {
    const keys = ["kode", "nama", "kategori", "npwp", "alamat", "kota", "telepon", "email", "kontak_nama", "bank_nama", "bank_rekening", "bank_atas_nama", "termin_hari", "no_izin", "izin_berlaku", "aktif"];
    return Object.fromEntries(keys.map((k) => [k, f.v[k] === "" ? null : f.v[k]]));
  });
  const submit = async () => {
    const galat = cekAngka(f.v.termin_hari, 0, 365);
    if (galat) return f.setErrors({ termin_hari: galat });
    try {
      await save.mutateAsync();
      toast.success("Pemasok tersimpan");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: f.setErrors });
    }
  };
  const fld = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <Field label={label} error={f.errors[k]} required={Boolean(props.required)}>
      <Input {...f.bind(k)} invalid={Boolean(f.errors[k])} {...props} />
    </Field>
  );
  return (
    <Drawer open={open} onOpenChange={onOpenChange} dismissable={false} width="max-w-3xl" title={row ? `Ubah pemasok — ${row.nama}` : "Pemasok baru"} onSubmit={submit} footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={save.isPending}>Simpan</Button></>}>
      <div className="space-y-8">
        <FormSection title="Identitas">
          <FormGrid cols={3}>
            {fld("kode", "Kode", { required: true, maxLength: 20 })}
            <div className="sm:col-span-2">{fld("nama", "Nama pemasok", { required: true })}</div>
            <Field label="Kategori"><Select {...f.bind("kategori")} options={KATEGORI_PEMASOK} /></Field>
            <Field label="NPWP" error={f.errors.npwp} hint="16 digit; 15 digit lama otomatis diberi awalan 0">
              <NpwpInput value={(f.v.npwp ?? "") as string} onChange={(x) => f.setV((p) => ({ ...p, npwp: x }))} invalid={Boolean(f.errors.npwp)} />
            </Field>
            <Field label="Termin bayar (hari)" error={f.errors.termin_hari} hint="0–365 hari">
              <AngkaInput bulat value={(f.v.termin_hari ?? "") as number | ""} onChange={(x) => f.setV((p) => ({ ...p, termin_hari: x }))} invalid={Boolean(f.errors.termin_hari)} trailing="hari" />
            </Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Kontak">
          <FormGrid cols={3}>
            <div className="sm:col-span-2">{fld("alamat", "Alamat")}</div>
            {fld("kota", "Kota")}
            <Field label="Telepon" error={f.errors.telepon}>
              <TeleponInput value={(f.v.telepon ?? "") as string} onChange={(x) => f.setV((p) => ({ ...p, telepon: x }))} placeholder="061-4567890" invalid={Boolean(f.errors.telepon)} />
            </Field>
            {fld("email", "Email", { type: "email" })}
            {fld("kontak_nama", "Nama kontak")}
          </FormGrid>
        </FormSection>
        <FormSection title="Rekening & izin">
          <FormGrid cols={3}>
            {fld("bank_nama", "Bank")}
            {fld("bank_rekening", "No. rekening", { inputMode: "numeric" })}
            {fld("bank_atas_nama", "Atas nama")}
            {fld("no_izin", "No. izin PBF / usaha")}
            {fld("izin_berlaku", "Izin berlaku sampai", { type: "date" })}
            <Field label="Status"><Switch checked={Boolean(f.v.aktif)} onChange={(c) => f.setV((p) => ({ ...p, aktif: c }))} label={f.v.aktif ? "Aktif" : "Nonaktif"} /></Field>
          </FormGrid>
        </FormSection>
      </div>
    </Drawer>
  );
}

function BarangForm(props: FormProps<BarangUmum>) {
  return props.open ? <BarangFormBody key={props.row?.id ?? "baru"} {...props} /> : null;
}

function BarangFormBody({ open, onOpenChange, row }: FormProps<BarangUmum>) {
  const f = useForm(
    row
      ? { ...row, aktif: Boolean(row.aktif), kelas_ven: row.kelas_ven ?? "", harga_beli: keAngka(row.harga_beli), stok_minimum: keAngka(row.stok_minimum), lead_time_hari: keAngka(row.lead_time_hari) }
      : { jenis: "NON_MEDIS", lead_time_hari: 7, stok_minimum: 0, harga_beli: 0, aktif: true, kelas_ven: "" },
  );
  const save = useLogMutation<void>(row ? "patch" : "post", () => (row ? `/logistik/barang-umum/${row.id}` : "/logistik/barang-umum"), () => {
    const keys = ["kode", "nama", "jenis", "kategori_umum", "satuan", "harga_beli", "stok_minimum", "lead_time_hari", "kelas_ven", "aktif"];
    return Object.fromEntries(keys.map((k) => [k, f.v[k] === "" ? null : f.v[k]]));
  });
  const submit = async () => {
    const galat = Object.fromEntries(
      ([["harga_beli", cekAngka(f.v.harga_beli, 0)], ["stok_minimum", cekAngka(f.v.stok_minimum, 0)], ["lead_time_hari", cekAngka(f.v.lead_time_hari, 0)]] as const).filter(([, g]) => g),
    );
    if (Object.keys(galat).length) return f.setErrors(galat as Record<string, string>);
    try {
      await save.mutateAsync();
      toast.success("Barang tersimpan");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: f.setErrors });
    }
  };
  return (
    <Drawer open={open} onOpenChange={onOpenChange} dismissable={false} width="max-w-2xl" title={row ? `Ubah barang — ${row.nama}` : "Barang umum baru"} onSubmit={submit} footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={save.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Kode" required error={f.errors.kode}><Input {...f.bind("kode")} /></Field>
        <Field label="Jenis"><Select {...f.bind("jenis")} options={[{ value: "NON_MEDIS", label: "Non-medis (ATK, kebersihan, dll.)" }, { value: "LINEN", label: "Linen" }, { value: "GIZI", label: "Bahan makanan / gizi" }]} /></Field>
        <Field label="Nama barang" required error={f.errors.nama} className="sm:col-span-2"><Input {...f.bind("nama")} /></Field>
        <Field label="Kategori" hint="mis. ATK, Kebersihan, Rumah tangga"><Input {...f.bind("kategori_umum")} /></Field>
        <Field label="Satuan" required error={f.errors.satuan}><Input {...f.bind("satuan")} placeholder="Rim, Pcs, Box, Kg" /></Field>
        <Field label="Harga beli terakhir" error={f.errors.harga_beli}><UangInput desimal={2} value={(f.v.harga_beli ?? "") as number | ""} onChange={(x) => f.setV((p) => ({ ...p, harga_beli: x }))} invalid={Boolean(f.errors.harga_beli)} /></Field>
        <Field label="Stok minimum" error={f.errors.stok_minimum}><AngkaInput value={(f.v.stok_minimum ?? "") as number | ""} onChange={(x) => f.setV((p) => ({ ...p, stok_minimum: x }))} invalid={Boolean(f.errors.stok_minimum)} /></Field>
        <Field label="Lead time (hari)" hint="Lama pesan sampai barang datang" error={f.errors.lead_time_hari}><AngkaInput bulat value={(f.v.lead_time_hari ?? "") as number | ""} onChange={(x) => f.setV((p) => ({ ...p, lead_time_hari: x }))} invalid={Boolean(f.errors.lead_time_hari)} trailing="hari" /></Field>
        <Field label="Kelas VEN"><Select {...f.bind("kelas_ven")} placeholder="— Belum diklasifikasi —" options={[{ value: "V", label: "Vital" }, { value: "E", label: "Esensial" }, { value: "N", label: "Non-esensial" }]} /></Field>
        <Field label="Status"><Switch checked={Boolean(f.v.aktif)} onChange={(c) => f.setV((p) => ({ ...p, aktif: c }))} label={f.v.aktif ? "Aktif" : "Nonaktif"} /></Field>
      </FormGrid>
    </Drawer>
  );
}

const IZIN_TONE = { KEDALUWARSA: "danger", SEGERA: "warning", BERLAKU: "success" } as const;

export function PemasokPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "pemasok", q: "", page: "1" });
  const [edit, setEdit] = useState<{ tipe: "pemasok" | "barang"; row: Pemasok | BarangUmum | null } | null>(null);
  const pemasok = useLogList<Pemasok>("/logistik/pemasok", { q: s.q, page: Number(s.page) }, s.tab === "pemasok");
  const barang = useLogList<BarangUmum>("/logistik/barang-umum", { q: s.q, page: Number(s.page) }, s.tab === "barang");
  const bolehUbah = can("logistik.pemasok");

  return (
    <>
      <PageHeader
        title="Pemasok & Barang Umum"
        description="Data pemasok / PBF dan barang non-medis yang dikelola gudang."
        actions={
          <>
            {s.tab !== "barang" && <ExportMenu dataset="pemasok" params={{ q: s.q }} size="md" />}
            {bolehUbah && <Button icon={<Plus />} onClick={() => setEdit({ tipe: s.tab === "barang" ? "barang" : "pemasok", row: null })}>{s.tab === "barang" ? "Barang baru" : "Pemasok baru"}</Button>}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <Tabs variant="pill" value={s.tab} onValueChange={(tab) => set({ tab, page: "1", q: "" })} items={[{ value: "pemasok", label: "Pemasok" }, { value: "barang", label: "Barang umum" }]} />
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder={s.tab === "barang" ? "Kode, nama, kategori" : "Kode, nama, kota"} />
        </div>
        {s.tab === "pemasok" ? (
          <>
            <DataTable<Pemasok>
              rows={pemasok.data?.data}
              loading={pemasok.isLoading}
              error={pemasok.error ? errorMessage(pemasok.error) : null}
              rowKey={(r) => r.id}
              onRowClick={bolehUbah ? (r) => setEdit({ tipe: "pemasok", row: r }) : undefined}
              columns={[
                { key: "nama", header: "Pemasok", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode} · {KATEGORI_PEMASOK.find((k) => k.value === r.kategori)?.label}</p></div>) },
                { key: "kontak", header: "Kontak", hideOnMobile: true, cell: (r) => (<div><p>{telepon(r.telepon)}</p><p className="text-xs text-muted">{r.kota ?? ""}</p></div>) },
                { key: "termin", header: "Termin", align: "right", cell: (r) => `${r.termin_hari} hari` },
                { key: "izin", header: "Izin", cell: (r) => (r.status_izin ? <Badge tone={IZIN_TONE[r.status_izin]}>{r.status_izin === "BERLAKU" ? "Berlaku" : r.status_izin === "SEGERA" ? "Segera habis" : "Kedaluwarsa"} · {tanggalSingkat(r.izin_berlaku)}</Badge> : <span className="text-muted">-</span>) },
                { key: "aktif", header: "Status", cell: (r) => <Badge tone={r.aktif ? "success" : "neutral"}>{r.aktif ? "Aktif" : "Nonaktif"}</Badge> },
              ]}
            />
            <Pagination meta={pemasok.data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
          </>
        ) : (
          <>
            <DataTable<BarangUmum>
              rows={barang.data?.data}
              loading={barang.isLoading}
              error={barang.error ? errorMessage(barang.error) : null}
              rowKey={(r) => r.id}
              onRowClick={bolehUbah ? (r) => setEdit({ tipe: "barang", row: r }) : undefined}
              columns={[
                { key: "nama", header: "Barang", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode} · {r.kategori_umum ?? r.jenis}</p></div>) },
                { key: "satuan", header: "Satuan", cell: (r) => r.satuan },
                { key: "harga", header: "Harga beli", align: "right", cell: (r) => <span className="tabular">{rupiah(r.harga_beli)}</span> },
                { key: "stok", header: "Stok total", align: "right", cell: (r) => <span className="tabular">{angka(r.stok_total, 2)}</span> },
                { key: "ven", header: "VEN / lead", hideOnMobile: true, cell: (r) => <span className="text-muted">{r.kelas_ven ?? "-"} · {r.lead_time_hari} hr</span> },
                { key: "aktif", header: "Status", cell: (r) => <Badge tone={r.aktif ? "success" : "neutral"}>{r.aktif ? "Aktif" : "Nonaktif"}</Badge> },
              ]}
            />
            <Pagination meta={barang.data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
          </>
        )}
      </Card>
      <PemasokForm open={edit?.tipe === "pemasok"} onOpenChange={(o) => !o && setEdit(null)} row={edit?.tipe === "pemasok" ? (edit.row as Pemasok | null) : null} />
      <BarangForm open={edit?.tipe === "barang"} onOpenChange={(o) => !o && setEdit(null)} row={edit?.tipe === "barang" ? (edit.row as BarangUmum | null) : null} />
    </>
  );
}
