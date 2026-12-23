"use client";

/**
 * INVOICE PENJAMIN (tagihan kolektif) — kumpulkan bagian ditanggung dari tagihan
 * yang sudah final/lunas dalam satu periode → kirim → catat pembayaran.
 */
import { useState } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Banknote, FileStack, Link2, Plus, Printer, Send } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, ApiError, errorMessage, newIdempotencyKey } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer, Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { PENJAMIN_KONTRAK, useInvoice, useInvoiceList, useKontrakMutation, type Invoice, type PenerimaanTerkait } from "./api";

export const STATUS_INVOICE: Record<Invoice["status"], { label: string; tone: Tone }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  DIKIRIM: { label: "Dikirim", tone: "info" },
  SEBAGIAN: { label: "Dibayar sebagian", tone: "warning" },
  DIBAYAR: { label: "Lunas", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};

const cetak = (id: number) => window.open(`/cetak/invoice-penjamin/${id}`, "_blank", "noopener");

export function InvoicePage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ q: "", status: "", page: "1", id: "" });
  const [baru, setBaru] = useState(false);
  const { data, isLoading, error, refetch } = useInvoiceList({ q: s.q || undefined, status: s.status || undefined, page: Number(s.page) });

  return (
    <>
      <PageHeader
        title="Invoice Penjamin"
        description="Tagihan kolektif ke asuransi & perusahaan untuk bagian yang ditanggung penjamin."
        actions={can("penjamin.invoice") && <Button icon={<Plus />} onClick={() => setBaru(true)}>Buat Invoice</Button>}
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Cari no. invoice atau penjamin" />
          <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-48" placeholder="Semua status" options={Object.entries(STATUS_INVOICE).map(([value, v]) => ({ value, label: v.label }))} />
        </div>
        <DataTable
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => set({ id: String(r.id) })}
          empty={<EmptyState icon={<FileStack />} title="Belum ada invoice" />}
          columns={[
            { key: "no", header: "No. invoice", className: "tabular font-semibold", cell: (r) => r.no_invoice },
            { key: "pj", header: "Penjamin", cell: (r) => (<div><p>{r.penjamin_nama}</p>{r.no_kontrak && <p className="text-xs text-muted">{r.no_kontrak}</p>}</div>) },
            { key: "periode", header: "Periode", hideOnMobile: true, cell: (r) => `${tanggalSingkat(r.periode_dari)} – ${tanggalSingkat(r.periode_sampai)}` },
            { key: "n", header: "Tagihan", align: "right", hideOnMobile: true, cell: (r) => r.jumlah_tagihan ?? "-" },
            { key: "total", header: "Total", align: "right", className: "tabular", cell: (r) => rupiah(r.total) },
            { key: "sisa", header: "Sisa", align: "right", className: "tabular", cell: (r) => (r.status === "BATAL" ? "-" : rupiah(r.total - r.dibayar - Number(r.penyelesaian ?? 0))) },
            { key: "tempo", header: "Jatuh tempo", hideOnMobile: true, cell: (r) => (r.jatuh_tempo ? <span className={r.status !== "DIBAYAR" && r.jatuh_tempo.slice(0, 10) < toInputDate() ? "font-semibold text-danger" : undefined}>{tanggalSingkat(r.jatuh_tempo)}</span> : "-") },
            { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_INVOICE[r.status].tone}>{STATUS_INVOICE[r.status].label}</Badge> },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      <BuatInvoice open={baru} onOpenChange={setBaru} onCreated={(id) => set({ id: String(id) })} />
      <InvoiceDrawer id={s.id ? Number(s.id) : null} onClose={() => set({ id: "" })} />
    </>
  );
}

type Kandidat = { tagihan_id: number; no_tagihan: string; ditanggung: number; status: string; difinalkan_at: string; no_registrasi: string; no_rm: string; pasien_nama: string };

