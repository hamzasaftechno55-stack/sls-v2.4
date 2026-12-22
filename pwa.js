(() => {
  "use strict";

  const DB_NAME = "SYSTEM_V2_4_LOCAL";
  const DB_VERSION = 1;
  const STORE_NAME = "snapshots";
  let databasePromise;
  let writeQueue = Promise.resolve();
  let deferredInstallPrompt = null;
  let serviceWorkerRegistration = null;
  let reloadAfterUpdate = false;

  const storageStatus = document.getElementById("pwaStorageStatus");
  const actionStatus = document.getElementById("pwaActionStatus");
  const installButton = document.getElementById("installAppBtn");
  const iosHint = document.getElementById("iosInstallHint");
  const updateButton = document.getElementById("pwaUpdateBtn");

  function setStatus(element, message, state) {
    if (!element) return;
    element.textContent = message;
    if (state) element.dataset.state = state;
    else delete element.dataset.state;
  }

  function openStateDatabase() {
    if (!("indexedDB" in window)) {
      return Promise.reject(new Error("IndexedDB is unavailable in this browser."));
    }
    if (databasePromise) return databasePromise;

    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "key" });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => reject(request.error || new Error("Could not open the local state database."));
      request.onblocked = () => reject(new Error("The local state database is blocked by another tab."));
    });
    return databasePromise;
  }

  function mirrorState(snapshot) {
    if (!snapshot) return;
    let copy;
    try {
      copy = structuredClone(snapshot);
    } catch (error) {
      setStatus(storageStatus, "IndexedDB mirror could not clone system state.", "error");
      console.warn("SYSTEM v2.4 IndexedDB mirror failed:", error);
      return;
    }

    writeQueue = writeQueue.catch(() => undefined).then(() => openStateDatabase()).then(database => new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put({
        key: "SYSTEM_STATE",
        value: copy,
        savedAt: new Date().toISOString()
      });
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("Could not mirror system state to IndexedDB."));
      transaction.onabort = () => reject(transaction.error || new Error("IndexedDB state mirror was aborted."));
    }));

    writeQueue.then(
      () => setStatus(storageStatus, "LOCAL STORAGE + IDB READY", "success"),
      error => {
        setStatus(storageStatus, "IndexedDB mirror unavailable; localStorage remains active.", "error");
        console.warn("SYSTEM v2.4 IndexedDB mirror failed:", error);
      }
    );
  }

  function deviceTag() {
    const userAgent = navigator.userAgent || "";
    const isMobile = navigator.userAgentData
      ? navigator.userAgentData.mobile
      : /Android|iPhone|iPad|iPod/i.test(userAgent)
        || (/Macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1);
    return isMobile ? "mobile" : "desktop";
  }

  function timestampParts(date) {
    const pad = value => String(value).padStart(2, "0");
    return {
      date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
      time: `${pad(date.getHours())}-${pad(date.getMinutes())}`
    };
  }

  function buildSnapshot(redactWebhook) {
    const state = structuredClone(window.SYSTEM_STATE || {});
    const redactedFields = [];
    if (redactWebhook && Object.prototype.hasOwnProperty.call(state, "notionWebhook")) {
      state.notionWebhook = "";
      redactedFields.push("SYSTEM_STATE.notionWebhook");
    }
    const now = new Date();
    const timestamp = timestampParts(now);
    const snapshot = {
      format: "SYSTEM v2.4",
      exportedAt: now.toISOString(),
      device: deviceTag(),
      ...(redactedFields.length ? { redactedFields } : {}),
      SYSTEM_STATE: state
    };
    return {
      snapshot,
      fileName: `system-v2.4_${timestamp.date}_${timestamp.time}_${deviceTag()}.json`,
      text: JSON.stringify(snapshot, null, 2)
    };
  }

  function downloadSnapshotFile(fileName, text) {
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function statusSummary() {
    const state = window.SYSTEM_STATE || {};
    const activeTasks = Array.isArray(state.activeQuests) ? state.activeQuests.length : 0;
    const unsynced = Array.isArray(state.outbox) ? state.outbox.filter(item => item.synced === false).length : 0;
    const wallet = Math.floor((Number(state.xp) || 0) / 10);
    return `Hamza Industries · SYSTEM v2.4 · Level ${Number(state.level) || 1} · ${Number(state.xp) || 0} XP · ${wallet} DH · HP ${Number(state.hp) || 0} · MP ${Number(state.mp) || 0} · Fatigue ${Number(state.fatigue) || 0}% · ${activeTasks} active tasks · ${unsynced} unsynced`;
  }

  async function copySummary(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      console.warn("SYSTEM v2.4 clipboard API failed:", error);
    }

    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (error) {
      console.warn("SYSTEM v2.4 fallback clipboard copy failed:", error);
    } finally {
      field.remove();
    }
    return copied;
  }

  function handleDownload() {
    try {
      const { fileName, text } = buildSnapshot(false);
      downloadSnapshotFile(fileName, text);
      setStatus(actionStatus, `Snapshot downloaded: ${fileName}`, "success");
    } catch (error) {
      setStatus(actionStatus, `Download failed: ${error.message}`, "error");
      console.error("SYSTEM v2.4 snapshot download failed:", error);
    }
  }

  async function handleShare() {
    const summary = statusSummary();
    try {
      const sharedSnapshot = buildSnapshot(true);
      const file = typeof File === "function"
        ? new File([sharedSnapshot.text], sharedSnapshot.fileName, { type: "application/json" })
        : null;
      let canShareFile = false;
      if (file && typeof navigator.canShare === "function") {
        try {
          canShareFile = navigator.canShare({ files: [file] });
        } catch (error) {
          console.warn("SYSTEM v2.4 file sharing is not available:", error);
        }
      }

      if (typeof navigator.share === "function" && canShareFile) {
        try {
          await navigator.share({ title: "Hamza Industries — SYSTEM v2.4", text: summary, files: [file] });
          setStatus(actionStatus, "Snapshot shared. Webhook URL omitted from the shared file.", "success");
          return;
        } catch (error) {
          if (error.name === "AbortError") {
            setStatus(actionStatus, "Sharing cancelled.");
            return;
          }
          console.warn("SYSTEM v2.4 file sharing failed; trying text sharing:", error);
        }
      }

      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ title: "Hamza Industries — SYSTEM v2.4 status", text: summary });
          setStatus(actionStatus, "Status summary shared.");
          return;
        } catch (error) {
          if (error.name === "AbortError") {
            setStatus(actionStatus, "Sharing cancelled.");
            return;
          }
          console.warn("SYSTEM v2.4 text sharing failed; using local fallback:", error);
        }
      }

      const localSnapshot = buildSnapshot(false);
      downloadSnapshotFile(localSnapshot.fileName, localSnapshot.text);
      const copied = await copySummary(summary);
      setStatus(
        actionStatus,
        copied
          ? "Share is unavailable here: snapshot downloaded and status summary copied."
          : `Snapshot downloaded. Copy this status summary: ${summary}`,
        copied ? "success" : "error"
      );
    } catch (error) {
      setStatus(actionStatus, `Share failed: ${error.message}`, "error");
      console.error("SYSTEM v2.4 sharing failed:", error);
    }
  }

  function isStandalone() {
    return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  }

  function showIOSInstallHint() {
    const userAgent = navigator.userAgent || "";
    const isIOS = /iPhone|iPad|iPod/i.test(userAgent)
      || (/Macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1);
    const isSafari = /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS/i.test(userAgent);
    if (iosHint && isIOS && isSafari && !isStandalone()) iosHint.hidden = false;
  }

  function installApp() {
    if (!deferredInstallPrompt) return;
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    installButton.disabled = true;
    promptEvent.prompt().then(() => promptEvent.userChoice).then(choice => {
      setStatus(actionStatus, choice.outcome === "accepted" ? "Installation started." : "Installation dismissed.");
      installButton.hidden = true;
    }).catch(error => {
      installButton.hidden = true;
      setStatus(actionStatus, `Install prompt failed: ${error.message}`, "error");
      console.error("SYSTEM v2.4 install prompt failed:", error);
    }).finally(() => {
      installButton.disabled = false;
    });
  }

  function showUpdateAvailable(registration) {
    if (registration && registration.waiting && navigator.serviceWorker.controller && updateButton) {
      updateButton.hidden = false;
    }
  }

  async function registerOfflineShell() {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    try {
      serviceWorkerRegistration = await navigator.serviceWorker.register("./sw.js");
      showUpdateAvailable(serviceWorkerRegistration);
      serviceWorkerRegistration.addEventListener("updatefound", () => {
        const installing = serviceWorkerRegistration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            showUpdateAvailable(serviceWorkerRegistration);
          }
        });
      });
    } catch (error) {
      setStatus(actionStatus, `Offline app setup failed: ${error.message}`, "error");
      console.error("SYSTEM v2.4 service worker registration failed:", error);
    }
  }

  document.getElementById("downloadSnapshotBtn").addEventListener("click", handleDownload);
  document.getElementById("shareSnapshotBtn").addEventListener("click", handleShare);
  installButton.addEventListener("click", installApp);
  updateButton.addEventListener("click", () => {
    if (!serviceWorkerRegistration || !serviceWorkerRegistration.waiting) return;
    reloadAfterUpdate = true;
    serviceWorkerRegistration.waiting.postMessage({ type: "SKIP_WAITING" });
  });

  window.addEventListener("system-state-saved", event => mirrorState(event.detail));
  window.addEventListener("beforeinstallprompt", event => {
    if (isStandalone()) return;
    event.preventDefault();
    deferredInstallPrompt = event;
    installButton.hidden = false;
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installButton.hidden = true;
    if (iosHint) iosHint.hidden = true;
    setStatus(actionStatus, "Hamza Industries installed.");
  });
  window.addEventListener("online", () => {
    if (serviceWorkerRegistration) serviceWorkerRegistration.update().catch(error => {
      console.warn("SYSTEM v2.4 update check failed:", error);
    });
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloadAfterUpdate) window.location.reload();
    });
  }

  showIOSInstallHint();
  mirrorState(window.SYSTEM_STATE);
  registerOfflineShell();
})();
