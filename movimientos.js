// =====================================================================
// Versión 11: Movimientos
// La lista que antes estaba escondida abajo de Cargar, en su propia pantalla.
//   - Sin buscar: lo del ciclo en curso, agrupado por el día del gasto.
//   - Buscando: en todos los ciclos (los 100 más nuevos que coinciden).
//   - Filtros: Todos, Variables, Fijos, Ingresos y Ahorro.
// Tocás uno y se abre en Cargar para editarlo (o borrarlo).
// =====================================================================

const LIMITE_BUSQUEDA = 100;

let movCiclo = null;      // el ciclo en curso (de ciclos_con_fin)
let movFilas = [];        // lo que se muestra, ya con la fecha y el tipo resueltos
let movAhorro = new Set(); // categorías de ahorro (para el filtro Ahorro cuando buscás)
let movPedido = 0;        // para descartar respuestas viejas si escribís rápido

function mensajeMov(texto, tipo) {
  const p = $("mov-mensaje");
  p.textContent = texto;
  p.className = "mensaje " + (tipo || "");
  p.hidden = !texto;
}

// Encabezado de cada día: "Hoy", "Ayer" o "Jueves 3/12" (con año si no es este)
function tituloDia(iso) {
  if (iso === hoy()) return "Hoy";
  if (iso === sumarDias(hoy(), -1)) return "Ayer";
  const d = new Date(iso + "T12:00:00");
  const dia = d.toLocaleDateString("es-AR", { weekday: "long" });
  const [a, m, dd] = iso.split("-");
  return `${dia.charAt(0).toUpperCase() + dia.slice(1)} ${Number(dd)}/${Number(m)}${a === hoy().slice(0, 4) ? "" : "/" + a}`;
}

// "Ciclo Diciembre 2026" → "Diciembre"
function mesDelCiclo(nombre) {
  return nombre.replace(/^Ciclo\s+/i, "").replace(/\s+\d{4}$/, "");
}

async function abrirMovimientos() {
  mensajeMov("");
  const [c, cats] = await Promise.all([
    db.from("ciclos_con_fin").select("*").eq("en_curso", true).limit(1),
    db.from("categorias").select("nombre").eq("es_ahorro", true),
  ]);
  if (c.error) return mensajeMov("No pude leer el ciclo. Probá de nuevo en un rato.", "error");
  movCiclo = c.data[0] || null;
  movAhorro = new Set(cats.error ? ["Ahorro"] : cats.data.map((x) => x.nombre));
  leerMovimientos();
}

// Qué tipo es cada movimiento, para los filtros
function claseMov(m, esAhorro) {
  if (m.tipo === "Ingreso") return "ingresos";
  if (esAhorro) return "ahorro";
  return m.fijo_variable === "Fijo" ? "fijos" : "variables";
}

async function leerMovimientos() {
  const pedido = ++movPedido;
  const q = $("mov-buscar").value.replace(/[,()*%\\]/g, " ").trim();
  let filas;
  if (q) {
    // Buscando: en todos los ciclos, por detalle o categoría
    $("mov-bajada").textContent = "Buscando en todos los ciclos · por fecha del gasto";
    const { data, error } = await db.from("movimientos")
      .select("id, detalle, categoria, tipo, fijo_variable, modalidad, fecha_inicio, fecha_fin, monto, divisa")
      .or(`detalle.ilike.*${q}*,categoria.ilike.*${q}*`)
      .order("fecha_inicio", { ascending: false }).order("id", { ascending: false })
      .limit(LIMITE_BUSQUEDA);
    if (pedido !== movPedido) return;
    if (error) return mensajeMov("No pude buscar. Probá de nuevo en un rato.", "error");
    filas = data.map((m) => ({ ...m, fecha: m.fecha_inicio, pesos: null, clase: claseMov(m, movAhorro.has(m.categoria)) }));
    mensajeMov(data.length === LIMITE_BUSQUEDA ? `Te muestro los ${LIMITE_BUSQUEDA} más nuevos. Escribí algo más para achicar la búsqueda.` : "");
  } else {
    if (!movCiclo) { $("mov-lista").innerHTML = ""; return mensajeMov("Todavía no hay ciclos. Empezá uno en Presupuesto.", "error"); }
    $("mov-bajada").textContent = `${mesDelCiclo(movCiclo.nombre)} · por fecha del gasto`;
    const { data, error } = await db.from("movimientos_por_ciclo")
      .select("id, detalle, categoria, tipo, fijo_variable, modalidad, fecha_inicio, fecha_fin, ciclo_inicio, monto, divisa, monto_ars, es_ahorro")
      .eq("ciclo", movCiclo.nombre);
    if (pedido !== movPedido) return;
    if (error) return mensajeMov("No pude leer los movimientos. Probá de nuevo en un rato.", "error");
    mensajeMov("");
    filas = data.map((m) => {
      const fijo = m.fijo_variable === "Fijo";
      return {
        ...m,
        // Un fijo va en el día que se cobra en este ciclo; lo demás, en su fecha
        fecha: fijo ? fechaEnCiclo(m.fecha_inicio, m.ciclo_inicio) : m.fecha_inicio,
        pesos: Number(m.monto_ars),
        clase: claseMov(m, m.es_ahorro),
        // En "Todos" van los fijos que cargaste en este ciclo (una compra en cuotas nueva, por ejemplo)
        nuevo: !fijo || m.fecha_inicio >= m.ciclo_inicio,
      };
    });
  }
  movFilas = filas;
  dibujarMovimientos();
}

