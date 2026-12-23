#!/bin/sh
# Siapkan demo RSIA: kembalikan data demo ke kondisi awal, mulai ulang simulator BPJS/E-Klaim
# (status SEP/klaim di memori bersih), lalu isi cerita RSIA lewat API.
# Pasang di server demo: /opt/simrs/bin/siapkan-demo-rsia.sh (+ siapkan-demo-rsia.mjs di folder yang sama).
# Jalankan sebagai root: /opt/simrs/bin/siapkan-demo-rsia.sh
set -e
DIR=$(cd "$(dirname "$0")" && pwd)
BASE=${SIMRS_BASE:-http://127.0.0.1:4210/api/v1}

/opt/simrs/bin/reset-demo.sh

echo "Memulai ulang simulator BPJS/E-Klaim..."
systemctl restart simrs-simulator

# Tunggu backend & simulator siap (maks. 120 detik).
i=0
until curl -fsS -o /dev/null "$BASE/satusehat/status" -H 'x-requested-with: simrs' 2>/dev/null || [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/satusehat/status")" = "401" ]; do
  i=$((i + 1)); [ $i -ge 60 ] && { echo "Backend belum siap setelah 120 detik"; exit 1; }; sleep 2
done
i=0
until curl -fsS -o /dev/null http://127.0.0.1:4990/__ringkas 2>/dev/null; do
  i=$((i + 1)); [ $i -ge 30 ] && { echo "Simulator belum siap setelah 60 detik"; exit 1; }; sleep 2
done

node "$DIR/siapkan-demo-rsia.mjs" --base "$BASE"
