// ============================================================
// content.js – LinkedIn Auto Connect
//
// NO guard — this script must re-register its listener
// every time it's injected (after each page navigation).
// We remove any old listener first to avoid duplicates.
// ============================================================

(function () {
  "use strict";

  // --- State ---
  let shouldStop = false;

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function scrollPageDown() {
    const distance = 800;
    const totalHeight = document.body.scrollHeight;
    let scrolled = 0;
    while (scrolled < totalHeight) {
      window.scrollBy(0, distance);
      scrolled += distance;
      await sleep(400);
    }
    // Scroll back to top so buttons are clickable in order
    window.scrollTo(0, 0);
    await sleep(500);
  }

  function humanDelay(base) {
    const jitter = base * 0.3;
    return Math.floor(base + Math.random() * jitter * 2 - jitter);
  }

  // ============================================================
  // Is this element a Connect / Add button?
  // ============================================================
  function isConnectButton(btn) {
    if (!btn || btn.disabled) return false;
    if (btn.classList.contains("__qa-clicked")) return false;
    if (btn.offsetParent === null) return false; // hidden

    // Gather ALL possible text from the element
    const rawText = (btn.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
    const aria = (btn.getAttribute("aria-label") || "").toLowerCase();
    const title = (btn.getAttribute("title") || "").toLowerCase();
    const blob = rawText + " | " + aria + " | " + title;

    // Hard reject
    const rejectWords = ["pending", "withdraw", "accepted", "follow back"];
    for (const r of rejectWords) {
      if (blob.includes(r)) return false;
    }
    // Reject if text is exactly a non-connect action
    const exactReject = ["message", "dismiss", "cancel", "close", "view profile",
                          "follow", "following", "save", "share", "more", "report"];
    if (exactReject.includes(rawText)) return false;

    // Accept patterns
    if (aria.includes("invite") && aria.includes("connect")) return true;
    if (aria.includes("connect with")) return true;
    if (blob.includes("connect")) return true;
    if (rawText === "add" || rawText === "add friend") return true;

    return false;
  }

  // ============================================================
  // Find all Connect/Add buttons on the visible page
  // ============================================================
  function findConnectButtons() {
    const found = [];
    const seen = new Set();

    // Strategy 1: Search result action buttons (most common)
    // LinkedIn wraps each result in <li> with action buttons
    const resultItems = document.querySelectorAll(
      'li.reusable-search__result-container, div.entity-result, ' +
      '[data-chameleon-result-urn], .search-result'
    );
    for (const item of resultItems) {
      const btns = item.querySelectorAll('button, [role="button"]');
      for (const btn of btns) {
        if (!seen.has(btn) && isConnectButton(btn)) {
          found.push(btn);
          seen.add(btn);
        }
      }
    }

    // Strategy 2: Global search — any button on the page
    if (found.length === 0) {
      const all = document.querySelectorAll(
        'button, [role="button"], a.artdeco-button, [class*="artdeco-button"]'
      );
      for (const btn of all) {
        if (!seen.has(btn) && isConnectButton(btn)) {
          found.push(btn);
          seen.add(btn);
        }
      }
    }

    // DEBUG: If nothing found, dump buttons for inspection
    if (found.length === 0) {
      console.log("[AutoConnect] 0 buttons found. Dumping ALL buttons on page:");
      const allBtns = document.querySelectorAll("button");
      console.log(`[AutoConnect] Total <button> elements: ${allBtns.length}`);
      allBtns.forEach((b, i) => {
        const t = b.textContent.replace(/\s+/g, " ").trim().substring(0, 80);
        const a = b.getAttribute("aria-label") || "";
        const cls = b.className.substring(0, 60);
        if (t || a) console.log(`  [${i}] text="${t}" | aria="${a}" | class="${cls}" | vis=${b.offsetParent !== null}`);
      });

      // Also dump search result containers
      const containers = document.querySelectorAll('li.reusable-search__result-container, div.entity-result');
      console.log(`[AutoConnect] Search result containers: ${containers.length}`);
    }

    console.log(`[AutoConnect] Found ${found.length} connect buttons`);
    return found;
  }

  // ============================================================
  // Find profile cards
  // ============================================================
  function findCards() {
    const sels = [
      "li.reusable-search__result-container",
      "div.entity-result",
      ".discover-person-card",
      "article.profile-card",
      ".profile-card",
    ];
    for (const s of sels) {
      const r = document.querySelectorAll(s);
      if (r.length > 0) return Array.from(r);
    }
    return [];
  }

  // ============================================================
  // Handle "Send without a note" / "Send" modal
  // ============================================================
  async function handleModal() {
    // Wait for modal to render
    await sleep(1000);

    for (let i = 0; i < 10; i++) {
      // Look for modal buttons
      const btns = document.querySelectorAll(
        'div[role="dialog"] button, .artdeco-modal button, ' +
        '.send-invite button, [data-test-modal] button'
      );

      for (const btn of btns) {
        const t = (btn.textContent || "").trim().toLowerCase();
        const a = (btn.getAttribute("aria-label") || "").toLowerCase();

        if (
          t.includes("send without a note") ||
          t === "send now" ||
          t === "send" ||
          a.includes("send without a note") ||
          a === "send now"
        ) {
          console.log("[AutoConnect] Clicking modal:", t);
          btn.click();
          await sleep(500);
          return true;
        }
      }

      // Also check for "Got it" or dismiss buttons that might appear
      for (const btn of btns) {
        const t = (btn.textContent || "").trim().toLowerCase();
        if (t === "got it" || t === "dismiss") {
          btn.click();
          await sleep(300);
        }
      }

      await sleep(400);
    }

    console.log("[AutoConnect] No modal found, continuing");
    return false;
  }

  // ============================================================
  // Click next page
  // ============================================================
  function goNextPage() {
    const nexts = [
      'button[aria-label="Next"]',
      "button.artdeco-pagination__button--next",
    ];
    for (const s of nexts) {
      const btn = document.querySelector(s);
      if (btn && !btn.disabled) {
        console.log("[AutoConnect] Clicking Next page");
        btn.click();
        return true;
      }
    }
    return false;
  }

  // ============================================================
  // Get profile info from card
  // ============================================================
  function getProfileInfo(card) {
    let name = "Unknown", url = "";
    if (!card) return { name, url, ts: Date.now() };

    // Name
    const nameSels = [
      'span.entity-result__title-text a span[aria-hidden="true"]',
      "span.entity-result__title-text a",
      ".profile-name", "h2", "h3",
    ];
    for (const s of nameSels) {
      const el = card.querySelector(s);
      if (el && el.textContent.trim()) { name = el.textContent.trim(); break; }
    }

    // URL
    const link = card.querySelector('a[href*="/in/"]') || card.querySelector("a[href]");
    if (link) url = link.href;

    return { name, url, ts: Date.now() };
  }

  // ============================================================
  // Message handler
  // ============================================================
  function handleMessage(msg, _sender, sendResponse) {
    if (!msg || !msg.action) return;

    const action = msg.action;

    if (action === "ping") {
      sendResponse({ ok: true });
      return;
    }

    if (action === "stop") {
      shouldStop = true;
      sendResponse({ stopped: true });
      return;
    }

    if (action === "scan") {
      const cards = findCards();
      const buttons = findConnectButtons();
      sendResponse({ cards: cards.length, buttons: buttons.length });
      return;
    }

    if (action === "highlight") {
      const buttons = findConnectButtons();
      buttons.forEach((b) => b.classList.add("__qa-highlight"));
      sendResponse({ highlighted: buttons.length });
      return;
    }

    if (action === "collect") {
      const cards = findCards();
      const profiles = [];
      const seen = new Set();
      cards.forEach((c) => {
        const info = getProfileInfo(c);
        const key = info.name + "|" + info.url;
        if (!seen.has(key) && key !== "Unknown|") {
          seen.add(key);
          profiles.push(info);
        }
      });

      chrome.storage.local.get("profiles", (data) => {
        const existing = data.profiles || [];
        const ek = new Set(existing.map((p) => p.name + "|" + p.url));
        const newOnes = profiles.filter((p) => !ek.has(p.name + "|" + p.url));
        chrome.storage.local.set({ profiles: [...existing, ...newOnes] });
        sendResponse({ collected: newOnes.length });
      });
      return true; // async
    }

    if (action === "clickConnect") {
      shouldStop = false;
      const delay = parseInt(msg.delay) || 5000;
      const maxClicks = parseInt(msg.maxClicks) || 10;
      const autoPage = msg.autoPaginate !== false;
      const maxPages = parseInt(msg.maxPages) || 5;

      (async () => {
        let totalClicked = 0;
        let pagesVisited = 1;

        for (let page = 0; page < maxPages; page++) {
          if (shouldStop) break;

          // Gentle scroll to trigger lazy loading (not full page)
          for (let i = 0; i < 5; i++) {
            window.scrollBy(0, 600);
            await sleep(500);
          }
          window.scrollTo(0, 0);
          await sleep(1500);

          // Try finding buttons, retry up to 3 times
          let buttons = [];
          for (let attempt = 0; attempt < 3; attempt++) {
            buttons = findConnectButtons();
            if (buttons.length > 0) break;
            console.log(`[AutoConnect] Attempt ${attempt + 1}: 0 buttons, waiting 2s...`);
            await sleep(2000);
          }
          console.log(`[AutoConnect] Page ${pagesVisited}: ${buttons.length} buttons`);

          let clickedThisPage = 0;

          for (const btn of buttons) {
            if (shouldStop) break;
            if (clickedThisPage >= maxClicks) break;
            if (btn.classList.contains("__qa-clicked")) continue;

            try {
              // Scroll button into view
              btn.scrollIntoView({ behavior: "smooth", block: "center" });
              await sleep(500);

              btn.click();
              btn.classList.add("__qa-clicked");
              clickedThisPage++;
              totalClicked++;
              console.log(`[AutoConnect] Clicked #${totalClicked}:`, btn.textContent.trim().substring(0, 40));

              // Handle the modal
              await handleModal();

              // Human-like delay
              if (!shouldStop) {
                const d = humanDelay(delay);
                console.log(`[AutoConnect] Waiting ${d}ms...`);
                await sleep(d);
              }
            } catch (e) {
              console.warn("[AutoConnect] Click error:", e);
            }
          }

          // Go to next page if enabled
          if (autoPage && !shouldStop && page < maxPages - 1) {
            if (!goNextPage()) break;
            pagesVisited++;
            await sleep(4000); // wait for page load
          } else {
            break;
          }
        }

        console.log(`[AutoConnect] Done: ${totalClicked} clicked, ${pagesVisited} pages`);
        sendResponse({ clicked: totalClicked, stopped: shouldStop, pagesVisited });
      })();

      return true; // async
    }

    sendResponse({ error: "unknown action: " + action });
    return true;
  }

  // Remove old listener if script is re-injected, then add new one
  if (window.__qaAutoConnectListener) {
    chrome.runtime.onMessage.removeListener(window.__qaAutoConnectListener);
  }
  window.__qaAutoConnectListener = handleMessage;
  chrome.runtime.onMessage.addListener(handleMessage);

  console.log("[AutoConnect] Content script ready.");
})();
