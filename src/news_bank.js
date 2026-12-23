// Bank 1.000 Template Berita Baru (Makro, Foreign, & 13 Sektor) — Deterministik & Seimbang 50:50
(function () {
window.IHSG = window.IHSG || {};

const MARKET_NEWS_EXTRA = [];
const SECTOR_NEWS_EXTRA = {};

// 1) 200 Template Makro / Pasar Umum (100 bullish + 100 bearish)
const macroBullSubjects = [
  'Surplus neraca dagang', 'Pertumbuhan PDB kuartalan', 'PMI manufaktur nasional', 'Cadangan devisa BI',
  'Indeks keyakinan konsumen', 'Realisasi investasi FDI', 'Penjualan ritel domestik', 'Penerimaan pajak negara',
  'Arus modal portofolio', 'Laju ekspansi kredit', 'Stabilitas nilai tukar Rupiah', 'Yield SBN tenor 10 tahun',
  'Sentimen bursa Wall Street', 'Reli bursa regional Asia', 'Optimisme stimulus fiskal', 'Data ketenagakerjaan nasional',
  'Kinerja ekspor non-migas', 'Inflasi inti domestik', 'Likuiditas perbankan nasional', 'Prospek laba korporasi IHSG',
];
const macroBullVerbs = [
  'melampaui ekspektasi konsensus', 'mencatat perbaikan solid', 'menguat tajam bulan ini',
  'memberikan angin segar bagi pasar', 'mendorong minat beli investor',
];
const macroBearSubjects = [
  'Defisit transaksi berjalan', 'Pelemahan nilai tukar Rupiah', 'Kenaikan inflasi inti', 'Tekanan yield obligasi AS',
  'Ketegangan geopolitik global', 'Aksi jual bursa Wall Street', 'Koreksi bursa regional Asia', 'Perlambatan ekonomi Tiongkok',
  'Kenaikan harga pangan global', 'Pengetatan likuiditas dolar AS', 'Proyeksi suku bunga The Fed', 'Kinerja impor bahan baku',
  'Penurunan indeks keyakinan konsumen', 'Risiko fiskal dan utang global', 'Volatilitas pasar komoditas', 'Tekanan arus keluar modal',
  'Keterlambatan realisasi belanja negara', 'Kekhawatiran resesi negara maju', 'Koreksi mata uang emerging market', 'Penurunan PMI manufaktur',
];
const macroBearVerbs = [
  'memicu kehati-hatian pelaku pasar', 'menekan laju indeks domestik', 'mendorong aksi ambil untung',
  'membayangi sentimen jangka pendek', 'meningkatkan volatilitas IHSG',
];

for (let i = 0; i < macroBullSubjects.length; i++) {
  for (let j = 0; j < macroBullVerbs.length; j++) {
    MARKET_NEWS_EXTRA.push({
      type: 'BERITA',
      title: `${macroBullSubjects[i]} ${macroBullVerbs[j]}`,
      desc: 'Sentimen makro positif menopang pergerakan IHSG secara bertahap.',
      sentiment: 'bullish',
      scope: 'market',
      driftBias: Number((0.00010 + ((i + j) % 5) * 0.00002).toFixed(5)),
      volMult: Number((1.06 + ((i * 3 + j) % 4) * 0.03).toFixed(2)),
      duration: 34 + ((i + j) % 16),
    });
  }
}
for (let i = 0; i < macroBearSubjects.length; i++) {
  for (let j = 0; j < macroBearVerbs.length; j++) {
    MARKET_NEWS_EXTRA.push({
      type: 'BERITA',
      title: `${macroBearSubjects[i]} ${macroBearVerbs[j]}`,
      desc: 'Tekanan makro mendorong investor bersikap lebih defensif.',
      sentiment: 'bearish',
      scope: 'market',
      driftBias: Number((-0.00010 - ((i + j) % 5) * 0.00002).toFixed(5)),
      volMult: Number((1.08 + ((i * 3 + j) % 4) * 0.03).toFixed(2)),
      duration: 34 + ((i + j) % 16),
    });
  }
}

// 2) 150 Template Foreign Flow, Spekulasi & Tier (75 bullish + 75 bearish)
const flowBullSubjects = [
  'Dana asing', 'Investor institusi global', 'Fund manager Eropa', 'Sovereign wealth fund', 'Arus modal ETF',
  'Portofolio dana pensiun asing', 'Inflow pasar reguler', 'Akumulasi asing Sesi I', 'Minat beli asing big caps', 'Rotasi dana global',
  'Sentimen upgrade rating', 'Rumor pelonggaran pajak dividen', 'Spekulasi window dressing', 'Optimisme rebalancing indeks', 'Arus masuk reksa dana',
];
const flowBullContexts = [
  'meningkatkan eksposur saham blue chip', 'mencatat net buy beruntun', 'mengangkat likuiditas emiten unggulan',
  'menopang penguatan saham berkapitalisasi besar', 'mendorong spekulasi positif di lapis dua',
];
const flowBearSubjects = [
  'Dana asing', 'Investor institusi global', 'Fund manager asing', 'Aksi rebalancing ETF', 'Outflow pasar reguler',
  'Profit taking institusi', 'Tekanan jual asing Sesi II', 'Pengurangan bobot emerging market', 'Rotasi dana ke obligasi', 'Sentimen downgrade prospek',
  'Rumor pengetatan aturan bursa', 'Spekulasi koreksi kuartalan', 'Penarikan dana jangka pendek', 'Aksi jual bersih asing', 'Kehati-hatian investor global',
];
const flowBearContexts = [
  'mencatat net sell signifikan', 'mengurangi porsi saham blue chip', 'menekan saham berkapitalisasi besar',
  'meningkatkan tekanan jual jangka pendek', 'memicu aksi jual berantai di lapis dua',
];

for (let i = 0; i < flowBullSubjects.length; i++) {
  for (let j = 0; j < flowBullContexts.length; j++) {
    const isForeign = i < 10;
    MARKET_NEWS_EXTRA.push({
      type: isForeign ? 'FOREIGN' : (i % 2 === 0 ? 'SPEKULASI' : 'RUMOR'),
      title: `${flowBullSubjects[i]} ${flowBullContexts[j]}`,
      desc: isForeign ? 'Arus modal asing (Net Foreign Buy) menopang indeks.' : 'Spekulasi pasar mendukung sentimen beli.',
      sentiment: 'bullish',
      scope: 'tier',
      target: i < 10 ? 'bluechip' : 'midcap',
      driftBias: Number((0.00014 + ((i + j) % 4) * 0.00002).toFixed(5)),
      volMult: Number((1.10 + ((i + j) % 4) * 0.03).toFixed(2)),
      duration: 36 + ((i + j) % 14),
      foreignBias: isForeign ? 0.55 : 0,
    });
  }
}
for (let i = 0; i < flowBearSubjects.length; i++) {
  for (let j = 0; j < flowBearContexts.length; j++) {
    const isForeign = i < 10;
    MARKET_NEWS_EXTRA.push({
      type: isForeign ? 'FOREIGN' : (i % 2 === 0 ? 'SPEKULASI' : 'RUMOR'),
      title: `${flowBearSubjects[i]} ${flowBearContexts[j]}`,
      desc: isForeign ? 'Arus keluar dana asing (Net Foreign Sell) menekan indeks.' : 'Spekulasi negatif menahan laju harga.',
      sentiment: 'bearish',
      scope: 'tier',
      target: i < 10 ? 'bluechip' : 'midcap',
      driftBias: Number((-0.00014 - ((i + j) % 4) * 0.00002).toFixed(5)),
      volMult: Number((1.12 + ((i + j) % 4) * 0.03).toFixed(2)),
      duration: 36 + ((i + j) % 14),
      foreignBias: isForeign ? -0.55 : 0,
    });
  }
}

// 3) 650 Template Sektoral (13 sektor x 50 berita = 25 bullish + 25 bearish per sektor)
const SECTORS = [
  'Perbankan', 'Energi', 'Teknologi', 'Properti', 'Bahan Baku', 'Konsumer',
  'Telekomunikasi', 'Infrastruktur', 'Kesehatan', 'Otomotif', 'Transportasi', 'Keuangan', 'Industri',
];
const sectorBullA = [
  'Pertumbuhan pendapatan', 'Ekspansi kapasitas', 'Efisiensi biaya operasional', 'Lonjakan permintaan domestik', 'Insentif regulasi terbaru',
];
const sectorBullB = [
  'melampaui target kuartalan', 'mendorong optimisme analis', 'mengangkat prospek margin laba', 'menarik minat investor institusi', 'memperkuat katalis sektor',
];
const sectorBearA = [
  'Kenaikan beban operasional', 'Perlambatan permintaan pasar', 'Tekanan margin keuntungan', 'Ketidakpastian regulasi sektor', 'Fluktuasi biaya bahan baku',
];
const sectorBearB = [
  'di bawah ekspektasi pasar', 'memicu revisi target analis', 'mendorong aksi ambil untung', 'meningkatkan kehati-hatian investor', 'membebani kinerja jangka pendek',
];

for (const sec of SECTORS) {
  const list = [];
  for (let i = 0; i < sectorBullA.length; i++) {
    for (let j = 0; j < sectorBullB.length; j++) {
      list.push({
        type: (i + j) % 5 === 0 ? 'RUMOR' : 'BERITA',
        title: `${sectorBullA[i]} sektor ${sec} ${sectorBullB[j]}`,
        sentiment: 'bullish',
        driftBias: Number((0.00018 + ((i + j) % 4) * 0.00003).toFixed(5)),
        volMult: Number((1.10 + ((i + j) % 4) * 0.03).toFixed(2)),
      });
    }
  }
  for (let i = 0; i < sectorBearA.length; i++) {
    for (let j = 0; j < sectorBearB.length; j++) {
      list.push({
        type: (i + j) % 5 === 0 ? 'RUMOR' : 'BERITA',
        title: `${sectorBearA[i]} sektor ${sec} ${sectorBearB[j]}`,
        sentiment: 'bearish',
        driftBias: Number((-0.00018 - ((i + j) % 4) * 0.00003).toFixed(5)),
        volMult: Number((1.10 + ((i + j) % 4) * 0.03).toFixed(2)),
      });
    }
  }
  SECTOR_NEWS_EXTRA[sec] = list;
}

window.IHSG.NEWS_BANK_EXTRA = {
  MARKET_NEWS_EXTRA,
  SECTOR_NEWS_EXTRA,
};
})();
