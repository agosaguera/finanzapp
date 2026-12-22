// =====================================================================
// Versión 12: Análisis (junta el Dashboard y el Analista)
// Mira un ciclo (de entrada, el último cerrado que tenga con qué compararse) contra el promedio de los
// ciclos anteriores (hasta 3) y responde:
//   1. ¿Dónde se te va la plata?   fijos contra variables y tus variables más grandes
//   2. ¿Qué podés mejorar?         lo que subió mucho, delivery y cafés, Desconocidos y lo que bajó
//   3. ¿Qué deberías presupuestar? lo que se repite adentro de Extras, y Regalos
//   4. Tus hábitos                  el día que más gastás y tu promedio de variables
// Si mirás el ciclo en curso, compara contra los anteriores hasta el mismo día del ciclo.
// Lee resumen_ciclo, movimientos_por_ciclo y categorias. No guarda nada.
// Para cambiar un límite o una palabra, tocá estas constantes.
// =====================================================================

const AN_ANTERIORES = 3;          // cuántos ciclos anteriores se promedian
const AN_SUBA = 1.5;              // "subió mucho": 50 % más que el promedio…
const AN_BAJA = 0.8;              // "bajó": 20 % menos…
const AN_MINIMO = 30000;          // …y al menos $ 30.000 de diferencia
const AN_TOP = 5;                 // categorías que se ven de entrada
const AN_REDONDEO = 10000;        // los presupuestos sugeridos se redondean a $ 10.000
const AN_EXTRAS = "Extras";
const AN_REGALOS = "Regalos";
const AN_DESCONOCIDOS = "Desconocidos";
// Grupos que se reconocen por palabras del detalle (solo adentro de Extras)
const AN_GRUPOS = [
  { clave: "viajes", nombre: "Viajes", emoji: "✈️", palabras: /viaje|vuelo|pasaje|hotel|airbnb|hostel/i,
    texto: "Separalos en su propia categoría y juntá un poco cada mes.", boton: "Crear categoría Viajes" },
  { clave: "delivery", nombre: "Delivery y cafés", emoji: "🍕", palabras: /pedidos ?ya|rappi|delivery|helad|caf[eé]|kiosco|chocolate|facturas/i,
    texto: null, boton: "Crear con presupuesto" },
];
const AN_DIAS = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];

let anResumenes = [];   // resumen_ciclo, del más nuevo al más viejo
let anCiclo = null;     // el ciclo elegido
let anDatos = null;     // { x, previos, gastos, categorias, limite }
let anTodas = false;    // "Ver todas las categorías"
let anElegida = null;   // la categoría abierta

function mensajeAnalisis(texto) {
  $("analisis-mensaje").textContent = texto;
  $("analisis-mensaje").hidden = !texto;
}

function redondear(n) {
  return Math.max(Math.round(n / AN_REDONDEO) * AN_REDONDEO, AN_REDONDEO);
}

function diasDesde(iso) {
  return Math.round((new Date(hoy() + "T12:00:00Z") - new Date(iso + "T12:00:00Z")) / 86400000);
}

const anSuma = (lista) => lista.reduce((t, m) => t + m.monto_ars, 0);
const anVariables = (ciclo) => anDatos.gastos.filter((m) => m.ciclo === ciclo && m.fijo_variable === "Variable");
const anDetalles = (lista) => [...new Set(lista.map((m) => (m.detalle || "").trim()).filter(Boolean))].slice(0, 3).join(", ");
const anCiclos = (n) => (n === 1 ? "tu ciclo anterior" : `tus ${n} ciclos anteriores`);

