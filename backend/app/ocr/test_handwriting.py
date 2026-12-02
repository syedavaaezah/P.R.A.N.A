"""Unit tests for Google Cloud Vision handwriting OCR, flag-everything rule, and manual fallback."""

from __future__ import annotations

import io
from types import SimpleNamespace

from PIL import Image

from app.config import get_settings
from app.ocr.handwriting import run_handwriting_ocr


def _make_png_bytes(width: int = 800, height: int = 1000) -> bytes:
    img = Image.new("RGB", (width, height), color=(250, 250, 250))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _fake_vision_response(lines_tokens: list[list[tuple[str, float]]]) -> SimpleNamespace:
    blocks = []
    for line_idx, tokens in enumerate(lines_tokens):
        words = []
        x = 50
        y = 80 + line_idx * 50
        for text, conf in tokens:
            symbols = [SimpleNamespace(text=ch) for ch in text]
            bbox = SimpleNamespace(
                vertices=[
                    SimpleNamespace(x=x, y=y),
                    SimpleNamespace(x=x + len(text) * 14, y=y),
                    SimpleNamespace(x=x + len(text) * 14, y=y + 24),
                    SimpleNamespace(x=x, y=y + 24),
                ]
            )
            words.append(SimpleNamespace(symbols=symbols, confidence=conf, bounding_box=bbox))
            x += len(text) * 14 + 12
        blocks.append(SimpleNamespace(paragraphs=[SimpleNamespace(words=words)]))
    return SimpleNamespace(
        error=None,
        full_text_annotation=SimpleNamespace(pages=[SimpleNamespace(blocks=blocks)]),
    )


def test_handwriting_flag_everything_cap_0_79_and_no_auto_accept() -> None:
    fake_resp = _fake_vision_response(
        [
            [("City", 0.99), ("Clinic", 0.99)],
            [("Dr.", 0.99), ("Rao", 0.99)],
            [("Rx", 0.99)],
            [("Tab", 0.98), ("Metformin", 0.97), ("500mg", 0.96), ("1-0-1", 0.95), ("x", 0.95), ("30", 0.95), ("days", 0.95)],
        ]
    )

    class _FakeClient:
        def document_text_detection(self, *, image, image_context, timeout):
            assert image_context == {"language_hints": ["en"]}
            assert timeout == 30.0
            assert len(image.content) > 0
            return fake_resp

    class _FakeVisionMod:
        class Image:
            def __init__(self, *, content: bytes) -> None:
                self.content = content

    res = run_handwriting_ocr(
        _make_png_bytes(),
        filename="hw.png",
        vision_client=_FakeClient(),
        vision_mod=_FakeVisionMod(),
    )

    assert res.status == "needs_review"
    assert res.ocr_method == "cloud_vision"
    assert res.is_handwritten is True
    assert res.doc_type == "prescription"
    assert len(res.items) == 1

    # Every field must be flagged=True and confidence <= 0.79
    for field in res.header.values():
        assert field.flagged is True
        assert field.confidence <= 0.79
    for field in res.items[0].fields.values():
        assert field.flagged is True
        assert field.confidence <= 0.79

    # Drug name is never auto-accepted; suggestion is provided
    assert res.items[0].fields["drug_name"].suggestion == "Metformin"


def test_handwriting_missing_credentials_or_api_error_falls_back_to_manual(monkeypatch) -> None:
    monkeypatch.setenv("ENABLE_HANDWRITING", "true")
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", "")
    get_settings.cache_clear()
    try:
        res = run_handwriting_ocr(_make_png_bytes(), filename="hw.png")
        assert res.status == "needs_review"
        assert res.ocr_method == "manual"
        assert res.items == []
        assert any("couldn't read the handwriting" in w.lower() for w in res.warnings)
    finally:
        get_settings.cache_clear()

    class _FailingClient:
        def document_text_detection(self, *, image, image_context, timeout):
            raise TimeoutError("timed out")

    class _FakeVisionMod:
        class Image:
            def __init__(self, *, content: bytes) -> None:
                self.content = content

    res2 = run_handwriting_ocr(
        _make_png_bytes(),
        filename="hw.png",
        vision_client=_FailingClient(),
        vision_mod=_FakeVisionMod(),
    )
    assert res2.status == "needs_review"
    assert res2.ocr_method == "manual"
    assert any("couldn't read the handwriting" in w.lower() for w in res2.warnings)
