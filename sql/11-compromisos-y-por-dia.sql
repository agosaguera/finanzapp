-- =====================================================================
-- Versión 10: cuánto puedo gastar hoy
-- Correlo UNA vez en Supabase → SQL Editor → New query → pegar → Run.
-- (Se puede correr más de una vez sin problema.) Va después de sql/10.
--
-- Qué hace:
--   1. movimientos.pago_anticipado: fijos de tarjeta que pagás ANTES de
--      cobrar (el 8, con el vencimiento de la Visa). Cuentan como
--      compromiso del ciclo en el que los pagás, no del siguiente.
--      Arranca marcado en CNP Jubilación y Unicorn Academy.
--   2. Tabla pagos_anticipados: lo que ya pagaste así, por mes.
--   3. Vista compromisos_anticipados: lo que te toca pagar antes del
--      próximo cobro (solo el ciclo en curso), pagado o no.
--   4. fijos_del_ciclo: si ese fijo ya lo pagaste antes de cobrar, en su
--      ciclo aparece Pagado (columna nueva al final: anticipado).
--   5. resumen_ciclo: Comprometido suma lo anticipado pendiente, y hay
--      columnas nuevas al final: tengo, comprometido, podes_gastar,
--      proximo_cobro, dias_restantes, por_dia.
-- No borra ni cambia ningún movimiento (solo marca los dos fijos).
-- =====================================================================

-- 1. Qué fijos pagás antes de cobrar
alter table movimientos add column if not exists pago_anticipado boolean not null default false;
update movimientos set pago_anticipado = true
where tipo = 'Gasto' and fijo_variable = 'Fijo'
  and detalle in ('CNP Jubilación', 'Unicorn Academy')
  and not pago_anticipado;

-- 2. Lo que pagaste antes de cobrar. "mes" = el mes del ciclo al que
--    pertenece ese cargo (enero, aunque lo pagues el 8 de enero en el
--    ciclo de diciembre).
create table if not exists pagos_anticipados (
  movimiento_id bigint not null references movimientos(id) on delete cascade,
  mes           date   not null check (mes = date_trunc('month', mes)::date),
  monto         numeric(14,2) not null check (monto > 0),   -- en la divisa del fijo
  fecha_pago    date   not null,
  primary key (movimiento_id, mes)
);
alter table pagos_anticipados enable row level security;
drop policy if exists "solo con sesion" on pagos_anticipados;
create policy "solo con sesion" on pagos_anticipados for all to authenticated using (true) with check (true);
grant select, insert, update, delete on pagos_anticipados to authenticated;

-- 3. Lo que pagás antes del próximo cobro (ciclo en curso)
--    El próximo ciclo se estima: un mes después del cobro actual.
create or replace view compromisos_anticipados with (security_invoker = true) as
with prox as (
  select c.nombre as ciclo, c.cotizacion,
         (c.fecha_inicio + interval '1 month')::date as inicio,
         (c.fecha_inicio + interval '2 month' - interval '1 day')::date as fin
  from ciclos_con_fin c
  where c.en_curso and c.fijos_a_marcar
)
select
  p.ciclo,
  m.id as movimiento_id,
  m.detalle,
  m.categoria,
  coalesce(m.metodo_pago, 'Débito') as metodo_pago,
  m.divisa,
  date_trunc('month', p.inicio)::date as mes,
  coalesce(cm.monto, m.monto) as monto,
  coalesce(cm.monto, m.monto) * case when m.divisa = 'USD' then p.cotizacion else 1 end as monto_ars,
  case when pa.movimiento_id is null then 'Pendiente' else 'Pagado' end as estado,
  pa.monto as monto_pagado,
  pa.monto * case when m.divisa = 'USD' then p.cotizacion else 1 end as monto_pagado_ars,
  pa.fecha_pago
