"use client";

/**
 * PANEL SBAR satu pasien satu shift: data otomatis RME (beku setelah diserahkan) + isian S/B/A/R.
 *   DRAF/belum : simpan draf, isi dari draf otomatis, serahkan
 *   DISERAHKAN : tarik kembali (penyerah) · kembalikan dengan alasan · terima (akun penerima)
 *   DITERIMA   : terkunci; adendum; cetak
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ClipboardCheck, Printer, Send, Undo2, Wand2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, tanggal as fmtTanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { KATEGORI, STATUS_ST, useDetailKunjungan, type DataOtomatis, type DetailKunjungan, type ObatJadwal, type Sbar } from "./api";
import { TerimaDialog } from "./terima-dialog";

const BAGIAN: { key: keyof Sbar; label: string; hint: string }[] = [
  { key: "situation", label: "S — Situation", hint: "Identitas, diagnosis, masalah utama saat ini" },
  { key: "background", label: "B — Background", hint: "Riwayat masuk, alergi, risiko jatuh" },
  { key: "assessment", label: "A — Assessment", hint: "TTV/NEWS2, ketergantungan, evaluasi" },
  { key: "recommendation", label: "R — Recommendation", hint: "Obat jatuh tempo, tugas & order tertunda" },
];
const NEWS_TONE: Record<string, "danger" | "warning" | "success"> = { TINGGI: "danger", SEDANG: "warning", RENDAH_SEDANG: "warning", RENDAH: "success" };

function DaftarObat({ judul, items, tone }: { judul: string; items: ObatJadwal[]; tone?: "danger" | "warning" }) {
  if (!items.length) return null;
  return (
    <div>
      <p className={`text-xs font-semibold uppercase ${tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-muted"}`}>{judul}</p>
      <ul className="text-sm">
        {items.map((o, i) => (
          <li key={`${o.waktu_jadwal}-${o.nama_obat}-${i}`}>
            <span className="tabular-nums text-muted">{tanggalJam(o.waktu_jadwal)}</span> {o.nama_obat} {o.dosis ?? ""} {o.rute ?? ""} {o.is_high_alert && <Badge tone="danger">HIGH-ALERT</Badge>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RingkasanOtomatis({ d }: { d: DataOtomatis }) {
  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface-2/40 p-3 text-sm">
      <div className="flex flex-wrap gap-2">
        {d.alergi.length ? d.alergi.map((a) => <Badge key={a.nama_zat} tone="danger">Alergi: {a.nama_zat}</Badge>) : d.pasien.alergi_teks ? <Badge tone="danger">Alergi: {d.pasien.alergi_teks}</Badge> : d.pasien.alergi_nka ? <Badge>Tidak ada alergi (sudah dikaji)</Badge> : <Badge tone="warning">Status alergi belum dikaji</Badge>}
        {d.risiko_jatuh ? <Badge tone={d.risiko_jatuh.level === "TINGGI" ? "danger" : d.risiko_jatuh.level === "SEDANG" ? "warning" : "success"}>Risiko jatuh {d.risiko_jatuh.level.toLowerCase()} ({d.risiko_jatuh.skor})</Badge> : <Badge tone="warning">Risiko jatuh belum dinilai</Badge>}
        {d.ttv?.news2.skor != null && <Badge tone={NEWS_TONE[d.ttv.news2.risiko ?? ""] ?? "success"}>NEWS2 {d.ttv.news2.skor}</Badge>}
        {d.ketergantungan ? <Badge tone={KATEGORI[d.ketergantungan.kategori].tone}>Ketergantungan {KATEGORI[d.ketergantungan.kategori].label.toLowerCase()}</Badge> : <Badge tone="warning">Ketergantungan belum dinilai</Badge>}
      </div>
      <p className="text-muted">
        DPJP {d.pasien.dpjp_nama ?? "-"} · hari rawat ke-{d.pasien.hari_rawat ?? "-"} · TTV terakhir {d.ttv ? tanggalJam(d.ttv.waktu) : "belum ada"} · {d.obat.diberikan_shift_ini} dosis obat diberikan shift ini
      </p>
      <DaftarObat judul="Dosis terlambat" items={d.obat.terlambat} tone="danger" />
      <DaftarObat judul="Belum diberikan hingga akhir shift" items={d.obat.sisa_shift_ini} tone="warning" />
      <DaftarObat judul="Jatuh tempo shift berikutnya" items={d.obat.jatuh_tempo_berikut} />
      {d.penunjang_tertunda.length > 0 && (
        <p>
          <span className="font-semibold">Order penunjang belum selesai:</span> {d.penunjang_tertunda.map((o) => `${o.jenis} ${o.no_order} (${o.status.toLowerCase()})`).join("; ")}
        </p>
      )}
      {d.konsul_tertunda.length > 0 && (
        <p>
          <span className="font-semibold">Konsul belum dijawab:</span> {d.konsul_tertunda.map((k) => k.tujuan).join("; ")}
        </p>
      )}
      {d.tugas_tertunda.length > 0 && (
        <p>
          <span className="font-semibold">Intervensi keperawatan belum dilaksanakan shift ini:</span> {d.tugas_tertunda.map((t) => t.diagnosa).join("; ")}
        </p>
      )}
      <p className="text-xs text-muted">Data otomatis disusun {tanggalJam(d.disusun_at)}.</p>
    </div>
  );
}

export function SbarPanel({ kunjunganId, tanggal, shiftId, onBerubah }: { kunjunganId: number; tanggal: string; shiftId: string; onBerubah: () => void }) {
  const q = useDetailKunjungan(kunjunganId, tanggal, shiftId);
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorState message={errorMessage(q.error)} error={q.error} onRetry={q.refetch} />;
  const st = q.data.serah_terima;
  return <IsiSbar key={`${st?.id ?? "baru"}-${st?.status ?? ""}-${st?.diserahkan_at ?? ""}`} data={q.data} tanggal={tanggal} shiftId={shiftId} onBerubah={onBerubah} />;
}

function IsiSbar({ data, tanggal, shiftId, onBerubah }: { data: DetailKunjungan; tanggal: string; shiftId: string; onBerubah: () => void }) {
  const qc = useQueryClient();
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const st = data.serah_terima;
  const status = st?.status ?? "BELUM";
  const bisaUbah = status === "BELUM" || status === "DRAF";
  const [isi, setIsi] = useState<Sbar>({ situation: st?.situation ?? "", background: st?.background ?? "", assessment: st?.assessment ?? "", recommendation: st?.recommendation ?? "" });
  const [catatan, setCatatan] = useState(st?.catatan ?? "");
  const [err, setErr] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState<string | null>(null);
  const [terimaOpen, setTerimaOpen] = useState(false);
  const [adendum, setAdendum] = useState("");

  const muatUlang = () => {
    qc.invalidateQueries({ queryKey: ["serah-terima"] });
    onBerubah();
  };
  const jalankan = async (nama: string, fn: () => Promise<unknown>, pesan: string) => {
    setSibuk(nama);
    try {
      await fn();
      toast.success(pesan);
      muatUlang();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setSibuk(null);
    }
  };
  const simpanDraf = () => api.put<{ id: number }>(`/serah-terima/kunjungan/${data.kunjungan.id}`, { tanggal, shift_id: Number(shiftId), ...isi, catatan: catatan.trim() || null });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_ST[status].tone}>{STATUS_ST[status].label}</Badge>
        <span className="text-sm text-muted">
          {fmtTanggal(tanggal)} · shift {data.shift.nama} ({data.shift.jam_mulai}–{data.shift.jam_selesai}){st?.shift_tujuan_nama ? ` → ${st.shift_tujuan_nama}` : ""}
        </span>
      </div>
      {st?.dikembalikan_alasan && status === "DRAF" && <Alert tone="warning" title="Dikembalikan penerima">{st.dikembalikan_alasan}</Alert>}
      <RingkasanOtomatis d={data.otomatis} />

      {bisaUbah && can("serah_terima.tulis") && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon={<Wand2 />} onClick={() => setIsi(data.draf)}>
            Isi dari draf otomatis
          </Button>
          <span className="self-center text-xs text-muted">Bagian yang dikosongkan diisi draf otomatis saat diserahkan.</span>
        </div>
      )}
      {BAGIAN.map((b) => (
        <Field key={b.key} label={b.label} hint={bisaUbah ? b.hint : undefined} error={err[b.key]}>
          {bisaUbah && can("serah_terima.tulis") ? (
            <Textarea rows={4} value={isi[b.key]} onChange={(e) => setIsi({ ...isi, [b.key]: e.target.value })} maxLength={4000} placeholder={data.draf[b.key]} invalid={Boolean(err[b.key])} />
          ) : (
            <p className="whitespace-pre-line rounded-lg border border-border p-3 text-sm">{(st?.[b.key] as string | null) || data.draf[b.key] || "-"}</p>
          )}
        </Field>
      ))}
      <Field label="Catatan tambahan" error={err.catatan}>
        {bisaUbah && can("serah_terima.tulis") ? <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} /> : <p className="text-sm">{st?.catatan || "-"}</p>}
      </Field>

      {st && status !== "DRAF" && (
        <div className="grid gap-3 rounded-lg border border-border p-3 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase text-muted">Diserahkan</p>
            <p>{st.penyerah_nakes ?? st.penyerah_nama ?? "-"}</p>
            <p className="text-muted">{tanggalJam(st.diserahkan_at)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-muted">Diterima</p>
            {st.diterima_at ? (
              <>
                <p>{st.penerima_nakes ?? st.penerima_nama}</p>
                <p className="text-muted">
                  {tanggalJam(st.diterima_at)} · terverifikasi kata sandi akun
                </p>
                {st.catatan_penerima && <p className="italic">“{st.catatan_penerima}”</p>}
              </>
            ) : (
              <p className="text-warning">Menunggu penerima</p>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        {st && status !== "DRAF" && (
          <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/serah-terima/${st.id}`, "_blank", "noopener")}>
            Cetak
          </Button>
        )}
        {bisaUbah && can("serah_terima.tulis") && (
          <>
            <Button variant="outline" loading={sibuk === "draf"} disabled={Boolean(sibuk)} onClick={() => jalankan("draf", simpanDraf, "Draf tersimpan")}>
              Simpan draf
            </Button>
            <Button
              icon={<Send />}
              loading={sibuk === "serah"}
              disabled={Boolean(sibuk)}
              onClick={() =>
                jalankan(
                  "serah",
                  async () => {
                    const d = await simpanDraf();
                    await api.post(`/serah-terima/${d.id}/serahkan`);
                  },
                  "Serah terima diserahkan — menunggu penerima",
                )
              }
            >
              Serahkan
            </Button>
          </>
        )}
        {st && status === "DISERAHKAN" && (
          <>
            {Number(st.diserahkan_oleh) === Number(user?.id) && can("serah_terima.tulis") && (
              <Button variant="ghost" icon={<Undo2 />} loading={sibuk === "tarik"} disabled={Boolean(sibuk)} onClick={() => jalankan("tarik", () => api.post(`/serah-terima/${st.id}/tarik`), "Serah terima ditarik kembali ke draf")}>
                Tarik kembali
              </Button>
            )}
            {Number(st.diserahkan_oleh) !== Number(user?.id) && can("serah_terima.terima") && (
              <Button
                variant="danger-ghost"
                icon={<AlertTriangle />}
                disabled={Boolean(sibuk)}
                onClick={async () => {
                  const r = await confirm({ title: "Kembalikan ke penyerah?", description: "Catatan kembali menjadi draf untuk dilengkapi penyerah.", reason: true, reasonLabel: "Alasan dikembalikan", confirmText: "Kembalikan", tone: "danger" });
                  if (r && typeof r === "object") await jalankan("kembali", () => api.post(`/serah-terima/${st.id}/kembalikan`, { alasan: r.reason }), "Dikembalikan ke draf");
                }}
              >
                Kembalikan
              </Button>
            )}
            {can("serah_terima.terima") && (
              <Button variant="success" icon={<ClipboardCheck />} onClick={() => setTerimaOpen(true)}>
                Terima
              </Button>
            )}
          </>
        )}
      </div>

      {st && status === "DITERIMA" && (
        <div className="space-y-2 border-t border-border pt-4">
          <p className="text-sm font-semibold">Adendum</p>
          {st.adendum.length ? (
            <ul className="space-y-1 text-sm">
              {st.adendum.map((a) => (
                <li key={a.id} className="rounded-md bg-surface-2 p-2">
                  <span className="text-xs text-muted">
                    {fmtTanggal(a.created_at)} {jam(a.created_at)} · {a.penulis_nakes ?? a.penulis_nama}
                  </span>
                  <p className="whitespace-pre-line">{a.isi}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Belum ada adendum.</p>
          )}
          {can("serah_terima.tulis") && (
            <div className="space-y-2">
              <Field label="Tambah adendum" error={err.isi}>
                <Textarea rows={2} value={adendum} onChange={(e) => setAdendum(e.target.value)} maxLength={1000} placeholder="Koreksi atau informasi tambahan setelah serah terima" />
              </Field>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  loading={sibuk === "adendum"}
                  disabled={!adendum.trim() || Boolean(sibuk)}
                  onClick={() =>
                    jalankan(
                      "adendum",
                      async () => {
                        await api.post(`/serah-terima/${st.id}/adendum`, { isi: adendum.trim() });
                        setAdendum("");
                      },
                      "Adendum tersimpan",
                    )
                  }
                >
                  Simpan adendum
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
      <TerimaDialog open={terimaOpen} onOpenChange={setTerimaOpen} target={st ? { tunggal: st.id } : null} judul={`Terima serah terima — ${data.kunjungan.pasien_nama}`} onSelesai={muatUlang} />
    </div>
  );
}
