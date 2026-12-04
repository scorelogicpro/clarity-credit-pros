# Real fixtures — Part VIII, test 33

This directory holds **real redacted consumer reports** (FX-01–FX-16),
one JSON manifest per fixture. It is empty until the owner supplies
them — test 33 stays red until then, by design.

## What belongs here

Each file is a `FixtureManifest` (`kind: "REAL_REDACTED"`, `real: true`):

- `id` — `FX-01` … `FX-16` (the Part VIII fixture set).
- `description` / `proves` — what the fixture is and what it proves.
- `expectedFindings` / `expectedNoFindings` / `expectedStatuses` /
  `expectedFlags` — the **reviewer-written answer key**, written by the
  reviewer who cataloged the report. Never generated from the code:
  scoring a manifest the code wrote would be circular.
- `fixtureText` — the redacted report text, redacted per VIII.2a:
  **no live SSN, no date of birth, no email, no phone, no full
  address, no full account number.** Last-four values only, exactly
  as the app itself handles them.
- `source` — where the fixture came from and the consent / ownership
  record that permits its use for testing.

## What does NOT belong here

- Synthetic placeholders — those live in `fixtures/synthetic/` and
  are labelled `SYNTHETIC_PLACEHOLDER`. A synthetic file dropped in
  here fails the gate on purpose: mislabelled data must never pass
  as real.
- Unredacted reports. The redaction gate (VIII.2a) runs on every
  fixture here; a fixture that fails it fails the gate.
- Anything invented: no fixture data is fabricated in this repo.

## Running the gate

```sh
npm run test:real-fixtures
```

- While this directory holds no `*.json` manifests, the gate **fails**
  with "No real fixtures" and this README as the next step.
- Once manifests are present, the gate validates each one (structure
  + redaction gate) and reports which FX ids are still missing. A
  partial set passes the gate; full FX-01–FX-16 coverage is the
  next milestone, not a gate failure.
- Scoring against actual build output is separate: `runFixture`
  scores only a real fixture supplied with actual output. The gate
  does not supply actuals, so a present-but-unscored fixture still
  reports `NOT_RUN` — that is honest, not a failure.

Fixtures never appear in a consumer account or a production count.
