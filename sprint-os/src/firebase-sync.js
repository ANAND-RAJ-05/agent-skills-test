import { initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "firebase/auth";
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  runTransaction
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const auth = getAuth(app);

const ROOM_RE = /^[A-Z0-9]{10}$/;
const PAPER_RE = /^[a-z0-9-]{4,48}$/;
const PDF_ID_RE = /^[a-z0-9_-]{8,48}$/;
const HTTPS_URL_RE = /^https:\/\/([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}(\/[^\s"'<>]*)?$/;
const PDF_CHUNK_RAW_BYTES = 440000;
const PDF_MAX_SHARED_BYTES = 4194304;
const PDF_MAX_SHARED_COUNT = 10;
const PDF_MAX_DRIVE_META_BYTES = 41943040;
const GOOGLE_AVATAR_RE = /^https:\/\/([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+googleusercontent\.com\/.*$/;

const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write"
};

function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u ? u.uid : null,
      email: u ? u.email : null,
      emailVerified: u ? u.emailVerified : null,
      isAnonymous: u ? u.isAnonymous : null,
      tenantId: u ? u.tenantId : null,
      providerInfo: u && u.providerData
        ? u.providerData.map((p) => ({ providerId: p.providerId, email: p.email }))
        : []
    }
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  return new Error(JSON.stringify(errInfo));
}

function makeRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  const arr = new Uint8Array(10);
  window.crypto.getRandomValues(arr);
  for (let i = 0; i < 10; i++) out += chars[arr[i] % chars.length];
  return out;
}

function makePaperKey(title, qCount) {
  const slug = String(title || "cbt")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const cnt = Math.max(0, Math.min(300, parseInt(qCount, 10) || 0));
  const raw = ((slug || "paper") + "-" + cnt).replace(/-+/g, "-").slice(0, 48);
  const finalKey = raw.length >= 4 ? raw : ("cbt-" + raw).slice(0, 48);
  return PAPER_RE.test(finalKey) ? finalKey : "cbt-paper";
}

function clampNum(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function cleanStr(v, maxLen, fallback) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, maxLen);
  return /\S/.test(s) ? s : (fallback || "Student");
}

function safePhotoUrl(v) {
  const s = String(v || "").trim();
  if (!s || s.length > 300) return "";
  return GOOGLE_AVATAR_RE.test(s) ? s : "";
}

function buildStandaloneUrl() {
  const u = new URL(window.location.href);
  if (u.hostname === "127.0.0.1") u.hostname = "localhost";
  return u.toString();
}

function sanitizeQuestionsForShare(qs) {
  if (!Array.isArray(qs)) return [];
  return qs.slice(0, 60).map((it) => ({
    q: String(it && it.q || "").trim().slice(0, 2000),
    topic: String(it && it.topic || "").trim().slice(0, 120),
    options: Array.isArray(it && it.options) ? it.options.slice(0, 4).map((o) => String(o || "").slice(0, 400)) : [],
    ans: String(it && it.ans || "").trim().toUpperCase().slice(0, 32)
  })).filter((x) => x.q.length > 0);
}

const cloudState = {
  ready: false,
  user: null,
  roomCode: "",
  room: null,
  myProfile: null,
  friendUid: "",
  friendProfile: null,
  submissions: {},
  myResults: {},
  friendResults: {},
  mySharedCbts: [],
  friendSharedCbts: [],
  sharedPdfs: [],
  syncState: "signed_out",
  authFallbackUrl: "",
  lastError: "",
  onChange: null,
  onSharedCbts: null,
  onSharedPdfs: null,
  getLocalMetrics: null
};

let unsubMyProfile = null;
let unsubRoom = null;
let unsubRoomSearch = null;
let unsubFriendProfile = null;
let unsubMySubs = null;
let unsubFriendSubs = null;
let unsubMyResults = null;
let unsubMyShared = null;
let unsubFriendShared = null;
let unsubSharedPdfs = null;
const unsubFriendResults = new Map();
let pushTimer = null;
let lastPushedJson = "";
let mySubsDocs = [];
let friendSubsDocs = [];
let roomSubsAttachedFor = "";

function emit() {
  if (typeof cloudState.onChange === "function") {
    try { cloudState.onChange(getPublicState()); } catch (e) {}
  }
}

function emitSharedCbts() {
  if (typeof cloudState.onSharedCbts === "function") {
    try { cloudState.onSharedCbts(cloudState.friendSharedCbts.slice(), cloudState.mySharedCbts.slice()); } catch (e) {}
  }
}

function emitSharedPdfs() {
  if (typeof cloudState.onSharedPdfs === "function") {
    try { cloudState.onSharedPdfs(cloudState.sharedPdfs.slice()); } catch (e) {}
  }
}

function getPublicState() {
  return {
    ready: cloudState.ready,
    user: cloudState.user ? {
      uid: cloudState.user.uid,
      displayName: cloudState.user.displayName || "Student",
      photoURL: safePhotoUrl(cloudState.user.photoURL),
      email: cloudState.user.email || ""
    } : null,
    roomCode: cloudState.roomCode,
    room: cloudState.room,
    myProfile: cloudState.myProfile,
    friendUid: cloudState.friendUid,
    friendProfile: cloudState.friendProfile,
    submissions: cloudState.submissions,
    myResults: cloudState.myResults,
    friendResults: cloudState.friendResults,
    mySharedCbts: cloudState.mySharedCbts,
    friendSharedCbts: cloudState.friendSharedCbts,
    sharedPdfs: cloudState.sharedPdfs,
    syncState: cloudState.syncState,
    authFallbackUrl: cloudState.authFallbackUrl,
    lastError: cloudState.lastError
  };
}

function stopFriendResultListeners() {
  unsubFriendResults.forEach((fn) => { try { fn(); } catch (e) {} });
  unsubFriendResults.clear();
  cloudState.friendResults = {};
}

function stopFriendListeners() {
  if (unsubFriendProfile) { try { unsubFriendProfile(); } catch (e) {} unsubFriendProfile = null; }
  if (unsubFriendSubs) { try { unsubFriendSubs(); } catch (e) {} unsubFriendSubs = null; }
  if (unsubFriendShared) { try { unsubFriendShared(); } catch (e) {} unsubFriendShared = null; }
  stopFriendResultListeners();
  friendSubsDocs = [];
  cloudState.friendUid = "";
  cloudState.friendProfile = null;
  cloudState.friendSharedCbts = [];
}

function stopRoomListeners() {
  if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
  if (unsubRoom) { try { unsubRoom(); } catch (e) {} unsubRoom = null; }
  if (unsubMySubs) { try { unsubMySubs(); } catch (e) {} unsubMySubs = null; }
  if (unsubMyResults) { try { unsubMyResults(); } catch (e) {} unsubMyResults = null; }
  if (unsubMyShared) { try { unsubMyShared(); } catch (e) {} unsubMyShared = null; }
  if (unsubSharedPdfs) { try { unsubSharedPdfs(); } catch (e) {} unsubSharedPdfs = null; }
  stopFriendListeners();
  cloudState.room = null;
  cloudState.submissions = {};
  cloudState.myResults = {};
  cloudState.mySharedCbts = [];
  cloudState.sharedPdfs = [];
  mySubsDocs = [];
  roomSubsAttachedFor = "";
  emitSharedPdfs();
}

function stopAllListeners() {
  if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
  if (unsubMyProfile) { try { unsubMyProfile(); } catch (e) {} unsubMyProfile = null; }
  if (unsubRoomSearch) { try { unsubRoomSearch(); } catch (e) {} unsubRoomSearch = null; }
  stopRoomListeners();
}

function normalizeProfilePayload(uid, roomCode, raw, userObj) {
  const m = raw || {};
  const fallbackName = (userObj && userObj.displayName) ? userObj.displayName.split(" ")[0] : "Student";
  const status = ["studying", "in_cbt", "idle"].includes(m.activeStatus) ? m.activeStatus : "idle";
  const chaptersTotal = Math.round(clampNum(m.chaptersTotal || 20, 1, 30));
  const chaptersDone = Math.round(clampNum(m.chaptersDone, 0, chaptersTotal));
  const totalHours = Math.round(clampNum(m.totalHours, 0, 1000) * 10) / 10;
  const todayHours = Math.round(clampNum(m.todayHours, 0, Math.min(24, totalHours)) * 10) / 10;
  const streakDays = Math.round(clampNum(m.streakDays, 0, Math.min(30, Math.floor(totalHours / 5))));
  const streakSaved = streakDays > 0 ? Boolean(m.streakSaved) : false;
  const dppMaxMarks = Math.floor(clampNum(m.dppMaxMarks, 0, 50000) / 4) * 4;
  const dppMin = dppMaxMarks === 0 ? 0 : -Math.floor(dppMaxMarks / 4);
  const dppNetMarks = dppMaxMarks === 0 ? 0 : Math.round(clampNum(m.dppNetMarks, dppMin, dppMaxMarks));
  const dppCount = dppMaxMarks === 0 ? 0 : Math.max(1, Math.round(clampNum(m.dppCount, 1, Math.min(500, Math.floor(dppMaxMarks / 4)))));
  const dppAccuracy = dppMaxMarks === 0 ? 0 : Math.round(clampNum(m.dppAccuracy, 0, 100));
  // Blind-safe XP always auto-computed (never accepts manual override)
  const xpCalc = Math.round(totalHours * 200) + chaptersDone * 250 + Math.max(0, dppNetMarks) * 10 + dppCount * 15 + streakDays * 50;
  const xpTotal = Math.max(0, Math.min(500000, xpCalc));
  return {
    ownerId: uid,
    roomCode: ROOM_RE.test(String(roomCode || "")) ? String(roomCode) : "",
    displayName: cleanStr(m.displayName || fallbackName, 32, "Student"),
    photoUrl: safePhotoUrl(m.photoUrl || (userObj && userObj.photoURL) || ""),
    totalHours,
    todayHours,
    todayDayLabel: cleanStr(m.todayDayLabel || "Sprint OS", 32, "Sprint OS"),
    chaptersDone,
    chaptersTotal,
    dppCount,
    dppNetMarks,
    dppMaxMarks,
    dppAccuracy,
    streakDays,
    streakSaved,
    xpTotal,
    activeStatus: status,
    updatedAt: serverTimestamp()
  };
}

function rebuildSubmissionsGroup() {
  const user = cloudState.user;
  if (!user) return;
  const uid = user.uid;
  const fUid = cloudState.friendUid;
  const grouped = {};
  mySubsDocs.forEach((x) => {
    const pk = x.paperKey;
    if (!pk || x.ownerId !== uid) return;
    if (!grouped[pk]) grouped[pk] = { paperKey: pk, paperTitle: x.paperTitle || pk, mine: null, friend: null };
    grouped[pk].mine = x;
  });
  friendSubsDocs.forEach((x) => {
    const pk = x.paperKey;
    if (!pk || !fUid || x.ownerId !== fUid) return;
    if (!grouped[pk]) grouped[pk] = { paperKey: pk, paperTitle: x.paperTitle || pk, mine: null, friend: null };
    grouped[pk].friend = x;
  });
  cloudState.submissions = grouped;
  reconcileFriendResultListeners();
}

function reconcileFriendResultListeners() {
  const user = cloudState.user;
  const rc = cloudState.roomCode;
  const fUid = cloudState.friendUid;
  if (!user || !rc || !fUid) {
    stopFriendResultListeners();
    return;
  }
  const unlockedKeys = new Set();
  Object.keys(cloudState.submissions).forEach((pk) => {
    const entry = cloudState.submissions[pk];
    if (entry && entry.mine && entry.friend) unlockedKeys.add(pk);
  });

  Array.from(unsubFriendResults.keys()).forEach((pk) => {
    if (!unlockedKeys.has(pk)) {
      try { unsubFriendResults.get(pk)(); } catch (e) {}
      unsubFriendResults.delete(pk);
      delete cloudState.friendResults[pk];
    }
  });

  unlockedKeys.forEach((pk) => {
    if (unsubFriendResults.has(pk)) return;
    const docId = `${rc}__${pk}__${fUid}`;
    const ref = doc(db, "cbtResults", docId);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) cloudState.friendResults[pk] = snap.data();
        else delete cloudState.friendResults[pk];
        emit();
      },
      (err) => {
        unsubFriendResults.delete(pk);
        if (err && err.code === "permission-denied") return;
        handleFirestoreError(err, OperationType.GET, "cbtResults/" + docId);
      }
    );
    unsubFriendResults.set(pk, unsub);
  });
}

