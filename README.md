# UA ↔ ES Перекладач (Andalucía)

Чат-перекладач Українська ↔ Іспанська (`es-ES`, Андалусія) у форматі Android-сумісного PWA з поясненнями B1–B2 українською та прикладами іспанською.

Специфікація: [SPEC.md](./SPEC.md) (укр.) | [SPEC_EN.md](./SPEC_EN.md) (STE-style, англ.).

## Налаштування запуску

### 1. AWS Lambda (вручну один раз)
1. Регіон: **`eu-west-3`** (Париж — найближчий стандартний регіон до Іспанії; або `eu-south-2`, якщо увімкнути opt-in регіон Іспанії в AWS Account Settings).
2. Створіть функцію з runtime **`python3.14`**, пам'ять `256 MB`, timeout `30 s`, архітектура `x86_64` або `arm64`.
3. Увімкніть **Function URL** з Auth type **`NONE`** і **залиште CORS вимкненим у налаштуваннях Function URL** (CORS обробляє сам код Lambda, щоб заголовки не дублювалися).
4. Додайте змінні середовища у Lambda:
   - `GEMINI_API_KEY` — ваш ключ Gemini API;
   - `APP_ACCESS_TOKEN` — ваш пароль доступу до чату;
   - `ALLOWED_ORIGIN` — `https://<ваш-username>.github.io` (для локального тестування можна додати через кому `http://localhost:8080`);
   - `GEMINI_MODEL` *(опціонально)* — за замовчуванням `gemini-3.5-flash-lite` (можна змінювати будь-коли без передеплою);
   - `MAX_INPUT_LENGTH` *(опціонально)* — за замовчуванням `1000`.

### 2. Фронтенд (GitHub Pages)
1. Вставте створений Function URL у [`frontend/config.js`](./frontend/config.js) (`apiUrl`).
2. У GitHub-репозиторії відкрийте **Settings → Pages → Source: GitHub Actions**.

### 3. GitHub Actions для оновлення Lambda
Додайте у **Settings → Secrets and variables → Actions**:
- **Secret:** `AWS_ROLE_ARN` — ARN IAM-ролі для GitHub OIDC із правом `lambda:UpdateFunctionCode` на вашу функцію *(або замініть крок OIDC у `.github/workflows/deploy-lambda.yml` на `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`)*.
- **Variables:**
  - `AWS_LAMBDA_FUNCTION_NAME` — ім'я вашої Lambda-функції;
  - `AWS_REGION` — `eu-west-3` (або `eu-south-2`);
  - `LAMBDA_ARCH` — `x86_64` або `arm64` (має збігатися з архітектурою Lambda).

### 4. Встановлення на Android
Відкрийте URL GitHub Pages у Chrome на Android → меню `⋮` → **Додати на головний екран** / **Встановити застосунок**.

## Локальна перевірка
```powershell
python3 -m unittest discover -s backend/tests -v
node --check frontend/app.js
node --check frontend/sw.js
node --check frontend/config.js
```
