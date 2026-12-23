"use client";

/**
 * DOKUMENTASI CEPAT CPPT (N2-28) — dipasang di form CPPT (workspace/cppt-tab.tsx):
 *  - Templat (pribadi & unit): mengisi S/O/A/P/instruksi; placeholder diisi server dari kunjungan ini.
 *  - Teks cepat: pilih dari daftar, atau ketik "/kata-kunci" lalu tekan Tab di kolom S/O/A/P/instruksi.
 *  - Salin dari CPPT sebelumnya: mengisi form + penanda tersalin; bila isi tidak diubah, penulis wajib
 *    mengonfirmasi (diperiksa ulang di backend — sinkron dengan deteksi CPPT tersalin modul klaim).
 */
import Link from "next/link";
import { useMemo, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { ClipboardCopy, FileText, Settings2, Zap } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { terapkanTemplat, useCpptSumber, useTemplatKunjungan, type CpptSumber, type HasilTerapkan, type TemplatCppt } from "./api";

export const KOLOM_SOAP = ["subjective", "objective", "assessment", "plan"] as const;
const LABEL: Record<string, string> = { subjective: "S", objective: "O", assessment: "A", plan: "P", instruksi: "Instruksi", isi: "Isi" };

/** Nilai kolom sebagaimana disimpan backend (trim; kosong = null). */
const nilaiSimpan = (v: string | null | undefined) => (v ?? "").trim() || null;

/** Isi S/O/A/P form masih identik dengan CPPT sumber? (rumus sama dengan sidik SOAP backend). */
export function soapIdentik(form: Record<string, string>, src: Pick<CpptSumber, (typeof KOLOM_SOAP)[number]>) {
  return KOLOM_SOAP.every((k) => nilaiSimpan(form[k]) === (src[k] ?? null));
}

function cocok(t: TemplatCppt, q: string) {
  const s = q.trim().toLowerCase();
  return !s || t.nama.toLowerCase().includes(s) || (t.singkatan ?? "").includes(s.replace(/^\//, ""));
}

function TemplatList({ items, q, onPilih, memuat }: { items: TemplatCppt[]; q: string; onPilih: (t: TemplatCppt) => void; memuat: number | null }) {
  const list = items.filter((t) => cocok(t, q));
  if (!list.length) return <EmptyState icon={<FileText />} title="Tidak ada templat" description={<Link className="text-primary-700 hover:underline" href="/dokumentasi-cepat">Buat templat / teks cepat</Link>} />;
  return (
    <ul className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
      {list.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            disabled={memuat !== null}
            onClick={() => onPilih(t)}
            className="w-full rounded-xl border border-border p-3 text-left transition-colors hover:border-primary-500 hover:bg-primary-50/40 disabled:opacity-60 dark:hover:bg-primary-950/30"
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{t.nama}</span>
              {t.singkatan && <Badge tone="accent">/{t.singkatan}</Badge>}
              <Badge tone={t.lingkup === "PRIBADI" ? "neutral" : "info"}>{t.lingkup === "PRIBADI" ? "Pribadi" : t.unit_nama ?? "Unit"}</Badge>
              {t.profesi && <Badge tone="neutral">{t.profesi}</Badge>}
              {memuat === t.id && <span className="text-xs text-subtle">memuat…</span>}
            </span>
            <span className="mt-1 line-clamp-2 block whitespace-pre-wrap text-xs text-muted">
              {t.jenis === "TEKS_CEPAT" ? t.isi : [t.subjective, t.objective, t.assessment, t.plan].filter(Boolean).join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Ekspansi teks cepat saat mengetik: "/kata-kunci" tepat sebelum kursor + Tab → diganti isi teks cepat
 * (placeholder diisi server). Mengembalikan handler onKeyDown untuk Textarea.
 */
export function useTeksCepatKetik({ kunjunganId, aktif, setNilai }: { kunjunganId: number; aktif: boolean; setNilai: (kolom: string, fn: (lama: string) => string) => void }) {
  const { data } = useTemplatKunjungan(kunjunganId, aktif);
  const peta = useMemo(() => new Map((data ?? []).filter((t) => t.jenis === "TEKS_CEPAT" && t.singkatan).map((t) => [t.singkatan!, t])), [data]);
  return (kolom: string) => (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Tab" || e.shiftKey || !peta.size) return;
    const el = e.currentTarget;
    const pos = el.selectionStart;
    if (pos !== el.selectionEnd) return;
    const m = /(^|\s)\/([a-z0-9_-]{2,30})$/.exec(el.value.slice(0, pos));
    const t = m ? peta.get(m[2]) : undefined;
    if (!m || !t) return;
    e.preventDefault();
    const token = `/${m[2]}`;
    const awal = pos - token.length;
    terapkanTemplat(t.id, kunjunganId)
      .then((r) => {
        const isi = r.hasil.isi ?? "";
        // Ganti token HANYA bila masih ada di posisi semula (pengguna mungkin sudah lanjut mengetik).
        setNilai(kolom, (lama) => (lama.slice(awal, awal + token.length) === token ? lama.slice(0, awal) + isi + lama.slice(awal + token.length) : lama));
        if (r.tidak_terisi.length) toast.warning(`Lengkapi: ${r.tidak_terisi.map((x) => x.label).join(", ")}`);
      })
      .catch((err) => toastGagal(err));
  };
}

export function CpptCepatToolbar({
  kunjunganId,
  onTemplat,
  onTeksCepat,
  onSalin,
}: {
  kunjunganId: number;
  /** Templat dipilih → isi form (konfirmasi penimpaan dilakukan pemanggil). */
  onTemplat: (r: HasilTerapkan) => void | Promise<void>;
  /** Teks cepat dipilih → sisipkan ke kolom yang terakhir difokuskan. */
  onTeksCepat: (teks: string) => void;
  onSalin: (c: CpptSumber) => void | Promise<void>;
}) {
  const [buka, setBuka] = useState<null | "TEMPLAT" | "TEKS_CEPAT" | "SALIN">(null);
  const [q, setQ] = useState("");
  const [memuat, setMemuat] = useState<number | null>(null);
  const [penulis, setPenulis] = useState<"saya" | "semua">("semua");
  const templat = useTemplatKunjungan(kunjunganId, buka === "TEMPLAT" || buka === "TEKS_CEPAT");
  const sumber = useCpptSumber(kunjunganId, penulis, buka === "SALIN");

  const tutup = () => {
    setBuka(null);
    setQ("");
  };

  const pilih = async (t: TemplatCppt) => {
    setMemuat(t.id);
    try {
      const r = await terapkanTemplat(t.id, kunjunganId);
      if (t.jenis === "TEKS_CEPAT") onTeksCepat(r.hasil.isi ?? "");
      else await onTemplat(r);
      if (r.tidak_terisi.length) toast.warning(`Data belum tersedia — lengkapi manual: ${r.tidak_terisi.map((x) => x.label).join(", ")}`);
      tutup();
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemuat(null);
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" icon={<FileText />} onClick={() => setBuka("TEMPLAT")}>
          Templat
        </Button>
        <Button size="sm" variant="outline" icon={<Zap />} onClick={() => setBuka("TEKS_CEPAT")}>
          Teks cepat
        </Button>
        <Button size="sm" variant="outline" icon={<ClipboardCopy />} onClick={() => setBuka("SALIN")}>
          Salin CPPT sebelumnya
        </Button>
        <Link href="/dokumentasi-cepat" className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300">
          <Settings2 className="size-3.5" /> Kelola templat
        </Link>
        <span className="w-full text-[11px] text-subtle">Tip: ketik /kata-kunci lalu tekan Tab untuk menyisipkan teks cepat.</span>
      </div>

      <Modal
        open={buka === "TEMPLAT" || buka === "TEKS_CEPAT"}
        onOpenChange={(o) => !o && tutup()}
        dismissable
        size="lg"
        title={buka === "TEKS_CEPAT" ? "Sisipkan teks cepat" : "Pakai templat CPPT"}
        description={buka === "TEKS_CEPAT" ? "Disisipkan pada kolom yang terakhir Anda isi." : "Isian S/O/A/P/instruksi diganti isi templat. Periksa & sesuaikan sebelum menyimpan."}
      >
        <Input className="mb-3" placeholder="Cari nama / kata kunci…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari templat" />
        {templat.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : templat.isError ? (
          <ErrorState message="Gagal memuat templat" error={templat.error} onRetry={() => templat.refetch()} />
        ) : (
          <TemplatList items={(templat.data ?? []).filter((t) => t.jenis === buka)} q={q} onPilih={pilih} memuat={memuat} />
        )}
      </Modal>

      <Modal open={buka === "SALIN"} onOpenChange={(o) => !o && tutup()} dismissable size="lg" title="Salin dari CPPT sebelumnya" description="Isi disalin ke form dan DITANDAI tersalin. Sesuaikan dengan kondisi pasien saat ini — salinan tanpa perubahan wajib dikonfirmasi.">
        <div className="mb-3 flex gap-2">
          <Button size="xs" variant={penulis === "semua" ? "primary" : "outline"} onClick={() => setPenulis("semua")}>
            Semua PPA
          </Button>
          <Button size="xs" variant={penulis === "saya" ? "primary" : "outline"} onClick={() => setPenulis("saya")}>
            Tulisan saya
          </Button>
        </div>
        {sumber.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : sumber.isError ? (
          <ErrorState message="Gagal memuat CPPT" error={sumber.error} onRetry={() => sumber.refetch()} />
        ) : !sumber.data?.length ? (
          <EmptyState icon={<ClipboardCopy />} title="Belum ada CPPT yang bisa disalin" />
        ) : (
          <ul className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {sumber.data.map((c) => (
              <li key={c.id} className="rounded-xl border border-border p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone="neutral">{c.profesi}</Badge>
                  <span className="font-semibold">{c.penulis_nama}</span>
                  <span className="text-subtle">{tanggalJam(c.waktu)}</span>
                  <Badge tone={c.kunjungan_ini ? "success" : "info"}>{c.kunjungan_ini ? "Kunjungan ini" : `${c.no_registrasi} · ${c.unit_nama}`}</Badge>
                  <Button
                    size="xs"
                    className="ml-auto"
                    icon={<ClipboardCopy />}
                    onClick={async () => {
                      await onSalin(c);
                      tutup();
                    }}
                  >
                    Salin ke form
                  </Button>
                </div>
                <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                  {[...KOLOM_SOAP, "instruksi" as const].map((k) =>
                    c[k] ? (
                      <div key={k} className="min-w-0">
                        <dt className="font-bold text-primary-700 dark:text-primary-300">{LABEL[k]}</dt>
                        <dd className="line-clamp-3 whitespace-pre-wrap break-words">{c[k]}</dd>
                      </div>
                    ) : null,
                  )}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}