function attachFriendListeners(roomCode, fUid) {
  if (cloudState.friendUid === fUid && unsubFriendProfile && unsubFriendSubs && unsubFriendShared) return;
  stopFriendListeners();
  cloudState.friendUid = fUid || "";
  rebuildSubmissionsGroup();
  if (!fUid) { emit(); return; }

  const ref = doc(db, "profiles", fUid);
  unsubFriendProfile = onSnapshot(
    ref,
    (snap) => {
      cloudState.friendProfile = snap.exists() ? snap.data() : null;
      emit();
    },
    (err) => {
      if (err && err.code === "permission-denied") {
        cloudState.friendProfile = null;
        emit();
        return;
      }
      cloudState.lastError = "Unable to load friend profile";
      handleFirestoreError(err, OperationType.GET, "profiles/" + fUid);
      emit();
    }
  );

  const fSubsQ = query(
    collection(db, "cbtSubmissions"),
    where("roomCode", "==", roomCode),
    where("ownerId", "==", fUid),
    limit(50)
  );
  unsubFriendSubs = onSnapshot(
    fSubsQ,
    { includeMetadataChanges: true },
    (snap) => {
      const next = [];
      snap.forEach((d) => {
        if (!d.metadata.hasPendingWrites) next.push(d.data());
      });
      friendSubsDocs = next;
      rebuildSubmissionsGroup();
      emit();
    },
    (err) => {
      if (err && err.code === "permission-denied") return;
      handleFirestoreError(err, OperationType.LIST, "cbtSubmissions");
    }
  );

  // Auto-receive parsed CBT papers uploaded by the friend inside this Duo Room
  const fSharedQ = query(
    collection(db, "sharedCbts"),
    where("roomCode", "==", roomCode),
    where("ownerId", "==", fUid),
    limit(30)
  );
  unsubFriendShared = onSnapshot(
    fSharedQ,
    { includeMetadataChanges: true },
    (snap) => {
      const list = [];
      snap.forEach((d) => {
        if (!d.metadata.hasPendingWrites) list.push(d.data());
      });
      cloudState.friendSharedCbts = list;
      emitSharedCbts();
      emit();
    },
    (err) => {
      if (err && err.code === "permission-denied") return;
      handleFirestoreError(err, OperationType.LIST, "sharedCbts");
    }
  );
}

