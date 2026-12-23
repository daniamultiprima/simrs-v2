"use client";

/**
 * LAYANAN MANDIRI PEGAWAI — /saya
 * Profil, jadwal dinas saya, pengajuan (cuti/lembur/tukar dinas), slip gaji,
 * dan masa berlaku STR/SIP. Hanya data milik akun yang login.
 */
import { useState } from "react";
import Link from "next/link";
import { CalendarDays, FileText, IdCard, Plus, Wallet } from "lucide-react";
import { ApiError } from "@/lib/api";
import { jam, rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Spinner, Alert } from "@/components/ui/feedback";
import { useUrlState } from "@/hooks/use-url-state";
import { useSdmGet, useSdmMutation, type SaldoCuti } from "./api";
import { useConfirm } from "@/components/ui/confirm";
import { NAMA_BULAN, STATUS_KEPEGAWAIAN, STATUS_PENGAJUAN, bulanIni, labelBerlaku } from "./labels";
import { CutiForm, LemburForm, TukarDinasForm } from "./pengajuan-forms";

type Profil = {
  terhubung: true; id: number; nip: string; nama_lengkap: string; status_kepegawaian: string; ptkp: string; tanggal_masuk: string;
  unit_nama: string | null; jabatan_nama: string | null; atasan_nama: string | null; no_hp: string | null; email: string | null;
  no_bpjs_kes: string | null; no_bpjs_tk: string | null; bank_nama: string | null; bank_rekening: string | null;
  saldo: SaldoCuti[]; kredensial: { jenis: string; nomor: string; berlaku_sampai: string | null; sisa_hari: number | null }[];
};
type Jadwal = { bulan: string; jadwal: { id: number; tanggal: string; kode: string; nama: string; jam_mulai: string | null; jam_selesai: string | null; is_libur: number; warna: string }[]; libur: { tanggal: string; nama: string }[] };
type Pengajuan = {
  pegawai_id: number;
  cuti: { id: number; jenis_nama: string; tanggal_mulai: string; tanggal_selesai: string; jumlah_hari: number; status: string; catatan_persetujuan: string | null }[];
  lembur: { id: number; tanggal: string; jam_mulai: string; jam_selesai: string; durasi_menit: number; status: string; upah: number | null; periode_id: number | null; periode_status: string | null }[];
  tukar: { id: number; tanggal: string; shift_kode: string; pengganti_nama: string; status: string }[];
};
type Slip = { id: number; tahun: number; bulan: number; tanggal_bayar: string; total_pendapatan: number; total_potongan: number; neto: number };

