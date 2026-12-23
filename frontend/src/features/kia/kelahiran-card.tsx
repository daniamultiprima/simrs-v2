"use client";

/**
 * KELAHIRAN (RME → KIA & KB → Kelahiran) — catatan kelahiran per bayi pada kunjungan persalinan IBU
 * (backend kia/kelahiran.js, tabel kia_kelahiran migrasi 633). Kembar = beberapa catatan (urutan / jumlah bayi).
 *   - Simpan → backend otomatis membuat catatan RL 3.7 (kia_neonatal) dan, bila dipilih, mendaftarkan pasien
 *     bayi "BY NY <NAMA IBU>" (+ kunjungan rawat gabung bila ibu sedang rawat inap).
 *   - "Daftarkan bayi" untuk bayi lahir hidup yang belum terdaftar; sesudah terdaftar catatan tidak dapat dihapus.
 *   - Tautan lanjutan: pasien bayi, kunjungan rawat gabung, Data Kelahiran (Akta), Surat Keterangan Lahir (prafill).
 * Izin mengikuti backend: baca rme.lihat / pelaporan.lihat, tulis rme.tulis pada kunjungan ibu yang masih aktif.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Baby, Calculator, ExternalLink, FileBadge, FileText, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { AngkaInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import { useKunjungan } from "@/features/rme/kunjungan-hooks";
import type { KunjunganDetail } from "@/features/rme/types";
import { useJenisSurat } from "@/features/surat/api";
import { SuratForm, type SuratAwal } from "@/features/surat/surat-form";
import {
  BATAS,
  KOMPONEN_APGAR,
  dariInputWaktu,
  galatAngka,
  galatWaktuLahir,
  keInputWaktu,
  namaBayiSementara,
  tafsirApgar,
  useKelahiran,
  useKelahiranMutation,
  type CaraLahir,
  type DaftarKelahiran,
  type JenisKelaminBayi,
  type Kelahiran,
  type KelahiranBaruBody,
  type KelahiranBody,
  type NilaiAngka,
  type StatusLahir,
} from "./kelahiran-api";

/** Profesi yang lazim menolong persalinan (filter dropdown penolong). */
const PROFESI_PENOLONG = ["DOKTER_SPESIALIS", "DOKTER", "BIDAN", "PERAWAT"];
const opsiDari = (r: Record<string, string>) => Object.entries(r).map(([value, label]) => ({ value, label }));
const nilaiAngka = (v: number | null | undefined): NilaiAngka => (v === null || v === undefined ? "" : Number(v));
const kirimAngka = (v: NilaiAngka) => (v === "" || Number.isNaN(v) ? null : v);

