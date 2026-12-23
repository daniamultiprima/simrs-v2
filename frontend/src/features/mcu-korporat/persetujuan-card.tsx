"use client";

/**
 * PERSETUJUAN KARYAWAN ATAS HASIL RINCI MCU (N3-16) — kartu di detail peserta MCU (petugas).
 * Mencatat persetujuan TERTULIS (formulir bertanda tangan) agar HR perusahaan melihat hasil rinci,
 * atau pencabutannya. Riwayat append-only (termasuk persetujuan yang diberikan pasien lewat portal).
 */
import { useState } from "react";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useKorpAction, usePersetujuanMcu } from "./admin-api";

const JENIS_KORPORAT = ["PERUSAHAAN", "ASURANSI", "PEMERINTAH"];

export function PersetujuanHasilCard({ pesertaId, penjaminJenis, status }: { pesertaId: number; penjaminJenis?: string | null; status: string }) {
  const { can } = useAuth();
  const bolehLihat = can("mcu_korporat.persetujuan", "mcu_korporat.lihat", "mcu.lihat");
  const bolehCatat = can("mcu_korporat.persetujuan");
  const relevan = Boolean(penjaminJenis && JENIS_KORPORAT.includes(penjaminJenis)) && status !== "BATAL";
  const q = usePersetujuanMcu(pesertaId, bolehLihat && relevan);
  const action = useKorpAction();
  const [form, setForm] = useState<{ rinci: boolean; keterangan: string } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  if (!bolehLihat || !relevan) return null;

  const simpan = async () => {
    if (!form) return;
    if (form.keterangan.trim().length < 3) return setErr({ keterangan: "Minimal 3 karakter" });
    try {
      await action.mutateAsync({ path: `/peserta/${pesertaId}/persetujuan`, body: { rinci: form.rinci, keterangan: form.keterangan.trim() } });
      toast.success(form.rinci ? "Persetujuan hasil rinci dicatat" : "Persetujuan dicabut");
      setForm(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  const rinci = q.data?.rinci ?? false;
  return (
    <Card>
      <CardHeader
        title="Berbagi hasil ke perusahaan"
        description="Bawaan HR perusahaan hanya melihat kesimpulan kelaikan kerja."
        icon={<ShieldCheck />}
        actions={q.data && <Badge tone={rinci ? "success" : "neutral"}>{rinci ? "Hasil rinci dibagikan" : "Kesimpulan saja"}</Badge>}
      />
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <Alert tone="danger">{errorMessage(q.error)}</Alert>
      ) : (
        <div className="space-y-3 text-sm">
          {bolehCatat && (
            <Button size="sm" variant={rinci ? "outline" : "primary"} onClick={() => { setErr({}); setForm({ rinci: !rinci, keterangan: "" }); }}>
              {rinci ? "Catat pencabutan persetujuan" : "Catat persetujuan tertulis karyawan"}
            </Button>
          )}
          {q.data?.riwayat.length ? (
            <ul className="space-y-1 text-xs">
              {q.data.riwayat.map((r) => (
                <li key={r.id} className="flex flex-wrap gap-x-2">
                  <span className="text-muted">{tanggalJam(r.created_at)}</span>
                  <b>{r.rinci ? "Setuju" : "Tidak/cabut"}</b>
                  <span>{r.cara === "PORTAL_PASIEN" ? "lewat portal pasien" : `tertulis — ${r.keterangan ?? "-"}${r.dicatat_oleh ? ` (dicatat ${r.dicatat_oleh})` : ""}`}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Belum ada persetujuan tercatat.</p>
          )}
        </div>
      )}
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.rinci ? "Persetujuan tertulis karyawan" : "Pencabutan persetujuan"}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>Batal</Button>
            <Button loading={action.isPending} onClick={simpan}>Simpan</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Alert tone="info">
            {form?.rinci
              ? "Pastikan karyawan telah menandatangani formulir persetujuan pembukaan hasil rinci MCU kepada perusahaan. Simpan formulirnya di berkas rekam medis."
              : "Setelah dicabut, HR perusahaan hanya melihat kesimpulan kelaikan kerja."}
          </Alert>
          <Field label="Keterangan / nomor formulir" required error={err.keterangan}>
            <Input value={form?.keterangan ?? ""} onChange={(e) => form && setForm({ ...form, keterangan: e.target.value })} maxLength={255} placeholder="mis. Form PRS-MCU/011 tgl 18-11-2026" />
          </Field>
        </div>
      </Modal>
    </Card>
  );
}
