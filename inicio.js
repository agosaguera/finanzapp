// =====================================================================
// Pantalla de inicio (paso 6, rearmada en la versión 6)
// Muestra lo que ya calculan las vistas del paso 3: no hace cuentas.
//   resumen_ciclo         → Disponible y las tarjetas de arriba
//   gastos_por_categoria  → la dona de fijos y variables, y la alerta de Desconocidos
//   categorias_ciclo      → las reservas por categoría (antes estaban en Semanal)
// =====================================================================

// Alerta de Desconocidos: qué parte de tus gastos variables no sabés en qué fue.
// Amarillo desde el 5 %, rojo desde el 10 %. Para cambiar los límites, tocá estos números.
const DESCONOCIDOS_AMARILLO = 0.05;
const DESCONOCIDOS_ROJO = 0.10;

let resumenes = [];       // resumen_ciclo, del más nuevo al más viejo
let cicloInicio = null;   // el ciclo elegido; al entrar, el que está en curso

function mensajeInicio(texto) {
  $("inicio-mensaje").textContent = texto;
  $("inicio-mensaje").hidden = !texto;
}

// Pone un número en una tarjeta. Sin dato → "Sin presupuesto" en gris.
function ponerNumero(id, valor, textoSinDato) {
  const el = $(id);
  if (valor === null || valor === undefined) {
    el.textContent = textoSinDato;
    el.className = "sin-datos";
    return;
  }
  el.textContent = formatearPesos(Number(valor));
  el.className = Number(valor) < -0.5 ? "negativo" : "";
}

async function abrirInicio() {
  mensajeInicio("");
  $("bloque-gastado").hidden = true;
  $("boton-gastado").setAttribute("aria-expanded", "false");
  const r = await db.from("resumen_ciclo").select("*").order("fecha_inicio", { ascending: false });
  if (r.error) return mensajeInicio("No pude leer los ciclos. ¿Corriste el paso 4 en Supabase?");
  resumenes = r.data;

  if (!resumenes.length) {
    $("inicio-ciclo").innerHTML = '<option value="">Sin ciclos</option>';
    return mensajeInicio("Todavía no hay ciclos. Cargá uno en la pantalla Presupuesto.");
  }
  if (!resumenes.some((x) => x.ciclo === cicloInicio)) {
    cicloInicio = (resumenes.find((x) => x.en_curso) || resumenes[0]).ciclo;
  }
  $("inicio-ciclo").innerHTML = opcionesCiclos(resumenes);
  $("inicio-ciclo").value = cicloInicio;

  mostrarCiclo();
}

$("inicio-ciclo").addEventListener("change", () => {
  cicloInicio = $("inicio-ciclo").value;
  mostrarCiclo();
});

async function mostrarCiclo() {
  const x = resumenes.find((r) => r.ciclo === cicloInicio);
  if (!x) return;

  $("inicio-fechas").textContent = x.fecha_fin
    ? `Del ${fechaCorta(x.fecha_inicio)} al ${fechaCorta(x.fecha_fin)}`
    : `Desde el ${fechaCorta(x.fecha_inicio)}, hasta que cobres de nuevo`;

  ponerNumero("n-ingresos", x.ingresos);
  ponerNumero("n-gastado", x.gastado);
  ponerNumero("n-si-o-si", x.presupuesto_si_o_si, "Sin presupuesto");
  ponerNumero("n-libre", x.libre_para_gastar, "Sin presupuesto");
  ponerNumero("n-me-queda", x.me_queda);
  mostrarPorDia(x);
  mostrarAhorro(x);
  mostrarPagadoYPendiente(x);
  if (Number(x.ingresos) === 0) mensajeInicio("Todavía no hay ingresos cargados en este ciclo.");
  else mensajeInicio("");

  reservaElegida = null;
  $("bloque-reserva").hidden = true;
  // Si el detalle de lo gastado estaba abierto, se actualiza con el ciclo nuevo
  if (!$("bloque-gastado").hidden) cargarGastado();
  const ul = $("inicio-reservas");
  const [cat, gas] = await Promise.all([
    db.from("categorias_ciclo").select("*").eq("ciclo", cicloInicio).order("categoria"),
    db.from("gastos_por_categoria").select("*").eq("ciclo", cicloInicio),
  ]);
  if (cicloInicio !== x.ciclo) return; // cambiaste de ciclo mientras cargaba
  if (cat.error) {
    ul.innerHTML = '<li class="vacio">No pude leer las categorías.</li>';
  } else {
    // Primero las que tienen presupuesto en este ciclo; después las que no (con gastos variables)
    const conPres = cat.data.filter((c) => c.presupuesto !== null && c.presupuesto !== undefined);
    const nombres = new Set(conPres.map((c) => c.categoria));
    const sinPres = (gas.error ? [] : gas.data)
      .filter((g) => !nombres.has(g.categoria) && Number(g.variables) > 0)
      .map((g) => ({ categoria: g.categoria, presupuesto: null, gastado: g.variables, porcentaje: null, estado: "Sin datos" }))
      .sort((a, b) => Number(b.gastado) - Number(a.gastado));
    const filas = [...conPres, ...sinPres];
    ul.innerHTML = filas.length ? filas.map(filaReserva).join("") : '<li class="vacio">Sin gastos en este ciclo.</li>';
  }
  mostrarAlertaDesconocidos(gas);
  mostrarDona(gas);
}

