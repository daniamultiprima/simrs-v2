"use client";

/**
 * Panel E-KLAIM LANJUTAN di detail klaim (ANALISIS-GAP-2026-NOV):
 *  - N1-08 payor E-Klaim & nomor klaim (generate_claim_number) untuk jaminan non-JKN (mis. bayi baru lahir)
 *  - N1-06 validasi nomor register SITB (diagnosis TB A15–A19) — wajib sebelum final
 *  - N1-07 grouping stage 2: pilih special CMG (prosedur/prostesis/obat/investigasi) → tarif top-up
 *  - N1-08 data klinis set_claim_data 5.10.6 (ventilator, persalinan, APGAR, dializer, kantong darah,
 *    alteplase, status bayi) — otomatis dari RME, bisa dikoreksi koder.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Baby, FlaskConical, Layers, Pencil, RotateCcw, Stethoscope } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { useInfoLanjut, type DataKlinis, type Delivery, type InfoLanjut, type Komponen } from "./api-lanjut";

export function EklaimLanjutPanel({ kunjunganId }: { kunjunganId: number }) {
  const { data, isLoading, error, refetch } = useInfoLanjut(kunjunganId);
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["klaim"] });
  if (isLoading) return <Card><Spinner /></Card>;
  if (error || !data) return <Card><ErrorState message={errorMessage(error)} onRetry={refetch} /></Card>;
  return (
    <>
      <PayorKartu kunjunganId={kunjunganId} d={data} onSaved={refresh} />
      {data.sitb.wajib && <SitbKartu kunjunganId={kunjunganId} d={data} onSaved={refresh} />}
      {(data.special_cmg.opsi.length > 0 || data.special_cmg.stage === 2) && <SpecialCmgKartu kunjunganId={kunjunganId} d={data} onSaved={refresh} />}
      <DataKlinisKartu kunjunganId={kunjunganId} d={data} onSaved={refresh} />
    </>
  );
}

// ---- Payor & nomor klaim --------------------------------------------------------------------
function PayorKartu({ kunjunganId, d, onSaved }: { kunjunganId: number; d: InfoLanjut; onSaved: () => void }) {
  const { can } = useAuth();
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const p = d.payor.opsi.find((x) => x.kode === d.payor.dipilih);
  const bolehUbah = can("klaim.koding", "klaim.kelola") && ["DRAFT", "KODING", "SIAP"].includes(d.status_klaim) && !d.payor.nomor_klaim;
  // Klaim JKN biasa tanpa opsi lain → kartu tidak perlu tampil.
  if (d.payor.opsi.length <= 1 && d.payor.dipilih === "JKN") return null;
  const ubah = async (kode: string) => {
    setBusy(true);
    try {
      await api.put(`/klaim/${kunjunganId}/payor`, { payor_kode: kode });
      toast.success("Payor E-Klaim diperbarui");
      onSaved();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  const buatNomor = async (pakaiManual: boolean) => {
    setBusy(true);
    try {
      const r = await api.post<{ nomor_klaim: string }>(`/klaim/${kunjunganId}/nomor-klaim`, pakaiManual ? { manual: manual.trim() } : {});
      toast.success(`Nomor klaim ${r.nomor_klaim}`);
      onSaved();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader icon={<Baby />} title="Payor E-Klaim" description="Jaminan non-JKN (mis. bayi baru lahir) memakai nomor klaim dari generate_claim_number sebagai nomor SEP E-Klaim." />
      <Field label="Jaminan">
        <Select value={d.payor.dipilih} disabled={!bolehUbah || busy} onChange={(e) => ubah(e.target.value)} options={d.payor.opsi.map((o) => ({ value: o.kode, label: `${o.label} (payor ${o.payor_id})` }))} />
      </Field>
      {p && !p.lengkap && <Alert tone="warning" className="mt-3">payor_cd untuk {p.label} belum diisi di Pengaturan Klaim JKN — grouping akan ditolak.</Alert>}
      {p?.nomor_klaim && (
        <div className="mt-3 space-y-2 text-sm">
          {d.payor.nomor_klaim ? (
            <p>Nomor klaim: <span className="tabular font-bold">{d.payor.nomor_klaim}</span> <span className="text-xs text-muted">({tanggalJam(d.payor.nomor_klaim_at)})</span></p>
          ) : (
            can("klaim.koding", "klaim.kelola") && (
              <>
                {d.eklaim_aktif ? (
                  <Button size="sm" loading={busy} onClick={() => buatNomor(false)}>Buat nomor klaim (E-Klaim)</Button>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Nomor klaim dari aplikasi E-Klaim" hint="E-Klaim belum terhubung — salin nomor dari aplikasi E-Klaim.">
                      <Input value={manual} onChange={(e) => setManual(e.target.value.replace(/[^A-Za-z0-9]/g, ""))} maxLength={30} />
                    </Field>
                    <Button size="sm" loading={busy} disabled={manual.trim().length < 5} onClick={() => buatNomor(true)}>Simpan</Button>
                  </div>
                )}
              </>
            )
          )}
        </div>
      )}
    </Card>
  );
}

// ---- SITB ------------------------------------------------------------------------------------
function SitbKartu({ kunjunganId, d, onSaved }: { kunjunganId: number; d: InfoLanjut; onSaved: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [nomor, setNomor] = useState(d.sitb.nomor_register ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | undefined>();
  const s = d.sitb;
  const boleh = can("klaim.koding", "klaim.kelola") && d.bisa_ubah;
  const valid = /^[A-Za-z0-9./-]{1,30}$/.test(nomor.trim());
  const jalan = async (nama: string, fn: () => Promise<unknown>, pesan: string) => {
    setBusy(nama);
    setErr(undefined);
    try {
      await fn();
      toast.success(pesan);
      onSaved();
    } catch (e) {
      toastGagal(e, { setFields: (f) => setErr(f.nomor_register) });
    } finally {
      setBusy(null);
    }
  };
  const tone = s.status === "VALID" ? "success" : s.status === "INVALID" ? "danger" : "warning";
  return (
    <Card>
      <CardHeader
        icon={<FlaskConical />}
        title="Validasi SITB (TB)"
        description={`Diagnosis ${s.diagnosis_tb.join(", ")} — nomor register SITB wajib divalidasi${s.wajib_final ? " sebelum klaim difinalkan" : ""}.`}
        actions={<Badge tone={tone}>{s.status === "VALID" ? "Valid" : s.status === "INVALID" ? "Tidak valid" : s.status === "BATAL" ? "Dibatalkan" : "Belum divalidasi"}</Badge>}
      />
      {s.detail && <p className="mb-3 text-sm text-muted">{s.detail}{s.divalidasi_at ? ` · ${tanggalJam(s.divalidasi_at)}` : ""}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Nomor register SITB" error={err ?? (nomor && !valid ? "Hanya huruf, angka, titik, garis miring, strip" : undefined)} className="min-w-[12rem] flex-1">
          <Input value={nomor} disabled={!boleh || s.status === "VALID"} onChange={(e) => setNomor(e.target.value)} maxLength={30} />
        </Field>
        {boleh && s.status !== "VALID" && (
          <>
            <Button variant="outline" loading={busy === "simpan"} disabled={!valid} onClick={() => jalan("simpan", () => api.put(`/klaim/${kunjunganId}/sitb`, { nomor_register: nomor.trim() }), "Nomor register disimpan")}>Simpan</Button>
            {d.eklaim_aktif && (
              <Button loading={busy === "validasi"} disabled={!valid} onClick={() => jalan("validasi", () => api.post(`/klaim/${kunjunganId}/sitb/validasi`, { nomor_register: nomor.trim() }), "Validasi SITB diproses")}>Validasi ke E-Klaim</Button>
            )}
          </>
        )}
        {boleh && s.status === "VALID" && (
          <Button
            variant="danger-ghost"
            loading={busy === "batal"}
            onClick={async () => {
              if (await confirm({ title: "Batalkan validasi SITB?", description: "sitb_invalidate akan dikirim ke E-Klaim; klaim tidak bisa difinalkan sampai divalidasi ulang." })) jalan("batal", () => api.post(`/klaim/${kunjunganId}/sitb/batal`), "Validasi SITB dibatalkan");
            }}
          >
            Batalkan validasi
          </Button>
        )}
      </div>
      {!d.eklaim_aktif && <p className="mt-2 text-xs text-muted">E-Klaim belum terhubung — validasi SITB dilakukan langsung di aplikasi E-Klaim.</p>}
    </Card>
  );
}

// ---- Special CMG ----------------------------------------------------------------------------
function SpecialCmgKartu({ kunjunganId, d, onSaved }: { kunjunganId: number; d: InfoLanjut; onSaved: () => void }) {
  const { can } = useAuth();
  const sc = d.special_cmg;
  const [pilih, setPilih] = useState<string[]>(sc.dipilih);
  const [busy, setBusy] = useState(false);
  const boleh = can("klaim.koding", "klaim.kelola") && d.status_klaim === "GROUPED" && !sc.grouper_error && !sc.manual && d.eklaim_aktif;
  const tipePilih = pilih.map((k) => sc.opsi.find((o) => o.code === k)?.type.toLowerCase());
  const bentrok = new Set(tipePilih).size !== tipePilih.length;
  const toggle = (code: string) => setPilih((p) => (p.includes(code) ? p.filter((x) => x !== code) : [...p, code]));
  const kirim = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ tarif: number }>(`/klaim/${kunjunganId}/grouping-stage2`, { special_cmg: pilih });
      toast.success(`Grouping stage 2 selesai — tarif ${rupiah(r.tarif)}`);
      onSaved();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader icon={<Layers />} title="Special CMG (grouping stage 2)" description="Top-up tarif INA-CBG untuk special procedure / prosthesis / drug / investigation dari hasil grouping stage 1." actions={sc.stage === 2 ? <Badge tone="success">Stage 2</Badge> : <Badge tone="info">Stage 1</Badge>} />
      {sc.grouper_error && <Alert tone="danger" className="mb-3">Hasil grouping {sc.kode_grup} error — perbaiki koding; stage 2 tidak dapat dijalankan.</Alert>}
      <ul className="space-y-2">
        {sc.opsi.map((o) => (
          <li key={o.code} className="rounded-xl border border-border px-3 py-2 text-sm">
            <Checkbox checked={pilih.includes(o.code)} disabled={!boleh} onChange={() => toggle(o.code)} label={<span><span className="tabular font-semibold">{o.code}</span> — {o.description} <span className="text-xs text-muted">({o.type})</span></span>} />
          </li>
        ))}
      </ul>
      {bentrok && <p className="mt-2 text-xs text-danger">Hanya satu special CMG per jenis.</p>}
      {sc.hasil.length > 0 && (
        <div className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
          <p className="mb-1 font-semibold">Hasil stage 2</p>
          {sc.hasil.map((h) => (
            <p key={h.code} className="flex justify-between gap-2"><span>{h.code} — {h.description}</span><span className="tabular">{rupiah(h.tariff ?? 0)}</span></p>
          ))}
          <p className="mt-1 flex justify-between border-t border-border pt-1"><span className="text-muted">Tarif dasar</span><span className="tabular">{rupiah(sc.tarif_dasar)}</span></p>
          <p className="flex justify-between font-bold"><span>Tarif klaim</span><span className="tabular">{rupiah(sc.tarif_klaim)}</span></p>
        </div>
      )}
      {boleh && (
        <div className="mt-3 flex justify-end">
          <Button loading={busy} disabled={!pilih.length || bentrok} onClick={kirim}>Jalankan grouping stage 2</Button>
        </div>
      )}
      {!boleh && d.status_klaim === "GROUPED" && !d.eklaim_aktif && <p className="mt-2 text-xs text-muted">E-Klaim belum terhubung — pilih special CMG di aplikasi E-Klaim lalu input hasil grouping manual.</p>}
      {d.status_klaim === "GROUPED" && sc.stage === 2 && <p className="mt-2 text-xs text-muted">Untuk membatalkan special CMG, jalankan ulang &quot;Grouping via E-Klaim&quot; (stage 1).</p>}
    </Card>
  );
}

// ---- Data klinis 5.10.6 --------------------------------------------------------------------------
const ya = (v?: boolean | null) => (v == null ? "-" : v ? "Ya" : "Tidak");
function DataKlinisKartu({ kunjunganId, d, onSaved }: { kunjunganId: number; d: InfoLanjut; onSaved: () => void }) {
  const { can } = useAuth();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const e = d.data_klinis.efektif;
  const adaKoreksi = Object.keys(d.data_klinis.koreksi ?? {}).length > 0;
  const boleh = can("klaim.koding", "klaim.kelola") && d.bisa_ubah;
  const reset = async () => {
    setBusy(true);
    try {
      await api.put(`/klaim/${kunjunganId}/data-eklaim`, { koreksi: {} });
      toast.success("Kembali ke data otomatis");
      onSaved();
    } catch (er) {
      toastGagal(er);
    } finally {
      setBusy(false);
    }
  };
  const baris: [string, string][] = [
    ["Hari rawat ICU", String(e.icu_los ?? 0)],
    ["Ventilator", e.ventilator?.use_ind ? `${tanggalJam(e.ventilator.start_dttm)} – ${tanggalJam(e.ventilator.stop_dttm)}${e.ventilator.jam != null ? ` (${e.ventilator.jam} jam)` : ""}` : "Tidak"],
    ["Persalinan", e.persalinan ? `${e.persalinan.delivery.length} bayi · UK ${e.persalinan.usia_kehamilan ?? "-"} mg · G${e.persalinan.gravida ?? "?"}P${e.persalinan.partus ?? "?"}A${e.persalinan.abortus ?? "?"}` : "-"],
    ["APGAR (1′/5′)", e.apgar ? `${e.apgar.total_1 ?? skor(e.apgar.menit_1)} / ${e.apgar.total_5 ?? skor(e.apgar.menit_5)}${e.apgar.lengkap === false ? " — komponen belum diisi" : ""}` : "-"],
    ["Kantong darah", String(e.kantong_darah ?? 0)],
    ["Alteplase", ya(e.alteplase_ind)],
    ["Dializer sekali pakai", ya(e.dializer_single_use)],
  ];
  if (d.payor.opsi.find((p) => p.kode === d.payor.dipilih)?.bayi) {
    baris.push(["Nomor klaim ibu", e.nomor_klaim_ibu ?? "-"], ["Status bayi lahir", e.bayi_lahir_status_cd === 2 ? "Dengan kelainan" : "Tanpa kelainan"]);
  }
  return (
    <Card>
      <CardHeader
        icon={<Stethoscope />}
        title="Data klinis E-Klaim 5.10.6"
        description={adaKoreksi ? "Sebagian dikoreksi koder" : "Otomatis dari RME (ICU, persalinan, bank darah, resep)"}
        actions={
          boleh && (
            <div className="flex gap-1">
              {adaKoreksi && <Button size="sm" variant="ghost" icon={<RotateCcw />} loading={busy} onClick={reset}>Otomatis</Button>}
              <Button size="sm" variant="outline" icon={<Pencil />} onClick={() => setEdit(true)}>Koreksi</Button>
            </div>
          )
        }
      />
      <dl className="space-y-1 text-sm">
        {baris.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
        ))}
      </dl>
      {d.data_klinis.peringatan.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-xl bg-warning-soft p-3 text-xs">
          {d.data_klinis.peringatan.map((w) => <li key={w}>• {w}</li>)}
        </ul>
      )}
      {d.status_klaim === "GROUPED" && adaKoreksi && <p className="mt-2 text-xs text-muted">Data dikirim ke E-Klaim saat grouping — jalankan grouping ulang setelah koreksi.</p>}
      {edit && <EditorDataKlinis kunjunganId={kunjunganId} d={d} onClose={() => setEdit(false)} onSaved={onSaved} />}
    </Card>
  );
}
const skor = (k?: Komponen | null) => (k ? k.appearance + k.pulse + k.grimace + k.activity + k.respiration : "-");

const KOSONG_KOMP: Komponen = { appearance: 2, pulse: 2, grimace: 2, activity: 2, respiration: 2 };
const keInput = (v?: string | null) => (v ? v.replace(" ", "T").slice(0, 16) : "");
const keServer = (v: string) => (v ? `${v.replace("T", " ")}:00`.slice(0, 19) : null);

/** Editor koreksi: kunci yang berbeda dari data otomatis (atau sudah dikoreksi) dikirim sebagai koreksi. */
function EditorDataKlinis({ kunjunganId, d, onClose, onSaved }: { kunjunganId: number; d: InfoLanjut; onClose: () => void; onSaved: () => void }) {
  const e = d.data_klinis.efektif;
  const bayi = Boolean(d.payor.opsi.find((p) => p.kode === d.payor.dipilih)?.bayi);
  // Angka lewat AngkaInput: dulu semua non-digit dibuang sehingga "12,5" menjadi 125 (diam-diam 10×).
  // Nilai tidak valid = NaN → ditolak di layar; pecahan ditolak (E-Klaim: bilangan bulat).
  const [icu, setIcu] = useState<number | "">(Number(e.icu_los ?? 0));
  const [vent, setVent] = useState({ use: Boolean(e.ventilator?.use_ind), start: keInput(e.ventilator?.start_dttm), stop: keInput(e.ventilator?.stop_dttm), jam: (e.ventilator?.jam != null ? Number(e.ventilator.jam) : "") as number | "" });
  const [kantong, setKantong] = useState<number | "">(Number(e.kantong_darah ?? 0));
  const [alteplase, setAlteplase] = useState(e.alteplase_ind == null ? "" : e.alteplase_ind ? "1" : "0");
  const [dializer, setDializer] = useState(e.dializer_single_use == null ? "" : e.dializer_single_use ? "1" : "0");
  const [apgarAda, setApgarAda] = useState(Boolean(e.apgar));
  const [apgar, setApgar] = useState({ m1: e.apgar?.menit_1 ?? KOSONG_KOMP, m5: e.apgar?.menit_5 ?? KOSONG_KOMP });
  const [pers, setPers] = useState(e.persalinan ?? null);
  const [ibu, setIbu] = useState(e.nomor_klaim_ibu ?? "");
  const [statusBayi, setStatusBayi] = useState(String(e.bayi_lahir_status_cd ?? 1));
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const susun = (): Record<string, unknown> => {
    const nilai: Record<string, unknown> = {
      icu_los: icu === "" ? 0 : icu,
      ventilator: vent.use ? { use_ind: true, start_dttm: keServer(vent.start), stop_dttm: keServer(vent.stop), jam: vent.jam === "" ? null : vent.jam } : null,
      kantong_darah: kantong === "" ? 0 : kantong,
      alteplase_ind: alteplase === "" ? null : alteplase === "1",
      dializer_single_use: dializer === "" ? null : dializer === "1",
      apgar: apgarAda ? { menit_1: apgar.m1, menit_5: apgar.m5 } : null,
      persalinan: pers ? { ...pers, delivery: pers.delivery.map((x) => ({ ...x, delivery_dttm: keServer(keInput(x.delivery_dttm)), shk_spesimen_dttm: x.shk_spesimen_ambil === "ya" ? keServer(keInput(x.shk_spesimen_dttm)) : null, shk_lokasi: x.shk_spesimen_ambil === "ya" ? x.shk_lokasi ?? null : null, shk_alasan: x.shk_spesimen_ambil === "tidak" ? x.shk_alasan ?? null : null })) } : null,
      ...(bayi ? { nomor_klaim_ibu: ibu.trim() || null, bayi_lahir_status_cd: Number(statusBayi) } : {}),
    };
    const otomatis = d.data_klinis.otomatis as Record<string, unknown>;
    const lama = d.data_klinis.koreksi as Record<string, unknown>;
    // Bandingkan dengan bentuk otomatis yang dinormalkan (tanpa kolom bantu seperti episode/total).
    const norm = (k: string, v: unknown) => {
      if (k === "ventilator" && v && typeof v === "object") {
        const x = v as { use_ind: boolean; start_dttm: string | null; stop_dttm: string | null; jam?: number | null };
        return JSON.stringify({ u: x.use_ind, a: x.start_dttm?.slice(0, 16) ?? null, b: x.stop_dttm?.slice(0, 16) ?? null, j: x.jam ?? null });
      }
      if (k === "persalinan" && v && typeof v === "object") {
        const x = v as { usia_kehamilan: number | null; gravida: number | null; partus: number | null; abortus: number | null; onset_kontraksi: string | null; delivery: Delivery[] };
        const t = (s?: string | null) => (s ? s.replace("T", " ").slice(0, 16) : null);
        return JSON.stringify([x.usia_kehamilan, x.gravida, x.partus, x.abortus, x.onset_kontraksi ?? null, x.delivery.map((y) => [y.delivery_sequence, y.delivery_method, t(y.delivery_dttm), y.letak_janin ?? null, y.kondisi, y.use_manual, y.use_forcep, y.use_vacuum, y.shk_spesimen_ambil ?? null, y.shk_lokasi ?? null, y.shk_alasan ?? null, t(y.shk_spesimen_dttm)])]);
      }
      if (k === "apgar" && v && typeof v === "object") {
        const x = v as { menit_1: Komponen | null; menit_5: Komponen | null };
        return JSON.stringify({ a: x.menit_1, b: x.menit_5 });
      }
      return JSON.stringify(v ?? null);
    };
    return Object.fromEntries(Object.entries(nilai).filter(([k, v]) => Object.hasOwn(lama, k) || norm(k, v) !== norm(k, otomatis[k] ?? null)));
  };
  const simpan = async () => {
    const galat: Record<string, string> = {};
    const cekBulat = (k: string, v: number | "" | null | undefined) => {
      if (v === "" || v === null || v === undefined) return;
      if (!Number.isFinite(v)) galat[k] = "Angka tidak valid";
      else if (!Number.isInteger(v)) galat[k] = "Harus bilangan bulat (tanpa koma)";
      else if (v < 0) galat[k] = "Tidak boleh negatif";
    };
    cekBulat("icu_los", icu);
    cekBulat("kantong_darah", kantong);
    if (vent.use) cekBulat("ventilator.jam", vent.jam);
    if (pers) for (const k of ["usia_kehamilan", "gravida", "partus", "abortus"] as const) cekBulat(`persalinan.${k}`, pers[k]);
    if (Object.keys(galat).length) {
      setErr(galat);
      return;
    }
    setBusy(true);
    setErr({});
    try {
      const r = await api.put<{ perlu_grouping_ulang: boolean }>(`/klaim/${kunjunganId}/data-eklaim`, { koreksi: susun() });
      toast.success(r.perlu_grouping_ulang ? "Koreksi tersimpan — jalankan grouping ulang" : "Koreksi data klinis tersimpan");
      onSaved();
      onClose();
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  const setDel = (i: number, p: Partial<Delivery>) => setPers((o) => (o ? { ...o, delivery: o.delivery.map((x, j) => (j === i ? { ...x, ...p } : x)) } : o));
  const g = (k: string) => err[k] ?? Object.entries(err).find(([x]) => x.startsWith(`koreksi.${k}`))?.[1];
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Koreksi data klinis E-Klaim" description="Nama elemen mengikuti set_claim_data E-Klaim 5.10.6. Elemen yang sama dengan data otomatis tidak disimpan sebagai koreksi." size="lg"
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={busy}>Simpan koreksi</Button></>}>
      <div className="space-y-5">
        <FormGrid cols={3}>
          <Field label="Hari rawat ICU" error={g("icu_los")}><AngkaInput bulat value={icu} onChange={setIcu} /></Field>
          <Field label="Kantong darah" hint="Thalassemia, hemodialisa, leukemia" error={g("kantong_darah")}><AngkaInput bulat value={kantong} onChange={setKantong} /></Field>
          <Field label="Alteplase" hint="CBG G-4-14 (infark serebral)">
            <Select value={alteplase} onChange={(x) => setAlteplase(x.target.value)} options={[{ value: "", label: "Tidak dikirim" }, { value: "1", label: "Ya" }, { value: "0", label: "Tidak" }]} />
          </Field>
          <Field label="Dializer sekali pakai" hint="Hemodialisa N-3-15-0">
            <Select value={dializer} onChange={(x) => setDializer(x.target.value)} options={[{ value: "", label: "Tidak dikirim" }, { value: "1", label: "Single use" }, { value: "0", label: "Multiple use" }]} />
          </Field>
        </FormGrid>

        <section className="rounded-xl border border-border p-3">
          <Checkbox checked={vent.use} onChange={(x) => setVent({ ...vent, use: x.target.checked })} label={<span className="font-semibold">Pemakaian ventilator</span>} />
          {vent.use && (
            <FormGrid cols={3} className="mt-3">
              <Field label="Mulai" required error={g("ventilator.start_dttm") ?? g("ventilator")}><Input type="datetime-local" value={vent.start} onChange={(x) => setVent({ ...vent, start: x.target.value })} /></Field>
              <Field label="Selesai" required error={g("ventilator.stop_dttm")}><Input type="datetime-local" value={vent.stop} onChange={(x) => setVent({ ...vent, stop: x.target.value })} /></Field>
              <Field label="Jam (bila beberapa episode)" hint="Kosong = selisih mulai–selesai" error={g("ventilator.jam")}><AngkaInput bulat value={vent.jam} onChange={(v) => setVent({ ...vent, jam: v })} /></Field>
            </FormGrid>
          )}
        </section>

        <section className="rounded-xl border border-border p-3">
          <Checkbox checked={apgarAda} onChange={(x) => setApgarAda(x.target.checked)} label={<span className="font-semibold">APGAR (bayi ≤ 1 hari){e.apgar?.total_1 != null ? ` — tercatat ${e.apgar.total_1}/${e.apgar.total_5 ?? "-"}` : ""}</span>} />
          {apgarAda && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {(["m1", "m5"] as const).map((m) => (
                <div key={m}>
                  <p className="mb-1 text-xs font-bold uppercase text-muted">Menit {m === "m1" ? 1 : 5} · skor {skor(apgar[m])}</p>
                  {(["appearance", "pulse", "grimace", "activity", "respiration"] as const).map((c) => (
                    <div key={c} className="mb-1 flex items-center justify-between gap-2 text-sm">
                      <span className="capitalize">{c}</span>
                      <Select className="w-20" value={String(apgar[m][c])} onChange={(x) => setApgar({ ...apgar, [m]: { ...apgar[m], [c]: Number(x.target.value) } })} options={["0", "1", "2"].map((v) => ({ value: v, label: v }))} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
          {g("apgar") && <p className="mt-1 text-xs text-danger">{g("apgar")}</p>}
        </section>

        <section className="rounded-xl border border-border p-3">
          <Checkbox
            checked={Boolean(pers)}
            onChange={(x) => setPers(x.target.checked ? (e.persalinan ?? { usia_kehamilan: null, gravida: null, partus: null, abortus: null, onset_kontraksi: null, delivery: [] }) : null)}
            label={<span className="font-semibold">Persalinan (rawat inap dengan diagnosis persalinan)</span>}
          />
          {pers && (
            <div className="mt-3 space-y-3">
              <FormGrid cols={4}>
                <Field label="Usia kehamilan (mg)" required error={g("persalinan.usia_kehamilan")}><AngkaInput bulat value={pers.usia_kehamilan ?? ""} onChange={(v) => setPers({ ...pers, usia_kehamilan: v === "" ? null : v })} /></Field>
                <Field label="Gravida" required error={g("persalinan.gravida")}><AngkaInput bulat value={pers.gravida ?? ""} onChange={(v) => setPers({ ...pers, gravida: v === "" ? null : v })} /></Field>
                <Field label="Partus" required error={g("persalinan.partus")}><AngkaInput bulat value={pers.partus ?? ""} onChange={(v) => setPers({ ...pers, partus: v === "" ? null : v })} /></Field>
                <Field label="Abortus" required error={g("persalinan.abortus")}><AngkaInput bulat value={pers.abortus ?? ""} onChange={(v) => setPers({ ...pers, abortus: v === "" ? null : v })} /></Field>
              </FormGrid>
              <Field label="Onset kontraksi" required error={g("persalinan.onset_kontraksi")}>
                <Select value={pers.onset_kontraksi ?? ""} onChange={(x) => setPers({ ...pers, onset_kontraksi: x.target.value || null })} options={[{ value: "", label: "Pilih" }, { value: "spontan", label: "Spontan" }, { value: "induksi", label: "Induksi" }, { value: "non_spontan_non_induksi", label: "Non spontan non induksi" }]} />
              </Field>
              {pers.delivery.map((x, i) => (
                <div key={i} className="rounded-lg bg-surface-2 p-3">
                  <div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold">Bayi ke-{x.delivery_sequence}</p><Button size="xs" variant="danger-ghost" onClick={() => setPers({ ...pers, delivery: pers.delivery.filter((_, j) => j !== i) })}>Hapus</Button></div>
                  <FormGrid cols={3}>
                    <Field label="Cara lahir" required><Select value={x.delivery_method} onChange={(v) => setDel(i, { delivery_method: v.target.value as Delivery["delivery_method"] })} options={[{ value: "vaginal", label: "Vaginal" }, { value: "sc", label: "SC" }]} /></Field>
                    <Field label="Waktu lahir" required error={g(`persalinan.delivery.${i}.delivery_dttm`)}><Input type="datetime-local" value={keInput(x.delivery_dttm)} onChange={(v) => setDel(i, { delivery_dttm: v.target.value })} /></Field>
                    <Field label="Letak janin" required error={g(`persalinan.delivery.${i}.letak_janin`)}><Select value={x.letak_janin ?? ""} onChange={(v) => setDel(i, { letak_janin: (v.target.value || null) as Delivery["letak_janin"] })} options={[{ value: "", label: "Pilih" }, { value: "kepala", label: "Kepala" }, { value: "sungsang", label: "Sungsang" }, { value: "lintang", label: "Lintang" }]} /></Field>
                    <Field label="Kondisi" required><Select value={x.kondisi} onChange={(v) => setDel(i, { kondisi: v.target.value as Delivery["kondisi"] })} options={[{ value: "livebirth", label: "Lahir hidup" }, { value: "stillbirth", label: "Lahir mati" }]} /></Field>
                    <Field label="SHK (skrining hipotiroid)" required error={g(`persalinan.delivery.${i}.shk_lokasi`) ?? g(`persalinan.delivery.${i}.shk_alasan`)}>
                      <Select value={x.shk_spesimen_ambil ?? ""} onChange={(v) => setDel(i, { shk_spesimen_ambil: (v.target.value || null) as Delivery["shk_spesimen_ambil"] })} options={[{ value: "", label: "Belum diisi" }, { value: "ya", label: "Spesimen diambil" }, { value: "tidak", label: "Tidak diambil" }]} />
                    </Field>
                    {x.shk_spesimen_ambil === "ya" && (
                      <>
                        <Field label="Lokasi spesimen" required><Select value={x.shk_lokasi ?? ""} onChange={(v) => setDel(i, { shk_lokasi: (v.target.value || null) as Delivery["shk_lokasi"] })} options={[{ value: "", label: "Pilih" }, { value: "tumit", label: "Tumit" }, { value: "vena", label: "Vena" }]} /></Field>
                        <Field label="Waktu pengambilan" required><Input type="datetime-local" value={keInput(x.shk_spesimen_dttm)} onChange={(v) => setDel(i, { shk_spesimen_dttm: v.target.value })} /></Field>
                      </>
                    )}
                    {x.shk_spesimen_ambil === "tidak" && (
                      <Field label="Alasan" required><Select value={x.shk_alasan ?? ""} onChange={(v) => setDel(i, { shk_alasan: (v.target.value || null) as Delivery["shk_alasan"] })} options={[{ value: "", label: "Pilih" }, { value: "tidak-dapat", label: "Tidak dapat" }, { value: "akses-sulit", label: "Akses sulit" }]} /></Field>
                    )}
                  </FormGrid>
                  <div className="mt-2 flex flex-wrap gap-4">
                    <Checkbox checked={x.use_manual} onChange={(v) => setDel(i, { use_manual: v.target.checked })} label="Bantuan manual" />
                    <Checkbox checked={x.use_forcep} disabled={x.delivery_method === "sc"} onChange={(v) => setDel(i, { use_forcep: v.target.checked })} label="Forsep" />
                    <Checkbox checked={x.use_vacuum} disabled={x.delivery_method === "sc"} onChange={(v) => setDel(i, { use_vacuum: v.target.checked })} label="Vakum" />
                  </div>
                </div>
              ))}
              {pers.delivery.length < 10 && (
                <Button size="sm" variant="outline" onClick={() => setPers({ ...pers, delivery: [...pers.delivery, { delivery_sequence: (pers.delivery.at(-1)?.delivery_sequence ?? 0) + 1, delivery_method: "vaginal", delivery_dttm: null, letak_janin: null, kondisi: "livebirth", use_manual: false, use_forcep: false, use_vacuum: false, shk_spesimen_ambil: null }] })}>
                  Tambah bayi
                </Button>
              )}
              {g("persalinan.delivery") && <p className="text-xs text-danger">{g("persalinan.delivery")}</p>}
            </div>
          )}
        </section>

        {bayi && (
          <FormGrid cols={2}>
            <Field label="Nomor klaim / SEP ibu" required hint={d.data_klinis.otomatis.ibu ? "Diisi otomatis dari kunjungan persalinan ibu" : undefined} error={g("nomor_klaim_ibu")}>
              <Input value={ibu} onChange={(x) => setIbu(x.target.value.replace(/[^A-Za-z0-9]/g, ""))} maxLength={30} />
            </Field>
            <Field label="Status bayi lahir">
              <Select value={statusBayi} onChange={(x) => setStatusBayi(x.target.value)} options={[{ value: "1", label: "Tanpa kelainan" }, { value: "2", label: "Dengan kelainan" }]} />
            </Field>
          </FormGrid>
        )}
      </div>
    </Modal>
  );
}

export type { DataKlinis };