function attachRoomChildListeners(roomCode, uid) {
  if (roomSubsAttachedFor === roomCode) return;
  roomSubsAttachedFor = roomCode;

  if (unsubMySubs) { try { unsubMySubs(); } catch (e) {} unsubMySubs = null; }
  if (unsubMyResults) { try { unsubMyResults(); } catch (e) {} unsubMyResults = null; }
  if (unsubMyShared) { try { unsubMyShared(); } catch (e) {} unsubMyShared = null; }
  if (unsubSharedPdfs) { try { unsubSharedPdfs(); } catch (e) {} unsubSharedPdfs = null; }

  const mySubsQ = query(
    collection(db, "cbtSubmissions"),
    where("roomCode", "==", roomCode),
    where("ownerId", "==", uid),
    limit(50)
  );
  unsubMySubs = onSnapshot(
    mySubsQ,
    { includeMetadataChanges: true },
    (snap) => {
      const next = [];
      snap.forEach((d) => {
        if (!d.metadata.hasPendingWrites) next.push(d.data());
      });
      mySubsDocs = next;
      rebuildSubmissionsGroup();
      emit();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, "cbtSubmissions");
    }
  );

  const myResQ = query(
    collection(db, "cbtResults"),
    where("roomCode", "==", roomCode),
    where("ownerId", "==", uid),
    limit(50)
  );
  unsubMyResults = onSnapshot(
    myResQ,
    { includeMetadataChanges: true },
    (snap) => {
      const map = {};
      snap.forEach((d) => {
        const x = d.data();
        if (x.paperKey && !d.metadata.hasPendingWrites) map[x.paperKey] = x;
      });
      cloudState.myResults = map;
      emit();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, "cbtResults");
    }
  );

  const mySharedQ = query(
    collection(db, "sharedCbts"),
    where("roomCode", "==", roomCode),
    where("ownerId", "==", uid),
    limit(30)
  );
  unsubMyShared = onSnapshot(
    mySharedQ,
    { includeMetadataChanges: true },
    (snap) => {
      const list = [];
      snap.forEach((d) => {
        if (!d.metadata.hasPendingWrites) list.push(d.data());
      });
      cloudState.mySharedCbts = list;
      emitSharedCbts();
      emit();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, "sharedCbts");
    }
  );

  const sharedPdfsQ = query(
    collection(db, "duoRooms", roomCode, "sharedPdfs"),
    orderBy("createdAt", "desc"),
    limit(PDF_MAX_SHARED_COUNT)
  );
  unsubSharedPdfs = onSnapshot(
    sharedPdfsQ,
    (snap) => {
      const list = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data && data.pdfId) {
          const ts = data.createdAt && typeof data.createdAt.toMillis === "function" ? data.createdAt.toMillis() : 0;
          list.push(Object.assign({}, data, { createdAtMs: ts }));
        }
      });
      list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      cloudState.sharedPdfs = list;
      emitSharedPdfs();
      emit();
    },
    (err) => {
      if (err && err.code === "permission-denied") return;
      handleFirestoreError(err, OperationType.LIST, "duoRooms/" + roomCode + "/sharedPdfs");
    }
  );
}

