from __future__ import annotations

from pathlib import Path

import pandas as pd

from core.identity import IdentitySource, match_call_identities, normalize_phone, prepare_identity_source


def test_phone_normalization_handles_country_codes_and_excel_numbers() -> None:
    assert normalize_phone("+91 98765-43210") == "9876543210"
    assert normalize_phone("09876543210") == "9876543210"
    assert normalize_phone(9876543210.0) == "9876543210"
    assert normalize_phone("123") == ""


def test_identity_matching_flags_conflicts_instead_of_taking_first_match() -> None:
    calls = pd.DataFrame(
        {
            "Caller No": ["+91 98765 43210", "9123456780", "9000000000"],
            "_call_id": ["1", "2", "3"],
            "_agent": ["Dialer A", "Dialer A", "Dialer A"],
            "_agent_id": ["D1", "D1", "D1"],
        }
    )
    agents = IdentitySource(
        "Agents.xlsx",
        "Agents",
        pd.DataFrame(
            {
                "Employee ID": ["E1", "E2"],
                "Employee Name": ["Employee One", "Employee Two"],
                "Phone No": ["9876543210", "9123456780"],
                "Process": ["Collections A", "Collections B"],
            }
        ),
    )
    inactive = IdentitySource(
        "In-Active Data.xlsx",
        "Sheet1",
        pd.DataFrame(
            {
                "E_code": ["E1", "E9"],
                "Name of Employee": ["Employee One", "Different Employee"],
                "Contact No": ["09876543210", "9123456780"],
                "Process": ["Collections A", "Collections X"],
            }
        ),
    )

    matched, metrics, warnings = match_call_identities(calls, "Caller No", [agents, inactive])

    assert matched.loc[0, "_identity_status"] == "matched"
    assert matched.loc[0, "_agent"] == "Employee One"
    assert matched.loc[0, "_process"] == "Collections A"
    assert matched.loc[0, "_identity_process"] == "Collections A"
    assert matched.loc[0, "_identity_candidate_count"] == 2
    assert matched.loc[1, "_identity_status"] == "ambiguous"
    assert matched.loc[1, "_agent"] == ""
    assert matched.loc[2, "_identity_status"] == "unmatched"
    assert metrics == {
        "identity_matched": 1,
        "identity_ambiguous": 1,
        "identity_unmatched": 1,
        "identity_missing_phone": 0,
    }
    assert any("manual verification" in warning for warning in warnings)


def test_project_inactive_data_matches_the_agents_data_structure() -> None:
    reference_path = Path(__file__).resolve().parents[1] / "In-Active Data.xlsx"
    raw = pd.read_excel(reference_path, engine="openpyxl")
    prepared, warnings = prepare_identity_source(
        IdentitySource(reference_path.name, "Sheet1", raw)
    )

    assert not prepared.empty
    assert prepared["phone_key"].str.len().ge(7).all()
    assert prepared["agent"].str.strip().ne("").any()
    assert prepared["process"].str.strip().ne("").any()
    assert not any("was not used" in warning for warning in warnings)

