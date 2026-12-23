"use client";

/**
 * RENCANA KONTROL & SPRI — surat kontrol (pasien kontrol ulang) dan
 * Surat Perintah Rawat Inap (SPRI) untuk rawat inap elektif.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { BpjsShell } from "../components";
import { LookupPanel, SimpleFormModal, opsi, awalBulan, bulanIni, tahunIni, BULAN } from "../blocks";
import { hariIni, tglGeser } from "../api";

const FILTER = opsi({ "2": "Tanggal rencana kontrol", "1": "Tanggal entri" });

export function KontrolPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [tab, setTab] = useState("daftar");
  const [kontrol, setKontrol] = useState(false);
  const [spri, setSpri] = useState(false);

  const hapus = async (no: string) => {
    if (!no) return;
    if (!(await confirm({ title: `Hapus surat ${no}?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete(`/bpjs/surat-kontrol/${encodeURIComponent(no)}`);
      toast.success("Surat kontrol / SPRI dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <BpjsShell
      title="Rencana Kontrol & SPRI"
      description="Surat kontrol berlaku untuk kunjungan kontrol ke poli; SPRI untuk rencana rawat inap."
      actions={
        can("bpjs.kontrol", "rme.tulis") && (
          <>
            <Button variant="outline" icon={<Plus />} onClick={() => setSpri(true)}>SPRI</Button>
            <Button icon={<Plus />} onClick={() => setKontrol(true)}>Surat kontrol</Button>
          </>
        )
      }
    >
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "daftar", label: "Daftar per tanggal" },
          { value: "kartu", label: "Per peserta" },
          { value: "cari", label: "Cari / hapus" },
          { value: "jadwal", label: "Poli & jadwal dokter tujuan" },
        ]}
      >
        <TabPanel value="daftar">
          <LookupPanel
            title="Daftar surat kontrol & SPRI"
            fields={[{ key: "dari", label: "Dari", type: "date", default: awalBulan }, { key: "sampai", label: "Sampai", type: "date" }, { key: "filter", label: "Berdasarkan", type: "select", options: FILTER, default: "2" }]}
            build={(v) => ({ path: "/bpjs/surat-kontrol", query: v })}
            autoRun
          />
        </TabPanel>
        <TabPanel value="kartu">
          <LookupPanel
            title="Surat kontrol peserta"
            fields={[{ key: "noka", label: "No. kartu", digits: 13 }, { key: "bulan", label: "Bulan", type: "select", options: BULAN, default: bulanIni }, { key: "tahun", label: "Tahun", type: "number", default: tahunIni }, { key: "filter", label: "Berdasarkan", type: "select", options: FILTER, default: "2" }]}
            build={(v) => (/^\d{13}$/.test(v.noka) ? { path: "/bpjs/surat-kontrol/kartu", query: v } : null)}
          />
        </TabPanel>
        <TabPanel value="cari" className="space-y-6">
          <LookupPanel title="Cari surat kontrol / SPRI" fields={[{ key: "no", label: "No. surat", upper: true, span: true }]} build={(v) => (v.no ? { path: `/bpjs/surat-kontrol/${encodeURIComponent(v.no.trim())}` } : null)} />
          <LookupPanel title="Data SEP untuk surat kontrol" fields={[{ key: "no", label: "No. SEP", upper: true, span: true }]} build={(v) => (v.no ? { path: `/bpjs/surat-kontrol/sep/${encodeURIComponent(v.no.trim())}` } : null)} />
          {can("bpjs.kontrol") && (
            <SimpleHapus onHapus={hapus} />
          )}
        </TabPanel>
        <TabPanel value="jadwal" className="space-y-6">
          <LookupPanel
            title="Poli tujuan kontrol"
            fields={[{ key: "jenis", label: "Jenis", type: "select", options: opsi({ "2": "Surat kontrol (nomor = No. SEP)", "1": "SPRI (nomor = No. kartu)" }), default: "2" }, { key: "nomor", label: "Nomor", upper: true }, { key: "tgl", label: "Tanggal kontrol", type: "date" }]}
            build={(v) => (v.nomor ? { path: "/bpjs/surat-kontrol/poli", query: v } : null)}
          />
          <LookupPanel
            title="Jadwal praktik dokter"
            fields={[{ key: "jenis", label: "Jenis", type: "select", options: opsi({ "2": "Surat kontrol", "1": "SPRI" }), default: "2" }, { key: "poli", label: "Kode poli BPJS", upper: true }, { key: "tgl", label: "Tanggal", type: "date" }]}
            build={(v) => (v.poli ? { path: "/bpjs/surat-kontrol/dokter", query: v } : null)}
          />
        </TabPanel>
      </Tabs>

      <SimpleFormModal
        open={kontrol}
        onOpenChange={setKontrol}
        title="Buat surat kontrol"
        fields={[
          { key: "noSEP", label: "No. SEP terakhir", required: true, upper: true },
          { key: "tglRencanaKontrol", label: "Tanggal kontrol", type: "date", default: () => tglGeser(7), required: true },
          { key: "poliKontrol", label: "Kode poli kontrol (BPJS)", required: true, upper: true },
          { key: "kodeDokter", label: "Kode dokter (DPJP BPJS)", required: true },
        ]}
        submit={async (v) => {
          const r = await api.post<{ noSuratKontrol?: string }>("/bpjs/surat-kontrol", v);
          toast.success(`Surat kontrol: ${r?.noSuratKontrol ?? "tersimpan"}`);
        }}
      />
      <SimpleFormModal
        open={spri}
        onOpenChange={setSpri}
        title="Buat SPRI (Surat Perintah Rawat Inap)"
        fields={[
          { key: "noKartu", label: "No. kartu", required: true, digits: 13 },
          { key: "tglRencanaKontrol", label: "Rencana rawat inap", type: "date", default: hariIni, required: true },
          { key: "poliKontrol", label: "Kode poli (BPJS)", required: true, upper: true },
          { key: "kodeDokter", label: "Kode dokter (DPJP BPJS)", required: true },
        ]}
        submit={async (v) => {
          const r = await api.post<{ noSPRI?: string }>("/bpjs/spri", v);
          toast.success(`SPRI: ${r?.noSPRI ?? "tersimpan"}`);
        }}
      />
    </BpjsShell>
  );
}

function SimpleHapus({ onHapus }: { onHapus: (no: string) => void }) {
  const [no, setNo] = useState("");
  return (
    <div className="flex items-end gap-2 rounded-2xl border border-danger/30 bg-danger-soft p-4">
      <label className="flex-1 text-sm font-semibold">
        Hapus surat kontrol / SPRI
        <input value={no} onChange={(e) => setNo(e.target.value.toUpperCase())} className="mt-1 h-10 w-full rounded-lg border border-border-strong bg-surface px-3 text-sm" placeholder="Nomor surat" />
      </label>
      <Button variant="danger" icon={<Trash2 />} onClick={() => onHapus(no.trim())} disabled={!no.trim()}>Hapus</Button>
    </div>
  );
}
