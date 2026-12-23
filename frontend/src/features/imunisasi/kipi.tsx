"use client";

/**
 * KIPI TERSTRUKTUR (Kejadian Ikutan Pasca Imunisasi) — pencatatan & pelaporan sesuai Permenkes 12/2017.
 *   KipiModal : form laporan untuk satu pemberian imunisasi (baru / lengkapi outcome & pelaporan)
 *   KipiTab   : daftar KIPI per periode (filter serius / belum dilaporkan)
 * Aturan server: ada kriteria serius → klasifikasi SERIUS; SERIUS wajib ≥ 1 kriteria; outcome meninggal →
 * kriteria "Meninggal dunia". Ringkasan KIPI pertama juga mengisi kolom KIPI lama (badge di daftar & ekspor ASIK).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Pencil, RefreshCw } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDate, toInputDateTime } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { OUTCOME_KIPI, TUJUAN_LAPOR_KIPI, useJadwalAction, useKipiImunisasi, useKipiList, useKipiRef, type Kipi } from "./jadwal-api";

export type ImunisasiRingkas = { id: number; vaksin_nama: string; dosis_ke: number; pasien_nama: string; waktu: string };

type Form = {
  onset: string;
  gejala: string[];
  gejala_lain: string;
  suhu: number | "";
  klasifikasi: "NON_SERIUS" | "SERIUS";
  kriteria_serius: string[];
  tindakan: string;
  outcome: string;
  dilaporkan_ke: string;
  dilaporkan_at: string;
  no_laporan: string;
  nakes_id: number | null;
  catatan: string;
};
const keInput = (s?: string | null) => (s ? String(s).slice(0, 16).replace(" ", "T") : "");
const dariKipi = (k: Kipi): Form => ({
  onset: keInput(k.onset),
  gejala: k.gejala,
  gejala_lain: k.gejala_lain ?? "",
  suhu: k.suhu === null || k.suhu === "" ? "" : Number(k.suhu),
  klasifikasi: k.klasifikasi,
  kriteria_serius: k.kriteria_serius,
  tindakan: k.tindakan ?? "",
  outcome: k.outcome,
  dilaporkan_ke: k.dilaporkan_ke ?? "",
  dilaporkan_at: keInput(k.dilaporkan_at),
  no_laporan: k.no_laporan ?? "",
  nakes_id: k.nakes_id,
  catatan: k.catatan ?? "",
});
const kosong = (): Form => ({ onset: toInputDateTime(), gejala: [], gejala_lain: "", suhu: "", klasifikasi: "NON_SERIUS", kriteria_serius: [], tindakan: "", outcome: "BELUM_SEMBUH", dilaporkan_ke: "", dilaporkan_at: "", no_laporan: "", nakes_id: null, catatan: "" });
const toggle = (arr: string[], v: string, on: boolean) => (on ? [...new Set([...arr, v])] : arr.filter((x) => x !== v));

function FormKipi({ imunisasi, awal, onSelesai }: { imunisasi: ImunisasiRingkas; awal: Kipi | null; onSelesai: () => void }) {
  const [f, setF] = useState<Form>(() => (awal ? dariKipi(awal) : kosong()));
  const ref = useKipiRef();
  const action = useJadwalAction();
  const waspada = f.gejala.filter((g) => ref.data?.gejala_waspada.includes(g));
  const simpan = async () => {
    if (action.isPending) return;
    if (!f.onset) return toast.error("Waktu mulai gejala wajib diisi");
    if (!f.gejala.length) return toast.error("Pilih minimal satu gejala");
    if (f.gejala.includes("LAINNYA") && !f.gejala_lain.trim()) return toast.error("Jelaskan gejala lainnya");
    if (f.klasifikasi === "SERIUS" && !f.kriteria_serius.length) return toast.error("KIPI serius: pilih minimal satu kriteria serius");
    if (f.dilaporkan_at && !f.dilaporkan_ke) return toast.error("Pilih tujuan pelaporan");
    const suhu = f.suhu === "" ? null : f.suhu;
    if (suhu !== null && !(suhu >= 30 && suhu <= 45)) return toast.error("Suhu 30–45 °C");
    const body = {
      onset: f.onset.replace("T", " "),
      gejala: f.gejala,
      gejala_lain: f.gejala_lain.trim() || null,
      suhu,
      klasifikasi: f.klasifikasi,
      kriteria_serius: f.klasifikasi === "SERIUS" ? f.kriteria_serius : [],
      tindakan: f.tindakan.trim() || null,
      outcome: f.outcome,
      dilaporkan_ke: f.dilaporkan_ke || null,
      dilaporkan_at: f.dilaporkan_at ? f.dilaporkan_at.replace("T", " ") : null,
      no_laporan: f.no_laporan.trim() || null,
      nakes_id: f.nakes_id,
      catatan: f.catatan.trim() || null,
    };
    try {
      if (awal) await action.mutateAsync({ method: "patch", path: `/imunisasi/kipi/${awal.id}`, body });
      else await action.mutateAsync({ path: `/imunisasi/${imunisasi.id}/kipi`, body });
      toast.success(f.klasifikasi === "SERIUS" && !f.dilaporkan_at ? "KIPI serius tersimpan — segera laporkan ke Dinas Kesehatan" : "Laporan KIPI tersimpan");
      onSelesai();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void simpan();
      }}
    >
      <p className="text-sm text-muted">
        {imunisasi.pasien_nama} · <b>{imunisasi.vaksin_nama}</b> dosis {imunisasi.dosis_ke} · diberikan {tanggalJam(imunisasi.waktu)}
      </p>
      <FormGrid cols={2}>
        <Field label="Mulai gejala (onset)" required>
          <Input type="datetime-local" value={f.onset} onChange={(e) => setF({ ...f, onset: e.target.value })} />
        </Field>
        <Field label="Suhu tertinggi (°C)" hint="Isi bila demam">
          <AngkaInput value={f.suhu} onChange={(v) => setF({ ...f, suhu: v })} invalid={f.suhu !== "" && !(Number(f.suhu) >= 30 && Number(f.suhu) <= 45)} />
        </Field>
      </FormGrid>
      <Field label="Gejala" required>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {Object.entries(ref.data?.gejala ?? {}).map(([k, label]) => (
            <Checkbox key={k} checked={f.gejala.includes(k)} onChange={(e) => setF({ ...f, gejala: toggle(f.gejala, k, e.target.checked) })} label={label} />
          ))}
        </div>
      </Field>
      {f.gejala.includes("LAINNYA") && (
        <Field label="Gejala lainnya" required>
          <Input value={f.gejala_lain} onChange={(e) => setF({ ...f, gejala_lain: e.target.value })} maxLength={255} />
        </Field>
      )}
      {waspada.length > 0 && (
        <Alert tone="danger" title="Gejala waspada">
          {waspada.map((g) => ref.data?.gejala[g]).join(", ")} — pertimbangkan klasifikasi SERIUS, tatalaksana segera, dan laporkan ke Dinas Kesehatan / aplikasi Keamanan Vaksin.
        </Alert>
      )}
      <FormGrid cols={2}>
        <Field label="Klasifikasi" required>
          <Select
            value={f.klasifikasi}
            onChange={(e) => setF({ ...f, klasifikasi: e.target.value as Form["klasifikasi"] })}
            options={[
              { value: "NON_SERIUS", label: "Non-serius" },
              { value: "SERIUS", label: "Serius" },
            ]}
          />
        </Field>
        <Field label="Outcome">
          <Select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })} options={Object.entries(OUTCOME_KIPI).map(([value, label]) => ({ value, label }))} />
        </Field>
      </FormGrid>
      {f.klasifikasi === "SERIUS" && (
        <Field label="Kriteria serius" required>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {Object.entries(ref.data?.kriteria_serius ?? {}).map(([k, label]) => (
              <Checkbox key={k} checked={f.kriteria_serius.includes(k)} onChange={(e) => setF({ ...f, kriteria_serius: toggle(f.kriteria_serius, k, e.target.checked) })} label={label} />
            ))}
          </div>
        </Field>
      )}
      <Field label="Tindakan / tatalaksana">
        <Textarea rows={2} value={f.tindakan} onChange={(e) => setF({ ...f, tindakan: e.target.value })} maxLength={1000} />
      </Field>
      <FormGrid cols={3}>
        <Field label="Dilaporkan ke">
          <Select value={f.dilaporkan_ke} onChange={(e) => setF({ ...f, dilaporkan_ke: e.target.value })} placeholder="Belum dilaporkan" options={Object.entries(TUJUAN_LAPOR_KIPI).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Waktu lapor">
          <Input type="datetime-local" value={f.dilaporkan_at} onChange={(e) => setF({ ...f, dilaporkan_at: e.target.value })} />
        </Field>
        <Field label="No. laporan">
          <Input value={f.no_laporan} onChange={(e) => setF({ ...f, no_laporan: e.target.value })} maxLength={60} />
        </Field>
      </FormGrid>
      <FormGrid cols={2}>
        <Field label="Petugas (nakes)">
          <Combobox<number> endpoint="/master/nakes/options" value={f.nakes_id} onChange={(v) => setF({ ...f, nakes_id: v })} placeholder="Default: akun Anda" />
        </Field>
        <Field label="Catatan">
          <Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={500} />
        </Field>
      </FormGrid>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onSelesai}>
          Tutup
        </Button>
        <Button type="submit" loading={action.isPending}>
          Simpan KIPI
        </Button>
      </div>
    </form>
  );
}

/** Modal KIPI untuk satu pemberian: daftar laporan yang ada + form baru / ubah. */
export function KipiModal({ imunisasi, open, onOpenChange, writable = true }: { imunisasi: ImunisasiRingkas | null; open: boolean; onOpenChange: (o: boolean) => void; writable?: boolean }) {
  const { data = [], isLoading } = useKipiImunisasi(open && imunisasi ? imunisasi.id : null);
  const [edit, setEdit] = useState<Kipi | "baru" | null>(null);
  const tutup = (o: boolean) => {
    if (!o) setEdit(null);
    onOpenChange(o);
  };
  if (!imunisasi) return null;
  const mode = edit ?? (!isLoading && !data.length && writable ? "baru" : null);
  return (
    <Modal open={open} onOpenChange={tutup} title="KIPI — Kejadian Ikutan Pasca Imunisasi" size="lg">
      {mode ? (
        <FormKipi key={mode === "baru" ? "baru" : mode.id} imunisasi={imunisasi} awal={mode === "baru" ? null : mode} onSelesai={() => (data.length || edit ? setEdit(null) : tutup(false))} />
      ) : (
        <div className="space-y-3">
          {data.map((k) => (
            <div key={k.id} className="flex items-start justify-between gap-3 rounded-lg border border-border p-3 text-sm">
              <div>
                <Badge tone={k.klasifikasi === "SERIUS" ? "danger" : "warning"}>{k.klasifikasi === "SERIUS" ? "Serius" : "Non-serius"}</Badge> <b>{tanggalJam(k.onset)}</b> · {OUTCOME_KIPI[k.outcome] ?? k.outcome}
                <div className="mt-1 text-muted">{k.gejala.join(", ").replaceAll("_", " ").toLowerCase()}</div>
                <div className="mt-0.5 text-xs">{k.dilaporkan_at ? `Dilaporkan ke ${TUJUAN_LAPOR_KIPI[k.dilaporkan_ke ?? ""] ?? k.dilaporkan_ke} ${tanggalJam(k.dilaporkan_at)}` : <span className="text-danger">Belum dilaporkan</span>}</div>
              </div>
              {writable && <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => setEdit(k)}>Lengkapi</Button>}
            </div>
          ))}
          {writable && (
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => setEdit("baru")}>
                Tambah laporan KIPI
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function sembilanPuluhHariLalu() {
  const d = new Date();
  d.setDate(d.getDate() - 90);
  return toInputDate(d);
}

export function KipiTab() {
  const { can } = useAuth();
  const [f, setF] = useUrlState({ kdari: sembilanPuluhHariLalu(), ksampai: toInputDate(), klasifikasi: "", belum: "" });
  const { data, isLoading, error, refetch } = useKipiList({ dari: f.kdari, sampai: f.ksampai, klasifikasi: f.klasifikasi, belum_dilaporkan: f.belum === "1" });
  const [pilih, setPilih] = useState<Kipi | null>(null);
  const columns: Column<Kipi>[] = [
    { key: "onset", header: "Onset", cell: (r) => tanggalJam(r.onset) },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div>
          <div className="font-semibold">{r.pasien_nama}</div>
          <div className="text-xs text-muted">RM {r.no_rm}</div>
        </div>
      ),
    },
    { key: "vaksin", header: "Vaksin", cell: (r) => `${r.vaksin_nama} dosis ${r.dosis_ke} · batch ${r.no_batch}` },
    { key: "klas", header: "Klasifikasi", cell: (r) => <Badge tone={r.klasifikasi === "SERIUS" ? "danger" : "warning"}>{r.klasifikasi === "SERIUS" ? "Serius" : "Non-serius"}</Badge> },
    { key: "outcome", header: "Outcome", cell: (r) => OUTCOME_KIPI[r.outcome] ?? r.outcome, hideOnMobile: true },
    { key: "lapor", header: "Pelaporan", cell: (r) => (r.dilaporkan_at ? `${TUJUAN_LAPOR_KIPI[r.dilaporkan_ke ?? ""] ?? r.dilaporkan_ke} · ${tanggal(r.dilaporkan_at)}` : <Badge tone="danger">Belum</Badge>) },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Onset dari" className="w-40">
            <Input type="date" value={f.kdari} onChange={(e) => setF({ kdari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={f.ksampai} onChange={(e) => setF({ ksampai: e.target.value })} />
          </Field>
          <Field label="Klasifikasi" className="w-40">
            <Select value={f.klasifikasi} onChange={(e) => setF({ klasifikasi: e.target.value })} placeholder="Semua" options={[{ value: "SERIUS", label: "Serius" }, { value: "NON_SERIUS", label: "Non-serius" }]} />
          </Field>
          <Checkbox checked={f.belum === "1"} onChange={(e) => setF({ belum: e.target.checked ? "1" : "" })} label="Belum dilaporkan" />
          <Button variant="ghost" icon={<RefreshCw />} className="ml-auto" onClick={() => refetch()} />
        </div>
      </Card>
      <Alert tone="info">KIPI serius wajib segera dilaporkan ke Dinas Kesehatan (Permenkes 12/2017). Catat KIPI dari tombol &quot;KIPI&quot; pada daftar pemberian.</Alert>
      <Card padded={false}>
        <DataTable columns={columns} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={(r) => setPilih(r)} empty="Belum ada KIPI pada periode ini" />
      </Card>
      <KipiModal
        imunisasi={pilih ? { id: pilih.imunisasi_id, vaksin_nama: pilih.vaksin_nama, dosis_ke: pilih.dosis_ke, pasien_nama: pilih.pasien_nama, waktu: pilih.waktu_imunisasi } : null}
        open={Boolean(pilih)}
        onOpenChange={(o) => !o && setPilih(null)}
        writable={can("imunisasi.catat")}
      />
    </div>
  );
}