function mostrarAlertaDesconocidos(gas) {
  const p = $("alerta-desconocidos");
  p.hidden = true;
  if (gas.error) return;
  const variables = gas.data.reduce((t, g) => t + Number(g.variables), 0);
  const fila = gas.data.find((g) => g.categoria === "Desconocidos");
  const desconocido = fila ? Number(fila.variables) : 0;
  if (variables <= 0 || desconocido <= 0) return;
  const parte = desconocido / variables;
  if (parte < DESCONOCIDOS_AMARILLO) return;
  const rojo = parte >= DESCONOCIDOS_ROJO;
  p.className = "alerta " + (rojo ? "rojo" : "amarillo");
  p.textContent = `${conEmoji("Desconocidos")}: ${formatearPesos(desconocido)}, el ${Math.round(parte * 100)} % de tus gastos variables. ` +
    (rojo ? "¡Ey, tenés que anotar todo!" : "Ojo, intentá anotar en qué se va.");
  p.hidden = false;
}

// Versión 6: dona de fijos contra variables, con porcentaje y monto.
// Es un dibujo de CSS (conic-gradient), sin librerías, para que cargue al toque.
function mostrarDona(gas) {
  const dona = $("inicio-dona");
  const ley = $("inicio-dona-leyenda");
  const filas = gas.error ? [] : gas.data;
  const fijos = filas.reduce((t, g) => t + Number(g.fijos), 0);
  const variables = filas.reduce((t, g) => t + Number(g.variables), 0);
  const total = fijos + variables;
  if (total <= 0) {
    dona.style.background = "";
    dona.setAttribute("aria-label", "Sin gastos");
    ley.innerHTML = "<span>Sin gastos en este ciclo.</span>";
    return;
  }
  const pf = Math.round((fijos / total) * 100);
  const corte = (fijos / total) * 100;
  dona.style.background = `conic-gradient(var(--fijo) 0% ${corte}%, var(--variable) ${corte}% 100%)`;
  const textos = [`Fijos ${pf} % · ${formatearPesos(fijos)}`, `Variables ${100 - pf} % · ${formatearPesos(variables)}`];
  dona.setAttribute("aria-label", textos.join(", "));
  ley.innerHTML = `<span style="--c:var(--fijo)">${escapar(textos[0])}</span>` +
    `<span style="--c:var(--variable)">${escapar(textos[1])}</span>`;
}

// ------------------------------------------------------------- reservas

let reservaElegida = null;

// Una categoría: presupuestado, gastado, la barra y el % (verde < 60, naranja 60–100, rojo > 100)
function filaReserva(c) {
  const gastado = Number(c.gastado);
  const tienePres = c.presupuesto !== null && c.presupuesto !== undefined;
  const pct = tienePres && Number(c.presupuesto) > 0 ? Math.round((gastado / Number(c.presupuesto)) * 100) : null;
  const clase = c.estado === "Vengo bien" ? "verde" : c.estado === "Me pasé" ? "rojo" : "sin-datos";
  const colorPct = pct === null ? "" : pct > 100 ? "rojo" : pct >= 60 ? "naranja" : "verde";
  const barra = pct === null ? "" : `
      <div class="barra-uso"><div class="${clase}" style="width:${Math.min(Math.max(pct, 0), 100)}%"></div></div>`;
  return `
    <li class="${c.categoria === reservaElegida ? "elegida" : ""}" data-categoria="${escapar(c.categoria)}" role="button" tabindex="0">
      <div class="fila">
        <span class="nombre-cat">${escapar(conEmoji(c.categoria))}</span>
        ${tienePres && c.estado !== "Sin datos" ? `<span class="estado ${clase === "verde" ? "bien" : "paso"}">${escapar(c.estado)}</span>` : ""}
      </div>
      <div class="detalle">
        <span>Presupuestado: ${tienePres ? formatearPesos(Number(c.presupuesto)) : "sin presupuesto"}</span>
      </div>
      <div class="detalle">
        <span>Gastado: ${formatearPesos(gastado)}</span>
        ${pct === null ? "" : `<span class="pct-uso ${colorPct}">${pct} %</span>`}
      </div>${barra}
    </li>`;
}

