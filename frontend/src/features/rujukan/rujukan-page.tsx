"use client";

/**
 * DAFTAR RUJUKAN — keluar & masuk, termasuk rujuk balik.
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Award, BadgeCheck, CloudUpload, FileText, Inbox, MoreHorizontal, Pencil, Plus, Printer, RefreshCw, Trash2 } from "lucide-react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { EmptyState } from "@/components/ui/feedback";
import { ALASAN_LABEL, STATUS_NEXT, STATUS_RUJUKAN, TIPE_BPJS_LABEL, useBpjsRujukan, useRujukanList, useStatusRujukan, type Rujukan, type StatusRujukan } from "./api";
import { RujukanForm } from "./rujukan-form";
import { SatusehatRujukanDrawer } from "./satusehat-panel";

/** Penundaan rujukan MASUK: alasan + instruksi stabilisasi wajib. */
function TundaModal({ r, onClose }: { r: Rujukan; onClose: () => void }) {
  const ubah = useStatusRujukan();
  const [alasan, setAlasan] = useState("");
  const [stabilisasi, setStabilisasi] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (alasan.trim().length < 3) e.alasan = "Alasan wajib diisi (min. 3 karakter)";
    if (stabilisasi.trim().length < 3) e.stabilisasi = "Instruksi stabilisasi wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await ubah.mutateAsync({ id: r.id, status: "DITUNDA", alasan: alasan.trim(), stabilisasi: stabilisasi.trim() });
      toast.success("Rujukan ditunda");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Tunda rujukan ${r.no_rujukan}`}
      description="Pasien belum dapat diterima — catat alasan dan instruksi stabilisasi untuk faskes perujuk."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button loading={ubah.isPending} onClick={simpan}>Tunda</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Alasan" required error={err.alasan}>
          <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => setAlasan(e.target.value)} />
        </Field>
        <Field label="Instruksi / kondisi stabilisasi" required error={err.stabilisasi}>
          <Textarea rows={3} maxLength={2000} value={stabilisasi} onChange={(e) => setStabilisasi(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/** Tanggal (YYYY-MM-DD) n hari yang lalu — untuk nilai awal filter periode. */
const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));

export function RujukanPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const today = toInputDate();
  const monthAgo = hariLalu(30);
  const [s, set] = useUrlState({ arah: "", status: "", q: "", dari: monthAgo, sampai: today, page: "1" });
  const { data, isLoading, error, refetch } = useRujukanList({ arah: s.arah || undefined, status: s.status || undefined, q: s.q || undefined, dari: s.dari, sampai: s.sampai, page: Number(s.page) });
  const ubahStatus = useStatusRujukan();
  const bpjs = useBpjsRujukan();
  const [form, setForm] = useState<{ open: boolean; row: Rujukan | null }>({ open: false, row: null });
  const [satusehat, setSatusehat] = useState<number | null>(null);
  const [tunda, setTunda] = useState<Rujukan | null>(null);

  const gantiStatus = async (r: Rujukan, status: StatusRujukan) => {
    if (status === "DITUNDA") return setTunda(r);
    const perluAlasan = status === "DITOLAK" || status === "BATAL";
    const res = await confirm({
      title: `Ubah status ${r.no_rujukan} menjadi "${STATUS_RUJUKAN[status].label}"?`,
      description: perluAlasan && r.no_rujukan_bpjs ? `Rujukan bernomor BPJS ${r.no_rujukan_bpjs} — hapus juga nomor BPJS-nya (menu aksi → Hapus nomor BPJS) bila belum dipakai di faskes tujuan.` : undefined,
      tone: perluAlasan ? "danger" : "primary",
      reason: perluAlasan,
      reasonLabel: "Alasan",
    });
    if (!res) return;
    try {
      await ubahStatus.mutateAsync({ id: r.id, status, alasan: typeof res === "object" ? res.reason : undefined });
      toast.success(`Status: ${STATUS_RUJUKAN[status].label}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  /** Nomor rujukan keluar BPJS (VClaim) — terbit / perbarui / hapus. */
  const aksiBpjs = async (r: Rujukan, aksi: "terbit" | "ubah" | "hapus") => {
    if (aksi === "hapus" && !(await confirm({ title: `Hapus nomor rujukan BPJS ${r.no_rujukan_bpjs}?`, description: "Hanya bisa bila rujukan belum dipakai menerbitkan SEP di faskes tujuan.", tone: "danger" }))) return;
    try {
      if (aksi === "terbit") {
        const b = await bpjs.terbit.mutateAsync({ id: r.id });
        toast.success(`Nomor rujukan BPJS: ${b.no_rujukan_bpjs}`);
      } else if (aksi === "ubah") {
        await bpjs.ubah.mutateAsync({ id: r.id });
        toast.success("Rujukan BPJS diperbarui sesuai data terbaru");
      } else {
        await bpjs.hapus.mutateAsync(r.id);
        toast.success("Nomor rujukan BPJS dihapus");
      }
    } catch (e) {
      toastGagal(e);
    }
  };

  const itemCls = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2";
  const columns: Column<Rujukan>[] = [
    { key: "no", header: "No. rujukan", cell: (r) => (<div><p className="font-semibold">{r.no_rujukan}</p><p className="text-xs text-muted">{tanggalJam(r.tanggal_rujukan)}</p></div>) },
    { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.no_registrasi ? ` · ${r.no_registrasi}` : ""}</p></div>) },
    {
      key: "arah",
      header: "Arah",
      cell: (r) => (
        <div className="flex flex-col gap-1">
          <Badge tone={r.arah === "KELUAR" ? "primary" : "info"}>{r.arah === "KELUAR" ? "Keluar" : "Masuk"}</Badge>
          {r.jenis === "RUJUK_BALIK" && <Badge tone="accent">Rujuk balik</Badge>}
          {Boolean(r.gawat_darurat) && <Badge tone="danger">Gawat darurat</Badge>}
        </div>
      ),
    },
    {
      key: "faskes",
      header: "Faskes",
      cell: (r) => (
        <div>
          <p>{r.faskes_nama}</p>
          <p className="text-xs text-muted">{r.faskes_tipe}{r.poli_tujuan ? ` · ${r.poli_tujuan}` : ""}</p>
          {r.tipe_bpjs && <p className="text-xs text-muted">{TIPE_BPJS_LABEL[r.tipe_bpjs]}</p>}
          {r.no_rujukan_bpjs && <p className="text-xs font-semibold">BPJS {r.no_rujukan_bpjs}</p>}
        </div>
      ),
    },
    { key: "alasan", header: "Alasan", hideOnMobile: true, cell: (r) => (<div className="text-sm"><p>{ALASAN_LABEL[r.alasan]}</p>{r.kompetensi_kelompok && <p className="text-xs text-muted">{r.kompetensi_kelompok}</p>}</div>) },
    { key: "diagnosa", header: "Diagnosis", hideOnMobile: true, cell: (r) => <span className="text-sm">{r.diagnosa_kode ? `${r.diagnosa_kode} ${r.diagnosa_nama ?? ""}` : (r.diagnosa_teks ?? "-")}</span> },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <div className="flex flex-col gap-1">
          <Badge tone={STATUS_RUJUKAN[r.status].tone} dot>{STATUS_RUJUKAN[r.status].label}</Badge>
          {r.satusehat_id && <Badge tone="success">SATUSEHAT</Badge>}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <Dropdown.Root>
          <Dropdown.Trigger className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-2" aria-label="Aksi">
            <MoreHorizontal className="size-4" />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-xl border border-border bg-surface p-1 shadow-pop">
              <Dropdown.Item className={itemCls} onSelect={() => window.open(`/cetak/rujukan/${r.id}`, "_blank")}>
                <Printer className="size-4" /> Cetak surat rujukan
              </Dropdown.Item>
              {r.arah === "KELUAR" && (
                <Dropdown.Item className={itemCls} onSelect={() => window.open(`/cetak/rujukan/${r.id}/transfer`, "_blank")}>
                  <FileText className="size-4" /> Cetak lembar transfer & persetujuan
                </Dropdown.Item>
              )}
              {r.arah === "KELUAR" && r.tipe_bpjs && can("bpjs.rujukan") && !r.no_rujukan_bpjs && !["SELESAI", "BATAL", "DITOLAK"].includes(r.status) && (
                <Dropdown.Item className={itemCls} onSelect={() => aksiBpjs(r, "terbit")}>
                  <BadgeCheck className="size-4" /> Terbitkan nomor rujukan BPJS
                </Dropdown.Item>
              )}
              {r.no_rujukan_bpjs && can("bpjs.rujukan") && (
                <>
                  {!["SELESAI", "BATAL", "DITOLAK"].includes(r.status) && (
                    <Dropdown.Item className={itemCls} onSelect={() => aksiBpjs(r, "ubah")}>
                      <RefreshCw className="size-4" /> Perbarui rujukan di BPJS
                    </Dropdown.Item>
                  )}
                  <Dropdown.Item className={itemCls} onSelect={() => aksiBpjs(r, "hapus")}>
                    <Trash2 className="size-4" /> Hapus nomor BPJS
                  </Dropdown.Item>
                </>
              )}
              {r.arah === "KELUAR" && can("rujukan.lihat", "rujukan.kelola") && (
                <Dropdown.Item className={itemCls} onSelect={() => setSatusehat(r.id)}>
                  <CloudUpload className="size-4" /> SATUSEHAT Rujukan
                </Dropdown.Item>
              )}
              {can("rujukan.kelola") && !["SELESAI", "BATAL", "DITOLAK"].includes(r.status) && (
                <Dropdown.Item className={itemCls} onSelect={() => setForm({ open: true, row: r })}>
                  <Pencil className="size-4" /> Ubah
                </Dropdown.Item>
              )}
              {can("rujukan.kelola") &&
                STATUS_NEXT[r.status].filter((st) => st !== "DITUNDA" || r.arah === "MASUK").map((st) => (
                  <Dropdown.Item key={st} className={itemCls} onSelect={() => gantiStatus(r, st)}>
                    Tandai {STATUS_RUJUKAN[st].label.toLowerCase()}
                  </Dropdown.Item>
                ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Rujukan"
        description="Rujukan keluar, masuk, dan rujuk balik — berbasis kompetensi layanan (Permenkes 16/2024)."
        actions={
          <>
            {can("satusehat_interop.rujukan_masuk", "rujukan.lihat") && (
              <Link href="/rujukan/masuk">
                <Button variant="outline" icon={<Inbox />}>
                  Rujukan masuk SATUSEHAT
                </Button>
              </Link>
            )}
            <Link href="/rujukan/kompetensi">
              <Button variant="outline" icon={<Award />}>
                Kompetensi RS
              </Button>
            </Link>
            {can("rujukan.kelola") && (
              <Button icon={<Plus />} onClick={() => setForm({ open: true, row: null })}>
                Rujukan Baru
              </Button>
            )}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. rujukan, pasien, faskes" />
          <Select value={s.arah} onChange={(e) => set({ arah: e.target.value, page: "1" })} className="w-40" options={[{ value: "", label: "Semua arah" }, { value: "KELUAR", label: "Keluar" }, { value: "MASUK", label: "Masuk" }]} />
          <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-40">
            <option value="">Semua status</option>
            {Object.entries(STATUS_RUJUKAN).map(([k, x]) => (
              <option key={k} value={k}>
                {x.label}
              </option>
            ))}
          </Select>
          <Input type="date" value={s.dari} max={s.sampai} onChange={(e) => set({ dari: e.target.value, page: "1" })} className="w-40" aria-label="Dari tanggal" />
          <Input type="date" value={s.sampai} min={s.dari} onChange={(e) => set({ sampai: e.target.value, page: "1" })} className="w-40" aria-label="Sampai tanggal" />
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          empty={<EmptyState title="Belum ada rujukan" description="Rujukan pada periode ini akan tampil di sini." />}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      <RujukanForm open={form.open} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} rujukan={form.row} />
      {satusehat && <SatusehatRujukanDrawer id={satusehat} onClose={() => setSatusehat(null)} />}
      {tunda && <TundaModal r={tunda} onClose={() => setTunda(null)} />}
    </>
  );
}
