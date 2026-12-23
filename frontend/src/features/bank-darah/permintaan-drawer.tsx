"use client";

/**
 * DRAWER PERMINTAAN DARAH — alur kerja BDRS & ruangan:
 *   1. Periksa golongan darah pasien (petugas BDRS) — hasil berbeda dengan data pasien ditolak
 *   2. Pilih kantong dari saran FEFO (cocok ABO/Rh, belum kedaluwarsa)
 *   3. Uji silang serasi per kantong (mayor/minor/autokontrol) → kantong dicadangkan
 *   4. Serahkan ke ruangan (nama penerima; hasil bersyarat wajib persetujuan DPJP) → BPPD ditagihkan
 *   5. Ruangan: TTV pra → mulai → TTV 15 menit / selama / pasca → selesai; reaksi → hentikan
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Ban, CheckCircle2, Droplet, FlaskConical, Play, Printer, Search, Send, Undo2, Unlock } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { parseRupiah } from "@/lib/standar";
import { useAuth } from "@/hooks/use-auth";
import { Drawer, Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { DescList } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { GOLONGAN, HASIL_XM, LABEL_FASE, LABEL_URGENSI, STATUS_PERMINTAAN, STATUS_TRANSFUSI, golRh, useBdAction, usePermintaan, useSaran, type FaseObs, type Golongan, type Permintaan, type Rhesus, type Transfusi } from "./api";

/**
 * Angka dari input teks: format Indonesia ("37,5") diterima. Teks bukan angka → NaN (dicegah sebelum
 * dikirim); sebelumnya Number("37,5") = NaN → JSON null → nilai TTV transfusi hilang diam-diam.
 * parseRupiah juga membaca titik ribuan: "1.500" mL = 1500 (bukan 1,5).
 */
const n = (v: string) => (v.trim() === "" ? null : (parseRupiah(v) ?? NaN));
const NEG_POS = [
  { value: "NEGATIF", label: "Negatif (−)" },
  { value: "POSITIF", label: "Positif (+)" },
];
const OBS_KOSONG = { fase: null as FaseObs | null, sistolik: "", diastolik: "", nadi: "", respirasi: "", suhu: "", catatan: "" };

export function PermintaanDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const { data: p, isLoading } = usePermintaan(id);
  const bolehProses = can("darah.proses");
  const bolehMinta = can("darah.minta");
  const aktif = p && ["DIMINTA", "DIPROSES", "SIAP"].includes(p.status);

  return (
    <Drawer
      open={id !== null}
      onOpenChange={onOpenChange}
      width="max-w-4xl"
      title={p ? `Permintaan Darah ${p.no_permintaan}` : "Permintaan Darah"}
      description={p ? `${p.pasien_nama} · RM ${p.no_rm} · ${p.unit_nama}` : undefined}
    >
      {isLoading || !p ? (
        <Spinner />
      ) : (
        // key: state form (golongan, penerima, observasi) tidak boleh terbawa ke permintaan/pasien lain.
        <div key={p.id} className="space-y-6">
          <Ringkasan p={p} />
          {p.jumlah_reaksi > 0 && (
            <Alert tone="danger" title="Terjadi reaksi transfusi">
              Telusuri penyebab (identifikasi pasien/kantong, uji ulang golongan & crossmatch) dan laporkan sebagai insiden keselamatan pasien.
            </Alert>
          )}
          {bolehProses && aktif && <GolonganForm p={p} />}
          {bolehProses && aktif && p.golongan_pasien && <KantongPanel p={p} />}
          <CrossmatchList p={p} />
          <TransfusiList p={p} bolehMinta={bolehMinta} bolehProses={bolehProses} />
          {(bolehMinta || bolehProses) && aktif && Number(p.jumlah_diserahkan) === 0 && <BatalForm p={p} />}
        </div>
      )}
    </Drawer>
  );
}

