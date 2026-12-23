"use client";

/**
 * DOKUMEN CETAK HASIL PATOLOGI ANATOMI · MIKROBIOLOGI · ENDOSKOPI.
 * Hanya bisa dicetak setelah divalidasi; QR verifikasi keaslian memakai jenis
 * HASIL_LAB (PA, Mikro) / HASIL_RADIOLOGI (Endoskopi) — keduanya merujuk order_penunjang.
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { RichTextView } from "@/components/media/rich-text";
import { LABEL_KULTUR, useOrder, type OrderItem } from "./api";

type JenisLanjut = "PA" | "MIKRO" | "ENDOSKOPI";

const META: Record<JenisLanjut, { judul: string; verif: string; ttd: string }> = {
  PA: { judul: "HASIL PEMERIKSAAN PATOLOGI ANATOMI", verif: "HASIL_LAB", ttd: "Dokter Spesialis Patologi Anatomi" },
  MIKRO: { judul: "HASIL PEMERIKSAAN MIKROBIOLOGI", verif: "HASIL_LAB", ttd: "Dokter Spesialis Mikrobiologi Klinik" },
  ENDOSKOPI: { judul: "LAPORAN PEMERIKSAAN ENDOSKOPI", verif: "HASIL_RADIOLOGI", ttd: "Dokter Pelaksana Endoskopi" },
};

function Blok({ label, children }: { label: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div className="mb-2">
      <p className="font-bold [break-after:avoid]">{label}</p>
      <div>{children}</div>
    </div>
  );
}

function ItemPA({ it }: { it: OrderItem }) {
  const h = it.hasil_pa;
  if (!h) return null;
  return (
    <>
      <table className="mb-2 text-[10pt]">
        <tbody>
          {[
            ["No. sediaan", h.no_sediaan],
            ["Jenis spesimen", h.jenis_spesimen],
            ["Lokasi jaringan", h.lokasi_jaringan],
            ["Fiksasi", h.fiksasi],
          ]
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <tr key={k}>
                <td className="w-36 pr-2 align-top">{k}</td>
                <td>: {v}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <Blok label="Makroskopis">{h.makroskopis && <RichTextView html={h.makroskopis} />}</Blok>
      <Blok label="Mikroskopis">{h.mikroskopis && <RichTextView html={h.mikroskopis} />}</Blok>
      <Blok label="Kesimpulan">{h.kesimpulan && <p className="whitespace-pre-wrap font-bold">{h.kesimpulan}</p>}</Blok>
      {(h.icdo_topografi || h.icdo_morfologi) && (
        <p className="text-[9pt]">
          ICD-O: {[h.icdo_topografi && `topografi ${h.icdo_topografi}`, h.icdo_morfologi && `morfologi ${h.icdo_morfologi}`].filter(Boolean).join(" · ")}
        </p>
      )}
      <Blok label="Catatan">{h.catatan}</Blok>
    </>
  );
}

function ItemMikro({ it }: { it: OrderItem }) {
  const h = it.hasil_mikro;
  if (!h) return null;
  return (
    <>
      <p className="mb-1 text-[10pt]">
        Spesimen: <b>{h.spesimen ?? "-"}</b>
        {h.waktu_tanam && <> · Ditanam: {tanggalJam(h.waktu_tanam)}</>}
        {h.hasil_kultur && <> · Kultur: <b>{LABEL_KULTUR[h.hasil_kultur]}</b></>}
      </p>
      <Blok label="Pewarnaan Gram">{h.pewarnaan_gram && <p className="whitespace-pre-wrap">{h.pewarnaan_gram}</p>}</Blok>
      {h.isolat.map((iso, idx) => (
        <div key={iso.id ?? idx} className="avoid-break mb-3">
          <p>
            <b>Isolat {idx + 1}:</b> <i>{iso.organisme}</i>
            {iso.jumlah_koloni && ` (${iso.jumlah_koloni})`}
            {Boolean(iso.is_esbl) && <b> — ESBL</b>}
            {Boolean(iso.is_mdro) && <b> — MDRO</b>}
          </p>
          {iso.sensitivitas.length > 0 && (
            // Lebar kolom tetap → tabel isolat 1, 2, ... sejajar.
            <table className="w-full table-fixed border-collapse text-[9.5pt]">
              <thead>
                <tr className="border-y border-black">
                  <th className="w-[40%] py-0.5 text-left">Antibiotik</th>
                  <th className="py-0.5 text-left">Golongan</th>
                  <th className="w-20 py-0.5 text-center">MIC</th>
                  <th className="w-20 py-0.5 text-center">Hasil</th>
                </tr>
              </thead>
              <tbody>
                {iso.sensitivitas.map((s) => (
                  <tr key={s.antibiotik_id} className="break-inside-avoid border-b border-black/20">
                    <td className="py-0.5">{s.antibiotik_nama ?? s.antibiotik_kode}</td>
                    <td className="py-0.5">{s.golongan ?? ""}</td>
                    <td className="py-0.5 text-center">{s.mic ?? ""}</td>
                    <td className={`py-0.5 text-center ${s.interpretasi === "R" ? "font-bold" : ""}`}>{s.interpretasi}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      <Blok label="Kesimpulan">{h.kesimpulan && <p className="whitespace-pre-wrap font-bold">{h.kesimpulan}</p>}</Blok>
      <Blok label="Catatan">{h.catatan}</Blok>
      {h.isolat.length > 0 && <p className="text-[8.5pt] italic">S = sensitif, I = intermediet, R = resisten. Interpretasi mengikuti breakpoint standar laboratorium.</p>}
    </>
  );
}

function ItemEndoskopi({ it }: { it: OrderItem }) {
  const h = it.hasil_endoskopi;
  if (!h) return null;
  return (
    <>
      <table className="mb-2 text-[10pt]">
        <tbody>
          {[
            ["Prosedur", h.prosedur],
            ["Indikasi", h.indikasi],
            ["Sedasi", h.sedasi],
          ]
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <tr key={k}>
                <td className="w-36 pr-2 align-top">{k}</td>
                <td>: {v}</td>
              </tr>
            ))}
        </tbody>
      </table>
      {(h.temuan ?? []).length > 0 && (
        <table className="mb-2 w-full border-collapse text-[10pt]">
          <thead>
            <tr className="border-y border-black">
              <th className="w-40 py-0.5 text-left">Lokasi</th>
              <th className="py-0.5 text-left">Temuan</th>
            </tr>
          </thead>
          <tbody>
            {(h.temuan ?? []).map((t, i) => (
              <tr key={i} className="border-b border-black/20 align-top">
                <td className="py-1 pr-2 font-semibold">{t.lokasi}</td>
                <td className="py-1">
                  <RichTextView html={t.temuan} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Blok label="Kesimpulan">{h.kesimpulan && <p className="whitespace-pre-wrap font-bold">{h.kesimpulan}</p>}</Blok>
      <Blok label="Saran">{h.saran && <p className="whitespace-pre-wrap">{h.saran}</p>}</Blok>
      {h.biopsi_order_id && <p className="text-[9pt] italic">Spesimen biopsi dikirim ke Patologi Anatomi.</p>}
    </>
  );
}

export function CetakHasilLanjut({ id, jenis }: { id: number; jenis: JenisLanjut }) {
  const { data: o, isLoading, error } = useOrder(id);
  const { data: settings } = useAllSettings();
  const meta = META[jenis];
  const salahJenis = o && o.jenis !== jenis ? "Dokumen tidak sesuai jenis order" : null;
  const belum = o && o.status !== "SELESAI" ? "Hasil belum divalidasi — dokumen belum bisa dicetak" : null;

  return (
    <PrintDocument
      title={meta.judul}
      nomor={o?.no_order}
      verifikasi={o?.status === "SELESAI" && o.jenis === jenis ? { jenis: meta.verif, refId: id } : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : (salahJenis ?? belum)}
    >
      {o && !salahJenis && !belum && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", o.pasien_nama],
              ["No. RM", o.no_rm],
              ["Jenis kelamin / umur", `${jenisKelamin(o.jenis_kelamin)} / ${umur(o.tanggal_lahir)}`],
              ["Tanggal lahir", tanggal(o.tanggal_lahir)],
              ["Asal / ruang", `${o.unit_asal_nama} (${o.kunjungan_jenis})`],
              ["Dokter pengirim", o.dokter_pengirim_nama],
              ["Penjamin", o.penjamin_nama],
              ["Waktu order", tanggalJam(o.waktu_order)],
              // Endoskopi tidak punya langkah spesimen (waktu_sampel selalu kosong) → tampilkan waktu laporan divalidasi.
              jenis === "ENDOSKOPI" ? ["Waktu laporan", o.waktu_selesai ? tanggalJam(o.waktu_selesai) : "-"] : ["Spesimen diterima", o.waktu_sampel ? tanggalJam(o.waktu_sampel) : "-"],
              ["Diagnosis klinis", o.diagnosa_klinis],
            ]}
          />
          {(o.items ?? [])
            .filter((i) => i.status !== "BATAL")
            .map((it) => (
              // Bagian TIDAK dipaksa satu halaman: laporan PA/mikro/endoskopi panjang → dulu seluruh
              // bagian loncat ke halaman 2 & halaman 1 hanya berisi identitas pasien.
              <section key={it.id} className="mb-4">
                <p className="mb-1 font-bold uppercase [break-after:avoid]">{it.layanan_nama}</p>
                {jenis === "PA" && <ItemPA it={it} />}
                {jenis === "MIKRO" && <ItemMikro it={it} />}
                {jenis === "ENDOSKOPI" && <ItemEndoskopi it={it} />}
              </section>
            ))}
          <Signature role={jenis === "MIKRO" && !o.validator_profesi?.startsWith("DOKTER") ? "Validator Hasil Mikrobiologi" : meta.ttd} name={o.validator_nama} date={o.waktu_selesai} city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota} />
        </>
      )}
    </PrintDocument>
  );
}
