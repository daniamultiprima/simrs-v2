"use client";

import { useSyncExternalStore } from "react";

/** window.location.origin yang aman untuk SSR (string kosong di server, tanpa setState di effect). */
export function useOrigin() {
  return useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
}