export function KelahiranCard({ kid, tanggalKunjungan, writable }: { kid: number; tanggalKunjungan: string | null; writable: boolean }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const q = useKelahiran(kid);
  const ibu = useKunjungan(kid).data;
  // Tulis = kunjungan masih bisa ditulis (writable dari ruang kerja) + izin rme.tulis (requirePermission TULIS di backend).
  const bolehTulis = writable && can("rme.tulis");
  const bolehSurat = can("surat.tambah");
  const bolehAkta = can("rme.lihat", "pelaporan.lihat");
  const [form, setForm] = useState<{ lahir: Kelahiran | null } | null>(null);
  const [daftar, setDaftar] = useState<Kelahiran | null>(null);
  const [skl, setSkl] = useState<SuratAwal | null>(null);
  const hapus = useKelahiranMutation(kid, (id: number) => api.delete(`/kia/kelahiran/${id}`));

  if (q.isLoading) return <Card><Spinner /></Card>;
  if (q.error || !q.data) return <Card><ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;
  const d = q.data;
  const rows = d.kelahiran;
  const jumlahTercatat = rows.reduce((m, r) => Math.max(m, Number(r.jumlah_bayi)), 0);

  return (
    <Card>
      <CardHeader
        icon={<Baby />}
        title="Kelahiran"
        description="Catatan per bayi (kembar = satu catatan per bayi): waktu lahir, BB/PB/LK, gestasi, APGAR, cara lahir & penolong. Otomatis menjadi data RL 3.7, pasien bayi, akta & SATUSEHAT."
        actions={bolehTulis && <Button size="sm" icon={<Plus />} onClick={() => setForm({ lahir: null })}>Catat kelahiran</Button>}
      />
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map((r) => {
            const hidup = r.status_lahir === "HIDUP";
            const terdaftar = Boolean(r.bayi_pasien_id);
            const apgar = [r.apgar_1, r.apgar_5, r.apgar_10];
            const t5 = tafsirApgar(r.apgar_5 ?? r.apgar_1);
            return (
              <li key={r.id} className="rounded-xl border border-border p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold">
                      Bayi ke-{r.urutan}
                      {Number(r.jumlah_bayi) > 1 ? ` dari ${r.jumlah_bayi}` : ""} · {r.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan"} · {tanggalJam(r.waktu_lahir)}
                    </p>
                    <p className="text-muted">
                      {[
                        r.berat_lahir_gram !== null && `BB ${angka(r.berat_lahir_gram)} g`,
                        r.panjang_badan_cm !== null && `PB ${angka(r.panjang_badan_cm, 1)} cm`,
                        r.lingkar_kepala_cm !== null && `LK ${angka(r.lingkar_kepala_cm, 1)} cm`,
                        r.usia_gestasi_minggu !== null && `${r.usia_gestasi_minggu} mg`,
                        d.cara_lahir[r.cara_lahir] ?? r.cara_lahir,
                        apgar.some((a) => a !== null) && `APGAR ${apgar.map((a) => a ?? "–").join("/")}`,
                        r.penolong_nama && `Penolong ${r.penolong_nama}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge tone={hidup ? "success" : "danger"}>{d.status_lahir[r.status_lahir] ?? r.status_lahir}</Badge>
                      {Number(r.imd) ? <Badge tone="primary">IMD</Badge> : null}
                      {hidup && r.berat_lahir_gram !== null && Number(r.berat_lahir_gram) < 2500 && <Badge tone="warning">BBLR</Badge>}
                      {hidup && t5 && t5.tone !== "success" && <Badge tone={t5.tone}>{t5.label}</Badge>}
                      {terdaftar ? (
                        <Badge tone="info">Terdaftar sebagai pasien</Badge>
                      ) : hidup ? (
                        <Badge tone="warning">Bayi belum didaftarkan</Badge>
                      ) : null}
                    </div>
                    {terdaftar && (
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                        <Link href={`/pasien/${r.bayi_pasien_id}`} className="inline-flex items-center gap-1 font-semibold text-primary-700 hover:underline dark:text-primary-300">
                          {r.bayi_nama} · RM {r.bayi_no_rm} <ExternalLink className="size-3.5" />
                        </Link>
                        {r.bayi_kunjungan_id ? (
                          <Link href={`/kunjungan/${r.bayi_kunjungan_id}`} className="inline-flex items-center gap-1 text-primary-700 hover:underline dark:text-primary-300">
                            Kunjungan rawat gabung {r.bayi_no_registrasi} <ExternalLink className="size-3.5" />
                          </Link>
                        ) : (
                          <span className="text-xs text-muted">Tanpa kunjungan bayi (daftarkan kunjungan bayi dari menu pendaftaran bila perlu)</span>
                        )}
                      </p>
                    )}
                    {r.catatan && <p className="text-xs text-muted">Catatan: {r.catatan}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    {bolehTulis && hidup && !terdaftar && (
                      <Button size="xs" icon={<UserPlus />} onClick={() => setDaftar(r)}>
                        Daftarkan bayi
                      </Button>
                    )}
                    {hidup && bolehSurat && <TombolSkl kid={kid} lahir={r} ibu={ibu} onSiap={setSkl} />}
                    {hidup && bolehAkta && (
                      <Link
                        href={`/satusehat/kelahiran?${new URLSearchParams({ q: r.bayi_no_rm ?? ibu?.no_rm ?? "", dari: r.waktu_lahir.slice(0, 10) }).toString()}`}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-border-strong bg-surface px-2 text-xs font-medium hover:bg-surface-2"
                      >
                        <FileBadge className="size-3.5" /> Lanjut ke Data Kelahiran (Akta)
                      </Link>
                    )}
                    {bolehTulis && <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => setForm({ lahir: r })} aria-label={`Ubah kelahiran bayi ke-${r.urutan}`} />}
                    {bolehTulis && !terdaftar && (
                      <Button
                        size="xs"
                        variant="danger-ghost"
                        icon={<Trash2 />}
                        aria-label={`Hapus kelahiran bayi ke-${r.urutan}`}
                        onClick={async () => {
                          if (!(await confirm({ title: `Hapus catatan kelahiran bayi ke-${r.urutan}?`, description: "Catatan RL 3.7 yang dibuat dari kelahiran ini ikut terhapus.", tone: "danger", confirmText: "Hapus" }))) return;
                          await hapus.mutateAsync(r.id).then(() => toast.success("Catatan kelahiran dihapus")).catch((e) => toastGagal(e));
                        }}
                      />
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          title="Belum ada catatan kelahiran"
          description={bolehTulis ? "Catat setiap bayi yang lahir pada persalinan ini — pasien bayi dapat langsung didaftarkan." : "Kelahiran dicatat oleh bidan/dokter penolong pada kunjungan persalinan ibu."}
        />
      )}
      {rows.some((r) => r.bayi_pasien_id) && <p className="mt-3 text-xs text-muted">Bayi yang sudah terdaftar tidak dapat dihapus dari catatan kelahiran — koreksi datanya dengan tombol ubah (tanggal/jam lahir & jenis kelamin pasien bayi ikut diperbarui).</p>}
      {form && (
        <KelahiranForm
          kid={kid}
          d={d}
          lahir={form.lahir}
          tanggalKunjungan={tanggalKunjungan}
          urutanBaru={rows.reduce((m, r) => Math.max(m, Number(r.urutan)), 0) + 1}
          jumlahTercatat={jumlahTercatat}
          urutanTerpakai={rows.map((r) => Number(r.urutan))}
          ibuRawatInap={ibu?.jenis === "RI"}
          onClose={() => setForm(null)}
        />
      )}
      {daftar && <DaftarkanBayiModal kid={kid} lahir={daftar} ibuRawatInap={ibu?.jenis === "RI"} onClose={() => setDaftar(null)} />}
      {skl && <SuratForm open onOpenChange={(o) => !o && setSkl(null)} awal={skl} onCreated={(id) => window.open(`/cetak/surat/${id}`, "_blank", "noopener")} />}
    </Card>
  );
}

// -----------------------------------------------------------------------------
// Surat Keterangan Lahir (katalog surat KET_LAHIR) — prafill dari catatan kelahiran
// -----------------------------------------------------------------------------
function TombolSkl({ kid, lahir: r, ibu, onSiap }: { kid: number; lahir: Kelahiran; ibu: KunjunganDetail | undefined; onSiap: (a: SuratAwal) => void }) {
  // Dirender hanya untuk pemilik izin surat.tambah (katalog /surat/jenis butuh surat.lihat/surat.tambah).
  const katalog = useJenisSurat();
  const [memuat, setMemuat] = useState(false);
  /** Prafill Surat Keterangan Lahir (katalog surat KET_LAHIR) dari catatan kelahiran. */
  const buka = async () => {
    if (!ibu) return;
    setMemuat(true);
    let profesi: string | null = null;
    try {
      if (r.penolong_id) profesi = (await api.get<{ profesi: string }>(`/master/nakes/${r.penolong_id}`)).profesi ?? null;
    } catch {
      profesi = null; // penolong tetap bisa dipilih manual di form surat
    } finally {
      setMemuat(false);
    }
    const dokter = profesi !== null && ["DOKTER", "DOKTER_SPESIALIS"].includes(profesi);
    const jumlah = Number(r.jumlah_bayi);
    onSiap({
      jenis: "KET_LAHIR",
      pasien: { id: ibu.pasien_id, no_rm: ibu.no_rm ?? "", nama: ibu.pasien_nama ?? "", jenis_kelamin: ibu.jenis_kelamin ?? "P", tanggal_lahir: ibu.tanggal_lahir ?? "", umur: ibu.umur },
      kunjunganId: kid,
      dokterId: dokter ? r.penolong_id : null,
      data: {
        nama_bayi: r.bayi_nama ?? namaBayiSementara(ibu.pasien_nama, Number(r.urutan), jumlah),
        jenis_kelamin_bayi: r.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan",
        tanggal_lahir: r.waktu_lahir.slice(0, 10),
        jam_lahir: r.waktu_lahir.slice(11, 16),
        ...(r.berat_lahir_gram !== null && { berat_badan: Number(r.berat_lahir_gram) }),
        ...(r.panjang_badan_cm !== null && { panjang_badan: Number(r.panjang_badan_cm) }),
        ...(r.lingkar_kepala_cm !== null && { lingkar_kepala: Number(r.lingkar_kepala_cm) }),
        jenis_kelahiran: jumlah <= 1 ? "Tunggal" : jumlah === 2 ? "Kembar 2" : jumlah === 3 ? "Kembar 3" : "Lainnya",
        cara_lahir: ({ SPONTAN: "Spontan", SPONTAN_PENYULIT: "Spontan", SC: "Sectio caesarea", VAKUM: "Vakum", FORSEP: "Forceps" } as Record<CaraLahir, string>)[r.cara_lahir],
        ...(profesi && { penolong: dokter ? "Dokter" : profesi === "BIDAN" ? "Bidan" : "Lainnya" }),
      },
    });
  };
  return (
    <Button size="xs" variant="outline" icon={<FileText />} disabled={!ibu || !katalog.data} loading={memuat} onClick={buka}>
      Buat Surat Keterangan Lahir
    </Button>
  );
}

// -----------------------------------------------------------------------------
// Daftarkan bayi (POST /kia/kelahiran/:lid/daftarkan-bayi)
// -----------------------------------------------------------------------------
function DaftarkanBayiModal({ kid, lahir, ibuRawatInap, onClose }: { kid: number; lahir: Kelahiran; ibuRawatInap: boolean; onClose: () => void }) {
  const [kunjunganBayi, setKunjunganBayi] = useState(true);
  const daftar = useKelahiranMutation(kid, () => api.post<Kelahiran>(`/kia/kelahiran/${lahir.id}/daftarkan-bayi`, { kunjungan_bayi: kunjunganBayi }));
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Daftarkan bayi ke-${lahir.urutan} sebagai pasien?`}
      description="Pasien bayi dibuat dengan nama sementara “BY NY <nama ibu>”, tanggal & jam lahir, alamat/agama/penjamin mengikuti ibu, dan tertaut ke pasien ibu."
      onSubmit={() =>
        daftar
          .mutateAsync()
          .then((r) => {
            toast.success(`Bayi terdaftar — ${r.bayi_nama ?? "pasien bayi"}, RM ${r.bayi_no_rm ?? "-"}`);
            onClose();
          })
          .catch((e) => toastGagal(e))
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" icon={<UserPlus />} loading={daftar.isPending}>
            Daftarkan bayi
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          {lahir.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan"} · lahir {tanggalJam(lahir.waktu_lahir)}
          {lahir.berat_lahir_gram !== null ? ` · ${angka(lahir.berat_lahir_gram)} g` : ""}
        </p>
        <Checkbox
          checked={kunjunganBayi}
          onChange={(e) => setKunjunganBayi(e.target.checked)}
          label="Buat kunjungan rawat gabung bersama ibu (cara masuk: Lahir di RS)"
        />
        {!ibuRawatInap && kunjunganBayi && <Alert tone="info">Kunjungan rawat gabung hanya dibuat bila kunjungan ibu adalah rawat inap yang masih berjalan — selain itu hanya data pasien bayi yang dibuat.</Alert>}
        <Alert tone="warning">Pendaftaran tidak dapat dibatalkan dari sini; nama resmi bayi diganti lewat ubah data pasien setelah akta lahir terbit.</Alert>
      </div>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Form catat / ubah kelahiran
// -----------------------------------------------------------------------------
type FormLahir = {
  waktu: string; // datetime-local
  jenis_kelamin: JenisKelaminBayi | "";
  status_lahir: StatusLahir;
  berat_lahir_gram: NilaiAngka;
  panjang_badan_cm: NilaiAngka;
  lingkar_kepala_cm: NilaiAngka;
  usia_gestasi_minggu: NilaiAngka;
  cara_lahir: CaraLahir;
  penolong_id: number | null;
  apgar_1: NilaiAngka;
  apgar_5: NilaiAngka;
  apgar_10: NilaiAngka;
  imd: boolean;
  catatan: string;
  // khusus catatan baru
  urutan: NilaiAngka;
  jumlah_bayi: NilaiAngka;
  daftarkan_bayi: boolean;
  kunjungan_bayi: boolean;
};

function KelahiranForm({
  kid,
  d,
  lahir,
  tanggalKunjungan,
  urutanBaru,
  jumlahTercatat,
  urutanTerpakai,
  ibuRawatInap,
  onClose,
}: {
  kid: number;
  d: DaftarKelahiran;
  lahir: Kelahiran | null;
  tanggalKunjungan: string | null;
  urutanBaru: number;
  jumlahTercatat: number;
  urutanTerpakai: number[];
  ibuRawatInap: boolean;
  onClose: () => void;
}) {
  const baru = !lahir;
  const terdaftar = Boolean(lahir?.bayi_pasien_id);
  const [f, setF] = useState<FormLahir>(() => {
    // Kembaran berikutnya: salin waktu/cara lahir/gestasi/penolong dari bayi sebelumnya agar tidak mengetik ulang.
    const prev = d.kelahiran[d.kelahiran.length - 1];
    const sumber = lahir ?? null;
    return {
      waktu: sumber ? keInputWaktu(sumber.waktu_lahir) : prev ? keInputWaktu(prev.waktu_lahir) : toInputDateTime(),
      jenis_kelamin: sumber?.jenis_kelamin ?? "",
      status_lahir: sumber?.status_lahir ?? "HIDUP",
      berat_lahir_gram: nilaiAngka(sumber?.berat_lahir_gram),
      panjang_badan_cm: nilaiAngka(sumber?.panjang_badan_cm),
      lingkar_kepala_cm: nilaiAngka(sumber?.lingkar_kepala_cm),
      usia_gestasi_minggu: nilaiAngka(sumber?.usia_gestasi_minggu ?? prev?.usia_gestasi_minggu),
      cara_lahir: sumber?.cara_lahir ?? prev?.cara_lahir ?? "SPONTAN",
      penolong_id: sumber ? sumber.penolong_id : prev?.penolong_id ?? null,
      apgar_1: nilaiAngka(sumber?.apgar_1),
      apgar_5: nilaiAngka(sumber?.apgar_5),
      apgar_10: nilaiAngka(sumber?.apgar_10),
      imd: Boolean(Number(sumber?.imd ?? 0)),
      catatan: sumber?.catatan ?? "",
      urutan: urutanBaru,
      jumlah_bayi: Math.max(jumlahTercatat, urutanBaru, 1),
      daftarkan_bayi: true,
      kunjungan_bayi: true,
    };
  });
  const penolongAwal = lahir ? lahir.penolong_nama ?? undefined : d.kelahiran[d.kelahiran.length - 1]?.penolong_nama ?? undefined;
  const set = <K extends keyof FormLahir>(k: K, v: FormLahir[K]) => setF((p) => ({ ...p, [k]: v }));
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const [coba, setCoba] = useState(false);
  const hidup = f.status_lahir === "HIDUP";

  // Validasi klien — cermin dasarSchema + cekHidup + buatSchema (kelahiran.js).
  const err = useMemo(() => {
    const e: Record<string, string | undefined> = {
      waktu_lahir: galatWaktuLahir(f.waktu, baru ? tanggalKunjungan : null),
      jenis_kelamin: f.jenis_kelamin ? undefined : "Jenis kelamin bayi wajib dipilih",
      berat_lahir_gram: galatAngka(f.berat_lahir_gram, BATAS.berat_lahir_gram, hidup),
      panjang_badan_cm: galatAngka(f.panjang_badan_cm, BATAS.panjang_badan_cm),
      lingkar_kepala_cm: galatAngka(f.lingkar_kepala_cm, BATAS.lingkar_kepala_cm),
      usia_gestasi_minggu: galatAngka(f.usia_gestasi_minggu, BATAS.usia_gestasi_minggu, hidup),
      apgar_1: galatAngka(f.apgar_1, BATAS.apgar),
      apgar_5: galatAngka(f.apgar_5, BATAS.apgar),
      apgar_10: galatAngka(f.apgar_10, BATAS.apgar),
      status_lahir: terdaftar && !hidup ? "Bayi sudah terdaftar sebagai pasien — status tidak dapat diubah menjadi lahir mati" : undefined,
      catatan: f.catatan.length > 500 ? "Maksimal 500 karakter" : undefined,
    };
    if (baru) {
      e.jumlah_bayi = galatAngka(f.jumlah_bayi, BATAS.jumlah_bayi, true);
      e.urutan = galatAngka(f.urutan, BATAS.jumlah_bayi, true);
      if (!e.urutan && f.urutan !== "" && f.jumlah_bayi !== "" && f.urutan > f.jumlah_bayi) e.urutan = "Urutan melebihi jumlah bayi";
      if (!e.urutan && f.urutan !== "" && urutanTerpakai.includes(f.urutan)) e.urutan = `Bayi ke-${f.urutan} sudah dicatat`;
    }
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Record<string, string>;
  }, [f, hidup, baru, terdaftar, tanggalKunjungan, urutanTerpakai]);
  const galat = (k: string) => (coba ? err[k] : undefined) ?? errServer[k];

  const simpan = useKelahiranMutation(kid, () => {
    const body: KelahiranBody = {
      waktu_lahir: dariInputWaktu(f.waktu),
      jenis_kelamin: f.jenis_kelamin as JenisKelaminBayi,
      status_lahir: f.status_lahir,
      berat_lahir_gram: kirimAngka(f.berat_lahir_gram),
      panjang_badan_cm: kirimAngka(f.panjang_badan_cm),
      lingkar_kepala_cm: kirimAngka(f.lingkar_kepala_cm),
      usia_gestasi_minggu: kirimAngka(f.usia_gestasi_minggu),
      cara_lahir: f.cara_lahir,
      penolong_id: f.penolong_id,
      apgar_1: kirimAngka(f.apgar_1),
      apgar_5: kirimAngka(f.apgar_5),
      apgar_10: kirimAngka(f.apgar_10),
      imd: f.imd,
      catatan: f.catatan.trim() || null,
    };
    if (lahir) return api.put<Kelahiran>(`/kia/kelahiran/${lahir.id}`, body);
    const b: KelahiranBaruBody = {
      ...body,
      urutan: kirimAngka(f.urutan),
      jumlah_bayi: kirimAngka(f.jumlah_bayi) ?? 1,
      daftarkan_bayi: hidup && f.daftarkan_bayi,
      kunjungan_bayi: f.kunjungan_bayi,
    };
    return api.post<Kelahiran>(`/kia/kunjungan/${kid}/kelahiran`, b);
  });

  const submit = async () => {
    setCoba(true);
    setErrServer({});
    if (Object.keys(err).length) {
      toast.error("Periksa kembali isian kelahiran");
      return;
    }
    try {
      const r = await simpan.mutateAsync();
      toast.success(r.bayi_pasien_id && !lahir?.bayi_pasien_id ? `Kelahiran dicatat — bayi terdaftar RM ${r.bayi_no_rm}` : "Catatan kelahiran disimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    }
  };

  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={lahir ? `Ubah kelahiran bayi ke-${lahir.urutan}` : "Catat kelahiran"}
      description={lahir ? (terdaftar ? `Bayi terdaftar: ${lahir.bayi_nama} (RM ${lahir.bayi_no_rm}) — tanggal/jam lahir & jenis kelamin pasien bayi ikut diperbarui.` : undefined) : `Kunjungan persalinan ibu sejak ${tanggal(tanggalKunjungan)}. Kembar: catat satu per satu (bayi ke-1, ke-2, …).`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>
            {baru && hidup && f.daftarkan_bayi ? "Simpan & daftarkan bayi" : "Simpan"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormSection title="Kelahiran">
          <FormGrid cols={3}>
            <Field label="Tanggal & jam lahir" required error={galat("waktu_lahir")}>
              <Input type="datetime-local" value={f.waktu} min={baru && tanggalKunjungan ? `${tanggalKunjungan.slice(0, 10)}T00:00` : undefined} max={toInputDateTime()} onChange={(e) => set("waktu", e.target.value)} />
            </Field>
            <Field label="Jenis kelamin" required error={galat("jenis_kelamin")}>
              <div className="flex h-10 items-center gap-4" role="radiogroup">
                <Radio name="jk-bayi" checked={f.jenis_kelamin === "L"} onChange={() => set("jenis_kelamin", "L")} label="Laki-laki" />
                <Radio name="jk-bayi" checked={f.jenis_kelamin === "P"} onChange={() => set("jenis_kelamin", "P")} label="Perempuan" />
              </div>
            </Field>
            <Field label="Kondisi lahir" required error={galat("status_lahir")} hint={terdaftar ? "Bayi sudah terdaftar — tetap lahir hidup" : undefined}>
              <Select value={f.status_lahir} disabled={terdaftar} onChange={(e) => set("status_lahir", e.target.value as StatusLahir)} options={opsiDari(d.status_lahir)} />
            </Field>
            {baru && (
              <>
                <Field label="Jumlah bayi pada persalinan ini" required error={galat("jumlah_bayi")} hint="1 = tunggal, 2 = kembar dua, …">
                  <AngkaInput bulat value={f.jumlah_bayi} onChange={(v) => set("jumlah_bayi", v)} invalid={Boolean(galat("jumlah_bayi"))} />
                </Field>
                <Field label="Bayi ke-" required error={galat("urutan")}>
                  <AngkaInput bulat value={f.urutan} onChange={(v) => set("urutan", v)} invalid={Boolean(galat("urutan"))} />
                </Field>
              </>
            )}
            <Field label="Cara lahir" required error={galat("cara_lahir")}>
              <Select value={f.cara_lahir} onChange={(e) => set("cara_lahir", e.target.value as CaraLahir)} options={opsiDari(d.cara_lahir)} />
            </Field>
            <Field label="Penolong persalinan" error={galat("penolong_id")} hint="Dokter / bidan yang menolong">
              <Combobox endpoint="/master/nakes/options" params={{ profesi: PROFESI_PENOLONG }} value={f.penolong_id} initialLabel={penolongAwal} onChange={(v) => set("penolong_id", (v as number | null) ?? null)} placeholder="Pilih penolong" />
            </Field>
            <Field label="Usia gestasi" required={hidup} error={galat("usia_gestasi_minggu")}>
              <AngkaInput bulat value={f.usia_gestasi_minggu} onChange={(v) => set("usia_gestasi_minggu", v)} trailing="minggu" placeholder="20–45" invalid={Boolean(galat("usia_gestasi_minggu"))} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Antropometri">
          <FormGrid cols={3}>
            <Field label="Berat lahir" required={hidup} error={galat("berat_lahir_gram")} hint={f.berat_lahir_gram !== "" && !Number.isNaN(f.berat_lahir_gram) && f.berat_lahir_gram < 2500 && !galat("berat_lahir_gram") ? "BBLR (< 2.500 g)" : undefined}>
              <AngkaInput bulat value={f.berat_lahir_gram} onChange={(v) => set("berat_lahir_gram", v)} trailing="gram" placeholder="mis. 3.200" invalid={Boolean(galat("berat_lahir_gram"))} />
            </Field>
            <Field label="Panjang badan" error={galat("panjang_badan_cm")}>
              <AngkaInput value={f.panjang_badan_cm} onChange={(v) => set("panjang_badan_cm", v)} trailing="cm" placeholder="20–70" invalid={Boolean(galat("panjang_badan_cm"))} />
            </Field>
            <Field label="Lingkar kepala" error={galat("lingkar_kepala_cm")}>
              <AngkaInput value={f.lingkar_kepala_cm} onChange={(v) => set("lingkar_kepala_cm", v)} trailing="cm" placeholder="20–60" invalid={Boolean(galat("lingkar_kepala_cm"))} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Skor APGAR" description="Isi angka 0–10 langsung, atau hitung dari 5 komponen (masing-masing 0–2).">
          <FormGrid cols={3}>
            <ApgarField label="Menit ke-1" value={f.apgar_1} onChange={(v) => set("apgar_1", v)} error={galat("apgar_1")} />
            <ApgarField label="Menit ke-5" value={f.apgar_5} onChange={(v) => set("apgar_5", v)} error={galat("apgar_5")} />
            <ApgarField label="Menit ke-10" value={f.apgar_10} onChange={(v) => set("apgar_10", v)} error={galat("apgar_10")} />
          </FormGrid>
        </FormSection>

        <FormGrid cols={2}>
          <div className="space-y-2">
            <Checkbox checked={f.imd} onChange={(e) => set("imd", e.target.checked)} label="Inisiasi menyusu dini (IMD) dilakukan" />
            {baru && hidup && (
              <>
                <Checkbox checked={f.daftarkan_bayi} onChange={(e) => set("daftarkan_bayi", e.target.checked)} label="Langsung daftarkan bayi sebagai pasien (BY NY <nama ibu>)" />
                {f.daftarkan_bayi && (
                  <Checkbox
                    checked={f.kunjungan_bayi}
                    onChange={(e) => set("kunjungan_bayi", e.target.checked)}
                    label={ibuRawatInap ? "Buat kunjungan rawat gabung bersama ibu" : "Buat kunjungan rawat gabung (hanya bila ibu rawat inap)"}
                  />
                )}
              </>
            )}
          </div>
          <Field label="Catatan" error={galat("catatan")}>
            <Textarea rows={2} maxLength={500} value={f.catatan} onChange={(e) => set("catatan", e.target.value)} />
          </Field>
        </FormGrid>
        {!hidup && <Alert tone="info">Lahir mati dicatat ke RL 3.7 pada kunjungan ibu dan tidak didaftarkan sebagai pasien. Berat & usia gestasi tetap dianjurkan diisi.</Alert>}
      </div>
    </Modal>
  );
}

/** Isian APGAR dengan kalkulator 5 komponen (A-P-G-A-R × 0–2). */
function ApgarField({ label, value, onChange, error }: { label: string; value: NilaiAngka; onChange: (v: NilaiAngka) => void; error?: string }) {
  const [hitung, setHitung] = useState(false);
  const [komp, setKomp] = useState<(number | null)[]>(() => KOMPONEN_APGAR.map(() => null));
  const t = tafsirApgar(value === "" ? null : value);
  const pilih = (i: number, v: number | null) => {
    const next = komp.map((x, j) => (j === i ? v : x));
    setKomp(next);
    if (next.every((x) => x !== null)) onChange(next.reduce<number>((s, x) => s + (x ?? 0), 0));
  };
  return (
    <div className="space-y-2">
      <Field label={`APGAR ${label}`} error={error} hint={!error && t ? t.label : undefined}>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <AngkaInput bulat value={value} onChange={onChange} placeholder="0–10" invalid={Boolean(error)} />
          </div>
          <Button variant="outline" icon={<Calculator />} onClick={() => setHitung((h) => !h)} aria-expanded={hitung} aria-label={`Hitung APGAR ${label} dari komponen`}>
            {hitung ? "Tutup" : "Hitung"}
          </Button>
        </div>
      </Field>
      {hitung && (
        <div className="space-y-1.5 rounded-lg border border-border p-2">
          {KOMPONEN_APGAR.map((k, i) => (
            <label key={k.key} className="block text-xs">
              <span className="font-semibold">{k.judul}</span>
              <Select
                className="mt-0.5"
                aria-label={`${k.judul} ${label}`}
                value={komp[i] ?? ""}
                onChange={(e) => pilih(i, e.target.value === "" ? null : Number(e.target.value))}
                placeholder="—"
                options={k.opsi.map((o, n) => ({ value: n, label: `${n} — ${o}` }))}
              />
            </label>
          ))}
          <p className="text-xs text-muted">
            Total: <b>{komp.every((x) => x !== null) ? komp.reduce<number>((s, x) => s + (x ?? 0), 0) : "lengkapi 5 komponen"}</b>
          </p>
        </div>
      )}
    </div>
  );
}
