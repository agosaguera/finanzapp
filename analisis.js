// =====================================================================
// Dashboard (versión 6, paso 2; antes "En qué se va la plata")
// Lee movimientos_por_ciclo (los gastos del ciclo) y resumen_ciclo (los
// ingresos, para el % de cada categoría). Todas las cuentas salen de esos
// movimientos, así las donas y las listas siempre suman lo mismo.
//   1. Dona fijos contra variables
//   2. Dona de fijos por categoría     → tocás una y ves sus fijos
//   3. Dona de variables por categoría → tocás una y ves sus gastos
//   4. Todas las categorías con su % sobre los ingresos → tocás y ves
// =====================================================================

let gastosAnalisis = [];  // movimientos del ciclo (solo gastos)
let cicloAnalisis = null; // la fila de resumen_ciclo del ciclo elegido
const elegidaDona = { fijos: null, variables: null, todas: null };
const partesDona = { fijos: [], variables: [] };

function mensajeAnalisis(texto) {
  $("analisis-mensaje").textContent = texto;
  $("analisis-mensaje").hidden = !texto;
}

async function abrirAnalisis() {
  mensajeAnalisis("");
  // Usa la lista de ciclos y el ciclo elegido en Inicio
  if (!resumenes.length) {
    const r = await db.from("resumen_ciclo").select("*").order("fecha_inicio", { ascending: false });
    if (r.error) return mensajeAnalisis("No pude leer los ciclos.");
    resumenes = r.data;
  }
  if (!resumenes.length) return mensajeAnalisis("Todavía no hay ciclos.");
  if (!resumenes.some((x) => x.ciclo === cicloInicio)) {
    cicloInicio = (resumenes.find((x) => x.en_curso) || resumenes[0]).ciclo;
  }
  $("analisis-ciclo").innerHTML = opcionesCiclos(resumenes);
  $("analisis-ciclo").value = cicloInicio;
  cargarAnalisis();
}

$("analisis-ciclo").addEventListener("change", () => {
  cicloInicio = $("analisis-ciclo").value; // al volver, Inicio muestra el mismo
  cargarAnalisis();
});

async function cargarAnalisis() {
  const ciclo = cicloInicio;
  elegidaDona.fijos = elegidaDona.variables = elegidaDona.todas = null;
  ["detalle-fijos", "detalle-variables", "detalle-todas"].forEach((id) => { $(id).hidden = true; });
  const { data, error } = await db.from("movimientos_por_ciclo")
    .select("id, detalle, categoria, fijo_variable, modalidad, fecha_inicio, fecha_fin, ciclo_inicio, monto, divisa, monto_ars")
    .eq("ciclo", ciclo).eq("tipo", "Gasto").eq("es_ahorro", false) // versión 9: el ahorro no es gasto
    .order("monto_ars", { ascending: false });
  if (ciclo !== cicloInicio) return; // cambiaste de ciclo mientras cargaba
  if (error) return mensajeAnalisis("No pude leer los gastos del ciclo.");
  gastosAnalisis = data.map((m) => ({ ...m, categoria: nombreCategoria(m.categoria) }));
  cicloAnalisis = resumenes.find((r) => r.ciclo === ciclo) || null;

  const suma = (lista) => lista.reduce((t, m) => t + Number(m.monto_ars), 0);
  const fijos = gastosAnalisis.filter((m) => m.fijo_variable === "Fijo");
  const variables = gastosAnalisis.filter((m) => m.fijo_variable === "Variable");

  // 1. Fijos contra variables
  const fv = [
    { nombre: "Fijos", valor: suma(fijos), color: "var(--fijo)" },
    { nombre: "Variables", valor: suma(variables), color: "var(--variable)" },
  ];
  const total = fv[0].valor + fv[1].valor;
  dibujarDona($("dona-fv"), fv, `<small>Total</small><b>${formatearPesos(total)}</b>`);
  $("leyenda-fv").innerHTML = total > 0
    ? fv.map((p) => filaLeyenda(p, total, false)).join("")
    : '<li class="vacio">Sin gastos en este ciclo.</li>';

  // 2 y 3. Por categoría
  dibujarDonaCategorias("fijos", fijos);
  dibujarDonaCategorias("variables", variables);

  // 4. Todas las categorías, % sobre los ingresos
  dibujarTodas();
}

// Suma por categoría: [{ categoria, valor }]
function porCategoria(lista) {
  const m = new Map();
  lista.forEach((g) => m.set(g.categoria, (m.get(g.categoria) || 0) + Number(g.monto_ars)));
  return [...m].map(([categoria, valor]) => ({ categoria, valor }));
}

function dibujarDonaCategorias(cual, lista) {
  const partes = partesPorCategoria(porCategoria(lista));
  partesDona[cual] = partes;
  const total = partes.reduce((t, p) => t + p.valor, 0);
  dibujarDona($("dona-" + cual), partes, `<small>${cual === "fijos" ? "Fijos" : "Variables"}</small><b>${formatearPesos(total)}</b>`,
    (clave) => elegirEnDona(cual, clave));
  $("leyenda-" + cual).innerHTML = partes.length
    ? partes.map((p) => filaLeyenda(p, total, p.clave === elegidaDona[cual])).join("")
    : '<li class="vacio">Sin gastos en este ciclo.</li>';
}

