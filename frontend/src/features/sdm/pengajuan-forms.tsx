"use client";

/**
 * Formulir pengajuan Cuti, Lembur, dan Tukar Dinas.
 * Dipakai di halaman SDM (petugas, bisa memilih pegawai) dan Layanan Mandiri
 * (pegawai mengajukan untuk dirinya sendiri — `pegawaiId` sudah diisi).
 */
import { toInputDate } from "@/lib/format";
import { useState } from "react";
import { Combobox } from "@/components/ui/combobox";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";
import { useOptions, useSdmGet, useSdmMutation, type SaldoCuti } from "./api";

type Props = { open: boolean; onOpenChange: (o: boolean) => void; pegawaiId?: number | null };

function PilihPegawai({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <Field label="Pegawai" required className="sm:col-span-2">
      <Combobox endpoint="/sdm/pegawai/options" value={value} onChange={(v) => onChange(v as number | null)} />
    </Field>
  );
}

export function CutiForm({ open, onOpenChange, pegawaiId }: Props) {
  const m = useSdmMutation();
  const [pid, setPid] = useState<number | null>(pegawaiId ?? null);
  const [v, setV] = useState({ jenis_cuti_id: "", tanggal_mulai: "", tanggal_selesai: "", alasan: "" });
  const [pengganti, setPengganti] = useState<number | null>(null);
  const jenis = useOptions("/sdm/master/jenis-cuti/options");
  const efektif = pegawaiId ?? pid;
  const saldo = useSdmGet<SaldoCuti[]>(open && efektif ? `/sdm/cuti/saldo/${efektif}` : null, { tahun: (v.tanggal_mulai || toInputDate()).slice(0, 4) });
  const s = saldo.data?.find((x) => String(x.jenis_cuti_id) === v.jenis_cuti_id);
  const tanggalTerbalik = Boolean(v.tanggal_selesai && v.tanggal_mulai && v.tanggal_selesai < v.tanggal_mulai);
  const kirim = () =>
    !m.isPending &&
    !tanggalTerbalik &&
    m.mutate(
      { method: "post", path: "/sdm/cuti", body: { pegawai_id: efektif, jenis_cuti_id: Number(v.jenis_cuti_id), tanggal_mulai: v.tanggal_mulai, tanggal_selesai: v.tanggal_selesai || v.tanggal_mulai, alasan: v.alasan, pengganti_id: pengganti }, pesan: "Cuti diajukan — menunggu persetujuan atasan" },
      { onSuccess: () => { setV({ jenis_cuti_id: "", tanggal_mulai: "", tanggal_selesai: "", alasan: "" }); setPengganti(null); onOpenChange(false); } },
    );
  return (
    <Modal onSubmit={kirim} open={open} onOpenChange={onOpenChange} title="Ajukan cuti / izin" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!efektif || !v.jenis_cuti_id || !v.tanggal_mulai || tanggalTerbalik || v.alasan.trim().length < 3}>Ajukan</Button></>}>
      <FormGrid cols={2}>
        {!pegawaiId && <PilihPegawai value={pid} onChange={setPid} />}
        <Field label="Jenis" required className="sm:col-span-2">
          <Select value={v.jenis_cuti_id} disabled={jenis.isLoading} onChange={(e) => setV((x) => ({ ...x, jenis_cuti_id: e.target.value }))} placeholder={jenis.isLoading ? "Memuat…" : jenis.isError ? "Gagal memuat jenis cuti" : "— Pilih —"} options={(jenis.data ?? []).map((o) => ({ value: String(o.value), label: o.label }))} />
        </Field>
        <Field label="Mulai" required><Input type="date" value={v.tanggal_mulai} onChange={(e) => setV((x) => ({ ...x, tanggal_mulai: e.target.value }))} /></Field>
        <Field label="Sampai" hint="Kosong = 1 hari" error={tanggalTerbalik ? "Tanggal selesai sebelum tanggal mulai" : undefined}><Input type="date" value={v.tanggal_selesai} min={v.tanggal_mulai} onChange={(e) => setV((x) => ({ ...x, tanggal_selesai: e.target.value }))} /></Field>
        <Field label="Alasan" required className="sm:col-span-2"><Input value={v.alasan} maxLength={255} onChange={(e) => setV((x) => ({ ...x, alasan: e.target.value }))} /></Field>
        <Field label="Pegawai pengganti (opsional)" className="sm:col-span-2"><Combobox endpoint={pegawaiId ? "/sdm/saya/rekan" : "/sdm/pegawai/options"} value={pengganti} onChange={(x) => setPengganti(x as number | null)} /></Field>
      </FormGrid>
      {s && (
        <Alert tone={Number(s.kuota) - Number(s.terpakai) - Number(s.menunggu) > 0 ? "info" : "warning"} className="mt-4">
          Sisa {s.nama}: <b>{Number(s.kuota) - Number(s.terpakai)}</b> hari{Number(s.menunggu) > 0 ? ` (${Number(s.menunggu)} hari sedang diajukan)` : ""}. Hari libur & hari tidak terjadwal tidak dihitung.
        </Alert>
      )}
    </Modal>
  );
}

