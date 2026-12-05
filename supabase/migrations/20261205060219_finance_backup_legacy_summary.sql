-- Этап 1: колонки для старых итогов, посчитанных старым кодом клиента.
-- В старой системе итоги задания и заявки складывал клиент (src/scoped-finance.js,
-- calculateEntityFinance) из модели entity_finance_read. Эти итоги один раз пересчитываются
-- тем же кодом по сохранённым моделям legacy_totals.model и записываются сюда, чтобы
-- очередь перепроверки (этап 8) показывала готовые старые цифры без старого кода.
-- Только добавляет колонки в схему бэкапа; рабочие таблицы не меняются.

alter table finance_backup_20261204.legacy_totals
  add column legacy_plan_revenue numeric,
  add column legacy_plan_cost numeric,
  add column legacy_fact_revenue numeric,
  add column legacy_fact_cost numeric,
  add column legacy_km numeric,
  add column legacy_hours numeric,
  -- Полный результат старого расчёта: итоги плана и факта, признаки «неполный» и «исправлено
  -- вручную», разбивка по статьям (работы, запчасти, пробег).
  add column legacy_summary jsonb,
  add column legacy_computed_at timestamptz;

comment on column finance_backup_20261204.legacy_totals.legacy_summary is
  'Результат calculateEntityFinance (src/scoped-finance.js на коммите 2c3d6ba) по колонке model; посчитан один раз 04.12.2026.';
