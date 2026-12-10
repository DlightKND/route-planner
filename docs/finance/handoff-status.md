# Статус миграции экономики DLIGHT на схему `fin` и UI v17

**Последнее обновление:** 2026-12-08  
**Репозиторий:** `DlightKND/route-planner`  
**Активная ветка:** `feat/finance-v17-migration` (последний пуш кода: `cd007b0`)  
**Общий прогресс:** **~60%** (этапы 0–5 из 0–9 реализованы и запушены в GitHub; осталась допроверка полной 7-спек матрицы Gate 6 Playwright для этапа 5, затем этапы 6–9)

> [!IMPORTANT]
> Работа идёт в ветке `feat/finance-v17-migration`. Миграции, уже применённые в рабочей базе (по `20261205060219` включительно), не редактируются. Миграции `20261207*` ещё нигде не применены и правятся по мере надобности. Фикстуры `tests/fixtures/*` не трогать без решения владельца. Любое применение в рабочую базу — только с разрешения владельца.

## 0. Решения и проверка 08.12.2026

- **Роль `logist` остаётся** (решение владельца). Миграция `20261207110000_fin_stage3_remove_logist.sql` удалена; `fin`-RPC её к деньгам не пускают.
- **`service_order_items` удаляется на этапе 4** — владелец принял как есть: перенос остатков заявки не использовался (0 строк).
- **Пробный прогон этапов 2–5 в рабочей базе с откатом** (решение владельца вместо QA): все пять миграций проходят на настоящей схеме. Проверочные вызовы: `fin_task_view` по всем 51 заданию и `fin_trip_view` по всем 17 выездам от админа, 14 выездов от инженера без денег — 0 ошибок. Прогон нашёл три ошибки, которых не видел PGlite, они исправлены:
  1. этап 4 не мог удалить `service_order_items`: от её типа зависит `planner_work_hours` — теперь удаляется раньше;
  2. этап 5 падал на задании №9 (заявка №7 удалена) — восстановление кругов пропускает задания без живой заявки;
  3. `fin_task_view` падал на 17 черновиках без заявки — условия оплаты таких заданий теперь только собственные.
- **Как повторить прогон:** рабочая база скачивает файлы миграций с GitHub по SHA через `net.http_get`, затем один `do`-блок выполняет их с вырезанными `begin;`/`commit;` и в конце бросает исключение `DRYRUN_OK …` — транзакция откатывается всегда.

## 0а. Стабилизация 09.12.2026 — CI зелёный

Черновой PR #294 (не вливать) прогоняет весь CI ветки. Все наборы зелёные. Что сделано:

- Контролы экранов `fin` подключены к общей системе оформления (`data-ui`), сохранение условий оплаты — второстепенная кнопка (одна главная команда на экран).
- Удалены тесты функций, вырезанных на этапах 2–4: старые финансы (M15–M17), остатки заявки (M7, M8), старый отчёт и приёмка результата (M10–M14, M20, M21, design-states «черновик результата» и «проверка куратора»), старая вкладка работ (M18, M19 — смету покрывает finance-stage4), редактор распределения стоянки по заданиям (вернётся на этапе 6).
- Тесты, где поменялась разметка: заглушка «Финансы перестраиваются» на сводке, фильтр длительности вместо фильтра прибыли, `trip_presence_save` вместо `trip_presence_save_tasks`, обзор задания вместо кнопки «Отчитаться о работах».
- Мок `job_request_save_canonical` пишет только карточку заявки — как сервер после этапа 4.
- Часы работ заявки в графике берутся из норм (`norm_hours`), а не из чел·ч бригады.

Локально (системный Chrome) тесты медленнее CI: запускайте Playwright с `--timeout=150000`; эталон — CI.

---

## 0в. Этап 6 — доведение: сверка GPS-записи одной страницей (10.12.2026)

Аудит 10.12 показал, что этап 6 был закрыт не полностью: сделаны приёмка выезда и план-факт, но не сверка GPS. Решений по стоянкам (`fin.stay_decisions`, `fin_stay_decide`) и представления страницы (`fin_gps_review_view`) не было, а GPS-запись оставалась со старыми вкладками «Сверка / Разбор трека / Данные». Доведение:

