"use client";

/**
 * UBAH DATA KUNJUNGAN (koreksi pendaftaran) — salah poli / dokter / cara masuk / keluhan.
 * PATCH /kunjungan/:id (izin pendaftaran.ubah). Aturan server:
 *  - RJ: pindah poli → nomor antrean poli lama dibatalkan & nomor baru terbit di poli tujuan;
 *    ganti dokter → antrean poli ikut pindah dokter. Dokter RJ tidak boleh dikosongkan.
 *  - Rawat inap: ruangan diubah lewat Pindah Kamar (field poli/unit tidak ditampilkan).
 *  - Kunjungan selesai / batal tidak bisa diubah.
 * Data JAMINAN (penjamin, hak kelas, No. kartu, rujukan, SEP) punya dialog tersendiri
 * "Ubah penjamin / SEP" (wajib alasan + riwayat) — tidak diduplikasi di sini.
 * Hanya field yang berubah yang dikirim.
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { toastGagal } from "@/lib/umpan-balik";
import type { ID, Kunjungan } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert } from "@/components/ui/feedback";
import { RefSelect } from "@/components/shared/ref-select";
import { useKunjungan, useUbahKunjungan } from "@/features/kunjungan/api";

type Nilai = { unit_id: ID | null; unit_nama: string; dokter_id: ID | null; dokter_nama: string; cara_masuk: string; keluhan_utama: string };
const DOKTER_PARAMS = { profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] };
const FIELDS = ["unit_id", "dokter_id", "cara_masuk", "keluhan_utama"] as const;

function awal(k: Kunjungan): Nilai {
  return { unit_id: k.unit_id, unit_nama: k.unit_nama ?? "", dokter_id: k.dokter_id, dokter_nama: k.dokter_nama ?? "", cara_masuk: k.cara_masuk ?? "DATANG_SENDIRI", keluhan_utama: k.keluhan_utama ?? "" };
}
const norm = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));

export function UbahKunjunganDialog({ kunjungan, onOpenChange }: { kunjungan: Kunjungan | null; onOpenChange: (o: boolean) => void }) {
  const ubah = useUbahKunjungan();
  const open = Boolean(kunjungan);
  // Baris daftar bisa basi → ambil detail terbaru sebagai nilai awal.
  const detail = useKunjungan(kunjungan?.id ?? null);
  const [v, setV] = useState<Nilai | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  /** Cegah PATCH ganda dari klik ganda "Simpan" (isPending baru berubah setelah render). */
  const kirim = useRef(false);
  const asal = detail.data ? awal(detail.data) : null;

  useEffect(() => {
    if (!open) {
      setV(null);
      setErr({});
    } else if (detail.data && !v) setV(awal(detail.data));
  }, [open, detail.data, v]);

  const k = detail.data ?? kunjungan;
  const set = (p: Partial<Nilai>) => setV((x) => (x ? { ...x, ...p } : x));
  const terkunci = k?.status === "SELESAI" || k?.status === "BATAL";
  // Pindah poli hanya sebelum pasien dilayani (server menolak; setelah itu lewat konsul / rujuk internal).
  const poliTerkunci = k?.jenis === "RJ" && !["MENUNGGU", "TERDAFTAR"].includes(k?.status ?? "");

  const simpan = async () => {
    if (!v || !asal || !k || terkunci || kirim.current) return;
    const body: Record<string, unknown> = {};
    for (const f of FIELDS) {
      if (k.jenis === "RI" && f === "unit_id") continue;
      if (norm(v[f]) !== norm(asal[f])) body[f] = v[f] === "" ? null : v[f];
    }
    const e: Record<string, string> = {};
    if (k.jenis !== "RI" && !v.unit_id) e.unit_id = k.jenis === "RJ" ? "Poli wajib dipilih" : "Unit wajib dipilih";
    if (k.jenis === "RJ" && !v.dokter_id) e.dokter_id = "Dokter wajib dipilih untuk rawat jalan";
    setErr(e);
    if (Object.keys(e).length) return;
    if (!Object.keys(body).length) {
      toast.info("Tidak ada perubahan");
      return onOpenChange(false);
    }
    kirim.current = true;
    try {
      await ubah.mutateAsync({ id: k.id, data: body });
      toast.success(body.unit_id !== undefined && k.jenis === "RJ" ? "Data kunjungan diperbarui — nomor antrean poli tujuan diterbitkan" : "Data kunjungan diperbarui");
      onOpenChange(false);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    } finally {
      kirim.current = false;
    }
  };

  return (
    <Modal
      onSubmit={simpan}
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={`Ubah data kunjungan${k ? ` — ${k.no_registrasi}` : ""}`}
      description={k ? `${k.pasien_nama ?? ""} · RM ${k.no_rm ?? ""}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={ubah.isPending} disabled={!v || terkunci}>
            Simpan
          </Button>
        </>
      }
    >
      {!v || !k ? (
        <p className="py-8 text-center text-sm text-muted">{detail.isError ? "Gagal memuat data kunjungan." : "Memuat…"}</p>
      ) : (
        <div className="space-y-4">
          {terkunci && <Alert tone="info">Kunjungan sudah {k.status === "BATAL" ? "dibatalkan" : "selesai"} — data pelayanan tidak dapat diubah.</Alert>}
          <FormGrid cols={2}>
            {k.jenis !== "RI" && (
              <Field label={k.jenis === "RJ" ? "Poli" : "Unit"} required error={err.unit_id} hint={k.jenis === "RJ" ? (poliTerkunci ? "Pasien sudah dilayani — pindah poli lewat konsul / rujuk internal." : "Pindah poli: nomor antrean poli baru diterbitkan otomatis.") : undefined}>
                <Combobox
                  endpoint="/master/unit/options"
                  params={{ jenis: k.jenis === "RJ" ? "POLI" : "IGD" }}
                  value={v.unit_id}
                  initialLabel={v.unit_nama}
                  disabled={terkunci || poliTerkunci}
                  clearable={false}
                  invalid={!!err.unit_id}
                  onChange={(id, o) => set({ unit_id: (id as number) ?? null, unit_nama: o?.label ?? "" })}
                />
              </Field>
            )}
            <Field label={k.jenis === "RJ" ? "Dokter" : "Dokter (opsional)"} required={k.jenis === "RJ"} error={err.dokter_id}>
              <Combobox
                endpoint="/master/nakes/options"
                params={DOKTER_PARAMS}
                value={v.dokter_id}
                initialLabel={v.dokter_nama}
                disabled={terkunci}
                clearable={k.jenis !== "RJ"}
                invalid={!!err.dokter_id}
                onChange={(id, o) => set({ dokter_id: (id as number) ?? null, dokter_nama: o?.label ?? "" })}
                placeholder="Pilih dokter"
              />
            </Field>
            <Field label="Cara masuk" error={err.cara_masuk}>
              <RefSelect kategori="CARA_MASUK" value={v.cara_masuk} disabled={terkunci} onChange={(e) => set({ cara_masuk: e.target.value || "DATANG_SENDIRI" })} />
            </Field>
            <Field label="Keluhan utama" className="sm:col-span-2" error={err.keluhan_utama}>
              <Textarea rows={2} maxLength={500} disabled={terkunci} value={v.keluhan_utama} onChange={(e) => set({ keluhan_utama: e.target.value })} />
            </Field>
          </FormGrid>
          <p className="text-xs text-muted">Penjamin, hak kelas, rujukan & SEP diubah lewat menu <b>Ubah penjamin / SEP</b> (wajib alasan & tercatat di riwayat).</p>
        </div>
      )}
    </Modal>
  );
}
