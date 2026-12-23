"use client";

/**
 * RAWAT INAP — peta bed (bed board) & daftar pasien dirawat.
 *
 * Peta bed: dikelompokkan per ruang rawat (atau per kelas) → kamar → bed, disaring per ruang, kelas,
 * status, dan teks (nama pasien / No. RM / kode bed). Kartu kamar mengalir dalam grid responsif
 * (beberapa kamar per baris di layar lebar, satu kolom di tablet/ponsel) sehingga tidak ada tumpang
 * tindih di 1366/1440/1920 maupun tablet.
 *
 * Warna bed (sama dengan Manajemen Bed & dialog admisi): hijau = siap, biru = terisi, oranye = kotor
 * (menunggu dibersihkan), sian = sedang dibersihkan, ungu = dipesan, abu = rusak. Bed yang sedang
 * dipilih petugas di dialog admisi/pindah diberi tanda gembok "Dipilih <nama>".
 * Klik bed terisi → buka rekam medis; bed siap → admisi pasien. Menu ⋮ → pindah bed / ubah status.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import Link from "next/link";
import { ArrowRightLeft, BedDouble, ClipboardList, DoorOpen, Lock, MoreVertical, Plus, RefreshCw, ShieldAlert, Sparkles, TriangleAlert, Wrench } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { errorMessage } from "@/lib/api";
import { rupiah, toInputDate, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useBedBoard, usePasienDirawat, useRawatInapMutations, type Bed, type BedStatus, type KamarBoard, type KategoriBed, type PasienDirawat, type UnitBoard } from "./api";
import { KATEGORI_BED, URUT_KATEGORI, kategoriDari } from "./bed-status";
import { AdmitDialog } from "./admit-dialog";
import { PindahBedDialog } from "./pindah-bed-dialog";
import { IndikatorPanggilanBed, PanggilanAktifPanel } from "@/features/perangkat/panggilan-aktif";
import { useNurseCallAktif } from "@/features/perangkat/api";

const LABEL_STATUS: Record<BedStatus, string> = { KOSONG: "Kosong / siap", TERISI: "Terisi", DIBERSIHKAN: "Dibersihkan", DIPESAN: "Dipesan", RUSAK: "Rusak" };
const IZIN_NURSE_CALL = ["nurse_call.lihat", "nurse_call.tanggapi", "nurse_call.laporan", "nurse_call.kelola"];

type Hitung = Record<KategoriBed | "total", number>;
const hitungKosong = (): Hitung => ({ total: 0, siap: 0, terisi: 0, kotor: 0, dibersihkan: 0, dipesan: 0, rusak: 0 });
const kategoriBed = (b: Bed) => kategoriDari(b.status, b.kebersihan, Boolean(b.kunjungan_id));
const umurPendek = (tgl: string) => umur(tgl).split(" ").slice(0, 2).join(" ");
const hariIni = () => toInputDate();

type KamarTampil = KamarBoard & { unit_nama: string; hitung: Hitung };
type Grup = { key: string; judul: string; sub?: string; hitung: Hitung; kamar: KamarTampil[] };

export function BedBoardPage() {
  const router = useRouter();
  const { can, user } = useAuth();
  const [tab, setTab] = useState("peta");
  const [q, setQ] = useState("");
  const [f, setF] = useState({ unit: "", kelas: "", kategori: "" as KategoriBed | "", cari: "", grup: "ruang" as "ruang" | "kelas" });
  const board = useBedBoard();
  const pasien = usePasienDirawat(q);
  const { status } = useRawatInapMutations();
  const [admit, setAdmit] = useState<{ open: boolean; bedId?: number }>({ open: false });
  const [pindah, setPindah] = useState<{ kid: number; bed?: string | null } | null>(null);
  const kelolaBed = can("rawat_inap.kelola_bed");
  const panggilan = useNurseCallAktif(can(...IZIN_NURSE_CALL));
  const bedDipanggil = useMemo(() => new Set((panggilan.data?.rows ?? []).map((r) => r.tempat_tidur_id)), [panggilan.data]);

  useSocketEvent("unit:RI", "bed:update", () => {
    board.refetch();
    pasien.refetch();
  });
  // Tahanan bed (petugas lain sedang memilih bed di dialog) — cukup segarkan peta.
  useSocketEvent("unit:RI", "bed:tahan", () => board.refetch());

  const setStatus = async (bed: Bed, s: BedStatus) => {
    try {
      await status.mutateAsync({ id: bed.id, status: s });
      toast.success(`Bed ${bed.kode} → ${LABEL_STATUS[s]}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const units = board.data?.units;
  const kelasList = useMemo(() => [...new Map((units ?? []).flatMap((u) => u.kamar.map((k) => [k.kelas_id, k.kelas_nama] as const))).entries()], [units]);

  // Hitungan keseluruhan (semua ruang, tanpa saringan) untuk kartu ringkasan & chip status.
  const total = useMemo(() => {
    const h = hitungKosong();
    for (const u of units ?? []) for (const k of u.kamar) for (const b of k.beds) {
      h.total += 1;
      h[kategoriBed(b)] += 1;
    }
    return h;
  }, [units]);

  // Saring & kelompokkan.
  const grup = useMemo<Grup[]>(() => {
    const kata = f.cari.trim().toLowerCase();
    const cocokBed = (b: Bed) => {
      if (f.kategori && kategoriBed(b) !== f.kategori) return false;
      if (!kata) return true;
      return [b.kode, b.pasien?.nama, b.pasien?.no_rm, b.no_registrasi, b.dokter_nama].some((v) => v && String(v).toLowerCase().includes(kata));
    };
    const map = new Map<string, Grup>();
    for (const u of (units ?? []) as UnitBoard[]) {
      if (f.unit && String(u.id) !== f.unit) continue;
      for (const k of u.kamar) {
        if (f.kelas && String(k.kelas_id) !== f.kelas) continue;
        const cocokKamar = kata && `${k.nama} ${k.kode}`.toLowerCase().includes(kata);
        const beds = cocokKamar && !f.kategori ? k.beds : k.beds.filter(cocokBed);
        if (!beds.length) continue;
        const hitung = hitungKosong();
        for (const b of k.beds) {
          hitung.total += 1;
          hitung[kategoriBed(b)] += 1;
        }
        const key = f.grup === "kelas" ? `k${k.kelas_id}` : `u${u.id}`;
        if (!map.has(key)) map.set(key, { key, judul: f.grup === "kelas" ? k.kelas_nama : u.nama, sub: f.grup === "kelas" ? undefined : u.jenis, hitung: hitungKosong(), kamar: [] });
        const g = map.get(key)!;
        for (const c of [...URUT_KATEGORI, "total"] as const) g.hitung[c] += hitung[c];
        g.kamar.push({ ...k, beds, unit_nama: u.nama, hitung });
      }
    }
    return [...map.values()];
  }, [units, f]);

  const adaSaringan = Boolean(f.unit || f.kelas || f.kategori || f.cari);

  return (
    <>
      <PageHeader
        title="Rawat Inap"
        description="Peta ketersediaan tempat tidur & pasien yang sedang dirawat — diperbarui langsung."
        actions={
          <>
            {can("bed.lihat") && (
              <Link href="/rawat-inap/manajemen-bed" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-semibold text-fg hover:bg-surface-2">
                <ClipboardList className="size-4" /> Manajemen bed
              </Link>
            )}
            <Button variant="outline" size="sm" icon={<RefreshCw className={cn(board.isFetching && "animate-spin")} />} onClick={() => board.refetch()}>
              Muat ulang
            </Button>
            {kelolaBed && (
              <Button size="sm" icon={<Plus />} onClick={() => setAdmit({ open: true })}>
                Admisi Pasien
              </Button>
            )}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-6">
        <StatCard label="Total bed" value={board.data ? total.total : "-"} icon={<BedDouble />} />
        <StatCard label="Terisi" value={board.data ? total.terisi : "-"} tone="info" hint={`BOR ${board.data?.bor ?? 0}%`} icon={<BedDouble />} />
        <StatCard label="Siap pakai" value={board.data ? total.siap : "-"} tone="success" icon={<Sparkles />} />
        <StatCard label="Kotor / dibersihkan" value={board.data ? `${total.kotor} / ${total.dibersihkan}` : "-"} tone="warning" icon={<Wrench />} />
        <StatCard label="Dipesan" value={board.data ? total.dipesan : "-"} tone="accent" icon={<ShieldAlert />} />
        <StatCard label="Rusak" value={board.data ? total.rusak : "-"} tone="danger" icon={<TriangleAlert />} />
      </div>

      <PanggilanAktifPanel room="unit:RI" className="mb-6" />

      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "peta", label: "Peta Bed", icon: <BedDouble /> },
          { value: "pasien", label: "Pasien Dirawat", badge: total.terisi ? <Badge tone="primary">{total.terisi}</Badge> : null },
        ]}
      >
        <TabPanel value="peta">
          {board.error ? (
            <ErrorState message={errorMessage(board.error)} onRetry={board.refetch} />
          ) : board.isLoading ? (
            <Skeleton className="h-72 w-full rounded-2xl" />
          ) : !units?.length ? (
            <EmptyState icon={<BedDouble />} title="Belum ada ruang rawat inap" description="Tambahkan unit, kamar, dan tempat tidur di Master Data." />
          ) : (
            <div className="space-y-5">
              {/* Saringan */}
              <Card padded={false}>
                <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto]">
                  <Select aria-label="Ruang" value={f.unit} onChange={(e) => setF((p) => ({ ...p, unit: e.target.value }))} placeholder="Semua ruang" options={units.map((u) => ({ value: String(u.id), label: u.nama }))} />
                  <Select aria-label="Kelas" value={f.kelas} onChange={(e) => setF((p) => ({ ...p, kelas: e.target.value }))} placeholder="Semua kelas" options={kelasList.map(([v, l]) => ({ value: String(v), label: l }))} />
                  <SearchInput value={f.cari} onChange={(cari) => setF((p) => ({ ...p, cari }))} placeholder="Cari pasien / No. RM / kode bed / kamar" />
                  <Select aria-label="Kelompokkan" value={f.grup} onChange={(e) => setF((p) => ({ ...p, grup: e.target.value as "ruang" | "kelas" }))} options={[{ value: "ruang", label: "Per ruang rawat" }, { value: "kelas", label: "Per kelas" }]} />
                </div>
                {/* Legenda = saringan status (klik untuk menyaring) */}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-2.5" role="group" aria-label="Saring status bed">
                  <button
                    type="button"
                    onClick={() => setF((p) => ({ ...p, kategori: "" }))}
                    aria-pressed={!f.kategori}
                    className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold", !f.kategori ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border text-muted hover:bg-surface-2")}
                  >
                    Semua <span className="tabular">{total.total}</span>
                  </button>
                  {URUT_KATEGORI.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setF((p) => ({ ...p, kategori: p.kategori === c ? "" : c }))}
                      aria-pressed={f.kategori === c}
                      className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold", f.kategori === c ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border text-muted hover:bg-surface-2")}
                    >
                      <span className={cn("size-2.5 rounded-full", KATEGORI_BED[c].dot)} /> {KATEGORI_BED[c].label} <span className="tabular">{total[c]}</span>
                    </button>
                  ))}
                  <span className="inline-flex items-center gap-1 px-1 text-xs text-subtle">
                    <Lock className="size-3" /> sedang dipilih petugas lain
                  </span>
                  {adaSaringan && (
                    <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={() => setF((p) => ({ ...p, unit: "", kelas: "", kategori: "", cari: "" }))}>
                      Hapus saringan
                    </Button>
                  )}
                </div>
              </Card>

              {!grup.length ? (
                <EmptyState icon={<BedDouble />} title="Tidak ada bed yang cocok" description="Ubah atau hapus saringan." />
              ) : (
                grup.map((g) => (
                  <section key={g.key} aria-label={g.judul}>
                    <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                      <h2 className="text-base font-bold">{g.judul}</h2>
                      <BarHitung h={g.hitung} />
                      <span className="text-xs text-muted">
                        <b className="text-success">{g.hitung.siap}</b> siap · <b className="text-fg">{g.hitung.terisi}</b>/{g.hitung.total} terisi
                        {g.hitung.kotor + g.hitung.dibersihkan > 0 && (
                          <>
                            {" "}· <b className="text-warning">{g.hitung.kotor + g.hitung.dibersihkan}</b> kotor
                          </>
                        )}
                        {g.hitung.dipesan > 0 && <> · {g.hitung.dipesan} dipesan</>}
                      </span>
                    </header>
                    <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,22rem),1fr))]">
                      {g.kamar.map((km) => (
                        <KamarPanel
                          key={km.id}
                          km={km}
                          tampilUnit={f.grup === "kelas"}
                          kelolaBed={kelolaBed}
                          userId={user?.id ?? null}
                          bedDipanggil={bedDipanggil}
                          onBuka={(b) => router.push(`/kunjungan/${b.kunjungan_id}`)}
                          onAdmit={(b) => setAdmit({ open: true, bedId: b.id })}
                          onPindah={(b) => setPindah({ kid: b.kunjungan_id!, bed: `${km.nama} — ${b.kode}` })}
                          onStatus={setStatus}
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </div>
          )}
        </TabPanel>

        <TabPanel value="pasien">
          <Card padded={false}>
            <div className="border-b border-border p-4">
              <SearchInput value={q} onChange={setQ} placeholder="Cari nama / No. RM / No. registrasi" />
            </div>
            <DataTable<PasienDirawat>
              rows={pasien.data}
              loading={pasien.isLoading}
              error={pasien.error ? errorMessage(pasien.error) : null}
              rowKey={(p) => p.id}
              onRowClick={(p) => router.push(`/kunjungan/${p.id}`)}
              columns={[
                { key: "bed", header: "Ruang / Bed", cell: (p) => (<div><p className="font-semibold">{p.bed_nama ?? "-"}</p><p className="text-xs text-muted">{p.unit_nama} · {p.kelas_nama}</p></div>) },
                { key: "pasien", header: "Pasien", cell: (p) => (<div><p className="flex items-center gap-1.5 font-bold">{p.pasien_nama}{p.alergi && <TriangleAlert className="size-3.5 text-danger" />}</p><p className="text-xs text-muted">RM {p.no_rm} · {p.jenis_kelamin} · {umur(p.tanggal_lahir)}</p></div>) },
                { key: "dpjp", header: "DPJP", cell: (p) => p.dokter_nama ?? "-", hideOnMobile: true },
                { key: "penjamin", header: "Penjamin", cell: (p) => <Badge tone={p.penjamin_jenis === "BPJS" ? "success" : "neutral"}>{p.penjamin_nama}</Badge>, hideOnMobile: true },
                { key: "los", header: "Lama rawat", align: "right", cell: (p) => <span className="tabular font-semibold">{p.los_hari} hari</span> },
                {
                  key: "biaya",
                  header: "Biaya / Deposit",
                  align: "right",
                  hideOnMobile: true,
                  cell: (p) => {
                    const sisa = Math.round(Number(p.tagihan_sisa ?? 0));
                    const dep = Math.round(Number(p.deposit_saldo ?? 0));
                    return (
                      <div className="tabular text-right">
                        <p className="font-semibold">{rupiah(sisa)}</p>
                        <p className={dep > 0 ? (dep < sisa ? "text-xs font-semibold text-warning" : "text-xs text-success") : "text-xs text-muted"}>Deposit {rupiah(dep)}</p>
                      </div>
                    );
                  },
                },
                {
                  key: "aksi",
                  header: "",
                  align: "right",
                  cell: (p) =>
                    kelolaBed ? (
                      <Button variant="ghost" size="sm" icon={<ArrowRightLeft />} onClick={(e) => { e.stopPropagation(); setPindah({ kid: p.id, bed: p.bed_nama }); }}>
                        Pindah
                      </Button>
                    ) : null,
                },
              ]}
              empty={<EmptyState icon={<BedDouble />} title="Tidak ada pasien dirawat" />}
            />
          </Card>
        </TabPanel>
      </Tabs>

      <AdmitDialog open={admit.open} onOpenChange={(o) => setAdmit((a) => ({ ...a, open: o }))} defaults={{ bedId: admit.bedId }} />
      {pindah && <PindahBedDialog open onOpenChange={(o) => !o && setPindah(null)} kunjunganId={pindah.kid} bedSekarang={pindah.bed} />}
    </>
  );
}

