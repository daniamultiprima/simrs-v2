"use client";

/**
 * DRAWER REGISTER JENAZAH — alur kerja petugas kamar jenazah:
 *   1. Identitas  : lengkapi identitas / ciri-ciri, agama (tata cara), tautkan surat kematian (modul Surat)
 *   2. Penyimpanan: masukkan ke lemari pendingin / meja → mulai pemulasaraan
 *   3. Layanan    : memandikan, mengkafani, pengawetan, peti, penyimpanan/hari → ditagihkan otomatis
 *   4. Forensik   : permintaan visum/otopsi penyidik menahan serah terima sampai selesai
 *   5. Serah terima ke keluarga / instansi → cetak berita acara
 * Catatan: jenazah TIDAK ditahan karena tagihan belum lunas.
 */
import { toast } from "sonner";
import { Ban, Box, FileSignature, Gavel, HandHeart, Plus, Printer, Save, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput, NikInput, TeleponInput } from "@/components/ui/standar-input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { DescList } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { useSyncedState } from "@/features/penunjang/use-synced-state";
import {
  LABEL_ASAL,
  LABEL_FORENSIK,
  LABEL_JK,
  LABEL_TRANSPORT,
  STATUS_JENAZAH,
  useJenazah,
  useJenazahAction,
  useLayananJenazah,
  usePapanSlot,
  useSuratKematian,
  type Jenazah,
  type Transportasi,
} from "./api";

const kosong = (v: string) => (v.trim() === "" ? null : v.trim());

function formIdentitas(x: Jenazah) {
  return {
    nama: x.nama,
    identitas_diketahui: Boolean(x.identitas_diketahui),
    jenis_kelamin: x.jenis_kelamin,
    perkiraan_umur: x.perkiraan_umur ?? "",
    agama: x.agama ?? "",
    ciri_ciri: x.ciri_ciri ?? "",
    surat_kematian_id: x.surat_kematian_id ? String(x.surat_kematian_id) : "",
    penagihan: x.penagihan,
    catatan: x.catatan ?? "",
  };
}
const SERAH_KOSONG = { penerima_nama: "", penerima_nik: "", penerima_hubungan: "", penerima_hp: "", penerima_alamat: "", tujuan: "", transportasi: "", ambulans_keterangan: "", barang_titipan: "" };
const FORENSIK_KOSONG = { jenis: "VISUM_LUAR", penyidik_instansi: "", penyidik_no_surat: "", penyidik_tgl_surat: "" };

