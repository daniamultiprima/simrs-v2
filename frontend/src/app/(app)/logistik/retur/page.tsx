import { redirect } from "next/navigation";

/** Retur pemasok dikelola di halaman Penerimaan (tab Retur). */
export default function Page() {
  redirect("/logistik/penerimaan?tab=retur");
}
