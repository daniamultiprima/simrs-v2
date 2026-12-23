"use client";

/** Tombol status shift di halaman Kasir: shift berjalan (kas sistem) / belum dibuka (peringatan bila wajib). */
import Link from "next/link";
import { Lock, Wallet } from "lucide-react";
import { rupiah } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { useShiftSaya } from "./shift-api";

export function TombolShift() {
  const { can } = useAuth();
  const pegangKas = can("kasir.bayar") || can("kasir.deposit");
  const { data } = useShiftSaya({ enabled: pegangKas });
  if (!pegangKas && !can("kasir.shift_kelola")) return null;
  const s = data?.shift;
  return (
    <Link href="/kasir/shift">
      {s ? (
        <Button variant="outline" icon={<Wallet />} title={`Kas sistem ${rupiah(s.ringkasan_live.tunai.sistem)}`}>
          Shift {s.no_shift} · {rupiah(s.ringkasan_live.tunai.sistem)}
        </Button>
      ) : (
        <Button variant={data?.wajib_shift ? "primary" : "outline"} icon={<Lock />}>
          {pegangKas ? "Buka shift" : "Shift kasir"}
        </Button>
      )}
    </Link>
  );
}
