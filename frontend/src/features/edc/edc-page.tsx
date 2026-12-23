"use client";

/**
 * TERMINAL EDC / ECR KASIR (N3-11). Master terminal (edc.kelola) & log transaksi EDC (kasir).
 * Kontrak protokol ECR yang dapat dikonfigurasi: lihat backend modules/payment-gateway/edc.adapter.js.
 * Terminal / jembatan ECR wajib di jaringan lokal RS; token jembatan disimpan terenkripsi.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CreditCard, Pencil, Plug, Plus, Printer } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam, toInputDate } from "@/lib/format";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { STATUS_EDC, edcKeys, useAksiEdc, useTerminal, useTransaksiEdc, type StatusEdc, type Terminal, type TransaksiEdc } from "./api";

type Form = { kode: string; nama: string; bank: string; protokol: "HTTP_JSON" | "TCP_JSON"; host: string; port: string; path: string; batas_waktu_detik: string; merchant_id: string; terminal_id: string; token: string; hapusToken: boolean; aktif: boolean };
const kosong = (): Form => ({ kode: "", nama: "", bank: "", protokol: "HTTP_JSON", host: "", port: "", path: "/ecr", batas_waktu_detik: "120", merchant_id: "", terminal_id: "", token: "", hapusToken: false, aktif: true });

function FormTerminal({ data, open, onOpenChange }: { data: Terminal | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useMutation({
    mutationFn: (b: Record<string, unknown>) => (data ? api.patch(`/payment-gateway/edc/terminal/${data.id}`, b) : api.post("/payment-gateway/edc/terminal", b)),
    onSuccess: () => qc.invalidateQueries({ queryKey: edcKeys.all }),
  });
  useEffect(() => {
    if (!open) return;
    setErr({});
    setF(data ? { kode: data.kode, nama: data.nama, bank: data.bank ?? "", protokol: data.protokol, host: data.host, port: String(data.port), path: data.path ?? "", batas_waktu_detik: String(data.batas_waktu_detik), merchant_id: data.merchant_id ?? "", terminal_id: data.terminal_id ?? "", token: "", hapusToken: false, aktif: Boolean(data.aktif) } : kosong());
  }, [open, data]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title={data ? `Ubah terminal ${data.kode}` : "Terminal EDC baru"} description="Alamat terminal / jembatan ECR di jaringan lokal RS (alamat publik ditolak)."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!/^[A-Za-z0-9_-]{2,20}$/.test(f.kode)) e.kode = "2–20 huruf/angka";
        if (!f.nama.trim()) e.nama = "Wajib diisi";
        if (!f.host.trim()) e.host = "Wajib diisi";
        if (!(Number(f.port) >= 1 && Number(f.port) <= 65535)) e.port = "1–65535";
        if (!(Number(f.batas_waktu_detik) >= 10 && Number(f.batas_waktu_detik) <= 300)) e.batas_waktu_detik = "10–300 detik";
        setErr(e);
        if (Object.keys(e).length) return;
        const body: Record<string, unknown> = { kode: f.kode.toUpperCase(), nama: f.nama, bank: f.bank || null, protokol: f.protokol, host: f.host.trim(), port: Number(f.port), path: f.protokol === "HTTP_JSON" ? f.path || null : null, batas_waktu_detik: Number(f.batas_waktu_detik), merchant_id: f.merchant_id || null, terminal_id: f.terminal_id || null, aktif: f.aktif };
        if (f.hapusToken) body.token = null;
        else if (f.token) body.token = f.token;
        try { await simpan.mutateAsync(body); toast.success("Terminal disimpan"); onOpenChange(false); } catch (er) { toastGagal(er, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Kode" required error={err.kode}><Input value={f.kode} maxLength={20} onChange={(e) => setF({ ...f, kode: e.target.value })} /></Field>
        <Field label="Nama" required error={err.nama}><Input value={f.nama} maxLength={100} onChange={(e) => setF({ ...f, nama: e.target.value })} placeholder="EDC Kasir RJ 1" /></Field>
        <Field label="Bank"><Input value={f.bank} maxLength={60} onChange={(e) => setF({ ...f, bank: e.target.value })} /></Field>
        <Field label="Protokol"><Select value={f.protokol} onChange={(e) => setF({ ...f, protokol: e.target.value as Form["protokol"] })} options={[{ value: "HTTP_JSON", label: "HTTP JSON (jembatan ECR)" }, { value: "TCP_JSON", label: "TCP JSON per baris" }]} /></Field>
        <Field label="Host / IP" required error={err.host}><Input value={f.host} maxLength={100} onChange={(e) => setF({ ...f, host: e.target.value })} placeholder="192.168.10.50" /></Field>
        <Field label="Port" required error={err.port}><Input type="number" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} /></Field>
        {f.protokol === "HTTP_JSON" && <Field label="Path HTTP" error={err.path}><Input value={f.path} maxLength={120} onChange={(e) => setF({ ...f, path: e.target.value })} /></Field>}
        <Field label="Batas tunggu (detik)" error={err.batas_waktu_detik} hint="Waktu pasien tap/gesek kartu"><Input type="number" value={f.batas_waktu_detik} onChange={(e) => setF({ ...f, batas_waktu_detik: e.target.value })} /></Field>
        <Field label="Merchant ID"><Input value={f.merchant_id} maxLength={40} onChange={(e) => setF({ ...f, merchant_id: e.target.value })} /></Field>
        <Field label="Terminal ID (TID)"><Input value={f.terminal_id} maxLength={40} onChange={(e) => setF({ ...f, terminal_id: e.target.value })} /></Field>
        <Field label="Token jembatan ECR" hint={data?.ada_token ? "Terisi — kosongkan untuk mempertahankan" : "Opsional (header Authorization: Bearer)"}><Input type="password" autoComplete="new-password" value={f.token} maxLength={500} onChange={(e) => setF({ ...f, token: e.target.value })} /></Field>
        {data?.ada_token && <div className="self-end"><Switch checked={f.hapusToken} onChange={(v) => setF({ ...f, hapusToken: v })} label="Hapus token tersimpan" /></div>}
        <div className="sm:col-span-2"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" /></div>
      </FormGrid>
    </Modal>
  );
}

function TerminalCard() {
  const { can } = useAuth();
  const kelola = can("edc.kelola");
  const { data, isLoading, error, refetch } = useTerminal(kelola);
  const [edit, setEdit] = useState<Terminal | null>(null);
  const [open, setOpen] = useState(false);
  const uji = useMutation({ mutationFn: (id: number) => api.post<{ ok: boolean; pesan: string }>(`/payment-gateway/edc/terminal/${id}/uji`) });
  const kolom: Column<Terminal>[] = [
    { key: "kode", header: "Terminal", cell: (t) => <div><p className="font-semibold">{t.kode} — {t.nama}</p><p className="text-xs text-muted">{t.bank ?? "-"}{t.terminal_id ? ` · TID ${t.terminal_id}` : ""}</p></div> },
    { key: "alamat", header: "Alamat", hideOnMobile: true, cell: (t) => <span className="tabular text-sm">{t.protokol === "HTTP_JSON" ? `http://${t.host}:${t.port}${t.path ?? ""}` : `tcp://${t.host}:${t.port}`}</span> },
    { key: "status", header: "", cell: (t) => (t.aktif ? <Badge tone="success">Aktif</Badge> : <Badge tone="neutral">Nonaktif</Badge>) },
    {
      key: "aksi", header: "", align: "right", cell: (t) => kelola ? (
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="outline" icon={<Plug />} loading={uji.isPending && uji.variables === t.id} onClick={async () => {
            try { const r = await uji.mutateAsync(t.id); (r.ok ? toast.success : toast.error)(r.pesan); } catch (e) { toastGagal(e); }
          }}>Uji</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Ubah" onClick={() => { setEdit(t); setOpen(true); }}><Pencil /></Button>
        </div>
      ) : null,
    },
  ];
  return (
    <Card padded={false}>
      <div className="p-4"><CardHeader title="Terminal EDC" description="Dipakai tombol “Kirim ke EDC” di dialog bayar kasir (debit, kredit, QRIS)." actions={kelola && <Button size="sm" icon={<Plus />} onClick={() => { setEdit(null); setOpen(true); }}>Tambah terminal</Button>} /></div>
      <DataTable columns={kolom} rows={data} rowKey={(t) => t.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState icon={<CreditCard />} title="Belum ada terminal EDC" description="Tanpa terminal, kasir tetap mengisi nomor approval secara manual." />} />
      <FormTerminal data={edit} open={open} onOpenChange={setOpen} />
    </Card>
  );
}

export function EdcPage() {
  const { can } = useAuth();
  const [tindak, setTindak] = useState<TransaksiEdc | null>(null);
  const [s, set] = useUrlState({ tanggal: toInputDate(), status: "" });
  const { data, isLoading, error, refetch } = useTransaksiEdc({ tanggal: s.tanggal, status: s.status });
  const perlu = data?.filter((t) => ["TIDAK_PASTI", "PERLU_TINJAU"].includes(t.status)).length ?? 0;
  const kolom: Column<TransaksiEdc>[] = [
    { key: "waktu", header: "Waktu", cell: (t) => <div><p className="tabular">{tanggalJam(t.created_at)}</p><p className="text-xs text-muted">{t.no_ref} · {t.terminal_kode}</p></div> },
    { key: "tagihan", header: "Tagihan", cell: (t) => <div><p className="font-semibold">{t.no_tagihan}</p><p className="text-xs text-muted">{t.metode}{t.kasir_nama ? ` · ${t.kasir_nama}` : ""}</p></div> },
    { key: "jumlah", header: "Jumlah", align: "right", cell: (t) => <span className="tabular font-bold">{rupiah(t.jumlah)}</span> },
    { key: "status", header: "Status", cell: (t) => <div className="max-w-xs"><Badge tone={STATUS_EDC[t.status as StatusEdc].tone} dot>{STATUS_EDC[t.status as StatusEdc].label}</Badge>{t.approval_code && <p className="tabular mt-0.5 text-xs text-muted">Approval {t.approval_code}{t.sumber_approval === "MANUAL" ? " (manual)" : ""}{t.kartu ? ` · ${t.kartu}` : ""}</p>}{t.pesan && t.status !== "DISETUJUI" && <p className="mt-0.5 text-xs text-danger">{t.pesan}</p>}</div> },
    { key: "aksi", header: "", align: "right", cell: (t) => t.pembayaran_id ? <Button size="icon-sm" variant="ghost" aria-label="Cetak kuitansi" onClick={() => window.open(`/cetak/kwitansi/${t.pembayaran_id}`, "_blank", "noopener")}><Printer /></Button> : t.status === "TIDAK_PASTI" && can("kasir.bayar") ? <Button size="xs" variant="outline" onClick={() => setTindak(t)}>Tindak lanjut</Button> : null },
  ];
  return (
    <>
      <PageHeader title="Terminal EDC" description="Integrasi EDC/ECR kasir: nominal dikirim ke terminal, kode approval diterima otomatis & pembayaran tercatat (kuitansi, jurnal)." />
      <div className="space-y-5">
        <TerminalCard />
        {perlu > 0 && <Alert tone="warning" title={`${perlu} transaksi EDC perlu ditindaklanjuti`}>Transaksi “tidak pasti”: cek struk terminal lalu konfirmasi kode approval atau batalkan. “Perlu ditinjau” = disetujui terminal tetapi gagal dicatat — lakukan VOID di terminal.</Alert>}
        <Card padded={false}>
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
            <Input type="date" aria-label="Tanggal" className="w-40" value={s.tanggal} onChange={(e) => set({ tanggal: e.target.value })} />
            <Select aria-label="Status" className="w-56" value={s.status} onChange={(e) => set({ status: e.target.value })} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS_EDC).map(([value, v]) => ({ value, label: v.label }))]} />
          </div>
          <DataTable columns={kolom} rows={data} rowKey={(t) => t.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState icon={<CreditCard />} title="Belum ada transaksi EDC" />} />
        </Card>
      </div>
      <TindakLanjut trx={tindak} onClose={() => setTindak(null)} />
    </>
  );
}

function TindakLanjut({ trx, onClose }: { trx: TransaksiEdc | null; onClose: () => void }) {
  const aksi = useAksiEdc();
  const [approval, setApproval] = useState("");
  useEffect(() => setApproval(""), [trx]);
  return (
    <Modal open={Boolean(trx)} onOpenChange={(o) => !o && onClose()} title={`Tindak lanjut ${trx?.no_ref ?? ""}`} description={trx ? `${trx.no_tagihan} · ${rupiah(trx.jumlah)} · ${trx.metode}` : undefined}
      footer={<><Button variant="danger-ghost" loading={aksi.isPending} onClick={async () => {
        try { await aksi.mutateAsync({ path: `/payment-gateway/edc/transaksi/${trx!.id}/batal`, body: { alasan: "Tidak ada transaksi di terminal (dicek kasir)" } }); toast.info("Transaksi EDC dibatalkan"); onClose(); } catch (e) { toastGagal(e); }
      }}>Tidak ada transaksi</Button><Button disabled={approval.length < 2} loading={aksi.isPending} onClick={async () => {
        try { const r = await aksi.mutateAsync({ path: `/payment-gateway/edc/transaksi/${trx!.id}/konfirmasi`, body: { approval_code: approval } }); toast[r.status === "DISETUJUI" ? "success" : "error"](`Status: ${STATUS_EDC[r.status].label}`); onClose(); } catch (e) { toastGagal(e); }
      }}>Konfirmasi approval</Button></>}>
      <Alert tone="warning" className="mb-3">{trx?.pesan}</Alert>
      <Field label="Kode approval dari struk EDC"><Input value={approval} autoComplete="off" onChange={(e) => setApproval(e.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 12))} /></Field>
    </Modal>
  );
}
