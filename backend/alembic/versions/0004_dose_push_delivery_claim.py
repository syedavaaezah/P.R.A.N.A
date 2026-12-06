"""Add a short-lived Web Push delivery claim field for restart and concurrency recovery.

Revision ID: 0004_dose_push_delivery_claim
Revises: 0003_qr_tokens_one_active_per_user
Create Date: 2026-12-04
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0004_dose_push_delivery_claim"
down_revision: Union[str, None] = "0003_qr_tokens_one_active_per_user"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "dose_logs",
        sa.Column("push_claimed_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    with op.batch_alter_table("dose_logs") as batch_op:
        batch_op.drop_column("push_claimed_at")
