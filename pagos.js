// =====================================================================
// Versión 8: Fijos (antes "Fijos del mes"; en la versión 11 suma lo de Tarjeta)
// Los fijos ya no se descuentan solos: cada ciclo aparecen pendientes y
// los marcás cuando los pagás. Lee la vista fijos_del_ciclo y guarda en
// pagos_fijos (sql/9-fijos-a-marcar.sql).
//   - Débito: se marcan de a uno (el círculo).
//   - Tarjetas: un bloque por resumen (BBVA, Mercado Crédito) que se paga
//     de un toque, con sus líneas a la vista.
//   - Atrasados: fijos de ciclos anteriores sin pagar. Siguen acá hasta
//     que los pagues o los descartes.
//   - Monto distinto: vale desde ese ciclo en adelante (cambios_monto).
// =====================================================================

let pagosCiclo = null;   // el ciclo en curso (de ciclos_con_fin)
let pagosFijos = [];     // filas de fijos_del_ciclo: las del ciclo en curso y los atrasados
let pagoEditando = null; // "movimiento_id|ciclo" de la fila con el monto abierto
let anticipados = [];    // versión 10: compromisos_anticipados (lo que pagás antes de cobrar)

function mensajePagos(texto, tipo) {
  const p = $("pagos-mensaje");
  p.textContent = texto;
  p.className = "mensaje " + (tipo || "");
  p.hidden = !texto;
}

function clavePago(f) {
  return f.movimiento_id + "|" + f.ciclo;
}

async function abrirPagos() {
  mensajePagos("");
  pagoEditando = null;
  const c = await db.from("ciclos_con_fin").select("*").eq("en_curso", true).limit(1);
  if (c.error) {
    $("pagos-contenido").innerHTML = "";
    return mensajePagos("No pude leer el ciclo. ¿Corriste sql/9-fijos-a-marcar.sql en Supabase?", "error");
  }
  pagosCiclo = c.data[0] || null;
  if (!pagosCiclo) {
    $("pagos-contenido").innerHTML = "";
    return mensajePagos("Todavía no hay ciclos. Empezá uno en Presupuesto.", "error");
  }
  await leerPagos();
}

async function leerPagos() {
  const [r, a] = await Promise.all([
    db.from("fijos_del_ciclo").select("*")
      .or(`ciclo.eq."${pagosCiclo.nombre}",estado.eq.Pendiente`)
      .lte("ciclo_inicio", pagosCiclo.fecha_inicio)
      .order("detalle"),
    db.from("compromisos_anticipados").select("*").order("detalle"),
  ]);
  anticipados = a.error ? [] : a.data;
  if (r.error) {
    $("pagos-contenido").innerHTML = "";
    return mensajePagos("No pude leer tus fijos. ¿Corriste sql/9-fijos-a-marcar.sql en Supabase?", "error");
  }
  pagosFijos = r.data;
  dibujarPagos();
}

// "Cuota 3 de 6 · vence el 10" o "Débito · vence el 10"
function textoVence(f) {
  const fecha = fechaEnCiclo(f.fecha_inicio, f.ciclo_inicio);
  const partes = [];
  if (f.modalidad === "Cuota") partes.push(textoCuota(f.fecha_inicio, f.fecha_fin, fecha));
  if (f.divisa === "USD") partes.push(formatearMonto(Number(f.monto), "USD"));
  partes.push("vence el " + Number(fecha.slice(8, 10)));
  return partes.join(" · ");
}

function montoDe(f) {
  return f.estado === "Pagado" ? Number(f.monto_pagado_ars) : Number(f.monto_ars);
}

