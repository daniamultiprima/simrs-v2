"use client";

/**
 * IMUNISASI — pencatatan vaksin yang diberikan di RS & status pelaporannya.
 *   Daftar  : pemberian per periode + status lapor (SATUSEHAT → ASIK), kirim ulang / tandai manual
 *   Jatuh tempo : daftar kerja anak yang jatuh tempo / terlambat (kejar) — jadwal-tabs.tsx
 *   Jadwal & riwayat pasien : jadwal KMK 1098/2024 (IDL, kejar, dosis tidak sah), riwayat luar RS, KIPI
 *   KIPI    : laporan KIPI terstruktur per periode (Permenkes 12/2017) — kipi.tsx
 *   Jadwal nasional : definisi jadwal & pengaturan pengingat
 *   Vaksin  : master vaksin & kode KFA (wajib untuk SATUSEHAT)
 * Validasi server: vaksin kedaluwarsa ditolak, dosis di luar seri ditolak, dosis ganda ditolak.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlarmClock, CalendarRange, FileSpreadsheet, History, Package, Plus, RefreshCw, Send, ShieldAlert, Syringe } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDate, toInputDateTime, umur } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import type { Kunjungan } from "@/lib/types";
import { LABEL_RUTE, STATUS_LAPOR, useImnAction, useImunisasiList, useVaksin, type Imunisasi, type Rute, type Vaksin } from "./api";
import { JadwalNasionalTab, JadwalPasienTab, JatuhTempoTab } from "./jadwal-tabs";
import { KipiModal, KipiTab, type ImunisasiRingkas } from "./kipi";

type Form = { pasien_id: number | null; kunjungan_id: number | null; vaksin_id: number | null; dosis_ke: number | ""; waktu: string; no_batch: string; kedaluwarsa: string; lokasi_suntik: string; rute: string; nakes_id: number | null; kipi: string };
const kosong = (): Form => ({ pasien_id: null, kunjungan_id: null, vaksin_id: null, dosis_ke: 1, waktu: toInputDateTime(), no_batch: "", kedaluwarsa: "", lokasi_suntik: "", rute: "", nakes_id: null, kipi: "" });
const dosisMaksValid = (n: number) => Number.isInteger(n) && n >= 1 && n <= 10;

function CatatModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState<Form>(kosong);
  const { data: vaksin = [] } = useVaksin();
  const action = useImnAction();
  const v = vaksin.find((x) => x.id === f.vaksin_id);
  // SATUSEHAT Immunization WAJIB mereferensikan Encounter → pemberian harus dikaitkan ke kunjungan
  // (tanpa kunjungan, data hanya bisa diinput manual di ASIK).
  const qc = useQueryClient();
  const kunjunganQuery = (pasienId: number) => ({
    queryKey: ["imunisasi", "kunjungan-pasien", pasienId],
    queryFn: ({ signal }: { signal?: AbortSignal }) =>
      api.list<Kunjungan>("/kunjungan", { pasien_id: pasienId, limit: 20, sort: "waktu", dir: "desc" }, signal).then((r) => r.data.filter((k) => k.status !== "BATAL")),
  });
  const kunjungan = useQuery({ ...kunjunganQuery(f.pasien_id ?? 0), enabled: open && Boolean(f.pasien_id) });
  const pilihPasien = async (pasienId: number | null) => {
    setF((x) => ({ ...x, pasien_id: pasienId, kunjungan_id: null }));
    if (!pasienId) return;
    // Kunjungan yang sedang berjalan dipilih otomatis (petugas tetap bisa mengganti).
    const list = await qc.fetchQuery(kunjunganQuery(pasienId)).catch(() => [] as Kunjungan[]);
    const aktif = list.find((k) => k.status !== "SELESAI");
    if (aktif) setF((x) => (x.pasien_id === pasienId && !x.kunjungan_id ? { ...x, kunjungan_id: Number(aktif.id) } : x));
  };
  const simpan = async () => {
    if (action.isPending) return;
    if (!f.pasien_id || !f.vaksin_id) return toast.error("Pilih pasien & vaksin");
    const dosis = f.dosis_ke === "" ? NaN : f.dosis_ke;
    if (!Number.isInteger(dosis) || dosis < 1 || dosis > (v?.dosis_maks ?? 10)) return toast.error(`Dosis ke- harus 1–${v?.dosis_maks ?? 10}`);
    if (!f.no_batch.trim()) return toast.error("Nomor batch wajib diisi");
    if (!f.waktu) return toast.error("Waktu pemberian wajib diisi");
    try {
      await action.mutateAsync({
        path: "/imunisasi",
        body: { ...f, no_batch: f.no_batch.trim(), dosis_ke: dosis, waktu: f.waktu.replace("T", " "), rute: f.rute || undefined, kedaluwarsa: f.kedaluwarsa || null, kipi: f.kipi || null, lokasi_suntik: f.lokasi_suntik || null },
      });
      toast.success("Imunisasi dicatat — dilaporkan otomatis bila SATUSEHAT aktif");
      setF(kosong());
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Catat Imunisasi"
      size="lg"
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Pasien" required>
          <Combobox<number> endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(val) => void pilihPasien(val)} placeholder="Cari nama / No. RM" />
        </Field>
        {f.pasien_id && (
          <Field
            label="Kunjungan"
            hint={kunjungan.isError ? `Daftar kunjungan tidak dapat dimuat: ${errorMessage(kunjungan.error)}` : !f.kunjungan_id ? "Tanpa kunjungan, data tidak dapat dikirim ke SATUSEHAT (Encounter wajib) — hanya ekspor input manual ASIK." : undefined}
          >
            <Select
              value={f.kunjungan_id ? String(f.kunjungan_id) : ""}
              onChange={(e) => setF({ ...f, kunjungan_id: Number(e.target.value) || null })}
              placeholder={kunjungan.isLoading ? "Memuat…" : "Tanpa kunjungan"}
              options={(kunjungan.data ?? []).map((k) => ({ value: String(k.id), label: `${k.no_registrasi} · ${k.unit_nama ?? ""} · ${tanggalJam(k.waktu_daftar)}${k.status === "SELESAI" ? " (selesai)" : ""}` }))}
            />
          </Field>
        )}
        <FormGrid cols={2}>
          <Field label="Vaksin" required hint={v && !v.kfa_kode ? "Kode KFA belum diisi — tidak bisa dikirim ke SATUSEHAT" : undefined}>
            <Select value={f.vaksin_id ? String(f.vaksin_id) : ""} onChange={(e) => setF({ ...f, vaksin_id: Number(e.target.value) || null })} placeholder="Pilih vaksin" options={vaksin.filter((x) => x.aktif).map((x) => ({ value: String(x.id), label: x.nama }))} />
          </Field>
          <Field label={`Dosis ke-${v ? ` (seri ${v.dosis_maks} dosis)` : ""}`} required>
            <AngkaInput bulat value={f.dosis_ke} onChange={(x) => setF({ ...f, dosis_ke: x })} invalid={f.dosis_ke !== "" && !(Number.isInteger(f.dosis_ke) && f.dosis_ke >= 1 && f.dosis_ke <= (v?.dosis_maks ?? 10))} />
          </Field>
          <Field label="Waktu pemberian" required>
            <Input type="datetime-local" value={f.waktu} onChange={(e) => setF({ ...f, waktu: e.target.value })} />
          </Field>
          <Field label="Rute" hint={v ? `Bawaan: ${LABEL_RUTE[v.rute]}` : undefined}>
            <Select value={f.rute} onChange={(e) => setF({ ...f, rute: e.target.value })} placeholder="Sesuai master" options={Object.entries(LABEL_RUTE).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="No. batch" required>
            <Input value={f.no_batch} onChange={(e) => setF({ ...f, no_batch: e.target.value })} maxLength={40} />
          </Field>
          <Field label="Kedaluwarsa">
            <Input type="date" value={f.kedaluwarsa} onChange={(e) => setF({ ...f, kedaluwarsa: e.target.value })} />
          </Field>
          <Field label="Lokasi suntik">
            <Input value={f.lokasi_suntik} onChange={(e) => setF({ ...f, lokasi_suntik: e.target.value })} placeholder="mis. paha kanan" maxLength={60} />
          </Field>
          <Field label="Pemberi (nakes)">
            <Combobox<number> endpoint="/master/nakes/options" value={f.nakes_id} onChange={(val) => setF({ ...f, nakes_id: val })} placeholder="Default: akun Anda" />
          </Field>
        </FormGrid>
        <Field label="KIPI (catatan singkat, bila ada)" hint="Laporan KIPI terstruktur (gejala, klasifikasi, pelaporan) dicatat lewat tombol KIPI pada daftar pemberian setelah disimpan.">
          <Input value={f.kipi} onChange={(e) => setF({ ...f, kipi: e.target.value })} maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}

/** Tanggal 30 hari lalu (YYYY-MM-DD) — awal filter bawaan. */
function sebulanLalu() {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return toInputDate(d);
}