function attachRoomListeners(roomCode) {
  if (!cloudState.user) return;
  if (!roomCode || !ROOM_RE.test(roomCode)) {
    stopRoomListeners();
    cloudState.roomCode = "";
    emit();
    return;
  }
  if (cloudState.roomCode === roomCode && unsubRoom) return;
  stopRoomListeners();
  cloudState.roomCode = roomCode;

  const uid = cloudState.user.uid;
  const roomRef = doc(db, "duoRooms", roomCode);
  unsubRoom = onSnapshot(
    roomRef,
    (snap) => {
      if (!snap.exists()) {
        stopRoomListeners();
        cloudState.roomCode = "";
        emit();
        return;
      }
      const data = snap.data();
      const members = Array.isArray(data.memberUids) ? data.memberUids : [];
      if (data.closed === true || !members.includes(uid)) {
        stopRoomListeners();
        cloudState.roomCode = "";
        emit();
        return;
      }
      cloudState.room = data;
      attachRoomChildListeners(roomCode, uid);
      const partner = members.find((m) => m !== uid) || "";
      attachFriendListeners(roomCode, partner);
      emit();
    },
    (err) => {
      cloudState.lastError = "Room sync failed";
      handleFirestoreError(err, OperationType.GET, "duoRooms/" + roomCode);
      emit();
    }
  );
}

async function pushProfileImmediate(rawMetrics, overrideRoomCode) {
  const user = cloudState.user;
  if (!user) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    cloudState.syncState = "offline";
    emit();
    return;
  }
  const rc = overrideRoomCode !== undefined ? overrideRoomCode : cloudState.roomCode;
  const payload = normalizeProfilePayload(user.uid, rc, rawMetrics, user);
  const sig = JSON.stringify(Object.assign({}, payload, { updatedAt: null }));
  if (sig === lastPushedJson && overrideRoomCode === undefined) return;
  const path = "profiles/" + user.uid;
  try {
    await setDoc(doc(db, "profiles", user.uid), payload);
    lastPushedJson = sig;
    cloudState.syncState = "synced";
    cloudState.lastError = "";
    emit();
  } catch (err) {
    cloudState.syncState = "error";
    cloudState.lastError = "Profile sync error";
    emit();
    throw handleFirestoreError(err, OperationType.WRITE, path);
  }
}

function scheduleProfilePush(rawMetrics) {
  if (!cloudState.user) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushProfileImmediate(rawMetrics).catch(() => {});
  }, 800);
}

async function signIn() {
  cloudState.authFallbackUrl = "";
  cloudState.lastError = "";
  const standaloneUrl = buildStandaloneUrl();
  if (window.location.hostname === "127.0.0.1") {
    window.location.replace(standaloneUrl);
    return null;
  }
  if (window.self !== window.top) {
    cloudState.authFallbackUrl = standaloneUrl;
    cloudState.lastError = "Open in a browser tab to sign in with Google.";
    emit();
    return null;
  }
  try {
    cloudState.syncState = "connecting";
    emit();
    const res = await signInWithPopup(auth, new GoogleAuthProvider());
    return res.user;
  } catch (err) {
    const code = err && err.code ? err.code : "";
    if (
      code === "auth/popup-blocked" ||
      code === "auth/popup-closed-by-user" ||
      code === "auth/cancelled-popup-request" ||
      code === "auth/unauthorized-domain"
    ) {
      cloudState.authFallbackUrl = standaloneUrl;
      cloudState.lastError = code === "auth/unauthorized-domain"
        ? "Sign-in domain still propagating (wait ~60s and reload)."
        : "Popup blocked or closed. Tap Open in Browser to Sign In.";
    } else {
      cloudState.lastError = (err && err.message) ? String(err.message).slice(0, 120) : "Sign-in failed";
    }
    cloudState.syncState = "signed_out";
    emit();
    return null;
  }
}

async function signOutUser() {
  stopAllListeners();
  await signOut(auth);
  cloudState.user = null;
  cloudState.myProfile = null;
  cloudState.roomCode = "";
  cloudState.syncState = "signed_out";
  cloudState.lastError = "";
  lastPushedJson = "";
  emit();
}

async function leaveRoomInternal() {
  const user = auth.currentUser;
  const rc = cloudState.roomCode;
  if (!user || !rc) return;
  const uid = user.uid;

  const roomRef = doc(db, "duoRooms", rc);
  const localM = typeof cloudState.getLocalMetrics === "function" ? cloudState.getLocalMetrics() : {};
  const clearedProfile = normalizeProfilePayload(uid, "", localM, user);

  stopRoomListeners();
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (snap.exists() && snap.data().closed !== true) {
        const data = snap.data();
        if (Array.isArray(data.memberUids) && data.memberUids.includes(uid)) {
          const members = data.memberUids.filter((m) => m !== uid);
          if (!members.length) {
            tx.update(roomRef, {
              memberUids: [],
              memberNames: {},
              closed: true,
              updatedAt: serverTimestamp()
            });
          } else {
            const nextNames = Object.assign({}, data.memberNames || {});
            delete nextNames[uid];
            tx.update(roomRef, {
              memberUids: members,
              memberNames: nextNames,
              closed: false,
              updatedAt: serverTimestamp()
            });
          }
        }
      }
      tx.set(doc(db, "profiles", uid), clearedProfile);
    });
    cloudState.roomCode = "";
    cloudState.room = null;
    lastPushedJson = JSON.stringify(Object.assign({}, clearedProfile, { updatedAt: null }));
  } catch (err) {
    attachRoomListeners(rc);
    throw handleFirestoreError(err, OperationType.UPDATE, "duoRooms/" + rc);
  }
  emit();
}