function filaPago(f, atrasado, etiqueta) {
  const pagado = f.estado === "Pagado";
  // Versión 10: ya lo pagaste antes de cobrar (en el ciclo anterior): solo se muestra
  if (f.anticipado) return `
    <li class="pago pagado">
      <span class="circulo" aria-hidden="true">✓</span>
      <div class="crece">
        <strong>${escapar(f.detalle)}</strong>
        <small>Pagado el ${fechaCorta(f.fecha_pago)}</small>
      </div>
      <span class="importe">${formatearPesos(montoDe(f))}</span>
    </li>`;
  const clave = clavePago(f);
  const sub = pagado ? `Pagado el ${fechaCorta(f.fecha_pago)}` +
      (Number(f.monto_pagado) !== Number(f.monto) ? ` · ${formatearMonto(Number(f.monto_pagado), f.divisa)}` : "")
    : atrasado ? `De ${etiquetaCiclo(f.ciclo, f.ciclo_inicio).replace(/^Ciclo\s+/i, "")} · ${escapar(f.metodo_pago)}`
    : (etiqueta ? etiqueta + " · " : "") + textoVence(f);
  const abierto = pagoEditando === clave;
  let html = `
    <li class="pago ${pagado ? "pagado" : ""} ${atrasado ? "atrasado" : ""}" data-clave="${escapar(clave)}">
      ${atrasado ? "" : `<button type="button" class="circulo" data-accion="alternar"
        aria-label="${pagado ? "Desmarcar" : "Marcar como pagado"}: ${escapar(f.detalle)}" aria-pressed="${pagado}">${pagado ? "✓" : ""}</button>`}
      <div class="crece">
        <strong>${escapar(f.detalle)}</strong>
        <small>${sub}</small>
      </div>
      <button type="button" class="monto-boton importe" data-accion="editar" aria-expanded="${abierto}"
        aria-label="Cambiar el monto de ${escapar(f.detalle)}">${formatearPesos(montoDe(f))}</button>
    </li>`;
  if (atrasado) html += `
    <li class="acciones-atrasado" data-clave="${escapar(clave)}">
      <button type="button" class="boton-chico" data-accion="pagar">Pagar</button>
      <button type="button" class="boton-chico boton-gris" data-accion="descartar">Descartar</button>
    </li>`;
  if (abierto) {
    const actual = Number(pagado ? f.monto_pagado : f.monto);
    html += `
    <li class="editor-pago" data-clave="${escapar(clave)}">
      <label>Monto${f.divisa === "USD" ? " en dólares" : ""}
        <input type="text" inputmode="decimal" autocomplete="off" id="pago-monto" value="${escapar(formatearNumero(actual))}">
      </label>
      <p class="ayuda">Ahora es ${formatearMonto(Number(f.monto), f.divisa)}. Si lo cambiás, el monto nuevo vale desde este ciclo en adelante. Los anteriores no cambian.</p>
      <div class="botones-editor">
        <button type="button" class="boton-principal" data-accion="guardar">Guardar y marcar pagado</button>
        <button type="button" class="boton-chico" data-accion="cerrar">Cancelar</button>
      </div>
    </li>`;
  }
  return html;
}

// Versión 10: un cargo del próximo resumen que pagás antes de cobrar
function filaProximo(f) {
  const pagado = f.estado === "Pagado";
  return `
    <li class="pago ${pagado ? "pagado" : ""}" data-anticipado="${f.movimiento_id}">
      <button type="button" class="circulo" data-accion="alternar-anticipado"
        aria-label="${pagado ? "Desmarcar" : "Marcar como pagado"}: ${escapar(f.detalle)}" aria-pressed="${pagado}">${pagado ? "✓" : ""}</button>
      <div class="crece">
        <strong>${escapar(f.detalle)}</strong>
        <small>${pagado ? `Pagado el ${fechaCorta(f.fecha_pago)}` : `Resumen ${escapar(f.metodo_pago)} de ${escapar(nombreMes(f.mes))}`}${f.divisa === "USD" ? " · " + formatearMonto(Number(f.monto), "USD") : ""}</small>
      </div>
      <span class="importe">${formatearPesos(Number(pagado ? f.monto_pagado_ars : f.monto_ars))}</span>
    </li>`;
}

// Versión 11: "Por pagar" arriba y "Ya pagaste" plegado por grupo (Débito y cada resumen)
const gruposAbiertos = new Set(); // los grupos de "Ya pagaste" que dejaste abiertos

function nombreMes(iso) {
  return new Date(iso + "T12:00:00").toLocaleString("es-AR", { month: "long" });
}

