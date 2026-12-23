"use client";

/**
 * WORKLIST SKRINING BAYI BARU LAHIR — bayi dengan skrining/esensial/KN jatuh tempo, terlambat, ditunda,
 * perlu ulang atau hasil tidak normal tanpa tindak lanjut (KMK HK.01.07/MENKES/84/2026, Permenkes 21/2021 Ps. 21).
 * Pencatatan dilakukan di RME bayi → tab KIA & KB (BblPanel). Ekspor CSV skrining periode untuk lab jejaring / dinkes.
 * Backend: GET /kia-neonatal/worklist · GET /kia-neonatal/ekspor (izin rme.lihat; ekspor juga pelaporan.lihat).
 */
import { Suspense, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { downloadFromApi, hariIni } from "@/lib/download";
import { errorMessage } from "@/lib/api";
import { angka, tanggalJam } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { TanggalInput } from "@/components/ui/standar-input";
import { STATUS_LABEL, STATUS_TONE, useWorklistBbl, type BarisWorklist } from "./api";
import { teksUmur } from "./rules";

const OPSI_STATUS = [
  { value: "", label: "Semua yang perlu tindakan" },
  { value: "TERLAMBAT", label: "Terlambat" },
  { value: "JATUH_TEMPO", label: "Jatuh tempo" },
  { value: "TINDAK_LANJUT", label: "Hasil tidak normal — tindak lanjut" },
  { value: "PERLU_ULANG", label: "Perlu ulang" },
  { value: "DITUNDA", label: "Ditunda" },
  { value: "MENUNGGU_HASIL", label: "Menunggu hasil lab" },
];
const JENIS_EKSPOR = [
  { value: "SHK", label: "SHK" },
  { value: "G6PD", label: "G6PD" },
  { value: "CAH", label: "CAH" },
  { value: "PJB", label: "PJB" },
  { value: "IKTERUS", label: "Ikterus" },
  { value: "OAE", label: "OAE" },
  { value: "ROP", label: "ROP" },
  { value: "LAINNYA", label: "Lainnya" },
];

function Isi() {
  const [s, setS] = useUrlState({ unit: "", cakupan: "aktif", status: "" });
  const q = useWorklistBbl({ unit_id: s.unit, cakupan: s.cakupan, status: s.status });
  const [ekspor, setEkspor] = useState(false);
  const rows = q.data?.rows;

  const columns: Column<BarisWorklist>[] = [
    {
      key: "bayi",
      header: "Bayi",
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-semibold">{r.nama}</p>
          <p className="text-xs text-muted">
            RM {r.no_rm} · {r.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan"}
            {r.ibu_nama ? ` · Ibu ${r.ibu_nama}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "umur",
      header: "Umur",
      cell: (r) => (
        <div>
          <p>{teksUmur(r.umur_jam)}</p>
          <p className="text-xs text-muted">Lahir {tanggalJam(r.waktu_lahir)}</p>
        </div>
      ),
    },
    {
      key: "lahir",
      header: "BB / UK",
      hideOnMobile: true,
      cell: (r) => (
        <div className="flex flex-wrap gap-1">
          <span>{r.berat_lahir_gram !== null ? `${angka(r.berat_lahir_gram)} g` : "—"} / {r.usia_gestasi_minggu !== null ? `${r.usia_gestasi_minggu} mg` : "—"}</span>
          {r.berat_lahir_gram !== null && r.berat_lahir_gram < 2500 && <Badge tone="warning">BBLR</Badge>}
        </div>
      ),
    },
    {
      key: "item",
      header: "Perlu tindakan",
      cell: (r) => (
        <ul className="space-y-1">
          {r.item.map((it) => (
            <li key={it.kode} className="flex flex-wrap items-center gap-1.5 text-xs">
              <Badge tone={STATUS_TONE[it.status]}>{STATUS_LABEL[it.status]}</Badge>
              <span>{it.label}</span>
              {it.batas_akhir && !["TINDAK_LANJUT", "MENUNGGU_HASIL"].includes(it.status) && <span className="text-muted">· batas {tanggalJam(it.batas_akhir)}</span>}
            </li>
          ))}
          {r.bpjs_tanpa_bukti_shk && (
            <li>
              <Badge tone="danger">BPJS: bukti SHK belum ada</Badge>
            </li>
          )}
        </ul>
      ),
    },
    {
      key: "kunjungan",
      header: "Ruang / kunjungan",
      hideOnMobile: true,
      cell: (r) =>
        r.kunjungan_id ? (
          <Link href={`/kunjungan/${r.kunjungan_id}`} className="inline-flex items-center gap-1 text-primary-700 hover:underline dark:text-primary-300">
            {r.unit_nama ?? "Kunjungan"} · {r.no_registrasi} <ExternalLink className="size-3.5" />
            {!r.kunjungan_aktif && <Badge tone="neutral">selesai</Badge>}
          </Link>
        ) : (
          <Link href={`/pasien/${r.pasien_id}`} className="text-primary-700 hover:underline dark:text-primary-300">Data pasien</Link>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Skrining Bayi Baru Lahir"
        description="Bayi dengan pelayanan esensial, skrining (SHK, G6PD, CAH, PJB kritis, ikterus, ROP) atau kunjungan neonatal yang jatuh tempo / terlambat. Catat di RME bayi → tab KIA & KB."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" icon={<RefreshCw />} onClick={() => q.refetch()} loading={q.isFetching}>Muat ulang</Button>
            <Button icon={<Download />} onClick={() => setEkspor(true)}>Ekspor CSV</Button>
          </div>
        }
      />
      <Card>
        <FormGrid cols={3}>
          <Field label="Ruangan">
            <Combobox<number> endpoint="/master/unit/options" value={s.unit ? Number(s.unit) : null} onChange={(v) => setS({ unit: v ? String(v) : "" })} placeholder="Semua ruangan saya" />
          </Field>
          <Field label="Cakupan">
            <Select
              value={s.cakupan}
              onChange={(e) => setS({ cakupan: e.target.value })}
              options={[
                { value: "aktif", label: "Bayi dengan kunjungan aktif" },
                { value: "semua", label: "Semua bayi ≤ 35 hari (termasuk sudah pulang)" },
              ]}
            />
          </Field>
          <Field label="Status">
            <Select value={s.status} onChange={(e) => setS({ status: e.target.value })} options={OPSI_STATUS} />
          </Field>
        </FormGrid>
      </Card>
      {q.data && <p className="text-xs text-muted">{rows?.length ?? 0} bayi · diperbarui {tanggalJam(q.data.dibuat)} (otomatis tiap 5 menit)</p>}
      <Card padded={false}>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.pasien_id}
          loading={q.isLoading}
          error={q.error ? errorMessage(q.error) : null}
          onRetry={() => q.refetch()}
          rowClassName={(r) => (r.terlambat ? "bg-danger-soft/30" : undefined)}
          empty={<Alert tone="success">Tidak ada skrining bayi baru lahir yang jatuh tempo atau terlambat.</Alert>}
        />
      </Card>
      {ekspor && <EksporModal onClose={() => setEkspor(false)} />}
    </div>
  );
}

function EksporModal({ onClose }: { onClose: () => void }) {
  const hari = hariIni();
  const [dari, setDari] = useState(`${hari.slice(0, 8)}01`);
  const [sampai, setSampai] = useState(hari);
  const [jenis, setJenis] = useState<string[]>(["SHK", "G6PD", "CAH", "PJB"]);
  const [sibuk, setSibuk] = useState(false);
  const unduh = async () => {
    setSibuk(true);
    try {
      const nama = await downloadFromApi("/kia-neonatal/ekspor", { dari, sampai, jenis: jenis.join(","), format: "csv" }, `skrining-bbl-${dari}-sd-${sampai}.csv`);
      toast.success(`Berkas ${nama} diunduh`);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSibuk(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Ekspor skrining bayi baru lahir (CSV)"
      description="Untuk laboratorium jejaring / dinas kesehatan. Periode berdasarkan waktu pengambilan sampel/pemeriksaan. Ekspor tercatat di audit."
      onSubmit={unduh}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" icon={<Download />} loading={sibuk} disabled={!jenis.length}>Unduh CSV</Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormGrid>
          <Field label="Dari"><TanggalInput value={dari} onChange={setDari} /></Field>
          <Field label="Sampai"><TanggalInput value={sampai} onChange={setSampai} /></Field>
        </FormGrid>
        <Field label="Jenis skrining">
          <div className="flex flex-wrap gap-3">
            {JENIS_EKSPOR.map((j) => (
              <Checkbox key={j.value} checked={jenis.includes(j.value)} onChange={(e) => setJenis((x) => (e.target.checked ? [...x, j.value] : x.filter((y) => y !== j.value)))} label={j.label} />
            ))}
          </div>
        </Field>
      </div>
    </Modal>
  );
}

export function SkriningBblPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Isi />
    </Suspense>
  );
}
