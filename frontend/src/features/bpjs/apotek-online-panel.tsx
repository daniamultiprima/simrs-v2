"use client";

/**
 * APOTEK ONLINE BPJS — pengajuan klaim obat PRB / kronis belum stabil (porsi 23 hari) / kemoterapi
 * dari resep yang sudah dilayani farmasi. Tampil di laci resep (farmasi) untuk pasien JKN ber-SEP.
 *
 * Alur: draf dari resep lokal (tanpa memanggil BPJS) → petugas memastikan kode obat BPJS
 * (dicari di referensi obat Apotek Online, tersimpan per barang) → Kirim:
 *   /sjpresep/v3/insert → /obatnonracikan|obatracikan/v3/insert per obat.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pill, Search, Send, Trash2 } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { BpjsErrorState } from "./components";

type ItemDraft = {
  resep_item_id: number;
  barang_id: number;
  namaObat: string;
  kodeObat: string;
  racikan: { jenis: string; permintaan: number } | null;
  signa: string;
  signa1: number;
  signa2: number;
  jumlah: number;
  hari: number;
  kronis_status: string | null;
};
type Draft = {
  resep_id: number;
  no_resep_bpjs: string;
  noSep: string | null;
  poliBpjs: string | null;
  kodeDokter: string | null;
  jknValid: boolean;
  jenisObat: "1" | "2" | "3";
  noSrb: string | null;
  terkirim: { noSjp: string } | null;
  items: ItemDraft[];
};
/** Isian angka format Indonesia via AngkaInput ("0,5", "1.500"); "" = kosong, NaN = tidak valid. */
type ItemForm = Omit<ItemDraft, "signa1" | "signa2" | "jumlah" | "hari"> & { signa1: number | ""; signa2: number | ""; jumlah: number | ""; hari: number | "" };
const keNum = (v: unknown): number | "" => (v === null || v === undefined || v === "" ? "" : Number(v));
const keForm = (i: ItemDraft): ItemForm => ({ ...i, signa1: keNum(i.signa1), signa2: keNum(i.signa2), jumlah: keNum(i.jumlah), hari: keNum(i.hari) });
/** Kosong/tidak valid → NaN (tombol kirim nonaktif & kolom merah). */
const angka = (v: number | "") => (v === "" ? NaN : v);
type RefObat = { kode?: string; kodeobat?: string; nama?: string; namaobat?: string; harga?: string };

const JENIS = [
  { value: "1", label: "Obat PRB" },
  { value: "2", label: "Obat kronis belum stabil (23 hari)" },
  { value: "3", label: "Obat kemoterapi" },
];

