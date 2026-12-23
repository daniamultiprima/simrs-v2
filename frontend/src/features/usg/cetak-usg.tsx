"use client";

/**
 * CETAK "LAPORAN HASIL USG" — /cetak/usg/<id> (registri dokumen backend config/dokumen/34-usg.js).
 * Identitas, data pemeriksaan, hasil terstruktur per jenis (obstetri: biometri + UK/HPL/TBJ/persentil per janin),
 * temuan otomatis, uraian, kesimpulan & saran, gambar terpilih, tanda tangan dokter (FINAL; draf bertanda air).
 * Data: GET /usg/:id (akses kunjungan & log akses RM di backend).
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { Bagian, Watermark } from "@/components/print/format-dokumen";
import {
  LABEL_JENIS, labelDari, teksCentil, teksUk, useUsgDefinisi, useUsgDetail,
  type DetailAbdomen, type DetailGinekologi, type DetailObstetri, type UsgDefinisi, type UsgDetail,
} from "./api";

const th = "border border-black/60 px-1.5 py-0.5 text-left font-semibold";
const td = "border border-black/60 px-1.5 py-0.5 align-top";
const koma = (v: number | null | undefined, sat = "") => (v === null || v === undefined ? "-" : `${String(v).replace(".", ",")}${sat ? ` ${sat}` : ""}`);

export function CetakUsg({ id }: { id: number }) {
  const q = useUsgDetail(id);
  const def = useUsgDefinisi();
  const { data: settings } = useAllSettings();
  const u = q.data;
  return (
    <PrintDocument
      title="LAPORAN HASIL PEMERIKSAAN ULTRASONOGRAFI (USG)"
      subtitle={u ? `${LABEL_JENIS[u.jenis]}${u.jenis === "OBSTETRI" && u.trimester ? ` — trimester ${u.trimester}` : ""}${u.layanan_nama ? ` · ${u.layanan_nama}` : ""}` : undefined}
      nomor={u ? `USG-${u.id}${u.no_order ? ` / ${u.no_order}` : ""}` : undefined}
      loading={q.isLoading || def.isLoading}
      error={q.error ? errorMessage(q.error) : null}
    >
      {u && def.data && (
        <div className="relative space-y-3 text-[9.5pt]">
          {u.status !== "FINAL" && <Watermark teks="DRAF" />}
          <PatientBox
            rows={[
              ["Nama pasien", u.pasien?.nama],
              ["No. RM", u.pasien?.no_rm],
              ["Tgl lahir / umur", u.pasien?.tanggal_lahir ? `${tanggal(u.pasien.tanggal_lahir)} (${umur(u.pasien.tanggal_lahir)})` : "-"],
              ["Jenis kelamin", jenisKelamin(u.pasien?.jenis_kelamin)],
              ["No. registrasi", u.no_registrasi],
              ["Waktu periksa", tanggalJam(u.waktu)],
              ["Cara / alat", [labelDari(def.data.cara, u.cara), u.alat].filter((x) => x && x !== "-").join(" · ") || "-"],
              ["Indikasi", u.indikasi ?? "-"],
              ...(u.jenis === "OBSTETRI" && u.kehamilan
                ? ([
                    ["G / P / A", `G${u.kehamilan.gravida ?? "-"} P${u.kehamilan.partus ?? "-"} A${u.kehamilan.abortus ?? "-"}`],
                    ["HPHT / HPL", `${tanggal(u.kehamilan.hpht)} / ${tanggal(u.kehamilan.hpl)}${u.kehamilan.hpl_dasar === "USG" ? " (USG)" : ""}`],
                  ] as [string, string][])
                : []),
              ["Pemeriksa", u.pemeriksa_nama ?? "-"],
            ]}
          />

          {u.jenis === "OBSTETRI" && <CetakObstetri u={u} def={def.data} />}
          {u.jenis === "GINEKOLOGI" && <CetakGinekologi u={u} def={def.data} />}
          {u.jenis === "ABDOMEN" && <CetakAbdomen u={u} def={def.data} />}

          {u.temuan && (
            <section className="avoid-break">
              <h3 className="font-bold">{u.jenis === "LAINNYA" ? "Hasil pemeriksaan" : "Uraian"}</h3>
              <p className="whitespace-pre-wrap">{u.temuan}</p>
            </section>
          )}

          {u.hitung.flags.length > 0 && (
            <Bagian kode="temuan">
              <section className="avoid-break">
                <h3 className="font-bold">Temuan yang perlu perhatian</h3>
                <ul className="list-disc pl-5">{u.hitung.flags.map((f, i) => <li key={`${f.kode}-${i}`} className={f.tingkat === "danger" ? "font-semibold" : ""}>{f.pesan}</li>)}</ul>
              </section>
            </Bagian>
          )}

          <section className="avoid-break rounded border border-black/50 p-2">
            <p><b>Kesimpulan:</b> <span className="whitespace-pre-wrap">{u.kesimpulan || "-"}</span></p>
            {u.saran && <p className="mt-1"><b>Saran:</b> <span className="whitespace-pre-wrap">{u.saran}</span></p>}
          </section>

          {u.gambar_cetak.length > 0 && (
            <Bagian kode="gambar">
              <section>
                <h3 className="font-bold">Gambar USG</h3>
                <div className="grid grid-cols-3 gap-2">
                  {u.gambar_cetak
                    .map((gid) => u.lampiran.find((l) => l.id === gid))
                    .filter((l): l is NonNullable<typeof l> => Boolean(l))
                    .map((l, i) => (
                      <figure key={l.id} className="avoid-break">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={l.url} alt={l.nama_asli} className="aspect-[4/3] w-full border border-black/40 object-contain" />
                        <figcaption className="text-center text-[8pt]">Gambar {i + 1}{l.keterangan && l.keterangan !== "Gambar USG" ? ` — ${l.keterangan}` : ""}</figcaption>
                      </figure>
                    ))}
                </div>
              </section>
            </Bagian>
          )}

          <Bagian kode="referensi">
            <section className="text-[7.5pt] text-black/70">
              <p className="font-semibold">Rumus & referensi</p>
              <ul className="list-disc pl-4">{def.data.referensi.map((r) => <li key={r}>{r}</li>)}</ul>
            </section>
          </Bagian>

          <Signature
            role="Dokter Pemeriksa USG"
            name={u.status === "FINAL" ? u.dokter_nama : null}
            sip={u.status === "FINAL" ? u.dokter_sip : null}
            date={u.final_at ?? u.waktu}
            city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota}
          />
          {u.status !== "FINAL" && <p className="text-center text-[8pt] italic">Draf — belum ditandatangani dokter, bukan laporan resmi.</p>}
        </div>
      )}
    </PrintDocument>
  );
}

function CetakObstetri({ u, def }: { u: UsgDetail; def: UsgDefinisi }) {
  const d = u.detail as DetailObstetri;
  const h = u.hitung;
  const kembar = (d.janin?.length ?? 0) > 1;
  return (
    <>
      <section className="avoid-break">
        <h3 className="font-bold">Ringkasan</h3>
        <p>
          Kehamilan {kembar ? `kembar ${d.janin.length}${d.korionisitas ? ` (${labelDari(def.korionisitas, d.korionisitas)})` : ""}` : "tunggal"}, {labelDari(def.lokasi, d.lokasi ?? "INTRAUTERIN").toLowerCase()}.
          {" "}UK acuan {teksUk(h.uk_acuan_hari)}{h.sumber_acuan ? ` (${h.sumber_acuan})` : ""} · UK USG <b>{teksUk(h.uk_usg_hari)}</b>{h.sumber_uk_usg ? ` (${h.sumber_uk_usg})` : ""} · HPL USG <b>{tanggal(h.hpl_usg)}</b>
          {h.koreksi ? `. ${h.koreksi.alasan}` : ""}.
        </p>
      </section>
      {(d.janin ?? []).map((j, i) => {
        const hj = h.janin?.[i];
        const baris: [string, string, string, string][] = [];
        if (j.msd_mm != null) baris.push(["Kantong gestasi (MSD)", koma(j.msd_mm, "mm"), "-", "-"]);
        if (j.crl_mm != null) baris.push(["CRL", koma(j.crl_mm, "mm"), teksUk(hj?.uk_crl_hari), "-"]);
        if (j.nt_mm != null) baris.push(["NT", koma(j.nt_mm, "mm"), "-", "-"]);
        for (const [k, label] of [["bpd", "BPD"], ["hc", "HC"], ["ac", "AC"], ["fl", "FL"]] as const) {
          const v = j[`${k}_mm`];
          if (v != null) baris.push([label, koma(v, "mm"), teksUk(hj?.uk_biometri[k]), teksCentil(hj?.centil[k])]);
        }
        if (hj?.tbj) baris.push(["Taksiran berat janin", `${hj.tbj.gram.toLocaleString("id-ID")} g`, hj.tbj.metode, teksCentil(hj.centil.tbj)]);
        const kelainan = Object.entries(j.anatomi ?? {}).filter(([, v]) => v === "KELAINAN").map(([k]) => labelDari(def.anatomi, k));
        const normal = Object.entries(j.anatomi ?? {}).filter(([, v]) => v === "NORMAL").map(([k]) => labelDari(def.anatomi, k));
        const tdkTampak = Object.entries(j.anatomi ?? {}).filter(([, v]) => v === "TIDAK_TERVISUALISASI").map(([k]) => labelDari(def.anatomi, k));
        return (
          <Bagian key={i} kode="biometri">
            <section className="avoid-break">
              <h3 className="font-bold">{kembar ? `Janin ${hj?.label ?? j.label ?? i + 1}` : "Janin"}</h3>
              <p>
                {[
                  j.aktivitas_jantung === "TIDAK_ADA" ? "Aktivitas jantung tidak tampak" : j.djj != null ? `DJJ ${j.djj}/menit` : j.aktivitas_jantung === "ADA" ? "Aktivitas jantung (+)" : null,
                  j.gerak ? `gerak ${j.gerak === "ADA" ? "aktif" : j.gerak === "BERKURANG" ? "berkurang" : "tidak ada"}` : null,
                  j.presentasi ? `presentasi ${labelDari(def.presentasi, j.presentasi).toLowerCase()}` : null,
                  j.yolk_sac != null ? `yolk sac ${j.yolk_sac ? "(+)" : "(−)"}` : null,
                  j.jenis_kelamin === "L" ? "jenis kelamin laki-laki" : j.jenis_kelamin === "P" ? "jenis kelamin perempuan" : null,
                  kembar && j.sdp_cm != null ? `SDP ${koma(j.sdp_cm, "cm")}` : null,
                ].filter(Boolean).join(", ") || "-"}
              </p>
              {baris.length > 0 && (
                <table className="mt-1 w-full border-collapse text-[9pt]">
                  <thead><tr>{["Parameter", "Nilai", "UK / metode", "Persentil (IG-21st / Hadlock 1991)"].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
                  <tbody>{baris.map((b) => <tr key={b[0]}>{b.map((c, k) => <td key={k} className={td}>{c}</td>)}</tr>)}</tbody>
                </table>
              )}
              {(normal.length > 0 || kelainan.length > 0 || tdkTampak.length > 0) && (
                <p className="mt-1">
                  Survei anatomi: {kelainan.length ? <b>kelainan pada {kelainan.join(", ")}</b> : "tidak tampak kelainan"}{normal.length ? `; normal: ${normal.join(", ")}` : ""}{tdkTampak.length ? `; tidak tervisualisasi: ${tdkTampak.join(", ")}` : ""}{j.anomali_catatan ? `. ${j.anomali_catatan}` : ""}.
                </p>
              )}
              {(j.ua_pi != null || j.ua_edf || j.mca_pi != null) && (
                <p>Doppler: {[j.ua_pi != null ? `PI a. umbilikalis ${koma(j.ua_pi)}` : null, j.ua_edf ? `EDF ${labelDari(def.ua_edf, j.ua_edf).toLowerCase()}` : null, j.mca_pi != null ? `PI MCA ${koma(j.mca_pi)}` : null].filter(Boolean).join(", ")}</p>
              )}
            </section>
          </Bagian>
        );
      })}
      {(d.plasenta?.lokasi || d.cairan?.kualitatif || h.afi_cm != null || d.cairan?.sdp_cm != null || d.serviks?.panjang_mm != null || d.plasenta?.menutupi_ostium || d.plasenta?.jarak_ostium_mm != null) && (
        <section className="avoid-break">
          <h3 className="font-bold">Plasenta, ketuban & serviks</h3>
          <p>
            {[
              d.plasenta?.lokasi || d.plasenta?.grade != null ? `Plasenta ${labelDari(def.plasenta, d.plasenta?.lokasi).toLowerCase()}${d.plasenta?.grade != null ? ` grade ${["0", "I", "II", "III"][d.plasenta.grade]}` : ""}` : null,
              d.plasenta?.menutupi_ostium ? "menutupi OUI" : d.plasenta?.jarak_ostium_mm != null ? `tepi bawah ${d.plasenta.jarak_ostium_mm} mm dari OUI` : null,
              d.plasenta?.kelainan || null,
              d.cairan?.kualitatif || h.afi_cm != null || d.cairan?.sdp_cm != null ? `ketuban ${d.cairan?.kualitatif ? labelDari(def.cairan_kualitatif, d.cairan.kualitatif).toLowerCase() : ""}${h.afi_cm != null ? ` (AFI ${koma(h.afi_cm, "cm")})` : d.cairan?.sdp_cm != null ? ` (SDP ${koma(d.cairan.sdp_cm, "cm")})` : ""}` : null,
              d.serviks?.panjang_mm != null ? `panjang serviks ${koma(d.serviks.panjang_mm, "mm")}` : null,
              h.diskordansi_persen != null ? `diskordansi TBJ ${koma(h.diskordansi_persen)}%` : null,
            ].filter(Boolean).join("; ")}
          </p>
        </section>
      )}
    </>
  );
}

function CetakGinekologi({ u, def }: { u: UsgDetail; def: UsgDefinisi }) {
  const d = u.detail as DetailGinekologi;
  const ut = d.uterus ?? {};
  const h = u.hitung;
  const ov = (s: "kanan" | "kiri") => d[`ovarium_${s}`] ?? {};
  return (
    <section className="avoid-break">
      <h3 className="font-bold">Hasil{d.menopause ? " (pascamenopause" + (d.perdarahan_pascamenopause ? ", dengan perdarahan)" : ")") : ""}</h3>
      <table className="w-full border-collapse text-[9pt]">
        <tbody>
          <tr>
            <td className={`${td} w-32 font-semibold`}>Uterus</td>
            <td className={td}>
              {[
                ut.posisi ? labelDari(def.posisi_uterus, ut.posisi) : null,
                ut.panjang_mm != null ? `${koma(ut.panjang_mm)} × ${koma(ut.lebar_mm)} × ${koma(ut.ap_mm)} mm${h.volume_uterus_ml != null ? ` (volume ${koma(h.volume_uterus_ml, "mL")})` : ""}` : null,
                ut.miometrium ? `miometrium ${labelDari(def.miometrium, ut.miometrium).toLowerCase()}` : null,
                ut.mioma?.length ? `mioma: ${ut.mioma.map((m) => `${m.lokasi ?? ""} ${m.ukuran_mm != null ? `${koma(m.ukuran_mm)} mm` : ""}`.trim()).join("; ")}` : null,
                ut.iud && ut.iud !== "TIDAK_ADA" ? `AKDR ${labelDari(def.iud, ut.iud).toLowerCase()}` : null,
                ut.catatan || null,
              ].filter(Boolean).join(", ") || "-"}
            </td>
          </tr>
          <tr>
            <td className={`${td} font-semibold`}>Endometrium</td>
            <td className={td}>{ut.endometrium_mm != null ? `${koma(ut.endometrium_mm, "mm")}${ut.endometrium_pola ? `, ${labelDari(def.pola_endometrium, ut.endometrium_pola).toLowerCase()}` : ""}` : "-"}</td>
          </tr>
          {(["kanan", "kiri"] as const).map((s) => {
            const o = ov(s);
            return (
              <tr key={s}>
                <td className={`${td} font-semibold`}>Ovarium {s}</td>
                <td className={td}>
                  {o.tervisualisasi === false
                    ? "Tidak tervisualisasi"
                    : [
                        o.panjang_mm != null ? `${koma(o.panjang_mm)} × ${koma(o.lebar_mm)} × ${koma(o.ap_mm)} mm${h.volume_ovarium_ml?.[s] != null ? ` (volume ${koma(h.volume_ovarium_ml[s], "mL")})` : ""}` : null,
                        o.folikel != null ? `${o.folikel} folikel antral` : null,
                        o.lesi && o.lesi !== "TIDAK_ADA" ? `${labelDari(def.lesi_ovarium, o.lesi).toLowerCase()}${o.lesi_ukuran_mm != null ? ` ${koma(o.lesi_ukuran_mm, "mm")}` : ""}${o.orads != null ? ` — ${labelDari(def.orads, String(o.orads))}` : ""}` : "tidak tampak massa",
                        o.catatan || null,
                      ].filter(Boolean).join(", ")}
                </td>
              </tr>
            );
          })}
          <tr>
            <td className={`${td} font-semibold`}>Cairan bebas</td>
            <td className={td}>{labelDari(def.cairan_bebas, d.cairan_bebas)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function CetakAbdomen({ u, def }: { u: UsgDetail; def: UsgDefinisi }) {
  const d = u.detail as DetailAbdomen;
  const h = u.hitung;
  const isi = def.organ.filter((o) => d.organ?.[o.value]?.status);
  if (!isi.length) return null;
  return (
    <section className="avoid-break">
      <h3 className="font-bold">Hasil per organ</h3>
      <table className="w-full border-collapse text-[9pt]">
        <thead><tr>{["Organ", "Status", "Ukuran / temuan"].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
        <tbody>
          {isi.map((o) => {
            const x = d.organ[o.value];
            return (
              <tr key={o.value}>
                <td className={`${td} font-semibold`}>{o.label}</td>
                <td className={td}>{labelDari(def.status_organ, x.status)}</td>
                <td className={td}>
                  {[
                    x.ukuran_mm != null ? koma(x.ukuran_mm, "mm") : null,
                    x.dinding_mm != null ? `dinding ${koma(x.dinding_mm, "mm")}` : null,
                    o.value === "PROSTAT" && h.volume_prostat_ml != null ? `volume ${koma(h.volume_prostat_ml, "mL")}` : null,
                    x.residu_ml != null ? `residu ${x.residu_ml} mL` : null,
                    x.hidronefrosis && x.hidronefrosis !== "TIDAK" ? `hidronefrosis ${labelDari(def.hidronefrosis, x.hidronefrosis).toLowerCase()}` : null,
                    x.batu ? "batu (+)" : null,
                    x.catatan || null,
                  ].filter(Boolean).join(", ") || "-"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
