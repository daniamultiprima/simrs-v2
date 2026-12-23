"use client";

/**
 * LAPORAN PROGNAS (Program Nasional STARKES — P1-16): SIGIZI (gizi buruk & stunting anak),
 * PKBRS (pelayanan KB di RS) dan PPRA (antibiotik). Ketiga sistem nasional tidak menyediakan API
 * publik untuk RS → laporan diunduh (XLSX/CSV, izin prognas.ekspor) untuk dientri/diteruskan.
 */
import { Suspense, useState } from "react";
import Link from "next/link";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { Baby, ChevronDown, FileDown, FileSpreadsheet, FileText, HeartHandshake, Pill, RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { PageHeader, Card, CardHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { KELUARAN_GIZI } from "@/features/gizi/api";
import { usePrognas, type JenisEkspor, type LaporanPrognas, type RekapGizi } from "./api";

const GYSSENS: Record<string, string> = {
  "0": "0 · Tepat/rasional", I: "I · Waktu tidak tepat", IIA: "IIA · Dosis tidak tepat", IIB: "IIB · Interval tidak tepat", IIC: "IIC · Rute tidak tepat",
  IIIA: "IIIA · Terlalu lama", IIIB: "IIIB · Terlalu singkat", IVA: "IVA · Ada yang lebih efektif", IVB: "IVB · Ada yang lebih aman", IVC: "IVC · Ada yang lebih murah",
  IVD: "IVD · Ada spektrum lebih sempit", V: "V · Tanpa indikasi", VI: "VI · Data tidak lengkap",
};
const LABEL_AWARE = { ACCESS: "Access", WATCH: "Watch", RESERVE: "Reserve", TANPA_KATEGORI: "Tanpa kategori" } as const;
const TONE_AWARE = { ACCESS: "success", WATCH: "warning", RESERVE: "danger", TANPA_KATEGORI: "neutral" } as const;

const KOLOM_GIZI: { key: keyof RekapGizi; label: string }[] = [
  { key: "balita", label: "Jumlah anak" },
  { key: "gizi_buruk", label: "Gizi buruk" },
  { key: "gizi_buruk_komplikasi", label: "Gizi buruk + komplikasi" },
  { key: "gizi_kurang", label: "Gizi kurang" },
  { key: "stunting", label: "Stunting" },
  { key: "sangat_pendek", label: "Sangat pendek" },
  { key: "rawat_inap", label: "Rawat inap" },
  { key: "rawat_jalan", label: "Rawat jalan" },
  { key: "laki", label: "L" },
  { key: "perempuan", label: "P" },
];

/** Rentang cepat (zona waktu lokal). */
function rentang(jenis: "bulan" | "bulan-lalu" | "tahun") {
  const now = new Date();
  if (jenis === "bulan") return { dari: toInputDate(new Date(now.getFullYear(), now.getMonth(), 1)), sampai: toInputDate(now) };
  if (jenis === "bulan-lalu") return { dari: toInputDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)), sampai: toInputDate(new Date(now.getFullYear(), now.getMonth(), 0)) };
  return { dari: toInputDate(new Date(now.getFullYear(), 0, 1)), sampai: toInputDate(now) };
}

export function PrognasPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Isi />
    </Suspense>
  );
}