function dibujarPagos() {
  const del = pagosFijos.filter((f) => f.ciclo === pagosCiclo.nombre && f.estado !== "Descartado");
  const atrasados = pagosFijos.filter((f) => f.ciclo !== pagosCiclo.nombre && f.estado === "Pendiente");

  // Cabecera: cuánto falta (atrasados incluidos) y la barra de lo pagado
  const falta = [...del, ...atrasados, ...anticipados].filter((f) => f.estado === "Pendiente").reduce((t, f) => t + Number(f.monto_ars), 0);
  const pagado = [...del, ...anticipados].filter((f) => f.estado === "Pagado").reduce((t, f) => t + Number(f.monto_pagado_ars), 0);
  ponerNumero("n-falta-pagar", falta);
  $("pagos-bajada").textContent = `Pagaste ${formatearPesos(pagado)} de ${formatearPesos(pagado + falta)}`;
  $("barra-pagado").style.width = (pagado + falta > 0 ? Math.round((pagado / (pagado + falta)) * 100) : 0) + "%";

  if (!pagosCiclo.fijos_a_marcar) {
    $("pagos-contenido").innerHTML = `<section class="tarjeta sobre-cabecera"><p class="ayuda">
      Este ciclo empezó antes del cambio: sus fijos se dan por pagados, como antes.
      Desde el próximo ciclo que empieces, tus fijos van a aparecer acá para marcarlos.</p></section>`;
    $("pagos-bajada").textContent = etiquetaCiclo(pagosCiclo.nombre, pagosCiclo.fecha_inicio);
    return;
  }

  const secciones = [];
  if (atrasados.length) secciones.push(`
    <section class="tarjeta seccion-atrasados">
      <h2>Atrasados</h2>
      <p class="ayuda ayuda-lista">De ciclos anteriores, sin pagar. Siguen acá hasta que los pagues o los descartes.</p>
      <ul class="lista pagos">${atrasados.map((f) => filaPago(f, true)).join("")}</ul>
    </section>`);

  const mesActual = nombreMes(pagosCiclo.fecha_inicio);
  const metodos = [...new Set([...del, ...anticipados].filter((f) => f.metodo_pago !== "Débito").map((f) => f.metodo_pago))].sort();
  const suma = (xs, campo) => xs.reduce((t, f) => t + Number(f[campo]), 0);

  // ---- Por pagar
  const partes = [];
  const debPend = del.filter((f) => f.metodo_pago === "Débito" && f.estado === "Pendiente");
  if (debPend.length) partes.push(`<ul class="lista pagos">${debPend.map((f) => filaPago(f, false, "Débito")).join("")}</ul>`);
  metodos.forEach((m) => {
    const pend = del.filter((f) => f.metodo_pago === m && f.estado === "Pendiente");
    if (pend.length) {
      const total = del.filter((f) => f.metodo_pago === m).length;
      partes.push(`
      <div class="grupo-pendiente" data-metodo="${escapar(m)}">
        <div class="cabeza-grupo">
          <div class="crece"><b>Resumen ${escapar(m)} de ${escapar(mesActual)}</b>
            <small>${pend.length === total ? `${total} línea${total === 1 ? "" : "s"}` : `Faltan ${pend.length} de ${total} líneas`}</small></div>
          <strong class="importe">${formatearPesos(suma(pend, "monto_ars"))}</strong>
        </div>
        <ul class="lista pagos">${pend.map((f) => filaPago(f, false)).join("")}</ul>
        <button type="button" class="boton-principal" data-accion="pagar-resumen">Pagué el resumen</button>
        <div class="atajos-resumen">
          <button type="button" class="enlace" data-accion="agregar">+ Agregar cuota o suscripción</button>
          <button type="button" class="enlace" data-accion="editar-lineas">Editar líneas</button>
        </div>
      </div>`);
    }
    const proxPend = anticipados.filter((f) => f.metodo_pago === m && f.estado === "Pendiente");
    if (proxPend.length) partes.push(`<ul class="lista pagos">${proxPend.map(filaProximo).join("")}</ul>`);
  });
  secciones.push(`
    <section class="tarjeta">
      <h2>Por pagar</h2>
      ${partes.length ? partes.join("") : '<p class="vacio">No te falta pagar nada este ciclo.</p>'}
    </section>`);

  // ---- Ya pagaste: un grupo plegado por Débito y por cada resumen
  const grupos = [];
  const grupo = (clave, titulo, sub, total, cuerpo, metodo) => `
      <details class="grupo-pagado" data-grupo="${escapar(clave)}"${metodo ? ` data-metodo="${escapar(metodo)}"` : ""}${gruposAbiertos.has(clave) ? " open" : ""}>
        <summary>
          <span class="circulo listo" aria-hidden="true">✓</span>
          <span class="crece"><b>${escapar(titulo)}</b><small>${sub}</small></span>
          <strong class="importe">${formatearPesos(total)}</strong>
        </summary>
        ${cuerpo}
      </details>`;
  const ultimaFecha = (xs) => xs.map((f) => f.fecha_pago).filter(Boolean).sort().pop();

  const debPag = del.filter((f) => f.metodo_pago === "Débito" && f.estado === "Pagado");
  if (debPag.length) {
    const nombres = debPag.map((f) => f.detalle);
    const sub = escapar(nombres.slice(0, 3).join(", ")) + (nombres.length > 3 ? ` y ${nombres.length - 3} más` : "");
    grupos.push(grupo("debito", "Débito", sub, suma(debPag, "monto_pagado_ars"),
      `<ul class="lista pagos">${debPag.map((f) => filaPago(f, false)).join("")}</ul>`));
  }
  metodos.forEach((m) => {
    const lineas = del.filter((f) => f.metodo_pago === m);
    const pag = lineas.filter((f) => f.estado === "Pagado");
    if (pag.length) {
      const todo = pag.length === lineas.length;
      const fecha = ultimaFecha(pag);
      const sub = todo ? `${lineas.length} línea${lineas.length === 1 ? "" : "s"}${fecha ? ` · pagado el ${fechaCorta(fecha)}` : ""}`
        : `${pag.length} de ${lineas.length} líneas pagadas`;
      grupos.push(grupo("res|" + m, `Resumen ${m} de ${mesActual}`, sub, suma(pag, "monto_pagado_ars"), `
        <ul class="lista pagos">${pag.map((f) => filaPago(f, false)).join("")}</ul>
        ${todo ? '<button type="button" class="boton-chico boton-ancho" data-accion="deshacer-resumen">Deshacer: el resumen no está pagado</button>' : ""}
        <div class="atajos-resumen">
          <button type="button" class="enlace" data-accion="agregar">+ Agregar cuota o suscripción</button>
          <button type="button" class="enlace" data-accion="editar-lineas">Editar líneas</button>
        </div>`, m));
    }
    const proxPag = anticipados.filter((f) => f.metodo_pago === m && f.estado === "Pagado");
    if (proxPag.length) {
      const fecha = ultimaFecha(proxPag);
      grupos.push(grupo("prox|" + m, `Resumen ${m} de ${nombreMes(proxPag[0].mes)}`,
        `${proxPag.length} línea${proxPag.length === 1 ? "" : "s"}${fecha ? ` · pagado el ${fechaCorta(fecha)}` : ""}`,
        suma(proxPag, "monto_pagado_ars"), `<ul class="lista pagos">${proxPag.map(filaProximo).join("")}</ul>`, m));
    }
  });
  if (grupos.length) secciones.push(`
    <section class="tarjeta">
      <h2>Ya pagaste</h2>
      <div class="grupos-pagados">${grupos.join("")}</div>
      <p class="ayuda ayuda-lista">Tocá un grupo para ver sus líneas o corregir un monto.</p>
    </section>`);

  $("pagos-contenido").innerHTML = secciones.join("");
  const primera = $("pagos-contenido").querySelector(".tarjeta");
  if (primera) primera.classList.add("sobre-cabecera");
  const inp = $("pago-monto");
  if (inp) { inp.focus(); inp.select(); }
}

