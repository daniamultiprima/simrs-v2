"use client";

/** AMBULANS — master armada, kru, dan aturan tarif. */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggal } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput, TeleponInput, UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { EmptyState } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { LABEL_JENIS_ARMADA, STATUS_ARMADA, useAmbulansAction, type Armada, type Kru, type Tarif } from "./api";
import { formatTelepon } from "@/lib/standar";

/** Kerangka satu master: tabel + modal form. */
function MasterCard<T extends { id: number }, F extends { id?: number }>({
  judul,
  endpoint,
  kolom,
  kosong,
  dariBaris,
  keBody,
  form: renderForm,
}: {
  judul: string;
  endpoint: string;
  kolom: Column<T>[];
  kosong: F;
  dariBaris: (r: T) => F;
  keBody: (f: F) => Record<string, unknown> | string;
  form: (f: F, set: (f: F) => void) => ReactNode;
}) {
  const q = useQuery({ queryKey: ["ambulans", "master", endpoint], queryFn: () => api.list<T>(endpoint, { limit: 100 }) });
  const action = useAmbulansAction();
  const [form, setForm] = useState<F | null>(null);
  const simpan = async () => {
    if (!form) return;
    const body = keBody(form);
    if (typeof body === "string") return toast.error(body);
    try {
      await action.mutateAsync(form.id ? { method: "patch", path: `${endpoint}/${form.id}`, body } : { path: endpoint, body });
      toast.success(`${judul} tersimpan`);
      setForm(null);
      q.refetch();
    } catch (e) {
      toastGagal(e);
    }
  };
  const semuaKolom: Column<T>[] = [...kolom, { key: "aksi", header: "", className: "w-12", cell: (r) => <Button size="icon" variant="ghost" aria-label="Ubah" onClick={() => setForm(dariBaris(r))}><Pencil /></Button> }];
  return (
    <Card padded={false}>
      <div className="flex items-center justify-between border-b border-border p-4">
        <p className="font-semibold">{judul}</p>
        <Button size="sm" icon={<Plus />} onClick={() => setForm({ ...kosong })}>
          Tambah
        </Button>
      </div>
      <DataTable columns={semuaKolom} rows={q.data?.data} rowKey={(r) => r.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={() => q.refetch()} empty={<EmptyState title={`Belum ada ${judul.toLowerCase()}`} />} />
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? `Ubah ${judul}` : `${judul} Baru`}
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
        {form && renderForm(form, setForm)}
      </Modal>
    </Card>
  );
}

const aktifBadge = (a: number | boolean) => (a ? <Badge tone="success" dot>Aktif</Badge> : <Badge>Nonaktif</Badge>);
const SwitchAktif = ({ v, on }: { v: boolean; on: (v: boolean) => void }) => (
  <Field label="Aktif">
    <div className="flex h-10 items-center">
      <Switch checked={v} onChange={on} label={v ? "Aktif" : "Nonaktif"} />
    </div>
  </Field>
);

type ArmadaForm = { id?: number; kode: string; no_polisi: string; nama: string; jenis: Armada["jenis"]; merk: string; tahun: string; alat_id: number | null; status: Armada["status"]; km_terakhir: number | ""; aktif: boolean };
type KruForm = { id?: number; nama: string; peran: Kru["peran"]; nakes_id: number | null; no_hp: string; no_sim: string; sim_berlaku: string; aktif: boolean };
type TarifForm = { id?: number; kode: string; nama: string; metode: Tarif["metode"]; layanan_id: number | null; tarif_dasar: number | ""; tarif_per_km: number | ""; km_termasuk: number | ""; aktif: boolean };
/** Teks bukan angka dari AngkaInput = NaN → tolak sebelum kirim (JSON NaN → null). */
const angkaSalah = (v: number | "") => typeof v === "number" && !(v >= 0);

