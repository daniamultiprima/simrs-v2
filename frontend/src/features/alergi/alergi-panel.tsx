"use client";

/**
 * PANEL ALERGI TERSTRUKTUR — dipakai di detail pasien (tab "Alergi") dan ruang kerja RME
 * (laci dari banner alergi di kepala pasien).
 *
 *  - Daftar alergi BERLAKU (aktif & belum disangkal) — kritikalitas, keparahan, kode, manifestasi
 *  - Status kajian: "Tidak ada alergi diketahui" (NKA) / belum dikaji
 *  - Tambah / ubah (alergi.catat), konfirmasi / sangkal / salah input / nonaktif (alergi.verifikasi)
 *  - Riwayat: baris yang disangkal, salah input, tidak aktif, sembuh (beserta alasan) + jejak audit
 */
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CircleCheck, History, Pencil, Plus, ShieldCheck, ShieldQuestion, TriangleAlert } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useConfirm } from "@/components/ui/confirm";
import { toastGagal } from "@/lib/umpan-balik";
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/input";
import { CollapsibleSection } from "@/components/ui/field";
import {
  alergiBerlaku,
  alergiKritis,
  LABEL_KATEGORI,
  LABEL_KEPARAHAN,
  LABEL_KRITIKALITAS,
  LABEL_SUMBER,
  STATUS_KLINIS,
  STATUS_VERIFIKASI,
  SUMBER_INPUT,
  useAlergiPasien,
  useJejakAlergi,
  useStatusAlergi,
  useTidakAdaAlergi,
  type AlergiItem,
} from "./api";
import { AlergiForm } from "./alergi-form";
import { AlergiStatusDialog, aksiStatus } from "./alergi-status-dialog";
import { IZIN_LIHAT_ALERGI } from "./izin";


/** Bingkai panel: kartu (detail pasien) atau polos (di dalam laci RME). */
function Bingkai({ bare, children }: { bare: boolean; children: ReactNode }) {
  return bare ? <div className="space-y-4">{children}</div> : <Card>{children}</Card>;
}

