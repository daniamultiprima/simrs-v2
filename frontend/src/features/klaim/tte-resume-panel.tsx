"use client";

/**
 * TTE RESUME MEDIS / RINGKASAN PULANG terintegrasi alur pulang (P1-02).
 *
 * PDF resume dirender server dari RME → dokumen TTE dibuat untuk akun DPJP → DPJP menandatangani
 * satu klik (passphrase sertifikat; tidak disimpan/dicatat, dibatasi 5×/15 menit) → PDF bertanda
 * tangan otomatis menggantikan berkas klaim `resume_medis`. Gerbang claim_final diatur di
 * Pengaturan Klaim Elektronik (gerbang_tte_resume).
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Eye, FileSignature, PenLine, Send } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { MediaViewer } from "@/components/media/media-viewer-lazy";
import { STATUS_TTE, useKlaimElAksi, useTteResume } from "./api";

const AJUKAN = ["rme.tulis", "tte.unggah", "klaim.koding", "klaim.kelola"];

export function TteResumePanel({ kunjunganId }: { kunjunganId: number }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useTteResume(kunjunganId);
  const aksi = useKlaimElAksi();
  const confirm = useConfirm();
  const [pratinjau, setPratinjau] = useState(false);
  const [ttd, setTtd] = useState<{ ulang: boolean } | null>(null);
  const [pass, setPass] = useState("");

  if (isLoading) {
    return (
      <Card>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-16 w-full" />
      </Card>
    );
  }
  if (error || !data) {
    return (
      <Card>
        <CardHeader icon={<FileSignature />} title="TTE resume medis" />
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      </Card>
    );
  }

  const doc = data.dokumen;
  const sudah = doc?.status === "DITANDATANGANI";
  const pulang = data.kunjungan.status === "SELESAI";
  const siapAjukan = pulang && data.resume_ada && Boolean(data.dpjp.pengguna_id);
  const st = doc ? STATUS_TTE[doc.status] ?? { label: doc.status, tone: "neutral" as const } : null;

  const ajukan = async () => {
    if (sudah) {
      const ok = await confirm({ title: "Ajukan ulang resume?", description: "Resume sudah ber-TTE. Versi baru dirender dari isi RME terkini dan perlu ditandatangani ulang oleh DPJP; berkas klaim diganti setelah ditandatangani.", confirmText: "Ajukan ulang" });
      if (!ok) return;
    }
    try {
      await aksi.mutateAsync({ path: `/klaim-elektronik/${kunjunganId}/tte-resume/ajukan`, body: { ulang: sudah } });
      toast.success("Resume diajukan ke DPJP untuk ditandatangani");
    } catch (e) {
      toastGagal(e);
    }
  };

  const tutupTtd = () => {
    setTtd(null);
    setPass(""); // passphrase tidak boleh tertinggal di memori komponen
  };
  const tandatangani = async () => {
    if (!ttd || !pass || aksi.isPending) return;
    try {
      await aksi.mutateAsync({ path: `/klaim-elektronik/${kunjunganId}/tte-resume/tandatangani`, body: { passphrase: pass, ulang: ttd.ulang } });
      toast.success("Resume ditandatangani secara elektronik");
      tutupTtd();
    } catch (e) {
      // 429 = batas percobaan passphrase; pesan server sudah jelas.
      toast.error(errorMessage(e), { duration: e instanceof ApiError && e.status === 429 ? 12_000 : 8_000 });
    } finally {
      setPass("");
    }
  };

  return (
    <Card>
      <CardHeader icon={<FileSignature />} title="TTE resume medis" description="Resume / ringkasan pulang ditandatangani elektronik oleh DPJP — syarat klaim elektronik." actions={st ? <Badge tone={st.tone} dot>{st.label}</Badge> : <Badge tone="neutral">Belum diajukan</Badge>} />
      <DescList
        cols={1}
        items={[
          { label: "DPJP", value: data.kunjungan.dokter_nama },
          { label: "Dokumen", value: doc ? doc.judul : null },
          { label: "Ditandatangani", value: sudah ? `${tanggalJam(doc?.ditandatangani_at)}${doc?.provider ? ` · ${doc.provider}` : ""}` : null },
        ]}
      />
      <div className="mt-3 space-y-2">
        {!pulang && <Alert tone="info">Resume ditandatangani saat/sesudah pasien dipulangkan.</Alert>}
        {!data.resume_ada && <Alert tone="warning">Resume medis / ringkasan pulang belum diisi di RME.</Alert>}
        {!data.dpjp.pengguna_id && <Alert tone="warning">DPJP belum memiliki akun pengguna yang ditautkan ke data nakes — tautkan di menu Pengguna agar dapat menandatangani.</Alert>}
        {data.dpjp.pengguna_id && !data.dpjp.terdaftar_tte && (
          <Alert tone="warning">
            Akun DPJP belum terdaftar sebagai penanda tangan TTE.{" "}
            {can("tte.kelola") ?<Link href="/tte" className="font-semibold underline">Daftarkan di menu Tanda Tangan Elektronik</Link> : "Hubungi admin TTE."}
          </Alert>
        )}
        {doc?.status === "GAGAL" && <Alert tone="danger">Penandatanganan terakhir gagal. Ajukan ulang atau tandatangani kembali.</Alert>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {data.resume_ada && (
          <Button size="sm" variant="outline" icon={<Eye />} onClick={() => setPratinjau(true)}>
            Pratinjau PDF
          </Button>
        )}
        {/* DPJP sendiri cukup "Tandatangani" (server menyiapkan dokumen otomatis). */}
        {can(...AJUKAN) && siapAjukan && !(data.saya_dpjp && can("tte.tandatangan")) && (
          <Button size="sm" variant={sudah ? "ghost" : "secondary"} icon={<Send />} loading={aksi.isPending && !ttd} onClick={ajukan}>
            {sudah ? "Ajukan ulang" : doc ? "Perbarui pengajuan" : "Ajukan ke DPJP"}
          </Button>
        )}
        {can("tte.tandatangan") && data.saya_dpjp && siapAjukan && (
          <Button size="sm" variant={sudah ? "outline" : "primary"} icon={<PenLine />} onClick={() => setTtd({ ulang: sudah })}>
            {sudah ? "Tandatangani ulang" : "Tandatangani"}
          </Button>
        )}
      </div>

      <Modal
        open={Boolean(ttd)}
        onOpenChange={(o) => !o && tutupTtd()}
        size="sm"
        title={ttd?.ulang ? "Tandatangani ulang resume" : "Tandatangani resume"}
        description="Resume terkini dirender dari RME lalu ditandatangani dengan sertifikat elektronik Anda. Passphrase tidak disimpan."
        footer={
          <>
            <Button variant="ghost" onClick={tutupTtd}>Batal</Button>
            <Button icon={<PenLine />} loading={aksi.isPending} disabled={!pass} onClick={tandatangani}>Tandatangani</Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void tandatangani();
          }}
        >
          <Field label="Passphrase sertifikat" required>
            <Input type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} autoFocus />
          </Field>
        </form>
      </Modal>
      <MediaViewer
        files={pratinjau ? [{ url: `/api/v1/klaim-elektronik/${kunjunganId}/tte-resume/pratinjau`, name: `resume_${kunjunganId}.pdf`, mime: "application/pdf", caption: "Pratinjau resume (belum ditandatangani)" }] : []}
        open={pratinjau}
        onOpenChange={setPratinjau}
      />
    </Card>
  );
}
