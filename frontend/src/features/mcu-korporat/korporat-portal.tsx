"use client";

/**
 * PORTAL MCU KORPORAT (HR perusahaan) — N3-16. Login TERPISAH dari petugas & pasien:
 * email + kata sandi → kode OTP 6 digit (email/WA) → sesi cookie httpOnly. Kata sandi sementara wajib diganti.
 *
 * Fitur sesuai hak pengguna: Peserta (kesimpulan kelaikan; hasil rinci hanya bila karyawan setuju, cetak
 * sertifikat/hasil), Rekap per departemen, Pengajuan peserta & jadwal MCU massal (CSV), Tagihan korporat.
 * Semua data dibatasi server ke karyawan perusahaan sendiri yang MCU-nya dibiayai perusahaan.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, ClipboardList, Download, FileSpreadsheet, KeyRound, LogOut, Printer, Receipt, ShieldCheck, Upload, Users } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { ConfirmProvider, useConfirm } from "@/components/ui/confirm";
import {
  KESIMPULAN, KORPORAT_SESI_HABIS, STATUS_MCU, STATUS_PENGAJUAN, bukaTeksExcel, korporatApi, unduhCsv, useKorporatQuery,
  type Hak, type Pengajuan, type PesertaDetailHr, type PesertaHr, type Rekap, type Saya, type Tagihan, type TagihanDetail,
} from "./korporat-api";

const awalBulan = () => {
  const d = new Date();
  return toInputDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

// =============================================================================
// Akar aplikasi
// =============================================================================
export function KorporatPortal() {
  const qc = useQueryClient();
  const saya = useKorporatQuery<Saya>(["saya"], "/saya");
  useEffect(() => {
    const habis = () => void qc.invalidateQueries({ queryKey: ["korporat", "saya"] });
    window.addEventListener(KORPORAT_SESI_HABIS, habis);
    return () => window.removeEventListener(KORPORAT_SESI_HABIS, habis);
  }, [qc]);

  if (saya.isLoading) return <Spinner className="min-h-dvh" />;
  const belumMasuk = saya.error instanceof ApiError && saya.error.status === 401;
  return (
    <ConfirmProvider>
      <div className="min-h-dvh bg-bg">
        {belumMasuk || !saya.data ? (
          saya.error && !belumMasuk ? (
            <div className="mx-auto max-w-md p-4 pt-16">
              <ErrorState message={errorMessage(saya.error)} onRetry={() => saya.refetch()} />
            </div>
          ) : (
            <Masuk />
          )
        ) : saya.data.harus_ganti_password ? (
          <Bingkai saya={saya.data}>
            <GantiPassword wajib />
          </Bingkai>
        ) : (
          <Bingkai saya={saya.data}>
            <Dasbor saya={saya.data} />
          </Bingkai>
        )}
      </div>
    </ConfirmProvider>
  );
}

function Bingkai({ saya, children }: { saya: Saya; children: ReactNode }) {
  const qc = useQueryClient();
  const keluar = async () => {
    try {
      await korporatApi.post("/keluar");
    } catch {
      // sesi sudah habis — tetap bersihkan tampilan
    }
    qc.removeQueries({ queryKey: ["korporat"] });
    await qc.invalidateQueries({ queryKey: ["korporat", "saya"] });
  };
  return (
    <>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            {saya.rs.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={saya.rs.logo_url} alt="" className="size-9 object-contain" />
            ) : (
              <Building2 className="size-8 text-primary-600" />
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">Portal MCU Korporat · {saya.rs.nama}</p>
              <p className="truncate text-xs text-muted">
                {saya.perusahaan} · {saya.nama}
              </p>
            </div>
          </div>
          <Button size="sm" variant="ghost" icon={<LogOut />} onClick={keluar}>
            Keluar
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5">{children}</main>
    </>
  );
}

// =============================================================================
// Masuk (dua langkah)
// =============================================================================
function Masuk() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tantangan, setTantangan] = useState<{ tantangan: string; kanal: string; tujuan: string; kode_debug?: string } | null>(null);
  const [kode, setKode] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState(false);

  const langkah1 = async (e: React.FormEvent) => {
    e.preventDefault();
    const f: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) f.email = "Email tidak valid";
    if (!password) f.password = "Kata sandi wajib diisi";
    setErr(f);
    if (Object.keys(f).length) return;
    setSibuk(true);
    try {
      setTantangan(await korporatApi.post("/masuk", { email: email.trim(), password }));
      setPassword("");
      setKode("");
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    } finally {
      setSibuk(false);
    }
  };
  const langkah2 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tantangan) return;
    if (!/^\d{6}$/.test(kode)) return setErr({ kode: "Masukkan 6 digit kode" });
    setSibuk(true);
    try {
      await korporatApi.post("/masuk/verifikasi", { tantangan: tantangan.tantangan, kode });
      await qc.invalidateQueries({ queryKey: ["korporat", "saya"] });
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    } finally {
      setSibuk(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 pt-12 pb-8">
      <Card>
        <div className="mb-5 flex items-center gap-3">
          <div className="grid size-11 place-items-center rounded-xl bg-primary-50 text-primary-700">
            <Building2 className="size-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold">Portal MCU Korporat</h1>
            <p className="text-sm text-muted">Khusus HR perusahaan klien Medical Check Up</p>
          </div>
        </div>
        {!tantangan ? (
          <form onSubmit={langkah1} className="space-y-4" noValidate>
            <Field label="Email" required error={err.email}>
              <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
            </Field>
            <Field label="Kata sandi" required error={err.password}>
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={200} />
            </Field>
            <Button type="submit" className="w-full" loading={sibuk}>
              Lanjut
            </Button>
            <p className="text-xs text-muted">Akun dibuat oleh rumah sakit. Lupa kata sandi? Hubungi bagian MCU rumah sakit untuk reset.</p>
          </form>
        ) : (
          <form onSubmit={langkah2} className="space-y-4" noValidate>
            <Alert tone="info">
              Kode masuk 6 digit telah dikirim lewat {tantangan.kanal === "WA" ? "WhatsApp" : "email"} ke <b>{tantangan.tujuan}</b>. Berlaku 5 menit.
              {tantangan.kode_debug && <span className="mt-1 block font-mono text-xs">Mode uji: {tantangan.kode_debug}</span>}
            </Alert>
            <Field label="Kode masuk" required error={err.kode}>
              <Input inputMode="numeric" autoComplete="one-time-code" value={kode} onChange={(e) => setKode(e.target.value.replace(/\D/g, "").slice(0, 6))} className="text-center font-mono text-lg tracking-[0.5em]" />
            </Field>
            <Button type="submit" className="w-full" loading={sibuk}>
              Masuk
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => setTantangan(null)}>
              Kembali
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}

// =============================================================================
// Ganti kata sandi
// =============================================================================
function GantiPassword({ wajib = false }: { wajib?: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ lama: "", baru: "", ulangi: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState(false);
  const simpan = async (e: React.FormEvent) => {
    e.preventDefault();
    const g: Record<string, string> = {};
    if (!f.lama) g.lama = "Wajib diisi";
    if (f.baru.length < 8 || !/[A-Za-z]/.test(f.baru) || !/\d/.test(f.baru)) g.baru = "Minimal 8 karakter, mengandung huruf dan angka";
    if (f.baru !== f.ulangi) g.ulangi = "Ulangi kata sandi tidak sama";
    setErr(g);
    if (Object.keys(g).length) return;
    setSibuk(true);
    try {
      await korporatApi.post("/ganti-password", f);
      toast.success("Kata sandi diganti");
      setF({ lama: "", baru: "", ulangi: "" });
      await qc.invalidateQueries({ queryKey: ["korporat", "saya"] });
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    } finally {
      setSibuk(false);
    }
  };
  return (
    <Card className="mx-auto max-w-md">
      <h2 className="mb-1 flex items-center gap-2 text-base font-bold">
        <KeyRound className="size-4" /> Ganti kata sandi
      </h2>
      {wajib && <p className="mb-4 text-sm text-muted">Anda masuk dengan kata sandi sementara. Ganti kata sandi untuk melanjutkan.</p>}
      <form onSubmit={simpan} className="space-y-4" noValidate>
        <Field label="Kata sandi lama" required error={err.lama}>
          <Input type="password" autoComplete="current-password" value={f.lama} onChange={(e) => setF({ ...f, lama: e.target.value })} maxLength={200} />
        </Field>
        <Field label="Kata sandi baru" required error={err.baru} hint="Minimal 8 karakter (atau sesuai kebijakan RS), huruf & angka">
          <Input type="password" autoComplete="new-password" value={f.baru} onChange={(e) => setF({ ...f, baru: e.target.value })} maxLength={200} />
        </Field>
        <Field label="Ulangi kata sandi baru" required error={err.ulangi}>
          <Input type="password" autoComplete="new-password" value={f.ulangi} onChange={(e) => setF({ ...f, ulangi: e.target.value })} maxLength={200} />
        </Field>
        <Button type="submit" className="w-full" loading={sibuk}>
          Simpan
        </Button>
      </form>
    </Card>
  );
}

// =============================================================================
// Dasbor
// =============================================================================
function Dasbor({ saya }: { saya: Saya }) {
  const punya = (h: Hak) => saya.hak.includes(h);
  const pertama = (["PESERTA", "REKAP", "PENGAJUAN", "TAGIHAN"] as Hak[]).find(punya) ?? "AKUN";
  const [tab, setTab] = useState<string>(pertama);
  return (
    <>
      <PageHeader title={saya.perusahaan} description="Hasil kelaikan kerja karyawan, rekap per departemen, pengajuan peserta, dan tagihan MCU." />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "PESERTA", label: "Peserta", icon: <Users />, hidden: !punya("PESERTA") },
          { value: "REKAP", label: "Rekap Departemen", icon: <FileSpreadsheet />, hidden: !punya("REKAP") },
          { value: "PENGAJUAN", label: "Pengajuan Peserta", icon: <ClipboardList />, hidden: !punya("PENGAJUAN") },
          { value: "TAGIHAN", label: "Tagihan", icon: <Receipt />, hidden: !punya("TAGIHAN") },
          { value: "AKUN", label: "Akun", icon: <KeyRound /> },
        ]}
      />
      {tab === "PESERTA" && punya("PESERTA") && <TabPeserta />}
      {tab === "REKAP" && punya("REKAP") && <TabRekap />}
      {tab === "PENGAJUAN" && punya("PENGAJUAN") && <TabPengajuan />}
      {tab === "TAGIHAN" && punya("TAGIHAN") && <TabTagihan />}
      {tab === "AKUN" && (
        <div className="space-y-4">
          <Card>
            <p className="text-sm">
              <b>{saya.nama}</b> · {saya.email}
              {saya.jabatan ? ` · ${saya.jabatan}` : ""}
            </p>
            <p className="mt-1 text-xs text-muted">Hak akses: {saya.hak.join(", ")}</p>
          </Card>
          <GantiPassword />
        </div>
      )}
    </>
  );
}

// ---- Peserta ------------------------------------------------------------------------
function TabPeserta() {
  const [f, setF] = useState({ dari: awalBulan(), sampai: toInputDate(), status: "", kesimpulan: "", bagian: "", q: "", page: 1 });
  const q = { dari: f.dari, sampai: f.sampai, status: f.status, kesimpulan: f.kesimpulan, bagian: f.bagian, q: f.q };
  const valid = Boolean(f.dari && f.sampai && f.sampai >= f.dari);
  const data = useQuery({
    queryKey: ["korporat", "peserta", f],
    queryFn: ({ signal }) => korporatApi.list<PesertaHr>("/peserta", { ...q, page: f.page, limit: 20 }, signal),
    placeholderData: keepPreviousData,
    enabled: valid,
  });
  const [buka, setBuka] = useState<number | null>(null);
  const [ekspor, setEkspor] = useState(false);

  const unduh = async () => {
    setEkspor(true);
    try {
      const rows = await korporatApi.get<PesertaHr[]>("/peserta/ekspor", q);
      if (!rows.length) return toast.info("Tidak ada data untuk diunduh");
      unduhCsv(
        `peserta-mcu-${f.dari}-${f.sampai}`,
        ["No. MCU", "Tanggal", "NIP", "Nama", "Bagian", "Jabatan", "Paket", "Status", "Kesimpulan", "Hasil rinci dibagikan"],
        rows.map((r) => [r.no_mcu, r.tanggal.slice(0, 10), r.nip_karyawan, r.nama, r.bagian, r.jabatan, r.paket_nama, STATUS_MCU[r.status]?.label ?? r.status, r.kesimpulan ? KESIMPULAN[r.kesimpulan].label : "", r.persetujuan_rinci ? "Ya" : "Tidak"]),
        [2],
      );
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setEkspor(false);
    }
  };

  const columns: Column<PesertaHr>[] = [
    { key: "tgl", header: "Tanggal", className: "whitespace-nowrap", cell: (r) => tanggal(r.tanggal) },
    { key: "nama", header: "Karyawan", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{[r.nip_karyawan, r.bagian, r.jabatan].filter(Boolean).join(" · ") || "-"}</p></div> },
    { key: "paket", header: "Paket", hideOnMobile: true, cell: (r) => r.paket_nama },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_MCU[r.status]?.tone}>{STATUS_MCU[r.status]?.label ?? r.status}</Badge> },
    { key: "kes", header: "Kesimpulan", cell: (r) => (r.kesimpulan ? <Badge tone={KESIMPULAN[r.kesimpulan].tone}>{KESIMPULAN[r.kesimpulan].label}</Badge> : "-") },
    { key: "rinci", header: "Hasil rinci", hideOnMobile: true, cell: (r) => (r.persetujuan_rinci ? <Badge tone="success">Dibagikan</Badge> : <span className="text-xs text-muted">Kesimpulan saja</span>) },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <Field label="Dari">
          <Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value, page: 1 })} />
        </Field>
        <Field label="Sampai">
          <Input type="date" value={f.sampai} min={f.dari} onChange={(e) => setF({ ...f, sampai: e.target.value, page: 1 })} />
        </Field>
        <Field label="Status">
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })} options={[{ value: "", label: "Semua" }, ...Object.entries(STATUS_MCU).map(([value, v]) => ({ value, label: v.label }))]} />
        </Field>
        <Field label="Kesimpulan">
          <Select value={f.kesimpulan} onChange={(e) => setF({ ...f, kesimpulan: e.target.value, page: 1 })} options={[{ value: "", label: "Semua" }, ...Object.entries(KESIMPULAN).map(([value, v]) => ({ value, label: v.label }))]} />
        </Field>
        <Field label="Bagian">
          <Input value={f.bagian} onChange={(e) => setF({ ...f, bagian: e.target.value, page: 1 })} maxLength={100} placeholder="Semua" />
        </Field>
        <SearchInput value={f.q} onChange={(v) => setF({ ...f, q: v, page: 1 })} placeholder="Nama / NIP / No. MCU" className="w-full sm:w-60" />
        <Button variant="outline" icon={<Download />} loading={ekspor} disabled={!valid} onClick={unduh}>
          Unduh CSV
        </Button>
      </div>
      {!valid && <Alert tone="warning" className="m-4">Rentang tanggal tidak valid.</Alert>}
      <DataTable
        columns={columns}
        rows={data.data?.data}
        rowKey={(r) => r.id}
        loading={data.isLoading}
        error={data.error ? errorMessage(data.error) : null}
        onRetry={() => data.refetch()}
        onRowClick={(r) => setBuka(r.id)}
        empty={<EmptyState icon={<Users />} title="Belum ada peserta" description="Peserta MCU yang dibiayai perusahaan pada periode ini akan tampil di sini." />}
      />
      <Pagination meta={data.data?.meta} onPageChange={(p) => setF({ ...f, page: p })} className="border-t border-border p-4" />
      <DetailPeserta id={buka} onClose={() => setBuka(null)} />
    </Card>
  );
}

const LABEL_POS: Record<string, string> = { anamnesis: "Anamnesis", fisik: "Pemeriksaan fisik", visus: "Visus & buta warna", audiometri: "Audiometri", spirometri: "Spirometri" };

function DetailPeserta({ id, onClose }: { id: number | null; onClose: () => void }) {
  const d = useKorporatQuery<PesertaDetailHr>(["peserta", id ?? 0], `/peserta/${id}`, undefined, { enabled: Boolean(id) });
  const m = d.data;
  const cetak = (mode: "sertifikat" | "hasil") => window.open(`/portal/korporat/cetak/peserta/${id}?mode=${mode}`, "_blank", "noopener");
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} title={m ? m.nama : "Peserta MCU"} description={m ? `${m.no_mcu} · ${tanggal(m.tanggal)}` : undefined}>
      {d.isLoading ? (
        <Spinner />
      ) : d.error ? (
        <ErrorState message={errorMessage(d.error)} onRetry={() => d.refetch()} />
      ) : m ? (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-3">
            <div><dt className="text-xs text-muted">NIP / bagian</dt><dd>{[m.nip_karyawan, m.bagian, m.jabatan].filter(Boolean).join(" / ") || "-"}</dd></div>
            <div><dt className="text-xs text-muted">Paket</dt><dd>{m.paket_nama}</dd></div>
            <div><dt className="text-xs text-muted">Status</dt><dd><Badge tone={STATUS_MCU[m.status]?.tone}>{STATUS_MCU[m.status]?.label}</Badge></dd></div>
            <div><dt className="text-xs text-muted">Kesimpulan</dt><dd>{m.kesimpulan ? <Badge tone={KESIMPULAN[m.kesimpulan].tone}>{KESIMPULAN[m.kesimpulan].label}</Badge> : "Belum ada"}</dd></div>
          </dl>
          {m.status === "SELESAI" && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<Printer />} onClick={() => cetak("sertifikat")}>
                Cetak sertifikat kelaikan
              </Button>
              {m.rinci && (
                <Button size="sm" variant="outline" icon={<Printer />} onClick={() => cetak("hasil")}>
                  Cetak hasil rinci
                </Button>
              )}
            </div>
          )}
          {!m.rinci ? (
            <Alert tone="info" title="Hanya kesimpulan kelaikan kerja">
              Hasil rinci (pemeriksaan, catatan & saran dokter) hanya tersedia bila karyawan memberi persetujuan — melalui portal pasien atau formulir tertulis di rumah sakit.
            </Alert>
          ) : (
            <>
              <Alert tone="success" title="Karyawan menyetujui pembagian hasil rinci">
                <span className="inline-flex items-center gap-1"><ShieldCheck className="size-4" /> Gunakan hanya untuk keperluan kesehatan kerja; jaga kerahasiaannya.</span>
              </Alert>
              {m.rinci.catatan_kesimpulan && <p><b>Catatan dokter:</b> {m.rinci.catatan_kesimpulan}</p>}
              {m.rinci.saran && <p><b>Saran:</b> {m.rinci.saran}</p>}
              {Object.entries(m.rinci.pos).map(([pos, isi]) => (
                <div key={pos}>
                  <p className="mb-1 font-semibold">{LABEL_POS[pos] ?? pos}</p>
                  <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                    {Object.entries(isi ?? {}).filter(([, v]) => v !== null && v !== "").map(([k, v]) => (
                      <div key={k} className="flex gap-2"><dt className="w-40 shrink-0 text-xs text-muted">{k.replace(/_/g, " ")}</dt><dd className="text-xs">{Array.isArray(v) ? v.join(", ") : String(v)}</dd></div>
                    ))}
                  </dl>
                </div>
              ))}
              {m.rinci.penunjang.length > 0 && (
                <div>
                  <p className="mb-1 font-semibold">Pemeriksaan penunjang</p>
                  <ul className="list-disc space-y-1 pl-5 text-xs">
                    {m.rinci.penunjang.map((o) => (
                      <li key={o.no_order}>{o.ringkasan ?? o.jenis} {o.jumlah_abnormal > 0 ? <Badge tone="warning">{o.jumlah_abnormal} nilai di luar rujukan</Badge> : null}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      ) : null}
    </Drawer>
  );
}

// ---- Rekap per departemen -----------------------------------------------------------------
function TabRekap() {
  const [f, setF] = useState({ dari: awalBulan(), sampai: toInputDate() });
  const valid = Boolean(f.dari && f.sampai && f.sampai >= f.dari);
  const r = useKorporatQuery<Rekap>(["rekap", f], "/rekap", f, { enabled: valid });
  const pct = (n: number, t: number) => (t ? `${Math.round((n / t) * 100)}%` : "0%");
  const tot = r.data?.total;
  const columns: Column<Rekap["per_bagian"][number]>[] = [
    { key: "bagian", header: "Bagian / departemen", cell: (x) => <b>{x.bagian}</b> },
    { key: "total", header: "Peserta", align: "right", cell: (x) => angka(x.total) },
    { key: "selesai", header: "Selesai", align: "right", cell: (x) => angka(x.selesai) },
    { key: "proses", header: "Dalam proses", align: "right", hideOnMobile: true, cell: (x) => angka(x.proses) },
    { key: "fit", header: "Fit", align: "right", cell: (x) => angka(x.fit) },
    { key: "fc", header: "Fit catatan", align: "right", cell: (x) => angka(x.fit_catatan) },
    { key: "tu", header: "Temp. unfit", align: "right", cell: (x) => angka(x.temporary_unfit) },
    { key: "u", header: "Unfit", align: "right", cell: (x) => angka(x.unfit) },
  ];
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari"><Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} /></Field>
          <Field label="Sampai"><Input type="date" value={f.sampai} min={f.dari} onChange={(e) => setF({ ...f, sampai: e.target.value })} /></Field>
          <Button
            variant="outline"
            icon={<Download />}
            disabled={!r.data?.per_bagian.length}
            onClick={() =>
              r.data &&
              unduhCsv(
                `rekap-mcu-departemen-${f.dari}-${f.sampai}`,
                ["Bagian", "Peserta", "Selesai", "Dalam proses", "Fit", "Fit dengan catatan", "Temporary unfit", "Unfit"],
                [...r.data.per_bagian, r.data.total].map((x) => [x.bagian, x.total, x.selesai, x.proses, x.fit, x.fit_catatan, x.temporary_unfit, x.unfit]),
              )
            }
          >
            Unduh CSV
          </Button>
        </div>
        {!valid && <Alert tone="warning" className="mt-3">Rentang tanggal tidak valid.</Alert>}
      </Card>
      {tot && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Peserta" value={angka(tot.total)} />
          <StatCard label="Fit" value={`${angka(tot.fit)} (${pct(tot.fit, tot.selesai)})`} />
          <StatCard label="Fit dengan catatan" value={`${angka(tot.fit_catatan)} (${pct(tot.fit_catatan, tot.selesai)})`} />
          <StatCard label="Temp. unfit / unfit" value={`${angka(tot.temporary_unfit + tot.unfit)} (${pct(tot.temporary_unfit + tot.unfit, tot.selesai)})`} />
        </div>
      )}
      <Card padded={false}>
        <DataTable columns={columns} rows={r.data?.per_bagian} rowKey={(x) => x.bagian} loading={r.isLoading} error={r.error ? errorMessage(r.error) : null} onRetry={() => r.refetch()} empty={<EmptyState title="Belum ada peserta pada periode ini" />} />
      </Card>
      <p className="text-xs text-muted">Rekap hanya memuat kategori kelaikan kerja — temuan klinis individu tidak ditampilkan.</p>
    </div>
  );
}

// ---- Pengajuan peserta -----------------------------------------------------------------
const KOLOM_CSV = ["nik", "nama", "jenis_kelamin", "tanggal_lahir", "tempat_lahir", "no_hp", "email", "nip_karyawan", "bagian", "jabatan"];

/** Parser CSV (tanda kutip, pemisah koma / titik koma). Kolom di luar templat diabaikan. */
function parseCsv(text: string): Record<string, string>[] {
  const clean = text.replace(/^﻿/, "");
  const first = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (q) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()));
  if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  // `="…"` = kolom identitas templat yang dipaksa teks (dibuka langsung tanpa melalui Excel).
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, bukaTeksExcel((r[i] ?? "").trim()).trim()]).filter(([k, v]) => KOLOM_CSV.includes(k) && v !== "")));
}
const normTanggal = (v?: string) => {
  const m = v?.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v ?? "";
};

