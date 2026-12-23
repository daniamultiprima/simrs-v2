"use client";

/**
 * DIALOG BANDINGKAN & GABUNGKAN dua data pasien.
 *
 *  1. Pilih data yang DIPERTAHANKAN (No. RM-nya tetap dipakai). Saran: yang kunjungannya lebih banyak.
 *  2. Per field, pilih nilai dari data dipertahankan atau data duplikat (nilai yang berbeda disorot).
 *  3. Peringatan wajib (rahasia, IHS berbeda, NIK berbeda, status meninggal) harus dicentang.
 *  4. Isi alasan → Gabungkan (satu transaksi; tidak dapat dibatalkan, tercatat di log).
 */
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, GitMerge, ShieldAlert } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Checkbox, Textarea } from "@/components/ui/input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_TABEL, useBanding, useGabungPasien, type PasienBanding, type Pilihan } from "./api";

const tampil = (kolom: string, v: unknown): string => {
  if (v === null || v === undefined || v === "") return "—";
  if (kolom === "jenis_kelamin") return jenisKelamin(String(v));
  if (kolom === "tanggal_lahir" || kolom === "tanggal_meninggal") return tanggal(String(v));
  if (kolom === "is_meninggal") return Number(v) ? "Meninggal" : "Hidup";
  if (kolom === "domisili_sama") return Number(v) ? "Sama dgn identitas" : "Berbeda";
  if (kolom === "golongan_darah" && v === "-") return "—";
  if (kolom === "rhesus") return v === "?" ? "—" : `Rh${String(v)}`;
  return String(v);
};
const nilaiGrup = (p: PasienBanding, kolom: string[]) =>
  kolom
    .map((k) => tampil(k, p[k]))
    .filter((x) => x !== "—")
    .join(" · ") || "—";