// Recordar qué grupos de "Ya pagaste" quedaron abiertos (se redibuja al marcar)
$("pagos-contenido").addEventListener("toggle", (e) => {
  const d = e.target.closest && e.target.closest("details[data-grupo]");
  if (!d || d !== e.target) return;
  if (d.open) gruposAbiertos.add(d.dataset.grupo); else gruposAbiertos.delete(d.dataset.grupo);
}, true);

// ------------------------------------------------------------- guardar

async function guardarPago(f, monto) {
  return db.from("pagos_fijos").upsert({
    movimiento_id: f.movimiento_id, ciclo: f.ciclo, estado: "Pagado", monto, fecha_pago: hoy(),
  }, { onConflict: "movimiento_id,ciclo" });
}

async function pagarConMonto(f, texto) {
  const monto = leerMonto(texto);
  if (monto === null) return mensajePagos("No entiendo el monto.", "error");
  // Monto distinto: desde este ciclo en adelante (no cambia los anteriores)
  if (Math.abs(monto - Number(f.monto)) > 0.004) {
    const c = await db.from("cambios_monto").upsert(
      { movimiento_id: f.movimiento_id, desde: f.ciclo_inicio, monto }, { onConflict: "movimiento_id,desde" });
    if (c.error) return mensajePagos("No se guardó el monto nuevo: " + c.error.message, "error");
  }
  const r = await guardarPago(f, monto);
  if (r.error) return mensajePagos("No se guardó: " + r.error.message, "error");
  pagoEditando = null;
  mensajePagos(`Listo: ${f.detalle} pagado, ${formatearMonto(monto, f.divisa)}.`, "ok");
  await leerPagos();
}

