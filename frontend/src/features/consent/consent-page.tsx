"use client";

/**
 * Halaman Persetujuan (Consent): daftar 30 hari terakhir / per pasien + buat baru.
 */
import { useState } from "react";
import { FilePlus2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { JENIS_LABEL, useConsentList, type Consent } from "./api";
import { ConsentDialog } from "./consent-dialog";
import { ConsentTable } from "./consent-list";

export function ConsentPage() {
  const { can } = useAuth();
  const [pasienId, setPasienId] = useState<number | null>(null);
  const [jenis, setJenis] = useState("");
  const [status, setStatus] = useState("");
  const [dialog, setDialog] = useState<{ open: boolean; consentId?: number | null }>({ open: false });
  const { data, isLoading } = useConsentList({ pasien_id: pasienId ?? undefined, jenis: jenis || undefined, status: status || undefined });

  return (
    <>
      <PageHeader
        title="Persetujuan Umum & Tindakan"
        description="General consent, persetujuan / penolakan tindakan, anestesi, dan transfusi — ditandatangani digital & dapat diverifikasi via QR."
        actions={can("consent.buat") && <Button icon={<FilePlus2 />} onClick={() => setDialog({ open: true })}>Buat Persetujuan</Button>}
      />
      <Card padded={false}>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <div className="w-72">
            <Combobox endpoint="/pasien/options" minChars={2} value={pasienId} onChange={(v) => setPasienId(v as number | null)} placeholder="Filter pasien…" />
          </div>
          <Select value={jenis} onChange={(e) => setJenis(e.target.value)} className="w-56" options={[{ value: "", label: "Semua jenis" }, ...Object.entries(JENIS_LABEL).map(([v, l]) => ({ value: v, label: l }))]} />
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-48" options={[{ value: "", label: "Semua status" }, { value: "DRAFT", label: "Draf" }, { value: "DITANDATANGANI", label: "Ditandatangani" }, { value: "DIBATALKAN", label: "Dibatalkan" }]} />
          {!pasienId && <p className="self-center text-xs text-subtle">Menampilkan 30 hari terakhir</p>}
        </div>
        <ConsentTable rows={data} loading={isLoading} onLanjut={(c: Consent) => setDialog({ open: true, consentId: c.id })} />
      </Card>
      <ConsentDialog open={dialog.open} onOpenChange={(o) => setDialog({ open: o })} consentId={dialog.consentId} pasienId={pasienId} />
    </>
  );
}
