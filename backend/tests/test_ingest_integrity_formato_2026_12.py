"""El Integrity cambió de formato el 2026-12-09 y el día no se pudo subir.

Tres cambios del emisor, a la vez y sin aviso:

1. El encabezado pasó a MAYÚSCULAS ('Cuenta' -> 'CUENTA'). `find_sheet` compara
   el texto crudo, devolvió None, y el .xlsx ni siquiera se clasificó como
   Integrity: la ingesta abortó con "no se encontró el archivo".
2. El TCode se mudó de la columna 'Referencia' —que ahora trae la fecha— al
   principio de 'Detalle', en tres formas distintas.
3. El día dejó de venir en UN archivo: ahora es un .xlsx por asiento contable
   (2327 Ingresos, 2328 Formas de pago). `_classify` guardaba el primero y
   descartaba el resto en silencio -- el día entraba a medias y cuadrado.

El 1 y el 3 son fallos MUDOS en distinto grado: el 1 al menos frena la carga;
el 3 la deja pasar incompleta. Por eso van con prueba.

⚠️ El formato VIEJO tiene que seguir funcionando: los días ya cargados se
re-ingestan cuando se corrige un mapeo, y ahí el mayor viene como antes.
test_ingest_integrity_sheet.py cubre ese lado y no se toca.
"""
from io import BytesIO
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

from app.ingest import integrity as integ

# Tal cual los manda Integrity desde el 2026-12-09: mayúsculas, con acentos, y
# cuatro columnas nuevas (LÍNEA, TIPO DOCUMENTO, REFERENCIA2/3, *_NATIVO).
COLUMNAS_NUEVAS = [
    "LÍNEA", "CUENTA", "NOMBRE CUENTA", "CENTRO DE COSTO", "REFERENCIA",
    "TIPO DOCUMENTO", "REFERENCIA2", "REFERENCIA3", "DETALLE", "MONEDA", "T.C.",
    "DÉBITO NATIVO", "CRÉDITO NATIVO", "DÉBITOS COL", "CRÉDITOS COL",
    "DÉBITOS DOL", "CRÉDITOS DOL",
]


def _fila(linea, cuenta, detalle, deb=0.0, cred=0.0):
    return [linea, cuenta, "NOMBRE", "0000-GENERICO", "09/12/2026", "CD", "CD",
            "0000", detalle, "DOL", 446.87, deb, cred, 0, 0, deb, cred]


