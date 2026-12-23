"use client";

/**
 * DETAIL ESTIMASI BIAYA — hasil, status, dan aksi sesuai izin:
 *   DRAF        : Ubah · Terbitkan · Batal
 *   DITERBITKAN : Cetak · Catat persetujuan (tanda tangan pasien/wali di lembar cetak) · Tautkan · Revisi · Batal
 *   DISETUJUI   : Cetak · Tautkan · Revisi · Batal
 *   BATAL       : Revisi (salin ke draf baru)
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Ban, CheckCheck, Copy, FileCheck2, Link2, Pencil, Printer } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field } from "@/components/ui/field";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { DasarJaminan, RingkasEstimasi, TabelItemEstimasi } from "./hasil-view";
import { EstimasiForm } from "./estimasi-form";
import { HUBUNGAN, LABEL_JENIS, STATUS_ESTIMASI, isianDariTersimpan, useEstimasi, useEstimasiAction, useOpsiEstimasi, type Estimasi } from "./api";

type Dialog = null | "terbit" | "setuju" | "tautkan" | "batal";

export function EstimasiDetail({ id }: { id: number }) {
  const router = useRouter();
  const { can } = useAuth();
  const q = useEstimasi(id);
  const opsi = useOpsiEstimasi();
  const action = useEstimasiAction();
  const [mode, setMode] = useState<"lihat" | "ubah">("lihat");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [hari, setHari] = useState<number | "">("");
  const [nama, setNama] = useState("");
  const [hubungan, setHubungan] = useState("");
  const [kunjunganId, setKunjunganId] = useState<number | null>(null);
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});

  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.error || !q.data) return <ErrorState message={q.error ? errorMessage(q.error) : "Estimasi tidak ditemukan"} error={q.error} onRetry={() => q.refetch()} />;
  const e: Estimasi = q.data;
  const st = e.status_efektif;
  const bolehBuat = can("estimasi_biaya.buat");

  const jalankan = async (path: string, body: unknown, pesan: string) => {
    try {
      const r = await action.mutateAsync({ path, body });
      toast.success(pesan);
      setDialog(null);
      setErr({});
      return r;
    } catch (x) {
      toastGagal(x, { setFields: setErr });
      return null;
    }
  };
  const cetak = () => window.open(`/cetak/estimasi-biaya/${e.id}`, "_blank", "noopener");

  if (mode === "ubah") {
    return (
      <div className="space-y-4">
        <PageHeader title={`Ubah ${e.no_estimasi}`} description="Draf dihitung ulang dengan tarif & kontrak yang berlaku saat disimpan." />
        <EstimasiForm
          estimasi={e}
          awal={isianDariTersimpan(e)}
          label={{ pasien: `${e.pasien_nama} — RM ${e.no_rm}`, penjamin: e.penjamin_nama, penjamin_jenis: e.penjamin_jenis, dokter: e.dokter_nama ?? undefined }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={e.no_estimasi}
        description={`${LABEL_JENIS[e.jenis_layanan]} · ${e.pasien_nama} (RM ${e.no_rm})`}
        breadcrumb={
          <Link href="/estimasi-biaya" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
            <ArrowLeft className="size-4" /> Daftar estimasi
          </Link>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {st !== "DRAF" && st !== "BATAL" && (
              <Button variant="outline" icon={<Printer className="size-4" />} onClick={cetak}>
                Cetak
              </Button>
            )}
            {bolehBuat && st === "DRAF" && (
              <>
                <Button variant="outline" icon={<Pencil className="size-4" />} onClick={() => setMode("ubah")}>
                  Ubah
                </Button>
                <Button icon={<FileCheck2 className="size-4" />} onClick={() => { setHari(opsi.data?.berlaku_bawaan_hari ?? 14); setDialog("terbit"); }}>
                  Terbitkan
                </Button>
              </>
            )}
            {bolehBuat && st === "DITERBITKAN" && (
              <Button icon={<CheckCheck className="size-4" />} onClick={() => { setNama(e.pasien_nama); setHubungan("DIRI_SENDIRI"); setDialog("setuju"); }}>
                Catat persetujuan
              </Button>
            )}
            {bolehBuat && st !== "BATAL" && st !== "DRAF" && (
              <Button variant="outline" icon={<Link2 className="size-4" />} onClick={() => { setKunjunganId(e.kunjungan_id); setDialog("tautkan"); }}>
                Tautkan kunjungan
              </Button>
            )}
            {bolehBuat && st !== "DRAF" && (
              <Button
                variant="outline"
                icon={<Copy className="size-4" />}
                loading={action.isPending && dialog === null}
                onClick={async () => {
                  const r = await jalankan(`/estimasi-biaya/${e.id}/revisi`, {}, "Draf revisi dibuat");
                  if (r) router.push(`/estimasi-biaya/${r.id}`);
                }}
              >
                Revisi
              </Button>
            )}
            {can("estimasi_biaya.batal") && st !== "BATAL" && (
              <Button variant="ghost" icon={<Ban className="size-4" />} onClick={() => { setAlasan(""); setDialog("batal"); }}>
                Batalkan
              </Button>
            )}
          </div>
        }
      />

      {st === "KEDALUWARSA" && <Alert tone="warning" title="Masa berlaku lewat">Tarif atau kontrak mungkin sudah berubah. Buat revisi untuk menghitung ulang.</Alert>}
      {st === "BATAL" && (
        <Alert tone="danger" title="Estimasi dibatalkan">
          {e.batal_alasan} — {e.batal_oleh ?? "-"}, {tanggalJam(e.batal_at)}
        </Alert>
      )}

      <Card>
        <CardHeader title="Ringkasan" actions={<StatusBadge status={st} map={STATUS_ESTIMASI} />} />
        <div className="space-y-4">
          <RingkasEstimasi r={e} mode={e.hasil.mode} />
          <DasarJaminan mode={e.hasil.mode} kontrak={e.hasil.kontrak} peringatan={e.hasil.peringatan ?? []} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Data estimasi" />
        <DescList
          cols={3}
          items={[
            { label: "Pasien", value: `${e.pasien_nama} (RM ${e.no_rm})` },
            { label: "Penjamin", value: e.penjamin_nama },
            { label: "Jenis layanan", value: LABEL_JENIS[e.jenis_layanan] },
            { label: "Kelas", value: e.kelas_nama ?? "-" },
            { label: "Lama rawat", value: e.los_min ? (e.los_min === e.los_maks ? `${e.los_min} hari` : `${e.los_min}–${e.los_maks} hari`) : "-" },
            { label: "Rencana tanggal", value: tanggal(e.tanggal_rencana) },
            { label: "DPJP / operator", value: e.dokter_nama ?? "-" },
            { label: "Diagnosis kerja", value: e.diagnosa_kerja ?? "-" },
            { label: "Rencana tindakan", value: e.rencana_tindakan ?? "-" },
            { label: "Kunjungan", value: e.no_registrasi ? <Link className="text-primary-600 hover:underline" href={`/kunjungan/${e.kunjungan_id}`}>{e.no_registrasi}</Link> : "Belum ditautkan" },
            { label: "Berlaku sampai", value: tanggal(e.berlaku_sampai) },
            { label: "Dibuat", value: `${e.dibuat_oleh ?? "-"}, ${tanggalJam(e.created_at)}` },
            ...(e.diterbitkan_at ? [{ label: "Diterbitkan", value: `${e.diterbitkan_oleh ?? "-"}, ${tanggalJam(e.diterbitkan_at)}` }] : []),
            ...(e.persetujuan_at ? [{ label: "Persetujuan", value: `${e.persetujuan_nama} (${HUBUNGAN[e.persetujuan_hubungan ?? ""] ?? "-"}), dicatat ${e.persetujuan_oleh ?? "-"} ${tanggalJam(e.persetujuan_at)}` }] : []),
            ...(e.revisi_dari_no ? [{ label: "Revisi dari", value: <Link className="text-primary-600 hover:underline" href={`/estimasi-biaya/${e.revisi_dari_id}`}>{e.revisi_dari_no}</Link> }] : []),
            ...(e.catatan ? [{ label: "Catatan", value: e.catatan }] : []),
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="Rincian item & jaminan" />
        <TabelItemEstimasi items={e.items} />
      </Card>

      <Modal
        open={dialog === "terbit"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Terbitkan estimasi"
        description="Harga dihitung ulang dengan tarif & kontrak penjamin saat ini, lalu dibekukan. Setelah terbit, isian tidak dapat diubah (gunakan Revisi)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Batal</Button>
            <Button loading={action.isPending} onClick={() => jalankan(`/estimasi-biaya/${e.id}/terbitkan`, { berlaku_hari: hari === "" ? null : hari }, "Estimasi diterbitkan")}>Terbitkan</Button>
          </>
        }
      >
        <Field label="Masa berlaku (hari)" error={err.berlaku_hari} hint="1–90 hari">
          <AngkaInput value={hari} onChange={(v) => setHari(v === "" ? "" : Math.round(v))} />
        </Field>
      </Modal>

      <Modal
        open={dialog === "setuju"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Catat persetujuan pasien / wali"
        description="Cetak lembar estimasi, minta pasien/wali menandatangani, lalu catat nama penanda tangan di sini. Lembar bertanda tangan disimpan di berkas rekam medis."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Batal</Button>
            <Button loading={action.isPending} onClick={() => jalankan(`/estimasi-biaya/${e.id}/persetujuan`, { nama, hubungan }, "Persetujuan dicatat")}>Simpan</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Nama penanda tangan" required error={err.nama}>
            <Input value={nama} onChange={(x) => setNama(x.target.value)} maxLength={150} />
          </Field>
          <Field label="Hubungan dengan pasien" required error={err.hubungan}>
            <Select value={hubungan} onChange={(x) => setHubungan(x.target.value)} placeholder="Pilih" options={Object.entries(HUBUNGAN).map(([value, label]) => ({ value, label }))} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog === "tautkan"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Tautkan ke kunjungan"
        description="Estimasi yang tertaut tampil sebagai pembanding biaya berjalan di layar kasir."
        onSubmit={() => jalankan(`/estimasi-biaya/${e.id}/tautkan`, { kunjungan_id: kunjunganId }, kunjunganId ? "Estimasi ditautkan" : "Tautan dilepas")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Batal</Button>
            <Button type="submit" loading={action.isPending}>Simpan</Button>
          </>
        }
      >
        <Field label="Kunjungan pasien" error={err.kunjungan_id} hint="Kosongkan untuk melepas tautan">
          <Combobox<number> endpoint="/estimasi-biaya/opsi/kunjungan" params={{ pasien_id: e.pasien_id }} value={kunjunganId} initialLabel={e.no_registrasi ?? undefined} onChange={(v) => setKunjunganId(v)} placeholder="Pilih kunjungan" clearable />
        </Field>
      </Modal>

      <Modal
        open={dialog === "batal"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Batalkan estimasi"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)}>Kembali</Button>
            <Button variant="danger" loading={action.isPending} onClick={() => jalankan(`/estimasi-biaya/${e.id}/batal`, { alasan }, "Estimasi dibatalkan")}>Batalkan</Button>
          </>
        }
      >
        <Field label="Alasan" required error={err.alasan}>
          <Textarea value={alasan} onChange={(x) => setAlasan(x.target.value)} rows={3} maxLength={255} />
        </Field>
      </Modal>
    </div>
  );
}
