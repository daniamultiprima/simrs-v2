"use client";

/**
 * Simpan state filter/paginasi di URL (?q=budi&page=2&unit=3).
 * Keuntungan: tombol Back browser tetap mengingat pencarian, dan link bisa
 * dibagikan ke rekan kerja dengan filter yang sama.
 *
 *   const [state, setState] = useUrlState({ q: "", page: "1", status: "" });
 *   setState({ q: "budi", page: "1" });
 *
 * PENTING: komponen yang memakai hook ini harus dibungkus <Suspense>
 * (aturan Next.js untuk useSearchParams).
 */
import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function useUrlState<T extends Record<string, string>>(defaults: T) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  // Kunci defaults sebagai string agar useMemo stabil walau objek baru tiap render.
  const defaultsKey = JSON.stringify(defaults);
  const state = useMemo(() => {
    const d = JSON.parse(defaultsKey) as T;
    const out = { ...d };
    for (const key of Object.keys(d)) {
      const v = params.get(key);
      if (v !== null) (out as Record<string, string>)[key] = v;
    }
    return out;
  }, [params, defaultsKey]);

  const setState = useCallback(
    (patch: Partial<T>) => {
      const d = JSON.parse(defaultsKey) as T;
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === null || v === "" || v === d[k]) next.delete(k);
        else next.set(k, String(v));
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, router, pathname, defaultsKey],
  );

  return [state, setState] as const;
}
