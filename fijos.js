// =====================================================================
// Tus fijos (versión 2, ronda 2): cambiar el monto o cancelar un fijo
// Vive en la pantalla Ciclo. Lista los fijos que siguen vigentes.
//   - Monto nuevo: se guarda en cambios_monto, "desde" un ciclo. Los
//     ciclos anteriores no cambian (no es retroactivo).
//   - Cancelar (recurrente) o cambiar el último pago (cuota): fecha_fin.
// La vista movimientos_por_ciclo usa el cambio vigente al EMPEZAR cada
// ciclo (sql/6-cambios-de-monto.sql).
// =====================================================================

let fijos = [];          // movimientos fijos vigentes
let cambios = [];        // cambios_monto de esos fijos
let fijoElegido = null;  // el fijo abierto en el panel

function cicloActual() {
  return ciclos.find((c) => c.en_curso) || null; // "ciclos" viene de ciclo.js
}

// Monto que rige en un ciclo que empieza en "inicio" (como la vista)
function montoVigente(f, inicio) {
  const vigentes = cambios
    .filter((c) => c.movimiento_id === f.id && c.desde <= inicio)
    .sort((a, b) => (a.desde < b.desde ? 1 : -1));
  return vigentes.length ? Number(vigentes[0].monto) : Number(f.monto);
}

// Un cambio ya programado para el próximo ciclo, si hay
function montoProximo(f, inicio) {
  const futuros = cambios
    .filter((c) => c.movimiento_id === f.id && c.desde > inicio)
    .sort((a, b) => (a.desde < b.desde ? 1 : -1));
  return futuros.length ? Number(futuros[0].monto) : null;
}

function mensajeFijo(texto, tipo) {
  // Si el panel se cerró (el fijo ya no está vigente), el aviso va bajo la lista
  const p = $("panel-fijo").hidden ? $("fijos-aviso") : $("fijo-mensaje");
  $("fijos-aviso").hidden = true;
  p.textContent = texto;
  p.className = "mensaje " + (tipo || "");
  p.hidden = !texto;
}

async function abrirFijos() {
  const ul = $("lista-fijos");
  const { data, error } = await db.from("movimientos")
    .select("id, detalle, categoria, monto, divisa, modalidad, metodo_pago, fecha_inicio, fecha_fin")
    .eq("tipo", "Gasto").eq("fijo_variable", "Fijo")
    .or(`fecha_fin.is.null,fecha_fin.gte.${hoy()}`)
    .order("detalle");
  if (error) {
    ul.innerHTML = '<li class="vacio">No pude leer tus fijos.</li>';
    return;
  }
  fijos = data;
  const ids = fijos.map((f) => f.id);
  const c = ids.length ? await db.from("cambios_monto").select("*").in("movimiento_id", ids) : { data: [] };
  cambios = c.error ? [] : c.data;
  dibujarFijos();
  if (fijoElegido) {
    const f = fijos.find((x) => x.id === fijoElegido.id);
    if (f) abrirPanelFijo(f); else cerrarPanelFijo();
  }
}

// Versión 6: dona de cuotas contra recurrentes (montos de este ciclo, en pesos).
// Tocando una porción, la lista muestra solo esas; tocando de nuevo, todas.
let filtroFijos = null; // null, "Cuota" o "Recurrente"
let metodoFijos = "";   // versión 7: "" (todos), "Débito", "BBVA" o "Mercado Crédito"
document.querySelectorAll('input[name="metodo-fijos"]').forEach((r) => r.addEventListener("change", () => {
  metodoFijos = valorDe("metodo-fijos");
  dibujarFijos();
}));

function enPesos(f, monto) {
  const actual = cicloActual();
  return f.divisa === "USD" ? monto * Number(actual && actual.cotizacion ? actual.cotizacion : 0) : monto;
}