function BuatInvoice({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: number) => void }) {
  const awalBulan = new Date();
  awalBulan.setDate(1);
  const [f, setF] = useState({ penjamin_id: null as number | null, dari: toInputDate(awalBulan), sampai: toInputDate(), catatan: "" });
  const mut = useKontrakMutation();
  const { data: kandidat, isFetching } = useQuery({
    queryKey: ["kontrak", "invoice", "kandidat", f],
    queryFn: ({ signal }) => api.get<Kandidat[]>("/kontrak/invoice/kandidat", { penjamin_id: f.penjamin_id!, dari: f.dari, sampai: f.sampai }, signal),
    enabled: open && Boolean(f.penjamin_id) && f.dari <= f.sampai,
  });
  const total = (kandidat ?? []).reduce((a, k) => a + Number(k.ditanggung), 0);

  const submit = async () => {
    try {
      const r = (await mut.mutateAsync({ method: "post", path: "/kontrak/invoice", body: { penjamin_id: f.penjamin_id, dari: f.dari, sampai: f.sampai, catatan: f.catatan || null } })) as { id: number };
      toast.success("Invoice dibuat");
      onOpenChange(false);
      onCreated(r.id);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Buat invoice penjamin"
      description="Tagihan final/lunas dengan bagian ditanggung > 0 dalam periode, yang belum masuk invoice lain."
      onSubmit={submit}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={mut.isPending} disabled={!kandidat?.length}>Buat Invoice ({kandidat?.length ?? 0} tagihan)</Button></>}
    >
      <FormGrid cols={3}>
        <Field label="Penjamin" required className="sm:col-span-3">
          <Combobox endpoint="/master/penjamin/options" params={PENJAMIN_KONTRAK} value={f.penjamin_id} onChange={(v) => setF({ ...f, penjamin_id: v as number | null })} placeholder="Pilih asuransi / perusahaan" />
        </Field>
        <Field label="Dari"><Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} /></Field>
        <Field label="Sampai"><Input type="date" value={f.sampai} min={f.dari} onChange={(e) => setF({ ...f, sampai: e.target.value })} /></Field>
        <Field label="Catatan"><Input value={f.catatan} maxLength={255} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
      </FormGrid>
      <div className="mt-5">
        {!f.penjamin_id ? (
          <p className="text-sm text-subtle">Pilih penjamin untuk melihat tagihan yang bisa ditagihkan.</p>
        ) : isFetching ? (
          <Spinner />
        ) : (
          <>
            <p className="mb-2 text-sm">{kandidat?.length ?? 0} tagihan · total <b className="tabular">{rupiah(total)}</b></p>
            <div className="scrollbar-thin max-h-72 overflow-y-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <tbody>
                  {(kandidat ?? []).map((k) => (
                    <tr key={k.tagihan_id} className="border-b border-border last:border-0">
                      <td className="px-3 py-2"><p className="font-semibold">{k.pasien_nama}</p><p className="text-xs text-muted">RM {k.no_rm} · {k.no_registrasi}</p></td>
                      <td className="px-3 py-2 text-xs text-muted">{k.no_tagihan}<br />{tanggalSingkat(k.difinalkan_at)}</td>
                      <td className="tabular px-3 py-2 text-right">{rupiah(k.ditanggung)}</td>
                    </tr>
                  ))}
                  {!kandidat?.length && <tr><td className="px-3 py-6 text-center text-subtle">Tidak ada tagihan pada periode ini.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function InvoiceDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: inv, isLoading } = useInvoice(id);
  const mut = useKontrakMutation();
  const [bayar, setBayar] = useState<{ tanggal: string; jumlah: string; referensi: string; rekening_id: string; key: string; bukanDuplikat: boolean } | null>(null);
  const [errBayar, setErrBayar] = useState<Record<string, string>>({});
  const [duplikat, setDuplikat] = useState<string | null>(null);
  const boleh = can("penjamin.invoice");
  const bisaBayar = Boolean(inv && ["DIKIRIM", "SEBAGIAN"].includes(inv.status));
  // Rekening penerima (wajib) → jurnal otomatis Dr Kas/Bank / Cr Piutang penjamin.
  const rekening = useQuery({
    queryKey: ["kontrak", "invoice", "rekening"],
    queryFn: () => api.get<{ value: number; label: string; jenis: string }[]>("/kontrak/invoice/rekening"),
    enabled: Boolean(bayar),
    staleTime: 5 * 60_000,
  });
  // Penerimaan di Akuntansi → Piutang → Penerimaan yang belum ditautkan ke invoice ini (cegah dobel).
  const terkait = useQuery({
    queryKey: ["kontrak", "invoice", "terkait", id],
    queryFn: () => api.get<PenerimaanTerkait[]>(`/kontrak/invoice/${id}/penerimaan-terkait`),
    enabled: Boolean(id && boleh && bisaBayar),
  });
  const [menautkan, setMenautkan] = useState<number | null>(null);
  const tautkan = async (t: PenerimaanTerkait, bayarId?: number) => {
    if (!inv || menautkan) return;
    setMenautkan(t.jurnal_id);
    try {
      await api.post(`/kontrak/invoice/${inv.id}/tautkan-penerimaan`, { jurnal_id: t.jurnal_id, bayar_id: bayarId ?? null });
      toast.success(`Penerimaan ${t.no_jurnal ?? ""} ditautkan ke invoice`);
      qc.invalidateQueries({ queryKey: ["kontrak"] });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setMenautkan(null);
    }
  };

  const aksi = async (path: string, msg: string) => {
    try {
      await mut.mutateAsync({ method: "post", path });
      toast.success(msg);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const [menyimpan, setMenyimpan] = useState(false);
  const simpanBayar = async () => {
    if (!bayar || !inv || menyimpan) return;
    const jumlah = Math.round(Number(bayar.jumlah));
    const e: Record<string, string> = {};
    if (!bayar.tanggal) e.tanggal = "Tanggal terima wajib diisi";
    else if (bayar.tanggal > toInputDate()) e.tanggal = "Tanggal terima tidak boleh melebihi hari ini";
    if (!(jumlah > 0) || jumlah > inv.sisa) e.jumlah = `Jumlah harus antara 1 dan ${rupiah(inv.sisa)}`;
    if (!bayar.rekening_id) e.rekening_id = "Rekening penerima wajib dipilih";
    setErrBayar(e);
    if (Object.keys(e).length) return;
    setMenyimpan(true);
    try {
      // Kunci idempotensi per "niat bayar" → klik ganda tidak mencatat dua kali.
      await api.post(
        `/kontrak/invoice/${inv.id}/bayar`,
        { tanggal: bayar.tanggal, jumlah, referensi: bayar.referensi || null, rekening_id: Number(bayar.rekening_id), konfirmasi_bukan_duplikat: bayar.bukanDuplikat || undefined },
        { idempotencyKey: bayar.key },
      );
      toast.success("Pembayaran dicatat — jurnal Dr Kas/Bank / Cr Piutang penjamin dibuat otomatis");
      setBayar(null);
      setDuplikat(null);
      qc.invalidateQueries({ queryKey: ["kontrak"] });
      // Jurnal dibuat sesaat setelah commit (event) → muat ulang agar No. jurnal tampil.
      setTimeout(() => qc.invalidateQueries({ queryKey: ["kontrak", "invoice"] }), 2000);
    } catch (x) {
      if (x instanceof ApiError && x.code === "VALIDATION_ERROR" && x.fields) toastGagal(x, { setFields: setErrBayar });
      else if (x instanceof ApiError && ["PENERIMAAN_BELUM_TERTAUT", "MELEBIHI_SISA_PIUTANG"].includes(x.code)) {
        setDuplikat(x.message);
        // Permintaan berikutnya (dengan konfirmasi) adalah niat baru → kunci idempotensi baru.
        setBayar((b) => (b ? { ...b, key: newIdempotencyKey() } : b));
        terkait.refetch();
      } else toast.error(errorMessage(x));
    } finally {
      setMenyimpan(false);
    }
  };

  return (
    <Drawer open={!!id} onOpenChange={(o) => !o && onClose()} title={inv ? `Invoice ${inv.no_invoice}` : "Invoice"} description={inv?.penjamin_nama} width="max-w-3xl">
      {isLoading || !inv ? (
        <Spinner />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_INVOICE[inv.status].tone}>{STATUS_INVOICE[inv.status].label}</Badge>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button size="sm" variant="outline" icon={<Printer />} onClick={() => cetak(inv.id)}>Cetak</Button>
              {boleh && inv.status === "DRAFT" && <Button size="sm" variant="secondary" icon={<Send />} onClick={() => aksi(`/kontrak/invoice/${inv.id}/kirim`, "Invoice ditandai terkirim")}>Tandai Terkirim</Button>}
              {boleh && ["DIKIRIM", "SEBAGIAN"].includes(inv.status) && (
                <Button
                  size="sm"
                  icon={<Banknote />}
                  onClick={() => {
                    setErrBayar({});
                    setDuplikat(null);
                    setBayar({ tanggal: toInputDate(), jumlah: String(inv.sisa), referensi: "", rekening_id: "", key: newIdempotencyKey(), bukanDuplikat: false });
                  }}
                >
                  Catat Pembayaran
                </Button>
              )}
              {boleh && ["DRAFT", "DIKIRIM"].includes(inv.status) && inv.dibayar === 0 && (
                <Button size="sm" variant="danger-ghost" icon={<Ban />} onClick={async () => { if (await confirm({ title: `Batalkan ${inv.no_invoice}?`, description: "Tagihan di dalamnya bisa dimasukkan ke invoice baru.", tone: "danger", confirmText: "Batalkan" })) await aksi(`/kontrak/invoice/${inv.id}/batal`, "Invoice dibatalkan"); }}>Batalkan</Button>
              )}
            </div>
          </div>
          {terkait.data && terkait.data.length > 0 && (
            <Alert tone="warning" title="Penerimaan piutang belum ditautkan">
              <p className="mb-2">
                Tagihan dalam invoice ini sudah menerima pembayaran yang dicatat di Akuntansi → Piutang → Penerimaan. Tautkan agar tidak tercatat dua kali (tidak membuat jurnal baru).
              </p>
              <ul className="space-y-1.5">
                {terkait.data.map((t) => {
                  const cocok = inv.pembayaran.find((p) => p.sumber !== "PENERIMAAN_PIUTANG" && !p.jurnal_id && !p.dibatalkan_at && Math.round(p.jumlah) === Math.round(t.jumlah));
                  return (
                    <li key={t.jurnal_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2 text-fg">
                      <span className="text-sm">
                        {t.no_jurnal ?? `Jurnal #${t.jurnal_id}`} · {tanggalSingkat(t.tanggal)} · <b className="tabular">{rupiah(t.jumlah)}</b>
                        {t.referensi ? <span className="text-muted"> · {t.referensi}</span> : null}
                      </span>
                      {boleh && (
                        <Button size="xs" variant="outline" icon={<Link2 />} loading={menautkan === t.jurnal_id} disabled={menautkan !== null} onClick={() => tautkan(t, cocok?.id)}>
                          {cocok ? `Cocokkan dgn pembayaran ${tanggalSingkat(cocok.tanggal)}` : "Tautkan"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Alert>
          )}
          <div className={`grid gap-3 ${Number(inv.penyelesaian ?? 0) > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
            <StatCard label="Total" value={rupiah(inv.total)} />
            <StatCard label="Dibayar" value={rupiah(inv.dibayar)} />
            {Number(inv.penyelesaian ?? 0) > 0 && <StatCard label="Potongan / dihapus" value={rupiah(Number(inv.penyelesaian))} />}
            <StatCard label="Sisa" value={rupiah(inv.sisa)} />
          </div>
          <DescList
            items={[
              { label: "Periode", value: `${tanggalSingkat(inv.periode_dari)} – ${tanggalSingkat(inv.periode_sampai)}` },
              { label: "Kontrak", value: inv.kontrak_nama ? `${inv.kontrak_nama} (${inv.no_kontrak})` : "-" },
              { label: "Jatuh tempo", value: inv.jatuh_tempo ? tanggalSingkat(inv.jatuh_tempo) : "Ditetapkan saat dikirim" },
              { label: "Jumlah tagihan", value: inv.items.length },
            ]}
          />
          <div>
            <p className="mb-2 text-sm font-bold">Rincian tagihan</p>
            <div className="scrollbar-thin overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="bg-surface-2 text-left text-xs text-muted">
                  <tr><th className="px-3 py-2">Pasien</th><th className="px-3 py-2">No. peserta</th><th className="px-3 py-2">Registrasi</th><th className="px-3 py-2 text-right">Ditagihkan</th></tr>
                </thead>
                <tbody>
                  {inv.items.map((it) => (
                    <tr key={it.id} className="border-t border-border">
                      <td className="px-3 py-2"><p className="font-semibold">{it.pasien_nama}</p><p className="text-xs text-muted">RM {it.no_rm}</p></td>
                      <td className="px-3 py-2 tabular">{it.no_peserta ?? "-"}</td>
                      <td className="px-3 py-2 text-xs">{it.no_registrasi} · {it.jenis}<br /><span className="text-muted">{tanggalSingkat(it.waktu_daftar)}</span></td>
                      <td className="tabular px-3 py-2 text-right">{rupiah(it.nominal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {inv.pembayaran.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-bold">Riwayat pembayaran</p>
              <ul className="divide-y divide-border rounded-xl border border-border text-sm">
                {inv.pembayaran.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                    <span className={p.dibatalkan_at ? "min-w-0 flex-1 text-muted" : "min-w-0 flex-1"}>
                      <span className={p.dibatalkan_at ? "line-through" : undefined}>{tanggalSingkat(p.tanggal)}</span> {p.referensi && <span className="text-muted">· {p.referensi}</span>}
                      {p.dibatalkan_at && <Badge tone="danger" className="ml-2">Dibatalkan</Badge>}
                      <span className="block text-xs text-muted">
                        {p.rekening_nama ?? "Rekening -"}
                        {p.sumber === "PENERIMAAN_PIUTANG" ? " · dari Penerimaan Piutang" : ""}
                        {" · "}
                        {p.dibatalkan_at ? (
                          `Alasan: ${p.alasan_batal ?? "-"}`
                        ) : p.no_jurnal ? (
                          `Jurnal ${p.no_jurnal}`
                        ) : (
                          <span className="text-warning">jurnal diproses / belum terbentuk (lihat Akuntansi → Tutup Buku → Posting gagal)</span>
                        )}
                      </span>
                    </span>
                    <b className={p.dibatalkan_at ? "tabular text-muted line-through" : "tabular"}>{rupiah(p.jumlah)}</b>
                    {boleh && !p.dibatalkan_at && inv.status !== "BATAL" && (
                      <Button
                        size="icon-sm"
                        variant="danger-ghost"
                        aria-label={p.sumber === "PENERIMAAN_PIUTANG" ? "Lepas tautan penerimaan" : "Batalkan pembayaran"}
                        title={p.sumber === "PENERIMAAN_PIUTANG" ? "Lepas tautan penerimaan" : "Batalkan pembayaran"}
                        onClick={async () => {
                          const tautan = p.sumber === "PENERIMAAN_PIUTANG";
                          const r = await confirm({
                            title: tautan ? `Lepas tautan penerimaan ${rupiah(p.jumlah)}?` : `Batalkan pembayaran ${rupiah(p.jumlah)}?`,
                            description: tautan
                              ? "Jurnal penerimaan di Akuntansi → Piutang tetap ada; penerimaan kembali tampil sebagai \"belum ditautkan\" dan sisa invoice bertambah."
                              : "Jurnal Dr Kas/Bank / Cr Piutang dibalik (tanggal hari ini) dan piutang penjamin dibuka kembali. Gunakan untuk pembayaran yang salah catat.",
                            tone: "danger",
                            reason: true,
                            reasonLabel: "Alasan",
                            confirmText: tautan ? "Lepas tautan" : "Batalkan pembayaran",
                          });
                          if (!r || typeof r !== "object") return;
                          try {
                            await api.post(`/kontrak/invoice/${inv.id}/bayar/${p.id}/batal`, { alasan: r.reason });
                            toast.success(tautan ? "Tautan penerimaan dilepas" : "Pembayaran dibatalkan — jurnal dibalik");
                            qc.invalidateQueries({ queryKey: ["kontrak"] });
                          } catch (e) {
                            toast.error(errorMessage(e));
                          }
                        }}
                      >
                        <Ban />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <Modal
        open={!!bayar}
        onOpenChange={(o) => !o && setBayar(null)}
        size="sm"
        title="Catat pembayaran penjamin"
        footer={<><Button variant="ghost" onClick={() => setBayar(null)} disabled={menyimpan}>Batal</Button><Button onClick={simpanBayar} loading={menyimpan} disabled={Boolean(duplikat) && !bayar?.bukanDuplikat}>Simpan</Button></>}
      >
        {bayar && inv && (
          <FormGrid cols={1}>
            <Alert tone="info">Sisa tagihan {rupiah(inv.sisa)}</Alert>
            {duplikat && (
              <Alert tone="warning" title="Kemungkinan penerimaan ganda">
                <p>{duplikat}</p>
                <div className="mt-2">
                  <Checkbox
                    checked={bayar.bukanDuplikat}
                    onChange={(e) => setBayar({ ...bayar, bukanDuplikat: e.target.checked })}
                    label={<span className="text-sm text-fg">Saya sudah memeriksa — pembayaran ini BERBEDA dari penerimaan yang sudah tercatat</span>}
                  />
                </div>
              </Alert>
            )}
            <Field label="Tanggal terima" error={errBayar.tanggal}>
              <Input type="date" value={bayar.tanggal} min={inv.dikirim_at?.slice(0, 10)} max={toInputDate()} invalid={!!errBayar.tanggal} onChange={(e) => setBayar({ ...bayar, tanggal: e.target.value })} />
            </Field>
            {/* Format Indonesia ("1.500.000"): <input type="number"> membaca "500.000,50" sebagai 500,0005 → tercatat Rp500. */}
            <Field label="Jumlah (Rp)" required error={errBayar.jumlah}>
              <UangInput value={bayar.jumlah} invalid={!!errBayar.jumlah} onChange={(n) => setBayar({ ...bayar, jumlah: n === "" ? "" : String(n) })} />
            </Field>
            <Field label="Diterima di rekening" required error={errBayar.rekening_id} hint="Kas/bank tujuan transfer penjamin — dipakai untuk jurnal otomatis.">
              <Select
                value={bayar.rekening_id}
                invalid={!!errBayar.rekening_id}
                placeholder={rekening.isLoading ? "Memuat rekening…" : "— Pilih rekening —"}
                options={(rekening.data ?? []).map((r) => ({ value: String(r.value), label: r.label }))}
                onChange={(e) => {
                  setBayar({ ...bayar, rekening_id: e.target.value });
                  if (errBayar.rekening_id) setErrBayar((x) => ({ ...x, rekening_id: "" }));
                }}
              />
              {rekening.isError && <p className="text-xs text-danger">Gagal memuat rekening: {errorMessage(rekening.error)}</p>}
            </Field>
            <Field label="Referensi transfer"><Input value={bayar.referensi} maxLength={80} onChange={(e) => setBayar({ ...bayar, referensi: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </Drawer>
  );
}
