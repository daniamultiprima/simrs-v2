"use client";

/**
 * MEDICAL CHECK UP — daftar peserta, pendaftaran perorangan, & impor rombongan (CSV).
 * Pendaftaran otomatis membuat kunjungan di unit MCU dan menerapkan paket MCU
 * (order lab/radiologi + tindakan pos), ditagihkan ke perusahaan sesuai kontrak.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { BarChart3, ClipboardCheck, FileSpreadsheet, FileText, Handshake, Plus, Upload, UserPlus } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { NikInput, TeleponInput } from "@/components/ui/standar-input";
import { cekNik, cekTelepon } from "@/lib/standar";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { KESIMPULAN, STATUS_MCU, useMcuAction, usePesertaList, type HasilImpor, type PesertaMcu } from "./api";

// ---------------------------------------------------------------------------------
// Pendaftaran perorangan
// ---------------------------------------------------------------------------------
type DaftarForm = {
  mode: "lama" | "baru";
  pasien_id: number | null;
  nik: string;
  nama: string;
  jenis_kelamin: "" | "L" | "P";
  tanggal_lahir: string;
  no_hp: string;
  alamat: string;
  paket_id: number | null;
  penjamin_id: number | null;
  tanggal: string;
  nip_karyawan: string;
  bagian: string;
  jabatan: string;
  batch: string;
};
const DAFTAR_KOSONG = (): DaftarForm => ({ mode: "lama", pasien_id: null, nik: "", nama: "", jenis_kelamin: "", tanggal_lahir: "", no_hp: "", alamat: "", paket_id: null, penjamin_id: null, tanggal: toInputDate(), nip_karyawan: "", bagian: "", jabatan: "", batch: "" });

function DaftarModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const action = useMcuAction();
  const [f, setF] = useState<DaftarForm>(DAFTAR_KOSONG);
  const [err, setErr] = useState<Record<string, string>>({});

  const simpan = async () => {
    if (!f.paket_id || !f.penjamin_id) return toast.error("Paket & perusahaan / penjamin wajib dipilih");
    if (f.mode === "lama" && !f.pasien_id) return toast.error("Pilih pasien");
    if (f.mode === "baru" && (!f.nama.trim() || !f.jenis_kelamin || !f.tanggal_lahir)) return toast.error("Nama, jenis kelamin & tanggal lahir wajib diisi");
    if (f.mode === "baru") {
      const e: Record<string, string> = {};
      const nikGalat = f.nik ? cekNik(f.nik) : null;
      if (nikGalat) e.nik = nikGalat;
      const hp = f.no_hp.trim() ? cekTelepon(f.no_hp) : null;
      if (hp && !hp.ok) e.no_hp = hp.pesan;
      setErr(e);
      if (Object.keys(e).length) return toast.error(Object.values(e)[0]);
    }
    const body = {
      paket_id: f.paket_id,
      penjamin_id: f.penjamin_id,
      tanggal: f.tanggal,
      nip_karyawan: f.nip_karyawan || null,
      bagian: f.bagian || null,
      jabatan: f.jabatan || null,
      batch: f.batch || null,
      ...(f.mode === "lama"
        ? { pasien_id: f.pasien_id }
        : { pasien: { nik: f.nik || null, nama: f.nama, jenis_kelamin: f.jenis_kelamin, tanggal_lahir: f.tanggal_lahir, no_hp: f.no_hp || null, alamat: f.alamat || null } }),
    };
    try {
      const r = (await action.mutateAsync({ path: "/mcu/peserta", body })) as PesertaMcu;
      toast.success(`Peserta ${r.no_mcu} terdaftar`);
      onOpenChange(false);
      setF(DAFTAR_KOSONG());
      setErr({});
      router.push(`/mcu/${r.id}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Daftar Peserta MCU"
      description="Order pemeriksaan sesuai paket dibuat otomatis."
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<UserPlus />} loading={action.isPending}>
            Daftarkan
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Tabs variant="pill" value={f.mode} onValueChange={(v) => setF({ ...f, mode: v as DaftarForm["mode"] })} items={[{ value: "lama", label: "Pasien lama" }, { value: "baru", label: "Pasien baru" }]} />
        {f.mode === "lama" ? (
          <Field label="Pasien" required>
            <Combobox<number> endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(v) => setF({ ...f, pasien_id: v })} placeholder="Cari nama / No. RM / NIK" />
          </Field>
        ) : (
          <FormGrid cols={2}>
            <Field label="NIK" error={err.nik} hint="Bila sudah terdaftar, pasien lama dipakai">
              <NikInput value={f.nik} invalid={!!err.nik} onChange={(v) => setF((x) => ({ ...x, nik: v }))} />
            </Field>
            <Field label="Nama lengkap" required>
              <Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} maxLength={150} />
            </Field>
            <Field label="Jenis kelamin" required>
              <Select value={f.jenis_kelamin} onChange={(e) => setF({ ...f, jenis_kelamin: e.target.value as DaftarForm["jenis_kelamin"] })} placeholder="— Pilih —" options={[{ value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }]} />
            </Field>
            <Field label="Tanggal lahir" required>
              <Input type="date" value={f.tanggal_lahir} max={toInputDate()} onChange={(e) => setF({ ...f, tanggal_lahir: e.target.value })} />
            </Field>
            <Field label="No. HP" error={err.no_hp}>
              <TeleponInput value={f.no_hp} invalid={!!err.no_hp} onChange={(v) => setF((x) => ({ ...x, no_hp: v }))} />
            </Field>
            <Field label="Alamat">
              <Input value={f.alamat} onChange={(e) => setF({ ...f, alamat: e.target.value })} maxLength={255} />
            </Field>
          </FormGrid>
        )}
        <FormGrid cols={2}>
          <Field label="Paket MCU" required>
            <Combobox<number> endpoint="/paket/options" params={{ jenis: "MCU" }} value={f.paket_id} onChange={(v) => setF({ ...f, paket_id: v })} placeholder="Pilih paket" />
          </Field>
          <Field label="Perusahaan / penjamin" required>
            <Combobox<number> endpoint="/master/penjamin/options" value={f.penjamin_id} onChange={(v) => setF({ ...f, penjamin_id: v })} placeholder="Pilih perusahaan" />
          </Field>
          <Field label="Tanggal MCU" required>
            <Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />
          </Field>
          <Field label="Rombongan / batch">
            <Input value={f.batch} onChange={(e) => setF({ ...f, batch: e.target.value })} maxLength={60} placeholder="mis. PT ABC Nov 2026" />
          </Field>
          <Field label="NIP karyawan">
            <Input value={f.nip_karyawan} onChange={(e) => setF({ ...f, nip_karyawan: e.target.value })} maxLength={40} />
          </Field>
          <Field label="Bagian / jabatan">
            <div className="flex gap-2">
              <Input value={f.bagian} onChange={(e) => setF({ ...f, bagian: e.target.value })} maxLength={100} placeholder="Bagian" />
              <Input value={f.jabatan} onChange={(e) => setF({ ...f, jabatan: e.target.value })} maxLength={100} placeholder="Jabatan" />
            </div>
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------
// Impor rombongan (CSV)
// ---------------------------------------------------------------------------------
const KOLOM_CSV = ["nik", "nama", "jenis_kelamin", "tanggal_lahir", "tempat_lahir", "no_hp", "email", "alamat", "nip_karyawan", "bagian", "jabatan"];

/** Parser CSV sederhana (mendukung tanda kutip & pemisah koma / titik koma). */
function parseCsv(text: string): Record<string, string>[] {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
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
  // `="…"` = kolom identitas templat yang dipaksa teks (berkas dibuka tanpa melalui Excel).
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim().replace(/^="(.*)"$/, "$1").trim()]).filter(([k, v]) => KOLOM_CSV.includes(k) && v !== "")));
}

