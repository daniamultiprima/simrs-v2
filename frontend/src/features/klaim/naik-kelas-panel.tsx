"use client";

/**
 * SELISIH BIAYA NAIK KELAS JKN (P2-06) — rawat inap pasien JKN.
 *
 * Dasar: Perpres 82/2018 Ps. 51 jo. Perpres 64/2020 (peserta PBI / PBPU-BP kelas III tidak boleh naik
 * kelas) dan Permenkes 3/2023 Ps. 48: kelas 2 → 1 = tarif kelas 1 − kelas 2; di atas kelas 1 =
 * paling banyak 75% × tarif kelas 1 (+ selisih kelas 2 → 1 bila hak kelas 2). Selisih per EPISODE.
 * Data disimpan di klaim (dipakai set_claim_data saat grouping; E-Klaim mengembalikan add_payment_amt
 * resmi). "Terapkan ke tagihan" (kasir) mengisi bagian ditanggung BPJS = total − diskon − selisih.
 */
import { useState } from "react";
import { toast } from "sonner";
import { BedDouble, Receipt, Save } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalSingkat } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_KELAS_NAIK, LABEL_PAYOR, statusInfo, useKlaimElAksi, useNaikKelas, type HasilSimpanNaikKelas, type HasilTerapkanNaikKelas, type KelasNaik, type NaikKelasInfo, type PayorNaik } from "./api";

const STATUS_BOLEH_UBAH = ["DRAFT", "KODING", "SIAP", "GROUPED", "PENDING"];

export function NaikKelasPanel({ kunjunganId }: { kunjunganId: number }) {
  const { data, isLoading, error, refetch } = useNaikKelas(kunjunganId);
  if (isLoading) {
    return (
      <Card>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="mt-4 h-20 w-full" />
      </Card>
    );
  }
  if (error || !data) {
    return (
      <Card>
        <CardHeader icon={<BedDouble />} title="Naik kelas JKN" />
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      </Card>
    );
  }
  if (!data.berlaku) {
    // Rawat jalan eksekutif: paket selisih maks. Rp400.000 per episode (bukan naik kelas rawat inap).
    if (!data.rj_eksekutif) return null;
    return (
      <Card>
        <CardHeader icon={<BedDouble />} title="Rawat jalan eksekutif" />
        <Alert tone="info">Peserta JKN di poli eksekutif membayar selisih paling banyak {rupiah(data.batas.rj_eksekutif)} per episode (Permenkes 3/2023) — dicatat di kasir.</Alert>
      </Card>
    );
  }
  // Form diremount saat data tersimpan berubah (nilai awal dari server).
  return <NaikKelasIsi key={JSON.stringify(data.tersimpan)} kunjunganId={kunjunganId} data={data} />;
}

