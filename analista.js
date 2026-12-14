// =====================================================================
// Analista (versión 6, paso 4), sin IA: reglas fijas sobre tus datos.
//   1. Cómo venís este ciclo: alertas del ciclo en curso
//   2. Tus hábitos: lo que se repite en los últimos 3 ciclos cerrados
//   3. Simulador de metas: cuánto ahorrar por mes, o si entra en cuotas.
//      No guarda nada; suma lo ahorrado con "Ahorro <meta>" en el detalle.
// Lee resumen_ciclo, movimientos_por_ciclo, categorias_ciclo y resumen_cuotas.
// Para cambiar un límite, tocá estas constantes.
// =====================================================================

const CATEGORIA_AHORRO = "Ahorro";
const ALERTA_CATEGORIA_PCT = 0.7;     // una categoría que ya usó el 70 %…
const ALERTA_CATEGORIA_TIEMPO = 0.5;  // …antes de la mitad del ciclo
const ALERTA_SUBA = 0.25;             // 25 % más que el ciclo anterior
const ALERTA_SUBA_MINIMO = 10000;     // y al menos $ 10.000 de diferencia
const CUOTAS_AMARILLO = 0.2;          // cuotas > 20 % de los ingresos
const CUOTAS_ROJO = 0.3;              // cuotas > 30 % de los ingresos
const DIAS_CICLO = 30;                // largo de un ciclo que todavía no cerró
const DIAS_SEMANA = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];

let datosAnalista = null; // { actual, resumenes, gastos, cats, cuotas, ahorros }

function mensajeAnalista(texto) {
  $("analista-mensaje").textContent = texto;
  $("analista-mensaje").hidden = !texto;
}

// Días entre dos fechas "AAAA-MM-DD" (sin contar el primero)
function diasEntre(desde, hasta) {
  return Math.round((new Date(hasta + "T12:00:00Z") - new Date(desde + "T12:00:00Z")) / 86400000);
}

async function abrirAnalista() {
  mensajeAnalista("");
  $("analista-alertas").innerHTML = '<li class="vacio">Analizando…</li>';
  $("analista-habitos").innerHTML = "";
  const r = await db.from("resumen_ciclo").select("*").order("fecha_inicio", { ascending: false });
  if (r.error) return mensajeAnalista("No pude leer los ciclos.");
  if (!r.data.length) return mensajeAnalista("Todavía no hay ciclos.");
  const actual = r.data.find((x) => x.en_curso) || r.data[0];
  const ultimos = r.data.slice(0, 4).map((x) => x.ciclo); // el actual y los 3 anteriores

  const [g, c, q, a] = await Promise.all([
    db.from("movimientos_por_ciclo")
      .select("ciclo, detalle, categoria, fijo_variable, fecha_inicio, dia_ciclo, monto_ars")
      .in("ciclo", ultimos).eq("tipo", "Gasto"),
    db.from("categorias_ciclo").select("*").eq("ciclo", actual.ciclo),
    db.from("resumen_cuotas").select("*"),
    db.from("movimientos_por_ciclo")
      .select("detalle, monto_ars, fecha_inicio")
      .eq("tipo", "Gasto").eq("categoria", CATEGORIA_AHORRO).eq("fijo_variable", "Variable"),
  ]);
  if (g.error) return mensajeAnalista("No pude leer tus gastos.");
  datosAnalista = {
    actual,
    resumenes: r.data,
    gastos: g.data.map((m) => ({ ...m, categoria: nombreCategoria(m.categoria) })),
    cats: c.error ? [] : c.data,
    cuotas: q.error ? null : q.data[0] || null,
    ahorros: a.error ? [] : a.data,
  };
  mostrarAlertas();
  mostrarHabitos();
  calcularMeta();
}

// Un renglón de alerta: color (rojo, amarillo, verde o info), título y explicación
function filaAlerta(nivel, titulo, texto) {
  const icono = { rojo: "⚠️", amarillo: "👀", verde: "✅", nota: "💡" }[nivel];
  return `
    <li class="alerta-fila ${nivel}">
      <span class="icono" aria-hidden="true">${icono}</span>
      <div class="crece"><strong>${titulo}</strong><small>${texto}</small></div>
    </li>`;
}

// ------------------------------------------------------------- 1. cómo venís

