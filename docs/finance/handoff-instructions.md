# Инструкции по продолжению реализации (Handoff Playbook)

**Целевой репозиторий:** `DlightKND/route-planner`  
**Рабочая ветка:** `feat/finance-v17-migration` (актуальный код этапа 5: коммит `cd007b0`)

---

## 1. Быстрый старт нового исполнителя

```bash
git fetch origin
git checkout feat/finance-v17-migration
git pull --ff-only
```

Обязательно прочитать перед началом кода:
1. [handoff-status.md](./handoff-status.md) — точное состояние, коммиты и результаты проверок.
2. [implementation-plan.md](./implementation-plan.md) — полная спецификация этапов 0–9.
3. [backend-architecture.md](./backend-architecture.md) и [architecture.md](./architecture.md) — правила схемы `fin`, расчётов кругов, присутствия GPS и закрытия.
4. [decisions-20261204.md](./decisions-20261204.md) и [finance-golden.json](../../tests/fixtures/finance-golden.json) — зафиксированные решения владельца и эталонные числа.
5. [dlight-v17.html](../mockups/dlight-v17.html) — эталонный UI v17.

---

## 2. Первое обязательное действие — закрыть хвост проверки этапа 5

Перед стартом этапа 6 необходимо довести **Gate 1–6** до чистого зелёного прогона всей 7-спек матрицы Playwright на последнем состоянии `cd007b0`:

```bash
# 1) Статические ворота (после последнего редактирования)
rg -n "!important|html#dlight-ui" src/fin/
rg -n "work_catalog|service_order_items|econ_snapshot" src/fin/
npm run lint
npm run qa:design-patterns

# 2) Полная регрессия Playwright (НЕ запускать одновременно с npm test / PGlite!)
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/ms-playwright/chromium-1255/chrome-linux64/chrome \
  npx playwright test \
    tests/visual/finance-stage5.spec.mjs \
    tests/visual/finance-stage4.spec.mjs \
    tests/visual/finance-stage3.spec.mjs \
    tests/visual/application.spec.mjs \
    tests/visual/canonical-planner.spec.mjs \
    tests/visual/journal-settlement.spec.mjs \
    tests/visual/unassigned-tracks.spec.mjs \
    --project=desktop-1440-light \
    --project=mobile-390-light \
    --workers=2
```

### На что обратить внимание сразу в Gate 6
В прерванном прогоне `application.spec.mjs` на `mobile-390-light` упали 5 кейсов (`admin dashboard-graph`, `admin dashboard-statistics`, `admin request`, `admin task`, `admin task-active`). Проверить причину:
- Если это сдвиг/overflow в `application.spec.mjs` из-за ширины `#orderTaskCirclesHost` на 390px (в `admin task` / `admin task-active`) или общих стилей `fin.css` — поправить локально в [fin.css](../../src/fin/fin.css) без `!important` и `html#dlight-ui`.
- Если это скриншот-дифф или особенность `mock-backend.mjs` для старых фикстур — аккуратно диагностировать отчётом Playwright (`test-results/`) и не ломать контракты защищённых тестов.

---

## 3. Жёсткие правила и ограничения

1. **Ветка:** работать в `feat/finance-v17-migration`. PR `#292` (дамп схемы) не нужен: проверка идёт пробными прогонами с откатом в рабочей базе.
2. **Миграции:** применённые в рабочей базе (по `20261205060219`) не менять; `20261207*` ещё не применены и правятся. `tests/fixtures/finance-golden.json` и `tests/fixtures/*.sql` не менять без решения владельца. Каждая новая или изменённая миграция проходит пробный прогон с откатом в рабочей базе (см. handoff-status, раздел 0).
3. **Серверная правда:** клиент в `src/fin/*` никогда не считает деньги, доли, суточные/ночёвки и окна раскладки — всё отдают RPC в схеме `fin`.
4. **CSS-гигиена в `src/fin/`:**
   - строго внутри `[data-fin-surface]`;
   - **0 `!important`**;
   - **0 `html#dlight-ui`** (даже в комментариях);
   - проверка адаптивности и на `1440px`, и на `390px` (без горизонтального скролла).
5. **Разделение прогонов:** **НИКОГДА** не запускать `npm test` (Vitest + PGlite) параллельно с Playwright. На headless Linux VM для Playwright обязательно задавать `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/ms-playwright/chromium-1255/chrome-linux64/chrome` и `--workers=2`.
6. **Защищённые контракты:**
   - [request-trip-tabs.test.js](../../tests/request-trip-tabs.test.js) проверяет кусок кода в `src/app.js` между `$('tpSave').onclick=async` и `async function delTrip(`.
   - [unassigned-tracks.spec.mjs](../../tests/visual/unassigned-tracks.spec.mjs) проверяет видимость `#tpTaskPicker` при создании выезда из GPS-трека.
   - В карточке выезда (`#tpEconomyPane`) должны сохраняться `#tpReviewSummary` и `#tpPresence`.

---

## 4. Что делать дальше: план этапов 6–9

### Этап 6 — Сверка GPS и приёмка выезда (следующий)
Делать в 2 волны (Wave 1: SQL + DB-тесты на PGlite; Wave 2: UI + mock-backend + e2e + Gates 1–6):
1. **Сервер (`fin`):**
   - Таблицы/RPC приёмки выезда по факту GPS и присутствия (сверка с `public.trip_stays`, треками, одометром/факт-пробегом).
   - Достройки стоянок и распределение часов присутствия по заданиям. **Допуска по времени нет**: сверхурочные всегда принимаются вручную; км по заданиям вручную не распределяются.
   - Пересчёт фактических длительностей/суточных/ночёвок, долей и себестоимости выезда по факту, фиксация факта кругов и перевод выезда в закрытый финансовый статус (`closed` / `fin_trip_accept`).
   - Снятие ограничения на поля присутствия в `trip_stays`, перенос инструментов GPS-приёмки согласно [implementation-plan.md](./implementation-plan.md) и [backend-architecture.md](./backend-architecture.md).
2. **Клиент:**
   - Вкладка выезда (план vs факт GPS, таблица сверки по кругам, предупреждения расхождений, подтверждение/закрытие выезда диспетчером, скрытие денег для инженера).
   - Мост с GPS-журналом без поломки существующих тестов `journal-settlement.spec.mjs` и `unassigned-tracks.spec.mjs`.

### Этап 7 — Факт задания, закрытие и итоги заявки
1. Сервер: фактическое выполнение работ и списание материалов (`fin_task_fact_*`), причины отклонений от сметы, закрытие задания с остатками/без остатков, итоговое представление по заявке (`fin_job_view`) вместо старой заглушки в карточке заявки.
2. Клиент: замена сегмента `'actual'` в [task-estimate.js](../../src/fin/task-estimate.js) («Приёмка факта перестраивается») и вкладки `'plan-fact'` в [service-orders.js](../../src/service-orders.js), подключение расчёта заявки в [app.js](../../src/app.js).

### Этап 8 — Перепроверка закрытого по старым правилам
1. Инструмент/скрипт массовой проверки на реальных 96 сущностях (17 выездов, 49 заданий, 30 заявок) из снимка этапа 1 против новых функций `fin`, отчёт расхождений по golden-решениям.

### Этап 9 — Финальная уборка и приёмка
1. После согласования владельца — миграция удаления схемы бэкапа, проверка индексов/скорости RPC/RLS-границ (role `engineer` / `admin` / `anon`), финальный прогон всех Gates 1–6 и сборка релиза.