export function AmbulansMaster() {
  return (
    <div className="space-y-5">
      <MasterCard<Armada, ArmadaForm>
        judul="Armada"
        endpoint="/ambulans/armada"
        kolom={[
          { key: "np", header: "No. polisi", cell: (r) => <b>{r.no_polisi}</b> },
          { key: "nama", header: "Nama", cell: (r) => <div><p>{r.nama}</p><p className="text-xs text-muted">{[r.merk, r.tahun, r.alat_kode && `Inventaris ${r.alat_kode}`].filter(Boolean).join(" · ")}</p></div> },
          { key: "jenis", header: "Jenis", cell: (r) => LABEL_JENIS_ARMADA[r.jenis] },
          { key: "km", header: "Odometer", align: "right", cell: (r) => `${angka(r.km_terakhir)} km`, hideOnMobile: true },
          { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_ARMADA} /> },
          { key: "ak", header: "Aktif", cell: (r) => aktifBadge(r.aktif) },
        ]}
        kosong={{ kode: "", no_polisi: "", nama: "", jenis: "TRANSPORT", merk: "", tahun: "", alat_id: null, status: "SIAP", km_terakhir: 0, aktif: true }}
        dariBaris={(r) => ({ id: r.id, kode: r.kode, no_polisi: r.no_polisi, nama: r.nama, jenis: r.jenis, merk: r.merk ?? "", tahun: r.tahun ? String(r.tahun) : "", alat_id: r.alat_id, status: r.status, km_terakhir: Number(r.km_terakhir), aktif: Boolean(r.aktif) })}
        keBody={(f) => (!f.kode.trim() || !f.no_polisi.trim() || !f.nama.trim() ? "Kode, no. polisi & nama wajib diisi" : angkaSalah(f.km_terakhir) ? "Odometer harus angka ≥ 0, mis. 125.000" : { kode: f.kode.trim(), no_polisi: f.no_polisi.trim(), nama: f.nama.trim(), jenis: f.jenis, merk: f.merk || null, tahun: f.tahun || null, alat_id: f.alat_id, status: f.status, km_terakhir: f.km_terakhir === "" ? 0 : f.km_terakhir, aktif: f.aktif })}
        form={(f, set) => (
          <FormGrid cols={2}>
            <Field label="Kode" required>
              <Input value={f.kode} onChange={(e) => set({ ...f, kode: e.target.value.toUpperCase() })} maxLength={20} placeholder="AMB-01" />
            </Field>
            <Field label="No. polisi" required>
              <Input value={f.no_polisi} onChange={(e) => set({ ...f, no_polisi: e.target.value.toUpperCase() })} maxLength={15} placeholder="B 1234 XYZ" />
            </Field>
            <Field label="Nama" required>
              <Input value={f.nama} onChange={(e) => set({ ...f, nama: e.target.value })} maxLength={80} />
            </Field>
            <Field label="Jenis">
              <Select value={f.jenis} onChange={(e) => set({ ...f, jenis: e.target.value as Armada["jenis"] })} options={Object.entries(LABEL_JENIS_ARMADA).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Merk / tipe">
              <Input value={f.merk} onChange={(e) => set({ ...f, merk: e.target.value })} maxLength={80} />
            </Field>
            <Field label="Tahun">
              {/* Tahun tanpa pemisah ribuan ("2026", bukan "2.026"). */}
              <Input inputMode="numeric" maxLength={4} value={f.tahun} onChange={(e) => set({ ...f, tahun: e.target.value.replace(/\D/g, "") })} placeholder="mis. 2022" />
            </Field>
            <Field label="Odometer (km)">
              <AngkaInput value={f.km_terakhir} onChange={(v) => set({ ...f, km_terakhir: v })} invalid={angkaSalah(f.km_terakhir)} trailing="km" />
            </Field>
            <Field label="Status">
              <Select value={f.status} onChange={(e) => set({ ...f, status: e.target.value as Armada["status"] })} options={Object.entries(STATUS_ARMADA).map(([value, v]) => ({ value, label: v.label }))} />
            </Field>
            <Field label="Inventaris alat (kendaraan)" hint="Servis & pemeliharaan dicatat di menu Alat">
              <Combobox<number> endpoint="/alat/options" value={f.alat_id} onChange={(v) => set({ ...f, alat_id: v })} placeholder="Opsional" />
            </Field>
            <SwitchAktif v={f.aktif} on={(v) => set({ ...f, aktif: v })} />
          </FormGrid>
        )}
      />

      <MasterCard<Kru, KruForm>
        judul="Kru"
        endpoint="/ambulans/kru"
        kolom={[
          { key: "nama", header: "Nama", cell: (r) => <div><p className="font-semibold">{r.nama}</p>{r.nakes_nama && <p className="text-xs text-muted">Nakes: {r.nakes_nama}</p>}</div> },
          { key: "peran", header: "Peran", cell: (r) => r.peran },
          { key: "hp", header: "No. HP", cell: (r) => (r.no_hp ? formatTelepon(r.no_hp) || r.no_hp : "-"), hideOnMobile: true },
          { key: "sim", header: "SIM berlaku", cell: (r) => (r.peran === "SOPIR" ? (r.sim_berlaku ? tanggal(r.sim_berlaku) : <Badge tone="warning">Belum diisi</Badge>) : "-") },
          { key: "ak", header: "Aktif", cell: (r) => aktifBadge(r.aktif) },
        ]}
        kosong={{ nama: "", peran: "SOPIR", nakes_id: null, no_hp: "", no_sim: "", sim_berlaku: "", aktif: true }}
        dariBaris={(r) => ({ id: r.id, nama: r.nama, peran: r.peran, nakes_id: r.nakes_id, no_hp: r.no_hp ?? "", no_sim: r.no_sim ?? "", sim_berlaku: r.sim_berlaku ?? "", aktif: Boolean(r.aktif) })}
        keBody={(f) => (!f.nama.trim() ? "Nama wajib diisi" : { nama: f.nama.trim(), peran: f.peran, nakes_id: f.nakes_id, no_hp: f.no_hp || null, no_sim: f.no_sim || null, sim_berlaku: f.sim_berlaku || null, aktif: f.aktif })}
        form={(f, set) => (
          <FormGrid cols={2}>
            <Field label="Nama" required>
              <Input value={f.nama} onChange={(e) => set({ ...f, nama: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Peran">
              <Select value={f.peran} onChange={(e) => set({ ...f, peran: e.target.value as Kru["peran"] })} options={["SOPIR", "PERAWAT", "BIDAN", "DOKTER", "LAINNYA"].map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() }))} />
            </Field>
            <Field label="Tautan nakes" hint="Untuk perawat/bidan/dokter">
              <Combobox<number> endpoint="/master/nakes/options" value={f.nakes_id} onChange={(v) => set({ ...f, nakes_id: v })} placeholder="Opsional" />
            </Field>
            <Field label="No. HP">
              <TeleponInput value={f.no_hp} onChange={(v) => set({ ...f, no_hp: v })} />
            </Field>
            <Field label="No. SIM">
              <Input value={f.no_sim} onChange={(e) => set({ ...f, no_sim: e.target.value })} maxLength={30} />
            </Field>
            <Field label="SIM berlaku sampai">
              <Input type="date" value={f.sim_berlaku} onChange={(e) => set({ ...f, sim_berlaku: e.target.value })} />
            </Field>
            <SwitchAktif v={f.aktif} on={(v) => set({ ...f, aktif: v })} />
          </FormGrid>
        )}
      />

      <MasterCard<Tarif, TarifForm>
        judul="Tarif"
        endpoint="/ambulans/tarif"
        kolom={[
          { key: "kode", header: "Kode", cell: (r) => <b>{r.kode}</b> },
          { key: "nama", header: "Nama", cell: (r) => r.nama },
          {
            key: "rumus",
            header: "Perhitungan",
            cell: (r) =>
              r.metode === "FLAT"
                ? r.layanan_id
                  ? `Flat: tarif layanan ${r.layanan_nama}`
                  : `Flat ${rupiah(r.tarif_dasar)}`
                : `${rupiah(r.tarif_dasar)} (s.d. ${angka(r.km_termasuk, 2)} km) +${rupiah(r.tarif_per_km)}/km`,
          },
          { key: "ak", header: "Aktif", cell: (r) => aktifBadge(r.aktif) },
        ]}
        kosong={{ kode: "", nama: "", metode: "PER_KM", layanan_id: null, tarif_dasar: 0, tarif_per_km: 0, km_termasuk: 0, aktif: true }}
        dariBaris={(r) => ({ id: r.id, kode: r.kode, nama: r.nama, metode: r.metode, layanan_id: r.layanan_id, tarif_dasar: Number(r.tarif_dasar), tarif_per_km: Number(r.tarif_per_km), km_termasuk: Number(r.km_termasuk), aktif: Boolean(r.aktif) })}
        keBody={(f) =>
          !f.kode.trim() || !f.nama.trim()
            ? "Kode & nama wajib diisi"
            : angkaSalah(f.km_termasuk)
              ? "Km termasuk harus angka ≥ 0, mis. 10 atau 12,5"
              : { kode: f.kode.trim(), nama: f.nama.trim(), metode: f.metode, layanan_id: f.metode === "FLAT" ? f.layanan_id : null, tarif_dasar: f.tarif_dasar || 0, tarif_per_km: f.metode === "PER_KM" ? f.tarif_per_km || 0 : 0, km_termasuk: f.metode === "PER_KM" ? f.km_termasuk || 0 : 0, aktif: f.aktif }
        }
        form={(f, set) => (
          <FormGrid cols={2}>
            <Field label="Kode" required>
              <Input value={f.kode} onChange={(e) => set({ ...f, kode: e.target.value.toUpperCase() })} maxLength={20} />
            </Field>
            <Field label="Nama" required>
              <Input value={f.nama} onChange={(e) => set({ ...f, nama: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Metode">
              <Select value={f.metode} onChange={(e) => set({ ...f, metode: e.target.value as Tarif["metode"] })} options={[{ value: "PER_KM", label: "Per kilometer" }, { value: "FLAT", label: "Flat" }]} />
            </Field>
            {f.metode === "FLAT" ? (
              <Field label="Tarif layanan (opsional)" hint="Bila diisi, tarif mengikuti master tarif layanan & kelas pasien">
                <Combobox<number> endpoint="/master/layanan/options" value={f.layanan_id} onChange={(v) => set({ ...f, layanan_id: v })} placeholder="Pakai tarif dasar" />
              </Field>
            ) : (
              <Field label="Km termasuk tarif dasar">
                <AngkaInput value={f.km_termasuk} onChange={(v) => set({ ...f, km_termasuk: v })} invalid={angkaSalah(f.km_termasuk)} trailing="km" />
              </Field>
            )}
            <Field label="Tarif dasar">
              <UangInput value={f.tarif_dasar} onChange={(v) => set({ ...f, tarif_dasar: v })} />
            </Field>
            {f.metode === "PER_KM" && (
              <Field label="Tarif per km">
                <UangInput value={f.tarif_per_km} onChange={(v) => set({ ...f, tarif_per_km: v })} />
              </Field>
            )}
            <SwitchAktif v={f.aktif} on={(v) => set({ ...f, aktif: v })} />
          </FormGrid>
        )}
      />
    </div>
  );
}
