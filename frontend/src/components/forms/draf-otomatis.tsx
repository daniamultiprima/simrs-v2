"use client";

/**
 * UI draf otomatis formulir klinis (N2-35) — pasangan `hooks/use-draf-otomatis`.
 *
 *   <DrafOtomatisBanner draf={draf} onPulihkan={(v) => setForm(v)} />   // "Ada draf belum tersimpan dari ..."
 *   <DrafOtomatisIndikator draf={draf} />                               // "Draf tersimpan otomatis 10:42"
 *
 * Pemulihan SELALU atas pilihan pengguna (tidak menimpa otomatis); membuang draf & menimpa isian
 * yang sedang diketik meminta konfirmasi.
 */
import { CloudOff, History, PenLine, Save, Trash2 } from "lucide-react";
import { jam, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Alert } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import type { DrafOtomatis } from "@/hooks/use-draf-otomatis";

export function DrafOtomatisBanner<T>({ draf, onPulihkan, className }: { draf: DrafOtomatis<T>; onPulihkan: (nilai: T) => void; className?: string }) {
  const confirm = useConfirm();
  if (!draf.adaDraf) return null;

  const pulihkan = async () => {
    if (
      draf.isianBerubah &&
      !(await confirm({ title: "Ganti isian dengan draf?", description: "Isian yang sedang Anda ketik di formulir ini akan diganti dengan isi draf.", confirmText: "Pulihkan draf" }))
    )
      return;
    const v = draf.pulihkan();
    if (v !== null) onPulihkan(v);
  };

  const buang = async () => {
    if (!(await confirm({ title: "Buang draf?", description: "Isi draf dihapus dari peramban ini dan tidak dapat dikembalikan.", tone: "danger", confirmText: "Buang draf" }))) return;
    draf.buang();
  };

  return (
    <Alert tone="warning" title={`Ada draf belum tersimpan dari ${tanggalJam(draf.drafPada ? new Date(draf.drafPada) : null)}`} className={className}>
      <p>
        Isian ini belum pernah disimpan ke server (mis. listrik padam atau tab tertutup). Pulihkan untuk melanjutkan, atau buang bila tidak diperlukan.
        {draf.drafUsang && <strong className="font-semibold"> Data asal sudah berubah sejak draf dibuat — periksa kembali isinya sebelum menyimpan.</strong>}
        {draf.isianBerubah && " Draf otomatis dijeda sampai Anda memilih."}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" icon={<History />} onClick={pulihkan}>
          Pulihkan
        </Button>
        <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={buang}>
          Buang
        </Button>
      </div>
    </Alert>
  );
}

/** Keterangan kecil status autosave. Tidak menampilkan apa pun saat tidak ada yang perlu dikabarkan. */
export function DrafOtomatisIndikator<T>({ draf, className }: { draf: DrafOtomatis<T>; className?: string }) {
  const isi = ((): { ikon: typeof Save; teks: string; tone?: "muted" | "warning" } | null => {
    switch (draf.status) {
      case "tersimpan":
        return { ikon: Save, teks: `Draf tersimpan otomatis ${jam(draf.simpanPada ? new Date(draf.simpanPada) : null)}` };
      case "menyimpan":
        return { ikon: PenLine, teks: "Menyimpan draf..." };
      case "tertunda":
        return { ikon: History, teks: "Draf otomatis dijeda — pilih Pulihkan atau Buang draf lama", tone: "warning" };
      case "terlalu-besar":
        return { ikon: CloudOff, teks: "Isian terlalu besar untuk draf otomatis — simpan secara berkala", tone: "warning" };
      case "gagal":
        return { ikon: CloudOff, teks: "Draf otomatis gagal disimpan (penyimpanan peramban penuh/diblokir)", tone: "warning" };
      case "tidak-didukung":
        return { ikon: CloudOff, teks: "Draf otomatis tidak tersedia di koneksi ini (memerlukan HTTPS)" };
      default:
        return null;
    }
  })();
  return (
    <p className={cn("flex min-h-5 items-center gap-1.5 text-xs", isi?.tone === "warning" ? "text-warning" : "text-subtle", className)} aria-live="polite">
      {isi && (
        <>
          <isi.ikon className="size-3.5 shrink-0" />
          {isi.teks}
        </>
      )}
    </p>
  );
}
