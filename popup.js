// ============================================================
// popup.js v2 – Auto Search & Connect + Manual mode
// ============================================================

let shouldStopAll = false;

// ── Helpers ──
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function setStatus(text) {
  const el = document.getElementById("statusArea");
  if (el) el.textContent = text;
}

function appendStatus(text) {
  const el = document.getElementById("statusArea");
  if (el) el.textContent += "\n" + text;
  el.scrollTop = el.scrollHeight;
}

// ── Tab switching ──
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById("panel-" + tab.dataset.tab).classList.add("active");
  });
});

// ── Daily count (persisted in chrome.storage.local) ──
function todayStr() { return new Date().toISOString().slice(0, 10); }

async function getTodayCount() {
  const d = await chrome.storage.local.get("dailyStats");
  return (d.dailyStats || {})[todayStr()] || 0;
}

async function addTodayCount(n) {
  const d = await chrome.storage.local.get("dailyStats");
  const s = d.dailyStats || {};
  s[todayStr()] = (s[todayStr()] || 0) + n;
  await chrome.storage.local.set({ dailyStats: s });
  refreshCount();
}

async function refreshCount() {
  const c = await getTodayCount();
  const el = document.getElementById("todayCount");
  if (el) el.textContent = c;
}

refreshCount();

document.getElementById("resetCountBtn").addEventListener("click", async () => {
  const d = await chrome.storage.local.get("dailyStats");
  const s = d.dailyStats || {};
  s[todayStr()] = 0;
  await chrome.storage.local.set({ dailyStats: s });
  refreshCount();
  setStatus("Counter reset.");
});

// ── Inject content script + send message ──
async function injectAndSend(tabId, action, extras = {}) {
  // Always inject fresh — content.js handles dedup of listener
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  } catch (e) { /* chrome:// pages etc */ }
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ["styles.css"] });
  } catch (e) { /* ignore */ }

  // Wait for script to register
  await sleep(400);

  // Verify script is alive with a ping
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { action: "ping" });
    if (!pong || !pong.ok) throw new Error("No pong");
  } catch (e) {
    console.warn("Ping failed, retrying inject...");
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    await sleep(500);
  }

  return await chrome.tabs.sendMessage(tabId, { action, ...extras });
}

async function sendAction(action, extras = {}) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) { setStatus("⚠️ No active tab."); return null; }
    return await injectAndSend(tab.id, action, extras);
  } catch (err) {
    setStatus("⚠️ Error: " + err.message);
    return null;
  }
}

// ── Navigate and wait for full load ──
async function navigateAndWait(url) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error("No active tab");

  // Navigate
  await chrome.tabs.update(tab.id, { url });

  // Wait for tab to finish loading
  await new Promise((resolve) => {
    let resolved = false;
    const timeout = setTimeout(() => { if (!resolved) { resolved = true; resolve(); } }, 25000);

    function check() {
      chrome.tabs.get(tab.id, (t) => {
        if (resolved) return;
        if (t && t.status === "complete") {
          resolved = true;
          clearTimeout(timeout);
          resolve();
        } else {
          setTimeout(check, 800);
        }
      });
    }
    // Start checking after a brief delay
    setTimeout(check, 1500);
  });

  // Extra wait for LinkedIn SPA rendering
  await sleep(6000);
}

