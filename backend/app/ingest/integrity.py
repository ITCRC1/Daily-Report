"""Parser del Excel Integrity (mayor del día).

Portado de reference/auditoria.py. Sin pandas.
- find_sheet(): identifica la hoja del mayor por su ENCABEZADO.
- parse_integrity_lines(): líneas crudas (grano de stg_integrity_line).
- aggregate_lines(): agrega por TCode (int_cr/int_db) para la reconciliación.
- parse_integrity(): atajo lines -> aggregate (compatibilidad).

TCode = regex `TCode(?:\\s+CXC)?:\\s*(\\d+)` sobre 'Referencia'.
Columnas USD reales: 'Créditos Dol' / 'Débitos Dol' (NO 'Col').

Ni el nombre de la hoja ni la fila del encabezado se dan por fijos: el reporte
se llamó 'Datos' y pasó a 'Asiento' (2026-08-27) sin avisar, y la fila 8 es una
convención del emisor, no un contrato. Ambos se detectan por contenido — el
mismo criterio que usa la ingesta para clasificar los archivos (§2.8).
"""
from __future__ import annotations

import re
from pathlib import Path

from openpyxl import load_workbook

TCODE_RE = re.compile(r"TCode(?:\s+CXC)?:\s*(\d+)")
# Formato nuevo (visto el 2026-12-09): el TCode se mudó de 'Referencia' —que
# ahora trae la fecha— a 'Detalle', y en tres formas distintas:
#   "2164 - Rest Terra Kit  Diner Wine"         -> un codigo
#   "1000 FVR2 - TA - RETAIL-TRANSIENT-DELUXE"  -> un codigo + codigo de tarifa
#   "Opera 3400, 3402, 3403, 3407, 3411, 3670"  -> VARIOS en un solo monto
DET_UNO_RE = re.compile(r"^\s*(\d{4})\b")
DET_VARIOS_RE = re.compile(r"^\s*Opera\s+([\d,\s]+?)\s*$", re.IGNORECASE)
_CUATRO = re.compile(r"\d{4}")
# Columnas que identifican al mayor. Si están las dos, es la hoja correcta.
HEADER_HINTS = ("cuenta", "referencia")
HEADER_SCAN = 25  # cuántas filas mirar buscando el encabezado

_ACENTOS = str.maketrans("áéíóúüÁÉÍÓÚÜ", "aeiouuAEIOUU")


def norm(s) -> str:
    """Nombre de columna comparable: sin acentos, sin may/min, sin bordes.

    ⚠️ El emisor pasó el encabezado de 'Cuenta' a 'CUENTA' (2026-12-09) y la
    ingesta dejó de reconocer el archivo: `find_sheet` devolvía None y el .xlsx
    ni siquiera se clasificaba como Integrity — el día entero no se podía subir.
    Comparar el texto crudo ya falló tres veces: con el nombre de la hoja, con
    la fila del encabezado y ahora con las mayúsculas. Lo estable son las
    PALABRAS, no cómo vengan escritas."""
    return str(s or "").strip().translate(_ACENTOS).lower()


def _header_index(rows: list[list]) -> int | None:
    """Fila del encabezado, ubicada por sus nombres de columna."""
    for i, r in enumerate(rows[:HEADER_SCAN]):
        vals = {norm(c) for c in r if c is not None}
        if all(h in vals for h in HEADER_HINTS):
            return i
    return None


def _columnas_de_importe(header: list[str]) -> dict[str, int]:
    """Ubica las 4 columnas de plata por SIGNIFICADO, no por nombre exacto.

    ⚠️ Van cuatro veces que el emisor le cambia el nombre a estas columnas, y
    cada vez el día entra con TODO en cero -- se lee la cuenta, el detalle y el
    TCode, y no se lee un centavo. Cuadra, porque cero contra cero cuadra.
    Por eso no se compara contra una lista de nombres: se busca el LADO del
    asiento y la MONEDA, que es lo único que no puede cambiar sin que la
    columna deje de ser lo que es.

        'Débitos Dol'       (hasta nov-2026)
        'DÉBITOS DOL'       (desde el 09-dic, en mayúsculas)
        'DÉBITO DÓLARES'    (desde el 29-dic, singular y moneda completa)

    'DÉBITO NATIVO' se descarta a propósito: es la moneda del documento, no
    colones ni dólares, y confundirla mete el monto en la columna equivocada.
    """
    LADO = (("deb", ("debito", "debe")), ("cred", ("credito", "haber")))
    MONEDA = (("usd", ("dolar", "dol", "usd")), ("col", ("colon", "col", "crc")))
    mapa: dict[str, int] = {}
    for i, h in enumerate(header):
        if "nativo" in h:
            continue
        lado = next((k for k, pal in LADO if any(p in h for p in pal)), None)
        if lado is None:
            continue
        moneda = next((k for k, pal in MONEDA if any(p in h for p in pal)), None)
        if moneda is None:
            continue
        mapa.setdefault(f"{lado}_{moneda}", i)
    return mapa


def find_sheet(wb) -> str | None:
    """Nombre de la hoja del mayor dentro de un workbook ya abierto, o None.

    Lo usa también la clasificación de la ingesta para decidir si un .xlsx es
    un Integrity, sin depender de cómo se llame la hoja ni el archivo."""
    for name in wb.sheetnames:
        rows = []
        for i, r in enumerate(wb[name].iter_rows(values_only=True)):
            rows.append(list(r))
            if i >= HEADER_SCAN:
                break
        if _header_index(rows) is not None:
            return name
    return None


