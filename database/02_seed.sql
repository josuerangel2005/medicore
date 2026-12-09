-- Usuario admin por defecto (contraseña: MediCore2026)
INSERT INTO users (username, password_hash, full_name, role)
VALUES ('admin', '$2b$10$6K5zM6l2q1vY7w0rP1X4xO4eQ2N3rT8yU9iO0pA1sD2fG3hJ4kL5m', 'Dra. Ramírez', 'ADMIN')
ON CONFLICT (username) DO NOTHING;

INSERT INTO doctors (ced, name, spec, status, status_color, grad, ini, base_patients, surgeries, shifts, extra_hours)
VALUES
  ('1800000201', 'Dra. Elena Sánchez', 'Traumatología', 'En cirugía', 'danger', 'grad-rose', 'ES', 5, 2, 18, 12),
  ('1800000202', 'Dr. Miguel Fernández', 'Neumología', 'En consulta', 'success', 'grad-blue', 'MF', 8, 0, 20, 4),
  ('1800000203', 'Dr. Andrés Navarro', 'Cirugía General', 'En quirófano', 'warning', 'grad-violet', 'AN', 3, 3, 16, 8),
  ('1800000204', 'Dra. Laura Castillo', 'Ginecología', 'En consulta', 'success', 'grad-teal', 'LC', 10, 1, 22, 2),
  ('1800000205', 'Dr. Javier Herrera', 'Cardiología', 'Fuera de turno', 'muted', 'grad-amber', 'JH', 0, 0, 14, 0),
  ('1800000206', 'Dra. Carmen Rivas', 'Endocrinología', 'En consulta', 'success', 'grad-green', 'CR', 14, 0, 20, 6)
ON CONFLICT (ced) DO NOTHING;

