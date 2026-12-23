"use client";

/**
 * SHIFT KASIR — buka shift (modal awal) → transaksi tercatat ke shift → tutup (hitung fisik per pecahan,
 * selisih dijurnal) → setor ke bank (bukti TRF). Supervisor (kasir.shift_kelola) melihat semua shift,
 * membuka kembali shift yang salah hitung (belum disetor), dan dapat menyetorkan shift kasir lain.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Banknote, Eye, Lock, Printer, RotateCcw, Unlock } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, rupiah, tanggalJam, tanggalSingkat, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/cn";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal, Drawer } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Alert, Spinner } from "@/components/ui/feedback";
import { UangInput } from "@/components/ui/standar-input";
import { METODE_LABEL, type MetodeBayar } from "./api";
import { JENIS_TRX_SHIFT, PECAHAN, STATUS_SHIFT, useShiftAksi, useShiftDetail, useShiftList, useShiftSaya, type Shift, type ShiftDetail } from "./shift-api";

const openPrint = (path: string) => window.open(path, "_blank", "noopener");
const labelMetode = (m: string | null) => (m ? (METODE_LABEL[m as MetodeBayar] ?? m) : "-");

function Selisih({ v }: { v: number | null }) {
  if (v == null) return <span className="text-muted">-</span>;
  if (v === 0) return <span className="font-semibold text-success">Pas</span>;
  return <span className={cn("font-semibold tabular", v < 0 ? "text-danger" : "text-warning")}>{v < 0 ? `Kurang ${rupiah(-v)}` : `Lebih ${rupiah(v)}`}</span>;
}

// ---------------------------------------------------------------------------
// Buka shift
// ---------------------------------------------------------------------------
function BukaShift({ wajib }: { wajib: boolean }) {
  const [modal, setModal] = useState<number | "">(0);
  const [loket, setLoket] = useState("");
  const aksi = useShiftAksi();
  return (
    <Card>
      <CardHeader title="Anda belum membuka shift" description="Hitung uang kembalian di laci sebagai modal awal, lalu buka shift. Semua pembayaran, deposit, dan pengembalian dana yang Anda terima akan tercatat di shift ini." icon={<Unlock />} />
      {wajib && <Alert tone="warning" className="mb-4">Rumah sakit mewajibkan shift: pembayaran dan pengembalian <b>tunai</b> ditolak sampai shift dibuka.</Alert>}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const r = await aksi.mutateAsync({ path: "/buka", body: { modal_awal: modal === "" ? 0 : modal, loket: loket || undefined } });
            toast.success(`Shift ${r.no_shift} dibuka`);
          } catch (err) {
            toastGagal(err);
          }
        }}
      >
        <Field label="Modal awal (uang kembalian)" className="w-56">
          <UangInput value={modal} onChange={setModal} />
        </Field>
        <Field label="Loket" className="w-56">
          <Input value={loket} onChange={(e) => setLoket(e.target.value)} placeholder="mis. Kasir RJ 1" maxLength={60} />
        </Field>
        <Button type="submit" icon={<Unlock />} loading={aksi.isPending}>
          Buka shift
        </Button>
      </form>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Ringkasan kas shift
// ---------------------------------------------------------------------------
function RingkasanKas({ s }: { s: ShiftDetail }) {
  const r = s.ringkasan_live;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Modal awal" value={rupiah(r.tunai.modal)} />
        <StatCard label="Tunai masuk" value={rupiah(r.tunai.masuk)} tone="success" hint={`${r.jumlah_transaksi} transaksi`} />
        <StatCard label="Tunai keluar" value={rupiah(r.tunai.keluar)} tone="warning" hint={r.jumlah_batal ? `${r.jumlah_batal} pembatalan` : "Pembatalan, refund, penggantian obat"} />
        <StatCard label="Kas sistem (seharusnya di laci)" value={rupiah(r.tunai.sistem)} tone="primary" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card padded={false}>
          <p className="border-b border-border px-4 py-3 text-sm font-semibold">Rincian uang tunai</p>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border">
              <tr>
                <td className="px-4 py-2">Modal awal</td>
                <td className="px-4 py-2 text-right tabular">{rupiah(r.tunai.modal)}</td>
              </tr>
              {r.tunai.rincian.map((x) => (
                <tr key={x.kode} className={x.jumlah ? "" : "text-muted"}>
                  <td className="px-4 py-2">
                    {x.label} {x.n ? <span className="text-xs text-muted">({x.n})</span> : null}
                  </td>
                  <td className={cn("px-4 py-2 text-right tabular", x.arah < 0 && x.jumlah ? "text-danger" : "")}>
                    {x.arah < 0 && x.jumlah ? "− " : ""}
                    {rupiah(x.jumlah)}
                  </td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className="px-4 py-2">Kas sistem</td>
                <td className="px-4 py-2 text-right tabular">{rupiah(r.tunai.sistem)}</td>
              </tr>
            </tbody>
          </table>
        </Card>
        <Card padded={false}>
          <p className="border-b border-border px-4 py-3 text-sm font-semibold">Non-tunai (cocokkan dengan settlement EDC / QRIS / mutasi bank)</p>
          {r.per_metode.length === 0 && r.pakai_deposit.n === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted">Belum ada transaksi non-tunai.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody className="divide-y divide-border">
                {r.per_metode.map((m) => (
                  <tr key={m.metode}>
                    <td className="px-4 py-2">
                      {labelMetode(m.metode)} <span className="text-xs text-muted">({m.n})</span>
                    </td>
                    <td className="px-4 py-2 text-right tabular">{rupiah(m.jumlah)}</td>
                  </tr>
                ))}
                {r.pakai_deposit.n > 0 && (
                  <tr className="text-muted">
                    <td className="px-4 py-2">Dibayar dari deposit ({r.pakai_deposit.n}) — bukan uang masuk</td>
                    <td className="px-4 py-2 text-right tabular">{rupiah(r.pakai_deposit.jumlah)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tutup shift — hitung fisik per pecahan
// ---------------------------------------------------------------------------
function TutupShift({ s, open, onOpenChange }: { s: ShiftDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [mode, setMode] = useState<"pecahan" | "total">("pecahan");
  const [lembar, setLembar] = useState<Record<string, number | "">>({});
  const [total, setTotal] = useState<number | "">("");
  const [catatan, setCatatan] = useState("");
  const aksi = useShiftAksi();
  const fisik = mode === "pecahan" ? PECAHAN.reduce((a, p) => a + p * Number(lembar[p] || 0), 0) : total === "" ? null : total;
  const sistem = s.ringkasan_live.tunai.sistem;
  const selisih = fisik == null ? null : Math.round((fisik - sistem) * 100) / 100;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`Tutup shift ${s.no_shift}`}
      description="Hitung semua uang tunai di laci (termasuk modal awal). Selisih dengan kas sistem dicatat dan dijurnal otomatis."
      onSubmit={async () => {
        if (fisik == null) return toast.error("Isi hasil hitung uang fisik");
        if (selisih !== 0 && catatan.trim().length < 3) return toast.error("Ada selisih kas — isi catatan penjelasan");
        try {
          const pecahan = mode === "pecahan" ? Object.fromEntries(Object.entries(lembar).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)])) : undefined;
          await aksi.mutateAsync({ path: `/${s.id}/tutup`, body: { fisik_tunai: fisik, pecahan, catatan: catatan.trim() || undefined } });
          toast.success("Shift ditutup");
          onOpenChange(false);
          openPrint(`/cetak/shift-kasir/${s.id}`);
        } catch (e) {
          toastGagal(e);
        }
      }}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<Lock />} loading={aksi.isPending}>
            Tutup shift & cetak laporan
          </Button>
        </>
      }
    >
      <div className="mb-4 flex gap-2">
        {(
          [
            ["pecahan", "Hitung per pecahan"],
            ["total", "Isi total saja"],
          ] as const
        ).map(([m, l]) => (
          <button key={m} type="button" onClick={() => setMode(m)} className={cn("flex-1 rounded-lg border px-3 py-2 text-sm font-semibold", mode === m ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong")}>
            {l}
          </button>
        ))}
      </div>
      {mode === "pecahan" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {PECAHAN.map((p) => (
            <div key={p} className="flex items-center gap-2">
              <span className="w-24 text-right text-sm tabular font-semibold">{rupiah(p)}</span>
              <span className="text-muted">×</span>
              <Input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                className="w-24 text-right"
                aria-label={`Jumlah lembar/keping ${p}`}
                value={lembar[p] ?? ""}
                onChange={(e) => setLembar({ ...lembar, [p]: e.target.value === "" ? "" : Math.max(0, Math.floor(Number(e.target.value))) })}
              />
              <span className="flex-1 text-right text-sm tabular text-muted">{rupiah(p * Number(lembar[p] || 0))}</span>
            </div>
          ))}
        </div>
      ) : (
        <Field label="Total uang fisik di laci">
          <UangInput value={total} onChange={setTotal} />
        </Field>
      )}
      <div className="mt-4 grid gap-3 rounded-xl bg-surface-2 p-4 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted">Uang fisik</p>
          <p className="text-lg font-bold tabular">{fisik == null ? "-" : rupiah(fisik)}</p>
        </div>
        <div>
          <p className="text-xs text-muted">Kas sistem</p>
          <p className="text-lg font-bold tabular">{rupiah(sistem)}</p>
        </div>
        <div>
          <p className="text-xs text-muted">Selisih</p>
          <p className="text-lg">
            <Selisih v={selisih} />
          </p>
        </div>
      </div>
      {selisih !== null && selisih !== 0 && (
        <Field label="Catatan selisih" required className="mt-4" hint={selisih < 0 ? "Selisih kurang dijurnal ke beban selisih kas (bisa dipetakan ke piutang karyawan)." : "Selisih lebih dijurnal ke pendapatan selisih kas."}>
          <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={255} />
        </Field>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Setor ke bank
// ---------------------------------------------------------------------------
type RekeningSetor = { value: number; label: string; jenis: "KAS" | "BANK" };

function SetorShift({ s, open, onOpenChange }: { s: Shift | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const rekening = useQuery({ queryKey: ["billing", "shift", "rekening-setor"], queryFn: () => api.get<RekeningSetor[]>("/billing/shift/rekening-setor"), enabled: open });
  // Komponen dipasang ulang (key) setiap dibuka → isian awal selalu dari shift yang dipilih.
  const [f, setF] = useState(() => ({ rekening_tujuan_id: null as number | null, jumlah: (s ? Math.max(0, (s.fisik_tunai ?? 0) - s.modal_awal) : "") as number | "", tanggal: toInputDate(), referensi: "", catatan: "" }));
  const aksi = useShiftAksi();
  // Bawaan: rekening BANK pertama sampai pengguna memilih.
  const tujuan = f.rekening_tujuan_id ?? rekening.data?.find((r) => r.jenis === "BANK")?.value ?? null;
  if (!s) return null;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`Setor kas shift ${s.no_shift}`}
      description={`Uang fisik ${rupiah(s.fisik_tunai)} · modal awal ${rupiah(s.modal_awal)}. Biasanya yang disetor = fisik − modal awal (modal tetap di laci/brankas).`}
      onSubmit={async () => {
        if (!tujuan) return toast.error("Pilih rekening tujuan");
        if (f.jumlah === "" || !(f.jumlah > 0)) return toast.error("Jumlah setoran harus lebih dari 0");
        try {
          const r = await aksi.mutateAsync({ path: `/${s.id}/setor`, body: { ...f, rekening_tujuan_id: tujuan, referensi: f.referensi || undefined, catatan: f.catatan || undefined } });
          toast.success(`Setoran dicatat (${r.setoran_no_bukti})`);
          onOpenChange(false);
          if (r.setoran_kas_id) openPrint(`/cetak/bukti-kas/${r.setoran_kas_id}`);
        } catch (e) {
          toastGagal(e);
        }
      }}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<Banknote />} loading={aksi.isPending}>
            Setor & cetak bukti
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Rekening tujuan" required className="sm:col-span-2">
          <Select value={tujuan ?? ""} onChange={(e) => setF({ ...f, rekening_tujuan_id: e.target.value ? Number(e.target.value) : null })} placeholder="Pilih rekening" options={(rekening.data ?? []).map((r) => ({ value: r.value, label: `${r.label} · ${r.jenis}` }))} />
        </Field>
        <Field label="Jumlah disetor" required>
          <UangInput value={f.jumlah} onChange={(v) => setF({ ...f, jumlah: v })} />
        </Field>
        <Field label="Tanggal setor">
          <Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />
        </Field>
        <Field label="No. slip / referensi">
          <Input value={f.referensi} onChange={(e) => setF({ ...f, referensi: e.target.value })} maxLength={60} />
        </Field>
        <Field label="Catatan">
          <Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={150} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Detail shift (drawer)
// ---------------------------------------------------------------------------
function DetailShift({ id, onClose, onSetor }: { id: number | null; onClose: () => void; onSetor: (s: Shift) => void }) {
  const { can, user } = useAuth();
  const { data: s, isLoading, error } = useShiftDetail(id);
  const aksi = useShiftAksi();
  const [alasan, setAlasan] = useState("");
  const [bukaKembali, setBukaKembali] = useState(false);
  const milikSaya = s && user && Number(user.id) === s.kasir_id;
  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => !o && onClose()}
      title={s ? `Shift ${s.no_shift}` : "Shift"}
      description={s ? `${s.kasir_nama}${s.loket ? ` · ${s.loket}` : ""} · ${tanggalJam(s.dibuka_at)}${s.ditutup_at ? ` – ${tanggalJam(s.ditutup_at)}` : ""}` : undefined}
      width="max-w-4xl"
    >
      {isLoading ? (
        <Spinner />
      ) : error || !s ? (
        <Alert tone="danger">{errorMessage(error)}</Alert>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_SHIFT[s.status].tone}>{STATUS_SHIFT[s.status].label}</Badge>
            {s.status !== "BUKA" && (
              <span className="text-sm">
                Fisik {rupiah(s.fisik_tunai)} · <Selisih v={s.selisih} />
                {s.jurnal_selisih_no && <span className="text-muted"> · jurnal {s.jurnal_selisih_no}</span>}
              </span>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              <Button variant="outline" size="sm" icon={<Printer />} onClick={() => openPrint(`/cetak/shift-kasir/${s.id}`)}>
                Laporan shift
              </Button>
              {s.setoran_kas_id && (
                <Button variant="outline" size="sm" icon={<Printer />} onClick={() => openPrint(`/cetak/bukti-kas/${s.setoran_kas_id}`)}>
                  Bukti setoran
                </Button>
              )}
              {s.status === "TUTUP" && (milikSaya || can("kasir.shift_kelola") || can("kasbank.kelola")) && (
                <Button size="sm" icon={<Banknote />} onClick={() => onSetor(s)}>
                  Setor
                </Button>
              )}
              {s.status === "TUTUP" && can("kasir.shift_kelola") && (
                <Button variant="outline" size="sm" icon={<RotateCcw />} onClick={() => setBukaKembali(true)}>
                  Buka kembali
                </Button>
              )}
            </div>
          </div>
          {s.catatan_tutup && <Alert tone="info">Catatan: {s.catatan_tutup}</Alert>}
          {s.status === "DISETOR" && (
            <Alert tone="success">
              Disetor {rupiah(s.setoran_jumlah)} ke {s.setoran_rekening} · {s.setoran_no_bukti} · {tanggalSingkat(s.setoran_tanggal)}
              {s.setoran_referensi ? ` · ref ${s.setoran_referensi}` : ""} oleh {s.disetor_nama}
            </Alert>
          )}
          <RingkasanKas s={s} />
          <Card padded={false}>
            <DataTable
              rows={s.transaksi}
              rowKey={(r) => `${r.jenis}-${r.id}`}
              empty="Belum ada transaksi di shift ini"
              rowClassName={(r) => (r.jenis === "BAYAR" && r.dibatalkan_at ? "opacity-60" : undefined)}
              columns={[
                { key: "jam", header: "Jam", className: "tabular w-16", cell: (r) => jam(r.waktu) },
                { key: "jenis", header: "Jenis", cell: (r) => JENIS_TRX_SHIFT[r.jenis].label },
                { key: "no", header: "No.", className: "tabular", cell: (r) => <span className={r.jenis === "BAYAR" && r.dibatalkan_at ? "line-through" : ""}>{r.nomor}</span> },
                { key: "nama", header: "Pasien / penerima", cell: (r) => r.nama ?? "-" },
                { key: "metode", header: "Metode", cell: (r) => labelMetode(r.metode) },
                {
                  key: "jml",
                  header: "Jumlah",
                  align: "right",
                  className: "tabular font-semibold",
                  cell: (r) => <span className={JENIS_TRX_SHIFT[r.jenis].arah < 0 ? "text-danger" : ""}>{JENIS_TRX_SHIFT[r.jenis].arah < 0 ? "− " : ""}{rupiah(r.jumlah)}</span>,
                },
              ]}
            />
          </Card>
          <Modal
            open={bukaKembali}
            onOpenChange={setBukaKembali}
            title="Buka kembali shift"
            description="Untuk shift yang salah hitung. Jurnal selisih (bila ada) dibalik; kasir menghitung & menutup ulang."
            onSubmit={async () => {
              try {
                await aksi.mutateAsync({ path: `/${s.id}/buka-kembali`, body: { alasan } });
                toast.success("Shift dibuka kembali");
                setBukaKembali(false);
                setAlasan("");
              } catch (e) {
                toastGagal(e);
              }
            }}
            footer={
              <>
                <Button variant="ghost" onClick={() => setBukaKembali(false)}>
                  Batal
                </Button>
                <Button type="submit" loading={aksi.isPending}>
                  Buka kembali
                </Button>
              </>
            }
          >
            <Field label="Alasan" required>
              <Textarea rows={2} value={alasan} onChange={(e) => setAlasan(e.target.value)} maxLength={200} />
            </Field>
          </Modal>
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Halaman
// ---------------------------------------------------------------------------
export function ShiftKasirPage() {
  const { can } = useAuth();
  const pegangKas = can("kasir.bayar") || can("kasir.deposit");
  const saya = useShiftSaya({ enabled: pegangKas });
  const [tutup, setTutup] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const [setor, setSetor] = useState<Shift | null>(null);
  const [p, setP] = useState(() => ({ dari: toInputDate(new Date(Date.now() - 6 * 86400e3)), sampai: toInputDate(), status: "" }));
  const [nTutup, setNTutup] = useState(0);
  const list = useShiftList(p);
  const shift = saya.data?.shift ?? null;
  const supervisor = can("kasir.shift_kelola") || can("kasbank.lihat");
  const totalSelisih = useMemo(() => (list.data?.items ?? []).reduce((a, s) => a + (s.selisih ?? 0), 0), [list.data]);

  return (
    <>
      <Link href="/kasir" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Kasir
      </Link>
      <PageHeader title="Shift Kasir" description="Buka shift dengan modal awal, tutup dengan hitung fisik, lalu setor ke bank. Selisih kas dijurnal otomatis." />

      {pegangKas && (
        <div className="mb-6">
          {saya.isLoading ? (
            <Spinner />
          ) : !shift ? (
            <BukaShift wajib={Boolean(saya.data?.wajib_shift)} />
          ) : (
            <Card>
              <CardHeader
                title={`Shift berjalan · ${shift.no_shift}`}
                description={`${shift.loket ? `${shift.loket} · ` : ""}dibuka ${tanggalJam(shift.dibuka_at)}`}
                icon={<Unlock />}
                actions={
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" icon={<Printer />} onClick={() => openPrint(`/cetak/shift-kasir/${shift.id}`)}>
                      Cetak sementara
                    </Button>
                    <Button
                      icon={<Lock />}
                      onClick={() => {
                        setNTutup((n) => n + 1);
                        setTutup(true);
                      }}
                    >
                      Tutup shift
                    </Button>
                  </div>
                }
              />
              <RingkasanKas s={shift} />
              <TutupShift key={nTutup} s={shift} open={tutup} onOpenChange={setTutup} />
            </Card>
          )}
        </div>
      )}

      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Dari" className="w-40">
            <Input type="date" value={p.dari} onChange={(e) => setP({ ...p, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-40">
            <Input type="date" value={p.sampai} onChange={(e) => setP({ ...p, sampai: e.target.value })} />
          </Field>
          <Field label="Status" className="w-48">
            <Select
              value={p.status}
              onChange={(e) => setP({ ...p, status: e.target.value })}
              options={[
                { value: "", label: "Semua status" },
                { value: "BUKA", label: "Buka" },
                { value: "TUTUP", label: "Ditutup · belum disetor" },
                { value: "DISETOR", label: "Disetor" },
              ]}
            />
          </Field>
          <p className="ml-auto text-sm text-muted">
            {supervisor ? "Semua kasir" : "Shift saya"} · total selisih <Selisih v={Math.round(totalSelisih * 100) / 100} />
          </p>
        </div>
        <DataTable
          rows={list.data?.items}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={list.refetch}
          rowKey={(s) => s.id}
          onRowClick={(s) => setDetail(s.id)}
          empty="Belum ada shift pada rentang ini"
          columns={[
            { key: "no", header: "No. shift", cell: (s) => <span className="tabular font-semibold">{s.no_shift}</span> },
            { key: "kasir", header: "Kasir", cell: (s) => <div><p className="font-semibold">{s.kasir_nama}</p>{s.loket && <p className="text-xs text-muted">{s.loket}</p>}</div> },
            { key: "waktu", header: "Waktu", cell: (s) => <div className="text-sm"><p>{tanggalJam(s.dibuka_at)}</p>{s.ditutup_at && <p className="text-xs text-muted">s/d {tanggalJam(s.ditutup_at)}</p>}</div> },
            { key: "sistem", header: "Kas sistem", align: "right", className: "tabular", cell: (s) => (s.sistem_tunai == null ? "-" : rupiah(s.sistem_tunai)) },
            { key: "fisik", header: "Fisik", align: "right", className: "tabular", cell: (s) => (s.fisik_tunai == null ? "-" : rupiah(s.fisik_tunai)) },
            { key: "selisih", header: "Selisih", align: "right", cell: (s) => <Selisih v={s.selisih} /> },
            { key: "setor", header: "Setoran", align: "right", className: "tabular", hideOnMobile: true, cell: (s) => (s.setoran_jumlah == null ? "-" : rupiah(s.setoran_jumlah)) },
            { key: "status", header: "Status", cell: (s) => <Badge tone={STATUS_SHIFT[s.status].tone}>{STATUS_SHIFT[s.status].label}</Badge> },
            {
              key: "aksi",
              header: "",
              cell: (s) => (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button variant="ghost" size="icon-sm" aria-label={`Detail ${s.no_shift}`} onClick={() => setDetail(s.id)}>
                    <Eye />
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Cetak laporan ${s.no_shift}`} onClick={() => openPrint(`/cetak/shift-kasir/${s.id}`)}>
                    <Printer />
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Card>
      <DetailShift id={detail} onClose={() => setDetail(null)} onSetor={(s) => setSetor(s)} />
      <SetorShift key={setor?.id ?? 0} s={setor} open={Boolean(setor)} onOpenChange={(o) => !o && setSetor(null)} />
    </>
  );
}
