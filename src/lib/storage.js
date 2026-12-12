/**
 * Persistence. chrome.storage.local in the extension, localStorage when the
 * app is opened as a plain file for development.
 */
const KEY = "schemaStudio.v1";
const hasChrome = typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;

const EMPTY = { profiles: {}, settings: {}, lastDomain: "" };

async function readRaw() {
  if (hasChrome) {
    const data = await chrome.storage.local.get(KEY);
    return data[KEY] || null;
  }
  try {
    return JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {
    return null;
  }
}

async function writeRaw(value) {
  if (hasChrome) {
    await chrome.storage.local.set({ [KEY]: value });
    return;
  }
  localStorage.setItem(KEY, JSON.stringify(value));
}

export async function loadStore() {
  const raw = (await readRaw()) || EMPTY;
  return {
    profiles: raw.profiles || {},
    settings: raw.settings || {},
    lastDomain: raw.lastDomain || "",
  };
}

export async function saveProfile(profile, key) {
  const store = await loadStore();
  const id = key || profile.domain || profile.id;
  store.profiles[id] = { ...profile, id, updatedAt: new Date().toISOString() };
  store.lastDomain = id;
  await writeRaw(store);
  return store.profiles[id];
}

export async function removeProfile(domain) {
  const store = await loadStore();
  delete store.profiles[domain];
  if (store.lastDomain === domain) store.lastDomain = "";
  await writeRaw(store);
  return store;
}

export async function saveSettings(patch) {
  const store = await loadStore();
  store.settings = { ...store.settings, ...patch };
  await writeRaw(store);
  return store.settings;
}

export async function importStore(payload) {
  const incoming = typeof payload === "string" ? JSON.parse(payload) : payload;
  const store = await loadStore();
  if (incoming.profiles) store.profiles = { ...store.profiles, ...incoming.profiles };
  if (incoming.settings) store.settings = { ...store.settings, ...incoming.settings };
  await writeRaw(store);
  return store;
}

export async function clearStore() {
  await writeRaw({ ...EMPTY, profiles: {}, settings: {} });
}

export function storageMode() {
  return hasChrome ? "extension" : "local";
}
