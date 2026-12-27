import { scoreboard } from "./score.mjs";

const storeName = "scores";
const key = "demo-v1";
let database;

function open() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("krikbuzz", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

// Persist one public game, including its cursor. Keep private UI state out of this record.
export async function saveScore({ id, teams, nextTeams, oversLimit, gameNumber, balls, lastSeq }) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore(storeName);
    const read = store.get(key);
    read.onsuccess = () => {
      // A slower tab must not overwrite a later delivery.
      const prior = read.result;
      if (prior?.id === id && prior.lastSeq > lastSeq) return;
      store.put({ id, teams, nextTeams, oversLimit, gameNumber, balls, lastSeq }, key);
    };
  });
}

export function validateScore(data) {
  if (!data?.id || !Number.isSafeInteger(data.lastSeq) || data.lastSeq < 0 ||
      !Number.isInteger(data.gameNumber) || data.gameNumber < 1 ||
      !Number.isInteger(data.oversLimit) || data.oversLimit < 1 ||
      data.teams?.length !== 2 || !Array.isArray(data.balls) ||
      (!data.balls.length && data.lastSeq !== 0)) return null;
  const first = data.lastSeq - data.balls.length + 1;
  if (first < 1) return null;
  if (data.balls.some((b, i) => b.seq !== first + i || b.matchId !== data.id ||
      b.gameNumber !== data.gameNumber || ![1, 2].includes(b.innings))) return null;
  // Reject incomplete lineups and invalid innings before they reach React.
  try {
    scoreboard(data);
    return data;
  } catch {
    return null;
  }
}

export async function readScore() {
  try {
    const db = await open();
    const value = await new Promise((resolve, reject) => {
      const read = db.transaction(storeName).objectStore(storeName).get(key);
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    return validateScore(value);
  } catch {
    return null;
  }
}
