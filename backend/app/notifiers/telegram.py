"""Optional Telegram bot notifier for emergency scan alerts."""

import json
import urllib.error
import urllib.request

from app.config import get_settings
from app.notifiers.base import NotificationResult


class TelegramNotifier:
    """Deliver emergency alerts to a contact's Telegram chat_id if configured."""

    channel_name = "telegram"

    def send(self, recipient: str, subject: str, body: str) -> NotificationResult:
        settings = get_settings()
        if not settings.TELEGRAM_BOT_TOKEN:
            return NotificationResult(
                channel=self.channel_name,
                recipient=recipient,
                ok=False,
                error="TELEGRAM_BOT_TOKEN not configured",
            )

        url = f"https://api.telegram.org/bot{settings.TELEGRAM_BOT_TOKEN}/sendMessage"
        payload = json.dumps({"chat_id": recipient, "text": f"{subject}\n\n{body}"}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                if 200 <= resp.status < 300:
                    return NotificationResult(channel=self.channel_name, recipient=recipient, ok=True)
                return NotificationResult(
                    channel=self.channel_name,
                    recipient=recipient,
                    ok=False,
                    error=f"HTTP {resp.status}",
                )
        except (urllib.error.URLError, OSError) as exc:  # pragma: no cover - network error path
            return NotificationResult(
                channel=self.channel_name,
                recipient=recipient,
                ok=False,
                error=str(exc)[:200],
            )