- Миграция `20261210130000_fin_stage6b_gps_review.sql`: `fin.stay_decisions` (task / split / ignore, присутствие, решение по достройке) с переносом 54 существующих решений; `fin_stay_decide(op, stay, decision, task_hours, recovery, crew)` пишет присутствие через существующую `trip_presence_save` (GPS-часть неизменна, пересечения запрещены) и часы по заданиям в `fin.stay_task_hours`; `fin_gps_review_view(trip)` — лента, «Разобрано N из M» (разобрана = отклонена или подтверждена с распределением по заданиям), задания без часов, деньги приёмки.
- Интерфейс: GPS-запись — одна страница по макету v17. Шапка: «Период», «Связанный выезд», меню ⋯ («Разбор трека», «Открыть выезд»). Сводка: По GPS / Достроено / Всего известно / Стоянки, «Следующая стоянка». Лента стоянок и дороги; у текущей стоянки — полоса GPS/достройки, «Целиком / Частично / Отклонить», задание (или «Несколько заданий…» с часами), состав, «Не учитывать», «Действия со стоянкой». После всех решений — «Принять выезд» (окно приёмки этапа 6). «Данные GPS» — сворачиваемый блок внизу. Запись без выезда устроена так же: вкладок нет, разбор трека — из меню ⋯.
- Разбор трека (инструменты ремонта трека) пока открывается из меню как отдельный режим с кнопкой «Назад» к сверке; перенос его инструментов в меню стоянки и удаление старых колонок `trip_stays` — следующий шаг.

## 0б. Этап 8 — очередь перепроверки (10.12.2026)

- Миграция `20261210110000_fin_stage8_review_queue.sql` ставит флаги `fin.review_flags` на подтверждённые выезды без новой приёмки, завершённые задания без снимка закрытия и выполненные заявки. Старые итоги берутся из `finance_backup_20261204.legacy_totals` (`legacy_*`, при их отсутствии — `snapshot_*`).
- Флаги снимаются сами: выезд — при вставке в `fin.trip_settlements`, задание — при вставке в `fin.task_closures`, заявка — когда закрыты все её неотменённые задания. Флаги проверки данных этапа 4 снимаются вручную кнопкой «Проверено».
- RPC: `fin_review_queue()` (очередь в порядке выезд → задание → заявка, старые и новые цифры, разница), `fin_review_open_ids()` (для бейджа «На перепроверке»), `fin_review_resolve(op, flag_id, note)`.
- UI: очередь «Перепроверка» вместо заглушки в разделе «Финансы» на «Статистике» дашборда (только админ), бейдж «На перепроверке» у заголовков выезда, задания и заявки.
- Прогон с откатом в проде 10.12: 30 открытых флагов (8 выездов, 9 заданий — 1 перепроверка и 8 флагов проверки данных, 13 заявок); оба триггера снимают флаги; ручное снятие выезда отклоняется.

## 1. Дорожная карта этапов (0–9)

