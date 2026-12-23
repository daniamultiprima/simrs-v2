"use client";

/**
 * PEMILIH DOKTER PENDAFTARAN — rawat jalan (jadwal praktik poli hari ini) & IGD (dokter jaga).
 *
 * Data: GET /kunjungan/dokter-tersedia?jenis=RJ|IGD (lihat backend kunjungan.dokter.js) — sudah
 * memperhitungkan jam praktik, sisa kuota, kehadiran dokter (cuti / tidak praktik / dinas luar, event
 * `jadwal.berubah`) & cuti SDM. Diperbarui realtime lewat room `display:jadwal` + polling 60 dtk.
 *
 * Aturan pilih:
 *  - Bawaan hanya dokter yang BISA dipilih: sedang praktik / belum mulai (RJ, kuota masih ada) atau
 *    sedang / akan jaga (IGD). Ringkas, bisa dicari (nama / poli / spesialisasi), dikelompokkan per poli.
 *  - "Tampilkan di luar jadwal" membuka dokter yang sesinya selesai, kuotanya penuh, atau cuti —
 *    memilihnya memberi PERINGATAN & mendaftar dengan `abaikan_kuota` (RJ).
 *  - "Pilih manual" untuk dokter / poli yang tidak berjadwal hari ini (sama dengan centang
 *    "di luar jadwal / kuota" versi lama).
 *  - Keyboard: ketik untuk mencari, ↑/↓ memindah sorotan, Enter memilih.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, ChevronDown, ChevronUp, Search, UserCog, X } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { ID } from "@/lib/types";
import { useSocketEvent } from "@/hooks/use-socket";
import { inputBase } from "@/components/ui/input";
import { Badge, type Tone } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";

export type StatusDokter = "PRAKTIK" | "BELUM_MULAI" | "TANPA_JADWAL" | "SELESAI" | "CUTI" | "TIDAK_PRAKTIK" | "DINAS_LUAR";

export type DokterTersedia = {
  unit_id: ID;
  unit_nama: string;
  nakes_id: ID;
  nama: string | null;
  spesialisasi: string | null;
  jadwal_id: ID | null;
  jam_mulai: string | null;
  jam_selesai: string | null;
  sesi: string[];
  status: StatusDokter;
  keterangan: string | null;
  sumber: "JADWAL" | "SHIFT" | "UNIT";
  kuota: number | null;
  sisa: number | null;
  penuh: boolean;
  tersedia: boolean;
};

export type DataDokterTersedia = { jenis: "RJ" | "IGD"; tanggal: string; jam: string; hari_libur: string | null; dokter: DokterTersedia[] };

export function useDokterTersedia(jenis: "RJ" | "IGD") {
  const qc = useQueryClient();
  // Kehadiran / jadwal / kuota berubah (event jadwal.berubah, kehadiran.berubah, kunjungan.dibuat) → muat ulang.
  useSocketEvent("display:jadwal", "display:refresh", () => qc.invalidateQueries({ queryKey: ["kunjungan", "dokter-tersedia"] }));
  return useQuery({
    queryKey: ["kunjungan", "dokter-tersedia", jenis],
    queryFn: ({ signal }) => api.get<DataDokterTersedia>("/kunjungan/dokter-tersedia", { jenis }, signal),
    refetchInterval: 60_000,
  });
}

/** Nilai terpilih yang dikendalikan wizard. */
export type DokterValue = { unit_id: ID | null; unit_nama: string; dokter_id: ID | null; dokter_nama: string; luar_jadwal: boolean };
/** Hasil pilih: `peringatan` diisi bila dokter di luar jadwal (ditampilkan di langkah konfirmasi). */
export type DokterPilihan = DokterValue & { peringatan: string };

/** Hanya dokter yang boleh dipilih sebagai dokter kunjungan (backend menolak profesi lain). */
const DOKTER_PARAMS = { profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] };