async function abrirAnalisis() {
  mensajeAnalisis("");
  const r = await db.from("resumen_ciclo").select("*").order("fecha_inicio", { ascending: false });
  if (r.error) return mensajeAnalisis("No pude leer los ciclos.");
  anResumenes = r.data;
  if (!anResumenes.length) return mensajeAnalisis("Todavía no hay ciclos.");
  const ultimoCerrado = anResumenes.find((x) => !x.en_curso);
  if (!anResumenes.some((x) => x.ciclo === anCiclo)) {
    // De entrada, el último ciclo cerrado. Si todavía no tiene con qué compararse,
    // el ciclo en curso (que sí se compara con ese).
    const tieneAnteriores = (x) => x && anResumenes.some((y) => y.fecha_inicio < x.fecha_inicio);
    const enCurso = anResumenes.find((x) => x.en_curso);
    anCiclo = (tieneAnteriores(ultimoCerrado) ? ultimoCerrado : tieneAnteriores(enCurso) ? enCurso : ultimoCerrado || anResumenes[0]).ciclo;
  }
  $("analisis-ciclo").innerHTML = opcionesCiclos(anResumenes);
  // "Noviembre · tu último ciclo cerrado" y "Diciembre · en curso"
  [...$("analisis-ciclo").options].forEach((o) => {
    const x = anResumenes.find((y) => y.ciclo === o.value);
    if (x && x.en_curso) o.textContent = `${mesDelCiclo(x.ciclo)} · en curso`;
    else if (x && ultimoCerrado && x.ciclo === ultimoCerrado.ciclo) o.textContent = `${mesDelCiclo(x.ciclo)} · tu último ciclo cerrado`;
  });
  $("analisis-ciclo").value = anCiclo;
  cargarAnalisis();
}

$("analisis-ciclo").addEventListener("change", () => {
  anCiclo = $("analisis-ciclo").value;
  cargarAnalisis();
});

async function cargarAnalisis() {
  const ciclo = anCiclo;
  anTodas = false;
  anElegida = null;
  const x = anResumenes.find((y) => y.ciclo === ciclo);
  if (!x) return;
  const previos = anResumenes.filter((y) => y.fecha_inicio < x.fecha_inicio).slice(0, AN_ANTERIORES);
  // En el ciclo en curso se compara "a esta altura": los anteriores hasta el mismo día
  const limite = x.en_curso ? diasDesde(x.fecha_inicio) + 1 : null;
  $("analisis-bajada").textContent = !previos.length
    ? "Todavía no hay ciclos anteriores para comparar."
    : limite ? `Comparado con ${anCiclos(previos.length)} hasta el día ${limite}`
    : `Comparado con el promedio de ${anCiclos(previos.length)}`;

  const [g, c] = await Promise.all([
    db.from("movimientos_por_ciclo")
      .select("id, ciclo, detalle, categoria, fijo_variable, fecha_inicio, dia_ciclo, monto_ars, es_ahorro")
      .in("ciclo", [ciclo, ...previos.map((y) => y.ciclo)]).eq("tipo", "Gasto"),
    db.from("categorias").select("nombre, emoji, tiene_presupuesto, activa"),
  ]);
  if (ciclo !== anCiclo) return; // cambiaste de ciclo mientras cargaba
  if (g.error) return mensajeAnalisis("No pude leer tus gastos.");
  mensajeAnalisis("");
  const gastos = g.data
    .filter((m) => !m.es_ahorro)
    .map((m) => ({ ...m, categoria: nombreCategoria(m.categoria), monto_ars: Number(m.monto_ars) || 0 }))
    .filter((m) => m.ciclo === ciclo || !limite || Number(m.dia_ciclo) <= limite);
  anDatos = { x, previos, gastos, categorias: c.error ? [] : c.data, limite };
  dibujarDonde();
  dibujarMejorar();
  dibujarPresupuestar();
  dibujarHabitos();
}

// Suma por categoría: [{ categoria, valor }]
function porCategoria(lista) {
  const m = new Map();
  lista.forEach((g) => m.set(g.categoria, (m.get(g.categoria) || 0) + Number(g.monto_ars)));
  return [...m].map(([categoria, valor]) => ({ categoria, valor }));
}

// Promedio por categoría de los ciclos anteriores (los que no la tuvieron cuentan como cero)
function promedios() {
  const { previos } = anDatos;
  const prom = new Map();
  previos.forEach((y) => porCategoria(anVariables(y.ciclo)).forEach((f) =>
    prom.set(f.categoria, (prom.get(f.categoria) || 0) + f.valor / previos.length)));
  return prom;
}

// ------------------------------------------------------------- 1. dónde se va

