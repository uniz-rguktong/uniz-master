import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

_fd, _db_path = tempfile.mkstemp(prefix="uniz-analytics-", suffix=".db")
os.close(_fd)
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_db_path}"
os.environ["JWT_SECURITY_KEY"] = "test-preview-secret"
os.environ["JWT_ALGORITHM"] = "HS256"
os.environ["DUMMY_TOKEN"] = "dummy"
os.environ["DB_USER"] = "user"
os.environ["DB_PASS"] = "pass"
os.environ["DB_HOST"] = "localhost"
os.environ["DB_PORT"] = "5432"
os.environ["DB_NAME"] = "uniz"

import jwt
from fastapi import FastAPI
from fastapi.testclient import TestClient

from routers import analytics

app = FastAPI()
app.include_router(analytics.router)


async def _fake_fetch(query, params=None):
    return [{}]


analytics.fetch_records = _fake_fetch
client = TestClient(app)


def token(**claims):
    now = datetime.now(timezone.utc)
    payload = {"iat": now, "exp": now + timedelta(hours=1)}
    payload.update(claims)
    return jwt.encode(payload, os.environ["JWT_SECURITY_KEY"], algorithm="HS256")


def get(path, **claims):
    headers = {"Authorization": f"Bearer {token(**claims)}"} if claims else {}
    return client.get(path, headers=headers).status_code


class AnalyticsAccessTests(unittest.TestCase):
    def test_student_reads_only_their_own_records(self):
        student = {"id": "u1", "username": "o210001", "role": "student"}
        self.assertEqual(get("/api/analytics/student/o210001/attendance", **student), 200)
        self.assertEqual(get("/api/analytics/student/u1/grades-trend", **student), 200)
        self.assertEqual(get("/api/analytics/student/o210002/attendance", **student), 403)
        self.assertEqual(get("/api/analytics/student/o210002/grades-trend", **student), 403)

    def test_admin_roles_read_any_student(self):
        dean = {"id": "d1", "username": "dean", "role": "dean"}
        self.assertEqual(get("/api/analytics/student/o210002/attendance", **dean), 200)

    def test_students_cannot_read_institution_data(self):
        student = {"id": "u1", "username": "o210001", "role": "student"}
        for path in (
            "/api/analytics/dean/campus-occupancy",
            "/api/analytics/webadmin/system-users",
            "/api/analytics/webmaster/upload-health",
            "/api/analytics/faculty/someone/course-stats",
        ):
            self.assertEqual(get(path, **student), 403, path)

    def test_unsigned_request_is_rejected(self):
        self.assertIn(get("/api/analytics/dean/campus-occupancy"), (401, 403))


if __name__ == "__main__":
    unittest.main()
