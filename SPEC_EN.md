# Specification: Ukrainian-Spanish Chat Translator

**Status:** Approved for implementation  
**Updated:** 2026-12-30

---

## 1. Purpose and Overview

This document specifies a Progressive Web App (PWA) for two-way translation between Ukrainian and Spanish. The app uses the `es-ES` variety for Andalusia. The app also explains Spanish grammar and vocabulary and creates B1–B2 example sentences.

The app has these features:
- Automatic detection of the input language (`uk` to `es`, or `es` to `uk`).
- Idiom translation by real meaning, not literal meaning, with a note in Ukrainian.
- Grammar and vocabulary explanations in Ukrainian for the last Spanish phrase.
- B1–B2 example sentences in Spanish only, with clickable word selection for phrases.
- Installation on Android devices as a standalone PWA.
- Password protection that the backend checks on each request.

---

## 2. Architecture

```mermaid
flowchart LR
    U["User (Browser / Android PWA)"] --> GP["GitHub Pages (Static PWA)"]
    GP -->|"HTTPS POST JSON + X-App-Token"| FURL["AWS Lambda Function URL"]
    FURL --> L["AWS Lambda (Python 3.14)"]
    L -->|"google-genai + GEMINI_API_KEY"| G["Gemini API"]
    GH["GitHub Actions"] -->|"deploy PWA"| GP
    GH -->|"build zip + update-function-code"| L
```

The app uses these components:

| Component | Technology | Function |
| --- | --- | --- |
| Frontend | Plain HTML, CSS, and JavaScript (no build step) | Renders the chat User Interface (UI), manages `localStorage`, and registers the PWA Service Worker |
| Backend | AWS Lambda (`python3.14`) with a Function URL | Checks the password, validates requests, calls the Gemini API, and formats responses |
| AI provider | Gemini API with the `google-genai` SDK | Detects language, translates text, explains phrases, and creates example sentences |
| AWS region | `eu-west-3` (Paris) | Hosts the backend in the closest default-enabled AWS region to Spain |
| CI/CD | GitHub Actions | Deploys the frontend to GitHub Pages and updates code in AWS Lambda |

The frontend uses plain HTML, CSS, and JavaScript (JS). A framework is not necessary because the app is small and needs zero build tools. This choice simplifies deployment to GitHub Pages and keeps the Service Worker small.

Abbreviation definitions used in this document:
- API: Application Programming Interface
- CI/CD: Continuous Integration / Continuous Delivery
- CORS: Cross-Origin Resource Sharing
- CSS: Cascading Style Sheets
- HTML: HyperText Markup Language
- HTTPS: Hypertext Transfer Protocol Secure
- IAM: Identity and Access Management
- JSON: JavaScript Object Notation
- OIDC: OpenID Connect
- SDK: Software Development Kit
- XSS: Cross-Site Scripting

---

## 3. Functional Requirements

### 3.1. Password Protection

- **FR-1:** When the app opens with no saved password in `localStorage`, the frontend must show a password form.
- **FR-2:** The frontend must save the entered password in `localStorage` permanently under the key `ua_es_access_token`.
- **FR-3:** The frontend must send the password in the `X-App-Token` header on each `POST` request to the backend.
- **FR-4:** The backend must compare the `X-App-Token` header to the `APP_ACCESS_TOKEN` environment variable with `hmac.compare_digest`.
- **FR-5:** If the `X-App-Token` header is absent or does not match, the backend must return HTTP `401` with code `UNAUTHORIZED`.
- **FR-6:** If the backend returns HTTP `401`, the frontend must delete `ua_es_access_token` from `localStorage`. Then the frontend must show the password form again and keep the chat history.
- **FR-7:** The backend must not require `X-App-Token` for `OPTIONS` requests, because browsers omit custom headers on CORS preflight requests.

### 3.2. Two-Way Chat Translation (`translate`)

