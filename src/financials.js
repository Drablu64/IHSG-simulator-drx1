// Modul Laporan Keuangan Tahunan (Lapkeu) — Deterministik untuk 900 Emiten
// Menyimulasikan rilis laporan keuangan tahunan (Audited / Unaudited / Terlambat / Tidak Rilis)
// beserta metrik: Aset, Utang, Ekuitas, Laba Bersih, Dividen, dan rasio valuasi (PE, PBV, ROE, DER, EPS).
(function () {
window.IHSG = window.IHSG || {};

function hashTicker(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRand(seedObj) {
  seedObj.s = (seedObj.s * 1664525 + 1013904223) >>> 0;
  return seedObj.s / 4294967296;
}

// Bangun data laporan keuangan untuk 1 saham pada tahun buku tertentu
function buildAnnualReport(stock, fiscalYear) {
  const seedObj = { s: hashTicker(`${stock.ticker}_${fiscalYear}`) };
  const r = () => seededRand(seedObj);

  const mcap = Math.max(1_000_000_000, stock.price * stock.sharesOutstanding);

  // Peluang status kepatuhan rilis lapkeu per tier:
  // Blue Chip hampir selalu Audited tepat waktu; Penny/bermasalah sering Terlambat atau Tidak Rilis!
  const roll = r();
  let status;
  if (stock.tier === 'bluechip') {
    status = roll < 0.88 ? 'AUDITED' : 'UNAUDITED';
  } else if (stock.tier === 'midcap') {
    status = roll < 0.68 ? 'AUDITED' : (roll < 0.90 ? 'UNAUDITED' : 'TERLAMBAT');
  } else if (stock.tier === 'smallcap') {
    status = roll < 0.42 ? 'AUDITED' : (roll < 0.72 ? 'UNAUDITED' : (roll < 0.92 ? 'TERLAMBAT' : 'TIDAK RILIS'));
  } else {
    // penny
    status = roll < 0.22 ? 'AUDITED' : (roll < 0.50 ? 'UNAUDITED' : (roll < 0.78 ? 'TERLAMBAT' : 'TIDAK RILIS'));
  }

  // Tanggal rilis di tahun kalender berikutnya (Jan - Jun, atau telat Jul - Nov)
  const releaseYear = fiscalYear + 1;
  let month;
  let day;
  if (status === 'AUDITED') {
    month = 2 + Math.floor(r() * 3); // Feb - Apr
    day = 1 + Math.floor(r() * 27);
  } else if (status === 'UNAUDITED') {
    month = 1 + Math.floor(r() * 3); // Jan - Mar
    day = 1 + Math.floor(r() * 27);
  } else if (status === 'TERLAMBAT') {
    month = 5 + Math.floor(r() * 6); // Mei - Okt
    day = 1 + Math.floor(r() * 27);
  } else {
    month = 12;
    day = 31;
  }
  const releaseDateISO = `${releaseYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  if (status === 'TIDAK RILIS') {
    return {
      fiscalYear,
      status: 'TIDAK RILIS',
      releaseDateISO,
      note: 'Perusahaan tidak menyampaikan laporan keuangan tahunan (dalam pemantauan bursa).',
      assets: null,
      liabilities: null,
      equity: null,
      netIncome: null,
      dividendTotal: null,
      eps: null,
      bvps: null,
      roe: null,
      der: null,
    };
  }

  // Ekuitas & aset relatif terhadap kapitalisasi pasar
  const targetPbv =
    stock.tier === 'bluechip' ? (1.2 + r() * 2.8) :
    stock.tier === 'midcap' ? (0.8 + r() * 2.1) :
    stock.tier === 'smallcap' ? (0.5 + r() * 1.8) :
    (0.3 + r() * 1.6);

  const equity = Math.round(mcap / targetPbv);
  const targetDer =
    stock.sector === 'Perbankan' ? (3.5 + r() * 4.5) :
    stock.sector === 'Keuangan' ? (1.8 + r() * 3.0) :
    stock.tier === 'penny' ? (0.8 + r() * 2.8) :
    (0.25 + r() * 1.35);

  const liabilities = Math.round(equity * targetDer);
  const assets = equity + liabilities;

  // ROE & laba bersih (penny & perusahaan terlambat bisa rugi!)
  const lossChance =
    stock.tier === 'bluechip' ? 0.04 :
    stock.tier === 'midcap' ? 0.14 :
    stock.tier === 'smallcap' ? 0.28 :
    0.45;
  const isLoss = (status === 'TERLAMBAT' && r() < 0.55) || (r() < lossChance);

  let roePct;
  if (isLoss) {
    roePct = -(2 + r() * 18);
  } else if (stock.tier === 'bluechip') {
    roePct = 10 + r() * 16;
  } else if (stock.tier === 'midcap') {
    roePct = 6 + r() * 14;
  } else {
    roePct = 2 + r() * 12;
  }

  const netIncome = Math.round(equity * (roePct / 100));
  const shares = Math.max(1, stock.sharesOutstanding);
  const eps = netIncome / shares;
  const bvps = equity / shares;
  const dividendTotal = (!isLoss && stock.dividendPerShare > 0)
    ? Math.round(stock.dividendPerShare * shares * 4)
    : 0;

  return {
    fiscalYear,
    status,
    releaseDateISO,
    note: status === 'TERLAMBAT'
      ? 'Laporan disampaikan melewati tenggat waktu bursa.'
      : status === 'UNAUDITED'
        ? 'Laporan belum melalui proses audit akuntan publik.'
        : 'Laporan keuangan telah diaudit (Wajar Tanpa Pengecualian).',
    assets,
    liabilities,
    equity,
    netIncome,
    dividendTotal,
    eps,
    bvps,
    roe: roePct,
    der: targetDer,
  };
}

// Hitung rasio real-time berdasarkan harga pasar saat ini
function computeLiveRatios(stock, report) {
  if (!report || report.status === 'TIDAK RILIS') {
    return { pe: null, pbv: null, divYield: null, roe: null, der: null, eps: null };
  }
  const pbv = report.bvps > 0 ? stock.price / report.bvps : null;
  const pe = report.eps > 0 ? stock.price / report.eps : null;
  const annualDivPerShare = stock.dividendPerShare > 0 ? stock.dividendPerShare * 4 : 0;
  const divYield = stock.price > 0 ? (annualDivPerShare / stock.price) * 100 : 0;
  return {
    pe,
    pbv,
    divYield,
    roe: report.roe,
    der: report.der,
    eps: report.eps,
  };
}

// Dapatkan laporan terbaru yang sudah rilis per tanggal bursa saat ini
function getLatestReleasedReport(stock, currentDateISO) {
  const curYear = Number((currentDateISO || '2000-01-03').slice(0, 4));
  // Cek tahun buku sebelumnya (misal saat tahun 2000, lapkeu 1999 rilis di 2000, 1998 sudah rilis di 1999)
  const latest = buildAnnualReport(stock, curYear - 1);
  if (latest.status !== 'TIDAK RILIS' && currentDateISO >= latest.releaseDateISO) {
    return { report: latest, upcoming: null };
  }
  // Jika belum waktunya rilis atau tidak rilis, tampilkan status terbaru + laporan tahun sebelumnya sebagai arsip
  const prev = buildAnnualReport(stock, curYear - 2);
  return { report: prev, upcoming: latest };
}

window.IHSG.Financials = {
  buildAnnualReport,
  computeLiveRatios,
  getLatestReleasedReport,
};
})();
