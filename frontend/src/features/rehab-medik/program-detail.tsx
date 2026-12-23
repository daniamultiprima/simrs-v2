"use client";

/**
 * DETAIL PROGRAM REHABILITASI MEDIK — dipakai di laci (halaman Rehab Medik)
 * dan di tab RME. Menampilkan progres, asesmen, program terapi, daftar sesi
 * (catat / batal / tidak hadir), riwayat evaluasi ulang, dan tombol cetak.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, CalendarPlus, CheckCircle2, ClipboardCheck, FileText, Pencil, Printer, StopCircle, UserX } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalHari, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { DescList } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/cn";
import { KEPUTUSAN, labelJenis, STATUS_PROGRAM, STATUS_SESI, useKfrAction, type Program, type Sesi } from "./api";
import { EvaluasiForm, JadwalForm, ProgramForm, SesiForm } from "./forms";

export function ProgresBar({ p }: { p: Program }) {
  return (
    <div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          {p.progres.selesai}/{p.progres.rencana} sesi
        </span>
        <span>{p.progres.persen}%</span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-3">
        <div className={cn("h-full rounded-full", p.progres.evaluasi_jatuh_tempo ? "bg-warning" : "bg-primary-600")} style={{ width: `${p.progres.persen}%` }} />
      </div>
    </div>
  );
}

export function ProgramDetail({ program: p, kunjunganId, kunjunganLabel }: { program: Program; kunjunganId?: number; kunjunganLabel?: string }) {
  const { can } = useAuth();
  const [dialog, setDialog] = useState<null | "ubah" | "evaluasi" | "jadwal" | "hentikan" | { sesi: number | null } | { batal: Sesi }>(null);
  const aktif = p.status === "AKTIF";
  const bisaAsesmen = can("rehab.asesmen") && aktif;
  const bisaTerapi = can("rehab.terapi", "rehab.asesmen") && aktif;
  const terblokir = p.progres.evaluasi_jatuh_tempo || p.progres.kuota_habis;
  const cetak = (path: string) => window.open(path, "_blank", "noopener");
  const pertama = p.sesi?.find((s) => s.status === "DIJADWALKAN");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-base font-bold">
            {p.no_program} <StatusBadge status={p.status} map={STATUS_PROGRAM} />
          </p>
          <p className="text-xs text-muted">
            Asesmen {tanggalJam(p.tanggal_asesmen)} · {p.dokter_nama ?? "-"} · {p.no_registrasi}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon={<Printer />} onClick={() => cetak(`/cetak/kfr-program/${p.id}`)}>
            Lembar program
          </Button>
          <Button size="sm" variant="outline" icon={<FileText />} onClick={() => cetak(`/cetak/kfr-formulir/${p.id}`)}>
            Formulir KFR (BPJS)
          </Button>
          {bisaAsesmen && (
            <Button size="sm" variant="outline" icon={<Pencil />} onClick={() => setDialog("ubah")}>
              Ubah
            </Button>
          )}
        </div>
      </div>

      <ProgresBar p={p} />
      {aktif && p.progres.evaluasi_jatuh_tempo && <Alert tone="warning" title="Evaluasi ulang jatuh tempo">Sudah {p.progres.sejak_evaluasi} sesi sejak evaluasi terakhir. Dokter SpKFR perlu mengevaluasi sebelum sesi berikutnya.</Alert>}
      {aktif && !p.progres.evaluasi_jatuh_tempo && p.progres.kuota_habis && <Alert tone="warning" title="Sesi rencana tercapai">Lakukan evaluasi: lanjutkan (tambah sesi) atau selesaikan program.</Alert>}
      {p.status === "DIHENTIKAN" && <Alert tone="danger">Dihentikan: {p.alasan_berhenti}</Alert>}

      {aktif && (
        <div className="flex flex-wrap gap-2">
          {bisaTerapi && (
            <Button size="sm" icon={<CheckCircle2 />} disabled={terblokir} onClick={() => setDialog({ sesi: pertama && pertama.tanggal <= toInputDate() ? pertama.id : null })}>
              Catat sesi
            </Button>
          )}
          {bisaTerapi && (
            <Button size="sm" variant="outline" icon={<CalendarPlus />} disabled={!p.progres.sisa} onClick={() => setDialog("jadwal")}>
              Jadwalkan
            </Button>
          )}
          {bisaAsesmen && (
            <Button size="sm" variant={terblokir ? "primary" : "outline"} icon={<ClipboardCheck />} onClick={() => setDialog("evaluasi")}>
              Evaluasi ulang
            </Button>
          )}
          {bisaAsesmen && (
            <Button size="sm" variant="danger-ghost" icon={<StopCircle />} onClick={() => setDialog("hentikan")}>
              Hentikan
            </Button>
          )}
        </div>
      )}

      <DescList
        items={[
          { label: "Diagnosis medis", value: [p.icd10_kode, p.icd10_nama ?? p.diagnosis_medis].filter(Boolean).join(" — ") || "-" },
          { label: "Diagnosis fungsi", value: p.diagnosis_fungsi ?? "-" },
          { label: "Tujuan jangka pendek", value: p.tujuan_jangka_pendek ?? "-" },
          { label: "Tujuan jangka panjang", value: p.tujuan_jangka_panjang ?? "-" },
          { label: "Frekuensi", value: `${p.frekuensi_per_minggu}×/minggu · evaluasi tiap ${p.evaluasi_tiap_sesi || "-"} sesi` },
          { label: "Kewaspadaan", value: p.perhatian ?? "-" },
        ]}
      />
      <div>
        <p className="mb-1.5 text-[13px] font-semibold">Program terapi</p>
        <ul className="space-y-1 text-sm">
          {p.program_terapi.map((t, i) => (
            <li key={i} className="rounded-lg bg-surface-2 px-3 py-1.5">
              <b>{labelJenis(t.jenis)}</b> — {t.modalitas}
              {t.dosis ? ` · ${t.dosis}` : ""}
              {t.layanan_nama ? <span className="text-muted"> · {t.layanan_nama}</span> : null}
            </li>
          ))}
        </ul>
      </div>

      <div>
        <p className="mb-1.5 text-[13px] font-semibold">Sesi terapi</p>
        {!p.sesi?.length ? (
          <EmptyState title="Belum ada sesi" description="Jadwalkan atau catat sesi langsung." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2">Ke</th>
                  <th className="px-3 py-2">Tanggal</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Tindakan</th>
                  <th className="px-3 py-2">Nyeri</th>
                  <th className="px-3 py-2">Terapis</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {p.sesi.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="px-3 py-2 font-semibold">{s.sesi_ke ?? "—"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {tanggalHari(s.tanggal)}
                      {s.jam ? ` ${s.jam.slice(0, 5)}` : ""}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge status={s.status} map={STATUS_SESI} />
                      {s.alasan && <p className="mt-0.5 text-xs text-muted">{s.alasan}</p>}
                    </td>
                    <td className="px-3 py-2">
                      {s.tindakan.map((t) => t.modalitas).join(", ") || "-"}
                      {s.respon && <Badge tone={s.respon === "MEMBAIK" ? "success" : s.respon === "MEMBURUK" ? "danger" : "neutral"} className="ml-1">{s.respon.toLowerCase()}</Badge>}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{s.nyeri_sebelum != null ? `${s.nyeri_sebelum} → ${s.nyeri_sesudah ?? "?"}` : "-"}</td>
                    <td className="px-3 py-2">{s.terapis_nama ?? "-"}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {bisaTerapi && s.status === "DIJADWALKAN" && (
                        <>
                          <Button size="xs" variant="ghost" icon={<CheckCircle2 />} disabled={terblokir} onClick={() => setDialog({ sesi: s.id })} aria-label="Catat sesi" />
                          <Button size="xs" variant="ghost" icon={<Ban />} onClick={() => setDialog({ batal: s })} aria-label="Batal / tidak hadir" />
                        </>
                      )}
                      {s.status === "SELESAI" && (
                        <Button size="xs" variant="ghost" icon={<FileText />} onClick={() => cetak(`/cetak/kfr-formulir/${p.id}?sesi=${s.id}`)} aria-label="Formulir KFR sesi ini" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {Boolean(p.evaluasi?.length) && (
        <div>
          <p className="mb-1.5 text-[13px] font-semibold">Evaluasi ulang</p>
          <ul className="space-y-2">
            {p.evaluasi!.map((e) => (
              <li key={e.id} className="rounded-xl border border-border px-3 py-2 text-sm">
                <p className="font-semibold">
                  Setelah sesi {e.sesi_ke} · {tanggal(e.tanggal)} · {KEPUTUSAN.find((k) => k.value === e.keputusan)?.label}
                  {e.tambahan_sesi ? ` (+${e.tambahan_sesi} sesi)` : ""}
                </p>
                <p className="whitespace-pre-wrap text-muted">{e.hasil}</p>
                <p className="text-xs text-subtle">{e.dokter_nama ?? ""}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ProgramForm open={dialog === "ubah"} onOpenChange={(o) => !o && setDialog(null)} program={p} />
      {dialog === "evaluasi" && <EvaluasiForm program={p} onClose={() => setDialog(null)} />}
      {dialog === "jadwal" && <JadwalForm program={p} onClose={() => setDialog(null)} />}
      {dialog === "hentikan" && <HentikanForm program={p} onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === "object" && "sesi" in dialog && <SesiForm program={p} sesiId={dialog.sesi} kunjunganId={kunjunganId} kunjunganLabel={kunjunganLabel} onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === "object" && "batal" in dialog && <BatalSesiForm sesi={dialog.batal} onClose={() => setDialog(null)} />}
    </div>
  );
}

function HentikanForm({ program, onClose }: { program: Program; onClose: () => void }) {
  const [alasan, setAlasan] = useState("");
  const action = useKfrAction();
  const submit = async () => {
    if (alasan.trim().length < 3) return toast.error("Alasan minimal 3 karakter");
    try {
      await action.mutateAsync({ path: `/rehab-medik/program/${program.id}/hentikan`, body: { alasan } });
      toast.success("Program dihentikan");
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Hentikan program ${program.no_program}?`}
      description="Sesi yang masih terjadwal akan dibatalkan."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button variant="danger" loading={action.isPending} onClick={submit}>
            Hentikan
          </Button>
        </>
      }
    >
      <Field label="Alasan" required>
        <Input value={alasan} onChange={(e) => setAlasan(e.target.value)} maxLength={255} placeholder="mis. pasien tidak melanjutkan / dirujuk" />
      </Field>
    </Modal>
  );
}

function BatalSesiForm({ sesi, onClose }: { sesi: Sesi; onClose: () => void }) {
  const [f, setF] = useState({ status: "TIDAK_HADIR", alasan: "" });
  const action = useKfrAction();
  const submit = async () => {
    if (f.alasan.trim().length < 3) return toast.error("Alasan minimal 3 karakter");
    try {
      await action.mutateAsync({ path: `/rehab-medik/sesi/${sesi.id}/batal`, body: f });
      toast.success("Sesi diperbarui");
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Sesi ${tanggalHari(sesi.tanggal)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Tutup
          </Button>
          <Button variant="danger" icon={<UserX />} loading={action.isPending} onClick={submit}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Status">
          <Select value={f.status} options={[{ value: "TIDAK_HADIR", label: "Pasien tidak hadir" }, { value: "BATAL", label: "Dibatalkan" }]} onChange={(e) => setF({ ...f, status: e.target.value })} />
        </Field>
        <Field label="Alasan" required>
          <Input value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value })} maxLength={255} />
        </Field>
      </div>
    </Modal>
  );
}
