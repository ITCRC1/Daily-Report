"""Las columnas de plata se ubican por significado, no por nombre.

Van CUATRO nombres distintos para la misma columna en siete meses:

    'Débitos Dol'      hasta noviembre de 2026
    'DÉBITOS DOL'      desde el 09-dic (mayúsculas)
    'DÉBITO DÓLARES'   desde el 29-dic (singular + moneda completa)

Cada cambio metió el día entero en cero: se leía la cuenta, el detalle y el
TCode, y no se leía un centavo. Cuadraba, porque cero contra cero cuadra.

Por eso `_columnas_de_importe` no compara contra una lista de nombres: busca
el LADO del asiento (débito/crédito, o debe/haber) y la MONEDA (dólares o
colones). Eso es lo único que no puede cambiar sin que la columna deje de ser
lo que es.
"""
from io import BytesIO

import pytest
from openpyxl import Workbook

from app.ingest import integrity as integ

FIJAS = ["CUENTA", "NOMBRE CUENTA", "CENTRO DE COSTO", "REFERENCIA", "DETALLE",
         "MONEDA", "T.C."]

# Los cuatro juegos de nombres vistos, y dos que no se han visto todavía.
JUEGOS = {
    "nov-2026 (minuscula, abreviado)":
        ["Débitos Col", "Créditos Col", "Débitos Dol", "Créditos Dol"],
    "09-dic (mayuscula, abreviado)":
        ["DÉBITOS COL", "CRÉDITOS COL", "DÉBITOS DOL", "CRÉDITOS DOL"],
    "29-dic (singular, moneda completa)":
        ["DÉBITO COLONES", "CRÉDITO COLONES", "DÉBITO DÓLARES", "CRÉDITO DÓLARES"],
    "sin acentos":
        ["DEBITO COLONES", "CREDITO COLONES", "DEBITO DOLARES", "CREDITO DOLARES"],
    "contable (debe/haber)":
        ["Debe Colones", "Haber Colones", "Debe Dolares", "Haber Dolares"],
    "con la moneda en siglas":
        ["Débito CRC", "Crédito CRC", "Débito USD", "Crédito USD"],
}


def _libro(importes: list[str], con_nativo: bool = False) -> BytesIO:
    wb = Workbook()
    ws = wb.active
    ws.title = "Datos"
    for i in range(13):
        ws.append(["preambulo %d" % i])
    cols = list(FIJAS)
    fila = ["4000-0110-002", "DIRECT CLIENT", "0000-GENERICO", "29/12/2026",
            "1000 OVR - DIR - RETAIL", "DOL", 451.42]
    if con_nativo:
        # El formato del 09-dic traía ADEMAS estas dos, que no son ni colones
        # ni dolares: confundirlas mete el monto en la columna equivocada.
        cols += ["DÉBITO NATIVO", "CRÉDITO NATIVO"]
        fila += [999.99, 0]
    cols += importes
    fila += [458742.11, 0, 1016.24, 0]
    ws.append(cols)
    ws.append(fila)
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


@pytest.mark.parametrize("etiqueta", list(JUEGOS))
def test_los_importes_se_leen_con_cualquiera_de_los_nombres(etiqueta: str) -> None:
    lineas = integ.parse_integrity_lines(_libro(JUEGOS[etiqueta]))
    assert len(lineas) == 1
    ln = lineas[0]
    assert ln["deb_usd"] == 1016.24, etiqueta
    assert ln["cred_usd"] == 0
    assert ln["deb_col"] == 458742.11
    assert ln["cred_col"] == 0


def test_el_nativo_no_se_confunde_con_dolares_ni_colones() -> None:
    """'DÉBITO NATIVO' es la moneda del documento. Si se tomara como importe,
    el monto entraría en la columna equivocada y el día cuadraría igual."""
    lineas = integ.parse_integrity_lines(
        _libro(JUEGOS["09-dic (mayuscula, abreviado)"], con_nativo=True))
    ln = lineas[0]
    assert ln["deb_usd"] == 1016.24      # NO 999.99, que es el nativo
    assert ln["deb_col"] == 458742.11


def test_un_juego_de_nombres_desconocido_deja_los_montos_en_cero() -> None:
    """Y entonces el portón de la ingesta lo frena — ver
    test_integrity_en_cero_no_entra.py. Lo que NO puede pasar es que el monto
    se lea de una columna que no es."""
    lineas = integ.parse_integrity_lines(_libro(["AAA", "BBB", "CCC", "DDD"]))
    assert lineas[0]["deb_usd"] == 0
    assert lineas[0]["cred_usd"] == 0
