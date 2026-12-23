"use client";

/**
 * Jembatan client: definisi resource berisi fungsi (compute) & ikon, jadi
 * diambil di sisi client berdasarkan kunci (bukan dikirim dari server).
 */
import { MASTER_BY_KEY } from "@/config/master-resources";
import { MasterCrudPage } from "@/features/master/master-crud-page";

export function MasterResourceClient({ resourceKey }: { resourceKey: string }) {
  const resource = MASTER_BY_KEY[resourceKey];
  // key → state halaman di-reset saat berpindah antar master.
  return <MasterCrudPage key={resourceKey} resource={resource} />;
}
