"""Base protocol and result types for emergency alert notifiers."""

from dataclasses import dataclass
from typing import Protocol


@dataclass(slots=True)
class NotificationResult:
    """Outcome of a single channel delivery attempt."""

    channel: str
    recipient: str
    ok: bool
    error: str | None = None

    def to_dict(self) -> dict[str, object]:
        return {
            "channel": self.channel,
            "recipient": self.recipient,
            "ok": self.ok,
            "error": self.error,
        }


class AlertNotifier(Protocol):
    """Protocol implemented by emergency alert delivery channels."""

    channel_name: str

    def send(self, recipient: str, subject: str, body: str) -> NotificationResult:
        """Deliver an alert message and return a structured result."""
        ...
