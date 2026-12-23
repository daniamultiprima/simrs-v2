/**
 * Pemuat ExcelJS untuk browser.
 *
 * Mengimpor build browser (`exceljs/dist/exceljs.min.js`, berbasis JSZip) secara langsung, bukan
 * entri Node (`exceljs/excel.js`). Entri Node menarik `unzipper` (+ graceful-fs, opsi S3) ke bundel
 * SSR Next.js; build browser tidak memerlukannya. Hasilnya: bundel lebih kecil dan dependensi
 * ekstraksi zip berbasis filesystem tidak pernah ikut terkirim ke aplikasi web.
 */
export type ExcelJSType = typeof import("exceljs");

export async function muatExcelJS(): Promise<ExcelJSType> {
  const mod = (await import("exceljs/dist/exceljs.min.js")) as unknown as { default?: ExcelJSType } & ExcelJSType;
  return mod.default ?? mod;
}
