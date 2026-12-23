"use client";

/**
 * N3-01 — PANEL SARAN KODING AI di editor koding klaim.
 *
 * Koder meminta saran → daftar kode (sudah divalidasi ke master ICD lokal) + alasan + keyakinan.
 * TERIMA = kode dimasukkan ke form koding di layar (belum tersimpan; koder tetap menekan "Simpan koding")
 * dan keputusan dicatat untuk evaluasi akurasi. TOLAK wajib beralasan. Kode yang tidak ada di master
 * ditampilkan terpisah sebagai "ditolak sistem" (tidak bisa diterima).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Check, ChevronDown, ChevronUp, Sparkles, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { PenandaAi } from "./penanda-ai";
import { useSaranKoding, useSaranKodingMutations, useStatusAi, type ItemSaranKoding } from "./api";

export type KodeDiterimaAi = { jenis: "ICD10" | "ICD9CM"; kode: string; nama: string | null; tipe: string | null };

const LABEL_TIPE: Record<string, string> = { PRIMER: "Utama", SEKUNDER: "Sekunder", KOMPLIKASI: "Komplikasi", PENYEBAB_LUAR: "Penyebab luar" };
const persen = (v: string | number | null) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v) * 100));

export function SaranKodingAi({ kunjunganId, bisaTerapkan, onTerima }: { kunjunganId: number; bisaTerapkan: boolean; onTerima: (k: KodeDiterimaAi) => boolean }) {
  const { can } = useAuth();
  const boleh = can("ai.koding");
  const status = useStatusAi(boleh);
  const saran = useSaranKoding(kunjunganId, boleh);
  const { buat, putuskan } = useSaranKodingMutations(kunjunganId);
  const confirm = useConfirm();
  const [buka, setBuka] = useState(true);

  if (!boleh) return null;
  const fitur = status.data?.fitur.KODING;
  const data = saran.data;
  const valid = data?.items.filter((i) => i.valid) ?? [];
  const ditolakSistem = data?.items.filter((i) => !i.valid) ?? [];

  const minta = async () => {
    try {
      const r = await buat.mutateAsync();
      toast.success(`${r.jumlah_valid} saran kode valid${r.jumlah_ditolak_sistem ? ` · ${r.jumlah_ditolak_sistem} ditolak sistem (tidak ada di master)` : ""}`);
      setBuka(true);
    } catch (e) {
      toastGagal(e, { judul: "Saran AI gagal" });
    }
  };

  const terima = async (it: ItemSaranKoding) => {
    if (bisaTerapkan) {
      const masuk = onTerima({ jenis: it.jenis, kode: it.kode, nama: it.nama, tipe: it.jenis === "ICD10" ? it.tipe : null });
      if (!masuk) toast.info(`${it.kode} sudah ada di koding`);
    }
    try {
      await putuskan.mutateAsync({ id: it.id, keputusan: "DITERIMA" });
      if (bisaTerapkan) toast.success(`${it.kode} ditambahkan ke form koding — tekan "Simpan koding" untuk menyimpan`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const tolak = async (it: ItemSaranKoding) => {
    const r = await confirm({ title: `Tolak saran ${it.kode}?`, description: "Alasan penolakan dipakai untuk evaluasi akurasi saran AI.", reason: true, reasonLabel: "Alasan", confirmText: "Tolak saran" });
    if (!r || r === true) return;
    try {
      await putuskan.mutateAsync({ id: it.id, keputusan: "DITOLAK", alasan: r.reason });
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="mt-5 rounded-xl border border-accent-500/30 bg-accent-soft/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="inline-flex items-center gap-2 text-sm font-bold" onClick={() => setBuka((b) => !b)} aria-expanded={buka}>
          <Sparkles className="size-4 text-accent-500" /> Saran koding AI
          {data ? (buka ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />) : null}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <PenandaAi />
          <Button size="sm" variant="outline" icon={<Sparkles />} loading={buat.isPending} disabled={!fitur?.siap} onClick={minta}>
            {data ? "Minta saran ulang" : "Minta saran"}
          </Button>
        </div>
      </div>
      {status.isLoading ? (
        <Spinner className="py-3" />
      ) : fitur && !fitur.siap ? (
        <p className="mt-2 text-xs text-muted">Saran AI belum tersedia: {fitur.alasan}</p>
      ) : null}
      {saran.isLoading && <Spinner className="py-3" />}
      {data && buka && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted">
            {tanggalJam(data.created_at)} · {data.dibuat_nama ?? "-"} · model {data.model ?? "-"}
            {data.idrg ? " · mode iDRG (ICD-IM)" : ""}
          </p>
          {data.catatan_ai && <Alert tone="info" title="Catatan AI tentang dokumentasi">{data.catatan_ai}</Alert>}
          {!valid.length && <p className="text-sm text-muted">Tidak ada saran kode yang valid terhadap master ICD.</p>}
          <ul className="space-y-2">
            {valid.map((it) => {
              const p = persen(it.keyakinan);
              return (
                <li key={it.id} className={cn("rounded-lg border bg-surface px-3 py-2 text-sm", it.keputusan === "DITERIMA" ? "border-success/40" : it.keputusan === "DITOLAK" ? "border-border opacity-70" : "border-border")}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="tabular w-16 shrink-0 font-bold">{it.kode}</span>
                    <span className="min-w-0 flex-1">{it.nama}</span>
                    <Badge tone="neutral">{it.jenis === "ICD10" ? `ICD-10 · ${LABEL_TIPE[it.tipe ?? "SEKUNDER"]}` : "ICD-9-CM"}</Badge>
                    {it.im ? <Badge tone="info">IM</Badge> : null}
                    {p !== null && <Badge tone={p >= 80 ? "success" : p >= 50 ? "warning" : "danger"}>keyakinan {p}%</Badge>}
                    {it.keputusan === "MENUNGGU" ? (
                      <span className="flex gap-1">
                        <Button size="xs" variant="success" icon={<Check />} loading={putuskan.isPending && putuskan.variables?.id === it.id} onClick={() => terima(it)}>
                          Terima
                        </Button>
                        <Button size="xs" variant="danger-ghost" icon={<X />} onClick={() => tolak(it)}>
                          Tolak
                        </Button>
                      </span>
                    ) : (
                      <Badge tone={it.keputusan === "DITERIMA" ? "success" : "neutral"}>{it.keputusan === "DITERIMA" ? "Diterima" : "Ditolak"}</Badge>
                    )}
                  </div>
                  {it.alasan && <p className="mt-1 text-xs text-muted">Alasan AI: {it.alasan}</p>}
                  {it.peringatan?.map((w) => (
                    <p key={w} className="mt-1 text-xs text-warning">⚠ {w}</p>
                  ))}
                  {it.keputusan === "DITOLAK" && it.alasan_koder && <p className="mt-1 text-xs text-subtle">Ditolak: {it.alasan_koder}</p>}
                  {it.keputusan === "DITERIMA" && !bisaTerapkan && <p className="mt-1 text-xs text-subtle">Koding terkunci — kode tidak dimasukkan ke form.</p>}
                </li>
              );
            })}
          </ul>
          {ditolakSistem.length > 0 && (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer font-semibold">{ditolakSistem.length} kode ditolak sistem (tidak valid terhadap master ICD lokal)</summary>
              <ul className="mt-1 space-y-0.5 pl-4">
                {ditolakSistem.map((it) => (
                  <li key={it.id} className="list-disc">
                    <span className="font-mono">{it.kode_mentah || it.kode}</span> — {it.galat_validasi}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
