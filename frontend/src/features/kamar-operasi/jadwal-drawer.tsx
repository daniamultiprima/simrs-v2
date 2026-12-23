"use client";

/**
 * Panel detail operasi: status, checklist pra-operasi & serah terima ruangan → OK, WHO Surgical
 * Safety Checklist, laporan operasi & anestesi, paket steril CSSD, waktu keluar kamar operasi.
 * Urutan wajib (dikunci juga di server): Sign In → Time Out → mulai operasi → Sign Out
 * + laporan operasi → selesai (tarif otomatis masuk tagihan) → pasien keluar kamar operasi.
 */
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ClipboardCheck, ClipboardList, DoorOpen, FileText, Lock, PackageCheck, Pencil, Printer, RotateCcw } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, tanggal, tanggalJam, toInputDateTime, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Drawer, Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DescList } from "@/components/ui/card";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import { RichTextEditor } from "@/components/media/rich-text";
import {
  AKSI_STATUS,
  GOLONGAN_OPERASI,
  SPESIALISASI_RL312,
  STATUS_OK,
  STATUS_PRA_OP,
  statusPraOp,
  useChecklistDef,
  useJadwal,
  useOkAksi,
  useOkMutation,
  type FaseChecklist,
  type JadwalOperasi,
  type StatusOperasi,
} from "./api";
import { JadwalForm } from "./jadwal-form";
import { PraOperasiPanel } from "./pra-operasi-panel";
import { PaketSterilPanel } from "./paket-steril-panel";
import { ImplanPanel } from "./implan-panel";

const FASE: FaseChecklist[] = ["sign_in", "time_out", "sign_out"];
const LABEL_AKSI: Partial<Record<StatusOperasi, string>> = { PERSIAPAN: "Mulai persiapan", BERLANGSUNG: "Mulai operasi", SELESAI: "Selesaikan operasi", DITUNDA: "Tunda", BATAL: "Batalkan", DIJADWALKAN: "Jadwalkan ulang" };

function ChecklistFase({ j, fase }: { j: JadwalOperasi; fase: FaseChecklist }) {
  const def = useChecklistDef();
  const data = j.checklist?.[fase];
  const [items, setItems] = useState<Record<string, boolean>>(data?.items ?? {});
  const [catatan, setCatatan] = useState(data?.catatan ?? "");
  const idx = FASE.indexOf(fase);
  const terkunci = idx > 0 && !j.checklist_status[FASE[idx - 1]];
  // Fase lengkap yang sudah dilewati (fase berikutnya lengkap / operasi dimulai) terkunci — sama dengan server.
  const dilewati = Boolean(j.checklist_status[fase]) && ((idx < FASE.length - 1 && Boolean(j.checklist_status[FASE[idx + 1]])) || (fase !== "sign_out" && j.status === "BERLANGSUNG"));
  const readOnly = ["SELESAI", "BATAL"].includes(j.status) || terkunci || dilewati;
  const save = useOkMutation(() => api.put<JadwalOperasi>(`/kamar-operasi/jadwal/${j.id}/checklist/${fase}`, { items, catatan: catatan || null }));
  const d = def.data?.[fase];
  if (!d) return <Spinner />;
  const lengkap = d.items.filter((i) => i.wajib).every((i) => items[i.key]);

  return (
    <div className={cn("rounded-2xl border p-4", j.checklist_status[fase] ? "border-success/40 bg-success-soft/40" : "border-border")}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="font-bold">{d.label}</p>
        {j.checklist_status[fase] ? (
          <Badge tone="success">
            <CheckCircle2 className="size-3" /> Lengkap · {data?.oleh_nama} · {jam(data?.waktu)}
          </Badge>
        ) : terkunci ? (
          <Badge>
            <Lock className="size-3" /> Lengkapi fase sebelumnya
          </Badge>
        ) : (
          <Badge tone="warning">Belum lengkap</Badge>
        )}
      </div>
      <ul className="space-y-2">
        {d.items.map((i) => (
          <li key={i.key}>
            <Checkbox disabled={readOnly} checked={Boolean(items[i.key])} onChange={(e) => setItems((p) => ({ ...p, [i.key]: e.target.checked }))} label={<span>{i.label}{i.wajib && <span className="text-danger"> *</span>}</span>} />
          </li>
        ))}
      </ul>
      {!readOnly && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Input className="flex-1" value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Catatan (opsional)" />
          <Button size="sm" disabled={!lengkap} loading={save.isPending} onClick={() => save.mutateAsync(undefined).then(() => toast.success(`${d.label.split(" —")[0]} tercatat`)).catch((e) => toastGagal(e))}>
            Konfirmasi
          </Button>
        </div>
      )}
    </div>
  );
}