/** Cari kode obat di referensi Apotek Online sesuai jenis obat. */
function CariKodeObat({ jenis, awal, onPilih }: { jenis: string; awal: string; onPilih: (kode: string, nama: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(awal.split(" ")[0] ?? "");
  const [cari, setCari] = useState<string | null>(null);
  const { data, isFetching, error } = useQuery({
    queryKey: ["bpjs", "apotek-obat", jenis, cari],
    queryFn: () => api.get<{ list?: RefObat[] } | RefObat[]>("/bpjs/apotek/obat", { jenis, q: cari! }),
    enabled: Boolean(cari),
    retry: false,
  });
  const list = (Array.isArray(data) ? data : data?.list) ?? [];
  return (
    <>
      <Button type="button" size="xs" variant="ghost" icon={<Search />} onClick={() => setOpen(true)} aria-label="Cari kode obat BPJS" />
      <Modal open={open} onOpenChange={setOpen} title="Referensi obat Apotek Online" size="md" dismissable>
        <div className="mb-3 flex gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nama obat" />
          <Button type="button" onClick={() => setCari(q.trim())} disabled={q.trim().length < 3}>
            Cari
          </Button>
        </div>
        {isFetching && <Spinner />}
        {error && <BpjsErrorState error={error} />}
        <div className="max-h-80 space-y-1 overflow-y-auto">
          {list.map((o) => {
            const kode = String(o.kode ?? o.kodeobat ?? "");
            const nama = String(o.nama ?? o.namaobat ?? "");
            return (
              <button
                type="button"
                key={kode}
                onClick={() => {
                  onPilih(kode, nama);
                  setOpen(false);
                }}
                className="block w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:border-primary-400"
              >
                <span className="tabular font-semibold">{kode}</span> · {nama}
              </button>
            );
          })}
          {cari && !isFetching && !error && !list.length && <p className="text-sm text-muted">Tidak ditemukan.</p>}
        </div>
      </Modal>
    </>
  );
}

export function ApotekOnlinePanel({ resepId }: { resepId: number }) {
  const { can } = useAuth();
  const draft = useQuery({ queryKey: ["bpjs", "apotek-draft", resepId], queryFn: () => api.get<Draft>(`/bpjs/apotek/resep/${resepId}/draft`), retry: false });
  if (draft.isLoading || draft.error || !draft.data) return null; // bukan JKN / tidak berhak → panel disembunyikan
  if (!draft.data.jknValid || (!draft.data.items.length && !draft.data.terkirim)) return null;
  // key: isian direset bila resep lain dibuka di laci yang sama, atau setelah kirim/hapus.
  return <PanelIsi key={`${draft.data.resep_id}-${draft.data.terkirim?.noSjp ?? ""}`} d={draft.data} bisaKirim={can("farmasi.serah", "bpjs.prb")} />;
}

function PanelIsi({ d, bisaKirim }: { d: Draft; bisaKirim: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [jenis, setJenis] = useState<string>(d.jenisObat);
  const [items, setItems] = useState<ItemForm[]>(() => d.items.map(keForm));
  const [busy, setBusy] = useState(false);
  const ubah = (i: number, patch: Partial<ItemForm>) => setItems((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const muatUlang = () => qc.invalidateQueries({ queryKey: ["bpjs", "apotek-draft", d.resep_id] });

  const kirim = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ noSjp: string; gagal: number }>(`/bpjs/apotek/resep/${d.resep_id}/kirim`, {
        jenisObat: jenis,
        items: items.map((i) => ({ resep_item_id: i.resep_item_id, barang_id: i.barang_id, kodeObat: i.kodeObat, namaObat: i.namaObat, signa1: angka(i.signa1), signa2: angka(i.signa2), jumlah: angka(i.jumlah), hari: angka(i.hari), racikan: i.racikan })),
      });
      if (r.gagal) toast.warning(`Resep ${r.noSjp} tersimpan, ${r.gagal} obat gagal dikirim — periksa kode obat lalu kirim ulang dari Apotek Online`);
      else toast.success(`Terkirim ke Apotek Online: ${r.noSjp}`);
      muatUlang();
    } catch (e) {
      toast.error(e instanceof ApiError && e.status === 503 ? "Bridging Apotek Online belum aktif" : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const hapus = async () => {
    if (!(await confirm({ title: "Hapus resep di Apotek Online?", description: `No. ${d.terkirim?.noSjp}`, tone: "danger", confirmText: "Hapus" }))) return;
    setBusy(true);
    try {
      await api.delete(`/bpjs/apotek/resep/${d.resep_id}`);
      toast.success("Resep Apotek Online dihapus");
      muatUlang();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-surface-2/60 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill className="size-4 text-primary-600" />
        <h3 className="font-bold">Apotek Online BPJS</h3>
        {d.noSrb && <Badge tone="info">SRB {d.noSrb}</Badge>}
        {d.terkirim && <Badge tone="success">Terkirim · {d.terkirim.noSjp}</Badge>}
      </div>
      {!d.poliBpjs && <Alert tone="warning">Kode poli BPJS unit asal belum dipetakan (Bridging BPJS → Mapping).</Alert>}
      {d.terkirim ? (
        bisaKirim && (
          <Button variant="danger-ghost" size="sm" icon={<Trash2 />} onClick={hapus} loading={busy}>
            Hapus dari Apotek Online
          </Button>
        )
      ) : (
        <>
          <p className="text-xs text-muted">
            Obat kronis belum stabil: 7 hari masuk paket INA-CBG kunjungan, <b>23 hari</b> diklaim di sini. No. resep BPJS {d.no_resep_bpjs} · SEP {d.noSep}.
          </p>
          <Select value={jenis} onChange={(e) => setJenis(e.target.value)} options={JENIS} className="max-w-sm" />
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-left">Obat</th>
                  <th className="px-3 py-2 text-left">Kode BPJS</th>
                  <th className="px-3 py-2 text-right">Signa</th>
                  <th className="px-3 py-2 text-right">Jumlah</th>
                  <th className="px-3 py-2 text-right">Hari</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) => (
                  <tr key={it.resep_item_id} className="border-t border-border align-middle">
                    <td className="px-3 py-2">
                      <p className="font-semibold">{it.namaObat}</p>
                      <p className="text-xs text-muted">
                        {it.signa}
                        {it.racikan ? ` · racikan ${it.racikan.jenis}` : ""}
                      </p>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1">
                        <Input value={it.kodeObat} onChange={(e) => ubah(i, { kodeObat: e.target.value.trim() })} className="w-36" placeholder="Kode obat" invalid={!it.kodeObat} />
                        <CariKodeObat jenis={jenis} awal={it.namaObat} onPilih={(kode) => ubah(i, { kodeObat: kode })} />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <AngkaInput aria-label="Kali sehari" value={it.signa1} onChange={(v) => ubah(i, { signa1: v })} invalid={!(angka(it.signa1) > 0)} className="w-14 text-right" />×
                        <AngkaInput aria-label="Dosis" value={it.signa2} onChange={(v) => ubah(i, { signa2: v })} invalid={!(angka(it.signa2) > 0)} className="w-14 text-right" />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <AngkaInput aria-label="Jumlah" value={it.jumlah} onChange={(v) => ubah(i, { jumlah: v })} invalid={!(angka(it.jumlah) > 0)} className="ml-auto w-20 text-right" />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <AngkaInput aria-label="Jumlah hari" bulat value={it.hari} onChange={(v) => ubah(i, { hari: v })} invalid={!Number.isInteger(angka(it.hari)) || !(angka(it.hari) > 0)} className="ml-auto w-16 text-right" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {bisaKirim && (
            <div className="flex justify-end">
              <Button icon={<Send />} onClick={kirim} loading={busy} disabled={!items.length || items.some((i) => !i.kodeObat || !(angka(i.signa1) > 0) || !(angka(i.signa2) > 0) || !(angka(i.jumlah) > 0) || !Number.isInteger(angka(i.hari)) || !(angka(i.hari) > 0))}>
                Kirim ke Apotek Online
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
