// Tipe build browser ExcelJS = tipe paket utama (API identik).
declare module "exceljs/dist/exceljs.min.js" {
  const ExcelJS: typeof import("exceljs");
  export default ExcelJS;
}
