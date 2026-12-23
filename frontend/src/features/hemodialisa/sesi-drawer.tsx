"use client";

/**
 * DRAWER SESI HEMODIALISA — alur kerja perawat HD:
 *   1. Pre-HD   : BB pre, TD pre, keluhan, akses vaskular, resep dialisis (QB, QD, UF goal, durasi, heparin)
 *   2. Mulai    : mesin → DIPAKAI (wajib mesin + BB & TD pre)
 *   3. Intra-HD : observasi berkala (TD, nadi, QB, UF rate, TMP, VP)
 *   4. Selesai  : BB post, TD post, UF tercapai, komplikasi → tindakan HD ditagihkan
 */
import { toast } from "sonner";
import { Ban, CheckCircle2, Play, Plus, Save, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jam, jenisKelamin, tanggalHari, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { DescList } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { useSyncedState } from "@/features/penunjang/use-synced-state";
import { LABEL_AKSES, LABEL_SHIFT, STATUS_SESI, useHdAction, useSesi, type AksesVaskular, type Sesi } from "./api";

/** Nilai AngkaInput: number, "" (kosong), atau NaN (teks tidak valid → ditolak sebelum kirim). */
type Num = number | "";
const PRE_TEKS = ["akses_vaskular", "td_pre", "keluhan_pre", "dialisat", "dialiser", "catatan"] as const;
// Format Indonesia: BB "65,5" kg, heparin "1.000" IU (input type=number membaca "1.000" sebagai 1).
const PRE_ANGKA = ["bb_kering", "bb_pre", "uf_goal", "qb", "qd", "durasi_menit", "dialiser_reuse", "heparin_awal", "heparin_lanjut"] as const;
type PreForm = Record<(typeof PRE_TEKS)[number], string> & Record<(typeof PRE_ANGKA)[number], Num> & { mesin_id: number | null; layanan_id: number | null };
const OBS_ANGKA = ["sistolik", "diastolik", "nadi", "respirasi", "suhu", "qb", "uf_rate", "tmp", "vp"] as const;
type ObsForm = Record<(typeof OBS_ANGKA)[number], Num> & { waktu: string; catatan: string };
const OBS_KOSONG: ObsForm = { waktu: "", sistolik: "", diastolik: "", nadi: "", respirasi: "", suhu: "", qb: "", uf_rate: "", tmp: "", vp: "", catatan: "" };
type PostForm = { bb_post: Num; td_post: string; uf_tercapai: Num; komplikasi: string; catatan: string };
const POST_KOSONG: PostForm = { bb_post: "", td_post: "", uf_tercapai: "", komplikasi: "", catatan: "" };
const KOMPLIKASI = ["Hipotensi intradialitik", "Kram otot", "Mual / muntah", "Sakit kepala", "Nyeri dada", "Gatal", "Demam / menggigil", "Aritmia", "Perdarahan akses", "Clotting sirkuit"];

/** "" → null, angka → number (untuk body API). */
const n = (v: Num) => (v === "" ? null : v);
const s = (v: string) => (v.trim() === "" ? null : v.trim());
const tidakValid = (v: Num) => typeof v === "number" && Number.isNaN(v);
const angkaDari = (v: unknown): Num => (v == null || v === "" ? "" : Number(v));

function toPre(x: Sesi): PreForm {
  const out = Object.fromEntries([...PRE_TEKS.map((k) => [k, x[k] == null ? "" : String(x[k])]), ...PRE_ANGKA.map((k) => [k, angkaDari(x[k])])]) as unknown as PreForm;
  out.mesin_id = x.mesin_id;
  out.layanan_id = x.layanan_id;
  return out;
}

export function SesiDrawer({ sesiId, onOpenChange }: { sesiId: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useHdAction();
  const { data: x, isLoading } = useSesi(sesiId);
  const boleh = can("hd.layani");
  // Form diisi ulang dari server setiap kali data sesi berubah (refetch setelah aksi).
  const [pre, setPre] = useSyncedState<PreForm | null>(x, () => (x ? toPre(x) : null));
  const [post, setPost] = useSyncedState(x, () =>
    (x ? { bb_post: angkaDari(x.bb_post), td_post: x.td_post ?? "", uf_tercapai: angkaDari(x.uf_tercapai), komplikasi: x.komplikasi ?? "", catatan: x.catatan ?? "" } : POST_KOSONG) as PostForm,
  );
  const [obs, setObs] = useSyncedState<ObsForm>(sesiId, () => OBS_KOSONG);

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

  const bodyPre = () =>
    pre && {
      mesin_id: pre.mesin_id,
      layanan_id: pre.layanan_id,
      akses_vaskular: (pre.akses_vaskular || null) as AksesVaskular | null,
      bb_kering: n(pre.bb_kering),
      bb_pre: n(pre.bb_pre),
      td_pre: s(pre.td_pre),
      keluhan_pre: s(pre.keluhan_pre),
      uf_goal: n(pre.uf_goal),
      qb: n(pre.qb),
      qd: n(pre.qd),
      durasi_menit: n(pre.durasi_menit),
      dialisat: s(pre.dialisat),
      dialiser: s(pre.dialiser),
      dialiser_reuse: n(pre.dialiser_reuse),
      heparin_awal: n(pre.heparin_awal),
      heparin_lanjut: n(pre.heparin_lanjut),
      catatan: s(pre.catatan),
    };

  // NaN (teks bukan angka) TIDAK boleh terkirim: JSON NaN → null → nilai hilang diam-diam.
  const preSalah = pre ? PRE_ANGKA.some((k) => tidakValid(pre[k])) : false;
  const simpanPre = () => (preSalah ? void toast.error("Ada isian angka pre-HD yang tidak valid") : run(`/hemodialisa/sesi/${x!.id}`, "Data pre-HD tersimpan", bodyPre(), "patch"));
  const mulai = async () => {
    if (preSalah) return void toast.error("Ada isian angka pre-HD yang tidak valid");
    if (await run(`/hemodialisa/sesi/${x!.id}`, "Data pre-HD tersimpan", bodyPre(), "patch")) await run(`/hemodialisa/sesi/${x!.id}/mulai`, "Sesi HD dimulai");
  };
  const tambahObs = async () => {
    if (OBS_ANGKA.some((k) => tidakValid(obs[k]))) return toast.error("Isi angka yang valid, mis. 120 atau 36,8");
    if (obs.sistolik === "" && obs.nadi === "" && obs.qb === "" && !obs.catatan) return toast.error("Isi minimal TD / nadi / QB / catatan");
    const body = { ...Object.fromEntries(OBS_ANGKA.map((k) => [k, n(obs[k])])), waktu: obs.waktu ? `${obs.waktu.replace("T", " ")}:00` : undefined, catatan: s(obs.catatan) };
    if (await run(`/hemodialisa/sesi/${x!.id}/observasi`, "Observasi dicatat", body)) setObs(OBS_KOSONG);
  };
  const hapusObs = async (id: number) => {
    if (await confirm({ title: "Hapus observasi ini?", tone: "danger", confirmText: "Hapus" })) await run(`/hemodialisa/observasi/${id}`, "Observasi dihapus", undefined, "delete");
  };
  const selesai = async () => {
    if (post.bb_post === "" || !post.td_post) return toast.error("BB & tekanan darah post-HD wajib diisi");
    if (tidakValid(post.bb_post) || tidakValid(post.uf_tercapai)) return toast.error("Isi angka yang valid, mis. 62,5 atau 2.500");
    if (!(await confirm({ title: "Selesaikan sesi HD?", description: "Tindakan hemodialisa ditagihkan, mesin kembali SIAP, dan kunjungan ditutup.", confirmText: "Selesaikan" }))) return;
    await run(`/hemodialisa/sesi/${x!.id}/selesai`, "Sesi HD selesai & ditagihkan", { bb_post: n(post.bb_post), td_post: s(post.td_post), uf_tercapai: n(post.uf_tercapai), komplikasi: s(post.komplikasi), catatan: s(post.catatan), layanan_id: pre?.layanan_id ?? undefined });
  };
  const batal = async () => {
    const r = await confirm({ title: "Batalkan sesi HD?", description: "Kunjungan terkait ikut dibatalkan.", tone: "danger", reason: true, confirmText: "Batalkan sesi" });
    if (r && r !== true) await run(`/hemodialisa/sesi/${x!.id}/batal`, "Sesi dibatalkan", { alasan: r.reason });
  };

  const setP = (k: keyof PreForm, v: string | number | null) => setPre((p) => (p ? { ...p, [k]: v } : p));
  const bisaPre = boleh && x && (x.status === "DIJADWALKAN" || x.status === "BERLANGSUNG");
  const ufGoalSaran = pre && pre.bb_pre !== "" && pre.bb_kering !== "" && !tidakValid(pre.bb_pre) && !tidakValid(pre.bb_kering) ? Math.max(0, Math.round((pre.bb_pre - pre.bb_kering) * 1000)) : null;

  return (
    <Drawer
      open={sesiId !== null}
      onOpenChange={onOpenChange}
      width="max-w-4xl"
      title={x ? `HD · ${x.pasien_nama}` : "Sesi Hemodialisis"}
      description={x ? `RM ${x.no_rm} · ${tanggalHari(x.tanggal)} · Shift ${LABEL_SHIFT[x.shift]}` : undefined}
      footer={
        x && boleh && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div>
              {x.status === "DIJADWALKAN" && (
                <Button variant="danger-ghost" icon={<Ban />} onClick={batal}>
                  Batalkan
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              {bisaPre && (
                <Button variant="outline" icon={<Save />} loading={action.isPending} onClick={simpanPre}>
                  Simpan
                </Button>
              )}
              {x.status === "DIJADWALKAN" && (
                <Button icon={<Play />} loading={action.isPending} onClick={mulai}>
                  Mulai HD
                </Button>
              )}
              {x.status === "BERLANGSUNG" && (
                <Button variant="success" icon={<CheckCircle2 />} loading={action.isPending} onClick={selesai}>
                  Selesaikan Sesi
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      {isLoading || !x || !pre ? (
        <Spinner />
      ) : (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={x.status} map={STATUS_SESI} />
            {x.mesin_kode && <Badge tone="info">Mesin {x.mesin_kode}</Badge>}
            {x.mesin_khusus && <Badge tone="warning">Khusus {x.mesin_khusus}</Badge>}
            {x.mulai_at && <span className="text-xs text-muted">Mulai {jam(x.mulai_at)}{x.selesai_at && ` · selesai ${jam(x.selesai_at)}`}</span>}
          </div>
          {x.alergi && <Alert tone="danger" title="Alergi">{x.alergi}</Alert>}
          <DescList
            cols={3}
            items={[
              { label: "Pasien", value: `${x.pasien_nama} (${jenisKelamin(x.jenis_kelamin)}, ${umur(x.tanggal_lahir)})` },
              { label: "No. registrasi", value: x.no_registrasi },
              { label: "Penjamin", value: x.penjamin_nama },
              { label: "Petugas", value: x.petugas_nama ?? "-" },
              { label: "Tindakan", value: x.layanan_nama ?? "Hemodialisis rutin (default)" },
              { label: "Akses vaskular", value: x.akses_vaskular ? LABEL_AKSES[x.akses_vaskular] : "-" },
            ]}
          />

          <FormSection title="Pre-HD & Resep Dialisis" description="Wajib diisi sebelum sesi dimulai: mesin, BB pre, & tekanan darah pre.">
            <fieldset disabled={!bisaPre} className="space-y-4">
              <FormGrid cols={3}>
                <Field label="Mesin HD" required>
                  <Combobox<number> endpoint="/hemodialisa/mesin/options" value={pre.mesin_id} initialLabel={x.mesin_kode ? `${x.mesin_kode} — ${x.mesin_nama}` : undefined} onChange={(v) => setP("mesin_id", v)} disabled={!bisaPre || x.status !== "DIJADWALKAN"} placeholder="Pilih mesin" />
                </Field>
                <Field label="Akses vaskular">
                  <Select value={pre.akses_vaskular} onChange={(e) => setP("akses_vaskular", e.target.value)} placeholder="— Pilih —" options={Object.entries(LABEL_AKSES).map(([value, label]) => ({ value, label }))} />
                </Field>
                <Field label="Jenis tindakan" hint="Kosong = HD rutin">
                  <Combobox<number> endpoint="/master/layanan/options" params={{ kategori: "HEMODIALISA" }} value={pre.layanan_id} initialLabel={x.layanan_nama ?? undefined} onChange={(v) => setP("layanan_id", v)} disabled={!bisaPre} placeholder="HD rutin" />
                </Field>
                <Field label="BB kering (kg)" error={tidakValid(pre.bb_kering) ? "Angka tidak valid, mis. 60,5" : undefined}>
                  <AngkaInput value={pre.bb_kering} onChange={(v) => setP("bb_kering", v)} invalid={tidakValid(pre.bb_kering)} trailing="kg" />
                </Field>
                <Field label="BB pre-HD (kg)" required error={tidakValid(pre.bb_pre) ? "Angka tidak valid, mis. 62,5" : undefined}>
                  <AngkaInput value={pre.bb_pre} onChange={(v) => setP("bb_pre", v)} invalid={tidakValid(pre.bb_pre)} trailing="kg" />
                </Field>
                <Field label="TD pre-HD" required hint="mis. 150/90">
                  <Input value={pre.td_pre} onChange={(e) => setP("td_pre", e.target.value)} maxLength={7} inputMode="numeric" />
                </Field>
                <Field label="UF goal (mL)" hint={ufGoalSaran !== null ? `Saran dari IDWG: ${angka(ufGoalSaran)} mL` : undefined}>
                  <AngkaInput bulat value={pre.uf_goal} onChange={(v) => setP("uf_goal", v)} invalid={tidakValid(pre.uf_goal)} />
                </Field>
                <Field label="QB (mL/menit)">
                  <AngkaInput bulat value={pre.qb} onChange={(v) => setP("qb", v)} invalid={tidakValid(pre.qb)} />
                </Field>
                <Field label="QD (mL/menit)">
                  <AngkaInput bulat value={pre.qd} onChange={(v) => setP("qd", v)} invalid={tidakValid(pre.qd)} />
                </Field>
                <Field label="Durasi (menit)">
                  <AngkaInput bulat value={pre.durasi_menit} onChange={(v) => setP("durasi_menit", v)} invalid={tidakValid(pre.durasi_menit)} placeholder="240" />
                </Field>
                <Field label="Dialisat">
                  <Input value={pre.dialisat} onChange={(e) => setP("dialisat", e.target.value)} placeholder="Bikarbonat" />
                </Field>
                <Field label="Dialiser · pemakaian ke-">
                  <div className="flex gap-2">
                    <Input value={pre.dialiser} onChange={(e) => setP("dialiser", e.target.value)} placeholder="mis. F8" />
                    <AngkaInput bulat className="w-20" value={pre.dialiser_reuse} onChange={(v) => setP("dialiser_reuse", v)} invalid={tidakValid(pre.dialiser_reuse) || (typeof pre.dialiser_reuse === "number" && pre.dialiser_reuse < 0)} aria-label="Pemakaian dialiser ke-" />
                  </div>
                </Field>
                <Field label="Heparin awal (IU)">
                  <AngkaInput value={pre.heparin_awal} onChange={(v) => setP("heparin_awal", v)} invalid={tidakValid(pre.heparin_awal)} />
                </Field>
                <Field label="Heparin lanjutan (IU/jam)">
                  <AngkaInput value={pre.heparin_lanjut} onChange={(v) => setP("heparin_lanjut", v)} invalid={tidakValid(pre.heparin_lanjut)} />
                </Field>
                <Field label="Keluhan pre-HD">
                  <Input value={pre.keluhan_pre} onChange={(e) => setP("keluhan_pre", e.target.value)} />
                </Field>
              </FormGrid>
            </fieldset>
          </FormSection>

          {x.status !== "DIJADWALKAN" && (
            <FormSection title="Observasi Intradialisis" description="Catat minimal setiap jam atau bila ada keluhan.">
              {(x.observasi ?? []).length === 0 ? (
                <EmptyState title="Belum ada observasi" className="py-6" />
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-surface-2 text-xs text-muted">
                      <tr>
                        {["Jam", "TD", "Nadi", "RR", "Suhu", "QB", "UF rate", "TMP", "VP", "Catatan", ""].map((h) => (
                          <th key={h} className="px-3 py-2 text-left">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(x.observasi ?? []).map((o) => {
                        const hipo = o.sistolik != null && o.sistolik < 90;
                        return (
                          <tr key={o.id} className={hipo ? "border-t border-border bg-danger-soft" : "border-t border-border"}>
                            <td className="tabular px-3 py-1.5">{jam(o.waktu)}</td>
                            <td className="tabular px-3 py-1.5 font-semibold">{o.sistolik != null ? `${o.sistolik}/${o.diastolik ?? "-"}` : "-"}</td>
                            <td className="tabular px-3 py-1.5">{o.nadi ?? "-"}</td>
                            <td className="tabular px-3 py-1.5">{o.respirasi ?? "-"}</td>
                            <td className="tabular px-3 py-1.5">{o.suhu != null ? angka(o.suhu, 1) : "-"}</td>
                            <td className="tabular px-3 py-1.5">{o.qb ?? "-"}</td>
                            <td className="tabular px-3 py-1.5">{o.uf_rate != null ? angka(o.uf_rate) : "-"}</td>
                            <td className="tabular px-3 py-1.5">{o.tmp ?? "-"}</td>
                            <td className="tabular px-3 py-1.5">{o.vp ?? "-"}</td>
                            <td className="px-3 py-1.5 text-muted">{o.catatan}</td>
                            <td className="px-2">
                              {boleh && x.status === "BERLANGSUNG" && (
                                <Button size="icon" variant="danger-ghost" aria-label="Hapus observasi" onClick={() => hapusObs(o.id)}>
                                  <Trash2 />
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {boleh && x.status === "BERLANGSUNG" && (
                <div className="space-y-3 rounded-xl border border-dashed border-border-strong p-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                    <Field label="Waktu" className="col-span-2">
                      <Input type="datetime-local" value={obs.waktu} onChange={(e) => setObs({ ...obs, waktu: e.target.value })} />
                    </Field>
                    {(
                      [
                        ["sistolik", "Sistolik"],
                        ["diastolik", "Diastolik"],
                        ["nadi", "Nadi"],
                        ["respirasi", "RR"],
                        ["suhu", "Suhu °C"],
                        ["qb", "QB"],
                        ["uf_rate", "UF rate"],
                        ["tmp", "TMP"],
                        ["vp", "VP"],
                      ] as const
                    ).map(([k, l]) => (
                      <Field key={k} label={l}>
                        <AngkaInput bulat={k !== "suhu"} value={obs[k]} onChange={(v) => setObs({ ...obs, [k]: v })} invalid={tidakValid(obs[k])} />
                      </Field>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Catatan" className="min-w-64 flex-1">
                      <Input value={obs.catatan} onChange={(e) => setObs({ ...obs, catatan: e.target.value })} placeholder="mis. kram, diberi NaCl 100 mL" onKeyDown={(e) => e.key === "Enter" && tambahObs()} />
                    </Field>
                    <Button icon={<Plus />} loading={action.isPending} onClick={tambahObs}>
                      Catat observasi
                    </Button>
                  </div>
                </div>
              )}
            </FormSection>
          )}

          {(x.status === "BERLANGSUNG" || x.status === "SELESAI") && (
            <FormSection title="Post-HD" description="Diisi saat sesi selesai.">
              <fieldset disabled={!boleh || x.status !== "BERLANGSUNG"} className="space-y-4">
                <FormGrid cols={3}>
                  <Field label="BB post-HD (kg)" required>
                    <AngkaInput value={post.bb_post} onChange={(v) => setPost({ ...post, bb_post: v })} invalid={tidakValid(post.bb_post)} trailing="kg" />
                  </Field>
                  <Field label="TD post-HD" required>
                    <Input value={post.td_post} onChange={(e) => setPost({ ...post, td_post: e.target.value })} maxLength={7} />
                  </Field>
                  <Field label="UF tercapai (mL)">
                    <AngkaInput bulat value={post.uf_tercapai} onChange={(v) => setPost({ ...post, uf_tercapai: v })} invalid={tidakValid(post.uf_tercapai)} />
                  </Field>
                </FormGrid>
                <Field label="Komplikasi">
                  <Input value={post.komplikasi} onChange={(e) => setPost({ ...post, komplikasi: e.target.value })} list="komplikasi-hd" placeholder="Kosongkan bila tidak ada" />
                  <datalist id="komplikasi-hd">
                    {KOMPLIKASI.map((k) => (
                      <option key={k} value={k} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Catatan / edukasi">
                  <Textarea rows={3} value={post.catatan} onChange={(e) => setPost({ ...post, catatan: e.target.value })} />
                </Field>
              </fieldset>
            </FormSection>
          )}
        </div>
      )}
    </Drawer>
  );
}
