-- =====================================================================
-- Versión 9: los números son reales
-- Correlo UNA vez en Supabase → SQL Editor → New query → pegar → Run.
-- (Se puede correr más de una vez sin problema.)
--
-- Qué hace:
--   1. ciclos.saldo_inicial: con cuánto arrancaste cada ciclo (lo que te
--      quedó del anterior). Puede ser negativo si arrancaste debiendo.
--      Vacío = cero, así los ciclos viejos quedan como estaban.
--   2. categorias.es_ahorro: la categoría Ahorro deja de contar como gasto.
--      No suma en Gastado, ni en las categorías, ni en Semanal; pero sí
--      sale de la plata (lo que ahorraste ya no está en la cuenta).
--   3. resumen_ciclo: En la cuenta y Disponible suman el saldo inicial y
--      restan el ahorro aparte. Columnas nuevas al final: saldo_inicial,
--      ahorro, ahorro_fijo, ahorro_variable.
-- No borra ni cambia ningún movimiento.
-- =====================================================================

-- 1. Con cuánto arrancaste cada ciclo
alter table ciclos add column if not exists saldo_inicial numeric(14,2);

-- 2. Qué categoría es ahorro
alter table categorias add column if not exists es_ahorro boolean not null default false;
update categorias set es_ahorro = true where nombre = 'Ahorro';

-- ciclos_con_fin: igual que sql/9, con el saldo inicial al final
create or replace view ciclos_con_fin with (security_invoker = true) as
select
  nombre,
  fecha_inicio,
  (lead(fecha_inicio) over (order by fecha_inicio) - 1) as fecha_fin,
  cotizacion,
  lead(fecha_inicio) over (order by fecha_inicio) is null as en_curso,
  coalesce(lead(fecha_inicio) over (order by fecha_inicio) - 1,
           greatest((fecha_inicio + interval '1 month' - interval '1 day')::date, hoy())) as fin_calculo,
  fijos_a_marcar,
  saldo_inicial
from ciclos;

-- movimientos_por_ciclo: igual que sql/6, con es_ahorro al final
create or replace view movimientos_por_ciclo with (security_invoker = true) as
select
  c.nombre        as ciclo,
  c.fecha_inicio  as ciclo_inicio,
  m.id,
  m.marca_temporal,
  m.detalle,
  m.categoria,
  cat.tiene_presupuesto,
  m.tipo,
  m.fijo_variable,
  m.modalidad,
  m.metodo_pago,
  m.divisa,
  m.fecha_inicio,
  m.fecha_fin,
  m.esencial,
  coalesce(cm.monto, m.monto) as monto,
  coalesce(cm.monto, m.monto) * case when m.divisa = 'USD' then c.cotizacion else 1 end as monto_ars,
  (m.fecha_inicio - c.fecha_inicio + 1) as dia_ciclo,
  case
    when m.fecha_inicio - c.fecha_inicio + 1 <= 8  then 1
    when m.fecha_inicio - c.fecha_inicio + 1 <= 15 then 2
    when m.fecha_inicio - c.fecha_inicio + 1 <= 22 then 3
    when m.fecha_inicio - c.fecha_inicio + 1 <= 30 then 4
    else 5
  end as semana,
  cat.es_ahorro
from movimientos m
join ciclos_con_fin c
  on m.fecha_inicio <= c.fin_calculo
 and coalesce(m.fecha_fin, 'infinity'::date) >= c.fecha_inicio
join categorias cat on cat.nombre = m.categoria
left join lateral (
  select x.monto from cambios_monto x
  where x.movimiento_id = m.id and x.desde <= c.fecha_inicio
  order by x.desde desc
  limit 1
) cm on true;