function Isi() {
  const { can } = useAuth();
  const awal = rentang("bulan");
  const [f, setF] = useUrlState({ tab: "sigizi", dari: awal.dari, sampai: awal.sampai });
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(f.dari) && /^\d{4}-\d{2}-\d{2}$/.test(f.sampai) && f.dari <= f.sampai;
  const q = usePrognas({ dari: f.dari, sampai: f.sampai }, valid);
  const d = q.data;
  const bolehEkspor = can("prognas.ekspor");

  return (
    <div>
      <PageHeader
        title="Laporan PROGNAS"
        description="Program nasional STARKES: SIGIZI (gizi buruk & stunting anak), PKBRS (KB di rumah sakit), dan PPRA (penggunaan antibiotik)."
        actions={
          <Button variant="outline" icon={<RefreshCw />} onClick={() => q.refetch()} loading={q.isFetching && !q.isLoading} disabled={!valid}>
            Muat ulang
          </Button>
        }
      />

      <Card className="mb-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
          <div className="grid grid-cols-2 gap-3 sm:w-96">
            <Field label="Dari">
              <Input type="date" value={f.dari} max={f.sampai} onChange={(e) => setF({ dari: e.target.value })} />
            </Field>
            <Field label="Sampai">
              <Input type="date" value={f.sampai} min={f.dari} max={toInputDate()} onChange={(e) => setF({ sampai: e.target.value })} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={() => setF(rentang("bulan"))}>Bulan ini</Button>
            <Button size="sm" variant="ghost" onClick={() => setF(rentang("bulan-lalu"))}>Bulan lalu</Button>
            <Button size="sm" variant="ghost" onClick={() => setF(rentang("tahun"))}>Tahun ini</Button>
          </div>
          {d && <p className="text-xs text-subtle lg:ml-auto">Dihitung {tanggalJam(d.dibuat)}</p>}
        </div>
        {!valid && <p className="mt-2 text-xs font-medium text-danger">Rentang tanggal tidak valid (tanggal awal harus sebelum tanggal akhir).</p>}
      </Card>

      {q.isLoading ? (
        <Spinner label="Menghitung laporan…" />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} error={q.error} onRetry={q.refetch} />
      ) : !d ? null : (
        <>
          <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Anak gizi buruk" value={d.sigizi.total.gizi_buruk} hint={`${d.sigizi.total.gizi_buruk_komplikasi} dengan komplikasi`} icon={<Baby />} tone={d.sigizi.total.gizi_buruk ? "danger" : "success"} />
            <StatCard label="Anak stunting" value={d.sigizi.total.stunting} hint={`dari ${d.sigizi.total.balita} anak terdaftar`} icon={<Baby />} tone={d.sigizi.total.stunting ? "warning" : "success"} />
            <StatCard label="Pelayanan KB" value={d.pkbrs.pelayanan_total} hint={`${d.pkbrs.catatan_kb} catatan KB`} icon={<HeartHandshake />} tone="info" />
            <StatCard
              label="DDD/100 hari rawat"
              value={d.ppra.ddd_per_100 == null ? "—" : angka(d.ppra.ddd_per_100, 2)}
              hint={`Access ${d.ppra.aware.ACCESS.persen ?? "—"}% (target ≥ ${d.ppra.target_access_persen}%)`}
              icon={<Pill />}
              tone={d.ppra.aware.ACCESS.persen != null && d.ppra.aware.ACCESS.persen < d.ppra.target_access_persen ? "warning" : "primary"}
            />
          </div>

          <Tabs
            value={f.tab}
            onValueChange={(tab) => setF({ tab })}
            items={[
              { value: "sigizi", label: "SIGIZI (Gizi anak)", icon: <Baby /> },
              { value: "pkbrs", label: "PKBRS (KB)", icon: <HeartHandshake /> },
              { value: "ppra", label: "PPRA (Antibiotik)", icon: <Pill /> },
            ]}
          >
            <TabPanel value="sigizi">
              <TabSigizi d={d} bolehEkspor={bolehEkspor} bolehRegister={can("gizi.lihat", "gizi.kelola")} />
            </TabPanel>
            <TabPanel value="pkbrs">
              <TabPkbrs d={d} bolehEkspor={bolehEkspor} />
            </TabPanel>
            <TabPanel value="ppra">
              <TabPpra d={d} bolehEkspor={bolehEkspor} bolehPpra={can("ppra.lihat", "ppra.kelola", "ppra.evaluasi", "ppra.setujui")} />
            </TabPanel>
          </Tabs>
        </>
      )}
    </div>
  );
}

