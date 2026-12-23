"use client";

/**
 * KEBERSIHAN BED (HOUSEKEEPING).
 *   Bed DIBERSIHKAN (pasien pulang/pindah, atau ditandai kotor) → tugas MENUNGGU (kotor)
 *   → Mulai (PROSES) → Selesai → bed KOSONG (siap pakai). "Selesai" boleh langsung dari MENUNGGU.
 * Tugas di ruang yang punya pasien menunggu bed ditandai prioritas (didahulukan di daftar).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Brush, CheckCircle2, Clock, Play, Sparkles, TriangleAlert } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { LABEL_JENIS_KEBERSIHAN, STATUS_KEBERSIHAN, durasiMenit, useBedAction, useKebersihan, useTempatTidur, type JenisKebersihan, type TugasKebersihan, type UnitOkupansi } from "./api";
import { FilterBar, UnitSelect } from "./shared";

function TandaiKotorDialog({ open, onClose, unit }: { open: boolean; onClose: () => void; unit: string }) {
  const action = useBedAction();
  const beds = useTempatTidur({ status: "KOSONG", unit_id: unit ? Number(unit) : null }, open);
  const [bedId, setBedId] = useState("");
  const [jenis, setJenis] = useState<JenisKebersihan>("RUTIN");
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const bedList = beds.data;
  const grup = useMemo(() => {
    const m = new Map<string, NonNullable<typeof bedList>>();
    for (const b of bedList ?? []) {
      if (!m.has(b.unit_nama)) m.set(b.unit_nama, []);
      m.get(b.unit_nama)!.push(b);
    }
    return [...m.entries()];
  }, [bedList]);

  const tutup = () => {
    setBedId("");
    setCatatan("");
    setErr({});
    onClose();
  };
  const simpan = async () => {
    if (!bedId) return setErr({ tempat_tidur_id: "Pilih bed" });
    try {
      await action.mutateAsync({ path: "/bed/kebersihan", body: { tempat_tidur_id: Number(bedId), jenis, catatan: catatan.trim() || null } });
      toast.success("Bed ditandai kotor — tugas kebersihan dibuat");
      tutup();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && tutup()}
      title={
        <span className="flex items-center gap-2">
          <Brush className="size-5 text-warning" /> Tandai Bed Kotor
        </span>
      }
      description="Bed kosong yang perlu dibersihkan (mis. setelah tindakan, tumpahan). Bed tidak dapat dipakai sampai kebersihan selesai."
      footer={
        <>
          <Button variant="ghost" onClick={tutup}>
            Batal
          </Button>
          <Button loading={action.isPending} onClick={simpan}>
            Tandai kotor
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Bed" required error={err.tempat_tidur_id} hint={beds.error ? errorMessage(beds.error) : undefined}>
          <Select value={bedId} onChange={(e) => setBedId(e.target.value)} invalid={!!err.tempat_tidur_id} placeholder={beds.isLoading ? "Memuat..." : "— Pilih bed kosong —"}>
            {grup.map(([u, list]) => (
              <optgroup key={u} label={u}>
                {list.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.kamar_nama} — {b.kode}
                    {b.is_isolasi ? " (isolasi)" : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        {beds.data && !beds.data.length && <Alert tone="info">Tidak ada bed kosong{unit ? " di ruang ini" : ""}.</Alert>}
        <Field label="Jenis pembersihan" required error={err.jenis}>
          <Select value={jenis} onChange={(e) => setJenis(e.target.value as JenisKebersihan)} options={Object.entries(LABEL_JENIS_KEBERSIHAN).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Mis. tumpahan cairan, pasca tindakan" />
        </Field>
      </div>
    </Modal>
  );
}

function SelesaiDialog({ tugas, onClose }: { tugas: TugasKebersihan; onClose: () => void }) {
  const action = useBedAction();
  const [catatan, setCatatan] = useState("");
  const simpan = async () => {
    try {
      const r = (await action.mutateAsync({ path: `/bed/kebersihan/${tugas.id}/selesai`, body: { catatan: catatan.trim() || null } })) as { turnaround_menit: number | null };
      toast.success(`${tugas.kamar_nama} — ${tugas.bed_kode} siap dipakai${r?.turnaround_menit != null ? ` (turnaround ${durasiMenit(r.turnaround_menit)})` : ""}`);
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Kebersihan Selesai"
      description={`${tugas.kamar_nama} — ${tugas.bed_kode} (${tugas.unit_nama}) akan berstatus siap pakai.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="success" icon={<CheckCircle2 />} loading={action.isPending} onClick={simpan}>
            Bed siap
          </Button>
        </>
      }
    >
      <Field label="Catatan">
        <Textarea rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Mis. disinfeksi, ganti linen, kasur diperiksa" />
      </Field>
    </Modal>
  );
}

function TugasCard({ t, boleh, onSelesai }: { t: TugasKebersihan; boleh: boolean; onSelesai: () => void }) {
  const action = useBedAction();
  const mulai = async () => {
    try {
      await action.mutateAsync({ path: `/bed/kebersihan/${t.id}/mulai` });
      toast.success(`Mulai membersihkan ${t.kamar_nama} — ${t.bed_kode}`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const lama = t.menit_kotor >= 120;
  return (
    <Card className={t.prioritas ? "border-danger/40" : undefined}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-bold">
            {t.kamar_nama} — {t.bed_kode}
          </p>
          <p className="truncate text-xs text-muted">{t.unit_nama}</p>
        </div>
        <StatusBadge status={t.status} map={STATUS_KEBERSIHAN} />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge tone={t.jenis === "ISOLASI" ? "danger" : "neutral"}>{LABEL_JENIS_KEBERSIHAN[t.jenis]}</Badge>
        {t.prioritas && (
          <Badge tone="danger">
            <TriangleAlert className="size-3" /> Pasien menunggu{t.ada_antrean ? ` (${t.ada_antrean})` : ""}
          </Badge>
        )}
      </div>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted">Kotor sejak</dt>
          <dd className="tabular">{tanggalJam(t.kotor_at)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted">Lama kotor</dt>
          <dd className={lama ? "tabular font-bold text-danger" : "tabular font-semibold"}>{durasiMenit(t.menit_kotor)}</dd>
        </div>
        {t.mulai_at && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Mulai dibersihkan</dt>
            <dd className="tabular">
              {jam(t.mulai_at)} · {t.petugas_nama ?? "-"}
            </dd>
          </div>
        )}
      </dl>
      {t.catatan && <p className="mt-2 text-xs text-muted">{t.catatan}</p>}
      {boleh && (
        <div className="mt-4 flex flex-wrap gap-2">
          {t.status === "MENUNGGU" && (
            <Button size="sm" variant="outline" icon={<Play />} loading={action.isPending} onClick={mulai}>
              Mulai
            </Button>
          )}
          <Button size="sm" variant="success" icon={<CheckCircle2 />} onClick={onSelesai}>
            Selesai
          </Button>
        </div>
      )}
    </Card>
  );
}

export function KebersihanTab({ units, unit, onUnit }: { units: UnitOkupansi[] | undefined; unit: string; onUnit: (u: string) => void }) {
  const { can } = useAuth();
  const boleh = can("bed.kebersihan", "rawat_inap.kelola_bed");
  const [status, setStatus] = useState<"AKTIF" | "SELESAI">("AKTIF");
  const [tgl, setTgl] = useState(() => toInputDate());
  const [kotor, setKotor] = useState(false);
  const [selesai, setSelesai] = useState<TugasKebersihan | null>(null);
  const { data, isLoading, error, refetch } = useKebersihan({ status, unit_id: unit, tanggal: tgl });

  const ringkas = useMemo(() => {
    const d = data ?? [];
    return { menunggu: d.filter((t) => t.status === "MENUNGGU").length, proses: d.filter((t) => t.status === "PROSES").length, prioritas: d.filter((t) => t.prioritas).length };
  }, [data]);

  return (
    <div className="space-y-4">
      <Card padded={false}>
        <FilterBar>
          <Tabs
            variant="pill"
            value={status}
            onValueChange={(v) => setStatus(v as "AKTIF" | "SELESAI")}
            items={[
              { value: "AKTIF", label: "Perlu dibersihkan", icon: <Brush /> },
              { value: "SELESAI", label: "Selesai", icon: <Sparkles /> },
            ]}
          />
          <UnitSelect units={units} value={unit} onChange={onUnit} className="sm:w-60" />
          {status === "SELESAI" && <Input type="date" aria-label="Tanggal selesai" className="sm:w-44" value={tgl} max={toInputDate()} onChange={(e) => setTgl(e.target.value || toInputDate())} />}
          {boleh && (
            <Button className="sm:ml-auto" variant="outline" icon={<Brush />} onClick={() => setKotor(true)}>
              Tandai bed kotor
            </Button>
          )}
        </FilterBar>
        {status === "AKTIF" && data && data.length > 0 && (
          <div className="flex flex-wrap gap-4 px-4 py-3 text-sm text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="size-4 text-warning" /> <b className="text-fg">{ringkas.menunggu}</b> menunggu
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Brush className="size-4 text-info" /> <b className="text-fg">{ringkas.proses}</b> sedang dibersihkan
            </span>
            {ringkas.prioritas > 0 && (
              <span className="inline-flex items-center gap-1.5 text-danger">
                <TriangleAlert className="size-4" /> <b>{ringkas.prioritas}</b> di ruang dengan pasien menunggu
              </span>
            )}
          </div>
        )}
      </Card>

      {status === "AKTIF" ? (
        error ? (
          <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
        ) : isLoading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-48 rounded-2xl" />
            ))}
          </div>
        ) : !data?.length ? (
          <Card>
            <EmptyState icon={<Sparkles />} title="Semua bed bersih" description="Tidak ada bed yang menunggu dibersihkan." />
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.map((t) => (
              <TugasCard key={t.id} t={t} boleh={boleh} onSelesai={() => setSelesai(t)} />
            ))}
          </div>
        )
      ) : (
        <Card padded={false}>
          <DataTable<TugasKebersihan>
            rows={data}
            rowKey={(t) => t.id}
            loading={isLoading}
            error={error ? errorMessage(error) : null}
            onRetry={() => refetch()}
            columns={[
              { key: "bed", header: "Bed", cell: (t) => <div><p className="font-semibold">{t.kamar_nama} — {t.bed_kode}</p><p className="text-xs text-muted">{t.unit_nama}</p></div> },
              { key: "jenis", header: "Jenis", hideOnMobile: true, cell: (t) => LABEL_JENIS_KEBERSIHAN[t.jenis] },
              { key: "kotor", header: "Kotor", cell: (t) => <span className="tabular">{jam(t.kotor_at)}</span> },
              { key: "mulai", header: "Mulai", hideOnMobile: true, cell: (t) => <span className="tabular">{jam(t.mulai_at)}</span> },
              { key: "selesai", header: "Siap", cell: (t) => <span className="tabular">{jam(t.selesai_at)}</span> },
              { key: "ta", header: "Turnaround", align: "right", cell: (t) => <span className="tabular font-semibold">{durasiMenit(t.menit_kotor)}</span> },
              { key: "petugas", header: "Petugas", hideOnMobile: true, cell: (t) => <div>{t.petugas_nama ?? "-"}{t.catatan && <p className="text-xs text-muted">{t.catatan}</p>}</div> },
            ]}
            empty={<EmptyState icon={<Sparkles />} title="Belum ada kebersihan selesai pada tanggal ini" />}
          />
        </Card>
      )}

      <TandaiKotorDialog open={kotor} onClose={() => setKotor(false)} unit={unit} />
      {selesai && <SelesaiDialog tugas={selesai} onClose={() => setSelesai(null)} />}
    </div>
  );
}
