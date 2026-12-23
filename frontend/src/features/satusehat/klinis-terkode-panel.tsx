"use client";

/**
 * PANEL DATA KLINIS BERKODE (SATUSEHAT) — di tab Diagnosis RME.
 * Klinisi memilih kode dari master terminologi (SNOMED CT) untuk:
 *   keluhan utama (+ teks bebas kata-kata pasien), keluhan penyerta, prognosis,
 *   kondisi saat pulang, dan edukasi yang diberikan; serta (Playbook RI v6.0) riwayat penyakit
 *   keluarga, tujuan perawatan, dan penilaian risiko (+ luaran & tingkat risiko).
 * Data dikirim otomatis saat pasien pulang (fase KLINIS & KLINIS_LANJUT): Condition, ClinicalImpression,
 * Procedure edukasi, FamilyMemberHistory, Goal, RiskAssessment. Data yang sudah terkirim terkunci.
 */
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Plus, Tags, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { JENIS_TERKODE, RISIKO_KUALITATIF, useTerkode, useTerkodeMutations, type JenisTerkode } from "./terminologi-api";

const KUALITATIF_OPTIONS = [{ value: "", label: "Tingkat risiko…" }, ...Object.entries(RISIKO_KUALITATIF).map(([value, label]) => ({ value, label }))];

const JENIS_OPTIONS = (Object.keys(JENIS_TERKODE) as JenisTerkode[]).map((j) => ({ value: j, label: JENIS_TERKODE[j].label }));

export function KlinisTerkodePanel({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const list = useTerkode(kunjunganId);
  const m = useTerkodeMutations(kunjunganId);
  const confirm = useConfirm();
  const [jenis, setJenis] = useState<JenisTerkode>("KELUHAN_UTAMA");
  const [kodeId, setKodeId] = useState<number | null>(null);
  const [teks, setTeks] = useState("");
  const [luaranId, setLuaranId] = useState<number | null>(null);
  const [kualitatif, setKualitatif] = useState("");
  const risiko = jenis === "PENILAIAN_RISIKO";

  const meta = JENIS_TERKODE[jenis];
  const sudahAda = list.data?.find((r) => r.jenis === jenis);
  const terkunci = meta.tunggal && Boolean(sudahAda?.satusehat_id);

  const tambah = async () => {
    if (!kodeId || m.tambah.isPending) return;
    if (risiko && !kualitatif) {
      toast.error("Pilih tingkat risiko");
      return;
    }
    if (meta.tunggal && sudahAda && !(await confirm({ title: `Ganti ${meta.label.toLowerCase()}?`, description: `"${sudahAda.display}" akan diganti dengan pilihan baru.`, confirmText: "Ganti" }))) return;
    try {
      await m.tambah.mutateAsync({ jenis, terminologi_id: kodeId, teks: teks.trim() || null, ...(risiko ? { luaran_terminologi_id: luaranId, kualitatif } : {}) });
      toast.success(`${meta.label} tersimpan`);
      setKodeId(null);
      setTeks("");
      setLuaranId(null);
      setKualitatif("");
    } catch (e) {
      toastGagal(e);
    }
  };

  const hapus = async (id: number, label: string) => {
    if (m.hapus.isPending) return;
    if (!(await confirm({ title: `Hapus "${label}"?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await m.hapus.mutateAsync(id);
      toast.success("Dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Data klinis berkode (SATUSEHAT)"
        description="Keluhan, riwayat keluarga, prognosis, tujuan perawatan, penilaian risiko, kondisi pulang & edukasi dengan kode SNOMED CT — dikirim ke SATUSEHAT saat pasien pulang."
        icon={<Tags />}
      />
      {writable && (
        <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-[11rem_minmax(0,1fr)] lg:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Select
            aria-label="Jenis data"
            value={jenis}
            options={JENIS_OPTIONS}
            onChange={(e) => {
              setJenis(e.target.value as JenisTerkode);
              setKodeId(null);
              setLuaranId(null);
              setKualitatif("");
            }}
          />
          <Combobox<number>
            endpoint="/satusehat/terminologi/options"
            params={{ subset: meta.subset }}
            value={kodeId}
            onChange={(v) => setKodeId(v)}
            disabled={terkunci}
            placeholder={terkunci ? "Sudah terkirim — terkunci" : `Pilih kode ${meta.label.toLowerCase()}…`}
          />
          <Input value={teks} maxLength={1000} onChange={(e) => setTeks(e.target.value)} placeholder={meta.teks} aria-label="Keterangan" disabled={terkunci} />
          <Button icon={<Plus />} onClick={tambah} disabled={!kodeId || terkunci || (risiko && !kualitatif)} loading={m.tambah.isPending}>
            Simpan
          </Button>
          {risiko && (
            <div className="grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-[minmax(0,1fr)_12rem] lg:col-span-4">
              <Combobox<number>
                endpoint="/satusehat/terminologi/options"
                params={{ subset: "RISIKO_LUARAN" }}
                value={luaranId}
                onChange={(v) => setLuaranId(v)}
                placeholder="Luaran yang diprediksi (opsional, mis. tromboemboli vena)…"
              />
              <Select aria-label="Tingkat risiko" value={kualitatif} options={KUALITATIF_OPTIONS} onChange={(e) => setKualitatif(e.target.value)} />
            </div>
          )}
        </div>
      )}
      {list.isLoading ? (
        <Skeleton className="h-20 w-full rounded-xl" />
      ) : list.isError ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : !list.data?.length ? (
        <EmptyState
          icon={<Tags />}
          title="Belum ada data berkode"
          description={writable ? "Pilih jenis data lalu cari kodenya (mis. ketik “demam”, “sesak”). Keluhan dengan kata-kata pasien tetap diisi di kolom keterangan." : undefined}
          className="py-6"
        />
      ) : (
        <ul className="divide-y divide-border">
          {list.data.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <Badge tone={r.jenis === "KELUHAN_UTAMA" ? "primary" : "neutral"}>{JENIS_TERKODE[r.jenis]?.label ?? r.jenis}</Badge>
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-sm font-semibold">
                  {r.display} <span className="tabular text-xs font-normal text-subtle">{r.sistem} {r.kode}</span>
                </p>
                <p className="text-xs text-muted">
                  {r.kualitatif ? `Risiko ${RISIKO_KUALITATIF[r.kualitatif]?.toLowerCase() ?? r.kualitatif}${r.luaran_display ? ` → ${r.luaran_display}` : ""} · ` : ""}
                  {r.teks ? `${r.teks} · ` : ""}
                  {r.nakes_nama ?? "-"} · {tanggalJam(r.waktu)}
                </p>
              </div>
              {r.satusehat_id ? (
                <Badge tone="success">
                  <CheckCircle2 className="size-3" /> Terkirim
                </Badge>
              ) : (
                writable && (
                  <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" disabled={m.hapus.isPending} onClick={() => hapus(r.id, r.display)}>
                    <Trash2 />
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