function mostrarAlertas() {
  const { actual, gastos, cats, cuotas, resumenes } = datosAnalista;
  const items = [];
  const ingresos = Number(actual.ingresos);
  const fijos = Number(actual.gastos_fijos);
  const variables = Number(actual.gastos_variables);
  const delCiclo = gastos.filter((m) => m.ciclo === actual.ciclo);

  // Cuánto del ciclo pasó
  const largo = actual.fecha_fin ? diasEntre(actual.fecha_inicio, actual.fecha_fin) + 1 : DIAS_CICLO;
  const dia = actual.en_curso ? Math.min(diasEntre(actual.fecha_inicio, hoy()) + 1, largo) : largo;
  const avance = dia / largo;

  // a) Ritmo: si seguís gastando variables igual, cómo terminás
  if (ingresos > 0 && dia >= 3 && actual.en_curso) {
    const proyectado = (variables / dia) * largo;
    const final = ingresos - fijos - proyectado;
    items.push(final >= 0
      ? filaAlerta(final > ingresos * 0.05 ? "verde" : "amarillo", `A este ritmo terminás con ${formatearPesos(final)} a favor`,
        `Llevás ${formatearPesos(variables)} en variables en ${dia} días. Si seguís igual, a fin de ciclo serían ${formatearPesos(proyectado)}.`)
      : filaAlerta("rojo", `A este ritmo te faltarían ${formatearPesos(-final)}`,
        `Llevás ${formatearPesos(variables)} en variables en ${dia} días. Si seguís igual, a fin de ciclo serían ${formatearPesos(proyectado)} y no alcanza con tus ingresos.`));
  } else if (ingresos <= 0) {
    items.push(filaAlerta("nota", "Todavía no hay ingresos en este ciclo", "Cargalos para que pueda calcular cómo venís."));
  }

  // b) Categorías con presupuesto: pasadas o gastadas muy rápido
  cats.filter((c) => c.presupuesto !== null && Number(c.presupuesto) > 0).forEach((c) => {
    const pct = Number(c.gastado) / Number(c.presupuesto);
    if (pct > 1) {
      items.push(filaAlerta("rojo", `${escapar(conEmoji(c.categoria))}: te pasaste`,
        `Gastaste ${formatearPesos(Number(c.gastado))} de ${formatearPesos(Number(c.presupuesto))} (${Math.round(pct * 100)} %).`));
    } else if (pct >= ALERTA_CATEGORIA_PCT && avance < ALERTA_CATEGORIA_TIEMPO) {
      items.push(filaAlerta("amarillo", `${escapar(conEmoji(c.categoria))} va por el ${Math.round(pct * 100)} %`,
        `Y todavía falta más de la mitad del ciclo (vas por el día ${dia}). Te quedan ${formatearPesos(Number(c.presupuesto) - Number(c.gastado))}.`));
    }
  });

  // c) Contra el ciclo anterior, al mismo día
  const anterior = resumenes.find((x) => x.fecha_inicio < actual.fecha_inicio);
  if (anterior) {
    const hasta = (lista) => porCategoria(lista.filter((m) => m.fijo_variable === "Variable" && Number(m.dia_ciclo) <= dia));
    const ahora = new Map(hasta(delCiclo).map((x) => [x.categoria, x.valor]));
    const antes = new Map(hasta(gastos.filter((m) => m.ciclo === anterior.ciclo)).map((x) => [x.categoria, x.valor]));
    [...ahora].forEach(([cat, valor]) => {
      const previo = antes.get(cat) || 0;
      if (previo > 0 && valor - previo >= ALERTA_SUBA_MINIMO && valor / previo - 1 >= ALERTA_SUBA) {
        items.push(filaAlerta("amarillo", `${escapar(conEmoji(cat))}: ${Math.round((valor / previo - 1) * 100)} % más que el ciclo anterior`,
          `Al día ${dia} llevás ${formatearPesos(valor)}; el ciclo anterior, a esta altura, ${formatearPesos(previo)}.`));
      }
    });
  }

  // d) Cuotas sobre los ingresos
  if (cuotas && ingresos > 0) {
    const pct = Number(cuotas.cuota_este_mes) / ingresos;
    const nivel = pct > CUOTAS_ROJO ? "rojo" : pct > CUOTAS_AMARILLO ? "amarillo" : "verde";
    items.push(filaAlerta(nivel, `Tus cuotas se llevan el ${Math.round(pct * 100)} % de tus ingresos`,
      `Este mes pagás ${formatearPesos(Number(cuotas.cuota_este_mes))} en cuotas. ` +
      (nivel === "verde" ? "Está en una zona tranquila." : nivel === "amarillo" ? "Ojo antes de sumar cuotas nuevas." : "Es mucho: mejor no sumar cuotas nuevas por ahora.")));
  }

  // e) Ahorro sobre los ingresos (fijo y variable, categoría Ahorro)
  if (ingresos > 0) {
    const ahorro = delCiclo.filter((m) => m.categoria === CATEGORIA_AHORRO).reduce((t, m) => t + Number(m.monto_ars), 0);
    const pct = ahorro / ingresos;
    items.push(filaAlerta(ahorro > 0 ? "verde" : "nota", `Ahorraste el ${Math.round(pct * 100)} % de tus ingresos`,
      ahorro > 0 ? `${formatearPesos(ahorro)} en ${escapar(conEmoji(CATEGORIA_AHORRO))} este ciclo.` : `Todavía no cargaste ahorros en ${escapar(conEmoji(CATEGORIA_AHORRO))} este ciclo.`));
  }

  $("analista-alertas").innerHTML = items.join("") || '<li class="vacio">Sin alertas: venís bien.</li>';
}