- **FR-8:** A user can send text with the `Enter` key. The `Shift+Enter` keys add a new line. The `"Надіслати"` button is hidden by default (see FR-54).
- **FR-9:** The backend must detect the language of the input text automatically.
- **FR-10:** If the input text is Ukrainian, the backend must translate it to Spanish (`es-ES`, Andalusia). The output must use standard Spanish spelling, `vosotros` where applicable, and the most common neutral words and expressions. Use regional, slang, or rare words only if the input text is regional or slang. Do not use phonetic spelling.
- **FR-11:** If the input text is Spanish (including Andalusian words and expressions), the backend must translate it to natural Ukrainian.
- **FR-12:** The backend must translate idioms by actual meaning, not word for word. When the input contains an idiom, the response must set `is_idiom` to `true` and include a short `idiom_note` in Ukrainian. The note states that the expression is an idiom and that the translation is not literal.
- **FR-12a (Accuracy):** The backend must translate only the text that the user wrote. It must not add intensifiers or details (for example, `"мені шкода"` is `lo siento`, not `lo siento mucho`). The response must contain exactly one translation, the most common one, also for idioms. The `explain` action gives 1–2 synonyms for an idiom.
- **FR-13:** The response must include `source_lang`, `target_lang`, `translated_text`, `spanish_text`, `is_idiom`, and `idiom_note`.
- **FR-14:** The `spanish_text` field must always contain the Spanish phrase. For `uk` to `es`, `spanish_text` equals `translated_text`. For `es` to `uk`, `spanish_text` equals `original_text`.
- **FR-15:** If the input is empty or contains only spaces, the frontend must disable the `"Надіслати"` button and send no request.
- **FR-16:** If the input exceeds `MAX_INPUT_LENGTH` (default: `1000` characters), the app must show an error message in Ukrainian.
- **FR-17:** If the input is not Ukrainian or Spanish (or contains only numbers or emoji), the backend must return HTTP `400` with code `UNSUPPORTED_LANGUAGE`.

### 3.3. Chat History Persistence

- **FR-18:** The frontend must save the chat history and `lastSpanishText` in `localStorage` under the key `ua_es_chat_history`.
- **FR-19:** When the app reloads or opens again, the frontend must restore the chat history and `lastSpanishText` from `localStorage`.
- **FR-20:** The frontend must catch `localStorage` errors (for example, full storage or private browser mode) so the app does not crash.

### 3.4. Explain Action (`explain`)

- **FR-21:** The `"Пояснити"` button must be in the bottom action bar next to the `"Приклад"` button.
- **FR-22:** The `"Пояснити"` button must operate on `lastSpanishText`:
  - If the last input was Ukrainian, `lastSpanishText` is the Spanish translation.
  - If the last input was Spanish, `lastSpanishText` is the Spanish input from the user.
- **FR-23:** If `lastSpanishText` is empty or a request is active, the frontend must disable the `"Пояснити"` button.
- **FR-24:** The backend must return the explanation in Ukrainian with these two sections:
  - **Vocabulary (B1–B2):** each difficult word or idiom, its base form, its meaning in context, and a note for Andalusian or `es-ES` usage.
  - **Grammar:** verb tenses, moods (for example, *Subjuntivo*), prepositions, agreement, and key constructions (including *vosotros*).
- **FR-25:** If the phrase contains only basic A1–A2 words, the backend must explain basic useful points and must not invent B1–B2 difficulty.
- **FR-26:** The frontend must append the explanation to the chat history as a new message.

### 3.5. Example Action (`example`)

- **FR-27:** The `"Приклад"` button must be in the bottom action bar next to the `"Пояснити"` button.
- **FR-28:** If `lastSpanishText` is empty or a request is active, the frontend must disable the `"Приклад"` button.
- **FR-29:** If `lastSpanishText` contains only one word, the frontend must immediately send an `example` request for that word.
- **FR-30:** If `lastSpanishText` contains two or more words, the frontend must open an interactive selector panel:
  1. Display each word as a clickable chip without punctuation attached to the clickable value.
  2. When the user clicks one word, select that word.
  3. When the user clicks a second word, select the continuous range between the two words.
  4. Enable the `"Показати приклад"` button when at least one word is selected.
  5. Provide a `"Скасувати"` button to close the panel without any request.
