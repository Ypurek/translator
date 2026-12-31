(() => {
  "use strict";

  const TOKEN_KEY = "ua_es_access_token";
  const HISTORY_KEY = "ua_es_chat_history";
  const THEME_KEY = "ua_es_theme";
  const SEND_BUTTON_KEY = "ua_es_send_button";
  const DEFAULT_THEME = "gemini-blue";
  const THEME_META_COLORS = {
    "gemini-blue": "#0a0c12",
    midnight: "#121417",
    "andalusia-warm": "#f6f2ec",
    light: "#f4f6fa",
  };
  const REQUEST_TIMEOUT_MS = 35000;
  const MAX_INPUT_LENGTH = 1000;
  const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;

  const state = {
    messages: [],
    lastSpanishText: "",
    isLoading: false,
    selectorTokens: [],
    selectorAnchor: null,
    selectorStart: null,
    selectorEnd: null,
  };

  const els = {
    chatLog: document.getElementById("chat-log"),
    settingsBtn: document.getElementById("settings-btn"),
    clearBtn: document.getElementById("clear-btn"),
    settingsOverlay: document.getElementById("settings-overlay"),
    settingsClose: document.getElementById("settings-close"),
    themeOptions: Array.from(document.querySelectorAll(".theme-option")),
    settingsSendButton: document.getElementById("settings-send-button"),
    settingsPasswordForm: document.getElementById("settings-password-form"),
    settingsPassword: document.getElementById("settings-password"),
    settingsStatus: document.getElementById("settings-status"),
    settingsResetPassword: document.getElementById("settings-reset-password"),
    themeMeta: document.querySelector('meta[name="theme-color"]'),
    offlineBanner: document.getElementById("offline-banner"),
    explainBtn: document.getElementById("explain-btn"),
    exampleBtn: document.getElementById("example-btn"),
    chatForm: document.getElementById("chat-form"),
    messageInput: document.getElementById("message-input"),
    sendBtn: document.getElementById("send-btn"),
    selectorPanel: document.getElementById("selector-panel"),
    selectorChips: document.getElementById("selector-chips"),
    selectorPreview: document.getElementById("selector-preview"),
    selectorConfirm: document.getElementById("selector-confirm"),
    selectorCancel: document.getElementById("selector-cancel"),
    authOverlay: document.getElementById("auth-overlay"),
    authForm: document.getElementById("auth-form"),
    authPassword: document.getElementById("auth-password"),
    authError: document.getElementById("auth-error"),
  };

  function getApiUrl() {
    const raw = window.APP_CONFIG && typeof window.APP_CONFIG.apiUrl === "string"
      ? window.APP_CONFIG.apiUrl.trim()
      : "";
    return raw;
  }

  function safeStorageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore quota/private-mode errors so chat remains usable.
    }
  }

  function safeStorageRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage access errors.
    }
  }

  function loadHistory() {
    const raw = safeStorageGet(HISTORY_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.messages)) {
        state.messages = parsed.messages;
      }
      if (typeof parsed.lastSpanishText === "string") {
        state.lastSpanishText = parsed.lastSpanishText;
      }
    } catch {
      state.messages = [];
      state.lastSpanishText = "";
    }
  }

  function saveHistory() {
    safeStorageSet(
      HISTORY_KEY,
      JSON.stringify({
        messages: state.messages,
        lastSpanishText: state.lastSpanishText,
      })
    );
  }

  function tokenizeSpanish(text) {
    return Array.from(text.matchAll(WORD_PATTERN), (match) => match[0]);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function renderMessage(msg) {
    if (msg.type === "user") {
      return el("article", "msg msg-user", msg.text);
    }

    if (msg.type === "error") {
      return el("article", "msg msg-error", msg.text);
    }

    const article = el("article", "msg msg-bot");

    if (msg.type === "translate") {
      const meta = el("div", "msg-meta");
      const dir = msg.source_lang === "uk" ? "UK → ES" : "ES → UK";
      meta.appendChild(el("span", "", dir));
      if (msg.is_idiom) {
        meta.appendChild(el("span", "badge", "Ідіома"));
      }
      article.appendChild(meta);
      article.appendChild(el("div", "msg-main", msg.translated_text));
      if (msg.is_idiom && msg.idiom_note) {
        article.appendChild(el("div", "idiom-note", msg.idiom_note));
      }
      return article;
    }

    if (msg.type === "explain") {
      const meta = el("div", "msg-meta");
      meta.appendChild(el("span", "", "Пояснення"));
      article.appendChild(meta);
      article.appendChild(el("div", "msg-main", msg.spanish_text));

      if (Array.isArray(msg.vocabulary) && msg.vocabulary.length > 0) {
        const block = el("div", "explain-block");
        block.appendChild(el("h3", "", "Складні слова (B1–B2)"));
        const list = el("ul", "explain-list");
        for (const item of msg.vocabulary) {
          const li = el("li");
          const term = el("span", "explain-term", item.term);
          li.appendChild(term);
          const extra = [];
          if (item.base_form && item.base_form !== item.term) {
            extra.push(item.base_form);
          }
          if (item.level) {
            extra.push(item.level);
          }
          if (extra.length > 0) {
            li.appendChild(document.createTextNode(` (${extra.join(", ")})`));
          }
          li.appendChild(document.createTextNode(` — ${item.meaning_uk}`));
          list.appendChild(li);
        }
        block.appendChild(list);
        article.appendChild(block);
      }

      if (Array.isArray(msg.grammar) && msg.grammar.length > 0) {
        const block = el("div", "explain-block");
        block.appendChild(el("h3", "", "Граматика"));
        const list = el("ul", "explain-list");
        for (const item of msg.grammar) {
          const li = el("li");
          li.appendChild(el("span", "explain-term", item.topic));
          li.appendChild(document.createTextNode(` — ${item.explanation_uk}`));
          list.appendChild(li);
        }
        block.appendChild(list);
        article.appendChild(block);
      }

      if (msg.summary_uk) {
        article.appendChild(el("p", "explain-summary", msg.summary_uk));
      }
      return article;
    }

    if (msg.type === "example") {
      const meta = el("div", "msg-meta");
      meta.appendChild(el("span", "", `Приклад · ${msg.target}`));
      if (msg.level) {
        meta.appendChild(el("span", "badge", msg.level));
      }
      article.appendChild(meta);
      article.appendChild(el("div", "msg-main", msg.example_es));
      return article;
    }

    return el("article", "msg msg-bot", msg.text || "");
  }

  function renderChat() {
    els.chatLog.replaceChildren();

    if (state.messages.length === 0 && !state.isLoading) {
      const empty = el("div", "empty-state");
      empty.appendChild(el("strong", "", "Вітаю! "));
      empty.appendChild(
        document.createTextNode(
          "Напишіть слово або фразу українською чи іспанською — я перекладу з урахуванням ідіом і андалузького контексту."
        )
      );
      els.chatLog.appendChild(empty);
    } else {
      for (const msg of state.messages) {
        els.chatLog.appendChild(renderMessage(msg));
      }
    }

    if (state.isLoading) {
      const loader = el("div", "msg msg-bot loading-bubble");
      loader.setAttribute("aria-label", "Очікування відповіді");
      loader.appendChild(el("span", "dot"));
      loader.appendChild(el("span", "dot"));
      loader.appendChild(el("span", "dot"));
      els.chatLog.appendChild(loader);
    }

    els.chatLog.scrollTop = els.chatLog.scrollHeight;
  }

  function updateControls() {
    const hasSpanish = state.lastSpanishText.trim().length > 0;
    const hasInput = els.messageInput.value.trim().length > 0;
    els.explainBtn.disabled = state.isLoading || !hasSpanish;
    els.exampleBtn.disabled = state.isLoading || !hasSpanish;
    els.sendBtn.disabled = state.isLoading || !hasInput;
    els.clearBtn.disabled = state.isLoading;
    els.offlineBanner.hidden = navigator.onLine;
  }

  function autoResizeInput() {
    els.messageInput.style.height = "auto";
    const nextHeight = Math.min(els.messageInput.scrollHeight, 132);
    els.messageInput.style.height = `${nextHeight}px`;
  }

  function pushMessage(msg) {
    state.messages.push(msg);
    saveHistory();
    renderChat();
  }

  function applyTheme(themeName) {
    const valid = Object.prototype.hasOwnProperty.call(THEME_META_COLORS, themeName)
      ? themeName
      : DEFAULT_THEME;
    document.documentElement.setAttribute("data-theme", valid);
    if (els.themeMeta) {
      els.themeMeta.setAttribute("content", THEME_META_COLORS[valid]);
    }
    for (const btn of els.themeOptions) {
      btn.setAttribute("aria-checked", String(btn.dataset.themeValue === valid));
    }
  }

  function loadTheme() {
    applyTheme(safeStorageGet(THEME_KEY) || DEFAULT_THEME);
  }

  function setTheme(themeName) {
    applyTheme(themeName);
    const active = document.documentElement.getAttribute("data-theme") || DEFAULT_THEME;
    safeStorageSet(THEME_KEY, active);
  }

  function applySendButton(visible) {
    els.sendBtn.hidden = !visible;
    els.settingsSendButton.checked = visible;
  }

  function openSettings() {
    els.settingsStatus.hidden = true;
    els.settingsStatus.textContent = "";
    els.settingsPassword.value = "";
    els.settingsOverlay.hidden = false;
  }

  function closeSettings() {
    els.settingsOverlay.hidden = true;
    els.settingsStatus.hidden = true;
    els.settingsPassword.value = "";
  }

  function showAuthModal(errorText) {
    if (errorText) {
      els.authError.textContent = errorText;
      els.authError.hidden = false;
    } else {
      els.authError.textContent = "";
      els.authError.hidden = true;
    }
    els.authOverlay.hidden = false;
    els.authPassword.focus();
  }

  function hideAuthModal() {
    els.authOverlay.hidden = true;
    els.authError.hidden = true;
    els.authPassword.value = "";
  }

  function closeSelector() {
    state.selectorTokens = [];
    state.selectorAnchor = null;
    state.selectorStart = null;
    state.selectorEnd = null;
    els.selectorChips.replaceChildren();
    els.selectorPreview.textContent = "";
    els.selectorConfirm.disabled = true;
    els.selectorPanel.hidden = true;
  }

  function renderSelectorChips() {
    els.selectorChips.replaceChildren();
    const { selectorTokens, selectorStart, selectorEnd } = state;

    selectorTokens.forEach((word, idx) => {
      const btn = el("button", "word-chip", word);
      btn.type = "button";
      const isSelected =
        selectorStart !== null && selectorEnd !== null && idx >= selectorStart && idx <= selectorEnd;
      btn.setAttribute("aria-pressed", String(isSelected));
      btn.addEventListener("click", () => handleChipClick(idx));
      els.selectorChips.appendChild(btn);
    });

    if (selectorStart !== null && selectorEnd !== null) {
      const selectedPhrase = selectorTokens.slice(selectorStart, selectorEnd + 1).join(" ");
      els.selectorPreview.textContent = `Обрано: ${selectedPhrase}`;
      els.selectorConfirm.disabled = false;
    } else {
      els.selectorPreview.textContent = "";
      els.selectorConfirm.disabled = true;
    }
  }

  function handleChipClick(index) {
    if (state.selectorStart === null) {
      state.selectorAnchor = index;
      state.selectorStart = index;
      state.selectorEnd = index;
    } else if (state.selectorStart === index && state.selectorEnd === index) {
      state.selectorAnchor = null;
      state.selectorStart = null;
      state.selectorEnd = null;
    } else if (state.selectorStart === state.selectorEnd) {
      const anchor = state.selectorAnchor ?? state.selectorStart;
      state.selectorStart = Math.min(anchor, index);
      state.selectorEnd = Math.max(anchor, index);
    } else {
      state.selectorAnchor = index;
      state.selectorStart = index;
      state.selectorEnd = index;
    }
    renderSelectorChips();
  }

  function openSelector(spanishText) {
    const tokens = tokenizeSpanish(spanishText);
    if (tokens.length <= 1) {
      const single = tokens[0] || spanishText.trim();
      if (single) {
        requestExample(single, spanishText);
      }
      return;
    }
    state.selectorTokens = tokens;
    state.selectorAnchor = null;
    state.selectorStart = null;
    state.selectorEnd = null;
    renderSelectorChips();
    els.selectorPanel.hidden = false;
  }

  async function callApi(payload) {
    const apiUrl = getApiUrl();
    if (!apiUrl) {
      throw new Error("Не задано адресу API у frontend/config.js.");
    }
    if (!navigator.onLine) {
      throw new Error("Немає з'єднання з інтернетом.");
    }
    const token = safeStorageGet(TOKEN_KEY);
    if (!token) {
      showAuthModal("Введіть пароль доступу.");
      return null;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-App-Token": token,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const data = await res.json().catch(() => null);

      if (res.status === 401) {
        safeStorageRemove(TOKEN_KEY);
        showAuthModal("Невірний пароль. Спробуйте ще раз.");
        return null;
      }

      if (!res.ok) {
        const message =
          (data && data.error && typeof data.error.message === "string" && data.error.message) ||
          "Сталася помилка сервера. Спробуйте ще раз.";
        throw new Error(message);
      }

      if (!data || typeof data !== "object") {
        throw new Error("Сервер повернув некоректну відповідь.");
      }
      return data;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Час очікування відповіді вичерпано. Спробуйте ще раз.");
      }
      if (err instanceof TypeError) {
        throw new Error("Не вдалося з'єднатися з сервером. Перевірте мережу або CORS.");
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function runAction(fn) {
    if (state.isLoading) return;
    state.isLoading = true;
    updateControls();
    renderChat();
    try {
      await fn();
    } catch (err) {
      pushMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Невідома помилка.",
      });
    } finally {
      state.isLoading = false;
      updateControls();
      renderChat();
    }
  }

  async function handleTranslateSubmit(event) {
    event.preventDefault();
    if (state.isLoading) return;

    const text = els.messageInput.value.trim();
    if (!text) return;
    if (text.length > MAX_INPUT_LENGTH) {
      pushMessage({
        type: "error",
        text: `Текст не може бути довшим за ${MAX_INPUT_LENGTH} символів.`,
      });
      return;
    }

    closeSelector();
    pushMessage({ type: "user", text });
    els.messageInput.value = "";
    autoResizeInput();
    updateControls();

    let restoreText = false;
    await runAction(async () => {
      try {
        const data = await callApi({ action: "translate", text });
        if (!data) {
          restoreText = true;
          return;
        }
        if (typeof data.spanish_text === "string" && data.spanish_text.trim()) {
          state.lastSpanishText = data.spanish_text.trim();
        }
        pushMessage({
          type: "translate",
          source_lang: data.source_lang,
          target_lang: data.target_lang,
          translated_text: data.translated_text,
          spanish_text: data.spanish_text,
          is_idiom: Boolean(data.is_idiom),
          idiom_note: data.idiom_note || "",
        });
      } catch (err) {
        restoreText = true;
        throw err;
      }
    });

    if (restoreText && !els.messageInput.value) {
      els.messageInput.value = text;
      autoResizeInput();
      updateControls();
    }
  }

  async function handleExplain() {
    if (state.isLoading || !state.lastSpanishText) return;
    closeSelector();
    const spanishText = state.lastSpanishText;

    await runAction(async () => {
      const data = await callApi({ action: "explain", spanish_text: spanishText });
      if (!data) return;
      pushMessage({
        type: "explain",
        spanish_text: data.spanish_text || spanishText,
        vocabulary: Array.isArray(data.vocabulary) ? data.vocabulary : [],
        grammar: Array.isArray(data.grammar) ? data.grammar : [],
        summary_uk: data.summary_uk || "",
      });
    });
  }

  async function requestExample(target, context) {
    closeSelector();
    await runAction(async () => {
      const data = await callApi({ action: "example", target, context });
      if (!data) return;
      pushMessage({
        type: "example",
        target: data.target || target,
        example_es: data.example_es || "",
        level: data.level || "",
      });
    });
  }

  function handleExampleClick() {
    if (state.isLoading || !state.lastSpanishText) return;
    openSelector(state.lastSpanishText);
  }

  function handleClear() {
    state.messages = [];
    state.lastSpanishText = "";
    closeSelector();
    safeStorageRemove(HISTORY_KEY);
    // Intentionally keep TOKEN_KEY so the saved password stays in localStorage.
    updateControls();
    renderChat();
  }

  function bindEvents() {
    els.chatForm.addEventListener("submit", handleTranslateSubmit);

    els.messageInput.addEventListener("input", () => {
      autoResizeInput();
      updateControls();
    });

    els.messageInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (!els.sendBtn.disabled) {
          els.chatForm.requestSubmit();
        }
      }
    });

    els.explainBtn.addEventListener("click", handleExplain);
    els.exampleBtn.addEventListener("click", handleExampleClick);
    els.settingsBtn.addEventListener("click", openSettings);
    els.clearBtn.addEventListener("click", handleClear);

    els.settingsClose.addEventListener("click", closeSettings);
    els.settingsOverlay.addEventListener("click", (event) => {
      if (event.target === els.settingsOverlay) {
        closeSettings();
      }
    });
    for (const btn of els.themeOptions) {
      btn.addEventListener("click", () => {
        setTheme(btn.dataset.themeValue || DEFAULT_THEME);
      });
    }
    els.settingsSendButton.addEventListener("change", () => {
      const visible = els.settingsSendButton.checked;
      applySendButton(visible);
      safeStorageSet(SEND_BUTTON_KEY, String(visible));
    });
    els.settingsPasswordForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const nextPassword = els.settingsPassword.value;
      if (!nextPassword) return;
      safeStorageSet(TOKEN_KEY, nextPassword);
      els.settingsPassword.value = "";
      els.settingsStatus.textContent = "Пароль оновлено.";
      els.settingsStatus.hidden = false;
    });
    els.settingsResetPassword.addEventListener("click", () => {
      safeStorageRemove(TOKEN_KEY);
      closeSettings();
      showAuthModal("Пароль скинуто. Введіть новий пароль доступу.");
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !els.settingsOverlay.hidden) {
        closeSettings();
      }
    });

    els.selectorCancel.addEventListener("click", closeSelector);
    els.selectorConfirm.addEventListener("click", () => {
      if (state.selectorStart === null || state.selectorEnd === null) return;
      const target = state.selectorTokens.slice(state.selectorStart, state.selectorEnd + 1).join(" ");
      if (target) {
        requestExample(target, state.lastSpanishText);
      }
    });

    els.authForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = els.authPassword.value;
      if (!value) return;
      safeStorageSet(TOKEN_KEY, value);
      hideAuthModal();
    });

    window.addEventListener("online", updateControls);
    window.addEventListener("offline", updateControls);
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {
          // Ignore registration errors in unsupported contexts (e.g., file://).
        });
      });
    }
  }

  function init() {
    loadTheme();
    applySendButton(safeStorageGet(SEND_BUTTON_KEY) === "true");
    loadHistory();
    bindEvents();
    renderChat();
    updateControls();
    registerServiceWorker();
    if (!safeStorageGet(TOKEN_KEY)) {
      showAuthModal("");
    }
  }

  init();
})();
