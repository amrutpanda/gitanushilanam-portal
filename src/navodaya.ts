// Used by the campaign count, its recipient snapshot and the private Excel
// exporter. Classify the registered institution only. A city can suggest the
// campus of a JNV, but it cannot establish that someone attends a JNV.
const separators = [' ', '.', '-', '_', '/', '(', ')', ',', '–', '—', '\t', '\n', '\r', '\u00a0'];
const compact = separators.reduce((sql, ch) => `replace(${sql},'${ch}','')`,
    "lower(coalesce(institution_organization,''))");

// Materialize the normalized names once per query. Keep IDs non-null so
// NOT IN includes registrations whose school name is blank.
export const navodayaIds = `WITH school_names AS MATERIALIZED (
    SELECT id, ${compact} AS school FROM registrations
)
SELECT id FROM school_names
WHERE (
    school LIKE '%jnv%' OR school = 'nvs'
    OR school LIKE '%navod%' OR school LIKE '%navaday%'
    OR school LIKE '%novod%' OR school LIKE '%novaday%'
    OR school LIKE '%nawoday%' OR school LIKE '%nayoday%'
    OR school LIKE '%jawaharnaviday%'
    OR school LIKE '%jawaharnvod%' OR school LIKE '%jawaharnaoday%'
    OR school LIKE '%navoydh%' OR school LIKE '%navoaday%'
    OR school LIKE '%jnnbagudibalasore%'
    OR school LIKE '%नवोदय%' OR school LIKE '%जेएनवी%'
)
AND school NOT IN ('jnvm','jnvmic','jnvu','jnvui')
AND school NOT LIKE '%jnvmintercollege%'
AND school NOT LIKE '%university%'
AND school NOT LIKE '%degreecollege%'
AND school NOT LIKE '%medicalcollege%'
AND school NOT LIKE '%nursing%'`;