| № | Этап | Статус | Коммит в `feat/finance-v17-migration` | Ключевые артефакты |
|---|---|---|---|---|
| 0 | Подготовка: golden-числа, решения, мокап v17 | ✅ Готово | `2c3d6ba` | [decisions-20261204.md](./decisions-20261204.md), [dlight-v17.html](../mockups/dlight-v17.html), [finance-golden.json](../../tests/fixtures/finance-golden.json) |
| 1 | Бэкап старых финансов и снэпшоты | ✅ Готово | `60294fe` | [backup-20261204.md](./backup-20261204.md), бэкап-миграции |
| 2 | Вырезание старой экономики + заглушки | ✅ Готово | `052f59e` | Удаление старых таблиц/RPC, заглушки «Финансы перестраиваются» |
| 3 | Справочники: каталог работ, тарифы, ставки, условия | ✅ Готово | `6cefa60` | `supabase/migrations/20261207100000_fin_stage3_reference_books.sql`, [payment-terms.js](../../src/fin/payment-terms.js), [cost-rates-admin.js](../../src/fin/cost-rates-admin.js) |
| 4 | Смета задания (работы, бригады, материалы) | ✅ Готово | `cb630c8` | `supabase/migrations/20261207120000_fin_stage4_task_estimate.sql`, [task-estimate.js](../../src/fin/task-estimate.js) |
| **5** | **Виртуальные круги и план выезда** | **✅ Код и тесты запушены** (нужен полный прогон 7-спек Gate 6) | `32aaf46` (Wave 1), `cd007b0` (Wave 2) | `supabase/migrations/20261207130000_fin_stage5_trip_circles.sql`, [circle-router.js](../../src/fin/circle-router.js), [trip-plan.js](../../src/fin/trip-plan.js), [backfill-stage5-circles-ors.mjs](../../scripts/backfill-stage5-circles-ors.mjs) |
| 6 | Сверка GPS и приёмка выезда | ✅ Применено в проде | `6f930b6` (#295) | `supabase/migrations/20261209120000_fin_stage6_settlement.sql`, [trip-accept.js](../../src/fin/trip-accept.js), [trip-fact.js](../../src/fin/trip-fact.js) |
| 7 | Факт задания, закрытие, итоги заявки | ✅ Применено в проде | `51e6b73` (#296) | `supabase/migrations/20261210090000_fin_stage7_task_fact.sql`, [task-fact.js](../../src/fin/task-fact.js) |
| **8** | **Перепроверка всего, что закрыто по старым правилам** | **Код готов, миграция ждёт применения** | `feat/finance-stage8` | `supabase/migrations/20261210110000_fin_stage8_review_queue.sql`, [review-queue.js](../../src/fin/review-queue.js) |
| 9 | Уборка: удаление бэкапа, скорость, итоговая приёмка | ⏳ Впереди | — | План: удаление схемы бэкапа, проверка производительности/RLS, финальная приёмка |

---

## 2. Что именно сделано на этапе 5

### Wave 1 (`32aaf46`) — БД, раскладка кругов, backfill
- Миграция [20261207130000_fin_stage5_trip_circles.sql](../../supabase/migrations/20261207130000_fin_stage5_trip_circles.sql):
  - Таблицы плана и виртуальных кругов (`fin.trip_plans`, `fin.trip_circles`, `fin.trip_circle_works`, `fin.plan_history`), enum `fin.plan_history_kind` (`launch`, `add_circle`, `cancel_circle`, `replan`).
  - Серверные функции раскладки (`fin.circle_layout`), доходов (`fin.circle_income`), пропорционального распределения без потери копеек (`fin.allocate_amount`, метод наибольших остатков), себестоимости выезда и прав/маскирования для инженера.
  - Публичные RPC: `fin_trip_view`, `fin_trip_plan_save`, `fin_circle_save`, `fin_trip_launch`, `fin_circle_add_running`, `fin_circle_cancel`, `fin_replan`, обновление `fin_task_view.circles` и поддержка `scope_kind = 'circle'` в `fin_terms_read`/`fin_terms_set`.
- БД-тесты [finance-stage5-db.test.js](../../tests/finance-stage5-db.test.js) (PGlite): раскладка кругов по golden-кейсам и заданию №202 (`7 200 грн`, `77,17%` длительности), доли, запуск, добавление/отмена на ходу, запрет отмены при наличии GPS-стоянок, перепланирование, маскирование `hide_money` для инженера.

### Wave 2 (`cd007b0`) — Клиентский UI, роутинг, e2e
- [circle-router.js](../../src/fin/circle-router.js): 3-точечный роутинг круга `база -> объект -> база` через `ORS_DIR` (`route_km` туда-обратно, **в одну сторону** `drive_hours`), кеш по координатам, `force: true` пересчёт и haversine-фолбэк (60 км/ч). То же исправление применено в [backfill-stage5-circles-ors.mjs](../../scripts/backfill-stage5-circles-ors.mjs) (`parseOrsGeojsonSummary`).
- [trip-plan.js](../../src/fin/trip-plan.js):
  - `mountTripPlan`: экран плана выезда и виртуальных кругов строго внутри `[data-fin-surface]` без расчётов на клиенте — ситуация/запуск (`fin_trip_launch`), подтверждение авто, KPI (`route_km`, `router_km_sum`, `km_savings`, `plan_income`, `plan_cost`), пересчёт кругов (ORS), прикрепление недостающих заданий, раскрытие круга (работы, дата/км/часы, раскладка `layout_pieces`, встроенный [payment-terms.js](../../src/fin/payment-terms.js) для `scopeKind: 'circle'`), действия запущенного выезда (`can_replan`: `+ Добавить задание`, `Отменить круг` с причиной, `Перепланировать`), история версий (`fin.plan_history`), полное скрытие денег при `hide_money: true`.
  - `renderTaskCirclesReadOnly`: таблица кругов в карточке задания.
- [fin.css](../../src/fin/fin.css): адаптивные стили этапа 5 (`1440px` и `390px`), **0 `!important`**, **0 `html#dlight-ui`**.
- [app.js](../../src/app.js) и [service-orders.js](../../src/service-orders.js):
  - В `openTrip` подключён `tripCircleRouter` + `mountTripPlan` в `#tpEconomyPane` для сохранённых выездов (сохранены `#tpReviewSummary`, `#tpPresence`, заглушка для несохранённых выездов/заявок и контракты `#tpSave`/`delTrip`/`#tpTaskPicker`).
  - В карточке задания добавлен `#orderTaskCirclesHost` во вкладке `Выезды` с переходом в экономику выезда.
- Тесты и мок-бэкенд: [mock-backend.mjs](../../tests/visual/mock-backend.mjs) (golden Trip #58 + задания #202/#204/#205/#206/#207 + раскладка + RPC этапа 5), [fin-trip-plan.test.js](../../tests/fin-trip-plan.test.js), [finance-stage5.spec.mjs](../../tests/visual/finance-stage5.spec.mjs).

---

## 3. Проверенные результаты на момент передачи (`cd007b0`)

- **Gate 1A / 1B (`rg` по `src/fin/`):** `0` запрещённых вхождений (`!important`, `html#dlight-ui`, `work_catalog`, `service_order_items`, `econ_snapshot`). *(Примечание: после проверки в `fin.css` добавлены только `text-align/word-break/overflow-wrap` для `.fin-link-btn`.)*
- **Gate 2 (`npm run lint`):** `exit 0` (выполнен до финального 1-строчного фикса в `tests/visual/mock-backend.mjs`; `src/` после этого не менялся).
- **Gate 3 (`node scripts/audit-design-patterns.mjs --write && npm run qa:design-patterns`):** `exit 0` (58 паттернов, 0 без примера).
- **Gate 4 (`npm test`, solo):** `exit 0` — **114/114 файлов, 1055/1055 тестов зелёные** (включая `finance-stage5-db.test.js` 9/9 и `fin-trip-plan.test.js` 6/6).
- **Gate 5 (`npm run smoke`):** `exit 0` (`vite build` + previews + `smoke.cjs`).
- **Gate 6 (Playwright):**
  - Целевой прогон [finance-stage5.spec.mjs](../../tests/visual/finance-stage5.spec.mjs) (`desktop-1440-light` + `mobile-390-light`): **4/4 зелёные** (после фикса `ensureMockTripPlan` в `mock-backend.mjs`).
  - Целевой прогон [finance-stage4.spec.mjs](../../tests/visual/finance-stage4.spec.mjs) (`1440` + `390`): **4/4 зелёные** (выполнен непосредственно перед 1-строчным фиксом `mock-backend.mjs`).
  - **Полная 7-спек регрессионная матрица** (`finance-stage5`, `finance-stage4`, `finance-stage3`, `application`, `canonical-planner`, `journal-settlement`, `unassigned-tracks`) остановлена пользователем на ~9-м тесте из 114 из-за остатка лимита 4%. **Важно:** до остановки в `tests/visual/application.spec.mjs` на `mobile-390-light` упали 5 тестов (`admin dashboard-graph`, `admin dashboard-statistics`, `admin request`, `admin task`, `admin task-active`; при этом `admin notifications`, `dispatcher`, `dispatcher-requests`, `dispatcher-trips` прошли). Это нужно проверить первым шагом.

---

## 4. Деплой миграций Supabase (для владельца/релиза)

На текущий момент в `supabase/migrations/` лежат новые серверные миграции этапов 3–5 (порядок применения строгий):
1. `20261207100000_fin_stage3_reference_books.sql` — справочники, тарифы, ставки, платёжные условия (`fin`).
2. `20261207120000_fin_stage4_task_estimate.sql` — смета задания (`fin.task_works`, `fin.task_materials`, перенос смет, удаление устаревших `work_catalog` / `service_order_items`).
3. `20261207130000_fin_stage5_trip_circles.sql` — планы выездов, виртуальные круги, история версий, первичное восстановление кругов.
4. После наката миграции `20261207130000` на QA/prod выполнить скрипт `node scripts/backfill-stage5-circles-ors.mjs` с `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (и `ORS_API_KEY` при наличии), чтобы пересчитать исторические круги по реальному маршруту ORS.
