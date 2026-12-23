"use client";

/**
 * PELAPORAN PROGRAM & SURVEILANS — lima tab:
 *   Notifikasi : antrean tinjauan kasus wajib lapor (SITB, SIHA, W1 dengan tenggat PER PENYAKIT, MPDN)
 *                yang dibuat otomatis dari diagnosis/kematian → verifikasi → kirim / dilaporkan manual.
 *                Sisa waktu menuju tenggat tampil di worklist (dengue ≤ 3 jam — SE P2P 861/2026;
 *                campak ≤ 24 jam — SE P2P 1602/2026; dasar Permenkes 1/2026 yang mencabut 1501/2010)
 *   Kepatuhan  : ketepatan waktu pelaporan W1 per penyakit & MPDN per periode (unduh Excel)
 *   SKDR (W2)  : rekap mingguan 24 penyakit potensial KLB per minggu epidemiologi
 *   Ekspor     : ASPAK (alat kesehatan) & SIPNAP (narkotika/psikotropika bulanan) — tanpa API publik
 *   Daftar SKDR: kode huruf, pola ICD-10 & penanda "segera" (W1), dapat disesuaikan pedoman terbaru
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ClipboardList, Download, FileSpreadsheet, Printer, RefreshCw, ScanSearch, Send, Settings2, Siren, Timer } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { api } from "@/lib/api";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { KasusDrawer } from "./kasus-drawer";
import { LABEL_PROGRAM, STATUS_KASUS, STATUS_SKDR, teksSisa, useFormulir, useKasusList, useKepatuhan, usePenyakitSkdr, useSkdr, useSkdrList, useSurvAction, type Kasus, type PenyakitSkdr, type Program } from "./api";

// =============================================================================
// NOTIFIKASI KASUS
// =============================================================================
function NotifikasiTab({ boleh }: { boleh: boolean }) {
  const [f, setF] = useUrlState({ program: "", status: "DRAFT,SIAP,GAGAL", q: "", tenggat: "", page: "1" });
  const { data, isLoading, error, refetch } = useKasusList({ ...f, page: Number(f.page) || 1 });
  const { data: def } = useFormulir();
  const action = useSurvAction();
  const [id, setId] = useState<number | null>(null);
  const [pindai, setPindai] = useState<{ dari: string; sampai: string } | null>(null);

  const programs = Object.keys(def?.formulir ?? { SITB: 1, W1: 1, MPDN: 1 }) as Program[];
  const hitung = (p: Program, st: string[]) => (data?.ringkas ?? []).filter((r) => r.program === p && st.includes(r.status)).reduce((a, r) => a + Number(r.n), 0);

  const jalankanPindai = async () => {
    if (!pindai) return;
    try {
      const r = (await action.mutateAsync({ path: "/surveilans/pindai", body: pindai })) as { kunjungan: number; dibuat: number };
      toast.success(`${angka(r.kunjungan)} kunjungan dipindai · ${angka(r.dibuat)} notifikasi baru`);
      setPindai(null);
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<Kasus>[] = [
    { key: "program", header: "Program", cell: (r) => <Badge tone={r.program === "W1" || r.program === "MPDN" ? "danger" : "info"}>{r.program}</Badge> },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div>
          <div className="font-semibold">{r.pasien_nama}</div>
          <div className="text-xs text-muted">RM {r.no_rm}</div>
        </div>
      ),
    },
    { key: "icd", header: "Diagnosis", cell: (r) => (r.icd10_kode ? `${r.icd10_kode} ${r.icd10_nama ?? ""}` : "-"), hideOnMobile: true },
    {
      key: "batas",
      header: "Tenggat lapor",
      cell: (r) => {
        if (!r.batas_lapor_at) return <span className="text-subtle">-</span>;
        return (
          <div className="text-sm">
            <div>
              {tanggalJam(r.batas_lapor_at)} {r.tenggat_jam ? <span className="text-xs text-muted">({r.tenggat_jam} jam)</span> : null}
            </div>
            {r.sisa_menit != null ? (
              <Badge tone={r.sisa_menit < 0 ? "danger" : r.sisa_menit <= 60 ? "warning" : "info"}>{teksSisa(r.sisa_menit)}</Badge>
            ) : r.tepat_waktu != null ? (
              <Badge tone={r.tepat_waktu ? "success" : "danger"}>{r.tepat_waktu ? "Tepat waktu" : "Terlambat"}</Badge>
            ) : null}
          </div>
        );
      },
    },
    { key: "dibuat", header: "Dibuat", cell: (r) => tanggalJam(r.created_at), hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_KASUS} /> },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {programs.map((p) => (
          <button key={p} type="button" onClick={() => setF({ program: f.program === p ? "" : p, page: "1" })} className="text-left">
            <Card className={f.program === p ? "ring-2 ring-primary" : undefined}>
              <div className="text-xs font-semibold uppercase text-muted">{LABEL_PROGRAM[p]}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold">{hitung(p, ["DRAFT", "SIAP", "GAGAL"])}</span>
                <span className="text-xs text-muted">perlu tindak lanjut</span>
              </div>
              <div className="mt-1 text-xs">{def?.integrasi_aktif[p] ? <Badge tone="success">Integrasi aktif</Badge> : <Badge tone="neutral">Lapor manual</Badge>}</div>
            </Card>
          </button>
        ))}
      </div>
      {(data?.tenggat.lewat ?? 0) + (data?.tenggat.segera ?? 0) > 0 && (
        <Alert tone={data?.tenggat.lewat ? "danger" : "warning"} title="Tenggat pelaporan">
          {data?.tenggat.lewat ? (
            <button type="button" className="font-semibold underline" onClick={() => setF({ tenggat: "LEWAT", status: "DRAFT,SIAP,GAGAL", page: "1" })}>
              {angka(data.tenggat.lewat)} notifikasi melewati tenggat
            </button>
          ) : null}
          {data?.tenggat.lewat && data.tenggat.segera ? " · " : null}
          {data?.tenggat.segera ? (
            <button type="button" className="font-semibold underline" onClick={() => setF({ tenggat: "SEGERA", status: "DRAFT,SIAP,GAGAL", page: "1" })}>
              {angka(data.tenggat.segera)} notifikasi jatuh tempo ≤ 60 menit
            </button>
          ) : null}
          . Laporkan segera ke dinas kesehatan (dengue ≤ 3 jam sejak diagnosis).
        </Alert>
      )}
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Tenggat" className="w-48">
            <Select
              value={f.tenggat}
              onChange={(e) => setF({ tenggat: e.target.value, page: "1" })}
              options={[
                { value: "", label: "Semua" },
                { value: "LEWAT", label: "Lewat tenggat" },
                { value: "SEGERA", label: "Jatuh tempo ≤ 60 menit" },
              ]}
            />
          </Field>
          <Field label="Status" className="w-56">
            <Select
              value={f.status}
              onChange={(e) => setF({ status: e.target.value, page: "1" })}
              options={[
                { value: "DRAFT,SIAP,GAGAL", label: "Perlu tindak lanjut" },
                ...Object.entries(STATUS_KASUS).map(([value, v]) => ({ value, label: v.label })),
                { value: "", label: "Semua" },
              ]}
            />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="Nama / No. RM / ICD" className="w-full sm:w-64" />
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" icon={<RefreshCw />} onClick={() => refetch()}>
              Muat ulang
            </Button>
            {boleh && (
              <Button variant="outline" icon={<ScanSearch />} onClick={() => setPindai({ dari: toInputDate(new Date(Date.now() - 30 * 86_400_000)), sampai: toInputDate() })}>
                Pindai ulang diagnosis
              </Button>
            )}
          </div>
        </div>
      </Card>
      <Card padded={false}>
        <DataTable
          columns={columns}
          rows={data?.rows}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => setId(r.id)}
          empty="Tidak ada notifikasi pada filter ini"
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <KasusDrawer id={id} onOpenChange={(o) => !o && setId(null)} boleh={boleh} />
      <Modal
        onSubmit={jalankanPindai}
        open={Boolean(pindai)}
        onOpenChange={(o) => !o && setPindai(null)}
        title="Pindai ulang diagnosis"
        description="Untuk pemasangan awal / diagnosis yang diinput koder belakangan. Notifikasi yang sudah ada tidak digandakan (maks. 3 bulan)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setPindai(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Pindai
            </Button>
          </>
        }
      >
        {pindai && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Dari">
              <Input type="date" value={pindai.dari} onChange={(e) => setPindai({ ...pindai, dari: e.target.value })} />
            </Field>
            <Field label="Sampai">
              <Input type="date" value={pindai.sampai} onChange={(e) => setPindai({ ...pindai, sampai: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

// =============================================================================
// SKDR MINGGUAN (W2)
// =============================================================================
function SkdrTab({ boleh }: { boleh: boolean }) {
  const thisYear = new Date().getFullYear();
  const [s, setS] = useUrlState({ tahun: String(thisYear), minggu: "" });
  const tahun = Number(s.tahun) || thisYear;
  const list = useSkdrList(tahun);
  const minggu = s.minggu ? Number(s.minggu) : null;
  const { data: lap, error: errLap, refetch } = useSkdr(tahun, minggu);
  const { data: def } = useFormulir();
  const action = useSurvAction();
  const confirm = useConfirm();
  const [koreksi, setKoreksi] = useState<Record<string, number | "">>({});
  const koreksiSalah = Object.values(koreksi).some((v) => v !== "" && !(Number.isInteger(v) && v >= 0));
  const [mingguBaru, setMingguBaru] = useState("");
  // Koreksi yang belum disimpan milik minggu yang sedang dibuka — dibuang saat pindah minggu/tahun
  // (tanpa ini angka koreksi minggu lama tampil & tersimpan ke minggu lain).
  const pilih = (p: { tahun?: string; minggu: string }) => {
    setKoreksi({});
    setS(p);
  };

  const aksi = async (path: string, body?: unknown, pesan = "Berhasil") => {
    if (!minggu) return;
    try {
      await action.mutateAsync({ path: `/surveilans/skdr/${tahun}/${minggu}/${path}`, body });
      toast.success(pesan);
      setKoreksi({});
      refetch();
    } catch (e) {
      toastGagal(e);
    }
  };
  const susunBaru = async () => {
    const m = Number(mingguBaru);
    if (!m) return toast.error("Isi nomor minggu");
    if (m < 1 || m > 53) return toast.error("Nomor minggu 1–53");
    try {
      await action.mutateAsync({ path: `/surveilans/skdr/${tahun}/${m}/susun` });
      pilih({ minggu: String(m) });
      setMingguBaru("");
      toast.success(`Laporan W2 minggu ke-${m} disusun dari diagnosis`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const ekspor = () =>
    lap &&
    exportExcel({
      filename: `skdr-w2-${lap.tahun}-m${lap.minggu}`,
      sheets: [
        {
          name: "W2",
          title: `Laporan Mingguan SKDR (W2) — Minggu ${lap.minggu} / ${lap.tahun}`,
          subtitle: `${tanggal(lap.tanggal_awal)} – ${tanggal(lap.tanggal_akhir)} · total kunjungan ${angka(lap.total_kunjungan)}`,
          columns: [
            { header: "Kode", key: "kode", width: 8 },
            { header: "Penyakit / sindrom", key: "nama", width: 42 },
            { header: "Jumlah kasus", key: "kasus", width: 14, format: "number" },
          ],
          rows: lap.penyakit.filter((p) => p.aktif).map((p) => ({ kode: p.kode, nama: p.nama, kasus: lap.data[p.kode]?.kasus ?? 0 })),
        },
      ],
    });

  return (
    <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
      <Card>
        <CardHeader title="Laporan per minggu" />
        <div className="mb-3 flex gap-2">
          {/* Tahun & nomor minggu = digit polos (tanpa pemisah ribuan "2.026"). */}
          <Input inputMode="numeric" maxLength={4} aria-label="Tahun" value={s.tahun} onChange={(e) => pilih({ tahun: e.target.value.replace(/\D/g, "").slice(0, 4), minggu: "" })} className="w-24 tabular-nums" />
          {boleh && (
            <>
              <Input inputMode="numeric" maxLength={2} placeholder="Minggu" aria-label="Nomor minggu" value={mingguBaru} onChange={(e) => setMingguBaru(e.target.value.replace(/\D/g, "").slice(0, 2))} className="w-24 tabular-nums" />
              <Button size="sm" onClick={susunBaru} loading={action.isPending}>
                Susun
              </Button>
            </>
          )}
        </div>
        <ul className="divide-y divide-border">
          {(list.data ?? []).map((l) => (
            <li key={l.id}>
              <button type="button" onClick={() => pilih({ minggu: String(l.minggu) })} className={`flex w-full items-center justify-between gap-2 px-2 py-2 text-left text-sm hover:bg-surface-2 ${minggu === l.minggu ? "bg-surface-2" : ""}`}>
                <span>
                  <b>M{l.minggu}</b> <span className="text-xs text-muted">{tanggal(l.tanggal_awal)}</span>
                </span>
                <StatusBadge status={l.status} map={STATUS_SKDR} />
              </button>
            </li>
          ))}
          {!list.data?.length && <li className="py-4 text-center text-sm text-muted">Belum ada laporan. Draf minggu lalu disusun otomatis.</li>}
        </ul>
      </Card>

      <Card>
        {!minggu ? (
          <p className="py-10 text-center text-sm text-muted">Pilih minggu di sebelah kiri.</p>
        ) : errLap ? (
          <Alert tone="danger">{errorMessage(errLap)}</Alert>
        ) : lap ? (
          <div className="space-y-4">
            <CardHeader
              title={`W2 — Minggu ${lap.minggu} / ${lap.tahun}`}
              description={`${tanggal(lap.tanggal_awal)} – ${tanggal(lap.tanggal_akhir)} · ${angka(lap.total_kunjungan)} kunjungan`}
              actions={
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" icon={<FileSpreadsheet />} onClick={ekspor}>
                    Excel
                  </Button>
                  <Link href={`/cetak/skdr-w2/${lap.id}`} target="_blank">
                    <Button variant="ghost" icon={<Printer />}>
                      Cetak
                    </Button>
                  </Link>
                </div>
              }
            />
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={lap.status} map={STATUS_SKDR} />
              {lap.pesan && <span className="text-sm text-muted">{lap.pesan}</span>}
            </div>
            {!def?.integrasi_aktif.W1 && lap.status !== "DRAFT" && ["FINAL", "GAGAL"].includes(lap.status) && (
              <Alert tone="info">Integrasi SKDR belum aktif — input angka ini di aplikasi SKDR lalu klik “Dilaporkan manual”.</Alert>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase text-muted">
                    <th className="py-2 pr-2">Kode</th>
                    <th className="py-2 pr-2">Penyakit / sindrom</th>
                    <th className="py-2 pr-2 text-right">Kasus</th>
                    <th className="hidden py-2 md:table-cell">Rincian ICD</th>
                  </tr>
                </thead>
                <tbody>
                  {lap.penyakit
                    .filter((p) => p.aktif)
                    .map((p) => {
                      const d = lap.data[p.kode];
                      return (
                        <tr key={p.kode} className="border-b border-border/60">
                          <td className="py-1.5 pr-2 font-bold">{p.kode}</td>
                          <td className="py-1.5 pr-2">
                            {p.nama} {p.segera ? <Badge tone="danger">W1</Badge> : null}
                          </td>
                          <td className="py-1.5 pr-2 text-right">
                            {boleh && lap.status === "DRAFT" ? (
                              <AngkaInput bulat aria-label={`Kasus ${p.nama}`} className="ml-auto w-20 text-right" value={koreksi[p.kode] ?? Number(d?.kasus ?? 0)} onChange={(v) => setKoreksi({ ...koreksi, [p.kode]: v })} invalid={koreksi[p.kode] !== undefined && koreksi[p.kode] !== "" && !(Number.isInteger(koreksi[p.kode]) && Number(koreksi[p.kode]) >= 0)} />
                            ) : (
                              <b>{angka(d?.kasus ?? 0)}</b>
                            )}
                            {d?.dikoreksi && <div className="text-[10px] text-warning">dikoreksi</div>}
                          </td>
                          <td className="hidden py-1.5 text-xs text-muted md:table-cell">
                            {Object.entries(d?.rincian ?? {})
                              .map(([k, n]) => `${k}: ${n}`)
                              .join(", ")}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            {boleh && (
              <div className="flex flex-wrap justify-end gap-2">
                {lap.status === "DRAFT" && (
                  <>
                    <Button variant="ghost" icon={<RefreshCw />} onClick={() => aksi("susun", undefined, "Dihitung ulang dari diagnosis")}>
                      Hitung ulang
                    </Button>
                    {Object.keys(koreksi).length > 0 && (
                      <Button variant="outline" onClick={() => (koreksiSalah ? toast.error("Jumlah kasus harus bilangan bulat ≥ 0") : aksi("koreksi", { kasus: Object.fromEntries(Object.entries(koreksi).map(([k, v]) => [k, v === "" ? 0 : v])) }, "Koreksi disimpan"))}>
                        Simpan koreksi
                      </Button>
                    )}
                    <Button
                      onClick={async () => {
                        if (await confirm({ title: "Finalkan laporan minggu ini?", description: "Setelah final angka tidak dapat dihitung ulang.", confirmText: "Finalkan" })) aksi("final", undefined, "Laporan difinalkan");
                      }}
                    >
                      Finalkan
                    </Button>
                  </>
                )}
                {["FINAL", "GAGAL"].includes(lap.status) && (
                  <>
                    <Button variant="outline" onClick={() => aksi("manual", { catatan: "Diinput di aplikasi SKDR" }, "Ditandai dilaporkan")}>
                      Dilaporkan manual
                    </Button>
                    {def?.integrasi_aktif.W1 && (
                      <Button icon={<Send />} onClick={() => aksi("kirim", undefined, "Laporan diproses")}>
                        Kirim ke SKDR
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
}

// =============================================================================
// EKSPOR ASPAK & SIPNAP
// =============================================================================
function EksporTab({ aspak: bisaAspak, sipnap: bisaSipnap }: { aspak: boolean; sipnap: boolean }) {
  const lalu = new Date();
  lalu.setMonth(lalu.getMonth() - 1);
  const [bulan, setBulan] = useState(`${lalu.getFullYear()}-${String(lalu.getMonth() + 1).padStart(2, "0")}`);
  const [sibuk, setSibuk] = useState<string | null>(null);

  const aspak = async () => {
    setSibuk("aspak");
    try {
      const rows = await api.get<Record<string, unknown>[]>("/surveilans/ekspor/aspak");
      await exportExcel({
        filename: `aspak-alat-kesehatan-${toInputDate()}`,
        sheets: [
          {
            name: "Alat Kesehatan",
            title: "Data Alat Kesehatan untuk Pemutakhiran ASPAK",
            subtitle: `Per ${tanggal(toInputDate())}`,
            tanpaTotal: true,
            columns: [
              { header: "Ruangan", key: "ruangan", width: 22 },
              { header: "Nama alat", key: "nama_alat", width: 30 },
              { header: "Merek", key: "merek", width: 16 },
              { header: "Tipe", key: "tipe", width: 16 },
              { header: "No. seri", key: "no_seri", width: 16 },
              { header: "No. izin edar (AKL/AKD)", key: "no_izin_edar", width: 20 },
              { header: "Kelas risiko", key: "kelas_risiko", width: 10 },
              { header: "Tahun perolehan", key: "tahun_perolehan", width: 10 },
              { header: "Sumber", key: "sumber", width: 12 },
              { header: "Kondisi", key: "kondisi", width: 12 },
              { header: "Wajib kalibrasi", key: "wajib_kalibrasi", width: 10 },
              { header: "Kalibrasi terakhir", key: "kalibrasi_terakhir", width: 14 },
              { header: "Kode inventaris", key: "kode_inventaris", width: 16 },
            ],
            rows,
          },
        ],
      });
      toast.success(`${rows.length} alat diekspor`);
    } catch (e) {
      toastGagal(e);
    } finally {
      setSibuk(null);
    }
  };
  const sipnap = async () => {
    setSibuk("sipnap");
    try {
      const rows = await api.get<Record<string, unknown>[]>("/surveilans/ekspor/sipnap", { bulan });
      await exportExcel({
        filename: `sipnap-${bulan}`,
        sheets: [
          {
            name: "SIPNAP",
            title: "Laporan Pemasukan & Penggunaan Narkotika dan Psikotropika (SIPNAP)",
            subtitle: `Periode ${bulan} — kirim paling lambat tanggal 10 bulan berikutnya`,
            tanpaTotal: true,
            columns: [
              { header: "Golongan", key: "golongan", width: 14 },
              { header: "Kode", key: "kode", width: 12 },
              { header: "Nama sediaan", key: "nama", width: 34 },
              { header: "Satuan", key: "satuan", width: 10 },
              { header: "Stok awal", key: "stok_awal", width: 12, format: "number" },
              { header: "Pemasukan", key: "pemasukan", width: 12, format: "number" },
              { header: "Penggunaan / penyerahan", key: "penggunaan", width: 14, format: "number" },
              { header: "Pemusnahan / rusak", key: "pemusnahan", width: 12, format: "number" },
              { header: "Penyesuaian (opname)", key: "penyesuaian", width: 12, format: "number" },
              { header: "Stok akhir", key: "stok_akhir", width: 12, format: "number" },
            ],
            rows,
          },
        ],
      });
      toast.success(`${rows.length} sediaan diekspor`);
    } catch (e) {
      toastGagal(e);
    } finally {
      setSibuk(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {bisaAspak && (
      <Card>
        <CardHeader title="ASPAK — Sarana, Prasarana & Alat Kesehatan" description="Permenkes 31/2018. ASPAK belum menyediakan API untuk SIMRS; data alat (modul Aset & Alat) diekspor dengan kolom isian ASPAK untuk dimutakhirkan di aspak.kemkes.go.id." />
        <Button icon={<Download />} loading={sibuk === "aspak"} onClick={aspak}>
          Ekspor daftar alat kesehatan
        </Button>
      </Card>
      )}
      {bisaSipnap && (
      <Card>
        <CardHeader title="SIPNAP — Narkotika & Psikotropika" description="Permenkes 3/2015: laporan bulanan instalasi farmasi paling lambat tanggal 10 bulan berikutnya (sipnap.kemkes.go.id). Barang dengan golongan Narkotika/Psikotropika di master obat." />
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Bulan" className="w-44">
            <Input type="month" value={bulan} onChange={(e) => setBulan(e.target.value)} />
          </Field>
          <Button icon={<Download />} loading={sibuk === "sipnap"} onClick={sipnap}>
            Ekspor SIPNAP
          </Button>
        </div>
      </Card>
      )}
    </div>
  );
}

// =============================================================================
// KEPATUHAN KETEPATAN WAKTU
// =============================================================================
function KepatuhanTab() {
  const [p, setP] = useState(() => {
    const d = new Date();
    return { dari: toInputDate(new Date(d.getFullYear(), d.getMonth(), 1)), sampai: toInputDate(d), program: "" };
  });
  const { data, isLoading, error, refetch, isFetching } = useKepatuhan(p);
  const salahRentang = p.sampai < p.dari;
  const unduh = () =>
    data &&
    exportExcel({
      filename: `kepatuhan-lapor-surveilans-${p.dari}-${p.sampai}`,
      sheets: [
        {
          name: "Per penyakit",
          title: "KETEPATAN WAKTU PELAPORAN SURVEILANS (W1 & MPDN)",
          subtitle: `Periode deteksi ${tanggal(p.dari)} s.d. ${tanggal(p.sampai)} · dasar Permenkes 1/2026, SE Dirjen P2P 861/2026 & 1602/2026`,
          columns: [
            { header: "Program", key: "program", width: 9 },
            { header: "Penyakit", key: "penyakit", width: 36 },
            { header: "Tenggat (jam)", key: "tenggat_jam", width: 12, format: "number" },
            { header: "Total", key: "total", width: 9, format: "number" },
            { header: "Tepat waktu", key: "tepat", width: 12, format: "number" },
            { header: "Terlambat", key: "terlambat", width: 11, format: "number" },
            { header: "Belum lapor, lewat tenggat", key: "belum_lewat", width: 16, format: "number" },
            { header: "Masih dalam tenggat", key: "berjalan", width: 14, format: "number" },
            { header: "% tepat waktu", key: "persen_tepat", width: 12, format: "number" },
            { header: "Rerata menit lapor", key: "rerata_menit_lapor", width: 14, format: "number" },
            { header: "Dasar tenggat", key: "dasar_tenggat", width: 50 },
          ],
          rows: data.baris,
          tanpaTotal: true,
        },
        {
          name: "Tidak tepat waktu",
          title: "KASUS TERLAMBAT / BELUM DILAPORKAN MELEWATI TENGGAT",
          columns: [
            { header: "Program", key: "program", width: 9 },
            { header: "Penyakit", key: "penyakit", width: 28 },
            { header: "No. RM", key: "no_rm", width: 12 },
            { header: "Pasien", key: "pasien_nama", width: 26 },
            { header: "Unit", key: "unit_nama", width: 18 },
            { header: "Terdeteksi", key: "terdeteksi_at", width: 18 },
            { header: "Tenggat", key: "batas_lapor_at", width: 18 },
            { header: "Dilaporkan", key: "dikirim_at", width: 18 },
            { header: "Lewat (menit)", key: "lewat_menit", width: 12, format: "number" },
          ],
          rows: data.tidak_tepat.map((r) => ({ ...r, penyakit: r.skdr_nama ? `${r.skdr_kode} — ${r.skdr_nama}` : r.program, dikirim_at: r.dikirim_at ?? "belum" })),
          tanpaTotal: true,
        },
      ],
    }).catch((e) => toastGagal(e));
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Terdeteksi dari" className="w-44" error={salahRentang ? "Melebihi tanggal akhir" : undefined}>
            <Input type="date" value={p.dari} max={p.sampai} onChange={(e) => setP({ ...p, dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={p.sampai} min={p.dari} onChange={(e) => setP({ ...p, sampai: e.target.value })} />
          </Field>
          <Field label="Program" className="w-44">
            <Select value={p.program} onChange={(e) => setP({ ...p, program: e.target.value })} options={[{ value: "", label: "W1 & MPDN" }, { value: "W1", label: "W1 (KLB)" }, { value: "MPDN", label: "MPDN" }]} />
          </Field>
          <Button variant="ghost" size="icon" aria-label="Muat ulang" onClick={() => refetch()} loading={isFetching}>
            <RefreshCw />
          </Button>
          <Button className="ml-auto" variant="outline" icon={<Download />} disabled={!data} onClick={unduh}>
            Unduh Excel
          </Button>
        </div>
      </Card>
      {salahRentang ? null : isLoading ? (
        <Skeleton className="h-40" />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Ketepatan waktu" value={data.total.persen_tepat != null ? `${angka(data.total.persen_tepat, 1)}%` : "-"} hint={`${angka(data.total.tepat)} dari ${angka(data.total.tepat + data.total.terlambat + data.total.belum_lewat)} kasus jatuh tempo`} icon={<Timer />} tone="success" />
            <StatCard label="Terlambat dilaporkan" value={angka(data.total.terlambat)} icon={<Timer />} tone="warning" />
            <StatCard label="Belum lapor, lewat tenggat" value={angka(data.total.belum_lewat)} icon={<Siren />} tone="danger" />
            <StatCard label="Masih dalam tenggat" value={angka(data.total.berjalan)} icon={<ClipboardList />} tone="info" />
          </div>
          <Card padded={false}>
            <DataTable
              columns={[
                { key: "p", header: "Penyakit", cell: (r) => <div><p className="font-semibold">{r.penyakit}</p><p className="text-xs text-muted">{r.program}{r.dasar_tenggat ? ` · ${r.dasar_tenggat}` : ""}</p></div> },
                { key: "t", header: "Tenggat", cell: (r) => (r.tenggat_jam ? `${r.tenggat_jam} jam${r.tenggat_berubah ? " (berubah)" : ""}` : "-") },
                { key: "n", header: "Total", align: "right", cell: (r) => angka(r.total) },
                { key: "ok", header: "Tepat", align: "right", cell: (r) => angka(r.tepat) },
                { key: "tl", header: "Terlambat", align: "right", cell: (r) => angka(r.terlambat), hideOnMobile: true },
                { key: "bl", header: "Belum, lewat", align: "right", cell: (r) => angka(r.belum_lewat), hideOnMobile: true },
                { key: "pc", header: "% tepat", align: "right", cell: (r) => (r.persen_tepat != null ? <Badge tone={r.persen_tepat >= 80 ? "success" : r.persen_tepat >= 50 ? "warning" : "danger"}>{angka(r.persen_tepat, 1)}%</Badge> : "-") },
                { key: "rm", header: "Rerata lapor", align: "right", cell: (r) => (r.rerata_menit_lapor != null ? teksSisa(r.rerata_menit_lapor).replace(" lagi", "") : "-"), hideOnMobile: true },
              ]}
              rows={data.baris}
              rowKey={(r) => `${r.program}-${r.skdr_kode ?? "-"}`}
              empty={<EmptyState icon={<Timer />} title="Tidak ada notifikasi bertenggat pada periode ini" />}
            />
          </Card>
          {data.tidak_tepat.length > 0 && (
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Kasus terlambat / belum dilaporkan melewati tenggat" />
              <DataTable
                columns={[
                  { key: "ps", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}</p></div> },
                  { key: "py", header: "Penyakit", cell: (r) => (r.skdr_nama ? `${r.skdr_kode} — ${r.skdr_nama}` : r.program) },
                  { key: "bt", header: "Tenggat", cell: (r) => tanggalJam(r.batas_lapor_at), hideOnMobile: true },
                  { key: "dk", header: "Dilaporkan", cell: (r) => (r.dikirim_at ? tanggalJam(r.dikirim_at) : <Badge tone="danger">Belum</Badge>) },
                  { key: "lw", header: "Keterlambatan", cell: (r) => teksSisa(-r.lewat_menit).replace("lewat ", "") },
                ]}
                rows={data.tidak_tepat}
                rowKey={(r) => r.id}
              />
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
}

// =============================================================================
// DAFTAR PENYAKIT SKDR
// =============================================================================
function PenyakitTab({ boleh }: { boleh: boolean }) {
  const { data = [], isLoading, error, refetch } = usePenyakitSkdr();
  const action = useSurvAction();
  const [edit, setEdit] = useState<PenyakitSkdr | null>(null);
  const simpan = async () => {
    if (!edit) return;
    try {
      if (edit.segera && !(Number(edit.tenggat_jam) >= 1 && Number(edit.tenggat_jam) <= 168)) {
        toast.error("Isi tenggat lapor W1 (1–168 jam)");
        return;
      }
      await action.mutateAsync({
        method: "put",
        path: `/surveilans/skdr/penyakit/${edit.id}`,
        body: { nama: edit.nama, icd_pola: edit.icd_pola, segera: Boolean(edit.segera), tenggat_jam: edit.segera ? edit.tenggat_jam : null, dasar_tenggat: edit.segera ? edit.dasar_tenggat : null, aktif: Boolean(edit.aktif), urutan: edit.urutan },
      });
      toast.success("Tersimpan");
      setEdit(null);
      refetch();
    } catch (e) {
      toastGagal(e);
    }
  };
  const columns: Column<PenyakitSkdr>[] = useMemo(
    () => [
      { key: "kode", header: "Kode", cell: (r) => <b>{r.kode}</b> },
      { key: "nama", header: "Penyakit / sindrom" },
      { key: "icd", header: "Pola ICD-10", cell: (r) => <span className="font-mono text-xs">{r.icd_pola}</span>, hideOnMobile: true },
      { key: "segera", header: "Tenggat W1", cell: (r) => (r.segera ? <Badge tone={Number(r.tenggat_jam) <= 6 ? "danger" : "warning"}>{r.tenggat_jam ? `≤ ${r.tenggat_jam} jam` : "belum diisi"}</Badge> : "-") },
      { key: "dasar", header: "Dasar tenggat", cell: (r) => <span className="text-xs text-muted">{r.dasar_tenggat ?? "-"}</span>, hideOnMobile: true },
      { key: "aktif", header: "Aktif", cell: (r) => (r.aktif ? "Ya" : "Tidak") },
    ],
    [],
  );
  return (
    <div className="space-y-4">
      <Alert tone="info">
        Daftar awal mengikuti formulir W2 SKDR (24 penyakit/sindrom). Pemetaan ICD-10 adalah pendekatan untuk penghitungan otomatis — tinjau bersama tim surveilans RS & sesuaikan bila Pedoman SKDR terbaru
        mengubah daftar. Penyakit bertanda W1 memicu notifikasi dengan tenggat per penyakit sejak diagnosis (Permenkes 1/2026 tentang KLB, Wabah & Krisis
        Kesehatan — mencabut Permenkes 1501/2010): dengue ≤ 3 jam (SE Dirjen P2P HK.02.02/C/861/2026), suspek campak ≤ 24 jam (SE HK.02.02/C/1602/2026), lainnya 24 jam.
      </Alert>
      <Card padded={false}>
        <DataTable columns={columns} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={boleh ? (r) => setEdit({ ...r }) : undefined} />
      </Card>
      <Modal
        onSubmit={simpan}
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        title={`Penyakit SKDR ${edit?.kode ?? ""}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {edit && (
          <div className="space-y-4">
            <Field label="Nama">
              <Input value={edit.nama} onChange={(e) => setEdit({ ...edit, nama: e.target.value })} />
            </Field>
            <Field label="Pola ICD-10 (awalan, pisahkan koma; “-” = tidak dihitung otomatis)">
              <Input value={edit.icd_pola} onChange={(e) => setEdit({ ...edit, icd_pola: e.target.value })} />
            </Field>
            <div className="flex flex-wrap gap-6">
              <Switch checked={Boolean(edit.segera)} onChange={(v) => setEdit({ ...edit, segera: v ? 1 : 0, tenggat_jam: v ? (edit.tenggat_jam ?? 24) : edit.tenggat_jam })} label="Memicu notifikasi W1" />
              <Switch checked={Boolean(edit.aktif)} onChange={(v) => setEdit({ ...edit, aktif: v ? 1 : 0 })} label="Aktif" />
            </div>
            {Boolean(edit.segera) && (
              <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
                <Field label="Tenggat lapor (jam)" required error={!(Number(edit.tenggat_jam) >= 1 && Number(edit.tenggat_jam) <= 168) ? "1–168 jam" : undefined}>
                  <AngkaInput bulat value={edit.tenggat_jam ?? ""} onChange={(v) => setEdit({ ...edit, tenggat_jam: v === "" ? null : v })} trailing="jam" />
                </Field>
                <Field label="Dasar regulasi tenggat">
                  <Input value={edit.dasar_tenggat ?? ""} maxLength={255} onChange={(e) => setEdit({ ...edit, dasar_tenggat: e.target.value })} placeholder="mis. SE Dirjen P2P …" />
                </Field>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

export function SurveilansPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "notifikasi" });
  const kelola = can("surveilans.kelola");
  // Pengguna yang hanya berizin ekspor (mis. farmasi/alat) langsung ke tab Ekspor — tab lain
  // tersembunyi & API-nya akan menolak (403).
  const bisaLihat = can("surveilans.lihat", "surveilans.kelola");
  // Izin ekspor mengikuti API: ASPAK (surveilans.ekspor / alat.lihat), SIPNAP (surveilans.ekspor / farmasi.stok).
  const bisaAspak = can("surveilans.ekspor", "alat.lihat");
  const bisaSipnap = can("surveilans.ekspor", "farmasi.stok");
  const bisaEkspor = bisaAspak || bisaSipnap;
  const tab = bisaLihat ? s.tab : "ekspor";
  if (!bisaLihat && !bisaEkspor) {
    return (
      <div className="space-y-6">
        <PageHeader title="Pelaporan Program & Surveilans" description="Notifikasi wajib lapor & ekspor laporan program." />
        <Card>
          <EmptyState icon={<Siren />} title="Tidak ada akses" description="Halaman ini memerlukan izin Surveilans atau ekspor ASPAK/SIPNAP. Hubungi admin bila Anda memerlukannya." />
        </Card>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader
        title="Pelaporan Program & Surveilans"
        description="Notifikasi wajib lapor (TBC → SITB, HIV/IMS → SIHA, penyakit potensial KLB → W1/W2 SKDR dengan tenggat per penyakit sesuai Permenkes 1/2026, kematian ibu/perinatal → MPDN) dibuat otomatis dari diagnosis & pemulangan, ditinjau, lalu dilaporkan."
      />
      <Tabs
        value={tab}
        onValueChange={(t) => setS({ tab: t })}
        items={[
          { value: "notifikasi", label: "Notifikasi Kasus", icon: <Siren />, hidden: !can("surveilans.lihat", "surveilans.kelola") },
          { value: "skdr", label: "SKDR Mingguan (W2)", icon: <ClipboardList />, hidden: !can("surveilans.lihat", "surveilans.kelola") },
          { value: "kepatuhan", label: "Kepatuhan Tenggat", icon: <Timer />, hidden: !can("surveilans.lihat", "surveilans.kelola") },
          { value: "ekspor", label: "Ekspor ASPAK & SIPNAP", icon: <FileSpreadsheet />, hidden: !bisaEkspor },
          { value: "penyakit", label: "Daftar Penyakit SKDR", icon: <Settings2 />, hidden: !can("surveilans.lihat", "surveilans.kelola") },
        ]}
      >
        <TabPanel value="notifikasi" className="pt-5">
          <NotifikasiTab boleh={kelola} />
        </TabPanel>
        <TabPanel value="skdr" className="pt-5">
          <SkdrTab boleh={kelola} />
        </TabPanel>
        <TabPanel value="kepatuhan" className="pt-5">
          <KepatuhanTab />
        </TabPanel>
        <TabPanel value="ekspor" className="pt-5">
          <EksporTab aspak={bisaAspak} sipnap={bisaSipnap} />
        </TabPanel>
        <TabPanel value="penyakit" className="pt-5">
          <PenyakitTab boleh={kelola} />
        </TabPanel>
      </Tabs>
    </div>
  );
}
