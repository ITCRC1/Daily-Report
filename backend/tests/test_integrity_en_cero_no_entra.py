"""Un mayor con líneas y sin montos no entra.

2026-12-29. El emisor cambió el nombre de las columnas de importe. El archivo
se reconoció, la hoja se encontró, y las 119 líneas entraron con cuenta,
nombre de cuenta, referencia, detalle y TCode CORRECTOS -- y todos los montos
en cero, porque cada lookup de importe devolvió None.

Cargó limpio. Cuadró, porque cero contra cero cuadra. El único síntoma fue el
Tab 3 en $0,00 y una auditoría con 51 discrepancias y 0 conformes, que no
apuntan a la causa. El día quedó adentro con cara de completo, que es peor que
no haberlo cargado.

El portón ya exigía líneas. Faltaba exigir MONTOS: un asiento sin importe no
es un asiento.
"""
from io import BytesIO
from pathlib import Path

from openpyxl import Workbook

from app.services.ingest_service import _classify

BUENAS = ["CUENTA", "NOMBRE CUENTA", "CENTRO DE COSTO", "REFERENCIA", "DETALLE",
          "MONEDA", "T.C.", "DÉBITOS DOL", "CRÉDITOS DOL"]
# Las mismas columnas con los importes irreconocibles. Desde que las columnas
# de plata se ubican por significado (ver test_integrity_columnas_de_importe),
# 'DEBE USD' o 'DÉBITO DÓLARES' ya se entienden -- hay que quitarles la MONEDA
# para que el lector no pueda resolverlas, que es el caso que queda vivo: si
# el emisor deja 'DEBE' y 'HABER' a secas, no hay forma de saber si el monto
# está en colones o en dólares, y meterlo en la columna equivocada sería peor
# que no meterlo.
RENOMBRADAS = ["CUENTA", "NOMBRE CUENTA", "CENTRO DE COSTO", "REFERENCIA", "DETALLE",
               "MONEDA", "T.C.", "DEBE", "HABER"]


def _libro(columnas) -> BytesIO:
    wb = Workbook()
    ws = wb.active
    ws.title = "Datos"
    for i in range(6):
        ws.append(["preambulo %d" % i])
    ws.append(columnas)
    ws.append(["4000-0110-002", "DIRECT CLIENT", "0000-GENERICO", "29/12/2026",
               "1000 OVR - DIR - RETAIL", "DOL", 445.67, 0, 1016.24])
    ws.append(["1000-0001-004", "GUEST LEDGER", "0000-GENERICO", "29/12/2026",
               "Cuenta puente", "DOL", 445.67, 1016.24, 0])
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def _escribir(tmp_path, nombre, columnas):
    (tmp_path / nombre).write_bytes(_libro(columnas).getvalue())


def _portón(tmp_path):
    """Corre la validación del set mínimo y devuelve los problemas, o []."""
    from app.services import ingest_service as svc
    from app.ingest import integrity as integ

    cls = _classify(tmp_path)
    problemas = []
    vacios, en_cero = [], []
    for f in cls["integrity"]:
        lineas = integ.parse_integrity_lines(f)
        if not lineas:
            vacios.append(Path(f).name)
        elif not any(l["deb_usd"] or l["cred_usd"] for l in lineas):
            en_cero.append(Path(f).name)
    if vacios:
        problemas.append("vacios: %s" % vacios)
    if en_cero:
        problemas.append("en cero: %s" % en_cero)
    assert svc is not None
    return problemas


def test_un_mayor_normal_pasa(tmp_path) -> None:
    _escribir(tmp_path, "Asiento de Ingresos 29-12-2026.xlsx", BUENAS)
    assert _portón(tmp_path) == []


def test_un_mayor_con_los_importes_en_cero_NO_pasa(tmp_path) -> None:
    """El caso real del 29-dic: se lee todo menos la plata."""
    from app.ingest import integrity as integ

    _escribir(tmp_path, "Asiento de Ingresos 29-12-2026.xlsx", RENOMBRADAS)
    cls = _classify(tmp_path)

    # El archivo SÍ se reconoce y SÍ trae líneas -- por eso el portón viejo
    # lo dejaba pasar.
    lineas = integ.parse_integrity_lines(cls["integrity"][0])
    assert len(lineas) == 2
    assert lineas[0]["cuenta"] == "4000-0110-002"
    assert lineas[0]["tcode"] == "1000"
    # ...y sin embargo no trae un centavo.
    assert all(l["deb_usd"] == 0 and l["cred_usd"] == 0 for l in lineas)

    problemas = _portón(tmp_path)
    assert problemas, "un mayor sin montos tiene que frenar la ingesta"
    assert "en cero" in problemas[0]


def test_uno_bueno_y_uno_en_cero_tampoco_pasa(tmp_path) -> None:
    """Lo del 29-dic con tres archivos: basta que uno venga en cero."""
    _escribir(tmp_path, "Asiento de Ingresos 29-12-2026.xlsx", BUENAS)
    _escribir(tmp_path, "Cobros 29-12-2026.xlsx", RENOMBRADAS)
    problemas = _portón(tmp_path)
    assert problemas
    assert "Cobros 29-12-2026.xlsx" in problemas[0]
