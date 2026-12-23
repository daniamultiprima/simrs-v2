"use client";

/**
 * TUTUP BUKU & POSTING — kunci periode bulanan, tutup tahun (jurnal penutup),
 * serta alat rekonsiliasi: sumber transaksi yang belum terjurnal & posting gagal.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Lock, LockOpen, RefreshCw, RotateCcw } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, rupiah } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { cn } from "@/lib/cn";
import { useAkt, useAktAction } from "./api";
import { PeriodeFilter, presetPeriode, Rp } from "./components";

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
type Periode = { tahun: number; bulan: { bulan: number; status: "BUKA" | "TUTUP"; ditutup_at: string | null; belum_posting: number; posted: number }[]; jurnal_penutup: { no_jurnal: string } | null; posting_gagal: number };

function PeriodeGrid() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [tahun, setTahun] = useState(new Date().getFullYear());
  const { data } = useAkt<Periode>("/periode", { tahun });
  const aksi = useAktAction<{ laba_bersih?: number }>();
  const [pratinjau, setPratinjau] = useState(false);
  const pv = useAkt<{ akun: { kode: string; nama: string; saldo: number }[]; laba_bersih: number; jurnal_belum_posting: number }>(`/tutup-tahun/${tahun}/pratinjau`, undefined, { enabled: pratinjau });
  const boleh = can("akuntansi.tutup_buku");
  const run = async (path: string, body: unknown, pesan: string) => {
    try { await aksi.mutateAsync({ path, body }); toast.success(pesan); } catch (e) { toastGagal(e); }
  };
  return (
    <Card>
      <CardHeader title="Periode akuntansi" description="Periode TUTUP terkunci: jurnal baru ke tanggal tersebut ditolak (jurnal otomatis dialihkan ke tanggal hari ini)." icon={<Lock />}
        actions={<><Input inputMode="numeric" maxLength={4} aria-label="Tahun" className="w-28 tabular-nums" value={tahun || ""} onChange={(e) => setTahun(Number(e.target.value.replace(/\D/g, "").slice(0, 4)))} />{boleh && !data?.jurnal_penutup && <Button size="sm" onClick={() => setPratinjau(true)}>Tutup tahun {tahun}…</Button>}{boleh && data?.jurnal_penutup && <Button size="sm" variant="danger-ghost" icon={<RotateCcw />} onClick={async () => {
          const r = await confirm({ title: `Batalkan tutup tahun ${tahun}?`, description: "Jurnal penutup dibatalkan & Desember dibuka kembali.", reason: true, tone: "danger" });
          if (r && typeof r === "object") run(`/tutup-tahun/${tahun}/batal`, { alasan: r.reason }, "Tutup tahun dibatalkan");
        }}>Batalkan tutup tahun</Button>}</>} />
      {!data ? <Spinner /> : (
        <>
          {data.jurnal_penutup && <Alert tone="success" className="mb-4">Tahun {tahun} sudah ditutup ({data.jurnal_penutup.no_jurnal}).</Alert>}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {data.bulan.map((b) => (
              <div key={b.bulan} className={cn("rounded-xl border p-3", b.status === "TUTUP" ? "border-border bg-surface-2" : "border-primary-200 bg-surface")}>
                <div className="flex items-center justify-between">
                  <p className="font-bold">{BULAN[b.bulan - 1]} {tahun}</p>
                  {b.status === "TUTUP" ? <Lock className="size-4 text-muted" aria-label="Tutup" /> : <LockOpen className="size-4 text-success" aria-label="Buka" />}
                </div>
                <p className="mt-1 text-xs text-muted">{b.posted} jurnal{b.belum_posting ? ` · ${b.belum_posting} belum posting` : ""}</p>
                {b.ditutup_at && <p className="text-[11px] text-subtle">ditutup {tanggalJam(b.ditutup_at)}</p>}
                {boleh && !data.jurnal_penutup && (
                  <Button size="xs" variant={b.status === "TUTUP" ? "ghost" : "outline"} className="mt-2 w-full" onClick={async () => {
                    if (b.status === "TUTUP") return run(`/periode/${tahun}/${b.bulan}/buka`, {}, "Periode dibuka");
                    let paksa = false;
                    if (b.belum_posting) {
                      if (!(await confirm({ title: "Masih ada jurnal belum diposting", description: `${b.belum_posting} jurnal DRAFT/DIAJUKAN akan tertahan. Tetap tutup?`, tone: "danger" }))) return;
                      paksa = true;
                    }
                    run(`/periode/${tahun}/${b.bulan}/tutup`, { paksa }, "Periode ditutup");
                  }}>{b.status === "TUTUP" ? "Buka kembali" : "Tutup periode"}</Button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      <Modal open={pratinjau} onOpenChange={setPratinjau} size="lg" title={`Tutup tahun buku ${tahun}`} description="Saldo pendapatan & beban dinolkan dan laba/rugi bersih dipindahkan ke Saldo Laba. Seluruh 12 bulan dikunci."
        footer={<><Button variant="ghost" onClick={() => setPratinjau(false)}>Batal</Button><Button loading={aksi.isPending} disabled={!pv.data || pv.data.jurnal_belum_posting > 0} onClick={async () => { await run(`/tutup-tahun/${tahun}`, {}, `Tahun ${tahun} ditutup`); setPratinjau(false); }}>Tutup tahun</Button></>}>
        {!pv.data ? <Spinner /> : (
          <div className="space-y-3">
            {pv.data.jurnal_belum_posting > 0 && <Alert tone="danger">Masih ada {pv.data.jurnal_belum_posting} jurnal DRAFT/DIAJUKAN di tahun {tahun}. Selesaikan dulu.</Alert>}
            <div className="max-h-80 overflow-y-auto">
              <table className="w-full text-sm"><tbody>{pv.data.akun.map((a) => <tr key={a.kode} className="border-b border-border/60"><td className="py-1"><span className="tabular text-xs text-subtle">{a.kode}</span> {a.nama}</td><td className="text-right"><Rp v={a.saldo} /></td></tr>)}</tbody></table>
            </div>
            <p className="text-right font-bold">Laba (rugi) bersih dipindah ke Saldo Laba: {rupiah(pv.data.laba_bersih)}</p>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function PostingUlang() {
  const [p, setP] = useState(presetPeriode("bulan"));
  const belum = useAkt<Record<string, { id: number; nomor: string; tanggal: string; nilai: number | null }[]>>("/posting/belum", p);
  const gagal = useAkt<{ id: number; sumber: string; ref_tipe: string; ref_id: number; pesan: string; updated_at: string }[]>("/posting/gagal");
  const aksi = useAktAction<Record<string, number> & { hasil?: string }>();
  const label: Record<string, string> = { tagihan: "Tagihan final belum dijurnal", pembayaran: "Pembayaran kasir belum dijurnal", pembayaran_batal: "Pembatalan bayar belum dibalik", resep: "HPP resep belum dijurnal", penerimaan: "Penerimaan farmasi belum dijurnal", stok: "Pergerakan stok (pemakaian/pemusnahan/opname/transfer) belum dijurnal", invoice_bayar: "Pembayaran invoice penjamin belum dijurnal", penggantian_obat: "Penggantian obat JKN dibayar belum dijurnal" };
  const total = Object.values(belum.data ?? {}).reduce((a, l) => a + l.length, 0);
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader title="Rekonsiliasi sumber → jurnal" description="Transaksi pelayanan & kasir yang belum punya jurnal (mis. terjadi sebelum modul akuntansi aktif)." icon={<RefreshCw />}
          actions={<Button size="sm" loading={aksi.isPending} disabled={!total} onClick={async () => {
            try { const r = await aksi.mutateAsync({ path: "/posting/ulang", body: p }); toast.success(`Diposting ${r.POSTED}, dilewati ${r.SKIP}, gagal ${r.GAGAL}`); } catch (e) { toastGagal(e); }
          }}>Posting semua</Button>} />
        <PeriodeFilter dari={p.dari} sampai={p.sampai} onChange={setP} className="mb-4" />
        {!belum.data ? <Spinner /> : total === 0 ? <Alert tone="success">Semua transaksi pada periode ini sudah terjurnal.</Alert> : (
          <ul className="space-y-2 text-sm">{Object.entries(belum.data).map(([k, list]) => list.length > 0 && <li key={k} className="flex justify-between rounded-lg bg-surface-2 px-3 py-2"><span>{label[k] ?? k}</span><Badge tone="warning">{list.length}</Badge></li>)}</ul>
        )}
      </Card>
      <Card>
        <CardHeader title="Posting otomatis yang gagal" description="Perbaiki penyebabnya (mis. atur pemetaan akun) lalu ulangi." />
        {!gagal.data ? <Spinner /> : gagal.data.length === 0 ? <Alert tone="success">Tidak ada posting gagal.</Alert> : (
          <ul className="divide-y divide-border text-sm">
            {gagal.data.map((g) => (
              <li key={g.id} className="flex items-start gap-3 py-2">
                <div className="min-w-0 flex-1"><p className="font-semibold">{g.sumber} · {g.ref_tipe} #{g.ref_id}</p><p className="text-xs text-danger">{g.pesan}</p><p className="text-[11px] text-subtle">{tanggalJam(g.updated_at)}</p></div>
                <Button size="xs" variant="outline" onClick={async () => {
                  try { const r = await aksi.mutateAsync({ path: `/posting/gagal/${g.id}/ulang` }); toast[r.hasil === "GAGAL" ? "error" : "success"](`Hasil: ${r.hasil}`); } catch (e) { toastGagal(e); }
                }}>Ulangi</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function TutupBukuPage() {
  return (
    <>
      <PageHeader title="Tutup Buku & Posting" description="Kunci periode setelah laporan bulanan diperiksa; tutup tahun membuat jurnal penutup ke Saldo Laba." />
      <div className="space-y-6">
        <PeriodeGrid />
        <PostingUlang />
      </div>
    </>
  );
}
