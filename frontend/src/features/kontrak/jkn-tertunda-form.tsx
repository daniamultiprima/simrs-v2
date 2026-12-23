"use client";

/**
 * FORM CATAT PESERTA JKN NONAKTIF SEMENTARA ("JKN tertunda") — SE Dirjen Keslan HK.02.02/D/539/2026.
 * Dipakai dari daftar JKN tertunda (memilih kunjungan) dan dari dialog Ubah Penjamin (kunjungan tetap).
 *
 * Batas layanan = tanggal nonaktif + 3 bulan (dihitung server). Status peserta dapat dicek lewat VClaim
 * (opsional; integrasi BPJS nonaktif → pesan rapi, isian manual tetap bisa).
 */
import { useState } from "react";
import { toast } from "sonner";
import { ShieldQuestion } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { KunjunganPicker, type KunjunganTerpilih } from "./kunjungan-picker";
import { usePenjaminanMutation, type JknTertunda } from "./penjaminan-api";

type Nilai = { no_kartu: string; tanggal_nonaktif: string; jenis_peserta: string; keterangan_status: string; dinsos_tujuan: string; catatan: string };

/** Tambah N bulan (sama dengan server: akhir bulan dipotong). */
function tambahBulan(tgl: string, n: number) {
  const [y, m, d] = tgl.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const akhir = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, akhir));
  return t.toISOString().slice(0, 10);
}

export function JknTertundaForm({
  open,
  onOpenChange,
  kunjungan: kunjunganTetap,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Kunjungan tetap (dari dialog kunjungan); kosong = pilih di form. */
  kunjungan?: KunjunganTerpilih | null;
  onSaved?: (r: JknTertunda) => void;
}) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Catat peserta JKN nonaktif sementara" description="RS tidak boleh menolak pelayanan sesuai indikasi medis selama paling lama 3 bulan sejak BPJS menyatakan nonaktif sementara (SE Dirjen Keslan HK.02.02/D/539/2026).">
      {open && <Isi kunjunganTetap={kunjunganTetap ?? null} onDone={(r) => { onOpenChange(false); onSaved?.(r); }} onCancel={() => onOpenChange(false)} />}
    </Modal>
  );
}

