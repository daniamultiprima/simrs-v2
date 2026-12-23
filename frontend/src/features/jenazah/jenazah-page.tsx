"use client";

/**
 * PEMULASARAAN JENAZAH — tiga tab:
 *   Register : daftar jenazah (otomatis dari pasien meninggal + DOA/kiriman luar manual)
 *   Slot     : papan lemari pendingin / meja (okupansi) + master slot
 *   Rekap    : jumlah per asal, tanpa identitas, forensik, layanan & nilai (Excel)
 */
import { useState } from "react";
import { toast } from "sonner";
import { BarChart3, Box, Download, Plus, Skull, Snowflake } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { angka, rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { JenazahDrawer } from "./jenazah-drawer";
import { LABEL_ASAL, LABEL_SLOT, STATUS_JENAZAH, useJenazahAction, useJenazahList, usePapanSlot, useRekapJenazah, type AsalJenazah, type Jenazah, type Slot } from "./api";

const BARU = { asal: "DOA" as AsalJenazah, pasien_id: null as number | null, identitas_diketahui: true, nama: "", jenis_kelamin: "TIDAK_DIKETAHUI", perkiraan_umur: "", ciri_ciri: "", agama: "", waktu_meninggal: "", pengantar: "", asal_instansi: "" };
const opt = (v: string) => (v.trim() === "" ? undefined : v.trim());
const dt = (v: string) => (v ? `${v.replace("T", " ")}:00` : undefined);

function RegisterTab({ boleh }: { boleh: boolean }) {
  const [f, setF] = useUrlState({ status: "", q: "", dari: "", sampai: "" });
  const { data = [], isLoading, error, refetch } = useJenazahList(f);
  const action = useJenazahAction();
  const [detail, setDetail] = useState<number | null>(null);
  const [baru, setBaru] = useState(false);
  const [form, setForm] = useState(BARU);

  const simpan = async () => {
    try {
      const r = await action.mutateAsync({
        path: "/jenazah",
        body: {
          asal: form.asal,
          pasien_id: form.pasien_id,
          identitas_diketahui: form.identitas_diketahui,
          nama: opt(form.nama),
          jenis_kelamin: form.jenis_kelamin,
          perkiraan_umur: opt(form.perkiraan_umur),
          ciri_ciri: opt(form.ciri_ciri),
          agama: opt(form.agama),
          waktu_meninggal: dt(form.waktu_meninggal),
          pengantar: opt(form.pengantar),
          asal_instansi: opt(form.asal_instansi),
        },
      });
      toast.success(`Register ${r.no_register} dibuat`);
      setBaru(false);
      setForm(BARU);
      setDetail(r.id);
    } catch (e) {
      toastGagal(e);
    }
  };

  const cols: Column<Jenazah>[] = [
    { key: "no", header: "No. register", cell: (r) => <span className="font-mono text-xs">{r.no_register}</span> },
    {
      key: "nama",
      header: "Jenazah",
      cell: (r) => (
        <span>
          <span className="font-semibold">{r.nama}</span>
          <span className="block text-xs text-muted">{r.no_rm ? `RM ${r.no_rm}` : LABEL_ASAL[r.asal]}</span>
        </span>
      ),
    },
    { key: "asal", header: "Asal", cell: (r) => LABEL_ASAL[r.asal], hideOnMobile: true },
    { key: "diterima", header: "Diterima", cell: (r) => tanggalJam(r.waktu_diterima), hideOnMobile: true },
    { key: "slot", header: "Slot", cell: (r) => r.slot_kode ?? "-", hideOnMobile: true },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={r.status} map={STATUS_JENAZAH} />
          {!r.identitas_diketahui && <Badge tone="danger">Tanpa identitas</Badge>}
          {r.forensik_status === "DIMINTA" && <Badge tone="warning">Forensik</Badge>}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-44">
            <Select value={f.status} onChange={(e) => setF({ status: e.target.value })} placeholder="Semua aktif" options={Object.entries(STATUS_JENAZAH).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          <Field label="Dari" className="w-40">
            <Input type="date" value={f.dari} onChange={(e) => setF({ dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={f.sampai} onChange={(e) => setF({ sampai: e.target.value })} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Nama / No. RM / No. register" className="w-full sm:w-64" />
          {boleh && (
            <Button className="ml-auto" icon={<Plus />} onClick={() => setBaru(true)}>
              Register DOA / Kiriman Luar
            </Button>
          )}
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={(r) => setDetail(r.id)} empty={<EmptyState icon={<Skull />} title="Belum ada register jenazah" description="Pasien yang dipulangkan dengan status meninggal otomatis tercatat di sini." />} />
      </Card>

      <Modal
        open={baru}
        onOpenChange={setBaru}
        size="lg"
        title="Register Jenazah"
        description="Untuk DOA, kiriman luar, atau pasien RS yang belum tercatat otomatis."
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBaru(false)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormGrid cols={2}>
            <Field label="Asal" required>
              <Select value={form.asal} onChange={(e) => setForm({ ...form, asal: e.target.value as AsalJenazah })} options={Object.entries(LABEL_ASAL).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Identitas">
              <Switch checked={form.identitas_diketahui} onChange={(v) => setForm({ ...form, identitas_diketahui: v, pasien_id: v ? form.pasien_id : null })} label={form.identitas_diketahui ? "Diketahui" : "Tanpa identitas"} />
            </Field>
          </FormGrid>
          {form.identitas_diketahui && (
            <Field label="Pasien terdaftar (opsional)" hint="Kosongkan bila bukan pasien RS — isi nama di bawah.">
              <Combobox<number> endpoint="/pasien/options" minChars={2} value={form.pasien_id} onChange={(v) => setForm({ ...form, pasien_id: v })} placeholder="Cari nama / No. RM" />
            </Field>
          )}
          {!form.pasien_id && (
            <FormGrid cols={2}>
              <Field label={form.identitas_diketahui ? "Nama" : "Nama sementara"} required={form.identitas_diketahui}>
                <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} placeholder={form.identitas_diketahui ? "" : "Mr. X"} />
              </Field>
              <Field label="Jenis kelamin">
                <Select value={form.jenis_kelamin} onChange={(e) => setForm({ ...form, jenis_kelamin: e.target.value })} options={[{ value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }, { value: "TIDAK_DIKETAHUI", label: "Tidak diketahui" }]} />
              </Field>
              <Field label="Perkiraan umur">
                <Input value={form.perkiraan_umur} onChange={(e) => setForm({ ...form, perkiraan_umur: e.target.value })} />
              </Field>
              <Field label="Agama">
                <Input value={form.agama} onChange={(e) => setForm({ ...form, agama: e.target.value })} />
              </Field>
            </FormGrid>
          )}
          {!form.identitas_diketahui && (
            <Field label="Ciri-ciri" required hint="Ciri fisik, pakaian, tato/tanda lahir, barang bawaan.">
              <Textarea rows={3} value={form.ciri_ciri} onChange={(e) => setForm({ ...form, ciri_ciri: e.target.value })} />
            </Field>
          )}
          <FormGrid cols={3}>
            <Field label="Waktu meninggal (perkiraan)">
              <Input type="datetime-local" value={form.waktu_meninggal} onChange={(e) => setForm({ ...form, waktu_meninggal: e.target.value })} />
            </Field>
            <Field label="Pengantar">
              <Input value={form.pengantar} onChange={(e) => setForm({ ...form, pengantar: e.target.value })} />
            </Field>
            <Field label="Instansi pengirim">
              <Input value={form.asal_instansi} onChange={(e) => setForm({ ...form, asal_instansi: e.target.value })} placeholder="RS / Polsek / ..." />
            </Field>
          </FormGrid>
        </div>
      </Modal>
      <JenazahDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </div>
  );
}

function SlotTab({ kelola }: { kelola: boolean }) {
  const { data = [], isLoading, error, refetch } = usePapanSlot();
  const action = useJenazahAction();
  const [detail, setDetail] = useState<number | null>(null);
  const [form, setForm] = useState<{ id?: number; kode: string; nama: string; jenis: Slot["jenis"]; kondisi: Slot["kondisi"] } | null>(null);

  const simpan = async () => {
    if (!form?.kode || !form.nama) return toast.error("Kode & nama wajib diisi");
    try {
      const body = { kode: form.kode, nama: form.nama, jenis: form.jenis, kondisi: form.kondisi };
      await action.mutateAsync(form.id ? { method: "patch", path: `/jenazah/slot/${form.id}`, body } : { path: "/jenazah/slot", body });
      toast.success("Slot tersimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e);
    }
  };

  if (isLoading) return <Skeleton className="h-48" />;
  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />;
  const terisi = data.filter((s) => s.jenazah_id).length;
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Slot aktif" value={angka(data.length)} icon={<Box />} />
        <StatCard label="Terisi" value={angka(terisi)} icon={<Snowflake />} tone="info" />
        <StatCard label="Kosong & siap" value={angka(data.filter((s) => !s.jenazah_id && s.kondisi === "BAIK").length)} icon={<Box />} tone="success" />
      </div>
      <Card>
        <CardHeader
          title="Papan slot"
          description="Klik slot terisi untuk membuka register jenazah."
          actions={
            kelola && (
              <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setForm({ kode: "", nama: "", jenis: "LEMARI_PENDINGIN", kondisi: "BAIK" })}>
                Slot baru
              </Button>
            )
          }
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {data.map((s) => (
            <div key={s.id} className={cn("rounded-xl border p-3", s.jenazah_id ? "border-info/40 bg-info-soft" : s.kondisi !== "BAIK" ? "border-danger/40 bg-danger-soft" : "border-border")}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">{s.kode}</span>
                <Badge tone={s.kondisi === "BAIK" ? "neutral" : "danger"}>{s.kondisi === "BAIK" ? LABEL_SLOT[s.jenis] : s.kondisi}</Badge>
              </div>
              {s.jenazah_id ? (
                <button type="button" className="mt-2 w-full text-left text-sm hover:underline" onClick={() => setDetail(s.jenazah_id!)}>
                  <span className="block font-semibold">{s.jenazah_nama}</span>
                  <span className="block text-xs text-muted">
                    {s.no_register} · sejak {tanggalJam(s.masuk_slot_at)}
                  </span>
                </button>
              ) : (
                <p className="mt-2 text-sm text-muted">Kosong</p>
              )}
              {kelola && (
                <button type="button" className="mt-2 text-xs text-primary-700 hover:underline" onClick={() => setForm({ id: s.id, kode: s.kode, nama: s.nama, jenis: s.jenis, kondisi: s.kondisi })}>
                  Ubah slot
                </button>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? "Ubah Slot" : "Slot Baru"}
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {form && (
          <FormGrid cols={2}>
            <Field label="Kode" required>
              <Input value={form.kode} onChange={(e) => setForm({ ...form, kode: e.target.value })} />
            </Field>
            <Field label="Nama" required>
              <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} />
            </Field>
            <Field label="Jenis">
              <Select value={form.jenis} onChange={(e) => setForm({ ...form, jenis: e.target.value as Slot["jenis"] })} options={Object.entries(LABEL_SLOT).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Kondisi">
              <Select value={form.kondisi} onChange={(e) => setForm({ ...form, kondisi: e.target.value as Slot["kondisi"] })} options={[{ value: "BAIK", label: "Baik" }, { value: "PERAWATAN", label: "Perawatan" }, { value: "RUSAK", label: "Rusak" }]} />
            </Field>
          </FormGrid>
        )}
      </Modal>
      <JenazahDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </div>
  );
}

function RekapTab() {
  const awal = new Date();
  awal.setDate(1);
  const [p, setP] = useState({ dari: toInputDate(awal), sampai: toInputDate() });
  const { data, isLoading, error, refetch } = useRekapJenazah(p);
  const unduh = () =>
    data &&
    exportExcel({
      filename: `rekap-jenazah-${p.dari}-${p.sampai}`,
      sheets: [
        {
          name: "Layanan",
          title: "REKAP LAYANAN PEMULASARAAN JENAZAH",
          subtitle: `Periode ${tanggal(p.dari)} s.d. ${tanggal(p.sampai)}`,
          columns: [
            { header: "Kode", key: "kode", width: 14 },
            { header: "Layanan", key: "nama", width: 44 },
            // Format eksplisit: nilai DECIMAL dari MySQL berupa teks → tanpa format tersimpan sebagai teks di Excel.
            { header: "Jumlah", key: "qty", width: 10, format: "number" },
            { header: "Nilai", key: "nilai", width: 16, format: "rupiah" },
          ],
          rows: data.layanan,
        },
      ],
    });
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-40">
            <Input type="date" value={p.dari} onChange={(e) => setP({ ...p, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={p.sampai} onChange={(e) => setP({ ...p, sampai: e.target.value })} />
          </Field>
          <Button variant="outline" icon={<Download />} className="ml-auto" disabled={!data} onClick={unduh}>
            Excel
          </Button>
        </div>
      </Card>
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : (
        data && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Total jenazah" value={angka(data.total)} hint={`${angka(data.diserahkan)} diserahkan`} icon={<Skull />} />
              <StatCard label="Meninggal di RS" value={angka(data.dari_rs)} hint={`DOA ${angka(data.doa)} · kiriman ${angka(data.kiriman_luar)}`} icon={<BarChart3 />} tone="info" />
              <StatCard label="Tanpa identitas" value={angka(data.tanpa_identitas)} icon={<Skull />} tone="danger" />
              <StatCard label="Forensik" value={angka(data.forensik)} icon={<BarChart3 />} tone="warning" />
            </div>
            <Card>
              <CardHeader title="Layanan pemulasaraan" />
              {data.layanan.length ? (
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-border">
                    {data.layanan.map((l) => (
                      <tr key={l.kode}>
                        <td className="py-2">{l.nama}</td>
                        <td className="tabular py-2 text-right">{angka(l.qty)}</td>
                        <td className="tabular py-2 text-right font-semibold">{rupiah(l.nilai)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-muted">Belum ada layanan pada periode ini.</p>
              )}
            </Card>
          </>
        )
      )}
    </div>
  );
}

export function JenazahPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "register" });
  return (
    <div className="space-y-6">
      <PageHeader title="Pemulasaraan Jenazah" description="Register jenazah, lemari pendingin, layanan pemulasaraan, forensik, dan serah terima ke keluarga." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "register", label: "Register", icon: <Skull /> },
          { value: "slot", label: "Slot & Lemari", icon: <Snowflake /> },
          { value: "rekap", label: "Rekap", icon: <BarChart3 /> },
        ]}
      >
        <TabPanel value="register" className="pt-5">
          <RegisterTab boleh={can("jenazah.layani")} />
        </TabPanel>
        <TabPanel value="slot" className="pt-5">
          <SlotTab kelola={can("jenazah.kelola")} />
        </TabPanel>
        <TabPanel value="rekap" className="pt-5">
          <RekapTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}
