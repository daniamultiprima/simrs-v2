"use client";

/**
 * Aksi VClaim di halaman klaim JKN:
 *  - LpkButton           : Lembar Pengajuan Klaim (draf dari kunjungan: tgl masuk/keluar, poli, diagnosis & prosedur)
 *  - TglPulangSepButton  : perbarui tanggal pulang SEP rawat inap (syarat audit klaim), termasuk pasien meninggal
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, FileText } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { BpjsErrorState } from "./components";
import { hariIni } from "./api";

type Lpk = {
  noSep: string;
  tglMasuk: string;
  tglKeluar: string;
  jaminan: string;
  poli: { poli: string };
  perawatan: { ruangRawat: string; kelasRawat: string; spesialistik: string; caraKeluar: string; kondisiPulang: string };
  diagnosa: { kode: string; level: "1" | "2" }[];
  procedure: { kode: string }[];
  rencanaTL: { tindakLanjut: string; dirujukKe: { kodePPK: string }; kontrolKembali: { tglKontrol: string; poli: string } };
  DPJP: string;
};

export function LpkButton({ kunjunganId }: { kunjunganId: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" icon={<FileText />} onClick={() => setOpen(true)}>
        LPK BPJS
      </Button>
      {open && <LpkDialog kunjunganId={kunjunganId} onClose={() => setOpen(false)} />}
    </>
  );
}

function LpkDialog({ kunjunganId, onClose }: { kunjunganId: number; onClose: () => void }) {
  const draft = useQuery({ queryKey: ["bpjs", "lpk-draft", kunjunganId], queryFn: () => api.get<Lpk>(`/bpjs/lpk/draft/${kunjunganId}`), retry: false, gcTime: 0 });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title="Lembar Pengajuan Klaim (LPK)" description="Data diisi otomatis dari kunjungan & koding; lengkapi kode referensi VClaim.">
      {draft.isLoading ? <Spinner /> : draft.error ? <BpjsErrorState error={draft.error} /> : draft.data ? <LpkForm awal={draft.data} onDone={onClose} /> : null}
    </Modal>
  );
}

function LpkForm({ awal, onDone }: { awal: Lpk; onDone: () => void }) {
  const [v, setV] = useState<Lpk>(awal);
  const [saving, setSaving] = useState(false);
  const p = v.perawatan;
  const setP = (patch: Partial<Lpk["perawatan"]>) => setV({ ...v, perawatan: { ...p, ...patch } });
  const simpan = async (method: "post" | "put") => {
    setSaving(true);
    try {
      await api[method]("/bpjs/lpk", v);
      toast.success("LPK tersimpan di VClaim");
      onDone();
    } catch (e) {
      toast.error(e instanceof ApiError && e.status === 503 ? "Bridging BPJS belum aktif" : errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-4">
      <FormGrid cols={3}>
        <Field label="No. SEP">
          <Input value={v.noSep} readOnly />
        </Field>
        <Field label="Tgl. masuk">
          <Input type="date" value={v.tglMasuk} onChange={(e) => setV({ ...v, tglMasuk: e.target.value })} />
        </Field>
        <Field label="Tgl. keluar">
          <Input type="date" value={v.tglKeluar} onChange={(e) => setV({ ...v, tglKeluar: e.target.value })} />
        </Field>
        <Field label="Poli (kode BPJS)">
          <Input value={v.poli.poli} onChange={(e) => setV({ ...v, poli: { poli: e.target.value.toUpperCase() } })} />
        </Field>
        <Field label="DPJP (kode)">
          <Input value={v.DPJP} onChange={(e) => setV({ ...v, DPJP: e.target.value })} />
        </Field>
        <Field label="Jaminan">
          <Select value={v.jaminan} onChange={(e) => setV({ ...v, jaminan: e.target.value })} options={[{ value: "1", label: "JKN" }]} />
        </Field>
        <Field label="Ruang rawat" hint="Referensi ruang rawat">
          <Input value={p.ruangRawat} onChange={(e) => setP({ ruangRawat: e.target.value })} />
        </Field>
        <Field label="Kelas rawat">
          <Input value={p.kelasRawat} onChange={(e) => setP({ kelasRawat: e.target.value })} />
        </Field>
        <Field label="Spesialistik">
          <Input value={p.spesialistik} onChange={(e) => setP({ spesialistik: e.target.value })} />
        </Field>
        <Field label="Cara keluar" hint="Referensi cara keluar">
          <Input value={p.caraKeluar} onChange={(e) => setP({ caraKeluar: e.target.value })} />
        </Field>
        <Field label="Kondisi pulang" hint="Referensi pasca pulang">
          <Input value={p.kondisiPulang} onChange={(e) => setP({ kondisiPulang: e.target.value })} />
        </Field>
        <Field label="Tindak lanjut">
          <Select
            value={v.rencanaTL.tindakLanjut}
            onChange={(e) => setV({ ...v, rencanaTL: { ...v.rencanaTL, tindakLanjut: e.target.value } })}
            options={[
              { value: "1", label: "Diperbolehkan pulang" },
              { value: "2", label: "Pemeriksaan penunjang" },
              { value: "3", label: "Dirujuk ke" },
              { value: "4", label: "Kontrol kembali" },
            ]}
          />
        </Field>
        <Field label="Tgl. kontrol">
          <Input type="date" value={v.rencanaTL.kontrolKembali.tglKontrol} onChange={(e) => setV({ ...v, rencanaTL: { ...v.rencanaTL, kontrolKembali: { ...v.rencanaTL.kontrolKembali, tglKontrol: e.target.value } } })} />
        </Field>
        <Field label="Poli kontrol">
          <Input value={v.rencanaTL.kontrolKembali.poli} onChange={(e) => setV({ ...v, rencanaTL: { ...v.rencanaTL, kontrolKembali: { ...v.rencanaTL.kontrolKembali, poli: e.target.value.toUpperCase() } } })} />
        </Field>
        <Field label="Dirujuk ke (kode PPK)">
          <Input value={v.rencanaTL.dirujukKe.kodePPK} onChange={(e) => setV({ ...v, rencanaTL: { ...v.rencanaTL, dirujukKe: { kodePPK: e.target.value.toUpperCase() } } })} />
        </Field>
      </FormGrid>
      <div className="flex flex-wrap gap-1.5 text-sm">
        <span className="text-muted">Diagnosis:</span>
        {v.diagnosa.length ? v.diagnosa.map((d) => <Badge key={d.kode} tone={d.level === "1" ? "primary" : undefined}>{d.kode}</Badge>) : <span className="text-danger">belum ada (isi koding)</span>}
        <span className="ml-3 text-muted">Prosedur:</span>
        {v.procedure.length ? v.procedure.map((d) => <Badge key={d.kode}>{d.kode}</Badge>) : <span>-</span>}
      </div>
      <div className="flex justify-end gap-2 border-t border-border pt-3">
        <Button variant="outline" loading={saving} onClick={() => simpan("put")} disabled={!v.diagnosa.length}>
          Perbarui LPK
        </Button>
        <Button loading={saving} onClick={() => simpan("post")} disabled={!v.diagnosa.length || !v.DPJP}>
          Simpan LPK
        </Button>
      </div>
    </div>
  );
}

const STATUS_PULANG = [
  { value: "1", label: "Atas persetujuan dokter" },
  { value: "3", label: "Atas permintaan sendiri" },
  { value: "4", label: "Meninggal" },
  { value: "5", label: "Lain-lain" },
];

export function TglPulangSepButton({ noSep, tglPulang, statusAwal = "1" }: { noSep: string; tglPulang?: string | null; statusAwal?: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  // Nilai awal dihitung ulang setiap dialog dibuka (props tglPulang/statusAwal bisa berubah setelah data klaim dimuat ulang).
  const awal = () => ({ statusPulang: statusAwal, tglPulang: (tglPulang || hariIni()).slice(0, 10), noSuratMeninggal: "", tglMeninggal: (tglPulang || hariIni()).slice(0, 10), noLPManual: "" });
  const [v, setV] = useState(awal);
  const [saving, setSaving] = useState(false);
  const meninggal = v.statusPulang === "4";
  const simpan = async () => {
    setSaving(true);
    try {
      await api.put(`/bpjs/sep/${encodeURIComponent(noSep)}/tgl-pulang`, meninggal ? v : { ...v, noSuratMeninggal: "", tglMeninggal: "" });
      toast.success("Tanggal pulang SEP diperbarui");
      qc.invalidateQueries({ queryKey: ["klaim"] });
      setOpen(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 503) toast.error("Bridging BPJS belum aktif");
      else toastGagal(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Button
        variant="outline"
        icon={<CalendarClock />}
        onClick={() => {
          setV(awal());
          setOpen(true);
        }}
      >
        Tgl. pulang SEP
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Perbarui tanggal pulang SEP"
        description={`SEP ${noSep}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Batal
            </Button>
            <Button loading={saving} onClick={simpan} disabled={!v.tglPulang || (meninggal && (!v.noSuratMeninggal.trim() || !v.tglMeninggal))}>
              Simpan ke VClaim
            </Button>
          </>
        }
      >
        <FormGrid cols={2}>
          <Field label="Status pulang">
            <Select value={v.statusPulang} onChange={(e) => setV({ ...v, statusPulang: e.target.value })} options={STATUS_PULANG} />
          </Field>
          <Field label="Tanggal pulang">
            <Input type="date" value={v.tglPulang} onChange={(e) => setV({ ...v, tglPulang: e.target.value })} />
          </Field>
          {meninggal && (
            <>
              <Field label="No. surat kematian" required>
                <Input value={v.noSuratMeninggal} maxLength={40} onChange={(e) => setV({ ...v, noSuratMeninggal: e.target.value })} />
              </Field>
              <Field label="Tanggal meninggal" required>
                <Input type="date" value={v.tglMeninggal} max={v.tglPulang} onChange={(e) => setV({ ...v, tglMeninggal: e.target.value })} />
              </Field>
            </>
          )}
          <Field label="No. LP manual" hint="Hanya untuk SEP kecelakaan lalu lintas">
            <Input value={v.noLPManual} onChange={(e) => setV({ ...v, noLPManual: e.target.value })} />
          </Field>
        </FormGrid>
      </Modal>
    </>
  );
}
