"use client";

/**
 * RESEP FAVORIT & RESEP ULANG (N2-28) — dipasang di composer resep (features/farmasi/resep-panel.tsx).
 * Hanya MENGISI formulir; dokter tetap memeriksa & mengirim lewat tombol Kirim yang ada sehingga
 * cek keselamatan obat (CDSS alergi/interaksi/dosis, formularium, LASA, PPRA) tetap berjalan.
 * Obat yang sudah nonaktif dilewati (diberi tahu); stok kosong diberi tanda.
 */
import { useState } from "react";
import { toast } from "sonner";
import { FlaskRound, History, Star, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { kelompokObat, pakaiFavorit, useFavoritMutations, useResepFavorit, useResepSebelumnya, type ItemFavoritInput, type ItemObatCepat } from "./api";

export type IsiResepCepat = { items: ItemObatCepat[]; catatan: string | null; label: string };

function DaftarObat({ items }: { items: ItemObatCepat[] }) {
  const { tunggal, racikan } = kelompokObat(items);
  const tanda = (i: ItemObatCepat) =>
    !i.barang_aktif ? <Badge tone="danger">nonaktif</Badge> : Number(i.stok_total) <= 0 ? <Badge tone="warning">stok kosong</Badge> : null;
  return (
    <ul className="space-y-0.5 text-xs">
      {tunggal.map((i) => (
        <li key={i.id} className={!i.barang_aktif ? "text-subtle line-through" : undefined}>
          <span className="font-semibold">{i.barang_nama}</span> × {angka(i.qty, 2)} {i.satuan} — {i.signa} {tanda(i)}
        </li>
      ))}
      {racikan.map((r) => (
        <li key={r.grup}>
          <FlaskRound className="mr-1 inline size-3" />
          <span className="font-semibold">{r.komponen[0].racikan_nama || `Racikan ${r.grup}`}</span> ({r.komponen[0].racikan_jumlah ?? "-"} bks) — {r.komponen[0].signa}
          <span className="block pl-4 text-muted">
            {r.komponen.map((k) => (
              <span key={k.id} className={!k.barang_aktif ? "line-through" : undefined}>
                {k.barang_nama} {angka(k.qty, 2)} {tanda(k)}{" "}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ResepCepatToolbar({
  kunjunganId,
  onPakai,
  ambilDraf,
}: {
  kunjunganId: number;
  onPakai: (isi: IsiResepCepat) => void | Promise<void>;
  /** Isi formulir saat ini sebagai item favorit; melempar Error (pesan) bila formulir belum valid. */
  ambilDraf: () => ItemFavoritInput[];
}) {
  const confirm = useConfirm();
  const [buka, setBuka] = useState(false);
  const [tab, setTab] = useState("favorit");
  const [simpan, setSimpan] = useState<{ items: ItemFavoritInput[] } | null>(null);
  const [nama, setNama] = useState("");
  const [catatanFav, setCatatanFav] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [memuat, setMemuat] = useState<string | null>(null);
  const favorit = useResepFavorit(buka);
  const sebelum = useResepSebelumnya(kunjunganId, buka && tab === "sebelum");
  const { simpan: simpanFav, hapus } = useFavoritMutations();

  const pakai = async (kunci: string, isi: () => Promise<IsiResepCepat>) => {
    setMemuat(kunci);
    try {
      await onPakai(await isi());
      setBuka(false);
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemuat(null);
    }
  };

  const bukaSimpan = () => {
    try {
      const items = ambilDraf();
      setSimpan({ items });
      setNama("");
      setCatatanFav("");
      setErrors({});
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const kirimSimpan = async () => {
    if (!simpan) return;
    if (!nama.trim()) return setErrors({ nama: "Nama resep favorit wajib diisi" });
    try {
      const f = await simpanFav.mutateAsync({ nama: nama.trim(), catatan: catatanFav.trim() || null, items: simpan.items });
      toast.success(`Disimpan sebagai favorit "${f.nama}"`);
      setSimpan(null);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" icon={<Star />} onClick={() => setBuka(true)}>
        Favorit / resep ulang
      </Button>
      <Button variant="ghost" size="sm" onClick={bukaSimpan}>
        Simpan sbg favorit
      </Button>

      <Modal open={buka} onOpenChange={setBuka} dismissable size="lg" title="Resep favorit & resep ulang" description="Isi formulir resep dari favorit pribadi atau resep sebelumnya. Periksa kembali dosis, jumlah & keamanan obat sebelum mengirim.">
        <Tabs
          value={tab}
          onValueChange={setTab}
          items={[
            { value: "favorit", label: "Favorit saya", icon: <Star /> },
            { value: "sebelum", label: "Resep sebelumnya", icon: <History /> },
          ]}
        >
          <TabPanel value="favorit" className="pt-3">
            {favorit.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : favorit.isError ? (
              <ErrorState message="Gagal memuat resep favorit" error={favorit.error} onRetry={() => favorit.refetch()} />
            ) : !favorit.data?.length ? (
              <EmptyState icon={<Star />} title="Belum ada resep favorit" description='Susun resep lalu klik "Simpan sbg favorit".' />
            ) : (
              <ul className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
                {favorit.data.map((f) => (
                  <li key={f.id} className="rounded-xl border border-border p-3">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{f.nama}</span>
                      {f.item_nonaktif > 0 && <Badge tone="danger">{f.item_nonaktif} obat nonaktif</Badge>}
                      <span className="text-[11px] text-subtle">dipakai {f.dipakai}×</span>
                      <span className="ml-auto flex gap-1">
                        <Button
                          size="icon-sm"
                          variant="danger-ghost"
                          aria-label={`Hapus favorit ${f.nama}`}
                          onClick={async () => {
                            if (!(await confirm({ title: `Hapus favorit "${f.nama}"?`, tone: "danger", confirmText: "Hapus" }))) return;
                            try {
                              await hapus.mutateAsync(f.id);
                              toast.success("Favorit dihapus");
                            } catch (e) {
                              toastGagal(e);
                            }
                          }}
                        >
                          <Trash2 />
                        </Button>
                        <Button size="xs" loading={memuat === `f${f.id}`} onClick={() => pakai(`f${f.id}`, async () => { const d = await pakaiFavorit(f.id); return { items: d.items, catatan: d.catatan, label: `favorit "${d.nama}"` }; })}>
                          Pakai
                        </Button>
                      </span>
                    </div>
                    <DaftarObat items={f.items} />
                    {f.catatan && <p className="mt-1 text-[11px] text-muted">Catatan: {f.catatan}</p>}
                  </li>
                ))}
              </ul>
            )}
          </TabPanel>
          <TabPanel value="sebelum" className="pt-3">
            {sebelum.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : sebelum.isError ? (
              <ErrorState message="Gagal memuat resep sebelumnya" error={sebelum.error} onRetry={() => sebelum.refetch()} />
            ) : !sebelum.data?.length ? (
              <EmptyState icon={<History />} title="Belum ada resep sebelumnya untuk pasien ini" />
            ) : (
              <ul className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
                {sebelum.data.map((r) => (
                  <li key={r.id} className="rounded-xl border border-border p-3">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold">{r.no_resep}</span>
                      <span className="text-subtle">{tanggalJam(r.waktu_resep)}</span>
                      <Badge tone={r.kunjungan_ini ? "success" : "info"}>{r.kunjungan_ini ? "Kunjungan ini" : `${r.no_registrasi} · ${r.unit_nama}`}</Badge>
                      {r.dokter_nama && <span className="text-muted">{r.dokter_nama}</span>}
                      {r.item_nonaktif > 0 && <Badge tone="danger">{r.item_nonaktif} obat nonaktif</Badge>}
                      <Button size="xs" className="ml-auto" loading={memuat === `r${r.id}`} onClick={() => pakai(`r${r.id}`, async () => ({ items: r.items, catatan: null, label: `resep ${r.no_resep}` }))}>
                        Resep ulang
                      </Button>
                    </div>
                    <DaftarObat items={r.items} />
                  </li>
                ))}
              </ul>
            )}
          </TabPanel>
        </Tabs>
      </Modal>

      <Modal
        onSubmit={kirimSimpan}
        open={simpan !== null}
        onOpenChange={(o) => !o && setSimpan(null)}
        size="sm"
        title="Simpan sebagai resep favorit"
        description={`${simpan?.items.length ?? 0} baris obat dari formulir saat ini. Indikasi & penanda obat kronis tidak ikut disimpan (khusus per pasien).`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSimpan(null)}>
              Batal
            </Button>
            <Button type="submit" loading={simpanFav.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Nama favorit" required error={errors.nama}>
            <Input value={nama} maxLength={100} onChange={(e) => setNama(e.target.value)} placeholder="mis. ISPA dewasa" invalid={!!errors.nama} />
          </Field>
          <Field label="Catatan untuk apoteker (opsional)" error={errors.catatan}>
            <Input value={catatanFav} maxLength={400} onChange={(e) => setCatatanFav(e.target.value)} />
          </Field>
          {errors.items && <p className="text-xs text-danger">{errors.items}</p>}
          {Object.entries(errors)
            .filter(([k]) => k.startsWith("items."))
            .map(([k, v]) => (
              <p key={k} className="text-xs text-danger">
                {v}
              </p>
            ))}
        </div>
      </Modal>
    </>
  );
}
