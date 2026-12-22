// =====================================================================
// Pantalla de ciclo (paso 5)
// Cuando cobrás: cargás el día, la cotización y el presupuesto de las
// categorías con presupuesto propio. El fin del ciclo anterior se calcula
// solo (el día antes de este cobro).
// También sirve para corregir la cotización o el presupuesto de un ciclo.
// Versión 5: botón "Empezar un ciclo nuevo", historial por año (tocás uno
// para corregirlo), nombres con año y cuánto hay para repartir.
// =====================================================================

const NUEVO = "__nuevo__";
let ciclos = [];          // ciclos_con_fin, del más nuevo al más viejo
let categoriasPres = [];  // nombres de las categorías con presupuesto propio
let presupuestos = [];    // todas las filas de presupuestos
let nombreTocado = false; // si escribiste el nombre a mano, no lo piso
let cicloEnForm = null;   // NUEVO, el nombre del ciclo que corregís, o null (cerrado)
let movsReparto = [];     // fijos e ingresos, para calcular lo disponible
let cambiosReparto = [];  // cambios de monto de esos fijos
let ultimoSueldo = null;  // versión 8: el último ingreso "Sueldo…", para precargar el del ciclo nuevo
let enLaCuenta = {};      // versión 9: ciclo → en_la_cuenta, para proponer con cuánto arrancás

function fechaCorta(iso) {
  if (!iso) return "";
  const [a, m, d] = iso.split("-");
  return `${d}/${m}`;
}

// "Ciclo Diciembre 2026": con año, así no se confunde con el del año que viene
function nombreSugerido(iso) {
  if (!iso) return "";
  const mes = new Date(iso + "T12:00:00").toLocaleString("es-AR", { month: "long" });
  return "Ciclo " + mes.charAt(0).toUpperCase() + mes.slice(1) + " " + iso.slice(0, 4);
}

// Versión 9: con cuánto arrancás. Acepta 0 y negativos ("-200.000" si arrancás debiendo).
// Vacío → undefined (queda sin saldo, cuenta como cero). No se entiende → null.
function leerSaldo(texto) {
  let t = String(texto || "").trim();
  if (t === "") return undefined;
  const negativo = /^[-−]/.test(t);
  if (negativo) t = t.slice(1).trim();
  const n = leerPresupuesto(t);
  if (n === null || n === undefined) return null;
  return negativo ? -n : n;
}

// Como leerMonto, pero acepta 0 (un presupuesto puede ser cero)
function leerPresupuesto(texto) {
  const t = String(texto || "").trim();
  if (t === "") return undefined;     // vacío: sin presupuesto
  if (/^\$?\s*0+([.,]0+)?$/.test(t)) return 0;
  return leerMonto(t);                // null si no se entiende
}

function mensajeCiclo(texto, tipo) {
  // Con el formulario cerrado, el aviso va debajo del botón
  const p = $("form-ciclo").hidden ? $("ciclo-aviso") : $("ciclo-mensaje");
  p.textContent = texto;
  p.className = "mensaje " + (tipo || "");
  p.hidden = !texto;
}