function elegirReserva(li) {
  reservaElegida = li.dataset.categoria;
  document.querySelectorAll("#inicio-reservas li").forEach((x) => x.classList.toggle("elegida", x === li));
  mostrarGastosReserva();
  $("bloque-reserva").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("inicio-reservas").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-categoria]");
  if (li) elegirReserva(li);
});
$("inicio-reservas").addEventListener("keydown", (e) => {
  const li = e.target.closest("li[data-categoria]");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); elegirReserva(li); }
});
$("boton-cerrar-reserva").addEventListener("click", () => {
  reservaElegida = null;
  $("bloque-reserva").hidden = true;
  // Si el detalle de lo gastado estaba abierto, se actualiza con el ciclo nuevo
  if (!$("bloque-gastado").hidden) cargarGastado();
  document.querySelectorAll("#inicio-reservas li.elegida").forEach((x) => x.classList.remove("elegida"));
});

// Los gastos variables de la categoría elegida, en el ciclo elegido
async function mostrarGastosReserva() {
  const ciclo = cicloInicio, categoria = reservaElegida;
  $("titulo-reserva").textContent = `Gastos de ${conEmoji(categoria)}`;
  $("bloque-reserva").hidden = false;
  const ul = $("lista-reserva");
  const { data, error } = await db.from("movimientos_por_ciclo")
    .select("id, detalle, categoria, fecha_inicio, monto, divisa, monto_ars")
    .eq("ciclo", ciclo).eq("tipo", "Gasto").eq("fijo_variable", "Variable").eq("categoria", categoria)
    .order("fecha_inicio");
  if (ciclo !== cicloInicio || categoria !== reservaElegida) return;
  if (error) { ul.innerHTML = '<li class="vacio">No pude leer los gastos.</li>'; return; }
  ul.innerHTML = data.length ? data.map(filaGasto).join("") : '<li class="vacio">Sin gastos en este ciclo.</li>';
}

// Un gasto en una lista: detalle, categoría y fecha; en dólares muestra también los pesos
function filaGasto(m) {
  return `
    <li>
      <div class="crece">
        <strong>${escapar(m.detalle)}</strong>
        <small>${escapar(conEmoji(m.categoria))} · ${fechaCorta(m.fecha_inicio)}</small>
      </div>
      <span class="importe">${m.divisa === "USD"
        ? `${formatearMonto(Number(m.monto), "USD")}<br><small>${formatearPesos(Number(m.monto_ars))}</small>`
        : formatearPesos(Number(m.monto_ars))}</span>
    </li>`;
}

// ------------------------------------------------------------- lo gastado (versión 6, paso 2)
// Tocando el número de Gastado ves de dónde sale: los fijos del ciclo
// (con el día que se debitan) y los variables. Por defecto, agrupado por tipo.

let gastadoCiclo = [];

$("boton-gastado").addEventListener("click", () => {
  const abrir = $("bloque-gastado").hidden;
  $("boton-gastado").setAttribute("aria-expanded", String(abrir));
  if (!abrir) { $("bloque-gastado").hidden = true; return; }
  cargarGastado(true);
});
$("boton-cerrar-gastado").addEventListener("click", () => {
  $("bloque-gastado").hidden = true;
  $("boton-gastado").setAttribute("aria-expanded", "false");
});
document.querySelectorAll('input[name="orden-gastado"]').forEach((r) => r.addEventListener("change", dibujarGastado));