function Isi({ kunjunganTetap, onDone, onCancel }: { kunjunganTetap: KunjunganTerpilih | null; onDone: (r: JknTertunda) => void; onCancel: () => void }) {
  const { can } = useAuth();
  const mut = usePenjaminanMutation();
  const [k, setK] = useState<KunjunganTerpilih | null>(kunjunganTetap);
  const [v, setV] = useState<Nilai>({ no_kartu: kunjunganTetap?.no_kartu ?? "", tanggal_nonaktif: toInputDate(), jenis_peserta: "", keterangan_status: "", dinsos_tujuan: "", catatan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [cek, setCek] = useState<{ loading: boolean; pesan: string | null }>({ loading: false, pesan: null });
  const set = (p: Partial<Nilai>) => setV((x) => ({ ...x, ...p }));
  const hariIni = toInputDate();
  const batas = /^\d{4}-\d{2}-\d{2}$/.test(v.tanggal_nonaktif) ? tambahBulan(v.tanggal_nonaktif, 3) : null;

  const cekVclaim = async () => {
    if (!/^\d{13}$/.test(v.no_kartu)) return setErr({ no_kartu: "Isi No. kartu 13 digit untuk cek status" });
    setCek({ loading: true, pesan: null });
    try {
      const p = await api.get<{ status?: string; aktif?: boolean; jenisPeserta?: string }>("/bpjs/peserta", { noka: v.no_kartu, tgl: hariIni });
      set({ keterangan_status: (p.status ?? "").slice(0, 150), jenis_peserta: (p.jenisPeserta ?? "").slice(0, 80) });
      setCek({ loading: false, pesan: p.aktif ? "Peserta tercatat AKTIF di BPJS — tidak perlu dicatat sebagai JKN tertunda." : `Status BPJS: ${p.status ?? "-"}` });
    } catch (e) {
      setCek({ loading: false, pesan: `Cek VClaim gagal: ${errorMessage(e)} — isi status secara manual.` });
    }
  };

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!k) e.kunjungan_id = "Pilih kunjungan";
    if (v.no_kartu && !/^\d{13}$/.test(v.no_kartu)) e.no_kartu = "No. kartu JKN harus 13 digit";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.tanggal_nonaktif)) e.tanggal_nonaktif = "Tanggal nonaktif wajib diisi";
    else if (v.tanggal_nonaktif > hariIni) e.tanggal_nonaktif = "Tidak boleh melebihi hari ini";
    else if (k && batas && k.waktu_daftar.slice(0, 10) > batas) e.tanggal_nonaktif = `Kunjungan melewati batas 3 bulan (${batas}) — ketentuan SE tidak berlaku`;
    setErr(e);
    if (Object.keys(e).length || !k) return;
    try {
      const r = (await mut.mutateAsync({
        method: "post",
        path: "/kontrak/penjaminan/jkn-tertunda",
        body: {
          kunjungan_id: k.id,
          no_kartu: v.no_kartu || undefined,
          tanggal_nonaktif: v.tanggal_nonaktif,
          jenis_peserta: v.jenis_peserta || null,
          keterangan_status: v.keterangan_status || null,
          dinsos_tujuan: v.dinsos_tujuan || null,
          catatan: v.catatan || null,
        },
      })) as JknTertunda;
      toast.success(`Tercatat JKN tertunda — batas layanan ${r.batas_layanan}`);
      onDone(r);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <div className="space-y-4">
      <Alert tone="info">
        Selama status menunggu reaktivasi, tagihan kunjungan ini <b>tidak difinalkan/ditagih ke pasien</b>. Terbitkan surat keterangan untuk Dinas Sosial, lalu konversi penjamin ke JKN setelah peserta aktif kembali.
      </Alert>
      <Field label="Kunjungan" required error={err.kunjungan_id}>
        {kunjunganTetap ? (
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm">{kunjunganTetap.pasien_nama ?? "-"} · {kunjunganTetap.no_registrasi}</p>
        ) : (
          <KunjunganPicker value={k} onChange={(x) => { setK(x); if (x?.no_kartu && !v.no_kartu) set({ no_kartu: x.no_kartu }); }} invalid={!!err.kunjungan_id} />
        )}
      </Field>
      <FormGrid cols={2}>
        <Field label="No. kartu JKN" error={err.no_kartu} hint="Kosong = No. kartu kunjungan / No. BPJS pasien">
          <div className="flex gap-2">
            <Input value={v.no_kartu} inputMode="numeric" invalid={!!err.no_kartu} onChange={(e) => set({ no_kartu: e.target.value.replace(/\D/g, "").slice(0, 13) })} />
            {can("bpjs.lihat", "pendaftaran.lihat", "klaim.lihat") && (
              <Button variant="outline" icon={<ShieldQuestion />} loading={cek.loading} onClick={cekVclaim} className="shrink-0">Cek</Button>
            )}
          </div>
        </Field>
        <Field label="Tanggal BPJS menyatakan nonaktif" required error={err.tanggal_nonaktif} hint={batas ? `Batas layanan (3 bulan): ${batas}` : undefined}>
          <Input type="date" value={v.tanggal_nonaktif} max={hariIni} onChange={(e) => set({ tanggal_nonaktif: e.target.value })} invalid={!!err.tanggal_nonaktif} />
        </Field>
        <Field label="Jenis / segmen peserta" error={err.jenis_peserta}>
          <Input value={v.jenis_peserta} maxLength={80} onChange={(e) => set({ jenis_peserta: e.target.value })} placeholder="mis. PBI APBN" />
        </Field>
        <Field label="Keterangan status dari BPJS" error={err.keterangan_status}>
          <Input value={v.keterangan_status} maxLength={150} onChange={(e) => set({ keterangan_status: e.target.value })} placeholder="mis. NONAKTIF SEMENTARA" />
        </Field>
        <Field label="Dinas Sosial tujuan surat" error={err.dinsos_tujuan} className="sm:col-span-2">
          <Input value={v.dinsos_tujuan} maxLength={150} onChange={(e) => set({ dinsos_tujuan: e.target.value })} placeholder="mis. Dinas Sosial Kota …" />
        </Field>
        <Field label="Catatan" error={err.catatan} className="sm:col-span-2">
          <Textarea rows={2} maxLength={500} value={v.catatan} onChange={(e) => set({ catatan: e.target.value })} />
        </Field>
      </FormGrid>
      {cek.pesan && <Alert tone="warning">{cek.pesan}</Alert>}
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" onClick={onCancel}>Batal</Button>
        <Button loading={mut.isPending} onClick={simpan}>Simpan</Button>
      </div>
    </div>
  );
}
