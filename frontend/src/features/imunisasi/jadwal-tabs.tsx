"use client";

/**
 * TAB LAYAR IMUNISASI (migrasi 807):
 *   JatuhTempoTab    : daftar kerja anak yang jatuh tempo / terlambat (kejar) / akan datang — poli anak & imunisasi
 *   JadwalPasienTab  : pilih pasien → JadwalImunisasiCard + riwayat pemberian di RS (dengan tombol KIPI)
 *   JadwalNasionalTab: definisi jadwal KMK HK.01.07/MENKES/1098/2024 (+ IDAI opsional) & pengaturan pengingat
 */
import { useState } from "react";
import { toast } from "sonner";
import { BellRing, RefreshCw, Save } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { STATUS_LAPOR, useRiwayatImunisasi, type Imunisasi } from "./api";
import { JadwalImunisasiCard } from "./jadwal-imunisasi-card";
import { KipiModal, type ImunisasiRingkas } from "./kipi";
import {
  LABEL_KATEGORI,
  LABEL_KELOMPOK,
  STATUS_KELENGKAPAN,
  STATUS_SLOT,
  labelUsiaBulan,
  useDefinisi,
  useJadwalAction,
  usePengaturanJadwal,
  useWorklist,
  type BarisWorklist,
  type Definisi,
  type PengaturanJadwal,
  type StatusSlot,
} from "./jadwal-api";

const tambahHari = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return toInputDate(d);
};
const STATUS_FILTER: StatusSlot[] = ["JATUH_TEMPO", "TERLAMBAT", "AKAN_DATANG"];