/** Tombol unduh (XLSX / CSV) satu jenis ekspor PROGNAS — izin prognas.ekspor. */
function TombolEkspor({ jenis, label, periode }: { jenis: JenisEkspor; label: string; periode: { dari: string; sampai: string } }) {
  const [busy, setBusy] = useState(false);
  const item = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2";
  const unduh = async (format: "xlsx" | "csv") => {
    setBusy(true);
    try {
      const nama = await downloadFromApi(`/prognas/ekspor/${jenis}`, { ...periode, format }, `prognas-${jenis}.${format}`);
      toast.success(`Berkas ${nama} diunduh`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <Button size="sm" variant="outline" icon={<FileDown />} iconRight={<ChevronDown />} loading={busy}>
          {label}
        </Button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-44 rounded-xl border border-border bg-surface p-1 shadow-pop">
          <Dropdown.Item className={item} onSelect={() => unduh("xlsx")}>
            <FileSpreadsheet className="size-4" /> Excel (.xlsx)
          </Dropdown.Item>
          <Dropdown.Item className={item} onSelect={() => unduh("csv")}>
            <FileText className="size-4" /> CSV (titik koma)
          </Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

const th = "border-b border-border bg-surface-2 px-3 py-2 text-left text-xs font-semibold text-muted";
const td = "border-b border-border px-3 py-2";

function TabSigizi({ d, bolehEkspor, bolehRegister }: { d: LaporanPrognas; bolehEkspor: boolean; bolehRegister: boolean }) {
  const s = d.sigizi;
  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="p-5 pb-0">
          <CardHeader
            title="Rekap gizi buruk & stunting per kelompok umur"
            description={`${s.pengukuran} pengukuran · ${s.total.balita} anak · periode ${tanggal(d.periode.dari)} s.d. ${tanggal(d.periode.sampai)}. Satu anak dihitung sekali (pengukuran terakhir); gizi buruk/stunting bila pernah memenuhi kriteria pada periode.`}
            actions={
              <>
                {bolehRegister && (
                  <Link href={`/gizi/kasus-anak?dari=${d.periode.dari}&sampai=${d.periode.sampai}`}>
                    <Button size="sm" variant="ghost">Buka register</Button>
                  </Link>
                )}
                {bolehEkspor && (
                  <>
                    <TombolEkspor jenis="sigizi-rekap" label="Rekap" periode={d.periode} />
                    <TombolEkspor jenis="sigizi-register" label="Register (per anak)" periode={d.periode} />
                  </>
                )}
              </>
            }
          />
        </div>
        {s.total.balita === 0 ? (
          <EmptyState title="Belum ada anak terdaftar pada periode ini" description="Data berasal dari menu Register Gizi Buruk & Stunting (nutrisionis/dokter anak)." />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[760px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className={th}>Kelompok umur</th>
                  {KOLOM_GIZI.map((k) => (
                    <th key={k.key} className={cn(th, "text-right")}>{k.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.per_umur.map((r) => (
                  <tr key={r.key}>
                    <td className={td}>{r.label}</td>
                    {KOLOM_GIZI.map((k) => (
                      <td key={k.key} className={cn(td, "tabular text-right", r[k.key] === 0 && "text-subtle")}>{angka(r[k.key])}</td>
                    ))}
                  </tr>
                ))}
                <tr className="font-bold">
                  <td className={td}>Total</td>
                  {KOLOM_GIZI.map((k) => (
                    <td key={k.key} className={cn(td, "tabular text-right")}>{angka(s.total[k.key])}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {s.total.balita > 0 && (
        <Card>
          <CardHeader title="Keluaran perawatan" description="Status pada pengukuran terakhir tiap anak." />
          <div className="flex flex-wrap gap-2">
            {KELUARAN_GIZI.map((k) => (
              <Badge key={k.value} tone={k.value === "MENINGGAL" && s.keluaran[k.value] ? "danger" : s.keluaran[k.value] ? "primary" : "neutral"}>
                {k.label}: {s.keluaran[k.value] ?? 0}
              </Badge>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function TabPkbrs({ d, bolehEkspor }: { d: LaporanPrognas; bolehEkspor: boolean }) {
  const p = d.pkbrs;
  return (
    <Card padded={false}>
      <div className="p-5 pb-0">
        <CardHeader
          title="Pelayanan KB di rumah sakit"
          description='Sumber: form "KIA & KB → Pelayanan KB" di rekam medis (kunjungan batal tidak dihitung). Total = pasca persalinan + pasca keguguran + interval.'
          actions={bolehEkspor && <TombolEkspor jenis="pkbrs" label="Unduh PKBRS" periode={d.periode} />}
        />
      </div>
      {p.catatan_kb === 0 && (
        <div className="px-5 pb-4">
          <Alert tone="info">Belum ada pelayanan KB tercatat pada periode ini.</Alert>
        </div>
      )}
      <div className="scrollbar-thin overflow-x-auto">
        <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className={cn(th, "w-12")}>No</th>
              <th className={th}>Metode kontrasepsi</th>
              {p.kolom.map((k) => (
                <th key={k.key} className={cn(th, "text-right")}>{k.label.replace("Pelayanan KB: ", "")}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.rows.map((r) => (
              <tr key={r.no} className={r.induk ? "font-bold" : undefined}>
                <td className={cn(td, "text-muted")}>{r.induk ? "" : r.no}</td>
                <td className={td}>{r.metode}</td>
                {p.kolom.map((k) => (
                  <td key={k.key} className={cn(td, "tabular text-right", r[k.key] === 0 && !r.induk && "text-subtle")}>{angka(r[k.key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function TabPpra({ d, bolehEkspor, bolehPpra }: { d: LaporanPrognas; bolehEkspor: boolean; bolehPpra: boolean }) {
  const p = d.ppra;
  const access = p.aware.ACCESS.persen;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Hari rawat (sensus)" value={angka(p.hari_rawat)} hint="Pasien rawat inap pada periode" />
        <StatCard label="Pasien mendapat antibiotik" value={angka(p.pasien_antibiotik)} hint="Kunjungan RI dengan antibiotik diserahkan" />
        <StatCard label="Total DDD" value={angka(p.total_ddd, 2)} hint={`${p.ddd_per_100 == null ? "—" : angka(p.ddd_per_100, 2)} DDD/100 hari rawat`} />
        <StatCard label="Evaluasi Gyssens tepat" value={p.gyssens.persen_tepat == null ? "—" : `${angka(p.gyssens.persen_tepat, 1)}%`} hint={`${p.gyssens.total} evaluasi kualitatif`} tone={p.gyssens.persen_tepat != null && p.gyssens.persen_tepat < 50 ? "warning" : "primary"} />
      </div>

      <Card>
        <CardHeader
          title="Proporsi AWaRe (berdasarkan DDD)"
          description={`Target WHO: kelompok Access ≥ ${p.target_access_persen}% dari total penggunaan antibiotik.`}
          actions={
            <>
              {bolehPpra && (
                <Link href="/farmasi/ppra">
                  <Button size="sm" variant="ghost">Buka modul PPRA</Button>
                </Link>
              )}
              {bolehEkspor && <TombolEkspor jenis="ppra" label="Unduh PPRA" periode={d.periode} />}
            </>
          }
        />
        {p.total_ddd > 0 ? (
          <>
            <div className="flex h-4 w-full overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`Access ${access ?? 0}%, Watch ${p.aware.WATCH.persen ?? 0}%, Reserve ${p.aware.RESERVE.persen ?? 0}%`}>
              <div className="bg-success" style={{ width: `${p.aware.ACCESS.persen ?? 0}%` }} />
              <div className="bg-warning" style={{ width: `${p.aware.WATCH.persen ?? 0}%` }} />
              <div className="bg-danger" style={{ width: `${p.aware.RESERVE.persen ?? 0}%` }} />
              <div className="bg-surface-3" style={{ width: `${p.aware.TANPA_KATEGORI.persen ?? 0}%` }} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {(Object.keys(LABEL_AWARE) as (keyof typeof LABEL_AWARE)[]).map((k) => (
                <Badge key={k} tone={TONE_AWARE[k]}>
                  {LABEL_AWARE[k]}: {p.aware[k].persen ?? 0}% · {angka(p.aware[k].ddd, 2)} DDD
                </Badge>
              ))}
            </div>
            {access != null && access < p.target_access_persen && (
              <Alert tone="warning" className="mt-3">Proporsi Access {access}% di bawah target {p.target_access_persen}%.</Alert>
            )}
          </>
        ) : (
          <p className="text-sm text-muted">Belum ada antibiotik rawat inap yang diserahkan pada periode ini.</p>
        )}
      </Card>

      {p.tidak_lengkap.length > 0 && (
        <Alert tone="warning" title={`${p.tidak_lengkap.length} antibiotik belum lengkap datanya — DDD/AWaRe tidak terhitung`}>
          {p.tidak_lengkap.map((t) => `${t.nama} (${t.kurang.join(", ")})`).join(" · ")}. Lengkapi di master obat / Formularium.
        </Alert>
      )}

      <Card padded={false}>
        <div className="p-5 pb-0">
          <CardHeader title="Kuantitas per antibiotik" description="Resep rawat inap berstatus diserahkan (sudah dikurangi retur)." />
        </div>
        {p.items.length === 0 ? (
          <EmptyState title="Tidak ada data penggunaan antibiotik" />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[820px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className={th}>Antibiotik</th>
                  <th className={th}>ATC</th>
                  <th className={th}>AWaRe</th>
                  <th className={th}>DDD WHO</th>
                  <th className={cn(th, "text-right")}>Jumlah</th>
                  <th className={cn(th, "text-right")}>Pasien</th>
                  <th className={cn(th, "text-right")}>DDD</th>
                  <th className={cn(th, "text-right")}>DDD/100 HR</th>
                </tr>
              </thead>
              <tbody>
                {p.items.map((i) => (
                  <tr key={i.barang_id}>
                    <td className={td}>
                      <p className="font-semibold">{i.nama}</p>
                      <p className="text-xs text-muted">{[i.kode, i.kekuatan].filter(Boolean).join(" · ")}</p>
                    </td>
                    <td className={cn(td, "tabular")}>{i.atc_kode ?? "—"}</td>
                    <td className={td}>{i.aware ? <Badge tone={TONE_AWARE[i.aware]}>{LABEL_AWARE[i.aware]}</Badge> : <Badge>—</Badge>}</td>
                    <td className={cn(td, "text-xs")}>{i.ddd_who ?? "—"}</td>
                    <td className={cn(td, "tabular text-right")}>{angka(i.qty)} {i.satuan ?? ""}</td>
                    <td className={cn(td, "tabular text-right")}>{angka(i.pasien)}</td>
                    <td className={cn(td, "tabular text-right")}>{i.jumlah_ddd == null ? "—" : angka(i.jumlah_ddd, 2)}</td>
                    <td className={cn(td, "tabular text-right")}>{i.ddd_per_100 == null ? "—" : angka(i.ddd_per_100, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Persetujuan antibiotik Reserve" description="Permintaan dibuat pada periode." />
          <div className="flex flex-wrap gap-2">
            <Badge tone="success">Disetujui: {p.permintaan.DISETUJUI}</Badge>
            <Badge tone="danger">Ditolak: {p.permintaan.DITOLAK}</Badge>
            <Badge tone="warning">Menunggu: {p.permintaan.MENUNGGU}</Badge>
            <Badge>Dibatalkan: {p.permintaan.DIBATALKAN}</Badge>
            <Badge tone="info">Darurat (dosis awal): {p.permintaan.darurat}</Badge>
          </div>
        </Card>
        <Card>
          <CardHeader title="Evaluasi kualitatif Gyssens" description={`${p.gyssens.total} evaluasi pada periode.`} />
          {p.gyssens.total === 0 ? (
            <p className="text-sm text-muted">Belum ada evaluasi.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {Object.entries(p.gyssens.per_kategori).map(([k, n]) => (
                <li key={k} className="flex justify-between gap-3">
                  <span>{GYSSENS[k] ?? k}</span>
                  <span className="tabular font-semibold">{n}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
