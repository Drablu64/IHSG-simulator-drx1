// Manajemen Save Data Pemain (terpisah dari source code engine & config)
// Mendukung: Auto-save lokal, Export/Import file .json (disarankan ke folder saves/), dan 3 slot cepat.
(function () {
window.IHSG = window.IHSG || {};

const SAVE_SCHEMA_VERSION = 3;
const AUTO_SAVE_KEY = 'ihsg75_player_autosave';
const SLOT_PREFIX = 'ihsg75_player_slot_';
const LEGACY_KEYS = ['ihsg_game_sim_v3', 'ihsg_game_sim_v2', 'ihsg_game_sim_v1'];
const HISTORY_DB_NAME = 'ihsg75_simulator_history';
const HISTORY_DB_VERSION = 1;
let historyDbPromise = null;

function openHistoryDb() {
  if (!window.indexedDB) return Promise.reject(new Error('IndexedDB tidak tersedia di browser ini.'));
  if (!historyDbPromise) {
    historyDbPromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(HISTORY_DB_NAME, HISTORY_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots', { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Gagal membuka IndexedDB.'));
      request.onblocked = () => reject(new Error('Penyimpanan IndexedDB sedang diblokir tab lain.'));
    });
  }
  return historyDbPromise;
}

async function readHistoryRecord(key) {
  const db = await openHistoryDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('snapshots', 'readonly');
    const request = transaction.objectStore('snapshots').get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Gagal membaca histori dari IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Pembacaan histori dibatalkan.'));
  });
}

async function writeHistoryRecord(key, envelope) {
  const db = await openHistoryDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('snapshots', 'readwrite');
    transaction.objectStore('snapshots').put({ key, envelope });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Gagal menyimpan histori ke IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Penyimpanan histori dibatalkan.'));
  });
}

async function deleteHistoryRecord(key) {
  const db = await openHistoryDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('snapshots', 'readwrite');
    transaction.objectStore('snapshots').delete(key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Gagal menghapus histori dari IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Penghapusan histori dibatalkan.'));
  });
}

function compactCandles(candles, limit, daily) {
  return (Array.isArray(candles) ? candles.slice(-limit) : []).map((c) => {
    if (Array.isArray(c)) return c;
    return [daily ? c.dateISO : c.label, c.open, c.high, c.low, c.close, c.volume];
  });
}

function buildLocalFallback(engineData) {
  if (!engineData || !engineData.stocks || !engineData.index) return engineData;
  const stocks = {};
  for (const [ticker, stock] of Object.entries(engineData.stocks)) {
    stocks[ticker] = {
      ...stock,
      dailyCandles: compactCandles(stock.dailyCandles, 30, true),
      intradayCandles: compactCandles(stock.intradayCandles, 8, false),
    };
  }
  return {
    ...engineData,
    stocks,
    index: {
      ...engineData.index,
      dailyCandles: compactCandles(engineData.index.dailyCandles, 120, true),
      intradayCandles: compactCandles(engineData.index.intradayCandles, 12, false),
    },
    compactCandles: true,
  };
}

function notifyStorageError(message) {
  window.dispatchEvent(new CustomEvent('ihsg-storage-error', { detail: { message } }));
}

function buildEnvelope(engineData, label = 'Auto Save') {
  return {
    app: 'IHSG-75 Simulator',
    schemaVersion: SAVE_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    label,
    summary: {
      day: engineData.day,
      dateISO: engineData.currentDate,
      sessionNumber: engineData.sessionNumber,
      cash: engineData.cash,
      indexValue: engineData.index ? engineData.index.value : 0,
      holdingsCount: engineData.portfolio
        ? Object.values(engineData.portfolio).filter((p) => p && p.lots > 0).length
        : 0,
    },
    data: engineData,
  };
}

function unwrapEnvelope(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  // Format baru (envelope)
  if (parsed.data && parsed.data.stocks && parsed.data.index) {
    return parsed;
  }
  // Kompatibilitas format lama (tanpa envelope)
  if (parsed.stocks && parsed.index) {
    return {
      app: 'IHSG-75 Simulator',
      schemaVersion: 2,
      savedAt: null,
      label: 'Save Lama',
      summary: {
        day: parsed.day || 1,
        dateISO: parsed.currentDate || '2000-01-03',
        sessionNumber: parsed.sessionNumber || 1,
        cash: parsed.cash || 0,
        indexValue: parsed.index.value || 0,
        holdingsCount: parsed.portfolio
          ? Object.values(parsed.portfolio).filter((p) => p && p.lots > 0).length
          : 0,
      },
      data: parsed,
    };
  }
  return null;
}