function dibujarDonaFijos(inicio) {
  const suma = (tipo) => fijos
    .filter((f) => (f.modalidad === "Cuota" ? "Cuota" : "Recurrente") === tipo)
    .reduce((t, f) => t + enPesos(f, montoVigente(f, inicio)), 0);
  const partes = [
    { clave: "Cuota", nombre: "Cuotas", valor: suma("Cuota"), color: "var(--cat-1)" },
    { clave: "Recurrente", nombre: "Recurrentes", valor: suma("Recurrente"), color: "var(--cat-2)" },
  ];
  const total = partes[0].valor + partes[1].valor;
  dibujarDona($("dona-tipos-fijos"), partes, `<small>Por mes</small><b>${formatearPesos(total)}</b>`, elegirTipoFijo);
  $("leyenda-tipos-fijos").innerHTML = partes.map((p) => filaLeyenda(p, total, p.clave === filtroFijos)).join("");
  document.querySelectorAll("#dona-tipos-fijos .porcion").forEach((c) => c.classList.toggle("apagada", !!filtroFijos && c.dataset.clave !== filtroFijos));
}

function elegirTipoFijo(clave) {
  filtroFijos = filtroFijos === clave ? null : clave;
  dibujarFijos();
}
$("leyenda-tipos-fijos").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-clave]");
  if (li) elegirTipoFijo(li.dataset.clave);
});
$("leyenda-tipos-fijos").addEventListener("keydown", (e) => {
  const li = e.target.closest("li[data-clave]");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); elegirTipoFijo(li.dataset.clave); }
});

function dibujarFijos() {
  const ul = $("lista-fijos");
  if (!fijos.length) {
    ul.innerHTML = '<li class="vacio">No tenés fijos vigentes.</li>';
    $("dona-tipos-fijos").innerHTML = "";
    $("leyenda-tipos-fijos").innerHTML = "";
    return;
  }
  const actual = cicloActual();
  const inicio = actual ? actual.fecha_inicio : hoy();
  dibujarDonaFijos(inicio);
  const visibles = fijos
    .filter((f) => !filtroFijos || (f.modalidad === "Cuota" ? "Cuota" : "Recurrente") === filtroFijos)
    .filter((f) => !metodoFijos || f.metodo_pago === metodoFijos);
  $("ayuda-fijos").textContent = (filtroFijos
    ? `Mostrando solo ${filtroFijos === "Cuota" ? "cuotas" : "recurrentes"}. Tocá de nuevo la dona para ver todos. `
    : "Cuotas y recurrentes, todos juntos. ") + "Tocá uno para cambiarle el monto o cancelarlo.";
  if (!visibles.length) {
    ul.innerHTML = `<li class="vacio">No hay fijos${metodoFijos ? " con " + escapar(metodoFijos) : ""}${filtroFijos ? " de ese tipo" : ""}.</li>`;
    return;
  }
  const totalVisible = visibles.reduce((t, f) => t + enPesos(f, montoVigente(f, inicio)), 0);
  ul.innerHTML = visibles.map((f) => {
    const ahora = montoVigente(f, inicio);
    const prox = montoProximo(f, inicio);
    const tipo = f.modalidad === "Cuota"
      ? `${textoCuota(f.fecha_inicio, f.fecha_fin, actual ? fechaEnCiclo(f.fecha_inicio, inicio) : hoy())} · termina ${fechaLarga(f.fecha_fin)}`
      : f.fecha_fin ? `recurrente · último pago ${fechaCorta(f.fecha_fin)}` : "recurrente";
    return `
    <li class="${fijoElegido && fijoElegido.id === f.id ? "elegida" : ""}" data-id="${f.id}" role="button" tabindex="0">
      <div class="crece">
        <strong>${escapar(f.detalle)}</strong>
        <small>${escapar(f.categoria)} · ${tipo}</small>
        <small class="metodo-tag">${f.metodo_pago ? "💳 " + escapar(f.metodo_pago) : '<span class="falta">Sin método de pago</span>'}</small>
        ${prox !== null ? `<small class="ok">Próximo ciclo: ${formatearMonto(prox, f.divisa)}</small>` : ""}
      </div>
      <span class="importe">${formatearMonto(ahora, f.divisa)}</span>
    </li>`;
  }).join("") + `
    <li class="total"><div class="crece"><strong>Total por mes${metodoFijos ? " con " + escapar(metodoFijos) : ""}</strong></div>
      <span class="importe"><strong>${formatearPesos(totalVisible)}</strong></span></li>`;
}