function dibujarDonde() {
  const { x, gastos, previos } = anDatos;
  const delCiclo = gastos.filter((m) => m.ciclo === x.ciclo);
  const fijos = anSuma(delCiclo.filter((m) => m.fijo_variable === "Fijo"));
  const variables = anSuma(delCiclo.filter((m) => m.fijo_variable === "Variable"));
  const total = fijos + variables;
  const pf = total > 0 ? Math.round((fijos / total) * 100) : 0;
  $("an-fv").innerHTML = total > 0 ? `
    <div class="proporcion"><div class="fijo" style="width:${pf}%"></div><div class="variable" style="width:${100 - pf}%"></div></div>
    <div class="an-fv-leyenda">
      <span><i class="punto fijo"></i>Fijos ${pf} %<b>${formatearPesos(fijos)}</b></span>
      <span><i class="punto variable"></i>Variables ${100 - pf} %<b>${formatearPesos(variables)}</b></span>
    </div>`
    : '<p class="vacio">Sin gastos en este ciclo.</p>';

  const prom = promedios();
  const filas = porCategoria(anVariables(x.ciclo)).sort((a, b) => b.valor - a.valor);
  const max = filas.length ? filas[0].valor : 0;
  const visibles = anTodas ? filas : filas.slice(0, AN_TOP);
  $("an-cats").innerHTML = visibles.map((f) => {
    let comp = "";
    if (previos.length) {
      const antes = prom.get(f.categoria) || 0;
      const sube = f.valor > antes * 1.15, baja = f.valor < antes * 0.85;
      comp = `<small class="${sube ? "sube" : baja ? "baja" : ""}">${sube ? "▲" : baja ? "▼" : "≈"} promedio ${formatearPesos(antes)}</small>`;
    }
    const abierta = f.categoria === anElegida;
    return `
      <li data-categoria="${escapar(f.categoria)}" role="button" tabindex="0" aria-expanded="${abierta}" class="${abierta ? "elegida" : ""}">
        <div class="fila"><span class="nombre-cat">${escapar(conEmoji(f.categoria))}</span><strong class="importe">${formatearPesos(f.valor)}</strong></div>
        <div class="barra-cat"><div style="width:${max > 0 ? Math.max(Math.round((f.valor / max) * 100), 2) : 0}%"></div></div>
        ${comp}
      </li>` + (abierta ? filaDetalleCategoria(f.categoria) : "");
  }).join("") || '<li class="vacio">Sin gastos variables en este ciclo.</li>';
  $("an-ver-todas").hidden = filas.length <= AN_TOP;
  $("an-ver-todas").textContent = anTodas ? "Ver menos" : `Ver todas las categorías (${filas.length}) ›`;
}

// Los gastos de la categoría abierta, debajo de su renglón
function filaDetalleCategoria(cat) {
  const lista = anVariables(anDatos.x.ciclo).filter((m) => m.categoria === cat).sort((a, b) => b.monto_ars - a.monto_ars);
  return `<li class="an-detalle"><ul>${lista.map((m) => `
    <li><span class="crece">${escapar(m.detalle || "Sin detalle")} <small>${fechaCorta(m.fecha_inicio)}</small></span>
      <span class="importe">${formatearPesos(m.monto_ars)}</span></li>`).join("")}</ul></li>`;
}

$("an-ver-todas").addEventListener("click", () => { anTodas = !anTodas; dibujarDonde(); });
function abrirCategoriaAnalisis(li) {
  anElegida = anElegida === li.dataset.categoria ? null : li.dataset.categoria;
  dibujarDonde();
}
$("an-cats").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-categoria]");
  if (li) abrirCategoriaAnalisis(li);
});
$("an-cats").addEventListener("keydown", (e) => {
  const li = e.target.closest("li[data-categoria]");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrirCategoriaAnalisis(li); }
});

// ------------------------------------------------------------- 2. qué mejorar

function tip(nivel, emoji, titulo, texto) {
  return `<li class="an-tip ${nivel}"><span class="icono" aria-hidden="true">${emoji}</span>
    <div class="crece"><strong>${titulo}</strong><small>${texto}</small></div></li>`;
}

// Los gastos de Extras que coinciden con un grupo (viajes, delivery y cafés)
function delGrupo(lista, grupo) {
  return lista.filter((m) => m.categoria === AN_EXTRAS && grupo.palabras.test(m.detalle || ""));
}

