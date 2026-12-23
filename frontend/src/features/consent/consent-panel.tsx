"use client";

/**
 * Panel "Consent" di ruang kerja RME + peringatan bila general consent belum ada.
 */
import { useState } from "react";
import { FilePlus2, FileSignature } from "lucide-react";
import type { Kunjungan } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { useConsentList, useGeneralConsentStatus } from "./api";
import { ConsentDialog } from "./consent-dialog";
import { ConsentTable } from "./consent-list";

/** Peringatan ringkas general consent (bisa dipakai di layar lain). */
export function GeneralConsentAlert({ pasienId, kunjunganId, onBuat }: { pasienId: number; kunjunganId?: number | null; onBuat?: () => void }) {
  const { data } = useGeneralConsentStatus(pasienId, kunjunganId);
  if (!data || data.general.ada) return null;
  return (
    <Alert tone="warning" title="General consent belum ditandatangani">
      <span>{data.general.aturan}. </span>
      {onBuat && (
        <button onClick={onBuat} className="font-semibold underline">
          Buat sekarang
        </button>
      )}
    </Alert>
  );
}

export function ConsentPanel({ kunjungan }: { kunjungan: Kunjungan }) {
  const { can } = useAuth();
  const { data, isLoading } = useConsentList({ kunjungan_id: kunjungan.id });
  const [dialog, setDialog] = useState<{ open: boolean; consentId?: number | null; jenis?: string }>({ open: false });

  return (
    <Card>
      <CardHeader
        icon={<FileSignature />}
        title="Persetujuan"
        description="General consent, informed consent, penolakan, anestesi, transfusi."
        actions={can("consent.buat") && <Button size="sm" icon={<FilePlus2 />} onClick={() => setDialog({ open: true, jenis: "INFORMED" })}>Buat</Button>}
      />
      <div className="mb-4">
        <GeneralConsentAlert pasienId={kunjungan.pasien_id} kunjunganId={kunjungan.id} onBuat={can("consent.buat") ? () => setDialog({ open: true, jenis: "GENERAL" }) : undefined} />
      </div>
      <ConsentTable rows={data} loading={isLoading} tampilPasien={false} onLanjut={(c) => setDialog({ open: true, consentId: c.id })} />
      <ConsentDialog open={dialog.open} onOpenChange={(o) => setDialog({ open: o })} kunjungan={kunjungan} consentId={dialog.consentId} jenisAwal={dialog.jenis} />
    </Card>
  );
}
