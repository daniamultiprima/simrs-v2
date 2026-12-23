"use client";

/**
 * CSSD — STERILISASI: uji Bowie-Dick harian, daftar load per periode, detail load
 * (penyelesaian siklus + indikator kimia, hasil indikator biologis → recall otomatis bila gagal).
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FlaskConical, Printer, RefreshCw, ShieldAlert } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { HASIL_TONE, LABEL_METODE, STATUS_LOAD, STATUS_PAKET, bukaCetak, useCssdAction, useLoad, useLoadList, type Load, type Ringkasan } from "./api";
import { MasaBadge } from "./shared";

/** Status uji Bowie-Dick hari ini per mesin + tombol catat. */
export function BowieDickStrip({ mesin, boleh }: { mesin: Ringkasan["mesin"]; boleh: boolean }) {
  const action = useCssdAction();
  const [dlg, setDlg] = useState<{ id: number; kode: string } | null>(null);
  const [hasil, setHasil] = useState<"LULUS" | "GAGAL">("LULUS");
  const [catatan, setCatatan] = useState("");
  if (!mesin.length) return null;
  const simpan = async () => {
    try {
      await action.mutateAsync({ path: "/cssd/bowie-dick", body: { mesin_id: dlg!.id, hasil, catatan: catatan || null } });
      toast.success(`Uji Bowie-Dick ${dlg!.kode}: ${hasil}`);
      setDlg(null);
      setCatatan("");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card>
      <CardHeader title="Mesin & uji Bowie-Dick hari ini" description="Sterilisator uap pra-vakum tidak dapat memulai load sebelum uji Bowie-Dick hari ini LULUS." />
      <div className="flex flex-wrap gap-3">
        {mesin.map((m) => (
          <div key={m.id} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2">
            <div>
              <p className="text-sm font-semibold">
                {m.kode} <span className="font-normal text-muted">· {LABEL_METODE[m.metode]}</span>
              </p>
              <p className="text-xs text-muted">Mesin {m.status.toLowerCase()}</p>
            </div>
            {m.wajib_bowie_dick ? (
              m.bowie_dick ? (
                <Badge tone={HASIL_TONE[m.bowie_dick]}>BD {m.bowie_dick}</Badge>
              ) : (
                <Badge tone="warning">BD belum</Badge>
              )
            ) : (
              <Badge>Tanpa BD</Badge>
            )}
            {boleh && m.wajib_bowie_dick && (
              <Button size="sm" variant="outline" onClick={() => { setHasil("LULUS"); setDlg({ id: m.id, kode: m.kode }); }}>
                Catat
              </Button>
            )}
          </div>
        ))}
      </div>
      <Modal
        open={dlg !== null}
        onOpenChange={(o) => !o && setDlg(null)}
        size="sm"
        title={`Uji Bowie-Dick ${dlg?.kode ?? ""}`}
        description="Hasil hari ini. Uji ulang setelah perbaikan akan menimpa hasil sebelumnya."
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDlg(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Hasil">
            <Select value={hasil} onChange={(e) => setHasil(e.target.value as "LULUS" | "GAGAL")} options={[{ value: "LULUS", label: "Lulus (perubahan warna merata)" }, { value: "GAGAL", label: "Gagal" }]} />
          </Field>
          <Field label="Catatan">
            <Input value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={255} />
          </Field>
        </div>
      </Modal>
    </Card>
  );
}

/** Parameter siklus dari AngkaInput (format Indonesia "121,5"): number, "" kosong, NaN tidak valid. */
type Num = number | "";
const angkaSalah = (v: Num) => typeof v === "number" && !(v >= 0);
type FormSelesai = { suhu_c: Num; tekanan_kpa: Num; durasi_menit: Num; ik_eksternal: string; ik_internal: string; indikator_biologis: string; catatan: string };
const SELESAI_KOSONG: FormSelesai = { suhu_c: "", tekanan_kpa: "", durasi_menit: "", ik_eksternal: "", ik_internal: "", indikator_biologis: "", catatan: "" };
const OPSI_HASIL = [{ value: "LULUS", label: "Lulus" }, { value: "GAGAL", label: "Gagal" }];
const menit = (detik: number) => Math.floor(Math.max(0, detik) / 60);

/**
 * Waktu siklus berjalan (detik) menurut jam SERVER: `berjalan_detik` saat data diambil + waktu sejak itu.
 * Diperbarui tiap 15 detik selama load PROSES. Server tetap memeriksa ulang saat load diselesaikan.
 */
function useBerjalanDetik(l: Load | undefined, diambilPada: number) {
  const [kini, setKini] = useState(() => Date.now());
  const proses = l?.status === "PROSES";
  useEffect(() => {
    if (!proses) return;
    const t = setInterval(() => setKini(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [proses]);
  if (!proses || l?.berjalan_detik == null) return null;
  return Number(l.berjalan_detik) + Math.max(0, (kini - diambilPada) / 1000);
}

function LoadDrawer({ id, onClose, boleh, kelola }: { id: number | null; onClose: () => void; boleh: boolean; kelola: boolean }) {
  const { data: l, dataUpdatedAt } = useLoad(id);
  const action = useCssdAction();
  const confirm = useConfirm();
  const [f, setF] = useState<FormSelesai>(SELESAI_KOSONG);
  const [err, setErr] = useState<Record<string, string>>({});
  const [alasan, setAlasan] = useState("");
  const [prevId, setPrevId] = useState(id);
  if (prevId !== id) {
    setPrevId(id);
    setF(SELESAI_KOSONG);
    setErr({});
  }
  const ubah = <K extends keyof FormSelesai>(k: K, v: FormSelesai[K]) => {
    setF({ ...f, [k]: v });
    if (err[k]) setErr({ ...err, [k]: "" });
  };

  // Durasi minimum siklus: load hanya bisa DIRILIS setelah waktu paparan yang dicatat tercapai
  // (jam server; server memeriksa ulang). Hasil GAGAL (siklus dihentikan) boleh dicatat kapan saja.
  const berjalan = useBerjalanDetik(l, dataUpdatedAt);
  const akanRilis = f.ik_eksternal === "LULUS" && f.ik_internal === "LULUS" && f.indikator_biologis !== "GAGAL";
  const durasi = typeof f.durasi_menit === "number" && f.durasi_menit > 0 ? f.durasi_menit : null;
  const sisaDetik = akanRilis && durasi && berjalan != null ? durasi * 60 - berjalan : 0;
  const tahan = sisaDetik > 0;

  const selesai = async () => {
    // Semua kolom diperiksa sekaligus → pesan di bawah tiap kolom.
    const salah: Record<string, string> = {};
    if (angkaSalah(f.suhu_c)) salah.suhu_c = "Suhu harus angka ≥ 0, mis. 121,5";
    if (angkaSalah(f.tekanan_kpa)) salah.tekanan_kpa = "Tekanan harus angka ≥ 0, mis. 210";
    if (angkaSalah(f.durasi_menit)) salah.durasi_menit = "Waktu paparan harus angka menit, mis. 18";
    else if (f.durasi_menit === 0) salah.durasi_menit = "Waktu paparan minimal 1 menit";
    if (!f.ik_eksternal) salah.ik_eksternal = "Pilih hasil indikator kimia eksternal";
    if (!f.ik_internal) salah.ik_internal = "Pilih hasil indikator kimia internal";
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    const kosongNull = (v: Num) => (v === "" ? null : v);
    const body = { ...f, suhu_c: kosongNull(f.suhu_c), tekanan_kpa: kosongNull(f.tekanan_kpa), durasi_menit: kosongNull(f.durasi_menit) };
    try {
      const r = (await action.mutateAsync({ path: `/cssd/load/${id}/selesai`, body })) as Load;
      if (r.status === "DIRILIS") toast.success("Load dirilis — paket steril masuk gudang");
      else toast.error("Load GAGAL — paket dikembalikan untuk sterilisasi ulang", { duration: 8000 });
      setF(SELESAI_KOSONG);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const ib = async (hasil: "LULUS" | "GAGAL" | "TIDAK_DIUJI") => {
    if (hasil === "GAGAL" && !(await confirm({ title: "Indikator biologis GAGAL?", description: "Seluruh paket load ini (di gudang maupun yang sudah di unit) akan otomatis ditarik (recall).", tone: "danger", confirmText: "Ya, recall" }))) return;
    try {
      const r = (await action.mutateAsync({ path: `/cssd/load/${id}/indikator-biologis`, body: { hasil } })) as { recall: { no_recall: string; jumlah: number } | null };
      if (r.recall) toast.error(`Recall ${r.recall.no_recall}: ${r.recall.jumlah} paket harus ditarik`, { duration: 10000 });
      else toast.success("Hasil indikator biologis tersimpan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const recall = async () => {
    if (alasan.trim().length < 3) return toast.error("Isi alasan recall");
    try {
      await action.mutateAsync({ path: `/cssd/load/${id}/recall`, body: { alasan } });
      toast.success("Recall dibuat");
      setAlasan("");
    } catch (e) {
      toastGagal(e);
    }
  };

  const kolom: Column<NonNullable<Load["paket"]>[number]>[] = [
    { key: "no", header: "No. paket", cell: (r) => <span className="font-mono text-[13px]">{r.no_paket}</span> },
    { key: "set", header: "Set", cell: (r) => r.set_nama },
    { key: "exp", header: "Kedaluwarsa", cell: (r) => <MasaBadge p={r} /> },
    { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PAKET} /> },
  ];

  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-3xl" title={l ? `Load ${l.no_load}` : "Load"} description={l ? `${l.mesin_kode} — ${l.mesin_nama} · siklus ke-${l.siklus_ke}` : undefined}>
      {!l ? (
        <p className="text-sm text-muted">Memuat…</p>
      ) : (
        <div className="space-y-5">
          {l.recall && (
            <Alert tone="danger" title={`Recall ${l.recall.no_recall} (${l.recall.status})`}>
              Tangani penarikan paket di tab Recall.
            </Alert>
          )}
          <DescList
            items={[
              { label: "Status", value: <StatusBadge status={l.status} map={STATUS_LOAD} /> },
              { label: "Metode", value: LABEL_METODE[l.metode] },
              { label: "Mulai / selesai", value: `${tanggalJam(l.mulai_at)} – ${l.selesai_at ? tanggalJam(l.selesai_at) : "…"}` },
              { label: "Parameter", value: [l.suhu_c != null && `${angka(l.suhu_c, 1)} °C`, l.tekanan_kpa != null && `${angka(l.tekanan_kpa, 1)} kPa`, l.durasi_menit != null && `${l.durasi_menit} menit`].filter(Boolean).join(" · ") || "-" },
              { label: "Indikator kimia (eks / int)", value: l.ik_eksternal ? `${l.ik_eksternal} / ${l.ik_internal}` : "-" },
              { label: "Indikator biologis", value: l.indikator_biologis ? <Badge tone={HASIL_TONE[l.indikator_biologis]}>{l.indikator_biologis}</Badge> : l.status === "PROSES" ? "-" : <Badge tone="warning">Menunggu inkubasi</Badge> },
              { label: "Operator", value: l.operator_nama ?? "-" },
              { label: "Catatan", value: l.catatan ?? "-" },
            ]}
          />

          {boleh && l.status === "PROSES" && (
            <Card>
              <CardHeader
                title="Selesaikan siklus"
                description={`Load dirilis bila indikator kimia eksternal & internal lulus dan waktu paparan yang dicatat sudah tercapai. Indikator biologis boleh diisi nanti setelah inkubasi.${berjalan != null ? ` Siklus sudah berjalan ${menit(berjalan)} menit.` : ""}`}
              />
              <FormGrid cols={3}>
                <Field label="Suhu (°C)" error={err.suhu_c}>
                  <AngkaInput value={f.suhu_c} onChange={(v) => ubah("suhu_c", v)} invalid={angkaSalah(f.suhu_c) || undefined} placeholder="134" trailing="°C" />
                </Field>
                <Field label="Tekanan (kPa)" error={err.tekanan_kpa}>
                  <AngkaInput value={f.tekanan_kpa} onChange={(v) => ubah("tekanan_kpa", v)} invalid={angkaSalah(f.tekanan_kpa) || undefined} placeholder="210" trailing="kPa" />
                </Field>
                <Field label="Waktu paparan (menit)" error={err.durasi_menit} hint={berjalan != null ? `Siklus berjalan ${menit(berjalan)} menit` : undefined}>
                  <AngkaInput bulat value={f.durasi_menit} onChange={(v) => ubah("durasi_menit", v)} invalid={angkaSalah(f.durasi_menit) || undefined} placeholder="18" trailing="menit" />
                </Field>
                <Field label="Indikator kimia eksternal" required error={err.ik_eksternal}>
                  <Select value={f.ik_eksternal} onChange={(e) => ubah("ik_eksternal", e.target.value)} placeholder="— Pilih —" options={OPSI_HASIL} />
                </Field>
                <Field label="Indikator kimia internal" required error={err.ik_internal}>
                  <Select value={f.ik_internal} onChange={(e) => ubah("ik_internal", e.target.value)} placeholder="— Pilih —" options={OPSI_HASIL} />
                </Field>
                <Field label="Indikator biologis" error={err.indikator_biologis}>
                  <Select value={f.indikator_biologis} onChange={(e) => ubah("indikator_biologis", e.target.value)} placeholder="Menunggu inkubasi" options={[...OPSI_HASIL, { value: "TIDAK_DIUJI", label: "Tidak diuji pada load ini" }]} />
                </Field>
              </FormGrid>
              <Field label="Catatan" className="mt-3" error={err.catatan}>
                <Input value={f.catatan} onChange={(e) => ubah("catatan", e.target.value)} maxLength={500} />
              </Field>
              {tahan && berjalan != null && durasi && (
                <Alert tone="warning" className="mt-3" title={`Belum bisa dirilis — sisa ±${Math.ceil(sisaDetik / 60)} menit`}>
                  Siklus baru berjalan {menit(berjalan)} dari {durasi} menit waktu paparan. Tunggu siklus selesai; bila siklus dihentikan/gagal, pilih indikator <b>Gagal</b> agar paket disterilkan ulang.
                </Alert>
              )}
              <div className="mt-4 flex justify-end">
                <Button loading={action.isPending} disabled={tahan} onClick={selesai}>
                  {tahan ? `Tunggu ±${Math.ceil(sisaDetik / 60)} menit` : "Selesaikan load"}
                </Button>
              </div>
            </Card>
          )}

          {boleh && l.status !== "PROSES" && !l.indikator_biologis && (
            <Card>
              <CardHeader title="Hasil indikator biologis" description="Bila GAGAL setelah load dirilis, seluruh paket load otomatis ditarik (recall)." />
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => ib("LULUS")} loading={action.isPending}>
                  Lulus
                </Button>
                <Button variant="danger" onClick={() => ib("GAGAL")} loading={action.isPending}>
                  Gagal
                </Button>
                <Button variant="ghost" onClick={() => ib("TIDAK_DIUJI")}>
                  Tidak diuji
                </Button>
              </div>
            </Card>
          )}

          <Card padded={false}>
            <div className="flex items-center justify-between border-b border-border p-4">
              <p className="font-semibold">{l.paket?.length ?? 0} paket</p>
              <Button size="sm" variant="outline" icon={<Printer />} disabled={!l.paket?.length} onClick={() => bukaCetak(`/cetak/cssd-label?ids=${l.paket!.map((p) => p.id).join(",")}`)}>
                Cetak label
              </Button>
            </div>
            <DataTable columns={kolom} rows={l.paket} rowKey={(r) => r.id} empty={<EmptyState title={l.status === "GAGAL" ? "Paket dikembalikan untuk sterilisasi ulang" : "Tidak ada paket"} />} />
          </Card>

          {kelola && l.status === "DIRILIS" && (
            <Card>
              <CardHeader title="Recall manual" description="Mis. ditemukan kerusakan mesin/parameter setelah load dirilis." />
              <div className="flex gap-2">
                <Input value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="Alasan recall" maxLength={255} />
                <Button variant="danger" icon={<ShieldAlert />} loading={action.isPending} onClick={recall}>
                  Recall
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}
    </Drawer>
  );
}

export function SterilisasiTab({ boleh, kelola }: { boleh: boolean; kelola: boolean }) {
  const [dari, setDari] = useState(() => toInputDate(new Date(Date.now() - 6 * 86_400_000)));
  const [sampai, setSampai] = useState(toInputDate());
  const { data, isLoading, error, refetch, isFetching } = useLoadList({ dari, sampai });
  const [detail, setDetail] = useState<number | null>(null);
  const columns: Column<Load>[] = [
    { key: "no", header: "No. load", cell: (r) => <span className="font-mono text-[13px] font-semibold">{r.no_load}</span> },
    { key: "tgl", header: "Tanggal", cell: (r) => `${tanggal(r.tanggal)} · siklus ${r.siklus_ke}` },
    { key: "mesin", header: "Mesin", cell: (r) => `${r.mesin_kode} (${r.metode})`, hideOnMobile: true },
    { key: "n", header: "Paket", align: "right", cell: (r) => r.jumlah_paket ?? 0 },
    { key: "ik", header: "Kimia", cell: (r) => (r.ik_eksternal ? <Badge tone={r.ik_eksternal === "LULUS" && r.ik_internal === "LULUS" ? "success" : "danger"}>{r.ik_eksternal === "LULUS" && r.ik_internal === "LULUS" ? "Lulus" : "Gagal"}</Badge> : "-") },
    { key: "ib", header: "Biologis", cell: (r) => (r.indikator_biologis ? <Badge tone={HASIL_TONE[r.indikator_biologis]}>{r.indikator_biologis}</Badge> : r.status === "DIRILIS" ? <Badge tone="warning">Menunggu</Badge> : "-") },
    { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_LOAD} /> },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" className="w-44">
            <Input type="date" value={dari} max={sampai} onChange={(e) => setDari(e.target.value)} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={sampai} min={dari} onChange={(e) => setSampai(e.target.value)} />
          </Field>
          <Button variant="ghost" size="icon" aria-label="Muat ulang" onClick={() => refetch()} loading={isFetching}>
            <RefreshCw />
          </Button>
          <p className="ml-auto max-w-md text-xs text-muted">Load baru dimulai dari tab Proses → tahap “Siap disterilkan” → pilih paket → “Masukkan ke load”.</p>
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={columns} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={(r) => setDetail(r.id)} empty={<EmptyState icon={<FlaskConical />} title="Belum ada load pada periode ini" />} />
      </Card>
      <LoadDrawer id={detail} onClose={() => setDetail(null)} boleh={boleh} kelola={kelola} />
    </div>
  );
}
