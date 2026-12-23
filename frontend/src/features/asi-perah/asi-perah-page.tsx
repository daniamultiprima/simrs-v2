"use client";

/**
 * ASI PERAH (N3-14) — pelacakan perah → simpan → beri, untuk perinatologi / NICU / rawat gabung.
 *   Kantong   : daftar kantong (tersimpan, perlu dimusnahkan, habis, dimusnahkan); detail → pindah kondisi
 *               simpan (kedaluwarsa dihitung ulang), cetak label, musnahkan
 *   Pemberian : pilih bayi → pindai gelang bayi + label ASI → server mencocokkan bayi–ibu, kedaluwarsa, volume
 *   Aturan    : batas simpan per kondisi (bawaan CDC 2024; dapat diperketat RS)
 * ASI donor tidak dilayani lewat modul ini (ASI milik ibu lain selalu ditolak).
 */
import { useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Milk, Plus, Printer, Search, Snowflake, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { ScanInput } from "@/features/transfusi/scan-input";
import {
  LABEL_BUANG, LABEL_KONDISI, LABEL_RUTE, STATUS_ASI, TRANSISI, useAsiAction, useAturanAsi, useBayiAsi, useDetailAsi, useKantongAsi,
  type AlasanBuang, type AturanAsi, type KantongAsi, type KondisiAsi, type RuteAsi,
} from "./api";

const cetakLabel = (id: number) => window.open(`/cetak/label-asi/${id}`, "_blank", "noopener");
const kedaluwarsaBadge = (a: Pick<KantongAsi, "status" | "kedaluwarsa_at" | "kedaluwarsa">) =>
  a.status === "TERSIMPAN" ? <Badge tone={Number(a.kedaluwarsa) ? "danger" : "neutral"}>{Number(a.kedaluwarsa) ? "KEDALUWARSA" : `ED ${tanggalJam(a.kedaluwarsa_at)}`}</Badge> : null;

// =============================================================================
// CATAT ASI PERAH (pasangan ibu–bayi + label)
// =============================================================================
function FormPasangan({ bayiId, saran, onSelesai }: { bayiId: number; saran: { id: number; no_rm: string; nama: string } | null; onSelesai: () => void }) {
  const action = useAsiAction();
  const [ibu, setIbu] = useState<number | null>(saran?.id ?? null);
  const [dasar, setDasar] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    if (!ibu) return setErr({ ibu_pasien_id: "Pilih ibu" });
    try {
      await action.mutateAsync({ path: "/kia/asi/pasangan", body: { bayi_pasien_id: bayiId, ibu_pasien_id: ibu, dasar_verifikasi: saran ? null : dasar } });
      toast.success("Pasangan ibu–bayi ditetapkan");
      onSelesai();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Card>
      <CardHeader title="Tetapkan ibu dari bayi ini" description={saran ? "Ibu diambil dari data kelahiran di RS." : "Bayi tidak lahir di RS ini — verifikasi hubungan ibu–bayi wajib dicatat."} />
      <FormGrid cols={2}>
        <Field label="Ibu" required error={err.ibu_pasien_id}>
          {saran ? (
            <Input value={`${saran.nama} (RM ${saran.no_rm})`} readOnly />
          ) : (
            <Combobox<number> endpoint="/pasien/options" minChars={2} value={ibu} onChange={(v) => setIbu(v)} placeholder="Cari nama / No. RM ibu" />
          )}
        </Field>
        {!saran && (
          <Field label="Dasar verifikasi" required error={err.dasar_verifikasi} hint="mis. Buku KIA / surat keterangan lahir no. …">
            <Input value={dasar} onChange={(e) => setDasar(e.target.value)} maxLength={255} />
          </Field>
        )}
      </FormGrid>
      <Button className="mt-3" loading={action.isPending} onClick={simpan}>
        Simpan pasangan
      </Button>
    </Card>
  );
}

type FormKantong = { waktu_perah: string; volume_ml: number | ""; kondisi: KondisiAsi; lokasi_simpan: string; suhu_c: number | ""; catatan: string };

function CatatAsi({ open, onOpenChange, onDibuat }: { open: boolean; onOpenChange: (o: boolean) => void; onDibuat: (id: number) => void }) {
  const [bayiId, setBayiId] = useState<number | null>(null);
  const bayi = useBayiAsi(bayiId);
  const action = useAsiAction();
  const kosong = (): FormKantong => ({ waktu_perah: toInputDateTime(), volume_ml: "", kondisi: "KULKAS", lokasi_simpan: "", suhu_c: "", catatan: "" });
  const [f, setF] = useState<FormKantong>(kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    if (!bayiId) return void toast.error("Pilih bayi");
    if (f.volume_ml === "" || !(f.volume_ml > 0)) return setErr({ volume_ml: "Isi volume (mL)" });
    try {
      const a = (await action.mutateAsync({ path: "/kia/asi/kantong", body: { ...f, bayi_pasien_id: bayiId, suhu_c: f.suhu_c === "" ? null : f.suhu_c, lokasi_simpan: f.lokasi_simpan || null, catatan: f.catatan || null } })) as KantongAsi;
      toast.success(`Label ${a.no_label} dibuat`);
      setF(kosong());
      setErr({});
      onOpenChange(false);
      onDibuat(a.id);
      cetakLabel(a.id);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const siap = Boolean(bayi.data?.pasangan && bayi.data.kunjungan_aktif);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Catat ASI Perah"
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<Printer />} loading={action.isPending} disabled={!siap}>
            Simpan & cetak label
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Bayi" required>
          <Combobox<number> endpoint="/pasien/options" minChars={2} value={bayiId} onChange={(v) => setBayiId(v)} placeholder="Cari nama / No. RM bayi" />
        </Field>
        {bayiId && bayi.isLoading && <Skeleton className="h-20" />}
        {bayi.error && <ErrorState message="Gagal memuat data bayi" error={bayi.error} onRetry={() => bayi.refetch()} />}
        {bayi.data && !bayi.data.kunjungan_aktif && <Alert tone="warning">Bayi tidak memiliki kunjungan aktif — ASI perah hanya dicatat untuk bayi yang sedang dirawat.</Alert>}
        {bayi.data && !bayi.data.pasangan && bayiId && <FormPasangan bayiId={bayiId} saran={bayi.data.saran_ibu} onSelesai={() => bayi.refetch()} />}
        {bayi.data?.pasangan && (
          <>
            <Alert tone="success" title={`Ibu: ${bayi.data.pasangan.ibu_nama} (RM ${bayi.data.pasangan.ibu_no_rm})`}>
              {bayi.data.pasangan.sumber === "DATA_KELAHIRAN" ? "Dari data kelahiran RS" : `Verifikasi manual: ${bayi.data.pasangan.dasar_verifikasi ?? "-"}`}
            </Alert>
            <FormGrid cols={2}>
              <Field label="Waktu perah" required error={err.waktu_perah}>
                <Input type="datetime-local" value={f.waktu_perah} onChange={(e) => setF({ ...f, waktu_perah: e.target.value })} />
              </Field>
              <Field label="Volume" required error={err.volume_ml}>
                <AngkaInput value={f.volume_ml} onChange={(v) => setF({ ...f, volume_ml: v })} trailing="mL" />
              </Field>
              <Field label="Disimpan di" required error={err.kondisi}>
                <Select value={f.kondisi} onChange={(e) => setF({ ...f, kondisi: e.target.value as KondisiAsi })} options={(["SUHU_RUANG", "KULKAS", "FREEZER"] as const).map((k) => ({ value: k, label: LABEL_KONDISI[k] }))} />
              </Field>
              <Field label="Lokasi simpan" error={err.lokasi_simpan}>
                <Input value={f.lokasi_simpan} onChange={(e) => setF({ ...f, lokasi_simpan: e.target.value })} placeholder="mis. Kulkas ASI Perinatologi rak 2" maxLength={100} />
              </Field>
              <Field label="Suhu terbaca" error={err.suhu_c}>
                <AngkaInput value={f.suhu_c} onChange={(v) => setF({ ...f, suhu_c: v })} trailing="°C" />
              </Field>
              <Field label="Catatan" error={err.catatan}>
                <Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={255} />
              </Field>
            </FormGrid>
          </>
        )}
      </div>
    </Modal>
  );
}

// =============================================================================
// DETAIL KANTONG
// =============================================================================
function DetailKantong({ id }: { id: number }) {
  const { can } = useAuth();
  const q = useDetailAsi(id);
  const action = useAsiAction();
  const [pindah, setPindah] = useState<{ kondisi: KondisiAsi | ""; lokasi: string; suhu: number | "" }>({ kondisi: "", lokasi: "", suhu: "" });
  const [buang, setBuang] = useState<{ alasan: AlasanBuang | ""; catatan: string } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error || !q.data) return <ErrorState message="Gagal memuat kantong ASI" error={q.error} onRetry={() => q.refetch()} />;
  const a = q.data;
  const tujuan = TRANSISI[a.kondisi].filter((k) => !(k === "FREEZER" && Number(a.pernah_beku)));
  const bolehUbah = can("asi.catat") && a.status === "TERSIMPAN";

  const simpanPindah = async () => {
    if (!pindah.kondisi) return setErr({ kondisi: "Pilih kondisi tujuan" });
    try {
      await action.mutateAsync({ path: `/kia/asi/kantong/${a.id}/simpan`, body: { kondisi: pindah.kondisi, lokasi_simpan: pindah.lokasi || null, suhu_c: pindah.suhu === "" ? null : pindah.suhu } });
      toast.success("Penyimpanan diperbarui — cetak ulang label bila kedaluwarsa berubah");
      setPindah({ kondisi: "", lokasi: "", suhu: "" });
      setErr({});
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const simpanBuang = async () => {
    if (!buang?.alasan) return setErr({ alasan: "Pilih alasan" });
    try {
      await action.mutateAsync({ path: `/kia/asi/kantong/${a.id}/buang`, body: { alasan: buang.alasan, catatan: buang.catatan || null } });
      toast.success("ASI dimusnahkan & tercatat");
      setBuang(null);
      setErr({});
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-lg font-bold">{a.no_label}</p>
          <div className="flex flex-wrap gap-1">
            <StatusBadge status={a.status} map={STATUS_ASI} />
            {kedaluwarsaBadge(a)}
          </div>
        </div>
        <div className="mt-3">
          <DescList
            cols={2}
            items={[
              { label: "Bayi", value: `${a.bayi_nama} (RM ${a.bayi_no_rm})` },
              { label: "Ibu", value: `${a.ibu_nama} (RM ${a.ibu_no_rm})` },
              { label: "Waktu perah", value: tanggalJam(a.waktu_perah) },
              { label: "Volume / sisa", value: `${a.volume_ml} mL / ${a.sisa_ml} mL` },
              { label: "Kondisi", value: `${LABEL_KONDISI[a.kondisi]}${a.suhu_c != null ? ` · ${a.suhu_c} °C` : ""}` },
              { label: "Lokasi", value: a.lokasi_simpan ?? "-" },
              { label: "Kedaluwarsa", value: tanggalJam(a.kedaluwarsa_at) },
              { label: "Ruang", value: a.unit_nama ?? "-" },
            ]}
          />
        </div>
        {a.buang_alasan && <Alert tone="info" className="mt-3">{`${a.buang_alasan}${a.buang_catatan ? ` — ${a.buang_catatan}` : ""}`}</Alert>}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" icon={<Printer />} onClick={() => cetakLabel(a.id)}>
            Cetak label
          </Button>
          {bolehUbah && (
            <Button variant="danger-ghost" icon={<Trash2 />} onClick={() => setBuang({ alasan: Number(a.kedaluwarsa) ? "KEDALUWARSA" : "", catatan: "" })}>
              Musnahkan
            </Button>
          )}
        </div>
      </Card>

      {bolehUbah && tujuan.length > 0 && !Number(a.kedaluwarsa) && (
        <Card>
          <CardHeader title="Pindah penyimpanan" icon={<Snowflake />} description="ASI yang sudah dicairkan tidak boleh dibekukan ulang." />
          <FormGrid cols={3}>
            <Field label="Kondisi tujuan" required error={err.kondisi}>
              <Select value={pindah.kondisi} onChange={(e) => setPindah({ ...pindah, kondisi: e.target.value as KondisiAsi })} placeholder="— Pilih —" options={tujuan.map((k) => ({ value: k, label: LABEL_KONDISI[k] }))} />
            </Field>
            <Field label="Lokasi baru" error={err.lokasi_simpan}>
              <Input value={pindah.lokasi} onChange={(e) => setPindah({ ...pindah, lokasi: e.target.value })} maxLength={100} />
            </Field>
            <Field label="Suhu terbaca" error={err.suhu_c}>
              <AngkaInput value={pindah.suhu} onChange={(v) => setPindah({ ...pindah, suhu: v })} trailing="°C" />
            </Field>
          </FormGrid>
          <Button className="mt-3" variant="secondary" loading={action.isPending} onClick={simpanPindah}>
            Simpan perpindahan
          </Button>
        </Card>
      )}

      <Card>
        <CardHeader title="Riwayat" />
        <ul className="space-y-1.5 text-sm">
          {a.riwayat.map((r) => (
            <li key={r.id} className="flex flex-wrap gap-2 border-b border-border pb-1.5">
              <Badge tone={r.aksi === "BERI" ? "info" : r.aksi === "BUANG" ? "danger" : "neutral"}>{r.aksi}</Badge>
              <span>{tanggalJam(r.waktu)}</span>
              {r.kondisi && <span>{LABEL_KONDISI[r.kondisi]}</span>}
              {r.volume_ml != null && <span>{r.volume_ml} mL</span>}
              {r.rute && <span>{LABEL_RUTE[r.rute]}</span>}
              {r.lokasi_simpan && <span className="text-muted">{r.lokasi_simpan}</span>}
              {r.catatan && <span className="text-muted">{r.catatan}</span>}
              <span className="text-muted">· {r.petugas_nama ?? "-"}</span>
            </li>
          ))}
        </ul>
        {a.pindai.some((p) => p.hasil === "GAGAL") && (
          <Alert tone="warning" className="mt-3" title="Pemindaian gagal tercatat">
            {a.pindai.filter((p) => p.hasil === "GAGAL").map((p) => `${tanggalJam(p.created_at)} — ${p.alasan ?? ""} (${p.petugas_nama ?? "-"})`).join(" · ")}
          </Alert>
        )}
      </Card>

      <Modal
        open={buang !== null}
        onOpenChange={(o) => !o && setBuang(null)}
        title={`Musnahkan ${a.no_label}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBuang(null)}>
              Batal
            </Button>
            <Button variant="danger" loading={action.isPending} onClick={simpanBuang}>
              Musnahkan
            </Button>
          </>
        }
      >
        {buang && (
          <FormGrid cols={1}>
            <Field label="Alasan" required error={err.alasan}>
              <Select value={buang.alasan} onChange={(e) => setBuang({ ...buang, alasan: e.target.value as AlasanBuang })} placeholder="— Pilih —" options={(Object.keys(LABEL_BUANG) as AlasanBuang[]).map((k) => ({ value: k, label: LABEL_BUANG[k] }))} />
            </Field>
            <Field label="Catatan" required={buang.alasan === "LAINNYA"} error={err.catatan}>
              <Input value={buang.catatan} onChange={(e) => setBuang({ ...buang, catatan: e.target.value })} maxLength={255} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

// =============================================================================
// PEMBERIAN
// =============================================================================
function TabPemberian() {
  const [bayiId, setBayiId] = useState<number | null>(null);
  const bayi = useBayiAsi(bayiId);
  const action = useAsiAction();
  const [f, setF] = useState<{ gelang: string; label: string; volume: number | ""; rute: RuteAsi; hangat: boolean }>({ gelang: "", label: "", volume: "", rute: "DOT", hangat: false });
  const [hasil, setHasil] = useState<{ ok: boolean; pesan: string } | null>(null);
  const refLabel = useRef<HTMLInputElement>(null);
  const tersimpan = bayi.data?.kantong.filter((k) => k.status === "TERSIMPAN") ?? [];

  const beri = async () => {
    if (!bayiId) return void toast.error("Pilih bayi");
    if (!f.gelang.trim() || !f.label.trim()) return void toast.error("Pindai gelang bayi dan label ASI");
    if (f.volume === "" || !(f.volume > 0)) return void toast.error("Isi volume pemberian (mL)");
    try {
      const a = (await action.mutateAsync({ path: "/kia/asi/beri", body: { bayi_pasien_id: bayiId, scan_gelang: f.gelang, scan_label: f.label, volume_ml: f.volume, rute: f.rute, dihangatkan: f.hangat } })) as KantongAsi;
      setHasil({ ok: true, pesan: `ASI ${a.no_label} diberikan ${f.volume} mL — sisa ${a.sisa_ml} mL (${STATUS_ASI[a.status].label})` });
      toast.success("Pemberian ASI tercatat");
      setF({ gelang: "", label: "", volume: "", rute: f.rute, hangat: false });
    } catch (e) {
      setHasil({ ok: false, pesan: e instanceof Error ? e.message : "Gagal" });
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <Field label="Bayi" required>
          <Combobox<number> endpoint="/pasien/options" minChars={2} value={bayiId} onChange={(v) => { setBayiId(v); setHasil(null); }} placeholder="Cari nama / No. RM bayi" />
        </Field>
        {bayi.data && (
          <div className="mt-3">
            {bayi.data.pasangan ? (
              <Alert tone="info" title={`Ibu: ${bayi.data.pasangan.ibu_nama} (RM ${bayi.data.pasangan.ibu_no_rm})`}>
                {tersimpan.length} kantong tersimpan · hanya ASI milik ibu ini yang dapat diberikan.
              </Alert>
            ) : (
              <Alert tone="warning">Pasangan ibu–bayi belum ditetapkan.</Alert>
            )}
          </div>
        )}
      </Card>

      {bayi.data?.pasangan && (
        <Card>
          <CardHeader title="Pindai sebelum memberi" icon={<Search />} />
          <FormGrid cols={2}>
            <Field label="Gelang bayi" required>
              <ScanInput value={f.gelang} onChange={(v) => setF({ ...f, gelang: v })} onEnter={() => refLabel.current?.focus()} placeholder="Pindai gelang bayi…" aria-label="Pindai gelang bayi" />
            </Field>
            <Field label="Label ASI" required>
              <ScanInput ref={refLabel} value={f.label} onChange={(v) => setF({ ...f, label: v })} placeholder="Pindai label ASI…" aria-label="Pindai label ASI" />
            </Field>
            <Field label="Volume diberikan" required>
              <AngkaInput value={f.volume} onChange={(v) => setF({ ...f, volume: v })} trailing="mL" />
            </Field>
            <Field label="Cara pemberian">
              <Select value={f.rute} onChange={(e) => setF({ ...f, rute: e.target.value as RuteAsi })} options={(Object.keys(LABEL_RUTE) as RuteAsi[]).map((k) => ({ value: k, label: LABEL_RUTE[k] }))} />
            </Field>
            <Field label="Dihangatkan" hint="Sisa ASI yang sudah dihangatkan otomatis dibuang">
              <Switch checked={f.hangat} onChange={(v) => setF({ ...f, hangat: v })} label={f.hangat ? "Ya" : "Tidak"} />
            </Field>
          </FormGrid>
          <Button className="mt-3" icon={<CheckCircle2 />} loading={action.isPending} onClick={beri}>
            Periksa & catat pemberian
          </Button>
          {hasil && (
            <Alert tone={hasil.ok ? "success" : "danger"} className="mt-3" title={hasil.ok ? "COCOK — tercatat" : "DITOLAK"}>
              {hasil.pesan}
            </Alert>
          )}
        </Card>
      )}

      {bayi.data && (
        <Card>
          <CardHeader title="Pemberian terakhir" />
          {bayi.data.pemberian.length ? (
            <ul className="space-y-1 text-sm">
              {bayi.data.pemberian.slice(0, 20).map((r) => (
                <li key={r.id} className="flex flex-wrap gap-2 border-b border-border pb-1">
                  <span>{tanggalJam(r.waktu)}</span>
                  <span className="font-mono">{r.no_label}</span>
                  <span>{r.volume_ml} mL</span>
                  {r.rute && <span>{LABEL_RUTE[r.rute]}</span>}
                  <span className="text-muted">{r.petugas_nama ?? "-"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Belum ada pemberian" />
          )}
        </Card>
      )}
    </div>
  );
}

// =============================================================================
// ATURAN
// =============================================================================
function TabAturan() {
  const q = useAturanAsi();
  if (q.error) return <ErrorState message="Gagal memuat aturan" error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton className="h-40" />;
  return <FormAturan awal={q.data} />;
}

function FormAturan({ awal }: { awal: AturanAsi[] }) {
  const action = useAsiAction();
  const [rows, setRows] = useState(() => awal.map((r) => ({ ...r, batas: r.batas_jam as number | "" })));
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    try {
      await action.mutateAsync({ method: "put", path: "/kia/asi/aturan", body: { items: rows.map((r) => ({ kondisi: r.kondisi, batas_jam: r.batas === "" ? null : r.batas, suhu_keterangan: r.suhu_keterangan, sumber: r.sumber })) } });
      setErr({});
      toast.success("Aturan batas simpan disimpan (berlaku untuk kantong baru & perpindahan berikutnya)");
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Card>
      <CardHeader title="Batas simpan ASI perah" description="Bawaan: CDC Breast Milk Storage and Preparation (2024). Unit NICU dapat memperketat untuk bayi prematur/sakit." />
      <div className="space-y-3">
        {rows.map((r, i) => (
          <FormGrid key={r.kondisi} cols={3}>
            <Field label={LABEL_KONDISI[r.kondisi]} required error={err[`items.${i}.batas_jam`]} hint={r.dihitung_dari === "PERAH" ? "Dihitung sejak diperah" : r.dihitung_dari === "CAIR" ? "Sejak selesai dicairkan" : "Sejak dipindah"}>
              <AngkaInput value={r.batas} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, batas: v } : x)))} trailing="jam" />
            </Field>
            <Field label="Suhu">
              <Input value={r.suhu_keterangan ?? ""} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, suhu_keterangan: e.target.value } : x)))} maxLength={60} />
            </Field>
            <Field label="Sumber">
              <Input value={r.sumber ?? ""} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, sumber: e.target.value } : x)))} maxLength={255} />
            </Field>
          </FormGrid>
        ))}
      </div>
      <Button className="mt-3" loading={action.isPending} onClick={simpan}>
        Simpan aturan
      </Button>
    </Card>
  );
}

// =============================================================================
// HALAMAN
// =============================================================================
export function AsiPerahPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "kantong", status: "TERSIMPAN", q: "", id: "" });
  const [catat, setCatat] = useState(false);
  const list = useKantongAsi({ status: s.status, q: s.q });
  const id = Number(s.id) || null;

  const cols: Column<KantongAsi>[] = [
    { key: "label", header: "Label", cell: (a) => <span className="font-mono">{a.no_label}</span> },
    { key: "bayi", header: "Bayi / ibu", cell: (a) => <div><p className="font-semibold">{a.bayi_nama}</p><p className="text-xs text-muted">RM {a.bayi_no_rm} · Ibu {a.ibu_nama}</p></div> },
    { key: "perah", header: "Perah", hideOnMobile: true, cell: (a) => tanggalJam(a.waktu_perah) },
    { key: "vol", header: "Sisa", align: "right", cell: (a) => `${a.sisa_ml}/${a.volume_ml} mL` },
    { key: "kondisi", header: "Simpan", hideOnMobile: true, cell: (a) => <div><p>{LABEL_KONDISI[a.kondisi]}</p><p className="text-xs text-muted">{a.lokasi_simpan ?? ""}</p></div> },
    { key: "status", header: "Status", cell: (a) => <div className="flex flex-wrap gap-1"><StatusBadge status={a.status} map={STATUS_ASI} />{kedaluwarsaBadge(a)}</div> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="ASI Perah"
        description="Label, penyimpanan, dan pemberian ASI perah dengan pencocokan bayi–ibu."
        actions={can("asi.catat") ? <Button icon={<Plus />} onClick={() => setCatat(true)}>Catat ASI perah</Button> : undefined}
      />
      <Tabs
        value={s.tab}
        onValueChange={(v) => setS({ tab: v })}
        items={[
          { value: "kantong", label: "Kantong ASI", icon: <Milk /> },
          { value: "beri", label: "Pemberian", hidden: !can("asi.catat") },
          { value: "aturan", label: "Aturan simpan", hidden: !can("asi.kelola") },
        ]}
      >
        <TabPanel value="kantong" className="space-y-4 pt-4">
          <Card>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label="Status" className="sm:w-60">
                <Select
                  value={s.status}
                  onChange={(e) => setS({ status: e.target.value })}
                  options={[
                    { value: "TERSIMPAN", label: "Tersimpan" },
                    { value: "PERLU_DIMUSNAHKAN", label: "Kedaluwarsa — perlu dimusnahkan" },
                    { value: "HABIS", label: "Habis" },
                    { value: "DIBUANG", label: "Dimusnahkan" },
                    { value: "", label: "Semua" },
                  ]}
                />
              </Field>
              <Field label="Cari" className="flex-1">
                <SearchInput value={s.q} onChange={(v) => setS({ q: v })} placeholder="No. label, nama bayi / ibu, No. RM" />
              </Field>
            </div>
          </Card>
          <Card padded={false}>
            <DataTable
              columns={cols}
              rows={list.data}
              rowKey={(a) => a.id}
              loading={list.isLoading}
              error={list.error ? "Gagal memuat kantong ASI" : null}
              onRetry={() => list.refetch()}
              onRowClick={(a) => setS({ id: String(a.id) })}
              rowClassName={(a) => (Number(a.kedaluwarsa) ? "bg-danger-soft" : undefined)}
              empty={<EmptyState title="Belum ada kantong ASI" />}
            />
          </Card>
        </TabPanel>
        <TabPanel value="beri" className="pt-4">
          {can("asi.catat") && <TabPemberian />}
        </TabPanel>
        <TabPanel value="aturan" className="pt-4">
          {can("asi.kelola") && <TabAturan />}
        </TabPanel>
      </Tabs>

      <CatatAsi open={catat} onOpenChange={setCatat} onDibuat={(newId) => setS({ tab: "kantong", status: "TERSIMPAN", id: String(newId) })} />
      <Drawer open={Boolean(id)} onOpenChange={(o) => !o && setS({ id: "" })} title="Kantong ASI perah" width="max-w-2xl">
        {id ? <DetailKantong id={id} /> : null}
      </Drawer>
    </div>
  );
}
