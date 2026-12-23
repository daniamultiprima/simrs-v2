"use client";

import { useState } from "react";

/**
 * true sejak `aktif` pertama kali bernilai true (lalu tetap true).
 *
 * Dipakai untuk komponen berat yang dimuat LAZY (mis. drawer detail): modulnya baru
 * diunduh saat pertama dibuka, lalu tetap terpasang sehingga perilakunya sama persis
 * dengan sebelumnya (state & mutasi yang sedang berjalan tidak hilang saat ditutup).
 */
export function usePernah(aktif: boolean) {
  const [pernah, setPernah] = useState(aktif);
  // Pola "menyimpan informasi dari render sebelumnya" (dokumentasi React) — bukan efek.
  if (aktif && !pernah) setPernah(true);
  return pernah || aktif;
}
