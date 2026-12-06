"""Fernet-encrypted file storage, magic-byte validation, and EXIF stripping (03_DATA_AND_AUTH.md §5)."""

from __future__ import annotations

import base64
import hashlib
import io
import uuid
from pathlib import Path

import fitz
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, status
from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import BACKEND_DIR, get_settings

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
UPLOADS_ROOT = BACKEND_DIR / "data" / "uploads"

_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_JPEG_MAGIC = b"\xff\xd8\xff"
_PDF_MAGIC = b"%PDF-"


def _get_fernet() -> Fernet:
    settings = get_settings()
    raw_key = (settings.FILE_ENCRYPTION_KEY or "").strip()
    if raw_key:
        try:
            return Fernet(raw_key.encode("utf-8"))
        except (ValueError, TypeError) as exc:
            if settings.ENVIRONMENT.lower() == "production":
                raise RuntimeError("Invalid FILE_ENCRYPTION_KEY in production") from exc

    if settings.ENVIRONMENT.lower() == "production":
        raise RuntimeError("FILE_ENCRYPTION_KEY must be set in production")

    # Dev/test fallback derived from JWT_SECRET when FILE_ENCRYPTION_KEY is unset
    digest = hashlib.sha256(settings.JWT_SECRET.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def detect_and_validate_upload_bytes(data: bytes) -> tuple[str, str]:
    """Validate upload size (<=10 MB) and magic bytes; return (kind, mime_type).

    Raises HTTP 413 if > 10 MB, HTTP 415 if magic bytes do not match PNG/JPEG/PDF.
    """
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="File exceeds 10 MB limit",
        )
    if not data:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Unsupported or empty file",
        )

    if data.startswith(_PNG_MAGIC):
        return "image", "image/png"
    if data.startswith(_JPEG_MAGIC):
        return "image", "image/jpeg"
    if data.lstrip().startswith(_PDF_MAGIC):
        return "pdf", "application/pdf"

    raise HTTPException(
        status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
        detail="Unsupported file type; only PNG, JPEG, and PDF are allowed",
    )


def strip_exif_and_normalize_upload(data: bytes) -> tuple[bytes, str, int]:
    """Validate file contents, strip EXIF/metadata on images, and return (clean_bytes, mime_type, page_count)."""
    kind, mime_type = detect_and_validate_upload_bytes(data)

    if kind == "pdf":
        try:
            doc = fitz.open(stream=data, filetype="pdf")
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Invalid or unreadable PDF file",
            ) from exc
        try:
            page_count = doc.page_count
        finally:
            doc.close()

        if page_count <= 0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="PDF contains no pages",
            )
        if page_count > 10:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Document exceeds maximum of 10 pages",
            )
        return data, mime_type, page_count

    try:
        with Image.open(io.BytesIO(data)) as img:
            transposed = ImageOps.exif_transpose(img)
            rgb = transposed.convert("RGB")
            out = io.BytesIO()
            if mime_type == "image/png":
                rgb.save(out, format="PNG")
            else:
                rgb.save(out, format="JPEG", quality=92)
            return out.getvalue(), mime_type, 1
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Unsupported or unreadable image file",
        ) from exc


def store_encrypted_document(
    user_id: str,
    clean_bytes: bytes,
    *,
    uploads_root: Path | None = None,
) -> tuple[str, str]:
    """Encrypt `clean_bytes` with Fernet and write to `<uploads_root>/<user_id>/<uuid>.bin`.

    Returns `(relative_stored_path, sha256_hex)`.
    """
    root = uploads_root or UPLOADS_ROOT
    user_dir = root / user_id
    user_dir.mkdir(parents=True, exist_ok=True)

    file_id = str(uuid.uuid4())
    rel_path = f"{user_id}/{file_id}.bin"
    abs_path = root / rel_path

    sha256_hex = hashlib.sha256(clean_bytes).hexdigest()
    token = _get_fernet().encrypt(clean_bytes)
    abs_path.write_bytes(token)
    return rel_path, sha256_hex


def read_decrypted_document(
    stored_path: str,
    *,
    uploads_root: Path | None = None,
) -> bytes:
    """Decrypt a stored document file into memory."""
    root = uploads_root or UPLOADS_ROOT
    abs_path = (root / stored_path).resolve()
    root_resolved = root.resolve()
    if root_resolved not in abs_path.parents:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    if not abs_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    try:
        return _get_fernet().decrypt(abs_path.read_bytes())
    except InvalidToken as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to decrypt document",
        ) from exc


def delete_encrypted_document(
    stored_path: str,
    *,
    uploads_root: Path | None = None,
) -> None:
    """Remove encrypted file on disk if it exists."""
    root = uploads_root or UPLOADS_ROOT
    abs_path = (root / stored_path).resolve()
    root_resolved = root.resolve()
    if root_resolved in abs_path.parents and abs_path.is_file():
        abs_path.unlink(missing_ok=True)


def render_document_page_png(
    decrypted_bytes: bytes,
    *,
    mime_type: str,
    page: int = 1,
    dpi: int = 180,
) -> bytes:
    """Render page `page` (1-indexed) of a PDF or image as PNG bytes."""
    if mime_type == "application/pdf" or decrypted_bytes.lstrip().startswith(_PDF_MAGIC):
        doc = fitz.open(stream=decrypted_bytes, filetype="pdf")
        try:
            if page < 1 or page > doc.page_count:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
            pdf_page = doc.load_page(page - 1)
            zoom = dpi / 72.0
            pix = pdf_page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), colorspace=fitz.csRGB, alpha=False)
            return pix.tobytes("png")
        finally:
            doc.close()

    if page != 1:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    with Image.open(io.BytesIO(decrypted_bytes)) as img:
        rgb = ImageOps.exif_transpose(img).convert("RGB")
        buf = io.BytesIO()
        rgb.save(buf, format="PNG")
        return buf.getvalue()