function LaporanForm({ j }: { j: JadwalOperasi }) {
  const l = j.laporan;
  // Nilai awal form dari laporan tersimpan (komponen di-mount ulang via `key` bila data berubah).
  function init() {
    return {
      diagnosa_pra: l?.diagnosa_pra ?? "",
      diagnosa_pasca: l?.diagnosa_pasca ?? "",
      icd9_kode: l?.icd9_kode ?? null,
      golongan_operasi: l?.golongan_operasi ?? "",
      spesialisasi_rl: l?.spesialisasi_rl ?? "",
      asisten: l?.asisten ?? "",
      uraian_tindakan: l?.uraian_tindakan ?? "",
      temuan: l?.temuan ?? "",
      jaringan_pa: Boolean(l?.jaringan_pa),
      jaringan_keterangan: l?.jaringan_keterangan ?? "",
      perdarahan_ml: (l?.perdarahan_ml == null ? "" : Number(l.perdarahan_ml)) as number | "",
      transfusi_ml: (l?.transfusi_ml == null ? "" : Number(l.transfusi_ml)) as number | "",
      komplikasi: l?.komplikasi ?? "",
      asa: l?.anestesi?.asa ?? "",
      anestesi_jenis: l?.anestesi?.jenis ?? j.jenis_anestesi ?? "",
      anestesi_obat: l?.anestesi?.obat ?? "",
      anestesi_monitoring: l?.anestesi?.monitoring ?? "",
    };
  }
  const [f, setF] = useState(init);
  const set = (k: keyof ReturnType<typeof init>, v: unknown) => setF((p) => ({ ...p, [k]: v }));
  const readOnly = ["SELESAI", "BATAL", "DIJADWALKAN", "DITUNDA"].includes(j.status);
  /** Volume (ml): kosong boleh; harus angka ≥ 0 (format Indonesia "1.200"). */
  const volErr = (v: number | "") => (v === "" ? undefined : Number.isNaN(v) ? "Isi angka yang valid, mis. 1.200" : v < 0 ? "Tidak boleh negatif" : undefined);
  const volValid = !volErr(f.perdarahan_ml) && !volErr(f.transfusi_ml);
  const save = useOkMutation(() =>
    api.put<JadwalOperasi>(`/kamar-operasi/jadwal/${j.id}/laporan`, {
      diagnosa_pra: f.diagnosa_pra || null,
      diagnosa_pasca: f.diagnosa_pasca || null,
      icd9_kode: f.icd9_kode,
      golongan_operasi: f.golongan_operasi || null,
      spesialisasi_rl: f.spesialisasi_rl || null,
      asisten: f.asisten.trim() || null,
      uraian_tindakan: f.uraian_tindakan || null,
      temuan: f.temuan || null,
      jaringan_pa: f.jaringan_pa,
      jaringan_keterangan: f.jaringan_keterangan || null,
      perdarahan_ml: f.perdarahan_ml === "" ? null : f.perdarahan_ml,
      transfusi_ml: f.transfusi_ml === "" ? null : f.transfusi_ml,
      komplikasi: f.komplikasi || null,
      anestesi: { asa: f.asa || null, jenis: f.anestesi_jenis || null, obat: f.anestesi_obat || null, monitoring: f.anestesi_monitoring || null },
    }),
  );

  return (
    <div className="space-y-4">
      {j.status === "DIJADWALKAN" || j.status === "DITUNDA" ? <Alert tone="info">Laporan operasi diisi saat atau setelah operasi berlangsung.</Alert> : null}
      <FormGrid cols={2}>
        <Field label="Diagnosis pra operasi">
          <Input disabled={readOnly} value={f.diagnosa_pra} onChange={(e) => set("diagnosa_pra", e.target.value)} />
        </Field>
        <Field label="Diagnosis pasca operasi" required>
          <Input disabled={readOnly} value={f.diagnosa_pasca} onChange={(e) => set("diagnosa_pasca", e.target.value)} />
        </Field>
        <Field label="Prosedur (ICD-9-CM)">
          <Combobox disabled={readOnly} endpoint="/lookup/icd9" minChars={2} value={f.icd9_kode} onChange={(v) => set("icd9_kode", v)} placeholder="Cari kode / nama prosedur" initialLabel={f.icd9_kode ?? undefined} />
        </Field>
        <Field label="Golongan operasi" hint="Untuk RL 3.12 Pembedahan (kebijakan RS)">
          <Select disabled={readOnly} value={f.golongan_operasi} onChange={(e) => set("golongan_operasi", e.target.value)} placeholder="— Pilih —" options={GOLONGAN_OPERASI} />
        </Field>
        <Field label="Spesialisasi (RL 3.12)">
          <Select disabled={readOnly} value={f.spesialisasi_rl} onChange={(e) => set("spesialisasi_rl", e.target.value)} placeholder="— Pilih —" options={SPESIALISASI_RL312} />
        </Field>
        <Field label="Perdarahan" error={volErr(f.perdarahan_ml)}>
          <AngkaInput disabled={readOnly} bulat value={f.perdarahan_ml} onChange={(v) => set("perdarahan_ml", v)} trailing="ml" invalid={!!volErr(f.perdarahan_ml)} />
        </Field>
        <Field label="Asisten operator / instrumen">
          <Input disabled={readOnly} maxLength={255} value={f.asisten} onChange={(e) => set("asisten", e.target.value)} placeholder="Nama asisten, instrumen" />
        </Field>
        <Field label="Transfusi intraoperasi" error={volErr(f.transfusi_ml)}>
          <AngkaInput disabled={readOnly} bulat value={f.transfusi_ml} onChange={(v) => set("transfusi_ml", v)} trailing="ml" placeholder="0" invalid={!!volErr(f.transfusi_ml)} />
        </Field>
      </FormGrid>
      <Field label="Uraian tindakan operasi">
        <RichTextEditor value={f.uraian_tindakan} onChange={(v) => set("uraian_tindakan", v)} readOnly={readOnly} placeholder="Posisi pasien, desinfeksi, insisi, temuan intraoperasi, tindakan, penutupan…" />
      </Field>
      <Field label="Temuan">
        <RichTextEditor value={f.temuan} onChange={(v) => set("temuan", v)} readOnly={readOnly} />
      </Field>
      <FormGrid cols={2}>
        <Field label="Komplikasi">
          <Input disabled={readOnly} value={f.komplikasi} onChange={(e) => set("komplikasi", e.target.value)} placeholder="Tidak ada" />
        </Field>
        <div className="flex items-center">
          <Checkbox disabled={readOnly} checked={f.jaringan_pa} onChange={(e) => set("jaringan_pa", e.target.checked)} label="Jaringan dikirim ke Patologi Anatomi" />
        </div>
        {f.jaringan_pa && (
          <Field label="Keterangan jaringan">
            <Input disabled={readOnly} value={f.jaringan_keterangan} onChange={(e) => set("jaringan_keterangan", e.target.value)} />
          </Field>
        )}
      </FormGrid>
      {/* Implan terstruktur (GS1/UDI) — disimpan terpisah dari tombol "Simpan laporan" (N2-38). */}
      <ImplanPanel j={j} />
      <div className="rounded-2xl border border-border p-4">
        <p className="mb-3 font-bold">Laporan anestesi</p>
        <FormGrid cols={2}>
          <Field label="Status fisik ASA">
            <Select disabled={readOnly} value={f.asa} onChange={(e) => set("asa", e.target.value)} placeholder="— Pilih —" options={["I", "II", "III", "IV", "V", "VI"].map((v) => ({ value: v, label: `ASA ${v}` }))} />
          </Field>
          <Field label="Jenis anestesi">
            <Input disabled={readOnly} value={f.anestesi_jenis} onChange={(e) => set("anestesi_jenis", e.target.value)} />
          </Field>
          <Field label="Obat anestesi">
            <Textarea disabled={readOnly} rows={2} value={f.anestesi_obat} onChange={(e) => set("anestesi_obat", e.target.value)} />
          </Field>
          <Field label="Ringkasan monitoring">
            <Textarea disabled={readOnly} rows={2} value={f.anestesi_monitoring} onChange={(e) => set("anestesi_monitoring", e.target.value)} />
          </Field>
        </FormGrid>
      </div>
      {!readOnly && (
        <div className="flex justify-end">
          <Button loading={save.isPending} disabled={!volValid} onClick={() => save.mutateAsync(undefined).then(() => toast.success("Laporan operasi disimpan")).catch((e) => toastGagal(e))}>
            Simpan laporan
          </Button>
        </div>
      )}
    </div>
  );
}

