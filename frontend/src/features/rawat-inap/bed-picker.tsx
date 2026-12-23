"use client";

/**
 * PEMILIH BED REAL-TIME — dipakai dialog Admisi Rawat Inap (termasuk "Rawat Inapkan" dari IGD/RJ)
 * dan Pindah Bed.
 *
 *  - Ketersediaan dimuat saat dialog dibuka & diperbarui langsung lewat socket (bed:update / bed:tahan).
 *  - Tiap kamar menampilkan hitungan siap / terisi / kotor / dibersihkan / dipesan; kamar tanpa bed
 *    yang bisa dipilih ditandai "Penuh" dan bednya tidak dapat diklik.
 *  - Memilih bed = MENAHAN bed di server ± 5 menit (useTahanBed). Petugas lain melihat
 *    "Dipilih <nama>" dan tidak dapat memilih bed itu; tahanan dilepas saat ganti bed / dialog ditutup.
 *  - Penegakan akhir tetap di server (kunci baris + UPDATE bersyarat → 409 bila kalah cepat).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { BedDouble, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useKetersediaanBed, useTahanBed, type BedKetersediaan, type KamarKetersediaan, type UnitKetersediaan } from "./api";
import { KATEGORI_BED, URUT_KATEGORI, sisaTahan } from "./bed-status";

export type BedTerpilih = { id: number; kode: string; kamar: KamarKetersediaan; unit: UnitKetersediaan };

type Props = {
  value: number | null;
  onChange: (id: number | null, bed: BedTerpilih | null) => void;
  konteks: "ADMISI" | "PINDAH";
  /** Pasien yang akan menempati — bed DIPESAN untuk pasien ini boleh dipilih, untuk pasien lain tidak. */
  pasienId?: number | null;
  invalid?: boolean;
};

type Alasan = { bisa: boolean; alasan?: string };