function TabPengajuan() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [page, setPage] = useState(1);
  const [baru, setBaru] = useState(false);
  const [buka, setBuka] = useState<number | null>(null);
  const data = useQuery({ queryKey: ["korporat", "pengajuan", page], queryFn: ({ signal }) => korporatApi.list<Pengajuan>("/pengajuan", { page, limit: 20 }, signal), placeholderData: keepPreviousData });
  const batal = useMutation({ mutationFn: (id: number) => korporatApi.post(`/pengajuan/${id}/batal`), onSuccess: () => qc.invalidateQueries({ queryKey: ["korporat", "pengajuan"] }) });
  const detail = useKorporatQuery<Pengajuan>(["pengajuan-detail", buka ?? 0], `/pengajuan/${buka}`, undefined, { enabled: Boolean(buka) });

  const columns: Column<Pengajuan>[] = [
    { key: "no", header: "No. pengajuan", cell: (r) => <span className="font-mono text-xs">{r.no_pengajuan}</span> },
    { key: "tgl", header: "Tanggal MCU", cell: (r) => tanggal(r.tanggal) },
    { key: "paket", header: "Paket", hideOnMobile: true, cell: (r) => r.paket_nama },
    { key: "jml", header: "Peserta", align: "right", cell: (r) => angka(r.jumlah_peserta) },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_PENGAJUAN[r.status].tone}>{STATUS_PENGAJUAN[r.status].label}</Badge> },
    { key: "hasil", header: "Hasil", hideOnMobile: true, cell: (r) => (r.status === "SELESAI" ? `${r.jumlah_berhasil ?? 0} terdaftar, ${r.jumlah_gagal ?? 0} gagal` : r.alasan_tolak ?? "-") },
  ];
  const d = detail.data;
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <p className="text-sm text-muted">Ajukan daftar peserta & jadwal MCU; rumah sakit memeriksa lalu mendaftarkan peserta.</p>
        <Button icon={<Upload />} onClick={() => setBaru(true)}>
          Pengajuan baru
        </Button>
      </div>
      <DataTable columns={columns} rows={data.data?.data} rowKey={(r) => r.id} loading={data.isLoading} error={data.error ? errorMessage(data.error) : null} onRetry={() => data.refetch()} onRowClick={(r) => setBuka(r.id)} empty={<EmptyState icon={<ClipboardList />} title="Belum ada pengajuan" />} />
      <Pagination meta={data.data?.meta} onPageChange={setPage} className="border-t border-border p-4" />
      <PengajuanBaru open={baru} onClose={() => setBaru(false)} />
      <Drawer open={buka !== null} onOpenChange={(o) => !o && setBuka(null)} title={d ? `Pengajuan ${d.no_pengajuan}` : "Pengajuan"} description={d ? `${d.paket_nama} · ${tanggal(d.tanggal)}` : undefined}>
        {detail.isLoading ? <Spinner /> : detail.error ? <ErrorState message={errorMessage(detail.error)} /> : d ? (
          <div className="space-y-4 text-sm">
            <p>
              <Badge tone={STATUS_PENGAJUAN[d.status].tone}>{STATUS_PENGAJUAN[d.status].label}</Badge> · diajukan {tanggalJam(d.created_at)} oleh {d.pengaju_nama}
            </p>
            {d.alasan_tolak && <Alert tone="danger" title="Ditolak">{d.alasan_tolak}</Alert>}
            {d.status === "DIAJUKAN" && (
              <Button
                variant="danger-ghost"
                size="sm"
                loading={batal.isPending}
                onClick={async () => {
                  if (!(await confirm({ title: "Batalkan pengajuan ini?", tone: "danger", confirmText: "Batalkan" }))) return;
                  try {
                    await batal.mutateAsync(d.id);
                    toast.success("Pengajuan dibatalkan");
                    setBuka(null);
                  } catch (e) {
                    toast.error(errorMessage(e));
                  }
                }}
              >
                Batalkan pengajuan
              </Button>
            )}
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-1">#</th><th>Nama</th><th>NIP / bagian</th><th>{d.hasil ? "Hasil" : "Tgl lahir"}</th>
                </tr>
              </thead>
              <tbody>
                {(d.baris ?? []).map((b, i) => {
                  const h = d.hasil?.find((x) => x.baris === i + 1);
                  return (
                    <tr key={i} className="border-t border-border align-top">
                      <td className="py-1">{i + 1}</td>
                      <td>{b.nama}</td>
                      <td>{[b.nip_karyawan, b.bagian].filter(Boolean).join(" / ") || "-"}</td>
                      <td>{h ? (h.ok ? <span className="text-success">{h.no_mcu}</span> : <span className="text-danger">{h.pesan}</span>) : tanggal(b.tanggal_lahir)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Drawer>
    </Card>
  );
}

function PengajuanBaru({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ paket_id: "", tanggal: "", batch: "", catatan: "" });
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [namaFile, setNamaFile] = useState("");
  const [galat, setGalat] = useState<{ baris: number; detail: Record<string, string> }[]>([]);
  const [err, setErr] = useState<Record<string, string>>({});
  const paket = useKorporatQuery<{ id: number; kode: string; nama: string }[]>(["paket", f.tanggal], "/paket", { tanggal: f.tanggal || undefined }, { enabled: open });
  const kirim = useMutation({ mutationFn: (body: unknown) => korporatApi.post<Pengajuan>("/pengajuan", body), onSuccess: () => qc.invalidateQueries({ queryKey: ["korporat", "pengajuan"] }) });
  const tutup = () => {
    setF({ paket_id: "", tanggal: "", batch: "", catatan: "" });
    setRows([]);
    setNamaFile("");
    setGalat([]);
    setErr({});
    onClose();
  };
  const pilih = async (file?: File) => {
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name)) return toast.error("Gunakan berkas CSV (simpan dari Excel sebagai CSV)");
    if (file.size > 2 * 1024 * 1024) return toast.error("Berkas maksimal 2 MB");
    const data = parseCsv(await file.text()).map((r) => ({ ...r, tanggal_lahir: normTanggal(r.tanggal_lahir), jenis_kelamin: (r.jenis_kelamin ?? "").toUpperCase().slice(0, 1) }));
    if (!data.length) return toast.error("Berkas kosong / header tidak dikenali");
    if (data.length > 500) return toast.error("Maksimal 500 peserta per pengajuan");
    // Excel yang membuka NIK sebagai angka menyimpannya "3,20101E+15" (digit terakhir hilang) — tolak, jangan ditebak.
    const rusak = data.findIndex((r: Record<string, string | undefined>) => /\d[.,]?\d*e[+-]?\d+$/i.test(r.nik ?? "") || /\d[.,]?\d*e[+-]?\d+$/i.test(r.no_hp ?? ""));
    if (rusak >= 0) return toast.error(`Baris ${rusak + 2}: NIK/No. HP terbaca sebagai angka ilmiah (mis. 3,2E+15). Format kolom NIK & No. HP sebagai Teks di Excel, ketik ulang, lalu simpan sebagai CSV.`, { duration: 10_000 });
    setRows(data);
    setNamaFile(file.name);
    setGalat([]);
  };
  // NIK (0), No. HP (5), NIP (7) ditulis ="…" agar Excel tidak membulatkan 16 digit / membuang nol di depan.
  const templat = () => unduhCsv("templat-pengajuan-mcu", KOLOM_CSV, [["3201010101900001", "BUDI SANTOSO", "L", "15/08/1990", "Bandung", "081234567890", "", "K-001", "Produksi", "Operator"]], [0, 5, 7]);
  const besok = useMemo(() => toInputDate(), []);
  const simpan = async () => {
    const g: Record<string, string> = {};
    if (!f.paket_id) g.paket_id = "Pilih paket";
    if (!f.tanggal) g.tanggal = "Tanggal wajib diisi";
    else if (f.tanggal < besok) g.tanggal = "Tidak boleh di masa lalu";
    if (!rows.length) g.rows = "Unggah daftar peserta";
    setErr(g);
    if (Object.keys(g).length) return;
    try {
      const r = await kirim.mutateAsync({ paket_id: Number(f.paket_id), tanggal: f.tanggal, batch: f.batch || null, catatan: f.catatan || null, rows });
      toast.success(`Pengajuan ${r.no_pengajuan} terkirim (${r.jumlah_peserta} peserta)`);
      tutup();
    } catch (e) {
      const rinci = e instanceof ApiError ? (e.fields as unknown as { baris?: { baris: number; detail: Record<string, string> }[] } | undefined)?.baris : undefined;
      if (Array.isArray(rinci)) {
        setGalat(rinci);
        toast.error(errorMessage(e));
      } else toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && tutup()}
      title="Pengajuan peserta & jadwal MCU"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={tutup}>Batal</Button>
          <Button loading={kirim.isPending} onClick={simpan}>Kirim pengajuan</Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Tanggal MCU" required error={err.tanggal}>
          <Input type="date" min={besok} value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value, paket_id: "" })} />
        </Field>
        <Field label="Paket (sesuai kontrak)" required error={err.paket_id} hint={paket.data && !paket.data.length ? "Tidak ada kontrak paket MCU yang berlaku pada tanggal ini" : undefined}>
          <Select value={f.paket_id} onChange={(e) => setF({ ...f, paket_id: e.target.value })} placeholder="Pilih paket" options={(paket.data ?? []).map((p) => ({ value: String(p.id), label: p.nama }))} />
        </Field>
        <Field label="Label rombongan" hint="mis. MCU Tahunan 2027 Gel. 1">
          <Input value={f.batch} onChange={(e) => setF({ ...f, batch: e.target.value })} maxLength={60} />
        </Field>
        <Field label="Catatan untuk RS">
          <Textarea rows={1} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={500} />
        </Field>
        <Field label="Daftar peserta (CSV)" required error={err.rows} className="sm:col-span-2" hint="Kolom: nik, nama, jenis_kelamin (L/P), tanggal_lahir (dd/mm/yyyy), tempat_lahir, no_hp, email, nip_karyawan, bagian, jabatan. NIK wajib. Di Excel, format kolom nik, no_hp & nip_karyawan sebagai Teks (NIK 16 digit terpotong bila berformat angka).">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" icon={<Upload />} onClick={() => fileRef.current?.click()}>Pilih berkas</Button>
            <Button variant="ghost" icon={<Download />} onClick={templat}>Unduh templat</Button>
            {namaFile && <span className="text-xs text-muted">{namaFile} · {rows.length} baris</span>}
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { void pilih(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
        </Field>
      </FormGrid>
      {galat.length > 0 && (
        <Alert tone="danger" title={`${galat.length} baris perlu diperbaiki`} className="mt-4">
          <ul className="max-h-40 list-disc overflow-auto pl-5 text-xs">
            {galat.map((g) => (
              <li key={g.baris}>Baris {g.baris}: {Object.entries(g.detail).map(([k, v]) => `${k} — ${v}`).join("; ")}</li>
            ))}
          </ul>
        </Alert>
      )}
    </Modal>
  );
}

// ---- Tagihan --------------------------------------------------------------------------
const STATUS_TAGIHAN: Record<Tagihan["status"], { label: string; tone: "warning" | "info" | "success" }> = {
  DIKIRIM: { label: "Belum dibayar", tone: "warning" },
  SEBAGIAN: { label: "Dibayar sebagian", tone: "info" },
  DIBAYAR: { label: "Lunas", tone: "success" },
};

function TabTagihan() {
  const data = useKorporatQuery<Tagihan[]>(["tagihan"], "/tagihan");
  const [buka, setBuka] = useState<number | null>(null);
  const d = useKorporatQuery<TagihanDetail>(["tagihan", buka ?? 0], `/tagihan/${buka}`, undefined, { enabled: Boolean(buka) });
  const columns: Column<Tagihan>[] = [
    { key: "no", header: "No. invoice", cell: (r) => <span className="font-mono text-xs">{r.no_invoice}</span> },
    { key: "periode", header: "Periode", hideOnMobile: true, cell: (r) => `${tanggal(r.periode_dari)} – ${tanggal(r.periode_sampai)}` },
    { key: "total", header: "Total", align: "right", cell: (r) => rupiah(r.total) },
    { key: "sisa", header: "Sisa", align: "right", cell: (r) => rupiah(r.sisa) },
    { key: "jt", header: "Jatuh tempo", hideOnMobile: true, cell: (r) => tanggal(r.jatuh_tempo) },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_TAGIHAN[r.status].tone}>{STATUS_TAGIHAN[r.status].label}</Badge> },
  ];
  const t = d.data;
  return (
    <Card padded={false}>
      <DataTable columns={columns} rows={data.data} rowKey={(r) => r.id} loading={data.isLoading} error={data.error ? errorMessage(data.error) : null} onRetry={() => data.refetch()} onRowClick={(r) => setBuka(r.id)} empty={<EmptyState icon={<Receipt />} title="Belum ada tagihan terkirim" />} />
      <Drawer open={buka !== null} onOpenChange={(o) => !o && setBuka(null)} title={t ? `Invoice ${t.no_invoice}` : "Invoice"} description={t ? `${tanggal(t.periode_dari)} – ${tanggal(t.periode_sampai)}` : undefined}>
        {d.isLoading ? <Spinner /> : d.error ? <ErrorState message={errorMessage(d.error)} /> : t ? (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-3 gap-3">
              <StatCard label="Total" value={rupiah(t.total)} />
              <StatCard label="Dibayar" value={rupiah(t.dibayar)} />
              <StatCard label="Sisa" value={rupiah(t.sisa)} />
            </div>
            <Button size="sm" variant="outline" icon={<Printer />} onClick={() => window.open(`/portal/korporat/cetak/tagihan/${t.id}`, "_blank", "noopener")}>
              Cetak rincian
            </Button>
            <table className="w-full text-xs">
              <thead><tr className="text-left text-muted"><th className="py-1">No. MCU</th><th>Karyawan</th><th>Paket</th><th className="text-right">Nominal</th></tr></thead>
              <tbody>
                {t.item_mcu.map((x) => (
                  <tr key={x.no_tagihan} className="border-t border-border"><td className="py-1 font-mono">{x.no_mcu}</td><td>{x.nama}{x.nip_karyawan ? ` (${x.nip_karyawan})` : ""}</td><td>{x.paket_nama}</td><td className="text-right">{rupiah(x.nominal)}</td></tr>
                ))}
                {t.lainnya.jumlah > 0 && (
                  <tr className="border-t border-border"><td className="py-1" colSpan={3}>Layanan lain yang ditanggung perusahaan ({t.lainnya.jumlah} tagihan, rincian pada invoice resmi)</td><td className="text-right">{rupiah(t.lainnya.nominal)}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        ) : null}
      </Drawer>
    </Card>
  );
}
