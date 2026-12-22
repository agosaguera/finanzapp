// =====================================================================
// Pantalla de inicio (paso 6, rearmada en la versión 6)
// Muestra lo que ya calculan las vistas del paso 3: no hace cuentas.
//   resumen_ciclo         → Disponible y las tarjetas de arriba
//   gastos_por_categoria  → la alerta de Desconocidos y las categorías sin límite
//   categorias_ciclo      → tus categorías con presupuesto ("Gastaste $X de $Y")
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
  cerrarDeDonde();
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
  // Versión 11: el ciclo en curso dice cuánto falta para cobrar ("Diciembre · cobrás en 24 días")
  const enCurso = resumenes.find((r) => r.en_curso);
  const op = enCurso && [...$("inicio-ciclo").options].find((o) => o.value === enCurso.ciclo);
  if (op && enCurso.dias_restantes !== null && enCurso.dias_restantes !== undefined) {
    const d = Number(enCurso.dias_restantes);
    op.textContent = `${mesDelCiclo(enCurso.ciclo)} · ${d <= 0 ? "cobrás hoy" : `cobrás en ${d} día${d === 1 ? "" : "s"}`}`;
  }
  $("inicio-ciclo").value = cicloInicio;

  mostrarCiclo();
}

$("inicio-ciclo").addEventListener("change", () => {
  cicloInicio = $("inicio-ciclo").value;
  cerrarDeDonde();
  mostrarCiclo();
});

// Versión 11: tocando Podés gastar ves de dónde sale (antes era un desplegable aparte)
let deDondeHay = false;
function cerrarDeDonde() {
  $("bloque-de-donde").hidden = true;
  $("boton-podes").setAttribute("aria-expanded", "false");
}
$("boton-podes").addEventListener("click", () => {
  if (!deDondeHay) return;
  const abrir = $("bloque-de-donde").hidden;
  $("bloque-de-donde").hidden = !abrir;
  $("boton-podes").setAttribute("aria-expanded", String(abrir));
  if (abrir) $("bloque-de-donde").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("boton-cerrar-de-donde").addEventListener("click", cerrarDeDonde);

async function mostrarCiclo() {
  const x = resumenes.find((r) => r.ciclo === cicloInicio);
  if (!x) return;

  $("inicio-fechas").textContent = x.fecha_fin
    ? `Del ${fechaCorta(x.fecha_inicio)} al ${fechaCorta(x.fecha_fin)}`
    : x.proximo_cobro ? `hasta que cobres, cerca del ${fechaCorta(x.proximo_cobro)}`
    : `Desde el ${fechaCorta(x.fecha_inicio)}, hasta que cobres de nuevo`;

  ponerNumero("n-me-queda", x.me_queda);
  mostrarPorDia(x);
  mostrarAhorro(x);
  mostrarPagadoYPendiente(x);
  if (Number(x.ingresos) === 0) mensajeInicio("Todavía no hay ingresos cargados en este ciclo.");
  else mensajeInicio("");

  reservaElegida = null;
  $("bloque-reserva").hidden = true;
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
    ul.innerHTML = conPres.length ? conPres.map(filaReserva).join("")
      : '<li class="vacio">Ninguna categoría tiene presupuesto en este ciclo. Lo armás en Presupuesto → Categorías.</li>';
    sinLimite = sinPres;
    sinLimiteTodas = false;
    dibujarSinLimite();
  }
  mostrarAlertaDesconocidos(gas);
}

// Versión 11: las categorías sin presupuesto van en una línea ("Sin límite este mes")
let sinLimite = [];
let sinLimiteTodas = false;
const SIN_LIMITE_VISIBLES = 4;
function dibujarSinLimite() {
  const caja = $("inicio-sin-limite");
  caja.hidden = !sinLimite.length;
  const ver = sinLimiteTodas ? sinLimite : sinLimite.slice(0, SIN_LIMITE_VISIBLES);
  const resto = sinLimite.length - ver.length;
  $("sin-limite-lista").innerHTML = ver.map((c) =>
    `<button type="button" class="enlace-cat${c.categoria === reservaElegida ? " elegida" : ""}" data-categoria="${escapar(c.categoria)}">${escapar(conEmoji(c.categoria))} ${formatearPesos(Number(c.gastado))}</button>`).join("") +
    (resto > 0 ? `<button type="button" class="enlace-cat mas" data-mas="1">y ${resto} más</button>` : "");
}
$("sin-limite-lista").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.mas) { sinLimiteTodas = true; return dibujarSinLimite(); }
  elegirReservaNombre(b.dataset.categoria);
});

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

