"use client";

/**
 * JKN TERTUNDA (REAKTIVASI) — peserta JKN nonaktif sementara (SE Dirjen Keslan HK.02.02/D/539/2026).
 *
 * Daftar kasus + pengingat batas 3 bulan, surat keterangan membutuhkan pelayanan untuk Dinas Sosial,
 * tandai aktif kembali, konversi penjamin kunjungan ke JKN (riwayat penjamin beraudit) + pengajuan
 * penjaminan SEP backdate, serta laporan (ekspor Excel).
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlarmClock, CheckCircle2, FileSpreadsheet, FileText, Paperclip, Plus, Repeat, ShieldAlert, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalSingkat, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { JknTertundaForm } from "./jkn-tertunda-form";
import { STATUS_JKN, usePenjaminanMutation, useJknTertundaList, useJknTertundaRingkasan, type JknTertunda, type SepBackdate } from "./penjaminan-api";

const openPrint = (path: string) => window.open(path, "_blank", "noopener");

function SisaHari({ r }: { r: JknTertunda }) {
  if (!["MENUNGGU", "AKTIF_KEMBALI"].includes(r.status)) return <span className="text-subtle">-</span>;
  if (r.sisa_hari < 0) return <Badge tone="danger">Lewat {Math.abs(r.sisa_hari)} hari</Badge>;
  return <Badge tone={r.sisa_hari <= 14 ? "warning" : "neutral"}>{r.sisa_hari} hari lagi</Badge>;
}

export function JknTertundaPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ q: "", status: "MENUNGGU,AKTIF_KEMBALI", jatuh_tempo: "", page: "1" });
  const params = { q: s.q || undefined, status: s.status || undefined, jatuh_tempo: s.jatuh_tempo || undefined, page: Number(s.page) };
  const { data, isLoading, error, refetch } = useJknTertundaList(params);
  const ring = useJknTertundaRingkasan();
  const [baru, setBaru] = useState(false);
  const [aksi, setAksi] = useState<{ jenis: "surat" | "aktif" | "konversi" | "tutup" | "lampiran"; r: JknTertunda } | null>(null);
  const [mengekspor, setMengekspor] = useState(false);
  const kelola = can("penjaminan.kelola");

  const ekspor = async () => {
    setMengekspor(true);
    try {
      const rows: JknTertunda[] = [];
      for (let page = 1; page <= 50; page++) {
        const r = await api.list<JknTertunda>("/kontrak/penjaminan/jkn-tertunda", { ...params, page, limit: 100 });
        rows.push(...r.data);
        if (page >= (r.meta?.totalPages ?? 1)) break;
      }
      await exportExcel({
        filename: `jkn-tertunda-${toInputDate()}`,
        sheets: [{
          name: "JKN Tertunda",
          title: "Daftar Kasus Peserta JKN Nonaktif Sementara",
          subtitle: "SE Dirjen Pelayanan Kesehatan HK.02.02/D/539/2026",
          columns: [
            { header: "No. RM", key: "no_rm" },
            { header: "Pasien", key: "pasien_nama", width: 28 },
            { header: "No. kartu", key: "no_kartu" },
            { header: "Segmen", key: "jenis_peserta" },
            { header: "No. registrasi", key: "no_registrasi" },
            { header: "Tgl kunjungan", key: "waktu_daftar", format: "date" },
            { header: "Unit", key: "unit_nama" },
            { header: "Tgl nonaktif", key: "tanggal_nonaktif", format: "date" },
            { header: "Batas layanan", key: "batas_layanan", format: "date" },
            { header: "Status", key: "status_label" },
            { header: "No. surat Dinsos", key: "surat_no" },
            { header: "Tgl aktif kembali", key: "tanggal_aktif", format: "date" },
            { header: "Penjamin kunjungan", key: "penjamin_nama" },
            { header: "Tagihan", key: "tagihan_total", format: "rupiah" },
          ],
          rows: rows.map((r) => ({ ...r, status_label: STATUS_JKN[r.status].label })),
        }],
      });
    } catch (e) {
      toastGagal(e);
    } finally {
      setMengekspor(false);
    }
  };

  return (
    <>
      <PageHeader
        title="JKN Tertunda (Reaktivasi)"
        description="Peserta JKN nonaktif sementara tetap dilayani paling lama 3 bulan (SE Dirjen Keslan HK.02.02/D/539/2026). Tagihan ditahan sampai konversi ke JKN."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={<FileSpreadsheet />} loading={mengekspor} onClick={ekspor}>Export Excel</Button>
            {kelola && <Button icon={<Plus />} onClick={() => setBaru(true)}>Catat</Button>}
          </div>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Menunggu reaktivasi" value={ring.data?.menunggu ?? "-"} icon={<ShieldAlert />} tone="warning" />
        <StatCard label="Aktif kembali (belum konversi)" value={ring.data?.aktif_kembali ?? "-"} icon={<Repeat />} />
        <StatCard label="Batas ≤ 14 hari" value={ring.data?.batas_14_hari ?? "-"} icon={<AlarmClock />} tone="warning" />
        <StatCard label="Lewat batas 3 bulan" value={ring.data?.lewat_batas ?? "-"} icon={<XCircle />} tone="danger" />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Cari RM, nama, No. kartu, registrasi, No. surat" />
          <Select
            value={s.status}
            onChange={(e) => set({ status: e.target.value, page: "1" })}
            className="w-56"
            placeholder="Semua status"
            options={[{ value: "MENUNGGU,AKTIF_KEMBALI", label: "Belum selesai" }, ...Object.entries(STATUS_JKN).map(([value, v]) => ({ value, label: v.label }))]}
          />
          <Select value={s.jatuh_tempo} onChange={(e) => set({ jatuh_tempo: e.target.value, page: "1" })} className="w-48" placeholder="Semua batas" options={[{ value: "14", label: "Batas ≤ 14 hari / lewat" }, { value: "0", label: "Sudah lewat batas" }]} />
        </div>
        <DataTable
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={<ShieldAlert />} title="Tidak ada data" description="Catat peserta JKN nonaktif sementara dari tombol Catat atau dialog Ubah Penjamin kunjungan." />}
          columns={[
            { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.no_kartu}{r.jenis_peserta ? ` · ${r.jenis_peserta}` : ""}</p></div>) },
            { key: "kunj", header: "Kunjungan", hideOnMobile: true, cell: (r) => (<div><p>{r.no_registrasi}</p><p className="text-xs text-muted">{tanggalSingkat(r.waktu_daftar)} · {r.unit_nama ?? "-"} · {r.penjamin_nama}</p></div>) },
            { key: "batas", header: "Nonaktif → batas", hideOnMobile: true, cell: (r) => (<div><p className="text-xs">{tanggalSingkat(r.tanggal_nonaktif)} → <b>{tanggalSingkat(r.batas_layanan)}</b></p><SisaHari r={r} /></div>) },
            { key: "status", header: "Status", cell: (r) => (<div className="space-y-1"><Badge tone={STATUS_JKN[r.status].tone}>{STATUS_JKN[r.status].label}</Badge>{r.surat_no && <p className="text-xs text-muted">Surat {r.surat_no}</p>}</div>) },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (r) => {
                const terbuka = ["MENUNGGU", "AKTIF_KEMBALI"].includes(r.status);
                return (
                  <div className="flex flex-wrap justify-end gap-1">
                    {r.surat_no ? (
                      <Button size="sm" variant="ghost" icon={<FileText />} onClick={() => openPrint(`/cetak/surat-jkn-tertunda/${r.id}`)}>Cetak surat</Button>
                    ) : (
                      kelola && terbuka && <Button size="sm" variant="ghost" icon={<FileText />} onClick={() => setAksi({ jenis: "surat", r })}>Surat Dinsos</Button>
                    )}
                    {kelola && r.status === "MENUNGGU" && <Button size="sm" variant="outline" icon={<CheckCircle2 />} onClick={() => setAksi({ jenis: "aktif", r })}>Aktif kembali</Button>}
                    {kelola && r.status === "AKTIF_KEMBALI" && <Button size="sm" icon={<Repeat />} onClick={() => setAksi({ jenis: "konversi", r })}>Konversi ke JKN</Button>}
                    <Button size="icon-sm" variant="ghost" aria-label="Lampiran" onClick={() => setAksi({ jenis: "lampiran", r })}><Paperclip /></Button>
                    {kelola && terbuka && <Button size="icon-sm" variant="danger-ghost" aria-label="Tutup" onClick={() => setAksi({ jenis: "tutup", r })}><XCircle /></Button>}
                  </div>
                );
              },
            },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>

      <JknTertundaForm open={baru} onOpenChange={setBaru} />
      {aksi && <AksiDialog aksi={aksi} onClose={() => setAksi(null)} />}
    </>
  );
}

function AksiDialog({ aksi, onClose }: { aksi: { jenis: "surat" | "aktif" | "konversi" | "tutup" | "lampiran"; r: JknTertunda }; onClose: () => void }) {
  const { can } = useAuth();
  const { r, jenis } = aksi;
  const mut = usePenjaminanMutation();
  const [dinsos, setDinsos] = useState(r.dinsos_tujuan ?? "");
  const [tgl, setTgl] = useState(toInputDate());
  const [alasan, setAlasan] = useState("");
  const [statusTutup, setStatusTutup] = useState<"TIDAK_AKTIF" | "BATAL">("TIDAK_AKTIF");
  const [err, setErr] = useState<Record<string, string>>({});
  const [sep, setSep] = useState<SepBackdate | null>(null);
  const [kirimSep, setKirimSep] = useState(false);

  const jalankan = async () => {
    setErr({});
    try {
      if (jenis === "surat") {
        if (!dinsos.trim()) return setErr({ dinsos_tujuan: "Dinas Sosial tujuan wajib diisi" });
        await mut.mutateAsync({ method: "post", path: `/kontrak/penjaminan/jkn-tertunda/${r.id}/surat`, body: { dinsos_tujuan: dinsos.trim() } });
        toast.success("Surat diterbitkan");
        openPrint(`/cetak/surat-jkn-tertunda/${r.id}`);
        onClose();
      } else if (jenis === "aktif") {
        if (!tgl) return setErr({ tanggal_aktif: "Tanggal aktif wajib diisi" });
        await mut.mutateAsync({ method: "post", path: `/kontrak/penjaminan/jkn-tertunda/${r.id}/aktif`, body: { tanggal_aktif: tgl } });
        toast.success("Ditandai aktif kembali — lanjutkan konversi ke JKN");
        onClose();
      } else if (jenis === "konversi") {
        const res = (await mut.mutateAsync({ method: "post", path: `/kontrak/penjaminan/jkn-tertunda/${r.id}/konversi`, body: { alasan: alasan.trim() || null } })) as { sep_backdate: SepBackdate };
        toast.success("Penjamin kunjungan dikonversi ke JKN");
        setSep(res.sep_backdate);
      } else if (jenis === "tutup") {
        if (alasan.trim().length < 5) return setErr({ alasan: "Alasan minimal 5 karakter" });
        await mut.mutateAsync({ method: "post", path: `/kontrak/penjaminan/jkn-tertunda/${r.id}/tutup`, body: { status: statusTutup, alasan: alasan.trim() } });
        toast.success("Ditutup");
        onClose();
      }
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  /** Pengajuan penjaminan SEP backdate ke BPJS (VClaim /Sep/pengajuanSEP, jnsPengajuan 1). */
  const ajukanSep = async () => {
    if (!sep) return;
    setKirimSep(true);
    try {
      await api.post("/bpjs/sep-pengajuan", sep);
      toast.success("Pengajuan SEP backdate terkirim ke BPJS — setelah disetujui, terbitkan SEP di menu BPJS → SEP");
      onClose();
    } catch (e) {
      toastGagal(e);
    } finally {
      setKirimSep(false);
    }
  };

  const judul = { surat: "Surat keterangan untuk Dinas Sosial", aktif: "Kepesertaan aktif kembali", konversi: "Konversi penjamin ke JKN", tutup: "Tutup tanpa konversi", lampiran: "Lampiran" }[jenis];
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size={jenis === "lampiran" ? "lg" : "md"}
      title={judul}
      description={`${r.pasien_nama} · ${r.no_registrasi}`}
      footer={
        jenis === "lampiran" ? null : sep ? (
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Tutup</Button>
            <Link href="/bpjs/sep"><Button variant="outline">Buka menu SEP</Button></Link>
            {can("bpjs.sep") && <Button loading={kirimSep} onClick={ajukanSep}>Ajukan SEP backdate</Button>}
          </div>
        ) : (
          <div className="flex w-full justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Batal</Button>
            <Button loading={mut.isPending} variant={jenis === "tutup" ? "danger" : "primary"} onClick={jalankan}>
              {jenis === "surat" ? "Terbitkan & cetak" : jenis === "konversi" ? "Konversi" : "Simpan"}
            </Button>
          </div>
        )
      }
    >
      {jenis === "lampiran" ? (
        <LampiranPanel entitas="jkn_tertunda" entitasId={r.id} canUpload={can("penjaminan.kelola")} title="Bukti status peserta / surat / tanda terima Dinsos" />
      ) : sep ? (
        <div className="space-y-3 text-sm">
          <Alert tone="success">Penjamin kunjungan sekarang BPJS Kesehatan (tercatat di riwayat penjamin). Ajukan penjaminan SEP backdate:</Alert>
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-3 text-xs">
            <dt className="text-muted">No. kartu</dt><dd className="font-semibold">{sep.noKartu}</dd>
            <dt className="text-muted">Tanggal SEP</dt><dd className="font-semibold">{tanggal(sep.tglSep)}</dd>
            <dt className="text-muted">Jenis pelayanan</dt><dd className="font-semibold">{sep.jnsPelayanan === "1" ? "Rawat inap" : "Rawat jalan"}</dd>
            <dt className="text-muted">Jenis pengajuan</dt><dd className="font-semibold">Backdate</dd>
            <dt className="text-muted">Keterangan</dt><dd>{sep.keterangan}</dd>
          </dl>
          {!can("bpjs.sep") && <p className="text-xs text-muted">Anda tidak berizin menerbitkan SEP — teruskan data ini ke petugas BPJS/SEP.</p>}
        </div>
      ) : jenis === "surat" ? (
        <Field label="Dinas Sosial tujuan" required error={err.dinsos_tujuan} hint="Surat diberi nomor sekali; cetak ulang memakai nomor yang sama.">
          <Input value={dinsos} maxLength={150} onChange={(e) => setDinsos(e.target.value)} placeholder="mis. Dinas Sosial Kota …" />
        </Field>
      ) : jenis === "aktif" ? (
        <Field label="Tanggal kepesertaan aktif kembali" required error={err.tanggal_aktif} hint={`Tidak sebelum tanggal nonaktif (${tanggal(r.tanggal_nonaktif)}).`}>
          <Input type="date" value={tgl} min={r.tanggal_nonaktif.slice(0, 10)} max={toInputDate()} onChange={(e) => setTgl(e.target.value)} />
        </Field>
      ) : jenis === "konversi" ? (
        <div className="space-y-3">
          <Alert tone="info">Penjamin kunjungan diubah ke BPJS Kesehatan lewat jalur Ubah Penjamin (beraudit; harga obat tagihan terbuka dihitung ulang). Tagihan yang sudah FINAL harus dibuka kembali oleh kasir.</Alert>
          <Field label="Alasan (opsional)" error={err.alasan}>
            <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="Bawaan: Konversi JKN tertunda — kepesertaan aktif kembali …" />
          </Field>
        </div>
      ) : (
        <FormGrid cols={1}>
          <Field label="Status penutupan" required>
            <Select value={statusTutup} onChange={(e) => setStatusTutup(e.target.value as "TIDAK_AKTIF" | "BATAL")} options={[{ value: "TIDAK_AKTIF", label: "Tidak aktif s.d. batas (tidak direaktivasi)" }, { value: "BATAL", label: "Batal (salah catat)" }]} />
          </Field>
          <Field label="Alasan" required error={err.alasan}>
            <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => setAlasan(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">Setelah ditutup, kasir dapat memfinalkan tagihan dengan penjamin yang tercatat (mis. umum / jaminan pemda).</p>
        </FormGrid>
      )}
    </Modal>
  );
}

