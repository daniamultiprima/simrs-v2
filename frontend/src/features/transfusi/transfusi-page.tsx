"use client";

/**
 * TRANSFUSI DI SAMPING PASIEN (closed-loop, N3-14)
 *   Ruangan : pindai gelang pasien / pilih dari daftar kantong yang sudah diserahkan BDRS
 *   Detail  : (1) TTV pra → (2) pindai gelang + label kantong → server mencocokkan pasien, golongan,
 *             kantong, kedaluwarsa, crossmatch, batas waktu → (3) petugas kedua memasukkan username &
 *             password (double-check) → transfusi dimulai. Lalu observasi terjadwal, reaksi, selesai.
 *   Aturan  : wajib verifikasi, batas waktu sejak diserahkan, masa berlaku crossmatch, interval observasi.
 */
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, CircleX, Droplet, Play, RefreshCw, Search, ShieldCheck, Square, UserCheck } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useUnitOptions } from "@/features/cssd/shared";
import { LABEL_FASE, golRh, type FaseObs } from "@/features/bank-darah/api";
import { ScanInput, type MetodePindai } from "./scan-input";
import {
  GEJALA_REAKSI, JENIS_REAKSI, STATUS_BEDSIDE, useAturanBedside, useBedsideAction, useDetailBedside, useWorklist,
  type AturanBedside, type BarisTransfusi, type DetailBedside, type HasilPeriksa, type Pemeriksaan,
} from "./api";

const pemeriksaanDariGalat = (e: unknown): Pemeriksaan[] | null => {
  const p = e instanceof ApiError ? (e.fields as unknown as { pemeriksaan?: Pemeriksaan[] } | undefined)?.pemeriksaan : undefined;
  return Array.isArray(p) ? p : null;
};