/** Tanggal "dd/mm/yyyy" atau "dd-mm-yyyy" → "yyyy-mm-dd". */
function normTanggal(v?: string) {
  if (!v) return v;
  const m = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v;
}

function ImporModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const action = useMcuAction();
  const fileRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState<{ paket_id: number | null; penjamin_id: number | null; tanggal: string; batch: string }>({ paket_id: null, penjamin_id: null, tanggal: toInputDate(), batch: "" });
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [namaFile, setNamaFile] = useState("");
  const [hasil, setHasil] = useState<HasilImpor | null>(null);

  const pilih = async (file?: File) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return toast.error("Berkas maksimal 2 MB");
    const data = parseCsv(await file.text()).map((r) => ({ ...r, tanggal_lahir: normTanggal(r.tanggal_lahir) ?? "", jenis_kelamin: (r.jenis_kelamin ?? "").toUpperCase().slice(0, 1) }));
    if (!data.length) return toast.error("Berkas kosong / header tidak dikenali");
    if (data.length > 500) return toast.error("Maksimal 500 baris per impor");
    // Excel yang membuka NIK sebagai angka menyimpannya "3,20101E+15" (digit terakhir hilang) — tolak, jangan ditebak.
    const rusak = data.findIndex((r: Record<string, string | undefined>) => /\d[.,]?\d*e[+-]?\d+$/i.test(r.nik ?? "") || /\d[.,]?\d*e[+-]?\d+$/i.test(r.no_hp ?? ""));
    if (rusak >= 0) return toast.error(`Baris ${rusak + 2}: NIK/No. HP terbaca sebagai angka ilmiah (mis. 3,2E+15). Format kolom NIK & No. HP sebagai Teks di Excel, ketik ulang, lalu simpan sebagai CSV.`, { duration: 10_000 });
    setRows(data);
    setNamaFile(file.name);
    setHasil(null);
  };

  const unduhTemplate = () => {
    // NIK, No. HP, NIP ditulis ="…" agar Excel menyimpannya sebagai TEKS: tanpa itu NIK 16 digit dibulatkan
    // (presisi Excel 15 digit) dan nol di depan No. HP hilang.
    const blob = new Blob([`${KOLOM_CSV.join(",")}\n"=""3201010101900001""",BUDI SANTOSO,L,15/08/1990,Bandung,"=""081234567890""",,Jl. Merdeka 1,"=""K-001""",Produksi,Operator\n`], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "template-impor-mcu.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const kirim = async () => {
    if (!f.paket_id || !f.penjamin_id) return toast.error("Paket & perusahaan wajib dipilih");
    if (!rows.length) return toast.error("Pilih berkas CSV");
    try {
      const r = (await action.mutateAsync({ path: "/mcu/peserta/impor", body: { ...f, batch: f.batch || null, rows } })) as HasilImpor;
      setHasil(r);
      if (r.gagal) toast.warning(`${r.berhasil} berhasil, ${r.gagal} gagal — lihat rincian`);
      else toast.success(`${r.berhasil} peserta terdaftar`);
    } catch (e) {
      toastGagal(e);
    }
  };

  const tutup = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setRows([]);
      setNamaFile("");
      setHasil(null);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={tutup}
      size="xl"
      title="Impor Peserta Rombongan"
      description="Unggah CSV daftar karyawan (maks. 500 baris). Baris yang gagal dilaporkan tanpa menggagalkan baris lain."
      footer={
        <>
          <Button variant="ghost" onClick={() => tutup(false)}>
            Tutup
          </Button>
          {!hasil && (
            <Button icon={<Upload />} loading={action.isPending} disabled={!rows.length} onClick={kirim}>
              Impor {rows.length ? `${rows.length} baris` : ""}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <FormGrid cols={4}>
          <Field label="Paket MCU" required>
            <Combobox<number> endpoint="/paket/options" params={{ jenis: "MCU" }} value={f.paket_id} onChange={(v) => setF({ ...f, paket_id: v })} />
          </Field>
          <Field label="Perusahaan" required>
            <Combobox<number> endpoint="/master/penjamin/options" value={f.penjamin_id} onChange={(v) => setF({ ...f, penjamin_id: v })} />
          </Field>
          <Field label="Tanggal MCU" required>
            <Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />
          </Field>
          <Field label="Label rombongan">
            <Input value={f.batch} onChange={(e) => setF({ ...f, batch: e.target.value })} maxLength={60} />
          </Field>
        </FormGrid>
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border-strong p-4">
          <FileSpreadsheet className="size-8 text-primary-600" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold">{namaFile || "Belum ada berkas"}</p>
            <p className="text-xs text-muted">Kolom: {KOLOM_CSV.join(", ")}. Wajib: nama, jenis_kelamin (L/P), tanggal_lahir — serta nik bila pengaturan RS mewajibkan NIK (WNI ≥ 1 tahun). Di Excel, format kolom nik, no_hp &amp; nip_karyawan sebagai Teks — NIK 16 digit terpotong bila berformat angka.</p>
          </div>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { pilih(e.target.files?.[0]); e.target.value = ""; }} />
          <Button variant="ghost" size="sm" icon={<FileText />} onClick={unduhTemplate}>
            Template
          </Button>
          <Button variant="outline" size="sm" icon={<Upload />} onClick={() => fileRef.current?.click()}>
            Pilih CSV
          </Button>
        </div>

        {hasil ? (
          <div className="space-y-3">
            <Alert tone={hasil.gagal ? "warning" : "success"} title={`${angka(hasil.berhasil)} dari ${angka(hasil.total)} baris berhasil`}>
              {hasil.gagal ? "Perbaiki baris yang gagal lalu impor ulang hanya baris tersebut." : "Semua peserta terdaftar."}
            </Alert>
            <div className="scrollbar-thin max-h-80 overflow-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface-2 text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 text-left">Baris</th>
                    <th className="px-3 py-2 text-left">Nama</th>
                    <th className="px-3 py-2 text-left">Hasil</th>
                  </tr>
                </thead>
                <tbody>
                  {hasil.hasil.map((h) => (
                    <tr key={h.baris} className="border-t border-border">
                      <td className="tabular px-3 py-1.5">{h.baris}</td>
                      <td className="px-3 py-1.5">{h.nama ?? rows[h.baris - 1]?.nama ?? "-"}</td>
                      <td className="px-3 py-1.5">
                        {h.ok ? (
                          <Badge tone="success">{h.no_mcu ?? "Berhasil"}</Badge>
                        ) : (
                          <span className="text-danger">
                            {h.pesan}
                            {h.detail ? `: ${Object.entries(h.detail as Record<string, string>).map(([k, v]) => `${k} ${v}`).join("; ")}` : ""}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          rows.length > 0 && (
            <div className="scrollbar-thin max-h-72 overflow-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface-2 text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 text-left">#</th>
                    {["nik", "nama", "jenis_kelamin", "tanggal_lahir", "nip_karyawan", "bagian"].map((k) => (
                      <th key={k} className="px-3 py-2 text-left">{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 50).map((r, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="tabular px-3 py-1.5 text-muted">{i + 1}</td>
                      {["nik", "nama", "jenis_kelamin", "tanggal_lahir", "nip_karyawan", "bagian"].map((k) => (
                        <td key={k} className="px-3 py-1.5">{r[k] ?? ""}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 50 && <p className="p-2 text-center text-xs text-muted">…dan {rows.length - 50} baris lainnya</p>}
            </div>
          )
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------
// Halaman daftar peserta
// ---------------------------------------------------------------------------------
export function McuPage() {
  const router = useRouter();
  const { can } = useAuth();
  const bolehDaftar = can("mcu.daftar");
  const [s, setS] = useUrlState({ tanggal: toInputDate(), penjamin_id: "", status: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = usePesertaList({ tanggal: s.tanggal, penjamin_id: s.penjamin_id, status: s.status, q: s.q, page: Number(s.page), limit: 25 });
  const [daftar, setDaftar] = useState(false);
  const [impor, setImpor] = useState(false);

  const columns: Column<PesertaMcu>[] = [
    { key: "no", header: "No. MCU", className: "w-40", cell: (r) => <div><p className="font-mono text-xs font-semibold">{r.no_mcu}</p><p className="text-xs text-muted">{tanggal(r.tanggal)}</p></div> },
    { key: "pasien", header: "Peserta", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.nip_karyawan && ` · NIP ${r.nip_karyawan}`}{r.bagian && ` · ${r.bagian}`}</p></div> },
    { key: "perusahaan", header: "Perusahaan / paket", hideOnMobile: true, cell: (r) => <div><p>{r.penjamin_nama}</p><p className="text-xs text-muted">{r.paket_nama}</p></div> },
    {
      key: "pos",
      header: "Pos",
      align: "center",
      cell: (r) => (
        <div className="mx-auto w-20">
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full bg-primary-600" style={{ width: `${(r.pos_selesai / Math.max(1, r.pos_total)) * 100}%` }} />
          </div>
          <p className="tabular mt-1 text-xs text-muted">{r.pos_selesai}/{r.pos_total}</p>
        </div>
      ),
    },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_MCU} /> },
    { key: "kesimpulan", header: "Kesimpulan", cell: (r) => (r.kesimpulan ? <Badge tone={KESIMPULAN[r.kesimpulan].tone}>{KESIMPULAN[r.kesimpulan].label}</Badge> : <span className="text-subtle">—</span>) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Medical Check Up"
        description="Pendaftaran peserta, pemeriksaan multi-pos, kesimpulan kelaikan kerja, & sertifikat."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/mcu/rekap" className="inline-flex h-10 items-center gap-2 rounded-xl border border-border-strong px-4 text-sm font-semibold hover:bg-surface-2">
              <BarChart3 className="size-4" /> Rekap
            </Link>
            {can("mcu.kelola") && (
              <Link href="/mcu/kontrak" className="inline-flex h-10 items-center gap-2 rounded-xl border border-border-strong px-4 text-sm font-semibold hover:bg-surface-2">
                <Handshake className="size-4" /> Kontrak
              </Link>
            )}
            {bolehDaftar && (
              <>
                <Button variant="outline" icon={<Upload />} onClick={() => setImpor(true)}>
                  Impor CSV
                </Button>
                <Button icon={<Plus />} onClick={() => setDaftar(true)}>
                  Daftar Peserta
                </Button>
              </>
            )}
          </div>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Cari nama / RM / No. MCU / NIP" className="w-full sm:w-72" />
          <Input type="date" className="w-44" aria-label="Tanggal MCU" value={s.tanggal} onChange={(e) => setS({ tanggal: e.target.value, page: "1" })} />
          <Combobox<number> className="w-64" endpoint="/master/penjamin/options" value={s.penjamin_id ? Number(s.penjamin_id) : null} onChange={(v) => setS({ penjamin_id: v ? String(v) : "", page: "1" })} placeholder="Semua perusahaan" />
          <Select className="w-52" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} placeholder="Semua status" options={Object.entries(STATUS_MCU).map(([value, v]) => ({ value, label: v.label }))} />
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => router.push(`/mcu/${r.id}`)}
          empty={<EmptyState icon={<ClipboardCheck />} title="Belum ada peserta MCU" description={`Tidak ada peserta pada ${tanggal(s.tanggal)} dengan filter ini.`} />}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border p-4" />
      </Card>
      <DaftarModal open={daftar} onOpenChange={setDaftar} />
      <ImporModal open={impor} onOpenChange={setImpor} />
    </div>
  );
}
