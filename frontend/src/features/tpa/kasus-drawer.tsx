"use client";

/**
 * DETAIL KASUS TPA — status GL/LOG, angka tagihan berjalan (dari kontrak/billing), pemakaian GL, dan aksi:
 * GL awal → tambahan (top-up) → LOG final (fast-track discharge, sebelum pasien pulang) → klaim (setelah
 * tagihan final). Transaksi host-to-host diputus TPA (respons/webhook/polling, atau tombol "Cek status");
 * TPA tanpa koneksi: keputusan dicatat petugas.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, FileCheck2, Printer, RefreshCw, Send, ShieldPlus, Stamp } from "lucide-react";
import { rupiah, tanggal, tanggalJam } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Drawer, Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { TanggalInput, UangInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_JENIS_TRX, LEVEL_GL, STATUS_KASUS, STATUS_TRANSAKSI, SUMBER_ANGKA, useKasus, useTpaAction, type Kasus, type Transaksi } from "./api";

type Aksi = "GL_AWAL" | "TAMBAHAN" | "FINAL" | "KLAIM";
const n = (v: string | number | null | undefined) => Number(v ?? 0);
const AKTIF = ["TERDAFTAR", "MENUNGGU", "TRIASE", "DILAYANI"];

/** Aksi yang tersedia (cermin aturan backend tpa.calc.js alasanTidakBoleh — backend tetap memeriksa). */
function aksiTersedia(k: Kasus): Aksi[] {
  if (k.status === "BATAL" || (k.transaksi ?? []).some((t) => t.status === "MENGIRIM" || t.status === "MENUNGGU")) return [];
  const out: Aksi[] = [];
  const berjalan = AKTIF.includes(k.kunjungan_status);
  if (["BARU", "GL_DITOLAK"].includes(k.status) && berjalan) out.push("GL_AWAL");
  if (k.status === "GL_DISETUJUI" && berjalan) out.push("TAMBAHAN");
  const bolehFinalTanpaGl = !(k.jenis_layanan === "RI" && Boolean(k.wajib_gl_ri));
  if (["GL_DISETUJUI", "FINAL_DITOLAK", "FINAL_DISETUJUI"].includes(k.status) || (["BARU", "GL_DITOLAK"].includes(k.status) && bolehFinalTanpaGl)) out.push("FINAL");
  if (["FINAL_DISETUJUI", "KLAIM_DITOLAK"].includes(k.status) && ["FINAL", "LUNAS"].includes(k.angka?.tagihan.status_tagihan ?? "")) out.push("KLAIM");
  return out;
}