-- 3. El resumen de cada ciclo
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
pagado as (
  select c.nombre as ciclo, sum(f.monto_pagado_ars) as fijos_pagados
  from fijos_del_ciclo f
  join ciclos_con_fin c on f.fecha_pago between c.fecha_inicio and c.fin_calculo
  where f.estado = 'Pagado'
  group by c.nombre
),
falta as (
  select c.nombre as ciclo, sum(f.monto_ars) as fijos_pendientes
  from ciclos_con_fin c
  join fijos_del_ciclo f
    on f.estado = 'Pendiente'
   and (f.ciclo = c.nombre or (c.en_curso and f.ciclo_inicio < c.fecha_inicio))
  group by c.nombre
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
    case when c.fijos_a_marcar then coalesce(fa.fijos_pendientes, 0) else 0 end as fijos_pendientes
  from ciclos_con_fin c
  left join tot    t  on t.ciclo  = c.nombre
  left join pres   p  on p.ciclo  = c.nombre
  left join pagado pg on pg.ciclo = c.nombre
  left join falta  fa on fa.ciclo = c.nombre
)
select
  ciclo,
  fecha_inicio,
  fecha_fin,
  en_curso,
  cotizacion,
  ingresos,
  gastos_fijos,                                    -- sin ahorro
  gastos_variables,                                -- sin ahorro
  gastos_fijos + gastos_variables                  as gastado,
  saldo_inicial + ingresos - fijos_pagados - gastos_variables - ahorro_variable - fijos_pendientes as me_queda, -- "Disponible"
  presupuesto_categorias,
  gastos_fijos + ahorro_fijo + presupuesto_categorias as presupuesto_si_o_si,
  saldo_inicial + ingresos - (gastos_fijos + ahorro_fijo + presupuesto_categorias) - ahorro_variable as libre_para_gastar,
  fijos_pagados,                                   -- incluye los fijos de ahorro que pagaste
  fijos_pendientes,
  saldo_inicial + ingresos - fijos_pagados - gastos_variables - ahorro_variable as en_la_cuenta,
  fijos_a_marcar,
  saldo_inicial,
  ahorro_fijo + ahorro_variable                    as ahorro,
  ahorro_fijo,
  ahorro_variable
from base;

-- Las categorías y Semanal ya no cuentan el ahorro
create or replace view categorias_ciclo with (security_invoker = true) as
select
  c.nombre    as ciclo,
  cat.nombre  as categoria,
  p.monto     as presupuesto,
  coalesce(g.gastado, 0) as gastado,
  coalesce(g.gastado, 0) / nullif(p.monto, 0) as porcentaje,
  case
    when p.monto is null or coalesce(g.gastado, 0) = 0 then 'Sin datos'
    when coalesce(g.gastado, 0) <= p.monto then 'Vengo bien'
    else 'Me pasé'
  end as estado
from ciclos_con_fin c
cross join categorias cat
left join presupuestos p on p.ciclo = c.nombre and p.categoria = cat.nombre
left join (
  select ciclo, categoria, sum(monto_ars) as gastado
  from movimientos_por_ciclo
  where tipo = 'Gasto' and fijo_variable = 'Variable'
  group by ciclo, categoria
) g on g.ciclo = c.nombre and g.categoria = cat.nombre
where cat.tiene_presupuesto and not cat.es_ahorro;

create or replace view semanal with (security_invoker = true) as
select
  r.ciclo,
  s.semana,
  r.libre_para_gastar / 5 as limite,
  coalesce(g.gastado, 0) as gastado,
  r.libre_para_gastar / 5 - coalesce(g.gastado, 0) as disponible,
  coalesce(g.gastado, 0) / nullif(r.libre_para_gastar / 5, 0) as porcentaje,
  case
    when r.libre_para_gastar is null then 'Sin datos'
    when r.libre_para_gastar <= 0 then 'Rojo'
    when coalesce(g.gastado, 0) / (r.libre_para_gastar / 5) < 0.75 then 'Verde'
    when coalesce(g.gastado, 0) / (r.libre_para_gastar / 5) <= 1 then 'Amarillo'
    else 'Rojo'
  end as semaforo
from resumen_ciclo r
cross join generate_series(1, 5) as s(semana)
left join (
  select ciclo, semana, sum(monto_ars) as gastado
  from movimientos_por_ciclo
  where tipo = 'Gasto' and fijo_variable = 'Variable' and not tiene_presupuesto and not es_ahorro
  group by ciclo, semana
) g on g.ciclo = r.ciclo and g.semana = s.semana;

create or replace view gastos_por_categoria with (security_invoker = true) as
select
  ciclo,
  categoria,
  coalesce(sum(monto_ars) filter (where fijo_variable = 'Fijo'), 0)     as fijos,
  coalesce(sum(monto_ars) filter (where fijo_variable = 'Variable'), 0) as variables,
  sum(monto_ars) as total
from movimientos_por_ciclo
where tipo = 'Gasto' and not es_ahorro
group by ciclo, categoria;

grant select on resumen_ciclo, ciclos_con_fin, movimientos_por_ciclo, categorias_ciclo, semanal, gastos_por_categoria to authenticated;

-- Verificación: tu ciclo en curso, con el ahorro aparte
select ciclo, saldo_inicial, ingresos, gastado, ahorro, en_la_cuenta, me_queda
from resumen_ciclo order by fecha_inicio desc limit 2;
