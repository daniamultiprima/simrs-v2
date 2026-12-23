"use client";

/**
 * PANEL JASA DOKTER MITRA (N2-08): porsi jasa pelayanan nakes BUKAN pegawai ("tidak tersalur") disalurkan
 * di luar slip gaji dengan pemotongan PPh 21 bukan pegawai (PMK 168/2023: tarif Ps. 17 × 50% bruto,
 * tidak kumulatif) → jurnal Dr beban jasa / Cr utang jasa + Cr Utang PPh 21, bukti potong BP21 (Coretax).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, HandCoins, Send, Wallet } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { RekeningSelect } from "@/features/akuntansi/components";

type Kandidat = { nakes_id: number | null; nama: string; bruto: number; dpp: number; pph: number; tarif: number; identitas: { tin: string | null; lengkap: boolean; masalah: string[] }; status: string | null; mitra_id: number | null; selisih: boolean };
type Tersimpan = { id: number; nakes_id: number; nama: string; bruto: number; dpp: number; pph21: number; neto: number; tanggal: string; status: "DITETAPKAN" | "DIBAYAR" | "BATAL"; no_bukti: string | null; no_bupot_djp: string | null; no_jurnal: string | null; no_jurnal_bayar: string | null; rekening_nama: string | null; alasan_batal: string | null };
type Data = { distribusi_ada: boolean; bulan_layanan: string | null; perlu_tetapkan_ulang: boolean; objek: { kode: string; nama: string; deemed: number }; kandidat: Kandidat[]; tersimpan: Tersimpan[] };

export function MitraPanel({ gajiPeriodeId }: { gajiPeriodeId: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const key = ["jaspel-mitra", gajiPeriodeId];
  const { data, isLoading, error, refetch } = useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<Data>(`/jaspel/periode/${gajiPeriodeId}/mitra`, undefined, signal), enabled: Boolean(gajiPeriodeId) });
  const aksi = useMutation({ mutationFn: ({ path, body }: { path: string; body: unknown }) => api.post(path, body), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const [tanggal, setTanggal] = useState(toInputDate());
  const [bayar, setBayar] = useState<Tersimpan | null>(null);
  const [batal, setBatal] = useState<Tersimpan | null>(null);
  const [rek, setRek] = useState<number | null>(null);
  const [ref, setRef] = useState("");
  const [tglBayar, setTglBayar] = useState(toInputDate());
  const [alasan, setAlasan] = useState("");

  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  if (isLoading || !data) return <Spinner />;
  if (!data.kandidat.length && !data.tersimpan.length) return null;
  const belum = data.kandidat.filter((k) => !k.status);
  const kurang = belum.filter((k) => !k.identitas.lengkap);

  return (
    <Card>
      <CardHeader icon={<HandCoins />} title="Jasa dokter mitra (bukan pegawai)" description={`Disalurkan di luar slip gaji dengan PPh 21 ${data.objek.kode} — DPP ${data.objek.deemed}% × bruto, tarif Pasal 17 (PMK 168/2023). Bukti potong BP21 masuk menu Pajak & e-Bupot.`} />
      {data.perlu_tetapkan_ulang && <Alert tone="warning" className="mb-3">Distribusi tersimpan dibuat sebelum fitur ini — tetapkan ulang distribusi agar porsi dokter mitra tercatat per nakes.</Alert>}
      {kurang.length > 0 && <Alert tone="warning" className="mb-3">NIK/NPWP belum lengkap: {kurang.map((k) => k.nama).join(", ")}. Isi NIK di master nakes atau di Pajak & e-Bupot → Lawan transaksi.</Alert>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Dokter / nakes</th><th className="text-right">Bruto</th><th className="text-right">DPP</th><th className="text-right">PPh 21</th><th className="text-right">Diterima</th><th className="text-right">Status</th></tr></thead>
          <tbody>
            {data.kandidat.map((k) => (
              <tr key={`${k.nakes_id}-${k.nama}`} className="border-b border-border/60">
                <td className="py-1.5"><p className="font-semibold">{k.nama}</p><p className="text-xs text-muted">{k.identitas.tin ?? "NIK/NPWP belum ada"}</p></td>
                <td className="tabular text-right">{rupiah(k.bruto)}</td>
                <td className="tabular text-right">{rupiah(k.dpp)}</td>
                <td className="tabular text-right">{rupiah(k.pph)}</td>
                <td className="tabular text-right font-semibold">{rupiah(k.bruto - k.pph)}</td>
                <td className="text-right">{k.status ? <Badge tone={k.status === "DIBAYAR" ? "success" : "info"}>{k.status === "DIBAYAR" ? "Dibayar" : "Ditetapkan"}</Badge> : <Badge tone="warning">Belum disalurkan</Badge>}{k.selisih && <p className="text-xs text-danger">nominal berubah</p>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can("jaspel.kelola") && belum.length > 0 && (
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <Field label="Tanggal penetapan (= tanggal pemotongan)"><Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} /></Field>
          <Button icon={<Send />} loading={aksi.isPending} onClick={async () => {
            try {
              await aksi.mutateAsync({ path: `/jaspel/periode/${gajiPeriodeId}/mitra/tetapkan`, body: { tanggal } });
              toast.success("Jasa dokter mitra disalurkan — jurnal & bukti potong BP21 dibuat");
            } catch (e) { toastGagal(e); }
          }}>Salurkan & potong PPh 21 ({belum.length})</Button>
        </div>
      )}
      {data.tersimpan.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-sm font-semibold">Riwayat penyaluran</p>
          <ul className="divide-y divide-border text-sm">
            {data.tersimpan.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="font-semibold">{t.nama} · {rupiah(t.neto)} <span className="font-normal text-muted">(PPh 21 {rupiah(t.pph21)})</span></p>
                  <p className="text-xs text-muted">{tanggalSingkat(t.tanggal)} · {t.no_jurnal ?? "-"} · BP21 {t.no_bukti ?? "-"}{t.no_bupot_djp ? ` (Coretax ${t.no_bupot_djp})` : ""}{t.status === "DIBAYAR" ? ` · dibayar via ${t.rekening_nama ?? "-"} (${t.no_jurnal_bayar ?? "-"})` : ""}{t.alasan_batal ? ` · batal: ${t.alasan_batal}` : ""}</p>
                </div>
                <div className="flex items-center gap-1">
                  <Badge tone={t.status === "DIBAYAR" ? "success" : t.status === "BATAL" ? "neutral" : "info"}>{t.status === "DITETAPKAN" ? "Belum dibayar" : t.status === "DIBAYAR" ? "Dibayar" : "Batal"}</Badge>
                  {t.status === "DITETAPKAN" && can("kasbank.kelola", "hutang.kelola") && <Button size="xs" variant="secondary" icon={<Wallet />} onClick={() => { setBayar(t); setRek(null); setRef(""); setTglBayar(toInputDate()); }}>Bayar</Button>}
                  {t.status === "DITETAPKAN" && can("jaspel.kelola") && <Button size="icon-sm" variant="danger-ghost" aria-label="Batalkan" onClick={() => { setBatal(t); setAlasan(""); }}><Ban /></Button>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Modal open={Boolean(bayar)} onOpenChange={(o) => !o && setBayar(null)} title={`Bayar jasa ${bayar?.nama ?? ""}`} description={bayar ? `Dibayarkan ${rupiah(bayar.neto)} (setelah PPh 21). Jurnal: Dr utang jasa / Cr rekening.` : undefined}
        footer={<><Button variant="ghost" onClick={() => setBayar(null)}>Batal</Button><Button loading={aksi.isPending} disabled={!rek} onClick={async () => {
          try { await aksi.mutateAsync({ path: `/jaspel/mitra/${bayar!.id}/bayar`, body: { tanggal: tglBayar, rekening_id: rek, referensi: ref || null } }); toast.success("Pembayaran jasa dicatat"); setBayar(null); } catch (e) { toastGagal(e); }
        }}>Bayar</Button></>}>
        <FormGrid cols={2}>
          <Field label="Tanggal"><Input type="date" value={tglBayar} onChange={(e) => setTglBayar(e.target.value)} /></Field>
          <Field label="Dari rekening" required><RekeningSelect value={rek} onChange={setRek} /></Field>
          <Field label="Referensi" className="sm:col-span-2"><Input value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} placeholder="No. transfer" /></Field>
        </FormGrid>
      </Modal>
      <Modal open={Boolean(batal)} onOpenChange={(o) => !o && setBatal(null)} title={`Batalkan penyaluran ${batal?.nama ?? ""}?`} description="Jurnal dibalik & bukti potong BP21 dibatalkan. Hanya yang belum dibayar."
        footer={<><Button variant="ghost" onClick={() => setBatal(null)}>Tutup</Button><Button variant="danger" loading={aksi.isPending} disabled={alasan.trim().length < 3} onClick={async () => {
          try { await aksi.mutateAsync({ path: `/jaspel/mitra/${batal!.id}/batal`, body: { alasan: alasan.trim() } }); toast.success("Penyaluran dibatalkan"); setBatal(null); } catch (e) { toastGagal(e); }
        }}>Batalkan</Button></>}>
        <Field label="Alasan" required><Input value={alasan} onChange={(e) => setAlasan(e.target.value)} /></Field>
      </Modal>
    </Card>
  );
}