async function abrirCiclo() {
  $("ciclo-mensaje").hidden = true;
  $("ciclo-aviso").hidden = true;
  const [c, cat, pres, movs, camb] = await Promise.all([
    db.from("ciclos_con_fin").select("*").order("fecha_inicio", { ascending: false }),
    db.from("categorias").select("nombre").eq("tiene_presupuesto", true).eq("activa", true).order("nombre"),
    db.from("presupuestos").select("ciclo, categoria, monto"),
    db.from("movimientos")
      .select("id, detalle, categoria, tipo, fijo_variable, modalidad, monto, divisa, fecha_inicio, fecha_fin")
      .or("fijo_variable.eq.Fijo,tipo.eq.Ingreso"),
    db.from("cambios_monto").select("*"),
  ]);
  // Versión 9: lo que quedó en la cuenta en cada ciclo (para proponer el saldo del nuevo)
  const res = await db.from("resumen_ciclo").select("ciclo, en_la_cuenta, ingresos, proximo_cobro");
  enLaCuenta = {};
  if (!res.error) res.data.forEach((r) => { enLaCuenta[r.ciclo] = Number(r.en_la_cuenta); });
  if (c.error || cat.error || pres.error) {
    cicloEnForm = null;
    $("form-ciclo").hidden = true;
    mensajeCiclo("No pude leer los ciclos. Probá de nuevo en un rato.", "error");
    return;
  }
  ciclos = c.data;
  categoriasPres = cat.data.map((x) => x.nombre);
  presupuestos = pres.data;
  movsReparto = movs.error ? [] : movs.data;
  cambiosReparto = camb.error ? [] : camb.data;
  ultimoSueldo = movsReparto
    .filter((m) => m.tipo === "Ingreso" && /^\s*sueldo/i.test(m.detalle))
    .sort((a, b) => (a.fecha_inicio < b.fecha_inicio ? 1 : -1))[0] || null;

  const actual = ciclos.find((x) => x.en_curso);
  // Versión 11: "Ciclo en curso · Diciembre 2026 · Desde el 15/12 · cobrás cerca del 15/01"
  const resActual = actual && !res.error ? res.data.find((r) => r.ciclo === actual.nombre) : null;
  $("ciclo-bajada").innerHTML = actual
    ? `<span>Ciclo en curso</span>
       <strong>${escapar(etiquetaCiclo(actual.nombre, actual.fecha_inicio).replace(/^Ciclo\s+/i, ""))}</strong>
       <small>Desde el ${fechaCorta(actual.fecha_inicio)}${resActual && resActual.proximo_cobro ? ` · cobrás cerca del ${fechaCorta(resActual.proximo_cobro)}` : ""}</small>`
    : "<strong>Todavía no hay ciclos</strong>";
  // Los datos del ciclo en curso, con Corregir
  $("datos-ciclo").hidden = !actual;
  if (actual) {
    const saldo = Number(actual.saldo_inicial || 0);
    $("cd-saldo").textContent = (saldo < 0 ? "−" : "") + formatearPesos(Math.abs(saldo));
    $("cd-saldo").className = saldo < -0.5 ? "negativo" : "";
    $("cd-ingresos").textContent = resActual ? formatearPesos(Number(resActual.ingresos)) : "…";
    $("cd-dolar").textContent = formatearMonto(Number(actual.cotizacion), "ARS");
  }

  // Historial: agrupado por año, el más nuevo arriba
  let anio = null;
  $("lista-ciclos").innerHTML = ciclos.length
    ? ciclos.map((x) => {
      const a = x.fecha_inicio.slice(0, 4);
      const titulo = a !== anio ? `<li class="anio">${a}</li>` : "";
      anio = a;
      return titulo + `
      <li data-ciclo="${escapar(x.nombre)}" role="button" tabindex="0" class="${cicloEnForm === x.nombre ? "elegida" : ""}">
        <div class="crece">
          <strong>${escapar(etiquetaCiclo(x.nombre, x.fecha_inicio))}${x.en_curso ? ' <span class="pastilla">en curso</span>' : ""}</strong>
          <small>${fechaCorta(x.fecha_inicio)} – ${x.en_curso ? "hoy" : fechaCorta(x.fecha_fin)} · US$ 1 = ${formatearMonto(Number(x.cotizacion), "ARS")}</small>
        </div>
        <span class="flecha" aria-hidden="true">›</span>
      </li>`;
    }).join("")
    : '<li class="vacio">Sin datos todavía.</li>';

  // Si el formulario estaba abierto, se vuelve a preparar (por ejemplo, después de guardar)
  if (cicloEnForm === NUEVO || ciclos.some((x) => x.nombre === cicloEnForm)) prepararFormulario();
  else cerrarFormCiclo();
  abrirFijos();
  abrirCategorias();
}

function abrirFormCiclo(cual) {
  cicloEnForm = cual;
  $("ciclo-aviso").hidden = true;
  $("ciclo-mensaje").hidden = true;
  prepararFormulario();
  $("form-ciclo").hidden = false;
  $("boton-nuevo-ciclo").hidden = cual === NUEVO;
  document.querySelectorAll("#lista-ciclos li[data-ciclo]").forEach((li) => li.classList.toggle("elegida", li.dataset.ciclo === cual));
  $("form-ciclo").scrollIntoView({ behavior: "smooth", block: "start" });
}

function cerrarFormCiclo() {
  cicloEnForm = null;
  $("form-ciclo").hidden = true;
  $("boton-nuevo-ciclo").hidden = false;
  document.querySelectorAll("#lista-ciclos li.elegida").forEach((li) => li.classList.remove("elegida"));
}