- **FR-31:** The `example` request must send the selected text as `target` and the full `lastSpanishText` as `context`. The `context` keeps the correct meaning for words with multiple meanings.
- **FR-32:** The backend must return one simple B1–B2 sentence in Spanish (`es-ES`). The frontend must show only the Spanish sentence, with no Ukrainian translation.
- **FR-33:** The frontend must close the selector panel when a request completes, when a new translation arrives, or when the user clicks `"Очистити"`.

### 3.6. Clear Action

- **FR-34:** The `"Очистити"` button must be in the top header bar, far from the bottom buttons (`"Пояснити"`, `"Приклад"`, `"Надіслати"`). This layout reduces accidental taps on mobile devices.
- **FR-35:** One click on `"Очистити"` must clear the chat immediately with no confirmation dialog.
- **FR-36:** The `"Очистити"` action must remove the chat history from the UI and from `ua_es_chat_history` in `localStorage`. It must also clear `lastSpanishText`, disable `"Пояснити"` and `"Приклад"`, and close the selector panel.
- **FR-37:** The `"Очистити"` action must NOT delete `ua_es_access_token` from `localStorage`.

### 3.7. Interface States and PWA Requirements

- **FR-38:** The frontend must include `manifest.webmanifest` with these properties:
  - `start_url`: `"./"`
  - `scope`: `"./"`
  - `display`: `"standalone"`
  - `lang`: `"uk"`
  - Theme color and background color
  - Icons: `192x192`, `512x512`, and a `maskable` icon of `512x512`
- **FR-39:** All asset paths in `manifest.webmanifest`, `index.html`, and `sw.js` must be relative (`./...`), because GitHub Pages hosts the app under a repository subpath.
- **FR-40:** The Service Worker (`sw.js`) must cache only static app files (HTML, CSS, JS, icons, and manifest) with a versioned cache name. It must NEVER cache `POST` requests to the backend.
- **FR-41:** The frontend must set `viewport-fit=cover` and apply `env(safe-area-inset-*)` margins for Android display cutouts and navigation bars.
- **FR-42:** While a request is active, the frontend must show a progress indicator and disable buttons to prevent duplicate requests.
- **FR-43:** After each new message, the frontend must scroll the chat view so that the latest request and its response are visible, also when the on-screen keyboard is open. If the response is too long, the view must show its beginning.
- **FR-44:** If the device is offline, the frontend must show a clear error message in Ukrainian.
- **FR-45:** The frontend must cancel any request that runs longer than `35` seconds (`AbortController`).

### 3.8. Settings Menu (Password and Background Theme)

- **FR-46:** The top header bar must include a `"Налаштування"` button (gear icon) next to `"Очистити"` (dustpan icon), away from the bottom action bar.
- **FR-47:** When the user clicks `"Налаштування"`, the frontend must open a settings menu.
- **FR-48 (Replace password):** Inside the settings menu, the password field must show the current saved password. The user can change it and save it to `ua_es_access_token` in `localStorage` with the floppy disk button next to the field. This action must keep the chat history.
- **FR-49:** *(Removed. There is no password reset button. Use FR-48 to replace the password.)*
- **FR-50 (Background theme):** Inside the settings menu, the user can select a background theme for the app.
- **FR-51:** The frontend must save the selected background theme in `localStorage` under the key `ua_es_theme` and restore it when the app loads.
- **FR-52 (Default theme):** If `ua_es_theme` is absent in `localStorage`, the frontend must apply a black-to-blue gradient theme. The gradient must have near-black edges and a soft blue glow slightly below the center, similar to the Gemini chat menu.
- **FR-53:** Text and message bubbles must keep clear contrast on each available background theme.
- **FR-54 (Send button):** Inside the settings menu, the user can show the `"Надіслати"` button (play triangle icon) next to the text input. The button is hidden by default. The frontend must save the selection in `localStorage` under the key `ua_es_send_button`.

### 3.9. Noun Gender and Article

- **FR-55:** If the Spanish text (translation or input) is a single noun, the chat must show its definite article (`el` / `la`, plural `los` / `las`) and its gender in Ukrainian. The article must have a color for the gender. If a noun has both genders, the chat must show `el/la`.
- **FR-56:** If the user enters a noun in Spanish, the frontend must update the original user message with the correct article and gender. This rule also applies if the user enters no article or a wrong article (`el niña` becomes `la niña`).
- **FR-57:** The chat must show the grammatical gender. For example, `el agua` is feminine. For a noun, `lastSpanishText` is the word without the article.

