"""SMTP email notifier for emergency scan and test alerts."""

import smtplib
import ssl
from email.message import EmailMessage

from app.config import get_settings
from app.notifiers.base import NotificationResult


class EmailSmtpNotifier:
    """Deliver emergency alerts via configured SMTP server."""

    channel_name = "email"

    def send(self, recipient: str, subject: str, body: str) -> NotificationResult:
        settings = get_settings()
        if not settings.SMTP_HOST:
            return NotificationResult(
                channel=self.channel_name,
                recipient=recipient,
                ok=False,
                error="SMTP_HOST not configured",
            )

        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = settings.SMTP_FROM or settings.SMTP_USER or "noreply@prana.local"
        msg["To"] = recipient
        msg.set_content(body)

        try:
            smtp_context = ssl.create_default_context()
            if settings.SMTP_USE_SSL:
                client_context = smtplib.SMTP_SSL(
                    settings.SMTP_HOST,
                    settings.SMTP_PORT,
                    timeout=settings.SMTP_TIMEOUT_SECONDS,
                    context=smtp_context,
                )
            else:
                client_context = smtplib.SMTP(
                    settings.SMTP_HOST,
                    settings.SMTP_PORT,
                    timeout=settings.SMTP_TIMEOUT_SECONDS,
                )

            with client_context as client:
                if settings.SMTP_USE_TLS and not settings.SMTP_USE_SSL:
                    client.starttls(context=smtp_context)
                if settings.SMTP_USER and settings.SMTP_PASSWORD:
                    client.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                client.send_message(msg)
            return NotificationResult(channel=self.channel_name, recipient=recipient, ok=True)
        except (smtplib.SMTPException, OSError) as exc:  # pragma: no cover - network error path
            return NotificationResult(
                channel=self.channel_name,
                recipient=recipient,
                ok=False,
                error=str(exc)[:200],
            )
