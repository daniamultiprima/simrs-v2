"use client";

/**
 * PORTAL MCU KORPORAT — HALAMAN PETUGAS (N3-16).
 *  - Pengajuan peserta dari HR → diperiksa lalu DIPROSES (peserta didaftarkan, harga kontrak → tagihan
 *    ke perusahaan) atau DITOLAK dengan alasan.
 *  - Akun korporat (per perusahaan/penjamin) & pengguna HR: hak per fitur, kanal OTP, kata sandi
 *    sementara (tampil sekali), reset, buka kunci, nonaktif (sesi dicabut), jejak akses HR.
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Building2, ClipboardList, Copy, History, KeyRound, LockOpen, Pencil, Plus, Users } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { TeleponInput } from "@/components/ui/standar-input";
import { cekTelepon } from "@/lib/standar";
import { Badge } from "@/components/ui/badge";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { STATUS_PENGAJUAN, type Hak } from "./korporat-api";
import {
  HAK_LABEL, hakArray, useAkunList, useKandidat, useKorpAction, useLogHr, usePengajuan, usePengajuanList, usePenggunaHr,
  type AkunKorporat, type PengajuanAdmin, type PenggunaHr,
} from "./admin-api";

export function McuKorporatAdminPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "pengajuan" });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Portal MCU Korporat"
        description="Akun HR perusahaan klien, pengajuan peserta MCU massal, dan persetujuan karyawan atas hasil rinci."
        breadcrumb={
          <Link href="/mcu" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Medical Check Up
          </Link>
        }
      />
      <Alert tone="info" title="Alamat portal untuk HR">
        HR perusahaan masuk di <code>/portal/korporat</code> (email + kata sandi + kode OTP). HR hanya melihat karyawan yang MCU-nya dibiayai perusahaannya; bawaan hanya kesimpulan
        kelaikan kerja — hasil rinci terbuka bila karyawan menyetujui (portal pasien atau formulir tertulis yang dicatat di detail peserta MCU).
      </Alert>
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "pengajuan", label: "Pengajuan Peserta", icon: <ClipboardList /> },
          { value: "akun", label: "Akun & Pengguna HR", icon: <Building2 /> },
        ]}
      />
      {s.tab === "akun" ? <TabAkun boleh={can("mcu_korporat.kelola")} /> : <TabPengajuan bolehProses={can("mcu_korporat.proses") && can("mcu.daftar")} bolehTolak={can("mcu_korporat.proses")} />}
    </div>
  );
}

// =============================================================================
// Pengajuan
// =============================================================================
function TabPengajuan({ bolehProses, bolehTolak }: { bolehProses: boolean; bolehTolak: boolean }) {
  const [f, setF] = useState({ status: "DIAJUKAN", page: 1 });
  const data = usePengajuanList({ status: f.status, page: f.page, limit: 20 });
  const [buka, setBuka] = useState<number | null>(null);
  const columns: Column<PengajuanAdmin>[] = [
    { key: "no", header: "No. pengajuan", cell: (r) => <span className="font-mono text-xs">{r.no_pengajuan}</span> },
    { key: "perusahaan", header: "Perusahaan", cell: (r) => <div><p className="font-semibold">{r.perusahaan}</p><p className="text-xs text-muted">{r.pengaju_nama}</p></div> },
    { key: "tgl", header: "Tanggal MCU", cell: (r) => tanggal(r.tanggal) },
    { key: "paket", header: "Paket", hideOnMobile: true, cell: (r) => r.paket_nama },
    { key: "jml", header: "Peserta", align: "right", cell: (r) => angka(r.jumlah_peserta) },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_PENGAJUAN[r.status].tone}>{STATUS_PENGAJUAN[r.status].label}</Badge> },
  ];
  return (
    <Card padded={false}>
      <div className="border-b border-border p-4">
        <Field label="Status" className="max-w-xs">
          <Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: 1 })} options={[{ value: "", label: "Semua" }, ...Object.entries(STATUS_PENGAJUAN).map(([value, v]) => ({ value, label: v.label }))]} />
        </Field>
      </div>
      <DataTable columns={columns} rows={data.data?.data} rowKey={(r) => r.id} loading={data.isLoading} error={data.error ? errorMessage(data.error) : null} onRetry={() => data.refetch()} onRowClick={(r) => setBuka(r.id)} empty={<EmptyState icon={<ClipboardList />} title="Tidak ada pengajuan" />} />
      <Pagination meta={data.data?.meta} onPageChange={(p) => setF({ ...f, page: p })} className="border-t border-border p-4" />
      <DetailPengajuan id={buka} onClose={() => setBuka(null)} bolehProses={bolehProses} bolehTolak={bolehTolak} />
    </Card>
  );
}

function DetailPengajuan({ id, onClose, bolehProses, bolehTolak }: { id: number | null; onClose: () => void; bolehProses: boolean; bolehTolak: boolean }) {
  const d = usePengajuan(id);
  const action = useKorpAction();
  const confirm = useConfirm();
  const [tolak, setTolak] = useState<string | null>(null);
  const j = d.data;
  const proses = async () => {
    if (!j) return;
    if (!(await confirm({ title: `Proses ${j.jumlah_peserta} peserta?`, description: `Peserta didaftarkan sebagai kunjungan MCU tanggal ${tanggal(j.tanggal)} (paket ${j.paket_nama}); tagihan sesuai kontrak ke ${j.perusahaan}. Baris yang gagal dilaporkan.`, confirmText: "Proses" }))) return;
    try {
      const r = (await action.mutateAsync({ path: `/pengajuan/${j.id}/proses` })) as { ringkasan: { berhasil: number; gagal: number } };
      toast.success(`${r.ringkasan.berhasil} peserta terdaftar${r.ringkasan.gagal ? `, ${r.ringkasan.gagal} gagal` : ""}`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const kirimTolak = async () => {
    if (!j || !tolak || tolak.trim().length < 3) return toast.error("Alasan minimal 3 karakter");
    try {
      await action.mutateAsync({ path: `/pengajuan/${j.id}/tolak`, body: { alasan: tolak.trim() } });
      toast.success("Pengajuan ditolak");
      setTolak(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} title={j ? `Pengajuan ${j.no_pengajuan}` : "Pengajuan"} description={j ? `${j.perusahaan} · ${j.paket_nama} · ${tanggal(j.tanggal)}` : undefined} width="max-w-3xl">
      {d.isLoading ? <Spinner /> : d.error ? <ErrorState message={errorMessage(d.error)} onRetry={() => d.refetch()} /> : j ? (
        <div className="space-y-4 text-sm">
          <p>
            <Badge tone={STATUS_PENGAJUAN[j.status].tone}>{STATUS_PENGAJUAN[j.status].label}</Badge> · diajukan {tanggalJam(j.created_at)} oleh {j.pengaju_nama} ({j.pengaju_email})
            {j.batch ? ` · rombongan "${j.batch}"` : ""}
          </p>
          {j.catatan && <Alert tone="info" title="Catatan HR">{j.catatan}</Alert>}
          {j.alasan_tolak && <Alert tone="danger" title="Alasan penolakan">{j.alasan_tolak}</Alert>}
          {j.status === "DIAJUKAN" && (
            <div className="flex flex-wrap gap-2">
              {bolehProses && <Button loading={action.isPending} onClick={proses}>Proses & daftarkan</Button>}
              {bolehTolak && <Button variant="danger-ghost" onClick={() => setTolak("")}>Tolak</Button>}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-1">#</th><th>NIK</th><th>Nama</th><th>L/P</th><th>Tgl lahir</th><th>NIP / bagian / jabatan</th><th>Hasil</th>
                </tr>
              </thead>
              <tbody>
                {(j.baris ?? []).map((b, i) => {
                  const h = j.hasil?.find((x) => x.baris === i + 1);
                  return (
                    <tr key={i} className="border-t border-border align-top">
                      <td className="py-1">{i + 1}</td>
                      <td className="font-mono">{b.nik}</td>
                      <td>{b.nama}</td>
                      <td>{b.jenis_kelamin}</td>
                      <td>{tanggal(b.tanggal_lahir)}</td>
                      <td>{[b.nip_karyawan, b.bagian, b.jabatan].filter(Boolean).join(" / ") || "-"}</td>
                      <td>{h ? (h.ok ? <span className="text-success">{h.no_mcu}</span> : <span className="text-danger">{h.pesan}</span>) : "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Modal
            open={tolak !== null}
            onOpenChange={(o) => !o && setTolak(null)}
            title="Tolak pengajuan"
            footer={
              <>
                <Button variant="ghost" onClick={() => setTolak(null)}>Batal</Button>
                <Button variant="danger" loading={action.isPending} onClick={kirimTolak}>Tolak</Button>
              </>
            }
          >
            <Field label="Alasan (dikirim ke HR)" required>
              <Textarea rows={3} value={tolak ?? ""} onChange={(e) => setTolak(e.target.value)} maxLength={255} />
            </Field>
          </Modal>
        </div>
      ) : null}
    </Drawer>
  );
}

// =============================================================================
// Akun & pengguna HR
// =============================================================================
type FormAkun = { id?: number; penjamin_id: string; nama_tampilan: string; kontak_nama: string; kontak_email: string; catatan: string; aktif: boolean };

function TabAkun({ boleh }: { boleh: boolean }) {
  const [s, setS] = useState({ q: "", page: 1 });
  const data = useAkunList({ q: s.q, page: s.page, limit: 20 });
  const [form, setForm] = useState<FormAkun | null>(null);
  const [buka, setBuka] = useState<AkunKorporat | null>(null);
  const kandidat = useKandidat(Boolean(form && !form.id));
  const action = useKorpAction();
  const [err, setErr] = useState<Record<string, string>>({});

  const simpan = async () => {
    if (!form) return;
    if (!form.id && !form.penjamin_id) return setErr({ penjamin_id: "Pilih perusahaan" });
    const body = { nama_tampilan: form.nama_tampilan || null, kontak_nama: form.kontak_nama || null, kontak_email: form.kontak_email || null, catatan: form.catatan || null, aktif: form.aktif };
    try {
      await action.mutateAsync(form.id ? { method: "patch", path: `/akun/${form.id}`, body } : { path: "/akun", body: { ...body, penjamin_id: Number(form.penjamin_id) } });
      toast.success("Akun korporat tersimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  const columns: Column<AkunKorporat>[] = [
    { key: "nama", header: "Perusahaan", cell: (r) => <div><p className="font-semibold">{r.nama_tampilan ?? r.penjamin_nama}</p><p className="text-xs text-muted">{r.penjamin_kode} · {r.penjamin_jenis}</p></div> },
    { key: "kontak", header: "Kontak", hideOnMobile: true, cell: (r) => [r.kontak_nama, r.kontak_email].filter(Boolean).join(" · ") || "-" },
    { key: "pengguna", header: "Pengguna HR", align: "right", cell: (r) => `${r.jumlah_pengguna_aktif}/${r.jumlah_pengguna}` },
    { key: "menunggu", header: "Pengajuan menunggu", align: "right", hideOnMobile: true, cell: (r) => (r.pengajuan_menunggu ? <Badge tone="warning">{r.pengajuan_menunggu}</Badge> : "0") },
    { key: "status", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge>Nonaktif</Badge>) },
    ...(boleh
      ? [{ key: "aksi", header: "", className: "w-12", cell: (r: AkunKorporat) => (
          <Button size="icon" variant="ghost" aria-label="Ubah akun" onClick={(e) => { e.stopPropagation(); setErr({}); setForm({ id: r.id, penjamin_id: String(r.penjamin_id), nama_tampilan: r.nama_tampilan ?? "", kontak_nama: r.kontak_nama ?? "", kontak_email: r.kontak_email ?? "", catatan: r.catatan ?? "", aktif: Boolean(r.aktif) }); }}>
            <Pencil />
          </Button>
        ) } satisfies Column<AkunKorporat>]
      : []),
  ];

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <SearchInput value={s.q} onChange={(q) => setS({ q, page: 1 })} placeholder="Cari perusahaan" className="w-full sm:w-72" />
        {boleh && <Button icon={<Plus />} onClick={() => { setErr({}); setForm({ penjamin_id: "", nama_tampilan: "", kontak_nama: "", kontak_email: "", catatan: "", aktif: true }); }}>Akun baru</Button>}
      </div>
      <DataTable columns={columns} rows={data.data?.data} rowKey={(r) => r.id} loading={data.isLoading} error={data.error ? errorMessage(data.error) : null} onRetry={() => data.refetch()} onRowClick={setBuka} empty={<EmptyState icon={<Building2 />} title="Belum ada akun korporat" />} />
      <Pagination meta={data.data?.meta} onPageChange={(p) => setS({ ...s, page: p })} className="border-t border-border p-4" />
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? "Ubah akun korporat" : "Akun korporat baru"}
        onSubmit={simpan}
        footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={action.isPending}>Simpan</Button></>}
      >
        {form && (
          <FormGrid cols={2}>
            {!form.id && (
              <Field label="Perusahaan (master penjamin)" required error={err.penjamin_id} className="sm:col-span-2" hint="Hanya penjamin Perusahaan/Asuransi/Pemerintah yang belum berakun">
                <Select value={form.penjamin_id} onChange={(e) => setForm({ ...form, penjamin_id: e.target.value })} placeholder={kandidat.isLoading ? "Memuat…" : "Pilih perusahaan"} options={(kandidat.data ?? []).map((k) => ({ value: String(k.id), label: `${k.nama} (${k.kode})${k.jumlah_kontrak_mcu ? "" : " — belum ada kontrak MCU"}` }))} />
              </Field>
            )}
            <Field label="Nama tampilan" hint="Kosong = nama penjamin" className="sm:col-span-2" error={err.nama_tampilan}>
              <Input value={form.nama_tampilan} onChange={(e) => setForm({ ...form, nama_tampilan: e.target.value })} maxLength={150} />
            </Field>
            <Field label="Nama kontak" error={err.kontak_nama}>
              <Input value={form.kontak_nama} onChange={(e) => setForm({ ...form, kontak_nama: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Email kontak" error={err.kontak_email}>
              <Input type="email" value={form.kontak_email} onChange={(e) => setForm({ ...form, kontak_email: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Catatan" className="sm:col-span-2" error={err.catatan}>
              <Input value={form.catatan} onChange={(e) => setForm({ ...form, catatan: e.target.value })} maxLength={500} placeholder="mis. No. PKS" />
            </Field>
            <Field label="Status">
              <div className="flex h-10 items-center"><Switch checked={form.aktif} onChange={(v) => setForm({ ...form, aktif: v })} label={form.aktif ? "Aktif" : "Nonaktif (semua sesi HR dicabut)"} /></div>
            </Field>
          </FormGrid>
        )}
      </Modal>
      <DetailAkun akun={buka} onClose={() => setBuka(null)} boleh={boleh} />
    </Card>
  );
}

type FormPengguna = { id?: number; nama: string; email: string; no_hp: string; jabatan: string; hak: Hak[]; kanal_otp: "EMAIL" | "WA"; aktif: boolean };
const HAK_SEMUA = Object.keys(HAK_LABEL) as Hak[];

function DetailAkun({ akun, onClose, boleh }: { akun: AkunKorporat | null; onClose: () => void; boleh: boolean }) {
  const pengguna = usePenggunaHr(akun?.id ?? null);
  const [halLog, setHalLog] = useState(1);
  const log = useLogHr(akun?.id ?? null, halLog);
  const action = useKorpAction();
  const confirm = useConfirm();
  const [form, setForm] = useState<FormPengguna | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const [sandi, setSandi] = useState<{ email: string; sandi: string } | null>(null);

  const simpan = async () => {
    if (!form || !akun) return;
    const hp = form.no_hp.trim() ? cekTelepon(form.no_hp) : null;
    if (hp && !hp.ok) return setErr({ no_hp: hp.pesan });
    if (form.kanal_otp === "WA" && !hp) return setErr({ no_hp: "No. HP wajib diisi bila kode masuk dikirim lewat WhatsApp" });
    if (form.kanal_otp === "WA" && hp?.ok && hp.jenis !== "SELULER") return setErr({ no_hp: "Kode masuk via WhatsApp butuh nomor HP seluler (contoh 0812-3456-7890), bukan telepon kantor" });
    setErr({});
    const body = { nama: form.nama, no_hp: form.no_hp || null, jabatan: form.jabatan || null, hak: form.hak, kanal_otp: form.kanal_otp, aktif: form.aktif };
    try {
      const r = (await action.mutateAsync(form.id ? { method: "patch", path: `/pengguna/${form.id}`, body } : { path: `/akun/${akun.id}/pengguna`, body: { ...body, email: form.email } })) as PenggunaHr;
      if (r.password_sementara) setSandi({ email: r.email, sandi: r.password_sementara });
      toast.success("Pengguna HR tersimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const reset = async (u: PenggunaHr) => {
    if (!(await confirm({ title: `Reset kata sandi ${u.nama}?`, description: "Kata sandi sementara baru dibuat dan semua sesi pengguna ini dicabut.", confirmText: "Reset" }))) return;
    try {
      const r = (await action.mutateAsync({ path: `/pengguna/${u.id}/reset-password` })) as PenggunaHr;
      if (r.password_sementara) setSandi({ email: r.email, sandi: r.password_sementara });
    } catch (e) {
      toastGagal(e);
    }
  };
  const bukaKunci = async (u: PenggunaHr) => {
    try {
      await action.mutateAsync({ path: `/pengguna/${u.id}/buka-kunci` });
      toast.success("Kunci dibuka");
    } catch (e) {
      toastGagal(e);
    }
  };

  const kolom: Column<PenggunaHr>[] = [
    { key: "nama", header: "Pengguna", cell: (u) => <div><p className="font-semibold">{u.nama}</p><p className="text-xs text-muted">{u.email}{u.jabatan ? ` · ${u.jabatan}` : ""}</p></div> },
    { key: "hak", header: "Hak", hideOnMobile: true, cell: (u) => <div className="flex flex-wrap gap-1">{hakArray(u.hak).map((h) => <Badge key={h}>{HAK_LABEL[h]}</Badge>)}</div> },
    { key: "status", header: "Status", cell: (u) => (!u.aktif ? <Badge>Nonaktif</Badge> : u.terkunci ? <Badge tone="danger">Terkunci</Badge> : u.harus_ganti_password ? <Badge tone="warning">Sandi sementara</Badge> : <Badge tone="success">Aktif</Badge>) },
    { key: "login", header: "Login terakhir", hideOnMobile: true, cell: (u) => tanggalJam(u.login_terakhir_at) },
    ...(boleh
      ? [{ key: "aksi", header: "", className: "w-32", cell: (u: PenggunaHr) => (
          <div className="flex justify-end gap-1">
            <Button size="icon" variant="ghost" aria-label="Ubah pengguna" onClick={() => { setErr({}); setForm({ id: u.id, nama: u.nama, email: u.email, no_hp: u.no_hp ?? "", jabatan: u.jabatan ?? "", hak: hakArray(u.hak), kanal_otp: u.kanal_otp, aktif: Boolean(u.aktif) }); }}><Pencil /></Button>
            <Button size="icon" variant="ghost" aria-label="Reset kata sandi" onClick={() => reset(u)}><KeyRound /></Button>
            {Boolean(u.terkunci) && <Button size="icon" variant="ghost" aria-label="Buka kunci" onClick={() => bukaKunci(u)}><LockOpen /></Button>}
          </div>
        ) } satisfies Column<PenggunaHr>]
      : []),
  ];

  return (
    <Drawer open={akun !== null} onOpenChange={(o) => !o && onClose()} title={akun ? akun.nama_tampilan ?? akun.penjamin_nama : ""} description={akun ? `${akun.penjamin_kode} · ${akun.aktif ? "aktif" : "nonaktif"}` : undefined} width="max-w-3xl">
      {akun && (
        <div className="space-y-6">
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-semibold"><Users className="size-4" /> Pengguna HR</h3>
              {boleh && <Button size="sm" icon={<Plus />} onClick={() => { setErr({}); setForm({ nama: "", email: "", no_hp: "", jabatan: "", hak: [...HAK_SEMUA], kanal_otp: "EMAIL", aktif: true }); }}>Pengguna baru</Button>}
            </div>
            <DataTable columns={kolom} rows={pengguna.data} rowKey={(u) => u.id} loading={pengguna.isLoading} error={pengguna.error ? errorMessage(pengguna.error) : null} empty="Belum ada pengguna HR" />
          </section>
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 font-semibold"><History className="size-4" /> Jejak akses HR</h3>
            <DataTable
              columns={[
                { key: "w", header: "Waktu", className: "whitespace-nowrap", cell: (l) => tanggalJam(l.created_at) },
                { key: "a", header: "Aksi", cell: (l) => <Badge>{l.aksi.replace(/^KORP_/, "")}</Badge> },
                { key: "d", header: "Rincian", cell: (l) => <span className="break-all text-xs">{l.data ? JSON.stringify(l.data).slice(0, 160) : "-"}</span> },
                { key: "ip", header: "IP", hideOnMobile: true, cell: (l) => <span className="font-mono text-xs">{l.ip ?? "-"}</span> },
              ]}
              rows={log.data?.data}
              rowKey={(l) => l.id}
              loading={log.isLoading}
              empty="Belum ada akses"
            />
            <Pagination meta={log.data?.meta} onPageChange={setHalLog} />
          </section>
        </div>
      )}
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.id ? "Ubah pengguna HR" : "Pengguna HR baru"}
        onSubmit={simpan}
        footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={action.isPending}>Simpan</Button></>}
      >
        {form && (
          <FormGrid cols={2}>
            <Field label="Nama" required error={err.nama}>
              <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Email (untuk masuk)" required error={err.email} hint={form.id ? "Email tidak dapat diubah" : undefined}>
              <Input type="email" value={form.email} disabled={Boolean(form.id)} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={120} />
            </Field>
            <Field label="No. HP" error={err.no_hp}>
              <TeleponInput value={form.no_hp} invalid={!!err.no_hp} onChange={(v) => setForm((x) => (x ? { ...x, no_hp: v } : x))} />
            </Field>
            <Field label="Jabatan" error={err.jabatan}>
              <Input value={form.jabatan} onChange={(e) => setForm({ ...form, jabatan: e.target.value })} maxLength={100} />
            </Field>
            <Field label="Kirim kode OTP lewat" error={err.kanal_otp}>
              <Select value={form.kanal_otp} onChange={(e) => setForm({ ...form, kanal_otp: e.target.value as "EMAIL" | "WA" })} options={[{ value: "EMAIL", label: "Email" }, { value: "WA", label: "WhatsApp (No. HP)" }]} />
            </Field>
            <Field label="Status">
              <div className="flex h-10 items-center"><Switch checked={form.aktif} onChange={(v) => setForm({ ...form, aktif: v })} label={form.aktif ? "Aktif" : "Nonaktif"} /></div>
            </Field>
            <Field label="Hak akses" required error={err.hak} className="sm:col-span-2">
              <div className="flex flex-wrap gap-4">
                {HAK_SEMUA.map((h) => (
                  <Checkbox key={h} label={HAK_LABEL[h]} checked={form.hak.includes(h)} onChange={(e) => setForm({ ...form, hak: e.target.checked ? [...form.hak, h] : form.hak.filter((x) => x !== h) })} />
                ))}
              </div>
            </Field>
          </FormGrid>
        )}
      </Modal>
      <Modal open={sandi !== null} onOpenChange={(o) => !o && setSandi(null)} title="Kata sandi sementara" footer={<Button onClick={() => setSandi(null)}>Selesai</Button>}>
        {sandi && (
          <div className="space-y-3 text-sm">
            <Alert tone="warning">Kata sandi ini hanya ditampilkan SEKALI. Serahkan ke pengguna lewat jalur aman; pengguna wajib menggantinya saat pertama masuk.</Alert>
            <p>Email: <b>{sandi.email}</b></p>
            <div className="flex items-center gap-2">
              <code className="rounded bg-surface-2 px-3 py-2 font-mono text-base">{sandi.sandi}</code>
              <Button size="icon" variant="ghost" aria-label="Salin" onClick={() => navigator.clipboard?.writeText(sandi.sandi).then(() => toast.success("Disalin"), () => toast.error("Gagal menyalin"))}><Copy /></Button>
            </div>
          </div>
        )}
      </Modal>
    </Drawer>
  );
}
