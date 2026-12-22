// =====================================================================
// Cuotas que te quedan (antes Tarjeta y Cuotas; paso 8, rearmada en las versiones 6, 7, 11 y 12).
// Se abre desde Presupuesto. Lee cuotas_vigentes y resumen_cuotas del paso 3,
// el método de pago de cada cuota desde movimientos y los ingresos del ciclo
// en curso desde resumen_ciclo. Todo se calcula desde hoy, por eso no tiene
// selector de ciclo. Cada cuota sale una sola vez.
// Versión 12:
//   Arriba: lo que pagás este mes en cuotas, qué parte de tu sueldo es
//           (zona tranquila / ojo / mucho) y cuánto te queda en total y hasta cuándo.
//   Mes a mes (columnas): tocás un mes y ves qué cuotas pagás y cuántas te quedan.
// =====================================================================

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
// Qué parte de tu sueldo se va en cuotas: hasta 20 % tranquila, hasta 30 % ojo, más es mucho
const ZONAS_CUOTAS = [
  { hasta: 20, clase: "verde", texto: "zona tranquila" },
  { hasta: 30, clase: "amarillo", texto: "ojo" },
  { hasta: Infinity, clase: "rojo", texto: "es mucho" },
];
let cuotasVigentes = [];   // cuotas_vigentes + metodo_pago
let proyeccion = [];       // [{ mes, total, cuotas: [{ c, numero }] }]
let mesElegido = null;

// "2026-11-01" → "nov 2026"
function mesCorto(iso) {
  const [a, m] = iso.split("-");
  return `${MESES[Number(m) - 1]} ${a}`;
}

// "2027-03-16" → "marzo 2027"
function mesLargo(iso) {
  const [a, m] = iso.split("-");
  return `${MESES_LARGOS[Number(m) - 1]} ${a}`;
}

function mensajeCuotas(texto) {
  $("cuotas-mensaje").textContent = texto;
  $("cuotas-mensaje").hidden = !texto;
}

async function abrirCuotas() {
  mensajeCuotas("");
  const [res, cuo, cic] = await Promise.all([
    db.from("resumen_cuotas").select("*"),
    db.from("cuotas_vigentes").select("*").order("fecha_fin"),
    db.from("resumen_ciclo").select("ingresos").eq("en_curso", true),
  ]);
  if (res.error || cuo.error) {
    return mensajeCuotas("No pude leer las cuotas. ¿Corriste el paso 4 en Supabase?");
  }
  // El método de pago no está en la vista: lo leo de cada movimiento
  const ids = cuo.data.map((c) => c.id);
  const met = ids.length ? await db.from("movimientos").select("id, metodo_pago").in("id", ids) : { data: [] };
  const metodos = new Map((met.data || []).map((m) => [m.id, m.metodo_pago]));
  cuotasVigentes = cuo.data.map((c) => ({ ...c, metodo_pago: metodos.get(c.id) || null }));

  const ingresos = !cic.error && cic.data[0] ? Number(cic.data[0].ingresos) : null;
  armarProyeccion(cuotasVigentes);
  mostrarResumenCuotas(res.data[0], cuotasVigentes, ingresos);
  mostrarColumnas();
}

function mostrarResumenCuotas(r, cuotas, ingresos) {
  // Si no hay ciclo en curso la vista no trae fila: lo calculo con lo que hay
  const esteMes = proyeccion.find((m) => m.mes === hoy().slice(0, 7) + "-01");
  const cuotaMes = r && r.cuota_este_mes !== null ? Number(r.cuota_este_mes) : esteMes ? esteMes.total : 0;
  const quedan = r ? Number(r.total_comprometido) : cuotas.reduce((t, c) => t + Number(c.total_restante), 0);
  $("n-cuota-mes").textContent = formatearPesos(cuotaMes);

  // "7 % de tu sueldo · zona tranquila"
  const zona = $("cuotas-zona");
  if (ingresos > 0 && cuotaMes > 0) {
    const pct = Math.round((cuotaMes / ingresos) * 100);
    const z = ZONAS_CUOTAS.find((x) => pct <= x.hasta);
    zona.textContent = `${pct} % de tu sueldo · ${z.texto}`;
    zona.className = "zona " + z.clase;
    zona.hidden = false;
  } else {
    zona.hidden = true;
  }

  // "Te quedan $ 945.475 en total. Terminás en marzo 2027."
  const ultima = cuotas.reduce((u, c) => (c.fecha_fin && c.fecha_fin > u ? c.fecha_fin : u), "");
  $("cuotas-quedan").innerHTML = cuotas.length
    ? `Te quedan <b>${formatearPesos(quedan)}</b> en total. Terminás en <b>${mesLargo(ultima)}</b>.`
    : "No tenés cuotas pendientes.";
}

function textoMetodo(c) {
  return c.metodo_pago ? escapar(c.metodo_pago) : '<span class="falta">Sin método de pago</span>';
}