// ---------------------------------------------------------------------------
// Daftar kerja jatuh tempo
// ---------------------------------------------------------------------------
export function JatuhTempoTab() {
  const [f, setF] = useUrlState({ wdari: toInputDate(), wsampai: tambahHari(7), wstatus: "JATUH_TEMPO,TERLAMBAT,AKAN_DATANG", wunit: "", wq: "", wusia: "" });
  const status = f.wstatus.split(",").filter(Boolean);
  const unitId = Number(f.wunit) || null;
  const { data, isLoading, error, refetch, isFetching } = useWorklist({ dari: f.wdari, sampai: f.wsampai, status: f.wstatus, unit_id: unitId, q: f.wq, usia_maks_bulan: Number(f.wusia) || "" });
  const [buka, setBuka] = useState<BarisWorklist | null>(null);
  const columns: Column<BarisWorklist>[] = [
    {
      key: "pasien",
      header: "Anak",
      cell: (r) => (
        <div>
          <div className="font-semibold">{r.nama}</div>
          <div className="text-xs text-muted">
            RM {r.no_rm} · {jenisKelamin(r.jenis_kelamin)} · {labelUsiaBulan(r.usia_bulan)}
            {r.nama_ibu ? ` · ibu ${r.nama_ibu}` : ""}
          </div>
        </div>
      ),
    },
    {
      key: "dosis",
      header: "Dosis",
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          {r.dosis.map((d) => (
            <Badge key={d.kode} tone={STATUS_SLOT[d.status].tone}>
              {d.label}
              {d.status === "AKAN_DATANG" ? ` · ${tanggal(d.tgl_jatuh_tempo)}` : ""}
              {d.perlu_ulang ? " · ulang" : ""}
            </Badge>
          ))}
        </div>
      ),
    },
    { key: "idl", header: "IDL", cell: (r) => <StatusBadge status={r.idl} map={STATUS_KELENGKAPAN} />, hideOnMobile: true },
    { key: "hp", header: "No. HP", cell: (r) => r.no_hp ?? "-", hideOnMobile: true },
    { key: "kj", header: "Kunjungan terakhir", cell: (r) => (r.kunjungan_terakhir ? tanggalJam(r.kunjungan_terakhir) : "-"), hideOnMobile: true },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Jatuh tempo dari" className="w-40">
            <Input type="date" value={f.wdari} onChange={(e) => setF({ wdari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={f.wsampai} onChange={(e) => setF({ wsampai: e.target.value })} />
          </Field>
          <Field label="Unit (pernah berkunjung)" className="w-56">
            <Combobox<number> endpoint="/master/unit/options" value={unitId} onChange={(v) => setF({ wunit: v ? String(v) : "" })} placeholder="Semua unit" />
          </Field>
          <Field label="Usia maks. (bulan)" className="w-32">
            <AngkaInput bulat value={f.wusia} onChange={(v) => setF({ wusia: v === "" ? "" : String(v) })} placeholder="Bawaan" />
          </Field>
          <SearchInput value={f.wq} onChange={(wq) => setF({ wq })} placeholder="Nama / No. RM" className="w-full sm:w-52" />
          <Button variant="ghost" icon={<RefreshCw />} className="ml-auto" loading={isFetching} onClick={() => refetch()} />
        </div>
        <div className="mt-3 flex flex-wrap gap-4">
          {STATUS_FILTER.map((s) => (
            <Checkbox
              key={s}
              checked={status.includes(s)}
              onChange={(e) => setF({ wstatus: (e.target.checked ? [...status, s] : status.filter((x) => x !== s)).join(",") })}
              label={s === "AKAN_DATANG" ? "Akan datang (dalam rentang tanggal)" : STATUS_SLOT[s].label}
            />
          ))}
        </div>
      </Card>
      {data && (
        <p className="text-xs text-muted">
          {data.rows.length} anak perlu imunisasi dari {data.diperiksa} anak (usia ≤ {data.usia_maks_bulan} bulan) yang berkunjung 24 bulan terakhir
          {unitId ? " di unit terpilih" : " / pernah diimunisasi di RS"}. Jatuh tempo & terlambat = dapat diberikan hari ini.
        </p>
      )}
      <Card padded={false}>
        <DataTable columns={columns} rows={data?.rows} rowKey={(r) => r.pasien_id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={(r) => setBuka(r)} empty="Tidak ada anak yang jatuh tempo imunisasi" />
      </Card>
      <Modal open={Boolean(buka)} onOpenChange={(o) => !o && setBuka(null)} title={buka ? `${buka.nama} — RM ${buka.no_rm}` : ""} size="xl">
        {buka && <JadwalImunisasiCard pasienId={buka.pasien_id} />}
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Jadwal & riwayat seorang pasien
// ---------------------------------------------------------------------------
export function JadwalPasienTab() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ pasien: "" });
  const pasienId = Number(s.pasien) || null;
  const { data, isLoading, error } = useRiwayatImunisasi(pasienId);
  const [kipi, setKipi] = useState<ImunisasiRingkas | null>(null);
  const columns: Column<Imunisasi>[] = [
    { key: "tgl", header: "Tanggal", cell: (r) => tanggal(r.waktu) },
    {
      key: "vaksin",
      header: "Vaksin",
      cell: (r) => (
        <span>
          {r.vaksin_nama} — dosis {r.dosis_ke}
          {r.kipi && (
            <Badge tone="danger" className="ml-1">
              KIPI
            </Badge>
          )}
          {r.batal_at && (
            <Badge className="ml-1">Dibatalkan</Badge>
          )}
        </span>
      ),
    },
    { key: "batch", header: "Batch", cell: (r) => r.no_batch },
    { key: "pemberi", header: "Pemberi", cell: (r) => r.nakes_nama ?? "-", hideOnMobile: true },
    { key: "status", header: "Lapor", cell: (r) => <StatusBadge status={r.status_lapor} map={STATUS_LAPOR} /> },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) =>
        r.batal_at ? null : (
          <Button size="sm" variant="ghost" onClick={() => setKipi({ id: r.id, vaksin_nama: r.vaksin_nama, dosis_ke: r.dosis_ke, pasien_nama: r.pasien_nama, waktu: r.waktu })}>
            KIPI
          </Button>
        ),
    },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <Field label="Pasien" className="max-w-md">
          <Combobox<number> endpoint="/pasien/options" minChars={2} value={pasienId} onChange={(v) => setS({ pasien: v ? String(v) : "" })} placeholder="Cari nama / No. RM" />
        </Field>
      </Card>
      {pasienId && (
        <>
          <JadwalImunisasiCard pasienId={pasienId} />
          <Card padded={false}>
            <div className="px-5 pt-4 text-sm font-semibold">Pemberian di RS ini</div>
            <DataTable columns={columns} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} empty="Belum ada riwayat imunisasi di RS ini" />
          </Card>
        </>
      )}
      <KipiModal imunisasi={kipi} open={Boolean(kipi)} onOpenChange={(o) => !o && setKipi(null)} writable={can("imunisasi.catat")} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Definisi jadwal nasional & pengaturan
// ---------------------------------------------------------------------------
type FormDef = Pick<Definisi, "id" | "label" | "usia_rek_bulan" | "usia_rek_hari" | "usia_min_hari" | "jendela_hari" | "catatan"> & {
  usia_maks_hari: number | "";
  interval_min_hari: number | "";
  aktif: boolean;
};
const angkaValid = (v: number | "", wajib = true) => (v === "" ? !wajib : Number.isInteger(v) && v >= 0);

function PengaturanCard({ boleh }: { boleh: boolean }) {
  const { data, isLoading } = usePengaturanJadwal();
  const [f, setF] = useState<PengaturanJadwal | null>(null);
  const action = useJadwalAction();
  const v = f ?? data;
  if (isLoading || !v) return <Skeleton className="h-32" />;
  const simpan = async () => {
    if (!f || action.isPending) return;
    try {
      await action.mutateAsync({ method: "put", path: "/imunisasi/jadwal/pengaturan", body: f });
      toast.success("Pengaturan jadwal disimpan");
      setF(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const jalankan = async () => {
    try {
      const r = (await action.mutateAsync({ path: "/imunisasi/jadwal/pengingat/jalankan", body: {} })) as { diperiksa: number; diantrikan: number; tidak_terkirim: number };
      toast.success(`${r.diperiksa} anak diperiksa · ${r.diantrikan} pengingat diantrikan · ${r.tidak_terkirim} tidak terkirim (izin/kontak)`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const ubah = (p: Partial<PengaturanJadwal>) => setF({ ...v, ...p });
  return (
    <Card>
      <CardHeader title="Pengaturan jadwal & pengingat" description={v.pengingat_terakhir ? `Pengingat otomatis terakhir berjalan ${tanggal(v.pengingat_terakhir)} (sekali sehari, 08.00–20.00)` : "Pengingat otomatis berjalan sekali sehari pukul 08.00–20.00"} />
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Checkbox disabled={!boleh} checked={v.je_endemis} onChange={(e) => ubah({ je_endemis: e.target.checked })} label="Wilayah endemis Japanese Encephalitis (JE 10 bulan masuk jadwal)" />
        <Checkbox disabled={!boleh} checked={v.sertakan_bias} onChange={(e) => ubah({ sertakan_bias: e.target.checked })} label="Tampilkan BIAS (MR/DT/Td, HPV anak perempuan)" />
        <Checkbox disabled={!boleh} checked={v.sertakan_idai} onChange={(e) => ubah({ sertakan_idai: e.target.checked })} label="Tampilkan rekomendasi IDAI (opsional, bukan wajib nasional)" />
        <Checkbox disabled={!boleh} checked={v.pengingat_aktif} onChange={(e) => ubah({ pengingat_aktif: e.target.checked })} label="Pengingat otomatis aktif" />
        <Checkbox disabled={!boleh} checked={v.pengingat_terlambat} onChange={(e) => ubah({ pengingat_terlambat: e.target.checked })} label="Kirim satu pengingat imunisasi kejar bila terlambat" />
      </div>
      <FormGrid cols={3} className="mt-3">
        <Field label="Pengingat H- (hari sebelum jatuh tempo)">
          <AngkaInput bulat disabled={!boleh} value={v.pengingat_hari_sebelum} onChange={(x) => ubah({ pengingat_hari_sebelum: x === "" ? 0 : x })} />
        </Field>
        <Field label="Usia maks. anak di daftar & pengingat (bulan)">
          <AngkaInput bulat disabled={!boleh} value={v.usia_maks_bulan} onChange={(x) => ubah({ usia_maks_bulan: x === "" ? 60 : x })} />
        </Field>
      </FormGrid>
      <Alert tone="info" className="mt-3">
        Pengingat WA/email hanya terkirim bila orang tua/wali telah menyetujui kanal notifikasi pasien (UU 27/2022 PDP) dan template &quot;IMUNISASI_JATUH_TEMPO&quot; aktif di Pusat Notifikasi.
      </Alert>
      {boleh && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="outline" icon={<BellRing />} onClick={jalankan} loading={action.isPending && action.variables?.path === "/imunisasi/jadwal/pengingat/jalankan"}>
            Jalankan pengingat sekarang
          </Button>
          <Button icon={<Save />} disabled={!f} onClick={simpan} loading={action.isPending && action.variables?.path === "/imunisasi/jadwal/pengaturan"}>
            Simpan pengaturan
          </Button>
        </div>
      )}
    </Card>
  );
}

export function JadwalNasionalTab() {
  const { can } = useAuth();
  const boleh = can("master.kelola");
  const { data = [], isLoading, error, refetch } = useDefinisi();
  const action = useJadwalAction();
  const [edit, setEdit] = useState<FormDef | null>(null);
  const simpan = async () => {
    if (!edit || action.isPending) return;
    for (const [k, wajib] of [["usia_rek_bulan", true], ["usia_rek_hari", true], ["usia_min_hari", true], ["jendela_hari", true], ["usia_maks_hari", false], ["interval_min_hari", false]] as const) {
      if (!angkaValid(edit[k] as number | "", wajib)) return toast.error(`Isian ${k.replaceAll("_", " ")} tidak valid`);
    }
    if (edit.usia_maks_hari !== "" && edit.usia_maks_hari < edit.usia_min_hari) return toast.error("Batas usia maksimal harus ≥ usia minimal");
    try {
      await action.mutateAsync({
        method: "patch",
        path: `/imunisasi/jadwal/definisi/${edit.id}`,
        body: { ...edit, id: undefined, usia_maks_hari: edit.usia_maks_hari === "" ? null : edit.usia_maks_hari, interval_min_hari: edit.interval_min_hari === "" ? null : edit.interval_min_hari, catatan: edit.catatan?.trim() || null },
      });
      toast.success("Definisi jadwal disimpan");
      setEdit(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const columns: Column<Definisi>[] = [
    {
      key: "label",
      header: "Imunisasi",
      cell: (r) => (
        <div>
          <div className={r.aktif ? "font-semibold" : "font-semibold text-subtle line-through"}>{r.label}</div>
          <div className="text-xs text-muted">
            {r.vaksin_nama ?? r.vaksin_kode} · dosis {r.dosis_ke}
          </div>
        </div>
      ),
    },
    { key: "usia", header: "Usia rekomendasi", cell: (r) => `${r.usia_rek_bulan ? `${r.usia_rek_bulan} bln` : "Lahir"}${r.usia_rek_hari ? ` + ${r.usia_rek_hari} hr` : ""}` },
    { key: "min", header: "Min. usia / interval", cell: (r) => `${r.usia_min_hari} hr / ${r.interval_min_hari ?? "-"} hr`, hideOnMobile: true },
    { key: "maks", header: "Batas usia · jendela", cell: (r) => `${r.usia_maks_hari ?? "-"} hr · ${r.jendela_hari} hr`, hideOnMobile: true },
    {
      key: "kat",
      header: "Kategori",
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={r.kategori === "IDAI_OPSIONAL" ? "accent" : "primary"}>{LABEL_KATEGORI[r.kategori]}</Badge>
          <Badge>{LABEL_KELOMPOK[r.kelompok]}</Badge>
          {r.syarat !== "SEMUA" && <Badge tone="info">{r.syarat === "ENDEMIS_JE" ? "Daerah endemis" : "Perempuan"}</Badge>}
        </div>
      ),
    },
    { key: "sumber", header: "Sumber", cell: (r) => <span className="text-xs text-muted">{r.sumber_regulasi}</span>, hideOnMobile: true },
  ];
  return (
    <div className="space-y-5">
      <Alert tone="info" title="Dasar jadwal">
        Jadwal imunisasi rutin anak: KMK HK.01.07/MENKES/1098/2024. Pencatatan & pelaporan KIPI: Permenkes 12/2017. Rekomendasi IDAI hanya pilihan (opsional) dan tidak dihitung dalam status IDL. Usia minimal, interval, batas usia & jendela tepat
        waktu adalah parameter operasional — sesuaikan dengan juknis program & produk vaksin yang dipakai.
      </Alert>
      <PengaturanCard boleh={boleh} />
      <Card padded={false}>
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={
            boleh
              ? (r) =>
                  setEdit({
                    id: r.id,
                    label: r.label,
                    usia_rek_bulan: Number(r.usia_rek_bulan),
                    usia_rek_hari: Number(r.usia_rek_hari),
                    usia_min_hari: Number(r.usia_min_hari),
                    usia_maks_hari: r.usia_maks_hari === null ? "" : Number(r.usia_maks_hari),
                    interval_min_hari: r.interval_min_hari === null ? "" : Number(r.interval_min_hari),
                    jendela_hari: Number(r.jendela_hari),
                    aktif: Boolean(r.aktif),
                    catatan: r.catatan,
                  })
              : undefined
          }
        />
      </Card>
      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit ? `Parameter ${edit.label}` : ""}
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
            <Field label="Label" className="sm:col-span-2">
              <Input value={edit.label} maxLength={80} onChange={(e) => setEdit({ ...edit, label: e.target.value })} />
            </Field>
            <Field label="Usia rekomendasi (bulan)">
              <AngkaInput bulat value={edit.usia_rek_bulan} onChange={(x) => setEdit({ ...edit, usia_rek_bulan: x === "" ? NaN : x })} />
            </Field>
            <Field label="+ hari">
              <AngkaInput bulat value={edit.usia_rek_hari} onChange={(x) => setEdit({ ...edit, usia_rek_hari: x === "" ? 0 : x })} />
            </Field>
            <Field label="Usia minimal (hari)" hint="Lebih dini → dosis tidak sah">
              <AngkaInput bulat value={edit.usia_min_hari} onChange={(x) => setEdit({ ...edit, usia_min_hari: x === "" ? 0 : x })} />
            </Field>
            <Field label="Interval minimal dari dosis sebelumnya (hari)" hint="Kosong = tidak ada">
              <AngkaInput bulat value={edit.interval_min_hari} onChange={(x) => setEdit({ ...edit, interval_min_hari: x })} />
            </Field>
            <Field label="Batas usia pemberian (hari)" hint="Kosong = tanpa batas">
              <AngkaInput bulat value={edit.usia_maks_hari} onChange={(x) => setEdit({ ...edit, usia_maks_hari: x })} />
            </Field>
            <Field label="Jendela tepat waktu (hari)" hint="Lewat → terlambat (kejar)">
              <AngkaInput bulat value={edit.jendela_hari} onChange={(x) => setEdit({ ...edit, jendela_hari: x === "" ? 1 : x })} />
            </Field>
            <Field label="Catatan" className="sm:col-span-2">
              <Input value={edit.catatan ?? ""} maxLength={255} onChange={(e) => setEdit({ ...edit, catatan: e.target.value })} />
            </Field>
            <Checkbox checked={edit.aktif} onChange={(e) => setEdit({ ...edit, aktif: e.target.checked })} label="Aktif dalam jadwal" />
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}
