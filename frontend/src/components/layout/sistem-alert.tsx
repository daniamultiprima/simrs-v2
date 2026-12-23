"use client";

/**
 * ALERT SISTEM GLOBAL (N2-33) — pemegang izin Konsol (sistem.kelola) mendapat toast di halaman mana
 * pun saat antrean integrasi macet / pekerja latar gagal (room realtime `unit:SISTEM`, event
 * `observabilitas:alert` dari modules/observabilitas/alert.js). Detail: Konsol → Kesehatan Sistem.
 */
import { useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";

type Payload = { id: number; kode: string; tingkat: "PERINGATAN" | "KRITIS"; judul: string; pesan: string; jenis: "BARU" | "NAIK" | "ULANG" | "PULIH" };

export function SistemAlert() {
  const { can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const sudah = useRef(new Set<string>());
  const admin = can("sistem.kelola");

  useSocketEvent<Payload>(admin ? "unit:SISTEM" : null, "observabilitas:alert", (p) => {
    void qc.invalidateQueries({ queryKey: ["observabilitas"] });
    const kunci = `${p.id}:${p.jenis}:${p.tingkat}`;
    if (sudah.current.has(kunci)) return;
    sudah.current.add(kunci);
    const buka = { label: "Lihat", onClick: () => router.push("/sistem?tab=kesehatan") };
    if (p.jenis === "PULIH") toast.success(`Pulih: ${p.judul}`, { action: buka });
    else if (p.tingkat === "KRITIS") toast.error(`${p.judul} — ${p.pesan}`, { duration: 30_000, action: buka });
    else toast.warning(`${p.judul} — ${p.pesan}`, { duration: 15_000, action: buka });
  });
  return null;
}
