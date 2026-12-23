"use client";

/**
 * RUJUKAN — rujukan masuk (FKTP/RS), rujukan keluar (buat/ubah/hapus), rujukan khusus,
 * serta referensi spesialistik & sarana faskes tujuan.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { BpjsShell } from "../components";
import { LookupPanel, SimpleFormModal, JNS_PELAYANAN, opsi, awalBulan } from "../blocks";
import { hariIni } from "../api";
import { RujukanKhususDaftar, RujukanKhususDialog } from "../rujukan-khusus";

export function RujukanPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState("masuk");
  const [keluar, setKeluar] = useState(false);
  const [khusus, setKhusus] = useState(false);

  return (
    <BpjsShell
      title="Rujukan"
      description="Rujukan berbasis kompetensi (Permenkes 16/2024) — pastikan faskes tujuan sesuai kompetensi layanan."
      actions={
        can("bpjs.rujukan") && (
          <>
            <Button variant="outline" icon={<Plus />} onClick={() => setKhusus(true)}>Rujukan khusus</Button>
            <Button icon={<Plus />} onClick={() => setKeluar(true)}>Rujukan keluar</Button>
          </>
        )
      }
    >
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "masuk", label: "Rujukan masuk" },
          { value: "keluar", label: "Rujukan keluar" },
          { value: "khusus", label: "Rujukan khusus" },
          { value: "ref", label: "Spesialistik & sarana tujuan" },
        ]}
      >
        <TabPanel value="masuk" className="space-y-6">
          <LookupPanel
            title="Cari berdasarkan No. rujukan"
            fields={[
              { key: "no", label: "No. rujukan", upper: true, span: true },
              { key: "asal", label: "Asal", type: "select", options: opsi({ FKTP: "FKTP", RS: "Rumah sakit" }), default: "FKTP" },
            ]}
            build={(v) => (v.no ? { path: "/bpjs/rujukan", query: { noRujukan: v.no.trim(), asal: v.asal } } : null)}
          />
          <LookupPanel
            title="Cari berdasarkan No. kartu (semua rujukan)"
            fields={[
              { key: "noka", label: "No. kartu", digits: 13 },
              { key: "asal", label: "Asal", type: "select", options: opsi({ FKTP: "FKTP", RS: "Rumah sakit" }), default: "FKTP" },
            ]}
            build={(v) => (/^\d{13}$/.test(v.noka) ? { path: "/bpjs/rujukan", query: { noka: v.noka, asal: v.asal, multi: 1 } } : null)}
          />
          <LookupPanel
            title="Jumlah SEP per rujukan"
            fields={[{ key: "noRujukan", label: "No. rujukan", upper: true }, { key: "jenis", label: "Jenis", type: "select", options: opsi({ "1": "FKTP", "2": "RS" }), default: "1" }]}
            build={(v) => (v.noRujukan ? { path: "/bpjs/rujukan/jumlah-sep", query: v } : null)}
          />
        </TabPanel>
        <TabPanel value="keluar" className="space-y-6">
          <LookupPanel
            title="Daftar rujukan keluar"
            fields={[{ key: "dari", label: "Dari", type: "date", default: awalBulan }, { key: "sampai", label: "Sampai", type: "date" }]}
            build={(v) => ({ path: "/bpjs/rujukan-keluar", query: v })}
            autoRun
          />
          <LookupPanel title="Detail rujukan keluar" fields={[{ key: "no", label: "No. rujukan", upper: true, span: true }]} build={(v) => (v.no ? { path: `/bpjs/rujukan-keluar/${encodeURIComponent(v.no.trim())}` } : null)} />
        </TabPanel>
        <TabPanel value="khusus">
          <RujukanKhususDaftar bisaHapus={can("bpjs.rujukan")} />
        </TabPanel>
        <TabPanel value="ref" className="space-y-6">
          <LookupPanel title="Spesialistik di faskes tujuan" fields={[{ key: "ppk", label: "Kode PPK tujuan", upper: true }, { key: "tgl", label: "Tanggal rujukan", type: "date" }]} build={(v) => (v.ppk ? { path: "/bpjs/rujukan/spesialistik", query: v } : null)} />
          <LookupPanel title="Sarana di faskes tujuan" fields={[{ key: "ppk", label: "Kode PPK tujuan", upper: true }]} build={(v) => (v.ppk ? { path: "/bpjs/rujukan/sarana", query: v } : null)} />
          <LookupPanel
            title="Cari faskes"
            fields={[{ key: "q", label: "Nama / kode faskes", span: true }, { key: "jenis", label: "Jenis", type: "select", options: opsi({ "1": "FKTP", "2": "FKRTL / RS" }), default: "2" }]}
            build={(v) => (v.q ? { path: "/bpjs/referensi/faskes", query: v } : null)}
          />
        </TabPanel>
      </Tabs>

      <SimpleFormModal
        open={keluar}
        onOpenChange={setKeluar}
        title="Buat rujukan keluar"
        fields={[
          { key: "noSep", label: "No. SEP asal", required: true, upper: true },
          { key: "tglRujukan", label: "Tanggal rujukan", type: "date", required: true },
          { key: "tglRencanaKunjungan", label: "Rencana kunjungan", type: "date", default: hariIni, required: true },
          { key: "ppkDirujuk", label: "Kode PPK dirujuk", required: true, upper: true, hint: "Cari di tab Spesialistik & sarana" },
          { key: "jnsPelayanan", label: "Jenis pelayanan", type: "select", options: JNS_PELAYANAN, default: "2" },
          { key: "tipeRujukan", label: "Tipe rujukan", type: "select", options: opsi({ "0": "Penuh", "1": "Partial", "2": "Rujuk balik (non PRB)" }), default: "0" },
          { key: "diagRujukan", label: "Diagnosis rujukan", type: "icd10", required: true },
          { key: "poliRujukan", label: "Poli tujuan (kode BPJS)", upper: true, hint: "Kosong bila rujuk balik" },
          { key: "catatan", label: "Catatan", type: "textarea", span: true },
        ]}
        submit={async (v) => {
          const r = await api.post<{ rujukan?: { noRujukan: string } }>("/bpjs/rujukan-keluar", v);
          toast.success(`Rujukan dibuat: ${r?.rujukan?.noRujukan ?? ""}`);
          qc.invalidateQueries({ queryKey: ["bpjs"] });
        }}
      />

      <RujukanKhususDialog open={khusus} onOpenChange={setKhusus} />
    </BpjsShell>
  );
}
