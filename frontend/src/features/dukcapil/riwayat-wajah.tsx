"use client";

/**
 * RIWAYAT VERIFIKASI WAJAH DUKCAPIL di profil pasien (N3-12) — hasil, skor, persetujuan, petugas.
 * Termasuk verifikasi yang dilakukan sebelum pasien disimpan (ditautkan server lewat HMAC NIK).
 * Foto hanya ada bila penyimpanan diizinkan; dibuka (sebagai blob, tanpa cache tab) & dihapus
 * oleh pemegang izin dukcapil.kelola.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Eye, ScanFace, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { Alert, Spinner } from "@/components/ui/feedback";
import { fetchFileBlob } from "@/components/media/fetch-file";
import { useHapusFotoWajah, useKlienDukcapil, useRiwayatWajah, type RiwayatWajah } from "./api";
import { LencanaWajah, VerifikasiWajahTombol } from "./verifikasi-wajah";

function FotoWajah({ id, onClose }: { id: number; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    let objUrl: string | null = null;
    fetchFileBlob(`/api/v1/dukcapil/wajah/${id}/foto`, ctrl.signal)
      .then((b) => {
        objUrl = URL.createObjectURL(b);
        setUrl(objUrl);
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setGalat(errorMessage(e));
      });
    return () => {
      ctrl.abort();
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [id]);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} dismissable size="sm" title="Foto verifikasi wajah" description="Data biometrik — akses tercatat di jejak audit.">
      {galat ? (
        <Alert tone="danger">{galat}</Alert>
      ) : url ? (
        // eslint-disable-next-line @next/next/no-img-element -- blob URL lokal (tidak lewat optimizer)
        <img src={url} alt="Foto verifikasi wajah" className="mx-auto max-h-96 rounded-lg border border-border" />
      ) : (
        <Spinner />
      )}
    </Modal>
  );
}

export function RiwayatWajahPanel({ pasienId }: { pasienId: number }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const bolehLihat = can("pasien.lihat");
  const kelola = can("dukcapil.kelola");
  const q = useRiwayatWajah(pasienId, bolehLihat);
  const hapus = useHapusFotoWajah();
  const klien = useKlienDukcapil(bolehLihat);
  const [lihat, setLihat] = useState<number | null>(null);
  if (!bolehLihat) return null;
  const rows = q.data ?? [];
  const tombol = <VerifikasiWajahTombol pasienId={pasienId} />;
  if (q.isLoading) return null;
  if (q.isError) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  // RS yang belum mengaktifkan verifikasi wajah & pasien tanpa riwayat: panel tidak ditampilkan.
  if (!rows.length && !klien.data?.wajah.aktif) return null;

  const onHapus = async (r: RiwayatWajah) => {
    const ok = await confirm({ title: "Hapus foto verifikasi?", description: "Berkas foto dihapus permanen; hasil & skor verifikasi tetap tercatat.", confirmText: "Hapus foto", tone: "danger", reason: true, reasonMinLength: 5 });
    if (!ok || ok === true) return;
    try {
      await hapus.mutateAsync({ id: r.id, alasan: ok.reason });
      toast.success("Foto verifikasi dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-1.5 text-sm font-bold text-fg">
          <ScanFace className="size-4" /> Verifikasi wajah Dukcapil
        </p>
        {tombol}
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-subtle">Belum pernah diverifikasi.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {rows.slice(0, 5).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <LencanaWajah hasil={r.hasil} />
              <span className="text-muted">
                {r.skor != null ? `skor ${Number(r.skor)} / ambang ${Number(r.ambang)}` : (r.pesan ?? "-")}
              </span>
              <span className="text-xs text-subtle">
                {tanggalJam(r.created_at)}
                {r.pengguna_nama ? ` · ${r.pengguna_nama}` : ""} · persetujuan {r.persetujuan_oleh === "WALI" ? `wali${r.nama_wali ? ` (${r.nama_wali})` : ""}` : "pasien"}
                {r.foto_tersedia && r.retensi_sampai ? ` · foto disimpan s.d. ${tanggal(r.retensi_sampai)}` : ""}
                {r.foto_dihapus_at ? " · foto sudah dihapus" : ""}
              </span>
              {kelola && r.foto_tersedia && (
                <span className="ml-auto flex gap-1">
                  <Button size="xs" variant="ghost" icon={<Eye />} onClick={() => setLihat(r.id)}>
                    Foto
                  </Button>
                  <Button size="xs" variant="danger-ghost" icon={<Trash2 />} loading={hapus.isPending} onClick={() => void onHapus(r)}>
                    Hapus foto
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {lihat != null && <FotoWajah id={lihat} onClose={() => setLihat(null)} />}
    </div>
  );
}
