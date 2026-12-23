import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Gabungkan className dengan aman.
 *   cn("px-2", isActive && "bg-primary-600", "px-4")  →  "bg-primary-600 px-4"
 * (twMerge membuang class Tailwind yang saling bertabrakan, yang terakhir menang)
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
