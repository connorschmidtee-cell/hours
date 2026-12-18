/** IndexedDB storage. Database name is `hours`. */

export const DB_NAME = "hours";
const DB_VERSION = 1;
const STORES = ["clients", "entries", "donations", "settings", "timer"];

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("clients")) {
        database.createObjectStore("clients", { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains("entries")) {
        const store = database.createObjectStore("entries", { keyPath: "id" });
        store.createIndex("date", "date");
        store.createIndex("clientId", "clientId");
      }
      if (!database.objectStoreNames.contains("donations")) {
        const store = database.createObjectStore("donations", { keyPath: "id" });
        store.createIndex("date", "date");
      }
      if (!database.objectStoreNames.contains("settings")) {
        database.createObjectStore("settings", { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains("timer")) {
        database.createObjectStore("timer", { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      database.onclose = () => {
        dbPromise = null;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error("Could not open the database."));
    request.onblocked = () => reject(new Error("Database upgrade is blocked."));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Save failed."));
    tx.onabort = () => reject(tx.error || new Error("Save was aborted."));
  });
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Read failed."));
  });
}

let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = openDB().catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

async function getAll(storeName) {
  const database = await db();
  const tx = database.transaction(storeName, "readonly");
  const rows = await requestToPromise(tx.objectStore(storeName).getAll());
  await txDone(tx);
  return rows;
}

async function put(storeName, value) {
  const database = await db();
  const tx = database.transaction(storeName, "readwrite");
  tx.objectStore(storeName).put(value);
  await txDone(tx);
}

async function remove(storeName, id) {
  const database = await db();
  const tx = database.transaction(storeName, "readwrite");
  tx.objectStore(storeName).delete(id);
  await txDone(tx);
}

export async function loadAll() {
  const [clients, entries, donations, settingsRows, timers] = await Promise.all([
    getAll("clients"),
    getAll("entries"),
    getAll("donations"),
    getAll("settings"),
    getAll("timer"),
  ]);
  return {
    clients,
    entries,
    donations,
    settings: settingsRows.find((row) => row.id === "app") || null,
    timer: timers.find((row) => row.id === "active") || null,
  };
}

export function saveClient(client) {
  return put("clients", client);
}

export function saveEntry(entry) {
  return put("entries", entry);
}

export function deleteEntry(id) {
  return remove("entries", id);
}

export function saveDonation(donation) {
  return put("donations", donation);
}

export function deleteDonation(id) {
  return remove("donations", id);
}

export function saveSettings(settings) {
  return put("settings", { ...settings, id: "app" });
}

export function saveTimer(timer) {
  return put("timer", { ...timer, id: "active" });
}

export function clearTimer() {
  return remove("timer", "active");
}

export async function getTimer() {
  const database = await db();
  const tx = database.transaction("timer", "readonly");
  const timer = await requestToPromise(tx.objectStore("timer").get("active"));
  await txDone(tx);
  return timer || null;
}

export async function replaceAll(data) {
  const database = await db();
  const tx = database.transaction(STORES, "readwrite");
  for (const name of STORES) tx.objectStore(name).clear();
  for (const client of data.clients) tx.objectStore("clients").put(client);
  for (const entry of data.entries) tx.objectStore("entries").put(entry);
  for (const donation of data.donations) tx.objectStore("donations").put(donation);
  tx.objectStore("settings").put({ ...data.settings, id: "app" });
  if (data.timer) tx.objectStore("timer").put({ ...data.timer, id: "active" });
  await txDone(tx);
}
