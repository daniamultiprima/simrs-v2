"use client";

/**
 * SKRINING PERKEMBANGAN (SDIDTK, Permenkes 66/2014) — KPSP per kelompok umur, TDD, TDL, KMME, CHAT (autis), GPPH.
 * Skor & interpretasi dihitung server (sumber kebenaran); form menampilkan pratinjau hasil yang sama.
 *
 *   <SkriningPerkembangan pasienId={123} kunjunganId={456} writable />
 *
 * Butir instrumen berasal dari master tk_instrumen_item (migrasi 808). KPSP saat ini hanya berisi CONTOH umur 3 & 6 bulan;
 * kelompok lain memakai MODE RINGKAS (jumlah jawaban "Ya" & rincian "Tidak" per domain dari formulir KPSP kertas).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Brain, Pencil, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal as fmtTanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Radio, Select, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import {
  teksUmur, useInstrumen, useReferensiTk, useRingkasanTk, useTkMutation,
  type ButirInstrumen, type JenisSkrining, type Referensi, type RingkasanTk, type Skrining,
} from "./api";

const DOMAIN: Record<string, string> = { GERAK_KASAR: "Gerak kasar", GERAK_HALUS: "Gerak halus", BICARA_BAHASA: "Bicara & bahasa", SOSIALISASI_KEMANDIRIAN: "Sosialisasi & kemandirian" };
const NAMA: Record<JenisSkrining, string> = { KPSP: "KPSP", TDD: "Tes Daya Dengar", TDL: "Tes Daya Lihat", KMME: "KMME", CHAT: "CHAT (autis)", GPPH: "GPPH" };

export function SkriningPerkembangan({ pasienId, kunjunganId = null, writable }: { pasienId: number; kunjunganId?: number | null; writable: boolean }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const q = useRingkasanTk(pasienId);
  const ref = useReferensiTk();
  const [baru, setBaru] = useState(false);
  const [ubah, setUbah] = useState<Skrining | null>(null);
  const hapus = useTkMutation(pasienId, ({ id, alasan }: { id: number; alasan: string }) => api.delete(`/tumbuh-kembang/skrining/${id}`, { alasan }));
  const bolehTulis = writable && can("rme.tulis");

  if (q.isLoading) return <Card><Spinner /></Card>;
  if (q.error || !q.data) return <Card><ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;
  const d = q.data;
  const berlaku = d.skrining_berlaku;

  return (
    <Card>
      <CardHeader
        icon={<Brain />}
        title="Skrining Perkembangan (SDIDTK)"
        description={`Permenkes 66/2014 · umur ${teksUmur(d.umur_bulan)}${d.umur_bulan_kpsp !== null && d.umur_bulan_kpsp !== d.umur_bulan ? ` (KPSP: ${d.umur_bulan_kpsp} bln)` : ""}`}
        actions={bolehTulis && berlaku.length > 0 && <Button size="sm" icon={<Plus />} onClick={() => setBaru(true)}>Skrining baru</Button>}
      />
      {!d.pasien.tanggal_lahir ? (
        <Alert tone="warning">Isi tanggal lahir pasien untuk menentukan instrumen skrining sesuai umur.</Alert>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-muted">Berlaku untuk umur ini:</span>
            {berlaku.length ? berlaku.map((b) => <Badge key={b.jenis} tone="primary">{NAMA[b.jenis]}{b.jenis === "KPSP" && b.kelompok ? ` ${b.kelompok} bln` : ""}</Badge>) : <span className="text-muted">tidak ada (SDIDTK untuk 0–72 bulan; GPPH ≥ 36 bulan)</span>}
            {berlaku.some((b) => b.jenis === "KPSP") && !d.kpsp_tepat_jadwal && <span className="text-xs text-muted">· umur bukan jadwal KPSP — rutin: minta datang pada umur skrining terdekat; bila ada keluhan pakai KPSP umur lebih muda.</span>}
          </div>
          {d.skrining.length ? (
            <ul className="space-y-2">
              {d.skrining.map((s) => (
                <li key={s.id} className="rounded-xl border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold">
                        {NAMA[s.jenis]}
                        {s.jenis === "KPSP" ? ` umur ${s.kelompok} bln` : s.jenis === "TDD" ? ` (${s.kelompok} bln)` : ""} · {fmtTanggal(s.tanggal)} · umur {teksUmur(s.umur_bulan)}
                      </p>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge tone={s.hasil_tone}>{s.hasil_label}</Badge>
                        {s.skor !== null && <Badge tone="neutral">Skor {s.skor}</Badge>}
                        {Boolean(s.rujuk) && <Badge tone="danger">Rujuk</Badge>}
                        {s.rincian && "tidak_per_domain" in s.rincian && <RincianDomain r={s.rincian.tidak_per_domain as Record<string, number>} />}
                      </div>
                      {s.tindak_lanjut && <p className="text-xs text-muted">Tindak lanjut: {s.tindak_lanjut}</p>}
                      {s.catatan && <p className="text-xs text-muted">Catatan: {s.catatan}</p>}
                    </div>
                    {bolehTulis && (
                      <div className="flex shrink-0 gap-1">
                        <Button size="xs" variant="ghost" icon={<Pencil />} aria-label="Ubah tindak lanjut" onClick={() => setUbah(s)} />
                        <Button
                          size="xs"
                          variant="danger-ghost"
                          icon={<Trash2 />}
                          aria-label="Hapus skrining"
                          onClick={async () => {
                            const c = await confirm({ title: `Hapus skrining ${NAMA[s.jenis]} ${fmtTanggal(s.tanggal)}?`, tone: "danger", reason: true, confirmText: "Hapus" });
                            if (!c || c === true) return;
                            await hapus.mutateAsync({ id: s.id, alasan: c.reason }).then(() => toast.success("Skrining dihapus")).catch((e) => toastGagal(e));
                          }}
                        />
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Belum ada skrining perkembangan" description="KPSP tiap 3 bulan (< 24 bln) / 6 bulan (24–72 bln); TDD, TDL, KMME sesuai jadwal; CHAT & GPPH atas indikasi." />
          )}
        </div>
      )}
      {baru && <FormSkrining pasienId={pasienId} kunjunganId={kunjunganId} d={d} ref_={ref.data} onClose={() => setBaru(false)} />}
      {ubah && <FormTindakLanjut pasienId={pasienId} s={ubah} onClose={() => setUbah(null)} />}
    </Card>
  );
}

function RincianDomain({ r }: { r: Record<string, number> }) {
  const ada = Object.entries(r).filter(([, n]) => n > 0);
  if (!ada.length) return null;
  return <span className="text-xs text-muted">Tidak: {ada.map(([k, n]) => `${DOMAIN[k] ?? k} ${n}`).join(", ")}</span>;
}

// -----------------------------------------------------------------------------
// Pratinjau hasil (cermin skrining.rules.js — server tetap sumber kebenaran)
// -----------------------------------------------------------------------------
type Jawaban = Record<string, boolean | number | null | Record<string, number>>;
function pratinjau(jenis: JenisSkrining, j: Jawaban, items: ButirInstrumen[]): { hasil: string; skor: number } | null {
  const kunci = (it: ButirInstrumen) => it.kode ?? String(it.nomor);
  const lengkap = items.length > 0 && items.every((it) => typeof j[kunci(it)] === "boolean");
  const nYa = items.filter((it) => j[kunci(it)] === true).length;
  switch (jenis) {
    case "KPSP": {
      if (items.length) return lengkap ? { hasil: nYa >= 9 ? "SESUAI" : nYa >= 7 ? "MERAGUKAN" : "PENYIMPANGAN", skor: nYa } : null;
      const y = j.jumlah_ya;
      return typeof y === "number" && Number.isInteger(y) ? { hasil: y >= 9 ? "SESUAI" : y >= 7 ? "MERAGUKAN" : "PENYIMPANGAN", skor: y } : null;
    }
    case "TDD":
      return lengkap ? { hasil: items.length - nYa >= 1 ? "KEMUNGKINAN_GANGGUAN" : "NORMAL", skor: items.length - nYa } : null;
    case "KMME":
      return lengkap ? { hasil: nYa === 0 ? "NORMAL" : nYa === 1 ? "KEMUNGKINAN_MASALAH" : "KEMUNGKINAN_MASALAH_RUJUK", skor: nYa } : null;
    case "CHAT": {
      if (!lengkap) return null;
      const t = (k: string) => j[k] === false;
      const lain = ["A1", "A2", "A3", "A4", "A6", "A8", "A9", "B1", "B5"].filter(t).length;
      const hasil = ["A5", "A7", "B2", "B3", "B4"].every(t) ? "RISIKO_TINGGI" : ["A7", "B4"].every(t) ? "RISIKO_RENDAH" : lain >= 3 ? "GANGGUAN_LAIN" : "NORMAL";
      return { hasil, skor: items.filter((it) => t(kunci(it))).length };
    }
    case "GPPH": {
      const v = items.map((it) => j[kunci(it)]);
      if (!items.length || v.some((x) => typeof x !== "number")) return null;
      const total = (v as number[]).reduce((a, n) => a + n, 0);
      return { hasil: total >= 13 ? "KEMUNGKINAN_GPPH" : "BUKAN_GPPH", skor: total };
    }
    case "TDL": {
      const ka = j.kanan;
      const ki = j.kiri;
      if (typeof ka !== "number" || typeof ki !== "number") return null;
      return { hasil: ka < 3 || ki < 3 ? "KEMUNGKINAN_GANGGUAN" : "NORMAL", skor: Math.min(ka, ki) };
    }
  }
}

const hariIniLokal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function FormSkrining({ pasienId, kunjunganId, d, ref_, onClose }: { pasienId: number; kunjunganId: number | null; d: RingkasanTk; ref_: Referensi | undefined; onClose: () => void }) {
  const berlaku = d.skrining_berlaku;
  const [jenis, setJenis] = useState<JenisSkrining>(berlaku[0]?.jenis ?? "KPSP");
  const otomatis = berlaku.find((b) => b.jenis === jenis)?.kelompok ?? "-";
  const [kelompokKpsp, setKelompokKpsp] = useState<string | null>(null);
  const kelompok = jenis === "KPSP" ? (kelompokKpsp ?? otomatis) : otomatis;
  const [tgl, setTgl] = useState(hariIniLokal());
  const [j, setJ] = useState<Jawaban>({});
  const [tindak, setTindak] = useState("");
  const [catatan, setCatatan] = useState("");
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const it = useInstrumen(jenis, kelompok);
  const items = useMemo(() => (jenis === "TDL" ? [] : (it.data ?? [])), [jenis, it.data]);
  const ringkas = jenis === "KPSP" && !it.isLoading && items.length === 0;
  const pra = pratinjau(jenis, j, items);
  const hasilInfo = pra ? ref_?.skrining.hasil[pra.hasil] : null;
  const jadwalLebihMuda = (ref_?.skrining.jadwal_kpsp ?? []).filter((n) => d.umur_bulan_kpsp !== null && n <= d.umur_bulan_kpsp && n >= 3);

  const simpan = useTkMutation(pasienId, () =>
    api.post<Skrining>("/tumbuh-kembang/skrining", {
      pasien_id: pasienId,
      kunjungan_id: kunjunganId,
      tanggal: tgl,
      jenis,
      kelompok: jenis === "KPSP" ? kelompok : undefined,
      jawaban: ringkas ? { jumlah_butir: 10, ...j } : j,
      tindak_lanjut: tindak.trim() || null,
      catatan: catatan.trim() || null,
    }),
  );
  const submit = async () => {
    try {
      const r = await simpan.mutateAsync();
      toast.success(`Skrining tersimpan — ${r.hasil_label}`);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    }
  };
  const ganti = (k: string, v: boolean | number | null) => setJ((p) => ({ ...p, [k]: v }));
  const tpd = (j.tidak_per_domain as Record<string, number> | undefined) ?? {};

  return (
    <Modal
      open
      size="lg"
      dismissable={false}
      onOpenChange={(o) => !o && onClose()}
      title="Skrining perkembangan baru"
      description="Instrumen & interpretasi sesuai Permenkes 66/2014 (lampiran). Tanyakan butir satu per satu kepada orang tua/pengasuh atau amati anak sesuai petunjuk."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending} disabled={!pra}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={3}>
          <Field label="Instrumen" required error={errServer.jenis}>
            <Select
              value={jenis}
              onChange={(e) => {
                setJenis(e.target.value as JenisSkrining);
                setJ({});
                setKelompokKpsp(null);
              }}
              options={berlaku.map((b) => ({ value: b.jenis, label: b.label }))}
            />
          </Field>
          {jenis === "KPSP" && (
            <Field label="Daftar KPSP umur" error={errServer.kelompok} hint="Default: jadwal terdekat ≤ umur. Pilih lebih muda bila anak datang dengan keluhan.">
              <Select
                value={kelompok}
                onChange={(e) => {
                  setKelompokKpsp(e.target.value);
                  setJ({});
                }}
                options={jadwalLebihMuda.map((n) => ({ value: String(n), label: `${n} bulan` }))}
              />
            </Field>
          )}
          <Field label="Tanggal" required error={errServer.tanggal}>
            <TanggalInput value={tgl} onChange={setTgl} max={hariIniLokal()} />
          </Field>
        </FormGrid>

        {it.isLoading ? (
          <Spinner />
        ) : jenis === "TDL" ? (
          <FormGrid cols={2}>
            {(["kanan", "kiri"] as const).map((m) => (
              <Field key={m} label={`Mata ${m}: baris "E" terkecil yang terlihat`} error={errServer[`jawaban.${m}`]} hint="Poster E jarak 3 m; 0 = baris pertama pun tidak terlihat">
                <Select value={typeof j[m] === "number" ? String(j[m]) : ""} placeholder="Pilih baris" onChange={(e) => ganti(m, e.target.value === "" ? null : Number(e.target.value))} options={[0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 0 ? "Tidak terlihat" : `Baris ${n}` }))} />
              </Field>
            ))}
          </FormGrid>
        ) : ringkas ? (
          <div className="space-y-3">
            <Alert tone="info" title={`Butir KPSP umur ${kelompok} bulan belum ada di master`}>
              Gunakan formulir KPSP resmi (Permenkes 66/2014 lampiran), lalu isi jumlah jawaban &quot;Ya&quot; dan rincian &quot;Tidak&quot; per domain. Admin dapat menambahkan butir lewat master instrumen.
            </Alert>
            <FormGrid cols={3}>
              <Field label='Jumlah jawaban "Ya"' required error={errServer.jawaban}>
                <AngkaInput bulat value={typeof j.jumlah_ya === "number" ? j.jumlah_ya : ""} onChange={(v) => ganti("jumlah_ya", v === "" || Number.isNaN(v) ? null : v)} />
              </Field>
              {Object.entries(DOMAIN).map(([k, label]) => (
                <Field key={k} label={`"Tidak" — ${label}`}>
                  <AngkaInput bulat value={tpd[k] ?? ""} onChange={(v) => setJ((p) => ({ ...p, tidak_per_domain: { ...tpd, [k]: v === "" || Number.isNaN(v) ? 0 : v } }))} />
                </Field>
              ))}
            </FormGrid>
          </div>
        ) : items.length === 0 ? (
          <Alert tone="warning">Butir instrumen {jenis} untuk kelompok ini belum tersedia di master.</Alert>
        ) : (
          <div className="space-y-2">
            {items.some((x) => x.sampel) && <Alert tone="warning">Butir ini transkripsi CONTOH dari lampiran Permenkes 66/2014 — cocokkan dengan formulir resmi (termasuk gambar) sebelum dipakai.</Alert>}
            {errServer.jawaban && <p className="text-sm text-danger">{errServer.jawaban}</p>}
            <ol className="space-y-2">
              {items.map((x) => {
                const k = x.kode ?? String(x.nomor);
                return (
                  <li key={x.id} className="rounded-lg border border-border p-2.5 text-sm">
                    <p>
                      <span className="font-semibold">{x.kode ?? `${x.nomor}.`}</span> {x.teks}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-4">
                      {jenis === "GPPH" ? (
                        [0, 1, 2, 3].map((n) => <Radio key={n} name={`b${k}`} checked={j[k] === n} onChange={() => ganti(k, n)} label={["0 tidak ada", "1 kadang", "2 sering", "3 selalu"][n]} />)
                      ) : (
                        <>
                          <Radio name={`b${k}`} checked={j[k] === true} onChange={() => ganti(k, true)} label="Ya" />
                          <Radio name={`b${k}`} checked={j[k] === false} onChange={() => ganti(k, false)} label="Tidak" />
                        </>
                      )}
                      {x.domain && <span className="text-xs text-muted">{DOMAIN[x.domain] ?? x.domain}</span>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        <section aria-live="polite" className="rounded-xl border border-border bg-surface-2/50 p-3 text-sm">
          {pra && hasilInfo ? (
            <p className="flex flex-wrap items-center gap-2">
              Hasil: <Badge tone={hasilInfo.tone as Tone}>{hasilInfo.label}</Badge> <span className="text-muted">skor {pra.skor}</span>
            </p>
          ) : (
            <p className="text-muted">Lengkapi jawaban untuk melihat interpretasi.</p>
          )}
        </section>
        <Field label="Tindak lanjut" hint="Kosongkan untuk memakai saran intervensi Permenkes 66/2014 sesuai hasil" error={errServer.tindak_lanjut}>
          <Textarea rows={2} value={tindak} onChange={(e) => setTindak(e.target.value)} maxLength={500} />
        </Field>
        <Field label="Catatan" error={errServer.catatan}>
          <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}

function FormTindakLanjut({ pasienId, s, onClose }: { pasienId: number; s: Skrining; onClose: () => void }) {
  const [tindak, setTindak] = useState(s.tindak_lanjut ?? "");
  const [catatan, setCatatan] = useState(s.catatan ?? "");
  const simpan = useTkMutation(pasienId, () => api.patch<Skrining>(`/tumbuh-kembang/skrining/${s.id}`, { tindak_lanjut: tindak.trim() || null, catatan: catatan.trim() || null }));
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Tindak lanjut ${NAMA[s.jenis]} ${fmtTanggal(s.tanggal)}`}
      description={s.hasil_label}
      onSubmit={() =>
        simpan
          .mutateAsync()
          .then(() => {
            toast.success("Tindak lanjut disimpan");
            onClose();
          })
          .catch((e) => toastGagal(e))
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Tindak lanjut">
          <Textarea rows={3} value={tindak} onChange={(e) => setTindak(e.target.value)} maxLength={500} />
        </Field>
        <Field label="Catatan">
          <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}
