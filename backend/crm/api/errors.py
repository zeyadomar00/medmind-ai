import logging

from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.exceptions import APIException, MethodNotAllowed, NotAuthenticated, AuthenticationFailed, NotFound, ParseError, PermissionDenied, Throttled, ValidationError
from rest_framework.views import exception_handler as drf_exception_handler

# Stable machine codes for DRF's own exceptions (the UI keys off `code`)
DRF_CODES = {
    ValidationError: "invalid",
    ParseError: "invalid_json",
    NotAuthenticated: "not_authenticated",
    AuthenticationFailed: "not_authenticated",
    PermissionDenied: "forbidden",
    NotFound: "not_found",
    MethodNotAllowed: "method_not_allowed",
    Throttled: "throttled",
}


logger = logging.getLogger("crm.api")


class ApiError(Exception):
    """Business-rule failure with a stable machine code (e.g. "conflict")."""

    def __init__(self, code: str, message: str = "", http_status: int = status.HTTP_400_BAD_REQUEST):
        super().__init__(message or code)
        self.code = code
        self.message = message or code
        self.http_status = http_status


def exception_handler(exc, context):
    if isinstance(exc, ApiError):
        return Response({"code": exc.code, "detail": exc.message}, status=exc.http_status)
    if isinstance(exc, ObjectDoesNotExist):
        return Response({"code": "not_found", "detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
    if isinstance(exc, DjangoValidationError):
        return Response({"code": "invalid", "detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)
    response = drf_exception_handler(exc, context)
    if response is not None and isinstance(exc, APIException):
        # One error shape for every endpoint: {"code": "...", "detail": ...}
        code = DRF_CODES.get(type(exc), getattr(exc, "default_code", None) or "error")
        data = response.data
        detail = data.get("detail") if isinstance(data, dict) and set(data) <= {"detail"} else data
        body = {"code": code, "detail": detail}
        if isinstance(exc, Throttled) and exc.wait is not None:
            body["retryAfter"] = int(exc.wait)
        response.data = body
        return response
    if response is None:
        # Unexpected bug: log the traceback server-side, give the SPA a JSON body (never a stack trace).
        # In DEBUG we still re-raise so Django's debug page and the runserver console show it.
        view = context.get("view")
        logger.exception("Unhandled API error in %s", getattr(view, "__name__", None) or type(view).__name__)
        if settings.DEBUG:
            return None
        return Response({"code": "server_error", "detail": "Something went wrong on the server."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
    return response