async function renameInRoom(displayName, rawMetrics) {
  const user = auth.currentUser;
  if (!user) return false;
  const shortName = cleanStr(displayName || user.displayName || "Student", 32, "Student");
  const uid = user.uid;
  const rc = cloudState.roomCode;
  const metrics = Object.assign({}, rawMetrics || (typeof cloudState.getLocalMetrics === "function" ? cloudState.getLocalMetrics() : {}));
  metrics.displayName = shortName;

  if (!rc) {
    await pushProfileImmediate(metrics, "");
    return true;
  }

  const profilePayload = normalizeProfilePayload(uid, rc, metrics, user);
  const roomRef = doc(db, "duoRooms", rc);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (snap.exists() && snap.data().closed !== true) {
        const data = snap.data();
        if (Array.isArray(data.memberUids) && data.memberUids.includes(uid)) {
          const nextNames = Object.assign({}, data.memberNames || {});
          nextNames[uid] = shortName;
          tx.update(roomRef, {
            memberNames: nextNames,
            updatedAt: serverTimestamp()
          });
        }
      }
      tx.set(doc(db, "profiles", uid), profilePayload);
    });
    if (cloudState.room) {
      cloudState.room = Object.assign({}, cloudState.room, {
        memberNames: Object.assign({}, cloudState.room.memberNames || {}, { [uid]: shortName })
      });
    }
    lastPushedJson = JSON.stringify(Object.assign({}, profilePayload, { updatedAt: null }));
    cloudState.syncState = "synced";
    emit();
    return true;
  } catch (err) {
    throw handleFirestoreError(err, OperationType.UPDATE, "duoRooms/" + rc);
  }
}

async function createRoom(displayName) {
  let user = auth.currentUser;
  if (!user) user = await signIn();
  if (!user) throw new Error("Sign in required");
  if (cloudState.roomCode) await leaveRoomInternal();

  const uid = user.uid;
  const shortName = cleanStr(displayName || user.displayName || "Student", 32, "Student");

  for (let attempt = 0; attempt < 4; attempt++) {
    const code = makeRoomCode();
    const roomRef = doc(db, "duoRooms", code);
    try {
      const existing = await getDoc(roomRef);
      if (existing.exists()) continue;
      const memberNames = {};
      memberNames[uid] = shortName;
      const localM = typeof cloudState.getLocalMetrics === "function" ? cloudState.getLocalMetrics() : {};
      localM.displayName = shortName;
      const profilePayload = normalizeProfilePayload(uid, code, localM, user);

      const batch = writeBatch(db);
      batch.set(roomRef, {
        ownerId: uid,
        roomCode: code,
        memberUids: [uid],
        memberNames,
        closed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      batch.set(doc(db, "profiles", uid), profilePayload);
      await batch.commit();
      cloudState.room = {
        ownerId: uid,
        roomCode: code,
        memberUids: [uid],
        memberNames,
        closed: false
      };
      lastPushedJson = JSON.stringify(Object.assign({}, profilePayload, { updatedAt: null }));
      attachRoomListeners(code);
      return code;
    } catch (err) {
      const ec = err && err.code ? err.code : "";
      if ((ec === "already-exists" || ec === "permission-denied") && attempt < 3) continue;
      throw handleFirestoreError(err, OperationType.WRITE, "duoRooms/" + code);
    }
  }
  throw new Error("Could not generate unique room code. Retry.");
}

async function joinRoom(rawCode, displayName) {
  let user = auth.currentUser;
  if (!user) user = await signIn();
  if (!user) throw new Error("Sign in required");
  const code = String(rawCode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!ROOM_RE.test(code)) {
    throw new Error("Enter a valid 10-character room code.");
  }
  if (cloudState.roomCode && cloudState.roomCode !== code) {
    await leaveRoomInternal();
  }
  const uid = user.uid;
  const shortName = cleanStr(displayName || user.displayName || "Student", 32, "Student");
  const roomRef = doc(db, "duoRooms", code);
  let snap;
  try {
    snap = await getDoc(roomRef);
  } catch (err) {
    throw handleFirestoreError(err, OperationType.GET, "duoRooms/" + code);
  }
  if (!snap.exists()) throw new Error("Room code not found.");
  const data = snap.data();
  if (data.closed === true) throw new Error("This room has been closed.");
  const members = Array.isArray(data.memberUids) ? data.memberUids.slice() : [];
  const nextNames = Object.assign({}, data.memberNames || {});
  const localM = typeof cloudState.getLocalMetrics === "function" ? cloudState.getLocalMetrics() : {};
  localM.displayName = shortName;
  const profilePayload = normalizeProfilePayload(uid, code, localM, user);

  const batch = writeBatch(db);
  if (!members.includes(uid)) {
    if (members.length >= 2) throw new Error("Room is full (2/2 members already).");
    members.push(uid);
    nextNames[uid] = shortName;
    batch.update(roomRef, {
      memberUids: members,
      memberNames: nextNames,
      updatedAt: serverTimestamp()
    });
  } else {
    nextNames[uid] = shortName;
    batch.update(roomRef, {
      memberNames: nextNames,
      updatedAt: serverTimestamp()
    });
  }
  batch.set(doc(db, "profiles", uid), profilePayload);
  try {
    await batch.commit();
  } catch (err) {
    throw handleFirestoreError(err, OperationType.UPDATE, "duoRooms/" + code);
  }
  cloudState.room = Object.assign({}, data, {
    memberUids: members,
    memberNames: nextNames
  });
  lastPushedJson = JSON.stringify(Object.assign({}, profilePayload, { updatedAt: null }));
  attachRoomListeners(code);
  return code;
}

async function leaveRoom() {
  return leaveRoomInternal();
}

async function pushSharedCbt(exam) {
  const user = auth.currentUser;
  const rc = cloudState.roomCode;
  if (!user || !rc) return { ok: false, reason: "no_room" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
  const qs = sanitizeQuestionsForShare(exam && exam.questions);
  if (!qs.length) return { ok: false, reason: "empty" };
  const questionsJson = JSON.stringify(qs);
  if (new TextEncoder().encode(questionsJson).length > 200000) return { ok: false, reason: "too_large" };

  const uid = user.uid;
  const title = cleanStr(exam.title, 80, "CBT Paper");
  const pk = makePaperKey(title, qs.length);
  const alreadyMine = cloudState.mySharedCbts.some((s) => s.paperKey === pk);
  const alreadyFriend = cloudState.friendSharedCbts.some((s) => s.paperKey === pk);
  if (alreadyMine || alreadyFriend) {
    return {
      ok: true,
      paperKey: pk,
      roomCode: rc,
      alreadyShared: true,
      byFriend: alreadyFriend && !alreadyMine
    };
  }

  const docId = `${rc}__${pk}__${uid}`;
  const ref = doc(db, "sharedCbts", docId);
  const roomName = cloudState.room && cloudState.room.memberNames && cloudState.room.memberNames[uid];
  const ownerName = cleanStr(roomName || user.displayName || "Student", 32, "Student");

  try {
    await setDoc(ref, {
      ownerId: uid,
      ownerName,
      roomCode: rc,
      paperKey: pk,
      title,
      durationMin: Math.round(clampNum(exam.durationMin || 60, 10, 240)),
      negMark: Math.round(clampNum(exam.negMark, 0, 2)),
      autoSubmitViol: Boolean(exam.autoSubmitViol),
      qCount: qs.length,
      questionsJson,
      createdAt: serverTimestamp()
    });
    return { ok: true, paperKey: pk, roomCode: rc, alreadyShared: false, byFriend: false };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, "sharedCbts/" + docId);
    return { ok: false, reason: "error" };
  }
}

async function deleteSharedCbt(paperKey, roomCodeOverride) {
  const user = auth.currentUser;
  const rc = roomCodeOverride && ROOM_RE.test(roomCodeOverride) ? roomCodeOverride : cloudState.roomCode;
  if (!user || !rc || !PAPER_RE.test(String(paperKey || ""))) return false;
  if (rc !== cloudState.roomCode) return false;
  try {
    await deleteDoc(doc(db, "sharedCbts", `${rc}__${paperKey}__${user.uid}`));
    return true;
  } catch (err) {
    return false;
  }
}

async function pushCbtResult(result) {
  const user = auth.currentUser;
  const rc = cloudState.roomCode;
  if (!user || !rc) return { ok: false, reason: "no_room" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
  const uid = user.uid;
  const pk = (result.paperKey && PAPER_RE.test(String(result.paperKey)))
    ? String(result.paperKey)
    : makePaperKey(result.title, result.qCount);
  if (cloudState.myResults[pk]) {
    return { ok: false, reason: "already_locked" };
  }
  const docId = `${rc}__${pk}__${uid}`;
  const title = cleanStr(result.title, 80, "CBT Paper");

  const correct = Math.round(clampNum(result.correct, 0, 300));
  const wrong = Math.round(clampNum(result.wrong, 0, 300));
  const skipped = Math.round(clampNum(result.skipped, 0, 300));
  if (correct + wrong + skipped === 0) return { ok: false, reason: "empty" };
  const negMark = Math.round(clampNum(result.negMark, 0, 2));
  const maxScore = (correct + wrong + skipped) * 4;
  const netScore = correct * 4 - wrong * negMark;
  const att = correct + wrong;
  const accuracy = att ? Math.round((correct / att) * 100) : 0;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, "cbtSubmissions", docId), {
      ownerId: uid,
      roomCode: rc,
      paperKey: pk,
      paperTitle: title,
      submittedAt: serverTimestamp()
    });
    batch.set(doc(db, "cbtResults", docId), {
      ownerId: uid,
      roomCode: rc,
      paperKey: pk,
      paperTitle: title,
      netScore,
      maxScore: Math.max(4, maxScore),
      correct,
      wrong,
      skipped,
      accuracy,
      timeUsedSec: Math.round(clampNum(result.timeUsedSec, 0, 21600)),
      violations: Math.round(clampNum(result.violations, 0, 99)),
      negMark,
      submittedAt: serverTimestamp()
    });
    await batch.commit();
    reconcileFriendResultListeners();
    return { ok: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, "cbtResults/" + docId);
    return { ok: false, reason: "error" };
  }
}

