-- =====================================================================
-- Versión 7, arreglo (14/12/2026): el ciclo en curso no se corta antes de hoy
-- Antes, el ciclo en curso terminaba "un mes después de empezar"
-- (fin_calculo). Si cobrabas más tarde que eso, los gastos de esos días
-- no caían en ningún ciclo y no se restaban del Disponible.
-- Ahora el ciclo en curso llega, como mínimo, hasta hoy.
-- Solo cambia la vista ciclos_con_fin. Se puede correr más de una vez.
-- =====================================================================

create or replace view ciclos_con_fin with (security_invoker = true) as
select
  nombre,
  fecha_inicio,
  (lead(fecha_inicio) over (order by fecha_inicio) - 1) as fecha_fin,
  cotizacion,
  lead(fecha_inicio) over (order by fecha_inicio) is null as en_curso,
  coalesce(lead(fecha_inicio) over (order by fecha_inicio) - 1,
           greatest((fecha_inicio + interval '1 month' - interval '1 day')::date, hoy())) as fin_calculo
from ciclos;
