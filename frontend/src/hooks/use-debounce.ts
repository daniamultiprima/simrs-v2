"use client";

import { useEffect, useState } from "react";

/**
 * Tunda perubahan nilai sampai pengguna berhenti mengetik.
 *   const q = useDebounce(search, 300)  → q baru berubah 300 ms setelah ketikan terakhir
 */
export function useDebounce<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