export function AlergiPanel({ pasienId, kunjunganId, bare = false }: { pasienId: number; kunjunganId?: number | null; bare?: boolean }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const q = useAlergiPasien(pasienId, can(...IZIN_LIHAT_ALERGI));
  const tidakAda = useTidakAdaAlergi(pasienId);
  const statusMut = useStatusAlergi(pasienId);
  const [form, setForm] = useState<{ alergi: AlergiItem | null } | null>(null);
  const [status, setStatus] = useState<{ alergi: AlergiItem; awal?: string } | null>(null);
  const [nka, setNka] = useState(false);
  const [sumberNka, setSumberNka] = useState<"PASIEN" | "KELUARGA" | "RUJUKAN" | "REKAM_MEDIS" | "PETUGAS">("PASIEN");
  const [jejak, setJejak] = useState<AlergiItem | null>(null);
  const bolehCatat = can("alergi.catat");
  const bolehVerifikasi = can("alergi.verifikasi");

  if (!can(...IZIN_LIHAT_ALERGI)) {
    return (
      <Bingkai bare={bare}>
        <Alert tone="info" title="Tidak ada akses">Akun Anda tidak memiliki izin melihat data alergi pasien (alergi.lihat).</Alert>
      </Bingkai>
    );
  }
  if (q.isLoading) return <Bingkai bare={bare}><Spinner label="Memuat data alergi…" /></Bingkai>;
  if (q.error || !q.data) return <Bingkai bare={bare}><ErrorState message={errorMessage(q.error)} error={q.error} onRetry={q.refetch} /></Bingkai>;

  const { items, kajian, ringkasan } = q.data;
  const berlaku = items.filter(alergiBerlaku);
  const riwayat = items.filter((a) => !alergiBerlaku(a));

  const konfirmasiCepat = async (a: AlergiItem) => {
    if (!(await confirm({ title: `Konfirmasi alergi "${a.nama_zat}"?`, description: "Alergi ditandai terverifikasi atas nama Anda.", confirmText: "Konfirmasi" }))) return;
    try {
      await statusMut.mutateAsync({ id: a.id, body: { status_verifikasi: "TERKONFIRMASI" } });
      toast.success("Alergi dikonfirmasi");
    } catch (e) {
      toastGagal(e);
    }
  };

  const simpanNka = async () => {
    try {
      await tidakAda.mutateAsync({ sumber: sumberNka });
      toast.success("Tercatat: tidak ada alergi yang diketahui");
      setNka(false);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Bingkai bare={bare}>
      <CardHeader
        icon={<TriangleAlert />}
        title="Alergi & Intoleransi"
        description="Sumber data CDSS resep, gelang/label pasien, dan SATUSEHAT (AllergyIntolerance)."
        actions={
          bolehCatat && (
            <>
              {berlaku.length === 0 && (
                <Button size="sm" variant="outline" icon={<CircleCheck />} onClick={() => setNka(true)}>
                  Tidak ada alergi
                </Button>
              )}
              <Button size="sm" icon={<Plus />} onClick={() => setForm({ alergi: null })}>
                Tambah alergi
              </Button>
            </>
          )
        }
      />

      {berlaku.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          <Badge tone="danger">{ringkasan.berlaku} alergi berlaku</Badge>
          {ringkasan.kritis > 0 && <Badge tone="danger" dot>{ringkasan.kritis} kritis / berat</Badge>}
          {ringkasan.belum_terverifikasi > 0 && <Badge tone="warning">{ringkasan.belum_terverifikasi} belum terverifikasi</Badge>}
          {ringkasan.belum_berkode > 0 && <Badge tone="info">{ringkasan.belum_berkode} belum berkode</Badge>}
        </div>
      ) : kajian ? (
        <Alert tone="success" title="Tidak ada alergi yang diketahui (NKA)">
          Dikaji {tanggalJam(kajian.dikaji_at)}
          {kajian.dikaji_nama ? ` oleh ${kajian.dikaji_nama}` : ""} · sumber: {LABEL_SUMBER[kajian.sumber] ?? kajian.sumber}
        </Alert>
      ) : (
        <Alert tone="warning" title="Status alergi belum dikaji">
          Tanyakan riwayat alergi obat, makanan, dan lingkungan. Catat alerginya, atau tandai &quot;Tidak ada alergi&quot; bila pasien/keluarga menyatakan tidak ada.
        </Alert>
      )}

      {berlaku.length > 0 && (
        <ul className="mt-3 space-y-3">
          {berlaku.map((a) => (
            <AlergiBaris
              key={a.id}
              a={a}
              aksi={
                <>
                  {bolehVerifikasi && a.status_verifikasi === "BELUM_TERKONFIRMASI" && (
                    <Button size="xs" variant="secondary" icon={<ShieldCheck />} onClick={() => konfirmasiCepat(a)}>
                      Konfirmasi
                    </Button>
                  )}
                  {bolehCatat && (
                    <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => setForm({ alergi: a })}>
                      Ubah
                    </Button>
                  )}
                  {bolehVerifikasi && aksiStatus(a).length > 0 && (
                    <Button size="xs" variant="ghost" icon={<ShieldQuestion />} onClick={() => setStatus({ alergi: a, awal: "sangkal" })}>
                      Status…
                    </Button>
                  )}
                  {can("audit.lihat") && (
                    <Button size="xs" variant="ghost" icon={<History />} onClick={() => setJejak(a)}>
                      Jejak
                    </Button>
                  )}
                </>
              }
            />
          ))}
        </ul>
      )}

      {riwayat.length > 0 && (
        <CollapsibleSection className="mt-4" title="Riwayat (disangkal, salah input, tidak aktif, sembuh)" badge={<Badge>{riwayat.length}</Badge>}>
          <ul className="space-y-3">
            {riwayat.map((a) => (
              <AlergiBaris
                key={a.id}
                a={a}
                redup
                aksi={
                  <>
                    {bolehVerifikasi && aksiStatus(a).length > 0 && (
                      <Button size="xs" variant="ghost" icon={<ShieldQuestion />} onClick={() => setStatus({ alergi: a })}>
                        Status…
                      </Button>
                    )}
                    {can("audit.lihat") && (
                      <Button size="xs" variant="ghost" icon={<History />} onClick={() => setJejak(a)}>
                        Jejak
                      </Button>
                    )}
                  </>
                }
              />
            ))}
          </ul>
        </CollapsibleSection>
      )}

      {items.length === 0 && !kajian && !bolehCatat && <EmptyState title="Belum ada data alergi" description="Hubungi perawat/dokter untuk mengkaji riwayat alergi pasien." />}

      {form && <AlergiForm open onOpenChange={(o) => !o && setForm(null)} pasienId={pasienId} kunjunganId={kunjunganId} alergi={form.alergi} />}
      {status && <AlergiStatusDialog alergi={status.alergi} pasienId={pasienId} awal={status.awal} onClose={() => setStatus(null)} />}
      {jejak && <JejakDialog alergi={jejak} onClose={() => setJejak(null)} />}

      <Modal
        open={nka}
        onOpenChange={setNka}
        size="sm"
        title="Tidak ada alergi yang diketahui"
        description="Catat bahwa pasien/keluarga menyatakan tidak memiliki alergi (NKA). Status ini otomatis gugur bila kelak ada alergi dicatat."
        onSubmit={simpanNka}
        footer={
          <>
            <Button variant="outline" onClick={() => setNka(false)}>
              Batal
            </Button>
            <Button type="submit" loading={tidakAda.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        <label className="text-[13px] font-semibold" htmlFor="sumber-nka">
          Sumber informasi
        </label>
        <Select id="sumber-nka" className="mt-1.5" value={sumberNka} onChange={(e) => setSumberNka(e.target.value as typeof sumberNka)} options={SUMBER_INPUT} />
      </Modal>
    </Bingkai>
  );
}

function AlergiBaris({ a, aksi, redup }: { a: AlergiItem; aksi: ReactNode; redup?: boolean }) {
  const kritis = alergiKritis(a);
  const manifestasi = a.manifestasi_display?.replace(/\s*\((disorder|finding)\)$/i, "");
  return (
    <li className={cn("rounded-xl border p-3 sm:p-4", kritis && !redup ? "border-danger/40 bg-danger-soft/40" : "border-border", redup && "opacity-80")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={cn("flex flex-wrap items-center gap-2 font-bold", redup && "line-through decoration-1")}>
            {a.nama_zat}
            {a.jenis === "INTOLERANSI" && <Badge tone="info">Intoleransi</Badge>}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge>{LABEL_KATEGORI[a.kategori]}</Badge>
            <Badge tone={STATUS_VERIFIKASI[a.status_verifikasi].tone}>{STATUS_VERIFIKASI[a.status_verifikasi].label}</Badge>
            {a.status_klinis !== "AKTIF" && <Badge tone={STATUS_KLINIS[a.status_klinis].tone}>{STATUS_KLINIS[a.status_klinis].label}</Badge>}
            {a.kritikalitas && <Badge tone={a.kritikalitas === "TINGGI" ? "danger" : "neutral"}>Kritikalitas {LABEL_KRITIKALITAS[a.kritikalitas].toLowerCase()}</Badge>}
            {a.keparahan && <Badge tone={a.keparahan === "BERAT" ? "danger" : a.keparahan === "SEDANG" ? "warning" : "neutral"}>Reaksi {LABEL_KEPARAHAN[a.keparahan].toLowerCase()}</Badge>}
            {a.kode ? (
              <Badge tone="primary">
                {a.kode_sistem} {a.kode}
              </Badge>
            ) : (
              <Badge tone="warning">Belum berkode</Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">{aksi}</div>
      </div>
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
        {(a.reaksi || manifestasi) && <Baris label="Reaksi">{[manifestasi, a.reaksi].filter(Boolean).join(" — ")}</Baris>}
        {a.kode_display && <Baris label="Kode">{a.kode_display}</Baris>}
        {a.barang_nama && <Baris label="Obat formularium">{a.barang_nama}</Baris>}
        {a.kelas_silang && <Baris label="Kelas reaksi silang">{a.kelas_silang.toLowerCase().replace(/_/g, " ")}</Baris>}
        {(a.onset_tanggal || a.onset_teks) && <Baris label="Onset">{[a.onset_tanggal && tanggal(a.onset_tanggal), a.onset_teks].filter(Boolean).join(" · ")}</Baris>}
        <Baris label="Dicatat">
          {tanggalJam(a.created_at)}
          {a.dicatat_nama ? ` · ${a.dicatat_nama}` : ""} · sumber {LABEL_SUMBER[a.sumber]?.toLowerCase() ?? a.sumber}
        </Baris>
        {a.diverifikasi_at && (
          <Baris label={a.status_verifikasi === "TERKONFIRMASI" ? "Diverifikasi" : "Status diubah"}>
            {tanggalJam(a.diverifikasi_at)}
            {a.diverifikasi_nama ? ` · ${a.diverifikasi_nama}` : ""}
          </Baris>
        )}
        {a.alasan_ubah_status && <Baris label="Alasan">{a.alasan_ubah_status}</Baris>}
        {a.catatan && <Baris label="Catatan">{a.catatan}</Baris>}
      </dl>
    </li>
  );
}

function Baris({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="shrink-0 text-subtle">{label}:</dt>
      <dd className="min-w-0 break-words text-fg">{children}</dd>
    </div>
  );
}

const AKSI_AUDIT: Record<string, string> = { CREATE: "Dicatat", UPDATE: "Diubah", DELETE: "Dihapus" };

/** Jejak audit satu baris alergi (≤ 92 hari terakhir — batas backend /audit). */
function JejakDialog({ alergi, onClose }: { alergi: AlergiItem; onClose: () => void }) {
  // Rentang dihitung sekali saat dialog dibuka (bukan tiap render).
  const [{ dari, sampai }] = useState(() => {
    const hariIni = new Date();
    const batas = toInputDate(new Date(hariIni.getTime() - 91 * 86_400_000));
    const dibuat = alergi.created_at.slice(0, 10);
    return { dari: dibuat > batas ? dibuat : batas, sampai: toInputDate(hariIni) };
  });
  const q = useJejakAlergi(alergi.id, dari, sampai);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={`Jejak perubahan — ${alergi.nama_zat}`} description={`Audit ${tanggal(dari)} s.d. ${tanggal(sampai)} (maks. 92 hari terakhir).`}>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} error={q.error} onRetry={q.refetch} />
      ) : !q.data?.data.length ? (
        <EmptyState title="Tidak ada jejak pada rentang ini" />
      ) : (
        <ol className="space-y-3">
          {q.data.data.map((j) => (
            <li key={j.id} className="rounded-xl border border-border p-3 text-sm">
              <p className="font-semibold">
                {AKSI_AUDIT[j.aksi] ?? j.aksi} · {tanggalJam(j.created_at)}
                <span className="font-normal text-muted"> · {j.pengguna_nama ?? j.pengguna_username ?? "Sistem"}</span>
              </p>
              <RingkasData data={j.data} />
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}

const LABEL_KOLOM: Record<string, string> = {
  status_verifikasi: "Verifikasi", status_klinis: "Status klinis", alasan: "Alasan", nama_zat: "Zat", kategori: "Kategori", reaksi: "Reaksi", keparahan: "Keparahan",
  kritikalitas: "Kritikalitas", kode: "Kode", kode_sistem: "Sistem kode", manifestasi_display: "Manifestasi", catatan: "Catatan", sumber: "Sumber", onset_teks: "Onset", onset_tanggal: "Tanggal onset",
};

function RingkasData({ data }: { data: unknown }) {
  let obj: Record<string, unknown> | null = null;
  if (data && typeof data === "object") obj = data as Record<string, unknown>;
  else if (typeof data === "string") {
    try {
      obj = JSON.parse(data) as Record<string, unknown>;
    } catch {
      obj = null;
    }
  }
  if (!obj) return null;
  const sebelum = obj.sebelum && typeof obj.sebelum === "object" ? (obj.sebelum as Record<string, unknown>) : null;
  const isi = Object.entries(obj).filter(([k, v]) => k in LABEL_KOLOM && v !== null && v !== undefined && v !== "");
  if (!isi.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-[13px] text-muted">
      {isi.map(([k, v]) => (
        <li key={k}>
          <span className="text-subtle">{LABEL_KOLOM[k]}:</span> {sebelum && k in sebelum ? `${String(sebelum[k])} → ` : ""}
          {String(v)}
        </li>
      ))}
    </ul>
  );
}