/** Bar proporsi status (terisi/siap/kotor/...) — ringkas, untuk judul grup & kamar. */
function BarHitung({ h, className }: { h: Hitung; className?: string }) {
  if (!h.total) return null;
  return (
    <span
      className={cn("flex h-2 w-28 overflow-hidden rounded-full bg-surface-3", className)}
      role="img"
      aria-label={URUT_KATEGORI.map((c) => `${KATEGORI_BED[c].label} ${h[c]}`).join(", ")}
    >
      {(["terisi", "siap", "kotor", "dibersihkan", "dipesan", "rusak"] as KategoriBed[]).map((c) =>
        h[c] > 0 ? <span key={c} className={KATEGORI_BED[c].dot} style={{ width: `${(h[c] / h.total) * 100}%` }} /> : null,
      )}
    </span>
  );
}

function KamarPanel({
  km,
  tampilUnit,
  kelolaBed,
  userId,
  bedDipanggil,
  onBuka,
  onAdmit,
  onPindah,
  onStatus,
}: {
  km: KamarTampil;
  tampilUnit: boolean;
  kelolaBed: boolean;
  userId: number | null;
  bedDipanggil: Set<number | null>;
  onBuka: (b: Bed) => void;
  onAdmit: (b: Bed) => void;
  onPindah: (b: Bed) => void;
  onStatus: (b: Bed, s: BedStatus) => void;
}) {
  const penuh = km.hitung.siap + km.hitung.dipesan === 0;
  return (
    <Card padded={false} className="flex min-w-0 flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 font-semibold">
            <span className="truncate">{km.nama}</span>
            <Badge tone="info">{km.kelas_nama}</Badge>
            {km.is_isolasi ? <Badge tone="danger">Isolasi</Badge> : null}
            {km.peruntukan_jk && km.peruntukan_jk !== "CAMPUR" ? <Badge tone="neutral">{km.peruntukan_jk === "L" ? "Laki-laki" : "Perempuan"}</Badge> : null}
          </p>
          <p className="truncate text-xs text-subtle">
            {tampilUnit ? `${km.unit_nama} · ` : ""}
            {rupiah(km.tarif_harian)}/hari
          </p>
        </div>
        <div className="shrink-0 text-right">
          {penuh ? <Badge tone="danger">Penuh</Badge> : <Badge tone="success">{km.hitung.siap} siap</Badge>}
          <p className="mt-1 text-[11px] text-subtle tabular">
            {km.hitung.terisi}/{km.hitung.total} terisi
          </p>
        </div>
      </div>
      <div className="grid content-start gap-2 p-2.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,8.75rem),1fr))]">
        {km.beds.map((bed) => (
          <BedTile
            key={bed.id}
            bed={bed}
            kelolaBed={kelolaBed}
            userId={userId}
            adaPanggilan={bedDipanggil.has(bed.id)}
            onBuka={onBuka}
            onAdmit={onAdmit}
            onPindah={onPindah}
            onStatus={onStatus}
          />
        ))}
      </div>
    </Card>
  );
}

