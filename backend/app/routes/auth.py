from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status

from ..auth import create_access_token, get_current_user, hash_password, verify_password
from ..schemas import AuthResponse, LoginRequest, RegisterRequest, UserSchema

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _to_user_schema(row: dict[str, Any]) -> UserSchema:
    return UserSchema(
        id=row["id"],
        email=row["email"],
        name=row["name"],
        role=row["role"],
        consent_152fz=bool(row["consent_152fz"]),
        created_at=row["created_at"],
    )


@router.post("/register", response_model=AuthResponse)
def register(payload: RegisterRequest, request: Request) -> AuthResponse:
    settings = request.app.state.settings
    db = request.app.state.db

    if not payload.consent_152fz:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Необходимо согласие на обработку персональных данных (152-ФЗ).",
        )

    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Укажите корректный email.",
        )

    if db.get_user_by_email(email):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Пользователь с таким email уже зарегистрирован.",
        )

    role = "user"
    if payload.support_code and payload.support_code.strip() == settings.support_invite_code:
        role = "support"

    user_id = f"usr-{uuid.uuid4().hex[:10]}"
    row = db.create_user(
        user_id=user_id,
        email=email,
        name=payload.name.strip(),
        password_hash=hash_password(payload.password),
        role=role,
        consent_152fz=True,
    )
    token = create_access_token(
        user_id=row["id"],
        email=row["email"],
        name=row["name"],
        role=row["role"],
        secret=settings.jwt_secret,
        ttl_hours=settings.token_ttl_hours,
    )
    return AuthResponse(access_token=token, user=_to_user_schema(row))


@router.post("/login", response_model=AuthResponse)
def login(payload: LoginRequest, request: Request) -> AuthResponse:
    settings = request.app.state.settings
    db = request.app.state.db

    row = db.get_user_by_email(payload.email.strip().lower())
    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Неверный email или пароль.",
        )

    token = create_access_token(
        user_id=row["id"],
        email=row["email"],
        name=row["name"],
        role=row["role"],
        secret=settings.jwt_secret,
        ttl_hours=settings.token_ttl_hours,
    )
    return AuthResponse(access_token=token, user=_to_user_schema(row))


@router.get("/me", response_model=UserSchema)
def me(user: dict[str, Any] = Depends(get_current_user)) -> UserSchema:
    return _to_user_schema(user)
