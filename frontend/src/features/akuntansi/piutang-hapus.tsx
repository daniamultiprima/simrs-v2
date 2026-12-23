"use client";

/**
 * PENGHAPUSAN / POTONGAN PIUTANG (backend akuntansi/piutang-hapus.js).
 *  - FormPenghapusan  : dari kartu piutang — selisih bayar penjamin (potongan) atau hapus buku (cadangan / beban).
 *  - RiwayatPenghapusan: daftar penghapusan satu piutang (di kartu piutang).
 *  - PenghapusanPanel : tab daftar + persetujuan (maker–checker) + pembatalan.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, Check, Eraser, X } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { UangInput } from "@/components/ui/standar-input";
import { useAkt, useAktList, useAktMutation } from "./api";
import { Rp, rupiahAkt } from "./components";

export type Penghapusan = {
  id: number;
  no_bukti: string;
  piutang_id: number;
  tanggal: string;
  jumlah: number;
  jenis: "SELISIH_PENJAMIN" | "HAPUS_BUKU";
  dibebankan: "POTONGAN" | "CADANGAN" | "BEBAN";
  alasan: string;
  referensi: string | null;
  status: "DIAJUKAN" | "POSTED" | "DITOLAK" | "DIBATALKAN";
  catatan_review: string | null;
  alasan_batal: string | null;
  diajukan_oleh: number | null;
  diajukan_nama: string | null;
  disetujui_nama: string | null;
  dibatalkan_nama: string | null;
  no_tagihan: string | null;
  pasien_nama: string | null;
  no_rm: string | null;
  penjamin_nama: string | null;
  porsi: string;
  piutang_sisa: number;
  no_jurnal: string | null;
  jurnal_sumber: string | null;
};

export const STATUS_HAPUS: Record<Penghapusan["status"], { label: string; tone: "warning" | "success" | "danger" | "neutral" }> = {
  DIAJUKAN: { label: "Menunggu persetujuan", tone: "warning" },
  POSTED: { label: "Diposting", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};

export const LABEL_HAPUS: Record<Penghapusan["dibebankan"], string> = {
  POTONGAN: "Potongan bayar penjamin",
  CADANGAN: "Hapus buku · cadangan CKPN",
  BEBAN: "Hapus buku · beban kerugian kredit",
};

type PiutangRingkas = { id: number; no_tagihan: string | null; porsi: string; penjamin_nama: string | null; pasien_nama: string | null; sisa: number; status: string; status_klaim: string | null; tagihan_id: number | null };

/** Apakah piutang ini boleh dihapus / dipotong dari menu Piutang (selaras aturan backend). */
export function bolehDihapus(p: PiutangRingkas) {
  if (p.status !== "TERBUKA" || p.sisa <= 0) return false;
  if (p.porsi === "PASIEN" && p.tagihan_id) return false;
  if (p.status_klaim) return false;
  return true;
}

