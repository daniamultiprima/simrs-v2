/**
 * Aturan password — SAMA dengan backend (auth.routes.js & pengguna.routes.js):
 * minimal 8 karakter, mengandung huruf dan angka. Panjang minimal bisa dinaikkan
 * Super Admin (Konsol Sistem → Keamanan) → lihat usePasswordMin() & checkPasswordMin().
 */
"use client";

import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AllSettings } from "@/lib/types";

/** Panjang minimal password menurut kebijakan keamanan RS (default 8). */
export function usePasswordMin() {
  const { data } = useQuery({ queryKey: ["pengaturan", "all"], queryFn: () => api.get<AllSettings>("/pengaturan"), staleTime: 5 * 60_000 });
  return Math.max(8, data?.keamanan?.password_min ?? 8);
}

/** Pesan error jika password lebih pendek dari kebijakan, selain itu null. */
export function checkPasswordMin(p: string, min: number) {
  return p.length < min ? `Minimal ${min} karakter (kebijakan keamanan RS)` : null;
}

export const passwordSchema = z
  .string()
  .min(8, "Minimal 8 karakter")
  .max(100, "Maksimal 100 karakter")
  .regex(/[A-Za-z]/, "Harus mengandung huruf")
  .regex(/\d/, "Harus mengandung angka");

/** Kekuatan password sederhana (0–4) untuk indikator visual. */
export function passwordStrength(p: string) {
  let s = 0;
  if (p.length >= 8) s++;
  if (p.length >= 12) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++;
  return Math.min(4, s);
}

export const STRENGTH_LABEL = ["Sangat lemah", "Lemah", "Cukup", "Kuat", "Sangat kuat"];

/** Buat password acak yang memenuhi aturan (untuk reset oleh admin). */
export function generatePassword(length = 10) {
  const n = Math.max(10, length);
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const buf = new Uint32Array(n);
  crypto.getRandomValues(buf);
  let p = Array.from(buf, (x) => chars[x % chars.length]).join("");
  // Pastikan ada huruf & angka.
  p = `${p.slice(0, n - 2)}${"23456789"[buf[n - 2] % 8]}${"abcdefghjk"[buf[n - 1] % 10]}`;
  return p;
}