function dibujarMejorar() {
  const { x, previos, limite } = anDatos;
  const items = [];
  const vars = anVariables(x.ciclo);
  const prom = promedios();
  const filas = porCategoria(vars).map((f) => ({ ...f, antes: prom.get(f.categoria) || 0 }));
  const cuando = limite ? "a esta altura" : `en ${mesDelCiclo(x.ciclo).toLowerCase()}`;

  // a) Lo que subió mucho (sin Extras, que es una bolsa: va en "qué presupuestar")
  if (previos.length) {
    filas.filter((f) => f.categoria !== AN_EXTRAS && f.categoria !== AN_DESCONOCIDOS)
      .filter((f) => f.antes > 0 && f.valor >= f.antes * AN_SUBA && f.valor - f.antes >= AN_MINIMO)
      .sort((a, b) => (b.valor - b.antes) - (a.valor - a.antes)).slice(0, 2)
      .forEach((f) => {
        const veces = f.valor / f.antes;
        const titulo = veces >= 2.5
          ? `${escapar(f.categoria)}: casi ${Math.round(veces)} veces tu promedio`
          : `${escapar(f.categoria)}: ${formatearPesos(f.valor - f.antes)} más que tu promedio`;
        items.push(tip("amarillo", emojis[f.categoria] || "📈", titulo, `${formatearPesos(f.valor)} ${cuando}. Tu promedio es ${formatearPesos(f.antes)}.`));
      });
  }

  // b) Delivery y cafés: muchas compras chicas
  const delivery = AN_GRUPOS.find((g) => g.clave === "delivery");
  const compras = delGrupo(vars, delivery);
  if (compras.length >= 3) {
    items.push(tip("amarillo", delivery.emoji, `${delivery.nombre}: ${formatearPesos(anSuma(compras))}`,
      `En ${compras.length} compras chicas: ${escapar(anDetalles(compras))}.`));
  }

  // c) Desconocidos
  const desc = filas.find((f) => f.categoria === AN_DESCONOCIDOS);
  if (desc && desc.valor > 0) {
    items.push(tip("amarillo", "❓", `${AN_DESCONOCIDOS}: ${formatearPesos(desc.valor)}`, "No sabés en qué fueron. Anotá apenas pagás."));
  }

  // d) Lo que bajó (para festejar)
  if (previos.length) {
    const mejor = filas
      .filter((f) => f.categoria !== AN_EXTRAS && f.valor <= f.antes * AN_BAJA && f.antes - f.valor >= AN_MINIMO)
      .sort((a, b) => (b.antes - b.valor) - (a.antes - a.valor))[0];
    if (mejor) items.push(tip("verde", "✅", `${escapar(mejor.categoria)}: ${formatearPesos(mejor.antes - mejor.valor)} menos`,
      "Gastaste menos que tu promedio. ¡Bien!"));
  }

  $("an-mejorar").innerHTML = items.join("") ||
    `<li class="vacio">${previos.length ? "Nada para marcar: este ciclo se parece a los anteriores." : "Cuando cierres más ciclos, acá te marco lo que cambió."}</li>`;
}

// ------------------------------------------------------------- 3. qué presupuestar

function dibujarPresupuestar() {
  const { x, previos } = anDatos;
  const vars = anVariables(x.ciclo);
  const extras = vars.filter((m) => m.categoria === AN_EXTRAS);
  const totalExtras = anSuma(extras);
  const bloques = [];
  const usados = new Set();
  const existe = (nombre) => anDatos.categorias.find((c) => normalizar(c.nombre) === normalizar(nombre));

  AN_GRUPOS.forEach((grupo) => {
    const lista = delGrupo(vars, grupo);
    lista.forEach((m) => usados.add(m.id));
    // Delivery y cafés solo si son varias compras (con una sola no hay nada que planear)
    if (!lista.length || existe(grupo.nombre) || (!grupo.texto && lista.length < 3)) return;
    // Sugerido: el promedio de este ciclo y los anteriores
    const montos = [x, ...previos].map((y) => anSuma(delGrupo(anVariables(y.ciclo), grupo)));
    const sugerido = redondear(montos.reduce((t, v) => t + v, 0) / montos.length);
    const texto = grupo.texto || `${cuantasVeces(montos, ". ")}Sugerido: ${formatearPesos(sugerido)} por ciclo.`;
    bloques.push(bloquePresupuestar(grupo.emoji, grupo.nombre, anSuma(lista), `${escapar(anDetalles(lista))}. ${texto}`,
      grupo.boton, { crear: grupo.nombre, emoji: grupo.emoji, presupuesto: !grupo.texto }));
  });

  // Regalos: si aparece en varios ciclos y no tiene presupuesto
  const regalos = existe(AN_REGALOS);
  if (regalos && !regalos.tiene_presupuesto) {
    const montos = [x, ...previos].map((y) => anSuma(anVariables(y.ciclo).filter((m) => m.categoria === regalos.nombre)));
    const con = montos.filter((v) => v > 0);
    if (con.length >= 2) {
      const sugerido = redondear(con.reduce((t, v) => t + v, 0) / con.length);
      bloques.push(bloquePresupuestar(regalos.emoji || "🎁", regalos.nombre, montos[0],
        `${cuantasVeces(montos, ", ")}entre ${formatearPesos(Math.min(...con))} y ${formatearPesos(Math.max(...con))}. Sugerido: ${formatearPesos(sugerido)} por ciclo.`,
        "Ponerle presupuesto", { categoria: regalos.nombre }));
    }
  }

  const resto = extras.filter((m) => !usados.has(m.id));
  if (bloques.length && resto.length && usados.size) {
    bloques.push(`<p class="ayuda an-resto">Lo demás de Extras: ${formatearPesos(anSuma(resto))} (${escapar(anDetalles(resto).toLowerCase())}).</p>`);
  }
  $("an-extras-intro").textContent = totalExtras > 0
    ? `Extras tuvo ${formatearPesos(totalExtras)}. Adentro hay cosas que se repiten o que podés planear:`
    : "Cosas que se repiten y te conviene planear:";
  $("an-presupuestar").innerHTML = bloques.join("");
  $("bloque-presupuestar").hidden = !bloques.length;
}