// ── Build LinkedIn people search URL ──
function buildSearchURL(keyword, geoUrn, page) {
  let url = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keyword)}`;
  if (geoUrn) url += `&geoUrn=%5B%22${geoUrn}%22%5D`;
  if (page && page > 1) url += `&page=${page}`;
  return url;
}

// ============================================================
// AUTO RUN
// ============================================================
document.getElementById("autoRunBtn").addEventListener("click", async () => {
  shouldStopAll = false;

  const keywordsRaw = document.getElementById("keywords").value.trim();
  const keywords = keywordsRaw.split("\n").map((k) => k.trim()).filter(Boolean);
  const geoUrn = document.getElementById("location").value;
  const pagesPerKw = parseInt(document.getElementById("pagesPerKw").value) || 5;
  const clickDelay = parseInt(document.getElementById("clickDelay").value) || 5000;
  const kwDelay = parseInt(document.getElementById("kwDelay").value) || 45;
  const maxPerPage = parseInt(document.getElementById("maxClicksPage").value) || 10;
  const dailyLimit = parseInt(document.getElementById("dailyLimit").value) || 80;

  if (!keywords.length) { setStatus("⚠️ Add keywords."); return; }

  document.getElementById("autoRunBtn").disabled = true;
  document.getElementById("stopAllBtn").disabled = false;

  let totalClicked = 0;
  setStatus(`🚀 Starting: ${keywords.length} keyword(s)…`);

  for (let ki = 0; ki < keywords.length; ki++) {
    if (shouldStopAll) break;

    const todayNow = await getTodayCount();
    if (todayNow >= dailyLimit) {
      setStatus(`🛡️ Daily limit reached (${todayNow}/${dailyLimit}). Done.`);
      break;
    }

    const kw = keywords[ki];
    setStatus(`🔍 [${ki + 1}/${keywords.length}] "${kw}"\nToday: ${todayNow}/${dailyLimit}`);

    // Loop through pages for this keyword
    for (let page = 1; page <= pagesPerKw; page++) {
      if (shouldStopAll) break;

      const count = await getTodayCount();
      if (count >= dailyLimit) {
        appendStatus(`🛡️ Daily limit reached.`);
        break;
      }

      const remaining = dailyLimit - count;
      const maxNow = Math.min(maxPerPage, remaining);

      appendStatus(`  📄 Page ${page}/${pagesPerKw}…`);

      // Navigate to search page
      const url = buildSearchURL(kw, geoUrn, page);
      try {
        await navigateAndWait(url);
      } catch (e) {
        appendStatus(`  ⚠️ Nav error: ${e.message}`);
        continue;
      }

      if (shouldStopAll) break;

      // Get active tab and inject + click
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) break;

      let res;
      try {
        res = await injectAndSend(tab.id, "clickConnect", {
          delay: clickDelay,
          maxClicks: maxNow,
          autoPaginate: false, // we handle pagination from popup
          maxPages: 1,
        });
      } catch (e) {
        appendStatus(`  ⚠️ Click error: ${e.message}`);
        continue;
      }

      if (res && res.clicked > 0) {
        totalClicked += res.clicked;
        await addTodayCount(res.clicked);
        appendStatus(`  ✅ ${res.clicked} connected`);
      } else {
        appendStatus(`  ⚪ 0 connects on this page`);
        // If no buttons found, skip remaining pages for this keyword
        if (res && res.clicked === 0) {
          appendStatus(`  ⏭ Skipping remaining pages`);
          break;
        }
      }
    }

    // Cooldown between keywords
    if (ki < keywords.length - 1 && !shouldStopAll) {
      appendStatus(`⏳ Waiting ${kwDelay}s…`);
      for (let s = kwDelay; s > 0; s--) {
        if (shouldStopAll) break;
        await sleep(1000);
      }
    }
  }

  const finalCount = await getTodayCount();
  setStatus(
    `🏁 Done!\nClicked: ${totalClicked}\nToday: ${finalCount}/${dailyLimit}` +
    (shouldStopAll ? "\n(Stopped by user)" : "")
  );

  document.getElementById("autoRunBtn").disabled = false;
  document.getElementById("stopAllBtn").disabled = true;
});

// ── STOP ──
document.getElementById("stopAllBtn").addEventListener("click", async () => {
  shouldStopAll = true;
  await sendAction("stop").catch(() => {});
  setStatus("🛑 Stopping…");
  document.getElementById("stopAllBtn").disabled = true;
  document.getElementById("autoRunBtn").disabled = false;
});

// ============================================================
// MANUAL PANEL
// ============================================================

document.getElementById("scanBtn").addEventListener("click", async () => {
  setStatus("🔍 Scanning…");
  const res = await sendAction("scan");
  if (res) setStatus(`✅ ${res.cards} card(s), ${res.buttons} connect button(s).`);
});

document.getElementById("highlightBtn").addEventListener("click", async () => {
  setStatus("🟢 Highlighting…");
  const res = await sendAction("highlight");
  if (res) setStatus(`🟢 ${res.highlighted} button(s) highlighted.`);
});

document.getElementById("collectBtn").addEventListener("click", async () => {
  setStatus("📋 Collecting…");
  const res = await sendAction("collect");
  if (res) setStatus(`📋 Collected ${res.collected} profile(s).`);
});

document.getElementById("clickBtn").addEventListener("click", async () => {
  const delay = parseInt(document.getElementById("clickDelay").value) || 5000;
  const maxClicks = parseInt(document.getElementById("maxClicksPage").value) || 10;
  const autoPaginate = document.getElementById("autoPaginate").checked;

  document.getElementById("stopBtn").disabled = false;
  document.getElementById("clickBtn").disabled = true;
  setStatus(`👆 Clicking… delay ${delay}ms`);

  const res = await sendAction("clickConnect", { delay, maxClicks, autoPaginate, maxPages: 100 });

  document.getElementById("stopBtn").disabled = true;
  document.getElementById("clickBtn").disabled = false;

  if (res) {
    let msg = `✅ Clicked ${res.clicked} button(s).`;
    if (res.stopped) msg += " (Stopped)";
    if (res.pagesVisited > 1) msg += ` Pages: ${res.pagesVisited}`;
    setStatus(msg);
    if (res.clicked > 0) await addTodayCount(res.clicked);
  }
});

document.getElementById("stopBtn").addEventListener("click", async () => {
  await sendAction("stop").catch(() => {});
  setStatus("🛑 Stopped.");
  document.getElementById("stopBtn").disabled = true;
  document.getElementById("clickBtn").disabled = false;
});

document.getElementById("exportBtn").addEventListener("click", async () => {
  const format = document.getElementById("formatSelect").value;
  try {
    const data = await chrome.storage.local.get("profiles");
    const profiles = data.profiles || [];
    if (!profiles.length) { setStatus("⚠️ No profiles. Collect first."); return; }
    let blob, filename;
    if (format === "csv") {
      const header = "Name,URL,Timestamp\n";
      const rows = profiles.map((p) =>
        `"${(p.name || "").replace(/"/g, '""')}","${p.url || ""}","${p.ts || ""}"`
      ).join("\n");
      blob = new Blob([header + rows], { type: "text/csv" });
      filename = "profiles.csv";
    } else {
      blob = new Blob([JSON.stringify(profiles, null, 2)], { type: "application/json" });
      filename = "profiles.json";
    }
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = u; a.download = filename; a.click();
    URL.revokeObjectURL(u);
    setStatus(`💾 Exported ${profiles.length} profile(s).`);
  } catch (err) { setStatus("⚠️ Export failed: " + err.message); }
});