function Ringkasan({ p }: { p: Permintaan }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={p.status} map={STATUS_PERMINTAAN} />
        {p.urgensi !== "BIASA" && <Badge tone={p.urgensi === "CITO" ? "danger" : "warning"}>{LABEL_URGENSI[p.urgensi]}</Badge>}
        <Badge tone="primary">
          {p.komponen_kode} × {p.jumlah_kantong} kantong
        </Badge>
        <Badge>
          Diserahkan {p.jumlah_diserahkan}/{p.jumlah_kantong}
        </Badge>
        <Button className="ml-auto" size="sm" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/permintaan-darah/${p.id}`, "_blank")}>
          Cetak
        </Button>
      </div>
      <DescList
        items={[
          { label: "Pasien", value: `${p.pasien_nama} (${jenisKelamin(p.jenis_kelamin)}, ${umur(p.tanggal_lahir)})` },
          { label: "No. RM / registrasi", value: `${p.no_rm} · ${p.no_registrasi}` },
          { label: "Golongan darah (BDRS)", value: <b>{golRh(p.golongan_pasien, p.rhesus_pasien)}</b> },
          { label: "Dokter peminta", value: p.dokter_nama ?? "-" },
          { label: "Komponen", value: p.komponen_nama },
          { label: "Diperlukan", value: p.diperlukan_at ? tanggalJam(p.diperlukan_at) : "Segera" },
          { label: "Indikasi", value: p.indikasi },
          { label: "Hb / trombosit", value: [p.hb != null && `Hb ${p.hb} g/dL`, p.trombosit != null && `Trombosit ${p.trombosit} rb/µL`].filter(Boolean).join(" · ") || "-" },
          {
            label: "Riwayat",
            value: [p.riwayat_transfusi && "pernah transfusi", p.riwayat_reaksi && "pernah reaksi transfusi", p.riwayat_hamil && "pernah hamil"].filter(Boolean).join(", ") || "-",
          },
          { label: "Diminta", value: tanggalJam(p.created_at) },
        ]}
      />
      {p.status === "BATAL" && <Alert tone="danger">Dibatalkan: {p.alasan_batal}</Alert>}
    </div>
  );
}

function GolonganForm({ p }: { p: Permintaan }) {
  const action = useBdAction();
  const [g, setG] = useState<{ golongan: Golongan | ""; rhesus: Rhesus | "" }>({ golongan: p.golongan_pasien ?? "", rhesus: p.rhesus_pasien ?? "" });
  const tercatat = p.pasien_golongan && p.pasien_golongan !== "-" ? `${p.pasien_golongan}${p.pasien_rhesus === "?" ? "" : p.pasien_rhesus}` : null;
  const simpan = async () => {
    if (!g.golongan || !g.rhesus) return toast.error("Pilih golongan & rhesus");
    try {
      await action.mutateAsync({ path: `/bank-darah/permintaan/${p.id}/golongan`, body: g });
      toast.success("Golongan darah pasien tersimpan");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <FormSection title="1. Periksa golongan darah pasien" description={tercatat ? `Tercatat di data pasien: ${tercatat}. Hasil periksa harus sama.` : "Belum tercatat di data pasien — hasil periksa akan melengkapi data pasien."}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Golongan ABO" className="w-36">
          <Select value={g.golongan} onChange={(e) => setG({ ...g, golongan: e.target.value as Golongan })} placeholder="—" options={GOLONGAN.map((x) => ({ value: x, label: x }))} />
        </Field>
        <Field label="Rhesus" className="w-36">
          <Select
            value={g.rhesus}
            onChange={(e) => setG({ ...g, rhesus: e.target.value as Rhesus })}
            placeholder="—"
            options={[
              { value: "+", label: "Positif (+)" },
              { value: "-", label: "Negatif (−)" },
            ]}
          />
        </Field>
        <Button icon={<FlaskConical />} loading={action.isPending} onClick={simpan}>
          Simpan Hasil
        </Button>
        {p.golongan_diperiksa_at && <span className="text-xs text-muted">Diperiksa {tanggalJam(p.golongan_diperiksa_at)}</span>}
      </div>
    </FormSection>
  );
}

function KantongPanel({ p }: { p: Permintaan }) {
  const action = useBdAction();
  const confirm = useConfirm();
  const sisa = p.jumlah_kantong - Number(p.jumlah_diserahkan);
  const { data, isLoading } = useSaran(p.id, sisa > 0);
  const [cari, setCari] = useState("");
  const [xm, setXm] = useState<{ kantong_id: number; no_kantong: string; metode: "GEL" | "TABUNG"; mayor: string; minor: string; autokontrol: string; catatan: string } | null>(null);
  const [serah, setSerah] = useState<{ penerima: string; persetujuan_dpjp: boolean }>({ penerima: "", persetujuan_dpjp: false });
  const crossmatch = Boolean(p.perlu_crossmatch);
  const hasilTerakhir = (kantongId: number) => [...(p.crossmatch ?? [])].reverse().find((x) => x.kantong_id === kantongId)?.hasil;

  const run = async (path: string, body: unknown, msg: string) => {
    try {
      const r = (await action.mutateAsync({ path, body })) as { hasil_crossmatch?: string; peringatan?: string[] };
      if (r?.hasil_crossmatch) toast[r.hasil_crossmatch === "INKOMPATIBEL" ? "error" : "success"](`Hasil crossmatch: ${HASIL_XM[r.hasil_crossmatch as keyof typeof HASIL_XM].label}`);
      else toast.success(msg);
      for (const w of r?.peringatan ?? []) toast.warning(w, { duration: 10000 });
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  const serahkan = async (kantongId: number, noKantong: string) => {
    if (!serah.penerima.trim()) return toast.error("Isi nama petugas ruangan penerima kantong");
    if (!(await confirm({ title: `Serahkan kantong ${noKantong}?`, description: `Untuk ${p.pasien_nama} (RM ${p.no_rm}), golongan ${golRh(p.golongan_pasien, p.rhesus_pasien)}. Pastikan identitas pasien & label kantong sudah dicocokkan dua orang petugas.`, confirmText: "Serahkan" }))) return;
    await run(`/bank-darah/permintaan/${p.id}/serah`, { kantong_id: kantongId, penerima: serah.penerima.trim(), persetujuan_dpjp: serah.persetujuan_dpjp }, "Kantong diserahkan ke ruangan");
  };
  const saran = (data?.saran ?? []).filter((s) => !cari || s.no_kantong.toLowerCase().includes(cari.toLowerCase()));

  if (sisa <= 0) return null;
  return (
    <FormSection title={crossmatch ? "2. Pilih kantong & uji silang serasi" : "2. Pilih & serahkan kantong"} description={`Butuh ${sisa} kantong lagi. Saran diurutkan FEFO (kedaluwarsa terdekat), hanya golongan yang cocok.`}>
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Petugas ruangan penerima" required>
            <Input value={serah.penerima} onChange={(e) => setSerah({ ...serah, penerima: e.target.value })} maxLength={120} placeholder="Nama perawat yang menerima kantong" />
          </Field>
          {crossmatch && (
            <Field label="Persetujuan DPJP" hint="Wajib bila hasil crossmatch bersyarat (autokontrol positif)">
              <div className="flex h-10 items-center">
                <Checkbox checked={serah.persetujuan_dpjp} onChange={(e) => setSerah({ ...serah, persetujuan_dpjp: e.target.checked })} label="DPJP menyetujui pemberian" />
              </div>
            </Field>
          )}
        </FormGrid>

        {crossmatch && Boolean(p.dicadangkan?.length) && (
          <div>
            <p className="mb-2 text-sm font-semibold">Kantong dicadangkan (lolos crossmatch)</p>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {p.dicadangkan!.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <Droplet className="size-4 text-danger" />
                  <span className="font-mono font-semibold">{k.no_kantong}</span>
                  <span>{golRh(k.golongan, k.rhesus)}</span>
                  <span className="text-muted">ED {tanggal(k.tgl_kedaluwarsa)}</span>
                  {hasilTerakhir(k.id) && <StatusBadge status={hasilTerakhir(k.id)!} map={HASIL_XM} />}
                  <div className="ml-auto flex gap-2">
                    <Button size="sm" variant="ghost" icon={<Unlock />} onClick={() => run(`/bank-darah/kantong/${k.id}/lepas`, undefined, "Cadangan dilepas")}>
                      Lepas
                    </Button>
                    <Button size="sm" icon={<Send />} loading={action.isPending} onClick={() => serahkan(k.id, k.no_kantong)}>
                      Serahkan
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">Saran kantong tersedia</p>
            <Input className="ml-auto w-56" leading={<Search />} value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Pindai / cari no. kantong" />
          </div>
          {isLoading ? (
            <Spinner />
          ) : !saran.length ? (
            <EmptyState icon={<Droplet />} title="Tidak ada kantong cocok yang tersedia" description="Minta kantong ke UTD; catat penerimaan di tab Stok Kantong." />
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {saran.map((k, i) => (
                <li key={k.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="font-mono font-semibold">{k.no_kantong}</span>
                  <span>{golRh(k.golongan, k.rhesus)}</span>
                  {k.identik ? <Badge tone="success">Identik</Badge> : <Badge>Kompatibel</Badge>}
                  {i === 0 && !cari && <Badge tone="primary">FEFO</Badge>}
                  <span className="text-muted">ED {tanggal(k.tgl_kedaluwarsa)}</span>
                  {k.volume_ml && <span className="text-muted">{k.volume_ml} mL</span>}
                  {k.peringatan.map((w) => (
                    <Badge key={w} tone="warning">
                      {w}
                    </Badge>
                  ))}
                  <div className="ml-auto">
                    {crossmatch ? (
                      <Button size="sm" variant="outline" icon={<FlaskConical />} onClick={() => setXm({ kantong_id: k.id, no_kantong: k.no_kantong, metode: "GEL", mayor: "NEGATIF", minor: "NEGATIF", autokontrol: "NEGATIF", catatan: "" })}>
                        Crossmatch
                      </Button>
                    ) : (
                      <Button size="sm" icon={<Send />} loading={action.isPending} onClick={() => serahkan(k.id, k.no_kantong)}>
                        Serahkan
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <Modal
        open={xm !== null}
        onOpenChange={(o) => !o && setXm(null)}
        title={`Uji Silang Serasi — ${xm?.no_kantong ?? ""}`}
        description="Mayor: serum pasien + sel donor · Minor: plasma donor + sel pasien · Autokontrol: serum + sel pasien."
        footer={
          <>
            <Button variant="ghost" onClick={() => setXm(null)}>
              Batal
            </Button>
            <Button
              loading={action.isPending}
              onClick={async () => {
                if (!xm) return;
                if (await run(`/bank-darah/permintaan/${p.id}/crossmatch`, { kantong_id: xm.kantong_id, metode: xm.metode, mayor: xm.mayor, minor: xm.minor, autokontrol: xm.autokontrol, catatan: xm.catatan || null }, "Crossmatch tersimpan")) setXm(null);
              }}
            >
              Simpan Hasil
            </Button>
          </>
        }
      >
        {xm && (
          <FormGrid cols={2}>
            <Field label="Metode">
              <Select
                value={xm.metode}
                onChange={(e) => setXm({ ...xm, metode: e.target.value as "GEL" | "TABUNG" })}
                options={[
                  { value: "GEL", label: "Gel (kartu)" },
                  { value: "TABUNG", label: "Tabung" },
                ]}
              />
            </Field>
            <Field label="Mayor">
              <Select value={xm.mayor} onChange={(e) => setXm({ ...xm, mayor: e.target.value })} options={NEG_POS} />
            </Field>
            <Field label="Minor">
              <Select value={xm.minor} onChange={(e) => setXm({ ...xm, minor: e.target.value })} options={NEG_POS} />
            </Field>
            <Field label="Autokontrol">
              <Select value={xm.autokontrol} onChange={(e) => setXm({ ...xm, autokontrol: e.target.value })} options={NEG_POS} />
            </Field>
            <Field label="Catatan" className="sm:col-span-2">
              <Input value={xm.catatan} onChange={(e) => setXm({ ...xm, catatan: e.target.value })} maxLength={255} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </FormSection>
  );
}

function CrossmatchList({ p }: { p: Permintaan }) {
  if (!p.crossmatch?.length) return null;
  return (
    <FormSection title="Riwayat uji silang serasi">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="py-1 pr-3">Waktu</th>
              <th className="pr-3">Kantong</th>
              <th className="pr-3">Mayor</th>
              <th className="pr-3">Minor</th>
              <th className="pr-3">AK</th>
              <th className="pr-3">Hasil</th>
              <th>Pemeriksa</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {p.crossmatch.map((x) => (
              <tr key={x.id}>
                <td className="py-1.5 pr-3">{tanggalJam(x.diperiksa_at)}</td>
                <td className="pr-3 font-mono">
                  {x.no_kantong} <span className="font-sans text-muted">({golRh(x.golongan, x.rhesus)})</span>
                </td>
                <td className="pr-3">{x.mayor === "POSITIF" ? "+" : "−"}</td>
                <td className="pr-3">{x.minor === "POSITIF" ? "+" : "−"}</td>
                <td className="pr-3">{x.autokontrol === "POSITIF" ? "+" : "−"}</td>
                <td className="pr-3">
                  <StatusBadge status={x.hasil} map={HASIL_XM} />
                </td>
                <td>{x.pemeriksa_nama ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FormSection>
  );
}

function TransfusiList({ p, bolehMinta, bolehProses }: { p: Permintaan; bolehMinta: boolean; bolehProses: boolean }) {
  if (!p.transfusi?.length) return null;
  return (
    <FormSection title="Kantong diserahkan & pemantauan transfusi" description="Catat tanda vital pra-transfusi, 15 menit pertama, selama, dan pasca-transfusi.">
      <div className="space-y-4">
        {p.transfusi.map((t) => (
          <TransfusiCard key={t.id} t={t} bolehMinta={bolehMinta} bolehProses={bolehProses} />
        ))}
      </div>
    </FormSection>
  );
}

function TransfusiCard({ t, bolehMinta, bolehProses }: { t: Transfusi; bolehMinta: boolean; bolehProses: boolean }) {
  const router = useRouter();
  const action = useBdAction();
  const [obs, setObs] = useState(OBS_KOSONG);
  const [reaksi, setReaksi] = useState<{ jenis: string; gejala: string; tindakan: string; hentikan: boolean; volume: string } | null>(null);
  const [kembali, setKembali] = useState<{ alasan: string; layak: boolean } | null>(null);
  const [volume, setVolume] = useState("");
  const run = async (path: string, body: unknown, msg: string) => {
    try {
      await action.mutateAsync({ path, body });
      toast.success(msg);
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  const bisaObs = ["DISERAHKAN", "BERLANGSUNG", "DIHENTIKAN", "SELESAI"].includes(t.status);
  const fases: FaseObs[] = t.status === "DISERAHKAN" ? ["PRA"] : t.status === "BERLANGSUNG" ? ["PRA", "15_MENIT", "SELAMA", "PASCA"] : ["PASCA"];
  // Fase bawaan mengikuti alur transfusi (setelah mulai → "15 menit pertama", lalu "Selama"), agar TTV
  // yang dicatat setelah transfusi berjalan tidak tersimpan sebagai "Pra-transfusi" karena petugas lupa mengganti.
  const faseSaran: FaseObs = t.status === "DISERAHKAN" ? "PRA" : t.status === "BERLANGSUNG" ? (t.observasi.some((o) => o.fase === "15_MENIT") ? "SELAMA" : "15_MENIT") : "PASCA";
  const faseAktif: FaseObs = obs.fase !== null && fases.includes(obs.fase) ? obs.fase : faseSaran;

  return (
    <div className={`rounded-xl border p-3 ${t.reaksi ? "border-danger/50 bg-danger-soft/30" : "border-border"}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Droplet className="size-4 text-danger" />
        <span className="font-mono font-semibold">{t.no_kantong}</span>
        <span>{golRh(t.golongan, t.rhesus)}</span>
        <StatusBadge status={t.status} map={STATUS_TRANSFUSI} />
        {Boolean(t.reaksi) && (
          <Badge tone="danger">
            <AlertTriangle className="size-3" /> Reaksi: {t.reaksi_jenis}
          </Badge>
        )}
        <span className="text-xs text-muted">
          Diserahkan {tanggalJam(t.diserahkan_at)} oleh {t.penyerah_nama ?? "-"} → {t.penerima}
          {t.persetujuan_dpjp ? " · dengan persetujuan DPJP" : ""}
        </span>
      </div>
      {t.kembali_alasan && <p className="mt-1 text-xs text-muted">Dikembalikan: {t.kembali_alasan}</p>}
      {Boolean(t.reaksi) && (
        <p className="mt-1 text-xs">
          Gejala: {t.reaksi_gejala}
          {t.reaksi_tindakan && ` · Tindakan: ${t.reaksi_tindakan}`}
        </p>
      )}

      {t.observasi.length > 0 && (
        <table className="mt-2 w-full text-xs">
          <thead className="text-left text-muted">
            <tr>
              <th className="pr-2">Fase</th>
              <th className="pr-2">Jam</th>
              <th className="pr-2">TD</th>
              <th className="pr-2">Nadi</th>
              <th className="pr-2">RR</th>
              <th className="pr-2">Suhu</th>
              <th>Catatan</th>
            </tr>
          </thead>
          <tbody>
            {t.observasi.map((o) => (
              <tr key={o.id}>
                <td className="pr-2">{LABEL_FASE[o.fase]}</td>
                <td className="pr-2">{jam(o.waktu)}</td>
                <td className="pr-2">{o.sistolik ? `${o.sistolik}/${o.diastolik ?? "-"}` : "-"}</td>
                <td className="pr-2">{o.nadi ?? "-"}</td>
                <td className="pr-2">{o.respirasi ?? "-"}</td>
                <td className="pr-2">{o.suhu ?? "-"}</td>
                <td>{o.catatan ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {bolehMinta && bisaObs && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Fase" className="w-40">
            <Select value={faseAktif} onChange={(e) => setObs({ ...obs, fase: e.target.value as FaseObs })} options={fases.map((f) => ({ value: f, label: LABEL_FASE[f] }))} />
          </Field>
          <Field label="Sistolik" className="w-20">
            <Input inputMode="numeric" value={obs.sistolik} onChange={(e) => setObs({ ...obs, sistolik: e.target.value })} />
          </Field>
          <Field label="Diastolik" className="w-20">
            <Input inputMode="numeric" value={obs.diastolik} onChange={(e) => setObs({ ...obs, diastolik: e.target.value })} />
          </Field>
          <Field label="Nadi" className="w-20">
            <Input inputMode="numeric" value={obs.nadi} onChange={(e) => setObs({ ...obs, nadi: e.target.value })} />
          </Field>
          <Field label="RR" className="w-16">
            <Input inputMode="numeric" value={obs.respirasi} onChange={(e) => setObs({ ...obs, respirasi: e.target.value })} />
          </Field>
          <Field label="Suhu" className="w-20">
            <Input inputMode="decimal" value={obs.suhu} onChange={(e) => setObs({ ...obs, suhu: e.target.value })} />
          </Field>
          <Field label="Catatan" className="min-w-40 flex-1">
            <Input value={obs.catatan} onChange={(e) => setObs({ ...obs, catatan: e.target.value })} maxLength={255} />
          </Field>
          <Button
            variant="outline"
            loading={action.isPending}
            onClick={async () => {
              const fase = faseAktif;
              const body = { fase, sistolik: n(obs.sistolik), diastolik: n(obs.diastolik), nadi: n(obs.nadi), respirasi: n(obs.respirasi), suhu: n(obs.suhu), catatan: obs.catatan || null };
              const salah = (["sistolik", "diastolik", "nadi", "respirasi", "suhu"] as const).filter((k) => Number.isNaN(body[k]));
              if (salah.length) return void toast.error(`Isi angka yang valid: ${salah.join(", ")}`);
              if (await run(`/bank-darah/transfusi/${t.id}/observasi`, body, "Observasi tersimpan")) setObs(OBS_KOSONG);
            }}
          >
            Catat TTV
          </Button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {bolehMinta && t.status === "DISERAHKAN" && (
          // Closed-loop (N3-14): mulai lewat verifikasi samping pasien (pindai gelang + kantong + petugas kedua).
          <Button size="sm" icon={<Play />} onClick={() => router.push(`/transfusi?id=${t.id}`)}>
            Mulai di Samping Pasien
          </Button>
        )}
        {bolehMinta && t.status === "BERLANGSUNG" && (
          <>
            <Input className="w-36" inputMode="numeric" value={volume} onChange={(e) => setVolume(e.target.value)} placeholder="Volume masuk (mL)" />
            <Button size="sm" icon={<CheckCircle2 />} loading={action.isPending} onClick={() => (Number.isNaN(n(volume)) ? void toast.error("Volume masuk harus angka (mL)") : run(`/bank-darah/transfusi/${t.id}/selesai`, { volume_masuk_ml: n(volume) }, "Transfusi selesai"))}>
              Selesai
            </Button>
          </>
        )}
        {bolehMinta && ["BERLANGSUNG", "SELESAI", "DIHENTIKAN"].includes(t.status) && (
          <Button size="sm" variant="danger-ghost" icon={<AlertTriangle />} onClick={() => setReaksi({ jenis: t.reaksi_jenis ?? "", gejala: t.reaksi_gejala ?? "", tindakan: t.reaksi_tindakan ?? "", hentikan: t.status === "BERLANGSUNG", volume: "" })}>
            Catat Reaksi
          </Button>
        )}
        {bolehProses && t.status === "DISERAHKAN" && (
          <Button size="sm" variant="ghost" icon={<Undo2 />} onClick={() => setKembali({ alasan: "", layak: true })}>
            Kantong Kembali
          </Button>
        )}
      </div>

      <Modal
        open={reaksi !== null}
        onOpenChange={(o) => !o && setReaksi(null)}
        title={`Reaksi Transfusi — ${t.no_kantong}`}
        description="Hentikan transfusi, pertahankan akses IV dengan NaCl 0,9%, periksa ulang identitas pasien & label kantong, kirim kantong + sampel ke BDRS."
        footer={
          <>
            <Button variant="ghost" onClick={() => setReaksi(null)}>
              Batal
            </Button>
            <Button
              variant="danger"
              loading={action.isPending}
              onClick={async () => {
                if (!reaksi?.jenis.trim() || !reaksi.gejala.trim()) return toast.error("Isi jenis reaksi & gejala");
                if (Number.isNaN(n(reaksi.volume))) return void toast.error("Volume sudah masuk harus angka (mL)");
                if (await run(`/bank-darah/transfusi/${t.id}/reaksi`, { jenis: reaksi.jenis, gejala: reaksi.gejala, tindakan: reaksi.tindakan || null, hentikan: reaksi.hentikan, volume_masuk_ml: n(reaksi.volume) }, "Reaksi transfusi tercatat")) setReaksi(null);
              }}
            >
              Simpan
            </Button>
          </>
        }
      >
        {reaksi && (
          <div className="space-y-3">
            <Field label="Jenis reaksi" required>
              <Select
                value={reaksi.jenis}
                onChange={(e) => setReaksi({ ...reaksi, jenis: e.target.value })}
                placeholder="— Pilih —"
                options={["Febris non-hemolitik", "Alergi / urtikaria", "Anafilaksis", "Hemolitik akut", "Hemolitik lambat", "TACO (kelebihan cairan)", "TRALI", "Sepsis terkait transfusi", "Lainnya"].map((x) => ({ value: x, label: x }))}
              />
            </Field>
            <Field label="Gejala & tanda" required>
              <Textarea rows={2} value={reaksi.gejala} onChange={(e) => setReaksi({ ...reaksi, gejala: e.target.value })} maxLength={500} />
            </Field>
            <Field label="Tindakan yang diberikan">
              <Textarea rows={2} value={reaksi.tindakan} onChange={(e) => setReaksi({ ...reaksi, tindakan: e.target.value })} maxLength={500} />
            </Field>
            {t.status === "BERLANGSUNG" && (
              <FormGrid cols={2}>
                <Checkbox checked={reaksi.hentikan} onChange={(e) => setReaksi({ ...reaksi, hentikan: e.target.checked })} label="Hentikan transfusi" />
                <Input inputMode="numeric" value={reaksi.volume} onChange={(e) => setReaksi({ ...reaksi, volume: e.target.value })} placeholder="Volume sudah masuk (mL)" />
              </FormGrid>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={kembali !== null}
        onOpenChange={(o) => !o && setKembali(null)}
        title={`Kantong ${t.no_kantong} kembali ke BDRS`}
        description="Hanya untuk kantong yang belum mulai ditransfusikan. Biaya BPPD kantong ini dibatalkan."
        footer={
          <>
            <Button variant="ghost" onClick={() => setKembali(null)}>
              Batal
            </Button>
            <Button
              loading={action.isPending}
              onClick={async () => {
                if (!kembali || kembali.alasan.trim().length < 3) return toast.error("Isi alasan pengembalian");
                if (await run(`/bank-darah/transfusi/${t.id}/kembali`, kembali, "Kantong diterima kembali")) setKembali(null);
              }}
            >
              Terima Kembali
            </Button>
          </>
        }
      >
        {kembali && (
          <div className="space-y-3">
            <Field label="Alasan" required>
              <Input value={kembali.alasan} onChange={(e) => setKembali({ ...kembali, alasan: e.target.value })} maxLength={255} placeholder="mis. transfusi ditunda, pasien pulang" />
            </Field>
            <Checkbox
              checked={kembali.layak}
              onChange={(e) => setKembali({ ...kembali, layak: e.target.checked })}
              label="Kantong masih layak (segel utuh, rantai dingin terjaga, < 30 menit di luar penyimpanan) — kembali ke stok"
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

function BatalForm({ p }: { p: Permintaan }) {
  const action = useBdAction();
  const confirm = useConfirm();
  const [alasan, setAlasan] = useState("");
  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
      <Field label="Batalkan permintaan" className="min-w-60 flex-1">
        <Input value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="Alasan pembatalan" maxLength={255} />
      </Field>
      <Button
        variant="danger-ghost"
        icon={<Ban />}
        loading={action.isPending}
        onClick={async () => {
          if (alasan.trim().length < 3) return toast.error("Isi alasan pembatalan");
          if (!(await confirm({ title: `Batalkan ${p.no_permintaan}?`, description: "Kantong yang sudah dicadangkan akan dikembalikan ke stok.", tone: "danger", confirmText: "Batalkan" }))) return;
          try {
            await action.mutateAsync({ path: `/bank-darah/permintaan/${p.id}/batal`, body: { alasan: alasan.trim() } });
            toast.success("Permintaan dibatalkan");
          } catch (e) {
            toastGagal(e);
          }
        }}
      >
        Batalkan
      </Button>
    </div>
  );
}