// ------------------------------------------------------------- 2. hábitos

function mostrarHabitos() {
  const { actual, gastos, resumenes } = datosAnalista;
  const cerrados = resumenes.filter((x) => x.fecha_inicio < actual.fecha_inicio).slice(0, 3);
  const ul = $("analista-habitos");
  if (cerrados.length < 2) {
    $("analista-habitos-ayuda").textContent = "Necesito al menos 2 ciclos cerrados para ver qué se repite.";
    ul.innerHTML = "";
    return;
  }
  $("analista-habitos-ayuda").textContent = `De tus últimos ${cerrados.length} ciclos cerrados.`;
  const items = [];
  const variablesDe = (ciclo) => gastos.filter((m) => m.ciclo === ciclo && m.fijo_variable === "Variable");

  // Promedio de gasto variable por ciclo
  const totales = cerrados.map((x) => variablesDe(x.ciclo).reduce((t, m) => t + Number(m.monto_ars), 0));
  const promedio = totales.reduce((t, v) => t + v, 0) / totales.length;
  items.push(filaAlerta("nota", `Gastás en promedio ${formatearPesos(promedio)} en variables por ciclo`,
    cerrados.map((x, i) => `${escapar(etiquetaCiclo(x.ciclo, x.fecha_inicio))}: ${formatearPesos(totales[i])}`).join(" · ")));

  // Las categorías que más crecieron: el último ciclo cerrado contra el promedio de los anteriores
  const ultimo = new Map(porCategoria(variablesDe(cerrados[0].ciclo)).map((x) => [x.categoria, x.valor]));
  const previos = cerrados.slice(1);
  const base = new Map();
  previos.forEach((x) => porCategoria(variablesDe(x.ciclo)).forEach((f) => base.set(f.categoria, (base.get(f.categoria) || 0) + f.valor / previos.length)));
  const subas = [...ultimo]
    .map(([cat, valor]) => ({ cat, valor, antes: base.get(cat) || 0 }))
    .filter((x) => x.antes > 0 && x.valor - x.antes >= ALERTA_SUBA_MINIMO)
    .sort((a, b) => (b.valor - b.antes) - (a.valor - a.antes))
    .slice(0, 3);
  items.push(subas.length
    ? filaAlerta("amarillo", "Las categorías que más crecieron",
      subas.map((x) => `${escapar(conEmoji(x.cat))}: ${formatearPesos(x.antes)} → ${formatearPesos(x.valor)}`).join(" · "))
    : filaAlerta("verde", "Ninguna categoría se disparó", "El último ciclo cerrado se parece a los anteriores."));

  // El día de la semana en que más gastás
  const porDia = Array(7).fill(0);
  cerrados.forEach((x) => variablesDe(x.ciclo).forEach((m) => {
    porDia[new Date(m.fecha_inicio + "T12:00:00Z").getUTCDay()] += Number(m.monto_ars);
  }));
  const total = porDia.reduce((t, v) => t + v, 0);
  if (total > 0) {
    const max = porDia.indexOf(Math.max(...porDia));
    items.push(filaAlerta("nota", `Los ${DIAS_SEMANA[max]} es cuando más gastás`,
      `El ${Math.round((porDia[max] / total) * 100)} % de tus variables cae ese día de la semana.`));
  }
  ul.innerHTML = items.join("");
}

// ------------------------------------------------------------- 3. simulador de metas

