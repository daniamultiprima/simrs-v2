"use client";

/**
 * MULTI-PENJAMIN / COB BERJENJANG per kunjungan (N2-03) — GET/PUT /kunjungan/:id/multi-penjamin.
 *
 * Urutan penjamin I, II, … (mis. Jasa Raharja s.d. plafon → BPJS; KLL + kecelakaan kerja; JKN +
 * asuransi tambahan untuk selisih naik kelas). Tagihan dibagi otomatis per penjamin saat difinalkan
 * kasir (porsi, invoice, piutang & jurnal per penjamin). Aturan server (kunjungan.cob.js):
 *  - 2–4 penjamin, tanpa ganda, penjamin utama kunjungan wajib ada; BPJS harus penjamin utama;
 *  - tagihan FINAL/LUNAS → terkunci (buka kembali di kasir); perubahan wajib alasan & tercatat di riwayat.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah } from "@/lib/format";
import type { ID, Option } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { UangInput } from "@/components/ui/standar-input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";

type PenjaminOpt = Option<number> & { jenis?: string };
type BarisServer = {
  urutan: number;
  penjamin_id: number;
  penjamin_nama: string;
  penjamin_jenis: string;
  kasus_id: number | null;
  no_kasus: string | null;
  plafon: number | null;
  kecuali_selisih_kelas: number;
  no_jaminan: string | null;
  tanggal_jaminan: string | null;
  keterangan: string | null;
};
type DataCob = {
  kunjungan_id: number;
  penjamin_utama_id: number;
  urutan: BarisServer[];
  kunci: boolean;
  alasan_kunci: string | null;
  plafon_bawaan: { penjamin_id: number; jenis_kasus: "KLL" | "KK" | "LAINNYA"; plafon: number }[];
};
type Baris = { penjamin_id: number | null; kasus_id: number | null; plafon: number | ""; kecuali_selisih_kelas: boolean; no_jaminan: string; tanggal_jaminan: string; keterangan: string };
type KasusOpt = Option<number> & { jenis: "KLL" | "KK" | "KLL_KK" };

const MAKS = 4;

export function MultiPenjaminDialog({ kunjunganId, pasienId, open, onOpenChange }: { kunjunganId: ID; pasienId: ID; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const boleh = can("pendaftaran.ubah", "penjaminan.kelola");
  const data = useQuery({
    queryKey: ["kunjungan", "multi-penjamin", kunjunganId],
    queryFn: ({ signal }) => api.get<DataCob>(`/kunjungan/${kunjunganId}/multi-penjamin`, undefined, signal),
    enabled: open,
  });
  const penjamin = useQuery({ queryKey: ["penjamin-opts"], queryFn: () => api.get<PenjaminOpt[]>("/master/penjamin/options"), staleTime: 5 * 60_000, enabled: open });
  const kasus = useQuery({
    queryKey: ["penjaminan", "kasus", "opsi", pasienId],
    queryFn: ({ signal }) => api.get<KasusOpt[]>("/kontrak/penjaminan/kasus/opsi", { pasien_id: pasienId }, signal),
    enabled: open && Boolean(pasienId),
  });
  // Isian = hasil edit pengguna, atau (belum diedit) urutan tersimpan dari server.
  // Dialog dipasang hanya saat dibuka (pemanggil) → state bersih setiap kali dibuka.
  const [edit, setEdit] = useState<Baris[] | null>(null);
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [simpan, setSimpan] = useState(false);
  const awal: Baris[] | null = data.data
    ? data.data.urutan.map((r) => ({
        penjamin_id: r.penjamin_id,
        kasus_id: r.kasus_id,
        plafon: r.plafon == null ? "" : Number(r.plafon),
        kecuali_selisih_kelas: Boolean(r.kecuali_selisih_kelas),
        no_jaminan: r.no_jaminan ?? "",
        tanggal_jaminan: r.tanggal_jaminan?.slice(0, 10) ?? "",
        keterangan: r.keterangan ?? "",
      }))
    : null;
  const rows = edit ?? awal;
  const setRows = (fn: (a: Baris[] | null) => Baris[]) => setEdit((cur) => fn(cur ?? awal));

  const opsiPenjamin = (penjamin.data ?? []).filter((p) => p.jenis !== "UMUM");
  const jenisDari = (id: number | null) => opsiPenjamin.find((p) => p.value === id)?.jenis;
  /** Plafon bawaan untuk penjamin & jenis kasus (sama dengan server). */
  const plafonBawaan = (penjaminId: number | null, kasusId: number | null): number | "" => {
    if (!penjaminId || !data.data) return "";
    const jk = kasus.data?.find((k) => k.value === kasusId)?.jenis;
    const urut = jk === "KLL" ? ["KLL", "LAINNYA"] : jk === "KK" ? ["KK", "LAINNYA"] : jk === "KLL_KK" ? ["KLL", "KK", "LAINNYA"] : ["LAINNYA", "KLL", "KK"];
    const opsi = data.data.plafon_bawaan.filter((p) => Number(p.penjamin_id) === penjaminId);
    const hit = urut.map((j) => opsi.find((o) => o.jenis_kasus === j)).find(Boolean);
    return hit ? Number(hit.plafon) : "";
  };
  const upd = (i: number, p: Partial<Baris>) => setRows((a) => (a ?? []).map((x, j) => (j === i ? { ...x, ...p } : x)));
  const pindah = (i: number, d: -1 | 1) =>
    setRows((a) => {
      const b = [...(a ?? [])];
      const j = i + d;
      if (j < 0 || j >= b.length) return b;
      [b[i], b[j]] = [b[j], b[i]];
      return b;
    });

  const kirim = async (kosongkan = false) => {
    if (!rows || !data.data) return;
    const e: Record<string, string> = {};
    const daftar = kosongkan ? [] : rows;
    if (!kosongkan) {
      if (daftar.length < 2) e.penjamin = "Minimal 2 penjamin (untuk satu penjamin pakai tombol Kosongkan)";
      if (daftar.some((r) => !r.penjamin_id)) e.penjamin = "Setiap baris wajib memilih penjamin";
      const ids = daftar.map((r) => r.penjamin_id);
      if (new Set(ids).size !== ids.length) e.penjamin = "Penjamin tidak boleh ganda";
      if (!ids.includes(data.data.penjamin_utama_id)) e.penjamin = "Penjamin utama kunjungan wajib termasuk dalam urutan";
    }
    if (alasan.trim().length < 5) e.alasan = "Alasan minimal 5 karakter";
    setErr(e);
    if (Object.keys(e).length) return;
    setSimpan(true);
    try {
      await api.put(`/kunjungan/${kunjunganId}/multi-penjamin`, {
        alasan: alasan.trim(),
        penjamin: daftar.map((r) => ({
          penjamin_id: r.penjamin_id,
          kasus_id: r.kasus_id,
          // Kosong = tanpa plafon (dibatasi kontrak / sisa saja).
          plafon: r.plafon === "" ? null : r.plafon,
          kecuali_selisih_kelas: jenisDari(r.penjamin_id) === "BPJS" ? r.kecuali_selisih_kelas : false,
          no_jaminan: r.no_jaminan.trim() || null,
          tanggal_jaminan: r.tanggal_jaminan || null,
          keterangan: r.keterangan.trim() || null,
        })),
      });
      toast.success(kosongkan ? "Multi-penjamin dikosongkan — kembali satu penjamin" : "Urutan penjamin disimpan — tagihan dibagi otomatis saat difinalkan");
      qc.invalidateQueries({ queryKey: ["kunjungan"] });
      qc.invalidateQueries({ queryKey: ["billing"] });
      onOpenChange(false);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    } finally {
      setSimpan(false);
    }
  };

  const kunci = data.data?.kunci || !boleh;
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !simpan && onOpenChange(o)}
      size="xl"
      title="Multi-penjamin (urutan penjamin)"
      description="Penjamin I dibebani lebih dulu sampai plafonnya, sisanya ke penjamin berikutnya; sisa akhir menjadi bagian pasien."
      onSubmit={kunci ? undefined : () => kirim(false)}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <div>{!kunci && (data.data?.urutan.length ?? 0) > 0 && <Button variant="danger-ghost" loading={simpan} onClick={() => kirim(true)}>Kosongkan (kembali satu penjamin)</Button>}</div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={simpan}>Tutup</Button>
            {!kunci && <Button type="submit" loading={simpan}>Simpan urutan</Button>}
          </div>
        </div>
      }
    >
      {data.isLoading ? (
        <Spinner />
      ) : data.error || !data.data || !rows ? (
        <ErrorState message={errorMessage(data.error)} onRetry={() => data.refetch()} />
      ) : (
        <div className="space-y-4">
          {data.data.alasan_kunci && <Alert tone="warning">{data.data.alasan_kunci}</Alert>}
          {!boleh && <Alert tone="info">Anda hanya dapat melihat urutan penjamin.</Alert>}
          {err.penjamin && <Alert tone="danger">{err.penjamin}</Alert>}
          {rows.length === 0 && <p className="text-sm text-subtle">Kunjungan ini memakai satu penjamin. Tambahkan minimal dua penjamin (termasuk penjamin utama) untuk COB berjenjang.</p>}
          <ol className="space-y-3">
            {rows.map((r, i) => {
              const jenis = jenisDari(r.penjamin_id);
              return (
                <li key={i} className="rounded-xl border border-border p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-bold">
                      Penjamin {["I", "II", "III", "IV"][i]}
                      {r.penjamin_id === data.data!.penjamin_utama_id && <Badge tone="primary">Utama kunjungan</Badge>}
                    </span>
                    {!kunci && (
                      <span className="flex gap-1">
                        <Button size="icon-sm" variant="ghost" aria-label="Naikkan" disabled={i === 0} onClick={() => pindah(i, -1)}><ArrowUp /></Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Turunkan" disabled={i === rows.length - 1} onClick={() => pindah(i, 1)}><ArrowDown /></Button>
                        <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" onClick={() => setRows((a) => (a ?? []).filter((_, j) => j !== i))}><Trash2 /></Button>
                      </span>
                    )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <Field label="Penjamin" required error={err[`penjamin.${i}.penjamin_id`]}>
                      <Select
                        value={r.penjamin_id ?? ""}
                        disabled={kunci}
                        placeholder="— Pilih —"
                        onChange={(e) => {
                          const id = e.target.value ? Number(e.target.value) : null;
                          upd(i, { penjamin_id: id, plafon: plafonBawaan(id, r.kasus_id), kecuali_selisih_kelas: false });
                        }}
                        options={opsiPenjamin.map((p) => ({ value: p.value, label: p.label }))}
                      />
                    </Field>
                    <Field label="Kasus KLL / kecelakaan kerja" error={err[`penjamin.${i}.kasus_id`]}>
                      <Select
                        value={r.kasus_id ?? ""}
                        disabled={kunci}
                        placeholder="Tanpa kasus"
                        onChange={(e) => {
                          const kid = e.target.value ? Number(e.target.value) : null;
                          upd(i, { kasus_id: kid, plafon: plafonBawaan(r.penjamin_id, kid) });
                        }}
                        options={(kasus.data ?? []).map((k) => ({ value: k.value, label: k.label }))}
                      />
                    </Field>
                    <Field label="Plafon penjamin ini" error={err[`penjamin.${i}.plafon`]} hint="Kosong = tanpa plafon (dibatasi kontrak / sisa)">
                      <UangInput value={r.plafon} disabled={kunci} onChange={(n) => upd(i, { plafon: n })} />
                    </Field>
                    <Field label="No. GL / surat jaminan / polis" error={err[`penjamin.${i}.no_jaminan`]}>
                      <Input value={r.no_jaminan} disabled={kunci} maxLength={60} onChange={(e) => upd(i, { no_jaminan: e.target.value })} />
                    </Field>
                    <Field label="Tanggal jaminan" error={err[`penjamin.${i}.tanggal_jaminan`]}>
                      <Input type="date" value={r.tanggal_jaminan} disabled={kunci} onChange={(e) => upd(i, { tanggal_jaminan: e.target.value })} />
                    </Field>
                    <Field label="Keterangan" error={err[`penjamin.${i}.keterangan`]}>
                      <Input value={r.keterangan} disabled={kunci} maxLength={255} onChange={(e) => upd(i, { keterangan: e.target.value })} />
                    </Field>
                  </div>
                  {jenis === "BPJS" && (
                    <div className="mt-2">
                      <Checkbox
                        checked={r.kecuali_selisih_kelas}
                        disabled={kunci}
                        onChange={(e) => upd(i, { kecuali_selisih_kelas: e.target.checked })}
                        label="BPJS tidak menanggung selisih naik kelas (selisih ke penjamin berikutnya / pasien — hitung di Klaim → Naik kelas)"
                      />
                      {err[`penjamin.${i}.kecuali_selisih_kelas`] && <p className="text-xs text-danger">{err[`penjamin.${i}.kecuali_selisih_kelas`]}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {!kunci && rows.length < MAKS && (
            <Button
              variant="outline"
              size="sm"
              icon={<Plus />}
              onClick={() => setRows((a) => [...(a ?? []), { penjamin_id: null, kasus_id: null, plafon: "", kecuali_selisih_kelas: false, no_jaminan: "", tanggal_jaminan: "", keterangan: "" }])}
            >
              Tambah penjamin
            </Button>
          )}
          {data.data.plafon_bawaan.length > 0 && (
            <p className="text-xs text-subtle">
              Plafon bawaan: {data.data.plafon_bawaan.map((p) => `${opsiPenjamin.find((o) => o.value === Number(p.penjamin_id))?.label ?? `#${p.penjamin_id}`} (${p.jenis_kasus}) ${rupiah(p.plafon)}`).join("; ")}
            </p>
          )}
          <Link href="/kontrak-penjamin/kasus" target="_blank" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 hover:underline">
            Kelola kasus KLL / kecelakaan kerja <ExternalLink className="size-3" />
          </Link>
          {!kunci && (
            <Field label="Alasan perubahan" required error={err.alasan} hint="Dicatat di riwayat penjamin & jejak audit.">
              <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. pasien KLL — Jasa Raharja penjamin I, GL diterima" />
            </Field>
          )}
        </div>
      )}
    </Modal>
  );
}