// "Aparece todos los meses" o "Aparece en 2 de tus últimos 3 ciclos" (nada si no hay con qué comparar)
function cuantasVeces(montos, despues) {
  if (montos.length < 2) return "";
  const con = montos.filter((v) => v > 0).length;
  return (con === montos.length ? "Aparece todos los meses" : `Aparece en ${con} de tus últimos ${montos.length} ciclos`) + despues;
}

function bloquePresupuestar(emoji, nombre, monto, texto, boton, accion) {
  const datos = Object.entries(accion).map(([k, v]) => `data-${k}="${escapar(String(v))}"`).join(" ");
  return `
    <div class="an-grupo">
      <div class="fila"><strong>${emoji} ${escapar(nombre)}</strong><strong class="importe">${formatearPesos(monto)}</strong></div>
      <small>${texto}</small>
      <button type="button" class="boton-chico" ${datos}>${escapar(boton)}</button>
    </div>`;
}

// Los botones llevan a Presupuesto con todo listo: vos confirmás con Guardar
$("an-presupuestar").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  mostrar("ciclo");
  const det = document.querySelector('#pantalla-ciclo details[data-recordar="categorias"]');
  if (det) det.open = true;
  if (b.dataset.crear) {
    // Categoría nueva: se abre el formulario con el nombre y el emoji puestos
    abrirPanelCategoria(null);
    $("cat-nombre").value = b.dataset.crear;
    $("cat-emoji").value = b.dataset.emoji || "";
    $("cat-presupuesto").checked = b.dataset.presupuesto === "true";
  } else if (b.dataset.categoria) {
    // Categoría que existe sin presupuesto: se abre para tildar "Tiene presupuesto propio"
    await abrirCategorias();
    const c = categoriasAdmin.find((y) => y.nombre === b.dataset.categoria);
    if (c) {
      abrirPanelCategoria(c);
      $("cat-presupuesto").checked = true;
    }
  }
});

// ------------------------------------------------------------- 4. hábitos

function dibujarHabitos() {
  const { x, previos } = anDatos;
  const ciclos = [x, ...previos];
  const items = [];
  const vars = ciclos.flatMap((y) => anVariables(y.ciclo));
  const porDia = Array(7).fill(0);
  vars.forEach((m) => { porDia[new Date(m.fecha_inicio + "T12:00:00Z").getUTCDay()] += m.monto_ars; });
  const total = porDia.reduce((t, v) => t + v, 0);
  if (total > 0) {
    const max = porDia.indexOf(Math.max(...porDia));
    items.push(`<li><span class="icono" aria-hidden="true">📅</span><span class="crece">Los <b>${AN_DIAS[max]}</b> es cuando más gastás: el ${Math.round((porDia[max] / total) * 100)} % de tus variables.</span></li>`);
  }
  const cerrados = ciclos.filter((y) => !y.en_curso);
  if (cerrados.length >= 2) {
    const prom = cerrados.reduce((t, y) => t + anSuma(anVariables(y.ciclo)), 0) / cerrados.length;
    items.push(`<li><span class="icono" aria-hidden="true">📈</span><span class="crece">En variables gastás en promedio <b>${formatearPesos(prom)}</b> por ciclo.</span></li>`);
  }
  $("an-habitos").innerHTML = items.join("") || '<li class="vacio">Con más ciclos cargados te muestro tus hábitos.</li>';
}
