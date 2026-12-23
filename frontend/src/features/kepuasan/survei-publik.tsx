"use client";

/**
 * SURVEI KEPUASAN PUBLIK (tanpa login) — dibuka pasien dari QR di ruang tunggu.
 * Tampilan sederhana & ramah HP: emoji skala 1–4, satu tombol kirim.
 * Proteksi penyalahgunaan ada di server (token berwaktu, honeypot, rate limit).
 * [N2-24] Tautan survei otomatis setelah kunjungan: /survei?u=TOKEN (sekali pakai, berbatas waktu).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Textarea, Select } from "@/components/ui/input";
import { Alert, Spinner } from "@/components/ui/feedback";

type Form = { unit: { kode: string; nama: string }; rumah_sakit: string; template: { pertanyaan: { kode: string; unsur: string; teks: string }[] }; form_token: string; undangan?: boolean };
const SKALA = [
  { v: 1, e: "😞", l: "Tidak baik" },
  { v: 2, e: "😐", l: "Kurang baik" },
  { v: 3, e: "🙂", l: "Baik" },
  { v: 4, e: "😍", l: "Sangat baik" },
];

export function SurveiPublik() {
  const sp = useSearchParams();
  const unit = sp.get("unit") ?? "";
  const undangan = sp.get("u") ?? "";
  const { data, isLoading, error } = useQuery({
    queryKey: ["survei-form", unit, undangan],
    queryFn: () => (undangan ? api.get<Form>("/kepuasan/publik/undangan", { u: undangan }) : api.get<Form>("/kepuasan/publik/form", { unit })),
    enabled: Boolean(unit || undangan),
    retry: false,
    staleTime: Infinity,
  });
  const [jawaban, setJawaban] = useState<Record<string, number>>({});
  const [saran, setSaran] = useState("");
  const [jk, setJk] = useState("");
  const [umur, setUmur] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [kirim, setKirim] = useState<"idle" | "loading" | "ok">("idle");
  const [err, setErr] = useState<string | null>(null);

  if (!unit && !undangan) return <Layout><Alert tone="warning">Tautan survei tidak lengkap. Pindai ulang QR di ruang tunggu.</Alert></Layout>;
  if (isLoading) return <Layout><Spinner /></Layout>;
  if (error || !data) return <Layout><Alert tone="danger">{errorMessage(error)}</Alert></Layout>;
  if (kirim === "ok")
    return (
      <Layout>
        <div className="py-10 text-center">
          <CheckCircle2 className="mx-auto mb-3 size-14 text-success" />
          <h1 className="text-xl font-extrabold">Terima kasih!</h1>
          <p className="mt-1 text-muted">Penilaian Anda membantu {data.rumah_sakit} melayani lebih baik.</p>
        </div>
      </Layout>
    );

  const lengkap = data.template.pertanyaan.every((q) => jawaban[q.kode]);
  const submit = async () => {
    setErr(null);
    setKirim("loading");
    try {
      await api.post("/kepuasan/publik/respon", {
        unit: data.unit.kode,
        form_token: data.form_token,
        jawaban,
        saran: saran || undefined,
        jenis_kelamin: jk || undefined,
        kelompok_umur: umur || undefined,
        website: honeypot,
        ...(undangan ? { undangan } : {}),
      });
      setKirim("ok");
    } catch (e) {
      setErr(errorMessage(e));
      setKirim("idle");
    }
  };

  return (
    <Layout>
      <p className="text-sm font-semibold text-primary-700 dark:text-primary-300">{data.rumah_sakit}</p>
      <h1 className="text-2xl font-extrabold tracking-tight">Bagaimana pelayanan kami?</h1>
      <p className="mb-6 text-sm text-muted">Unit: {data.unit.nama} · survei anonim, ±1 menit</p>
      <ol className="space-y-5">
        {data.template.pertanyaan.map((q, i) => (
          <li key={q.kode}>
            <p className="mb-2 text-[15px] font-semibold">{i + 1}. {q.teks}</p>
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={q.unsur}>
              {SKALA.map((s) => (
                <button
                  key={s.v}
                  type="button"
                  role="radio"
                  aria-checked={jawaban[q.kode] === s.v}
                  onClick={() => setJawaban((p) => ({ ...p, [q.kode]: s.v }))}
                  className={cn("flex flex-col items-center gap-1 rounded-xl border p-2 text-xs transition", jawaban[q.kode] === s.v ? "border-primary-600 bg-primary-soft font-bold" : "border-border hover:bg-surface-2")}
                >
                  <span className="text-2xl" aria-hidden>{s.e}</span>
                  {s.l}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-6 grid grid-cols-2 gap-3">
        <Select value={jk} onChange={(e) => setJk(e.target.value)} options={[{ value: "", label: "Jenis kelamin (opsional)" }, { value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }]} />
        <Select value={umur} onChange={(e) => setUmur(e.target.value)} options={[{ value: "", label: "Usia (opsional)" }, ...["<20", "20-29", "30-39", "40-49", "50-59", ">=60"].map((u) => ({ value: u, label: u.replace(">=", "≥ ") }))]} />
      </div>
      <Textarea className="mt-3" rows={3} value={saran} onChange={(e) => setSaran(e.target.value)} placeholder="Saran / masukan (opsional)" maxLength={1000} />
      {/* Honeypot anti-bot: tersembunyi dari manusia, sering diisi bot. */}
      <input type="text" name="website" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] h-0 w-0 opacity-0" />
      {err && <Alert tone="danger" className="mt-4">{err}</Alert>}
      <Button size="lg" className="mt-5 w-full" disabled={!lengkap} loading={kirim === "loading"} onClick={submit}>
        {lengkap ? "Kirim penilaian" : `Jawab semua pertanyaan (${Object.keys(jawaban).length}/${data.template.pertanyaan.length})`}
      </Button>
    </Layout>
  );
}

function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-bg px-4 py-8">
      <div className="mx-auto max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-card">{children}</div>
    </div>
  );
}