function loadAuto() {
  try {
    let raw = localStorage.getItem(AUTO_SAVE_KEY);
    if (!raw) {
      for (const oldKey of LEGACY_KEYS) {
        const legacyRaw = localStorage.getItem(oldKey);
        if (legacyRaw) {
          raw = legacyRaw;
          break;
        }
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return unwrapEnvelope(parsed);
  } catch {
    return null;
  }
}

async function clearAuto() {
  try {
    localStorage.removeItem(AUTO_SAVE_KEY);
    for (const oldKey of LEGACY_KEYS) {
      localStorage.removeItem(oldKey);
    }
  } catch {
    notifyStorageError('Gagal menghapus auto-save localStorage.');
  }
  await deleteHistoryRecord('auto');
}

async function saveSlot(slotNum, engineData, label) {
  const key = `${SLOT_PREFIX}${slotNum}`;
  const env = buildEnvelope(engineData, label || `Slot ${slotNum}`);
  let localError = null;
  try {
    localStorage.setItem(key, JSON.stringify(buildEnvelope(buildLocalFallback(engineData), env.label)));
  } catch (err) {
    localError = err;
  }
  try {
    await writeHistoryRecord(`slot_${slotNum}`, env);
    if (localError) notifyStorageError(`Slot ${slotNum} tersimpan di IndexedDB, tetapi metadata localStorage gagal: ${localError.message}`);
    return { ok: true, meta: { slot: slotNum, savedAt: env.savedAt, label: env.label, summary: env.summary } };
  } catch (err) {
    const message = err && err.message ? err.message : 'Gagal menyimpan slot.';
    notifyStorageError(localError ? `${message} Metadata localStorage juga gagal: ${localError.message}` : message);
    return { ok: false, error: message };
  }
}

function loadSlot(slotNum) {
  try {
    const raw = localStorage.getItem(`${SLOT_PREFIX}${slotNum}`);
    if (!raw) return null;
    return unwrapEnvelope(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function loadFullAuto() {
  try {
    const record = await readHistoryRecord('auto');
    return record && record.envelope ? record.envelope : loadAuto();
  } catch (err) {
    notifyStorageError(`Histori IndexedDB tidak dapat dibaca: ${err.message}`);
    return loadAuto();
  }
}

async function loadFullSlot(slotNum) {
  try {
    const record = await readHistoryRecord(`slot_${slotNum}`);
    return record && record.envelope ? record.envelope : loadSlot(slotNum);
  } catch (err) {
    notifyStorageError(`Histori Slot ${slotNum} tidak dapat dibaca: ${err.message}`);
    return loadSlot(slotNum);
  }
}

async function deleteSlot(slotNum) {
  try {
    await deleteHistoryRecord(`slot_${slotNum}`);
    localStorage.removeItem(`${SLOT_PREFIX}${slotNum}`);
    return true;
  } catch (err) {
    notifyStorageError(err && err.message ? err.message : 'Gagal menghapus slot.');
    return false;
  }
}

function listSlots() {
  const result = [];
  for (let i = 1; i <= 3; i++) {
    const env = loadSlot(i);
    if (env) {
      result.push({
        slot: i,
        exists: true,
        label: env.label || `Slot ${i}`,
        savedAt: env.savedAt,
        summary: env.summary,
      });
    } else {
      result.push({ slot: i, exists: false });
    }
  }
  return result;
}

function getAutoMeta() {
  const env = loadAuto();
  if (!env) return { exists: false };
  return {
    exists: true,
    savedAt: env.savedAt,
    label: env.label || 'Auto Save',
    summary: env.summary,
  };
}

function exportToFile(engineData, suggestedLabel = 'manual') {
  const env = buildEnvelope(engineData, `File Save (${suggestedLabel})`);
  const datePart = (engineData.currentDate || '2000-01-03').replace(/[^0-9-]/g, '');
  const filename = `ihsg75-save-${datePart}-H${engineData.day || 1}.json`;
  const json = JSON.stringify(env, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { ok: true, filename, savedAt: env.savedAt };
}

async function saveAuto(engineData) {
  const env = buildEnvelope(engineData, 'Auto Save');
  const fallback = buildEnvelope(buildLocalFallback(engineData), 'Auto Save');
  let localError = null;
  try {
    localStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(fallback));
  } catch (err) {
    localError = err;
  }
  try {
    await writeHistoryRecord('auto', env);
    if (localError) notifyStorageError(`Histori tersimpan di IndexedDB, tetapi fallback localStorage gagal: ${localError.message}`);
    return { ok: true, savedAt: env.savedAt };
  } catch (err) {
    const message = err && err.message ? err.message : 'Gagal menyimpan auto-save.';
    const detail = localError ? `${message} localStorage juga gagal: ${localError.message}` : message;
    notifyStorageError(detail);
    return { ok: false, error: message };
  }
}

function importFromFile(file) {
  return new Promise((resolve) => {
    if (!file) {
      resolve({ ok: false, error: 'Tidak ada file yang dipilih.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const env = unwrapEnvelope(parsed);
        if (!env || !env.data) {
          resolve({ ok: false, error: 'Format file save tidak valid.' });
          return;
        }
        resolve({ ok: true, envelope: env });
      } catch {
        resolve({ ok: false, error: 'File JSON rusak atau tidak dapat dibaca.' });
      }
    };
    reader.onerror = () => resolve({ ok: false, error: 'Gagal membaca file save.' });
    reader.readAsText(file);
  });
}

window.IHSG.SaveStorage = {
  SAVE_SCHEMA_VERSION,
  AUTO_SAVE_KEY,
  saveAuto,
  loadAuto,
  loadFullAuto,
  clearAuto,
  saveSlot,
  loadSlot,
  loadFullSlot,
  deleteSlot,
  listSlots,
  getAutoMeta,
  exportToFile,
  importFromFile,
};
})();
