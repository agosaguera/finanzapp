-- =====================================================================
-- Versión 8: los fijos se marcan como pagados (ya no se descuentan solos)
-- Correlo UNA vez en Supabase → SQL Editor → New query → pegar → Run.
--
-- Qué hace:
--   1. ciclos.fijos_a_marcar: en los ciclos nuevos, los fijos arrancan
--      "pendientes" y vos los marcás. Los ciclos viejos (antes de
--      diciembre 2026) quedan como siempre: los fijos se dan por pagados.
--   2. Tabla pagos_fijos: una fila por cada fijo que marcaste como pagado
--      (o descartaste) en un ciclo, con el monto y el día que lo pagaste.
--   3. Vista fijos_del_ciclo: la lista de fijos de cada ciclo con su estado
--      (Pendiente, Pagado o Descartado). Es lo que muestra la pantalla Fijos.
--   4. resumen_ciclo suma tres columnas: fijos_pagados, fijos_pendientes y
--      en_la_cuenta. "Disponible" (me_queda) pasa a ser En la cuenta menos
--      lo que falta pagar, atrasados incluidos.
-- No borra ni cambia ningún movimiento.
-- =====================================================================

-- 1. Qué ciclos usan la forma nueva
alter table ciclos add column if not exists fijos_a_marcar boolean not null default true;
update ciclos set fijos_a_marcar = (fecha_inicio >= date '2026-12-01');

-- 2. Los pagos de los fijos
create table if not exists pagos_fijos (
  movimiento_id bigint not null references movimientos(id) on delete cascade,
  ciclo         text   not null references ciclos(nombre) on update cascade on delete cascade,
                       -- el ciclo al que pertenece ese pago (diciembre, aunque lo pagues en enero)
  estado        text   not null default 'Pagado' check (estado in ('Pagado', 'Descartado')),
  monto         numeric(14,2) check (monto > 0),  -- lo que pagaste, en la divisa del fijo
  fecha_pago    date   not null,                  -- el día que lo marcaste
  primary key (movimiento_id, ciclo),
  constraint pagado_con_monto check (estado = 'Descartado' or monto is not null)
);
alter table pagos_fijos enable row level security;
drop policy if exists "solo con sesion" on pagos_fijos;
create policy "solo con sesion" on pagos_fijos for all to authenticated using (true) with check (true);
grant select, insert, update, delete on pagos_fijos to authenticated;

-- ciclos_con_fin con la columna nueva al final (el resto igual que sql/8)
create or replace view ciclos_con_fin with (security_invoker = true) as
select
  nombre,
  fecha_inicio,
  (lead(fecha_inicio) over (order by fecha_inicio) - 1) as fecha_fin,
  cotizacion,
  lead(fecha_inicio) over (order by fecha_inicio) is null as en_curso,
  coalesce(lead(fecha_inicio) over (order by fecha_inicio) - 1,
           greatest((fecha_inicio + interval '1 month' - interval '1 day')::date, hoy())) as fin_calculo,
  fijos_a_marcar
from ciclos;

-- 3. Los fijos de cada ciclo que se marca, con su estado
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
  m.monto,                         -- el que rige en ese ciclo (con sus cambios de monto)
  m.monto_ars,
  coalesce(p.estado, 'Pendiente') as estado,
  p.monto as monto_pagado,
  p.monto * case when m.divisa = 'USD' then c.cotizacion else 1 end as monto_pagado_ars,
  p.fecha_pago
from movimientos_por_ciclo m
join ciclos_con_fin c on c.nombre = m.ciclo
left join pagos_fijos p on p.movimiento_id = m.id and p.ciclo = m.ciclo
where m.tipo = 'Gasto' and m.fijo_variable = 'Fijo' and c.fijos_a_marcar;

grant select on fijos_del_ciclo to authenticated;

-- 4. El resumen de cada ciclo, con lo pagado y lo que falta
create or replace view resumen_ciclo with (security_invoker = true) as
with tot as (
  select
    ciclo,
    coalesce(sum(monto_ars) filter (where tipo = 'Ingreso'), 0) as ingresos,
    coalesce(sum(monto_ars) filter (where tipo = 'Gasto' and fijo_variable = 'Fijo'), 0) as gastos_fijos,
    coalesce(sum(monto_ars) filter (where tipo = 'Gasto' and fijo_variable = 'Variable'), 0) as gastos_variables
  from movimientos_por_ciclo
  group by ciclo
),
pres as (
  select ciclo, sum(monto) as presupuesto_categorias
  from presupuestos group by ciclo
),
-- Lo que pagaste DURANTE cada ciclo (por el día de pago), sea de ese ciclo o un atrasado
pagado as (
  select c.nombre as ciclo, sum(f.monto_pagado_ars) as fijos_pagados
  from fijos_del_ciclo f
  join ciclos_con_fin c on f.fecha_pago between c.fecha_inicio and c.fin_calculo
  where f.estado = 'Pagado'
  group by c.nombre
),
-- Lo que falta pagar: los pendientes del ciclo y, en el ciclo en curso, los atrasados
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
    coalesce(t.ingresos, 0) as ingresos,
    coalesce(t.gastos_fijos, 0) as gastos_fijos,
    coalesce(t.gastos_variables, 0) as gastos_variables,
    p.presupuesto_categorias,
    case when c.fijos_a_marcar then coalesce(pg.fijos_pagados, 0) else coalesce(t.gastos_fijos, 0) end as fijos_pagados,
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
  gastos_fijos,
  gastos_variables,
  gastos_fijos + gastos_variables                              as gastado,
  ingresos - fijos_pagados - gastos_variables - fijos_pendientes as me_queda,   -- "Disponible"
  presupuesto_categorias,
  gastos_fijos + presupuesto_categorias                        as presupuesto_si_o_si,
  ingresos - (gastos_fijos + presupuesto_categorias)           as libre_para_gastar,
  fijos_pagados,
  fijos_pendientes,
  ingresos - fijos_pagados - gastos_variables                  as en_la_cuenta,
  fijos_a_marcar
from base;

grant select on resumen_ciclo, ciclos_con_fin to authenticated;

-- Verificación: tiene que mostrar tus ciclos; solo los de diciembre en adelante con "true"
select nombre, fecha_inicio, fijos_a_marcar from ciclos order by fecha_inicio desc limit 4;