function NaikKelasIsi({ kunjunganId, data }: { kunjunganId: number; data: NaikKelasInfo }) {
  const { can } = useAuth();
  const aksi = useKlaimElAksi();
  const confirm = useConfirm();
  const t = data.tersimpan;
  const awal = t?.naik_kelas ? { naik: t.naik_kelas, los: t.los, payor: t.payor ?? "peserta", pct: t.pct ?? data.saran.pct } : { naik: null, los: data.saran.los, payor: data.saran.payor, pct: data.saran.pct };
  const [naik, setNaik] = useState<KelasNaik | "">(awal.naik ?? "");
  const [los, setLos] = useState(awal.los ? String(awal.los) : "");
  const [payor, setPayor] = useState<PayorNaik>(awal.payor);
  const [pct, setPct] = useState<number | "">(awal.pct == null ? "" : Number(awal.pct));
  const [penyetuju, setPenyetuju] = useState(t?.persetujuan_nama ?? "");
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"simpan" | "terapkan" | null>(null);

  const statusKlaim = t?.status_klaim ?? "DRAFT";
  // Server: PUT naik-kelas → klaim.koding / klaim.kelola / kasir.final; terapkan → kasir.final.
  const bolehUbah = can("klaim.koding", "klaim.kelola", "kasir.final") && STATUS_BOLEH_UBAH.includes(statusKlaim);
  const vip = naik === "vip" || naik === "vvip";
  const saranBeda = data.saran.naik_kelas && data.saran.naik_kelas !== (t?.naik_kelas ?? null);

  const simpan = async () => {
    setErr({});
    // Persen VIP kosong / tidak valid TIDAK dikirim sebagai 0 (dulu Number("") = 0 diam-diam).
    if (naik && vip) {
      if (pct === "" || !Number.isFinite(pct)) {
        setErr({ pct: pct === "" ? "Wajib diisi (contoh 12,5)" : "Angka tidak valid (contoh 12,5)" });
        return;
      }
      if (pct < 0 || pct > data.batas.pct_vip) {
        setErr({ pct: `Persentase 0–${data.batas.pct_vip}%` });
        return;
      }
    }
    // Permenkes 3/2023 Ps. 48 ayat 9–10: persetujuan tertulis setelah penjelasan estimasi biaya.
    if (naik && penyetuju.trim().length < 3) {
      setErr({ persetujuan_nama: "Isi nama pasien/keluarga yang menandatangani persetujuan naik kelas" });
      return;
    }
    setBusy("simpan");
    try {
      const r = (await aksi.mutateAsync({
        method: "PUT",
        path: `/klaim-elektronik/${kunjunganId}/naik-kelas`,
        body: naik ? { naik_kelas: naik, los: los ? Number(los) : undefined, payor, pct: vip && pct !== "" ? pct : undefined, persetujuan_nama: penyetuju.trim() } : { naik_kelas: null },
      })) as HasilSimpanNaikKelas;
      toast.success(naik ? `Naik kelas disimpan${r.selisih != null ? ` — selisih ${rupiah(r.selisih)}` : " — selisih menunggu grouping"}` : "Data naik kelas dihapus");
      if (r.perlu_grouping_ulang) toast.info("Klaim sudah di-grouping: lakukan grouping ulang agar E-Klaim menghitung selisih resmi (add_payment_amt).", { duration: 10_000 });
    } catch (e) {
      toastGagal(e, { setFields: setErr, label: { los: "Lama hari naik kelas", pct: "Persentase tambahan", naik_kelas: "Kelas tujuan", persetujuan_nama: "Persetujuan tertulis" } });
    } finally {
      setBusy(null);
    }
  };

  const terapkan = async () => {
    const tg = data.tagihan;
    const sel = data.hitung.selisih;
    if (!tg || sel == null) return;
    const ok = await confirm({
      title: "Terapkan selisih ke tagihan?",
      description: `Bagian ditanggung BPJS pada tagihan ${tg.no_tagihan} menjadi ${rupiah(Math.max(0, tg.total - tg.diskon - sel))} sehingga pasien membayar selisih naik kelas ${rupiah(sel)}.`,
      confirmText: "Terapkan",
    });
    if (!ok) return;
    setBusy("terapkan");
    try {
      const r = (await aksi.mutateAsync({ path: `/klaim-elektronik/${kunjunganId}/naik-kelas/terapkan` })) as HasilTerapkanNaikKelas;
      toast.success(`Selisih diterapkan — dibayar pasien ${rupiah(r.dibayar_pasien)}`);
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(null);
    }
  };

  const tarif = data.tarif_per_kelas;
  return (
    <Card>
      <CardHeader
        icon={<BedDouble />}
        title="Naik kelas JKN"
        description="Selisih biaya peserta yang dirawat di atas hak kelasnya (Permenkes 3/2023)."
        actions={t?.naik_kelas ? <Badge tone="info">{LABEL_KELAS_NAIK[t.naik_kelas]}</Badge> : <Badge tone="neutral">Tidak naik kelas</Badge>}
      />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="text-xs text-subtle">Hak kelas</dt>
          <dd className="font-medium">{data.hak_kelas_nama ?? (data.hak_kelas ? `Kelas ${data.hak_kelas}` : "-")}</dd>
        </div>
        <div>
          <dt className="text-xs text-subtle">Status klaim</dt>
          <dd className="font-medium">{statusInfo(statusKlaim).label}</dd>
        </div>
        {data.jenis_peserta && (
          <div className="col-span-2">
            <dt className="text-xs text-subtle">Jenis peserta (SEP)</dt>
            <dd className="font-medium">{data.jenis_peserta}</dd>
          </div>
        )}
        <div className="col-span-2">
          <dt className="text-xs text-subtle">Kelas dirawat</dt>
          <dd className="font-medium">
            {data.riwayat_kelas.length
              ? data.riwayat_kelas.map((r, i) => (
                  <span key={i} className="mr-2 inline-block">
                    {r.kelas} <span className="text-xs text-muted">({tanggalSingkat(r.masuk_at)} – {r.keluar_at ? tanggalSingkat(r.keluar_at) : "sekarang"})</span>
                  </span>
                ))
              : "-"}
          </dd>
        </div>
      </dl>

      {data.boleh_naik_kelas === false && (
        <Alert tone="warning" className="mt-3">
          Peserta ini tidak berhak naik kelas (PBI, didaftarkan Pemda, PPU PHK, atau hak kelas 3 — Perpres 82/2018 Ps. 51 ayat 3). Bila dirawat di kelas lebih tinggi karena kamar hak
          penuh, catat sebagai titip kelas: TIDAK ada selisih yang boleh ditagihkan.
        </Alert>
      )}
      {t?.naik_kelas && t.persetujuan_nama && (
        <p className="mt-3 text-xs text-muted">
          Persetujuan tertulis: {t.persetujuan_nama}
          {t.persetujuan_at ? ` · ${tanggalSingkat(t.persetujuan_at)}` : ""}
        </p>
      )}

      {saranBeda && (
        <Alert tone="info" className="mt-3">
          Terdeteksi dari {data.saran.sumber === "SEP" ? "SEP (klsRawatNaik)" : "riwayat bed"}: naik ke <b>{LABEL_KELAS_NAIK[data.saran.naik_kelas!]}</b>
          {data.saran.los ? `, ${data.saran.los} hari` : ""}.
        </Alert>
      )}

      {tarif && (
        <div className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-xs">
          <p className="mb-1 font-semibold text-muted">Tarif INA-CBG per kelas (hasil grouping)</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {Object.entries(tarif).map(([k, v]) => (
              <span key={k}>
                {LABEL_KELAS_NAIK[k] ?? k}: <b className="tabular">{rupiah(v)}</b>
              </span>
            ))}
          </div>
        </div>
      )}

      {t?.naik_kelas && (
        <div className="mt-3 rounded-xl border border-border px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted">Selisih dibayar {LABEL_PAYOR[t.payor ?? "peserta"]?.toLowerCase() ?? "peserta"}</span>
            <span className="tabular text-lg font-extrabold">{data.hitung.selisih != null ? rupiah(data.hitung.selisih) : "—"}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {data.hitung.sumber === "EKLAIM" ? "Nilai resmi E-Klaim (add_payment_amt)" : data.hitung.rumus}
            {data.hitung.sumber === "HITUNG" && " · hitungan SIMRS"}
          </p>
          {!data.hitung.boleh && data.hitung.alasan && <p className="mt-1 text-xs text-danger">{data.hitung.alasan}</p>}
        </div>
      )}

      {bolehUbah ? (
        <div className="mt-4 space-y-3">
          <FormGrid cols={2} className="gap-3">
            <Field label="Kelas tujuan" error={err.naik_kelas}>
              <Select
                value={naik}
                onChange={(e) => setNaik(e.target.value as KelasNaik | "")}
                options={[{ value: "", label: "Tidak naik kelas" }, ...(["kelas_1", "kelas_2", "vip", "vvip"] as const).map((k) => ({ value: k, label: LABEL_KELAS_NAIK[k] }))]}
              />
            </Field>
            {naik && (
              <>
                <Field label="Lama hari naik kelas" required error={err.los}>
                  <Input type="number" min={1} max={365} value={los} onChange={(e) => setLos(e.target.value.replace(/\D/g, "").slice(0, 3))} />
                </Field>
                <Field label="Pembiayaan selisih" error={err.payor}>
                  <Select value={payor} onChange={(e) => setPayor(e.target.value as PayorNaik)} options={(Object.keys(LABEL_PAYOR) as PayorNaik[]).map((k) => ({ value: k, label: LABEL_PAYOR[k] }))} />
                </Field>
                {vip && (
                  <Field label="Tambahan di atas kelas 1 (%)" required error={err.pct} hint={`Maks. ${data.batas.pct_vip}% tarif INA-CBG kelas 1`}>
                    <AngkaInput trailing="%" value={pct} onChange={setPct} />
                  </Field>
                )}
                <Field
                  label="Persetujuan tertulis ditandatangani oleh"
                  required
                  error={err.persetujuan_nama}
                  hint="Naik kelas hanya atas permintaan pasien setelah dijelaskan estimasi selisihnya (Permenkes 3/2023 Ps. 48)."
                >
                  <Input value={penyetuju} maxLength={150} placeholder="Nama pasien / keluarga" onChange={(e) => setPenyetuju(e.target.value)} />
                </Field>
              </>
            )}
          </FormGrid>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<Save />} loading={busy === "simpan"} disabled={Boolean(naik) && (!los || data.boleh_naik_kelas === false)} onClick={simpan}>
              Simpan
            </Button>
            {can("kasir.final") && t?.naik_kelas && data.tagihan && data.hitung.selisih != null && (
              <Button size="sm" variant="outline" icon={<Receipt />} loading={busy === "terapkan"} onClick={terapkan}>
                Terapkan ke tagihan
              </Button>
            )}
          </div>
        </div>
      ) : (
        <>
          {!STATUS_BOLEH_UBAH.includes(statusKlaim) && <p className="mt-3 text-xs text-muted">Klaim sudah difinalkan — buka ulang koding untuk mengubah data naik kelas.</p>}
          {can("kasir.final") && t?.naik_kelas && data.tagihan && data.hitung.selisih != null && (
            <Button className="mt-3" size="sm" variant="outline" icon={<Receipt />} loading={busy === "terapkan"} onClick={terapkan}>
              Terapkan ke tagihan
            </Button>
          )}
        </>
      )}
    </Card>
  );
}
