"use client";

/**
 * SEP — daftar SEP yang diterbitkan dari SIMRS, cari SEP di BPJS, terbitkan baru,
 * ubah tanggal pulang (rawat inap), hapus, pengajuan penjaminan, & status sidik jari.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarCheck2, FilePlus2, Printer, Send, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, tanggalSingkat } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { BpjsShell } from "../components";
import { LookupPanel, SimpleFormModal, JNS_PELAYANAN, opsi, bulanIni, tahunIni, BULAN } from "../blocks";
import { SepFormDialog } from "../sep-form";
import { useDokumenBpjs, type DokumenBpjs } from "../api";

export function SepPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [tab, setTab] = useState("daftar");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [baru, setBaru] = useState(false);
  const [pulang, setPulang] = useState<string | null>(null);
  const [pengajuan, setPengajuan] = useState(false);
  const dok = useDokumenBpjs({ jenis: "SEP", q, page });

  const hapus = async (r: DokumenBpjs) => {
    if (!(await confirm({ title: `Hapus SEP ${r.nomor}?`, description: "SEP dihapus di server BPJS. Tindakan ini tidak dapat dibatalkan.", tone: "danger", confirmText: "Hapus SEP" }))) return;
    try {
      await api.delete(`/bpjs/sep/${encodeURIComponent(r.nomor)}`);
      toast.success("SEP dihapus");
      qc.invalidateQueries({ queryKey: ["bpjs", "dokumen"] });
      qc.invalidateQueries({ queryKey: ["kunjungan"] });
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <BpjsShell
      title="SEP"
      description="Surat Eligibilitas Peserta (VClaim 2.0). SEP pasien terdaftar sebaiknya diterbitkan dari layar pendaftaran."
      actions={
        can("bpjs.sep") && (
          <>
            <Button variant="outline" icon={<Send />} onClick={() => setPengajuan(true)}>Pengajuan penjaminan</Button>
            <Button icon={<FilePlus2 />} onClick={() => setBaru(true)}>SEP baru</Button>
          </>
        )
      }
    >
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "daftar", label: "Diterbitkan dari SIMRS" },
          { value: "cari", label: "Cari SEP di BPJS" },
          { value: "pulang", label: "Riwayat update pulang" },
          { value: "persetujuan", label: "Persetujuan SEP" },
          { value: "fp", label: "Sidik jari / FRISTA" },
        ]}
      >
        <TabPanel value="daftar">
          <Card padded={false}>
            <div className="border-b border-border p-4">
              <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="No. SEP, No. kartu, nama / No. RM pasien" />
            </div>
            <DataTable<DokumenBpjs>
              rows={dok.data?.data}
              loading={dok.isLoading}
              rowKey={(r) => r.id}
              columns={[
                { key: "nomor", header: "No. SEP", className: "tabular font-semibold" },
                { key: "tanggal", header: "Tgl. SEP", cell: (r) => tanggalSingkat(r.tanggal) },
                { key: "pasien", header: "Pasien", cell: (r) => (r.pasien_nama ? <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_rm} · {r.no_kartu}</p></div> : r.no_kartu) },
                { key: "reg", header: "Kunjungan", cell: (r) => r.no_registrasi ?? "-", hideOnMobile: true },
                { key: "status", header: "Status", cell: (r) => <Badge tone={r.status === "DIHAPUS" ? "danger" : r.status === "DIUBAH" ? "warning" : "success"}>{r.status}</Badge> },
                { key: "dibuat", header: "Dibuat", cell: (r) => tanggalJam(r.created_at), hideOnMobile: true },
                {
                  key: "aksi",
                  header: "",
                  align: "right",
                  cell: (r) =>
                    r.status !== "DIHAPUS" && (
                      <div className="flex justify-end gap-1">
                        <Button size="icon-sm" variant="ghost" title="Cetak" onClick={() => window.open(`/cetak/sep/${r.id}`, "_blank")}><Printer /></Button>
                        {can("bpjs.sep", "rawat_inap.layani") && <Button size="icon-sm" variant="ghost" title="Update tanggal pulang" onClick={() => setPulang(r.nomor)}><CalendarCheck2 /></Button>}
                        {can("bpjs.sep") && <Button size="icon-sm" variant="danger-ghost" title="Hapus SEP" onClick={() => hapus(r)}><Trash2 /></Button>}
                      </div>
                    ),
                },
              ]}
            />
            <Pagination meta={dok.data?.meta} onPageChange={setPage} className="border-t border-border" />
          </Card>
        </TabPanel>
        <TabPanel value="cari">
          <LookupPanel title="Cari SEP" fields={[{ key: "no", label: "No. SEP", upper: true, span: true }]} build={(v) => (v.no ? { path: `/bpjs/sep/${encodeURIComponent(v.no.trim())}` } : null)} />
          <div className="mt-6">
            <LookupPanel title="SEP internal (rujukan antar poli)" fields={[{ key: "no", label: "No. SEP", upper: true, span: true }]} build={(v) => (v.no ? { path: `/bpjs/sep/${encodeURIComponent(v.no.trim())}/internal` } : null)} />
          </div>
          <div className="mt-6">
            <LookupPanel title="Data INA-CBG per SEP" fields={[{ key: "no", label: "No. SEP", upper: true, span: true }]} build={(v) => (v.no ? { path: `/bpjs/sep/${encodeURIComponent(v.no.trim())}/inacbg` } : null)} />
          </div>
        </TabPanel>
        <TabPanel value="pulang">
          <LookupPanel
            title="Daftar update tanggal pulang"
            fields={[{ key: "bulan", label: "Bulan", type: "select", options: BULAN, default: bulanIni }, { key: "tahun", label: "Tahun", type: "number", default: tahunIni }]}
            build={(v) => ({ path: "/bpjs/sep-tgl-pulang", query: { bulan: v.bulan, tahun: v.tahun } })}
          />
        </TabPanel>
        <TabPanel value="persetujuan">
          <LookupPanel
            title="Daftar pengajuan / persetujuan SEP"
            fields={[{ key: "bulan", label: "Bulan", type: "select", options: BULAN, default: bulanIni }, { key: "tahun", label: "Tahun", type: "number", default: tahunIni }]}
            build={(v) => ({ path: "/bpjs/sep-pengajuan", query: { bulan: v.bulan, tahun: v.tahun } })}
          />
        </TabPanel>
        <TabPanel value="fp">
          <LookupPanel title="Status validasi sidik jari / FRISTA per peserta" fields={[{ key: "noka", label: "No. kartu", digits: 13 }, { key: "tgl", label: "Tanggal", type: "date" }]} build={(v) => (/^\d{13}$/.test(v.noka) ? { path: "/bpjs/fingerprint", query: v } : null)} />
          <div className="mt-6">
            <LookupPanel title="Daftar peserta sudah validasi" fields={[{ key: "tgl", label: "Tanggal", type: "date" }]} build={(v) => ({ path: "/bpjs/fingerprint/list", query: v })} />
          </div>
        </TabPanel>
      </Tabs>

      <SepFormDialog open={baru} onOpenChange={setBaru} onCreated={() => qc.invalidateQueries({ queryKey: ["bpjs", "dokumen"] })} />

      <SimpleFormModal
        open={Boolean(pulang)}
        onOpenChange={(o) => !o && setPulang(null)}
        title={`Update tanggal pulang — ${pulang ?? ""}`}
        description="Wajib untuk SEP rawat inap sebelum klaim diajukan."
        fields={[
          { key: "statusPulang", label: "Status pulang", type: "select", options: opsi({ "1": "Atas persetujuan dokter", "3": "Atas permintaan sendiri", "4": "Meninggal", "5": "Lain-lain" }), default: "1", required: true },
          { key: "tglPulang", label: "Tanggal pulang", type: "date", required: true },
          { key: "noSuratMeninggal", label: "No. surat meninggal", hint: "Wajib bila meninggal" },
          { key: "tglMeninggal", label: "Tanggal meninggal", type: "date", default: "" },
          { key: "noLPManual", label: "No. LP manual (kecelakaan)" },
        ]}
        submit={async (v) => {
          await api.put(`/bpjs/sep/${encodeURIComponent(pulang ?? "")}/tgl-pulang`, v.statusPulang === "4" ? v : { ...v, noSuratMeninggal: "", tglMeninggal: "" });
          toast.success("Tanggal pulang SEP diperbarui");
        }}
      />

      <SimpleFormModal
        open={pengajuan}
        onOpenChange={setPengajuan}
        title="Pengajuan penjaminan SEP"
        description="Untuk SEP backdate atau peserta yang tidak dapat validasi sidik jari / FRISTA."
        fields={[
          { key: "noKartu", label: "No. kartu", required: true, digits: 13 },
          { key: "tglSep", label: "Tanggal SEP", type: "date", required: true },
          { key: "jnsPelayanan", label: "Jenis pelayanan", type: "select", options: JNS_PELAYANAN, default: "2" },
          { key: "jnsPengajuan", label: "Jenis pengajuan", type: "select", options: opsi({ "1": "Backdate", "2": "Finger print" }), default: "2" },
          { key: "keterangan", label: "Keterangan", type: "textarea", required: true, span: true },
          { key: "aksi", label: "Aksi", type: "select", options: opsi({ ajukan: "Ajukan penjaminan", approval: "Approval (pengajuan sudah disetujui BPJS)" }), default: "ajukan" },
        ]}
        submit={async ({ aksi, ...v }) => {
          await api.post(aksi === "approval" ? "/bpjs/sep-pengajuan/approval" : "/bpjs/sep-pengajuan", v);
          toast.success(aksi === "approval" ? "Approval penjaminan terkirim ke BPJS" : "Pengajuan terkirim ke BPJS");
        }}
      />
    </BpjsShell>
  );
}