function hasPdfMagicHeader(bytes) {
  return bytes && bytes.length >= 5
    && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44
    && bytes[3] === 0x46 && bytes[4] === 0x2d; // "%PDF-"
}

function bytesToBase64(bytes) {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function computeSha256Hex(arrayBuffer) {
  const buf = await window.crypto.subtle.digest("SHA-256", arrayBuffer);
  const arr = new Uint8Array(buf);
  let hex = "";
  for (let i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, "0");
  return hex;
}

function makePdfId(title) {
  const slug = String(title || "sheet")
    .toLowerCase()
    .replace(/\.pdf$/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 22) || "sheet";
  const rand = new Uint8Array(4);
  window.crypto.getRandomValues(rand);
  let suf = "";
  for (let i = 0; i < rand.length; i++) suf += rand[i].toString(16).padStart(2, "0");
  const id = `${slug}-${Date.now().toString(36).slice(-6)}-${suf}`.slice(0, 48);
  return PDF_ID_RE.test(id) ? id : ("pdf-" + Date.now().toString(36) + "-" + suf).slice(0, 48);
}

async function cleanupFailedPdfUpload(rc, pdfId, writtenChunkCount) {
  for (let i = 0; i < writtenChunkCount; i++) {
    try { await deleteDoc(doc(db, "duoRooms", rc, "sharedPdfs", pdfId, "chunks", String(i))); } catch (e) {}
  }
  try { await deleteDoc(doc(db, "duoRooms", rc, "sharedPdfs", pdfId)); } catch (e) {}
}

async function uploadSharedPdf(meta, rawBuffer, onProgress) {
  const user = auth.currentUser;
  const rc = cloudState.roomCode;
  if (!user || !rc) return { ok: false, reason: "no_room" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
  if ((cloudState.sharedPdfs || []).length >= PDF_MAX_SHARED_COUNT) {
    return { ok: false, reason: "room_limit" };
  }
  const bytes = rawBuffer instanceof Uint8Array ? rawBuffer : new Uint8Array(rawBuffer || 0);
  if (!hasPdfMagicHeader(bytes)) return { ok: false, reason: "invalid_pdf" };
  if (bytes.byteLength <= 0 || bytes.byteLength > PDF_MAX_SHARED_BYTES) {
    return { ok: false, reason: "too_large" };
  }

  const chunkCount = Math.ceil(bytes.byteLength / PDF_CHUNK_RAW_BYTES);
  if (chunkCount < 1 || chunkCount > PDF_MAX_SHARED_COUNT) return { ok: false, reason: "too_large" };

  const uid = user.uid;
  const roomName = cloudState.room && cloudState.room.memberNames && cloudState.room.memberNames[uid];
  const uploadedByName = cleanStr(roomName || user.displayName || "Student", 32, "Student");
  const title = cleanStr(meta && meta.title, 100, "Revision Sheet");
  const chapter = cleanStr(meta && meta.chapter, 48, "general");
  const chapterLabel = cleanStr(meta && meta.chapterLabel, 64, "General");
  const pdfId = (meta && meta.pdfId && PDF_ID_RE.test(meta.pdfId)) ? meta.pdfId : makePdfId(title);
  const checksum = await computeSha256Hex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

  const metaRef = doc(db, "duoRooms", rc, "sharedPdfs", pdfId);
  let writtenChunks = 0;
  try {
    if (typeof onProgress === "function") onProgress(0, chunkCount, "Saving details…");
    await setDoc(metaRef, {
      pdfId,
      roomCode: rc,
      title,
      chapter,
      chapterLabel,
      uploadedBy: uid,
      uploadedByName,
      sizeBytes: bytes.byteLength,
      checksum,
      chunkCount,
      driveLink: "",
      createdAt: serverTimestamp()
    });

    for (let i = 0; i < chunkCount; i++) {
      const start = i * PDF_CHUNK_RAW_BYTES;
      const slice = bytes.subarray(start, Math.min(bytes.byteLength, start + PDF_CHUNK_RAW_BYTES));
      const b64 = bytesToBase64(slice);
      await setDoc(doc(db, "duoRooms", rc, "sharedPdfs", pdfId, "chunks", String(i)), {
        pdfId,
        roomCode: rc,
        uploadedBy: uid,
        index: i,
        data: b64,
        sizeBytes: slice.byteLength,
        createdAt: serverTimestamp()
      });
      writtenChunks++;
      if (typeof onProgress === "function") onProgress(i + 1, chunkCount, `Syncing part ${i + 1} of ${chunkCount}…`);
    }

    return {
      ok: true,
      pdfId,
      roomCode: rc,
      checksum,
      sizeBytes: bytes.byteLength,
      chunkCount,
      uploadedBy: uid,
      uploadedByName
    };
  } catch (err) {
    await cleanupFailedPdfUpload(rc, pdfId, writtenChunks);
    handleFirestoreError(err, OperationType.WRITE, "duoRooms/" + rc + "/sharedPdfs/" + pdfId);
    return { ok: false, reason: "error" };
  }
}

async function sharePdfDriveLink(meta) {
  const user = auth.currentUser;
  const rc = cloudState.roomCode;
  if (!user || !rc) return { ok: false, reason: "no_room" };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, reason: "offline" };
  if ((cloudState.sharedPdfs || []).length >= PDF_MAX_SHARED_COUNT) {
    return { ok: false, reason: "room_limit" };
  }
  const link = String(meta && meta.driveLink || "").trim();
  if (!link || link.length > 400 || !HTTPS_URL_RE.test(link)) {
    return { ok: false, reason: "invalid_link" };
  }
  const uid = user.uid;
  const roomName = cloudState.room && cloudState.room.memberNames && cloudState.room.memberNames[uid];
  const uploadedByName = cleanStr(roomName || user.displayName || "Student", 32, "Student");
  const title = cleanStr(meta && meta.title, 100, "Large Revision PDF");
  const chapter = cleanStr(meta && meta.chapter, 48, "general");
  const chapterLabel = cleanStr(meta && meta.chapterLabel, 64, "General");
  const pdfId = (meta && meta.pdfId && PDF_ID_RE.test(meta.pdfId)) ? meta.pdfId : makePdfId(title);
  const sizeBytes = Math.round(clampNum(meta && meta.sizeBytes || 1, 1, PDF_MAX_DRIVE_META_BYTES));
  const checksum = (meta && meta.checksum && /^[a-f0-9]{16,64}$/.test(meta.checksum))
    ? meta.checksum
    : "0000000000000000";

  try {
    await setDoc(doc(db, "duoRooms", rc, "sharedPdfs", pdfId), {
      pdfId,
      roomCode: rc,
      title,
      chapter,
      chapterLabel,
      uploadedBy: uid,
      uploadedByName,
      sizeBytes,
      checksum,
      chunkCount: 0,
      driveLink: link,
      createdAt: serverTimestamp()
    });
    return { ok: true, pdfId, roomCode: rc, uploadedBy: uid, uploadedByName, driveLink: link };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, "duoRooms/" + rc + "/sharedPdfs/" + pdfId);
    return { ok: false, reason: "error" };
  }
}

