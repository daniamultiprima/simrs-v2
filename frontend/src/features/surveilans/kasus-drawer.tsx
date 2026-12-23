"use client";

/**
 * DETAIL NOTIFIKASI KASUS — formulir program (dirender dari definisi server) + aksi status:
 *   Simpan · Verifikasi (Draf → Siap) · Kirim (integrasi aktif) · Tandai dilaporkan manual
 *   (setelah diinput di aplikasi resmi, wajib no. registrasi) · Abaikan (alasan) · Kembali ke draf.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ExternalLink, RotateCcw, Save, Send, XCircle } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { Drawer, Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { StatusBadge } from "@/components/ui/badge";
import { DescList } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_PROGRAM, STATUS_KASUS, useFormulir, useKasus, useSurvAction, type FieldDef, teksSisa } from "./api";

type Nilai = Record<string, string | number>;

function InputField({ f, value, onChange, disabled }: { f: FieldDef; value: string | number | undefined; onChange: (v: string) => void; disabled: boolean }) {
  const v = value === undefined || value === null ? "" : String(value);
  if (f.type === "select") return <Select value={v} disabled={disabled} onChange={(e) => onChange(e.target.value)} placeholder="Pilih…" options={f.options ?? []} />;
  if (f.type === "textarea") return <Textarea rows={3} value={v} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
  return (
    <Input
      type={f.type === "datetime" ? "datetime-local" : f.type === "date" ? "date" : f.type === "number" ? "number" : "text"}
      value={f.type === "datetime" ? v.replace(" ", "T").slice(0, 16) : v}
      disabled={disabled}
      onChange={(e) => onChange(f.type === "datetime" ? e.target.value.replace("T", " ") : e.target.value)}
    />
  );
}

export function KasusDrawer({ id, onOpenChange, boleh }: { id: number | null; onOpenChange: (o: boolean) => void; boleh: boolean }) {
  const { data: k, isLoading, error, refetch } = useKasus(id);
  const { data: def } = useFormulir();
  const action = useSurvAction();
  const confirm = useConfirm();
  const [nilai, setNilai] = useState<Nilai>({});
  const [ubah, setUbah] = useState(false);
  const [manual, setManual] = useState<{ id_eksternal: string; catatan: string } | null>(null);

  useEffect(() => {
    if (k) {
      setNilai({ ...(k.data ?? {}) });
      setUbah(false);
    }
  }, [k]);

  if (!id) return null;
  const fields = k ? (def?.formulir[k.program] ?? []) : [];
  const terbuka = k && ["DRAFT", "SIAP", "GAGAL"].includes(k.status);
  const bisaUbah = boleh && Boolean(terbuka);
  const aktif = k ? Boolean(def?.integrasi_aktif[k.program]) : false;
  const telat = k?.batas_lapor_at && terbuka && new Date(k.batas_lapor_at.replace(" ", "T")) < new Date();

  const jalankan = async (path: string, body?: unknown, pesan?: string) => {
    try {
      if (ubah && path !== "") {
        await action.mutateAsync({ method: "patch", path: `/surveilans/kasus/${id}`, body: { data: nilai } });
        // Mengubah isian kasus SIAP mengembalikannya ke DRAF di server → verifikasi ulang dulu
        // sebelum dikirim (tanpa ini "Kirim" gagal 409 setelah isian diubah).
        if (path === "kirim" && k?.status === "SIAP") await action.mutateAsync({ path: `/surveilans/kasus/${id}/verifikasi` });
      }
      if (path) await action.mutateAsync({ path: `/surveilans/kasus/${id}/${path}`, body });
      toast.success(pesan ?? "Tersimpan");
      setUbah(false);
      setManual(null);
      refetch();
    } catch (e) {
      toastGagal(e);
      refetch();
    }
  };
  const simpan = async () => {
    try {
      await action.mutateAsync({ method: "patch", path: `/surveilans/kasus/${id}`, body: { data: nilai } });
      toast.success("Isian disimpan");
      setUbah(false);
    } catch (e) {
      toastGagal(e);
    }
  };
  const abaikan = async () => {
    const r = await confirm({ title: "Abaikan notifikasi ini?", description: "Mis. bukan kasus baru, sudah dilaporkan faskes lain, atau diagnosis direvisi.", tone: "danger", confirmText: "Abaikan", reason: true, reasonLabel: "Alasan" });
    if (r && typeof r === "object") await jalankan("abaikan", { alasan: r.reason }, "Notifikasi diabaikan");
  };

  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={onOpenChange}
      title={k ? LABEL_PROGRAM[k.program] : "Notifikasi kasus"}
      description={k ? `${k.pasien_nama} · RM ${k.no_rm}${k.icd10_kode ? ` · ${k.icd10_kode} ${k.icd10_nama ?? ""}` : ""}` : undefined}
      footer={
        k && boleh ? (
          <div className="flex w-full flex-wrap items-center gap-2">
            {terbuka && (
              <Button variant="ghost" icon={<XCircle />} onClick={abaikan}>
                Abaikan
              </Button>
            )}
            {(k.status === "SIAP" || k.status === "GAGAL" || k.status === "DIABAIKAN") && (
              <Button variant="ghost" icon={<RotateCcw />} onClick={() => jalankan("draft", undefined, "Dikembalikan ke draf")}>
                Ke draf
              </Button>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {bisaUbah && ubah && (
                <Button variant="outline" icon={<Save />} loading={action.isPending} onClick={simpan}>
                  Simpan
                </Button>
              )}
              {k.status === "DRAFT" && (
                <Button variant="outline" icon={<CheckCircle2 />} loading={action.isPending} onClick={() => jalankan("verifikasi", undefined, "Terverifikasi — siap dilaporkan")}>
                  Verifikasi
                </Button>
              )}
              {terbuka && (
                <Button variant="outline" icon={<ExternalLink />} onClick={() => setManual({ id_eksternal: "", catatan: "" })}>
                  Dilaporkan manual
                </Button>
              )}
              {(k.status === "SIAP" || k.status === "GAGAL") && aktif && (
                <Button icon={<Send />} loading={action.isPending} onClick={() => jalankan("kirim", undefined, "Diproses — lihat status")}>
                  Kirim
                </Button>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {isLoading ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : k ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={k.status} map={STATUS_KASUS} />
            {k.batas_lapor_at && (
              <span className={telat ? "text-sm font-semibold text-danger" : "text-sm text-muted"}>
                Batas lapor {tanggalJam(k.batas_lapor_at)}
                {k.tenggat_jam ? ` (${k.tenggat_jam} jam)` : ""}
                {terbuka && k.sisa_menit != null ? ` · ${teksSisa(k.sisa_menit)}` : ""}
              </span>
            )}
          </div>
          {k.dasar_tenggat && <p className="text-xs text-muted">Dasar tenggat: {k.dasar_tenggat}</p>}
          {!aktif && terbuka && (
            <Alert tone="info" title="Integrasi belum aktif (adapter siap, menunggu spesifikasi/PKS)">
              Lengkapi & verifikasi isian, input ke aplikasi resmi program, lalu klik <b>Dilaporkan manual</b> dan isi nomor registrasinya.
            </Alert>
          )}
          {k.status === "GAGAL" && k.pesan && (
            <Alert tone="danger" title={`Pengiriman gagal (percobaan ${k.percobaan})`}>
              {k.pesan}
              {k.coba_lagi_at && <> — dicoba ulang otomatis {tanggalJam(k.coba_lagi_at)}</>}
            </Alert>
          )}
          {k.status === "DIABAIKAN" && k.pesan && <Alert tone="warning" title="Diabaikan">{k.pesan}</Alert>}
          <DescList
            items={[
              { label: "Pasien", value: `${k.pasien_nama} (${jenisKelamin(k.jenis_kelamin)}, ${k.tanggal_lahir ? umur(k.tanggal_lahir) : "-"})` },
              { label: "NIK", value: k.nik ?? "-" },
              { label: "Kunjungan", value: k.no_registrasi ? `${k.no_registrasi} · ${k.unit_nama ?? ""}` : "-" },
              { label: "Pemicu", value: k.pemicu === "diagnosa" ? "Diagnosis dokter (otomatis)" : k.pemicu === "kematian" ? "Pemulangan meninggal (otomatis)" : "Manual" },
              { label: "Dibuat", value: tanggalJam(k.created_at) },
              { label: "Diverifikasi", value: k.diverifikasi_nama ? `${k.diverifikasi_nama} · ${tanggalJam(k.diverifikasi_at)}` : "-" },
              { label: "No. registrasi program", value: k.id_eksternal ?? "-" },
              { label: "Dilaporkan", value: k.dikirim_at ? tanggal(k.dikirim_at) : "-" },
            ]}
          />
          <FormGrid cols={2}>
            {fields.map((f) => (
              <Field key={f.key} label={f.label} required={f.wajib} className={f.type === "textarea" ? "sm:col-span-2" : undefined}>
                <InputField
                  f={f}
                  value={nilai[f.key]}
                  disabled={!bisaUbah}
                  onChange={(v) => {
                    setNilai((n) => ({ ...n, [f.key]: v }));
                    setUbah(true);
                  }}
                />
              </Field>
            ))}
          </FormGrid>
        </div>
      ) : null}

      <Modal
        open={Boolean(manual)}
        onOpenChange={(o) => !o && setManual(null)}
        title="Tandai sudah dilaporkan"
        description="Gunakan setelah kasus diinput langsung di aplikasi resmi (SITB / SIHA / SKDR / MPDN)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setManual(null)}>
              Batal
            </Button>
            <Button loading={action.isPending} onClick={() => manual && jalankan("manual", { id_eksternal: manual.id_eksternal, catatan: manual.catatan || null }, "Ditandai dilaporkan")}>
              Simpan
            </Button>
          </>
        }
      >
        {manual && (
          <div className="space-y-4">
            <Field label="No. registrasi / ID kasus di aplikasi program" required>
              <Input value={manual.id_eksternal} onChange={(e) => setManual({ ...manual, id_eksternal: e.target.value })} maxLength={80} />
            </Field>
            <Field label="Catatan">
              <Input value={manual.catatan} onChange={(e) => setManual({ ...manual, catatan: e.target.value })} maxLength={255} />
            </Field>
          </div>
        )}
      </Modal>
    </Drawer>
  );
}