function statusInfo(d: DokterTersedia, jenis: "RJ" | "IGD"): { label: string; tone: Tone } {
  switch (d.status) {
    case "PRAKTIK":
      return { label: jenis === "IGD" ? "Sedang jaga" : "Praktik sekarang", tone: "success" };
    case "BELUM_MULAI":
      return { label: `Mulai ${d.jam_mulai}`, tone: "info" };
    case "TANPA_JADWAL":
      return { label: "Dokter IGD", tone: "neutral" };
    case "SELESAI":
      return { label: `Selesai ${d.jam_selesai}`, tone: "neutral" };
    case "CUTI":
      return { label: "Cuti", tone: "danger" };
    case "TIDAK_PRAKTIK":
      return { label: "Tidak praktik", tone: "danger" };
    case "DINAS_LUAR":
      return { label: "Dinas luar", tone: "danger" };
  }
}

/** Alasan dokter di luar jadwal (untuk peringatan). */
function alasanLuar(d: DokterTersedia, jenis: "RJ" | "IGD") {
  if (["CUTI", "TIDAK_PRAKTIK", "DINAS_LUAR"].includes(d.status))
    return `${d.nama ?? "Dokter"} berstatus ${statusInfo(d, jenis).label.toLowerCase()} hari ini${d.keterangan ? ` (${d.keterangan})` : ""}`;
  if (d.status === "SELESAI") return `Jam ${jenis === "IGD" ? "jaga" : "praktik"} ${d.nama ?? "dokter"} hari ini sudah selesai (${d.sesi.join(", ")})`;
  if (d.penuh) return `Kuota ${d.nama ?? "dokter"} hari ini sudah penuh (${d.kuota} pasien)`;
  return "";
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function DokterPicker({
  jenis,
  value,
  onChange,
  unitIgdId,
  peringatan,
}: {
  jenis: "RJ" | "IGD";
  value: DokterValue;
  onChange: (v: DokterPilihan) => void;
  /** Peringatan pilihan saat ini (dokter di luar jadwal) — ditampilkan di bawah dokter terpilih. */
  peringatan?: string;
  /** IGD: batasi ke unit IGD terpilih. */
  unitIgdId?: ID | null;
}) {
  const { data, isLoading, isError, refetch } = useDokterTersedia(jenis);
  const [q, setQ] = useState("");
  const [poli, setPoli] = useState<ID | "SEMUA">("SEMUA");
  const [tampilLuar, setTampilLuar] = useState(false);
  const [manual, setManual] = useState(false);
  const [aktif, setAktif] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const kosong: DokterPilihan = { unit_id: jenis === "IGD" ? value.unit_id : null, unit_nama: jenis === "IGD" ? value.unit_nama : "", dokter_id: null, dokter_nama: "", luar_jadwal: false, peringatan: "" };

  const semua = useMemo(() => {
    const rows = data?.dokter ?? [];
    return jenis === "IGD" && unitIgdId ? rows.filter((d) => d.unit_id === unitIgdId) : rows;
  }, [data, jenis, unitIgdId]);

  const daftarPoli = useMemo(() => {
    const m = new Map<ID, { unit_id: ID; unit_nama: string; n: number }>();
    for (const d of semua) {
      const p = m.get(d.unit_id) ?? { unit_id: d.unit_id, unit_nama: d.unit_nama, n: 0 };
      if (d.tersedia) p.n++;
      m.set(d.unit_id, p);
    }
    return [...m.values()].sort((a, b) => a.unit_nama.localeCompare(b.unit_nama));
  }, [semua]);

  const cocok = useMemo(() => {
    const kata = norm(q).split(/\s+/).filter(Boolean);
    return semua.filter((d) => {
      if (jenis === "RJ" && poli !== "SEMUA" && d.unit_id !== poli) return false;
      if (!kata.length) return true;
      const teks = norm(`${d.nama ?? ""} ${d.unit_nama} ${d.spesialisasi ?? ""}`);
      return kata.every((k) => teks.includes(k));
    });
  }, [semua, q, poli, jenis]);

  const tersedia = cocok.filter((d) => d.tersedia);
  const luar = cocok.filter((d) => !d.tersedia);
  // Pencarian tanpa hasil di daftar tersedia → tampilkan yang di luar jadwal agar petugas tahu alasannya.
  const bukaLuar = tampilLuar || (q.length > 0 && tersedia.length === 0 && luar.length > 0);

  /** Kelompok tampil (per poli untuk RJ) — urutan baris = urutan navigasi keyboard. */
  const kelompok = useMemo(() => {
    const groups: { key: string; judul: string; luar: boolean; rows: DokterTersedia[] }[] = [];
    const tambah = (rows: DokterTersedia[], isLuar: boolean) => {
      if (isLuar) {
        if (rows.length) groups.push({ key: "luar", judul: "Di luar jadwal", luar: true, rows });
        return;
      }
      if (jenis === "IGD") {
        const jaga = rows.filter((d) => d.sumber !== "UNIT");
        const unit = rows.filter((d) => d.sumber === "UNIT");
        if (jaga.length) groups.push({ key: "jaga", judul: "Dokter jaga hari ini", luar: false, rows: jaga });
        if (unit.length) groups.push({ key: "unit", judul: "Dokter IGD (jadwal jaga belum diatur)", luar: false, rows: unit });
        return;
      }
      const m = new Map<ID, DokterTersedia[]>();
      for (const d of rows) m.set(d.unit_id, [...(m.get(d.unit_id) ?? []), d]);
      for (const [unitId, list] of [...m.entries()].sort((a, b) => a[1][0].unit_nama.localeCompare(b[1][0].unit_nama)))
        groups.push({ key: `u${unitId}`, judul: list[0].unit_nama, luar: false, rows: list });
    };
    tambah(tersedia, false);
    if (bukaLuar) tambah(luar, true);
    return groups;
  }, [tersedia, luar, bukaLuar, jenis]);
  const urut = useMemo(() => kelompok.flatMap((g) => g.rows), [kelompok]);

  // Sorotan keyboard kembali ke baris pertama saat pencarian / filter berubah (lihat handler) & tetap dalam rentang.
  const sorot = Math.min(aktif, Math.max(0, urut.length - 1));
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${sorot}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sorot]);

  const terpilih = semua.find((d) => d.nakes_id === value.dokter_id && d.unit_id === value.unit_id) ?? null;

  const pilih = (d: DokterTersedia) => {
    if (terpilih && terpilih === d && jenis === "IGD") return onChange(kosong); // IGD: dokter opsional → klik ulang = kosongkan
    onChange({
      unit_id: d.unit_id,
      unit_nama: d.unit_nama,
      dokter_id: d.nakes_id,
      dokter_nama: d.nama ?? "",
      // Server hanya memeriksa jadwal/kuota untuk RJ; IGD tidak memakai kuota.
      luar_jadwal: jenis === "RJ" && !d.tersedia,
      peringatan: d.tersedia ? "" : alasanLuar(d, jenis),
    });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!urut.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAktif(Math.min(urut.length - 1, sorot + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAktif(Math.max(0, sorot - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const d = urut[sorot];
      if (d) pilih(d);
    }
  };

  // ---------------------------------------------------------------------------
  // Mode manual: dokter / poli tanpa jadwal hari ini.
  // ---------------------------------------------------------------------------
  if (manual) {
    return (
      <div className="space-y-3">
        <Alert tone="warning" title={jenis === "RJ" ? "Pendaftaran di luar jadwal / kuota" : "Dokter di luar jadwal jaga"}>
          {jenis === "RJ"
            ? "Dokter dipilih bebas tanpa memeriksa jadwal & kuota hari ini. Pastikan dokter memang bersedia menerima pasien."
            : "Pilih dokter lain bila dokter jaga berhalangan."}
        </Alert>
        <FormGrid cols={2}>
          {jenis === "RJ" && (
            <Field label="Poli" required>
              <Combobox
                endpoint="/master/unit/options"
                params={{ jenis: "POLI" }}
                value={value.unit_id}
                initialLabel={value.unit_nama}
                onChange={(v, o) => onChange({ ...value, unit_id: (v as number) ?? null, unit_nama: o?.label ?? "", luar_jadwal: true, peringatan: "Didaftarkan manual di luar jadwal / kuota dokter." })}
                placeholder="Pilih poli"
              />
            </Field>
          )}
          <Field label={jenis === "RJ" ? "Dokter" : "Dokter (opsional)"} required={jenis === "RJ"}>
            <Combobox
              endpoint="/master/nakes/options"
              params={DOKTER_PARAMS}
              value={value.dokter_id}
              initialLabel={value.dokter_nama}
              onChange={(v, o) =>
                onChange({
                  ...value,
                  dokter_id: (v as number) ?? null,
                  dokter_nama: o?.label ?? "",
                  luar_jadwal: jenis === "RJ",
                  peringatan: v ? (jenis === "RJ" ? "Didaftarkan manual di luar jadwal / kuota dokter." : "Dokter tidak terjadwal jaga IGD saat ini.") : "",
                })
              }
              placeholder="Cari dokter"
            />
          </Field>
        </FormGrid>
        <button
          type="button"
          className="text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300"
          onClick={() => {
            setManual(false);
            onChange(kosong);
          }}
        >
          ← Kembali ke daftar dokter {jenis === "IGD" ? "jaga" : "berjadwal"}
        </button>
      </div>
    );
  }

  if (isLoading) return <Spinner />;
  if (isError)
    return (
      <EmptyState
        title="Daftar dokter gagal dimuat"
        description="Periksa koneksi lalu coba lagi, atau pilih dokter secara manual."
        action={
          <div className="flex gap-2">
            <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => refetch()}>Coba lagi</button>
            <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => setManual(true)}>Pilih manual</button>
          </div>
        }
      />
    );

  return (
    <div className="space-y-3">
      {data?.hari_libur && (
        <Alert tone="info">Hari ini hari libur ({data.hari_libur}) — pastikan poli tetap buka.</Alert>
      )}

      {/* Pencarian + filter poli */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setAktif(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && q) {
                e.preventDefault();
                e.stopPropagation(); // jangan menutup drawer saat hanya menghapus pencarian
                setQ("");
                setAktif(0);
              } else onKey(e);
            }}
            placeholder={jenis === "RJ" ? "Cari dokter, poli, atau spesialisasi…" : "Cari dokter…"}
            aria-label="Cari dokter"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={urut[sorot] ? `${listId}-${sorot}` : undefined}
            autoComplete="off"
            className={cn(inputBase, "h-11 pl-9 [&::-webkit-search-cancel-button]:hidden")}
          />
        </div>
        {jenis === "RJ" && daftarPoli.length > 1 && (
          <div className="scrollbar-thin -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Filter poli">
            {[{ unit_id: "SEMUA" as const, unit_nama: "Semua poli", n: semua.filter((d) => d.tersedia).length }, ...daftarPoli].map((p) => (
              <button
                key={p.unit_id}
                type="button"
                aria-pressed={poli === p.unit_id}
                onClick={() => {
                  setPoli(p.unit_id);
                  setAktif(0);
                }}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors",
                  poli === p.unit_id ? "border-primary-600 bg-primary-600 text-white" : "border-border bg-surface text-muted hover:border-primary-300 hover:text-fg",
                )}
              >
                {p.unit_nama}
                <span className={cn("tabular rounded-full px-1.5 text-[10px]", poli === p.unit_id ? "bg-white/20" : "bg-surface-2")}>{p.n}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Dokter terpilih (tetap terlihat walau tersaring) */}
      {value.dokter_id && (
        <div className="flex items-center gap-3 rounded-xl border-2 border-primary-600 bg-primary-soft px-3 py-2">
          <Check className="size-4 shrink-0 text-primary-700 dark:text-primary-300" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">{value.dokter_nama || "Dokter"}</p>
            <p className="truncate text-xs text-muted">
              {value.unit_nama}
              {terpilih?.jam_mulai ? ` · ${terpilih.sesi.join(", ")}` : ""}
            </p>
          </div>
          {jenis === "IGD" && (
            <button type="button" onClick={() => onChange(kosong)} className="grid size-8 place-items-center rounded-lg text-subtle hover:bg-surface hover:text-fg" aria-label="Kosongkan dokter">
              <X className="size-4" />
            </button>
          )}
        </div>
      )}

      {peringatan && (
        <Alert tone="warning" title="Dokter di luar jadwal">
          {peringatan.replace(/\.$/, "")}. Pendaftaran tetap bisa dilanjutkan bila dokter bersedia menerima pasien.
        </Alert>
      )}

      {/* Daftar */}
      {urut.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">
          <CalendarClock className="mx-auto mb-2 size-6 text-subtle" />
          {q
            ? `Tidak ada dokter yang cocok dengan "${q}".`
            : jenis === "RJ"
              ? "Tidak ada dokter yang masih praktik hari ini."
              : "Belum ada dokter jaga IGD terjadwal saat ini."}
        </div>
      ) : (
        <div ref={listRef} id={listId} role="listbox" aria-label="Daftar dokter" className="scrollbar-thin max-h-[min(24rem,50vh)] overflow-y-auto rounded-xl border border-border">
          {kelompok.map((g) => {
            return (
              <div key={g.key} role="group" aria-label={g.judul}>
                <p className={cn("sticky top-0 z-1 flex items-center justify-between border-b border-border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide backdrop-blur", g.luar ? "bg-warning-soft/90 text-warning" : "bg-surface-2/95 text-subtle")}>
                  <span className="truncate">{g.judul}</span>
                  <span className="tabular">{g.rows.length}</span>
                </p>
                <ul className="divide-y divide-border">
                  {g.rows.map((d) => {
                    const idx = urut.indexOf(d);
                    const st = statusInfo(d, jenis);
                    const active = value.dokter_id === d.nakes_id && value.unit_id === d.unit_id;
                    const lencana = (
                      <>
                        <Badge tone={st.tone}>{st.label}</Badge>
                        {d.kuota != null && (
                          <Badge tone={d.penuh ? "danger" : (d.sisa ?? 0) <= 5 ? "warning" : "neutral"} className="tabular">
                            {d.penuh ? "Penuh" : `Sisa ${d.sisa}/${d.kuota}`}
                          </Badge>
                        )}
                      </>
                    );
                    return (
                      <li key={`${d.unit_id}-${d.nakes_id}`}>
                        <button
                          type="button"
                          id={`${listId}-${idx}`}
                          data-idx={idx}
                          role="option"
                          aria-selected={active}
                          onClick={() => pilih(d)}
                          onMouseEnter={() => setAktif(idx)}
                          className={cn(
                            "flex min-h-13 w-full items-center gap-3 px-3 py-2 text-left transition-colors",
                            active ? "bg-primary-soft" : idx === sorot ? "bg-surface-2" : "hover:bg-surface-2",
                            !d.tersedia && !active && "opacity-75",
                          )}
                        >
                          <span className={cn("size-2.5 shrink-0 rounded-full", d.tersedia ? (d.status === "PRAKTIK" ? "bg-success" : "bg-info") : "bg-border-strong")} aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{d.nama ?? "(tanpa nama)"}</span>
                            <span className="block truncate text-xs text-muted">
                              {d.sesi.length ? d.sesi.join(", ") : "Jadwal jaga belum diatur"}
                              {/* Kelompok "di luar jadwal" mencampur poli → tampilkan nama poli per baris. */}
                              {g.luar && jenis === "RJ" ? ` · ${d.unit_nama}` : ""}
                              {d.spesialisasi ? ` · ${d.spesialisasi}` : ""}
                              {d.sumber === "SHIFT" ? " · jadwal dinas" : ""}
                            </span>
                            {/* Layar sempit: status & kuota di baris ketiga agar nama dokter tidak terpotong. */}
                            <span className="mt-1 flex flex-wrap gap-1 sm:hidden">{lencana}</span>
                          </span>
                          <span className="hidden shrink-0 items-center gap-1 sm:flex">{lencana}</span>
                          {active && <Check className="size-4 shrink-0 text-primary-700 dark:text-primary-300" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {/* Kontrol di luar jadwal */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        {luar.length > 0 ? (
          <button type="button" onClick={() => setTampilLuar((v) => !v)} className="inline-flex items-center gap-1 font-semibold text-muted hover:text-fg" aria-expanded={bukaLuar}>
            {bukaLuar ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            {bukaLuar ? "Sembunyikan" : "Tampilkan"} di luar jadwal ({luar.length})
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => {
            setManual(true);
            onChange({ ...kosong, luar_jadwal: jenis === "RJ" });
          }}
          className="inline-flex items-center gap-1 font-semibold text-primary-700 hover:underline dark:text-primary-300"
        >
          <UserCog className="size-4" /> {jenis === "RJ" ? "Dokter tidak ada? Pilih manual" : "Dokter lain"}
        </button>
      </div>
      <p className="hidden text-xs text-subtle sm:block">Ketik untuk mencari · ↑/↓ pilih · Enter tetapkan</p>
    </div>
  );
}