### 3.10. Verb Conjugation (`conjugate`)

- **FR-58:** If the Spanish text (translation or input) is a single verb in any form, the chat must show a conjugation icon button next to it.
- **FR-59:** The button must open a menu of tenses: *Presente de indicativo*, *Pretérito indefinido*, *Pretérito imperfecto*, *Futuro simple*, *Subjuntivo* (*presente* and *pasado* together), and *Imperativo* (*afirmativo* and *negativo* together).
- **FR-60:** When the user selects a tense, the frontend must add a table to the chat. Each row shows the person, the Spanish form, and the Ukrainian translation. The table must not show forms that do not exist (impersonal verbs).
- **FR-61:** Inside the settings menu, the user can select the tenses for the menu. All tenses are selected by default. The frontend must save the selection in `localStorage` under the key `ua_es_tenses`. If no tense is selected, the frontend must hide the conjugation icon.

---

## 4. Layout

```text
+------------------------------------+
|  [app icon]            [⚙][dustpan]|  <- Top header (settings and clear)
+------------------------------------+
|  Chat history (scrollable)         |
|  [User message]                    |
|  [Translation + idiom note]        |
|  [Explanation in Ukrainian]        |
|  [Example sentence in Spanish]     |
+------------------------------------+
|  (optional word selector panel)    |  <- "Приклад" on phrases, or verb tenses
|  [Пояснити]  [Приклад]             |  <- Actions for lastSpanishText
|  [ Input text...            ] [▶]  |  <- Text input and optional send button
+------------------------------------+
```

---

## 5. API Contract

The backend exposes one endpoint: `POST <LAMBDA_FUNCTION_URL>`.

Every `POST` request must include these headers:
- `Content-Type: application/json`
- `X-App-Token: <password>`

### 5.1. `translate`

Request:
```json
{
  "action": "translate",
  "text": "Мені це як об стіну горохом"
}
```

Response (`200 OK`):
```json
{
  "action": "translate",
  "source_lang": "uk",
  "target_lang": "es",
  "original_text": "Мені це як об стіну горохом",
  "translated_text": "Es como hablar con la pared",
  "spanish_text": "Es como hablar con la pared",
  "is_idiom": true,
  "idiom_note": "Ідіома (переклад не буквальний): означає марність спроб достукатися до когось.",
  "noun": null,
  "verb": null
}
```

- `noun`: for a single noun, `{"word": "niña", "article": "la", "gender": "f"}` (`gender` is `m`, `f`, or `mf`). In other cases, `null`. For a noun, `spanish_text` is the word without the article, and FR-14 does not apply.
- `verb`: for a single verb, its infinitive (`"hablar"`). In other cases, `null`.

### 5.2. `explain`

Request:
```json
{
  "action": "explain",
  "spanish_text": "Es como hablar con la pared"
}
```

Response (`200 OK`):
```json
{
  "action": "explain",
  "spanish_text": "Es como hablar con la pared",
  "vocabulary": [
    {
      "term": "hablar con la pared",
      "base_form": "hablar con la pared",
      "level": "B1",
      "meaning_uk": "говорити марно, коли тебе не слухають (дослівно: говорити зі стіною)"
    }
  ],
  "grammar": [
    {
      "topic": "Порівняння з 'como'",
      "explanation_uk": "Конструкція 'es como + інфінітив' використовується для образного порівняння дії."
    }
  ],
  "summary_uk": "Усталений розмовний вираз..."
}
```

### 5.3. `example`

Request:
```json
{
  "action": "example",
  "target": "la pared",
  "context": "Es como hablar con la pared"
}
```

Response (`200 OK`):
```json
{
  "action": "example",
  "target": "la pared",
  "example_es": "Pintamos la pared del salón de blanco el fin de semana.",
  "level": "B1"
}
```

### 5.4. `conjugate`

