// =====================================================================
// App de finanzas: login y carga rápida (paso 4)
// La página no hace cuentas: guarda movimientos y lee las vistas del paso 3.
// =====================================================================

const db = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey);
const $ = (id) => document.getElementById(id);

// Hoy en Argentina, como "AAAA-MM-DD" (lo que usan los campos de fecha)
function hoy() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
}

// Suma días a "AAAA-MM-DD" sin líos de zona horaria
function sumarDias(iso, dias) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Suma meses a "AAAA-MM-DD". Si el día no existe (31 de junio), usa el último del mes.
function sumarMeses(iso, meses) {
  const [a, m, d] = iso.split("-").map(Number);
  const total = a * 12 + (m - 1) + meses;
  const anio = Math.floor(total / 12), mes = total % 12;
  const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  return `${anio}-${String(mes + 1).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

// Cuántos meses hay de una fecha a otra (para contar cuotas): 16/1 → 16/6 = 5
function mesesEntre(desde, hasta) {
  const [a1, m1] = desde.split("-").map(Number);
  const [a2, m2] = hasta.split("-").map(Number);
  return (a2 - a1) * 12 + (m2 - m1);
}

// "AAAA-MM-DD" → "16/05/2027"
function fechaLarga(iso) {
  return iso ? iso.split("-").reverse().join("/") : "";
}

// Ciclos con año (versión 5): "Ciclo Octubre" que empezó en 2026 → "Ciclo Octubre 2026".
// Si el nombre ya tiene el año, queda como está.
function etiquetaCiclo(nombre, inicio) {
  return /\b\d{4}\b/.test(nombre) || !inicio ? nombre : `${nombre} ${inicio.slice(0, 4)}`;
}

// Opciones de un selector de ciclos, agrupadas por año (el historial)
function opcionesCiclos(lista) {
  const porAnio = new Map();
  lista.forEach((x) => {
    const anio = x.fecha_inicio.slice(0, 4);
    if (!porAnio.has(anio)) porAnio.set(anio, []);
    porAnio.get(anio).push(x);
  });
  return [...porAnio].map(([anio, xs]) => `<optgroup label="${anio}">` +
    xs.map((x) => `<option value="${escapar(x.ciclo)}">${escapar(etiquetaCiclo(x.ciclo, x.fecha_inicio))}${x.en_curso ? " (en curso)" : ""}</option>`).join("") +
    "</optgroup>").join("");
}

function valorDe(nombre) {
  return document.querySelector(`input[name="${nombre}"]:checked`).value;
}

function mostrar(pantalla) {
  $("pantalla-login").hidden = pantalla !== "login";
  $("pantalla-carga").hidden = pantalla !== "carga";
  $("pantalla-ciclo").hidden = pantalla !== "ciclo";
  $("pantalla-inicio").hidden = pantalla !== "inicio";
  $("pantalla-semanal").hidden = pantalla !== "semanal";
  $("pantalla-cuotas").hidden = pantalla !== "cuotas";
  $("pantalla-analisis").hidden = pantalla !== "analisis";
  $("pantalla-analista").hidden = pantalla !== "analista";
  $("pantalla-pagos").hidden = pantalla !== "pagos";
  $("menu").hidden = pantalla === "login";
  cerrarMenu();
  document.querySelectorAll("#menu [data-pantalla]").forEach((b) => b.classList.toggle("activo", b.dataset.pantalla === pantalla));
  window.scrollTo(0, 0);
  // Versión 5: los desplegables arrancan siempre cerrados
  const p = $("pantalla-" + pantalla);
  if (p) p.querySelectorAll("details").forEach((d) => { d.open = false; });
  if (pantalla === "carga") cargarDisponible();
  if (pantalla === "ciclo") abrirCiclo();
  if (pantalla === "inicio") abrirInicio();
  if (pantalla === "semanal") abrirSemanal();
  if (pantalla === "cuotas") abrirCuotas();
  if (pantalla === "analisis") abrirAnalisis();
  if (pantalla === "analista") abrirAnalista();
  if (pantalla === "pagos") abrirPagos();
}

// Cualquier botón con data-pantalla lleva a esa pantalla (menú, atajos, tarjeta de la dona)
document.addEventListener("click", (e) => {
  const boton = e.target.closest("[data-pantalla]");
  if (boton) mostrar(boton.dataset.pantalla);
});

// Menú lateral: se abre con las tres rayitas y se cierra tocando afuera, la cruz o Escape
function abrirMenu() {
  $("cajon").hidden = false;
  $("velo").hidden = false;
  document.querySelectorAll("[aria-controls=cajon]").forEach((b) => b.setAttribute("aria-expanded", "true"));
  requestAnimationFrame(() => document.body.classList.add("menu-abierto"));
  ($("cajon").querySelector(".activo") || $("cajon").querySelector("button")).focus({ preventScroll: true });
}
function cerrarMenu() {
  if ($("cajon").hidden) return;
  document.body.classList.remove("menu-abierto");
  document.querySelectorAll("[aria-controls=cajon]").forEach((b) => b.setAttribute("aria-expanded", "false"));
  $("cajon").hidden = true;
  $("velo").hidden = true;
}
document.querySelectorAll(".hambur").forEach((b) => b.addEventListener("click", abrirMenu));
$("velo").addEventListener("click", cerrarMenu);
document.querySelector(".cerrar-cajon").addEventListener("click", cerrarMenu);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { cerrarMenu(); cerrarGlobos(); } });

// Versión 6: botoncito "i" que abre un globo con la explicación (en vez del texto gris fijo).
// El globo es el elemento .globo que está en el mismo bloque que el botón.
function cerrarGlobos(menos) {
  document.querySelectorAll(".info[aria-expanded=true]").forEach((b) => {
    if (b === menos) return;
    b.setAttribute("aria-expanded", "false");
    b.closest("span").parentElement.querySelector(".globo").hidden = true;
  });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".info");
  cerrarGlobos(b);
  if (!b) return;
  e.stopPropagation();
  const globo = b.closest("span").parentElement.querySelector(".globo");
  const abrir = b.getAttribute("aria-expanded") !== "true";
  b.setAttribute("aria-expanded", String(abrir));
  globo.hidden = !abrir;
}, true);

function mensaje(texto, tipo) {
  const p = $("carga-mensaje");
  p.textContent = texto;
  p.className = "mensaje " + (tipo || "");
  p.hidden = false;
}

// ------------------------------------------------------------- login

$("form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").hidden = true;
  const { error } = await db.auth.signInWithPassword({
    email: $("login-mail").value.trim(),
    password: $("login-clave").value,
  });
  if (error) {
    $("login-error").textContent = "No pude entrar: revisá el mail y la contraseña.";
    $("login-error").hidden = false;
    return;
  }
  iniciar();
});

$("boton-salir").addEventListener("click", async () => {
  await db.auth.signOut();
  mostrar("login");
});

// ------------------------------------------------------------- listas

let categoriasActivas = []; // [{nombre, emoji}] para el buscador
let emojis = {};            // nombre → emoji, para mostrar en todas las pantallas

// "🛒 Super Comida" (o solo el nombre si no tiene emoji)
function conEmoji(nombre) {
  return (emojis[nombre] ? emojis[nombre] + " " : "") + nombre;
}

async function cargarListas() {
  const [cats, metodos] = await Promise.all([
    db.from("categorias").select("*").order("nombre"),
    db.from("metodos_pago").select("nombre").eq("activo", true).order("nombre"),
  ]);
  if (cats.error || metodos.error) {
    mensaje("No pude leer las categorías. ¿Corriste el paso 4 en Supabase?", "error");
    return;
  }
  emojis = Object.fromEntries(cats.data.filter((c) => c.emoji).map((c) => [c.nombre, c.emoji]));
  categoriasActivas = cats.data.filter((c) => c.activa);
  dibujarOpcionesCategoria();
  // Si estaba elegida antes de leer los emojis, se muestra con su emoji
  if ($("categoria").value) $("categoria-buscar").value = conEmoji($("categoria").value);
  // Fijos: botones con cada método (ninguno elegido de entrada)
  $("metodo-opciones").innerHTML = metodos.data.map((m, i) => `
    <input type="radio" name="metodo" id="metodo-${i}" value="${escapar(m.nombre)}">
    <label for="metodo-${i}">${escapar(m.nombre)}</label>`).join("");
  ponerMetodo($("metodo-pago").value);
}

// ------------------------------------------------------------- método de pago
// Versión 5 (corrección): un variable se paga solo con Débito; un fijo
// elige entre BBVA, Mercado Crédito o Débito. Un ingreso no lleva método.
const METODO_VARIABLE = "Débito";

function ponerMetodo(nombre) {
  $("metodo-pago").value = nombre || "";
  document.querySelectorAll('input[name="metodo"]').forEach((r) => { r.checked = r.value === nombre; });
}

function actualizarMetodo() {
  const gasto = valorDe("tipo") === "Gasto";
  const fijo = valorDe("fijo-variable") === "Fijo";
  $("metodo-variable").hidden = !gasto || fijo;
  $("metodo-opciones").closest("fieldset").querySelector(".etiqueta").hidden = !gasto;
  $("metodo-opciones").hidden = !gasto;
  $("metodo-opciones").classList.remove("invalido");
  if (!gasto) ponerMetodo("");
  else if (!fijo) {
    // Un variable que ya tenía otro método (cargado antes) lo conserva al editarlo
    if (!(editandoId && $("metodo-pago").value)) ponerMetodo(METODO_VARIABLE);
    $("metodo-variable").querySelector("b").textContent = $("metodo-pago").value;
  } else if (!document.querySelector('input[name="metodo"]:checked')) {
    $("metodo-pago").value = "";
  }
}

$("metodo-opciones").addEventListener("change", (e) => {
  if (e.target.name === "metodo") ponerMetodo(e.target.value);
  $("metodo-opciones").classList.remove("invalido");
});

// ------------------------------------------------------------- buscador de categorías

// Sin tildes ni mayúsculas: "salud" encuentra "Salud", "educacion" encuentra "Educación"
function normalizar(t) {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function elegirCategoria(nombre) {
  $("categoria").value = nombre || "";
  $("categoria-buscar").value = nombre ? conEmoji(nombre) : "";
  cerrarDesplegable();
}

// Versión 6: la lista de categorías es un desplegable. Se abre con la flechita
// (muestra todas) o al escribir (muestra las que coinciden), y se cierra al elegir.
function abrirDesplegable(todas) {
  const cont = $("categoria-opciones");
  const q = todas ? "" : normalizar($("categoria-buscar").value);
  const elegida = $("categoria").value;
  const filtradas = categoriasActivas.filter((c) => !q || normalizar(c.nombre).includes(q));
  cont.innerHTML = filtradas.length
    ? filtradas.map((c) => `<button type="button" class="opcion${c.nombre === elegida ? " elegida" : ""}" role="option" aria-selected="${c.nombre === elegida}" data-nombre="${escapar(c.nombre)}">${escapar(conEmoji(c.nombre))}</button>`).join("")
    : '<span class="vacio">No hay ninguna con ese nombre. Podés crearla en Presupuesto → Categorías.</span>';
  cont.hidden = false;
  document.querySelectorAll("[aria-controls=categoria-opciones]").forEach((x) => x.setAttribute("aria-expanded", "true"));
}
function cerrarDesplegable() {
  $("categoria-opciones").hidden = true;
  document.querySelectorAll("[aria-controls=categoria-opciones]").forEach((x) => x.setAttribute("aria-expanded", "false"));
}
// Compatibilidad: otras pantallas llaman a esta función al cargar las categorías
function dibujarOpcionesCategoria() {
  if (!$("categoria-opciones").hidden) abrirDesplegable(false);
}

$("categoria-buscar").addEventListener("input", () => {
  $("categoria").value = ""; // escribir de nuevo borra la elección
  abrirDesplegable(false);
});
$("categoria-buscar").addEventListener("focus", () => $("categoria-buscar").select());
$("categoria-buscar").addEventListener("keydown", (e) => {
  // Enter elige la primera opción de la lista
  if (e.key !== "Enter") return;
  e.preventDefault();
  const primera = $("categoria-opciones").querySelector(".opcion");
  if (!$("categoria-opciones").hidden && primera) elegirCategoria(primera.dataset.nombre);
});
$("categoria-desplegar").addEventListener("click", () => {
  if ($("categoria-opciones").hidden) abrirDesplegable(true);
  else cerrarDesplegable();
});
$("categoria-opciones").addEventListener("click", (e) => {
  const op = e.target.closest(".opcion");
  if (op) elegirCategoria(op.dataset.nombre);
});
// Tocar afuera cierra la lista (y si quedó texto a medio escribir sin elegir, se borra)
document.addEventListener("click", (e) => {
  if ($("categoria-opciones").hidden || e.target.closest(".campo-categoria")) return;
  cerrarDesplegable();
  if (!$("categoria").value) $("categoria-buscar").value = "";
});

function escapar(t) {
  const d = document.createElement("div");
  d.textContent = t;
  return d.innerHTML;
}

// ------------------------------------------------------------- formulario

// El monto se muestra como se va a guardar, mientras lo escribís
function actualizarVistaMonto() {
  const texto = $("monto").value;
  const n = leerMonto(texto);
  const vista = $("monto-vista");
  if (texto.trim() === "") {
    vista.textContent = "";
    vista.className = "vista-previa";
  } else if (n === null) {
    vista.textContent = esCuenta(texto)
      ? "La cuenta no cierra. Revisá los números y los signos."
      : "No entiendo ese monto. Probá con 6,99 o 1500";
    vista.className = "vista-previa error";
  } else {
    vista.textContent = (esCuenta(texto) ? "= " : "Se guarda: ") + formatearMonto(n, valorDe("divisa"));
    vista.className = "vista-previa ok";
  }
}

// Botones de la calculadora: agregan el signo donde está el cursor
document.querySelector(".operaciones").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-op]");
  if (!b) return;
  const campo = $("monto");
  if (b.dataset.op === "borrar") campo.value = campo.value.slice(0, -1);
  else campo.value = campo.value.replace(/\s*$/, "") + " " + b.dataset.op + " ";
  actualizarVistaMonto();
  campo.focus();
});
$("monto").addEventListener("input", () => { actualizarVistaMonto(); actualizarVistaCuotas(); });
document.querySelectorAll('input[name="divisa"]').forEach((r) => r.addEventListener("change", actualizarVistaMonto));

// Variable (un pago) o Fijo. Un fijo se repite o es en cuotas:
// en cuotas pide la cantidad y calcula el último pago.
function enCuotas() {
  return valorDe("fijo-variable") === "Fijo" && valorDe("modalidad") === "Cuota";
}

function actualizarBloqueFijo() {
  const fijo = valorDe("fijo-variable") === "Fijo";
  const cambioAFijo = fijo && $("bloque-fijo").hidden;
  $("bloque-fijo").hidden = !fijo;
  $("bloque-anticipado").hidden = !fijo;
  // Al pasar de Variable a Fijo, el método se elige de nuevo
  if (cambioAFijo && !editandoId) ponerMetodo("");
  actualizarMetodo();
  const cuotas = enCuotas();
  $("bloque-cuotas").hidden = !cuotas;
  $("etiqueta-fecha").firstChild.textContent = cuotas ? "Primera cuota" : "Fecha";
  actualizarColorTipo();
  actualizarVistaCuotas();
}
document.querySelectorAll('input[name="fijo-variable"], input[name="modalidad"], input[name="tipo"]')
  .forEach((r) => r.addEventListener("change", actualizarBloqueFijo));

// Versión 6: Ingreso usa otro lila (más claro) para distinguirlo de Gasto a simple vista
function actualizarColorTipo() {
  $("form-carga").classList.toggle("modo-ingreso", valorDe("tipo") === "Ingreso");
}
document.querySelectorAll('input[name="tipo"]').forEach((r) => r.addEventListener("change", actualizarColorTipo));

function cantidadCuotas() {
  const n = Number(String($("cant-cuotas").value).trim());
  return Number.isInteger(n) && n >= 1 && n <= 120 ? n : null;
}

// Cuánto se guarda por cuota (si escribiste el total, se divide)
function montoPorCuota(monto, n) {
  return valorDe("monto-es") === "total" ? Math.round((monto / n) * 100) / 100 : monto;
}

function actualizarVistaCuotas() {
  const v = $("cuotas-vista");
  if (!enCuotas()) { v.textContent = ""; return; }
  const n = cantidadCuotas(), monto = leerMonto($("monto").value), fin = $("fecha-fin").value;
  if (!n || !fin) {
    v.textContent = "Poné cuántas cuotas son y se calcula el último pago.";
    v.className = "vista-previa";
    return;
  }
  const cuanto = monto === null ? "" : ` de ${formatearMonto(montoPorCuota(monto, n), valorDe("divisa"))}`;
  v.textContent = `${n} cuota${n === 1 ? "" : "s"}${cuanto}. La última se paga el ${fechaLarga(fin)}.`;
  v.className = "vista-previa ok";
}

// Escribís la cantidad → se calcula el último pago (y al revés)
$("cant-cuotas").addEventListener("input", () => {
  const n = cantidadCuotas();
  if (n && $("fecha-inicio").value) $("fecha-fin").value = sumarMeses($("fecha-inicio").value, n - 1);
  actualizarVistaCuotas();
});
$("fecha-fin").addEventListener("change", () => {
  const ini = $("fecha-inicio").value, fin = $("fecha-fin").value;
  if (ini && fin && fin >= ini) $("cant-cuotas").value = mesesEntre(ini, fin) + 1;
  actualizarVistaCuotas();
});
$("fecha-inicio").addEventListener("change", () => {
  const n = cantidadCuotas();
  if (enCuotas() && n && $("fecha-inicio").value) $("fecha-fin").value = sumarMeses($("fecha-inicio").value, n - 1);
  actualizarVistaCuotas();
});
document.querySelectorAll('input[name="monto-es"]').forEach((r) => r.addEventListener("change", actualizarVistaCuotas));

// Ingresos: no tienen método de pago ni son "esenciales" en el mismo sentido,
// pero se dejan editables. Solo se elige la categoría Ingreso si existe.
$("tipo-ingreso").addEventListener("change", () => {
  if (categoriasActivas.some((c) => c.nombre === "Ingreso")) elegirCategoria("Ingreso");
});

$("form-carga").addEventListener("submit", async (e) => {
  e.preventDefault();
  const montoEscrito = leerMonto($("monto").value);
  const fv = valorDe("fijo-variable");
  const cuotas = enCuotas();
  const modalidad = fv === "Variable" ? null : cuotas ? "Cuota" : "Recurrente";
  const fechaInicio = $("fecha-inicio").value;
  // Un fijo recurrente cancelado conserva su último pago al editarlo
  const fechaFin = cuotas ? $("fecha-fin").value : modalidad === "Recurrente" ? finRecurrente : null;
  const n = cantidadCuotas();
  const tipo = valorDe("tipo");

  // Controles antes de mandar nada
  if (montoEscrito === null) return mensaje("Falta el monto o no se entiende.", "error");
  if (!$("detalle").value.trim()) return mensaje("Falta el detalle.", "error");
  if (!$("categoria").value) return mensaje("Falta elegir la categoría.", "error");
  if (!fechaInicio) return mensaje("Falta la fecha.", "error");
  if (cuotas && !n) return mensaje("Falta cuántas cuotas son.", "error");
  if (cuotas && !fechaFin) return mensaje("Falta la fecha del último pago.", "error");
  if (fechaFin && fechaFin < fechaInicio) return mensaje("El último pago no puede ser antes de la primera cuota.", "error");
  if (tipo === "Gasto" && !$("metodo-pago").value) {
    $("metodo-opciones").classList.add("invalido");
    $("metodo-opciones").scrollIntoView({ behavior: "smooth", block: "center" });
    return mensaje("Falta el método de pago: tocá con qué lo pagás.", "error");
  }
  const monto = cuotas ? montoPorCuota(montoEscrito, n) : montoEscrito;

  $("boton-guardar").disabled = true;
  const editando = editandoId;
  const fila = {
    tipo,
    monto,
    divisa: valorDe("divisa"),
    detalle: $("detalle").value.trim(),
    categoria: $("categoria").value,
    fijo_variable: fv,
    modalidad,
    metodo_pago: $("metodo-pago").value || null,
    fecha_inicio: fechaInicio,
    fecha_fin: fechaFin,
    esencial: $("esencial").checked,
    pago_anticipado: fv === "Fijo" && $("pago-anticipado").checked, // versión 10
  };
  const { error } = editando
    ? await db.from("movimientos").update(fila).eq("id", editando)
    : await db.from("movimientos").insert(fila);
  $("boton-guardar").disabled = false;

  if (error) {
    mensaje("No se guardó: " + error.message, "error");
    return;
  }
  if (editando) salirDeEdicion();
  mensaje(`${editando ? "Cambios guardados" : "Guardado"}: ${fila.detalle.trim()}, ${formatearMonto(monto, fila.divisa)}` +
    (cuotas ? ` por cuota, ${n} cuotas` : ""), "ok");
  // Se limpia lo que cambia de un gasto a otro; tipo, categoría y método quedan
  $("monto").value = "";
  $("detalle").value = "";
  if (cuotas) { $("cant-cuotas").value = ""; $("fecha-fin").value = ""; }
  actualizarVistaMonto();
  actualizarVistaCuotas();
  cargarUltimos();
  cargarDisponible();
  $("monto").focus();
});

// ------------------------------------------------------------- disponible

// Versión 6: el Disponible del ciclo en curso (el mismo número que en Inicio)
async function cargarDisponible() {
  const { data, error } = await db.from("resumen_ciclo")
    .select("me_queda, en_curso, fecha_inicio")
    .order("fecha_inicio", { ascending: false });
  const el = $("carga-disponible");
  if (error || !data.length) { el.textContent = "Sin datos"; el.className = "sin-datos"; return; }
  const x = data.find((r) => r.en_curso) || data[0];
  ponerNumero("carga-disponible", x.me_queda, "Sin datos");
}

// ------------------------------------------------------------- últimos

let cuantosUltimos = 10;

// Versión 6: tacho de basura (rojo por CSS) en vez de la cruz
const TACHO = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

// Encabezado de cada día: "Hoy", "Ayer" o "jueves 3/12" (con año si no es este)
function tituloDia(iso) {
  if (iso === hoy()) return "Hoy";
  if (iso === sumarDias(hoy(), -1)) return "Ayer";
  const d = new Date(iso + "T12:00:00");
  const dia = d.toLocaleDateString("es-AR", { weekday: "long" });
  const [a, m, dd] = iso.split("-");
  return `${dia.charAt(0).toUpperCase() + dia.slice(1)} ${Number(dd)}/${Number(m)}${a === hoy().slice(0, 4) ? "" : "/" + a}`;
}

// Versión 6: "Cargados hoy", "Cargados el jueves 3/12", "Gastos de ayer", "Gastos del jueves 3/12"
function tituloGrupo(iso, porFecha) {
  const t = tituloDia(iso);
  const relativo = t === "Hoy" || t === "Ayer";
  const dia = relativo ? t.toLowerCase() : t.charAt(0).toLowerCase() + t.slice(1);
  if (porFecha) return relativo ? `Gastos de ${dia}` : `Gastos del ${dia}`;
  return relativo ? `Cargados ${dia}` : `Cargados el ${dia}`;
}

// Día en que lo cargaste, en hora argentina
function diaDeCarga(marca) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(marca));
}

async function cargarUltimos() {
  const { data, error } = await db
    .from("movimientos")
    .select("id, detalle, monto, divisa, categoria, fecha_inicio, marca_temporal")
    .order(valorDe("orden-ultimos") === "fecha" ? "fecha_inicio" : "marca_temporal", { ascending: false })
    .order("id", { ascending: false })
    .limit(cuantosUltimos);
  const ul = $("lista-ultimos");
  if (error) {
    ul.innerHTML = '<li class="vacio">No pude leer los últimos movimientos.</li>';
    return;
  }
  if (!data.length) {
    ul.innerHTML = '<li class="vacio">Sin datos todavía.</li>';
    return;
  }
  $("boton-ver-mas").hidden = data.length < cuantosUltimos;
  // Versión 5: primero la fecha y debajo todo lo de ese día
  const porFecha = valorDe("orden-ultimos") === "fecha";
  $("ayuda-orden").textContent = porFecha
    ? "Agrupados por el día del gasto. Tocá uno para editarlo."
    : "Agrupados por el día en que los cargaste. Tocá uno para editarlo.";
  const dias = [];
  data.forEach((m) => {
    const dia = porFecha ? m.fecha_inicio : diaDeCarga(m.marca_temporal);
    if (!dias.length || dias[dias.length - 1].dia !== dia) dias.push({ dia, items: [] });
    dias[dias.length - 1].items.push(m);
  });
  ul.innerHTML = dias.map(({ dia, items }) => `
    <li class="dia">
      <span>${tituloGrupo(dia, porFecha)}</span>
      <small>${items.length} movimiento${items.length === 1 ? "" : "s"}</small>
    </li>` + items.map((m) => `
    <li class="${m.id === editandoId ? "elegida" : ""}">
      <div class="crece editable" data-id="${m.id}" role="button" tabindex="0">
        <strong>${escapar(m.detalle)}</strong>
        <small>${escapar(conEmoji(m.categoria))}${porFecha ? "" : " · gasto del " + (m.fecha_inicio.slice(0, 4) === hoy().slice(0, 4) ? fechaCorta(m.fecha_inicio) : fechaLarga(m.fecha_inicio))}</small>
      </div>
      <span class="importe">${formatearMonto(Number(m.monto), m.divisa)}</span>
      <button type="button" class="boton-borrar" data-id="${m.id}" aria-label="Borrar ${escapar(m.detalle)}">${TACHO}</button>
    </li>`).join("")).join("");
}

// Ordenar por cuándo lo cargaste o por la fecha del gasto
document.querySelectorAll('input[name="orden-ultimos"]').forEach((r) => r.addEventListener("change", () => {
  cuantosUltimos = 10;
  cargarUltimos();
}));

$("boton-ver-mas").addEventListener("click", () => {
  cuantosUltimos += 15;
  cargarUltimos();
});

$("lista-ultimos").addEventListener("click", async (e) => {
  const editar = e.target.closest(".editable");
  if (editar) return editarMovimiento(Number(editar.dataset.id));
  const boton = e.target.closest(".boton-borrar");
  if (!boton) return;
  const nombre = boton.closest("li").querySelector("strong").textContent;
  if (!confirm(`¿Borrar "${nombre}"? No se puede deshacer.`)) return;
  const { error } = await db.from("movimientos").delete().eq("id", Number(boton.dataset.id));
  if (error) return mensaje("No se borró: " + error.message, "error");
  if (Number(boton.dataset.id) === editandoId) salirDeEdicion();
  mensaje(`Borrado: ${nombre}`, "ok");
  cargarUltimos();
});

$("lista-ultimos").addEventListener("keydown", (e) => {
  const editar = e.target.closest(".editable");
  if (editar && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); editarMovimiento(Number(editar.dataset.id)); }
});

// ------------------------------------------------------------- editar

// Editar usa el mismo formulario de carga: se llena con el movimiento
// y "Guardar" pasa a guardar los cambios en vez de crear uno nuevo.
let editandoId = null;
let finRecurrente = null; // último pago de un fijo recurrente que estás editando

function marcarRadio(nombre, valor) {
  const r = document.querySelector(`input[name="${nombre}"][value="${valor}"]`);
  if (r) r.checked = true;
}

async function editarMovimiento(id) {
  const { data, error } = await db.from("movimientos").select("*").eq("id", id).limit(1);
  if (error || !data.length) return mensaje("No pude abrir ese movimiento.", "error");
  const m = data[0];
  editandoId = id;
  marcarRadio("tipo", m.tipo);
  marcarRadio("divisa", m.divisa);
  const cuota = m.fijo_variable === "Fijo" && m.modalidad === "Cuota";
  marcarRadio("fijo-variable", m.fijo_variable);
  marcarRadio("modalidad", cuota ? "Cuota" : "Recurrente");
  marcarRadio("monto-es", "cuota");
  finRecurrente = m.fijo_variable === "Fijo" && !cuota ? m.fecha_fin : null;
  $("monto").value = Number(m.monto).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  $("detalle").value = m.detalle;
  elegirCategoria(m.categoria); // sirve aunque la categoría esté desactivada
  ponerMetodo(m.metodo_pago || "");
  $("fecha-inicio").value = m.fecha_inicio;
  $("fecha-fin").value = cuota ? m.fecha_fin || "" : "";
  $("cant-cuotas").value = cuota && m.fecha_fin ? mesesEntre(m.fecha_inicio, m.fecha_fin) + 1 : "";
  $("esencial").checked = !!m.esencial;
  $("pago-anticipado").checked = !!m.pago_anticipado;
  actualizarBloqueFijo();
  actualizarVistaMonto();
  $("boton-guardar").textContent = "Guardar cambios";
  $("boton-cancelar-edicion").hidden = false;
  $("aviso-edicion").textContent = m.fijo_variable === "Fijo"
    ? `Editando: ${m.detalle}. Ojo: cambiar el monto acá cambia todos los meses. Para un aumento desde ahora, usá Presupuesto → Tus fijos.` +
      (cuota ? " El monto es por cuota." : "")
    : `Editando: ${m.detalle}`;
  $("aviso-edicion").hidden = false;
  $("carga-mensaje").hidden = true;
  document.querySelectorAll("#lista-ultimos li").forEach((li) =>
    li.classList.toggle("elegida", li.querySelector(".editable")?.dataset.id === String(id)));
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Versión 5: deja el formulario listo para cargar un ex fijo como variable
function precargarVariable(f, monto) {
  salirDeEdicion();
  marcarRadio("tipo", "Gasto");
  marcarRadio("divisa", f.divisa);
  $("monto").value = Number(monto).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  $("detalle").value = f.detalle;
  elegirCategoria(f.categoria);
  actualizarBloqueFijo();
  actualizarVistaMonto();
  mensaje(`Revisá el monto y la fecha de ${f.detalle} y tocá Guardar.`, "ok");
}

function salirDeEdicion() {
  editandoId = null;
  $("boton-guardar").textContent = "Guardar";
  $("boton-cancelar-edicion").hidden = true;
  $("aviso-edicion").hidden = true;
  $("metodo-opciones").classList.remove("invalido");
  $("monto").value = "";
  $("detalle").value = "";
  $("fecha-inicio").value = hoy();
  $("fecha-fin").value = "";
  $("cant-cuotas").value = "";
  finRecurrente = null;
  marcarRadio("fijo-variable", "Variable");
  marcarRadio("modalidad", "Recurrente");
  marcarRadio("monto-es", "cuota");
  $("esencial").checked = false;
  $("pago-anticipado").checked = false;
  actualizarBloqueFijo();
  actualizarVistaMonto();
  document.querySelectorAll("#lista-ultimos li.elegida").forEach((li) => li.classList.remove("elegida"));
}

$("boton-cancelar-edicion").addEventListener("click", () => {
  salirDeEdicion();
  $("carga-mensaje").hidden = true;
});

// ------------------------------------------------------------- arranque

async function iniciar() {
  mostrar("carga");
  $("fecha-inicio").value = hoy();
  actualizarBloqueFijo();
  await cargarListas();
  cargarUltimos();
}

(async () => {
  const { data } = await db.auth.getSession();
  if (data.session) iniciar();
  else mostrar("login");
})();