export function BandingDialog({
  a,
  b,
  saranTetapId,
  onClose,
  onDone,
}: {
  a: number;
  b: number;
  saranTetapId: number | null;
  onClose: () => void;
  onDone: (tetapId: number) => void;
}) {
  const q = useBanding(a, b);
  const gabung = useGabungPasien();
  const confirm = useConfirm();
  const [tetapId, setTetapId] = useState<number>(saranTetapId ?? a);
  const [ubahan, setUbahan] = useState<Record<string, Pilihan>>({});
  const [konfirmasi, setKonfirmasi] = useState<string[]>([]);
  const [alasan, setAlasan] = useState("");
  const [errAlasan, setErrAlasan] = useState<string | undefined>();
  const kirim = useRef(false);

  const d = q.data;
  const tetap = d ? (tetapId === d.a.id ? d.a : d.b) : null;
  const dup = d ? (tetapId === d.a.id ? d.b : d.a) : null;
  const bawaan = useMemo(() => (d ? (tetapId === d.a.id ? d.pilihan_bawaan_a_tetap : d.pilihan_bawaan_b_tetap) : {}), [d, tetapId]);
  const pilihan: Record<string, Pilihan> = { ...bawaan, ...ubahan };

  // Baris pilihan nilai: yang BERBEDA di atas; yang sama disembunyikan (bisa ditampilkan).
  const [semuaField, setSemuaField] = useState(false);
  const barisField =
    d && tetap && dup
      ? [...d.grup_field, { kode: "alergi", label: "Alergi", kolom: ["alergi"] }]
          .map((g) => {
            const vt = nilaiGrup(tetap, g.kolom);
            const vd = nilaiGrup(dup, g.kolom);
            return { ...g, vt, vd, beda: vt !== vd };
          })
          .sort((x, y) => Number(y.beda) - Number(x.beda))
      : [];
  const jumlahSama = barisField.filter((g) => !g.beda).length;

  const blokir = d?.peringatan.find((p) => p.blokir);
  const wajib = d?.peringatan.filter((p) => p.wajib) ?? [];
  const info = d?.peringatan.filter((p) => !p.wajib && !p.blokir) ?? [];
  const belumKonfirmasi = wajib.some((p) => !konfirmasi.includes(p.kode));
  const alasanKurang = alasan.trim().length < 10;

  const gantiTetap = (id: number) => {
    setTetapId(id);
    setUbahan({}); // pilihan bawaan berbeda menurut arah penggabungan
  };

  const submit = async () => {
    if (!d || !tetap || !dup || kirim.current) return;
    if (alasanKurang) {
      setErrAlasan("Alasan minimal 10 karakter");
      return;
    }
    const ok = await confirm({
      title: "Gabungkan data pasien?",
      description: `Data RM ${dup.no_rm} akan dipindah ke RM ${tetap.no_rm} lalu dinonaktifkan. Tindakan ini tidak dapat dibatalkan dan tercatat di log.`,
      tone: "danger",
      confirmText: "Gabungkan",
    });
    if (!ok) return;
    kirim.current = true;
    try {
      const r = await gabung.mutateAsync({ pasien_tetap_id: tetap.id, pasien_gabung_id: dup.id, pilihan, alasan: alasan.trim(), konfirmasi });
      const jml = Object.values(r.dipindah).reduce((s, n) => s + n, 0);
      toast.success(`RM ${r.no_rm_gabung} digabung ke RM ${r.no_rm_tetap} (${jml} data dipindah)`);
      for (const w of r.peringatan) toast.warning(w);
      onDone(r.pasien_tetap_id);
    } catch (e) {
      toastGagal(e, { setFields: (f) => f.alasan && setErrAlasan(f.alasan) });
      if (e instanceof ApiError && ["PERLU_KONFIRMASI", "GABUNG_DITOLAK", "CONFLICT"].includes(e.code)) q.refetch();
    } finally {
      kirim.current = false;
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && !gabung.isPending && onClose()}
      title="Bandingkan & Gabungkan Pasien"
      description={d ? `Skor kemiripan ${d.skor}${d.alasan.length ? ` — ${d.alasan.join(", ")}` : ""}` : undefined}
      size="xl"
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose} disabled={gabung.isPending}>
            Batal
          </Button>
          <Button
            variant="danger"
            icon={<GitMerge />}
            loading={gabung.isPending}
            disabled={!d || Boolean(blokir) || belumKonfirmasi || alasanKurang}
            onClick={submit}
            title={blokir ? blokir.pesan : belumKonfirmasi ? "Centang semua konfirmasi" : alasanKurang ? "Isi alasan (min. 10 karakter)" : undefined}
          >
            Gabungkan
          </Button>
        </div>
      }
    >
      {q.isLoading ? (
        <Spinner label="Memuat data kedua pasien…" />
      ) : q.error || !d || !tetap || !dup ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-5">
          {/* Pilih data dipertahankan */}
          <div className="grid gap-3 md:grid-cols-2">
            {[d.a, d.b].map((p) => {
              const dipilih = p.id === tetapId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => gantiTetap(p.id)}
                  aria-pressed={dipilih}
                  className={cn(
                    "rounded-xl border p-4 text-left transition",
                    dipilih ? "border-primary-500 bg-primary-soft ring-2 ring-primary-200 dark:ring-primary-800" : "border-border hover:border-primary-300",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{p.nama}</span>
                    <Badge tone={dipilih ? "primary" : "neutral"}>{dipilih ? "DIPERTAHANKAN" : "DIGABUNGKAN"}</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs text-muted">
                    <Badge tone="primary">RM {p.no_rm}</Badge>
                    <span>{p.jumlah_kunjungan} kunjungan</span>
                    {p.ihs_number ? <Badge tone="info">IHS {p.ihs_number}</Badge> : null}
                    {p.is_rahasia ? <Badge tone="danger">Rahasia</Badge> : null}
                  </div>
                  {p.kunjungan_aktif.length ? (
                    <p className="mt-2 text-xs font-semibold text-warning">
                      Kunjungan aktif: {p.kunjungan_aktif.map((k) => `${k.no_registrasi} (${k.unit_nama})`).join(", ")}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-1">
                    {p.referensi.length ? (
                      p.referensi.slice(0, 8).map((r) => (
                        <span key={`${r.tabel}.${r.kolom}`} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
                          {LABEL_TABEL[r.tabel] ?? r.tabel}: {r.jumlah}
                        </span>
                      ))
                    ) : (
                      <span className="text-[11px] text-subtle">Belum ada data terkait</span>
                    )}
                    {p.referensi.length > 8 ? <span className="text-[11px] text-subtle">+{p.referensi.length - 8} jenis lain</span> : null}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Peringatan */}
          {blokir ? (
            <Alert tone="danger" title="Tidak dapat digabung">
              {blokir.pesan}
            </Alert>
          ) : null}
          {wajib.length ? (
            <div className="space-y-2 rounded-xl border border-warning/40 bg-warning/5 p-4">
              <p className="flex items-center gap-2 text-sm font-bold">
                <ShieldAlert className="size-4 text-warning" /> Konfirmasi diperlukan
              </p>
              {wajib.map((p) => (
                <Checkbox
                  key={p.kode}
                  checked={konfirmasi.includes(p.kode)}
                  onChange={(e) => setKonfirmasi((k) => (e.target.checked ? [...k, p.kode] : k.filter((x) => x !== p.kode)))}
                  label={<span className="text-sm">{p.pesan}</span>}
                />
              ))}
            </div>
          ) : null}
          {info.length ? (
            <div className="flex flex-wrap gap-1.5">
              {info.map((p) => (
                <Badge key={p.kode} tone="warning">
                  <AlertTriangle className="mr-1 inline size-3" />
                  {p.pesan}
                </Badge>
              ))}
            </div>
          ) : null}

          {/* Pilihan nilai per field */}
          <div className="scrollbar-thin overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2">Data</th>
                  <th className="px-3 py-2">Dipertahankan · RM {tetap.no_rm}</th>
                  <th className="px-3 py-2">Duplikat · RM {dup.no_rm}</th>
                </tr>
              </thead>
              <tbody>
                {barisField.filter((g) => g.beda || semuaField).map(({ beda, vt, vd, ...g }) => {
                  const pil = pilihan[g.kode] ?? "TETAP";
                  const set = (v: Pilihan) => setUbahan((u) => ({ ...u, [g.kode]: v }));
                  const opsi = (v: Pilihan, teks: string) => (
                    <label className={cn("flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1", pil === v && beda && "bg-primary-soft")}>
                      <input type="radio" name={`pil-${g.kode}`} className="mt-1" checked={pil === v} onChange={() => set(v)} disabled={!beda && v !== "TETAP"} />
                      <span className={cn("break-words", !beda && "text-muted")}>{teks}</span>
                    </label>
                  );
                  return (
                    <tr key={g.kode} className={cn("border-t border-border align-top", beda && "bg-warning/5")}>
                      <td className="px-3 py-2 font-semibold">
                        {g.label}
                        {beda ? <span className="ml-1 text-[11px] font-normal text-warning">berbeda</span> : null}
                      </td>
                      <td className="px-3 py-2">{opsi("TETAP", vt)}</td>
                      <td className="px-3 py-2">
                        {opsi("GABUNG", vd)}
                        {g.kode === "alergi" && beda && vt !== "—" && vd !== "—" ? opsi("KEDUANYA", "Gabungkan keduanya") : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {jumlahSama > 0 && (
              <button type="button" className="w-full border-t border-border px-3 py-2 text-xs font-semibold text-primary-700 hover:bg-surface-2 dark:text-primary-300" onClick={() => setSemuaField((x) => !x)}>
                {semuaField ? "Sembunyikan data yang sama" : `Tampilkan juga ${jumlahSama} data yang sama`}
              </button>
            )}
          </div>
          <p className="text-xs text-subtle">
            IHS Number SATUSEHAT milik data dipertahankan selalu dipakai (diisi dari duplikat hanya bila kosong). Keluarga/penanggung jawab kedua data digabung.
          </p>

          <Field label="Alasan penggabungan" required error={errAlasan} hint="Contoh: pasien terdaftar dua kali karena lupa membawa kartu; identitas diverifikasi dengan KTP.">
            <Textarea
              value={alasan}
              onChange={(e) => {
                setAlasan(e.target.value);
                if (errAlasan) setErrAlasan(undefined);
              }}
              rows={2}
              maxLength={500}
              invalid={Boolean(errAlasan)}
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}