// Cuánto llevás ahorrado para una meta: gastos variables de Ahorro con su nombre en el detalle
function ahorradoPara(nombre) {
  const q = normalizar(nombre || "");
  if (!q || !datosAnalista) return 0;
  return datosAnalista.ahorros
    .filter((m) => normalizar(m.detalle).includes(q))
    .reduce((t, m) => t + Number(m.monto_ars), 0);
}

function calcularMeta() {
  const caja = $("meta-resultado");
  const precio = leerMonto($("meta-precio").value);
  const nombre = $("meta-nombre").value.trim();
  if (!precio || !datosAnalista) { caja.hidden = true; return; }
  const { actual, cuotas } = datosAnalista;
  const lineas = [];
  const llevas = ahorradoPara(nombre);
  const falta = Math.max(precio - llevas, 0);
  const etiqueta = nombre ? escapar(nombre) : "tu meta";
  if (nombre) {
    lineas.push(`<p>Ya tenés ahorrado <b>${formatearPesos(llevas)}</b> para ${etiqueta}` +
      (precio > 0 ? ` (${Math.min(Math.round((llevas / precio) * 100), 100)} %).` : ".") + ` Te faltan <b>${formatearPesos(falta)}</b>.</p>`);
  }
  const libre = actual.libre_para_gastar === null ? null : Number(actual.libre_para_gastar);

  // Para una fecha: cuánto por mes
  const fecha = $("meta-fecha").value; // "AAAA-MM"
  if (fecha) {
    const meses = Math.max(mesesEntre(hoy(), fecha + "-01"), 1);
    const porMes = falta / meses;
    let nivel = "nota", texto = "";
    if (libre !== null && libre > 0) {
      const pct = porMes / libre;
      nivel = pct < 0.3 ? "verde" : pct <= 0.6 ? "amarillo" : "rojo";
      texto = ` Es el ${Math.round(pct * 100)} % de tu "Libre para gastar" de este ciclo: ` +
        (nivel === "verde" ? "alcanzable." : nivel === "amarillo" ? "se puede, pero ajustado." : "muy difícil sin recortar otros gastos.");
    }
    lineas.push(`<p class="meta-${nivel}">Para llegar en ${escapar(mesCorto(fecha + "-01"))} tenés que ahorrar <b>${formatearPesos(porMes)} por mes</b> durante ${meses} ${meses === 1 ? "mes" : "meses"}.${texto}</p>`);
  }

  // Con un ahorro mensual: cuándo llegás
  const puedo = leerMonto($("meta-por-mes").value);
  if (puedo) {
    const meses = Math.ceil(falta / puedo);
    lineas.push(`<p>Ahorrando <b>${formatearPesos(puedo)} por mes</b> llegás en <b>${escapar(mesCorto(sumarMeses(hoy().slice(0, 7) + "-01", meses)))}</b> (${meses} ${meses === 1 ? "mes" : "meses"}).</p>`);
  }

  // En cuotas: si entra en el margen para cuotas nuevas
  const n = Number(String($("meta-cuotas").value).trim());
  if (Number.isInteger(n) && n >= 1 && n <= 120) {
    const cuota = precio / n;
    const margen = cuotas && cuotas.margen !== null ? Number(cuotas.margen) : null;
    const entra = margen === null ? null : cuota <= margen;
    lineas.push(`<p class="meta-${entra === null ? "nota" : entra ? "verde" : "rojo"}">En ${n} cuotas sin interés serían <b>${formatearPesos(cuota)} por mes</b>. ` +
      (entra === null ? "No hay margen calculado para comparar (falta el presupuesto del ciclo)."
        : entra ? `Entra en tu margen para cuotas nuevas (${formatearPesos(margen)}).`
          : `Supera tu margen para cuotas nuevas (${formatearPesos(margen)}) por ${formatearPesos(cuota - margen)}.`) +
      " Si la cuota tiene interés, el total va a ser más alto.</p>");
  }

  if (!fecha && !puedo && !n) lineas.push("<p>Completá para cuándo, cuánto podés ahorrar por mes o en cuántas cuotas, y te hago la cuenta.</p>");
  caja.innerHTML = lineas.join("");
  caja.hidden = false;
}

["meta-nombre", "meta-precio", "meta-fecha", "meta-por-mes", "meta-cuotas"].forEach((id) => $(id).addEventListener("input", calcularMeta));
$("form-meta").addEventListener("submit", (e) => e.preventDefault());