async function downloadSharedPdf(pdfId, chunkCount, expectedChecksum, onProgress) {
  const user = auth.currentUser;
  const rc = cloudState.roomCode;
  if (!user || !rc || !PDF_ID_RE.test(String(pdfId || ""))) {
    return { ok: false, reason: "no_room" };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, reason: "offline" };
  }
  const expected = Math.max(0, Math.min(PDF_MAX_SHARED_COUNT, parseInt(chunkCount, 10) || 0));
  if (expected === 0) return { ok: false, reason: "drive_only" };

  try {
    if (typeof onProgress === "function") onProgress(0, expected, "Downloading shared sheet…");
    const snap = await getDocs(query(collection(db, "duoRooms", rc, "sharedPdfs", pdfId, "chunks"), limit(PDF_MAX_SHARED_COUNT)));
    const parts = [];
    snap.forEach((d) => {
      const data = d.data();
      if (data && typeof data.data === "string" && typeof data.index === "number") {
        parts.push(data);
      }
    });
    if (parts.length < expected) {
      return { ok: false, reason: "incomplete" };
    }
    parts.sort((a, b) => a.index - b.index);
    const decoded = [];
    let totalLen = 0;
    for (let i = 0; i < expected; i++) {
      if (!parts[i] || parts[i].index !== i) return { ok: false, reason: "incomplete" };
      const u8 = base64ToBytes(parts[i].data);
      decoded.push(u8);
      totalLen += u8.byteLength;
      if (typeof onProgress === "function") onProgress(i + 1, expected, `Loading part ${i + 1} of ${expected}…`);
    }
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (let i = 0; i < decoded.length; i++) {
      merged.set(decoded[i], offset);
      offset += decoded[i].byteLength;
    }
    if (!hasPdfMagicHeader(merged)) return { ok: false, reason: "invalid_pdf" };
    const actualChecksum = await computeSha256Hex(merged.buffer);
    if (!expectedChecksum || !/^[a-f0-9]{64}$/.test(expectedChecksum) || actualChecksum !== expectedChecksum) {
      return { ok: false, reason: "checksum_mismatch" };
    }
    return { ok: true, buffer: merged.buffer, checksum: actualChecksum, sizeBytes: totalLen };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, "duoRooms/" + rc + "/sharedPdfs/" + pdfId + "/chunks");
    return { ok: false, reason: "error" };
  }
}