$("boton-nuevo-ciclo").addEventListener("click", () => abrirFormCiclo(NUEVO));
// Versión 11: Corregir y Categorías abren el mismo formulario del ciclo en curso
function corregirCicloActual(enCategorias) {
  const actual = ciclos.find((x) => x.en_curso);
  if (!actual) return;
  abrirFormCiclo(actual.nombre);
  if (enCategorias) setTimeout(() => $("titulo-presupuesto-cat").scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}
$("boton-corregir-ciclo").addEventListener("click", () => corregirCicloActual(false));
$("hub-categorias").addEventListener("click", () => corregirCicloActual(true));
$("boton-cerrar-ciclo").addEventListener("click", cerrarFormCiclo);
$("lista-ciclos").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-ciclo]");
  if (li) abrirFormCiclo(li.dataset.ciclo);
});
$("lista-ciclos").addEventListener("keydown", (e) => {
  const li = e.target.closest("li[data-ciclo]");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrirFormCiclo(li.dataset.ciclo); }
});

function prepararFormulario() {
  const esNuevo = cicloEnForm === NUEVO;
  $("bloque-ciclo-nuevo").hidden = !esNuevo;
  $("bloque-sueldo").hidden = !esNuevo;
  if (esNuevo) prepararSueldo();
  $("boton-guardar-ciclo").textContent = esNuevo ? "Guardar ciclo nuevo" : "Guardar cambios";

  let origen;   // de qué ciclo salen los montos que se muestran
  if (esNuevo) {
    $("ciclo-form-titulo").textContent = "Ciclo nuevo";
    $("ciclo-fecha").value = hoy();
    nombreTocado = false;
    $("ciclo-nombre").value = nombreSugerido(hoy());
    $("ciclo-cotizacion").value = "";
    // Versión 9: te propone lo que te quedó en el ciclo anterior; vos lo confirmás o lo corregís
    const ant = ciclos[0];
    const quedo = ant && enLaCuenta[ant.nombre] !== undefined ? Math.round(enLaCuenta[ant.nombre]) : null;
    $("ciclo-saldo").value = quedo === null ? "" : formatearNumero(quedo);
    $("ciclo-saldo-ayuda").textContent = quedo === null
      ? "Lo que tenías en todas tus cuentas antes de cobrar. Si arrancás debiendo, ponele un menos adelante (−200.000)."
      : `Según la app, del ciclo anterior te ${quedo < 0 ? "quedó una deuda de " + formatearPesos(-quedo) : "quedaron " + formatearPesos(quedo)}. ` +
        "Fijate en tus cuentas antes de cobrar y corregilo si no coincide. Si arrancás debiendo, ponele un menos adelante (−200.000).";
    origen = ciclos[0];  // el más reciente: el presupuesto se copia de ahí
    $("presupuesto-origen").textContent = origen
      ? `Copiado de ${etiquetaCiclo(origen.nombre, origen.fecha_inicio)}. Cambiá lo que necesites.`
      : "";
  } else {
    origen = ciclos.find((x) => x.nombre === cicloEnForm);
    $("ciclo-form-titulo").textContent = "Corregir " + etiquetaCiclo(origen.nombre, origen.fecha_inicio);
    $("ciclo-cotizacion").value = formatearNumero(Number(origen.cotizacion));
    $("ciclo-saldo").value = origen.saldo_inicial === null || origen.saldo_inicial === undefined ? "" : formatearNumero(Number(origen.saldo_inicial));
    $("ciclo-saldo-ayuda").textContent = "Lo que tenías en todas tus cuentas antes de cobrar este ciclo. Vacío cuenta como cero. Si arrancaste debiendo, ponele un menos adelante.";
    $("presupuesto-origen").textContent = "";
  }

  $("campos-presupuesto").innerHTML = categoriasPres.map((cat) => {
    const fila = origen && presupuestos.find((p) => p.ciclo === origen.nombre && p.categoria === cat);
    const valor = fila ? formatearNumero(Number(fila.monto)) : "";
    return `
      <label class="campo-presupuesto">
        <span>${escapar(conEmoji(cat))}</span>
        <input type="text" inputmode="decimal" autocomplete="off" data-categoria="${escapar(cat)}" value="${valor}" placeholder="—">
      </label>`;
  }).join("");
  actualizarTotal();
}

// ---------------------------------------------------------- sueldo (versión 8)
// Al guardar el ciclo nuevo se carga el sueldo como ingreso, sin otro paso.
// Se precarga con el último sueldo que cargaste (en su divisa, normalmente USD).

function divisaSueldo() {
  return ultimoSueldo ? ultimoSueldo.divisa : "USD";
}