function BedTile({
  bed,
  kelolaBed,
  userId,
  adaPanggilan,
  onBuka,
  onAdmit,
  onPindah,
  onStatus,
}: {
  bed: Bed;
  kelolaBed: boolean;
  userId: number | null;
  adaPanggilan: boolean;
  onBuka: (b: Bed) => void;
  onAdmit: (b: Bed) => void;
  onPindah: (b: Bed) => void;
  onStatus: (b: Bed, s: BedStatus) => void;
}) {
  const kat = kategoriBed(bed);
  const st = KATEGORI_BED[kat];
  const terisi = Boolean(bed.kunjungan_id);
  const ditahanLain = Boolean(bed.tahan && Number(bed.tahan.pengguna_id) !== Number(userId));
  const bisaAdmit = kelolaBed && !terisi && (bed.status === "KOSONG" || bed.status === "DIPESAN") && !ditahanLain;
  const pulangHariIni = bed.order_pulang_at || (bed.estimasi_pulang && String(bed.estimasi_pulang).slice(0, 10) <= hariIni());
  const bisaKlik = terisi || bisaAdmit;

  return (
    <div className={cn("relative flex min-h-[6.5rem] min-w-0 flex-col rounded-lg border-2 transition-colors", st.tile, bisaKlik && "hover:shadow-soft", adaPanggilan && "pb-8")}>
      {/* Baris atas: kode & status + menu aksi (dalam alur, tidak menumpuk konten) */}
      <div className="flex items-center gap-1.5 px-2.5 pt-2">
        <span className={cn("size-2 shrink-0 rounded-full", st.dot)} />
        <span className="text-sm font-bold tracking-wide">{bed.kode}</span>
        <span className="min-w-0 truncate text-[11px] text-muted">{kat === "kotor" ? "Kotor" : kat === "dibersihkan" ? "Dibersihkan" : st.label}</span>
        {kelolaBed && (
          <Dropdown.Root>
            <Dropdown.Trigger className="-mr-1 ml-auto grid size-7 shrink-0 place-items-center rounded-md text-subtle hover:bg-surface hover:text-fg" aria-label={`Aksi bed ${bed.kode}`}>
              <MoreVertical className="size-4" />
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <Dropdown.Content align="end" className="z-50 min-w-44 rounded-xl border border-border bg-surface p-1 text-sm shadow-pop">
                {terisi ? (
                  <Dropdown.Item onSelect={() => onPindah(bed)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-surface-2">
                    <ArrowRightLeft className="size-4" /> Pindah bed
                  </Dropdown.Item>
                ) : (
                  (["KOSONG", "DIBERSIHKAN", "DIPESAN", "RUSAK"] as BedStatus[])
                    .filter((s) => s !== bed.status)
                    .map((s) => (
                      <Dropdown.Item key={s} onSelect={() => onStatus(bed, s)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 outline-none data-[highlighted]:bg-surface-2">
                        <span className={cn("size-2 rounded-full", KATEGORI_BED[kategoriDari(s)].dot)} /> Tandai {LABEL_STATUS[s].toLowerCase()}
                      </Dropdown.Item>
                    ))
                )}
              </Dropdown.Content>
            </Dropdown.Portal>
          </Dropdown.Root>
        )}
      </div>

      {/* Isi: klik → RME (terisi) / admisi (siap) */}
      <button
        type="button"
        className="flex min-w-0 flex-1 flex-col px-2.5 pb-2 pt-1 text-left disabled:cursor-default"
        disabled={!bisaKlik}
        onClick={() => (terisi ? onBuka(bed) : onAdmit(bed))}
        aria-label={terisi ? `Buka rekam medis ${bed.pasien?.nama ?? ""}` : bisaAdmit ? `Admisi pasien ke bed ${bed.kode}` : undefined}
      >
        {bed.pasien ? (
          <>
            <span className="flex min-w-0 items-center gap-1 text-sm font-bold leading-tight">
              <span className="line-clamp-2 break-words">{bed.pasien.nama}</span>
              {bed.pasien.alergi && <TriangleAlert className="size-3.5 shrink-0 text-danger" aria-label="Alergi" />}
            </span>
            <span className="mt-0.5 truncate text-xs text-muted">
              {bed.pasien.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan"} · {umurPendek(bed.pasien.tanggal_lahir)}
            </span>
            <span className="truncate text-[11px] tabular text-subtle">RM {bed.pasien.no_rm}</span>
            <span className="mt-auto flex min-w-0 flex-wrap items-center gap-1 pt-1.5">
              <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] font-semibold tabular text-fg">Hari ke-{bed.los_hari ?? 1}</span>
              {pulangHariIni && (
                <span className="inline-flex items-center gap-0.5 rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-accent-500">
                  <DoorOpen className="size-3" /> {bed.order_pulang_at ? "Order pulang" : "Pulang hari ini"}
                </span>
              )}
            </span>
            {bed.dokter_nama && <span className="mt-1 truncate text-[11px] text-subtle">{bed.dokter_nama}</span>}
          </>
        ) : (
          <span className="mt-auto flex flex-col gap-1 text-xs">
            {ditahanLain ? (
              <span className="inline-flex items-center gap-1 font-semibold text-fg">
                <Lock className="size-3.5 shrink-0" /> <span className="truncate">Dipilih {bed.tahan?.nama ?? "petugas lain"}</span>
              </span>
            ) : kat === "siap" ? (
              <span className="font-semibold text-success">{kelolaBed ? "+ Admisi pasien" : "Siap ditempati"}</span>
            ) : kat === "dipesan" ? (
              <span className="font-semibold text-violet-700 dark:text-violet-300">{kelolaBed ? "Dipesan · klik untuk admisi" : "Dipesan"}</span>
            ) : kat === "kotor" ? (
              <span className="font-semibold text-warning">Menunggu dibersihkan</span>
            ) : kat === "dibersihkan" ? (
              <span className="font-semibold text-info">Sedang dibersihkan</span>
            ) : (
              <span className="text-subtle">Tidak dapat dipakai</span>
            )}
            {bed.tahan && !ditahanLain && <span className="text-[11px] text-subtle">Sedang Anda pilih di dialog</span>}
          </span>
        )}
      </button>
      <IndikatorPanggilanBed bedId={bed.id} />
    </div>
  );
}
