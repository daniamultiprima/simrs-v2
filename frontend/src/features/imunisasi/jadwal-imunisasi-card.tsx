"use client";

/**
 * KARTU JADWAL IMUNISASI ANAK — dipasang di layar Imunisasi (tab Jadwal Pasien), detail pasien & RME.
 *   <JadwalImunisasiCard pasienId={123} />            (writable bawaan = izin imunisasi.catat)
 *
 * Menampilkan jadwal rutin KMK HK.01.07/MENKES/1098/2024 per usia dengan warna status, ringkasan
 * Imunisasi Dasar Lengkap (IDL, < 12 bulan) & Baduta Lengkap (< 24 bulan), saran imunisasi KEJAR,
 * dosis yang TIDAK SAH (terlalu dini / interval terlalu pendek), riwayat imunisasi luar RS (buku KIA),
 * KIPI, cetak kartu imunisasi & kirim pengingat. Rekomendasi IDAI hanya ditampilkan bila diminta (opsional).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, BellRing, BookOpen, Plus, Printer, Syringe, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import { useVaksin } from "./api";
import {
  LABEL_KATEGORI,
  OUTCOME_KIPI,
  STATUS_KELENGKAPAN,
  STATUS_SLOT,
  SUMBER_LUAR,
  useJadwalAction,
  useJadwalPasien,
  type Kelengkapan,
  type SlotJadwal,
  type StatusJadwal,
} from "./jadwal-api";

function KelengkapanBadge({ judul, k }: { judul: string; k?: Kelengkapan }) {
  if (!k || k.status === "TIDAK_ADA") return null;
  const st = STATUS_KELENGKAPAN[k.status];
  return (
    <div className="rounded-xl border border-border px-3 py-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-subtle">{judul}</div>
      <div className="mt-0.5 flex items-center gap-2">
        <Badge tone={st.tone}>{st.label}</Badge>
        <span className="text-xs text-muted tabular-nums">
          {k.selesai}/{k.jumlah} dosis · batas {tanggal(k.batas_usia)}
        </span>
      </div>
    </div>
  );
}

function SlotTile({ it }: { it: SlotJadwal }) {
  const st = STATUS_SLOT[it.status];
  const detail = [
    `${it.label} — ${st.label}`,
    it.pemberian ? `Diberikan ${tanggal(it.pemberian.tanggal)} (${it.pemberian.sumber === "RS" ? "di RS" : it.pemberian.sumber === "BBL" ? "dicatat di perawatan bayi baru lahir" : "luar RS"})${it.pemberian.tepat_waktu ? "" : " · terlambat"}` : null,
    !it.pemberian && it.tgl_jatuh_tempo ? `Jatuh tempo ${tanggal(it.tgl_jatuh_tempo)}${it.tgl_paling_awal && it.tgl_paling_awal !== it.tgl_jatuh_tempo ? ` · paling cepat ${tanggal(it.tgl_paling_awal)}` : ""}` : null,
    it.tgl_maks ? `Batas usia pemberian ${tanggal(it.tgl_maks)}` : null,
    ...it.dosis_tidak_sah.map((d) => `Dosis ${tanggal(d.tanggal)} TIDAK SAH: ${d.alasan.join("; ")}`),
    ...(it.pemberian?.peringatan ?? []),
    it.kategori === "IDAI_OPSIONAL" ? "Rekomendasi IDAI (opsional) — bukan imunisasi wajib nasional" : null,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div title={detail} className={cn("min-w-0 rounded-lg border px-2.5 py-1.5 text-xs", st.cls, it.kategori === "IDAI_OPSIONAL" && "border-dashed")}>
      <div className="flex items-center justify-between gap-1">
        <span className="truncate font-semibold text-fg">{it.label}</span>
        {it.dosis_tidak_sah.length > 0 && <AlertTriangle className="size-3.5 shrink-0 text-danger" aria-label="Ada dosis tidak sah" />}
      </div>
      <div className="mt-0.5 truncate text-[11px] text-muted">
        {it.pemberian
          ? `✓ ${tanggal(it.pemberian.tanggal)}${it.pemberian.sumber === "LUAR" ? " (luar RS)" : it.pemberian.sumber === "BBL" ? " (catatan BBL)" : ""}`
          : it.status === "LEWAT_USIA"
            ? "Tidak dapat dikejar"
            : it.status === "TIDAK_TERCATAT"
              ? "Verifikasi buku KIA"
              : it.dapat_diberi_sekarang
                ? "Berikan sekarang"
                : it.tgl_jatuh_tempo
                  ? `${it.menunggu_dosis_sebelumnya ? "± " : ""}${tanggal(it.tgl_jatuh_tempo)}`
                  : "-"}
      </div>
    </div>
  );
}

/** Kelompokkan slot per usia rekomendasi (urut tanggal). */
function perUsia(items: SlotJadwal[]) {
  const map = new Map<string, { usia: string; tanggal: string; items: SlotJadwal[] }>();
  for (const it of items) {
    const k = `${it.usia_label}#${it.tgl_rekomendasi}`;
    if (!map.has(k)) map.set(k, { usia: it.usia_label, tanggal: it.tgl_rekomendasi, items: [] });
    map.get(k)!.items.push(it);
  }
  return [...map.values()].sort((a, b) => (a.tanggal < b.tanggal ? -1 : a.tanggal > b.tanggal ? 1 : 0));
}

