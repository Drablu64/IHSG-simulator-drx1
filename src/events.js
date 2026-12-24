// Engine Dynamic Impact & Macro Economic State
// Mendukung:
// - Kondisi Makro Ekonomi global/domestik (berubah berkala & pengaruhi arah pasar, Foreign Flow, serta rasio berita)
// - Rasio berita baik:buruk default 51:49 saat kondisi NORMAL (bisa bergeser sesuai Macro State)
// - Berita Harian, Berita Jangka Panjang (multi-hari), Rumor, Spekulasi, Bandar (maks 2/hari), Foreign Flow
(function () {
window.IHSG = window.IHSG || {};

const EVENT_TYPES = ['BERITA', 'RUMOR', 'SPEKULASI', 'BANDAR', 'FOREIGN'];
const MIN_BANDAR_PER_DAY = 1;
const MAX_BANDAR_PER_DAY = 3;
const ARCHIVE_RETENTION_DAYS = 3;

const MACRO_STATES = {
  BOOM: {
    key: 'BOOM',
    label: 'Euforia (Rawan Bubble)',
    shortLabel: 'Euforia',
    color: '#fbbf24',
    bullProb: 0.67, // 67:33
    marketDrift: 0.000018, // ~+0.65%/hari sebelum mean-reversion
    volMult: 1.25,
    indexVolMult: 3.15,
    foreignBias: 0.45,
    minDays: 4,
    maxDays: 9,
    desc: 'Likuiditas melimpah & optimisme tinggi. Rawan aksi ambil untung mendadak jika valuasi terlalu panas.',
  },
  EXPANSION: {
    key: 'EXPANSION',
    label: 'Ekspansi Ekonomi',
    shortLabel: 'Ekspansi',
    color: '#22c55e',
    bullProb: 0.59, // 59:41
    marketDrift: 0.000009, // ~+0.32%/hari
    volMult: 0.98,
    indexVolMult: 3.6,
    foreignBias: 0.28,
    minDays: 8,
    maxDays: 18,
    desc: 'Pertumbuhan ekonomi sehat & arus modal asing cenderung masuk bertahap.',
  },
  NORMAL: {
    key: 'NORMAL',
    label: 'Normal / Netral',
    shortLabel: 'Normal',
    color: '#38bdf8',
    bullProb: 0.51, // Rasio dasar 51:49!
    marketDrift: 0.000001, // Sangat tipis, naik-turun seimbang
    volMult: 1.0,
    indexVolMult: 3.0,
    foreignBias: 0.02,
    minDays: 10,
    maxDays: 22,
    desc: 'Kondisi makro seimbang. Berita positif dan negatif hampir saling meniadakan (51:49).',
  },
  CAUTIOUS: {
    key: 'CAUTIOUS',
    label: 'Waspada / Koreksi',
    shortLabel: 'Waspada',
    color: '#f59e0b',
    bullProb: 0.42, // 42:58
    marketDrift: -0.000011, // ~-0.40%/hari
    volMult: 1.18,
    indexVolMult: 3.3,
    foreignBias: -0.28,
    minDays: 7,
    maxDays: 15,
    desc: 'Ketidakpastian suku bunga & nilai tukar membuat investor lebih defensif.',
  },
  RECESSION: {
    key: 'RECESSION',
    label: 'Perlambatan / Bearish',
    shortLabel: 'Bearish',
    color: '#fb7185',
    bullProb: 0.34, // 34:66
    marketDrift: -0.000022, // ~-0.79%/hari
    volMult: 1.32,
    indexVolMult: 3.6,
    foreignBias: -0.52,
    minDays: 6,
    maxDays: 13,
    desc: 'Tekanan makro & outflow asing mendorong fase koreksi yang lebih terasa.',
  },
  CRISIS: {
    key: 'CRISIS',
    label: 'Tekanan Krisis',
    shortLabel: 'Krisis',
    color: '#ef4444',
    bullProb: 0.25, // 25:75
    marketDrift: -0.000034, // ~-1.22%/hari
    volMult: 1.52,
    indexVolMult: 4.0,
    foreignBias: -0.75,
    minDays: 3,
    maxDays: 7,
    desc: 'Gejolak global memicu volatilitas tinggi & tekanan jual asing masif.',
  },
};

function getMacroState(key) {
  return MACRO_STATES[key] || MACRO_STATES.NORMAL;
}

function getMacroDuration(key) {
  const st = getMacroState(key);
  return st.minDays + Math.floor(Math.random() * (st.maxDays - st.minDays + 1));
}

function weightedPick(entries) {
  const total = entries.reduce((s, e) => s + e.w, 0);
  let r = Math.random() * total;
  for (const e of entries) {
    r -= e.w;
    if (r <= 0) return e.k;
  }
  return entries[0].k;
}

// Transisi antar kondisi makro (Markov sederhana + deteksi bubble/oversold IHSG)
function pickNextMacroState(currentKey, ihsg30dReturnPct = 0) {
  let table;
  if (currentKey === 'BOOM') {
    table = [
      { k: 'CAUTIOUS', w: 42 },
      { k: 'RECESSION', w: 26 },
      { k: 'NORMAL', w: 22 },
      { k: 'EXPANSION', w: 10 },
    ];
  } else if (currentKey === 'EXPANSION') {
    table = [
      { k: 'NORMAL', w: 42 },
      { k: 'CAUTIOUS', w: 30 },
      { k: 'BOOM', w: 18 },
      { k: 'RECESSION', w: 10 },
    ];
  } else if (currentKey === 'NORMAL') {
    table = [
      { k: 'EXPANSION', w: 32 },
      { k: 'CAUTIOUS', w: 32 },
      { k: 'NORMAL', w: 22 },
      { k: 'BOOM', w: 7 },
      { k: 'RECESSION', w: 7 },
    ];
  } else if (currentKey === 'CAUTIOUS') {
    table = [
      { k: 'NORMAL', w: 40 },
      { k: 'RECESSION', w: 28 },
      { k: 'EXPANSION', w: 22 },
      { k: 'CRISIS', w: 10 },
    ];
  } else if (currentKey === 'RECESSION') {
    table = [
      { k: 'CAUTIOUS', w: 42 },
      { k: 'NORMAL', w: 30 },
      { k: 'CRISIS', w: 16 },
      { k: 'EXPANSION', w: 12 },
    ];
  } else {
    // CRISIS -> biasanya mereda ke RECESSION / CAUTIOUS / NORMAL rebound
    table = [
      { k: 'RECESSION', w: 45 },
      { k: 'CAUTIOUS', w: 35 },
      { k: 'NORMAL', w: 20 },
    ];
  }

  // Jika IHSG terlalu panas (bubble > +18% dalam 30 hari), perbesar risiko koreksi
  if (ihsg30dReturnPct > 18) {
    table = table.map((e) => {
      if (e.k === 'CAUTIOUS' || e.k === 'RECESSION') return { k: e.k, w: e.w * 2.1 };
      if (e.k === 'BOOM' || e.k === 'EXPANSION') return { k: e.k, w: e.w * 0.4 };
      return e;
    });
  } else if (ihsg30dReturnPct < -18) {
    // Jika IHSG sudah sangat tertekan (< -18% dalam 30 hari), peluang pemulihan meningkat
    table = table.map((e) => {
      if (e.k === 'NORMAL' || e.k === 'EXPANSION') return { k: e.k, w: e.w * 1.9 };
      if (e.k === 'CRISIS' || e.k === 'RECESSION') return { k: e.k, w: e.w * 0.45 };
      return e;
    });
  }

  return weightedPick(table);
}

// Berita Jangka Panjang (multi-hari: 2-4 hari bursa) — seimbang bullish & bearish
const LONG_TERM_NEWS_TEMPLATES = [
  // Bullish
  { type: 'BERITA', title: 'BI Pangkas Suku Bunga Acuan 25 bps', desc: 'Pelonggaran moneter menjadi katalis positif lintas hari bursa.', sentiment: 'bullish', scope: 'market', driftBias: 0.00007, volMult: 1.08, durationDays: 3 },
  { type: 'FOREIGN', title: 'Rebalancing Indeks Global: Aliran Dana Asing Masuk', desc: 'Penyesuaian bobot indeks mendorong arus masuk bertahap di blue chip.', sentiment: 'bullish', scope: 'tier', target: 'bluechip', driftBias: 0.00009, volMult: 1.08, durationDays: 2, foreignBias: 0.55 },
  { type: 'BERITA', title: 'Paket Stimulus Fiskal & Belanja Infrastruktur', desc: 'Sentimen positif sektor infrastruktur berlanjut beberapa hari.', sentiment: 'bullish', scope: 'sector', target: 'Infrastruktur', driftBias: 0.00012, volMult: 1.12, durationDays: 3 },
  { type: 'BERITA', title: 'Siklus Penguatan Harga Komoditas Energi', desc: 'Ekspektasi kinerja emiten energi meningkat selama beberapa sesi.', sentiment: 'bullish', scope: 'sector', target: 'Energi', driftBias: 0.00013, volMult: 1.14, durationDays: 2 },
  { type: 'BERITA', title: 'Insentif Properti & Relaksasi DP KPR', desc: 'Daya dorong sektor properti berlanjut lintas hari bursa.', sentiment: 'bullish', scope: 'sector', target: 'Properti', driftBias: 0.00012, volMult: 1.12, durationDays: 3 },
  // Bearish
  { type: 'BERITA', title: 'Tren Kenaikan Inflasi & Suku Bunga Global', desc: 'Sentimen kehati-hatian diperkirakan membayangi pasar beberapa hari ke depan.', sentiment: 'bearish', scope: 'market', driftBias: -0.00007, volMult: 1.12, durationDays: 3 },
  { type: 'FOREIGN', title: 'Rebalancing Global: Risiko Capital Outflow', desc: 'Penyesuaian portofolio global memicu tekanan jual bertahap pada big caps.', sentiment: 'bearish', scope: 'tier', target: 'bluechip', driftBias: -0.00009, volMult: 1.12, durationDays: 2, foreignBias: -0.55 },
  { type: 'BERITA', title: 'Tekanan Pelemahan Rupiah & Defisit Transaksi', desc: 'Ketidakpastian kurs membebani sentimen pasar domestik beberapa sesi.', sentiment: 'bearish', scope: 'market', driftBias: -0.00008, volMult: 1.14, durationDays: 3 },
  { type: 'BERITA', title: 'Siklus Koreksi Harga Komoditas Dunia', desc: 'Tekanan jual membayangi emiten energi dan bahan baku beberapa hari.', sentiment: 'bearish', scope: 'sector', target: 'Energi', driftBias: -0.00012, volMult: 1.15, durationDays: 2 },
  { type: 'BERITA', title: 'Perlambatan Daya Beli & Pengetatan Kredit', desc: 'Pelaku pasar mencermati risiko perlambatan sektor properti & konsumer.', sentiment: 'bearish', scope: 'sector', target: 'Properti', driftBias: -0.00011, volMult: 1.12, durationDays: 3 },
];

const MARKET_NEWS_TEMPLATES = [
  // Bullish
  { type: 'BERITA', title: 'Surplus Neraca Perdagangan Lampaui Proyeksi', desc: 'Optimisme makro menopang laju IHSG secara bertahap.', sentiment: 'bullish', scope: 'market', driftBias: 0.00016, volMult: 1.10, duration: 42 },
  { type: 'BERITA', title: 'Pertumbuhan Ekonomi Kuartalan Positif', desc: 'Stabilitas makro menjaga kepercayaan investor domestik.', sentiment: 'bullish', scope: 'market', driftBias: 0.00013, volMult: 1.06, duration: 42 },
  { type: 'BERITA', title: 'Bursa Regional Asia Menguat Kompak', desc: 'Sentimen eksternal positif membantu penguatan indeks lokal.', sentiment: 'bullish', scope: 'market', driftBias: 0.00018, volMult: 1.14, duration: 38 },
  { type: 'FOREIGN', title: 'Net Foreign Buy di Saham Big Caps', desc: 'Investor asing mencatatkan arus masuk pada saham blue chip.', sentiment: 'bullish', scope: 'tier', target: 'bluechip', driftBias: 0.00020, volMult: 1.14, duration: 45, foreignBias: 0.70 },
  { type: 'SPEKULASI', title: 'Rotasi Dana ke Saham Lapis Dua', desc: 'Pelaku pasar melirik emiten mid-cap yang relatif tertinggal.', sentiment: 'bullish', scope: 'tier', target: 'midcap', driftBias: 0.00018, volMult: 1.15, duration: 36 },
  { type: 'RUMOR', title: 'Rumor Insentif Transaksi Pasar Modal', desc: 'Kabar belum terkonfirmasi memicu spekulasi positif terbatas.', sentiment: 'bullish', scope: 'market', driftBias: 0.00014, volMult: 1.18, duration: 34 },
  // Bearish
  { type: 'BERITA', title: 'Inflasi Lebih Tinggi dari Ekspektasi Pasar', desc: 'Pelaku pasar waspada terhadap potensi pengetatan moneter.', sentiment: 'bearish', scope: 'market', driftBias: -0.00016, volMult: 1.14, duration: 42 },
  { type: 'BERITA', title: 'Rupiah Melemah di Pasar Spot', desc: 'Tekanan jual moderat pada saham-saham berkapitalisasi besar.', sentiment: 'bearish', scope: 'market', driftBias: -0.00018, volMult: 1.16, duration: 40 },
  { type: 'BERITA', title: 'Sentimen Bursa Regional Bergerak Melemah', desc: 'Indeks lokal terkoreksi mengikuti pelemahan pasar Asia.', sentiment: 'bearish', scope: 'market', driftBias: -0.00020, volMult: 1.20, duration: 38 },
  { type: 'FOREIGN', title: 'Investor Asing Catatkan Net Sell', desc: 'Dana asing keluar secara selektif dari saham big caps.', sentiment: 'bearish', scope: 'tier', target: 'bluechip', driftBias: -0.00021, volMult: 1.16, duration: 45, foreignBias: -0.70 },
  { type: 'SPEKULASI', title: 'Aksi Ambil Untung di Saham Lapis Dua', desc: 'Profit taking menekan saham mid-cap setelah reli singkat.', sentiment: 'bearish', scope: 'tier', target: 'midcap', driftBias: -0.00018, volMult: 1.16, duration: 36 },
  { type: 'RUMOR', title: 'Rumor Ketegangan Geopolitik Global', desc: 'Isu belum terkonfirmasi mendorong sikap risk-off sementara.', sentiment: 'bearish', scope: 'market', driftBias: -0.00017, volMult: 1.22, duration: 34 },
];

// Setiap sektor punya pasangan bullish & bearish agar rasio 51:49 tetap presisi
const SECTOR_EVENT_TEMPLATES = {
  Perbankan: [
    { type: 'BERITA', title: 'Pertumbuhan Kredit Perbankan Tumbuh Stabil', sentiment: 'bullish', driftBias: 0.00020, volMult: 1.12 },
    { type: 'RUMOR', title: 'Rumor Penyesuaian Rasio Pencadangan Bank', sentiment: 'bearish', driftBias: -0.00020, volMult: 1.15 },
  ],
  Energi: [
    { type: 'BERITA', title: 'Harga Komoditas Energi Dunia Menguat', sentiment: 'bullish', driftBias: 0.00026, volMult: 1.18 },
    { type: 'BERITA', title: 'Koreksi Harga Batu Bara & Minyak Global', sentiment: 'bearish', driftBias: -0.00026, volMult: 1.18 },
  ],
  Teknologi: [
    { type: 'SPEKULASI', title: 'Minat Investor Meningkat di Sektor Digital', sentiment: 'bullish', driftBias: 0.00030, volMult: 1.24 },
    { type: 'RUMOR', title: 'Pasar Cermati Valuasi Emiten Teknologi', sentiment: 'bearish', driftBias: -0.00030, volMult: 1.24 },
  ],
  Properti: [
    { type: 'BERITA', title: 'Insentif PPN Properti Diperpanjang', sentiment: 'bullish', driftBias: 0.00024, volMult: 1.15 },
    { type: 'BERITA', title: 'Penjualan Properti Melambat Kuartal Ini', sentiment: 'bearish', driftBias: -0.00024, volMult: 1.15 },
  ],
  'Bahan Baku': [
    { type: 'BERITA', title: 'Permintaan Nikel & Logam Industri Menguat', sentiment: 'bullish', driftBias: 0.00026, volMult: 1.18 },
    { type: 'BERITA', title: 'Harga Logam Global Tertekan Oversupply', sentiment: 'bearish', driftBias: -0.00026, volMult: 1.18 },
  ],
  Konsumer: [
    { type: 'BERITA', title: 'Daya Beli Masyarakat Menguat Jelang Musim Belanja', sentiment: 'bullish', driftBias: 0.00018, volMult: 1.10 },
    { type: 'BERITA', title: 'Kenaikan Biaya Bahan Baku Tekan Margin', sentiment: 'bearish', driftBias: -0.00018, volMult: 1.10 },
  ],
  Telekomunikasi: [
    { type: 'BERITA', title: 'Trafik Data Nasional Naik Konsisten', sentiment: 'bullish', driftBias: 0.00018, volMult: 1.12 },
    { type: 'RUMOR', title: 'Rumor Persaingan Tarif Operator Seluler', sentiment: 'bearish', driftBias: -0.00018, volMult: 1.14 },
  ],
  Infrastruktur: [
    { type: 'BERITA', title: 'Percepatan Tender Proyek Infrastruktur', sentiment: 'bullish', driftBias: 0.00022, volMult: 1.15 },
    { type: 'RUMOR', title: 'Isu Penjadwalan Ulang Proyek Karya', sentiment: 'bearish', driftBias: -0.00022, volMult: 1.16 },
  ],
  Kesehatan: [
    { type: 'BERITA', title: 'Ekspansi Layanan Rumah Sakit & Farmasi', sentiment: 'bullish', driftBias: 0.00018, volMult: 1.10 },
    { type: 'BERITA', title: 'Biaya Impor Bahan Baku Obat Naik', sentiment: 'bearish', driftBias: -0.00018, volMult: 1.10 },
  ],
  Otomotif: [
    { type: 'BERITA', title: 'Penjualan Kendaraan Bermotor Tumbuh Positif', sentiment: 'bullish', driftBias: 0.00020, volMult: 1.12 },
    { type: 'BERITA', title: 'Permintaan Otomotif Melambat Bulan Ini', sentiment: 'bearish', driftBias: -0.00020, volMult: 1.12 },
  ],
  Transportasi: [
    { type: 'BERITA', title: 'Tarif Kargo & Logistik Alami Penyesuaian Naik', sentiment: 'bullish', driftBias: 0.00022, volMult: 1.15 },
    { type: 'BERITA', title: 'Kenaikan Biaya BBM Tekan Margin Transportasi', sentiment: 'bearish', driftBias: -0.00022, volMult: 1.15 },
  ],
  Keuangan: [
    { type: 'RUMOR', title: 'Rumor Konsolidasi Bank Kecil & Menengah', sentiment: 'bullish', driftBias: 0.00026, volMult: 1.22 },
    { type: 'BERITA', title: 'Kenaikan Risiko Kredit Bermasalah (NPL)', sentiment: 'bearish', driftBias: -0.00026, volMult: 1.22 },
  ],
  Industri: [
    { type: 'BERITA', title: 'Pesanan Alat Berat & Manufaktur Menguat', sentiment: 'bullish', driftBias: 0.00020, volMult: 1.14 },
    { type: 'BERITA', title: 'Aktivitas Manufaktur Alami Kontraksi Tipis', sentiment: 'bearish', driftBias: -0.00020, volMult: 1.14 },
  ],
};

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function pickBySentiment(arr, wantBullish) {
  const target = wantBullish ? 'bullish' : 'bearish';
  const filtered = arr.filter((x) => x.sentiment === target);
  return pick(filtered.length ? filtered : arr);
}

function generateRandomEvent(engine, tickClock) {
  const { CONFIG } = window.IHSG;
  const macro = getMacroState(engine.macroState);
  const wantBullish = Math.random() < macro.bullProb; // Default 51:49 saat NORMAL!
  const roll = Math.random();
  const id = `evt_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const canSpawnBandar = (engine.bandarEventsToday || 0) < MAX_BANDAR_PER_DAY;
  const needBandarToday = (engine.bandarEventsToday || 0) < MIN_BANDAR_PER_DAY && (engine.tick || 0) >= 160;

  // ~14% peluang Berita Jangka Panjang (multi-hari)
  const activeLongTermCount = (engine.activeEvents || []).filter((e) => e.isLongTerm).length;
  if (activeLongTermCount < 2 && roll < 0.14) {
    const tpl = pickBySentiment(LONG_TERM_NEWS_TEMPLATES, wantBullish);
    const totalTicks = tpl.durationDays * CONFIG.TICKS_PER_DAY;
    return {
      id,
      type: tpl.type,
      title: tpl.title,
      desc: tpl.desc,
      sentiment: tpl.sentiment,
      scope: tpl.scope,
      target: tpl.target || 'IHSG',
      driftBias: tpl.driftBias,
      volMult: tpl.volMult,
      foreignBias: tpl.foreignBias || 0,
      isLongTerm: true,
      durationDays: tpl.durationDays,
      remainingTicks: totalTicks,
      duration: totalTicks,
      dayCreated: engine.day,
      dateISO: engine.currentDate,
      clock: tickClock,
      archivedOnDay: null,
    };
  }

  // Minimal 1 dan maksimal 3 berita BANDAR per hari bursa
  if (canSpawnBandar && (needBandarToday || (roll >= 0.14 && roll < 0.28))) {
    engine.bandarEventsToday = (engine.bandarEventsToday || 0) + 1;
    const candidates = engine.stockOrder.filter((t) => {
      const tier = engine.stocks[t].tier;
      return tier === 'penny' || tier === 'smallcap';
    });
    const ticker = pick(candidates.length ? candidates : engine.stockOrder);
    const s = engine.stocks[ticker];
    const dur = 22 + Math.floor(Math.random() * 16);

    if (wantBullish) {
      const isMarkup = Math.random() < 0.6;
      return {
        id,
        type: 'BANDAR',
        title: isMarkup ? `Aktivitas Bandar (Markup) di ${ticker}` : `Deteksi Akumulasi Diam-Diam di ${ticker}`,
        desc: isMarkup
          ? `Akumulasi bertahap mengangkat ${s.name} dengan volatilitas moderat.`
          : `Pola beli konsisten terlihat pada ${ticker}.`,
        sentiment: 'bullish',
        scope: 'stock',
        target: ticker,
        driftBias: isMarkup ? 0.00075 : 0.00045,
        volMult: isMarkup ? 1.35 : 1.20,
        foreignBias: 0,
        isLongTerm: false,
        remainingTicks: dur,
        duration: dur,
        dayCreated: engine.day,
        dateISO: engine.currentDate,
        clock: tickClock,
        archivedOnDay: null,
      };
    }

    return {
      id,
      type: 'BANDAR',
      title: `Aksi Distribusi Bandar di ${ticker}`,
      desc: `Tekanan jual bertahap oleh pelaku besar menahan laju ${ticker}.`,
      sentiment: 'bearish',
      scope: 'stock',
      target: ticker,
      driftBias: -0.00075,
      volMult: 1.35,
      foreignBias: 0,
      isLongTerm: false,
      remainingTicks: dur,
      duration: dur,
      dayCreated: engine.day,
      dateISO: engine.currentDate,
      clock: tickClock,
      archivedOnDay: null,
    };
  }

  // Dominasi BERITA Makro / Pasar / Foreign
  if (roll < 0.56) {
    const tpl = pickBySentiment(MARKET_NEWS_TEMPLATES, wantBullish);
    return {
      id,
      type: tpl.type,
      title: tpl.title,
      desc: tpl.desc,
      sentiment: tpl.sentiment,
      scope: tpl.scope,
      target: tpl.target || 'IHSG',
      driftBias: tpl.driftBias,
      volMult: tpl.volMult,
      foreignBias: tpl.foreignBias || 0,
      isLongTerm: false,
      remainingTicks: tpl.duration,
      duration: tpl.duration,
      dayCreated: engine.day,
      dateISO: engine.currentDate,
      clock: tickClock,
      archivedOnDay: null,
    };
  }

  // BERITA Sektoral
  if (roll < 0.82) {
    const sectors = Object.keys(SECTOR_EVENT_TEMPLATES);
    const sector = pick(sectors);
    const tpl = pickBySentiment(SECTOR_EVENT_TEMPLATES[sector], wantBullish);
    const dur = 35 + Math.floor(Math.random() * 20);
    return {
      id,
      type: tpl.type,
      title: `[${sector}] ${tpl.title}`,
      desc: `Berdampak moderat pada emiten sektor ${sector}.`,
      sentiment: tpl.sentiment,
      scope: 'sector',
      target: sector,
      driftBias: tpl.driftBias,
      volMult: tpl.volMult,
      foreignBias: 0,
      isLongTerm: false,
      remainingTicks: dur,
      duration: dur,
      dayCreated: engine.day,
      dateISO: engine.currentDate,
      clock: tickClock,
      archivedOnDay: null,
    };
  }

  // BERITA / RUMOR / FOREIGN spesifik 1 saham
  const ticker = pick(engine.stockOrder);
  const s = engine.stocks[ticker];
  const isBlueChip = s.tier === 'bluechip';
  const dur = 28 + Math.floor(Math.random() * 20);

  if (isBlueChip && Math.random() < 0.5) {
    return {
      id,
      type: 'FOREIGN',
      title: wantBullish ? `Asing Akumulasi ${ticker}` : `Asing Lepas Sebagian ${ticker}`,
      desc: wantBullish
        ? `Arus modal asing (Net Foreign Buy) menopang ${ticker}.`
        : `Arus keluar investor asing (Net Foreign Sell) menekan ${ticker}.`,
      sentiment: wantBullish ? 'bullish' : 'bearish',
      scope: 'stock',
      target: ticker,
      driftBias: wantBullish ? 0.00036 : -0.00036,
      volMult: 1.15,
      foreignBias: wantBullish ? 0.75 : -0.75,
      isLongTerm: false,
      remainingTicks: dur,
      duration: dur,
      dayCreated: engine.day,
      dateISO: engine.currentDate,
      clock: tickClock,
      archivedOnDay: null,
    };
  }

  const isRumor = Math.random() < 0.3;
  return {
    id,
    type: isRumor ? 'RUMOR' : 'BERITA',
    title: isRumor
      ? (wantBullish ? `Rumor Aksi Korporasi ${ticker}` : `Rumor Evaluasi Kinerja ${ticker}`)
      : (wantBullish ? `${ticker} Catat Kinerja Kuartalan Positif` : `${ticker} Alami Penurunan Laba`),
    desc: isRumor
      ? `Kabar pasar belum terkonfirmasi memicu pergerakan terbatas di ${ticker}.`
      : `Rilis keterbukaan informasi memengaruhi sentimen ${s.name}.`,
    sentiment: wantBullish ? 'bullish' : 'bearish',
    scope: 'stock',
    target: ticker,
    driftBias: wantBullish ? 0.00042 : -0.00042,
    volMult: isRumor ? 1.24 : 1.18,
    foreignBias: 0,
    isLongTerm: false,
    remainingTicks: dur,
    duration: dur,
    dayCreated: engine.day,
    dateISO: engine.currentDate,
    clock: tickClock,
    archivedOnDay: null,
  };
}

function getEventModifiersForStock(activeEvents, stock) {
  let driftAdd = 0;
  let volMult = 1;
  let foreignBias = 0;

  for (const evt of activeEvents) {
    let applies = false;
    if (evt.scope === 'market') applies = true;
    else if (evt.scope === 'tier' && evt.target === stock.tier) applies = true;
    else if (evt.scope === 'sector' && evt.target === stock.sector) applies = true;
    else if (evt.scope === 'stock' && evt.target === stock.ticker) applies = true;

    if (applies) {
      driftAdd += evt.driftBias;
      volMult *= evt.volMult;
      foreignBias += evt.foreignBias || 0;
    }
  }

  driftAdd = Math.max(-0.0010, Math.min(0.0010, driftAdd));
  volMult = Math.min(volMult, 1.55);
  return { driftAdd, volMult, foreignBias };
}

// Gabungkan 1.000 template berita tambahan dari src/news_bank.js jika tersedia
if (window.IHSG.NEWS_BANK_EXTRA) {
  const { MARKET_NEWS_EXTRA, SECTOR_NEWS_EXTRA } = window.IHSG.NEWS_BANK_EXTRA;
  if (Array.isArray(MARKET_NEWS_EXTRA)) {
    MARKET_NEWS_TEMPLATES.push(...MARKET_NEWS_EXTRA);
  }
  if (SECTOR_NEWS_EXTRA && typeof SECTOR_NEWS_EXTRA === 'object') {
    for (const [sec, items] of Object.entries(SECTOR_NEWS_EXTRA)) {
      if (!SECTOR_EVENT_TEMPLATES[sec]) SECTOR_EVENT_TEMPLATES[sec] = [];
      SECTOR_EVENT_TEMPLATES[sec].push(...items);
    }
  }
}

Object.assign(window.IHSG, {
  EVENT_TYPES,
  MIN_BANDAR_PER_DAY,
  MAX_BANDAR_PER_DAY,
  ARCHIVE_RETENTION_DAYS,
  MACRO_STATES,
  getMacroState,
  getMacroDuration,
  pickNextMacroState,
  generateRandomEvent,
  getEventModifiersForStock,
});
})();