INSERT INTO patients (id, ced, name, age, room, diag, doc_name, doc_spec, status, admission_type, added_today, admit_label, grad, ini, symptoms, meds)
VALUES
  ('P-10234', '1700000101', 'Carlos Ruiz', 54, '412-A', 'Fractura cerrada de fémur', 'Dra. Elena Sánchez', 'Traumatología', 'Crítico', 'Internado', FALSE, '06/12 20:15', 'grad-rose', 'CR',
   'Dolor intenso en muslo derecho, imposibilidad para deambular. Radiografía confirma fractura diafisiaria.',
   '[{"n":"Morfina","d":"10 mg IV","f":"Cada 6 h"},{"n":"Cefazolina","d":"1 g IV","f":"Cada 8 h"}]'::jsonb),
  ('P-10235', '1700000102', 'María López', 67, '305-B', 'Neumonía adquirida en comunidad', 'Dr. Miguel Fernández', 'Neumología', 'Estable', 'Internado', FALSE, '04/12 23:18', 'grad-blue', 'ML',
   'Tos productiva, fiebre 38.5°C, disnea moderada. Rx tórax: consolidación lobar derecha.',
   '[{"n":"Amoxicilina/Clavulánico","d":"875/125 mg VO","f":"Cada 8 h"}]'::jsonb),
  ('P-10236', '1700000103', 'Ana Torres', 32, '218-A', 'Apendicitis aguda (post-op)', 'Dr. Andrés Navarro', 'Cirugía General', 'Estable', 'Internado', FALSE, '06/12 11:18', 'grad-teal', 'AT',
   'Dolor fosa ilíaca derecha. Apendicectomía laparoscópica realizada sin complicaciones.',
   '[{"n":"Ketorolaco","d":"30 mg IV","f":"Cada 8 h"}]'::jsonb),
  ('P-10237', '1700000104', 'Jorge Mendoza', 71, '412-C', 'IAM con elevación ST', 'Dr. Javier Herrera', 'Cardiología', 'Crítico', 'Internado', FALSE, '07/12 17:18', 'grad-rose', 'JM',
   'Dolor torácico opresivo. ECG: STEM en cara inferior. PCI primaria en curso.',
   '[{"n":"ASA","d":"300 mg VO","f":"Dosis única"},{"n":"Heparina","d":"UI/kg/h IV","f":"Infusión continua"}]'::jsonb),
  ('P-10238', '1700000105', 'Lucía Vargas', 28, '204-A', 'Gestación 34 sem + preeclampsia', 'Dra. Laura Castillo', 'Ginecología', 'Crítico', 'Internado', FALSE, '05/12 05:18', 'grad-rose', 'LV',
   'PA 160/110, cefalea, edema generalizado, proteinuria 3+.',
   '[{"n":"Hidralazina","d":"5 mg IV","f":"PRN"},{"n":"Sulfato de magnesio","d":"4 g IV","f":"Pritchard"}]'::jsonb),
  ('P-10239', '1700000106', 'Pedro Gómez', 45, '315-B', 'Diabetes descompensada', 'Dra. Carmen Rivas', 'Endocrinología', 'Estable', 'Internado', FALSE, '03/12 23:18', 'grad-blue', 'PG',
   'Glucemia 420 mg/dL, cetonuria ++.',
   '[{"n":"Insulina NPH","d":"18 UI SC","f":"Cada 12 h"}]'::jsonb),
  ('P-10240', '1700000107', 'Sofía Ramírez', 8, '108-A', 'Bronquiolitis viral', 'Dr. Medina', 'Pediatría', 'Estable', 'Internado', FALSE, '05/12 21:18', 'grad-teal', 'SR',
   'Tos, sibilancias. Test VRS positivo.',
   '[{"n":"Salbutamol neb.","d":"2.5 mg","f":"Cada 4 h"}]'::jsonb),
  ('P-10241', '1700000108', 'Ricardo Díaz', 58, 'ALTA', 'Colelitiasis (alta médica)', 'Dr. Andrés Navarro', 'Cirugía General', 'Alta médica', 'Internado', FALSE, '02/12 23:18', 'grad-green', 'RD',
   'Cólico biliar resuelto. Colecistectomía sin incidencias.',
   '[{"n":"Diclofenaco","d":"50 mg VO","f":"Cada 8 h x 3 días"}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO pharmacy_items (name, category, stock, max_stock, exp_ym)
VALUES
  ('Paracetamol 500mg', 'Analgésico', 2400, 5000, '2027-03'),
  ('Amoxicilina 500mg', 'Antibiótico', 1800, 4000, '2027-01'),
  ('Insulina NPH', 'Antidiabético', 12, 200, '2027-07'),
  ('Omeprazol 20mg', 'Gastroprotector', 890, 3000, '2027-09'),
  ('Ceftriaxona 1g', 'Antibiótico', 340, 1500, '2027-11'),
  ('Morfina 10mg', 'Opioide', 45, 300, '2027-04'),
  ('Ibuprofeno 400mg', 'Antiinflamatorio', 600, 2000, '2026-11')
ON CONFLICT (name) DO NOTHING;

-- Finanzas de ejemplo: 12 meses de gastos operativos (idempotente)
INSERT INTO expenses (category, concept, amount, incurred_on)
SELECT v.cat, v.concept,
       v.base + (((extract(month FROM dt.d)::int + length(v.cat)) * 37) % 9) * 1500,
       dt.d
FROM generate_series(0, 11) AS g(n)
CROSS JOIN LATERAL (
  SELECT LEAST(date_trunc('month', CURRENT_DATE) - (g.n || ' months')::interval + interval '12 days', CURRENT_DATE)::date AS d
) AS dt
CROSS JOIN (VALUES
  ('Nómina', 'Nómina del personal', 380000),
  ('Suministros', 'Insumos médicos y farmacia', 220000),
  ('Mantenimiento', 'Mantenimiento de instalaciones', 120000),
  ('Servicios', 'Servicios básicos y administrativos', 90000)
) AS v(cat, concept, base)
WHERE NOT EXISTS (SELECT 1 FROM expenses);

-- Facturas de ejemplo: 12 meses de ingresos cobrados (idempotente)
INSERT INTO invoices (number, patient_id, patient, concept, amount, status, issued_on, due_on, paid_on)
SELECT 'F-' || to_char(dt.d, 'YYYYMM') || '-' || lpad(v.k::text, 4, '0'),
       (SELECT id FROM patients WHERE name = v.patient ORDER BY id LIMIT 1),
       v.patient, v.concept,
       v.amount + ((extract(month FROM dt.d)::int * 7 + v.k * 3) % 5) * 4000,
       'Pagada', dt.d, LEAST(dt.d + 20, CURRENT_DATE), LEAST(dt.d + 9, CURRENT_DATE)
FROM generate_series(0, 11) AS g(n)
CROSS JOIN LATERAL (
  SELECT LEAST(date_trunc('month', CURRENT_DATE) - (g.n || ' months')::interval + interval '3 days', CURRENT_DATE)::date AS d
) AS dt
CROSS JOIN (VALUES
  (0, 'Carlos Ruiz', 'Consulta de especialidad', 120000),
  (1, 'María López', 'Procedimiento ambulatorio', 380000),
  (2, 'Ana Torres', 'Hospitalización', 520000)
) AS v(k, patient, concept, amount)
WHERE NOT EXISTS (SELECT 1 FROM invoices);

-- Facturas pendientes vencidas de los últimos tres meses (idempotente)
INSERT INTO invoices (number, patient_id, patient, concept, amount, status, issued_on, due_on, paid_on)
SELECT 'F-' || to_char(dt.d, 'YYYYMM') || '-' || lpad((10 + g.n)::text, 4, '0'),
       (SELECT id FROM patients WHERE name = 'Jorge Mendoza' ORDER BY id LIMIT 1),
       'Jorge Mendoza', 'Hospitalización',
       260000 + g.n * 15000, 'Pendiente', dt.d, dt.d - 5, NULL
FROM generate_series(0, 2) AS g(n)
CROSS JOIN LATERAL (
  SELECT LEAST(date_trunc('month', CURRENT_DATE) - (g.n || ' months')::interval + interval '9 days', CURRENT_DATE)::date AS d
) AS dt
WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE status = 'Pendiente');