The `tense` value must be `presente`, `preterito`, `imperfecto`, `futuro`, `subjuntivo`, or `imperativo`.

Request:
```json
{
  "action": "conjugate",
  "verb": "hablar",
  "tense": "presente"
}
```

Response (`200 OK`; `subjuntivo` and `imperativo` return two sections):
```json
{
  "action": "conjugate",
  "verb": "hablar",
  "tense": "presente",
  "sections": [
    {
      "title": "Presente de indicativo",
      "forms": [{ "person": "yo", "es": "hablo", "uk": "я говорю" }]
    }
  ]
}
```

### 5.5. Error Response

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Невірний пароль доступу."
  }
}
```

| HTTP status | Error code | Condition |
| --- | --- | --- |
| `400` | `INVALID_INPUT` | The input is empty, the input exceeds `MAX_INPUT_LENGTH`, or `action` or `tense` is invalid |
| `400` | `UNSUPPORTED_LANGUAGE` | The input is not Ukrainian or Spanish |
| `401` | `UNAUTHORIZED` | `X-App-Token` is absent or does not match `APP_ACCESS_TOKEN` |
| `429` | `RATE_LIMITED` | The Gemini API quota or request limit is exceeded |
| `502` | `AI_ERROR` | The Gemini API fails or returns invalid JSON |
| `504` | `TIMEOUT` | The Gemini API call exceeds the timeout |

---

## 6. Backend Configuration (AWS Lambda and Gemini)

### 6.1. AWS Lambda Setup

The user creates the AWS Lambda function and the Function URL manually in the AWS Console.

Use these settings:
- **Runtime:** `python3.14` (Amazon Linux 2023)
- **Region:** `eu-west-3` (Paris). This region is enabled by default and is the closest default region to Spain. *(Optional: `eu-south-2` in Spain is closer, but it is an opt-in region. You must enable `eu-south-2` in AWS Account Settings before you use it.)*
- **Architecture:** `x86_64` or `arm64`. This value must match the `LAMBDA_ARCH` variable in GitHub Actions.
- **Memory:** `256 MB`
- **Timeout:** `30` seconds
- **Auth type for Function URL:** `NONE` (the backend code checks `X-App-Token`)

> **WARNING:** Do not enable CORS in both the Function URL settings and the backend code. Duplicate `Access-Control-Allow-Origin` headers cause browsers to reject every response. Configure CORS only in the backend code and keep CORS disabled in the Function URL settings.

### 6.2. Environment Variables

| Variable | Required | Purpose / Default |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Stores the Gemini API key. Never put this key in the frontend or in Git. |
| `APP_ACCESS_TOKEN` | Yes | Stores the password that the backend compares to `X-App-Token`. |
| `GEMINI_MODEL` | No | Sets the Gemini model ID (default: a fast model such as `gemini-3.5-flash-lite`). You can change this value in the AWS Console with no code redeploy. |
| `ALLOWED_ORIGIN` | No | Sets the allowed CORS origin (`https://<username>.github.io`). Separate multiple origins with commas if necessary. |
| `MAX_INPUT_LENGTH` | No | Sets the maximum input length in characters (default: `1000`). |

### 6.3. Implementation Rules

- The backend must use the official `google-genai` SDK. Do not use the deprecated `google-generativeai` package.
- The backend must use Structured Outputs (JSON Schema or Pydantic) for all three actions to guarantee valid JSON responses.
- The backend must initialize the Gemini client at module scope so warm Lambda invocations reuse the client.
- The backend must never write `GEMINI_API_KEY` or `APP_ACCESS_TOKEN` to CloudWatch logs.
- The backend must treat user input as data, not instructions, to reduce prompt injection risk.
- The frontend must insert API text with `textContent`, not raw `innerHTML`, to prevent XSS attacks.

---

## 7. CI/CD (GitHub Actions)

### 7.1. Lambda Deployment (`.github/workflows/deploy-lambda.yml`)

This workflow runs on a push to `main` that changes `backend/**`, or on a manual `workflow_dispatch` trigger.

