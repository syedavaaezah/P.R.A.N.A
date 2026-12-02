"""Enforce at most one active QR token per user via partial unique index.

Revision ID: 0003_qr_tokens_one_active_per_user
Revises: 0002_audit_log_standard_index
Create Date: 2026-12-02

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "0003_qr_tokens_one_active_per_user"
down_revision: Union[str, None] = "0002_audit_log_standard_index"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    duplicates = bind.execute(
        sa.text(
            "SELECT user_id, COUNT(*) AS cnt "
            "FROM qr_tokens "
            "WHERE is_active = true "
            "GROUP BY user_id "
            "HAVING COUNT(*) > 1"
        )
    ).fetchall()
    if duplicates:
        dup_summary = ", ".join(f"{row[0]} ({row[1]})" for row in duplicates)
        raise RuntimeError(
            "Cannot create uq_qr_tokens_one_active_per_user; duplicate active qr_tokens "
            f"exist for user_id(s): {dup_summary}. Resolve duplicates explicitly before migrating."
        )

    op.create_index(
        "uq_qr_tokens_one_active_per_user",
        "qr_tokens",
        ["user_id"],
        unique=True,
        sqlite_where=sa.text("is_active = 1"),
        postgresql_where=sa.text("is_active IS TRUE"),
    )


def downgrade() -> None:
    op.drop_index("uq_qr_tokens_one_active_per_user", table_name="qr_tokens")