// Tocar una porción o un renglón: muestra esos gastos. Tocar de nuevo los esconde.
function elegirEnDona(cual, clave) {
  elegidaDona[cual] = elegidaDona[cual] === clave ? null : clave;
  const parte = partesDona[cual].find((p) => p.clave === elegidaDona[cual]);
  document.querySelectorAll(`#leyenda-${cual} li`).forEach((li) => li.classList.toggle("elegida", li.dataset.clave === elegidaDona[cual]));
  document.querySelectorAll(`#dona-${cual} .porcion`).forEach((c) => c.classList.toggle("apagada", !!parte && c.dataset.clave !== parte.clave));
  const caja = $("detalle-" + cual);
  if (!parte) { caja.hidden = true; return; }
  const tipo = cual === "fijos" ? "Fijo" : "Variable";
  const lista = gastosAnalisis.filter((m) => m.fijo_variable === tipo && parte.categorias.includes(m.categoria));
  mostrarDetalleDona(caja, parte.nombre, lista, parte.clave === "__otras");
}

function mostrarDetalleDona(caja, titulo, lista, conCategoria) {
  const filas = [...lista].sort((a, b) => Number(b.monto_ars) - Number(a.monto_ars));
  const total = filas.reduce((t, m) => t + Number(m.monto_ars), 0);
  caja.innerHTML = `
    <h3>${escapar(titulo)}</h3>
    <ul class="lista">${filas.length ? filas.map((m) => filaGastoDashboard(m, conCategoria)).join("") : '<li class="vacio">Sin gastos.</li>'}
      ${filas.length > 1 ? `<li class="total"><div class="crece"><strong>Total</strong></div><span class="importe"><strong>${formatearPesos(total)}</strong></span></li>` : ""}
    </ul>`;
  caja.hidden = false;
  caja.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// Un gasto del Dashboard: nombre, fecha (la del débito, para los fijos) y cuota si corresponde
function filaGastoDashboard(m, conCategoria) {
  const fecha = m.fijo_variable === "Fijo" ? fechaEnCiclo(m.fecha_inicio, m.ciclo_inicio) : m.fecha_inicio;
  const partes = [];
  if (conCategoria) partes.push(escapar(conEmoji(m.categoria)));
  partes.push(fechaCorta(fecha));
  if (m.modalidad === "Cuota") partes.push(textoCuota(m.fecha_inicio, m.fecha_fin, fecha));
  else if (m.fijo_variable === "Fijo") partes.push("Recurrente");
  return `
    <li>
      <div class="crece">
        <strong>${escapar(m.detalle)}</strong>
        <small>${partes.join(" · ")}</small>
      </div>
      <span class="importe">${m.divisa === "USD"
        ? `${formatearMonto(Number(m.monto), "USD")}<br><small>${formatearPesos(Number(m.monto_ars))}</small>`
        : formatearPesos(Number(m.monto_ars))}</span>
    </li>`;
}

function dibujarTodas() {
  const ul = $("lista-todas");
  const ingresos = cicloAnalisis ? Number(cicloAnalisis.ingresos) : 0;
  const filas = porCategoria(gastosAnalisis).sort((a, b) => b.valor - a.valor);
  if (!filas.length) { ul.innerHTML = '<li class="vacio">Sin gastos en este ciclo.</li>'; return; }
  ul.innerHTML = filas.map((f) => `
    <li data-clave="${escapar(f.categoria)}" role="button" tabindex="0" class="${f.categoria === elegidaDona.todas ? "elegida" : ""}">
      <span class="crece">${escapar(conEmoji(f.categoria))}</span>
      <span class="pct">${ingresos > 0 ? (Math.round((f.valor / ingresos) * 1000) / 10).toLocaleString("es-AR") + " %" : "—"}</span>
      <span class="importe">${formatearPesos(f.valor)}</span>
    </li>`).join("") + (ingresos > 0 ? "" : '<li class="vacio">Sin ingresos cargados: no se puede calcular el %.</li>');
}

function elegirEnTodas(clave) {
  elegidaDona.todas = elegidaDona.todas === clave ? null : clave;
  document.querySelectorAll("#lista-todas li").forEach((li) => li.classList.toggle("elegida", li.dataset.clave === elegidaDona.todas));
  const caja = $("detalle-todas");
  if (!elegidaDona.todas) { caja.hidden = true; return; }
  mostrarDetalleDona(caja, conEmoji(clave), gastosAnalisis.filter((m) => m.categoria === clave), false);
}

// Tocar (o Enter) en los renglones de las leyendas y de la lista
[["leyenda-fijos", (c) => elegirEnDona("fijos", c)],
 ["leyenda-variables", (c) => elegirEnDona("variables", c)],
 ["lista-todas", elegirEnTodas]].forEach(([id, fn]) => {
  $(id).addEventListener("click", (e) => {
    const li = e.target.closest("li[data-clave]");
    if (li) fn(li.dataset.clave);
  });
  $(id).addEventListener("keydown", (e) => {
    const li = e.target.closest("li[data-clave]");
    if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); fn(li.dataset.clave); }
  });
});
