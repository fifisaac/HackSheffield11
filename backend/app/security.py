"""Password and session-token hashing, using only the standard library (B6)."""

import hashlib
import hmac
import secrets

# scrypt cost settings. Stored with each hash so they can change later.
N, R, P = 2**14, 8, 1


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=N, r=R, p=P)
    return f"scrypt${N}${R}${P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    """False for a wrong password. Does the same work when there is no stored hash,
    so the response time does not reveal whether a username exists."""
    try:
        _, n, r, p, salt, digest = (stored or "").split("$")
        n, r, p, salt, expected = int(n), int(r), int(p), bytes.fromhex(salt), bytes.fromhex(digest)
    except ValueError:
        n, r, p, salt, expected = N, R, P, b"\0" * 16, b""
    actual = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p)
    return bool(expected) and hmac.compare_digest(actual, expected)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Sessions are stored by this hash, so a copy of the database cannot be used to log in."""
    return hashlib.sha256(token.encode()).hexdigest()
