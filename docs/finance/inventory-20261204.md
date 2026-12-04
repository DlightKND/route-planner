# Инвентаризация старой финансовой логики

Снято с рабочей базы `anqfbljgfimoaziztdxe` 04.12.2026 запросом `scripts/finance-inventory.sql` (только чтение) и поиском по импортам клиента. Это этап 0 плана «Новые финансы DLIGHT». База не менялась.

Как читать: **«удаляется»** — по списку бэкенд-архитектуры; **«после переноса»** — таблица становится только для чтения на этапе 2 и удаляется, когда данные переехали в `fin`; **«кандидат»** — нет в списке бэкенд-архитектуры, добавлено по решению владельца 04.12 и удаляется только после подтверждения, что от объекта ничего не зависит.

PL/pgSQL-тела не попадают в `pg_depend`, поэтому зависимости функций найдены поиском имени по слову в теле функции. «Нефинансовые функции» — те, чьё имя не похоже на финансовое: именно в них сидят финансовые нити, которые надо разрезать до удаления.

## Главное

1. **`service_order_items` — не только финансы.** Это список работ и материалов задания, и на него опираются 24 нефинансовые функции: сохранение и переходы задания (`order_save`, `order_transition`, `order_snapshot`), остатки заявки и закрытие с остатком (`close_order_with_remainder`, `release_cancelled_order_remainders`, `service_order_request_remainders`, `create_order_with_remainders`), планировщик (`planner_project_baseline`), фото результата, история оборудования (`register_equipment_visit`). Замена на `fin.task_works` на этапе 4 — это переписывание всех этих функций, а не только финансов.
2. **Старая приёмка результата задания** (`order_trip_result_*`, `order_work_sessions`, `service_order_result_events`) — отдельный рабочий процесс: инженер отправляет результат, менеджер принимает. В новой архитектуре факт приходит из Сверки и «Приёмки факта», а отправки результата инженером нет. Удалять ли этот процесс целиком — вопрос к владельцу.
3. **`job_works` и `work_catalog` держат гарантию оборудования:** `register_equipment_visit`, `register_repair_warranty`, `suggest_warranty` и представление `job_totals`. Гарантийный учёт оборудования не финансы; при удалении его нужно перевести на `fin.task_works` и `fin.work_catalog`.
4. **`trip_plan_save` (сохранение плана выезда) пишет в пять финансовых колонок выезда:** `econ_snapshot`, `plan_econ_snapshot`, `tariffs_snapshot`, `road_km_by_payer`, `overrides`. Её разрезаем на этапе 2.
5. **Стоянки:** `trip_stays.minutes_mgr` читают 9 нефинансовых функций (ручной визит, достройки, пересчёт трека, `trip_fact_hours*`, `trip_presence_save`), `service_order_id` — ещё 9. По решению 04.12 эти колонки трогаем не раньше этапа 6.
6. **Роль `logist`** упоминается в 40 функциях и 56 политиках RLS; профилей с этой ролью нет. Удаление значения из enum `user_role` требует пересоздать тип, все 40 функций и 56 политик — это отдельная миграция, предлагаю делать её на этапе 3 вместе с новыми проверками ролей.

## Таблицы

