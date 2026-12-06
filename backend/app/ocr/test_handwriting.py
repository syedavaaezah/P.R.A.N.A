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

    # Every extracted field must be flagged; absent optional fields stay unspecified.
    for field in res.header.values():
        if field.value:
            assert field.flagged is True
            assert field.confidence is not None and field.confidence <= 0.79
        else:
            assert field.flagged is False
            assert field.confidence is None
    for field in res.items[0].fields.values():
        if field.value:
            assert field.flagged is True
            assert field.confidence is not None and field.confidence <= 0.79
        elif field.status == "not_specified":
            assert field.flagged is False
            assert field.confidence is None
        else:
            assert field.flagged is True
            assert field.confidence is None

    # Drug name is never auto-accepted; suggestion is provided
    assert res.items[0].fields["drug_name"].suggestion == "Metformin"


def test_handwriting_parses_mocked_vision_response_and_flags_missing_fields() -> None:
    fake_resp = _fake_vision_response(
        [
            [("Rx", 0.99)],
            [("Tab", 0.91), ("Metformin", 0.86), ("1-0-1", 0.72)],
        ]
    )

    class _FakeClient:
        def document_text_detection(self, *, image, image_context, timeout):
            return fake_resp

    class _FakeVisionMod:
        class Image:
            def __init__(self, *, content: bytes) -> None:
                self.content = content

    result = run_handwriting_ocr(
        _make_png_bytes(),
        filename="synthetic.png",
        requested_doc_type="prescription",
        vision_client=_FakeClient(),
        vision_mod=_FakeVisionMod(),
    )

    assert result.ocr_method == "cloud_vision"
    assert len(result.items) == 1
    fields = result.items[0].fields
    assert fields["drug_name"].value == "Metformin"
    assert fields["strength"].value == ""
    assert fields["strength"].flagged is True
    assert fields["strength"].confidence is None
    assert fields["strength"].status == "needs_review"
    assert fields["frequency"].value == "1-0-1"
    assert fields["frequency"].flagged is True
    assert fields["duration"].status == "not_specified"
    assert fields["duration"].flagged is False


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


def test_handwriting_empty_vision_response_falls_back_to_manual() -> None:
    class _EmptyClient:
        def document_text_detection(self, *, image, image_context, timeout):
            return SimpleNamespace(error=None, full_text_annotation=None)

    class _FakeVisionMod:
        class Image:
            def __init__(self, *, content: bytes) -> None:
                self.content = content

    result = run_handwriting_ocr(
        _make_png_bytes(),
        filename="synthetic.png",
        requested_doc_type="prescription",
        vision_client=_EmptyClient(),
        vision_mod=_FakeVisionMod(),
    )

    assert result.status == "needs_review"
    assert result.ocr_method == "manual"
    assert result.items == []
    assert result.is_handwritten is False
    assert any("couldn't read the handwriting" in w.lower() for w in result.warnings)


def test_handwriting_vision_response_error_falls_back_to_manual() -> None:
    class _ErrorClient:
        def document_text_detection(self, *, image, image_context, timeout):
            return SimpleNamespace(
                error=SimpleNamespace(message="synthetic service error"),
                full_text_annotation=None,
            )

    class _FakeVisionMod:
        class Image:
            def __init__(self, *, content: bytes) -> None:
                self.content = content

    result = run_handwriting_ocr(
        _make_png_bytes(),
        filename="synthetic.png",
        vision_client=_ErrorClient(),
        vision_mod=_FakeVisionMod(),
    )

    assert result.status == "needs_review"
    assert result.ocr_method == "manual"
    assert result.items == []


def test_handwriting_text_that_cannot_be_parsed_uses_distinct_manual_fallback() -> None:
    fake_resp = _fake_vision_response(
        [
            [("Rx", 0.99)],
            [("Take", 0.94), ("medicine", 0.88), ("as", 0.90), ("directed", 0.92)],
        ]
    )

    class _FakeClient:
        def document_text_detection(self, *, image, image_context, timeout):
            return fake_resp

    class _FakeVisionMod:
        class Image:
            def __init__(self, *, content: bytes) -> None:
                self.content = content

    result = run_handwriting_ocr(
        _make_png_bytes(),
        filename="synthetic.png",
        requested_doc_type="prescription",
        vision_client=_FakeClient(),
        vision_mod=_FakeVisionMod(),
    )

    assert result.ocr_method == "manual"
    assert result.items == []
    assert any("couldn't identify medicine fields" in w.lower() for w in result.warnings)