from prox p
join movimientos m
  on m.pago_anticipado and m.tipo = 'Gasto' and m.fijo_variable = 'Fijo'
 and m.fecha_inicio <= p.fin
 and coalesce(m.fecha_fin, 'infinity'::date) >= p.inicio
left join lateral (
  select x.monto from cambios_monto x
  where x.movimiento_id = m.id and x.desde <= p.inicio
  order by x.desde desc limit 1
) cm on true
left join pagos_anticipados pa on pa.movimiento_id = m.id and pa.mes = date_trunc('month', p.inicio)::date;

grant select on compromisos_anticipados to authenticated;

-- 4. fijos_del_ciclo: igual que sql/9, más lo pagado antes de cobrar
create or replace view fijos_del_ciclo with (security_invoker = true) as
select
  m.ciclo,
  m.ciclo_inicio,
  c.en_curso,
  m.id as movimiento_id,
  m.detalle,
  m.categoria,
  m.modalidad,
  coalesce(m.metodo_pago, 'Débito') as metodo_pago,
  m.divisa,
  m.fecha_inicio,
  m.fecha_fin,
  m.monto,
  m.monto_ars,
  coalesce(p.estado, case when pa.movimiento_id is not null then 'Pagado' end, 'Pendiente') as estado,
  coalesce(p.monto, pa.monto) as monto_pagado,
  coalesce(p.monto, pa.monto) * case when m.divisa = 'USD' then c.cotizacion else 1 end as monto_pagado_ars,
  coalesce(p.fecha_pago, pa.fecha_pago) as fecha_pago,
  (p.movimiento_id is null and pa.movimiento_id is not null) as anticipado
from movimientos_por_ciclo m
join ciclos_con_fin c on c.nombre = m.ciclo
left join pagos_fijos p on p.movimiento_id = m.id and p.ciclo = m.ciclo
left join pagos_anticipados pa on pa.movimiento_id = m.id and pa.mes = date_trunc('month', c.fecha_inicio)::date
where m.tipo = 'Gasto' and m.fijo_variable = 'Fijo' and c.fijos_a_marcar;