function prepararSueldo() {
  const usd = divisaSueldo() === "USD";
  $("ciclo-sueldo").closest("label").firstChild.textContent = usd ? "Monto en dólares" : "Monto en pesos";
  $("ciclo-sueldo").value = ultimoSueldo ? formatearNumero(Number(ultimoSueldo.monto)) : "";
  $("ciclo-sueldo-ayuda").textContent = ultimoSueldo
    ? `Precargado con tu último sueldo (${formatearMonto(Number(ultimoSueldo.monto), ultimoSueldo.divisa)}). Si este mes cobrás distinto, cambialo. Se carga como ingreso al guardar el ciclo. Si lo dejás vacío, no se carga.`
    : "Se carga como ingreso al guardar el ciclo. Si lo dejás vacío, no se carga.";
}

// "Sueldo Diciembre 2026"
function detalleSueldo(fecha) {
  return nombreSugerido(fecha).replace(/^Ciclo\s+/, "Sueldo ");
}

// Si ya cargaste a mano un sueldo con fecha del ciclo nuevo, no se duplica
function sueldoYaCargado(fecha) {
  return movsReparto.some((m) => m.tipo === "Ingreso" && /^\s*sueldo/i.test(m.detalle) && m.fecha_inicio >= fecha);
}

$("ciclo-sueldo").addEventListener("input", () => actualizarTotal());

// ---------------------------------------------------------- cuánto hay para repartir
// Hace la misma cuenta que la vista resumen_ciclo, pero acá en el celu,
// así funciona también para un ciclo que todavía no guardaste.

// Monto de un movimiento en un ciclo que empieza en "inicio" (con su cambio de precio)
function montoEnCiclo(m, inicio) {
  const c = cambiosReparto
    .filter((x) => x.movimiento_id === m.id && x.desde <= inicio)
    .sort((a, b) => (a.desde < b.desde ? 1 : -1))[0];
  return Number(c ? c.monto : m.monto);
}

// Ingresos y fijos que tocan el período [inicio, fin]
function cuentasDelPeriodo(inicio, fin, cotizacion) {
  let ingresos = 0, fijos = 0;
  const listaFijos = [];
  movsReparto.forEach((m) => {
    if (m.fecha_inicio > fin || (m.fecha_fin && m.fecha_fin < inicio)) return;
    if (m.fijo_variable === "Variable" && m.tipo !== "Ingreso") return;
    const monto = montoEnCiclo(m, inicio);
    const ars = m.divisa === "USD" ? monto * (cotizacion || 0) : monto;
    if (m.tipo === "Ingreso") ingresos += ars;
    else { fijos += ars; listaFijos.push({ m, monto, ars }); }
  });
  listaFijos.sort((a, b) => b.ars - a.ars);
  return { ingresos, fijos, listaFijos };
}

// Inicio y fin del período del formulario (como fin_calculo de la vista)
function periodoDelForm() {
  if (cicloEnForm === NUEVO) {
    const inicio = $("ciclo-fecha").value;
    return inicio ? { inicio, fin: sumarDias(sumarMeses(inicio, 1), -1) } : null;
  }
  const c = ciclos.find((x) => x.nombre === cicloEnForm);
  return c ? { inicio: c.fecha_inicio, fin: c.fin_calculo } : null;
}

