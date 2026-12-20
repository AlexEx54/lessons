#!/usr/bin/env bash
# Записывает настройки магазина Робокассы в .env.
#   npm run robokassa:setup           — локальный .env (по умолчанию тестовый режим)
#   npm run robokassa:setup -- prod   — .env на VPS (по умолчанию боевой режим)

set -Eeuo pipefail

ROOT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

SERVER_HOST=${SERVER_HOST:-179.254.163.97}
SERVER_PORT=${SERVER_PORT:-22}
SERVER_USER=${SERVER_USER:-root}
APP_DIR=${APP_DIR:-/opt/teach_platform}
PUBLIC_URL=${PUBLIC_URL:-https://www.easyclass-edu.ru}
LOCAL_URL=${LOCAL_URL:-}
TARGET=${1:-local}

fail() {
  printf '\nОшибка: %s\n' "$*" >&2
  exit 1
}

# Replaces KEY=... in the file or appends it. `cat >` keeps the file's owner and mode.
upsert_env() {
  local file=$1 key=$2 value=$3 temporary
  temporary=$(mktemp "${file}.XXXXXX")
  grep -v "^${key}=" "$file" > "$temporary" || true
  printf '%s=%s\n' "$key" "$value" >> "$temporary"
  cat "$temporary" > "$file"
  rm -f "$temporary"
}

case "$TARGET" in
  local)
    BASE_URL="$LOCAL_URL"
    DEFAULT_IS_TEST=1
    ;;
  prod)
    BASE_URL="$PUBLIC_URL"
    DEFAULT_IS_TEST=0
    ;;
  *)
    fail "неизвестная цель «${TARGET}». Используйте local или prod"
    ;;
esac

printf 'Настройки Робокассы → %s\n' "$TARGET"
if [[ -n "$BASE_URL" ]]; then
  printf 'ResultURL:  %s/api/payments/robokassa/result\n' "$BASE_URL"
  printf 'SuccessURL: %s/api/payments/robokassa/success\n' "$BASE_URL"
  printf 'FailURL:    %s/api/payments/robokassa/fail\n\n' "$BASE_URL"
else
  printf 'Внимание: для полного цикла оплаты локально нужен HTTPS-туннель (Робокасса не достучится до localhost, а OpStateExt в тестовом режиме не работает).\n'
  printf 'Передайте LOCAL_URL=https://<tunnel> npm run robokassa:setup или проверяйте тестовые платежи на сервере.\n\n'
fi

read -rp 'MerchantLogin: ' MERCHANT_LOGIN
IFS= read -rsp 'Пароль #1 (ввод скрыт): ' PASSWORD1
printf '\n'
IFS= read -rsp 'Пароль #2 (ввод скрыт): ' PASSWORD2
printf '\n'
read -rp 'Алгоритм хеша [SHA256] (MD5/SHA256/SHA512): ' HASH_ALGORITHM
HASH_ALGORITHM=$(printf '%s' "${HASH_ALGORITHM:-SHA256}" | tr '[:lower:]' '[:upper:]' | tr -d '-')
read -rp "Тестовый режим (1 — да, 0 — нет) [${DEFAULT_IS_TEST}]: " IS_TEST
IS_TEST=${IS_TEST:-$DEFAULT_IS_TEST}

[[ "$MERCHANT_LOGIN" =~ ^[A-Za-z0-9._-]+$ ]] || fail 'MerchantLogin может содержать только латиницу, цифры и символы . _ -'
[[ -n "$PASSWORD1" ]] || fail 'Пароль #1 пустой'
[[ -n "$PASSWORD2" ]] || fail 'Пароль #2 пустой'
[[ "$PASSWORD1" != *\"* && "$PASSWORD2" != *\"* ]] || fail 'Пароли не должны содержать двойные кавычки'
case "$HASH_ALGORITHM" in
  MD5|SHA256|SHA512) ;;
  *) fail "неподдерживаемый алгоритм «${HASH_ALGORITHM}». Используйте MD5, SHA256 или SHA512" ;;
esac
case "$IS_TEST" in
  1|0) ;;
  *) fail 'тестовый режим должен быть 1 или 0' ;;
esac

# lib/env.js trims the line and strips one pair of outer quotes, so quoting keeps
# spaces and special symbols of the passwords intact.
QUOTED_PASSWORD1="\"${PASSWORD1}\""
QUOTED_PASSWORD2="\"${PASSWORD2}\""

if [[ "$TARGET" == local ]]; then
  ENV_FILE="$ROOT_DIR/.env"
  touch "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  upsert_env "$ENV_FILE" ROBOKASSA_MERCHANT_LOGIN "$MERCHANT_LOGIN"
  upsert_env "$ENV_FILE" ROBOKASSA_PASSWORD1 "$QUOTED_PASSWORD1"
  upsert_env "$ENV_FILE" ROBOKASSA_PASSWORD2 "$QUOTED_PASSWORD2"
  upsert_env "$ENV_FILE" ROBOKASSA_HASH_ALGORITHM "$HASH_ALGORITHM"
  upsert_env "$ENV_FILE" ROBOKASSA_IS_TEST "$IS_TEST"
  printf '\nГотово: %s обновлён.\n' "$ENV_FILE"
  printf 'Перезапустите npm run dev, чтобы подхватить настройки.\n'
  exit 0
fi

# Secrets go over SSH stdin, so they never appear in a process list or shell history.
ENV_FILE="$APP_DIR/.env"
ssh -p "$SERVER_PORT" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 \
  "${SERVER_USER}@${SERVER_HOST}" bash -s <<REMOTE_SCRIPT
set -Eeuo pipefail
$(declare -f upsert_env)
[[ -f $(printf '%q' "$ENV_FILE") ]] || { echo 'Не найден $ENV_FILE на сервере' >&2; exit 1; }
upsert_env $(printf '%q' "$ENV_FILE") ROBOKASSA_MERCHANT_LOGIN $(printf '%q' "$MERCHANT_LOGIN")
upsert_env $(printf '%q' "$ENV_FILE") ROBOKASSA_PASSWORD1 $(printf '%q' "$QUOTED_PASSWORD1")
upsert_env $(printf '%q' "$ENV_FILE") ROBOKASSA_PASSWORD2 $(printf '%q' "$QUOTED_PASSWORD2")
upsert_env $(printf '%q' "$ENV_FILE") ROBOKASSA_HASH_ALGORITHM $(printf '%q' "$HASH_ALGORITHM")
upsert_env $(printf '%q' "$ENV_FILE") ROBOKASSA_IS_TEST $(printf '%q' "$IS_TEST")
REMOTE_SCRIPT

printf '\nГотово: %s на %s обновлён.\n' "$ENV_FILE" "$SERVER_HOST"
printf 'Настройки подхватятся при следующем npm run deploy (он перезапускает сервис).\n'
