"use client";

/**
 * Laporan USG terstruktur untuk item order RADIOLOGI layanan USG (RAD-USG, RAD-USGOBS, modalitas US).
 * Dipakai di laci order (worklist radiologi) & tampilan hasil penunjang di RME. Simpan laporan → ringkasan
 * otomatis mengisi hasil_teks/kesan item order (server), sehingga validasi & cetak hasil radiologi tetap jalan.
 */
import { useState } from "react";
import { FileText, Printer, ScanLine } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { OrderPenunjang } from "@/features/penunjang/api";
import { layananUsg, useUsgKunjungan, type JenisUsg } from "./api";
import { BadgeStatusUsg, DaftarTemuan, judulUsg } from "./usg-hasil";
import { UsgForm } from "./usg-form";
import { UsgLaci } from "./usg-panel";

const tebakJenis = (nama: string, jk: "L" | "P"): JenisUsg =>
  jk === "P" && /obst|hamil|janin|fetal|kehamilan|anc/i.test(nama) ? "OBSTETRI" : jk === "P" && /gine|pelvi|transvag|uterus|ovari/i.test(nama) ? "GINEKOLOGI" : /abdom|hepar|ginjal|urolog|whole/i.test(nama) ? "ABDOMEN" : "LAINNYA";

export function UsgOrderSection({ order, editable = false }: { order: OrderPenunjang; editable?: boolean }) {
  const { can } = useAuth();
  const items = (order.items ?? []).filter((i) => i.status !== "BATAL" && layananUsg(i.layanan_kode, i.layanan_nama));
  const aktif = order.jenis === "RADIOLOGI" && items.length > 0;
  const q = useUsgKunjungan(aktif ? order.kunjungan_id : 0);
  const [form, setForm] = useState<{ item: { order_item_id: number; layanan_nama: string }; jenis: JenisUsg } | null>(null);
  const [buka, setBuka] = useState<number | null>(null);
  if (!aktif) return null;
  // Dokter radiologi (validasi) juga mengisi/menandatangani dari tampilan hasil selama order masih bisa diisi.
  const bolehTulis = (editable || ["DITERIMA", "SAMPEL_DIAMBIL", "DIPROSES"].includes(order.status)) && can("radiologi.proses", "radiologi.validasi");
  return (
    <section className="space-y-2 rounded-xl border border-primary-200 bg-primary-soft/30 p-3 dark:border-primary-800">
      <p className="flex items-center gap-1.5 text-sm font-bold"><ScanLine className="size-4 text-primary-600" /> Laporan USG terstruktur</p>
      {items.map((it) => {
        const u = q.data?.pemeriksaan.find((p) => p.order_item_id === it.id) ?? null;
        return (
          <div key={it.id} className="rounded-lg border border-border bg-surface p-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{it.layanan_nama}</span>
              {u ? <><Badge tone="info">{judulUsg(u)}</Badge><BadgeStatusUsg u={u} /></> : <span className="text-xs text-muted">belum ada laporan terstruktur</span>}
              <div className="ml-auto flex flex-wrap gap-1">
                {u && <Button size="xs" variant="ghost" icon={<FileText />} onClick={() => setBuka(u.id)}>Lihat{bolehTulis && u.status === "DRAF" ? " / ubah" : ""}</Button>}
                {u && <Button size="xs" variant="ghost" icon={<Printer />} onClick={() => window.open(`/cetak/usg/${u.id}`, "_blank")}>Cetak</Button>}
                {!u && bolehTulis && (
                  <Button size="xs" icon={<ScanLine />} onClick={() => setForm({ item: { order_item_id: it.id, layanan_nama: it.layanan_nama }, jenis: tebakJenis(it.layanan_nama, order.jenis_kelamin) })}>
                    Isi laporan USG
                  </Button>
                )}
              </div>
            </div>
            {u && u.hitung.flags.length > 0 && <div className="mt-1.5"><DaftarTemuan items={u.hitung.flags} ringkas /></div>}
          </div>
        );
      })}
      {bolehTulis && <p className="text-xs text-muted">Ringkasan laporan otomatis mengisi kolom hasil/ekspertise & kesan item order. Tanda tangan laporan USG oleh dokter; validasi order tetap lewat tombol “Validasi Hasil”.</p>}
      {form && (
        <UsgForm
          kunjunganId={order.kunjungan_id}
          jenisAwal={form.jenis}
          orderItem={form.item}
          kehamilan={q.data?.kehamilan ?? null}
          jenisKelamin={order.jenis_kelamin}
          onClose={() => setForm(null)}
        />
      )}
      <UsgLaci id={buka} onClose={() => setBuka(null)} kunjunganId={order.kunjungan_id} kehamilan={q.data?.kehamilan ?? null} jenisKelamin={order.jenis_kelamin} bolehTulis={bolehTulis} />
    </section>
  );
}
