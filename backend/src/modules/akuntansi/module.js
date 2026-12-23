/**
 * MODUL AKUNTANSI & KEUANGAN (SAK EP) — dipasang otomatis di /api/v1/akuntansi.
 *
 * Struktur file:
 *   coa.js / coa.default.js  bagan akun, pemetaan akun, pengaturan
 *   jurnal.service.js        inti jurnal (seimbang, periode, idempotensi, pembalik)
 *   jurnal.routes.js         jurnal manual + persetujuan, posting ulang
 *   posting.js               jurnal otomatis dari event pelayanan/keuangan
 *   piutang.js hutang.js     buku pembantu
 *   kasbank.js               rekening, kas, rekonsiliasi bank
 *   aset.js                  aset tetap & penyusutan
 *   periode.js               tutup buku bulanan & tahunan
 *   laporan.service.js       perhitungan laporan keuangan
 *   laporan.routes.js        laporan, dasbor, paket tahunan
 *   unit-cost.js             unit cost layanan
 *   pajak.routes.js          pajak & e-Bupot Coretax (BP21, BPPU, BPMP, BPA1) — N2-08
 *   posting-f1.js            jurnal penggantian obat JKN (penggantian_obat.dibayar)
 *   jurnal-berulang.js       templat jurnal berulang + jurnal balik otomatis (pekerja tiap jam)
 *   accurate.js              ekspor/impor jurnal Accurate Online (berkas Excel/CSV) + pemetaan akun
 */
import { Router } from 'express';
import { onEvent } from '../../core/events.js';
import { requireAuth } from '../../middlewares/auth.js';
import { coaRouter, ensureDefaultCoa } from './coa.js';
import { jurnalRouter } from './jurnal.routes.js';
import { piutangRouter } from './piutang.js';
import { piutangHapusRouter } from './piutang-hapus.js';
import { hutangRouter } from './hutang.js';
import { hutangLanjutRouter } from './hutang-lanjut.js';
import { klaimPenerimaanRouter } from './klaim-penerimaan.js';
import { fakturPemasokRouter } from './faktur-pemasok.js';
import { giroRouter } from './giro.js';
import { kasKecilRouter } from './kas-kecil.js';
import { kasRouter } from './kasbank.js';
import { asetRouter, penyusutanOtomatis } from './aset.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { periodeRouter } from './periode.js';
import { laporanRouter } from './laporan.routes.js';
import { unitCostRouter } from './unit-cost.js';
import { pajakRouter } from './pajak.routes.js';
import { accurateRouter } from './accurate.js';
import { jurnalBerulangRouter, pekerjaJurnalOtomatis } from './jurnal-berulang.js';
import { postPenggantianObat } from './posting-f1.js';
import { postGaji, postHppResep,
  postHppRetur, postKlaimStatus, postPembayaran, postPembayaranBatal, postPenerimaanFarmasi, postPenerimaanLogistik, postReturLogistik, postTagihanFinal } from './posting.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { postStokMutasi } from './posting-stok.js';
import { postInvoiceBayar } from './posting-invoice.js';
import { postDepositBatal, postDepositRefund, postDepositTerima } from './posting-deposit.js';

const router = Router();
router.use(requireAuth);
for (const r of [coaRouter, jurnalRouter, piutangHapusRouter, piutangRouter, klaimPenerimaanRouter, fakturPemasokRouter, hutangLanjutRouter, hutangRouter, giroRouter, kasKecilRouter, kasRouter, asetRouter, periodeRouter, laporanRouter, unitCostRouter, pajakRouter, accurateRouter, jurnalBerulangRouter]) router.use(r);

// Lampiran bukti (faktur, nota, foto aset) untuk jurnal, hutang & aset.
registerLampiranEntitas('jurnal', { lihat: ['akuntansi.lihat'], tulis: ['akuntansi.jurnal'], tipe: ['image', 'pdf'] });
registerLampiranEntitas('hutang', { lihat: ['hutang.lihat', 'akuntansi.lihat'], tulis: ['hutang.kelola'], tipe: ['image', 'pdf'] });
registerLampiranEntitas('aset_tetap', { lihat: ['aset.lihat', 'akuntansi.lihat'], tulis: ['aset.kelola'], tipe: ['image', 'pdf'] });

// ---- Jurnal otomatis (setelah transaksi sumber commit) ----------------------
onEvent('tagihan.final', ({ tagihanId }) => postTagihanFinal(tagihanId));
onEvent('pembayaran.dibuat', ({ pembayaranId }) => postPembayaran(pembayaranId));
onEvent('pembayaran.batal', ({ pembayaranId }) => postPembayaranBatal(pembayaranId));
onEvent('resep.diserahkan', ({ resepId }) => postHppResep(resepId));
onEvent('resep.retur', ({ resepId }) => postHppRetur(resepId));
onEvent('stok.penerimaan', ({ penerimaanId }) => postPenerimaanFarmasi(penerimaanId));
onEvent('klaim.status', (payload) => postKlaimStatus(payload));
onEvent('logistik.penerimaan', (payload) => postPenerimaanLogistik(payload));
onEvent('logistik.retur', (payload) => postReturLogistik(payload));
onEvent('gaji.diposting', (payload) => postGaji(payload));
// Pergerakan stok (pemakaian BMHP/unit, pemusnahan, opname, transfer) & pembayaran invoice penjamin.
onEvent('stok.mutasi', (payload) => postStokMutasi(payload));
onEvent('piutang.invoice.bayar', ({ pembayaranId }) => postInvoiceBayar(pembayaranId));
// Deposit / uang muka pasien (billing/deposit.service.js).
onEvent('deposit.terima', ({ depositId }) => postDepositTerima(depositId));
onEvent('deposit.refund', ({ depositId }) => postDepositRefund(depositId));
onEvent('deposit.batal', ({ depositId }) => postDepositBatal(depositId));
// Pengembalian biaya obat JKN yang dibeli di luar karena kosong (farmasi/kekosongan.service.js).
onEvent('penggantian_obat.dibayar', ({ kekosonganId }) => postPenggantianObat(kekosonganId));

// Penyusutan aset otomatis (Pengaturan → Aset). Idempoten per bulan; cek tiap 3 jam.
// Jurnal berulang & balik otomatis (jurnal-berulang.js) — idempoten per tanggal jadwal; cek tiap jam.
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('jurnal-otomatis', 60 * 60_000, () => pekerjaJurnalOtomatis(), { awalMs: 3 * 60_000 });
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('penyusutan-otomatis', 3 * 60 * 60_000, () => penyusutanOtomatis(), { awalMs: 5 * 60_000 });

// Muat bagan akun standar RS bila belum ada (sekali).
ensureDefaultCoa()
  .then((loaded) => loaded && console.log('✅ Bagan akun standar RS dimuat'))
  .catch((err) => console.error('⚠️  COA default gagal dimuat (jalankan npm run db:migrate?):', err.message));

export default { prefix: '/akuntansi', router };
