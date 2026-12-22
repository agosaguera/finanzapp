// =====================================================================
// Cuotas que te quedan (antes Tarjeta y Cuotas; paso 8, rearmada en las versiones 6, 7 y 11).
// Versión 11: se abre desde Presupuesto; lo que pagás este mes con tarjeta ahora está en Fijos.
// Versión 7, arriba: lo que pagás este ciclo con tarjeta (todo método que no
// sea Débito): suscripciones (fijos recurrentes) + cuotas, en total y por método.
// Lee cuotas_vigentes y resumen_cuotas del paso 3, y el método de pago de
// cada cuota desde movimientos. Todo se calcula desde hoy, por eso no tiene
// selector de ciclo. Cada cuota sale una sola vez (adiós celu mamá × 3).
//   Total comprometido (grande) → tocás y ves todas las cuotas
//   Gasto mensual en cuotas (columnas) → tocás un mes y ves qué pagás
// =====================================================================

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
let cuotasVigentes = [];   // cuotas_vigentes + metodo_pago
let proyeccion = [];       // [{ mes, total, cuotas: [{ c, numero }] }]
let mesElegido = null;

// "2026-11-01" → "nov 2026"
function mesCorto(iso) {
  const [a, m] = iso.split("-");
  return `${MESES[Number(m) - 1]} ${a}`;
}

function mensajeCuotas(texto) {
  $("cuotas-mensaje").textContent = texto;
  $("cuotas-mensaje").hidden = !texto;
}

async function abrirCuotas() {
  mensajeCuotas("");
  $("bloque-tus-cuotas").hidden = true;
  $("boton-comprometido").setAttribute("aria-expanded", "false");
  const [res, cuo] = await Promise.all([
    db.from("resumen_cuotas").select("*"),
    db.from("cuotas_vigentes").select("*").order("fecha_fin"),
  ]);
  if (res.error || cuo.error) {
    return mensajeCuotas("No pude leer las cuotas. ¿Corriste el paso 4 en Supabase?");
  }
  // El método de pago no está en la vista: lo leo de cada movimiento
  const ids = cuo.data.map((c) => c.id);
  const met = ids.length ? await db.from("movimientos").select("id, metodo_pago").in("id", ids) : { data: [] };
  const metodos = new Map((met.data || []).map((m) => [m.id, m.metodo_pago]));
  cuotasVigentes = cuo.data.map((c) => ({ ...c, metodo_pago: metodos.get(c.id) || null }));

  cargarTarjeta();
  mostrarResumenCuotas(res.data[0], cuotasVigentes);
  mostrarListaCuotas(cuotasVigentes);
  armarProyeccion(cuotasVigentes);
  mostrarColumnas();
}

function mostrarResumenCuotas(r, cuotas) {
  // Si no hay ciclo en curso la vista no trae fila: lo calculo con lo que hay
  const comprometido = r ? r.total_comprometido : cuotas.reduce((t, c) => t + Number(c.total_restante), 0);
  ponerNumero("n-falta-cuotas", comprometido);
  ponerNumero("n-cuota-mes", r ? r.cuota_este_mes : null, "Sin datos");
  ponerNumero("n-margen", r ? r.margen : null, "Sin datos");

  const semaforo = r ? r.semaforo : "Sin datos";
  const clase = { Verde: "verde", Amarillo: "amarillo", Rojo: "rojo" }[semaforo] || "sin-datos";
  $("margen-semaforo").textContent = clase === "sin-datos" ? "" : semaforo; // "Sin datos" ya está en el número
  $("margen-semaforo").className = "semaforo " + clase;
  $("margen-ayuda").textContent = !r || r.margen === null
    ? "El ciclo en curso no tiene presupuesto cargado, así que no hay margen calculado."
    : "Es el 20 % de lo libre para gastar del ciclo en curso: lo que podrías sumar en cuotas por mes.";
}

// ------------------------------------------------------------- de dónde sale el total

