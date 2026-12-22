// =====================================================================
// Pantalla semanal (paso 7, versión 6)
// Arriba, lo libre para gastar este mes y el disponible semanal (÷ 5).
// Abajo, el pozo de cada semana (vista "semanal"), siempre a la vista:
// gastado = variables de las categorías sin presupuesto.
// Tocando una semana ves en qué se fue esa plata.
// Las reservas por categoría se mudaron a Inicio en la versión 6.
// =====================================================================

const RANGOS = { 1: [1, 8], 2: [9, 15], 3: [16, 22], 4: [23, 30], 5: [31, null] };
let resumenesSemanal = []; // resumen_ciclo, del más nuevo al más viejo
let cicloSemanal = null;
let semanaElegida = null;

function mensajeSemanal(texto) {
  $("semanal-mensaje").textContent = texto;
  $("semanal-mensaje").hidden = !texto;
}


// Las fechas reales de una semana: "16/09 al 23/09"
function fechasSemana(ciclo, semana) {
  const [desde, hasta] = RANGOS[semana];
  const ini = sumarDias(ciclo.fecha_inicio, desde - 1);
  const fin = hasta ? sumarDias(ciclo.fecha_inicio, hasta - 1) : ciclo.fecha_fin;
  if (ciclo.fecha_fin && ini > ciclo.fecha_fin) return "no llega";
  const finReal = fin && ciclo.fecha_fin && fin > ciclo.fecha_fin ? ciclo.fecha_fin : fin;
  if (!finReal) return `desde el ${fechaCorta(ini)}`;
  return finReal === ini ? fechaCorta(ini) : `${fechaCorta(ini)} al ${fechaCorta(finReal)}`;
}

// En qué semana estás hoy (solo para el ciclo en curso)
function semanaDeHoy(ciclo) {
  if (!ciclo.en_curso) return null;
  const dia = Math.round((new Date(hoy() + "T12:00:00Z") - new Date(ciclo.fecha_inicio + "T12:00:00Z")) / 86400000) + 1;
  if (dia < 1) return null;
  return dia <= 8 ? 1 : dia <= 15 ? 2 : dia <= 22 ? 3 : dia <= 30 ? 4 : 5;
}

async function abrirSemanal() {
  mensajeSemanal("");
  const { data, error } = await db.from("resumen_ciclo")
    .select("ciclo, fecha_inicio, fecha_fin, en_curso, libre_para_gastar")
    .order("fecha_inicio", { ascending: false });
  if (error) return mensajeSemanal("No pude leer los ciclos. ¿Corriste el paso 4 en Supabase?");
  resumenesSemanal = data;
  if (!data.length) return mensajeSemanal("Todavía no hay ciclos. Cargá uno en la pantalla Presupuesto.");

  if (!data.some((x) => x.ciclo === cicloSemanal)) {
    cicloSemanal = (data.find((x) => x.en_curso) || data[0]).ciclo;
  }
  $("semanal-ciclo").innerHTML = opcionesCiclos(data);
  $("semanal-ciclo").value = cicloSemanal;
  mostrarSemanas();
}

$("semanal-ciclo").addEventListener("change", () => {
  cicloSemanal = $("semanal-ciclo").value;
  mostrarSemanas();
});

async function mostrarSemanas() {
  const ciclo = resumenesSemanal.find((x) => x.ciclo === cicloSemanal);
  if (!ciclo) return;
  const libre = ciclo.libre_para_gastar;
  ponerNumero("n-libre-ciclo", libre, "Sin presupuesto");
  ponerNumero("n-por-semana", libre === null ? null : Number(libre) / 5, "Sin presupuesto");
  mensajeSemanal(libre === null ? "Este ciclo no tiene presupuesto cargado, así que no hay límite semanal." : "");

  const ul = $("lista-semanas");
  const sem = await db.from("semanal").select("*").eq("ciclo", ciclo.ciclo).order("semana");
  if (cicloSemanal !== ciclo.ciclo) return; // cambiaste de ciclo mientras cargaba
  const actual = semanaDeHoy(ciclo);
  // Al entrar se abre la semana de hoy (o nada, en un ciclo cerrado)
  semanaElegida = actual;

  ul.innerHTML = sem.error
    ? '<li class="vacio">No pude leer las semanas.</li>'
    : sem.data.map((s) => filaSemana(s, ciclo, actual)).join("");
  mostrarGastosElegidos();
}