async function cargarGastado(bajar) {
  const ciclo = cicloInicio;
  $("bloque-gastado").hidden = false;
  $("lista-gastado").innerHTML = '<li class="vacio">Cargando…</li>';
  if (bajar) $("bloque-gastado").scrollIntoView({ behavior: "smooth", block: "start" });
  const { data, error } = await db.from("movimientos_por_ciclo")
    .select("id, detalle, categoria, fijo_variable, modalidad, fecha_inicio, fecha_fin, ciclo_inicio, monto, divisa, monto_ars")
    .eq("ciclo", ciclo).eq("tipo", "Gasto").eq("es_ahorro", false); // versión 9: el ahorro no es gasto
  if (ciclo !== cicloInicio) return;
  if (error) { $("lista-gastado").innerHTML = '<li class="vacio">No pude leer los gastos.</li>'; return; }
  gastadoCiclo = data.map((m) => {
    const fecha = m.fijo_variable === "Fijo" ? fechaEnCiclo(m.fecha_inicio, m.ciclo_inicio) : m.fecha_inicio;
    const tipo = m.fijo_variable !== "Fijo" ? "Variable" : m.modalidad === "Cuota" ? "Cuota" : "Fijo";
    return { ...m, categoria: nombreCategoria(m.categoria), fecha, tipoGasto: tipo };
  });
  dibujarGastado();
}

const GRUPOS_GASTADO = [
  { tipo: "Cuota", titulo: "Cuotas" },
  { tipo: "Fijo", titulo: "Recurrentes" },
  { tipo: "Variable", titulo: "Variables" },
];