function abrirPanelFijo(f) {
  fijoElegido = f;
  $("fijos-aviso").hidden = true;
  const actual = cicloActual();
  const inicio = actual ? actual.fecha_inicio : hoy();
  const prox = montoProximo(f, inicio);
  $("fijo-titulo").textContent = f.detalle;
  $("fijo-actual").textContent = `Hoy pagás ${formatearMonto(montoVigente(f, inicio), f.divisa)} por ciclo` +
    (prox !== null ? `, y desde el próximo ciclo ${formatearMonto(prox, f.divisa)}.` : ".");
  $("fijo-monto").value = "";
  $("fijo-monto-vista").textContent = "";
  $("desde-proximo").checked = true;
  const cuota = f.modalidad === "Cuota";
  $("fijo-fin-etiqueta").firstChild.textContent = cuota ? "Último pago de la cuota" : "Último pago (si lo cancelás)";
  $("fijo-fin").value = f.fecha_fin || hoy();
  $("boton-guardar-fin").textContent = cuota ? "Guardar último pago" : f.fecha_fin ? "Cambiar último pago" : "Cancelar este fijo";
  $("bloque-a-variable").hidden = cuota;
  $("a-variable-proximo").checked = true;
  $("boton-cargar-variable").hidden = true;
  mensajeFijo("");
  $("panel-fijo").hidden = false;
  document.querySelectorAll("#lista-fijos li").forEach((li) => li.classList.toggle("elegida", Number(li.dataset.id) === f.id));
  $("panel-fijo").scrollIntoView({ behavior: "smooth", block: "start" });
}

function cerrarPanelFijo() {
  fijoElegido = null;
  $("panel-fijo").hidden = true;
  document.querySelectorAll("#lista-fijos li.elegida").forEach((li) => li.classList.remove("elegida"));
}

$("lista-fijos").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-id]");
  if (li) abrirPanelFijo(fijos.find((f) => f.id === Number(li.dataset.id)));
});
$("lista-fijos").addEventListener("keydown", (e) => {
  const li = e.target.closest("li[data-id]");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrirPanelFijo(fijos.find((f) => f.id === Number(li.dataset.id))); }
});
$("boton-cerrar-fijo").addEventListener("click", cerrarPanelFijo);

$("fijo-monto").addEventListener("input", () => {
  const t = $("fijo-monto").value, n = leerMonto(t), v = $("fijo-monto-vista");
  if (!t.trim()) { v.textContent = ""; v.className = "vista-previa"; return; }
  v.textContent = n === null ? "No entiendo ese monto. Probá con 6,99 o 1500" : "Se guarda: " + formatearMonto(n, fijoElegido.divisa);
  v.className = "vista-previa " + (n === null ? "error" : "ok");
});

$("boton-guardar-monto").addEventListener("click", async () => {
  const f = fijoElegido;
  const monto = leerMonto($("fijo-monto").value);
  if (monto === null) return mensajeFijo("Falta el monto nuevo o no se entiende.", "error");
  const actual = cicloActual();
  if (!actual) return mensajeFijo("Primero cargá un ciclo.", "error");
  // "desde" = el día que empieza el ciclo en curso, o el siguiente
  // (cualquier fecha después de ese inicio cae en el próximo ciclo)
  const proximo = valorDe("fijo-desde") === "proximo";
  const desde = proximo ? sumarDias(actual.fecha_inicio, 1) : actual.fecha_inicio;
  const { error } = await db.from("cambios_monto")
    .upsert({ movimiento_id: f.id, desde, monto }, { onConflict: "movimiento_id,desde" });
  if (error) return mensajeFijo("No se guardó: " + error.message, "error");
  await abrirFijos();
  mensajeFijo(`Listo: ${f.detalle} pasa a ${formatearMonto(monto, f.divisa)} desde ${proximo ? "el próximo ciclo" : "este ciclo"}.`, "ok");
});

