// =====================================================================
// Versión 6, paso 2: piezas que comparten Inicio, Dashboard y Cuotas
//   dibujarDona     → dona en SVG cuyas porciones se pueden tocar
//   fechaEnCiclo    → qué día se debita un fijo dentro de un ciclo
//   textoCuota      → "Cuota 3 de 6"
//   pesosCorto      → "$ 120 mil", para las columnas
// =====================================================================

// Colores de las categorías, siempre en este orden (validados para daltonismo).
// La 8.ª en adelante se juntan en "Otras", en gris.
const MAX_PORCIONES = 7;

// Una dona hecha con círculos SVG: cada porción es un trazo del círculo.
// El círculo mide 100 de largo, así cada porción ocupa su porcentaje.
// partes: [{ clave, nombre, valor, color }]. centro: texto del medio.
function dibujarDona(cont, partes, centro, alTocar) {
  const total = partes.reduce((t, p) => t + p.valor, 0);
  if (total <= 0) {
    cont.innerHTML = '<svg viewBox="0 0 42 42" aria-hidden="true"><circle cx="21" cy="21" r="15.915" fill="none" class="pista-dona" stroke-width="7"/></svg>';
    return;
  }
  const hueco = partes.length > 1 ? 0.6 : 0; // separación entre porciones
  let acumulado = 0;
  const arcos = partes.map((p) => {
    const largo = (p.valor / total) * 100;
    const visible = Math.max(largo - hueco, 0.01);
    const desplazar = 25 - acumulado; // arranca arriba (a las 12)
    acumulado += largo;
    return `<circle cx="21" cy="21" r="15.915" fill="none" stroke="${p.color}" stroke-width="7"
      stroke-dasharray="${visible} ${100 - visible}" stroke-dashoffset="${desplazar}"
      ${alTocar ? `data-clave="${escapar(p.clave)}" class="porcion"` : ""}>
      <title>${escapar(p.nombre)}: ${formatearPesos(p.valor)} (${Math.round((p.valor / total) * 100)} %)</title></circle>`;
  }).join("");
  cont.innerHTML = `<svg viewBox="0 0 42 42" role="img" aria-label="${escapar(partes.map((p) => `${p.nombre} ${Math.round((p.valor / total) * 100)} %`).join(", "))}">
    <circle cx="21" cy="21" r="15.915" fill="none" class="pista-dona" stroke-width="7"/>
    ${arcos}
  </svg><span class="centro-dona">${centro || ""}</span>`;
  if (alTocar) {
    cont.onclick = (e) => {
      const c = e.target.closest("[data-clave]");
      if (c) alTocar(c.dataset.clave);
    };
  }
}

// Agrupa por categoría y deja las 7 más grandes; el resto va junto en "Otras".
// filas: [{ categoria, valor }] → partes para la dona (con color) + qué categorías hay en "Otras"
function partesPorCategoria(filas) {
  const orden = filas.filter((f) => f.valor > 0).sort((a, b) => b.valor - a.valor);
  const partes = orden.slice(0, MAX_PORCIONES).map((f, i) => ({
    clave: f.categoria, nombre: conEmoji(f.categoria), valor: f.valor, color: `var(--cat-${i + 1})`, categorias: [f.categoria],
  }));
  const resto = orden.slice(MAX_PORCIONES);
  if (resto.length) {
    partes.push({
      clave: "__otras", nombre: "Otras", valor: resto.reduce((t, f) => t + f.valor, 0),
      color: "var(--cat-otras)", categorias: resto.map((f) => f.categoria),
    });
  }
  return partes;
}

// Sin categoría cargada → "Sin categoría"
function nombreCategoria(c) {
  return c && String(c).trim() ? c : "Sin categoría";
}

// El día que se debita un fijo dentro de un ciclo: el mismo día del mes que la primera vez.
// Si empezó dentro del ciclo, es esa fecha.
function fechaEnCiclo(fechaInicio, cicloInicio) {
  if (fechaInicio >= cicloInicio) return fechaInicio;
  const dia = fechaInicio.slice(8, 10);
  const candidata = sumarMeses(cicloInicio.slice(0, 8) + dia, 0);
  return candidata < cicloInicio ? sumarMeses(cicloInicio.slice(0, 8) + dia, 1) : candidata;
}

// "Cuota 3 de 6": qué número de cuota se paga en una fecha
function textoCuota(fechaInicio, fechaFin, fecha) {
  if (!fechaFin) return "";
  const total = mesesEntre(fechaInicio, fechaFin) + 1;
  const n = Math.min(Math.max(mesesEntre(fechaInicio, fecha) + 1, 1), total);
  return `Cuota ${n} de ${total}`;
}

// "$ 1,2 M", "$ 120 mil", "$ 950"
function pesosCorto(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return `$ ${(n / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 1 })} M`;
  if (a >= 1e3) return `$ ${Math.round(n / 1e3).toLocaleString("es-AR")} mil`;
  return formatearPesos(n);
}

// Un renglón de leyenda: color, nombre, % y monto
function filaLeyenda(p, total, elegida) {
  const pct = total > 0 ? Math.round((p.valor / total) * 100) : 0;
  return `
    <li ${p.clave ? `data-clave="${escapar(p.clave)}" role="button" tabindex="0"` : ""} class="${elegida ? "elegida" : ""}">
      <span class="punto" style="background:${p.color}"></span>
      <span class="crece">${escapar(p.nombre)}</span>
      <span class="pct">${pct} %</span>
      <span class="importe">${formatearPesos(p.valor)}</span>
    </li>`;
}