function dibujarMovimientos() {
  const filtro = valorDe("mov-filtro");
  const buscando = !!$("mov-buscar").value.trim();
  const filas = movFilas
    .filter((m) => filtro === "todos" ? (buscando || m.nuevo) : m.clase === filtro)
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.id - a.id));
  const cont = $("mov-lista");
  if (!filas.length) {
    cont.innerHTML = `<section class="tarjeta sobre-cabecera"><p class="vacio">${buscando ? "No encontré nada con eso." : "Nada por acá en este ciclo."}</p></section>`;
    return;
  }
  const dias = [];
  filas.forEach((m) => {
    if (!dias.length || dias[dias.length - 1].dia !== m.fecha) dias.push({ dia: m.fecha, items: [] });
    dias[dias.length - 1].items.push(m);
  });
  cont.innerHTML = dias.map(({ dia, items }, i) => {
    // El total del día es lo que salió (los ingresos no suman)
    const total = items.filter((m) => m.tipo !== "Ingreso" && m.pesos !== null).reduce((t, m) => t + m.pesos, 0);
    return `
    <section class="tarjeta dia-mov${i === 0 ? " sobre-cabecera" : ""}">
      <div class="cabeza-dia"><span>${tituloDia(dia)}</span>${total > 0 ? `<span class="importe">${formatearPesos(total)}</span>` : ""}</div>
      <ul class="lista">${items.map(filaMov).join("")}</ul>
    </section>`;
  }).join("");
}

function filaMov(m) {
  const partes = [escapar(conEmoji(m.categoria))];
  if (m.fijo_variable === "Fijo") partes.push(m.modalidad === "Cuota" && m.fecha_fin ? textoCuota(m.fecha_inicio, m.fecha_fin, m.fecha) : "Fijo");
  const ingreso = m.tipo === "Ingreso";
  const monto = m.divisa === "USD"
    ? `${formatearMonto(Number(m.monto), "USD")}${m.pesos !== null ? `<br><small>${formatearPesos(m.pesos)}</small>` : ""}`
    : formatearPesos(m.pesos !== null ? m.pesos : Number(m.monto));
  return `
      <li>
        <button type="button" class="fila-mov" data-id="${m.id}" aria-label="Editar ${escapar(m.detalle)}">
          <span class="crece"><strong>${escapar(m.detalle)}</strong><small>${partes.join(" · ")}</small></span>
          <span class="importe${ingreso ? " ingreso" : ""}">${ingreso ? "+ " : ""}${monto}</span>
        </button>
      </li>`;
}

let movEspera = null;
$("mov-buscar").addEventListener("input", () => {
  clearTimeout(movEspera);
  movEspera = setTimeout(leerMovimientos, 250);
});
document.querySelectorAll('input[name="mov-filtro"]').forEach((r) => r.addEventListener("change", dibujarMovimientos));

// Tocar uno lo abre en Cargar para editarlo
$("mov-lista").addEventListener("click", (e) => {
  const b = e.target.closest(".fila-mov");
  if (!b) return;
  mostrar("carga");
  editarMovimiento(Number(b.dataset.id));
});
