"use client";

/**
 * CHECKLIST PRA-OPERASI & SERAH TERIMA RUANGAN → KAMAR OPERASI (STARKES SKP 4; WHO Safe Surgery 2009).
 *
 *  1. Perawat ruangan (ok.layani / rawat_inap.layani) mengisi checklist kesiapan → simpan draf
 *     atau "Siap diserahkan" (semua butir wajib dicentang; waktu mulai puasa bila butir puasa).
 *  2. Perawat OK (ok.layani) menerima serah terima → waktu masuk OK tercatat. Penerima HARUS
 *     petugas berbeda dari penyiap (verifikasi ganda).
 *  Checklist terkunci setelah diterima atau setelah Sign In WHO dilakukan.
 *  Info otomatis (consent, darah, TTV, alergi) hanya membantu verifikasi — tidak mencentang otomatis.
 */
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ClipboardCheck, HandHelping, Lock, Printer, Save } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { STATUS_PRA_OP, useOkAksi, usePraOperasi, usePraOperasiDef, type JadwalOperasi, type PraOperasi, type PraOperasiData } from "./api";

const keInput = (s: string | null | undefined) => (s ? s.slice(0, 16).replace(" ", "T") : "");

export function PraOperasiPanel({ j }: { j: JadwalOperasi }) {
  const { data, isLoading, error, refetch } = usePraOperasi(j.id);
  const def = usePraOperasiDef();
  if (isLoading || def.isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={error ? errorMessage(error) : "Data pra-operasi tidak ditemukan"} error={error} onRetry={refetch} />;
  // key: form dimuat ulang dari data server setiap kali checklist disimpan / diterima.
  return <PraOperasiForm key={`${data.data?.disiapkan?.waktu ?? ""}-${data.data?.diterima?.waktu ?? ""}`} j={j} p={data} def={def.data ?? []} />;
}

function PraOperasiForm({ j, p, def }: { j: JadwalOperasi; p: PraOperasi; def: { key: string; label: string; wajib: boolean }[] }) {
  const { can, user } = useAuth();
  const d = p.data;
  const [items, setItems] = useState<Record<string, boolean>>(d?.items ?? {});
  const [puasa, setPuasa] = useState(keInput(d?.puasa_mulai));
  const [catatan, setCatatan] = useState(d?.catatan ?? "");
  const [err, setErr] = useState<Record<string, string>>({});
  const [terima, setTerima] = useState(false);
  const simpan = useOkAksi((b: { selesai: boolean }) =>
    api.put<PraOperasi>(`/kamar-operasi/jadwal/${j.id}/pra-operasi`, { items, puasa_mulai: puasa || null, catatan: catatan.trim() || null, selesai: b.selesai }),
  );

  const statusBoleh = ["DIJADWALKAN", "PERSIAPAN", "DITUNDA"].includes(j.status);
  const signIn = Boolean(j.checklist?.sign_in?.selesai);
  const terkunci = Boolean(d?.diterima) || signIn || !statusBoleh;
  const bolehIsi = can("ok.layani", "rawat_inap.layani") && !terkunci;
  const kurang = def.filter((i) => i.wajib && !items[i.key]);
  const butuhPuasa = Boolean(items.puasa) && !puasa;
  const bolehTerima = can("ok.layani") && p.lengkap && !d?.diterima && ["DIJADWALKAN", "PERSIAPAN"].includes(j.status);
  const penyiapSama = Boolean(d?.disiapkan && Number(d.disiapkan.oleh_id) === Number(user?.id));
  const s = STATUS_PRA_OP[p.status];

  const kirim = async (selesai: boolean) => {
    if (selesai && butuhPuasa) return setErr({ puasa_mulai: "Isi waktu mulai puasa" });
    try {
      await simpan.mutateAsync({ selesai });
      setErr({});
      toast.success(selesai ? "Checklist pra-operasi lengkap — siap diserahkan ke kamar operasi" : "Draf checklist pra-operasi disimpan");
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  const ot = p.otomatis;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={s.tone} dot>
            {s.label}
          </Badge>
          {d?.disiapkan && (
            <span className="text-xs text-muted">
              Disiapkan {d.disiapkan.oleh_nama} · {tanggalJam(d.disiapkan.waktu)}
            </span>
          )}
          {d?.diterima && (
            <span className="text-xs text-muted">
              · Diterima {d.diterima.oleh_nama} · {tanggalJam(d.diterima.waktu)}
            </span>
          )}
        </div>
        <Button variant="outline" size="sm" icon={<Printer />} disabled={!d} onClick={() => window.open(`/cetak/pra-operasi/${j.id}`, "_blank", "noopener")}>
          Cetak
        </Button>
      </div>

      {terkunci && (
        <Alert tone="info" title="Checklist terkunci">
          {d?.diterima ? "Serah terima sudah diterima kamar operasi." : signIn ? "Sign In WHO sudah dilakukan." : `Operasi berstatus ${j.status.toLowerCase()}.`}
        </Alert>
      )}

      <div className="grid gap-3 rounded-2xl border border-border bg-surface-2/40 p-3 text-sm sm:grid-cols-2">
        <div>
          <p className="text-xs font-semibold text-muted">Persetujuan (consent)</p>
          {ot.consent.length ? (
            <ul className="mt-1 space-y-0.5">
              {ot.consent.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={c.status === "DITANDATANGANI" || c.ditandatangani_at ? "success" : "warning"}>{c.jenis}</Badge>
                  <span className="text-xs">{c.judul ?? ""}</span>
                  <span className="text-xs text-muted">{c.ditandatangani_at ? `ditandatangani ${tanggalJam(c.ditandatangani_at)}` : c.status.toLowerCase()}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-warning">Belum ada consent tindakan / anestesi pada kunjungan ini</p>
          )}
        </div>
        <div>
          <p className="text-xs font-semibold text-muted">Permintaan darah</p>
          {ot.darah.length ? (
            <ul className="mt-1 space-y-0.5 text-xs">
              {ot.darah.map((x) => (
                <li key={x.id}>
                  {x.no_permintaan} · {x.jumlah_kantong} kantong · {x.urgensi.toLowerCase()} · <span className="font-semibold">{x.status.toLowerCase()}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-muted">Tidak ada permintaan darah</p>
          )}
        </div>
        <div>
          <p className="text-xs font-semibold text-muted">TTV terakhir</p>
          {ot.ttv_terakhir ? (
            <p className="mt-1 text-xs">
              {tanggalJam(ot.ttv_terakhir.waktu)} · TD {ot.ttv_terakhir.sistolik ?? "-"}/{ot.ttv_terakhir.diastolik ?? "-"} · N {ot.ttv_terakhir.nadi ?? "-"} · RR {ot.ttv_terakhir.respirasi ?? "-"} · S {ot.ttv_terakhir.suhu != null ? angka(ot.ttv_terakhir.suhu, 1) : "-"} · SpO₂ {ot.ttv_terakhir.spo2 ?? "-"}
              {ot.ttv_terakhir.skor_ews !== null ? ` · NEWS2 ${ot.ttv_terakhir.skor_ews}` : ""}
            </p>
          ) : (
            <p className="mt-1 text-xs text-warning">Belum ada TTV tercatat</p>
          )}
        </div>
        <div>
          <p className="text-xs font-semibold text-muted">Alergi</p>
          <p className={cn("mt-1 text-xs", ot.alergi ? "font-semibold text-danger" : ot.alergi_dikaji === false ? "font-semibold text-warning" : "text-muted")}>
            {ot.alergi || (ot.alergi_dikaji === false ? "Status alergi belum dikaji — kaji sebelum operasi" : "Tidak ada alergi (sudah dikaji)")}
          </p>
        </div>
      </div>

      <ul className="space-y-2">
        {def.map((i) => (
          <li key={i.key}>
            <Checkbox
              disabled={!bolehIsi}
              checked={Boolean(items[i.key])}
              onChange={(e) => setItems((x) => ({ ...x, [i.key]: e.target.checked }))}
              label={
                <span>
                  {i.label}
                  {i.wajib && <span className="text-danger"> *</span>}
                </span>
              }
            />
          </li>
        ))}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mulai puasa" required={Boolean(items.puasa)} error={err.puasa_mulai}>
          <Input type="datetime-local" disabled={!bolehIsi} value={puasa} onChange={(e) => setPuasa(e.target.value)} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={2} disabled={!bolehIsi} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. gigi palsu disimpan keluarga, premedikasi pukul 06.00" />
        </Field>
      </div>
      {d?.diterima?.catatan && <p className="text-sm text-muted">Catatan penerima: {d.diterima.catatan}</p>}

      {(bolehIsi || bolehTerima) && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {bolehIsi && kurang.length > 0 && <span className="mr-auto text-xs text-warning">{kurang.length} butir wajib belum dicentang</span>}
          {bolehIsi && (
            <>
              <Button variant="outline" size="sm" icon={<Save />} loading={simpan.isPending && simpan.variables?.selesai === false} onClick={() => kirim(false)}>
                Simpan draf
              </Button>
              <Button size="sm" icon={<ClipboardCheck />} disabled={kurang.length > 0} loading={simpan.isPending && simpan.variables?.selesai === true} onClick={() => kirim(true)}>
                Siap diserahkan
              </Button>
            </>
          )}
          {bolehTerima && (
            <Button size="sm" variant="success" icon={<HandHelping />} disabled={penyiapSama} onClick={() => setTerima(true)} title={penyiapSama ? "Penerima harus petugas berbeda dari penyiap checklist" : undefined}>
              Terima serah terima
            </Button>
          )}
        </div>
      )}
      {bolehTerima && penyiapSama && (
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <Lock className="size-3" /> Verifikasi ganda: serah terima harus diterima petugas kamar operasi yang berbeda dari penyiap checklist.
        </p>
      )}
      {p.status === "DITERIMA" && (
        <p className="flex items-center gap-1.5 text-sm text-success">
          <CheckCircle2 className="size-4" /> Pasien masuk kamar operasi {tanggalJam(p.masuk_ok_at)}
        </p>
      )}
      {terima && <TerimaDialog jid={j.id} data={d} onClose={() => setTerima(false)} />}
    </div>
  );
}

function TerimaDialog({ jid, data, onClose }: { jid: number; data: PraOperasiData | null; onClose: () => void }) {
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useOkAksi((b: { waktu?: string; catatan?: string }) => api.post<PraOperasi>(`/kamar-operasi/jadwal/${jid}/pra-operasi/terima`, b));
  const kirim = async () => {
    try {
      await aksi.mutateAsync({ waktu: waktu || undefined, catatan: catatan.trim() || undefined });
      toast.success("Serah terima diterima — waktu masuk kamar operasi tercatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title="Terima serah terima pasien"
      description={data?.disiapkan ? `Checklist disiapkan ${data.disiapkan.oleh_nama} (${tanggalJam(data.disiapkan.waktu)}). Verifikasi ulang identitas, lokasi operasi & consent sebelum menerima.` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="success" loading={aksi.isPending} onClick={kirim}>
            Terima pasien
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Waktu pasien masuk kamar operasi" error={err.waktu}>
          <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
        </Field>
        <Field label="Catatan penerima" error={err.catatan}>
          <Input value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
