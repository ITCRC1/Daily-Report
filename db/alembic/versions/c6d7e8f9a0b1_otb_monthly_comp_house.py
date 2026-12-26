"""fact_otb_monthly: cortesías y uso de casa (ocupación con y sin ellas, Tab 8.1)

Opera cuenta las cortesías (COMPLIMENTARY_ROOMS) y el uso de casa
(HOUSE_USE_ROOMS) dentro de NO_ROOMS. Se guardan aparte para mostrar en el ONTB
Report las noches y la ocupación pagadas junto a las de siempre.

Sin default: NULL = corte cargado antes de esta migración (no se sabe cuántas
eran). Idempotente: `db.ensure_inventario_schema` agrega las mismas columnas al
arrancar.

Revision ID: c6d7e8f9a0b1
Revises: b4c5d6e7f8a9
Create Date: 2026-12-26 00:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c6d7e8f9a0b1'
down_revision: Union[str, None] = 'b4c5d6e7f8a9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_COLS = ("comp_rooms", "house_use_rooms")


def upgrade() -> None:
    existentes = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("fact_otb_monthly")}
    for col in _COLS:
        if col not in existentes:
            op.add_column("fact_otb_monthly", sa.Column(col, sa.Numeric(15, 2), nullable=True))


def downgrade() -> None:
    for col in _COLS:
        op.drop_column("fact_otb_monthly", col)
