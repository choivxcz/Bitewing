"""Create or reset a staff account. There is no sign-up page on purpose: only someone with
access to the server can add staff.

    .venv\\Scripts\\python tools\\create_staff.py <username> "<Display name>"
"""
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app import db, security  # noqa: E402

if len(sys.argv) != 3:
    sys.exit(__doc__)
username, display = sys.argv[1].strip().lower(), sys.argv[2].strip()
pw = getpass.getpass("Password (at least 12 characters): ")
if len(pw) < 12:
    sys.exit("Password is too short. Use at least 12 characters.")
if pw != getpass.getpass("Repeat password: "):
    sys.exit("Passwords do not match.")

db.init()
with db.connect() as c:
    c.execute(
        "INSERT INTO users (username, display_name, pw_hash, created_at) VALUES (?, ?, ?, ?) "
        "ON CONFLICT(username) DO UPDATE SET display_name = excluded.display_name, pw_hash = excluded.pw_hash",
        (username, display, security.hash_password(pw), db.now()),
    )
    uid = c.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()[0]
    c.execute("DELETE FROM sessions WHERE user_id = ?", (uid,))  # a reset signs out old sessions
print(f"Saved staff account '{username}'.")