export function JenazahDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useJenazahAction();
  const { data: x, isLoading } = useJenazah(id);
  const papan = usePapanSlot();
  const layananOpt = useLayananJenazah();
  const surat = useSuratKematian(x?.pasien_id ?? null);
  const boleh = can("jenazah.layani");
  const aktif = Boolean(x && !["DISERAHKAN", "BATAL"].includes(x.status));

  const [ident, setIdent] = useSyncedState(x, () => (x ? formIdentitas(x) : null));
  const [slotId, setSlotId] = useSyncedState(x?.id, () => "");
  const [lay, setLay] = useSyncedState(x?.id, () => ({ layanan_id: "", qty: 1 as number | "", pelaksana: "" }));
  const [fr, setFr] = useSyncedState(x?.id, () => FORENSIK_KOSONG);
  const [catForensik, setCatForensik] = useSyncedState(x?.id, () => "");
  const [serah, setSerah] = useSyncedState(x?.id, () => SERAH_KOSONG);

  const run = async (path: string, msg: string, body?: unknown, method: "post" | "patch" | "delete" = "post") => {
    try {
      await action.mutateAsync({ method, path, body });
      toast.success(msg);
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };

  const simpanIdentitas = () =>
    ident &&
    run(
      `/jenazah/${x!.id}`,
      "Data jenazah tersimpan",
      {
        nama: ident.nama,
        identitas_diketahui: ident.identitas_diketahui,
        jenis_kelamin: ident.jenis_kelamin,
        perkiraan_umur: kosong(ident.perkiraan_umur),
        agama: kosong(ident.agama),
        ciri_ciri: kosong(ident.ciri_ciri),
        surat_kematian_id: ident.surat_kematian_id ? Number(ident.surat_kematian_id) : null,
        penagihan: ident.penagihan,
        catatan: kosong(ident.catatan),
      },
      "patch",
    );

  const slotKosong = (papan.data ?? []).filter((s) => s.kondisi === "BAIK" && (!s.jenazah_id || s.jenazah_id === x?.id));
  const layDipilih = layananOpt.data?.find((l) => String(l.value) === lay.layanan_id);

  const tambahLayanan = async () => {
    if (!lay.layanan_id) return toast.error("Pilih layanan");
    // Dulu Number("1,5") = NaN → `|| 1` diam-diam menagih 1. Kini ditolak bila tidak valid.
    if (!(Number(lay.qty) > 0)) return toast.error("Jumlah harus angka > 0, mis. 2 atau 1,5");
    if (await run(`/jenazah/${x!.id}/layanan`, "Layanan ditagihkan", { layanan_id: Number(lay.layanan_id), qty: Number(lay.qty), pelaksana: kosong(lay.pelaksana) })) setLay({ layanan_id: "", qty: 1, pelaksana: "" });
  };
  const hapusLayanan = async (rowId: number) => {
    if (await confirm({ title: "Hapus layanan ini?", description: "Item tagihan terkait ikut dihapus (hanya bila tagihan masih terbuka).", tone: "danger", confirmText: "Hapus" }))
      await run(`/jenazah/layanan/${rowId}`, "Layanan dihapus", undefined, "delete");
  };
  const mintaForensik = () => {
    if (!fr.penyidik_instansi || !fr.penyidik_no_surat || !fr.penyidik_tgl_surat) return toast.error("Lengkapi instansi, nomor & tanggal surat permintaan penyidik");
    return run(`/jenazah/${x!.id}/forensik`, "Permintaan forensik dicatat", fr);
  };
  const serahkan = async () => {
    if (!serah.penerima_nama || !serah.penerima_hubungan) return toast.error("Nama & hubungan penerima wajib diisi");
    if (!(await confirm({ title: "Serahkan jenazah?", description: `Jenazah ${x!.nama} diserahkan kepada ${serah.penerima_nama}. Setelah ini register tidak bisa diubah.`, confirmText: "Serahkan" }))) return;
    const body = Object.fromEntries(Object.entries(serah).map(([k, v]) => [k, kosong(v)]));
    if (await run(`/jenazah/${x!.id}/serah`, "Jenazah diserahkan", { ...body, transportasi: (serah.transportasi || null) as Transportasi | null, surat_kematian_id: ident?.surat_kematian_id ? Number(ident.surat_kematian_id) : null }))
      window.open(`/cetak/serah-terima-jenazah/${x!.id}`, "_blank");
  };
  const batal = async () => {
    const r = await confirm({ title: "Batalkan register jenazah?", description: "Hanya untuk register yang keliru.", tone: "danger", reason: true, confirmText: "Batalkan" });
    if (r && r !== true) await run(`/jenazah/${x!.id}/batal`, "Register dibatalkan", { alasan: r.reason });
  };

  return (
    <Drawer
      open={id !== null}
      onOpenChange={onOpenChange}
      width="max-w-4xl"
      title={x ? `Jenazah · ${x.nama}` : "Register Jenazah"}
      description={x ? `${x.no_register} · ${LABEL_ASAL[x.asal]} · diterima ${tanggalJam(x.waktu_diterima)}` : undefined}
      footer={
        x && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div>
              {boleh && x.status === "DITERIMA" && (
                <Button variant="danger-ghost" icon={<Ban />} onClick={batal}>
                  Batalkan register
                </Button>
              )}
            </div>
            {x.status === "DISERAHKAN" && (
              <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/serah-terima-jenazah/${x.id}`, "_blank")}>
                Cetak Berita Acara
              </Button>
            )}
          </div>
        )
      }
    >
      {isLoading || !x || !ident ? (
        <Spinner />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={x.status} map={STATUS_JENAZAH} />
            {!x.identitas_diketahui && <Badge tone="danger">Tanpa identitas</Badge>}
            {x.forensik_status === "DIMINTA" && <Badge tone="warning">Menunggu forensik</Badge>}
            {x.no_tagihan && <Badge tone="neutral">Tagihan {x.no_tagihan} · {x.tagihan_status}</Badge>}
          </div>
          <DescList
            items={[
              { label: "No. RM", value: x.no_rm ?? "— (bukan pasien RS)" },
              { label: "Kunjungan", value: x.no_registrasi ? `${x.no_registrasi} · ${x.unit_nama ?? ""}` : "-" },
              { label: "Jenis kelamin", value: LABEL_JK[x.jenis_kelamin] },
              { label: "Waktu meninggal", value: x.waktu_meninggal ? tanggalJam(x.waktu_meninggal) : "-" },
              { label: "Slot", value: x.slot_kode ? `${x.slot_kode} — ${x.slot_nama}${x.lama_simpan_hari ? ` (${x.lama_simpan_hari} hari)` : ""}` : "-" },
              { label: "Surat kematian", value: x.surat_kematian_no ?? "Belum ditautkan" },
              { label: "Pengantar / instansi", value: [x.pengantar, x.asal_instansi].filter(Boolean).join(" · ") || "-" },
              { label: "Penagihan", value: x.penagihan === "KUNJUNGAN" ? "Tagihan kunjungan" : "Tagihan terpisah" },
            ]}
          />

          <FormSection title="Identitas & tata cara" description="Jenazah tanpa identitas: catat ciri-ciri selengkap mungkin; lengkapi bila sudah teridentifikasi.">
            <FormGrid cols={2}>
              <Field label="Nama" required>
                <Input value={ident.nama} disabled={!aktif || !boleh || Boolean(x.pasien_id)} onChange={(e) => setIdent({ ...ident, nama: e.target.value })} />
              </Field>
              <Field label="Identitas">
                <Switch checked={ident.identitas_diketahui} disabled={!aktif || !boleh} onChange={(v) => setIdent({ ...ident, identitas_diketahui: v })} label={ident.identitas_diketahui ? "Diketahui" : "Tanpa identitas"} />
              </Field>
              <Field label="Jenis kelamin">
                <Select value={ident.jenis_kelamin} disabled={!aktif || !boleh} onChange={(e) => setIdent({ ...ident, jenis_kelamin: e.target.value as Jenazah["jenis_kelamin"] })} options={Object.entries(LABEL_JK).map(([value, label]) => ({ value, label }))} />
              </Field>
              <Field label="Perkiraan umur">
                <Input value={ident.perkiraan_umur} disabled={!aktif || !boleh} onChange={(e) => setIdent({ ...ident, perkiraan_umur: e.target.value })} placeholder="mis. ± 40 tahun" />
              </Field>
              <Field label="Agama / tata cara pemulasaraan">
                <Input value={ident.agama} disabled={!aktif || !boleh} onChange={(e) => setIdent({ ...ident, agama: e.target.value })} />
              </Field>
              <Field label="Surat keterangan kematian" hint={x.pasien_id ? "Dibuat di menu Surat Keterangan" : "Hanya untuk pasien RS"}>
                <Select
                  value={ident.surat_kematian_id}
                  disabled={!aktif || !boleh || !x.pasien_id}
                  onChange={(e) => setIdent({ ...ident, surat_kematian_id: e.target.value })}
                  placeholder="Belum ditautkan"
                  options={(surat.data ?? []).map((s) => ({ value: String(s.id), label: `${s.no_surat} · ${tanggal(s.tanggal)}` }))}
                />
              </Field>
              {x.kunjungan_id && (
                <Field label="Penagihan">
                  <Select value={ident.penagihan} disabled={!aktif || !boleh || Boolean(x.layanan?.length)} onChange={(e) => setIdent({ ...ident, penagihan: e.target.value as Jenazah["penagihan"] })} options={[{ value: "KUNJUNGAN", label: "Masuk tagihan kunjungan" }, { value: "TERPISAH", label: "Tagihan terpisah (Umum)" }]} />
                </Field>
              )}
            </FormGrid>
            <Field label="Ciri-ciri / tanda khusus" className="mt-3">
              <Textarea rows={2} value={ident.ciri_ciri} disabled={!aktif || !boleh} onChange={(e) => setIdent({ ...ident, ciri_ciri: e.target.value })} />
            </Field>
            {aktif && boleh && (
              <div className="mt-3 flex justify-end">
                <Button variant="outline" icon={<Save />} loading={action.isPending} onClick={simpanIdentitas}>
                  Simpan identitas
                </Button>
              </div>
            )}
          </FormSection>

          {aktif && boleh && (
            <FormSection title="Penyimpanan & pemulasaraan">
              <div className="flex flex-wrap items-end gap-3">
                <Field label={x.slot_id ? "Pindah ke slot" : "Simpan ke slot"} className="w-64">
                  <Select value={slotId} onChange={(e) => setSlotId(e.target.value)} placeholder="Pilih slot kosong" options={slotKosong.map((s) => ({ value: String(s.id), label: `${s.kode} — ${s.nama}` }))} />
                </Field>
                <Button variant="outline" icon={<Box />} disabled={!slotId} loading={action.isPending} onClick={() => run(`/jenazah/${x.id}/simpan`, "Jenazah disimpan", { slot_id: Number(slotId) })}>
                  Simpan
                </Button>
                {x.status !== "DIPULASARA" && (
                  <Button icon={<Sparkles />} loading={action.isPending} onClick={() => run(`/jenazah/${x.id}/pulasara`, "Pemulasaraan dimulai")}>
                    Mulai pemulasaraan
                  </Button>
                )}
              </div>
            </FormSection>
          )}

          <FormSection title="Layanan pemulasaraan" description="Tarif mengikuti Master → Tarif Layanan (kode JNZ-*).">
            {x.layanan?.length ? (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {x.layanan.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <span className="flex-1">
                      <span className="font-semibold">{l.layanan_nama}</span>
                      <span className="block text-xs text-muted">
                        {tanggalJam(l.waktu)} · {angka(l.qty, 2)} × {rupiah(l.tarif)}
                        {l.pelaksana && ` · ${l.pelaksana}`}
                      </span>
                    </span>
                    <span className="tabular font-semibold">{rupiah(Number(l.qty) * Number(l.tarif))}</span>
                    {boleh && x.status !== "BATAL" && <Button variant="danger-ghost" size="sm" icon={<Trash2 />} aria-label="Hapus" onClick={() => hapusLayanan(l.id)} />}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Belum ada layanan ditagihkan.</p>
            )}
            {boleh && x.status !== "BATAL" && (
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <Field label="Layanan" className="min-w-56 flex-1">
                  <Select value={lay.layanan_id} onChange={(e) => setLay({ ...lay, layanan_id: e.target.value })} placeholder="Pilih layanan" options={(layananOpt.data ?? []).map((l) => ({ value: String(l.value), label: `${l.label}${l.tarif ? ` — ${rupiah(l.tarif)}` : " — tarif belum diatur"}` }))} />
                </Field>
                <Field label={layDipilih?.kode === "JNZ-SIMPAN" ? "Jumlah hari" : "Jumlah"} className="w-28">
                  <AngkaInput value={lay.qty} onChange={(v) => setLay({ ...lay, qty: v })} invalid={lay.qty !== "" && !(lay.qty > 0)} />
                </Field>
                <Field label="Pelaksana" className="w-48">
                  <Input value={lay.pelaksana} onChange={(e) => setLay({ ...lay, pelaksana: e.target.value })} />
                </Field>
                <Button icon={<Plus />} loading={action.isPending} onClick={tambahLayanan}>
                  Tagihkan
                </Button>
              </div>
            )}
          </FormSection>

          <FormSection title="Forensik (visum / otopsi)" description="Permintaan tertulis penyidik. Serah terima ditahan sampai pemeriksaan selesai.">
            {x.forensik_jenis !== "TIDAK" && (
              <Alert tone={x.forensik_status === "DIMINTA" ? "warning" : "success"} title={LABEL_FORENSIK[x.forensik_jenis]}>
                {x.penyidik_instansi} · surat {x.penyidik_no_surat} ({tanggal(x.penyidik_tgl_surat)}) · {x.forensik_status === "DIMINTA" ? "sedang berjalan" : `selesai ${tanggalJam(x.forensik_selesai_at)}`}
                {x.forensik_catatan && ` · ${x.forensik_catatan}`}
              </Alert>
            )}
            {aktif && boleh && x.forensik_status === "DIMINTA" && (
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <Field label="Catatan hasil (no. VeR, dsb.)" className="flex-1">
                  <Input value={catForensik} onChange={(e) => setCatForensik(e.target.value)} />
                </Field>
                <Button icon={<ShieldCheck />} loading={action.isPending} onClick={() => run(`/jenazah/${x.id}/forensik/selesai`, "Forensik selesai", { catatan: kosong(catForensik) })}>
                  Tandai selesai
                </Button>
              </div>
            )}
            {aktif && boleh && x.forensik_status !== "DIMINTA" && (
              <FormGrid cols={2} className="mt-3">
                <Field label="Jenis pemeriksaan">
                  <Select value={fr.jenis} onChange={(e) => setFr({ ...fr, jenis: e.target.value })} options={[{ value: "VISUM_LUAR", label: LABEL_FORENSIK.VISUM_LUAR }, { value: "OTOPSI", label: LABEL_FORENSIK.OTOPSI }]} />
                </Field>
                <Field label="Instansi penyidik">
                  <Input value={fr.penyidik_instansi} onChange={(e) => setFr({ ...fr, penyidik_instansi: e.target.value })} placeholder="mis. Polres ..." />
                </Field>
                <Field label="No. surat permintaan">
                  <Input value={fr.penyidik_no_surat} onChange={(e) => setFr({ ...fr, penyidik_no_surat: e.target.value })} />
                </Field>
                <Field label="Tanggal surat">
                  <div className="flex gap-2">
                    <Input type="date" value={fr.penyidik_tgl_surat} onChange={(e) => setFr({ ...fr, penyidik_tgl_surat: e.target.value })} />
                    <Button variant="outline" icon={<Gavel />} loading={action.isPending} onClick={mintaForensik}>
                      Catat
                    </Button>
                  </div>
                </Field>
              </FormGrid>
            )}
          </FormSection>

          {x.status === "DISERAHKAN" ? (
            <FormSection title="Serah terima">
              <DescList
                items={[
                  { label: "Waktu", value: tanggalJam(x.serah_at) },
                  { label: "Penerima", value: `${x.penerima_nama} (${x.penerima_hubungan})` },
                  { label: "NIK penerima", value: x.penerima_nik ?? "-" },
                  { label: "Tujuan", value: x.tujuan ?? "-" },
                  { label: "Transportasi", value: x.transportasi ? `${LABEL_TRANSPORT[x.transportasi]}${x.ambulans_keterangan ? ` · ${x.ambulans_keterangan}` : ""}` : "-" },
                  { label: "Petugas", value: x.petugas_serah_nama ?? "-" },
                ]}
              />
            </FormSection>
          ) : (
            aktif &&
            boleh && (
              <FormSection title="Serah terima jenazah" description={!x.identitas_diketahui ? "Jenazah tanpa identitas hanya diserahkan kepada instansi berwenang (kepolisian / dinas sosial) atau keluarga yang sudah teridentifikasi." : undefined}>
                {x.forensik_status === "DIMINTA" && <Alert tone="warning">Serah terima belum dapat dilakukan — pemeriksaan forensik masih berjalan.</Alert>}
                <FormGrid cols={2} className="mt-3">
                  <Field label="Nama penerima" required>
                    <Input value={serah.penerima_nama} onChange={(e) => setSerah({ ...serah, penerima_nama: e.target.value })} />
                  </Field>
                  <Field label="Hubungan / instansi" required>
                    <Input value={serah.penerima_hubungan} onChange={(e) => setSerah({ ...serah, penerima_hubungan: e.target.value })} placeholder="Anak / Istri / Polsek ..." />
                  </Field>
                  <Field label="NIK penerima">
                    <NikInput value={serah.penerima_nik} onChange={(v) => setSerah({ ...serah, penerima_nik: v })} />
                  </Field>
                  <Field label="No. HP">
                    <TeleponInput value={serah.penerima_hp} onChange={(v) => setSerah({ ...serah, penerima_hp: v })} />
                  </Field>
                  <Field label="Alamat penerima">
                    <Input value={serah.penerima_alamat} onChange={(e) => setSerah({ ...serah, penerima_alamat: e.target.value })} />
                  </Field>
                  <Field label="Tujuan (rumah duka / pemakaman)">
                    <Input value={serah.tujuan} onChange={(e) => setSerah({ ...serah, tujuan: e.target.value })} />
                  </Field>
                  <Field label="Transportasi">
                    <Select value={serah.transportasi} onChange={(e) => setSerah({ ...serah, transportasi: e.target.value })} placeholder="Pilih" options={Object.entries(LABEL_TRANSPORT).map(([value, label]) => ({ value, label }))} />
                  </Field>
                  <Field label="Keterangan ambulans (no. polisi)">
                    <Input value={serah.ambulans_keterangan} onChange={(e) => setSerah({ ...serah, ambulans_keterangan: e.target.value })} />
                  </Field>
                </FormGrid>
                <Field label="Barang milik almarhum yang diserahkan" className="mt-3">
                  <Textarea rows={2} value={serah.barang_titipan} onChange={(e) => setSerah({ ...serah, barang_titipan: e.target.value })} />
                </Field>
                <div className="mt-3 flex justify-end">
                  <Button icon={<HandHeart />} loading={action.isPending} disabled={x.forensik_status === "DIMINTA"} onClick={serahkan}>
                    Serahkan & cetak berita acara
                  </Button>
                </div>
              </FormSection>
            )
          )}
          {x.status === "BATAL" && (
            <Alert tone="danger" title="Register dibatalkan">
              <FileSignature className="mr-1 inline size-4" />
              {x.alasan_batal}
            </Alert>
          )}
        </div>
      )}
    </Drawer>
  );
}