def _libro_nuevo(filas=None) -> BytesIO:
    """Un asiento con el preámbulo de 14 filas y el encabezado en la 15."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Datos"
    ws.append(["INTEGRITY"])
    ws.append(["Asiento contable N° 2327"])
    for t in ("Compañía:", "Descripción:", "Fecha: 09/12/26", "Período:",
              "Origen:", "Modo:", "Estado:", "Tipo de cambio:", "Registró:",
              "Notas:", "Usuario:"):
        ws.append([t])
    ws.append([])
    ws.append(COLUMNAS_NUEVAS)
    for f in (filas if filas is not None else [
        _fila(1, "4131-0130-122", "2164 - Rest Terra Kit  Diner Wine", cred=98.0),
        _fila(2, "4000-0110-020", "1000 FVR2 - TA - RETAIL-TRANSIENT", cred=406.86),
        _fila(3, "4400-0150-999", "Opera 3400, 3402, 3403, 3407, 3411, 3670", cred=4815.49),
        _fila(4, "1000-0001-004", "Cuenta puente", deb=5320.35),
    ]):
        ws.append(f)
    ws.append(["TOTAL"])  # fila de cierre del asiento, sin cuenta
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def test_encuentra_la_hoja_con_el_encabezado_en_mayusculas() -> None:
    """La causa directa del "no se pudo subir": comparar 'Cuenta' con 'CUENTA'."""
    wb = load_workbook(_libro_nuevo(), read_only=True)
    assert integ.find_sheet(wb) == "Datos"


def test_las_columnas_se_leen_sin_importar_mayusculas_ni_acentos() -> None:
    """Fallo mudo si no: cada lookup da None y el día entra con todo en CERO."""
    lineas = integ.parse_integrity_lines(_libro_nuevo())
    assert len(lineas) == 4
    assert lineas[0]["cuenta"] == "4131-0130-122"
    assert lineas[0]["cred_usd"] == 98.0
    assert lineas[3]["deb_usd"] == 5320.35
    # Los débitos y los créditos del asiento tienen que cuadrar.
    assert (sum(l["cred_usd"] for l in lineas)
            == pytest.approx(sum(l["deb_usd"] for l in lineas)))


def test_tcode_sale_de_detalle_no_de_referencia() -> None:
    """'Referencia' ahora trae la fecha; el código vive al inicio de 'Detalle'."""
    lineas = integ.parse_integrity_lines(_libro_nuevo())
    assert lineas[0]["tcode"] == "2164"          # "2164 - ..."
    assert lineas[1]["tcode"] == "1000"          # "1000 FVR2 - ..." (código de tarifa)


def test_una_linea_con_varios_codigos_no_se_reparte() -> None:
    """⚠️ Lo más delicado del formato nuevo.

    "Opera 3400, 3402, 3403, 3407, 3411, 3670" son SEIS códigos de Opera
    cubiertos por UN solo monto. Repartirlo (en partes iguales, o a prorrata de
    lo que diga Opera) sería fabricar justo el dato que la auditoría existe
    para contrastar: cuadraría siempre y no encontraría nunca una diferencia.
    `tcode` queda en None —la línea no liga a un código— y la lista completa
    queda disponible para reconciliar el GRUPO contra la suma de Opera."""
    lineas = integ.parse_integrity_lines(_libro_nuevo())
    bulto = lineas[2]
    assert bulto["tcode"] is None
    assert bulto["tcodes"] == ["3400", "3402", "3403", "3407", "3411", "3670"]
    assert bulto["cred_usd"] == 4815.49
    # El texto original queda guardado: sin él no se podría reconstruir el grupo.
    assert bulto["detalle"].startswith("Opera 3400")


def test_la_contrapartida_no_liga_a_ningun_codigo() -> None:
    lineas = integ.parse_integrity_lines(_libro_nuevo())
    assert lineas[3]["tcode"] is None
    assert lineas[3]["tcodes"] == []


def test_la_fila_TOTAL_no_entra_como_asiento() -> None:
    assert all(l["cuenta"] != "TOTAL" for l in integ.parse_integrity_lines(_libro_nuevo()))


def test_el_formato_viejo_sigue_funcionando() -> None:
    """Re-ingestar un día anterior a diciembre tiene que dar lo mismo que antes."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Asiento"
    ws.append(["Cuenta", "Nombre cuenta", "Centro de costo", "Referencia",
               "Detalle", "Moneda", "T.C.", "Débitos Col", "Créditos Col",
               "Débitos Dol", "Créditos Dol"])
    ws.append(["4000-0110-001", "Habitaciones", "0110", "TCode: 1000",
               "ACCOMMODATION", "DOL", 500.0, 0, 0, 0, 250.00])
    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    lineas = integ.parse_integrity_lines(buf)
    assert lineas[0]["tcode"] == "1000"
    assert lineas[0]["cred_usd"] == 250.00


def test_clasifica_los_DOS_asientos_del_dia(tmp_path) -> None:
    """Regresión del 2026-12-09: con dos archivos se guardaba uno y el otro
    desaparecía sin aviso -- el día quedaba a medias, cuadrado y sin alerta."""
    from app.services.ingest_service import _classify

    for n, filas in (
        ("INTEGRITYERP_..._2327.xlsx", [_fila(1, "4000-0110", "1000 - Accom", cred=500.0)]),
        ("INTEGRITYERP_..._2328.xlsx", [_fila(1, "1000-0001", "3708 - MASTERCARD", deb=334.26)]),
    ):
        (tmp_path / n).write_bytes(_libro_nuevo(filas).getvalue())

    cls = _classify(tmp_path)
    assert isinstance(cls["integrity"], list)
    assert sorted(Path(f).name for f in cls["integrity"]) == [
        "INTEGRITYERP_..._2327.xlsx", "INTEGRITYERP_..._2328.xlsx"]

    total = sum(len(integ.parse_integrity_lines(f)) for f in cls["integrity"])
    assert total == 2, "las líneas de los dos asientos tienen que entrar"