export function JadwalDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data: j, isLoading } = useJadwal(id);
  const [tab, setTab] = useState("ringkasan");
  const [edit, setEdit] = useState(false);
  const [keluar, setKeluar] = useState(false);
  const status = useOkMutation((b: { status: StatusOperasi; alasan?: string }) => api.post<JadwalOperasi>(`/kamar-operasi/jadwal/${id}/status`, b));
  const koreksi = useOkMutation((alasan: string) => api.post<JadwalOperasi>(`/kamar-operasi/jadwal/${id}/koreksi`, { alasan }));

  // Kembali ke tab Ringkasan setiap kali operasi lain dibuka.
  const [prevId, setPrevId] = useState(id);
  if (id !== prevId) {
    setPrevId(id);
    setTab("ringkasan");
  }

  const ubahStatus = async (s: StatusOperasi) => {
    let alasan: string | undefined;
    if (s === "DITUNDA" || s === "BATAL") {
      const r = await confirm({ title: s === "DITUNDA" ? "Tunda operasi?" : "Batalkan operasi?", tone: "danger", reason: true, reasonLabel: s === "DITUNDA" ? "Alasan penundaan" : "Alasan pembatalan" });
      if (!r || r === true) return;
      alasan = r.reason;
    } else if (s === "SELESAI") {
      if (!(await confirm({ title: "Selesaikan operasi?", description: j?.layanan_nama ? `Tarif "${j.layanan_nama}" akan otomatis masuk tagihan pasien.` : "Tidak ada tarif tindakan yang terhubung." }))) return;
    }
    try {
      await status.mutateAsync({ status: s, alasan });
      toast.success(`Status: ${STATUS_OK[s].label}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  const doKoreksi = async () => {
    const r = await confirm({ title: "Koreksi operasi selesai?", description: "Status kembali ke Berlangsung dan item tagihan tindakan operasi dihapus.", tone: "danger", reason: true });
    if (!r || r === true) return;
    try {
      await koreksi.mutateAsync(r.reason);
      toast.success("Operasi dikoreksi");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={onOpenChange}
      width="max-w-3xl"
      title={j ? `${j.jenis_tindakan}` : "Operasi"}
      description={j ? `${j.kodebooking} · ${j.pasien_nama} (RM ${j.no_rm})` : undefined}
      footer={
        j && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/laporan-operasi/${j.id}`, "_blank")}>
                Cetak laporan
              </Button>
              <Button variant="outline" size="sm" icon={<ClipboardCheck />} onClick={() => window.open(`/cetak/checklist-operasi/${j.id}`, "_blank")}>
                Checklist WHO
              </Button>
              {can("ok.jadwal") && ["DIJADWALKAN", "PERSIAPAN", "DITUNDA"].includes(j.status) && (
                <Button variant="outline" size="sm" icon={<Pencil />} onClick={() => setEdit(true)}>
                  Ubah jadwal
                </Button>
              )}
              {can("ok.layani") && j.status === "SELESAI" && !j.keluar_ok_at && (
                <Button variant="outline" size="sm" icon={<DoorOpen />} onClick={() => setKeluar(true)}>
                  Pasien keluar OK
                </Button>
              )}
              {can("ok.layani") && j.status === "SELESAI" && (
                <Button variant="danger-ghost" size="sm" icon={<RotateCcw />} onClick={doKoreksi}>
                  Koreksi
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {can("ok.layani", "ok.jadwal") &&
                AKSI_STATUS[j.status].map((s) => (
                  <Button key={s} size="sm" variant={s === "BATAL" ? "danger-ghost" : s === "DITUNDA" ? "outline" : "primary"} loading={status.isPending && status.variables?.status === s} onClick={() => ubahStatus(s)}>
                    {LABEL_AKSI[s]}
                  </Button>
                ))}
            </div>
          </div>
        )
      }
    >
      {isLoading || !j ? (
        <Spinner />
      ) : (
        <>
          {j.alergi && (
            <Alert tone="danger" title="Alergi" className="mb-4">
              {j.alergi}
            </Alert>
          )}
          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "ringkasan", label: "Ringkasan" },
              {
                value: "praop",
                label: "Pra-operasi",
                icon: <ClipboardList />,
                badge: <Badge tone={STATUS_PRA_OP[statusPraOp(j.pra_operasi)].tone}>{STATUS_PRA_OP[statusPraOp(j.pra_operasi)].label.replace("Pra-op ", "")}</Badge>,
                hidden: !can("ok.lihat", "rme.lihat"),
              },
              { value: "checklist", label: "Checklist Keselamatan", icon: <ClipboardCheck />, badge: <Badge tone={FASE.every((f) => j.checklist_status[f]) ? "success" : "warning"}>{FASE.filter((f) => j.checklist_status[f]).length}/3</Badge> },
              { value: "laporan", label: "Laporan Operasi", icon: <FileText /> },
              { value: "paket", label: "Paket Steril", icon: <PackageCheck />, hidden: !can("ok.lihat") },
            ]}
          >
            <TabPanel value="ringkasan">
              <div className="mb-4 flex flex-wrap gap-2">
                <Badge tone={STATUS_OK[j.status].tone} dot>
                  {STATUS_OK[j.status].label}
                </Badge>
                <Badge tone={j.prioritas === "CITO" ? "danger" : "neutral"}>{j.prioritas}</Badge>
                {j.is_sc_emergensi ? <Badge tone="danger">SC emergensi</Badge> : null}
                {j.pernah_ditunda ? <Badge tone="warning">Pernah ditunda</Badge> : null}
              </div>
              <DescList
                items={[
                  { label: "Pasien", value: `${j.pasien_nama} · ${j.jenis_kelamin} · ${umur(j.tanggal_lahir)}` },
                  { label: "No. registrasi", value: `${j.no_registrasi} (${j.kunjungan_jenis})` },
                  { label: "Jadwal", value: `${tanggal(j.tanggal_operasi)} ${j.jam_mulai ? `pukul ${j.jam_mulai.slice(0, 5)}` : ""} · ±${j.durasi_menit} menit` },
                  { label: "Ruang", value: j.ruang_nama },
                  { label: "Operator", value: j.operator_nama },
                  { label: "Anestesi", value: [j.anestesi_nama, j.jenis_anestesi].filter(Boolean).join(" · ") },
                  { label: "Tarif tindakan", value: j.layanan_nama ?? "Tidak dihubungkan" },
                  { label: "Masuk kamar operasi", value: j.masuk_ok_at ? tanggalJam(j.masuk_ok_at) : "-" },
                  { label: "Mulai / selesai", value: j.mulai_at ? `${tanggalJam(j.mulai_at)} → ${j.selesai_at ? jam(j.selesai_at) : "…"}` : "-" },
                  { label: "Keluar kamar operasi", value: j.keluar_ok_at ? tanggalJam(j.keluar_ok_at) : j.status === "SELESAI" ? "Belum dicatat" : "-" },
                  ...(j.is_sc_emergensi ? [{ label: "Keputusan → insisi", value: j.keputusan_at && j.insisi_at ? `${Math.round((new Date(j.insisi_at.replace(" ", "T")).getTime() - new Date(j.keputusan_at.replace(" ", "T")).getTime()) / 60000)} menit` : "-" }] : []),
                  { label: "Alasan tunda", value: j.alasan_tunda },
                  { label: "Catatan", value: j.catatan },
                ]}
              />
            </TabPanel>
            <TabPanel value="checklist">
              <div className="space-y-4">
                <p className="text-sm text-muted">WHO Surgical Safety Checklist — butir bertanda * wajib dikonfirmasi. Operasi tidak dapat dimulai sebelum Sign In & Time Out lengkap.</p>
                {/* key ikut waktu konfirmasi → form dimuat ulang dari data server terbaru */}
                {FASE.map((f) => (
                  <ChecklistFase key={`${j.id}-${f}-${j.checklist?.[f]?.waktu ?? ""}`} j={j} fase={f} />
                ))}
              </div>
            </TabPanel>
            <TabPanel value="laporan">
              <LaporanForm key={`${j.id}-${j.laporan?.updated_at ?? ""}`} j={j} />
            </TabPanel>
            <TabPanel value="praop">
              <PraOperasiPanel j={j} />
            </TabPanel>
            <TabPanel value="paket">
              <PaketSterilPanel j={j} />
            </TabPanel>
          </Tabs>
          <JadwalForm open={edit} onOpenChange={setEdit} jadwal={j} />
          {keluar && <KeluarOkDialog j={j} onClose={() => setKeluar(false)} />}
        </>
      )}
    </Drawer>
  );
}

/** Pasien keluar kamar operasi ("wheels out") — dasar durasi pemakaian ruang & turnover. */
function KeluarOkDialog({ j, onClose }: { j: JadwalOperasi; onClose: () => void }) {
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useOkAksi((b: { waktu?: string }) => api.post(`/kamar-operasi/jadwal/${j.id}/keluar-ok`, b));
  const kirim = async () => {
    try {
      await aksi.mutateAsync({ waktu: waktu || undefined });
      toast.success("Waktu pasien keluar kamar operasi tercatat");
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
      title="Pasien keluar kamar operasi"
      description={j.selesai_at ? `Operasi selesai ${tanggalJam(j.selesai_at)}.` : undefined}
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={aksi.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <Field label="Waktu keluar kamar operasi" error={err.waktu}>
        <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
      </Field>
    </Modal>
  );
}
