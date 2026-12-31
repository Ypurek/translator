(() => {
  "use strict";

  const TOKEN_KEY = "ua_es_access_token";
  const HISTORY_KEY = "ua_es_chat_history";
  const THEME_KEY = "ua_es_theme";
  const SEND_BUTTON_KEY = "ua_es_send_button";
  const TENSES_KEY = "ua_es_tenses";
  // Keys match TENSES in backend/translator.py.
  const TENSES = {
    presente: "Presente de indicativo",
    preterito: "Pretérito indefinido",
    imperfecto: "Pretérito imperfecto",
    futuro: "Futuro simple",
    subjuntivo: "Subjuntivo (presente y pasado)",
    imperativo: "Imperativo (afirmativo y negativo)",
  };
  const GENDER_LABELS = { m: "чол. рід", f: "жін. рід", mf: "чол./жін. рід" };
  const CONJUGATE_ICON =
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="2" /><path d="M7 12h12M7 12c5 0 4-7 9-7h3M7 12c5 0 4 7 9 7h3" /></svg>';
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
    tenses: Object.keys(TENSES),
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
    settingsTenses: document.getElementById("settings-tenses"),
    settingsPasswordForm: document.getElementById("settings-password-form"),
    settingsPassword: document.getElementById("settings-password"),
    settingsStatus: document.getElementById("settings-status"),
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
    tensePanel: document.getElementById("tense-panel"),
    tenseTitle: document.getElementById("tense-title"),
    tenseChips: document.getElementById("tense-chips"),
    tenseCancel: document.getElementById("tense-cancel"),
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

  // Fills node with text; a noun gets its article and gender, a verb gets the conjugation button.
  function appendText(node, text, msg) {
    if (msg.noun) {
      const { article, word, gender } = msg.noun;
      node.appendChild(el("span", `article article-${gender}`, article));
      node.appendChild(document.createTextNode(` ${word} `));
      node.appendChild(el("span", "gender-label", GENDER_LABELS[gender]));
      return node;
    }
    node.appendChild(document.createTextNode(text));
    if (msg.verb && state.tenses.length > 0) {
      const btn = el("button", "btn-conjugate");
      btn.type = "button";
      btn.title = `Дієвідмінювання: ${msg.verb}`;
      btn.setAttribute("aria-label", btn.title);
      btn.innerHTML = CONJUGATE_ICON;
      btn.disabled = state.isLoading;
      btn.addEventListener("click", () => openTensePanel(msg.verb));
      node.appendChild(btn);
    }
    return node;
  }

  function renderMessage(msg) {
    if (msg.type === "user") {
      return appendText(el("article", "msg msg-user"), msg.text, msg);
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
      article.appendChild(appendText(el("div", "msg-main"), msg.translated_text, msg));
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

    if (msg.type === "conjugate") {
      const meta = el("div", "msg-meta");
      meta.appendChild(el("span", "", "Дієвідмінювання"));
      article.appendChild(meta);
      article.appendChild(el("div", "msg-main", msg.verb));
      for (const section of msg.sections) {
        const block = el("div", "explain-block");
        block.appendChild(el("h3", "", section.title));
        const table = el("table", "conjugation");
        for (const form of section.forms) {
          const row = table.insertRow();
          const person = el("th", "", form.person);
          person.scope = "row";
          row.append(person, el("td", "explain-term", form.es), el("td", "", form.uk));
        }
        block.appendChild(table);
        article.appendChild(block);
      }
      return article;
    }

    return el("article", "msg msg-bot", msg.text || "");
  }

  // Shows the newest request with its response; a long response starts from its top.
  function scrollToLatest() {
    let anchor = els.chatLog.lastElementChild;
    if (anchor.previousElementSibling?.matches(".msg-user")) {
      anchor = anchor.previousElementSibling;
    }
    els.chatLog.scrollTop = anchor.offsetTop - els.chatLog.offsetTop - 12;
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

    scrollToLatest();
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

  function loadTenses() {
    try {
      const saved = JSON.parse(safeStorageGet(TENSES_KEY));
      if (Array.isArray(saved)) {
        state.tenses = Object.keys(TENSES).filter((key) => saved.includes(key));
      }
    } catch {
      // Keep all tenses when the saved value is broken.
    }
    for (const [key, label] of Object.entries(TENSES)) {
      const row = el("label", "settings-toggle");
      const box = el("input");
      box.type = "checkbox";
      box.value = key;
      box.checked = state.tenses.includes(key);
      row.append(box, el("span", "", label));
      els.settingsTenses.appendChild(row);
    }
  }

  function saveTenses() {
    state.tenses = Array.from(els.settingsTenses.querySelectorAll("input:checked"), (box) => box.value);
    safeStorageSet(TENSES_KEY, JSON.stringify(state.tenses));
    els.tensePanel.hidden = true;
    renderChat();
  }

  function openTensePanel(verb) {
    closeSelector();
    els.tenseTitle.textContent = `Оберіть час для «${verb}»:`;
    els.tenseChips.replaceChildren(
      ...state.tenses.map((tense) => {
        const btn = el("button", "word-chip", TENSES[tense]);
        btn.type = "button";
        btn.addEventListener("click", () => requestConjugation(verb, tense));
        return btn;
      })
    );
    els.tensePanel.hidden = false;
    els.tenseChips.firstElementChild.focus();
  }

  function openSettings() {
    els.settingsStatus.hidden = true;
    els.settingsStatus.textContent = "";
    els.settingsPassword.value = safeStorageGet(TOKEN_KEY) || "";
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
    els.tensePanel.hidden = true;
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
    els.tensePanel.hidden = true;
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
    const userMessage = { type: "user", text };
    pushMessage(userMessage);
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
        // The article and the conjugation button belong next to the Spanish text.
        const wordInfo = { noun: data.noun || null, verb: data.verb || null };
        const spanishIsInput = data.source_lang === "es";
        if (spanishIsInput) Object.assign(userMessage, wordInfo);
        pushMessage({
          type: "translate",
          ...(spanishIsInput ? {} : wordInfo),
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

  async function requestConjugation(verb, tense) {
    closeSelector();
    await runAction(async () => {
      const data = await callApi({ action: "conjugate", verb, tense });
      if (!data) return;
      pushMessage({
        type: "conjugate",
        verb: data.verb || verb,
        sections: Array.isArray(data.sections) ? data.sections : [],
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
    els.settingsTenses.addEventListener("change", saveTenses);
    els.settingsPasswordForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const nextPassword = els.settingsPassword.value;
      if (!nextPassword) return;
      safeStorageSet(TOKEN_KEY, nextPassword);
      els.settingsStatus.textContent = "Пароль оновлено.";
      els.settingsStatus.hidden = false;
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !els.settingsOverlay.hidden) {
        closeSettings();
      }
    });

    els.selectorCancel.addEventListener("click", closeSelector);
    els.tenseCancel.addEventListener("click", closeSelector);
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

    // The on-screen keyboard shrinks the chat, so keep the latest messages in view.
    window.addEventListener("resize", () => {
      if (document.activeElement === els.messageInput) scrollToLatest();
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
    loadTenses();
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
