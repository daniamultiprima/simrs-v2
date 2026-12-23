"use client";

/**
 * KREDENSIAL & KEWENANGAN KLINIS
 *  - Peringatan STR/SIP kedaluwarsa & akan kedaluwarsa (≤ 90 hari)
 *  - Tenaga kesehatan aktif tanpa SIP berlaku
 *  - Surat penugasan & rincian kewenangan klinis → persetujuan komite/atasan
 */
import { useState } from "react";
import Link from "next/link";
import { Plus, ShieldAlert, Trash2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { DataTable } from "@/components/ui/data-table";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useSdmGet, useSdmMutation, type Kredensial } from "./api";
import { errorMessage } from "@/lib/api";
import { normalNoDokumen, validNoDokumen } from "@/lib/standar";
import { JENIS_KREDENSIAL, STATUS_PENGAJUAN, labelBerlaku } from "./labels";

export function KredensialForm({ open, onOpenChange, pegawaiId }: { open: boolean; onOpenChange: (o: boolean) => void; pegawaiId?: number }) {
  const m = useSdmMutation();
  const [v, setV] = useState<Record<string, string | number | null>>({ jenis: "SIP" });
  const set = (k: string, x: string | number | null) => setV((s) => ({ ...s, [k]: x }));
  const terbalik = Boolean(v.tanggal_terbit && v.berlaku_sampai && String(v.berlaku_sampai) < String(v.tanggal_terbit));
  // STR/SIP/SIK: nomor dokumen standar (sama dengan server zs.noDokumen & master nakes).
  const izinPraktik = ["STR", "SIP", "SIK"].includes(String(v.jenis));
  const nomorGalat = izinPraktik && String(v.nomor ?? "").trim() && !validNoDokumen(v.nomor) ? "Nomor 5–80 karakter (huruf, angka, spasi, . / - ( )) dan memuat angka" : undefined;
  const kurang = !(pegawaiId ?? v.pegawai_id) || !String(v.nomor ?? "").trim() || Boolean(nomorGalat) || (v.jenis === "SIP" && !v.berlaku_sampai) || terbalik;
  const simpan = () =>
    !m.isPending &&
    !kurang &&
    m.mutate(
      { method: "post", path: "/sdm/kredensial", body: { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === "" ? null : x])), ...(izinPraktik ? { nomor: normalNoDokumen(v.nomor) } : {}), pegawai_id: pegawaiId ?? v.pegawai_id }, pesan: "Kredensial disimpan" },
      { onSuccess: () => { setV({ jenis: "SIP" }); onOpenChange(false); } },
    );
  return (
    <Modal onSubmit={simpan} open={open} onOpenChange={onOpenChange} title="Tambah kredensial" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={kurang}>Simpan</Button></>}>
      <FormGrid cols={2}>
        {!pegawaiId && <Field label="Pegawai" required className="sm:col-span-2"><Combobox endpoint="/sdm/pegawai/options" value={(v.pegawai_id as number) ?? null} onChange={(x) => set("pegawai_id", x)} /></Field>}
        <Field label="Jenis" required><Select value={String(v.jenis)} onChange={(e) => set("jenis", e.target.value)} options={Object.entries(JENIS_KREDENSIAL).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Nomor" required error={nomorGalat} hint={v.jenis === "STR" ? "STR seumur hidup (UU 17/2023)" : undefined}><Input value={String(v.nomor ?? "")} maxLength={80} invalid={Boolean(nomorGalat)} onChange={(e) => set("nomor", e.target.value)} /></Field>
        <Field label="Penerbit"><Input value={String(v.instansi ?? "")} onChange={(e) => set("instansi", e.target.value)} placeholder={v.jenis === "STR" ? "Konsil / KKI" : "Dinas Kesehatan / PTSP"} /></Field>
        {v.jenis === "SIP" && <Field label="Tempat praktik"><Input value={String(v.tempat_praktik ?? "")} onChange={(e) => set("tempat_praktik", e.target.value)} /></Field>}
        <Field label="Tanggal terbit"><Input type="date" value={String(v.tanggal_terbit ?? "")} max={toInputDate()} onChange={(e) => set("tanggal_terbit", e.target.value)} /></Field>
        <Field label="Berlaku sampai" required={v.jenis === "SIP"} error={terbalik ? "Masa berlaku sebelum tanggal terbit" : undefined} hint={v.jenis === "STR" ? "Kosongkan — STR berlaku seumur hidup" : v.jenis === "SIP" ? "Wajib (5 tahun)" : undefined}>
          <Input type="date" value={String(v.berlaku_sampai ?? "")} onChange={(e) => set("berlaku_sampai", e.target.value)} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

type Kewenangan = {
  id: number;
  pegawai_id: number;
  pegawai_nama: string;
  nip: string;
  no_surat: string | null;
  tanggal_mulai: string;
  berlaku_sampai: string;
  rincian: { kewenangan: string; kategori: string }[];
  status: string;
  diajukan_nama: string | null;
  disetujui_nama: string | null;
};

function KewenanganForm({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const m = useSdmMutation();
  const [peg, setPeg] = useState<number | null>(null);
  const [v, setV] = useState({ no_surat: "", tanggal_mulai: toInputDate(), berlaku_sampai: "", rincian: "" });
  const rincian = v.rincian
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ kewenangan: l.replace(/^\[S\]\s*/i, ""), kategori: /^\[S\]/i.test(l) ? "SUPERVISI" : "MANDIRI" }));
  return (
    <Modal
      onSubmit={() => m.mutate({ method: "post", path: "/sdm/kredensial/kewenangan", body: { pegawai_id: peg, ...v, no_surat: v.no_surat || null, rincian }, pesan: "Pengajuan dibuat" }, { onSuccess: () => { setPeg(null); setV({ no_surat: "", tanggal_mulai: toInputDate(), berlaku_sampai: "", rincian: "" }); onOpenChange(false); } })}
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Ajukan surat penugasan klinis"
      description="Rincian kewenangan klinis diajukan komite medik/keperawatan, lalu disetujui direktur/atasan."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!peg || !rincian.length || !v.berlaku_sampai}>Ajukan</Button></>}
    >
      <FormGrid cols={2}>
        <Field label="Tenaga medis / kesehatan" required className="sm:col-span-2"><Combobox endpoint="/sdm/pegawai/options" value={peg} onChange={(x) => setPeg(x as number | null)} /></Field>
        <Field label="No. surat penugasan"><Input value={v.no_surat} onChange={(e) => setV((s) => ({ ...s, no_surat: e.target.value }))} /></Field>
        <Field label="Berlaku mulai" required><Input type="date" value={v.tanggal_mulai} onChange={(e) => setV((s) => ({ ...s, tanggal_mulai: e.target.value }))} /></Field>
        <Field label="Berlaku sampai" required><Input type="date" value={v.berlaku_sampai} onChange={(e) => setV((s) => ({ ...s, berlaku_sampai: e.target.value }))} /></Field>
        <Field label="Rincian kewenangan klinis" required hint="Satu kewenangan per baris. Awali dengan [S] bila di bawah supervisi." className="sm:col-span-2">
          <Textarea rows={6} value={v.rincian} onChange={(e) => setV((s) => ({ ...s, rincian: e.target.value }))} placeholder={"Pemasangan infus perifer\nPemasangan kateter urin\n[S] Pemasangan NGT"} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