// ------------------------------------------------------------- reservas

let reservaElegida = null;

// Versión 11: "Gastaste $X de $Y" y "Te quedan $Z" (o "Te pasaste $Z" en rojo), con la barra llena = lo gastado
function filaReserva(c) {
  const gastado = Number(c.gastado);
  const pres = Number(c.presupuesto);
  const paso = gastado > pres + 0.5;
  const parte = pres > 0 ? gastado / pres : gastado > 0 ? 1 : 0;
  const color = paso ? "paso" : parte >= 0.8 ? "cerca" : "va-bien";
  const queda = paso ? `Te pasaste ${formatearPesos(gastado - pres)}` : `Te quedan ${formatearPesos(pres - gastado)}`;
  return `
    <li class="cat${c.categoria === reservaElegida ? " elegida" : ""}" data-categoria="${escapar(c.categoria)}" role="button" tabindex="0">
      <div class="fila">
        <span class="nombre-cat">${escapar(conEmoji(c.categoria))}</span>
        <span class="queda ${paso ? "paso" : ""}">${queda}</span>
      </div>
      <div class="barra-cat"><div class="${color}" style="width:${Math.round(Math.min(Math.max(parte, 0), 1) * 100)}%"></div></div>
      <small>Gastaste ${formatearPesos(gastado)} de ${formatearPesos(pres)}</small>
    </li>`;
}

function elegirReservaNombre(nombre) {
  reservaElegida = nombre;
  document.querySelectorAll("#inicio-reservas li[data-categoria], #sin-limite-lista [data-categoria]")
    .forEach((x) => x.classList.toggle("elegida", x.dataset.categoria === nombre));
  mostrarGastosReserva();
  $("bloque-reserva").scrollIntoView({ behavior: "smooth", block: "start" });
}

function elegirReserva(li) {
  elegirReservaNombre(li.dataset.categoria);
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
  document.querySelectorAll("#inicio-reservas .elegida, #sin-limite-lista .elegida").forEach((x) => x.classList.remove("elegida"));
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

// Versión 8: En la cuenta, los fijos que faltan pagar y de dónde sale el Disponible.
// Solo en los ciclos donde los fijos se marcan (los viejos quedan como antes).
async function mostrarPagadoYPendiente(x) {
  const marca = !!x.fijos_a_marcar;
  $("dato-en-la-cuenta").hidden = !marca;
  deDondeHay = marca;
  $("boton-podes").classList.toggle("sin-detalle", !marca);
  $("comprometido-bajada").textContent = "Ver";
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
  // Versión 11: "4 por pagar · Ver" debajo de Comprometido
  if (!data.length) { $("comprometido-bajada").textContent = x.en_curso ? "Nada por pagar" : ""; return; }
  $("comprometido-bajada").textContent = `${data.length} por pagar · Ver`;
}

// ------------------------------------------------------------- versión 9: ahorro y saldo

// "Ahorraste $X": el ahorro no cuenta como gasto, pero sí salió de la cuenta
function mostrarAhorro(x) {
  const p = $("inicio-ahorro");
  const ahorro = Number(x.ahorro || 0);
  p.hidden = ahorro <= 0;
  if (ahorro > 0) p.textContent = `${emojis.Ahorro ? emojis.Ahorro + " " : ""}Ahorraste ${formatearPesos(ahorro)} este ciclo`;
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