async function deleteSharedPdf(pdfId, roomCodeOverride) {
  const user = auth.currentUser;
  const rc = roomCodeOverride && ROOM_RE.test(roomCodeOverride) ? roomCodeOverride : cloudState.roomCode;
  if (!user || !rc || !PDF_ID_RE.test(String(pdfId || ""))) return false;
  if (rc !== cloudState.roomCode) return false;
  const entry = (cloudState.sharedPdfs || []).find((p) => p && p.pdfId === pdfId);
  if (!entry) return false;
  const members = (cloudState.room && Array.isArray(cloudState.room.memberUids)) ? cloudState.room.memberUids : [];
  const uploaderStillInRoom = members.includes(entry.uploadedBy);
  if (entry.uploadedBy !== user.uid && uploaderStillInRoom) return false;

  try {
    const cSnap = await getDocs(query(collection(db, "duoRooms", rc, "sharedPdfs", pdfId, "chunks"), limit(PDF_MAX_SHARED_COUNT)));
    const dels = [];
    cSnap.forEach((d) => dels.push(deleteDoc(d.ref)));
    if (dels.length) await Promise.all(dels);
    await deleteDoc(doc(db, "duoRooms", rc, "sharedPdfs", pdfId));
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, "duoRooms/" + rc + "/sharedPdfs/" + pdfId);
    return false;
  }
}

function initCloud(opts) {
  cloudState.onChange = opts && opts.onChange;
  cloudState.onSharedCbts = opts && opts.onSharedCbts;
  cloudState.onSharedPdfs = opts && opts.onSharedPdfs;
  cloudState.getLocalMetrics = opts && opts.getLocalMetrics;

  window.addEventListener("online", () => {
    if (cloudState.user && typeof cloudState.getLocalMetrics === "function") {
      pushProfileImmediate(cloudState.getLocalMetrics()).catch(() => {});
    }
  });
  window.addEventListener("offline", () => {
    if (cloudState.user) { cloudState.syncState = "offline"; emit(); }
  });

  onAuthStateChanged(auth, (user) => {
    stopAllListeners();
    cloudState.user = user || null;
    cloudState.ready = true;
    lastPushedJson = "";
    if (!user) {
      cloudState.myProfile = null;
      cloudState.roomCode = "";
      cloudState.syncState = "signed_out";
      emit();
      return;
    }

    cloudState.syncState = navigator.onLine === false ? "offline" : "connecting";
    emit();

    const pRef = doc(db, "profiles", user.uid);
    unsubMyProfile = onSnapshot(
      pRef,
      (snap) => {
        if (!snap.exists()) {
          const initM = typeof cloudState.getLocalMetrics === "function" ? cloudState.getLocalMetrics() : {};
          pushProfileImmediate(initM, "").catch(() => {});
          return;
        }
        const data = snap.data();
        cloudState.myProfile = data;
        cloudState.syncState = navigator.onLine === false ? "offline" : "synced";
        if (data.roomCode && ROOM_RE.test(data.roomCode)) {
          attachRoomListeners(data.roomCode);
        } else if (cloudState.roomCode) {
          stopRoomListeners();
          cloudState.roomCode = "";
        }
        emit();
      },
      (err) => {
        cloudState.syncState = "error";
        cloudState.lastError = "Profile listener error";
        handleFirestoreError(err, OperationType.GET, "profiles/" + user.uid);
        emit();
      }
    );

    const roomQ = query(collection(db, "duoRooms"), where("memberUids", "array-contains", user.uid), limit(5));
    unsubRoomSearch = onSnapshot(
      roomQ,
      (snap) => {
        if (cloudState.roomCode) return;
        snap.forEach((d) => {
          const data = d.data();
          if (data && !data.closed && data.roomCode && ROOM_RE.test(data.roomCode) && !cloudState.roomCode) {
            attachRoomListeners(data.roomCode);
          }
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, "duoRooms");
      }
    );
  });
}

window.SprintCloud = {
  init: initCloud,
  getState: getPublicState,
  signIn,
  signOut: signOutUser,
  createRoom,
  joinRoom,
  leaveRoom,
  renameInRoom,
  pushProfile: scheduleProfilePush,
  pushProfileNow: pushProfileImmediate,
  pushSharedCbt,
  deleteSharedCbt,
  pushCbtResult,
  uploadSharedPdf,
  sharePdfDriveLink,
  downloadSharedPdf,
  deleteSharedPdf,
  makePdfId,
  computeSha256Hex,
  PDF_MAX_SHARED_BYTES,
  PDF_MAX_SHARED_COUNT,
  makePaperKey,
  sanitizeQuestionsForShare
};