export function KasusDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const { data: k, isLoading, error, refetch } = useKasus(id);
  const action = useTpaAction();
  const confirm = useConfirm();
  const [form, setForm] = useState<Aksi | null>(null);
  const [keputusan, setKeputusan] = useState<Transaksi | null>(null);

  const cekStatus = async (t: Transaksi) => {
    try {
      const r = (await action.mutateAsync({ path: `/tpa/transaksi/${t.id}/cek-status` })) as { status: string };
      toast.success(`Status: ${STATUS_TRANSAKSI[r.status as keyof typeof STATUS_TRANSAKSI]?.label ?? r.status}`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const batal = async () => {
    if (!k) return;
    const r = await confirm({ title: `Batalkan kasus ${k.no_kasus}?`, description: "GL yang sudah disetujui ikut dibatalkan ke TPA (bila koneksi mendukung).", tone: "danger", reason: true, reasonLabel: "Alasan pembatalan", reasonMinLength: 5, confirmText: "Batalkan kasus" });
    if (!r || r === true) return;
    try {
      await action.mutateAsync({ path: `/tpa/kasus/${k.id}/batal`, body: { alasan: r.reason } });
      toast.success("Kasus dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  const tersedia = k ? aksiTersedia(k) : [];
  const bolehAjukan = can("tpa.ajukan");
  const bolehKlaim = can("tpa.klaim");
  const angka = k?.angka;
  const pakai = angka?.pemakaian_gl;

  return (
    <Drawer
      open={id !== null}
      onOpenChange={onOpenChange}
      width="max-w-3xl"
      title={k ? `Kasus TPA ${k.no_kasus}` : "Kasus TPA"}
      description={k ? `${k.tpa_nama} · ${k.penjamin_nama}` : undefined}
      footer={
        k && (
          <div className="flex w-full flex-wrap items-center gap-2">
            <Button variant="ghost" icon={<RefreshCw />} onClick={() => refetch()}>
              Muat ulang
            </Button>
            <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/tpa-kasus/${k.id}`, "_blank", "noopener")}>
              Cetak ringkasan
            </Button>
            <span className="flex-1" />
            {bolehAjukan && k.status !== "BATAL" && !k.status.startsWith("KLAIM") && (
              <Button variant="danger-ghost" icon={<Ban />} onClick={batal}>
                Batalkan kasus
              </Button>
            )}
          </div>
        )
      }
    >
      {isLoading ? (
        <Skeleton className="h-64" />
      ) : error || !k ? (
        <ErrorState message="Kasus tidak dapat dimuat" error={error} onRetry={() => refetch()} />
      ) : (
        <div className="space-y-4">
          <Card>
            <CardHeader title={k.rahasia ? "Pasien rahasia" : `${k.pasien_nama} · RM ${k.no_rm}`} description={`${k.no_registrasi} · ${k.unit_nama} · ${k.jenis_layanan}`} actions={<StatusBadge status={k.status} map={STATUS_KASUS} />} />
            <DescList
              items={[
                { label: "No. peserta / polis", value: k.no_peserta },
                { label: "Mode", value: k.mode === "MANUAL" ? <Badge tone="neutral">Manual (portal/email TPA)</Badge> : <Badge tone="info">Host-to-host {k.slot_integrasi}</Badge> },
                { label: "GL disetujui", value: n(k.nilai_gl) ? `${rupiah(k.nilai_gl)}${k.ref_gl_tpa ? ` · ${k.ref_gl_tpa}` : ""}` : "-" },
                { label: "LOG final", value: k.nilai_final != null ? `${rupiah(k.nilai_final)}${k.ref_final_tpa ? ` · ${k.ref_final_tpa}` : ""}` : "-" },
                { label: "Klaim", value: k.nilai_klaim != null ? `${rupiah(k.nilai_klaim)}${k.ref_klaim_tpa ? ` · ${k.ref_klaim_tpa}` : ""}` : "-" },
                { label: "Rencana pulang", value: k.order_pulang_at ? `Order pulang ${tanggalJam(k.order_pulang_at)}` : k.estimasi_pulang ? `Estimasi ${tanggal(k.estimasi_pulang)}` : "-" },
              ]}
            />
            {k.status === "BATAL" && k.alasan_batal && <Alert tone="warning" className="mt-3">Dibatalkan: {k.alasan_batal}</Alert>}
          </Card>

          {angka && (
            <Card>
              <CardHeader title="Angka penjaminan" description={SUMBER_ANGKA[angka.tagihan.sumber] ?? angka.tagihan.sumber} />
              <DescList
                cols={3}
                items={[
                  { label: "Total tagihan", value: rupiah(angka.tagihan.total) },
                  { label: "Tanggungan penjamin", value: rupiah(angka.tagihan.tanggungan) },
                  { label: "Bagian pasien", value: rupiah(angka.tagihan.bagian_pasien) },
                  { label: "Risk sharing (POJK 36/2025)", value: rupiah(angka.tagihan.risk_sharing) },
                  { label: "Pemakaian GL", value: pakai ? <Badge tone={LEVEL_GL[pakai.level].tone}>{pakai.persen != null ? `${pakai.persen}% · ` : ""}{LEVEL_GL[pakai.level].label}</Badge> : "-" },
                  { label: "Saran tambahan", value: pakai?.saran_tambahan ? rupiah(pakai.saran_tambahan) : "-" },
                ]}
              />
              {angka.selisih_terhadap_final != null && angka.selisih_terhadap_final > 0 && (
                <Alert tone="warning" className="mt-3" title="Tanggungan melebihi LOG final">
                  Tanggungan tagihan {rupiah(angka.selisih_terhadap_final)} di atas LOG final. Ajukan revisi LOG final sebelum tagihan difinalkan, atau sesuaikan tanggungan penjamin di kasir (selisih menjadi bagian pasien).
                </Alert>
              )}
              {angka.tagihan.peringatan.map((p) => (
                <Alert key={p} tone="info" className="mt-3">
                  {p}
                </Alert>
              ))}
            </Card>
          )}

          {(bolehAjukan || bolehKlaim) && tersedia.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {bolehAjukan && tersedia.includes("GL_AWAL") && <Button icon={<ShieldPlus />} onClick={() => setForm("GL_AWAL")}>Ajukan GL awal</Button>}
              {bolehAjukan && tersedia.includes("TAMBAHAN") && <Button variant={pakai && pakai.level !== "AMAN" ? "primary" : "outline"} icon={<ShieldPlus />} onClick={() => setForm("TAMBAHAN")}>Ajukan tambahan GL</Button>}
              {bolehAjukan && tersedia.includes("FINAL") && <Button variant="secondary" icon={<FileCheck2 />} onClick={() => setForm("FINAL")}>{k.status === "FINAL_DISETUJUI" ? "Revisi LOG final" : "Ajukan LOG final"}</Button>}
              {bolehKlaim && tersedia.includes("KLAIM") && <Button variant="success" icon={<Send />} onClick={() => setForm("KLAIM")}>Kirim klaim</Button>}
            </div>
          )}
          {k.status === "FINAL_DISETUJUI" && !["FINAL", "LUNAS"].includes(angka?.tagihan.status_tagihan ?? "") && (
            <Alert tone="success">LOG final sudah disetujui — pasien dapat dipulangkan. Klaim dikirim setelah tagihan difinalkan di kasir.</Alert>
          )}

          <Card>
            <CardHeader title="Riwayat pengajuan" />
            {(k.transaksi ?? []).length === 0 ? (
              <p className="text-sm text-muted">Belum ada pengajuan.</p>
            ) : (
              <ul className="divide-y divide-border">
                {(k.transaksi ?? []).map((t) => (
                  <li key={t.id} className="flex flex-wrap items-start gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{LABEL_JENIS_TRX[t.jenis]}</span>
                        <StatusBadge status={t.status} map={STATUS_TRANSAKSI} />
                        <span className="text-xs text-muted">{t.ref_rs}</span>
                      </div>
                      <div className="mt-1 text-muted">
                        Diajukan {rupiah(t.nilai_diajukan)}
                        {t.nilai_disetujui != null && <> · disetujui <b className="text-fg">{rupiah(t.nilai_disetujui)}</b></>}
                        {t.ref_tpa && <> · ref TPA {t.ref_tpa}</>}
                      </div>
                      <div className="text-xs text-subtle">
                        {tanggalJam(t.diajukan_at)} {t.diajukan_oleh ? `oleh ${t.diajukan_oleh}` : ""}
                        {t.diputus_at && ` · diputus ${tanggalJam(t.diputus_at)} (${t.diputus_sumber ?? "-"})`}
                      </div>
                      {t.pesan && <div className="mt-1 text-xs">{t.pesan}</div>}
                    </div>
                    {t.sumber === "TPA" && ["MENGIRIM", "MENUNGGU"].includes(t.status) && (bolehAjukan || bolehKlaim) && (
                      <Button size="sm" variant="outline" icon={<RefreshCw />} loading={action.isPending} onClick={() => cekStatus(t)}>
                        Cek status
                      </Button>
                    )}
                    {t.sumber === "MANUAL" && t.status === "MENUNGGU" && (t.jenis === "KLAIM" ? bolehKlaim : bolehAjukan) && (
                      <Button size="sm" variant="secondary" icon={<Stamp />} onClick={() => setKeputusan(t)}>
                        Catat keputusan
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {form && <FormPengajuan kasus={k} aksi={form} onClose={() => setForm(null)} />}
          {keputusan && <FormKeputusan transaksi={keputusan} onClose={() => setKeputusan(null)} />}
        </div>
      )}
    </Drawer>
  );
}

const JUDUL: Record<Aksi, string> = { GL_AWAL: "Ajukan GL / LOG awal", TAMBAHAN: "Ajukan tambahan GL", FINAL: "Ajukan LOG final", KLAIM: "Kirim klaim ke TPA" };
const PATH: Record<Aksi, string> = { GL_AWAL: "gl-awal", TAMBAHAN: "tambahan", FINAL: "final", KLAIM: "klaim" };

function FormPengajuan({ kasus: k, aksi, onClose }: { kasus: Kasus; aksi: Aksi; onClose: () => void }) {
  const action = useTpaAction();
  const angka = k.angka;
  const [estimasi, setEstimasi] = useState<number | "">(angka?.estimasi_biaya?.total_maks || angka?.tagihan.total || "");
  const [tambahan, setTambahan] = useState<number | "">(angka?.pemakaian_gl.saran_tambahan || "");
  const [alasan, setAlasan] = useState("");
  const [tglPulang, setTglPulang] = useState(k.estimasi_pulang?.slice(0, 10) ?? "");
  const [catatan, setCatatan] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});

  const kirim = async () => {
    const g: Record<string, string> = {};
    if (aksi === "GL_AWAL" && !(Number(estimasi) > 0)) g.estimasi_biaya = "Isi estimasi biaya (> 0)";
    if (aksi === "TAMBAHAN" && !(Number(tambahan) > 0)) g.nilai_tambahan = "Isi nilai tambahan (> 0)";
    if (aksi === "TAMBAHAN" && !alasan.trim()) g.alasan = "Alasan wajib diisi";
    setGalat(g);
    if (Object.keys(g).length) return;
    const body =
      aksi === "GL_AWAL"
        ? { estimasi_biaya: estimasi, estimasi_id: angka?.estimasi_biaya?.id ?? null, catatan }
        : aksi === "TAMBAHAN"
          ? { nilai_tambahan: tambahan, alasan }
          : aksi === "FINAL"
            ? { tanggal_pulang: tglPulang || null, catatan }
            : { catatan };
    try {
      const r = (await action.mutateAsync({ path: `/tpa/kasus/${k.id}/${PATH[aksi]}`, body })) as { status: string; manual?: boolean; pesan?: string | null };
      if (r.manual) toast.success("Pengajuan dicatat. Isi keputusan TPA setelah diterima dari portal/email TPA.");
      else toast.success(`${JUDUL[aksi]}: ${STATUS_TRANSAKSI[r.status as keyof typeof STATUS_TRANSAKSI]?.label ?? r.status}${r.pesan ? ` — ${r.pesan}` : ""}`);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={JUDUL[aksi]}
      description={`${k.tpa_nama} · ${k.penjamin_nama}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button loading={action.isPending} onClick={kirim}>
            {k.mode === "MANUAL" ? "Catat pengajuan" : "Kirim ke TPA"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {aksi === "GL_AWAL" && (
          <>
            <Field label="Estimasi biaya pelayanan" required error={galat.estimasi_biaya} hint={angka?.estimasi_biaya ? `Estimasi biaya ${angka.estimasi_biaya.no_estimasi}: ${rupiah(angka.estimasi_biaya.total_min)} – ${rupiah(angka.estimasi_biaya.total_maks)}` : "Nilai GL yang diajukan dihitung dari plafon kontrak & risk sharing"}>
              <UangInput value={estimasi} onChange={setEstimasi} invalid={Boolean(galat.estimasi_biaya)} />
            </Field>
            <Field label="Catatan">
              <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
            </Field>
          </>
        )}
        {aksi === "TAMBAHAN" && (
          <>
            <Alert tone="info">
              Tanggungan berjalan {rupiah(angka?.tagihan.tanggungan)} dari GL {rupiah(k.nilai_gl)}
              {angka?.pemakaian_gl.persen != null ? ` (${angka.pemakaian_gl.persen}%)` : ""}.
            </Alert>
            <FormGrid cols={1}>
              <Field label="Nilai tambahan" required error={galat.nilai_tambahan} hint="Bawaan = saran agar pemakaian kembali di bawah ambang">
                <UangInput value={tambahan} onChange={setTambahan} invalid={Boolean(galat.nilai_tambahan)} />
              </Field>
              <Field label="Alasan / perkembangan klinis" required error={galat.alasan}>
                <Textarea rows={3} value={alasan} onChange={(e) => setAlasan(e.target.value)} maxLength={500} invalid={Boolean(galat.alasan)} />
              </Field>
            </FormGrid>
          </>
        )}
        {aksi === "FINAL" && (
          <>
            <Alert tone="info" title="Fast-track discharge">
              LOG final diajukan sebelum pasien pulang dengan nilai tanggungan tagihan berjalan {rupiah(angka?.tagihan.tanggungan)} (total {rupiah(angka?.tagihan.total)}, bagian pasien {rupiah(angka?.tagihan.bagian_pasien)}). Pastikan semua tindakan, obat & kamar sudah masuk tagihan.
            </Alert>
            <Field label="Rencana tanggal pulang">
              <TanggalInput value={tglPulang} onChange={setTglPulang} />
            </Field>
            <Field label="Catatan">
              <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
            </Field>
          </>
        )}
        {aksi === "KLAIM" && (
          <>
            <Alert tone="info">
              Klaim {rupiah(angka?.tagihan.tanggungan)} atas tagihan {angka?.tagihan.no_tagihan} (LOG final {rupiah(k.nilai_final)}). Rincian item tagihan ikut dikirim.
            </Alert>
            <Field label="Catatan">
              <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}

function FormKeputusan({ transaksi: t, onClose }: { transaksi: Transaksi; onClose: () => void }) {
  const action = useTpaAction();
  const [status, setStatus] = useState<"DISETUJUI" | "DITOLAK">("DISETUJUI");
  const [ref, setRef] = useState("");
  const [nilai, setNilai] = useState<number | "">(n(t.nilai_diajukan) || "");
  const [catatan, setCatatan] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const wajibRef = ["GL_AWAL", "FINAL"].includes(t.jenis);
  const simpan = async () => {
    const g: Record<string, string> = {};
    if (status === "DISETUJUI" && nilai === "") g.nilai_disetujui = "Nilai disetujui wajib diisi";
    if (status === "DISETUJUI" && wajibRef && !ref.trim()) g.ref_tpa = "No. GL/LOG dari TPA wajib diisi";
    if (status === "DITOLAK" && catatan.trim().length < 3) g.catatan = "Alasan penolakan wajib diisi";
    setGalat(g);
    if (Object.keys(g).length) return;
    try {
      await action.mutateAsync({ path: `/tpa/transaksi/${t.id}/keputusan`, body: { status, ref_tpa: ref || null, nilai_disetujui: status === "DISETUJUI" ? nilai : null, catatan: catatan || null } });
      toast.success("Keputusan TPA dicatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Keputusan TPA — ${LABEL_JENIS_TRX[t.jenis]}`}
      description={`${t.ref_rs} · diajukan ${rupiah(t.nilai_diajukan)}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button loading={action.isPending} onClick={simpan}>
            Simpan keputusan
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Keputusan" required>
          <Select value={status} onChange={(e) => setStatus(e.target.value as "DISETUJUI" | "DITOLAK")} options={[{ value: "DISETUJUI", label: "Disetujui" }, { value: "DITOLAK", label: "Ditolak" }]} />
        </Field>
        <Field label="No. GL / LOG / klaim dari TPA" required={status === "DISETUJUI" && wajibRef} error={galat.ref_tpa}>
          <Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} invalid={Boolean(galat.ref_tpa)} />
        </Field>
        {status === "DISETUJUI" && (
          <Field label="Nilai disetujui" required error={galat.nilai_disetujui}>
            <UangInput value={nilai} onChange={setNilai} invalid={Boolean(galat.nilai_disetujui)} />
          </Field>
        )}
        <Field label={status === "DITOLAK" ? "Alasan penolakan" : "Catatan"} required={status === "DITOLAK"} error={galat.catatan} className="sm:col-span-2">
          <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} invalid={Boolean(galat.catatan)} />
        </Field>
      </FormGrid>
    </Modal>
  );
}
