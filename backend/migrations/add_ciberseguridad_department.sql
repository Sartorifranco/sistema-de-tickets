-- ticket_system: sección "Ciber Seguridad" (departamento + categoría) para Bacar (company_id = 1).
-- Solo la usan los tickets que generan las alertas del sistema de ciberseguridad
-- (alta por POST /api/integrations/bacarnet/tickets). No aparece en el formulario web
-- ni en el catálogo de Bacarnet.
-- Idempotente: se puede correr más de una vez.

-- 1) Departamento
INSERT INTO departments (name, description, company_id)
SELECT 'Ciber Seguridad', 'Tickets generados por alertas del sistema de ciberseguridad', 1
FROM DUAL
WHERE NOT EXISTS (
    SELECT 1 FROM departments
    WHERE UPPER(TRIM(name)) = 'CIBER SEGURIDAD' AND company_id <=> 1
);

-- 2) Categoría
INSERT INTO ticket_categories (name, company_id)
SELECT 'CIBER SEGURIDAD', 1
FROM DUAL
WHERE NOT EXISTS (
    SELECT 1 FROM ticket_categories
    WHERE UPPER(TRIM(name)) = 'CIBER SEGURIDAD' AND company_id <=> 1
);

-- 3) IDs para pasarle a la integración (department_id y category_id)
SELECT
    (SELECT id FROM departments
      WHERE UPPER(TRIM(name)) = 'CIBER SEGURIDAD' AND company_id <=> 1
      ORDER BY id LIMIT 1) AS department_id,
    (SELECT id FROM ticket_categories
      WHERE UPPER(TRIM(name)) = 'CIBER SEGURIDAD' AND company_id <=> 1
      ORDER BY id LIMIT 1) AS category_id;