/** Daftar butir pemeriksaan berwarna (hijau = cocok, merah = blokir). */
function DaftarPeriksa({ items }: { items: Pemeriksaan[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((c) => (
        <li key={c.kode} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${c.ok ? "border-success/30 bg-success-soft" : "border-danger/30 bg-danger-soft"}`}>
          {c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-danger" />}
          <span className="min-w-0">
            <b className={c.ok ? "text-success" : "text-danger"}>{c.label}</b>
            <span className="block text-fg">{c.pesan}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// =============================================================================
// FORM OBSERVASI (endpoint bank darah)
// =============================================================================
type Obs = { sistolik: number | ""; diastolik: number | ""; nadi: number | ""; respirasi: number | ""; suhu: number | ""; catatan: string };
const OBS_KOSONG: Obs = { sistolik: "", diastolik: "", nadi: "", respirasi: "", suhu: "", catatan: "" };

function FormObservasi({ tid, fasePilihan, onTersimpan }: { tid: number; fasePilihan: FaseObs[]; onTersimpan?: () => void }) {
  const [faseDipilih, setFase] = useState<FaseObs>(fasePilihan[0]);
  const fase = fasePilihan.includes(faseDipilih) ? faseDipilih : fasePilihan[0];
  const [o, setO] = useState<Obs>(OBS_KOSONG);
  const [err, setErr] = useState<Record<string, string>>({});
  const action = useBedsideAction();
  const n = (v: number | "") => (v === "" ? null : v);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (o.sistolik === "" && o.nadi === "" && o.suhu === "") e.sistolik = "Isi minimal tekanan darah, nadi, atau suhu";
    if (o.sistolik !== "" && o.diastolik !== "" && o.diastolik >= o.sistolik) e.diastolik = "Diastolik harus lebih kecil dari sistolik";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await action.mutateAsync({ path: `/bank-darah/transfusi/${tid}/observasi`, body: { fase, sistolik: n(o.sistolik), diastolik: n(o.diastolik), nadi: n(o.nadi), respirasi: n(o.respirasi), suhu: n(o.suhu), catatan: o.catatan || null } });
      toast.success(`TTV ${LABEL_FASE[fase].toLowerCase()} tersimpan`);
      setO(OBS_KOSONG);
      onTersimpan?.();
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    }
  };
  return (
    <div className="space-y-3">
      <FormGrid cols={3}>
        {fasePilihan.length > 1 && (
          <Field label="Fase" required>
            <Select value={fase} onChange={(e) => setFase(e.target.value as FaseObs)} options={fasePilihan.map((f) => ({ value: f, label: LABEL_FASE[f] }))} />
          </Field>
        )}
        <Field label="Sistolik" error={err.sistolik}>
          <AngkaInput value={o.sistolik} onChange={(v) => setO({ ...o, sistolik: v })} trailing="mmHg" />
        </Field>
        <Field label="Diastolik" error={err.diastolik}>
          <AngkaInput value={o.diastolik} onChange={(v) => setO({ ...o, diastolik: v })} trailing="mmHg" />
        </Field>
        <Field label="Nadi" error={err.nadi}>
          <AngkaInput value={o.nadi} onChange={(v) => setO({ ...o, nadi: v })} trailing="/menit" />
        </Field>
        <Field label="Respirasi" error={err.respirasi}>
          <AngkaInput value={o.respirasi} onChange={(v) => setO({ ...o, respirasi: v })} trailing="/menit" />
        </Field>
        <Field label="Suhu" error={err.suhu}>
          <AngkaInput value={o.suhu} onChange={(v) => setO({ ...o, suhu: v })} trailing="°C" />
        </Field>
      </FormGrid>
      <Field label="Catatan" error={err.catatan}>
        <Input value={o.catatan} onChange={(e) => setO({ ...o, catatan: e.target.value })} maxLength={255} />
      </Field>
      <Button variant="outline" loading={action.isPending} onClick={simpan}>
        Simpan TTV
      </Button>
    </div>
  );
}

// =============================================================================
// VERIFIKASI & MULAI
// =============================================================================
function VerifikasiMulai({ d }: { d: DetailBedside }) {
  const { can } = useAuth();
  const action = useBedsideAction();
  const [gelang, setGelang] = useState({ v: "", m: "PINDAI" as MetodePindai });
  const [kantong, setKantong] = useState({ v: "", m: "PINDAI" as MetodePindai });
  const [p2, setP2] = useState({ username: "", password: "" });
  const [hasil, setHasil] = useState<HasilPeriksa | null>(null);
  const refKantong = useRef<HTMLInputElement>(null);
  const refUser = useRef<HTMLInputElement>(null);
  const ttvPra = d.observasi.some((o) => o.fase === "PRA");
  const metode: MetodePindai = gelang.m === "KETIK" || kantong.m === "KETIK" ? "KETIK" : "PINDAI";

  const cek = async () => {
    if (!gelang.v.trim() || !kantong.v.trim()) return void toast.error("Pindai gelang pasien dan label kantong");
    try {
      const h = (await action.mutateAsync({ path: `/bank-darah/samping-pasien/transfusi/${d.id}/cek`, body: { scan_gelang: gelang.v, scan_kantong: kantong.v, metode } })) as HasilPeriksa;
      setHasil(h);
      if (h.lolos) {
        toast.success("Pasien & kantong cocok — lanjutkan verifikasi petugas kedua");
        refUser.current?.focus();
      } else toast.error("TIDAK COCOK — transfusi tidak boleh dimulai");
    } catch (e) {
      toastGagal(e);
    }
  };
  const mulai = async () => {
    if (!p2.username.trim() || !p2.password) return void toast.error("Petugas kedua wajib mengisi username & password");
    try {
      const h = (await action.mutateAsync({
        path: `/bank-darah/samping-pasien/transfusi/${d.id}/mulai`,
        body: { scan_gelang: gelang.v, scan_kantong: kantong.v, metode, petugas2_username: p2.username, petugas2_password: p2.password },
      })) as HasilPeriksa;
      setHasil(h);
      setP2({ username: "", password: "" });
      toast.success("Verifikasi lolos — transfusi dimulai");
    } catch (e) {
      setP2((x) => ({ ...x, password: "" }));
      const p = pemeriksaanDariGalat(e);
      if (p) setHasil({ lolos: false, pemeriksaan: p, peringatan: [] });
      toastGagal(e);
    }
  };

  if (!can("transfusi.verifikasi")) return <Alert tone="info">Verifikasi & mulai transfusi hanya untuk petugas berizin verifikasi transfusi.</Alert>;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Langkah 1 — Tanda vital pra-transfusi" icon={ttvPra ? <CheckCircle2 className="text-success" /> : <AlertTriangle className="text-warning" />} description={ttvPra ? "Sudah dicatat" : "Wajib sebelum transfusi dimulai"} />
        {!ttvPra && (can("darah.minta") ? <FormObservasi tid={d.id} fasePilihan={["PRA"]} /> : <Alert tone="warning">Akun Anda tidak dapat mencatat TTV transfusi (izin bank darah ruangan).</Alert>)}
      </Card>

      <Card>
        <CardHeader title="Langkah 2 — Pindai gelang pasien & label kantong" icon={<Search />} description="Gunakan pemindai barcode/QR; ketik manual hanya bila pemindai tidak tersedia (tercatat)." />
        <FormGrid cols={2}>
          <Field label="Gelang pasien" required hint={`Pasien: ${d.pasien.nama} · No. RM ${d.pasien.no_rm}`}>
            <ScanInput value={gelang.v} onChange={(v, m) => setGelang({ v, m })} onEnter={() => refKantong.current?.focus()} placeholder="Pindai gelang…" autoFocus aria-label="Pindai gelang pasien" />
          </Field>
          <Field label="Label kantong darah" required hint={`Kantong yang diserahkan: ${d.kantong.no_kantong}`}>
            <ScanInput ref={refKantong} value={kantong.v} onChange={(v, m) => setKantong({ v, m })} onEnter={cek} placeholder="Pindai label kantong…" aria-label="Pindai label kantong" />
          </Field>
        </FormGrid>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={<Search />} loading={action.isPending} onClick={cek}>
            Periksa kecocokan
          </Button>
          {metode === "KETIK" && (gelang.v || kantong.v) && <Badge tone="warning">Diketik manual — tercatat</Badge>}
        </div>
        {hasil && (
          <div className="mt-3 space-y-2">
            <Alert tone={hasil.lolos ? "success" : "danger"} title={hasil.lolos ? "SEMUA COCOK" : "TIDAK COCOK — JANGAN MULAI TRANSFUSI"}>
              {hasil.lolos ? "Lanjutkan verifikasi petugas kedua." : "Hentikan, periksa ulang identitas pasien & kantong, hubungi BDRS bila perlu."}
            </Alert>
            <DaftarPeriksa items={hasil.pemeriksaan} />
            {hasil.peringatan.map((w) => (
              <Alert key={w} tone="warning">
                {w}
              </Alert>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Langkah 3 — Verifikasi petugas kedua (double-check)" icon={<UserCheck />} description="Petugas kedua (bukan Anda) memeriksa ulang di samping pasien lalu memasukkan akunnya sendiri. Password tidak disimpan." />
        <FormGrid cols={2}>
          <Field label="Username petugas kedua" required>
            <Input ref={refUser} value={p2.username} onChange={(e) => setP2({ ...p2, username: e.target.value })} autoComplete="off" maxLength={60} />
          </Field>
          <Field label="Password petugas kedua" required>
            <Input type="password" value={p2.password} onChange={(e) => setP2({ ...p2, password: e.target.value })} autoComplete="new-password" maxLength={200} onKeyDown={(e) => e.key === "Enter" && mulai()} />
          </Field>
        </FormGrid>
        <div className="mt-3">
          <Button icon={<Play />} loading={action.isPending} disabled={!ttvPra || !gelang.v || !kantong.v} onClick={mulai}>
            Verifikasi & mulai transfusi
          </Button>
          {!ttvPra && <p className="mt-1 text-xs text-muted">Catat TTV pra-transfusi terlebih dahulu.</p>}
        </div>
      </Card>
    </div>
  );
}

// =============================================================================
// REAKSI & SELESAI
// =============================================================================
function DialogReaksi({ d, open, onOpenChange }: { d: DetailBedside; open: boolean; onOpenChange: (o: boolean) => void }) {
  const action = useBedsideAction();
  const [jenis, setJenis] = useState("");
  const [gejala, setGejala] = useState<string[]>([]);
  const [lain, setLain] = useState("");
  const [tindakan, setTindakan] = useState("");
  const [hentikan, setHentikan] = useState(true);
  const [volume, setVolume] = useState<number | "">("");
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    const teksGejala = [...gejala, lain.trim()].filter(Boolean).join("; ");
    const e: Record<string, string> = {};
    if (!jenis) e.jenis = "Pilih jenis reaksi";
    if (!teksGejala) e.gejala = "Pilih atau tulis gejala";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await action.mutateAsync({ path: `/bank-darah/transfusi/${d.id}/reaksi`, body: { jenis, gejala: teksGejala.slice(0, 500), tindakan: tindakan || null, hentikan: d.status === "BERLANGSUNG" && hentikan, volume_masuk_ml: volume === "" ? null : volume } });
      toast.success("Reaksi transfusi dicatat & dilaporkan ke BDRS");
      onOpenChange(false);
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`Reaksi Transfusi — ${d.kantong.no_kantong}`}
      description="Hentikan transfusi, pertahankan akses IV dengan NaCl 0,9%, periksa ulang identitas pasien & label kantong, kirim kantong + sampel darah ke BDRS, hubungi DPJP."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button variant="danger" loading={action.isPending} onClick={simpan}>
            Catat reaksi
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Jenis reaksi" required error={err.jenis}>
          <Select value={jenis} onChange={(e) => setJenis(e.target.value)} placeholder="— Pilih —" options={JENIS_REAKSI.map((j) => ({ value: j, label: j }))} />
        </Field>
        <Field label="Gejala" required error={err.gejala}>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {GEJALA_REAKSI.map((g) => (
              <Checkbox key={g} label={g} checked={gejala.includes(g)} onChange={(e) => setGejala(e.target.checked ? [...gejala, g] : gejala.filter((x) => x !== g))} />
            ))}
          </div>
          <Input className="mt-2" value={lain} onChange={(e) => setLain(e.target.value)} placeholder="Gejala lain / keterangan" maxLength={200} />
        </Field>
        <Field label="Tindakan" error={err.tindakan}>
          <Textarea value={tindakan} onChange={(e) => setTindakan(e.target.value)} maxLength={500} rows={2} />
        </Field>
        {d.status === "BERLANGSUNG" && (
          <FormGrid cols={2}>
            <Field label="Hentikan transfusi">
              <Switch checked={hentikan} onChange={setHentikan} label={hentikan ? "Ya, hentikan" : "Tidak"} />
            </Field>
            <Field label="Volume sudah masuk" error={err.volume_masuk_ml}>
              <AngkaInput value={volume} onChange={setVolume} trailing="mL" />
            </Field>
          </FormGrid>
        )}
      </div>
    </Modal>
  );
}

function AksiBerlangsung({ d }: { d: DetailBedside }) {
  const action = useBedsideAction();
  const [volume, setVolume] = useState<number | "">("");
  const [reaksi, setReaksi] = useState(false);
  const adaPasca = d.observasi.some((o) => o.fase === "PASCA");
  const selesai = async () => {
    try {
      await action.mutateAsync({ path: `/bank-darah/transfusi/${d.id}/selesai`, body: { volume_masuk_ml: volume === "" ? null : volume } });
      toast.success("Transfusi selesai");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card>
      <CardHeader title="Pemantauan" icon={<Droplet />} description="Catat TTV sesuai jadwal. Bila muncul tanda reaksi, hentikan & catat reaksi." />
      <FormObservasi tid={d.id} fasePilihan={d.status === "BERLANGSUNG" ? ["15_MENIT", "SELAMA", "PASCA"] : ["PASCA"]} />
      <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-3">
        {d.status === "BERLANGSUNG" && (
          <>
            <Field label="Volume masuk" className="w-40">
              <AngkaInput value={volume} onChange={setVolume} trailing="mL" />
            </Field>
            <Button icon={<Square />} variant="success" loading={action.isPending} disabled={!adaPasca} onClick={selesai}>
              Selesai transfusi
            </Button>
          </>
        )}
        <Button variant="danger-ghost" icon={<AlertTriangle />} onClick={() => setReaksi(true)}>
          Catat reaksi
        </Button>
      </div>
      {d.status === "BERLANGSUNG" && !adaPasca && <p className="mt-1 text-xs text-muted">Catat TTV pasca-transfusi sebelum menandai selesai.</p>}
      {reaksi && <DialogReaksi d={d} open={reaksi} onOpenChange={setReaksi} />}
    </Card>
  );
}

// =============================================================================
// DETAIL
// =============================================================================
const TONE_JADWAL = { SELESAI: "success", BELUM: "neutral", TERLAMBAT: "danger" } as const;

function DetailTransfusi({ id }: { id: number }) {
  const { can } = useAuth();
  const q = useDetailBedside(id);
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error || !q.data) return <ErrorState message="Gagal memuat transfusi" error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-lg font-bold">{d.pasien.nama}</p>
            <p className="text-sm text-muted">
              No. RM {d.pasien.no_rm} · {jenisKelamin(d.pasien.jenis_kelamin)} · {umur(d.pasien.tanggal_lahir)} · {d.kunjungan.no_registrasi}
            </p>
          </div>
          <StatusBadge status={d.status} map={STATUS_BEDSIDE} />
        </div>
        <div className="mt-3">
          <DescList
            cols={3}
            items={[
              { label: "Kantong", value: <span className="font-mono">{d.kantong.no_kantong}</span> },
              { label: "Komponen", value: `${d.komponen_kode} — ${d.komponen_nama}` },
              { label: "Golongan pasien (BDRS)", value: golRh(d.pasien.golongan_bdrs, d.pasien.rhesus_bdrs) },
              { label: "Golongan kantong", value: golRh(d.kantong.golongan, d.kantong.rhesus) },
              { label: "Kedaluwarsa", value: tanggal(d.kantong.tgl_kedaluwarsa) },
              { label: "Diserahkan BDRS", value: `${tanggalJam(d.diserahkan_at)} · ${d.penerima}` },
              { label: "Mulai", value: d.mulai_at ? tanggalJam(d.mulai_at) : "-" },
              { label: "Pelaksana / pemeriksa kedua", value: d.pelaksana_nama ? `${d.pelaksana_nama} / ${d.pemeriksa2_nama ?? "-"}` : "-" },
              { label: "Selesai", value: d.selesai_at ? `${tanggalJam(d.selesai_at)}${d.volume_masuk_ml != null ? ` · ${d.volume_masuk_ml} mL` : ""}` : "-" },
            ]}
          />
        </div>
        {d.melewati_durasi && d.status === "BERLANGSUNG" && (
          <Alert tone="danger" className="mt-3" title={`Melewati ${d.aturan.maks_durasi_jam} jam`}>
            Transfusi satu kantong harus selesai dalam {d.aturan.maks_durasi_jam} jam sejak dimulai — hentikan & laporkan ke BDRS/DPJP.
          </Alert>
        )}
        {d.reaksi && (
          <Alert tone="danger" className="mt-3" title={`Reaksi transfusi: ${d.reaksi_jenis ?? ""}`}>
            {d.reaksi_gejala}
            {d.reaksi_tindakan ? ` — Tindakan: ${d.reaksi_tindakan}` : ""}
          </Alert>
        )}
      </Card>

      {d.status === "DISERAHKAN" && (
        <>
          <Card>
            <CardHeader title="Prasyarat dari BDRS" icon={<ShieldCheck />} description="Diperiksa ulang oleh server saat mulai." />
            <DaftarPeriksa items={d.prasyarat} />
            {d.peringatan.map((w) => (
              <Alert key={w} tone="warning" className="mt-2">
                {w}
              </Alert>
            ))}
          </Card>
          <VerifikasiMulai d={d} />
        </>
      )}

      {["BERLANGSUNG", "SELESAI", "DIHENTIKAN"].includes(d.status) && can("darah.minta") && <AksiBerlangsung d={d} />}

      <Card>
        <CardHeader title="Jadwal & catatan observasi" />
        <div className="mb-3 flex flex-wrap gap-2">
          {d.jadwal.map((j, i) => (
            <Badge key={`${j.fase}-${i}`} tone={TONE_JADWAL[j.status]}>
              {j.label}
              {j.jatuh_tempo ? ` · ${tanggalJam(j.jatuh_tempo)}` : ""} · {j.status === "SELESAI" ? "sudah" : j.status === "TERLAMBAT" ? "terlambat" : "belum"}
            </Badge>
          ))}
        </div>
        {d.observasi.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="py-1.5">Waktu</th>
                  <th>Fase</th>
                  <th>TD</th>
                  <th>Nadi</th>
                  <th>RR</th>
                  <th>Suhu</th>
                  <th>Catatan</th>
                </tr>
              </thead>
              <tbody>
                {d.observasi.map((o) => (
                  <tr key={o.id} className="border-t border-border align-top">
                    <td className="py-1.5">{tanggalJam(o.waktu)}</td>
                    <td>{LABEL_FASE[o.fase]}</td>
                    <td>{o.sistolik != null ? `${o.sistolik}/${o.diastolik ?? "-"}` : "-"}</td>
                    <td>{o.nadi ?? "-"}</td>
                    <td>{o.respirasi ?? "-"}</td>
                    <td>{o.suhu ?? "-"}</td>
                    <td>
                      {o.catatan}
                      {o.tanda_reaksi.map((t) => (
                        <Badge key={t} tone="danger" className="ml-1">
                          {t}
                        </Badge>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="Belum ada observasi" />
        )}
      </Card>

      <Card>
        <CardHeader title="Log verifikasi samping pasien" description="Setiap pemindaian (lolos maupun gagal) tercatat." />
        {d.verifikasi.length ? (
          <ul className="space-y-2 text-sm">
            {d.verifikasi.map((v) => (
              <li key={v.id} className="rounded-lg border border-border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={v.hasil === "LOLOS" ? "success" : "danger"}>{v.hasil}</Badge>
                  <Badge>{v.tahap === "MULAI" ? "Mulai" : "Pindai uji"}</Badge>
                  {v.metode === "KETIK" && <Badge tone="warning">Diketik</Badge>}
                  <span className="text-muted">{tanggalJam(v.created_at)} · {v.petugas1_nama}{v.petugas2_nama ? ` + ${v.petugas2_nama}` : v.petugas2_username ? ` (petugas kedua dicoba: ${v.petugas2_username})` : ""}</span>
                </div>
                {v.alasan && <p className="mt-1 text-danger">{v.alasan}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Belum ada pemindaian" />
        )}
      </Card>
    </div>
  );
}

// =============================================================================
// ATURAN
// =============================================================================
function TabAturan() {
  const q = useAturanBedside();
  if (q.error) return <ErrorState message="Gagal memuat aturan" error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton className="h-40" />;
  return <FormAturan awal={q.data} />;
}

function FormAturan({ awal }: { awal: AturanBedside }) {
  const action = useBedsideAction();
  const [f, setF] = useState<{ wajib: boolean; mulai: number | ""; xm: number | ""; durasi: number | ""; interval: number | "" }>(() => ({
    wajib: Boolean(awal.wajib_verifikasi), mulai: awal.batas_mulai_menit ?? "", xm: awal.batas_crossmatch_jam ?? "", durasi: awal.maks_durasi_jam, interval: awal.interval_obs_menit,
  }));
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    try {
      await action.mutateAsync({ method: "put", path: "/bank-darah/samping-pasien/aturan", body: { wajib_verifikasi: f.wajib, batas_mulai_menit: f.mulai === "" ? null : f.mulai, batas_crossmatch_jam: f.xm === "" ? null : f.xm, maks_durasi_jam: f.durasi === "" ? null : f.durasi, interval_obs_menit: f.interval === "" ? null : f.interval } });
      setErr({});
      toast.success("Aturan disimpan");
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Card>
      <CardHeader title="Aturan verifikasi transfusi" description="Nilai bawaan: mulai ≤ 30 menit sejak dikeluarkan BDRS, selesai ≤ 4 jam (WHO 2001; BSH 2017), crossmatch berlaku 72 jam (BSH 2012). Sesuaikan dengan kebijakan BDRS/komite medik." />
      <FormGrid cols={2}>
        <Field label="Wajib verifikasi samping pasien" hint="Bila aktif, transfusi tidak dapat dimulai dari menu Bank Darah tanpa pindai & petugas kedua.">
          <Switch checked={f.wajib} onChange={(v) => setF({ ...f, wajib: v })} label={f.wajib ? "Wajib" : "Tidak wajib"} />
        </Field>
        <Field label="Batas mulai sejak diserahkan" hint="Kosongkan untuk tidak memeriksa" error={err.batas_mulai_menit}>
          <AngkaInput value={f.mulai} onChange={(v) => setF({ ...f, mulai: v })} trailing="menit" />
        </Field>
        <Field label="Masa berlaku crossmatch" hint="Kosongkan untuk tidak memeriksa" error={err.batas_crossmatch_jam}>
          <AngkaInput value={f.xm} onChange={(v) => setF({ ...f, xm: v })} trailing="jam" />
        </Field>
        <Field label="Durasi maksimum per kantong" required error={err.maks_durasi_jam}>
          <AngkaInput value={f.durasi} onChange={(v) => setF({ ...f, durasi: v })} trailing="jam" />
        </Field>
        <Field label="Interval observasi selama transfusi" required error={err.interval_obs_menit}>
          <AngkaInput value={f.interval} onChange={(v) => setF({ ...f, interval: v })} trailing="menit" />
        </Field>
      </FormGrid>
      <Button className="mt-3" loading={action.isPending} onClick={simpan}>
        Simpan aturan
      </Button>
    </Card>
  );
}

// =============================================================================
// HALAMAN
// =============================================================================
export function TransfusiPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "ruangan", unit: "", id: "" });
  const units = useUnitOptions();
  const wl = useWorklist(s.unit);
  const [scan, setScan] = useState("");
  const [hasilCari, setHasilCari] = useState<BarisTransfusi[] | null>(null);
  const [mencari, setMencari] = useState(false);
  const id = Number(s.id) || null;

  const cari = async () => {
    const v = scan.trim();
    if (!v) return;
    setMencari(true);
    try {
      const rows = await api.get<BarisTransfusi[]>("/bank-darah/samping-pasien/cari", { scan: v });
      setHasilCari(rows);
      if (rows.length === 1) setS({ id: String(rows[0].id) });
      else if (!rows.length) toast.info("Tidak ada kantong yang diserahkan untuk pasien ini");
    } catch (e) {
      setHasilCari(null);
      toastGagal(e);
    } finally {
      setMencari(false);
      setScan("");
    }
  };

  const cols: Column<BarisTransfusi>[] = [
    { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.unit_nama}</p></div> },
    { key: "kantong", header: "Kantong", cell: (r) => <div><p className="font-mono">{r.no_kantong}</p><p className="text-xs text-muted">{r.komponen_kode} · {golRh(r.golongan, r.rhesus)}</p></div> },
    { key: "serah", header: "Diserahkan", hideOnMobile: true, cell: (r) => tanggalJam(r.diserahkan_at) },
    { key: "obs", header: "Observasi", hideOnMobile: true, cell: (r) => (r.obs_terakhir ? `${r.jumlah_obs}× · terakhir ${tanggalJam(r.obs_terakhir)}` : "-") },
    { key: "status", header: "Status", cell: (r) => <div className="flex flex-wrap gap-1"><StatusBadge status={r.status} map={STATUS_BEDSIDE} />{r.reaksi ? <Badge tone="danger">Reaksi</Badge> : null}</div> },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Transfusi di Samping Pasien" description="Pindai gelang pasien + label kantong, verifikasi dua petugas, pantau reaksi (Permenkes 91/2015)." />
      <Tabs
        value={s.tab}
        onValueChange={(v) => setS({ tab: v })}
        items={[
          { value: "ruangan", label: "Ruangan" },
          { value: "aturan", label: "Aturan", hidden: !can("transfusi.kelola") },
        ]}
      >
        <TabPanel value="ruangan" className="space-y-4 pt-4">
          <Card>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              {can("transfusi.verifikasi") && (
                <Field label="Pindai gelang pasien" className="flex-1">
                  <ScanInput value={scan} onChange={(v) => setScan(v)} onEnter={cari} placeholder="Pindai gelang untuk membuka kantong pasien…" autoFocus aria-label="Pindai gelang pasien" />
                </Field>
              )}
              {can("transfusi.verifikasi") && (
                <Button icon={<Search />} loading={mencari} onClick={cari}>
                  Cari
                </Button>
              )}
              <Field label="Ruang peminta" className="sm:w-64">
                <Select value={s.unit} onChange={(e) => setS({ unit: e.target.value })} placeholder="Semua ruangan" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
              </Field>
              <Button variant="ghost" icon={<RefreshCw />} onClick={() => { setHasilCari(null); wl.refetch(); }}>
                Muat ulang
              </Button>
            </div>
          </Card>
          {hasilCari && (
            <Alert tone="info" title={`Hasil pindai gelang: ${hasilCari.length} kantong`}>
              <button type="button" className="underline" onClick={() => setHasilCari(null)}>
                Tampilkan semua ruangan
              </button>
            </Alert>
          )}
          <Card padded={false}>
            <DataTable
              columns={cols}
              rows={hasilCari ?? wl.data}
              rowKey={(r) => r.id}
              loading={wl.isLoading && !hasilCari}
              error={wl.error && !hasilCari ? "Gagal memuat daftar transfusi" : null}
              onRetry={() => wl.refetch()}
              onRowClick={(r) => setS({ id: String(r.id) })}
              empty={<EmptyState title="Tidak ada kantong darah di ruangan" description="Kantong yang sudah diserahkan BDRS akan tampil di sini." />}
            />
          </Card>
        </TabPanel>
        <TabPanel value="aturan" className="pt-4">
          {can("transfusi.kelola") && <TabAturan />}
        </TabPanel>
      </Tabs>

      <Drawer open={Boolean(id)} onOpenChange={(o) => !o && setS({ id: "" })} title="Transfusi di samping pasien" width="max-w-3xl">
        {id ? <DetailTransfusi id={id} /> : null}
      </Drawer>
    </div>
  );
}