$("boton-comprometido").addEventListener("click", () => {
  const abrir = $("bloque-tus-cuotas").hidden;
  $("bloque-tus-cuotas").hidden = !abrir;
  $("boton-comprometido").setAttribute("aria-expanded", String(abrir));
  if (abrir) $("bloque-tus-cuotas").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("boton-cerrar-cuotas").addEventListener("click", () => {
  $("bloque-tus-cuotas").hidden = true;
  $("boton-comprometido").setAttribute("aria-expanded", "false");
});

function textoMetodo(c) {
  return c.metodo_pago ? escapar(c.metodo_pago) : '<span class="falta">Sin método de pago</span>';
}

// Nombre, monto por mes, cuándo empezó y termina, cuántas quedan y con qué se paga
function mostrarListaCuotas(cuotas) {
  const ul = $("lista-cuotas");
  if (!cuotas.length) {
    ul.innerHTML = '<li class="vacio">No tenés cuotas pendientes.</li>';
    return;
  }
  ul.innerHTML = cuotas.map((c) => {
    const quedan = Number(c.meses_restantes);
    const total = mesesEntre(c.fecha_inicio, c.fecha_fin) + 1;
    const porMes = c.divisa === "USD"
      ? `${formatearMonto(Number(c.monto), "USD")} (${formatearPesos(Number(c.monto_ars))})`
      : formatearPesos(Number(c.monto_ars));
    return `
    <li>
      <div class="crece">
        <strong>${escapar(c.detalle)}</strong>
        <small>${porMes} por mes · ${textoMetodo(c)}</small>
        <small>Empezó en ${mesCorto(c.fecha_inicio)} · termina en ${mesCorto(c.fecha_fin)}</small>
      </div>
      <span class="importe">${formatearPesos(Number(c.total_restante))}
        <small>${quedan === 1 ? "queda 1" : `quedan ${quedan}`} de ${total}</small></span>
    </li>`;
  }).join("") + `
    <li class="total"><div class="crece"><strong>Total comprometido</strong></div>
      <span class="importe"><strong>${formatearPesos(cuotas.reduce((t, c) => t + Number(c.total_restante), 0))}</strong></span></li>`;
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
      <span class="mes">${mesCorto(m.mes).replace(" ", "<br>")}</span>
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

// Las cuotas que se pagan en el mes elegido, con su número (3 de 6) y método
function mostrarMes() {
  const caja = $("detalle-mes");
  const m = proyeccion.find((x) => x.mes === mesElegido);
  if (!m) { caja.hidden = true; return; }
  const filas = [...m.cuotas].sort((a, b) => Number(b.c.monto_ars) - Number(a.c.monto_ars));
  caja.innerHTML = `
    <h3>Cuotas de ${mesCorto(m.mes)}</h3>
    <ul class="lista">${filas.map(({ c, numero }) => `
      <li>
        <div class="crece">
          <strong>${escapar(c.detalle)}</strong>
          <small>${numero} · ${textoMetodo(c)}</small>
        </div>
        <span class="importe">${formatearPesos(Number(c.monto_ars))}</span>
      </li>`).join("")}
      <li class="total"><div class="crece"><strong>Total del mes</strong></div><span class="importe"><strong>${formatearPesos(m.total)}</strong></span></li>
    </ul>`;
  caja.hidden = false;
}


// ------------------------------------------------------------- tarjeta (versión 7)

const METODO_NO_TARJETA = "Débito";
let tarjetaFijos = [];      // fijos con tarjeta del ciclo en curso
let metodoAbierto = null;   // el método cuyo detalle está abierto

async function cargarTarjeta() {
  const [c, met] = await Promise.all([
    db.from("ciclos_con_fin").select("nombre").eq("en_curso", true),
    db.from("metodos_pago").select("nombre").eq("activo", true).order("nombre"),
  ]);
  const ciclo = c.data && c.data[0] ? c.data[0].nombre : null;
  if (!ciclo) {
    ["n-tarjeta-total", "n-tarjeta-subs", "n-tarjeta-cuotas"].forEach((id) => ponerNumero(id, null, "Sin datos"));
    $("por-metodo").innerHTML = "";
    return;
  }
  const { data, error } = await db.from("movimientos_por_ciclo")
    .select("id, detalle, categoria, modalidad, metodo_pago, fecha_inicio, fecha_fin, ciclo_inicio, monto, divisa, monto_ars")
    .eq("ciclo", ciclo).eq("tipo", "Gasto").eq("fijo_variable", "Fijo");
  if (error) { mensajeCuotas("No pude leer tus fijos con tarjeta."); return; }
  tarjetaFijos = data.filter((m) => m.metodo_pago !== METODO_NO_TARJETA);
  const metodos = (met.data || []).map((m) => m.nombre).filter((n) => n !== METODO_NO_TARJETA);
  // Un fijo con un método que ya no está en la lista también se muestra
  tarjetaFijos.forEach((m) => { if (m.metodo_pago && !metodos.includes(m.metodo_pago)) metodos.push(m.metodo_pago); });

  const suma = (lista) => lista.reduce((t, m) => t + Number(m.monto_ars), 0);
  const conMetodo = tarjetaFijos.filter((m) => m.metodo_pago);
  const subs = conMetodo.filter((m) => m.modalidad !== "Cuota");
  const cuot = conMetodo.filter((m) => m.modalidad === "Cuota");
  ponerNumero("n-tarjeta-total", suma(conMetodo));
  ponerNumero("n-tarjeta-subs", suma(subs));
  ponerNumero("n-tarjeta-cuotas", suma(cuot));

  const sinMetodo = tarjetaFijos.filter((m) => !m.metodo_pago);
  $("por-metodo").innerHTML = metodos.map((nombre) => {
    const delMetodo = conMetodo.filter((m) => m.metodo_pago === nombre);
    const s1 = suma(delMetodo.filter((m) => m.modalidad !== "Cuota"));
    const s2 = suma(delMetodo.filter((m) => m.modalidad === "Cuota"));
    return `
    <section class="tarjeta tarjeta-metodo">
      <button type="button" class="cabeza-metodo" data-metodo="${escapar(nombre)}" aria-expanded="${metodoAbierto === nombre}">
        <span class="crece"><span class="mini">💳 ${escapar(nombre)}</span><strong>${formatearPesos(s1 + s2)}</strong></span>
        <span class="ver">${metodoAbierto === nombre ? "Ocultar" : "Ver detalle"} ›</span>
      </button>
      <div class="numeros">
        <div class="numero"><span>Suscripciones</span><strong>${formatearPesos(s1)}</strong></div>
        <div class="numero"><span>Cuotas</span><strong>${formatearPesos(s2)}</strong></div>
      </div>
      ${metodoAbierto === nombre ? detalleMetodo(delMetodo) : ""}
    </section>`;
  }).join("") + (sinMetodo.length ? `
    <p class="mensaje error">${sinMetodo.length === 1 ? "Hay 1 fijo" : `Hay ${sinMetodo.length} fijos`} sin método de pago:
      ${sinMetodo.map((m) => escapar(m.detalle)).join(", ")}. Corregilo en Presupuesto → Tus fijos → Corregir un error.</p>` : "");
}

// Suscripciones y cuotas de un método, con su monto del ciclo
function detalleMetodo(lista) {
  if (!lista.length) return '<p class="ayuda">Nada con este método en el ciclo.</p>';
  const orden = [...lista].sort((a, b) => (a.modalidad === b.modalidad ? Number(b.monto_ars) - Number(a.monto_ars) : a.modalidad === "Cuota" ? 1 : -1));
  return `<ul class="lista">${orden.map((m) => {
    const fecha = fechaEnCiclo(m.fecha_inicio, m.ciclo_inicio);
    const tipo = m.modalidad === "Cuota" ? textoCuota(m.fecha_inicio, m.fecha_fin, fecha) : "Suscripción";
    return `
      <li>
        <div class="crece"><strong>${escapar(m.detalle)}</strong><small>${tipo} · ${fechaCorta(fecha)}</small></div>
        <span class="importe">${m.divisa === "USD"
          ? `${formatearMonto(Number(m.monto), "USD")}<br><small>${formatearPesos(Number(m.monto_ars))}</small>`
          : formatearPesos(Number(m.monto_ars))}</span>
      </li>`;
  }).join("")}</ul>`;
}

$("por-metodo").addEventListener("click", (e) => {
  const b = e.target.closest(".cabeza-metodo");
  if (!b) return;
  metodoAbierto = metodoAbierto === b.dataset.metodo ? null : b.dataset.metodo;
  cargarTarjeta();
});
