// Katalog 75 Saham BEI (Simulasi):
// 5 saham awal + 27 saham reguler baru + 43 saham kecil / penny = 75 emiten
(function () {
window.IHSG = window.IHSG || {};

const SECTOR_COLORS = {
  Perbankan: '#38bdf8',
  Telekomunikasi: '#a78bfa',
  Energi: '#f59e0b',
  Konsumer: '#34d399',
  Teknologi: '#fb7185',
  Properti: '#c084fc',
  Infrastruktur: '#60a5fa',
  Kesehatan: '#2dd4bf',
  Otomotif: '#fb923c',
  Keuangan: '#818cf8',
  Industri: '#94a3b8',
  'Bahan Baku': '#eab308',
  Transportasi: '#4ade80',
};

// Format ringkas agar mudah dibaca & diaudit:
// [ticker, name, sector, tier, price, sharesM(juta), vol, drift, divPerShare, divCycle, divOffset]
const RAW_STOCKS = [
  // === 5 SAHAM AWAL ===
  ['BNKA', 'PT Bank Nusantara Tbk', 'Perbankan', 'bluechip', 5200, 120, 0.0055, 0.00018, 45, 5, 0],
  ['TLKN', 'PT Telkom Nusantara Tbk', 'Telekomunikasi', 'bluechip', 3400, 100, 0.0062, 0.00014, 35, 6, 2],
  ['ENER', 'PT Energi Bara Jaya Tbk', 'Energi', 'midcap', 2150, 80, 0.0095, 0.00010, 28, 7, 4],
  ['KONS', 'PT Konsumer Makmur Tbk', 'Konsumer', 'midcap', 1480, 90, 0.0048, 0.00016, 18, 5, 3],
  ['TECH', 'PT Inovasi Digital Tbk', 'Teknologi', 'midcap', 640, 70, 0.0125, 0.00022, 0, 0, 0],

  // === 27 SAHAM BARU (Blue Chip & Mid Cap) ===
  // Perbankan (4)
  ['BMRI', 'PT Bank Mandiri Rakyat Tbk', 'Perbankan', 'bluechip', 6100, 98, 0.0058, 0.00017, 52, 6, 1],
  ['BBRI', 'PT Bank Raya Indonesia Tbk', 'Perbankan', 'bluechip', 4650, 115, 0.0060, 0.00019, 42, 5, 4],
  ['BNII', 'PT Bank Niaga Sentosa Tbk', 'Perbankan', 'midcap', 1240, 62, 0.0072, 0.00012, 12, 8, 2],
  ['BDMN', 'PT Bank Danau Mega Tbk', 'Perbankan', 'midcap', 2680, 48, 0.0068, 0.00013, 25, 7, 5],

  // Telekomunikasi (2)
  ['ISAT', 'PT Indosat Media Tbk', 'Telekomunikasi', 'bluechip', 2850, 56, 0.0078, 0.00015, 22, 6, 3],
  ['EXCL', 'PT Ekspres Seluler Tbk', 'Telekomunikasi', 'midcap', 2240, 44, 0.0082, 0.00014, 18, 8, 1],

  // Energi & Tambang (4)
  ['ADRO', 'PT Adaro Energi Prima Tbk', 'Energi', 'bluechip', 3180, 72, 0.0098, 0.00016, 48, 6, 0],
  ['PGAS', 'PT Perusahaan Gas Negara Jaya Tbk', 'Energi', 'midcap', 1520, 68, 0.0084, 0.00013, 20, 7, 3],
  ['PTBA', 'PT Tambang Bukit Utama Tbk', 'Energi', 'midcap', 2740, 52, 0.0092, 0.00014, 45, 5, 2],
  ['MEDC', 'PT Medco Migas Nasional Tbk', 'Energi', 'midcap', 1390, 50, 0.0108, 0.00015, 14, 9, 4],

  // Konsumer (4)
  ['INDF', 'PT Indofood Prima Sukses Tbk', 'Konsumer', 'bluechip', 6850, 64, 0.0046, 0.00015, 65, 6, 2],
  ['ICBP', 'PT Indo Pangan Sejahtera Tbk', 'Konsumer', 'bluechip', 9400, 42, 0.0044, 0.00016, 78, 6, 5],
  ['UNVR', 'PT Unilever Karya Bersama Tbk', 'Konsumer', 'bluechip', 4120, 74, 0.0049, 0.00012, 46, 5, 1],
  ['MYOR', 'PT Mayora Rasa Indah Tbk', 'Konsumer', 'midcap', 2460, 46, 0.0056, 0.00017, 21, 7, 0],

  // Otomotif & Industri (3)
  ['ASII', 'PT Astra Industri Jaya Tbk', 'Otomotif', 'bluechip', 5450, 86, 0.0064, 0.00016, 58, 6, 4],
  ['AUTO', 'PT Otomotif Komponen Tbk', 'Otomotif', 'midcap', 1960, 38, 0.0074, 0.00013, 19, 8, 3],
  ['UNTR', 'PT United Traktor Berat Tbk', 'Industri', 'bluechip', 21400, 14, 0.0085, 0.00018, 210, 6, 1],

  // Kesehatan (2)
  ['KLBF', 'PT Kalbe Sehat Farma Tbk', 'Kesehatan', 'bluechip', 1620, 78, 0.0052, 0.00017, 16, 6, 2],
  ['MIKA', 'PT Mitra Keluarga Medika Tbk', 'Kesehatan', 'midcap', 2780, 36, 0.0065, 0.00015, 20, 8, 5],

  // Infrastruktur & Properti (4)
  ['JSMR', 'PT Jasa Marga Nusantara Tbk', 'Infrastruktur', 'midcap', 4320, 40, 0.0069, 0.00014, 34, 7, 2],
  ['WIKA', 'PT Wijaya Konstruksi Tbk', 'Infrastruktur', 'midcap', 980, 54, 0.0110, 0.00010, 6, 9, 6],
  ['BSDE', 'PT Bumi Serpong Properti Tbk', 'Properti', 'midcap', 1120, 58, 0.0088, 0.00013, 8, 8, 4],
  ['CTRA', 'PT Ciputra Graha Mandiri Tbk', 'Properti', 'midcap', 1050, 52, 0.0091, 0.00014, 9, 8, 1],

  // Bahan Baku (2)
  ['ANTM', 'PT Aneka Tambang Nikel Tbk', 'Bahan Baku', 'midcap', 1840, 66, 0.0112, 0.00017, 18, 7, 0],
  ['SMGR', 'PT Semen Garuda Jaya Tbk', 'Bahan Baku', 'bluechip', 4880, 45, 0.0072, 0.00013, 40, 6, 3],

  // Transportasi & Teknologi Tambahan (2)
  ['BIRD', 'PT Blue Bird Armada Tbk', 'Transportasi', 'midcap', 1760, 34, 0.0079, 0.00013, 15, 7, 5],
  ['BUKA', 'PT Bukalapak Niaga Digital Tbk', 'Teknologi', 'midcap', 580, 82, 0.0138, 0.00014, 0, 0, 0],

  // === 43 SAHAM KECIL & PENNY STOCK (Small-Cap / Volatil / Likuiditas Rendah) ===
  // Harga Rp 52 - Rp 490, mudah terpengaruh bandar & order impact pemain!
  ['GOC1', 'PT Graha Opsi Cepat Tbk', 'Properti', 'penny', 54, 24, 0.0220, 0.00005, 0, 0, 0],
  ['BUMI', 'PT Bumi Mineral Rakyat Tbk', 'Energi', 'penny', 98, 48, 0.0245, 0.00008, 0, 0, 0],
  ['FREN', 'PT Frekuensi Telekom Tbk', 'Telekomunikasi', 'penny', 72, 52, 0.0210, 0.00005, 0, 0, 0],
  ['DEWA', 'PT Dharma Energi Utama Tbk', 'Energi', 'penny', 64, 42, 0.0230, 0.00006, 0, 0, 0],
  ['BNBR', 'PT Bakrie Niaga Utama Tbk', 'Industri', 'penny', 56, 38, 0.0240, 0.00004, 0, 0, 0],
  ['ELTY', 'PT Elang Properti Indah Tbk', 'Properti', 'penny', 52, 32, 0.0235, 0.00003, 0, 0, 0],
  ['ZBRA', 'PT Zebra Logistik Nusantara Tbk', 'Transportasi', 'penny', 118, 22, 0.0205, 0.00009, 0, 0, 0],
  ['BULL', 'PT Buana Lintas Lautan Tbk', 'Transportasi', 'penny', 142, 30, 0.0195, 0.00010, 0, 0, 0],
  ['KIJA', 'PT Kawasan Industri Jaya Tbk', 'Properti', 'smallcap', 168, 36, 0.0165, 0.00011, 2, 10, 3],
  ['APLN', 'PT Agung Podomoro Graha Tbk', 'Properti', 'smallcap', 154, 34, 0.0172, 0.00010, 0, 0, 0],
  ['LPCK', 'PT Lippo Cikarang Sentra Tbk', 'Properti', 'smallcap', 420, 18, 0.0168, 0.00012, 0, 0, 0],
  ['BEST', 'PT Bekasi Estate Tbk', 'Properti', 'smallcap', 184, 28, 0.0158, 0.00011, 2, 10, 6],
  ['BKSL', 'PT Sentul Kota Mandiri Tbk', 'Properti', 'penny', 68, 46, 0.0215, 0.00006, 0, 0, 0],
  ['DILD', 'PT Intiland Persada Tbk', 'Properti', 'smallcap', 214, 26, 0.0162, 0.00010, 0, 0, 0],
  ['SMRA', 'PT Summarecon Karya Tbk', 'Properti', 'smallcap', 480, 24, 0.0145, 0.00014, 4, 9, 2],
  ['DOID', 'PT Delta Dunia Tambang Tbk', 'Energi', 'smallcap', 348, 28, 0.0185, 0.00013, 3, 9, 5],
  ['BIPI', 'PT Astrindo Bina Energi Tbk', 'Energi', 'penny', 84, 40, 0.0225, 0.00008, 0, 0, 0],
  ['ENRG', 'PT Energi Mega Utama Tbk', 'Energi', 'smallcap', 246, 30, 0.0192, 0.00012, 0, 0, 0],
  ['APEX', 'PT Apexindo Drilling Tbk', 'Energi', 'smallcap', 196, 18, 0.0188, 0.00011, 0, 0, 0],
  ['RAJA', 'PT Rukun Raharja Gas Tbk', 'Energi', 'smallcap', 392, 20, 0.0176, 0.00015, 3, 8, 1],
  ['BRMS', 'PT Bumi Resource Mineral Tbk', 'Bahan Baku', 'smallcap', 178, 38, 0.0205, 0.00016, 0, 0, 0],
  ['TINS', 'PT Timah Karya Bangka Tbk', 'Bahan Baku', 'smallcap', 462, 22, 0.0160, 0.00012, 4, 8, 4],
  ['DKFT', 'PT Central Omega Nikel Tbk', 'Bahan Baku', 'smallcap', 132, 26, 0.0198, 0.00011, 0, 0, 0],
  ['NIKL', 'PT Pelat Timah Nusantara Tbk', 'Bahan Baku', 'smallcap', 310, 16, 0.0182, 0.00010, 0, 0, 0],
  ['KRAS', 'PT Krakatau Baja Nasional Tbk', 'Bahan Baku', 'smallcap', 228, 32, 0.0168, 0.00009, 0, 0, 0],
  ['WTON', 'PT Wijaya Beton Tbk', 'Industri', 'smallcap', 188, 28, 0.0164, 0.00010, 2, 10, 7],
  ['WSBP', 'PT Waskita Beton Precast Tbk', 'Industri', 'penny', 62, 44, 0.0238, 0.00004, 0, 0, 0],
  ['ADHI', 'PT Adhi Karya Mandiri Tbk', 'Infrastruktur', 'smallcap', 376, 22, 0.0175, 0.00011, 3, 9, 3],
  ['PTPP', 'PT Pembangunan Persada Tbk', 'Infrastruktur', 'smallcap', 446, 20, 0.0162, 0.00012, 4, 9, 0],
  ['GIAA', 'PT Garuda Langit Nusantara Tbk', 'Transportasi', 'penny', 78, 40, 0.0222, 0.00006, 0, 0, 0],
  ['ASSA', 'PT Adi Sarana Armada Tbk', 'Transportasi', 'smallcap', 412, 18, 0.0178, 0.00014, 0, 0, 0],
  ['WEHA', 'PT Weha Wisata Trans Tbk', 'Transportasi', 'penny', 124, 16, 0.0202, 0.00010, 0, 0, 0],
  ['HEXA', 'PT Hexa Digital Media Tbk', 'Teknologi', 'smallcap', 292, 18, 0.0195, 0.00015, 0, 0, 0],
  ['GOTO', 'PT Gotong Teknologi Karya Tbk', 'Teknologi', 'penny', 88, 56, 0.0218, 0.00009, 0, 0, 0],
  ['WIRG', 'PT Wira Realitas Digital Tbk', 'Teknologi', 'penny', 106, 28, 0.0228, 0.00011, 0, 0, 0],
  ['DMMX', 'PT Digital Mediatama Jaya Tbk', 'Teknologi', 'smallcap', 268, 20, 0.0192, 0.00012, 0, 0, 0],
  ['BABP', 'PT Bank Artha Rakyat Tbk', 'Keuangan', 'penny', 74, 34, 0.0212, 0.00007, 0, 0, 0],
  ['BBKP', 'PT Bank Karya Persada Tbk', 'Keuangan', 'penny', 92, 38, 0.0208, 0.00008, 0, 0, 0],
  ['BCAP', 'PT MNC Kapital Nusantara Tbk', 'Keuangan', 'penny', 66, 36, 0.0216, 0.00006, 0, 0, 0],
  ['SIDO', 'PT Sido Sehat Herbal Tbk', 'Kesehatan', 'smallcap', 486, 26, 0.0128, 0.00015, 6, 7, 2],
  ['PEHA', 'PT Phapros Medika Utama Tbk', 'Kesehatan', 'smallcap', 338, 16, 0.0166, 0.00011, 2, 10, 4],
  ['KINO', 'PT Kino Rasa Nusantara Tbk', 'Konsumer', 'smallcap', 452, 18, 0.0154, 0.00012, 4, 9, 1],
  ['CAMP', 'PT Campina Es Prima Tbk', 'Konsumer', 'smallcap', 298, 22, 0.0168, 0.00012, 3, 9, 6],
];

const RAW_STOCKS_225_EXTRA = [];
// Generator deterministik untuk 225 saham ekspansi baru (total 75 + 225 = 300 emiten unik)
// Nama perusahaan, kode 4 huruf, sektor, harga, kapitalisasi, dan dividen realistis.
(function buildExpansionStocks() {
  const existing = new Set(RAW_STOCKS.map((r) => r[0]));

  // Kata kunci & prefix realistis per sektor
  const sectorSpecs = [
    { sector: 'Perbankan', count: 18, prefix: ['B', 'N', 'A', 'S', 'M'], names: ['Bank Sentral', 'Bank Artha', 'Bank Mandiri', 'Bank Karya', 'Bank Niaga', 'Bank Rakyat', 'Bank Nusantara', 'Bank Graha', 'Bank Global', 'Bank Prima', 'Bank Mulia', 'Bank Harapan', 'Bank Jaya', 'Bank Sejahtera', 'Bank Utama', 'Bank Perkasa', 'Bank Nasional', 'Bank Bumi'] },
    { sector: 'Keuangan', count: 18, prefix: ['F', 'K', 'C', 'M', 'P'], names: ['Finansial', 'Multifinance', 'Asuransi', 'Sekuritas', 'Kapital', 'Pembiayaan', 'Investama', 'Modal', 'Proteksi', 'Leasing', 'Danaindo', 'Fintek', 'Aset', 'Reasuransi', 'Kredit', 'Amanah', 'Cakra', 'Sentra'] },
    { sector: 'Energi', count: 20, prefix: ['E', 'B', 'P', 'M', 'G'], names: ['Bara', 'Energi', 'Migas', 'Petro', 'Gas', 'Tambang', 'Batubara', 'Surya', 'Geo', 'Hydro', 'Nusa Energi', 'Minyak', 'Pertambangan', 'Daya', 'Kalimantan', 'Sumatra', 'Mahakam', 'Riau'] },
    { sector: 'Bahan Baku', count: 20, prefix: ['T', 'N', 'S', 'K', 'I'], names: ['Nikel', 'Tembaga', 'Kimia', 'Baja', 'Semen', 'Kertas', 'Plastik', 'Keramik', 'Logam', 'Aluminium', 'Mineral', 'Petrokimia', 'Polimer', 'Seng', 'Fosfat', 'Kaca', 'Marmer', 'Timah'] },
    { sector: 'Konsumer', count: 22, prefix: ['K', 'F', 'P', 'M', 'R'], names: ['Pangan', 'Boga', 'Rasa', 'Sari', 'Tirtasari', 'Agro', 'Sawit', 'Kebun', 'Makanan', 'Minuman', 'Roti', 'Kopi', 'Gula', 'Tepung', 'Cemilan', 'Dairy', 'Rempah', 'Herbal'] },
    { sector: 'Properti', count: 22, prefix: ['P', 'D', 'G', 'L', 'R'], names: ['Graha', 'Persada', 'Griya', 'Properti', 'Land', 'Estate', 'Residence', 'Plaza', 'Cipta', 'Wisma', 'Karya Land', 'Bumi', 'Hunian', 'Menara', 'Mega Land', 'Pondok', 'Surya Land', 'Taman'] },
    { sector: 'Infrastruktur', count: 16, prefix: ['W', 'J', 'K', 'I', 'P'], names: ['Konstruksi', 'Tol', 'Jembatan', 'Beton', 'Karya', 'Pelabuhan', 'Bandara', 'Listrik', 'Pembangkit', 'Utilitas', 'Jaringan', 'Pipa', 'Kabel', 'Teknik', 'Rekayasa', 'Sarana'] },
    { sector: 'Teknologi', count: 20, prefix: ['T', 'D', 'S', 'N', 'X'], names: ['Digital', 'Teknologi', 'Siber', 'Data', 'Cloud', 'Solusi', 'Sistem', 'Aplikasi', 'FinTech', 'Koding', 'Jaringan', 'Media', 'Komputasi', 'Informatika', 'Semikonduktor', 'IoT', 'Ekosistem', 'Virtua'] },
    { sector: 'Telekomunikasi', count: 10, prefix: ['L', 'T', 'S', 'M', 'N'], names: ['Menara', 'Fiber', 'Satelit', 'Seluler', 'Koneksi', 'Spektrum', 'Telekom', 'Jaringan', 'Transmisi', 'Broadband'] },
    { sector: 'Transportasi', count: 16, prefix: ['A', 'L', 'M', 'S', 'T'], names: ['Logistik', 'Pelayaran', 'Maritim', 'Armada', 'Kargo', 'Ekspedisi', 'Maskapai', 'Trans', 'Samudra', 'Bahari', 'Kurir', 'Laju', 'Lintas', 'Nautika', 'Cepat', 'Roda'] },
    { sector: 'Industri', count: 16, prefix: ['M', 'I', 'K', 'A', 'P'], names: ['Manufaktur', 'Mesin', 'Industri', 'Perkakas', 'Elektro', 'Teknik', 'Fabrikasi', 'Presisi', 'Alat Berat', 'Pabrik', 'Konveyor', 'Pompa', 'Turbine', 'Baut', 'Kemasan', 'Logam Jaya'] },
    { sector: 'Kesehatan', count: 14, prefix: ['H', 'M', 'F', 'K', 'R'], names: ['Farma', 'Medika', 'Sehat', 'Husada', 'Klinik', 'Diagnostik', 'Alkes', 'Biofarma', 'Hospital', 'Herba', 'Nutrisi', 'Vaksin', 'Optik', 'Labora'] },
    { sector: 'Otomotif', count: 13, prefix: ['O', 'A', 'M', 'R', 'S'], names: ['Otomotif', 'Motor', 'Ban', 'Aki', 'Komponen', 'Suku Cadang', 'Karoseri', 'Mobilitas', 'Elektrik EV', 'Velg', 'Rantai', 'Transmisi', 'Servis'] },
  ];

  // Pseudo-random deterministik (LCG) agar ticker & harga konsisten antar reload/save!
  let seed = 20000103;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const suffixes = ['Nusantara', 'Utama', 'Mandiri', 'Sentosa', 'Jaya', 'Prima', 'Sejahtera', 'Abadi', 'Makmur', 'Indah', 'Persada', 'Perkasa', 'Nasional', 'Lestari', 'Karya'];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '0123456789';

  function makeTicker(sector, idx) {
    const base = sector.replace(/[^A-Z]/gi, '').toUpperCase();
    const c1 = base[0] || 'X';
    const c2 = base[1] || 'Y';
    // Buat variasi 4 karakter yang mudah dibaca & pasti unik
    for (let attempt = 0; attempt < 200; attempt++) {
      const a = attempt < 10 ? c1 : letters[Math.floor(rand() * 26)];
      const b = attempt < 5 ? c2 : letters[Math.floor(rand() * 26)];
      const c = letters[Math.floor(rand() * 26)];
      const d = attempt < 80 ? letters[Math.floor(rand() * 26)] : digits[Math.floor(rand() * 10)];
      const code = `${a}${b}${c}${d}`;
      if (!existing.has(code)) {
        existing.add(code);
        return code;
      }
    }
    const fallback = `S${String(idx).padStart(3, '0')}`;
    existing.add(fallback);
    return fallback;
  }

  let globalIdx = 1;
  for (const spec of sectorSpecs) {
    for (let i = 0; i < spec.count; i++) {
      const ticker = makeTicker(spec.sector, globalIdx);
      const baseName = spec.names[i % spec.names.length];
      const suffix = suffixes[Math.floor(rand() * suffixes.length)];
      const name = `PT ${baseName} ${suffix} Tbk`;

      // Distribusi tier realistis untuk 225 saham ekspansi:
      // ~8% bluechip, ~24% midcap, ~38% smallcap, ~30% penny
      const tRoll = rand();
      let tier;
      let price;
      let sharesM;
      let vol;
      let drift;
      let divPerShare = 0;
      let divCycle = 0;
      let divOffset = 0;

      if (tRoll < 0.08) {
        tier = 'bluechip';
        price = Math.round((2800 + rand() * 8200) / 25) * 25;
        sharesM = Math.round(45 + rand() * 65);
        vol = 0.0046 + rand() * 0.0032;
        drift = 0.00010 + rand() * 0.00010;
        divPerShare = Math.round((price * (0.006 + rand() * 0.007)));
        divCycle = 5 + Math.floor(rand() * 3);
        divOffset = Math.floor(rand() * divCycle);
      } else if (tRoll < 0.32) {
        tier = 'midcap';
        price = Math.round((850 + rand() * 2900) / 10) * 10;
        sharesM = Math.round(28 + rand() * 52);
        vol = 0.0068 + rand() * 0.0048;
        drift = 0.00008 + rand() * 0.00011;
        if (rand() < 0.65) {
          divPerShare = Math.max(5, Math.round(price * (0.005 + rand() * 0.006)));
          divCycle = 6 + Math.floor(rand() * 4);
          divOffset = Math.floor(rand() * divCycle);
        }
      } else if (tRoll < 0.70) {
        tier = 'smallcap';
        price = Math.round((150 + rand() * 680) / 5) * 5;
        sharesM = Math.round(14 + rand() * 32);
        vol = 0.0120 + rand() * 0.0070;
        drift = 0.00005 + rand() * 0.00010;
        if (rand() < 0.28) {
          divPerShare = Math.max(1, Math.round(price * (0.005 + rand() * 0.006)));
          divCycle = 8 + Math.floor(rand() * 4);
          divOffset = Math.floor(rand() * divCycle);
        }
      } else {
        tier = 'penny';
        price = Math.round((52 + rand() * 140) / 2) * 2;
        if (price < 50) price = 50;
        sharesM = Math.round(12 + rand() * 44);
        vol = 0.0165 + rand() * 0.0085;
        drift = 0.00002 + rand() * 0.00009;
      }

      RAW_STOCKS_225_EXTRA.push([
        ticker, name, spec.sector, tier, price, sharesM,
        Number(vol.toFixed(4)), Number(drift.toFixed(5)),
        divPerShare, divCycle, divOffset,
      ]);
      globalIdx += 1;
    }
  }
})();

const RAW_STOCKS_600_EXTRA = [];
// Generator deterministik untuk 600 saham ekspansi baru (total 75 + 225 + 600 = 900 emiten unik)
(function buildExpansion600Stocks() {
  const existing = new Set(
    RAW_STOCKS.concat(RAW_STOCKS_225_EXTRA).map((r) => r[0])
  );

  // Distribusi tepat 600 saham lintas 13 sektor (proporsi realistis BEI modern)
  const sectorSpecs = [
    { sector: 'Perbankan', count: 36, names: ['Bank Regional', 'Bank Syariah', 'Bank Digital', 'Bank Kredit', 'Bank Komersial', 'Bank Agro', 'Bank Tabungan', 'Bank Pembangunan', 'Bank Ventura', 'Bank Dana'] },
    { sector: 'Keuangan', count: 48, names: ['Asuransi Jiwa', 'Asuransi Umum', 'Multifinance', 'Sekuritas', 'Manajer Investasi', 'Dana Pensiun', 'Leasing', 'Fintek', 'Kapital', 'Pembiayaan'] },
    { sector: 'Energi', count: 52, names: ['Tambang Bara', 'Migas', 'Geothermal', 'Surya Daya', 'Bioenergi', 'Petro', 'Gas Alam', 'Hydro Power', 'Mineral Energi', 'Batubara'] },
    { sector: 'Bahan Baku', count: 54, names: ['Nikel', 'Bauksit', 'Kimia Dasar', 'Baja', 'Semen', 'Kertas & Pulp', 'Plastik', 'Keramik', 'Aluminium', 'Petrokimia'] },
    { sector: 'Konsumer', count: 64, names: ['Pangan', 'Boga', 'Minuman', 'Perkebunan Sawit', 'Agro', 'Kopi & Teh', 'Ritel Modern', 'Busana', 'Herbal', 'Roti & Kue'] },
    { sector: 'Properti', count: 62, names: ['Graha', 'Persada Land', 'Hunian', 'Kawasan Industri', 'Menara', 'Plaza', 'Estate', 'Griya', 'Residence', 'Mega Properti'] },
    { sector: 'Infrastruktur', count: 42, names: ['Konstruksi', 'Jalan Tol', 'Beton', 'Kabel Listrik', 'Pembangkit', 'Pelabuhan', 'Air Bersih', 'Rekayasa', 'Utilitas', 'Jaringan'] },
    { sector: 'Teknologi', count: 56, names: ['Digital', 'Cloud', 'Siber', 'Data Center', 'Aplikasi', 'Semikonduktor', 'AI Sistem', 'IoT', 'Media Digital', 'E-Commerce'] },
    { sector: 'Telekomunikasi', count: 24, names: ['Menara Telko', 'Fiber Optik', 'Satelit', 'Broadband', 'Seluler', 'Spektrum', 'Transmisi', 'Koneksi'] },
    { sector: 'Transportasi', count: 44, names: ['Logistik', 'Pelayaran', 'Kargo', 'Ekspedisi', 'Armada', 'Maritim', 'Kurir', 'Maskapai', 'Trans', 'Samudra'] },
    { sector: 'Industri', count: 46, names: ['Manufaktur', 'Mesin', 'Elektro', 'Fabrikasi', 'Alat Berat', 'Kemasan', 'Logam Presisi', 'Pompa', 'Komponen', 'Pabrik'] },
    { sector: 'Kesehatan', count: 38, names: ['Farma', 'Medika', 'Hospital', 'Diagnostik', 'Alkes', 'Biofarma', 'Nutrisi', 'Klinik', 'Optik', 'Herba'] },
    { sector: 'Otomotif', count: 34, names: ['Otomotif', 'Ban & Karet', 'Aki & Baterai', 'Suku Cadang', 'Karoseri', 'EV Mobilitas', 'Velg', 'Komponen'] },
  ];

  // Seed deterministik terpisah agar konsisten & tidak mengubah 300 saham awal
  let seed = 20000900;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const suffixes = [
    'Nusantara', 'Utama', 'Mandiri', 'Sentosa', 'Jaya', 'Prima',
    'Sejahtera', 'Abadi', 'Makmur', 'Indah', 'Persada', 'Perkasa',
    'Nasional', 'Lestari', 'Karya', 'Global', 'Cemerlang', 'Mulia',
    'Harapan', 'Bersama', 'Mitra', 'Sinergi', 'Kencana', 'Sakti',
  ];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const digits = '0123456789';

  function makeTicker(sector, idx) {
    const base = sector.replace(/[^A-Z]/gi, '').toUpperCase();
    const c1 = base[0] || 'X';
    const c2 = base[1] || 'Y';
    for (let attempt = 0; attempt < 400; attempt++) {
      const a = attempt < 40 ? c1 : letters[Math.floor(rand() * 26)];
      const b = attempt < 15 ? c2 : letters[Math.floor(rand() * 26)];
      const c = letters[Math.floor(rand() * 26)];
      const d = attempt < 240 ? letters[Math.floor(rand() * 26)] : digits[Math.floor(rand() * 10)];
      const code = `${a}${b}${c}${d}`;
      if (!existing.has(code)) {
        existing.add(code);
        return code;
      }
    }
    const fallback = `X${String(idx).padStart(3, '0')}`;
    existing.add(fallback);
    return fallback;
  }

  let globalIdx = 1;
  for (const spec of sectorSpecs) {
    for (let i = 0; i < spec.count; i++) {
      const ticker = makeTicker(spec.sector, globalIdx);
      const baseName = spec.names[i % spec.names.length];
      const suffix = suffixes[Math.floor(rand() * suffixes.length)];
      const name = `PT ${baseName} ${suffix} Tbk`;

      // Distribusi tier realistis: ~4% bluechip, ~18% midcap, ~40% smallcap, ~38% penny
      const tRoll = rand();
      let tier;
      let price;
      let sharesM;
      let vol;
      let drift;
      let divPerShare = 0;
      let divCycle = 0;
      let divOffset = 0;

      if (tRoll < 0.04) {
        tier = 'bluechip';
        price = Math.round((2800 + rand() * 8800) / 25) * 25;
        sharesM = Math.round(45 + rand() * 70);
        vol = 0.0044 + rand() * 0.0032;
        drift = 0.00008 + rand() * 0.00010;
        divPerShare = Math.round(price * (0.005 + rand() * 0.007));
        divCycle = 5 + Math.floor(rand() * 4);
        divOffset = Math.floor(rand() * divCycle);
      } else if (tRoll < 0.22) {
        tier = 'midcap';
        price = Math.round((800 + rand() * 3100) / 10) * 10;
        sharesM = Math.round(24 + rand() * 54);
        vol = 0.0066 + rand() * 0.0050;
        drift = 0.00006 + rand() * 0.00011;
        if (rand() < 0.60) {
          divPerShare = Math.max(4, Math.round(price * (0.004 + rand() * 0.006)));
          divCycle = 6 + Math.floor(rand() * 5);
          divOffset = Math.floor(rand() * divCycle);
        }
      } else if (tRoll < 0.62) {
        tier = 'smallcap';
        price = Math.round((150 + rand() * 700) / 5) * 5;
        sharesM = Math.round(12 + rand() * 34);
        vol = 0.0115 + rand() * 0.0075;
        drift = 0.00004 + rand() * 0.00009;
        if (rand() < 0.25) {
          divPerShare = Math.max(1, Math.round(price * (0.004 + rand() * 0.005)));
          divCycle = 8 + Math.floor(rand() * 5);
          divOffset = Math.floor(rand() * divCycle);
        }
      } else {
        tier = 'penny';
        price = Math.round((50 + rand() * 146) / 2) * 2;
        if (price < 50) price = 50;
        sharesM = Math.round(10 + rand() * 48);
        vol = 0.0160 + rand() * 0.0090;
        drift = 0.00002 + rand() * 0.00008;
      }

      RAW_STOCKS_600_EXTRA.push([
        ticker, name, spec.sector, tier, price, sharesM,
        Number(vol.toFixed(4)), Number(drift.toFixed(5)),
        divPerShare, divCycle, divOffset,
      ]);
      globalIdx += 1;
    }
  }
})();

const INITIAL_STOCKS = RAW_STOCKS.concat(RAW_STOCKS_225_EXTRA, RAW_STOCKS_600_EXTRA).map((row) => {
  const [
    ticker,
    name,
    sector,
    tier,
    price,
    sharesM,
    volatility,
    drift,
    dividendPerShare,
    dividendCycleDays,
    dividendOffsetDays,
  ] = row;

  // Faktor likuiditas harian untuk menghitung order impact pemain
  const liquidityFactor =
    tier === 'bluechip' ? 0.065 :
    tier === 'midcap' ? 0.040 :
    tier === 'smallcap' ? 0.022 :
    0.012; // penny sangat tipis!

  return {
    ticker,
    name,
    sector,
    tier,
    color: SECTOR_COLORS[sector] || '#38bdf8',
    price,
    sharesOutstanding: sharesM * 1_000_000,
    volatility,
    drift,
    liquidityFactor,
    dividendPerShare,
    dividendCycleDays,
    dividendOffsetDays,
  };
});

// Skalakan jumlah saham beredar secara proporsional agar total kapitalisasi pasar dasar = Rp 9.166 T
const TARGET_BASE_MCAP = (window.IHSG.CONFIG && window.IHSG.CONFIG.BASE_MARKET_CAP_TARGET) || 9_166_000_000_000_000;
const RAW_TOTAL_MCAP = INITIAL_STOCKS.reduce((sum, s) => sum + (s.price * s.sharesOutstanding), 0);
const MCAP_SCALE = RAW_TOTAL_MCAP > 0 ? (TARGET_BASE_MCAP / RAW_TOTAL_MCAP) : 1;
for (const s of INITIAL_STOCKS) {
  s.sharesOutstanding = Math.round(s.sharesOutstanding * MCAP_SCALE);
}

window.IHSG.INITIAL_STOCKS = INITIAL_STOCKS;
window.IHSG.SECTOR_COLORS = SECTOR_COLORS;
})();