// ------------------------------------------------------------- gasto mensual en cuotas

// Lo mismo que la vista proyeccion_cuotas, pero sabiendo qué número de cuota es cada una:
// cada cuota aparece desde este mes (o desde que empieza) hasta el mes del último pago.
function armarProyeccion(cuotas) {
  const porMes = new Map();
  const esteMes = hoy().slice(0, 7) + "-01";
  cuotas.forEach((c) => {
    const desde = (c.fecha_inicio > hoy() ? c.fecha_inicio : hoy()).slice(0, 7) + "-01";
    for (let i = 0; i < Number(c.meses_restantes); i++) {
      const mes = sumarMeses(desde, i);
      const m = porMes.get(mes) || { mes, total: 0, cuotas: [] };
      m.total += Number(c.monto_ars);
      m.cuotas.push({ c, numero: textoCuota(c.fecha_inicio, c.fecha_fin, mes) });
      porMes.set(mes, m);
    }
  });
  proyeccion = [...porMes.values()].sort((a, b) => (a.mes < b.mes ? -1 : 1));
  // Versión 12: una columna más en $ 0, para ver desde cuándo quedás libre de cuotas
  if (proyeccion.length) proyeccion.push({ mes: sumarMeses(proyeccion[proyeccion.length - 1].mes, 1), total: 0, cuotas: [] });
  mesElegido = proyeccion.some((m) => m.mes === esteMes) ? esteMes : proyeccion[0]?.mes || null;
}

// Una columna por mes; la del mes elegido, resaltada
function mostrarColumnas() {
  const cont = $("columnas-cuotas");
  if (!proyeccion.length) {
    cont.innerHTML = '<p class="vacio">Sin cuotas de acá en adelante.</p>';
    $("detalle-mes").hidden = true;
    return;
  }
  const maximo = Math.max(...proyeccion.map((m) => m.total));
  cont.innerHTML = proyeccion.map((m) => `
    <button type="button" class="columna${m.mes === mesElegido ? " elegida" : ""}" data-mes="${m.mes}"
      aria-pressed="${m.mes === mesElegido}" aria-label="${mesCorto(m.mes)}: ${formatearPesos(m.total)}">
      <span class="valor">${pesosCorto(m.total)}</span>
      <span class="pista"><span class="relleno" style="height:${maximo > 0 ? Math.max((m.total / maximo) * 100, 2) : 0}%"></span></span>
      <span class="mes">${MESES[Number(m.mes.slice(5, 7)) - 1]}</span>
    </button>`).join("");
  mostrarMes();
}

$("columnas-cuotas").addEventListener("click", (e) => {
  const b = e.target.closest(".columna");
  if (!b) return;
  mesElegido = b.dataset.mes;
  marcarColumnas();
  mostrarMes();
});
function marcarColumnas() {
  document.querySelectorAll("#columnas-cuotas .columna").forEach((b) => {
    b.classList.toggle("elegida", b.dataset.mes === mesElegido);
    b.setAttribute("aria-pressed", String(b.dataset.mes === mesElegido));
  });
}

// "diciembre", o "enero 2027" si no es de este año
function nombreMes(iso) {
  return iso.slice(0, 4) === hoy().slice(0, 4) ? MESES_LARGOS[Number(iso.slice(5, 7)) - 1] : mesLargo(iso);
}

// Las cuotas que se pagan en el mes elegido: "Cuota 6 de 9 · quedan 4 · BBVA"
function mostrarMes() {
  const caja = $("detalle-mes");
  const m = proyeccion.find((x) => x.mes === mesElegido);
  if (!m) { caja.hidden = true; return; }
  if (!m.cuotas.length) {
    caja.innerHTML = `<h3>Cuotas de ${nombreMes(m.mes)}</h3><p class="ayuda">Desde ${nombreMes(m.mes)} ya no pagás cuotas.</p>`;
    caja.hidden = false;
    return;
  }
  const filas = [...m.cuotas].sort((a, b) => Number(b.c.monto_ars) - Number(a.c.monto_ars));
  caja.innerHTML = `
    <h3>Cuotas de ${nombreMes(m.mes)}</h3>
    <ul class="lista">${filas.map(({ c, numero }) => {
      const quedan = mesesEntre(m.mes, c.fecha_fin) + 1;
      return `
      <li>
        <div class="crece">
          <strong>${escapar(c.detalle)}</strong>
          <small>${numero} · ${quedan === 1 ? "queda 1" : `quedan ${quedan}`} · ${textoMetodo(c)}</small>
        </div>
        <span class="importe">${formatearPesos(Number(c.monto_ars))}</span>
      </li>`;
    }).join("")}
      <li class="total"><div class="crece"><strong>Total del mes</strong></div><span class="importe"><strong>${formatearPesos(m.total)}</strong></span></li>
    </ul>`;
  caja.hidden = false;
}
