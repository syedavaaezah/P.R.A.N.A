"""Documents and OCR router implementing spec 04_API.md and 03_DATA_AND_AUTH.md (Member A)."""

from typing import Annotated, Literal

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from sqlalchemy.orm import Session, sessionmaker

from app.deps import get_current_user, get_db
from app.models.user import User
from app.schemas.documents import (
    DocumentConfirmRequest,
    DocumentConfirmResponse,
    DocumentDetailResponse,
    DocumentListItem,
    DocumentPrecheckResponse,
    DocumentRetryRequest,
    DocumentUploadResponse,
)
from app.services import documents_service
from app.services.documents_storage import MAX_UPLOAD_BYTES

router = APIRouter(tags=["documents"])


def _read_limited_upload(file: UploadFile) -> bytes:
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="File exceeds 10 MB limit",
        )
    return data


def _session_factory_from_db(db: Session) -> sessionmaker[Session]:
    return sessionmaker(
        bind=db.get_bind(),
        autocommit=False,
        autoflush=False,
        expire_on_commit=False,
    )


@router.post("/documents/precheck", response_model=DocumentPrecheckResponse)
def precheck_document(
    current_user: Annotated[User, Depends(get_current_user)],
    file: Annotated[UploadFile, File()],
) -> DocumentPrecheckResponse:
    """Run image quality precheck without storing the file (stub)."""
    data = _read_limited_upload(file)
    return documents_service.run_precheck(
        current_user,
        data,
        filename=file.filename,
        content_type=file.content_type,
    )


@router.post(
    "/documents",
    response_model=DocumentUploadResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def upload_document(
    current_user: Annotated[User, Depends(get_current_user)],
    file: Annotated[UploadFile, File()],
    request: Request,
    background_tasks: BackgroundTasks,
    db: Annotated[Session, Depends(get_db)],
    doc_type: Annotated[Literal["auto", "prescription", "lab_report"], Form()] = "auto",
    handwritten: Annotated[bool, Form()] = False,
    handwriting_consent: Annotated[bool, Form()] = False,
) -> DocumentUploadResponse:
    """Upload a document for OCR processing (stub)."""
    data = _read_limited_upload(file)
    doc, response = documents_service.create_and_queue_document(
        db,
        user=current_user,
        data=data,
        filename=file.filename or "document",
        requested_doc_type=doc_type,
        handwritten=handwritten,
        handwriting_consent=handwriting_consent,
        request=request,
    )
    background_tasks.add_task(
        documents_service.process_document_background,
        _session_factory_from_db(db),
        document_id=doc.id,
        requested_doc_type=doc_type,
        handwritten=handwritten,
        account_name=current_user.full_name,
    )
    return response


@router.get("/documents", response_model=list[DocumentListItem])
def list_documents(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    doc_status: str | None = Query(default=None, alias="status"),
    doc_type: str | None = Query(default=None),
    q: str | None = Query(default=None),
) -> list[DocumentListItem]:
    """List owner's uploaded documents (stub)."""
    return documents_service.list_user_documents(
        db,
        current_user,
        doc_status=doc_status,
        doc_type=doc_type,
        q=q,
    )


@router.get("/documents/{document_id}", response_model=DocumentDetailResponse)
def get_document_detail(
    document_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> DocumentDetailResponse:
    """Return OCR result for a document (stub)."""
    return documents_service.get_document_detail(db, current_user, document_id)


@router.get(
    "/documents/{document_id}/file",
    responses={200: {"content": {"image/png": {}}}},
)
def get_document_file(
    document_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    page: int = Query(default=1, ge=1),
) -> Response:
    """Stream decrypted original document page as PNG (stub)."""
    png_bytes = documents_service.get_document_file_png(
        db,
        current_user,
        document_id,
        page=page,
        request=request,
    )
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "no-store"},
    )


@router.put("/documents/{document_id}/confirm", response_model=DocumentConfirmResponse)
def confirm_document(
    document_id: str,
    payload: DocumentConfirmRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> DocumentConfirmResponse:
    """Confirm reviewed OCR results (stub)."""
    return documents_service.confirm_document(
        db,
        current_user,
        document_id,
        payload,
        request=request,
    )


@router.post(
    "/documents/{document_id}/retry",
    response_model=DocumentUploadResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
def retry_document_ocr(
    document_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    request: Request,
    background_tasks: BackgroundTasks,
    db: Annotated[Session, Depends(get_db)],
    payload: DocumentRetryRequest | None = None,
) -> DocumentUploadResponse:
    """Re-run OCR on a document (stub)."""
    doc, use_hw, response = documents_service.prepare_retry_document(
        db,
        user=current_user,
        document_id=document_id,
        payload=payload,
        request=request,
    )
    background_tasks.add_task(
        documents_service.process_document_background,
        _session_factory_from_db(db),
        document_id=doc.id,
        requested_doc_type=doc.doc_type if doc.doc_type in ("prescription", "lab_report") else "auto",
        handwritten=use_hw,
        account_name=current_user.full_name,
    )
    return response


@router.post("/documents/{document_id}/manual", response_model=DocumentDetailResponse)
def switch_document_manual(
    document_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> DocumentDetailResponse:
    """Switch document to assisted manual entry (stub)."""
    return documents_service.switch_document_to_manual(db, current_user, document_id)


@router.delete("/documents/{document_id}/original", status_code=status.HTTP_204_NO_CONTENT)
def delete_document_original(
    document_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    """Delete encrypted original file while keeping confirmed records (stub)."""
    documents_service.remove_document_original(db, current_user, document_id, request=request)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    """Delete document, records, lab values, and linked reminders (stub)."""
    documents_service.remove_document_completely(db, current_user, document_id, request=request)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
