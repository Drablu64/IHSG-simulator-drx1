// Manajemen Save Data Pemain (terpisah dari source code engine & config)
// Mendukung: Auto-save lokal, Export/Import file .json (disarankan ke folder saves/), dan 3 slot cepat.
(function () {
window.IHSG = window.IHSG || {};

const SAVE_SCHEMA_VERSION = 3;
const AUTO_SAVE_KEY = 'ihsg75_player_autosave';
const SLOT_PREFIX = 'ihsg75_player_slot_';
const LEGACY_KEYS = ['ihsg_game_sim_v3', 'ihsg_game_sim_v2', 'ihsg_game_sim_v1'];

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

function saveAuto(engineData) {
  try {
    const env = buildEnvelope(engineData, 'Auto Save');
    localStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(env));
    return { ok: true, savedAt: env.savedAt };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Gagal menyimpan auto-save.' };
  }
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

function clearAuto() {
  try {
    localStorage.removeItem(AUTO_SAVE_KEY);
    for (const oldKey of LEGACY_KEYS) {
      localStorage.removeItem(oldKey);
    }
  } catch {
    // abaikan
  }
}

function saveSlot(slotNum, engineData, label) {
  try {
    const key = `${SLOT_PREFIX}${slotNum}`;
    const env = buildEnvelope(engineData, label || `Slot ${slotNum}`);
    localStorage.setItem(key, JSON.stringify(env));
    return { ok: true, meta: { slot: slotNum, savedAt: env.savedAt, label: env.label, summary: env.summary } };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Gagal menyimpan ke slot.' };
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

function deleteSlot(slotNum) {
  try {
    localStorage.removeItem(`${SLOT_PREFIX}${slotNum}`);
    return true;
  } catch {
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
  clearAuto,
  saveSlot,
  loadSlot,
  deleteSlot,
  listSlots,
  getAutoMeta,
  exportToFile,
  importFromFile,
};
})();