type FormLuar = { vaksin_id: number | null; dosis_ke: number | ""; tanggal: string; tempat: string; sumber: string; no_batch: string; catatan: string };
const luarKosong = (): FormLuar => ({ vaksin_id: null, dosis_ke: 1, tanggal: "", tempat: "", sumber: "BUKU_KIA", no_batch: "", catatan: "" });

function RiwayatLuarModal({ pasienId, open, onOpenChange }: { pasienId: number; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState<FormLuar>(luarKosong);
  const { data: vaksin = [] } = useVaksin();
  const action = useJadwalAction();
  const v = vaksin.find((x) => x.id === f.vaksin_id);
  const simpan = async () => {
    if (action.isPending) return;
    if (!f.vaksin_id) return toast.error("Pilih vaksin");
    const dosis = f.dosis_ke === "" ? NaN : f.dosis_ke;
    if (!Number.isInteger(dosis) || dosis < 1 || dosis > (v?.dosis_maks ?? 10)) return toast.error(`Dosis ke- harus 1–${v?.dosis_maks ?? 10}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.tanggal)) return toast.error("Tanggal imunisasi wajib diisi");
    try {
      await action.mutateAsync({
        path: "/imunisasi/riwayat-luar",
        body: { pasien_id: pasienId, vaksin_id: f.vaksin_id, dosis_ke: dosis, tanggal: f.tanggal, tempat: f.tempat.trim() || null, sumber: f.sumber, no_batch: f.no_batch.trim() || null, catatan: f.catatan.trim() || null },
      });
      toast.success("Riwayat imunisasi luar RS dicatat");
      setF(luarKosong());
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Riwayat imunisasi di luar RS"
      description="Dari buku KIA / posyandu / puskesmas / SATUSEHAT Mobile — hanya untuk perhitungan jadwal & kartu, tidak dikirim ulang ke SATUSEHAT."
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Vaksin" required>
          <Select value={f.vaksin_id ? String(f.vaksin_id) : ""} onChange={(e) => setF({ ...f, vaksin_id: Number(e.target.value) || null })} placeholder="Pilih vaksin" options={vaksin.map((x) => ({ value: String(x.id), label: x.nama }))} />
        </Field>
        <Field label={`Dosis ke-${v ? ` (seri ${v.dosis_maks})` : ""}`} required>
          <AngkaInput bulat value={f.dosis_ke} onChange={(x) => setF({ ...f, dosis_ke: x })} />
        </Field>
        <Field label="Tanggal" required>
          <TanggalInput value={f.tanggal} onChange={(x) => setF({ ...f, tanggal: x })} max={toInputDate()} />
        </Field>
        <Field label="Sumber data">
          <Select value={f.sumber} onChange={(e) => setF({ ...f, sumber: e.target.value })} options={Object.entries(SUMBER_LUAR).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Tempat">
          <Input value={f.tempat} onChange={(e) => setF({ ...f, tempat: e.target.value })} maxLength={120} placeholder="mis. Posyandu Melati" />
        </Field>
        <Field label="No. batch (bila ada)">
          <Input value={f.no_batch} onChange={(e) => setF({ ...f, no_batch: e.target.value })} maxLength={40} />
        </Field>
        <Field label="Catatan" className="sm:col-span-2">
          <Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={255} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

function IsiJadwal({ d, writable }: { d: StatusJadwal; writable: boolean }) {
  const action = useJadwalAction();
  const confirm = useConfirm();
  const kelompok = useMemo(() => perUsia(d.items ?? []), [d.items]);
  const sekarang = (d.kejar ?? []).filter((k) => k.dapat_diberi_sekarang);
  const jatuhTempo = (d.items ?? []).filter((it) => it.status === "JATUH_TEMPO" && it.dapat_diberi_sekarang);
  const berikutnya = (d.kejar ?? []).filter((k) => !k.dapat_diberi_sekarang);

  const hapusLuar = async (id: number, label: string) => {
    const c = await confirm({ title: `Hapus riwayat ${label}?`, tone: "danger", confirmText: "Hapus", reason: true, reasonLabel: "Alasan", reasonMinLength: 5 });
    if (!c || typeof c !== "object") return;
    try {
      await action.mutateAsync({ method: "delete", path: `/imunisasi/riwayat-luar/${id}`, body: { alasan: c.reason } });
      toast.success("Riwayat dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  if (d.anak === false) return <Alert tone="info">Jadwal imunisasi anak tidak berlaku (usia ≥ 18 tahun).</Alert>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <KelengkapanBadge judul="Imunisasi dasar lengkap (IDL)" k={d.idl} />
        <KelengkapanBadge judul="Baduta lengkap" k={d.baduta} />
      </div>

      {(d.dosis_tidak_sah ?? []).length > 0 && (
        <Alert tone="danger" title="Dosis tidak sah — perlu diulang">
          <ul className="list-disc pl-4">
            {d.dosis_tidak_sah!.map((x) => (
              <li key={`${x.sumber}-${x.id}-${x.tanggal}`}>
                <b>{x.label}</b> {tanggal(x.tanggal)}
                {x.sumber === "LUAR" ? " (luar RS)" : ""}: {x.alasan.join("; ")}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {(jatuhTempo.length > 0 || sekarang.length > 0) && (
        <Alert tone={sekarang.some((k) => k.status === "TERLAMBAT") ? "warning" : "info"} title="Dapat diberikan hari ini">
          {[...new Set([...jatuhTempo.map((x) => x.label), ...sekarang.map((x) => x.label)])].join(", ")}
          {berikutnya.length > 0 && (
            <div className="mt-1 text-xs">
              <b>Imunisasi kejar berikutnya:</b> {berikutnya.map((k) => `${k.label} (≥ ${tanggal(k.tgl_paling_awal)})`).join(", ")}
            </div>
          )}
        </Alert>
      )}

      <div className="space-y-2">
        {kelompok.map((g) => (
          <div key={`${g.usia}-${g.tanggal}`} className="grid gap-2 sm:grid-cols-[8.5rem_1fr]">
            <div className="pt-1.5">
              <div className="text-sm font-semibold text-fg">{g.usia}</div>
              <div className="text-[11px] text-subtle">{tanggal(g.tanggal)}</div>
            </div>
            <div className="grid grid-cols-2 gap-1.5 md:grid-cols-3 xl:grid-cols-4">
              {g.items.map((it) => (
                <SlotTile key={it.kode} it={it} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5 text-[11px]">
        {Object.entries(STATUS_SLOT).map(([k, v]) => (
          <Badge key={k} tone={v.tone}>
            {v.label}
          </Badge>
        ))}
        <span className="text-subtle">Garis putus-putus = {LABEL_KATEGORI.IDAI_OPSIONAL}. Arahkan kursor ke kotak untuk rincian.</span>
      </div>

      {d.riwayat_luar.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">Riwayat imunisasi di luar RS</p>
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {d.riwayat_luar.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span>
                  {tanggal(l.tanggal)} · <b>{l.vaksin_nama}</b> dosis {l.dosis_ke}
                  <span className="text-xs text-muted">
                    {" "}
                    · {SUMBER_LUAR[l.sumber] ?? l.sumber}
                    {l.tempat ? ` · ${l.tempat}` : ""}
                  </span>
                </span>
                {writable && <Button size="icon-sm" variant="ghost" icon={<Trash2 />} aria-label="Hapus" onClick={() => hapusLuar(l.id, `${l.vaksin_nama} dosis ${l.dosis_ke}`)} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.kipi.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-semibold">KIPI tercatat</p>
          <ul className="space-y-1 text-sm">
            {d.kipi.map((k) => (
              <li key={k.id}>
                <Badge tone={k.klasifikasi === "SERIUS" ? "danger" : "warning"}>{k.klasifikasi === "SERIUS" ? "Serius" : "Non-serius"}</Badge> {tanggal(k.onset)} · {k.vaksin_nama} dosis {k.dosis_ke} ·{" "}
                <span className="text-muted">{OUTCOME_KIPI[k.outcome] ?? k.outcome}</span>
                {k.dilaporkan_at ? <span className="text-xs text-success"> · dilaporkan {tanggal(k.dilaporkan_at)}</span> : <span className="text-xs text-danger"> · belum dilaporkan</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[11px] text-subtle">
        Jadwal rutin: KMK HK.01.07/MENKES/1098/2024. BIAS memakai perkiraan usia kelas SD. Usia minimal, interval & batas usia adalah parameter operasional (Imunisasi → Jadwal Nasional).
      </p>
    </div>
  );
}

export function JadwalImunisasiCard({ pasienId, writable: writableProp, className }: { pasienId: number; writable?: boolean; className?: string }) {
  const { can } = useAuth();
  const writable = writableProp ?? can("imunisasi.catat");
  // undefined = ikuti pengaturan RS; dicentang/dikosongkan → override untuk tampilan ini saja.
  const [idai, setIdai] = useState<boolean | undefined>(undefined);
  const [luar, setLuar] = useState(false);
  const { data, isLoading, error, refetch } = useJadwalPasien(pasienId, { idai });
  const action = useJadwalAction();

  const pengingat = async () => {
    try {
      const r = (await action.mutateAsync({ path: "/imunisasi/jadwal/pengingat/jalankan", body: { pasien_id: pasienId } })) as { diantrikan: number; tidak_terkirim: number };
      if (r.diantrikan) toast.success(`${r.diantrikan} pengingat diantrikan`);
      else if (r.tidak_terkirim) toast.warning("Pengingat tidak terkirim — periksa izin notifikasi (WA/email) & kontak pasien");
      else toast.info("Tidak ada dosis jatuh tempo dalam beberapa hari ke depan / sudah diingatkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card className={className}>
      <CardHeader
        icon={<Syringe />}
        title="Jadwal Imunisasi"
        description={data?.tersedia && data.usia_bulan !== undefined ? `Usia ${data.usia_bulan} bulan · jadwal nasional KMK 1098/2024` : "Jadwal nasional KMK 1098/2024"}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Checkbox checked={idai ?? data?.pengaturan?.sertakan_idai ?? false} onChange={(e) => setIdai(e.target.checked)} label="Tampilkan rekomendasi IDAI (opsional)" />
            {writable && (
              <>
                <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setLuar(true)}>
                  Riwayat luar RS
                </Button>
                <Button size="sm" variant="ghost" icon={<BellRing />} loading={action.isPending && action.variables?.path === "/imunisasi/jadwal/pengingat/jalankan"} onClick={pengingat}>
                  Pengingat
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/imunisasi/${pasienId}`, "_blank")}>
              Kartu
            </Button>
          </div>
        }
      />
      <div className="mt-4">
        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-24" />
          </div>
        ) : error ? (
          <Alert tone="danger" title="Jadwal tidak dapat dimuat">
            {errorMessage(error)}{" "}
            <button type="button" className="underline" onClick={() => refetch()}>
              Coba lagi
            </button>
          </Alert>
        ) : !data ? null : !data.tersedia ? (
          <EmptyState icon={<BookOpen />} title="Jadwal belum dapat dihitung" description={data.alasan ?? "Lengkapi tanggal lahir pasien"} />
        ) : (
          <IsiJadwal d={data} writable={writable} />
        )}
      </div>
      {writable && <RiwayatLuarModal pasienId={pasienId} open={luar} onOpenChange={setLuar} />}
    </Card>
  );
}