function DaftarTab({ boleh }: { boleh: boolean }) {
  const [f, setF] = useUrlState({ dari: sebulanLalu(), sampai: toInputDate(), status: "", q: "" });
  const { data, isLoading, error, refetch } = useImunisasiList(f);
  const action = useImnAction();
  const confirm = useConfirm();
  const [baru, setBaru] = useState(false);
  const [kipi, setKipi] = useState<ImunisasiRingkas | null>(null);

  const aksi = async (r: Imunisasi, path: "kirim" | "manual" | "batal") => {
    // Cegah klik ganda: "Kirim" dua kali = dua resource Immunization di SATUSEHAT.
    if (action.isPending) return;
    let body: unknown = undefined;
    if (path === "batal") {
      const c = await confirm({ title: `Batalkan ${r.vaksin_nama} — ${r.pasien_nama}?`, tone: "danger", confirmText: "Batalkan", reason: true, reasonLabel: "Alasan" });
      if (!c || typeof c !== "object") return;
      body = { alasan: c.reason };
    }
    if (path === "manual") body = { catatan: "Diinput manual di ASIK" };
    try {
      const hasil = (await action.mutateAsync({ path: `/imunisasi/${r.id}/${path}`, body })) as Imunisasi;
      const st = STATUS_LAPOR[hasil?.status_lapor];
      if (path === "kirim" && hasil?.status_lapor !== "TERKIRIM") toast.warning(`${st?.label ?? hasil?.status_lapor ?? "Belum terkirim"}${hasil?.pesan ? ` — ${hasil.pesan}` : ""}`);
      else toast.success(path === "kirim" ? "Terkirim ke SATUSEHAT" : path === "manual" ? "Ditandai sudah diinput di ASIK" : "Pencatatan dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const ekspor = async () => {
    try {
      const rows = await api.get<Record<string, unknown>[]>("/imunisasi/ekspor", { dari: f.dari, sampai: f.sampai });
      await exportExcel({
        filename: `imunisasi-asik-${f.dari}-${f.sampai}`,
        sheets: [
          {
            name: "Imunisasi",
            title: "Daftar Imunisasi untuk Input ASIK",
            subtitle: `${tanggal(f.dari)} – ${tanggal(f.sampai)}`,
            tanpaTotal: true,
            columns: [
              { header: "Tanggal", key: "tanggal", width: 12, format: "date" },
              { header: "NIK", key: "nik", width: 18, format: "text" },
              { header: "No. RM", key: "no_rm", width: 12 },
              { header: "Nama", key: "nama", width: 26 },
              { header: "JK", key: "jenis_kelamin", width: 5 },
              { header: "Tgl lahir", key: "tanggal_lahir", width: 12, format: "date" },
              { header: "Nama ibu", key: "nama_ibu", width: 22 },
              { header: "Vaksin", key: "vaksin", width: 26 },
              { header: "Kode KFA", key: "kode_kfa", width: 12, format: "text" },
              { header: "Dosis ke", key: "dosis_ke", width: 8, format: "number" },
              { header: "No. batch", key: "no_batch", width: 14 },
              { header: "Kedaluwarsa", key: "kedaluwarsa", width: 12, format: "date" },
              { header: "Pemberi", key: "pemberi", width: 22 },
              { header: "KIPI", key: "kipi", width: 22 },
              { header: "Status lapor", key: "status_lapor", width: 16 },
            ],
            rows,
          },
        ],
      });
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<Imunisasi>[] = [
    { key: "waktu", header: "Waktu", cell: (r) => tanggalJam(r.waktu) },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div>
          <div className="font-semibold">{r.pasien_nama}</div>
          <div className="text-xs text-muted">
            RM {r.no_rm} · {r.tanggal_lahir ? umur(r.tanggal_lahir) : "-"}
          </div>
        </div>
      ),
    },
    {
      key: "vaksin",
      header: "Vaksin",
      cell: (r) => (
        <div>
          {r.vaksin_nama} <span className="text-xs text-muted">dosis {r.dosis_ke}</span>
          {r.kipi && (
            <Badge tone="danger" className="ml-1">
              KIPI
            </Badge>
          )}
        </div>
      ),
    },
    { key: "batch", header: "Batch", cell: (r) => r.no_batch, hideOnMobile: true },
    {
      key: "status",
      header: "Lapor",
      cell: (r) => (
        <div>
          <StatusBadge status={r.status_lapor} map={STATUS_LAPOR} />
          {r.pesan && r.status_lapor !== "TERKIRIM" && <div className="mt-0.5 max-w-xs text-[11px] text-muted">{r.pesan}</div>}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) =>
        boleh && ["ANTRE", "GAGAL"].includes(r.status_lapor) ? (
          <div className="flex justify-end gap-1">
            <Button size="sm" variant="ghost" onClick={() => setKipi({ id: r.id, vaksin_nama: r.vaksin_nama, dosis_ke: r.dosis_ke, pasien_nama: r.pasien_nama, waktu: r.waktu })}>
              KIPI
            </Button>
            <Button size="sm" variant="ghost" icon={<Send />} disabled={action.isPending} loading={action.isPending && action.variables?.path === `/imunisasi/${r.id}/kirim`} onClick={() => aksi(r, "kirim")}>
              Kirim
            </Button>
            <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => aksi(r, "manual")}>
              Manual
            </Button>
            <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => aksi(r, "batal")}>
              Batal
            </Button>
          </div>
        ) : !r.batal_at ? (
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" onClick={() => setKipi({ id: r.id, vaksin_nama: r.vaksin_nama, dosis_ke: r.dosis_ke, pasien_nama: r.pasien_nama, waktu: r.waktu })}>
              KIPI
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-40">
            <Input type="date" value={f.dari} onChange={(e) => setF({ dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={f.sampai} onChange={(e) => setF({ sampai: e.target.value })} />
          </Field>
          <Field label="Status lapor" className="w-44">
            <Select value={f.status} onChange={(e) => setF({ status: e.target.value })} placeholder="Semua" options={Object.entries(STATUS_LAPOR).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Nama / No. RM / batch" className="w-full sm:w-56" />
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" icon={<RefreshCw />} onClick={() => refetch()} />
            <Button variant="outline" icon={<FileSpreadsheet />} onClick={ekspor}>
              Ekspor ASIK
            </Button>
            {boleh && (
              <Button icon={<Plus />} onClick={() => setBaru(true)}>
                Catat
              </Button>
            )}
          </div>
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={columns} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty="Belum ada imunisasi pada periode ini" />
      </Card>
      <CatatModal open={baru} onOpenChange={setBaru} />
      <KipiModal imunisasi={kipi} open={Boolean(kipi)} onOpenChange={(o) => !o && setKipi(null)} writable={boleh} />
    </div>
  );
}

function VaksinTab({ boleh }: { boleh: boolean }) {
  const { data = [], isLoading, error, refetch } = useVaksin();
  const action = useImnAction();
  const [edit, setEdit] = useState<Vaksin | null>(null);
  const baru = (): Vaksin => ({ id: 0, kode: "", nama: "", kfa_kode: null, program: 1, rute: "IM", dosis_ml: null, dosis_maks: 1, urutan: (data.at(-1)?.urutan ?? 0) + 1, aktif: 1 });
  const simpan = async () => {
    if (!edit || action.isPending) return;
    if (!edit.id && !edit.kode.trim()) return toast.error("Kode vaksin wajib diisi");
    if (!edit.nama.trim()) return toast.error("Nama vaksin wajib diisi");
    if (!dosisMaksValid(edit.dosis_maks)) return toast.error("Jumlah dosis dalam seri harus 1–10");
    const body = { nama: edit.nama.trim(), kfa_kode: edit.kfa_kode?.trim() || null, rute: edit.rute, dosis_maks: edit.dosis_maks, program: Boolean(edit.program), aktif: Boolean(edit.aktif) };
    try {
      if (edit.id) await action.mutateAsync({ method: "patch", path: `/imunisasi/vaksin/${edit.id}`, body });
      else await action.mutateAsync({ path: "/imunisasi/vaksin", body: { ...body, kode: edit.kode.trim(), urutan: edit.urutan } });
      toast.success("Tersimpan");
      setEdit(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const columns: Column<Vaksin>[] = [
    { key: "kode", header: "Kode", cell: (r) => <b>{r.kode}</b> },
    { key: "nama", header: "Vaksin" },
    { key: "kfa", header: "KFA", cell: (r) => r.kfa_kode ?? <Badge tone="warning">belum diisi</Badge> },
    { key: "rute", header: "Rute", cell: (r) => LABEL_RUTE[r.rute], hideOnMobile: true },
    { key: "seri", header: "Seri", cell: (r) => `${r.dosis_maks} dosis`, hideOnMobile: true },
    { key: "program", header: "Program", cell: (r) => (r.program ? "Ya" : "Pilihan"), hideOnMobile: true },
    { key: "aktif", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>), hideOnMobile: true },
  ];
  return (
    <div className="space-y-4">
      <Alert tone="info">Isi kode KFA sesuai produk vaksin yang dipakai RS (master KFA SATUSEHAT) — tanpa KFA, data tidak dapat dikirim dan harus diinput manual di ASIK.</Alert>
      {boleh && (
        <div className="flex justify-end">
          <Button icon={<Plus />} onClick={() => setEdit(baru())}>
            Tambah vaksin
          </Button>
        </div>
      )}
      <Card padded={false}>
        <DataTable columns={columns} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={boleh ? (r) => setEdit({ ...r }) : undefined} />
      </Card>
      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit?.id ? `Vaksin ${edit.kode}` : "Tambah vaksin"}
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {edit && (
          <FormGrid cols={2}>
            {!edit.id && (
              <Field label="Kode" required className="sm:col-span-2">
                <Input value={edit.kode} maxLength={20} onChange={(e) => setEdit({ ...edit, kode: e.target.value.toUpperCase() })} placeholder="mis. BCG" />
              </Field>
            )}
            <Field label="Nama" required className="sm:col-span-2">
              <Input value={edit.nama} onChange={(e) => setEdit({ ...edit, nama: e.target.value })} />
            </Field>
            <Field label="Kode KFA">
              <Input value={edit.kfa_kode ?? ""} onChange={(e) => setEdit({ ...edit, kfa_kode: e.target.value })} />
            </Field>
            <Field label="Rute">
              <Select value={edit.rute} onChange={(e) => setEdit({ ...edit, rute: e.target.value as Rute })} options={Object.entries(LABEL_RUTE).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Jumlah dosis dalam seri" error={dosisMaksValid(edit.dosis_maks) ? undefined : "Isi 1–10"}>
              <AngkaInput bulat value={edit.dosis_maks} onChange={(v) => setEdit({ ...edit, dosis_maks: v === "" ? NaN : v })} invalid={!dosisMaksValid(edit.dosis_maks)} />
            </Field>
            <Field label="Status">
              <div className="flex flex-col gap-2 pt-1">
                <Checkbox checked={Boolean(edit.program)} onChange={(e) => setEdit({ ...edit, program: e.target.checked ? 1 : 0 })} label="Imunisasi program" />
                <Checkbox checked={Boolean(edit.aktif)} onChange={(e) => setEdit({ ...edit, aktif: e.target.checked ? 1 : 0 })} label="Aktif" />
              </div>
            </Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

export function ImunisasiPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "daftar" });
  return (
    <div className="space-y-6">
      <PageHeader title="Imunisasi" description="Catat vaksin yang diberikan di RS. Data dikirim otomatis ke SATUSEHAT (Immunization) sehingga tampil di ASIK & SATUSEHAT Mobile; bila belum aktif, ekspor untuk input manual ASIK." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "daftar", label: "Pemberian", icon: <Syringe /> },
          { value: "jatuh-tempo", label: "Jatuh Tempo", icon: <AlarmClock /> },
          { value: "riwayat", label: "Jadwal & Riwayat Pasien", icon: <History /> },
          { value: "kipi", label: "KIPI", icon: <ShieldAlert /> },
          { value: "nasional", label: "Jadwal Nasional", icon: <CalendarRange /> },
          { value: "vaksin", label: "Master Vaksin", icon: <Package /> },
        ]}
      >
        <TabPanel value="daftar" className="pt-5">
          <DaftarTab boleh={can("imunisasi.catat")} />
        </TabPanel>
        <TabPanel value="jatuh-tempo" className="pt-5">
          <JatuhTempoTab />
        </TabPanel>
        <TabPanel value="riwayat" className="pt-5">
          <JadwalPasienTab />
        </TabPanel>
        <TabPanel value="kipi" className="pt-5">
          <KipiTab />
        </TabPanel>
        <TabPanel value="nasional" className="pt-5">
          <JadwalNasionalTab />
        </TabPanel>
        <TabPanel value="vaksin" className="pt-5">
          <VaksinTab boleh={can("master.kelola")} />
        </TabPanel>
      </Tabs>
    </div>
  );
}