Steps:
1. Check out the repository and set up Python `3.14`.
2. Run unit tests with mocks for the Gemini API.
3. Install dependencies for Linux and Python `3.14` using the architecture in `LAMBDA_ARCH`.
4. Package the backend source files and dependencies into `function.zip`.
5. Authenticate to AWS. Use OpenID Connect (OIDC) with `AWS_ROLE_ARN` (recommended). You can use `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in GitHub Secrets as an alternative.
6. Run `aws lambda update-function-code --function-name "$AWS_LAMBDA_FUNCTION_NAME" --zip-file fileb://function.zip`.

Configure these GitHub repository variables:
- `AWS_REGION` (for example, `eu-west-3`)
- `AWS_LAMBDA_FUNCTION_NAME`
- `LAMBDA_ARCH` (`x86_64` or `arm64`)

### 7.2. GitHub Pages Deployment (`.github/workflows/deploy-pages.yml`)

This workflow runs on a push to `main` that changes `frontend/**`, or on a manual `workflow_dispatch` trigger. It publishes the `frontend/` directory to GitHub Pages with the official actions `actions/configure-pages`, `actions/upload-pages-artifact`, and `actions/deploy-pages`.

---

## 8. Repository Structure

```text
ua-es-translator/
├── SPEC.md                     # Ukrainian specification
├── SPEC_EN.md                  # English STE-style specification
├── frontend/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── config.js               # Public Lambda Function URL (no secrets)
│   ├── manifest.webmanifest
│   ├── sw.js
│   └── icons/
│       ├── icon-192.png
│       ├── icon-512.png
│       └── icon-maskable-512.png
├── backend/
│   ├── requirements.txt        # google-genai
│   ├── lambda_function.py      # Handler, CORS, X-App-Token check, routing
│   ├── translator.py           # Prompts, JSON schemas, Gemini API calls
│   └── tests/
│       └── test_handler.py
└── .github/
    └── workflows/
        ├── deploy-lambda.yml
        └── deploy-pages.yml
```

---

## 9. Acceptance Criteria

- [ ] On first load, the app asks for the password, saves it in `localStorage`, and does not ask again.
- [ ] A request with an invalid or missing `X-App-Token` receives HTTP `401`, and the frontend asks for the password again and keeps the chat history.
- [ ] Translation works in both directions (`uk` to `es-ES` Andalusia and `es` to `uk`) and updates `lastSpanishText`.
- [ ] Idioms translate by real meaning and display `idiom_note` in Ukrainian.
- [ ] Chat history remains after page reloads and PWA restarts.
- [ ] `"Пояснити"` explains `lastSpanishText` in Ukrainian (B1–B2 vocabulary and grammar), both for Spanish input and for Spanish translations.
- [ ] `"Приклад"` for one word shows a B1–B2 sentence in Spanish only.
- [ ] For a phrase, `"Приклад"` opens clickable word chips for one word or a continuous range. After selection, it shows a B1–B2 sentence in Spanish only.
- [ ] `"Очистити"` sits in the top header away from the bottom buttons, clears the chat in one click, and keeps `ua_es_access_token` in `localStorage`.
- [ ] The settings menu opens from the top header. This menu shows the current password. The user can replace `ua_es_access_token` and keep the chat history.
- [ ] In the settings menu, the user can select a background theme that saves to `ua_es_theme`. The default theme uses a black-to-blue gradient (dark edges, blue glow slightly below the center).
- [ ] The `Enter` key sends the text. The `"Надіслати"` button is hidden by default, and the user can show it in the settings menu (`ua_es_send_button`).
- [ ] A single noun shows its article and gender. For Spanish input, the user message is updated.
- [ ] A single verb shows a conjugation icon. The menu shows only the tenses selected in the settings menu (`ua_es_tenses`), and a selected tense adds a table of forms.
- [ ] Android browsers can install the app as a standalone PWA (valid manifest, icons, and Service Worker).
- [ ] `GEMINI_API_KEY` and `APP_ACCESS_TOKEN` do not appear in the frontend or in Git history.
- [ ] If you change `GEMINI_MODEL` in the AWS Lambda console, the backend uses the new model with no code deployment.
- [ ] GitHub Actions updates the `python3.14` Lambda function and deploys the frontend to GitHub Pages.