| Таблица | Статус | Строк | Входящие FK | Представления | Нефинансовые функции, которые её читают или пишут |
| --- | --- | --- | --- | --- | --- |
| `public.trip_cost_allocation_runs` | удаляется | 0 | `trip_cost_allocations` | — | — |
| `public.trip_cost_allocations` | удаляется | 0 | — | — | — |
| `public.trip_stay_task_allocations` | удаляется | 27 | — | — | `trip_plan_save_tasks` |
| `public.gps_road_cut_drafts` | удаляется | 0 | — | — | `gps_road_cut_draft_save`, `gps_road_cut_drafts_follow_link`, `gps_supplement_apply` |
| `dlight_private.journal_road_state` | удаляется | 1 | — | — | `gps_supplement_apply` |
| `dlight_private.payment_terms` | удаляется | 12 | — | — | `create_order_with_remainders`, `payment_local` |
| `public.service_order_extra_part_costs` | удаляется | 1 | — | — | `order_trip_result_write_with_parts`, `service_order_trip_results` |
| `public.request_finance_void_events` | удаляется | 3 | `request_finance_correction_links` | — | — |
| `public.request_finance_correction_links` | удаляется | 0 | — | — | — |
| `public.job_works` | удаляется | 17 | `service_order_items` | `job_totals` | `job_request_save`, `rebuild_road_km`, `recalc_job_works_money`, `register_equipment_visit`, `register_repair_warranty` |
| `public.job_parts` | удаляется | 23 | `service_order_items`, `stock_catalog` | — | `job_request_save` |
| `public.service_order_items` | после переноса | 59 | `request_finance_correction_links`, `request_finance_void_events` | — | 24 функции, см. «Главное», п. 1 |
| `public.work_catalog` | после переноса | 3 | `job_works`, `service_order_items` | — | `order_save`, `register_equipment_visit`, `register_repair_warranty`, `suggest_warranty`, `sync_job_work_to_task` |
| `dlight_private.finance_adjustments` | кандидат | 20 | — | — | — |
| `dlight_private.finance_adjustment_events` | кандидат | 12 | — | — | — |
| `dlight_private.payment_term_changes` | кандидат | 0 | — | — | — |
| `dlight_private.journal_road_events` | кандидат | 6 | — | — | — |
| `dlight_private.order_trip_result_versions` | кандидат | 1 | — | — | `order_result`, `order_trip_presence`, `order_trip_result_pending_guard`, `order_trip_result_read`, `order_trip_result_write`, `order_trip_result_write_core`, `order_trip_result_write_with_parts`, `order_trip_review_queue`, `trip_gps_no_work_save` |
| `dlight_private.order_work_sessions` | кандидат | 1 | — | — | `order_trip_result_*` (5 функций), `order_trip_review_queue`, `order_visit_is_session` |
| `public.service_order_result_events` | кандидат | 5 | — | — | `entity_activity_results`, `order_trip_result_write_core`, `order_trip_result_write_with_parts`, `record_order_result` |

Число строк — точное, по `count(*)` на 04.12.2026.

## Колонки

| Колонка | Статус | Представления | Нефинансовые функции |
| --- | --- | --- | --- |
| `trips.econ_snapshot` | удаляется | `trip_econ_check` | `legacy_personal_schedule_read`, `planner_project_baseline`, `rebuild_road_km`, `trg_trip_odometer`, `trip_plan_save` |
| `trips.econ_snapshot_prev` | удаляется | — | — |
| `trips.plan_econ_snapshot` | удаляется | — | `planner_project_baseline`, `trip_plan_save` |
| `trips.tariffs_snapshot` | удаляется | — | `trip_plan_save` |
| `trips.road_km_by_payer` | удаляется | — | `trip_plan_save` |
| `trips.overrides` | кандидат | — | `trip_plan_save` |
| `trips.plan_baseline` | кандидат, **оставить** | — | `audit_trip`, `presence_crew`, `trip_plan_save`, `trip_snapshot` — это базовая линия плана выезда, а не финансы |
| `trips.day_plan` | кандидат, **оставить** | — | `guard_day_plan`, `planner_apply`, `planner_trip_start`, `trip_planned_start_at` и ещё 3 — это планировщик, а не финансы |
| `settings.tariffs` | после переноса | — | `guard_job_work_money` |
| `settings.costs` | после переноса | — | `record_order_result`, `sync_job_work_to_task`, `unassigned_quote` |
| `settings.tariff_profiles` | после переноса | — | `guard_job_work_money` |
| `trip_stays.minutes_eng` | этап 6 | — | `stay_approve`, `stay_confirm` |
| `trip_stays.minutes_mgr` | этап 6 | — | `gps_record_manual_visit`, `gps_supplement_apply`, `guard_presence_recovery`, `order_trip_presence`, `stay_approve`, `track_rebuild_save`, `trip_fact_hours`, `trip_fact_hours_by_job`, `trip_presence_save` |
| `trip_stays.service_order_id` | этап 6 | — | `close_order_with_remainder`, `order_save`, `order_transition`, `order_trip`, `trip_order_parent`, `trip_parent_to_task_link`, `trip_plan_save_tasks`, `trip_stay_task_link`, `unassigned_resolve` |
| `trip_stays.task_allocations_explicit` | этап 6 | — | `trip_plan_save_tasks`, `trip_stay_task_link` |

## Финансовые функции