def _tcodes(ref, detalle) -> list[str]:
    """Los TCodes de Opera que explica esta línea del mayor, en orden.

    Vacía si la línea no liga a ninguno (la contrapartida: 'Cuenta puente',
    'Anticipos aplicados'). Con MÁS DE UNO, el monto de la línea cubre a todos
    juntos y NO se puede repartir — ver `tcode` en parse_integrity_lines()."""
    if ref is not None:
        m = TCODE_RE.search(str(ref))      # formato viejo: "TCode: 1000"
        if m:
            return [m.group(1)]
    det = str(detalle or "")
    m = DET_VARIOS_RE.match(det)           # "Opera 3400, 3402, 3403"
    if m:
        return _CUATRO.findall(m.group(1))
    m = DET_UNO_RE.match(det)              # "2164 - ..." / "1000 FVR - ..."
    if m:
        return [m.group(1)]
    return []


def _tcode(ref, detalle=None) -> str | None:
    """Compatibilidad: el único TCode de la línea, o None si no hay o hay varios."""
    tc = _tcodes(ref, detalle)
    return tc[0] if len(tc) == 1 else None


def _num(v) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def parse_integrity_lines(path: str | Path, sheet: str | None = None) -> list[dict]:
    """Líneas crudas del mayor (una por asiento), con tcode parseado de Referencia.

    `sheet=None` (lo normal) detecta la hoja sola."""
    wb = load_workbook(path, read_only=True, data_only=True)
    hoja = sheet or find_sheet(wb)
    if hoja is None or hoja not in wb.sheetnames:
        wb.close()
        return []
    rows = [list(r) for r in wb[hoja].iter_rows(values_only=True)]
    wb.close()
    hdr = _header_index(rows)
    if hdr is None or len(rows) <= hdr:
        return []
    # El mapa de columnas va NORMALIZADO: el emisor escribe 'Cuenta' o
    # 'CUENTA', 'Débitos Dol' o 'DÉBITOS DOL', según el día. Si se compara
    # crudo, cada lookup devuelve None y el archivo entra con todo en cero —
    # un fallo mudo: carga bien, cuadra en cero, y nadie se entera.
    header = [norm(c) for c in rows[hdr]]
    col = {n: i for i, n in enumerate(header)}

    def cell(r, name):
        i = col.get(norm(name))
        return r[i] if i is not None and i < len(r) else None

    imp = _columnas_de_importe(header)

    def monto(r, clave):
        i = imp.get(clave)
        return _num(r[i]) if i is not None and i < len(r) else 0.0

    out = []
    for r in rows[hdr + 1:]:
        if not any(c not in (None, "") for c in r):
            continue
        cuenta = cell(r, "Cuenta")
        if cuenta is None:
            continue
        out.append({
            "cuenta": str(cuenta).strip(),
            "nombre_cuenta": (str(cell(r, "Nombre cuenta")).strip()
                              if cell(r, "Nombre cuenta") else None),
            "centro_costo": (str(cell(r, "Centro de costo")).strip()
                             if cell(r, "Centro de costo") else None),
            "referencia": (str(cell(r, "Referencia")).strip()
                           if cell(r, "Referencia") else None),
            "detalle": str(cell(r, "Detalle")).strip() if cell(r, "Detalle") else None,
            "moneda_fuente": str(cell(r, "Moneda")).strip() if cell(r, "Moneda") else None,
            "tc": _num(cell(r, "T.C.")) or None,
            "deb_col": monto(r, "deb_col"),
            "cred_col": monto(r, "cred_col"),
            "deb_usd": monto(r, "deb_usd"),
            "cred_usd": monto(r, "cred_usd"),
            # `tcode` queda en None cuando la línea trae VARIOS códigos: el
            # monto es uno solo para todos y repartirlo sería inventar el dato
            # que la auditoría existe para encontrar. La lista completa va en
            # `tcodes`, y el texto original queda en `detalle`.
            "tcode": _tcode(cell(r, "Referencia"), cell(r, "Detalle")),
            "tcodes": _tcodes(cell(r, "Referencia"), cell(r, "Detalle")),
        })
    return out


def aggregate_lines(lines: list[dict]) -> list[dict]:
    """Agrega líneas por tcode (solo las que tienen tcode): int_cr, int_db, cuenta, nombre, tc."""
    agg: dict[str, dict] = {}
    for ln in lines:
        tc = ln.get("tcode")
        if not tc:
            continue
        a = agg.setdefault(tc, {
            "tcode": tc, "int_cr": 0.0, "int_db": 0.0,
            "cuentas": set(), "nombres": set(), "tc": None,
        })
        a["int_cr"] += ln["cred_usd"]
        a["int_db"] += ln["deb_usd"]
        if ln.get("cuenta"):
            a["cuentas"].add(ln["cuenta"])
        if ln.get("nombre_cuenta"):
            a["nombres"].add(ln["nombre_cuenta"])
        if a["tc"] is None:
            a["tc"] = ln.get("tc")
    return [{
        "tcode": a["tcode"],
        "int_cr": round(a["int_cr"], 2),
        "int_db": round(a["int_db"], 2),
        "cuenta": " | ".join(sorted(a["cuentas"])),
        "nombre": " | ".join(sorted(a["nombres"])),
        "tc": a["tc"],
    } for a in agg.values()]


def parse_integrity(path: str | Path, sheet: str | None = None) -> list[dict]:
    """Compatibilidad: líneas crudas -> agregado por tcode."""
    return aggregate_lines(parse_integrity_lines(path, sheet))