export function FormPenghapusan({ piutang, open, onOpenChange }: { piutang: PiutangRingkas; open: boolean; onOpenChange: (o: boolean) => void }) {
  const penjamin = piutang.porsi === "PENJAMIN";
  const [dibebankan, setDibebankan] = useState<Penghapusan["dibebankan"]>(penjamin ? "POTONGAN" : "BEBAN");
  const [jumlah, setJumlah] = useState<number | "">("");
  const [tanggal, setTanggal] = useState(toInputDate());
  const [alasan, setAlasan] = useState("");
  const [referensi, setReferensi] = useState("");
  const { data: set } = useAkt<{ piutang?: { batas_hapus_tanpa_persetujuan: number } }>("/pengaturan");
  const simpan = useAktMutation<Record<string, unknown>, { status: string; no_bukti: string }>("post", "/piutang/penghapusan");
  const batas = set?.piutang?.batas_hapus_tanpa_persetujuan ?? 0;
  const perluSetuju = jumlah !== "" && !(batas > 0 && jumlah <= batas);
  const salahJumlah = jumlah !== "" && (jumlah <= 0 || jumlah > piutang.sisa);

  const kirim = async () => {
    if (jumlah === "" || salahJumlah) return toast.error(`Isi jumlah 1 – ${rupiahAkt(piutang.sisa)}`);
    if (alasan.trim().length < 5) return toast.error("Tuliskan alasan (minimal 5 karakter)");
    try {
      const r = await simpan.mutateAsync({
        piutang_id: piutang.id,
        tanggal,
        jumlah,
        jenis: dibebankan === "POTONGAN" ? "SELISIH_PENJAMIN" : "HAPUS_BUKU",
        dibebankan,
        alasan: alasan.trim(),
        referensi: referensi.trim() || null,
      });
      toast.success(r.status === "POSTED" ? `${r.no_bukti} diposting & dijurnal` : `${r.no_bukti} diajukan — menunggu persetujuan`);
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Hapus / potong piutang"
      description={`${piutang.no_tagihan ?? `Piutang #${piutang.id}`} · ${penjamin ? piutang.penjamin_nama : piutang.pasien_nama ?? "-"} · sisa ${rupiahAkt(piutang.sisa)}`}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button icon={<Eraser />} loading={simpan.isPending} onClick={kirim}>{perluSetuju ? "Ajukan" : "Posting"}</Button></>}
    >
      <div className="space-y-4">
        <Field label="Jenis">
          <Select
            value={dibebankan}
            onChange={(e) => setDibebankan(e.target.value as Penghapusan["dibebankan"])}
            options={[
              ...(penjamin ? [{ value: "POTONGAN", label: "Potongan / selisih bayar penjamin (kontra pendapatan)" }] : []),
              { value: "CADANGAN", label: "Hapus buku — pakai cadangan kerugian kredit (CKPN)" },
              { value: "BEBAN", label: "Hapus buku — langsung beban kerugian kredit" },
            ]}
          />
        </Field>
        <FormGrid cols={2}>
          <Field label="Jumlah" error={salahJumlah ? `1 – ${rupiahAkt(piutang.sisa)}` : undefined}>
            <div className="flex items-center gap-1">
              <UangInput value={jumlah} invalid={salahJumlah} onChange={setJumlah} />
              <Button variant="ghost" size="xs" onClick={() => setJumlah(piutang.sisa)}>Sisa</Button>
            </div>
          </Field>
          <Field label="Tanggal"><Input type="date" value={tanggal} max={toInputDate()} onChange={(e) => setTanggal(e.target.value)} /></Field>
        </FormGrid>
        <Field label="Alasan"><Textarea value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder={dibebankan === "POTONGAN" ? "mis. tarif kamar di atas plafon polis, disepakati tidak ditagih" : "mis. perusahaan pailit, penagihan 3× tidak berhasil"} /></Field>
        <Field label="No. referensi (opsional)"><Input value={referensi} onChange={(e) => setReferensi(e.target.value)} placeholder="EOB / surat penolakan / berita acara" /></Field>
        {perluSetuju ? (
          <Alert tone="warning">Di atas batas {batas > 0 ? rupiahAkt(batas) : "(semua wajib persetujuan)"} — diajukan dan baru dijurnal setelah disetujui pengguna lain yang berwenang.</Alert>
        ) : (
          <Alert tone="info">
            Langsung dijurnal: Dr {dibebankan === "POTONGAN" ? "Potongan tagihan penjamin" : dibebankan === "CADANGAN" ? "Cadangan kerugian kredit" : "Beban kerugian kredit"} / Cr Piutang. Bila tagihan sudah masuk invoice penjamin, sisa invoice ikut berkurang.
          </Alert>
        )}
      </div>
    </Modal>
  );
}

/** Riwayat penghapusan satu piutang (kartu piutang). */
export function RiwayatPenghapusan({ piutangId }: { piutangId: number }) {
  const { data } = useAktList<Penghapusan>("/piutang/penghapusan", { piutang_id: piutangId, limit: 50 });
  const rows = data?.data ?? [];
  if (!rows.length) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase text-muted">Penghapusan / potongan</p>
      <table className="w-full text-sm">
        <tbody>
          {rows.map((h) => (
            <tr key={h.id} className={`border-b border-border/60 ${h.status === "DIBATALKAN" || h.status === "DITOLAK" ? "text-subtle line-through" : ""}`}>
              <td className="py-1.5">{tanggalSingkat(h.tanggal)}</td>
              <td className="tabular text-xs">{h.no_bukti}</td>
              <td className="text-xs">{LABEL_HAPUS[h.dibebankan]}</td>
              <td><Badge tone={STATUS_HAPUS[h.status].tone}>{STATUS_HAPUS[h.status].label}</Badge></td>
              <td className="text-right"><Rp v={h.jumlah} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PenghapusanPanel() {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const [status, setStatus] = useState("DIAJUKAN");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = useAktList<Penghapusan, { menunggu: { jumlah: number; nominal: number }; batas: number }>("/piutang/penghapusan", { status, q, page, limit: 30 });
  const aksi = useAktMutation<{ id: number; aksi: string; body: Record<string, unknown> }>("post", (b) => `/piutang/penghapusan/${b.id}/${b.aksi}`);
  const run = async (id: number, a: string, body: Record<string, unknown>, pesan: string) => {
    try {
      await aksi.mutateAsync({ id, aksi: a, body });
      toast.success(pesan);
    } catch (e) {
      toastGagal(e);
    }
  };
  const penyetuju = can("akuntansi.setujui");
  const columns: Column<Penghapusan>[] = [
    { key: "no", header: "No. bukti", cell: (h) => (<div><p className="tabular font-semibold">{h.no_bukti}</p><p className="text-xs text-muted">{tanggalSingkat(h.tanggal)}</p></div>) },
    { key: "piutang", header: "Tagihan / pihak", cell: (h) => (<div><p className="tabular">{h.no_tagihan ?? `Piutang #${h.piutang_id}`}</p><p className="text-xs text-muted">{h.porsi === "PENJAMIN" ? h.penjamin_nama : h.pasien_nama}{h.pasien_nama && h.porsi === "PENJAMIN" ? ` · ${h.pasien_nama}` : ""}</p></div>) },
    { key: "jenis", header: "Jenis & alasan", cell: (h) => (<div className="max-w-xs"><p className="text-sm">{LABEL_HAPUS[h.dibebankan]}</p><p className="truncate text-xs text-muted" title={h.alasan}>{h.alasan}{h.referensi ? ` · ${h.referensi}` : ""}</p></div>) },
    { key: "status", header: "Status", cell: (h) => (<div><Badge tone={STATUS_HAPUS[h.status].tone}>{STATUS_HAPUS[h.status].label}</Badge><p className="mt-0.5 text-xs text-muted">{h.diajukan_nama}{h.disetujui_nama && h.status !== "DIAJUKAN" ? ` → ${h.disetujui_nama}` : ""}</p>{(h.catatan_review || h.alasan_batal) && <p className="text-xs text-muted">{h.alasan_batal ?? h.catatan_review}</p>}</div>) },
    { key: "jurnal", header: "Jurnal", hideOnMobile: true, cell: (h) => <span className="tabular text-xs">{h.no_jurnal ?? "-"}</span> },
    { key: "jumlah", header: "Jumlah", align: "right", cell: (h) => <Rp v={h.jumlah} bold /> },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (h) => (
        <div className="flex justify-end gap-1">
          {h.status === "DIAJUKAN" && penyetuju && Number(h.diajukan_oleh) !== Number(user?.id) && (
            <>
              <Button size="xs" variant="success" icon={<Check />} onClick={() => run(h.id, "setujui", {}, `${h.no_bukti} disetujui & dijurnal`)}>Setujui</Button>
              <Button size="xs" variant="danger-ghost" icon={<X />} onClick={async () => {
                const r = await confirm({ title: `Tolak ${h.no_bukti}?`, reason: true, reasonLabel: "Alasan penolakan", tone: "danger", confirmText: "Tolak" });
                if (r && typeof r === "object") void run(h.id, "tolak", { catatan: r.reason }, `${h.no_bukti} ditolak`);
              }}>Tolak</Button>
            </>
          )}
          {((h.status === "DIAJUKAN" && (penyetuju || Number(h.diajukan_oleh) === Number(user?.id))) || (h.status === "POSTED" && penyetuju && h.jurnal_sumber === "PENGHAPUSAN_PIUTANG")) && (
            <Button size="xs" variant="danger-ghost" icon={<Ban />} onClick={async () => {
              const r = await confirm({
                title: `Batalkan ${h.no_bukti}?`,
                description: h.status === "POSTED" ? "Jurnal dibalik; sisa piutang (dan invoice penjamin) kembali seperti semula." : "Pengajuan dibatalkan tanpa jurnal.",
                reason: true,
                reasonLabel: "Alasan pembatalan",
                tone: "danger",
                confirmText: "Batalkan",
              });
              if (r && typeof r === "object") void run(h.id, "batal", { alasan: r.reason }, `${h.no_bukti} dibatalkan`);
            }}>Batal</Button>
          )}
        </div>
      ),
    },
  ];
  const menunggu = data?.meta.menunggu;
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select className="w-52" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "DIAJUKAN", label: "Menunggu persetujuan" }, { value: "POSTED", label: "Diposting" }, { value: "DITOLAK", label: "Ditolak" }, { value: "DIBATALKAN", label: "Dibatalkan" }, { value: "", label: "Semua" }]} />
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="No. bukti / tagihan / pasien / penjamin" />
        {menunggu && menunggu.jumlah > 0 && <Badge tone="warning">{menunggu.jumlah} menunggu · {rupiahAkt(menunggu.nominal)}</Badge>}
        <span className="ml-auto text-xs text-muted">Batas tanpa persetujuan: {data ? (data.meta.batas > 0 ? rupiahAkt(data.meta.batas) : "semua wajib disetujui") : "-"}</span>
      </div>
      <div className="px-4 pt-3"><Alert tone="info">Penghapusan dibuat dari kartu piutang (Daftar piutang → klik baris → Hapus / potong). Potongan penjamin juga bisa dicatat langsung saat Penerimaan.</Alert></div>
      <DataTable columns={columns} rows={data?.data} rowKey={(h) => h.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} />
      <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
    </Card>
  );
}
