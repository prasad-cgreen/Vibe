from __future__ import annotations

from core.gemini import is_gemini_permission_denied


def test_gemini_project_access_error_is_detected() -> None:
    error = RuntimeError(
        "403 PERMISSION_DENIED: Your project has been denied access. Please contact support."
    )

    assert is_gemini_permission_denied(error)


def test_unrelated_gemini_error_is_not_a_permission_error() -> None:
    assert not is_gemini_permission_denied(RuntimeError("The audio response was empty."))
