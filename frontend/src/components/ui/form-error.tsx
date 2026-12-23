"use client";

/**
 * Pesan galat formulir/dialog yang OTOMATIS digulir ke pandangan setiap kali pesannya berubah.
 *
 * Di dialog panjang (jadwal operasi, persetujuan, laporan insiden) tombol aksi ada di bawah,
 * sedangkan galat dari validasi/server sering dirender di puncak isi dialog — pengguna menekan
 * "Simpan" dan seolah tidak terjadi apa-apa. Komponen ini memastikan pesan selalu terlihat.
 *
 *   {error && <FormError>{error}</FormError>}
 */
import type { ReactNode } from "react";
import { Alert } from "./feedback";

export function FormError({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div key={typeof children === "string" ? children : undefined} ref={(el) => el?.scrollIntoView({ block: "nearest", behavior: "smooth" })} className={className}>
      <Alert tone="danger">{children}</Alert>
    </div>
  );
}