function actualizarReparto(totalPresupuesto) {
  const p = periodoDelForm();
  const escrita = leerMonto($("ciclo-cotizacion").value);
  const cotizacion = escrita || (ciclos[0] ? Number(ciclos[0].cotizacion) : 0);
  if (!p) {
    ["reparto-ingresos", "reparto-fijos", "reparto-disponible", "reparto-libre"].forEach((id) => { $(id).textContent = "…"; });
    $("reparto-ayuda").textContent = "Poné el día que cobraste para calcularlo.";
    return;
  }
  const r = cuentasDelPeriodo(p.inicio, p.fin, cotizacion);
  const avisos = [];
  let ingresos = r.ingresos;
  $("reparto-ingresos-etiqueta").textContent = "Ingresos del ciclo";
  // Versión 8: el sueldo que vas a cargar con el ciclo nuevo ya cuenta
  const sueldo = cicloEnForm === NUEVO ? leerMonto($("ciclo-sueldo").value) : null;
  if (sueldo && !sueldoYaCargado(p.inicio)) {
    ingresos += divisaSueldo() === "USD" ? sueldo * (cotizacion || 0) : sueldo;
    $("reparto-ingresos-etiqueta").textContent = "Ingresos (con tu sueldo)";
  }
  // Ciclo nuevo sin el sueldo cargado: se estima con lo que entró el ciclo anterior
  if (cicloEnForm === NUEVO && ingresos === 0 && ciclos[0]) {
    const ant = ciclos[0];
    const fin = ant.en_curso ? sumarDias(p.inicio, -1) : ant.fecha_fin;
    ingresos = cuentasDelPeriodo(ant.fecha_inicio, fin, Number(ant.cotizacion)).ingresos;
    if (ingresos) {
      $("reparto-ingresos-etiqueta").textContent = "Ingresos (estimado)";
      avisos.push("Todavía no cargaste el ingreso de este ciclo: uso lo que entró el ciclo anterior. Cuando lo cargues en Cargar → Ingreso, se actualiza.");
    }
  }
  if (!escrita && r.listaFijos.some((x) => x.m.divisa === "USD"))
    avisos.push("Los fijos en dólares usan el dólar del último ciclo hasta que escribas la cotización.");

  // Versión 9: con lo que arrancás también se reparte (o se descuenta, si es deuda)
  const saldoLeido = leerSaldo($("ciclo-saldo").value);
  const saldo = typeof saldoLeido === "number" ? saldoLeido : 0;
  $("ciclo-saldo").classList.toggle("invalido", saldoLeido === null);
  const disponible = saldo + ingresos - r.fijos;
  $("reparto-saldo").textContent = (saldo < 0 ? "−" : "") + formatearPesos(Math.abs(saldo));
  $("reparto-saldo").className = saldo < -0.5 ? "negativo" : "";
  $("reparto-ingresos").textContent = formatearPesos(ingresos);
  $("reparto-fijos").textContent = "−" + formatearPesos(r.fijos);
  $("reparto-disponible").textContent = formatearPesos(disponible);
  $("reparto-disponible").className = disponible < -0.5 ? "negativo" : "";
  $("reparto-lista-fijos").innerHTML = r.listaFijos.length
    ? r.listaFijos.map(({ m, monto, ars }) => `
      <li>
        <div class="crece"><strong>${escapar(m.detalle)}</strong>
          <small>${escapar(conEmoji(m.categoria))}${m.modalidad === "Cuota" ? " · cuota hasta " + fechaCorta(m.fecha_fin) : ""}${m.divisa === "USD" ? " · " + formatearMonto(monto, "USD") : ""}</small></div>
        <span class="importe">${formatearPesos(ars)}</span>
      </li>`).join("")
    : '<li class="vacio">No hay fijos en este ciclo.</li>';
  if (totalPresupuesto !== null) {
    const libre = disponible - totalPresupuesto;
    $("reparto-libre").textContent = formatearPesos(libre);
    $("reparto-libre").className = libre < -0.5 ? "negativo" : "";
    if (libre < -0.5) avisos.push("Repartiste más de lo disponible: bajá alguna categoría.");
  } else {
    $("reparto-libre").textContent = "…";
  }
  $("reparto-ayuda").textContent = avisos.join(" ");
}

