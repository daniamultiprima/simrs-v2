"use client";

/**
 * Tombol iCare JKN — membuka riwayat pelayanan peserta lintas faskes (BPJS) di tab baru.
 * Hanya untuk pasien JKN; dokter memakai kode DPJP miliknya (dari mapping).
 */
import { useState } from "react";
import { History } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";

export function IcareButton({ noKartu, kodeDokter, kunjunganId, size = "sm" }: { noKartu?: string | null; kodeDokter?: string | null; kunjunganId?: number; size?: "xs" | "sm" | "md" }) {
  const { can } = useAuth();
  const [loading, setLoading] = useState(false);
  if (!noKartu || !/^\d{13}$/.test(noKartu) || !can("rme.lihat", "bpjs.lihat")) return null;

  const buka = async () => {
    // Buka tab dulu (sinkron dengan klik) agar tidak diblokir pop-up blocker.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setLoading(true);
    try {
      const { url } = await api.post<{ url: string }>("/bpjs/icare", { noKartu, kodedokter: kodeDokter ?? undefined, kunjungan_id: kunjunganId });
      if (tab) tab.location.href = url;
      else window.open(url, "_blank", "noopener");
    } catch (e) {
      tab?.close();
      toastGagal(e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button variant="outline" size={size} icon={<History />} loading={loading} onClick={buka} title="Riwayat pelayanan peserta JKN (iCare)">
      iCare JKN
    </Button>
  );
}
