-- SORS: Student Organization Registry System. Synthetic data only (RA 10173).
CREATE TABLE organization (
  org_code      TEXT PRIMARY KEY CHECK (org_code ~ '^ORG-[0-9]{3}$'),
  name          TEXT NOT NULL,
  accr_status   TEXT NOT NULL CHECK (accr_status IN ('ACTIVE', 'PROBATION', 'EXPIRED')),
  adviser_name  TEXT NOT NULL,
  college       TEXT NOT NULL
);

CREATE TABLE officer (
  officer_id  TEXT PRIMARY KEY CHECK (officer_id ~ '^OFF-[0-9]{4}$'),
  org_code    TEXT NOT NULL REFERENCES organization(org_code),
  full_name   TEXT NOT NULL,
  position    TEXT NOT NULL,
  student_no  TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO organization VALUES
  ('ORG-017', 'Computer Science Society (synthetic)', 'ACTIVE',  'Adviser Ben Reyes',   'College of Computer Studies'),
  ('ORG-021', 'Engineering Guild (synthetic)',        'ACTIVE',  'Adviser Lia Ocampo',  'College of Engineering'),
  ('ORG-008', 'Theatre Circle (synthetic)',           'EXPIRED', 'Adviser Tomas Uy',    'College of Arts and Sciences');

INSERT INTO officer VALUES
  ('OFF-0093', 'ORG-017', 'Ora Santos (synthetic)',    'President', '2023-00451', TRUE),
  ('OFF-0094', 'ORG-017', 'Paolo Lim (synthetic)',     'Treasurer', '2023-00452', TRUE),
  ('OFF-0110', 'ORG-021', 'Rina Dizon (synthetic)',    'President', '2022-00310', TRUE),
  ('OFF-0120', 'ORG-021', 'Carlo Vera (synthetic)',    'Secretary', '2022-00777', TRUE),
  ('OFF-0050', 'ORG-008', 'Mara Cruz (synthetic)',     'President', '2021-00188', TRUE);