// 45000 → "45.000" ; 6.5 → "6,50" (como lo escribirías vos)
function formatearNumero(n) {
  return n.toLocaleString("es-AR", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
}

function actualizarTotal() {
  let total = 0;
  let hayError = false;
  document.querySelectorAll("#campos-presupuesto input").forEach((inp) => {
    const v = leerPresupuesto(inp.value);
    inp.classList.toggle("invalido", v === null);
    if (v === null) hayError = true;
    else if (v) total += v;
  });
  $("presupuesto-total").textContent = hayError ? "revisá los montos en rojo" : formatearMonto(total, "ARS");
  actualizarReparto(hayError ? null : total);
}

$("campos-presupuesto").addEventListener("input", actualizarTotal);
$("ciclo-nombre").addEventListener("input", () => { nombreTocado = true; });
$("ciclo-fecha").addEventListener("change", () => {
  if (!nombreTocado) $("ciclo-nombre").value = nombreSugerido($("ciclo-fecha").value);
  actualizarTotal();
});
$("ciclo-cotizacion").addEventListener("input", actualizarTotal);
$("ciclo-saldo").addEventListener("input", actualizarTotal);

$("form-ciclo").addEventListener("submit", async (e) => {
  e.preventDefault();
  const esNuevo = cicloEnForm === NUEVO;
  const nombre = esNuevo ? $("ciclo-nombre").value.trim() : cicloEnForm;
  const fecha = $("ciclo-fecha").value;
  const cotizacion = leerMonto($("ciclo-cotizacion").value);

  // Controles antes de mandar nada
  if (esNuevo) {
    if (!fecha) return mensajeCiclo("Falta el día que cobraste.", "error");
    if (!nombre) return mensajeCiclo("Falta el nombre del ciclo.", "error");
    if (ciclos[0] && fecha <= ciclos[0].fecha_inicio)
      return mensajeCiclo(`El cobro tiene que ser después del último (${fechaCorta(ciclos[0].fecha_inicio)}).`, "error");
    if (ciclos.some((x) => x.nombre.toLowerCase() === nombre.toLowerCase()))
      return mensajeCiclo(`Ya existe un ciclo llamado "${nombre}". Tocalo en el historial para corregirlo.`, "error");
  }
  if (cotizacion === null) return mensajeCiclo("Falta la cotización o no se entiende.", "error");
  const textoSueldo = esNuevo ? $("ciclo-sueldo").value.trim() : "";
  const sueldo = textoSueldo ? leerMonto(textoSueldo) : null;
  if (textoSueldo && sueldo === null) return mensajeCiclo("No entiendo el monto del sueldo.", "error");
  const saldoLeido = leerSaldo($("ciclo-saldo").value);
  if (saldoLeido === null) return mensajeCiclo("No entiendo con cuánto arrancás. Escribilo como 150.000 o −200.000.", "error");
  const saldo_inicial = saldoLeido === undefined ? null : saldoLeido;

  const filas = [];
  const vacias = [];
  for (const inp of document.querySelectorAll("#campos-presupuesto input")) {
    const v = leerPresupuesto(inp.value);
    if (v === null) return mensajeCiclo(`No entiendo el presupuesto de ${inp.dataset.categoria}.`, "error");
    if (v === undefined) vacias.push(inp.dataset.categoria);
    else filas.push({ ciclo: nombre, categoria: inp.dataset.categoria, monto: v });
  }

  $("boton-guardar-ciclo").disabled = true;
  try {
    // 1. El ciclo
    const r1 = esNuevo
      ? await db.from("ciclos").insert({ nombre, fecha_inicio: fecha, cotizacion, saldo_inicial })
      : await db.from("ciclos").update({ cotizacion, saldo_inicial }).eq("nombre", nombre);
    if (r1.error) return mensajeCiclo("No se guardó el ciclo: " + r1.error.message, "error");

    // 2. El presupuesto: los montos cargados se guardan, los vacíos se borran
    if (filas.length) {
      const r2 = await db.from("presupuestos").upsert(filas, { onConflict: "ciclo,categoria" });
      if (r2.error) return mensajeCiclo("El ciclo se guardó, pero el presupuesto no: " + r2.error.message, "error");
    }
    if (!esNuevo && vacias.length) {
      const r3 = await db.from("presupuestos").delete().eq("ciclo", nombre).in("categoria", vacias);
      if (r3.error) return mensajeCiclo("No pude borrar los presupuestos vacíos: " + r3.error.message, "error");
    }

    // 3. Versión 8: el sueldo, como ingreso del día que cobraste
    let extra = "";
    if (esNuevo && sueldo) {
      if (sueldoYaCargado(fecha)) {
        extra = " El sueldo ya estaba cargado, así que no lo dupliqué.";
      } else {
        const r4 = await db.from("movimientos").insert({
          tipo: "Ingreso", monto: sueldo, divisa: divisaSueldo(), detalle: detalleSueldo(fecha),
          categoria: ultimoSueldo ? ultimoSueldo.categoria : "Ingreso", fijo_variable: "Variable",
          modalidad: null, metodo_pago: null, fecha_inicio: fecha, fecha_fin: fecha, esencial: true,
        });
        extra = r4.error
          ? ` Ojo: el sueldo no se cargó (${r4.error.message}). Cargalo a mano con el +.`
          : ` Cargué tu sueldo (${formatearMonto(sueldo, divisaSueldo())}).`;
      }
      if (!extra.startsWith(" Ojo")) extra += " Tus fijos ya están en Fijos para marcarlos.";
    }

    cicloEnForm = null;  // listo: se cierra el formulario
    await abrirCiclo();
    mensajeCiclo(esNuevo ? `Listo: ${nombre} empezó el ${fechaCorta(fecha)}.${extra}` : `Listo: ${nombre} actualizado.`, "ok");
  } finally {
    $("boton-guardar-ciclo").disabled = false;
  }
});
