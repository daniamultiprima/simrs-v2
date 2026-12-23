"use client";

/**
 * Panel gabungan TUMBUH KEMBANG ANAK untuk RME (tab "KIA & KB") dan detail pasien:
 * grafik pertumbuhan WHO + skrining perkembangan SDIDTK.
 *
 *   <TumbuhKembangPanel pasienId={kunjungan.pasien_id} kunjunganId={kunjungan.id} writable={writable} />
 */
import { GrafikPertumbuhan } from "./grafik-pertumbuhan";
import { SkriningPerkembangan } from "./skrining-perkembangan";

export function TumbuhKembangPanel({ pasienId, kunjunganId = null, writable }: { pasienId: number; kunjunganId?: number | null; writable: boolean }) {
  return (
    <div className="space-y-4">
      <GrafikPertumbuhan pasienId={pasienId} kunjunganId={kunjunganId} writable={writable} />
      <SkriningPerkembangan pasienId={pasienId} kunjunganId={kunjunganId} writable={writable} />
    </div>
  );
}

export { GrafikPertumbuhan, SkriningPerkembangan };