function Kalender({ data }: { data: Jadwal }) {
  const [y, m] = data.bulan.split("-").map(Number);
  const awal = new Date(y, m - 1, 1);
  const hari = new Date(y, m, 0).getDate();
  const offset = (awal.getDay() + 6) % 7; // mulai Senin
  const libur = new Map(data.libur.map((l) => [l.tanggal, l.nama]));
  const byTgl = Map.groupBy(data.jadwal, (j) => j.tanggal);
  const hariIni = toInputDate();
  return (
    <div className="grid grid-cols-7 gap-1.5 text-xs">
      {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((h) => <div key={h} className="pb-1 text-center font-semibold text-muted">{h}</div>)}
      {Array.from({ length: offset }).map((_, i) => <div key={`k${i}`} />)}
      {Array.from({ length: hari }, (_, i) => {
        const t = `${data.bulan}-${String(i + 1).padStart(2, "0")}`;
        const js = byTgl.get(t) ?? [];
        const merah = libur.has(t) || new Date(`${t}T00:00`).getDay() === 0;
        return (
          <div key={t} title={libur.get(t)} className={cn("min-h-16 rounded-lg border border-border p-1.5", t === hariIni && "ring-2 ring-primary-600")}>
            <p className={cn("tabular font-semibold", merah && "text-danger")}>{i + 1}</p>
            {js.map((j) => (
              <p key={j.id} className="mt-0.5 truncate rounded px-1 font-bold text-white" style={{ background: j.warna }} title={j.nama}>
                {j.kode}{!j.is_libur && j.jam_mulai ? ` ${j.jam_mulai.slice(0, 5)}` : ""}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function SayaPage() {
  const [s, setS] = useUrlState({ tab: "profil", bulan: bulanIni() });
  const profil = useSdmGet<Profil | { terhubung: false }>("/sdm/saya");
  const ada = profil.data?.terhubung === true;
  const jadwal = useSdmGet<Jadwal>(s.tab === "jadwal" && ada ? "/sdm/saya/jadwal" : null, { bulan: s.bulan });
  const pengajuan = useSdmGet<Pengajuan>(s.tab === "pengajuan" && ada ? "/sdm/saya/pengajuan" : null);
  const slip = useSdmGet<Slip[]>(s.tab === "slip" && ada ? "/sdm/saya/slip" : null);
  const m = useSdmMutation();
  const confirm = useConfirm();
  const [cuti, setCuti] = useState(false);
  const [lembur, setLembur] = useState(false);
  const [tukar, setTukar] = useState(false);

  const judul = <PageHeader title="Layanan Mandiri Pegawai" description="Jadwal dinas, pengajuan cuti/lembur/tukar dinas, slip gaji, dan masa berlaku STR/SIP Anda." />;
  if (profil.isLoading) return <>{judul}<Spinner /></>;
  // Akun belum terhubung data pegawai: API mengembalikan { terhubung: false } (403 BELUM_TERHUBUNG tetap ditangani untuk kompatibilitas).
  const belum = profil.data?.terhubung === false || (profil.error instanceof ApiError && profil.error.status === 403);
  if (belum)
    return (
      <>
        {judul}
        <Card>
          <EmptyState title="Akun belum terhubung data pegawai" description="Akun ini belum ditautkan ke data pegawai. Minta bagian SDM mengisi kolom “Akun pengguna” pada data pegawai Anda agar dapat melihat jadwal, mengajukan cuti, dan melihat slip gaji." icon={<IdCard />} />
        </Card>
      </>
    );
  if (profil.error || !profil.data || profil.data.terhubung !== true) return <>{judul}<ErrorState message={profil.error?.message ?? "Gagal memuat data"} onRetry={profil.refetch} /></>;
  const p = profil.data;
  const tahunan = p.saldo.find((x) => x.nama.toLowerCase().includes("tahunan"));

  return (
    <>
      <PageHeader
        title={`Halo, ${p.nama_lengkap.split(",")[0]}`}
        description={`${p.jabatan_nama ?? "Pegawai"} · ${p.unit_nama ?? "-"} · NIP ${p.nip}`}
        actions={<><Button variant="outline" icon={<Plus />} onClick={() => setLembur(true)}>Lembur</Button><Button variant="outline" icon={<Plus />} onClick={() => setTukar(true)}>Tukar dinas</Button><Button icon={<Plus />} onClick={() => setCuti(true)}>Ajukan cuti</Button></>}
      />
      {p.kredensial.some((k) => k.sisa_hari != null && k.sisa_hari <= 90) && (
        <Alert tone="warning" className="mb-4" title="Kredensial perlu diperbarui">
          {p.kredensial.filter((k) => k.sisa_hari != null && k.sisa_hari <= 90).map((k) => `${k.jenis} ${k.nomor} (${labelBerlaku(k.sisa_hari, k.berlaku_sampai).label})`).join(" · ")}
        </Alert>
      )}
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "profil", label: "Profil", icon: <IdCard /> },
          { value: "jadwal", label: "Jadwal saya", icon: <CalendarDays /> },
          { value: "pengajuan", label: "Pengajuan", icon: <FileText /> },
          { value: "slip", label: "Slip gaji", icon: <Wallet /> },
        ]}
      >
        <TabPanel value="profil">
          <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
            <Card>
              <DescList
                cols={2}
                items={[
                  { label: "Status", value: STATUS_KEPEGAWAIAN[p.status_kepegawaian] },
                  { label: "Mulai bekerja", value: tanggalSingkat(p.tanggal_masuk) },
                  { label: "Atasan langsung", value: p.atasan_nama },
                  { label: "Status PTKP", value: p.ptkp },
                  { label: "BPJS Kesehatan", value: p.no_bpjs_kes },
                  { label: "BPJS Ketenagakerjaan", value: p.no_bpjs_tk },
                  { label: "Rekening gaji", value: p.bank_nama ? `${p.bank_nama} ${p.bank_rekening ?? ""}` : "-" },
                  { label: "Kontak", value: [p.no_hp, p.email].filter(Boolean).join(" · ") },
                ]}
              />
              <p className="mt-4 text-xs text-muted">Data tidak sesuai? Hubungi bagian SDM untuk perbaikan.</p>
            </Card>
            <Card>
              <CardHeader title="Saldo cuti" />
              {tahunan && <p className="tabular text-4xl font-extrabold">{Number(tahunan.kuota) - Number(tahunan.terpakai)}<span className="text-base font-medium text-muted"> / {Number(tahunan.kuota)} hari</span></p>}
              <ul className="mt-3 space-y-1 text-sm">{p.saldo.map((x) => <li key={x.jenis_cuti_id} className="flex justify-between"><span>{x.nama}</span><span className="tabular">{Number(x.kuota) - Number(x.terpakai)} hari</span></li>)}</ul>
              <CardHeader className="mb-2 mt-6" title="STR / SIP" />
              <ul className="space-y-1 text-sm">{p.kredensial.length ? p.kredensial.map((k, i) => { const b = labelBerlaku(k.sisa_hari, k.berlaku_sampai); return <li key={i} className="flex justify-between gap-2"><span>{k.jenis} {k.nomor}</span><Badge tone={b.tone}>{b.label}</Badge></li>; }) : <li className="text-muted">Belum ada data</li>}</ul>
            </Card>
          </div>
        </TabPanel>
        <TabPanel value="jadwal">
          <Card>
            <div className="mb-4 flex items-center justify-between">
              <Input type="month" className="w-44" value={s.bulan} onChange={(e) => setS({ bulan: e.target.value })} />
              <p className="text-xs text-muted">Hanya jadwal yang sudah diterbitkan.</p>
            </div>
            {jadwal.error ? <ErrorState message={jadwal.error.message} onRetry={jadwal.refetch} /> : jadwal.data ? <Kalender data={jadwal.data} /> : <Spinner />}
          </Card>
        </TabPanel>
        <TabPanel value="pengajuan">
          {pengajuan.error ? <ErrorState message={pengajuan.error.message} onRetry={pengajuan.refetch} /> : !pengajuan.data ? <Spinner /> : (
            <div className="space-y-6">
              <Card padded={false}>
                <div className="border-b border-border p-4 font-bold">Cuti & izin</div>
                <DataTable
                  rows={pengajuan.data.cuti}
                  rowKey={(c) => c.id}
                  empty={<EmptyState title="Belum ada pengajuan cuti" />}
                  columns={[
                    { key: "jenis", header: "Jenis", cell: (c) => c.jenis_nama },
                    { key: "tgl", header: "Tanggal", cell: (c) => `${tanggalSingkat(c.tanggal_mulai)}${c.tanggal_selesai !== c.tanggal_mulai ? ` – ${tanggalSingkat(c.tanggal_selesai)}` : ""}` },
                    { key: "hari", header: "Hari", align: "right", cell: (c) => Number(c.jumlah_hari) },
                    { key: "status", header: "Status", cell: (c) => <div><StatusBadge status={c.status} map={STATUS_PENGAJUAN} />{c.catatan_persetujuan && <p className="mt-0.5 text-[11px] text-muted">{c.catatan_persetujuan}</p>}</div> },
                    { key: "aksi", header: "", cell: (c) => (c.status === "DIAJUKAN" || (c.status === "DISETUJUI" && c.tanggal_mulai > toInputDate())) && <Button size="xs" variant="danger-ghost" disabled={m.isPending} onClick={async () => { if (await confirm({ title: "Batalkan pengajuan cuti?", tone: "danger", confirmText: "Batalkan cuti" })) m.mutate({ method: "post", path: `/sdm/cuti/${c.id}/batal`, pesan: "Cuti dibatalkan" }); }}>Batalkan</Button> },
                  ]}
                />
              </Card>
              <Card padded={false}>
                <div className="border-b border-border p-4 font-bold">Lembur</div>
                <DataTable
                  rows={pengajuan.data.lembur}
                  rowKey={(l) => l.id}
                  empty={<EmptyState title="Belum ada pengajuan lembur" />}
                  columns={[
                    { key: "tgl", header: "Waktu", cell: (l) => `${tanggalSingkat(l.tanggal)} · ${jam(l.jam_mulai)}–${jam(l.jam_selesai)}` },
                    { key: "durasi", header: "Durasi", cell: (l) => `${Math.round(l.durasi_menit / 6) / 10} jam` },
                    { key: "upah", header: "Upah", align: "right", cell: (l) => (l.upah != null ? rupiah(l.upah) : "-") },
                    { key: "status", header: "Status", cell: (l) => <div><StatusBadge status={l.status} map={STATUS_PENGAJUAN} />{l.periode_status === "DIKUNCI" && <p className="mt-0.5 text-[11px] text-success">sudah dibayar</p>}</div> },
                    {
                      key: "aksi",
                      header: "",
                      cell: (l) =>
                        ["DIAJUKAN", "DISETUJUI"].includes(l.status) && !["DISETUJUI", "DIKUNCI"].includes(l.periode_status ?? "") && (
                          <Button size="xs" variant="danger-ghost" disabled={m.isPending} onClick={async () => { if (await confirm({ title: "Batalkan pengajuan lembur?", tone: "danger", confirmText: "Batalkan lembur" })) m.mutate({ method: "post", path: `/sdm/lembur/${l.id}/batal`, pesan: "Lembur dibatalkan" }); }}>Batalkan</Button>
                        ),
                    },
                  ]}
                />
              </Card>
              <Card padded={false}>
                <div className="border-b border-border p-4 font-bold">Tukar dinas</div>
                <DataTable
                  rows={pengajuan.data.tukar}
                  rowKey={(t) => t.id}
                  empty={<EmptyState title="Belum ada permintaan tukar dinas" />}
                  columns={[
                    { key: "tgl", header: "Jadwal", cell: (t) => `${tanggalSingkat(t.tanggal)} · ${t.shift_kode}` },
                    { key: "peng", header: "Pengganti", cell: (t) => t.pengganti_nama },
                    { key: "status", header: "Status", cell: (t) => <StatusBadge status={t.status} map={STATUS_PENGAJUAN} /> },
                  ]}
                />
              </Card>
            </div>
          )}
        </TabPanel>
        <TabPanel value="slip">
          <Card padded={false}>
            <DataTable
              rows={slip.data}
              loading={slip.isLoading}
              rowKey={(x) => x.id}
              empty={<EmptyState title="Belum ada slip gaji" description="Slip tampil setelah periode gaji disetujui." />}
              columns={[
                { key: "periode", header: "Periode", cell: (x) => <b>{NAMA_BULAN[x.bulan - 1]} {x.tahun}</b> },
                { key: "bayar", header: "Dibayar", cell: (x) => tanggalSingkat(x.tanggal_bayar) },
                { key: "pend", header: "Pendapatan", align: "right", cell: (x) => <span className="tabular">{rupiah(x.total_pendapatan)}</span> },
                { key: "pot", header: "Potongan", align: "right", cell: (x) => <span className="tabular">{rupiah(x.total_potongan)}</span> },
                { key: "neto", header: "Diterima", align: "right", cell: (x) => <span className="tabular font-bold">{rupiah(x.neto)}</span> },
                { key: "aksi", header: "", cell: (x) => <Link href={`/cetak/slip-gaji/${x.id}`} target="_blank"><Button size="xs" variant="outline">Lihat / cetak</Button></Link> },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>
      <CutiForm open={cuti} onOpenChange={setCuti} pegawaiId={p.id} />
      <LemburForm open={lembur} onOpenChange={setLembur} pegawaiId={p.id} />
      <TukarDinasForm open={tukar} onOpenChange={setTukar} />
    </>
  );
}
