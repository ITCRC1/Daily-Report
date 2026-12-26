"""history_forecast_monthly separa cortesías y uso de casa (Tab 8.1, ocupación
con y sin ellas). Opera las cuenta DENTRO de NO_ROOMS."""
from app.ingest import opera

_DIA = """<G_CONSIDERED_DATE><REVENUE>{rev}</REVENUE><NO_ROOMS>{rn}</NO_ROOMS>
<NO_PERSONS>2</NO_PERSONS><COMPLIMENTARY_ROOMS>{c}</COMPLIMENTARY_ROOMS>
<HOUSE_USE_ROOMS>{h}</HOUSE_USE_ROOMS><INVENTORY_ROOMS>30</INVENTORY_ROOMS>
<CONSIDERED_DATE>{d}</CONSIDERED_DATE></G_CONSIDERED_DATE>"""


def _xml(tmp_path, name, factor):
    dias = [("01-DEC-26", 20, 1, 0), ("02-DEC-26", 18, 0, 2), ("01-JAN-27", 10, 0, 0)]
    cuerpo = "".join(_DIA.format(rev=rn * 100 * factor, rn=rn, c=c, h=h, d=d)
                     for d, rn, c, h in dias)
    p = tmp_path / name
    p.write_text(f"<HISTORY_FORECAST><LIST_G_REC_TYPE><G_REC_TYPE>"
                 f"<REC_TYPE_DESC>Forecast</REC_TYPE_DESC><LIST_G_CONSIDERED_DATE>"
                 f"{cuerpo}</LIST_G_CONSIDERED_DATE></G_REC_TYPE></LIST_G_REC_TYPE>"
                 f"</HISTORY_FORECAST>", encoding="utf-8")
    return p


def test_cortesias_y_uso_de_casa_por_mes(tmp_path):
    full = _xml(tmp_path, "full.xml", 2)
    rooms = _xml(tmp_path, "rooms.xml", 1)
    m = opera.history_forecast_monthly([rooms, full])
    dic = m[(2026, 12)]
    assert dic["rooms_occ"] == 38          # con todo, como Opera
    assert dic["comp_rooms"] == 1
    assert dic["house_use_rooms"] == 2
    assert dic["rooms_avail"] == 60
    assert dic["rooms_occ"] - dic["comp_rooms"] - dic["house_use_rooms"] == 35  # pagadas
    assert m[(2027, 1)]["comp_rooms"] == 0