$("boton-guardar-fin").addEventListener("click", async () => {
  const f = fijoElegido;
  const fin = $("fijo-fin").value;
  if (!fin) return mensajeFijo("Falta la fecha del último pago.", "error");
  if (fin < f.fecha_inicio) return mensajeFijo("El último pago no puede ser antes de que empezó.", "error");
  if (f.modalidad !== "Cuota" && !f.fecha_fin &&
      !confirm(`¿Cancelar "${f.detalle}"? Se cuenta hasta el ${fechaCorta(fin)} y después deja de sumar.`)) return;
  const { error } = await db.from("movimientos").update({ fecha_fin: fin }).eq("id", f.id);
  if (error) return mensajeFijo("No se guardó: " + error.message, "error");
  await abrirFijos();
  mensajeFijo(fin < hoy()
    ? `Listo: ${f.detalle} ya no aparece en tus fijos vigentes.`
    : `Listo: el último pago de ${f.detalle} es el ${fechaCorta(fin)}.`, "ok");
});

// Versión 5: pasar un fijo a variable.
// El fijo deja de sumar solo (se le pone un último pago) y desde ahí lo
// cargás como variable cada vez que lo pagás. Los ciclos viejos no cambian.
//   - Desde el próximo ciclo: último pago = el día que empezó el ciclo en curso
//     (este ciclo lo sigue contando como fijo).
//   - Desde este ciclo: último pago = el día antes de este ciclo. Si el fijo
//     empezó en este mismo ciclo, directamente se convierte en variable.
let exFijo = null; // el fijo que pasaste a variable, para cargarlo de una

$("boton-a-variable").addEventListener("click", async () => {
  const f = fijoElegido;
  const actual = cicloActual();
  if (!actual) return mensajeFijo("Primero cargá un ciclo.", "error");
  const desdeEste = valorDe("a-variable-desde") === "este";
  const monto = montoVigente(f, actual.fecha_inicio);
  const cuando = desdeEste ? "este ciclo" : "el próximo ciclo";
  if (!confirm(`¿Pasar "${f.detalle}" a variable desde ${cuando}? Deja de sumar solo y lo cargás cada vez que lo pagues.`)) return;

  let error;
  const finEste = sumarDias(actual.fecha_inicio, -1);
  if (desdeEste && finEste < f.fecha_inicio) {
    // Empezó en este ciclo: no hay meses viejos que cuidar, se convierte
    ({ error } = await db.from("movimientos")
      .update({ fijo_variable: "Variable", modalidad: null, fecha_fin: f.fecha_inicio, monto })
      .eq("id", f.id));
    if (error) return mensajeFijo("No se guardó: " + error.message, "error");
    cerrarPanelFijo();
    await abrirFijos();
    return mensajeFijo(`Listo: ${f.detalle} ahora es un gasto variable de este ciclo. Los próximos cargalos como variable.`, "ok");
  }
  const fin = desdeEste ? finEste : (f.fecha_inicio > actual.fecha_inicio ? f.fecha_inicio : actual.fecha_inicio);
  ({ error } = await db.from("movimientos").update({ fecha_fin: fin }).eq("id", f.id));
  if (error) return mensajeFijo("No se guardó: " + error.message, "error");
  exFijo = desdeEste ? { ...f, monto } : null;
  cerrarPanelFijo();
  await abrirFijos();
  mensajeFijo(desdeEste
    ? `Listo: ${f.detalle} ya no es fijo desde este ciclo. Si ya lo pagaste, cargalo como variable.`
    : `Listo: ${f.detalle} cuenta como fijo hasta este ciclo. Desde el próximo, cargalo como variable cuando lo pagues.`, "ok");
  $("boton-cargar-variable").hidden = !exFijo;
});

$("boton-cargar-variable").addEventListener("click", () => {
  if (!exFijo) return;
  const f = exFijo;
  exFijo = null;
  $("boton-cargar-variable").hidden = true;
  mostrar("carga");
  precargarVariable(f, f.monto);
});

// Corregir un error de carga: abre el fijo en el formulario de Cargar.
// Ahí se cambia todo (monto, último pago, categoría) para todos los meses.
$("boton-corregir-fijo").addEventListener("click", async () => {
  const id = fijoElegido.id;
  cerrarPanelFijo();
  mostrar("carga");
  await editarMovimiento(id);
});