export function LemburForm({ open, onOpenChange, pegawaiId }: Props) {
  const m = useSdmMutation();
  const [pid, setPid] = useState<number | null>(pegawaiId ?? null);
  const [v, setV] = useState({ tanggal: toInputDate(), jam_mulai: "", jam_selesai: "", alasan: "" });
  const efektif = pegawaiId ?? pid;
  return (
    <Modal
      onSubmit={() => !m.isPending && m.mutate({ method: "post", path: "/sdm/lembur", body: { pegawai_id: efektif, ...v }, pesan: "Lembur diajukan" }, { onSuccess: () => { setV({ tanggal: toInputDate(), jam_mulai: "", jam_selesai: "", alasan: "" }); onOpenChange(false); } })}
      open={open}
      onOpenChange={onOpenChange}
      title="Ajukan lembur"
      description="Maks 4 jam/hari kerja & 18 jam/minggu (PP 35/2021). Upah dihitung otomatis saat disetujui."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!efektif || !v.tanggal || !v.jam_mulai || !v.jam_selesai || v.jam_mulai === v.jam_selesai || v.alasan.trim().length < 3}>Ajukan</Button></>}
    >
      <FormGrid cols={3}>
        {!pegawaiId && <div className="sm:col-span-3"><PilihPegawai value={pid} onChange={setPid} /></div>}
        <Field label="Tanggal" required><Input type="date" value={v.tanggal} onChange={(e) => setV((x) => ({ ...x, tanggal: e.target.value }))} /></Field>
        <Field label="Mulai" required><Input type="time" value={v.jam_mulai} onChange={(e) => setV((x) => ({ ...x, jam_mulai: e.target.value }))} /></Field>
        <Field label="Selesai" required><Input type="time" value={v.jam_selesai} onChange={(e) => setV((x) => ({ ...x, jam_selesai: e.target.value }))} /></Field>
        <Field label="Uraian pekerjaan" required className="sm:col-span-3" hint="Jam selesai lebih kecil dari jam mulai = melewati tengah malam"><Input value={v.alasan} maxLength={255} onChange={(e) => setV((x) => ({ ...x, alasan: e.target.value }))} /></Field>
      </FormGrid>
    </Modal>
  );
}

type JadwalSaya = { bulan: string; jadwal: { id: number; tanggal: string; kode: string; nama: string; is_libur: number }[] };

export function TukarDinasForm({ open, onOpenChange }: Props) {
  const m = useSdmMutation();
  const bulan = toInputDate().slice(0, 7);
  const jadwal = useSdmGet<JadwalSaya>(open ? "/sdm/saya/jadwal" : null, { bulan });
  const [jadwalId, setJadwalId] = useState("");
  const [pengganti, setPengganti] = useState<number | null>(null);
  const [alasan, setAlasan] = useState("");
  const opsi = (jadwal.data?.jadwal ?? []).filter((j) => !j.is_libur && j.tanggal >= toInputDate());
  return (
    <Modal
      onSubmit={() => !m.isPending && m.mutate({ method: "post", path: "/sdm/jadwal/tukar", body: { jadwal_id: Number(jadwalId), pengganti_id: pengganti, alasan }, pesan: "Permintaan tukar dinas dikirim" }, { onSuccess: () => { setJadwalId(""); setPengganti(null); setAlasan(""); onOpenChange(false); } })}
      open={open}
      onOpenChange={onOpenChange}
      title="Ajukan tukar dinas"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!jadwalId || !pengganti || alasan.trim().length < 3}>Ajukan</Button></>}
    >
      <FormGrid cols={1}>
        <Field label="Jadwal yang ditukar" required>
          <Select value={jadwalId} onChange={(e) => setJadwalId(e.target.value)} placeholder={opsi.length ? "— Pilih —" : "Tidak ada jadwal mendatang bulan ini"} options={opsi.map((j) => ({ value: String(j.id), label: `${j.tanggal} · ${j.kode} ${j.nama}` }))} />
        </Field>
        <Field label="Pegawai pengganti" required><Combobox endpoint="/sdm/saya/rekan" value={pengganti} onChange={(x) => setPengganti(x as number | null)} /></Field>
        <Field label="Alasan" required><Input value={alasan} maxLength={255} onChange={(e) => setAlasan(e.target.value)} /></Field>
      </FormGrid>
      <p className="mt-3 text-xs text-muted">Permintaan disetujui oleh atasan / koordinator jadwal. Pengganti dipilih dari rekan satu unit.</p>
    </Modal>
  );
}