function dibujarGastado() {
  const ul = $("lista-gastado");
  if (!gastadoCiclo.length) { ul.innerHTML = '<li class="vacio">Sin gastos en este ciclo.</li>'; return; }
  const orden = valorDe("orden-gastado");
  const porFecha = (a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
  if (orden === "tipo") {
    ul.innerHTML = GRUPOS_GASTADO.map((g) => {
      const items = gastadoCiclo.filter((m) => m.tipoGasto === g.tipo).sort(porFecha);
      if (!items.length) return "";
      const total = items.reduce((t, m) => t + Number(m.monto_ars), 0);
      return `<li class="dia"><span>${g.titulo}</span><small>${formatearPesos(total)}</small></li>` +
        items.map((m) => filaGastado(m, false)).join("");
    }).join("");
    return;
  }
  const items = [...gastadoCiclo].sort(orden === "fecha" ? porFecha : (a, b) => Number(b.monto_ars) - Number(a.monto_ars));
  ul.innerHTML = items.map((m) => filaGastado(m, true)).join("");
}

// Monto, fecha, tipo (fijo, variable o cuota), detalle y categoría
function filaGastado(m, conTipo) {
  const tipo = m.tipoGasto === "Cuota" ? textoCuota(m.fecha_inicio, m.fecha_fin, m.fecha)
    : m.tipoGasto === "Fijo" ? "Recurrente" : "Variable";
  const fecha = m.tipoGasto === "Variable" ? fechaCorta(m.fecha)
    : (m.fecha <= hoy() ? "se debitó el " : "se debita el ") + fechaCorta(m.fecha);
  const partes = [escapar(conEmoji(m.categoria)), fecha];
  if (conTipo || m.tipoGasto === "Cuota") partes.push(tipo);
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

// Versión 8: En la cuenta, los fijos que faltan pagar y de dónde sale el Disponible.
// Solo en los ciclos donde los fijos se marcan (los viejos quedan como antes).
async function mostrarPagadoYPendiente(x) {
  const marca = !!x.fijos_a_marcar;
  $("dato-en-la-cuenta").hidden = !marca;
  $("bloque-de-donde").hidden = !marca;
  $("aviso-pendientes").hidden = true;
  if (!marca) return;
  ponerNumero("n-en-la-cuenta", x.en_la_cuenta);
  ponerNumero("n-comprometido", x.comprometido);
  ponerNumero("dd-saldo", x.saldo_inicial);
  ponerNumero("dd-ingresos", x.ingresos);
  ponerNumero("dd-pagados", x.fijos_pagados);
  ponerNumero("dd-variables", x.gastos_variables);
  ponerNumero("dd-ahorro", x.ahorro_variable);
  // El ajuste es solo para el ciclo en curso
  $("bloque-ajustar").hidden = !x.en_curso;
  $("form-ajustar").hidden = true;
  $("ajustar-mensaje").hidden = true;
  ponerNumero("dd-cuenta", x.en_la_cuenta);
  ponerNumero("dd-pendientes", x.fijos_pendientes);
  ponerNumero("dd-disponible", x.me_queda);

  // Cuántos fijos faltan (atrasados incluidos, solo en el ciclo en curso)
  // Versión 10: más lo que pagás antes de cobrar
  let q = db.from("fijos_del_ciclo").select("ciclo, monto_ars").eq("estado", "Pendiente");
  q = x.en_curso ? q.lte("ciclo_inicio", x.fecha_inicio) : q.eq("ciclo", x.ciclo);
  const [r1, r2] = await Promise.all([
    q,
    x.en_curso ? db.from("compromisos_anticipados").select("ciclo, monto_ars").eq("estado", "Pendiente") : { data: [] },
  ]);
  if (r1.error || cicloInicio !== x.ciclo) return;
  const data = [...r1.data, ...(r2.error ? [] : r2.data.map((a) => ({ ...a, ciclo: x.ciclo })))];
  if (!data.length) return;
  const atrasados = data.filter((f) => f.ciclo !== x.ciclo).length;
  $("pendientes-titulo").textContent = `Te ${data.length === 1 ? "falta" : "faltan"} pagar ${data.length} fijo${data.length === 1 ? "" : "s"}`;
  $("pendientes-bajada").textContent = formatearPesos(data.reduce((t, f) => t + Number(f.monto_ars), 0)) +
    (atrasados ? ` · ${atrasados} atrasado${atrasados === 1 ? "" : "s"}` : "");
  $("aviso-pendientes").classList.toggle("con-atrasados", atrasados > 0);
  $("aviso-pendientes").hidden = !x.en_curso;
}

// ------------------------------------------------------------- versión 9: ahorro y saldo

// "Ahorraste $X": el ahorro no cuenta como gasto, pero sí salió de la cuenta
function mostrarAhorro(x) {
  const p = $("inicio-ahorro");
  const ahorro = Number(x.ahorro || 0);
  p.hidden = ahorro <= 0;
  if (ahorro > 0) p.textContent = `${conEmoji("Ahorro")}: ahorraste ${formatearPesos(ahorro)} este ciclo. No cuenta como gasto.`;
}

function mensajeAjustar(texto, tipo) {
  const p = $("ajustar-mensaje");
  p.textContent = texto;
  p.className = "mensaje " + (tipo || "");
  p.hidden = !texto;
}

$("boton-ajustar").addEventListener("click", () => {
  const f = $("form-ajustar");
  f.hidden = !f.hidden;
  mensajeAjustar("");
  if (!f.hidden) { $("ajustar-tengo").value = ""; $("ajustar-tengo").focus(); }
});

// Lo que tenés hoy = saldo inicial + (todo lo demás del ciclo).
// Entonces el saldo inicial correcto es lo que tenés menos todo lo demás.
$("form-ajustar").addEventListener("submit", async (e) => {
  e.preventDefault();
  const x = resumenes.find((r) => r.ciclo === cicloInicio);
  if (!x || !x.en_curso) return;
  const tengo = leerMonto($("ajustar-tengo").value);
  if (tengo === null) return mensajeAjustar("No entiendo el monto. Escribilo como 1.010.000.", "error");
  const resto = Number(x.en_la_cuenta) - Number(x.saldo_inicial || 0);
  const saldo = Math.round((tengo - resto) * 100) / 100;
  const boton = $("form-ajustar").querySelector("button[type=submit]");
  boton.disabled = true;
  const { error } = await db.from("ciclos").update({ saldo_inicial: saldo }).eq("nombre", x.ciclo);
  boton.disabled = false;
  if (error) return mensajeAjustar("No se guardó: " + error.message, "error");
  await abrirInicio();
  mensajeAjustar(`Listo: ahora el ciclo arranca con ${saldo < 0 ? "una deuda de " + formatearPesos(-saldo) : formatearPesos(saldo)} y Tengo da ${formatearPesos(tengo)}.`, "ok");
});

// ------------------------------------------------------------- versión 10: por día

// "$30.862 por día · faltan 24 días para cobrar" (solo el ciclo en curso)
function mostrarPorDia(x) {
  const b = $("inicio-por-dia");
  const dd = $("dd-por-dia");
  $("etiqueta-podes").textContent = x.en_curso ? "Podés gastar" : "Te quedó";
  if (!x.en_curso || x.por_dia === null || x.por_dia === undefined) { b.hidden = true; dd.hidden = true; return; }
  const dias = Number(x.dias_restantes);
  const porDia = Number(x.por_dia);
  b.textContent = porDia < 0
    ? `Te pasaste: ${formatearPesos(-Number(x.podes_gastar))} de más`
    : `${formatearPesos(porDia)} por día`;
  b.classList.toggle("negativo", porDia < 0);
  b.hidden = false;
  const cobro = x.proximo_cobro ? ` (cobrás cerca del ${fechaCorta(x.proximo_cobro)})` : "";
  dd.textContent = `÷ ${dias} día${dias === 1 ? "" : "s"} que faltan para cobrar${cobro} = ${formatearPesos(porDia)} por día. Cambia con cada gasto que cargás.`;
  dd.hidden = false;
}
