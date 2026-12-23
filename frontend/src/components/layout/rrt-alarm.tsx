"use client";

/**
 * ALARM RRT / CODE BLUE GLOBAL — anggota tim (izin rrt.respon) mendapat peringatan di halaman
 * mana pun, bukan hanya saat membuka /rrt. Halaman /rrt menampilkan peringatannya sendiri.
 * Event yang sama bisa tiba lewat beberapa room → di-dedup per id aktivasi.
 */
import { useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Siren } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";

type Aktivasi = { id: number; no_aktivasi: string; jenis: "RRT" | "CODE_BLUE" | string; lokasi?: string | null; unit_nama?: string | null; skor_news2?: number | null };

export function RrtAlarm() {
  const { can } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const sudah = useRef(new Set<number>());
  const tim = can("rrt.respon");

  useSocketEvent<Aktivasi>(tim ? "unit:RRT" : null, "rrt:aktivasi", (p) => {
    qc.invalidateQueries({ queryKey: ["rrt"] });
    if (pathname.startsWith("/rrt") || sudah.current.has(p.id)) return;
    sudah.current.add(p.id);
    const label = p.jenis === "CODE_BLUE" ? "CODE BLUE" : "RRT";
    const tempat = p.lokasi || p.unit_nama || "lokasi belum diketahui";
    toast.error(`${label} ${p.no_aktivasi} — ${tempat}${p.skor_news2 != null ? ` · NEWS2 ${p.skor_news2}` : ""}`, {
      duration: 60_000,
      icon: <Siren className="size-4" />,
      action: { label: "Buka", onClick: () => router.push("/rrt") },
    });
  });
  return null;
}