-- 5. El resumen de cada ciclo
create or replace view resumen_ciclo with (security_invoker = true) as
with tot as (
  select
    ciclo,
    coalesce(sum(monto_ars) filter (where tipo = 'Ingreso'), 0) as ingresos,
    coalesce(sum(monto_ars) filter (where tipo = 'Gasto' and fijo_variable = 'Fijo' and not es_ahorro), 0) as gastos_fijos,
    coalesce(sum(monto_ars) filter (where tipo = 'Gasto' and fijo_variable = 'Variable' and not es_ahorro), 0) as gastos_variables,
    coalesce(sum(monto_ars) filter (where tipo = 'Gasto' and fijo_variable = 'Fijo' and es_ahorro), 0) as ahorro_fijo,
    coalesce(sum(monto_ars) filter (where tipo = 'Gasto' and fijo_variable = 'Variable' and es_ahorro), 0) as ahorro_variable
  from movimientos_por_ciclo
  group by ciclo
),
pres as (
  select ciclo, sum(monto) as presupuesto_categorias
  from presupuestos group by ciclo
),
-- Lo que pagaste DURANTE cada ciclo (por el día de pago)
pagado as (
  select ciclo, sum(monto) as fijos_pagados from (
    -- fijos marcados en su ciclo (o atrasados)
    select c.nombre as ciclo, f.monto_pagado_ars as monto
    from fijos_del_ciclo f
    join ciclos_con_fin c on f.fecha_pago between c.fecha_inicio and c.fin_calculo
    where f.estado = 'Pagado' and not f.anticipado
    union all
    -- lo pagado antes de cobrar (con el dólar del ciclo en que lo pagaste)
    select c.nombre, pa.monto * case when m.divisa = 'USD' then c.cotizacion else 1 end
    from pagos_anticipados pa
    join movimientos m on m.id = pa.movimiento_id
    join ciclos_con_fin c on pa.fecha_pago between c.fecha_inicio and c.fin_calculo
  ) x group by ciclo
),
-- Lo que falta pagar: los pendientes del ciclo, los atrasados y lo que pagás antes del próximo cobro
falta as (
  select ciclo, sum(monto) as fijos_pendientes, sum(anticipado) as anticipados_pendientes from (
    select c.nombre as ciclo, f.monto_ars as monto, 0 as anticipado
    from ciclos_con_fin c
    join fijos_del_ciclo f
      on f.estado = 'Pendiente'
     and (f.ciclo = c.nombre or (c.en_curso and f.ciclo_inicio < c.fecha_inicio))
    union all
    select ca.ciclo, ca.monto_ars, ca.monto_ars
    from compromisos_anticipados ca
    where ca.estado = 'Pendiente'
  ) x group by ciclo
),
base as (
  select
    c.nombre as ciclo, c.fecha_inicio, c.fecha_fin, c.en_curso, c.cotizacion, c.fijos_a_marcar,
    coalesce(c.saldo_inicial, 0) as saldo_inicial,
    coalesce(t.ingresos, 0) as ingresos,
    coalesce(t.gastos_fijos, 0) as gastos_fijos,
    coalesce(t.gastos_variables, 0) as gastos_variables,
    coalesce(t.ahorro_fijo, 0) as ahorro_fijo,
    coalesce(t.ahorro_variable, 0) as ahorro_variable,
    p.presupuesto_categorias,
    case when c.fijos_a_marcar then coalesce(pg.fijos_pagados, 0)
         else coalesce(t.gastos_fijos, 0) + coalesce(t.ahorro_fijo, 0) end as fijos_pagados,
    case when c.fijos_a_marcar then coalesce(fa.fijos_pendientes, 0) else 0 end as fijos_pendientes,
    case when c.en_curso then (c.fecha_inicio + interval '1 month')::date end as proximo_cobro
  from ciclos_con_fin c
  left join tot    t  on t.ciclo  = c.nombre
  left join pres   p  on p.ciclo  = c.nombre
  left join pagado pg on pg.ciclo = c.nombre
  left join falta  fa on fa.ciclo = c.nombre
),
cuentas as (
  select b.*,
    saldo_inicial + ingresos - fijos_pagados - gastos_variables - ahorro_variable as en_la_cuenta,
    case when en_curso then greatest(proximo_cobro - hoy(), 1) end as dias_restantes
  from base b
)
select
  ciclo,
  fecha_inicio,
  fecha_fin,
  en_curso,
  cotizacion,
  ingresos,
  gastos_fijos,
  gastos_variables,
  gastos_fijos + gastos_variables                  as gastado,
  en_la_cuenta - fijos_pendientes                  as me_queda,
  presupuesto_categorias,
  gastos_fijos + ahorro_fijo + presupuesto_categorias as presupuesto_si_o_si,
  saldo_inicial + ingresos - (gastos_fijos + ahorro_fijo + presupuesto_categorias) - ahorro_variable as libre_para_gastar,
  fijos_pagados,
  fijos_pendientes,
  en_la_cuenta,
  fijos_a_marcar,
  saldo_inicial,
  ahorro_fijo + ahorro_variable                    as ahorro,
  ahorro_fijo,
  ahorro_variable,
  -- Versión 10: los cuatro números de Inicio
  en_la_cuenta                                     as tengo,
  fijos_pendientes                                 as comprometido,
  en_la_cuenta - fijos_pendientes                  as podes_gastar,
  proximo_cobro,
  dias_restantes,
  round((en_la_cuenta - fijos_pendientes) / dias_restantes, 0) as por_dia
from cuentas;

grant select on resumen_ciclo, fijos_del_ciclo to authenticated;

-- Verificación: tu ciclo en curso
select ciclo, tengo, comprometido, podes_gastar, dias_restantes, por_dia
from resumen_ciclo where en_curso;
select detalle, divisa, monto, monto_ars, estado from compromisos_anticipados;
