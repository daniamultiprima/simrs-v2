"use client";

/**
 * KETERSEDIAAN KAMAR OPERASI (form penjadwalan): garis waktu per ruang OK pada tanggal terpilih,
 * slot usulan (jam mulai + durasi) ditandai, bentrok ruang & dokter operator/anestesi dihitung
 * langsung, plus saran jam kosong terdekat. Server tetap menegakkan aturan yang sama saat simpan
 * (kunci ruang & dokter + cek tumpang tindih → 409 JADWAL_BENTROK).
 */
import { CalendarClock, CircleCheck, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, Skeleton } from "@/components/ui/feedback";
import { useKetersediaanOk, type SlotOk } from "./api";

const ms = (s: string) => new Date(s.replace(" ", "T")).getTime();
const pad = (n: number) => String(n).padStart(2, "0");
const jam = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export type BentrokOk = { ruang: SlotOk | null; dokter: { nama: string; peran: string; slot: SlotOk }[] };

export function KetersediaanOk({
  tanggal,
  jamMulai,
  durasi,
  ruangId,
  operatorId,
  anestesiId,
  kecualiId,
  onPilihRuang,
  onPilihJam,
}: {
  tanggal: string;
  jamMulai: string;
  durasi: number;
  ruangId: number | null;
  operatorId: number | null;
  anestesiId: number | null;
  kecualiId?: number | null;
  onPilihRuang: (id: number) => void;
  onPilihJam: (hhmm: string) => void;
}) {
  const q = useKetersediaanOk(tanggal, kecualiId);
  const data = q.data;

  const hari0 = ms(`${tanggal} 00:00`);
  const usulan = jamMulai ? ([ms(`${tanggal} ${jamMulai}`), ms(`${tanggal} ${jamMulai}`) + Math.max(10, durasi || 60) * 60_000] as const) : null;
  const tumpang = (s: SlotOk, a: number, b: number) => ms(s.mulai) < b && a < ms(s.selesai);
  const pakaiDokter = (s: SlotOk, id: number | null) => Boolean(id && (Number(s.dokter_operator_id) === Number(id) || Number(s.dokter_anestesi_id) === Number(id)));

  // Rentang garis waktu: 07:00–21:00, diperluas mengikuti jadwal & usulan.
  const [awal, akhir] = (() => {
    let a = hari0 + 7 * 3600_000;
    let b = hari0 + 21 * 3600_000;
    for (const s of data?.jadwal ?? []) {
      a = Math.min(a, Math.max(hari0, ms(s.mulai)));
      b = Math.max(b, Math.min(hari0 + 24 * 3600_000, ms(s.selesai)));
    }
    if (usulan) {
      a = Math.min(a, usulan[0]);
      b = Math.max(b, Math.min(hari0 + 24 * 3600_000, usulan[1]));
    }
    const jamBulat = 3600_000;
    return [Math.floor((a - hari0) / jamBulat) * jamBulat + hari0, Math.ceil((b - hari0) / jamBulat) * jamBulat + hari0];
  })();
  const rentang = Math.max(1, akhir - awal);
  const posisi = (a: number, b: number) => {
    const kiri = Math.max(0, (a - awal) / rentang) * 100;
    const kanan = Math.min(1, (b - awal) / rentang) * 100;
    return { left: `${kiri}%`, width: `${Math.max(0.6, kanan - kiri)}%` };
  };
  const tick: number[] = [];
  for (let t = awal; t <= akhir; t += (rentang > 14 * 3600_000 ? 2 : 1) * 3600_000) tick.push(t);

  // Bentrok untuk usulan saat ini.
  const bentrok: BentrokOk = { ruang: null, dokter: [] };
  if (usulan && data) {
    bentrok.ruang = data.jadwal.find((s) => Number(s.ruang_ok) === Number(ruangId) && tumpang(s, usulan[0], usulan[1])) ?? null;
    for (const [peran, id] of [["operator", operatorId], ["anestesi", anestesiId]] as const) {
      const s = data.jadwal.find((x) => pakaiDokter(x, id) && tumpang(x, usulan[0], usulan[1]));
      if (s) bentrok.dokter.push({ peran, slot: s, nama: Number(s.dokter_operator_id) === Number(id) ? s.operator_nama : (s.anestesi_nama ?? "Dokter") });
    }
  }

  // Saran jam kosong terdekat (ruang terpilih + kedua dokter) mulai dari jam usulan.
  const saran = (() => {
    if (!usulan || !data || !ruangId) return null;
    const dur = usulan[1] - usulan[0];
    const sibuk = data.jadwal
      .filter((s) => Number(s.ruang_ok) === Number(ruangId) || pakaiDokter(s, operatorId) || pakaiDokter(s, anestesiId))
      .map((s) => [ms(s.mulai), ms(s.selesai)] as const)
      .sort((a, b) => a[0] - b[0]);
    let t = usulan[0];
    for (let i = 0; i < 50; i++) {
      const kena = sibuk.find(([a, b]) => a < t + dur && t < b);
      if (!kena) break;
      t = kena[1];
    }
    if (t === usulan[0] || t + dur > hari0 + 24 * 3600_000) return null;
    return jam(t);
  })();

  if (q.isLoading) return <Skeleton className="h-40 w-full rounded-xl" />;
  if (!data) return null;

  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <CalendarClock className="size-4 text-primary-600" /> Ketersediaan ruang OK — {tanggal}
        </p>
        <span className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-4 rounded-sm bg-primary-600/80" /> Terjadwal
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-4 rounded-sm bg-danger/80" /> CITO
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-4 rounded-sm border-2 border-dashed border-success" /> Usulan
          </span>
        </span>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[34rem]">
          {/* Sumbu jam */}
          <div className="relative ml-28 h-4 text-[10px] text-subtle">
            {tick.map((t) => (
              <span key={t} className="absolute -translate-x-1/2 tabular" style={{ left: `${((t - awal) / rentang) * 100}%` }}>
                {jam(t)}
              </span>
            ))}
          </div>
          <div className="space-y-1.5">
            {data.ruang.map((r) => {
              const slot = data.jadwal.filter((s) => Number(s.ruang_ok) === r.id);
              const kena = usulan ? slot.some((s) => tumpang(s, usulan[0], usulan[1])) : false;
              const dipilih = Number(ruangId) === r.id;
              return (
                <div key={r.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPilihRuang(r.id)}
                    className={cn("flex w-26 shrink-0 flex-col rounded-md border px-2 py-1 text-left text-xs", dipilih ? "border-primary-600 bg-primary-soft" : "border-border hover:bg-surface-2")}
                    aria-pressed={dipilih}
                    title="Pilih ruang ini"
                  >
                    <span className="truncate font-semibold">{r.nama}</span>
                    {usulan && <span className={cn("text-[10px] font-semibold", kena ? "text-danger" : "text-success")}>{kena ? "Bentrok" : "Tersedia"}</span>}
                  </button>
                  <div className={cn("relative h-8 flex-1 overflow-hidden rounded-md bg-surface-2", dipilih && "ring-1 ring-primary-300")}>
                    {tick.map((t) => (
                      <span key={t} className="absolute inset-y-0 w-px bg-border" style={{ left: `${((t - awal) / rentang) * 100}%` }} />
                    ))}
                    {slot.map((s) => (
                      <span
                        key={s.id}
                        className={cn("absolute inset-y-1 truncate rounded px-1 text-[10px] font-semibold leading-6 text-white", s.prioritas === "CITO" ? "bg-danger/80" : "bg-primary-600/80")}
                        style={posisi(ms(s.mulai), ms(s.selesai))}
                        title={`${s.kodebooking} · ${s.mulai.slice(11)}–${s.selesai.slice(11)} · ${s.jenis_tindakan} · ${s.operator_nama}${s.anestesi_nama ? ` / ${s.anestesi_nama}` : ""}`}
                      >
                        {s.mulai.slice(11)} {s.jenis_tindakan}
                      </span>
                    ))}
                    {usulan && <span className={cn("absolute inset-y-0.5 rounded border-2 border-dashed", kena && dipilih ? "border-danger bg-danger/10" : "border-success bg-success/10")} style={posisi(usulan[0], usulan[1])} />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {!usulan ? (
        <p className="text-xs text-muted">Isi jam mulai untuk memeriksa bentrok ruang & dokter.</p>
      ) : bentrok.ruang || bentrok.dokter.length ? (
        <Alert tone="danger" title="Jadwal bentrok">
          <ul className="list-disc space-y-0.5 pl-4">
            {bentrok.ruang && (
              <li>
                Ruang terpakai {bentrok.ruang.mulai.slice(11)}–{bentrok.ruang.selesai.slice(11)} ({bentrok.ruang.kodebooking} — {bentrok.ruang.jenis_tindakan})
              </li>
            )}
            {bentrok.dokter.map((d) => (
              <li key={d.peran}>
                {d.nama} ({d.peran === "operator" ? "operator" : "anestesi"}) sudah terjadwal {d.slot.mulai.slice(11)}–{d.slot.selesai.slice(11)} ({d.slot.kodebooking})
              </li>
            ))}
          </ul>
          {saran && (
            <Button type="button" size="xs" variant="outline" className="mt-2" onClick={() => onPilihJam(saran)}>
              Pakai jam kosong berikutnya: {saran}
            </Button>
          )}
        </Alert>
      ) : ruangId ? (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-success">
          <CircleCheck className="size-4" /> Ruang & dokter tersedia pada {jam(usulan[0])}–{jam(usulan[1])}.
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <TriangleAlert className="size-4" /> Pilih ruang OK (klik nama ruang di atas).
        </p>
      )}
      {(operatorId || anestesiId) && usulan && !bentrok.dokter.length && (
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {[operatorId, anestesiId].filter(Boolean).map((id) => {
            const hariDokter = data.jadwal.filter((s) => pakaiDokter(s, id));
            if (!hariDokter.length) return null;
            const nama = Number(hariDokter[0].dokter_operator_id) === Number(id) ? hariDokter[0].operator_nama : hariDokter[0].anestesi_nama;
            return (
              <Badge key={id} tone="neutral">
                {nama}: {hariDokter.map((s) => `${s.mulai.slice(11)}–${s.selesai.slice(11)}`).join(", ")}
              </Badge>
            );
          })}
        </div>
      )}
    </div>
  );
}
