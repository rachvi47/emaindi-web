import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  signInWithCustomToken,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

/* ------------------------------------------------------------------------------------------
   SETTINGS: change these first
   ------------------------------------------------------------------------------------------ */
const CONFIG = {
  // Your backend. Local test: "http://localhost:8080". Live: your Render address, no slash at the end.
  API_BASE: "https://emaindi-backend.onrender.com",

  // Page to open after a successful login (the next page we build).
  HOME_PAGE: "home.html",

  // The phone app reads this text from the QR code: PREFIX + session id.
  QR_PREFIX: "emaindi-link:",

  POLL_MS: 2000,            // how often the page asks "has the phone scanned it yet?"
  DEFAULT_LIFETIME_S: 120,  // used when the server does not say how long a code lives

  // Firebase web app settings (Firebase console -> Project settings -> Your apps -> Web app).
  firebase: {
     apiKey: "AIzaSyCUFwqarAkDkMT9kOXsO0ClqwMEqtud-Uo",
  authDomain: "emaindi-dae93.firebaseapp.com",
  projectId: "emaindi-dae93",
  storageBucket: "emaindi-dae93.firebasestorage.app",
  messagingSenderId: "1093520764819",
  appId: "1:1093520764819:web:2509db185aa2da7540c266",
  measurementId: "G-Z9640GTGZS"  },
};

/* ------------------------------------------------------------------------------------------
   What this page expects from the backend (POST, JSON in, JSON out):

   POST /link/start
     -> 200 { "ok": true, "session": "<id>", "secret": "<private value for this page>", "expires_in": 120 }

   POST /link/claim   body { "session": "<id>", "secret": "<secret>" }
     -> 200 { "ok": true, "status": "pending" }                           the phone has not scanned yet
     -> 200 { "ok": true, "status": "approved", "firebase_token": "..." } the phone scanned: sign in now
     -> 404 / 410 (or any 4xx)                                            code expired or not valid
   ------------------------------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const els = {
  box: $("qr-box"),
  qr: $("qr"),
  spinner: $("spinner"),
  overlay: $("overlay"),
  overlayText: $("overlay-text"),
  retry: $("retry"),
  status: $("status"),
};

let run = 0;          // number of the current attempt: older attempts stop when this changes
let auth = null;
let started = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle("error", isError);
}

function showOverlay(text, buttonLabel) {
  els.overlayText.textContent = text;
  els.retry.textContent = buttonLabel;
  els.overlay.hidden = false;
  els.box.classList.add("stale");
  els.spinner.hidden = true;
}

function resetView() {
  els.overlay.hidden = true;
  els.box.classList.remove("stale", "done");
  els.box.classList.add("busy");
  els.spinner.hidden = false;
  els.qr.innerHTML = "";
  setStatus("Getting your code…");
}

async function api(path, body) {
  const res = await fetch(CONFIG.API_BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
    cache: "no-store",
  });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, data };
}

function drawQr(text) {
  els.qr.innerHTML = "";
  new QRCode(els.qr, {            // QRCode comes from the script tag in index.html
    text,
    width: 224,
    height: 224,
    colorDark: "#16202b",
    colorLight: "#ffffff",
    correctLevel: QRCode.CorrectLevel.M,
  });
}

function fail(message) {
  run++;                           // stops the countdown and the polling
  setStatus(message, true);
  showOverlay("Something went wrong.", "Try again");
}

function expire() {
  run++;
  setStatus("This code expired.");
  showOverlay("This code expired.", "Show a new code");
}

function tick(myRun, deadline) {
  if (myRun !== run) return;
  const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
  const m = Math.floor(left / 60);
  const s = String(left % 60).padStart(2, "0");
  setStatus(`Scan with your phone. The code expires in ${m}:${s}.`);
  if (left > 0) setTimeout(() => tick(myRun, deadline), 1000);
}

async function finish(token) {
  run++;
  els.box.classList.add("done");
  setStatus("Signed in. Opening your account…");
  try {
    await signInWithCustomToken(auth, token);
    window.location.replace(CONFIG.HOME_PAGE);
  } catch (err) {
    console.error("Firebase sign-in failed:", err);
    fail("The phone was accepted, but sign-in did not finish. Try again.");
  }
}

async function poll(myRun, session, deadline) {
  let failures = 0;
  while (myRun === run && Date.now() < deadline) {
    try {
      const { status, data } = await api("/link/claim", {
        session: session.session,
        secret: session.secret,
      });
      if (myRun !== run) return;

      if (status === 200 && data && data.ok && data.firebase_token) {
        await finish(data.firebase_token);
        return;
      }
      if (status >= 400 && status < 500) {   // expired, used, or not valid
        expire();
        return;
      }
      failures = status >= 500 ? failures + 1 : 0;
    } catch {
      failures++;                              // network problem: try again a few times
    }
    if (failures >= 5) {
      if (myRun === run) fail("Can't reach the server. Check your connection and try again.");
      return;
    }
    await sleep(CONFIG.POLL_MS);
  }
  if (myRun === run) expire();
}

async function begin() {
  const myRun = ++run;
  resetView();

  let session;
  try {
    const { status, data } = await api("/link/start");
    if (myRun !== run) return;
    if (status !== 200 || !data || !data.ok || !data.session) throw new Error("bad answer");
    session = data;
  } catch (err) {
    console.error("Could not start a login session:", err);
    if (myRun === run) fail("Can't reach the server. Check your connection and try again.");
    return;
  }

  try {
    drawQr(CONFIG.QR_PREFIX + session.session);
  } catch (err) {
    console.error("Could not draw the QR code:", err);
    fail("The QR code could not be drawn. Reload the page.");
    return;
  }

  els.box.classList.remove("busy");
  els.spinner.hidden = true;

  const lifetime = Number(session.expires_in) > 0 ? Number(session.expires_in) : CONFIG.DEFAULT_LIFETIME_S;
  const deadline = Date.now() + lifetime * 1000;
  tick(myRun, deadline);
  poll(myRun, session, deadline);
}

els.retry.addEventListener("click", begin);

/* ---- start ---- */

const fb = CONFIG.firebase;
if (!fb.apiKey || !fb.projectId) {
  setStatus("Add your Firebase settings in app.js, then reload.", true);
  els.spinner.hidden = true;
} else {
  auth = getAuth(initializeApp(fb));
  // Already logged in on this browser: go straight to the home page.
  onAuthStateChanged(auth, (user) => {
    if (user) {
      window.location.replace(CONFIG.HOME_PAGE);
    } else if (!started) {
      started = true;
      begin();
    }
  });
}
