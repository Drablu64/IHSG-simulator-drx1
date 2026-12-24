Folder Save Data Pemain — IHSG-75 Simulator
==========================================

Folder ini disediakan terpisah dari source code (src/) agar file save pemain
mudah ditemukan, dibackup, dan dipindahkan.

Cara menggunakan di browser (Brave / Chrome / Edge):
1. Klik tombol "Save" di pojok kanan atas aplikasi untuk membuka Save Manager.
2. Klik "Export ke File (.json)" untuk menyimpan progres pemain ke folder ini.
3. Klik "Import File (.json)" untuk memuat kembali progres dari file save yang tersimpan.

Catatan:
- Auto-save menyimpan progres ringkas di localStorage dan histori grafik lengkap
  (intraday hari ini serta maksimal 252 hari bursa) di IndexedDB browser.
- Slot save dan ekspor JSON mencakup histori grafik; IndexedDB merupakan
  penyimpanan bawaan browser dan tidak memerlukan layanan berbayar.
- Jangan mengedit struktur JSON secara manual kecuali memahami formatnya.