Найдено 55 функций с финансовым именем (`journal_road*`, `*econ*`, `*financ*`, `*tariff*`, `*allocation*`, `*payment_term*`, `*cost*`). Кроме них по смыслу финансовые: `payment_local`, `payment_work_terms`, `payment_job_model`, `payment_order_model`, `guard_job_work_money`, `recalc_job_works_money`, `unassigned_quote`, `rebuild_road_km`; представления `trip_econ_check`, `job_totals`.

**Триггеры на финансовых функциях** (снимаются вместе с функциями):

| Триггер | Таблица | Функция |
| --- | --- | --- |
| `trip_stays_task_allocation_sync` | `trip_stays` | `dlight_private.trip_stay_task_allocation_sync` — это «финансовая нить в проверке присутствия» |
| `aa_job_works_freeze_active_task`, `aa_job_parts_freeze_active_task` | `job_works`, `job_parts` | `freeze_legacy_finance_on_active_task` |
| `service_order_items_legacy_finance_guard` | `service_order_items` | `guard_legacy_task_finance` |
| `service_order_items_request_finance_guard` | `service_order_items` | `guard_request_finance_task_item` |
| `service_order_items_work_financial_snapshots` | `service_order_items` | `task_work_financial_snapshots` |
| `trip_stay_task_allocation_revision`, `trip_stay_task_allocations_guard` | `trip_stay_task_allocations` | `trip_stay_task_allocation_touch`, `trip_stay_task_allocations_guard` |
| `order_trip_result_versions_inbox_notify` | `order_trip_result_versions` | `order_trip_result_versions_notify` |

**Нефинансовые функции, которые вызывают финансовые** (нити, которые надо разрезать на этапе 2):

| Нефинансовая функция | Вызывает |
| --- | --- |
| `trip_plan_save_tasks` | `trip_stay_task_allocations_save` |
| `gps_supplement_apply` | `journal_road_model` |
| `job_request_save_canonical` | `request_finance_save` |
| `payment_work_terms`, `payment_job_model` | `tariff_default_payer`, `tariff_profile_exists` |
| `order_trip_result_write_with_parts` | `order_extra_parts_normalize` |

Cron-задачи ни на финансовые таблицы, ни на финансовые функции не ссылаются.

## Клиент

| Модуль | Строк | Кто импортирует |
| --- | --- | --- |
| `core/economics.js` | 231 | только тесты |
| `core/economic-snapshot.js` | 33 | `app.js` |
| `core/trip-cost-allocation.js` | 257 | `app.js` |
| `core/legacy-finance.js` | 11 | только тесты |
| `core/tariff.js` | 23 | только тесты |
| `core/request-finance-row.js` | 11 | `app.js` |
| `scoped-finance.js` | 491 | `app.js`, `service-orders.js` |
| `journal-road.js` | 236 | `journal-trips.js`, `journal-road-accounting.js`, `app.js`, `unassigned-tracks.js`, `scoped-finance.js` |
| `journal-road-accounting.js` | 90 | `journal-settlement.js`, `app.js`, `scoped-finance.js` |
| `presence-review-workspace.js`, `presence-review-controls.js` | 268 | `journal-trips.js` |
| `payment-terms.js` (не в списке, кандидат) | 159 | `journal-road-accounting.js`, `app.js`, `service-orders.js`, `journal-road.js`, `order-trip-results.js` |
| `order-trip-results.js` (не в списке, кандидат) | 652 | `service-orders.js` |

Вкладка «Разбор трека» живёт в `journal-trips.js` и `unassigned-tracks.js` (у неназначенных треков тоже есть кнопка «Разбор трека →»). По плану удаляется в обоих местах; меню стоянки (объединить, разделить, ручной визит, пересчёт трека) переезжает в Сверку на этапе 6.

## Вопросы к владельцу по инвентаризации

1. Удаляем ли старый процесс «инженер отправляет результат → менеджер принимает» (`order_trip_result_*`, `order_work_sessions`, `service_order_result_events`, `order-trip-results.js`)? В новой архитектуре его места нет.
2. Гарантийный учёт оборудования (`register_equipment_visit`, `register_repair_warranty`, `suggest_warranty`) переводим на `fin.task_works` и `fin.work_catalog` в этапах 3–4 — согласны?
3. `trips.plan_baseline` и `trips.day_plan` — не финансы, предлагаю их не удалять.