export function KredensialPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const m = useSdmMutation();
  const [tab, setTab] = useState("peringatan");
  const [kredOpen, setKredOpen] = useState(false);
  const [kewOpen, setKewOpen] = useState(false);
  const peringatan = useSdmGet<{ kedaluwarsa: Kredensial[]; akan_kedaluwarsa: Kredensial[]; tanpa_sip: { id: number; pegawai_nama: string; nip: string; unit_nama: string | null; profesi: string }[] }>("/sdm/kredensial/peringatan", { hari: 90 });
  const semua = useSdmGet<Kredensial[]>(tab === "semua" ? "/sdm/kredensial" : null);
  const kew = useSdmGet<Kewenangan[]>(tab === "kewenangan" ? "/sdm/kredensial/kewenangan" : null);

  const kolomKred = [
    { key: "pegawai", header: "Pegawai", cell: (k: Kredensial) => <Link className="font-semibold hover:underline" href={`/sdm/pegawai/${k.pegawai_id}`}>{k.pegawai_nama}</Link> },
    { key: "unit", header: "Unit", cell: (k: Kredensial) => k.unit_nama ?? "-", hideOnMobile: true },
    { key: "jenis", header: "Jenis", cell: (k: Kredensial) => JENIS_KREDENSIAL[k.jenis] ?? k.jenis },
    { key: "nomor", header: "Nomor", className: "tabular" },
    { key: "berlaku", header: "Berlaku s.d.", cell: (k: Kredensial) => (k.berlaku_sampai ? tanggalSingkat(k.berlaku_sampai) : "Seumur hidup") },
    { key: "status", header: "Status", cell: (k: Kredensial) => { const b = labelBerlaku(k.sisa_hari, k.berlaku_sampai); return <Badge tone={b.tone}>{b.label}</Badge>; } },
    {
      key: "aksi",
      header: "",
      cell: (k: Kredensial) =>
        can("sdm.kelola") && (
          <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" disabled={m.isPending} onClick={async () => { if (await confirm({ title: "Hapus kredensial?", tone: "danger" })) m.mutate({ method: "delete", path: `/sdm/kredensial/${k.id}`, pesan: "Dihapus" }); }}>
            <Trash2 />
          </Button>
        ),
    },
  ];

  const p = peringatan.data;
  return (
    <>
      <PageHeader
        title="Kredensial & Kewenangan Klinis"
        description="Pantau masa berlaku STR/SIP dan kelola surat penugasan klinis (syarat akreditasi & UU 17/2023)."
        actions={can("sdm.kelola") && (<><Button variant="outline" icon={<Plus />} onClick={() => setKredOpen(true)}>Kredensial</Button><Button icon={<Plus />} onClick={() => setKewOpen(true)}>Penugasan klinis</Button></>)}
      />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "peringatan", label: "Perlu tindakan", badge: p ? <Badge tone={p.kedaluwarsa.length ? "danger" : "warning"}>{p.kedaluwarsa.length + p.akan_kedaluwarsa.length + p.tanpa_sip.length}</Badge> : null },
          { value: "semua", label: "Semua kredensial" },
          { value: "kewenangan", label: "Kewenangan klinis" },
        ]}
      >
        <TabPanel value="peringatan">
          {!p ? <Spinner /> : (
            <div className="space-y-6">
              <Card padded={false}>
                <div className="border-b border-border p-4"><CardHeader className="mb-0" title="Kedaluwarsa & akan kedaluwarsa (≤ 90 hari)" icon={<ShieldAlert />} /></div>
                <DataTable rows={[...p.kedaluwarsa, ...p.akan_kedaluwarsa]} rowKey={(k) => k.id} columns={kolomKred} empty={<EmptyState title="Semua kredensial masih berlaku" />} />
              </Card>
              <Card padded={false}>
                <div className="border-b border-border p-4"><CardHeader className="mb-0" title="Tenaga kesehatan tanpa SIP/SIK berlaku" description="Tidak boleh memberikan pelayanan mandiri sampai SIP diperbarui." /></div>
                <DataTable
                  rows={p.tanpa_sip}
                  rowKey={(r) => r.id}
                  empty={<EmptyState title="Tidak ada" />}
                  columns={[
                    { key: "nama", header: "Pegawai", cell: (r) => <Link className="font-semibold hover:underline" href={`/sdm/pegawai/${r.id}`}>{r.pegawai_nama}</Link> },
                    { key: "nip", header: "NIP", className: "tabular" },
                    { key: "profesi", header: "Profesi", cell: (r) => r.profesi.replaceAll("_", " ") },
                    { key: "unit", header: "Unit", cell: (r) => r.unit_nama ?? "-" },
                  ]}
                />
              </Card>
            </div>
          )}
        </TabPanel>
        <TabPanel value="semua">
          <Card padded={false}><DataTable rows={semua.data} loading={semua.isLoading} error={semua.error ? errorMessage(semua.error) : null} rowKey={(k) => k.id} columns={kolomKred} /></Card>
        </TabPanel>
        <TabPanel value="kewenangan">
          <Card padded={false}>
            <DataTable
              rows={kew.data}
              loading={kew.isLoading}
              error={kew.error ? errorMessage(kew.error) : null}
              rowKey={(k) => k.id}
              empty={<EmptyState title="Belum ada surat penugasan klinis" />}
              columns={[
                { key: "pegawai", header: "Tenaga medis/kesehatan", cell: (k) => <div><p className="font-semibold">{k.pegawai_nama}</p><p className="text-xs text-muted">{k.no_surat ?? "tanpa nomor"}</p></div> },
                { key: "berlaku", header: "Berlaku", cell: (k) => `${tanggalSingkat(k.tanggal_mulai)} – ${tanggalSingkat(k.berlaku_sampai)}` },
                { key: "rincian", header: "Rincian", cell: (k) => <ul className="list-disc pl-4 text-xs">{k.rincian.slice(0, 4).map((r, i) => <li key={i}>{r.kewenangan}{r.kategori === "SUPERVISI" ? " (supervisi)" : ""}</li>)}{k.rincian.length > 4 && <li>+{k.rincian.length - 4} lainnya</li>}</ul> },
                { key: "status", header: "Status", cell: (k) => <StatusBadge status={k.status} map={STATUS_PENGAJUAN} /> },
                {
                  key: "aksi",
                  header: "",
                  cell: (k) =>
                    k.status === "DIAJUKAN" && can("sdm.setujui") && (
                      <div className="flex gap-1">
                        <Button size="xs" variant="success" loading={m.isPending} onClick={() => !m.isPending && m.mutate({ method: "post", path: `/sdm/kredensial/kewenangan/${k.id}/setujui`, pesan: "Disetujui" })}>Setujui</Button>
                        <Button size="xs" variant="danger-ghost" disabled={m.isPending} onClick={async () => { const r = await confirm({ title: "Tolak pengajuan?", tone: "danger", reason: true }); if (r && r !== true) m.mutate({ method: "post", path: `/sdm/kredensial/kewenangan/${k.id}/tolak`, body: { catatan: r.reason }, pesan: "Ditolak" }); }}>Tolak</Button>
                      </div>
                    ),
                },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>
      <KredensialForm open={kredOpen} onOpenChange={setKredOpen} />
      <KewenanganForm open={kewOpen} onOpenChange={setKewOpen} />
    </>
  );
}
