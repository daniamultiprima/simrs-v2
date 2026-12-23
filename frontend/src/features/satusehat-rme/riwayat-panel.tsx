"use client";

/**
 * PANEL "RIWAYAT SATUSEHAT" DI RME (N3-17) — baca-saja, terpisah dari data lokal.
 *
 * Data dibaca LANGSUNG dari SATUSEHAT Platform hanya bila: integrasi aktif + dasar akses terisi, pasien
 * ber-IHS, dan ada persetujuan pasien yang berlaku. Pembacaan adalah AKSI EKSPLISIT (tombol) karena setiap
 * pembacaan dicatat (log akses riwayat + log akses RM). Hasil tidak disimpan & tidak dicampur dengan data
 * RS: setiap entri diberi label sumber ("Dikirim RS ini" / "Fasyankes lain").
 */
import { useState } from "react";
import { toast } from "sonner";
import { CloudDownload, Database, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Checkbox, Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import type { KunjunganDetail } from "@/features/rme/types";
import { CARA_PERSETUJUAN, bacaRiwayat, useSsRmeAction, useStatusRiwayat, type EntriRiwayat, type HasilRiwayat, type ResourceRiwayat } from "./api";
import { PersetujuanDialog } from "./persetujuan-dialog";

const STATUS_KLINIS: Record<string, string> = { active: "aktif", resolved: "sembuh", inactive: "tidak aktif", remission: "remisi", recurrence: "kambuh", completed: "selesai", stopped: "dihentikan", "entered-in-error": "salah input", finished: "selesai", cancelled: "batal", final: "final", preliminary: "sementara" };

function Rincian({ e }: { e: EntriRiwayat }) {
  const r = e.rincian as Record<string, unknown>;
  const teks: string[] = [];
  if (e.resourceType === "Encounter") {
    const p = r.penyedia as { display?: string | null; reference?: string | null } | null;
    if (p?.display || p?.reference) teks.push(`Fasyankes: ${p.display ?? p.reference}`);
    if (Array.isArray(r.lokasi) && r.lokasi.length) teks.push(`Lokasi: ${(r.lokasi as string[]).join(", ")}`);
    if (r.selesai) teks.push(`Selesai: ${tanggalJam(String(r.selesai))}`);
  }
  if (e.resourceType === "AllergyIntolerance") {
    if (Array.isArray(r.kategori) && r.kategori.length) teks.push(`Kategori: ${(r.kategori as string[]).join(", ")}`);
    if (r.kekritisan) teks.push(`Kekritisan: ${String(r.kekritisan)}`);
    if (Array.isArray(r.reaksi) && r.reaksi.length) teks.push(`Reaksi: ${(r.reaksi as string[]).join(", ")}`);
  }
  if ((e.resourceType === "MedicationRequest" || e.resourceType === "MedicationStatement") && r.aturan_pakai) teks.push(`Aturan pakai: ${String(r.aturan_pakai)}`);
  if (e.resourceType === "Immunization" && r.dosis_ke) teks.push(`Dosis ke-${String(r.dosis_ke)}`);
  if (e.resourceType === "Composition") {
    const bagian = (r.bagian as { judul: string | null; teks: string | null }[] | undefined) ?? [];
    return (
      <div className="mt-1 space-y-1">
        {Array.isArray(r.penulis) && (r.penulis as string[]).length > 0 && <p className="text-xs text-muted">Penulis: {(r.penulis as string[]).join(", ")}</p>}
        {bagian.filter((b) => b.teks).map((b, i) => (
          <div key={i} className="text-xs">
            <p className="font-semibold">{b.judul ?? "Bagian"}</p>
            <p className="whitespace-pre-wrap">{b.teks}</p>
          </div>
        ))}
      </div>
    );
  }
  return teks.length ? <p className="mt-0.5 text-xs text-muted">{teks.join(" · ")}</p> : null;
}

export function RiwayatSatusehatPanel({ kunjungan }: { kunjungan: KunjunganDetail }) {
  const { can } = useAuth();
  const st = useStatusRiwayat(kunjungan.id);
  const action = useSsRmeAction();
  const [hasil, setHasil] = useState<HasilRiwayat | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [pilih, setPilih] = useState<ResourceRiwayat[] | null>(null);
  const [catat, setCatat] = useState(false);
  const [cabut, setCabut] = useState<string | null>(null);

  if (st.isLoading) return <Spinner />;
  if (st.error) return <ErrorState message={errorMessage(st.error)} onRetry={() => st.refetch()} />;
  const s = st.data!;
  const dipilih = pilih ?? s.resource;
  const p = s.persetujuan;

  const baca = async () => {
    if (!dipilih.length) return toast.error("Pilih minimal satu jenis data");
    setMemuat(true);
    try {
      const r = await bacaRiwayat(kunjungan.id, dipilih);
      setHasil(r);
      if (r.status !== "BERHASIL") toast.warning(r.status === "GAGAL" ? "Riwayat gagal dibaca dari SATUSEHAT" : "Sebagian riwayat gagal dibaca");
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemuat(false);
    }
  };
  const kirimCabut = async () => {
    if (!p || !cabut || cabut.trim().length < 3) return toast.error("Alasan minimal 3 karakter");
    try {
      await action.mutateAsync({ path: `/persetujuan/${p.id}/cabut`, body: { alasan: cabut.trim() } });
      toast.success("Persetujuan dicabut");
      setCabut(null);
      setHasil(null);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Riwayat SATUSEHAT (lintas fasyankes)"
          description="Ringkasan dari SATUSEHAT Platform — baca-saja, tidak disimpan, tidak tercampur data RS ini. Setiap pembacaan tercatat."
          icon={<Database />}
        />
        <div className="space-y-3 text-sm">
          {p ? (
            <Alert tone="success" title="Persetujuan pasien berlaku">
              <span className="block">
                {CARA_PERSETUJUAN[p.cara]} · {p.keterangan} · berlaku s.d. {tanggal(p.berlaku_sampai)} · dicatat {p.dicatat_oleh}
              </span>
              {p.ss_consent_status && (
                <span className="mt-1 block text-xs">
                  Consent SATUSEHAT (OPT-IN):{" "}
                  <b>{p.ss_consent_status === "TERKIRIM" ? "tercatat di SATUSEHAT" : p.ss_consent_status === "GAGAL" ? "gagal dikirim" : "tidak dikirim"}</b>
                  {p.ss_consent_pesan ? ` — ${p.ss_consent_pesan}` : ""}
                </span>
              )}
              {can("satusehat_rme.persetujuan") && (
                <Button size="sm" variant="danger-ghost" className="mt-2" onClick={() => setCabut("")}>
                  Cabut persetujuan
                </Button>
              )}
            </Alert>
          ) : (
            <Alert tone="warning" title="Belum ada persetujuan pasien">
              Riwayat SATUSEHAT hanya dapat dibaca atas persetujuan pasien.
              {can("satusehat_rme.persetujuan") && (
                <Button size="sm" className="mt-2 block" icon={<ShieldCheck />} onClick={() => setCatat(true)}>
                  Catat persetujuan pasien
                </Button>
              )}
            </Alert>
          )}
          {s.kendala.filter((k) => !k.startsWith("Belum ada persetujuan")).map((k) => (
            <Alert key={k} tone="warning">{k}</Alert>
          ))}
          {s.siap && (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {s.resource.map((r) => (
                  <Checkbox key={r} label={s.label_resource[r]} checked={dipilih.includes(r)} onChange={(e) => setPilih(e.target.checked ? [...dipilih, r] : dipilih.filter((x) => x !== r))} />
                ))}
              </div>
              <Button icon={<CloudDownload />} loading={memuat} onClick={baca}>
                Baca riwayat dari SATUSEHAT
              </Button>
              <p className="text-xs text-muted">Dasar akses: {s.dasar_akses} · IHS pasien {s.ihs_number}</p>
            </>
          )}
        </div>
      </Card>

      {hasil && (
        <Card>
          <CardHeader title="Hasil pembacaan" description={`${hasil.sumber} · dibaca ${tanggalJam(hasil.dibaca_at)}`} icon={<ShieldAlert />} actions={<Button size="sm" variant="ghost" icon={<XCircle />} onClick={() => setHasil(null)}>Tutup</Button>} />
          <div className="space-y-5">
            {(Object.entries(hasil.hasil) as [ResourceRiwayat, NonNullable<HasilRiwayat["hasil"][ResourceRiwayat]>][]).map(([tipe, h]) => (
              <section key={tipe}>
                <p className="mb-2 flex flex-wrap items-center gap-2 font-semibold">
                  {s.label_resource[tipe]}
                  {!h.galat && <Badge>{h.entri.length}{h.terpotong ? "+" : ""}</Badge>}
                  {h.terpotong && <span className="text-xs font-normal text-muted">hasil terpotong — hanya halaman pertama</span>}
                </p>
                {!h.galat && (h.disembunyikan ?? 0) > 0 && (
                  <p className="mb-2 text-xs text-warning">
                    {h.disembunyikan} entri dari fasyankes lain disembunyikan SATUSEHAT (aturan persetujuan/privasi Kemenkes). Data terbuka setelah
                    persetujuan pasien tercatat di SATUSEHAT dan kredensial RS mendapat hak akses riwayat dari Kemenkes.
                  </p>
                )}
                {h.galat ? (
                  <Alert tone="danger">{h.galat}</Alert>
                ) : !h.entri.length ? (
                  <p className="text-xs text-muted">Tidak ada data.</p>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {h.entri.map((e) => (
                      <li key={e.id} className="p-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium">{e.judul ?? "(tanpa nama)"}</p>
                            {e.kode?.code && <p className="font-mono text-[11px] text-muted">{e.kode.code}{e.kode.display && e.kode.display !== e.judul ? ` · ${e.kode.display}` : ""}</p>}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {e.status && <Badge>{STATUS_KLINIS[e.status] ?? e.status}</Badge>}
                            <Badge tone={e.sumber === "RS_INI" ? "info" : "warning"}>{e.sumber === "RS_INI" ? "Dikirim RS ini" : "Fasyankes lain"}</Badge>
                            <span className="text-xs text-muted">{e.tanggal ? tanggal(e.tanggal) : "-"}</span>
                          </div>
                        </div>
                        <Rincian e={e} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
            {!Object.keys(hasil.hasil).length && <EmptyState title="Tidak ada data" />}
          </div>
        </Card>
      )}

      <PersetujuanDialog pasienId={Number(kunjungan.pasien_id)} pasienNama={kunjungan.pasien_nama} open={catat} onClose={() => setCatat(false)} />
      <Modal
        open={cabut !== null}
        onOpenChange={(o) => !o && setCabut(null)}
        title="Cabut persetujuan pasien"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCabut(null)}>Batal</Button>
            <Button variant="danger" loading={action.isPending} onClick={kirimCabut}>Cabut</Button>
          </>
        }
      >
        <Field label="Alasan" required>
          <Input value={cabut ?? ""} onChange={(e) => setCabut(e.target.value)} maxLength={255} placeholder="mis. Pasien menarik persetujuan" />
        </Field>
      </Modal>
    </div>
  );
}