function filaSemana(s, ciclo, actual) {
  const clase = { Verde: "verde", Amarillo: "amarillo", Rojo: "rojo" }[s.semaforo] || "sin-datos";
  const pct = s.porcentaje === null || s.porcentaje === undefined ? null : Math.floor(Number(s.porcentaje) * 100); // 74,9 % muestra 74, no 75 en verde
  const sinLimite = s.limite === null || s.limite === undefined;
  const detalle = sinLimite
    ? `Gastado ${formatearPesos(Number(s.gastado))}`
    : `${formatearPesos(Number(s.gastado))} de ${formatearPesos(Number(s.limite))}`;
  const queda = sinLimite ? "" : Number(s.disponible) < -0.5
    ? `Te pasaste ${formatearPesos(-Number(s.disponible))}`
    : `Quedan ${formatearPesos(Number(s.disponible))}`;
  const barra = pct === null ? "" : `
      <div class="barra-uso"><div class="${clase}" style="width:${Math.min(Math.max(pct, 0), 100)}%"></div></div>`;
  const marcas = [s.semana === actual ? "hoy" : "", s.semana === semanaElegida ? "elegida" : ""].join(" ");
  return `
    <li class="${marcas}" data-semana="${s.semana}" role="button" tabindex="0">
      <div class="fila">
        <span>Semana ${s.semana}${s.semana === actual ? " · hoy" : ""} <small>${fechasSemana(ciclo, s.semana)}</small></span>
        <span class="semaforo ${clase}">${escapar(s.semaforo)}</span>
      </div>
      <div class="detalle">
        <span>${detalle}</span>
        <span>${pct === null ? "" : pct + " %"}</span>
      </div>${barra}
      ${queda ? `<div class="detalle"><span>${queda}</span></div>` : ""}
    </li>`;
}

function elegir(li) {
  semanaElegida = Number(li.dataset.semana);
  document.querySelectorAll("#lista-semanas li").forEach((x) => x.classList.toggle("elegida", x === li));
  mostrarGastosElegidos();
  $("bloque-semana").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("lista-semanas").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-semana]");
  if (li) elegir(li);
});
$("lista-semanas").addEventListener("keydown", (e) => {
  const li = e.target.closest("li[data-semana]");
  if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); elegir(li); }
});

// Lista de gastos del pozo en la semana elegida
async function mostrarGastosElegidos() {
  const bloque = $("bloque-semana");
  if (!semanaElegida) { bloque.hidden = true; return; }
  const ciclo = cicloSemanal, semana = semanaElegida;
  $("titulo-semana").textContent = `Gastos del pozo, semana ${semana}`;
  bloque.hidden = false;
  const ul = $("lista-semana");
  const { data, error } = await db.from("movimientos_por_ciclo")
    .select("id, detalle, categoria, fecha_inicio, monto, divisa, monto_ars")
    .eq("ciclo", ciclo).eq("tipo", "Gasto").eq("fijo_variable", "Variable")
    .eq("semana", semana).eq("tiene_presupuesto", false).eq("es_ahorro", false)
    .order("fecha_inicio");
  if (ciclo !== cicloSemanal || semana !== semanaElegida) return;
  if (error) { ul.innerHTML = '<li class="vacio">No pude leer los gastos.</li>'; return; }
  ul.innerHTML = data.length ? data.map(filaGasto).join("") : '<li class="vacio">Sin gastos del pozo esta semana.</li>';
}
