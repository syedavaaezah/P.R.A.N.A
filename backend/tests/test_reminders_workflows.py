"""Database-backed reminder workflow regression tests."""

from fastapi.testclient import TestClient

from app.security import rate_limiter


def test_create_plan_today_dose_and_adherence_workflow(api_client) -> None:
    client: TestClient
    client, _ = api_client
    rate_limiter.reset()
    register = client.post(
        "/api/auth/register",
        json={
            "full_name": "Reminder Patient",
            "email": "reminder@example.com",
            "password": "ValidPassword123!",
            "date_of_birth": "1995-01-01",
            "phone": "+91 90000 12345",
            "accepted_prototype_notice": True,
        },
    )
    assert register.status_code == 201
    login = client.post(
        "/api/auth/login",
        json={"email": "reminder@example.com", "password": "ValidPassword123!"},
    )
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    created = client.post(
        "/api/reminders/plans",
        headers=headers,
        json=[
            {
                "record_id": None,
                "drug_name": "Metformin",
                "dose_text": "500 mg",
                "start_date": "2026-12-01",
                "end_date": None,
                "as_needed": False,
                "times": [
                    {
                        "anchor": "breakfast",
                        "relation": "after",
                        "offset_minutes": 15,
                        "custom_time": None,
                        "days_of_week": None,
                        "enabled": True,
                    }
                ],
            }
        ],
    )
    assert created.status_code == 201
    today = client.get("/api/reminders/today", headers=headers)
    assert today.status_code == 200
    assert today.json()["doses"]

    dose_id = today.json()["doses"][0]["dose_id"]
    acted = client.post(
        f"/api/reminders/doses/{dose_id}/action",
        headers=headers,
        json={"action": "taken"},
    )
    assert acted.status_code == 200
    assert acted.json()["status"] == "taken"

    adherence = client.get("/api/reminders/adherence?days=7", headers=headers)
    assert adherence.status_code == 200
    assert adherence.json()["taken"] >= 1