$("pagos-contenido").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-accion]");
  if (!b) return;
  const accion = b.dataset.accion;
  const li = b.closest("[data-clave]");
  const f = li && pagosFijos.find((x) => clavePago(x) === li.dataset.clave);
  const seccion = b.closest("[data-metodo]");
  const metodo = seccion && seccion.dataset.metodo;
  mensajePagos("");

  if (accion === "alternar-anticipado") {
    const id = Number(b.closest("[data-anticipado]").dataset.anticipado);
    const a = anticipados.find((x) => x.movimiento_id === id);
    if (!a) return;
    b.disabled = true;
    const r = a.estado === "Pagado"
      ? await db.from("pagos_anticipados").delete().eq("movimiento_id", id).eq("mes", a.mes)
      : await db.from("pagos_anticipados").upsert({ movimiento_id: id, mes: a.mes, monto: Number(a.monto), fecha_pago: hoy() },
          { onConflict: "movimiento_id,mes" });
    if (r.error) { b.disabled = false; return mensajePagos("No se guardó: " + r.error.message, "error"); }
    return leerPagos();
  }
  if (accion === "editar") { pagoEditando = pagoEditando === clavePago(f) ? null : clavePago(f); return dibujarPagos(); }
  if (accion === "cerrar") { pagoEditando = null; return dibujarPagos(); }
  if (accion === "guardar") return pagarConMonto(f, $("pago-monto").value);
  if (accion === "agregar") return agregarFijoTarjeta(metodo);
  if (accion === "editar-lineas") return irATusFijos(metodo);

  b.disabled = true;
  let r;
  if (accion === "alternar") {
    r = f.estado === "Pagado"
      ? await db.from("pagos_fijos").delete().eq("movimiento_id", f.movimiento_id).eq("ciclo", f.ciclo)
      : await guardarPago(f, Number(f.monto));
  } else if (accion === "pagar") {
    r = await guardarPago(f, Number(f.monto));
  } else if (accion === "descartar") {
    r = await db.from("pagos_fijos").upsert({
      movimiento_id: f.movimiento_id, ciclo: f.ciclo, estado: "Descartado", monto: null, fecha_pago: hoy(),
    }, { onConflict: "movimiento_id,ciclo" });
  } else if (accion === "pagar-resumen") {
    const filas = pagosFijos
      .filter((x) => x.ciclo === pagosCiclo.nombre && x.metodo_pago === metodo && x.estado === "Pendiente")
      .map((x) => ({ movimiento_id: x.movimiento_id, ciclo: x.ciclo, estado: "Pagado", monto: Number(x.monto), fecha_pago: hoy() }));
    r = filas.length ? await db.from("pagos_fijos").upsert(filas, { onConflict: "movimiento_id,ciclo" }) : {};
  } else if (accion === "deshacer-resumen") {
    const ids = pagosFijos
      .filter((x) => x.ciclo === pagosCiclo.nombre && x.metodo_pago === metodo && x.estado === "Pagado")
      .map((x) => x.movimiento_id);
    r = await db.from("pagos_fijos").delete().eq("ciclo", pagosCiclo.nombre).in("movimiento_id", ids);
  }
  if (r && r.error) {
    b.disabled = false;
    return mensajePagos("No se guardó: " + r.error.message, "error");
  }
  await leerPagos();
});

// Enter en el monto = Guardar
$("pagos-contenido").addEventListener("keydown", (e) => {
  if (e.target.id !== "pago-monto" || e.key !== "Enter") return;
  e.preventDefault();
  const f = pagosFijos.find((x) => clavePago(x) === pagoEditando);
  if (f) pagarConMonto(f, e.target.value);
});

// "+ Agregar cuota o suscripción": abre Cargar con Fijo y la tarjeta ya elegidos
function agregarFijoTarjeta(metodo) {
  mostrar("carga");
  salirDeEdicion();
  marcarRadio("tipo", "Gasto");
  marcarRadio("fijo-variable", "Fijo");
  actualizarBloqueFijo();
  ponerMetodo(metodo);
  mensaje(`Cargá la cuota o suscripción nueva de ${metodo}. Elegí si es en cuotas o se repite.`, "ok");
  $("monto").focus();
}

// "Editar líneas": Presupuesto → Tus fijos, filtrado por esa tarjeta
async function irATusFijos(metodo) {
  mostrar("ciclo");
  const radio = document.querySelector(`input[name="metodo-fijos"][value="${metodo}"]`);
  if (radio) { radio.checked = true; metodoFijos = metodo; }
  const det = document.querySelector('#pantalla-ciclo details[data-recordar="tus-fijos"]');
  if (det) {
    det.open = true;
    det.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (typeof dibujarFijos === "function") dibujarFijos();
}