// =====================================================================
// Tus variables (versión 7): misma lógica que Tus fijos, para los gastos
// variables del ciclo en curso. Dona por categoría ("Sin categoría" si falta)
// y el listado abajo; tocar una categoría filtra la lista.
// =====================================================================

let variablesCiclo = [];
let partesVariables = [];
let filtroVariables = null; // clave de la porción elegida

async function abrirTusVariables() {
  const actual = cicloActual();
  const ul = $("lista-tus-variables");
  filtroVariables = null;
  if (!actual) { ul.innerHTML = '<li class="vacio">Todavía no hay un ciclo en curso.</li>'; return; }
  const { data, error } = await db.from("movimientos_por_ciclo")
    .select("id, detalle, categoria, fecha_inicio, monto, divisa, monto_ars")
    .eq("ciclo", actual.nombre).eq("tipo", "Gasto").eq("fijo_variable", "Variable").eq("es_ahorro", false)
    .order("fecha_inicio", { ascending: false });
  if (error) { ul.innerHTML = '<li class="vacio">No pude leer tus variables.</li>'; return; }
  variablesCiclo = data.map((m) => ({ ...m, categoria: nombreCategoria(m.categoria) }));
  dibujarTusVariables();
}

function dibujarTusVariables() {
  const m = new Map();
  variablesCiclo.forEach((g) => m.set(g.categoria, (m.get(g.categoria) || 0) + Number(g.monto_ars)));
  partesVariables = partesPorCategoria([...m].map(([categoria, valor]) => ({ categoria, valor })));
  const total = partesVariables.reduce((t, p) => t + p.valor, 0);
  dibujarDona($("dona-tus-variables"), partesVariables, `<small>Variables</small><b>${formatearPesos(total)}</b>`, elegirVariable);
  $("leyenda-tus-variables").innerHTML = partesVariables.length
    ? partesVariables.map((p) => filaLeyenda(p, total, p.clave === filtroVariables)).join("")
    : '<li class="vacio">Sin gastos variables en este ciclo.</li>';
  const parte = partesVariables.find((p) => p.clave === filtroVariables);
  document.querySelectorAll("#dona-tus-variables .porcion").forEach((c) => c.classList.toggle("apagada", !!parte && c.dataset.clave !== parte.clave));
  const visibles = parte ? variablesCiclo.filter((g) => parte.categorias.includes(g.categoria)) : variablesCiclo;
  $("ayuda-tus-variables").textContent = parte
    ? `Mostrando solo ${parte.nombre}. Tocala de nuevo para ver todos.`
    : "Los gastos variables del ciclo en curso. Tocá una categoría para ver solo esos.";
  const ul = $("lista-tus-variables");
  if (!visibles.length) { ul.innerHTML = '<li class="vacio">Sin gastos variables en este ciclo.</li>'; return; }
  const suma = visibles.reduce((t, g) => t + Number(g.monto_ars), 0);
  ul.innerHTML = visibles.map((g) => `
    <li>
      <div class="crece">
        <strong>${escapar(g.detalle)}</strong>
        <small>${escapar(conEmoji(g.categoria))} · ${fechaCorta(g.fecha_inicio)}</small>
      </div>
      <span class="importe">${g.divisa === "USD"
        ? `${formatearMonto(Number(g.monto), "USD")}<br><small>${formatearPesos(Number(g.monto_ars))}</small>`
        : formatearPesos(Number(g.monto_ars))}</span>
    </li>`).join("") + `
    <li class="total"><div class="crece"><strong>Total</strong></div><span class="importe"><strong>${formatearPesos(suma)}</strong></span></li>`;
}

function elegirVariable(clave) {
  filtroVariables = filtroVariables === clave ? null : clave;
  dibujarTusVariables();
}
$("leyenda-tus-variables").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-clave]");
  if (li) elegirVariable(li.dataset.clave);
});
$("leyenda-tus-variables").addEventListener("keydown", (e) => {
  const li = e.target.closest("li[data-clave]");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); elegirVariable(li.dataset.clave); }
});