export function BedPicker({ value, onChange, konteks, pasienId, invalid }: Props) {
  const { user } = useAuth();
  const q = useKetersediaanBed(true);
  const tahan = useTahanBed(konteks);
  const [unit, setUnit] = useState("");
  const [kelas, setKelas] = useState("");
  const [cari, setCari] = useState("");
  const [semua, setSemua] = useState(false);

  const units = q.data?.units;
  const kelasList = useMemo(() => [...new Map((units ?? []).flatMap((u) => u.kamar.map((k) => [k.kelas_id, k.kelas_nama] as const))).entries()], [units]);

  /** Bisa dipilih? (siap, atau dipesan untuk pasien ini) dan tidak ditahan petugas lain. */
  const cek = (b: BedKetersediaan): Alasan => {
    if (b.tahan && Number(b.tahan.pengguna_id) !== Number(user?.id)) return { bisa: false, alasan: `Sedang dipilih ${b.tahan.nama ?? "petugas lain"}` };
    if (b.kategori === "siap") return { bisa: true };
    if (b.kategori === "dipesan") {
      if (pasienId && b.dipesan_pasien_id && Number(b.dipesan_pasien_id) !== Number(pasienId)) return { bisa: false, alasan: `Dipesan pasien lain (${b.dipesan_no ?? "-"})` };
      return { bisa: true, alasan: b.dipesan_no ? `Dipesan ${b.dipesan_no}` : "Dipesan" };
    }
    return { bisa: false, alasan: KATEGORI_BED[b.kategori].label };
  };

  // Cari bed terpilih di data terbaru (untuk ringkasan & peringatan bila diambil petugas lain).
  let terpilih: BedTerpilih | null = null;
  let terpilihBed: BedKetersediaan | null = null;
  for (const u of units ?? []) for (const k of u.kamar) for (const b of k.beds) if (b.id === value) {
    terpilih = { id: b.id, kode: b.kode, kamar: k, unit: u };
    terpilihBed = b;
  }
  const terpilihHilang = value != null && q.data && (!terpilihBed || !cek(terpilihBed).bisa);

  // Bed awal dari pemanggil (klik bed di bed board / bed pesanan permintaan) → tahan sekali saat dibuka.
  const awalRef = useRef(false);
  const { pilih: tahanPilih } = tahan;
  useEffect(() => {
    if (awalRef.current || value == null) return;
    awalRef.current = true;
    void tahanPilih(value);
  }, [value, tahanPilih]);

  const pilih = async (b: BedKetersediaan, k: KamarKetersediaan, u: UnitKetersediaan) => {
    if (b.id === value) return;
    onChange(b.id, { id: b.id, kode: b.kode, kamar: k, unit: u });
    if (!(await tahan.pilih(b.id))) {
      // Kalah cepat (ditahan / diambil petugas lain) → batalkan pilihan & muat ulang ketersediaan.
      onChange(null, null);
      void q.refetch();
    }
  };

  // Saring: ruang, kelas, teks (nama kamar / kode bed), dan (default) hanya kamar yang masih punya bed tersedia.
  const kataKunci = cari.trim().toLowerCase();
  const tampil = (units ?? [])
    .filter((u) => !unit || String(u.id) === unit)
    .map((u) => ({
      ...u,
      kamar: u.kamar.filter((k) => {
        if (kelas && String(k.kelas_id) !== kelas) return false;
        if (kataKunci && !`${k.nama} ${k.kode} ${k.beds.map((b) => b.kode).join(" ")}`.toLowerCase().includes(kataKunci)) return false;
        if (!semua && !k.beds.some((b) => cek(b).bisa || b.id === value)) return false;
        return true;
      }),
    }))
    .filter((u) => u.kamar.length);
  const r = q.data?.ringkasan;

  return (
    <div className={cn("rounded-xl border bg-surface", invalid ? "border-danger" : "border-border")}>
      {/* Filter */}
      <div className="grid gap-2 border-b border-border p-3 sm:grid-cols-[1fr_1fr_1.2fr]">
        <Select aria-label="Ruang" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Semua ruang" options={(units ?? []).map((u) => ({ value: String(u.id), label: `${u.nama} (${u.ringkasan.siap} siap)` }))} />
        <Select aria-label="Kelas" value={kelas} onChange={(e) => setKelas(e.target.value)} placeholder="Semua kelas" options={kelasList.map(([v, l]) => ({ value: String(v), label: l }))} />
        <SearchInput value={cari} onChange={setCari} placeholder="Cari kamar / kode bed" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {r ? (
            <>
              <span>
                <b className="text-success">{r.siap}</b> siap
              </span>
              <span>
                <b className="text-fg">{r.terisi}</b> terisi
              </span>
              <span>
                <b className="text-warning">{r.kotor + r.dibersihkan}</b> kotor/dibersihkan
              </span>
              <span>
                <b className="text-violet-600 dark:text-violet-300">{r.dipesan}</b> dipesan
              </span>
              {r.ditahan > 0 && (
                <span>
                  <b className="text-fg">{r.ditahan}</b> sedang dipilih petugas
                </span>
              )}
            </>
          ) : (
            <span>Memuat ketersediaan…</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Checkbox label="Tampilkan kamar penuh" checked={semua} onChange={(e) => setSemua(e.target.checked)} />
          <Button type="button" variant="ghost" size="icon-sm" icon={<RefreshCw className={cn(q.isFetching && "animate-spin")} />} onClick={() => q.refetch()} aria-label="Muat ulang ketersediaan" />
        </div>
      </div>

      {/* Daftar */}
      <div className="max-h-[42vh] overflow-y-auto p-3" role="radiogroup" aria-label="Pilih tempat tidur">
        {q.error ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} error={q.error} />
        ) : q.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : !tampil.length ? (
          <EmptyState
            icon={<BedDouble />}
            title={r && r.siap + r.dipesan === 0 ? "Semua bed penuh" : "Tidak ada kamar yang cocok"}
            description={r && r.siap + r.dipesan === 0 ? "Tidak ada bed siap. Bed yang selesai dibersihkan akan muncul otomatis di sini." : "Ubah saringan ruang/kelas, atau centang 'Tampilkan kamar penuh'."}
          />
        ) : (
          <div className="space-y-4">
            {tampil.map((u) => (
              <section key={u.id}>
                <h4 className="mb-2 flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide text-muted">
                  <span className="truncate">{u.nama}</span>
                  <span className="shrink-0 font-semibold normal-case tracking-normal">
                    {u.ringkasan.siap} siap / {u.ringkasan.total} TT
                  </span>
                </h4>
                <div className="space-y-2">
                  {u.kamar.map((k) => {
                    const bisaAda = k.beds.some((b) => cek(b).bisa);
                    return (
                      <div key={k.id} className={cn("rounded-lg border border-border p-2.5", !bisaAda && "bg-surface-2/60")}>
                        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-semibold">{k.nama}</span>
                          <Badge tone="info">{k.kelas_nama}</Badge>
                          {k.is_isolasi && <Badge tone="danger">Isolasi{k.jenis_isolasi ? ` ${k.jenis_isolasi.toLowerCase()}` : ""}</Badge>}
                          {k.peruntukan_jk && k.peruntukan_jk !== "CAMPUR" && <Badge tone="neutral">{k.peruntukan_jk === "L" ? "Laki-laki" : "Perempuan"}</Badge>}
                          {!bisaAda && <Badge tone="danger">Penuh</Badge>}
                          <span className="text-xs text-subtle">{rupiah(k.tarif_harian)}/hari</span>
                          <span className="ml-auto flex flex-wrap gap-1 text-[11px]">
                            {URUT_KATEGORI.filter((c) => k.ringkasan[c] > 0).map((c) => (
                              <span key={c} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-1.5 py-0.5 text-muted">
                                <span className={cn("size-1.5 rounded-full", KATEGORI_BED[c].dot)} />
                                {k.ringkasan[c]} {KATEGORI_BED[c].label.toLowerCase()}
                              </span>
                            ))}
                            {k.terisi_l + k.terisi_p > 0 && (
                              <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-muted" title="Jenis kelamin penghuni kamar saat ini">
                                L {k.terisi_l} / P {k.terisi_p}
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-1.5">
                          {k.beds.map((b) => {
                            const c = cek(b);
                            const dipilih = b.id === value;
                            const ditahanLain = Boolean(b.tahan && Number(b.tahan.pengguna_id) !== Number(user?.id));
                            return (
                              <button
                                key={b.id}
                                type="button"
                                role="radio"
                                aria-checked={dipilih}
                                disabled={!c.bisa && !dipilih}
                                title={c.alasan}
                                onClick={() => void pilih(b, k, u)}
                                className={cn(
                                  "flex min-h-11 min-w-0 flex-col justify-center rounded-md border-2 px-2 py-1 text-left text-xs transition-colors disabled:cursor-not-allowed",
                                  KATEGORI_BED[b.kategori].chip,
                                  !c.bisa && !dipilih && "opacity-60",
                                  dipilih && "border-primary-600 bg-primary-soft text-primary-700 ring-2 ring-primary-600/30 dark:text-primary-200",
                                )}
                              >
                                <span className="flex items-center gap-1 font-bold">
                                  {ditahanLain ? <Lock className="size-3 shrink-0" /> : <span className={cn("size-1.5 shrink-0 rounded-full", KATEGORI_BED[b.kategori].dot)} />}
                                  <span className="truncate">{b.kode}</span>
                                </span>
                                <span className="truncate text-[11px] font-medium opacity-90">
                                  {dipilih ? (tahan.menahan ? "Menahan…" : "Dipilih Anda") : ditahanLain ? `Dipilih ${b.tahan?.nama ?? "petugas"}` : (c.alasan ?? "Siap")}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Status pilihan */}
      {(tahan.galat || terpilihHilang || terpilih) && (
        <div className="space-y-2 border-t border-border p-3">
          {tahan.galat && <Alert tone="danger">{tahan.galat}</Alert>}
          {terpilihHilang && !tahan.galat ? (
            <Alert tone="warning" title="Bed yang dipilih sudah tidak tersedia">
              Bed ini baru saja diambil / ditahan petugas lain atau statusnya berubah. Pilih bed lain.
            </Alert>
          ) : (
            terpilih && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <ShieldAlert className="size-4 text-primary-600" />
                <b>
                  {terpilih.unit.nama} · {terpilih.kamar.nama} — {terpilih.kode}
                </b>
                <span className="text-muted">
                  {terpilih.kamar.kelas_nama} · {rupiah(terpilih.kamar.tarif_harian)}/hari
                </span>
                {terpilihBed?.tahan && Number(terpilihBed.tahan.pengguna_id) === Number(user?.id) && (
                  <span className="text-xs text-subtle">· ditahan untuk Anda ± {sisaTahan(terpilihBed.tahan.sisa_detik)} (diperpanjang otomatis)</span>
                )}
              </p>
            )
          )}
        </div>
      )}
    </div>
  );
}
