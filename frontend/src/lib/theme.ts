/**
 * Konstanta & script tema (dipakai server dan client, tanpa "use client").
 */
export type ThemeChoice = "terang" | "gelap" | "sistem";
export const THEME_KEY = "simrs-theme";

/**
 * Script kecil yang dijalankan di <head> SEBELUM halaman tampil, agar class
 * .dark sudah terpasang dan tidak ada "kedipan" putih di mode gelap.
 */
export const themeInitScript = (fallback: ThemeChoice) => `(function(){try{
var c=localStorage.getItem('${THEME_KEY}')||'${fallback}';
var d=c==='gelap'||(c==='sistem'&&window.matchMedia('(prefers-color-scheme: dark)').matches);
document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;
