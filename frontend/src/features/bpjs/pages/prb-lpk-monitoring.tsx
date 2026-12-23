"use client";

/**
 * PRB (Program Rujuk Balik), LPK (Lembar Pengajuan Klaim), & MONITORING VClaim.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { BpjsShell } from "../components";
import { LookupPanel, SimpleFormModal, JNS_PELAYANAN, opsi, awalBulan, bulanIni, tahunIni, BULAN } from "../blocks";

// =============================================================================
// PRB
// =============================================================================
type ObatPrb = { kdObat: string; signa1: string; signa2: string; jmlObat: string };

export function PrbPage() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [obat, setObat] = useState<ObatPrb[]>([{ kdObat: "", signa1: "1", signa2: "1", jmlObat: "30" }]);
  return (
    <BpjsShell title="Program Rujuk Balik (PRB)" description="Surat Rujuk Balik untuk pasien penyakit kronis stabil kembali ke FKTP." actions={can("bpjs.prb") && <Button icon={<Plus />} onClick={() => setOpen(true)}>SRB baru</Button>}>
      <div className="space-y-6">
        <LookupPanel title="Daftar SRB" fields={[{ key: "dari", label: "Dari", type: "date", default: awalBulan }, { key: "sampai", label: "Sampai", type: "date" }]} build={(v) => ({ path: "/bpjs/prb", query: v })} autoRun />
        <LookupPanel title="Cari SRB" fields={[{ key: "noSrb", label: "No. SRB", upper: true }, { key: "noSep", label: "No. SEP", upper: true }]} build={(v) => (v.noSrb && v.noSep ? { path: `/bpjs/prb/${encodeURIComponent(v.noSrb)}`, query: { noSep: v.noSep } } : null)} />
        <LookupPanel
          title="Rekap peserta potensi PRB"
          description="Flag potensi PRB dari BPJS berdasarkan klaim RS."
          fields={[{ key: "bulan", label: "Bulan", type: "select", options: BULAN, default: bulanIni }, { key: "tahun", label: "Tahun", type: "number", default: tahunIni }]}
          build={(v) => ({ path: "/bpjs/prb/potensi", query: v })}
        />
        <LookupPanel title="Referensi diagnosis PRB" fields={[]} build={() => ({ path: "/bpjs/referensi/diagnosa-prb" })} />
        <LookupPanel title="Referensi obat PRB" fields={[{ key: "q", label: "Nama obat", span: true }]} build={(v) => (v.q ? { path: "/bpjs/referensi/obat-prb", query: v } : null)} />
      </div>
      <SimpleFormModal
        open={open}
        onOpenChange={setOpen}
        title="Surat Rujuk Balik baru"
        fields={[
          { key: "noSep", label: "No. SEP", required: true, upper: true },
          { key: "noKartu", label: "No. kartu", required: true, digits: 13 },
          { key: "programPRB", label: "Program PRB (kode)", required: true, hint: "Lihat referensi diagnosis PRB" },
          { key: "kodeDPJP", label: "Kode DPJP", required: true },
          { key: "alamat", label: "Alamat", required: true, span: true },
          { key: "email", label: "Email" },
          { key: "keterangan", label: "Keterangan" },
          { key: "saran", label: "Saran", type: "textarea", span: true },
        ]}
        submit={async (v) => {
          const r = await api.post<{ noSRB?: string }>("/bpjs/prb", { ...v, obat: obat.filter((o) => o.kdObat.trim()) });
          toast.success(`SRB tersimpan${r?.noSRB ? `: ${r.noSRB}` : ""}`);
          setObat([{ kdObat: "", signa1: "1", signa2: "1", jmlObat: "30" }]);
        }}
      >
        <div className="mt-5 space-y-2">
          <p className="text-sm font-bold">Obat PRB</p>
          {obat.map((o, i) => (
            <div key={i} className="grid grid-cols-[1fr_70px_70px_80px_36px] gap-2">
              <Input placeholder="Kode obat" value={o.kdObat} onChange={(e) => setObat((a) => a.map((x, j) => (j === i ? { ...x, kdObat: e.target.value } : x)))} />
              <Input placeholder="x" value={o.signa1} onChange={(e) => setObat((a) => a.map((x, j) => (j === i ? { ...x, signa1: e.target.value } : x)))} />
              <Input placeholder="dd" value={o.signa2} onChange={(e) => setObat((a) => a.map((x, j) => (j === i ? { ...x, signa2: e.target.value } : x)))} />
              <Input placeholder="jumlah" value={o.jmlObat} onChange={(e) => setObat((a) => a.map((x, j) => (j === i ? { ...x, jmlObat: e.target.value } : x)))} />
              <Button size="icon" variant="danger-ghost" onClick={() => setObat((a) => a.filter((_, j) => j !== i))} aria-label="Hapus obat"><Trash2 /></Button>
            </div>
          ))}
          <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setObat((a) => [...a, { kdObat: "", signa1: "1", signa2: "1", jmlObat: "30" }])}>Tambah obat</Button>
        </div>
      </SimpleFormModal>
    </BpjsShell>
  );
}

// =============================================================================
// LPK
// =============================================================================
export function LpkPage() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <BpjsShell title="Lembar Pengajuan Klaim (LPK)" description="Ringkasan pelayanan per SEP untuk pengajuan klaim (diagnosis, prosedur, cara keluar)." actions={can("bpjs.lpk", "klaim.koding") && <Button icon={<Plus />} onClick={() => setOpen(true)}>LPK baru</Button>}>
      <LookupPanel title="Daftar LPK" fields={[{ key: "tgl", label: "Tanggal masuk", type: "date" }, { key: "jenis", label: "Jenis", type: "select", options: JNS_PELAYANAN, default: "1" }]} build={(v) => ({ path: "/bpjs/lpk", query: v })} autoRun />
      <SimpleFormModal
        open={open}
        onOpenChange={setOpen}
        title="LPK baru"
        description="Referensi ruang rawat, kelas, spesialistik, cara keluar & kondisi pulang tersedia di menu Referensi."
        fields={[
          { key: "noSep", label: "No. SEP", required: true, upper: true },
          { key: "DPJP", label: "Kode DPJP", required: true },
          { key: "tglMasuk", label: "Tgl. masuk", type: "date", required: true },
          { key: "tglKeluar", label: "Tgl. keluar", type: "date", required: true },
          { key: "poli", label: "Kode poli", upper: true },
          { key: "ruangRawat", label: "Kode ruang rawat" },
          { key: "kelasRawat", label: "Kode kelas rawat" },
          { key: "spesialistik", label: "Kode spesialistik" },
          { key: "caraKeluar", label: "Kode cara keluar" },
          { key: "kondisiPulang", label: "Kode kondisi pulang" },
          { key: "diagPrimer", label: "Diagnosis primer", type: "icd10", required: true },
          { key: "diagSekunder", label: "Diagnosis sekunder", type: "icd10" },
          { key: "prosedur", label: "Prosedur", type: "icd9" },
          { key: "tindakLanjut", label: "Tindak lanjut", type: "select", options: opsi({ "1": "Diperbolehkan pulang", "2": "Pemeriksaan penunjang", "3": "Dirujuk ke", "4": "Kontrol kembali" }), default: "1" },
          { key: "tglKontrol", label: "Tgl. kontrol (bila kontrol)", type: "date", default: "" },
          { key: "dirujukKe", label: "Kode PPK dirujuk (bila dirujuk)", upper: true },
        ]}
        submit={async (v) => {
          await api.post("/bpjs/lpk", {
            noSep: v.noSep,
            tglMasuk: v.tglMasuk,
            tglKeluar: v.tglKeluar,
            jaminan: "1",
            poli: { poli: v.poli },
            perawatan: { ruangRawat: v.ruangRawat, kelasRawat: v.kelasRawat, spesialistik: v.spesialistik, caraKeluar: v.caraKeluar, kondisiPulang: v.kondisiPulang },
            diagnosa: [{ kode: v.diagPrimer, level: "1" }, ...(v.diagSekunder ? [{ kode: v.diagSekunder, level: "2" }] : [])],
            procedure: v.prosedur ? [{ kode: v.prosedur }] : [],
            rencanaTL: { tindakLanjut: v.tindakLanjut, dirujukKe: { kodePPK: v.dirujukKe }, kontrolKembali: { tglKontrol: v.tglKontrol, poli: v.poli } },
            DPJP: v.DPJP,
          });
          toast.success("LPK tersimpan");
        }}
      />
    </BpjsShell>
  );
}

// =============================================================================
// MONITORING
// =============================================================================
export function MonitoringPage() {
  const [tab, setTab] = useState("kunjungan");
  return (
    <BpjsShell title="Monitoring VClaim" description="Data dari server BPJS: kunjungan, status klaim, histori pelayanan peserta, klaim Jasa Raharja.">
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "kunjungan", label: "Kunjungan" }, { value: "klaim", label: "Klaim" }, { value: "histori", label: "Histori peserta" }, { value: "jr", label: "Jasa Raharja" }]}>
        <TabPanel value="kunjungan">
          <LookupPanel title="Data kunjungan" fields={[{ key: "tgl", label: "Tanggal SEP", type: "date" }, { key: "jenis", label: "Jenis", type: "select", options: JNS_PELAYANAN, default: "2" }]} build={(v) => ({ path: "/bpjs/monitoring/kunjungan", query: v })} autoRun />
        </TabPanel>
        <TabPanel value="klaim">
          <LookupPanel
            title="Status klaim"
            fields={[{ key: "tgl", label: "Tanggal pulang", type: "date" }, { key: "jenis", label: "Jenis", type: "select", options: JNS_PELAYANAN, default: "1" }, { key: "status", label: "Status", type: "select", options: opsi({ "1": "Proses verifikasi", "2": "Pending verifikasi", "3": "Klaim" }), default: "1" }]}
            build={(v) => ({ path: "/bpjs/monitoring/klaim", query: v })}
          />
        </TabPanel>
        <TabPanel value="histori">
          <LookupPanel
            title="Histori pelayanan peserta"
            fields={[{ key: "noka", label: "No. kartu", digits: 13 }, { key: "dari", label: "Dari", type: "date", default: awalBulan }, { key: "sampai", label: "Sampai", type: "date" }]}
            build={(v) => (/^\d{13}$/.test(v.noka) ? { path: "/bpjs/monitoring/histori", query: v } : null)}
          />
        </TabPanel>
        <TabPanel value="jr">
          <LookupPanel
            title="Klaim Jasa Raharja"
            fields={[{ key: "jenis", label: "Jenis", type: "select", options: JNS_PELAYANAN, default: "1" }, { key: "dari", label: "Dari", type: "date", default: awalBulan }, { key: "sampai", label: "Sampai", type: "date" }]}
            build={(v) => ({ path: "/bpjs/monitoring/jasa-raharja", query: v })}
          />
        </TabPanel>
      </Tabs>
    </BpjsShell>
  );
}
